<?php
declare(strict_types=1);
/** Read Unraid's per-pool schedule sections as data; never source their contents. */
function btrdMaintenanceSchedulesParse(string $bytes): array {
 if(strlen($bytes)>1048576||str_contains($bytes,"\0"))return['complete'=>false,'schedules'=>[],'reason'=>'UNSUPPORTED_SCHEDULE_FORMAT'];$data=@parse_ini_string($bytes,true,INI_SCANNER_RAW);if($data===false)return['complete'=>false,'schedules'=>[],'reason'=>'UNSUPPORTED_SCHEDULE_FORMAT'];$complete=true;$rows=[];foreach($data as$section=>$values){if(!preg_match('/^(scrub|balance)_(.+)$/D',(string)$section,$match))continue;$mode=$values['mode']??null;$known=is_string($mode)&&preg_match('/^[0-4]$/D',$mode);if(!$known)$complete=false;$rows[]=['owner'=>'Unraid','section'=>$section,'type'=>$match[1],'pool'=>$match[2],'active'=>$known?$mode!=='0':null,'mode'=>$known?(int)$mode:null,'schedule'=>array_intersect_key($values,array_flip(['hour','min','day','dotm']))];}return['complete'=>$complete,'schedules'=>$rows];
}
function btrdMaintenanceSchedules(array $ctx): array {
 $path=$ctx['paths']['maintenance_config']??'/boot/config/plugins/dynamix/dynamix.cfg';if(!file_exists($path))return['complete'=>false,'schedules'=>[],'reason'=>'NATIVE_SCHEDULES_UNAVAILABLE'];$stat=lstat($path);if(!$stat||($stat['mode']&0170000)!==0100000||!is_readable($path))return['complete'=>false,'schedules'=>[],'reason'=>'NATIVE_SCHEDULES_UNAVAILABLE'];$bytes=file_get_contents($path,false,null,0,1048577);return$bytes===false?['complete'=>false,'schedules'=>[],'reason'=>'NATIVE_SCHEDULES_UNAVAILABLE']:btrdMaintenanceSchedulesParse($bytes);
}
/** Files that only save work stay in RAM; a reboot rebuilds them. */
function btrdVolatileDirectory(array $ctx): string {
 if(!isset($ctx['paths']['volatile']))return btrdRunDirectory($ctx,'volatile');
 btrdStateAvailable($ctx);$path=$ctx['paths']['volatile'];
 if(!file_exists($path)&&!is_link($path)&&!@mkdir($path,0700)){clearstatcache(true,$path);if(!is_dir($path))btrdFail('STATE_UNAVAILABLE','Cannot create the private runtime folder');}
 btrdStateAncestors(dirname($path));btrdPrivateDirectory($path);return$path;
}
/** Warning when a filesystem has snapshots but the newest was older than the configured age when they were read: what other programs made since is not known. */
function btrdSnapshotAgeIssue(array $alerts,array $filesystem,int $now): ?array {
 if(($alerts['snap_max_days_alert']??0)<=0||($filesystem['checked']??false)!==true)return null;if(is_int($filesystem['checked_at']??null))$now=min($now,$filesystem['checked_at']);
 $newest=0;foreach($filesystem['subvolumes']??[]as$object){if(($object['ro']??false)!==true)continue;$sec=$object['otime']['sec']??null;if(is_int($sec)&&$sec>$newest)$newest=$sec;}
 $days=$alerts['snap_max_days_alert'];return$newest>0&&$now-$newest>$days*86400?['key'=>$filesystem['fsid'].':snapshot-age','code'=>'SNAPSHOT_AGE','message'=>$filesystem['mountpoint'].': newest snapshot is older than '.$days.' days','severity'=>'warning']:null;
}
/** An error code or the message of a job as a short sentence part, fit for a notification. */
function btrdReasonWords(string $code,mixed $message=null): string {
 $text=is_string($message)?trim((string)preg_replace('/[\x00-\x1F\x7F]+/',' ',btrdRedact($message))):'';
 if($text==='')$text=match(true){
  $code==='FILESYSTEM_ABSENT'=>'The filesystem is not mounted',
  str_starts_with($code,'GRANT_')=>'The permission for scheduled runs no longer matches: review it and turn it on again',
  $code==='TIMEZONE_UNAVAILABLE'=>'Its timezone is not available on this server',
  $code==='INVALID_TIMING'=>'Its schedule is not valid',
  default=>ucfirst(strtolower(str_replace('_',' ',$code))),
 };
 return rtrim(preg_match('/^.{0,300}/us',$text,$cut)?$cut[0]:substr($text,0,300),'. ');
}
/** The number of digits of a counter is its step: 1+, 10+, 100+, … A new step or a new kind of error is news, a slow rise is not. */
function btrdDeviceErrorIssue(array $devices,string $mountpoint,string $warning): array {
 $lines=[];$marks=[];foreach($devices as$device){$counts=[];foreach($device['stats']??[]as$label=>$value){if((string)$value==='0')continue;$counts[]=$label.' '.$value;$marks[]=$mountpoint.': '.$warning.' '.($device['devid']??'').' '.$label.' '.strlen((string)$value);}
  if($counts)$lines[]=($device['path']??'device '.($device['devid']??'?')).': '.implode(', ',$counts);}
 return$lines?['message'=>$mountpoint.': '.$warning.' ('.implode('; ',$lines).')','mark'=>$marks,'legacy'=>$mountpoint.': '.$warning]:[];
}
/**
 * Failed and unrecovered jobs, named by their definition and reason. A failure that a later run of the same
 * definition completed is closed. The mark leaves the job out, so the same failure again is no news while it is open.
 */
function btrdJobIssues(array $jobs,array $definitions,array $results): array {
 $named=array_column($definitions,null,'id');$done=[];foreach($results as$row){$id=$row['definition_id']??null;if(is_string($id)&&($row['state']??null)==='completed')$done[$id]=max($done[$id]??0,$row['created']??0);}
 $issues=[];foreach($jobs as$job){if(!in_array($job['state'],['recovery_required','failed'],true))continue;
  $code=$job['error']??strtoupper($job['state']);$stopped=($job['error']??null)==='HOOK_APP_STOPPED';$id=$job['definition_id']??null;$definition=is_string($id)?($named[$id]??null):null;
  // A later run closed it, or its definition is gone and with it anything to do about it.
  if($job['state']==='failed'&&!$stopped&&is_string($id)&&($definition===null||($done[$id]??0)>($job['created']??0)))continue;
  $subject=$definition===null?ucfirst(str_replace('-',' ',$job['type'])).' job':(($definition['kind']??'policy')==='replication'?'Replication "'.btrdReplicationAlertName($definition).'"':'Snapshot policy "'.($definition['name']??'').'"');
  $issue=['key'=>'job:'.$job['id'],'code'=>$code,'message'=>$stopped?$job['error_message'].' (job '.$job['id'].')':$subject.': '.btrdReasonWords($code,$job['error_message']??null).($definition===null?' (job '.$job['id'].')':'').'.','job_id'=>$job['id'],'severity'=>'warning'];
  $issue['legacy']=$stopped?$issue['message']:$job['type'].' requires attention: '.$job['id'];
  $issue['mark']=$definition!==null&&$job['state']==='failed'&&!$stopped?'definition:'.$id.':'.$code:'job:'.$job['id'].':'.$code;
  if(in_array($job['notified']['finish']??null,['warning','alert'],true))$issue['announced']=true;
  $issues[]=$issue;
 }
 return$issues;
}
/**
 * Why scheduled runs do not start. A state that cannot be saved is one issue at once. Any other reason is reported
 * when it has lasted longer than the missed-run limit of its definition, or as soon as a run is missed: one
 * notification with the reason, not two.
 */
function btrdBlockedIssues(array $definitions,array $blocked,int $now,int $resumed,array $missed=[]): array {
 $issues=[];foreach($definitions as$definition){$row=$blocked[$definition['id']]??null;if($row===null||($definition['enabled']??false)!==true)continue;
  if($row['code']==='STATE_UNAVAILABLE'){$issues['state']=['key'=>'system:state','code'=>'STATE_NOT_WRITABLE','message'=>'Scheduled runs are not starting: BTRFS Director cannot save its state on the boot device (/boot). It may be full or read-only.','severity'=>'error'];continue;}
  $limit=btrdReplicationMissedLimitSeconds($definition);if($limit===null||($definition['missed_alert']??true)===false||!in_array($definition['id'],$missed,true)&&$now-max($row['since'],$resumed,$definition['grant']['created_at']??0)<=$limit)continue;
  $replication=($definition['kind']??'policy')==='replication';
  $issues[]=['key'=>($replication?'replication:':'policy:').$definition['id'].':blocked-run','code'=>$row['code'],'message'=>($replication?'Replication "'.btrdReplicationAlertName($definition):'Snapshot policy "'.($definition['name']??'')).'": scheduled runs do not start (limit: '.btrdMissedLimitText($limit).'). '.btrdReasonWords($row['code']).'.','severity'=>'warning','definition_id'=>$definition['id']];
 }
 return array_values($issues);
}
/** Built from the stored check results and the state; no disk is read. */
function btrdOverview(array $ctx): array {
 $inventory=btrdStoredInventory($ctx);$alerts=btrdAlertPreferences($ctx);$data=['schema'=>1,'timestamp'=>$inventory['checked_at'],'checked_at'=>$inventory['checked_at'],'complete'=>$inventory['complete'],'filesystems'=>[],'issues'=>[],'maintenance_schedules'=>btrdMaintenanceSchedules($ctx),'protection'=>[]];foreach($inventory['issues']as$issue)$data['issues'][]=$issue+['key'=>'inventory:'.($issue['mountpoint']??'unknown')];foreach($inventory['filesystems']as$fs){if(!$fs['checked'])continue;$row=['fsid'=>$fs['fsid'],'mountpoint'=>$fs['mountpoint'],'health'=>$fs['diagnostics']['health']??'unknown'];
  if(!isset($fs['diagnostics']['spaces'])){$row['reason']=$fs['diagnostics']['reason']??'DIAGNOSTICS_UNKNOWN';$data['issues'][]=['key'=>$fs['fsid'].':diagnostics','code'=>'DIAGNOSTICS_UNKNOWN','message'=>$fs['mountpoint'].': native health is unknown','severity'=>'warning'];}
  else{$row['diagnostics']=$fs['diagnostics'];$full=[];foreach($fs['diagnostics']['spaces']as$space){$critical=($space['space_level']??null)==='critical'||((!isset($space['space_level']))&&($space['pressure']??false)===true);if($critical)$full[$space['kind'].' space is at least '.($space['level_threshold']??$alerts['space_critical_percent']).'% used']??=$space['flags'];}
   // Critical space is one issue: SPACE_PRESSURE stands for its warning line.
   foreach($fs['diagnostics']['warnings']as$warning)if(!isset($full[$warning]))$data['issues'][]=($warning==='Nonzero device error counters'?btrdDeviceErrorIssue($fs['diagnostics']['devices']??[],$fs['mountpoint'],$warning):[])+['key'=>$fs['fsid'].':'.hash('sha256',$warning),'code'=>'FILESYSTEM_WARNING','message'=>$fs['mountpoint'].': '.$warning,'severity'=>$warning==='Missing device'?'error':'warning'];foreach($full as$text=>$flags)$data['issues'][]=['key'=>$fs['fsid'].':space:'.$flags,'code'=>'SPACE_PRESSURE','message'=>$fs['mountpoint'].': '.$text,'severity'=>'error'];if(($issue=btrdSnapshotAgeIssue($alerts,$fs,($ctx['clock'])()))!==null)$data['issues'][]=$issue;}
  if(isset($fs['health_unread_since']))$data['issues'][]=['key'=>$fs['fsid'].':health-unread','code'=>'HEALTH_UNREAD','message'=>'Health of '.$fs['mountpoint'].' has not been read since '.date('Y-m-d H:i',$fs['health_unread_since']).'.','mark'=>$fs['mountpoint'].': health not read','severity'=>'warning'];
  $data['filesystems'][]=btrdScrubOverview($ctx,$row,$data['issues']);}
 $jobs=btrdStateList($ctx,'jobs');$definitions=btrdStateList($ctx,'definitions');$results=array_merge($jobs,function_exists('btrdLastResults')?btrdLastResults($ctx):[]);array_push($data['issues'],...btrdJobIssues($jobs,$definitions,$results),...btrdPlanIssues($ctx));foreach($definitions as$definition)if(($definition['enabled']??false)!==true&&isset($definition['binding_blocked']))$data['issues'][]=['key'=>'definition:'.$definition['id'].':blocked','code'=>$definition['binding_blocked'],'message'=>'Schedule "'.$definition['name'].'" was turned off: '.($definition['binding_blocked']==='RECOVERY_PENDING'?'an interrupted job of it waits for recovery':'a disk or subvolume it names is no longer where it was').'. Review it and turn it on again.','severity'=>'warning','definition_id'=>$definition['id']];$resumed=btrdStateReadOptional($ctx,'runtime','stop')['changed']??null;$late=function_exists('btrdReplicationAlertIssues')?btrdReplicationAlertIssues($definitions,$results,($ctx['clock'])(),$resumed):[];
 $missed=array_column(array_filter($late,static fn($issue)=>str_ends_with($issue['code'],'_MISSED')),'definition_id');
 $blocked=function_exists('btrdScheduleBlocked')?btrdBlockedIssues($definitions,btrdScheduleBlocked($ctx),($ctx['clock'])(),$resumed??0,$missed):[];array_push($data['issues'],...$blocked);
 // The reason a run does not start stands for what is missed because of it.
 $explained=array_column($blocked,'definition_id');foreach($late as$issue)if(!str_ends_with($issue['code'],'_MISSED')||!in_array($issue['definition_id'],$explained,true))$data['issues'][]=$issue;foreach($definitions as$definition){$latest=null;foreach($results as$job)if(($job['definition_id']??null)===$definition['id']&&($latest===null||($job['updated']??0)>($latest['updated']??0)))$latest=$job;$data['protection'][]=['id'=>$definition['id'],'name'=>$definition['name'],'kind'=>$definition['kind']??'policy','enabled'=>$definition['enabled'],'source'=>$definition['source'],'missed_alert'=>$definition['kind']==='replication'?($definition['missed_alert']??true)!==false:null,'last_job'=>$latest===null?null:array_intersect_key($latest,array_flip(['id','state','updated']))];}
 $data['notifications_off']=!$alerts['notifications_enabled']&&in_array(true,array_column($definitions,'enabled'),true);
 foreach($data['issues']as&$issue)if(isset($issue['message']))$issue['message']=btrdMonitorText($issue['message']);unset($issue);
 // What a "finished" notification says is not sent a second time as a problem; it stays on the page.
 foreach($data['issues']as&$issue){if(($issue['code']??null)==='SCRUB_UNCORRECTABLE'&&(btrdStateReadOptional($ctx,'scrubs',strtok($issue['key'],':'))['uncorrectable_sent']??false)===true)$issue['announced']=true;}unset($issue);
 $data['alerts']=array_map(static fn($issue)=>$issue+['link'=>'/Main/BTRFSDirector'],$data['issues']);$history=function_exists('btrdMaintenanceHistory')?btrdMaintenanceHistory($ctx):['entries'=>[]];$data['maintenance_history']=$history['entries'];if(isset($history['warning']))$data['maintenance_history_warning']=$history['warning'];return$data+['cached'=>true];
}

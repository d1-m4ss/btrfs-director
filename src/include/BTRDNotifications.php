<?php
declare(strict_types=1);
const BTRD_NOTIFY_DEBOUNCE_SECONDS=300;
const BTRD_MONITOR_HISTORY_LIMIT=200;
const BTRD_NOTIFY_SECONDS=8;
function btrdMissedLimitText(int $seconds): string {
 $hours=intdiv($seconds,3600);$plural=static fn(int $n,string $unit): string=>$n.' '.$unit.($n===1?'':'s');
 if($hours<48)return$plural($hours,'hour');
 return$plural(intdiv($hours,24),'day').($hours%24>0?' '.$plural($hours%24,'hour'):'');
}
/** Longest scheduled gap plus 25%, at least one hour, rounded up to whole hours. */
function btrdReplicationMissedLimitSeconds(array $definition): ?int {
 $timing=$definition['timing']??[];$frequency=$timing['frequency']??'';
 $gap=match($frequency){
  'frequent'=>max(1,(int)($timing['interval']??1))*60,
  'hourly'=>3600,
  'daily'=>86400,
  'weekly'=>7*86400,
  'monthly'=>31*86400,
  'yearly'=>366*86400,
  default=>null,
 };
 if($gap===null)return null;
 $limit=max(3600,$gap+intdiv($gap+3,4));
 return intdiv($limit+3599,3600)*3600;
}
function btrdLocalRefLabel(array $ref): string {
 $path=btrdPathTokenDecode($ref['path_token']??'');if($path!=='')return$path;
 $root=is_array($ref['mount_identity']??null)?($ref['mount_identity']['root_token']??null):null;
 if(!is_string($root)&&is_string($ref['root_token']??null))$root=$ref['root_token'];
 if(is_string($root)&&$root!==''){ $bytes=base64_decode(strtr($root,'-_','+/'),true);if(is_string($bytes)&&str_starts_with($bytes,'/')&&!str_contains($bytes,"\0"))return$bytes; }
 return'';
}
function btrdReplicationAlertName(array $definition): string {
 $name=trim((string)($definition['name']??''));
 if($name!==''&&!in_array(strtolower($name),['replication','replication job'],true))return$name;
 $source=btrdPathTokenDecode($definition['source']['path_token']??'');if($source==='')$source='filesystem root';
 $targets=[];foreach($definition['targets']??[]as$target){if(($target['type']??'')==='local'){$path=btrdLocalRefLabel($target['ref']??[]);$targets[]=$path===''?'local filesystem':$path;}else$targets[]='SSH receiver';}
 return$targets?$source.' → '.implode(', ',array_values(array_unique($targets))):$source;
}
/**
 * Per-definition missed/failed issues of replications and snapshot policies; queued or running work is suppressed
 * while it is young. A failed policy run is already reported by its job, so a policy only reports what is missing.
 * Time counts from the last verified run, but not from before $resumed (the plugin started) or before the definition
 * was enabled: after a pause the first due run has its chance first. Without any verified run it counts from the enable.
 */
function btrdReplicationAlertIssues(array $definitions,array $jobs,int $now,?int $resumed=null): array {
 $issues=[];
 foreach($definitions as$definition){$kind=$definition['kind']??'policy';$prefix=$kind==='replication'?'REPLICATION':'POLICY';if(!in_array($kind,['policy','replication'],true)||($definition['enabled']??false)!==true||($definition['missed_alert']??true)===false)continue;$limit=btrdReplicationMissedLimitSeconds($definition);if($limit===null)continue;$armed=max($resumed??0,$definition['grant']['created_at']??0);
  $latest=null;$lastVerified=null;
  foreach($jobs as$job){if(($job['definition_id']??null)!==($definition['id']??null)||($job['type']??null)!==$kind)continue;$updated=$job['updated']??$job['created']??0;if($latest===null||$updated>($latest['updated']??$latest['created']??0))$latest=$job;
   if(($job['state']??null)==='completed'){$finished=$job['finished_at']??$job['updated']??$job['created']??null;if(is_int($finished)&&($lastVerified===null||$finished>$lastVerified))$lastVerified=$finished;}
  }
  $state=$latest['state']??null;
  if(in_array($state,['queued','running'],true)){$activeAt=max($armed,$latest['started_at']??$latest['created']??$latest['updated']??$now);if($now-$activeAt<=$limit)continue;$issues[]=['key'=>$kind.':'.$definition['id'].':unverified','code'=>$prefix.'_UNVERIFIED','message'=>($kind==='replication'?'Replication "'.btrdReplicationAlertName($definition):'Snapshot policy "'.($definition['name']??'')).'": scheduled run is still '.($state==='queued'?'waiting':'running').' longer than expected (limit: '.btrdMissedLimitText($limit).').','severity'=>'warning','definition_id'=>$definition['id']];continue;}
  $subject=btrdReplicationAlertName($definition);
  if($kind==='replication'&&in_array($state,['failed','recovery_required'],true)){$reason=(string)($latest['error']??$state??'');$issues[]=['key'=>'replication:'.$definition['id'].':unverified','code'=>'REPLICATION_UNVERIFIED','message'=>'Replication "'.$subject.'": last run not verified. '.btrdReasonWords($reason,$latest['error_message']??null).'.','severity'=>'warning','definition_id'=>$definition['id'],'mark'=>'replication:'.$definition['id'].':unverified:'.$reason,'legacy'=>'Replication "'.$subject.'": last run not verified'.($reason!==''?'. '.$reason.'.':'.')];continue;}
  // Never verified: counted from when it was turned on. A failed run is already reported.
  if($lastVerified===null&&(!isset($definition['grant']['created_at'])||in_array($state,['failed','recovery_required'],true)))continue;
  $from=max($lastVerified??0,$armed);
  // A month without day 29 to 31, or a year without 29 February, has no slot: the limit does not run over that time.
  if(in_array($definition['timing']['frequency']??'',['monthly','yearly'],true))try{$slot=btrdScheduleNext(['timing'=>$definition['timing']],$from+1)['scheduled_at']??null;
    if($slot!==null){$gap=($definition['timing']['frequency']==='monthly'?31:366)*86400;
     if($lastVerified===null){if($from<=$now&&$slot>$now)continue;if($slot<=$now)$from=$slot;}else$from=max($from,min($slot-$gap,$now));}
   }catch(BTRDException){}
  $age=$from>$now?$from-$now:$now-$from;
  if($age>$limit)$issues[]=['key'=>$kind.':'.$definition['id'].':missed','code'=>$prefix.'_MISSED','message'=>($kind==='replication'?'Replication "'.$subject.'": no verified copy':'Snapshot policy "'.($definition['name']??'').'": no snapshot').' for longer than expected (limit: '.btrdMissedLimitText($limit).').','severity'=>'warning','definition_id'=>$definition['id']];
 }
 return$issues;
}
function btrdMonitorGroupForIssue(array $issue,array $filesystems): array {
 $key=(string)($issue['key']??'');
 foreach($filesystems as$fs){$id=(string)($fs['fsid']??'');if($id!==''&&str_starts_with($key,$id.':'))return[$id,(string)($fs['mountpoint']??$id)];}
 if(isset($issue['job_id']))return['jobs','Jobs'];
 if(in_array($issue['code']??null,['REPLICATION_MISSED','REPLICATION_UNVERIFIED'],true)||str_starts_with($key,'replication:'))return['replication','Replication'];
 if(str_starts_with($key,'policy:'))return['policy','Snapshot policies'];
 return['system','Storage'];
}
function btrdMonitorFingerprint(string $severity,array $reasons): string {return hash('sha256',json_encode([$severity,$reasons],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE));}
/** File names are bytes: what is stored, hashed and shown is valid UTF-8. */
function btrdMonitorText(mixed $text): string {return json_decode((string)json_encode((string)$text,JSON_INVALID_UTF8_SUBSTITUTE));}
function btrdMonitorGroups(array $overview,bool $quiet=true): array {
 $filesystems=is_array($overview['filesystems']??null)?$overview['filesystems']:[];$issues=is_array($overview['issues']??null)?$overview['issues']:[];
 $groups=[];
 // The text is what is sent; the mark is what is compared, so that a changing number is not news by itself. The
 // legacy text is what version 2026.12.27.3 stored.
 foreach($issues as$issue){if(!is_array($issue)||($issue['announced']??false)===true&&$quiet)continue;[$id,$label]=btrdMonitorGroupForIssue($issue,$filesystems);$label=btrdMonitorText($label);$message=btrdMonitorText($issue['message']??$issue['code']??'Storage problem');$group=$groups[$id]??['severity'=>'warning','reasons'=>[],'marks'=>[],'legacy'=>[]];$group['label']=$label;$group['reasons'][]=$message;array_push($group['marks'],...array_map('btrdMonitorText',(array)($issue['mark']??$message)));$group['legacy'][]=btrdMonitorText($issue['legacy']??$message);if(($issue['severity']??'warning')==='error')$group['severity']='error';$groups[$id]=$group;}
 foreach($groups as&$group){foreach(['reasons','marks','legacy']as$key){$group[$key]=array_values(array_unique($group[$key]));sort($group[$key],SORT_STRING);}$group['fingerprint']=btrdMonitorFingerprint($group['severity'],$group['marks']);}unset($group);
 return$groups;
}
/**
 * Unraid saves a notification first and then waits for mail and every agent. The script has its own time limit; after
 * that it counts as sent, because sending it again would only repeat the saved one. Its file is named after the event
 * and the second, and a second one in that second is dropped without an error: the next one waits for the next second.
 */
function btrdMonitorSendNotification(array $ctx,string $label,string $severity,array $reasons): bool {
 return btrdNotify($ctx,'BTRFS '.$label.': '.($severity==='error'?'Error':'Warning'),'BTRFS '.$label.' requires attention.',implode("\n",$reasons),$severity==='error'?'alert':'warning');
}
/** One notification through Unraid; $importance is normal, warning or alert. */
function btrdNotify(array $ctx,string $subject,string $description,string $message,string $importance): bool {
 static $last=null;
 // Bounded: a clock that stands still must not hang the pass.
 for($i=0;$last!==null&&$i<100&&($ctx['clock'])()===$last;$i++)($ctx['wait']??static fn()=>usleep(20000))();
 if(btrdStopRequested($ctx)||!isset($ctx['process'])||!is_callable($ctx['process']))return false;
 $argv=['/usr/local/emhttp/webGui/scripts/notify','-e','BTRFS Director','-s',btrdMonitorText($subject),'-d',btrdMonitorText($description),'-m',btrdMonitorText($message),'-i',$importance,'-l','/Main/BTRFSDirector'];
 try{$result=($ctx['process'])($argv,'',['timeout'=>BTRD_NOTIFY_SECONDS,'max_output'=>65536]);return is_array($result)&&($result['exit']??1)===0;}
 catch(Throwable$error){if(!($error instanceof BTRDException)||$error->errorCode!=='PROCESS_LIMIT')return false;error_log('BTRD_NOTIFY_AGENT_TIMEOUT');return true;}
 finally{$last=($ctx['clock'])();}
}
function btrdMonitorStateNormalize(?array $stored): array {
 $state=$stored??['schema'=>1,'fingerprints'=>[],'notifications'=>[],'history'=>[]];$state['marks']??=[];
 foreach(['fingerprints','notifications','history','marks']as$key)if(!is_array($state[$key]??null))$state[$key]=[];
 if(!is_array($state['fingerprints']))$state['fingerprints']=[];
 foreach($state['history']as$key=>$entry)if(!is_array($entry))unset($state['history'][$key]);
 $state['history']=array_values($state['history']);
 return$state;
}
/**
 * A filesystem that was not checked cannot say that its open problem is gone, but something new about it (a scrub that
 * found errors) is still news: it is added to what is open. Null when there is nothing new.
 */
function btrdMonitorUnchecked(array $group,string $id,array $history,?array $marks=null): ?array {
 $last=btrdMonitorLast($history,$id);
 if($last===null||!is_array($last['reasons']??null))return null;
 $known=static fn($text)=>!str_ends_with((string)$text,': native health is unknown');
 $news=array_filter($marks===null?array_diff($group['legacy'],$last['reasons']):array_diff($group['marks'],$marks),$known);if(!$news)return null;
 $reasons=array_values(array_unique(array_merge($last['reasons'],array_filter(array_diff($group['reasons'],$last['reasons']),$known))));sort($reasons,SORT_STRING);$group['reasons']=$group['legacy']=$reasons;
 $marks=array_values(array_unique(array_merge($marks??$last['reasons'],$news)));sort($marks,SORT_STRING);$group['marks']=$marks;
 if(($last['severity']??null)==='error')$group['severity']='error';$group['fingerprint']=btrdMonitorFingerprint($group['severity'],$marks);return$group;
}
/** The newest history entry of a group: what is open for it. */
function btrdMonitorLast(array $history,string $id): ?array {
 $last=null;foreach($history as$entry)if(($entry['group']??null)===$id)$last=$entry;return$last;
}
/**
 * Reasons that only disappeared (a job record that expired, one of two problems solved) are no news. A state written
 * before marks existed is compared by its texts, so that an upgrade sends nothing that was already sent.
 */
function btrdMonitorNothingNew(array $group,array $state,string $id,string $old): bool {
 $last=btrdMonitorLast($state['history'],$id);$marks=$state['marks'][$id]??null;$open=$marks??$last['reasons']??null;
 if(!is_array($open))return$old===btrdMonitorFingerprint($group['severity'],$group['legacy']);
 if($group['severity']==='error'&&($last['severity']??$state['notifications'][$id]['severity']??null)!=='error')return false;
 return!array_diff($marks===null?$group['legacy']:$group['marks'],$open);
}
/** Monitor state lives on the boot flash. When that is full or read-only it is kept in RAM until a write works again. */
function btrdMonitorFallback(array $ctx): string {return btrdRunDirectory($ctx,'monitor-ram').'/state.json';}
function btrdMonitorReadState(array $ctx): ?array {
 $copy=btrdMonitorFallback($ctx);clearstatcache(true,$copy);
 if(is_file($copy)){btrdPrivateFile($copy);$data=json_decode((string)file_get_contents($copy),true);if(is_array($data))return$data;}
 return btrdStateReadOptional($ctx,'monitor','state');
}
/** A damaged state is kept under another name and alerts go on; when that fails the next state stays in RAM. */
function btrdMonitorSetAside(array $ctx): void {
 $file=btrdStatePath($ctx,'monitor','state');if(!@rename($file,$file.'.corrupt-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6))))error_log('BTRD_MONITOR_STATE_DAMAGED');
}
function btrdMonitorWriteState(array $ctx,array $record): void {
 $copy=btrdMonitorFallback($ctx);
 try{btrdStateCas($ctx,'monitor','state',btrdStateReadOptional($ctx,'monitor','state')['revision']??0,$record);}
 catch(BTRDException$error){error_log('BTRD_MONITOR_STATE_IN_MEMORY '.$error->errorCode);btrdWritePrivateText($copy,btrdCanonical($record));return;}
 clearstatcache(true,$copy);if(is_file($copy))@unlink($copy);
}
/** Serialize the whole monitor pass, including inventory refresh and transition evaluation. */
function btrdMonitorLocked(array $ctx,callable $work): array {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.monitor');
 try{if(!flock($gate,LOCK_EX|LOCK_NB))return['skipped'=>'busy','busy'=>true,'sent'=>[]];return$work();}
 finally{flock($gate,LOCK_UN);fclose($gate);}
}
function btrdMonitorNotificationsLocked(array $ctx,array $overview): array {
 $now=($ctx['clock'])();$groups=btrdMonitorGroups($overview);$labels=[];foreach($overview['filesystems']??[]as$fs)if(is_array($fs)&&is_string($fs['fsid']??null)&&is_string($fs['mountpoint']??null))$labels[$fs['fsid']]=$fs['mountpoint'];
 try{$stored=btrdMonitorReadState($ctx);}catch(BTRDException$error){if($error->errorCode!=='STATE_CORRUPT')throw$error;btrdMonitorSetAside($ctx);$stored=null;}
 $rawHistory=$stored['history']??null;$corruptState=$stored!==null&&(!is_array($stored['fingerprints']??null)||!is_array($stored['notifications']??null)||!is_array($rawHistory)||count(array_filter($rawHistory,'is_array'))!==count($rawHistory));$state=btrdMonitorStateNormalize($stored);$dirty=$corruptState;$sent=[];$skipped=[];
 $checked=[];foreach($overview['filesystems']??[]as$fs)if(is_array($fs)&&is_string($fs['fsid']??null)&&!isset($fs['reason']))$checked[$fs['fsid']]=true;
 $known=array_keys($state['fingerprints']);
 // Only a filesystem that was checked can say that its problem is gone; not checked, not mounted or a failed check keeps it.
 $fixed=['jobs'=>'Jobs','replication'=>'Replication','policy'=>'Snapshot policies','system'=>'Storage'];
 foreach($known as$id)if(!isset($fixed[$id])&&!isset($checked[$id])){$news=isset($groups[$id])?btrdMonitorUnchecked($groups[$id],(string)$id,$state['history'],$state['marks'][$id]??null):null;if($news===null)unset($groups[$id]);else$groups[$id]=$news;}
 elseif(!isset($groups[$id]))$groups[$id]=['label'=>$labels[$id]??$fixed[$id]??'Filesystem','severity'=>'ok','reasons'=>[],'fingerprint'=>null];
 foreach($groups as$id=>$group){$old=$state['fingerprints'][$id]??null;$new=$group['fingerprint'];if($old===$new)continue;
  if(btrdStopRequested($ctx))break;
  if($new===null){unset($state['fingerprints'][$id],$state['marks'][$id]);$state['history'][]=['time'=>$now,'group'=>$id,'label'=>$group['label'],'severity'=>'ok','reasons'=>[]];$dirty=true;continue;}
  if($old!==null&&btrdMonitorNothingNew($group,$state,(string)$id,$old)){$state['fingerprints'][$id]=$new;$state['marks'][$id]=$group['marks'];$state['history'][]=['time'=>$now,'group'=>$id,'label'=>$group['label'],'severity'=>$group['severity'],'reasons'=>$group['reasons']];$dirty=true;continue;}
  $last=$state['notifications'][$id]??null;
  // A rolled-back wall clock must not bypass the same-severity debounce; a mark from a clock that was far ahead must not
  // silence the group until then, so the window reaches no further forward than back.
  $recent=is_array($last)&&is_int($last['time']??null)&&abs($now-$last['time'])<BTRD_NOTIFY_DEBOUNCE_SECONDS;
  if($recent&&($last['severity']??null)===$group['severity']){$skipped[]=$id;continue;}
  if(!btrdMonitorSendNotification($ctx,$group['label'],$group['severity'],$group['reasons'])){$skipped[]=$id;continue;}
  $state['fingerprints'][$id]=$new;$state['marks'][$id]=$group['marks'];$state['notifications'][$id]=['time'=>$now,'severity'=>$group['severity']];$state['history'][]=['time'=>$now,'group'=>$id,'label'=>$group['label'],'severity'=>$group['severity'],'reasons'=>$group['reasons']];$sent[]=$id;$dirty=true;
 }
 if(count($state['history'])>BTRD_MONITOR_HISTORY_LIMIT)$state['history']=array_slice($state['history'],-BTRD_MONITOR_HISTORY_LIMIT);
 if($dirty)btrdMonitorWriteState($ctx,['schema'=>1,'fingerprints'=>$state['fingerprints'],'marks'=>$state['marks'],'notifications'=>$state['notifications'],'history'=>$state['history']]);
 return['sent'=>$sent,'skipped'=>$skipped,'busy'=>false];
}
function btrdMonitorNotifications(array $ctx,array $overview): array {
 try{return btrdMonitorLocked($ctx,static fn()=>btrdMonitorNotificationsLocked($ctx,$overview));}
 catch(BTRDException $error){return['error'=>$error->errorCode,'sent'=>[]];}
}
/** Background checks run only for media groups whose refresh interval is enabled in Settings. */
function btrdMonitorRefreshDue(array $ctx): array {
 $inventory=btrdStoredInventory($ctx);$refresh=btrdRefreshPreferences($ctx);$now=($ctx['clock'])();$due=['ssd'=>[],'hdd'=>[]];$ages=[];
 foreach($inventory['filesystems']??[]as$fs){$media=$fs['media']??'unknown';$group=$media==='ssd'?'ssd':($media==='hdd'?'hdd':null);if($group===null)continue;$interval=$group==='ssd'?$refresh['refresh_ssd']:$refresh['refresh_hdd'];if($interval<=0)continue;// A failed check is no check, but it counts as an attempt for the timer.
  $last=$fs['stale']['since']??$fs['checked_at']??null;if(is_int($last)&&$last<=$now&&$now-$last<$interval)continue;$due[$group][]=$fs['mountpoint'];$ages[$group]=$interval;}
 $checked=[];foreach(['ssd','hdd']as$group){if(!$due[$group]||btrdStopRequested($ctx))continue;try{btrdRefresh($ctx,$due[$group],$ages[$group]);$checked[]=$group;}catch(Throwable $error){error_log('BTRD_MONITOR_REFRESH_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));}}
 return$checked;
}
function btrdMonitorPass(array $ctx): array {
 // Health and space are kept current for the page too, also with notifications off.
 btrdHealthRefresh($ctx);
 $alerts=btrdAlertPreferences($ctx);
 // Also with notifications off: an event is marked then, and not sent later.
 if(($alerts['notifications_enabled']??false)!==true){btrdAnnounceQuietly($ctx);return['enabled'=>false,'sent'=>[]];}
 if(btrdStopRequested($ctx))return['enabled'=>true,'stopped'=>true,'sent'=>[]];
 return btrdMonitorLocked($ctx,static function()use($ctx): array{
  // Check runtime admission briefly before touching disks, but never hold it across checks:
  // a stop or upgrade waits at most 30 s for the exclusive lifecycle lock.
  $admission=btrdLifecycleSharedEnter($ctx);btrdLifecycleSharedLeave($admission);
  $checked=btrdMonitorRefreshDue($ctx);
  // Right before the overview, and after a "finished" that is being sent: the same failure is not sent twice.
  btrdAnnounceQuietly($ctx,5);
  $admission=btrdLifecycleSharedEnter($ctx);
  try{$overview=btrdOverview($ctx);}finally{btrdLifecycleSharedLeave($admission);}
  // Notifications go out without the admission: an agent can take seconds and a stop must not wait for it. The
  // monitor lock already serializes the passes.
  return['enabled'=>true,'checked'=>$checked]+btrdMonitorNotificationsLocked($ctx,$overview);
 });
}
function btrdMaintenanceHistory(array $ctx): array {
 try{$state=btrdMonitorStateNormalize(btrdMonitorReadState($ctx));}catch(BTRDException){return['entries'=>[],'warning'=>'Maintenance history is unreadable; current diagnostics remain independent.'];}
 $entries=$state['history'];return['entries'=>array_slice(array_reverse($entries),0,50)];
}

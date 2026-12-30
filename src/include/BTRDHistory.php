<?php
declare(strict_types=1);
function btrdJobGroup(array $job): string {
 return in_array($job['state'],['queued','running'],true)?'active':($job['state']==='completed'||($job['state']==='cancelled'&&in_array($job['error']??null,['TURNED_OFF','SCHEDULE_WAITING'],true))?'completed':'needs_attention');
}
function btrdJobSelected(array $job,array $query): bool {
 if(isset($query['state'])&&$job['state']!==$query['state'])return false;if(isset($query['type'])&&$query['type']!=='all'&&$job['type']!==$query['type'])return false;return!isset($query['group'])||$query['group']==='all'||btrdJobGroup($job)===$query['group'];
}
/** The code that says why a finished run left old snapshots undeleted, or null. */
function btrdCleanupWarning(array $job): ?string {
 if(isset($job['remembered']))return$job['cleanup_warning']??null;
 if(($job['state']??null)!=='completed')return null;$retention=null;
 foreach($job['stages']??[]as$stage){if(($stage['name']??null)==='retention-unverified')return'RETENTION_UNVERIFIED';if(($stage['name']??null)==='result')$retention=$stage['evidence']['retention']??null;}
 if(!is_array($retention))return null;foreach($retention['warnings']??[]as$warning)if(($warning['code']??null)==='RETENTION_REQUIRED')return'RETENTION_REQUIRED';
 if(($retention['blocked']??false)!==true)return null;if(isset($retention['code']))return(string)$retention['code'];
 foreach($retention['targets']??[]as$target)if(($target['reachable']??true)!==true||($target['parent_known']??true)!==true)return(string)($target['code']??'COMMON_PARENT_UNVERIFIED');
 return'COMMON_PARENT_UNVERIFIED';
}
/** Whether the ZIP a job prepared is still there and until when; a record that cannot be read offers no download. */
function btrdJobArtifact(array $ctx,array $job): ?array {
 $id=null;foreach($job['stages']??[]as$stage)$id=$stage['evidence']['artifact_id']??$id;if(!is_string($id)||!preg_match('/^[a-f0-9]{48}$/D',$id))return null;
 try{$record=btrdStateReadOptional($ctx,'artifact_records',$id);}catch(BTRDException){$record=null;}
 $state=$record===null?'removed':($record['state']??'complete');
 // A restart empties RAM; the record on the flash still names the ZIP.
 if($state==='complete'&&!is_file(btrdRunPath($ctx).'/artifacts/'.$id.'.zip'))$state='expired';
 return['id'=>$id,'state'=>$state,'expires'=>(int)($record['expires']??0)];
}
function btrdHistory(array $ctx,array $query): array {
 btrdFields($query,['offset','limit','state','type','group','sort']);btrdArchiveExpire($ctx);if(function_exists('btrdDiffExpire'))btrdDiffExpire($ctx);$sort=$query['sort']??'newest';if(!in_array($sort,['newest','oldest','attention'],true))btrdFail('INVALID_INPUT','Invalid history order');$offset=$query['offset']??0;$limit=$query['limit']??50;if(!is_int($offset)||$offset<0||!is_int($limit)||$limit<1||$limit>100)btrdFail('INVALID_INPUT','Invalid history page');foreach(['state','type','group']as$key)if(isset($query[$key])&&(!is_string($query[$key])||!preg_match('/^[a-z][a-z0-9_-]{0,47}$/D',$query[$key])))btrdFail('INVALID_INPUT','Invalid history filter');$active=[];$history=[];$running=0;
 $all=btrdStateList($ctx,'jobs');foreach($all as$job){$job=btrdJobValidate($job);if(btrdJobGroup($job)==='active')++$running;if(!btrdJobSelected($job,$query))continue;if(in_array($job['state'],['queued','running','recovery_required'],true))$active[]=$job;else$history[]=$job;}
 // A queued job says what it waits for: a long job that keeps its lock, or else the job the queue is busy with.
 $held=btrdHeldJobs($ctx,$all);$busy=null;foreach($all as$job)if($job['state']==='running'&&!in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true)&&!in_array($job['type'],BTRD_CONTROL_JOBS,true))$busy??=$job;
 foreach($active as&$job)if($job['state']==='queued'&&!in_array($job['type'],BTRD_CONTROL_JOBS,true)){$blocker=$held[$job['id']]??$busy;if($blocker!==null)$job['waiting_for']=btrdJobSubject($blocker);elseif(isset($job['waiting']))$job['waiting_for']='another operation that holds the same data';}unset($job);
 // What "Running now" names: the job the queue is busy with, else a long job that runs beside it.
 $current=$busy;if($current===null)foreach($all as$job)if($job['state']==='running'){$current=$job;break;}
 $operation=$current===null?null:['job'=>$current['id'],'label'=>btrdJobSubject($current),'minutes'=>is_int($current['started_at']??null)?intdiv(max(0,($ctx['clock'])()-$current['started_at']),60):null,'blocks'=>$busy!==null];
 // The order is applied before the page is cut, so it holds across pages. As on the page: oldest goes by creation.
 $rank=static fn(array $job):int=>$sort==='attention'&&btrdJobGroup($job)==='needs_attention'?0:1;
 usort($history,static fn($a,$b)=>($sort==='oldest'?($a['created']??0)<=>($b['created']??0):(($rank($a)<=>$rank($b))?:(($b['updated']??0)<=>($a['updated']??0))))?:strcmp($a['id'],$b['id']));$rows=array_slice($history,$offset,$limit);
 // "holds" offers Release retained only where a finished job still pins something.
 $finished=[];foreach($rows as$job)$finished[$job['id']]=$job;foreach($active as$job)if($job['state']==='recovery_required')$finished[$job['id']]=$job;$holds=btrdRetainedHolds($ctx,$finished,$damaged);
 foreach($active as&$job){if(isset($damaged[$job['id']]))$job['problem']='invalid_journal';if(($job['type']??null)==='diff'&&function_exists('btrdDiffJobMeta'))$job['diff']=btrdDiffJobMeta($ctx,$job);}unset($job);
 foreach($rows as&$job){$warning=btrdCleanupWarning($job);if($warning!==null)$job['cleanup_warning']=$warning;}unset($job);
 foreach($rows as&$job){$job['holds']=count($holds[$job['id']]??[]);if(isset($damaged[$job['id']]))$job['problem']='invalid_journal';}unset($job);
 foreach($rows as&$job){$artifact=btrdJobArtifact($ctx,$job);if($artifact!==null)$job['artifact']=$artifact;if(($job['type']??null)==='diff'&&function_exists('btrdDiffJobMeta'))$job['diff']=btrdDiffJobMeta($ctx,$job);}unset($job);
 return['policy'=>btrdJobPreferences($ctx),'active'=>$active,'running'=>$running,'operation'=>$operation,'total'=>count($history),'offset'=>$offset,'limit'=>$limit,'jobs'=>$rows];
}
/**
 * "Delete finished jobs" as in ZFS Director: only job records are removed, never data.
 * Queued or running work and records another record still needs stay. A record awaiting
 * recovery, or whose retained object it alone protects, is never finished work. Other
 * recorded results, and the newest result of each definition, go only with "Everything".
 */
function btrdHistoryDeleteFinished(array $ctx,array $input): array {
 btrdRequireMutationAuth($ctx);btrdFields($input,['group','type','everything']);$everything=($input['everything']??false)===true;$query=$everything?[]:array_intersect_key($input,['group'=>1,'type'=>1]);
 $jobs=[];foreach(btrdStateList($ctx,'jobs')as$job)$jobs[$job['id']]=btrdJobValidate($job);
 $pinned=[];foreach(['scrubs','balances']as$collection)foreach(btrdStateList($ctx,$collection)as$record)foreach(['owner_job_id','active_job_id']as$key)if(is_string($record[$key]??null))$pinned[$record[$key]]=true;
 $latest=[];$definitions=[];foreach(btrdStateList($ctx,'definitions')as$d)$definitions[$d['id']]=true;foreach($jobs as$job){$id=$job['definition_id']??null;if($id!==null&&isset($definitions[$id])&&(!isset($latest[$id])||($job['updated']??0)>($jobs[$latest[$id]]['updated']??0)))$latest[$id]=$job['id'];}$latest=array_flip($latest);
 $holds=btrdRetainedHolds($ctx,$jobs,$damaged);
 $kept=[];$attention=0;$chosen=[];
 foreach($jobs as$id=>$job){
  if(!btrdJobSelected($job,$query))continue;
  if(in_array($job['state'],['queued','running'],true)){$kept['running']=($kept['running']??0)+1;continue;}
  // A damaged journal may name an original, so its record stays.
  if($job['state']!=='recovery_required'&&isset($damaged[$id])){$kept['with a damaged journal']=($kept['with a damaged journal']??0)+1;continue;}
  if($job['state']==='recovery_required'||isset($holds[$id])){++$attention;continue;}
  if(isset($pinned[$id])){$kept['needed by scrub or balance control']=($kept['needed by scrub or balance control']??0)+1;continue;}
  if(!$everything){
   if(btrdDeviceReplaceLeft($job)){$kept['needed to control a replace that may go on (Everything deletes them)']=($kept['needed to control a replace that may go on (Everything deletes them)']??0)+1;continue;}
   if(isset($latest[$id])){$kept['newest result of a policy or replication']=($kept['newest result of a policy or replication']??0)+1;continue;}
  }
  $chosen[$id]=$job['revision'];
 }
 btrdLastResultsRemember($ctx,$jobs,$chosen);$removed=btrdHistoryRemove($ctx,$jobs,$chosen);$deleted=$removed;if(count($chosen)>$removed)$kept['changed during deletion']=count($chosen)-$removed;
 ksort($kept);$message='Deleted '.$deleted.' finished job record(s).'.($kept?' Kept '.array_sum($kept).': '.implode(', ',array_map(static fn($reason,$count)=>$count.' '.$reason,array_keys($kept),$kept)).'.':'').($attention?' Kept '.$attention.' that hold recovery data or retained originals; use Review recovery or Release retained.':'');
 return['deleted'=>$deleted,'message'=>$message];
}
/** Delete one chosen finished job record; never deletes data, running work, recovery/retained holds, damaged journals or scrub/balance control records. */
function btrdHistoryDeleteOne(array $ctx,array $input): array {
 btrdRequireMutationAuth($ctx);btrdFields($input,['job_id'],['job_id']);
 $id=$input['job_id'];if(!is_string($id)||!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$id))btrdFail('INVALID_INPUT','Invalid job identifier');
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$id));
 if(in_array($job['state'],['queued','running'],true))btrdFail('JOB_ACTIVE','This job is still queued or running.');
 $holds=btrdRetainedHolds($ctx,[$id=>$job],$damaged);
 if($job['state']!=='recovery_required'&&isset($damaged[$id]))btrdFail('JOURNAL_DAMAGED','This job has a damaged journal. Use Review damaged journal first.');
 if($job['state']==='recovery_required'||isset($holds[$id]))btrdFail('RECOVERY_REQUIRED','This job holds recovery data or retained originals. Use Review recovery or Release retained first.');
 foreach(['scrubs','balances']as$collection)foreach(btrdStateList($ctx,$collection)as$record)foreach(['owner_job_id','active_job_id']as$key)if(($record[$key]??null)===$id)btrdFail('JOB_PINNED','This record is needed by scrub or balance control.');
 $jobs=[$id=>$job];$chosen=[$id=>$job['revision']];
 btrdLastResultsRemember($ctx,$jobs,$chosen);
 $removed=btrdHistoryRemove($ctx,$jobs,$chosen);
 if($removed===0)btrdFail('STATE_CONFLICT','The job changed while deleting; try again.');
 return['deleted'=>1,'job_id'=>$id,'message'=>'Deleted 1 finished job record.'];
}
/**
 * As ZFSMLastResults in ZFS Director: the newest result of a definition outlives its job records.
 * Written only when such records are about to be deleted, never on a run. Two slots: the newest
 * run and the newest completed one.
 */
function btrdLastResultsRemember(array $ctx,array $jobs,array $chosen): void {
 $definitions=[];foreach(btrdStateList($ctx,'definitions')as$d)$definitions[$d['id']]=true;
 $slots=[];foreach(array_keys($chosen)as$id){$job=$jobs[$id];$definition=$job['definition_id']??null;if(!is_string($definition)||!isset($definitions[$definition]))continue;
  $row=array_intersect_key($job,['id'=>1,'definition_id'=>1,'type'=>1,'state'=>1,'created'=>1,'updated'=>1,'started_at'=>1,'finished_at'=>1,'error'=>1])+['remembered'=>true];$warning=btrdCleanupWarning($job);if($warning!==null)$row['cleanup_warning']=$warning;
  foreach($job['state']==='completed'?['latest','completed']:['latest']as$slot)if(($row['updated']??0)>=($slots[$definition][$slot]['updated']??0))$slots[$definition][$slot]=$row;}
 foreach($slots as$definition=>$found){$old=btrdStateReadOptional($ctx,'last-results',(string)$definition);$new=$old??['schema'=>1];foreach($found as$slot=>$row)if(($row['updated']??0)>=($new[$slot]['updated']??0))$new[$slot]=$row;if($new!==$old)btrdStateCas($ctx,'last-results',(string)$definition,$old['revision']??0,$new);}
}
function btrdLastResults(array $ctx): array {
 $rows=[];foreach(btrdStateList($ctx,'last-results')as$record)foreach(['latest','completed']as$slot)if(isset($record[$slot]))$rows[]=$record[$slot];return$rows;
}
/** Days a finished job record is kept; 0 keeps it until it is deleted by hand. An unreadable value keeps everything. */
function btrdJobPreferences(array $ctx): array {
 $row=btrdStateReadOptional($ctx,'preferences','jobs');$days=$row===null?7:($row['retention_days']??0);return['days'=>is_int($days)&&$days>=0&&$days<=3650?$days:0];
}
/** How often an open page reads HDD and SSD/NVMe disks again, in seconds; 0 never. */
function btrdRefreshPreferencesFromRow(?array $row): array {if(!is_array($row))$row=[];$value=static fn(string $key,int $default)=>in_array($row[$key]??null,BTRD_REFRESH_VALUES,true)?$row[$key]:$default;return['refresh_hdd'=>$value('refresh_hdd',0),'refresh_ssd'=>$value('refresh_ssd',30)];}
function btrdRefreshPreferences(array $ctx): array {return btrdRefreshPreferencesFromRow(btrdStateReadOptional($ctx,'preferences','refresh'));}
function btrdPreferences(array $ctx): array {return(btrdMaintenanceNotices($ctx)?[]:['maintenance_notices'=>false])+['job_retention_days'=>btrdJobPreferences($ctx)['days'],'menu_location'=>btrdMenuLocation($ctx),'subvolume_exclusion'=>btrdExclusion($ctx),'snapshot_folder'=>(string)(btrdStateReadOptional($ctx,'preferences','folder')['snapshot_folder']??''),'show_subvolume_sizes'=>btrdSizesEnabled($ctx),'destructive_mode'=>btrdDestructiveMode($ctx),'destructive_actions'=>BTRD_DESTRUCTIVE_ACTIONS,'destructive_shrink_actions'=>BTRD_DESTRUCTIVE_SHRINK]+btrdRefreshPreferences($ctx)+btrdAlertPreferences($ctx)+btrdSnapshotPreferences($ctx);}
function btrdJobPreferencesSave(array $ctx,array $input): array {
 btrdRequireMutationAuth($ctx);btrdFields($input,['job_retention_days','refresh_hdd','refresh_ssd','notifications_enabled','space_warning_percent','space_critical_percent','snap_max_days_alert','snap_prefix','snap_pattern','menu_location','subvolume_exclusion','destructive_mode','snapshot_folder','show_subvolume_sizes','maintenance_notices']);$days=$input['job_retention_days']??null;
 // Every value is checked before the first write.
 if(array_key_exists('job_retention_days',$input)&&(!is_int($days)||$days<0||$days>3650))btrdFail('INVALID_INPUT','Keep finished jobs for 0 to 3650 days');
 $refresh=array_intersect_key($input,['refresh_hdd'=>1,'refresh_ssd'=>1]);foreach($refresh as$value)if(!in_array($value,BTRD_REFRESH_VALUES,true))btrdFail('INVALID_INPUT','Choose one of the offered refresh times');
 if(array_key_exists('menu_location',$input)&&!in_array($input['menu_location'],BTRD_MENU_LOCATIONS,true))btrdFail('INVALID_INPUT','Choose Main tab or Settings only.');
 if(array_key_exists('notifications_enabled',$input)&&!is_bool($input['notifications_enabled']))btrdFail('INVALID_INPUT','Notifications must be enabled or disabled');
 if(array_key_exists('destructive_mode',$input)&&!is_bool($input['destructive_mode']))btrdFail('INVALID_INPUT','Destructive Mode must be enabled or disabled');
 if(array_key_exists('show_subvolume_sizes',$input)&&!is_bool($input['show_subvolume_sizes']))btrdFail('INVALID_INPUT','Subvolume sizes must be shown or hidden');
 if(array_key_exists('maintenance_notices',$input)&&!is_bool($input['maintenance_notices']))btrdFail('INVALID_INPUT','Scrub and balance notifications must be on or off');
 $rawAlerts=btrdStateReadOptional($ctx,'preferences','alerts');$rawJobs=btrdStateReadOptional($ctx,'preferences','jobs');$rawRefresh=btrdStateReadOptional($ctx,'preferences','refresh');$rawNaming=btrdStateReadOptional($ctx,'preferences','naming');$now=($ctx['clock'])();
 $oldAlerts=btrdAlertPreferencesFromRow($rawAlerts);$alerts=$oldAlerts;foreach(['space_warning_percent','space_critical_percent','snap_max_days_alert']as$key)if(array_key_exists($key,$input)){if(!is_int($input[$key]))btrdFail('INVALID_INPUT','Alert thresholds must be whole numbers');$alerts[$key]=$input[$key];}
 if(array_key_exists('notifications_enabled',$input))$alerts['notifications_enabled']=$input['notifications_enabled'];
 if(array_key_exists('space_warning_percent',$input)&&($alerts['space_warning_percent']<1||$alerts['space_warning_percent']>99))btrdFail('INVALID_INPUT','Space warning threshold must be from 1 to 99 percent');
 if(array_key_exists('space_critical_percent',$input)&&($alerts['space_critical_percent']<2||$alerts['space_critical_percent']>100))btrdFail('INVALID_INPUT','Space critical threshold must be from 2 to 100 percent');
 if($alerts['space_critical_percent']<=$alerts['space_warning_percent'])btrdFail('INVALID_INPUT','Space critical threshold must be higher than the warning threshold');
 if($alerts['snap_max_days_alert']<0||$alerts['snap_max_days_alert']>36500)btrdFail('INVALID_INPUT','Snapshot age warning must be from 0 to 36500 days');
 $oldNaming=btrdSnapshotPreferencesFromRow($rawNaming,$now);$naming=$oldNaming;foreach(['snap_prefix','snap_pattern']as$key)if(array_key_exists($key,$input)){if(!is_string($input[$key]))btrdFail('INVALID_INPUT','Snapshot naming fields must be text');$naming[$key]=$input[$key];}
 $namingCheck=btrdSnapshotNamingCheck($naming['snap_prefix'],$naming['snap_pattern'],$now);if(!$namingCheck['valid']){$first=reset($namingCheck['errors']);btrdFail('INVALID_INPUT',$first?:'Invalid snapshot naming settings');}
 if(array_key_exists('subvolume_exclusion',$input)&&($invalid=btrdExclusionError($input['subvolume_exclusion']))!==null)btrdFail('INVALID_INPUT',$invalid);
 $rawFolder=btrdStateReadOptional($ctx,'preferences','folder');
 if(array_key_exists('snapshot_folder',$input)){$folder=$input['snapshot_folder'];if(!is_string($folder))btrdFail('INVALID_INPUT','The snapshot folder must be text');
  if($folder!==''){$problem=btrdSnapshotFolderError($folder);if($problem===null)foreach(btrdStoredInventory($ctx)['filesystems']as$fs)$problem??=btrdSnapshotPlaceError($fs,$folder,'Choose another folder in Settings.','',false);if($problem!==null)btrdFail('INVALID_INPUT',$problem);}}
 $rawView=btrdStateReadOptional($ctx,'preferences','view');$rawSafety=btrdStateReadOptional($ctx,'preferences','safety');
 $menu=null;
 if(array_key_exists('menu_location',$input)){$path=btrdMenuPath($ctx);$old=btrdMenuText($path);$next=btrdMenuWith($old,$input['menu_location']);if($next!==$old)$menu=['path'=>$path,'old'=>$old,'next'=>$next];}
 $changes=[];
 $alertsChanged=array_key_exists('notifications_enabled',$input)||$alerts!==$oldAlerts||array_intersect_key($input,array_flip(['space_warning_percent','space_critical_percent','snap_max_days_alert']));
 if($alertsChanged)$changes['alerts']=['old'=>$rawAlerts,'data'=>['schema'=>1]+$alerts];
 if($days!==null)$changes['jobs']=['old'=>$rawJobs,'data'=>['schema'=>1,'retention_days'=>$days]];
  if($refresh)$changes['refresh']=['old'=>$rawRefresh,'data'=>['schema'=>1]+array_replace(btrdRefreshPreferencesFromRow($rawRefresh),$refresh)];
 if($naming!==$oldNaming)$changes['naming']=['old'=>$rawNaming,'data'=>['schema'=>1]+$naming];
 if(array_key_exists('subvolume_exclusion',$input)&&$input['subvolume_exclusion']!==($rawView['subvolume_exclusion']??''))$changes['view']=['old'=>$rawView,'data'=>['schema'=>1,'subvolume_exclusion'=>$input['subvolume_exclusion']]];
 // Written only when it differs from the default, so an untouched state stays as older versions know it.
 if(array_key_exists('snapshot_folder',$input)&&$input['snapshot_folder']!==($rawFolder['snapshot_folder']??''))$changes['folder']=['old'=>$rawFolder,'data'=>['schema'=>1,'snapshot_folder'=>$input['snapshot_folder']]];
 if(array_key_exists('destructive_mode',$input)&&$input['destructive_mode']!==(($rawSafety['destructive_mode']??false)===true))$changes['safety']=['old'=>$rawSafety,'data'=>['schema'=>1,'destructive_mode'=>$input['destructive_mode']]];
 $rawSizes=btrdStateReadOptional($ctx,'preferences','sizes');
 if(array_key_exists('show_subvolume_sizes',$input)&&$input['show_subvolume_sizes']!==(($rawSizes['show_subvolume_sizes']??true)!==false))$changes['sizes']=['old'=>$rawSizes,'data'=>['schema'=>1,'show_subvolume_sizes'=>$input['show_subvolume_sizes']]];
 $rawNotices=btrdStateReadOptional($ctx,'preferences','notices');if(array_key_exists('maintenance_notices',$input)&&$input['maintenance_notices']!==(($rawNotices['maintenance_notices']??true)!==false))$changes['notices']=['old'=>$rawNotices,'data'=>['schema'=>1,'maintenance_notices'=>$input['maintenance_notices']]];
 $notificationsChanged=array_key_exists('notifications_enabled',$input)&&$alerts['notifications_enabled']!==$oldAlerts['notifications_enabled'];
 // Capture old revisions before the first write. A rollback restores earlier groups if any later write or cron publish fails.
 $written=[];$cronTouched=false;$menuTouched=false;$audits=[];
 $restore=static function(array $item)use($ctx):void{$old=$item['old'];if($old===null){try{btrdStateDelete($ctx,'preferences',$item['id'],$item['revision']);}catch(Throwable){}}else{$copy=$old;unset($copy['id'],$copy['revision']);try{btrdStateCas($ctx,'preferences',$item['id'],$item['revision'],$copy);}catch(Throwable){}}};
 try{
  foreach($changes as$id=>$change){$expected=$change['old']['revision']??0;$saved=btrdStateCas($ctx,'preferences',$id,$expected,$change['data']);$written[]=['id'=>$id,'old'=>$change['old'],'revision'=>$saved['revision']];$audit=['action'=>'preferences-saved','id'=>$id];if($id==='jobs')$audit['days']=$days;if($id==='refresh')$audit+=$refresh;if($id==='alerts')$audit['notifications_enabled']=$alerts['notifications_enabled'];if($id==='safety')$audit['destructive_mode']=$input['destructive_mode'];$audits[]=$audit;if($id==='alerts'&&$notificationsChanged){btrdCronSync($ctx);$cronTouched=true;}}
  if($menu!==null){$menuTouched=true;btrdWritePrivateText($menu['path'],$menu['next']);$audits[]=['action'=>'preferences-saved','id'=>'menu','menu_location'=>$input['menu_location']];}
  foreach($audits as$audit)btrdAudit($ctx,$audit);
 }catch(Throwable$error){
   if($menuTouched)try{if($menu['old']!==null)btrdWritePrivateText($menu['path'],$menu['old']);elseif(is_file($menu['path']))unlink($menu['path']);}catch(Throwable){}
   foreach(array_reverse($written)as$item)$restore($item);if($cronTouched)try{btrdCronSync($ctx);}catch(Throwable){}throw$error;}
 // Off: nothing of it stays. The choice is saved; a record that cannot be removed now is not shown.
 if(($changes['sizes']['data']['show_subvolume_sizes']??true)===false)try{btrdSizeDrop($ctx);}catch(Throwable$error){error_log('BTRD_SIZE_NOT_REMOVED');}
 return btrdPreferences($ctx);
}
/**
 * The scheduled counterpart of "Delete finished jobs": records older than the setting go,
 * with the same protection of recovery data, retained originals, scrub control and damaged
 * journals. The newest and the newest verified result of each definition stay, and so does
 * a run whose cleanup bookkeeping is still open. Runs at most once an hour.
 */
function btrdHistoryExpire(array $ctx): array {
 $auth=$ctx['auth']??[];if(($auth['authenticated']??false)!==true||($auth['method']??null)!=='CLI'||($auth['scheduler']??false)!==true)btrdFail('GRANT_REQUIRED','Only the owned scheduler may remove expired jobs');
 $days=btrdJobPreferences($ctx)['days'];if($days===0)return['deleted'=>0];$now=($ctx['clock'])();$stamp=btrdVolatileDirectory($ctx).'/jobs-cleanup';$last=null;if(file_exists($stamp)){btrdPrivateFile($stamp);$last=(int)file_get_contents($stamp);}if($last!==null&&$now-$last<3600&&$now>=$last)return['deleted'=>0];
 $jobs=[];foreach(btrdStateList($ctx,'jobs')as$job)$jobs[$job['id']]=btrdJobValidate($job);
 $keep=[];foreach(['scrubs','balances']as$collection)foreach(btrdStateList($ctx,$collection)as$record)foreach(['owner_job_id','active_job_id']as$key)if(is_string($record[$key]??null))$keep[$record[$key]]=true;
 foreach($jobs as$id=>$job)if(btrdDeviceReplaceLeft($job))$keep[$id]=true;
 foreach(btrdRetentionJournalRead($ctx)as$chunk)$keep[$chunk['job_id']]=true;
 $definitions=[];foreach(btrdStateList($ctx,'definitions')as$d)$definitions[$d['id']]=true;$latest=[];
 foreach($jobs as$job){$id=$job['definition_id']??null;if($id===null||!isset($definitions[$id]))continue;foreach($job['state']==='completed'?['any','completed']:['any']as$kind)if(!isset($latest[$id][$kind])||($job['updated']??0)>($jobs[$latest[$id][$kind]]['updated']??0))$latest[$id][$kind]=$job['id'];}
 foreach($latest as$ids)foreach($ids as$id)$keep[$id]=true;
 $old=[];foreach($jobs as$id=>$job)if(in_array($job['state'],['completed','failed','cancelled'],true)&&!isset($keep[$id])&&is_int($job['updated']??null)&&$job['updated']<$now-$days*86400)$old[$id]=$job;
 $holds=btrdRetainedHolds($ctx,$old,$damaged);$chosen=[];foreach($old as$id=>$job)if(!isset($holds[$id])&&!isset($damaged[$id])&&!$job['retained']&&!btrdNativeJournalRefs($ctx,$job,true))$chosen[$id]=$job['revision'];
 $deleted=btrdHistoryRemove($ctx,$jobs,$chosen);btrdWritePrivateText($stamp,(string)$now);if($deleted)btrdAudit($ctx,['action'=>'jobs-expired','count'=>$deleted]);return['deleted'=>$deleted];
}
/** Remove the chosen records (id => revision) with their dispatches; returns how many went. */
function btrdHistoryRemove(array $ctx,array $jobs,array $chosen): int {
 $deleted=0;
 // State proofs start a native process, so records are locked and removed in batches, never one proof per record.
 $runtime=$chosen?btrdRunDirectory($ctx,'runtime'):'';$references=[];if($chosen)foreach(btrdStateList($ctx,'references')as$row)if(($row['kind']??null)==='archive'&&isset($chosen[$row['job_id']??''])&&($row['state']??null)!=='released')$references[$row['job_id']]=true;
 foreach(array_chunk($chosen,200,true)as$chunk){
  $gates=[];
  try{
   foreach($chunk as$id=>$revision){$gate=btrdOpenPrivate($runtime.'/.transition-'.hash('sha256',(string)$id));if(!flock($gate,LOCK_EX)){fclose($gate);btrdFail('STATE_UNAVAILABLE','Job transition gate failed');}$gates[]=$gate;}
   foreach($chunk as$id=>$revision)if(isset($references[$id]))btrdArchiveReferencesRelease($ctx,$jobs[$id]);
   $removed=btrdStateDeleteMany($ctx,'jobs',$chunk);$deleted+=count($removed);
   if(function_exists('btrdDiffCacheDelete'))foreach($removed as$id)if(($jobs[$id]['type']??null)==='diff')btrdDiffCacheDelete($ctx,$id);
   $dispatches=[];foreach(btrdStateReadMany($ctx,'dispatches',$removed)as$id=>$dispatch)if($dispatch!==null)$dispatches[$id]=$dispatch['revision'];btrdStateDeleteMany($ctx,'dispatches',$dispatches);
   // A journal saved from a removed private folder lives as long as the record of its job.
   $journals=[];foreach(btrdStateReadMany($ctx,'mutation-cleanup',$removed)as$id=>$journal)if($journal!==null)$journals[$id]=$journal['revision'];btrdStateDeleteMany($ctx,'mutation-cleanup',$journals);
  }finally{foreach($gates as$gate){flock($gate,LOCK_UN);fclose($gate);}}
 }
 return$deleted;
}

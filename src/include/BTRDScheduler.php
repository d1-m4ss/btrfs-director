<?php
declare(strict_types=1);
function btrdTimezone(mixed $timezone): string {
 if(!is_string($timezone)||strlen($timezone)>127||!preg_match('~^(UTC|[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)+)$~D',$timezone)||!in_array($timezone,DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC),true))btrdFail('INVALID_TIMING','Choose a named IANA timezone or UTC');return$timezone;
}
function btrdTimezoneAvailable(string $timezone): bool {
 $timezone=btrdTimezone($timezone);$root='/usr/share/zoneinfo';clearstatcache(true);$stat=@lstat($root);
 if(!$stat||($stat['mode']&0170000)!==0040000||$stat['uid']!==0||($stat['mode']&0022))return false;
 $path=@realpath($root.'/'.$timezone);if($path===false||!str_starts_with($path,$root.'/'))return false;
 for($parent=dirname($path);$parent!==$root;$parent=dirname($parent)){$stat=@lstat($parent);if(!$stat||($stat['mode']&0170000)!==0040000||$stat['uid']!==0||($stat['mode']&0022))return false;}
 $file=@fopen($path,'rb');if($file===false)return false;
 try{$stat=fstat($file);return is_array($stat)&&($stat['mode']&0170000)===0100000&&$stat['uid']===0&&!($stat['mode']&0022)&&$stat['size']>=44&&substr(fread($file,44),0,4)==='TZif';}finally{fclose($file);}
}
function btrdTimezoneRequire(string $timezone): string {
 $timezone=btrdTimezone($timezone);if(!btrdTimezoneAvailable($timezone))btrdFail('TIMEZONE_UNAVAILABLE','Timezone '.$timezone.' has no trusted TZif data on this server; choose an available server timezone');return$timezone;
}
function btrdTiming(array $input): array {
 btrdFields($input,['frequency','interval','minute','hour','weekday','day','month','timezone'],['frequency','timezone']);
 if(!in_array($input['frequency'],['frequent','hourly','daily','weekly','monthly','yearly'],true))btrdFail('INVALID_TIMING','Unsupported frequency');
 $input['timezone']=btrdTimezone($input['timezone']);
 foreach(['interval'=>[1,60,15],'minute'=>[0,59,0],'hour'=>[0,23,0],'weekday'=>[1,7,1],'day'=>[1,31,1],'month'=>[1,12,1]]as$key=>[$min,$max,$default]){
  $value=$input[$key]??$default;if(!is_int($value)||$value<$min||$value>$max)btrdFail('INVALID_TIMING','Invalid '.$key);$input[$key]=$value;
 }
 return$input;
}
function btrdScheduleDue(array $definition,int $now): array {
 $t=btrdTiming($definition['timing']??[]);$empty=['slots'=>[],'timezone'=>$t['timezone']];
 if(empty($definition['enabled'])||($definition['created_at']??0)>$now||($definition['last_run']??0)>$now)return$empty;
 $local=(new DateTimeImmutable('@'.$now))->setTimezone(new DateTimeZone($t['timezone']));
 $date=$local->format('Y-m-d');$f=$t['frequency'];$slot=$local;
 if($f==='frequent'){$minute=(int)(floor((int)$local->format('i')/$t['interval'])*$t['interval']);$slot=$local->setTime((int)$local->format('H'),$minute);$label=$slot->format('Y-m-d:H:i');}
 elseif($f==='hourly'){$slot=$local->setTime((int)$local->format('H'),$t['minute']);if($slot->getTimestamp()>$now)$slot=$slot->modify('-1 hour');$label=$slot->format('Y-m-d:H');}
 elseif($f==='daily'){$slot=$local->setTime($t['hour'],$t['minute']);if($slot->getTimestamp()>$now)$slot=$slot->modify('-1 day');$label=$slot->format('Y-m-d');}
 elseif($f==='weekly'){$days=((int)$local->format('N')-$t['weekday']+7)%7;$slot=$local->modify('-'.$days.' days')->setTime($t['hour'],$t['minute']);if($slot->getTimestamp()>$now)$slot=$slot->modify('-7 days');$label=$slot->format('o-W');}
 elseif($f==='monthly'){
  $year=(int)$local->format('Y');$month=(int)$local->format('m');if(!checkdate($month,$t['day'],$year))return$empty;
  $slot=$local->setDate($year,$month,$t['day'])->setTime($t['hour'],$t['minute']);
  if($slot->getTimestamp()>$now){$previous=$local->modify('first day of previous month');if(!checkdate((int)$previous->format('m'),$t['day'],(int)$previous->format('Y')))return$empty;$slot=$previous->setDate((int)$previous->format('Y'),(int)$previous->format('m'),$t['day'])->setTime($t['hour'],$t['minute']);}
  $label=$slot->format('Y-m');
 }else{
  $year=(int)$local->format('Y');if(!checkdate($t['month'],$t['day'],$year))return$empty;
  $slot=$local->setDate($year,$t['month'],$t['day'])->setTime($t['hour'],$t['minute']);
  if($slot->getTimestamp()>$now){if(!checkdate($t['month'],$t['day'],$year-1))return$empty;$slot=$slot->setDate($year-1,$t['month'],$t['day']);}$label=$slot->format('Y');
 }
 $key=$t['timezone'].':'.$label.':'.$f;
 if($slot->getTimestamp()<($definition['created_at']??0)||$slot->getTimestamp()<=($definition['last_run']??-1)||in_array($key,$definition['seen_slots']??[],true))return$empty;
 return['slots'=>[['key'=>$key,'scheduled_at'=>$slot->getTimestamp(),'execute_at'=>$now]],'timezone'=>$t['timezone']];
}
/** Earliest real instant whose local wall time is h:m on the date of $day; a skipped wall time keeps PHP's forward shift. */
function btrdScheduleLocal(DateTimeZone $zone,DateTimeImmutable $day,int $hour,int $minute): DateTimeImmutable {
 $slot=$day->setTime($hour,$minute);$wall=gmmktime($hour,$minute,0,(int)$day->format('n'),(int)$day->format('j'),(int)$day->format('Y'));$best=null;
 foreach([-86400,0,86400]as$shift){$offset=$zone->getOffset(new DateTimeImmutable('@'.($slot->getTimestamp()+$shift)));$utc=$wall-$offset;if($zone->getOffset(new DateTimeImmutable('@'.$utc))===$offset&&($best===null||$utc<$best))$best=$utc;}
 return$best===null?$slot:(new DateTimeImmutable('@'.$best))->setTimezone($zone);
}
/** Predict a future slot without advancing the durable scheduler cursor. */
function btrdScheduleNext(array $definition,int $now): ?array {
 $t=btrdTiming($definition['timing']??[]);if(($definition['last_run']??0)>$now)return null;
 $minimum=max($now,$definition['created_at']??0,($definition['last_run']??-1)+1);$zone=new DateTimeZone($t['timezone']);$local=(new DateTimeImmutable('@'.$minimum))->setTimezone($zone);$f=$t['frequency'];
 $candidate=static function(DateTimeImmutable $slot,string $label)use($definition,$t,$minimum,$f):?array{$key=$t['timezone'].':'.$label.':'.$f;if($slot->getTimestamp()<$minimum||in_array($key,$definition['seen_slots']??[],true))return null;return['scheduled_at'=>$slot->getTimestamp(),'timezone'=>$t['timezone'],'key'=>$key];};
 if(in_array($f,['frequent','hourly'],true)){
  // UTC minutes visit both real instants of a repeated hour. The local key
  // suppresses an already executed repetition, just as ScheduleDue does.
  $start=(int)(ceil($minimum/60)*60);for($i=0;$i<=2880;$i++){$slot=(new DateTimeImmutable('@'.($start+$i*60)))->setTimezone($zone);$minute=(int)$slot->format('i');if($f==='hourly'?$minute!==$t['minute']:$minute%$t['interval']!==0)continue;$result=$candidate($slot,$slot->format($f==='hourly'?'Y-m-d:H':'Y-m-d:H:i'));if($result!==null)return$result;}return null;
 }
 if(in_array($f,['daily','weekly'],true)){
  $date=$local->setTime(12,0);for($i=0;$i<=520;$i++){$day=$date->modify('+'.$i.' days');if($f==='weekly'&&(int)$day->format('N')!==$t['weekday'])continue;$slot=btrdScheduleLocal($zone,$day,$t['hour'],$t['minute']);$result=$candidate($slot,$slot->format($f==='weekly'?'o-W':'Y-m-d'));if($result!==null)return$result;}return null;
 }
 if($f==='monthly'){
  $month=$local->modify('first day of this month')->setTime(12,0);for($i=0;$i<=24;$i++){$date=$month->modify('+'.$i.' months');$year=(int)$date->format('Y');$number=(int)$date->format('m');if(!checkdate($number,$t['day'],$year))continue;$slot=btrdScheduleLocal($zone,$date->setDate($year,$number,$t['day']),$t['hour'],$t['minute']);$result=$candidate($slot,$slot->format('Y-m'));if($result!==null)return$result;}return null;
 }
 $year=(int)$local->format('Y');for($i=0;$i<=8;$i++){if(!checkdate($t['month'],$t['day'],$year+$i))continue;$slot=btrdScheduleLocal($zone,$local->setDate($year+$i,$t['month'],$t['day']),$t['hour'],$t['minute']);$result=$candidate($slot,$slot->format('Y'));if($result!==null)return$result;}return null;
}
function btrdScheduledDefinitions(array $ctx): array {
 $rows=btrdStateList($ctx,'definitions');$now=($ctx['clock'])();$blocked=btrdScheduleBlocked($ctx);
 // One pass over the job records for every row's last run.
 $latest=[];$completed=[];$damaged=[];$clean=[];foreach(array_merge(btrdStateList($ctx,'jobs'),btrdLastResults($ctx))as$job){$id=$job['definition_id']??null;if(!is_string($id))continue;$updated=$job['updated']??0;$born=$job['created']??0;
  // A damaged deletion record stays visible until a later run completes without a warning.
  foreach($job['stages']??[]as$stage)if(($stage['evidence']['code']??null)==='JOURNAL_DAMAGED'&&(!isset($damaged[$id])||$born>$damaged[$id][0]))$damaged[$id]=[$born,$job['id']];
  if($job['state']==='completed'&&btrdCleanupWarning($job)===null)$clean[$id]=max($born,$clean[$id]??0);if(!isset($latest[$id])||$updated>$latest[$id]['updated'])$latest[$id]=['id'=>$job['id'],'state'=>$job['state'],'created'=>$job['created']??0,'updated'=>$updated]+(is_string($job['error']??null)?['error'=>$job['error']]:[])+(($warning=btrdCleanupWarning($job))===null?[]:['warning'=>$warning]);if($job['state']==='completed'&&$updated>($completed[$id]??0))$completed[$id]=$updated;}
 // Which source snapshot each receiver last verified; the page compares it with the inventory to show lag.
 $parents=[];foreach(btrdStateList($ctx,'references')as$reference)if(($reference['kind']??null)==='replication-parent'&&($reference['reachable']??false)===true&&($reference['state']??null)!=='released')$parents[$reference['definition_id']??''][$reference['target_id']??'']=$reference['source']['uuid']??null;
 foreach($rows as&$row){if(($row['kind']??null)==='replication')$row['verified_sources']=array_map(static fn($target)=>['target_id'=>$target['id'],'uuid'=>$parents[$row['id']][$target['id']]??null],array_values($row['targets']??[]));$row['missed_alert']=($row['missed_alert']??true)!==false;$row['missed_alert_limit_seconds']=btrdReplicationMissedLimitSeconds($row);$row['last_job']=$latest[$row['id']]??null;$row['last_completed']=$completed[$row['id']]??null;$row['retention_journal_damaged']=isset($damaged[$row['id']])&&$damaged[$row['id']][0]>=($clean[$row['id']]??0)?$damaged[$row['id']][1]:null;$row['next_run']=null;$row['schedule_reason']=null;$d=$row;$cursor=btrdStateReadOptional($ctx,'schedule',$d['id']);if($cursor!==null){$d['seen_slots']=$cursor['seen_slots'];$d['last_run']=$cursor['last_run'];}
  try{$t=btrdTiming($d['timing']??[]);btrdTimezoneRequire($t['timezone']);$row['next_run']=btrdScheduleNext($d,$now);$local=(new DateTimeImmutable('@'.$now))->setTimezone(new DateTimeZone($t['timezone']));
   if(($d['last_run']??0)>$now)$row['schedule_reason']='CLOCK_ROLLBACK';elseif(empty($d['enabled']))$row['schedule_reason']='DISABLED';elseif(($t['frequency']==='monthly'&&!checkdate((int)$local->format('m'),$t['day'],(int)$local->format('Y')))||($t['frequency']==='yearly'&&!checkdate($t['month'],$t['day'],(int)$local->format('Y'))))$row['schedule_reason']='CALENDAR_DATE_SKIPPED';
  }catch(BTRDException $error){if(!in_array($error->errorCode,['INVALID_TIMING','TIMEZONE_UNAVAILABLE'],true))throw$error;$row['schedule_reason']=$error->errorCode;}
  $row['schedule_reason']??=$blocked[$row['id']]['code']??null;
 }unset($row);return$rows;
}
/** Why the last pass did not queue a due run, per definition. RAM only: a reboot finds out again. */
function btrdScheduleBlockedPath(array $ctx): string {return btrdRunDirectory($ctx,'schedule-blocked').'/state.json';}
function btrdScheduleBlocked(array $ctx): array {
 $file=btrdScheduleBlockedPath($ctx);clearstatcache(true,$file);if(!is_file($file))return[];btrdPrivateFile($file);$rows=json_decode((string)file_get_contents($file),true);return is_array($rows)?$rows:[];
}
/** Keeps since when each definition is blocked; written only when that or a reason changes. */
function btrdScheduleBlockedSave(array $ctx,array $blocked,int $now): void {
 $old=btrdScheduleBlocked($ctx);$rows=[];foreach($blocked as$row)$rows[$row['id']]=['code'=>$row['code'],'since'=>$old[$row['id']]['since']??$now];
 if($rows!=$old)btrdWritePrivateText(btrdScheduleBlockedPath($ctx),btrdCanonical($rows));
}
/** As in ZFS Director: a run of this definition that still waits is not queued twice. */
function btrdScheduleWaiting(array $ctx,array $d,string $request): ?array {
 foreach(btrdStateList($ctx,'jobs')as$job)if($job['state']==='queued'&&($job['definition_id']??null)===$d['id']&&($job['definition_revision']??null)===$d['revision']&&($job['request_id']??null)!==$request)return$job;
 return null;
}
function btrdScheduleTick(array $ctx,int $now): array {
 $auth=$ctx['auth']??[];if(($auth['authenticated']??false)!==true||($auth['method']??null)!=='CLI'||($auth['scheduler']??false)!==true)btrdFail('GRANT_REQUIRED','Only the owned scheduler may tick');
 // Scrub and balance schedules run in the same pass; a failure on either side does not stop the other.
 $failed=null;$result=['jobs'=>[],'blocked'=>[]];$maintenance=[];
 try{$result=btrdScheduleDefinitions($ctx,$now);}catch(Throwable$error){$failed=$error;}
 try{$maintenance=btrdPlanTick($ctx,$now);}catch(Throwable$error){$failed??=$error;}
 if($failed!==null)throw$failed;array_push($result['jobs'],...$maintenance);return$result;
}
/** The snapshot policies and replications of the pass. */
function btrdScheduleDefinitions(array $ctx,int $now): array {
 $jobs=[];$blocked=[];$places=null;
 foreach(btrdStateList($ctx,'definitions')as$d){if(empty($d['enabled']))continue;$cursor=btrdStateReadOptional($ctx,'schedule',$d['id']);if($cursor!==null){$d['seen_slots']=$cursor['seen_slots'];$d['last_run']=$cursor['last_run'];}try{btrdTimezoneRequire($d['timing']['timezone']??'');$due=btrdScheduleDue($d,$now);}catch(BTRDException $error){if(!in_array($error->errorCode,['INVALID_TIMING','TIMEZONE_UNAVAILABLE'],true))throw$error;$blocked[]=['id'=>$d['id'],'code'=>$error->errorCode];continue;}
  if($due['slots']&&($places??=btrdMountedPlaces($ctx))!==null&&btrdDefinitionAbsent($d,$places)){
   // While the array is stopped or starting, a filesystem that is not mounted is no problem.
   if(btrdArrayStarted($ctx))$blocked[]=['id'=>$d['id'],'code'=>'FILESYSTEM_ABSENT'];continue;}foreach($due['slots']as$slot){$guard=btrdGrantCheck($ctx,$d,$d['scope']);if(!$guard['ok']){$blocked[]=['id'=>$d['id'],'code'=>$guard['code']];continue;}
  // Enqueue first with a deterministic slot ID. A crash before saving last_run
  // replays this same durable intent, never a second snapshot job.
  try{$request='slot-'.substr(hash('sha256',$d['id'].':'.$slot['key']),0,64);$waiting=btrdScheduleWaiting($ctx,$d,$request);$job=$waiting!==null?null:btrdEnqueue($ctx,$d['kind'],['scope'=>$d['scope'],'definition_revision'=>$d['revision'],'definition_id'=>$d['id'],'request_id'=>$request,'payload'=>['definition_id'=>$d['id']],'grant'=>$d['grant']]);
   // The slot is spent either way; a skipped one stays visible on the run it waited behind.
   if($waiting!==null)btrdJobMerge($ctx,$waiting['id'],static function(array $current)use($slot): ?array{if($current['state']!=='queued')return null;$current['skipped']=['count'=>($current['skipped']['count']??0)+1,'first'=>$current['skipped']['first']??$slot['scheduled_at'],'last'=>$slot['scheduled_at']];return$current;});
   $seen=$d['seen_slots']??[];$seen[]=$slot['key'];$d['seen_slots']=array_slice(array_unique($seen),-512);$d['last_run']=$slot['scheduled_at'];
   // Scheduler cursor has its own CAS record so recording a run does not
   // alter the definition revision to which its authorization is bound.
   $cursor=btrdStateReadOptional($ctx,'schedule',$d['id']);$cursor=btrdStateCas($ctx,'schedule',$d['id'],$cursor['revision']??0,['schema'=>1,'definition_revision'=>$d['revision'],'seen_slots'=>$d['seen_slots'],'last_run'=>$d['last_run']]);if($job!==null)$jobs[]=$job;
  }catch(BTRDException$e){
   // A stopping runtime ends the pass. Any other refusal is kept with its definition and the next one goes on.
   if(str_starts_with($e->errorCode,'RUNTIME_'))throw$e;if($e->errorCode!=='STATE_CONFLICT')$blocked[]=['id'=>$d['id'],'code'=>$e->errorCode];}
 }}btrdScheduleBlockedSave($ctx,$blocked,$now);return['jobs'=>$jobs,'blocked'=>$blocked];
}

<?php
declare(strict_types=1);
const BTRD_SCRUB_RUNNING='A scrub is already running on this filesystem. Wait for it to end or cancel it first.';
function btrdScrubPlan(array $ctx,string $action,array $scope): array {
 if(!in_array($action,['start','resume','cancel'],true))btrdFail('INVALID_INPUT','Unknown scrub action');$scope=btrdScope($scope);if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')return btrdOutcome(false,'FILESYSTEM_SCOPE_REQUIRED');$current=btrdCurrentRef($ctx,$scope['objects'][0]);
 if($action==='cancel'){
  $status=btrdScrubStatus($ctx,$current['filesystem']);
  if($status['known']&&$status['kernel_active']===false)return btrdOutcome(false,'SCRUB_NOT_RUNNING',['reason'=>'No scrub is running.']);
  if(!($status['owned']??false)&&($status['replace']??false))return btrdOutcome(false,'SCRUB_CANCEL_UNAVAILABLE',['reason'=>'A device replace is running on this filesystem. No scrub of BTRFS Director runs beside it.']);
  if(!($status['owned']??false))return btrdOutcome(false,'SCRUB_CANCEL_UNAVAILABLE',['reason'=>'This scrub was not started by BTRFS Director, so it cannot be cancelled here. Cancel it where it was started.']);
  return btrdOutcome(true,'SCRUB_PLANNED',['action'=>$action,'filesystem'=>$current['filesystem'],'scope_kind'=>'entire-filesystem']);
 }
 $data=btrdDiagnostics($ctx,$current['filesystem']);if(!$data['complete'])return btrdOutcome(false,'DIAGNOSTICS_INCOMPLETE');if($data['readonly'])return btrdOutcome(false,'FILESYSTEM_READONLY');foreach(['balance','replace']as$type)if(($data['maintenance'][$type]['active']??null)!==false)return btrdOutcome(false,'MAINTENANCE_BUSY');if(($data['maintenance']['scrub']['active']??false)===true)return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>BTRD_SCRUB_RUNNING]);return btrdOutcome(true,'SCRUB_PLANNED',['action'=>$action,'filesystem'=>$current['filesystem'],'scope_kind'=>'entire-filesystem','checksum_note'=>$data['checksum_note']]);
}
function btrdScrubNativeRoots(array $ctx,array $filesystem): array {
 // Statistics are rewritten every few seconds, so they stay in RAM.
 $root=$filesystem['root'];$root['alias']='source/0';return[$root,['alias'=>'snapshots/scrubstate','path_token'=>btrdPathTokenEncode(btrdRunPath($ctx))]];
}
/**
 * btrfs rewrites its scrub statistics every few seconds, so they live in RAM. The flash gets one copy
 * when a scrub is over, was interrupted or the array stops, so that Resume works after a restart.
 */
function btrdScrubFiles(string $fsid): array {return['scrub.status.'.$fsid,'.director-job'];}
function btrdScrubCopy(string $from,string $root,string $fsid): void {
 $to=null;foreach(btrdScrubFiles($fsid)as$name){$source=$from.'/'.$name;$stat=@lstat($source);if($stat===false)continue;if(($stat['mode']&0170000)!==0100000||$stat['uid']!==0||$stat['size']>1048576)btrdFail('STATE_UNAVAILABLE','Scrub statistics are unsafe');$bytes=file_get_contents($source);if($bytes===false)btrdFail('STATE_UNAVAILABLE','Scrub statistics are unreadable');
  $to??=btrdSubdirectory(btrdSubdirectory($root,'scrub'),$fsid);if(!is_file($to.'/'.$name)||file_get_contents($to.'/'.$name)!==$bytes)btrdWritePrivateText($to.'/'.$name,$bytes);}
}
function btrdScrubPersist(array $ctx,string $fsid): void {
 $fsid=btrdUuid($fsid);$from=btrdRunPath($ctx).'/scrub/'.$fsid;if(btrdRunPath($ctx)===$ctx['paths']['state']||!is_dir($from))return;btrdStateAvailable($ctx);btrdScrubCopy($from,$ctx['paths']['state'],$fsid);
}
function btrdScrubRestore(array $ctx,string $fsid): void {
 $fsid=btrdUuid($fsid);$from=$ctx['paths']['state'].'/scrub/'.$fsid;if(btrdRunPath($ctx)===$ctx['paths']['state']||is_file(btrdRunPath($ctx).'/scrub/'.$fsid.'/scrub.status.'.$fsid)||!is_file($from.'/scrub.status.'.$fsid))return;btrdScrubCopy($from,btrdRunPath($ctx),$fsid);
}
/** A scrub that runs again makes the copy stale; after a power loss Resume must not use it. */
function btrdScrubDiscard(array $ctx,string $fsid): void {
 $fsid=btrdUuid($fsid);$directory=$ctx['paths']['state'].'/scrub/'.$fsid;if(btrdRunPath($ctx)===$ctx['paths']['state']||!is_dir($directory))return;btrdStateAvailable($ctx);foreach(btrdScrubFiles($fsid)as$name)if(is_file($directory.'/'.$name)&&!unlink($directory.'/'.$name))btrdFail('STATE_UNAVAILABLE','Old scrub statistics could not be removed');btrdStateSyncDirectory($directory);
}
function btrdScrubPersistAll(array $ctx): void {
 foreach(glob(btrdRunPath($ctx).'/scrub/*',GLOB_ONLYDIR)?:[]as$directory)if(preg_match('/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D',basename($directory)))try{btrdScrubPersist($ctx,basename($directory));}catch(BTRDException$error){error_log('SCRUB_SAVE_FAILED '.$error->errorCode);}
}
function btrdScrubStatus(array $ctx,array $filesystem): array {
 try{btrdScrubRestore($ctx,$filesystem['fsid']);$reply=btrdExecConfined($ctx,'scrub-status',['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$filesystem)],'payload'=>['alias'=>'source/0','state_alias'=>'snapshots/scrubstate']]);$text=base64_decode($reply['data']['output_base64']??'',true);if($text===false)btrdFail('NATIVE_PROTOCOL','Invalid scrub status');if(($reply['data']['kernel_active']??null)===false)btrdScrubPersist($ctx,$filesystem['fsid']);return['known'=>true,'exit'=>$reply['data']['exit'],'text'=>$text,'kernel_active'=>$reply['data']['kernel_active']??null,'replace'=>($reply['data']['replace']??false)===true,'owned'=>($reply['data']['director_process']??false)===true,'finished'=>($reply['data']['kernel_active']??null)===false&&str_contains($text,'finished'),'cancelled'=>($reply['data']['kernel_active']??null)===false&&(str_contains($text,'aborted')||str_contains($text,'canceled'))];}catch(BTRDException $e){if($e->errorCode==='SCRUB_STATE_MISSING')return['known'=>false,'reason'=>$e->errorCode];throw$e;}
}
/** Resume knows its scrub by filesystem and owner file: boot and mount numbers are new after a restart, so the claim renews them. */
function btrdScrub(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['scrub-start','scrub-resume','scrub-cancel']);$action=substr($job['type'],6);$plan=btrdScrubPlan($ctx,$action,$job['scope']);if(!$plan['ok'])return$plan+['effect'=>false,'message'=>$plan['evidence']['reason']??''];$fs=$plan['evidence']['filesystem'];$record=btrdStateReadOptional($ctx,'scrubs',$fs['fsid']);$payload=['alias'=>'source/0','state_alias'=>'snapshots/scrubstate'];$previous=null;
 $claim=static function()use($ctx,$job,$fs,$action,&$previous):array{
  // A running scrub keeps its record: Cancel and the array stop go by it. An own one that has not ended yet shows only by the helper's lock.
  if($action!=='cancel'){$status=btrdScrubStatus($ctx,$fs);if(($status['kernel_active']??null)===true||($status['owned']??false)===true)btrdFail('MAINTENANCE_BUSY',BTRD_SCRUB_RUNNING);}
  $record=$previous=btrdStateReadOptional($ctx,'scrubs',$fs['fsid']);if($action==='start'){btrdJobTouched(true);return btrdStateCas($ctx,'scrubs',$fs['fsid'],$record['revision']??0,['schema'=>1,'owner_job_id'=>$job['id'],'fsid'=>$fs['fsid'],'filesystem'=>$job['scope']['objects'][0]]+array_intersect_key($record??[],['uncorrectable'=>1,'uncorrectable_sent'=>1]));}if($action==='resume'&&!$record)return[];if(!$record||($record['fsid']??null)!==$fs['fsid']||!($action==='resume'?btrdRecoveryStableMatch($job['scope']['objects'][0],$record['filesystem']??[]):btrdIdentityMatches($record['filesystem']??[],$job['scope']['objects'][0])))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','No matching Director filesystem scrub is recorded');if($action==='resume'){btrdJobTouched(true);$record['active_job_id']=$job['id'];$record['filesystem']=$job['scope']['objects'][0];return btrdStateCas($ctx,'scrubs',$fs['fsid'],$record['revision'],$record);}return$record;};
 try{$record=$action==='cancel'?$claim():btrdWithScrubControlLock($ctx,$job['scope'],$claim);}catch(BTRDException$error){if($error->errorCode!=='MAINTENANCE_BUSY')throw$error;return btrdScrubBusy();}
 if(!$record)return btrdOutcome(false,'SCRUB_STATE_MISSING',['reason'=>'No scrub of this filesystem was started here. Start a new scrub.'])+['effect'=>false];$payload[$action==='start'?'job_id':'owner_job_id']=$action==='cancel'?btrdScrubOwner($ctx,$record):$record['owner_job_id'];$ownerId=$record['active_job_id']??$record['owner_job_id'];
 btrdJobCheckpoint($ctx,$job['id'],'scrub-intent',['fsid'=>$fs['fsid'],'action'=>$action,'owner_job_id'=>$record['owner_job_id']]);if($action==='resume')btrdScrubRestore($ctx,$fs['fsid']);if($action!=='cancel')btrdScrubDiscard($ctx,$fs['fsid']);
 if($action!=='cancel')btrdAnnounceQuietly($ctx);
 btrdStartDone($ctx);
 // Before the kernel is asked: the worker that ran the scrub reads this to tell a Cancel from a failure.
 $asked=true;$back=static function()use($ctx,$ownerId,&$asked):void{if(!$asked)btrdJobMerge($ctx,$ownerId,static function(array $current): ?array{if($current['state']!=='running')return null;$current['cancel_requested']=false;return$current;});};
 // An answer that never came may have cancelled it all the same: the request goes back only while the scrub is seen running.
 $unanswered=static function()use($ctx,$fs,$back,&$asked):void{if($asked)return;try{$now=btrdScrubStatus($ctx,$fs);if(($now['kernel_active']??null)===true&&($now['owned']??false)===true)$back();}catch(BTRDException){}};
 if($action==='cancel'&&($before=btrdStateReadOptional($ctx,'jobs',$ownerId))){$asked=($before['cancel_requested']??false)===true;btrdJobMerge($ctx,$ownerId,static function(array $current): ?array{if($current['state']!=='running')return null;$current['cancel_requested']=true;return$current;});}
 try{$response=btrdExecConfined($ctx,'scrub-'.$action,['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$fs)],'payload'=>$payload]);}
 catch(BTRDException$error){if($action==='cancel')$unanswered();
  // The helper refuses before it starts anything: the running scrub gets its record back.
  elseif($error->errorCode==='MAINTENANCE_BUSY'){if($previous===null)btrdStateDelete($ctx,'scrubs',$fs['fsid'],$record['revision']);else btrdStateCas($ctx,'scrubs',$fs['fsid'],$record['revision'],$previous);return btrdScrubBusy();}
  if($error->errorCode==='PROCESS_LIMIT')btrdFail('PROCESS_LIMIT','Scrub timed out while checking or resuming the filesystem.');if($action!=='resume'||$error->errorCode!=='SCRUB_STATE_MISSING')throw$error;return btrdOutcome(false,'SCRUB_STATE_MISSING',['reason'=>'Resume is not available: the progress of this scrub was lost when the server lost power. Start a new scrub.'])+['effect'=>false];}
 // Also after an interrupted or failed scrub: that is the progress Resume continues from.
 finally{if($action!=='cancel')btrdScrubPersist($ctx,$fs['fsid']);}// "btrfs scrub resume" ends with 2 when there is nothing to resume; it started nothing.
 if($action==='resume'&&($response['data']['exit']??1)===2)return btrdOutcome(false,'SCRUB_NOTHING_TO_RESUME',['reason'=>'There is no interrupted scrub to resume.'])+['effect'=>false];
 $exit=$response['data']['exit']??1;
 if($action==='cancel'){
  $why=btrdScrubForeign($response['data']??[]);$code=$why===null?null:'SCRUB_CANCEL_SHARED';
  if($why===null&&($response['data']['kernel_active']??null)!==false){if(($response['data']['owned']??false)===true){$unanswered();btrdFail('SCRUB_STOP_UNVERIFIED','The kernel scrub did not stop');}$code='SCRUB_CANCEL_UNAVAILABLE';$why='This scrub was not started by BTRFS Director, so it cannot be cancelled here';}
  // Refused: nothing was stopped, so the owner keeps no request that would later turn its own failure into a Cancel.
  if($code!==null){$back();return btrdOutcome(false,$code,['reason'=>$why])+['effect'=>false,'message'=>$why];}
 }
 // From here the scrub is over: a Cancel that arrives now leaves this job alone.
 $own=$action==='cancel'?null:btrdJobMerge($ctx,$job['id'],static function(array $current)use($exit,$ctx): ?array{if($current['state']!=='running')return null;$current['stages'][]=['name'=>'scrub-returned','time'=>($ctx['clock'])(),'evidence'=>['exit'=>$exit]];return$current;});
 if($exit!==0&&$exit!==3&&($own['cancel_requested']??false)===true){
  $status=btrdScrubStatus($ctx,$fs);
  if($status['known']&&$status['kernel_active']===false&&!$status['finished']){
   // Errors found before the Cancel stay said; a scrub that did not finish clears nothing.
   if(btrdScrubUncorrectable($status))btrdScrubRecordErrors($ctx,$fs['fsid'],true);
   return btrdOutcome(true,'SCRUB_CANCELLED',['verified'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>$status])+['job_state'=>'cancelled'];
  }
 }
 // 3: the scrub ran to its end and found errors it could not correct.
 if($exit!==0&&$exit!==3)btrdFail('SCRUB_FAILED','Native scrub did not complete');$status=btrdScrubStatus($ctx,$fs);if(!$status['known']||($action==='cancel'&&!$status['cancelled']&&!$status['finished'])||($action!=='cancel'&&!$status['finished']))btrdFail('READBACK_UNVERIFIED','Persisted scrub status did not confirm completion');
 // A resumed run ends with the code of its own part; the status counts both.
 $found=$exit===3||$action!=='cancel'&&btrdScrubUncorrectable($status);if($action==='cancel'){$owner=$status['cancelled']?btrdStateReadOptional($ctx,'jobs',$ownerId):null;if($owner&&$owner['state']==='running')btrdJobMerge($ctx,$ownerId,static function(array $current)use($ctx,$job,$status): ?array{if($current['state']!=='running')return null;$current['state']='cancelled';$current['cancel_requested']=true;$current['stages'][]=['name'=>'scrub-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>['verified'=>true,'control_job_id'=>$job['id'],'status'=>$status]];return$current;});}$after=btrdDiagnostics($ctx,$fs);if(!$after['complete'])btrdFail('READBACK_UNVERIFIED','Scrub diagnostics could not be verified');if($action!=='cancel')btrdScrubRecordErrors($ctx,$fs['fsid'],$found);
 $outcome=btrdOutcome(true,$found?'SCRUB_UNCORRECTABLE':'SCRUB_FINISHED',['verified'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>$status,'native'=>$response['data'],'health'=>$found?'error':$after['health'],'errors'=>btrdScrubErrorSummary($status['text'])]);
 return$found?$outcome+['warning'=>'SCRUB_UNCORRECTABLE']:$outcome;
}
function btrdScrubBusy(): array {return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>BTRD_SCRUB_RUNNING])+['effect'=>false,'message'=>BTRD_SCRUB_RUNNING];}
/** The owner the helper knows. An interrupted Start can leave a record that names a later job than the marker; only a scrub under the helper's lock is ever cancelled. */
function btrdScrubOwner(array $ctx,array $record): string {return@file_get_contents(btrdRunPath($ctx).'/scrub/'.$record['fsid'].'/.director-job')?:$record['owner_job_id'];}
function btrdScrubUncorrectable(array $status): bool {return preg_match('/^[ \t]*Uncorrectable:[ \t]*[1-9]/m',$status['text']??'')===1;}
function btrdScrubRecordErrors(array $ctx,string $fsid,bool $found): void {
 $stored=btrdStateReadOptional($ctx,'scrubs',$fsid);if(!$stored||!$found&&!isset($stored['uncorrectable']))return;
 unset($stored['uncorrectable_sent']);if($found)$stored['uncorrectable']=true;else unset($stored['uncorrectable']);btrdStateCas($ctx,'scrubs',$fsid,$stored['revision'],$stored);
}
/** The finish of a scrub has told of its errors: the overview's problem is not sent a second time. */
function btrdScrubErrorsSaid(array $ctx,string $fsid): void {
 $stored=btrdStateReadOptional($ctx,'scrubs',$fsid);if(($stored['uncorrectable']??false)!==true)return;
 $stored['uncorrectable_sent']=true;try{btrdStateCas($ctx,'scrubs',$fsid,$stored['revision'],$stored);}catch(BTRDException$error){error_log('BTRD_SCRUB_SAID '.$error->errorCode);}
}
/** The error counters of "btrfs scrub status" on one line. */
function btrdScrubErrorSummary(string $text): string {
 preg_match_all('/^[ \t]*(Error summary|Corrected|Uncorrectable|Unverified):[ \t]*(.*\S)[ \t]*$/m',$text,$found,PREG_SET_ORDER);
 return implode('; ',array_map(static fn($row)=>$row[1].': '.$row[2],$found));
}
/** A scrub that found what it could not correct stays said until a later scrub here ends clean. */
function btrdScrubOverview(array $ctx,array $row,array &$issues): array {
 if(!is_string($row['fsid']??null))return$row;
 try{$record=btrdStateReadOptional($ctx,'scrubs',$row['fsid']);}catch(BTRDException){return$row;}
 if(($record['uncorrectable']??false)!==true)return$row;
 $issues[]=['key'=>$row['fsid'].':scrub-uncorrectable','code'=>'SCRUB_UNCORRECTABLE','message'=>($row['mountpoint']??$row['fsid']).': the last scrub started in BTRFS Director found uncorrectable errors; which files are damaged is in the system log. This clears after a clean scrub here.','severity'=>'error'];
 $row['health']='error';
 if(isset($row['diagnostics']))$row['diagnostics']['health']='error';
 return$row;
}
/** Btrfs cancels a filesystem's scrubs all together, a running replace included: what else holds the disks, or null. */
function btrdScrubForeign(array $data): ?string {
 if(($data['replace']??false)===true)return 'A device replace is running on this filesystem. Cancelling the scrub would end the replace too, so nothing was cancelled. Cancel again after the replace has finished or been cancelled in Devices & Health.';
 $devices=array_filter($data['foreign']??[],'is_int');if(!$devices)return null;
 return 'A scrub that BTRFS Director did not start runs on device '.implode(', ',$devices).' of this filesystem. Btrfs cancels all its scrubs together, so none was cancelled. Cancel that scrub where it was started, then cancel again.';
}

/**
 * The kernel runs one scrub per device and refuses a second one. While the helper that runs the recorded job's
 * "btrfs scrub start -B" lives, the scrub is therefore that job's; any other scrub is left alone.
 */
function btrdScrubCancelOwned(array $ctx,array $job,bool $remounted=false): array {return btrdWithScrubControlLock($ctx,$job['scope'],static fn(): array=>btrdScrubCancelLocked($ctx,$job,$remounted));}
/** For a caller that holds the scrub control lock. With $remounted the filesystem may have been mounted anew, also by another subvolume, since the job began: the kernel is asked about it as it is now. */
function btrdScrubCancelLocked(array $ctx,array $job,bool $remounted=false): array {
 $expected=$job['scope']['objects'][0];
 if($remounted){$current=null;foreach(btrdInventoryOf($ctx,[$expected])['filesystems']as$row)if($row['fsid']===($expected['fsid']??null))$current=['ref'=>$row['root_ref'],'filesystem'=>$row];if($current===null)btrdFail('IDENTITY_CHANGED','The filesystem of the scrub could not be looked up');}
 else$current=btrdCurrentRef($ctx,$expected);
 $fs=$current['filesystem'];$record=btrdStateReadOptional($ctx,'scrubs',$fs['fsid']);if(!$record||($record['active_job_id']??$record['owner_job_id']??null)!==$job['id']||($record['fsid']??null)!==$fs['fsid']||!$remounted&&!btrdIdentityMatches($record['filesystem']??[],$current['ref']))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Scrub owner or filesystem changed');
 $status=btrdScrubStatus($ctx,$fs);if(!$status['known']||!is_bool($status['kernel_active']??null))btrdFail('SCRUB_STOP_UNVERIFIED','Kernel scrub activity could not be verified');
 $cancelled=false;
 if($status['kernel_active']){
  if(!$status['owned'])btrdFail('SCRUB_CANCEL_UNAVAILABLE','This scrub was not started by BTRFS Director, so it is not cancelled here');
  $data=btrdExecConfined($ctx,'scrub-cancel',['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$fs)],'payload'=>['alias'=>'source/0','state_alias'=>'snapshots/scrubstate','owner_job_id'=>btrdScrubOwner($ctx,$record)]])['data'];
  // A scrub that ended in between is idle and was not cancelled here.
  if(($why=btrdScrubForeign($data))!==null)btrdFail('SCRUB_CANCEL_SHARED',$why);
  // Ours ended by itself while somebody else's goes on: its worker finishes the job.
  if(($data['kernel_active']??null)===true&&($data['owned']??null)===false)btrdFail('SCRUB_CANCEL_UNAVAILABLE','The scrub that still runs was not started by BTRFS Director, so it is not cancelled here');
  if(($data['kernel_active']??null)!==false)btrdFail('SCRUB_STOP_UNVERIFIED','The kernel scrub did not stop');
  $cancelled=($data['cancelled']??false)===true;$status=btrdScrubStatus($ctx,$fs);
 }
 return['verified'=>true,'cancelled'=>$cancelled,'fsid'=>$fs['fsid'],'owner_job_id'=>$job['id'],'status'=>$status];
}

/** A scrub that could not be cancelled yet: something else holds a disk, or another Cancel is being answered. */
const BTRD_SCRUB_ASK_AGAIN=['SCRUB_CANCEL_SHARED','BUSY'];
/** One question takes seconds beside a foreign scrub. Asked too late in a stop it would be cut off and leave a live job for recovery. */
function btrdScrubAskInTime(array $ctx): void {if(isset($ctx['execution_deadline'])&&$ctx['execution_deadline']-($ctx['clock'])()<5)btrdFail('SCRUB_CANCEL_SHARED','No time was left to ask for every filesystem');}
/** A crashed PHP worker may leave kernel activity; retain state until verified idle. */
function btrdScrubStopRecoveries(array $ctx): array {
 $stopped=[];$later=null;$unrecorded=null;foreach(btrdStateList($ctx,'scrubs')as$record){$owner=$record['active_job_id']??$record['owner_job_id']??null;if(!is_string($owner))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Scrub owner record is incomplete');$job=btrdStateReadOptional($ctx,'jobs',$owner);if(!$job||!in_array($job['type'],['scrub-start','scrub-resume'],true))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Scrub job journal is unavailable');if($job['state']!=='recovery_required')continue;$boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));if(isset($job['process']['boot_id'])&&$boot!==''&&$boot!==$job['process']['boot_id'])continue;
  // A pool that was pulled out runs nothing and cannot be asked: its job waits for review, the stop goes on.
  if(btrdFilesystemGone($ctx,(string)($record['fsid']??'')))continue;try{btrdScrubAskInTime($ctx);$proof=btrdScrubCancelOwned($ctx,$job,true);}catch(BTRDException$error){if($error->errorCode==='SCRUB_CANCEL_UNAVAILABLE')continue;if(in_array($error->errorCode,BTRD_SCRUB_ASK_AGAIN,true)){$later=$error;continue;}throw$error;}try{btrdJobMerge($ctx,$owner,static function(array $current)use($ctx,$proof): array{$current['stages'][]=['name'=>'scrub-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>$proof];return$current;});$stopped[]=$owner;}catch(BTRDException$error){if($error->errorCode!=='STATE_UNAVAILABLE')throw$error;$unrecorded??=$error;}}if($later!==null)throw$later;if($unrecorded!==null)throw$unrecorded;return$stopped;
}

/** Strict validation for safe balance filters; rejects unknown fields, strings/floats/booleans, and unsafe combos. */
/**
 * "btrfs device stats -z", Btrfs only, for the devices that are really there. The review lists what it zeroes,
 * in the kernel's five counters; a degraded filesystem keeps those of the missing device.
 */
function btrdStatsResetPlan(array $ctx,array $scope): array {
 $scope=btrdScope($scope);$refuse=static fn(string $code,string $reason)=>btrdOutcome(false,$code,['reason'=>$reason]);
 if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')return$refuse('FILESYSTEM_SCOPE_REQUIRED','Select a complete filesystem');
 $filesystem=btrdCurrentRef($ctx,$scope['objects'][0])['filesystem'];$data=btrdDiagnostics($ctx,$filesystem);
 // The zeros would be forgotten at the next mount.
 if($data['readonly'])return$refuse('FILESYSTEM_READONLY','The filesystem is mounted read-only');
 $devices=[];$missing=[];
 foreach($data['devices']as$device){if(btrdDeviceMissing($device)){$missing[]=$device['devid'];continue;}
  if($device['stats']===null)return$refuse('DIAGNOSTICS_INCOMPLETE','The error counters of device '.$device['devid'].' cannot be read, so none are reset');
  $devices[]=array_intersect_key($device,array_flip(['devid','uuid','path','stats']));}
 if(!$devices)return$refuse('DEVICE_UNAVAILABLE','No device of this filesystem is present');
 return btrdOutcome(true,'COUNTERS_PLANNED',['filesystem'=>$filesystem,'devices'=>$devices,'missing'=>$missing]);
}
function btrdStatsReset(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['device-stats-reset']);
 // effect false also after a partial reset: the job holds every old value and there is nothing to recover.
 $refused=static fn(string $code,string $message,array $evidence=[])=>['ok'=>false,'effect'=>false,'code'=>$code,'message'=>$message,'evidence'=>['verified'=>false]+$evidence];
 $plan=btrdStatsResetPlan($ctx,$job['scope']);if(!$plan['ok'])return$refused($plan['code'],(string)($plan['evidence']['reason']??''));
 ['filesystem'=>$filesystem,'devices'=>$devices]=$plan['evidence'];
 if(btrdCanonical($devices)!==btrdCanonical($job['payload']['stats_plan']??null))return$refused('REVIEW_SCOPE_CHANGED','The error counters changed after the review. Nothing was reset; review again.');
 // The old values are written to the job and to the audit before the kernel forgets them.
 btrdJobCheckpoint($ctx,$job['id'],'counters-intent',['fsid'=>$filesystem['fsid'],'devices'=>$devices]);
 btrdAudit($ctx,['action'=>'device-stats-reset','id'=>$job['id'],'fsid'=>$filesystem['fsid'],'devices'=>array_map(static fn($device)=>array_intersect_key($device,['devid'=>1,'stats'=>1]),$devices)]);
 try{$reply=btrdExecConfined($ctx,'device-stats-reset',['expected_scope'=>btrdDeviceRoots($filesystem),'payload'=>['alias'=>'source/0','devids'=>array_column($devices,'devid')]])['data'];}
 catch(BTRDException$error){if(in_array($error->errorCode,BTRD_DEVICE_REFUSALS,true))return$refused($error->errorCode,$error->getMessage());throw$error;}
 $kernel=array_column($reply['devices']??[],null,'devid');$after=array_column(btrdDiagnostics($ctx,$filesystem)['devices'],null,'devid');
 $result=[];$kept=[];$rose=false;
 // "before" is what the kernel handed out as it zeroed: errors counted after the review are in it.
 foreach($devices as$device){$id=$device['devid'];$before=$kernel[$id]['before']??null;$now=$after[$id]['errors']??null;
  if($before===null)$kept[]=$id;elseif($now===null)btrdFail('READBACK_UNVERIFIED','The error counters cannot be read after the reset');elseif(array_filter($now,static fn($n)=>$n!=='0'))$rose=true;
  $result[]=['devid'=>$id,'before'=>$before,'after'=>$now];}
 $evidence=['objects'=>[$filesystem['root_ref']],'devices'=>$result];
 if($kept)return$refused('COUNTERS_NOT_RESET','The counters of device '.implode(', ',$kept).' were not reset. The old values of all reviewed devices are in this job.',$evidence);
 return btrdOutcome(true,'COUNTERS_RESET',['verified'=>!$rose]+$evidence)+($rose?['warning'=>'COUNTERS_ROSE_AGAIN']:[]);
}
function btrdBalanceFilters(array $input): array {
 btrdFields($input,['preset','dusage','musage','limit','full_balance']);
 if(array_key_exists('preset',$input)&&$input['preset']!==null){
  if(!is_string($input['preset'])||!in_array($input['preset'],['empty','light','moderate','metadata','custom','full'],true))btrdFail('INVALID_INPUT','Unknown balance filter preset');
 }
 $intOpt=static function(string $key,int $min,int $max)use($input):?int{
  if(!array_key_exists($key,$input)||$input[$key]===null)return null;
  $v=$input[$key];
  if(!is_int($v)||$v<$min||$v>$max)btrdFail('INVALID_INPUT','Balance filter '.$key.' must be an integer between '.$min.' and '.$max);
  return$v;
 };
 $dusage=$intOpt('dusage',0,100);
 $musage=$intOpt('musage',0,100);
 $limit=$intOpt('limit',1,10000);
 $full=false;
 if(array_key_exists('full_balance',$input)){
  if(!is_bool($input['full_balance']))btrdFail('INVALID_INPUT','Balance full_balance flag must be boolean');
  $full=$input['full_balance'];
 }
 $any=$dusage!==null||$musage!==null||$limit!==null;
 if($full&&$any)btrdFail('INVALID_INPUT','Full balance cannot be combined with chunk filters');
 if(!$full&&!$any)btrdFail('INVALID_INPUT','Specify at least one balance filter or allow full balance');
 return['dusage'=>$dusage,'musage'=>$musage,'limit'=>$limit,'full_balance'=>$full];
}
function btrdBalanceFilterSummary(array $filters): array {
 if($filters['full_balance']??false)return['data'=>'Full balance (unfiltered)','metadata'=>'Full balance (unfiltered)'];
 $data=[];$meta=[];
 if($filters['dusage']!==null)$data[]='usage='.$filters['dusage'];
 if($filters['musage']!==null)$meta[]='usage='.$filters['musage'];
 if($filters['limit']!==null){
  if($filters['dusage']!==null||$filters['musage']===null)$data[]='limit='.$filters['limit'];
  if($filters['musage']!==null)$meta[]='limit='.$filters['limit'];
 }
 return['data'=>$data?implode(',',$data):'Not modified','metadata'=>$meta?implode(',',$meta):'Not modified'];
}
function btrdBalanceScheduleWarning(array $ctx,array $filesystem): ?string {
 if(!function_exists('btrdMaintenanceSchedules'))return null;
 $pool=strtolower(basename((string)($filesystem['mountpoint']??'')));
 if($pool==='')return null;
 $schedules=btrdMaintenanceSchedules($ctx);
 foreach($schedules['schedules']??[]as$row){
  if(($row['type']??null)==='balance'&&($row['active']??false)===true&&strtolower((string)($row['pool']??''))===$pool){
   return'Unraid already has an active balance schedule for this pool. Avoid overlapping runs.';
  }
 }
 return null;
}
/** Bytes that can still be allocated for new chunks (null without space rows) and the size of the present devices. */
function btrdBalanceRoom(array $diagnostics): array {
 $free=btrdUnallocated($diagnostics);$total=0.0;foreach($diagnostics['devices']as$device)if(!btrdDeviceMissing($device))$total+=(float)$device['total_bytes'];
 $room=null;foreach($diagnostics['spaces']as$space)if(in_array($space['kind'],['Data','Metadata','Data+Metadata'],true))$room=min($room??INF,btrdSpaceRoom($space['profile'],$free));
 return[$room,$total];
}
/** Unallocated bytes of each present device. */
function btrdUnallocated(array $diagnostics): array {
 $free=[];foreach($diagnostics['devices']??[]as$device)if(!btrdDeviceMissing($device))$free[]=max(0.0,(float)$device['total_bytes']-(float)$device['used_bytes']);return$free;
}
function btrdSizeWords(float $bytes): string {
 $units=['B','KiB','MiB','GiB','TiB','PiB'];for($i=0;$bytes>=1024&&$i<5;$i++)$bytes/=1024;return($i?number_format($bytes,1,'.',''):(string)(int)$bytes).' '.$units[$i];
}
/**
 * Whether a balance of the data chunks would help, from stored diagnostics only; no disk is read. Metadata is never
 * part of it. 'unknown' never starts anything.
 */
function btrdBalanceAdvice(mixed $diagnostics): array {
 $unknown=static fn(string $why)=>['verdict'=>'unknown','allocated'=>null,'used'=>null,'reclaimable'=>null,'room'=>null,'size'=>null,'text'=>'Whether a balance is needed is unknown: '.$why.'.'];
 if(!is_array($diagnostics)||!is_array($diagnostics['spaces']??null)||!is_array($diagnostics['devices']??null))return$unknown('the filesystem has not been checked');
 if(($diagnostics['complete']??false)!==true)return$unknown('the last check of this filesystem is incomplete');
 foreach($diagnostics['devices']as$device)if(btrdDeviceMissing($device))return$unknown('a device is missing');
 // The kernel refuses a balance of the data alone there (EINVAL): data and metadata share their block groups.
 if(in_array('Data+Metadata',array_column($diagnostics['spaces'],'kind'),true))return$unknown('data and metadata share their block groups here, and a balance of the data alone is refused');
 $allocated=null;$used=0.0;foreach($diagnostics['spaces']as$space)if(($space['kind']??null)==='Data'){$allocated=($allocated??0.0)+(float)$space['total_bytes'];$used+=(float)$space['used_bytes'];}
 [$room,$size]=btrdBalanceRoom($diagnostics);
 if($allocated===null||$room===null||$size<=0)return$unknown('the space numbers are incomplete');
 $reclaimable=max(0.0,$allocated-$used);$gib=1073741824.0;
 $low=$room<min($size*0.05,50*$gib);$worth=$reclaimable>=$allocated*0.1&&$reclaimable>=min(5*$gib,$size*0.05);
 $verdict=$low?($worth?'needed':'no-help'):'not-needed';
 $text=match($verdict){
  // Less than half full on average means that some chunk is; above that the numbers cannot say what would move.
  'needed'=>($reclaimable>$allocated/2?'A balance is needed':'A balance may help').': only '.btrdSizeWords($room).' can still be allocated, and '.btrdSizeWords($reclaimable).' inside the data chunks is unused.',
  'no-help'=>'A balance would not help: only '.btrdSizeWords($room).' can still be allocated, but the space is really used. Free space by deleting data or snapshots.',
  default=>'A balance is not needed: '.btrdSizeWords($room).' can still be allocated.',
 };
 return['verdict'=>$verdict,'allocated'=>$allocated,'used'=>$used,'reclaimable'=>$reclaimable,'room'=>$room,'size'=>$size,'text'=>$text];
}
/**
 * A balance writes new chunks before it frees old ones, and snapshots and replication beside it take space too. Less
 * than a chunk of 1 GiB (a tenth of a small filesystem) that can still be allocated is said at review; no refusal.
 */
function btrdBalanceSpaceWarning(array $diagnostics): ?string {
 [$room,$total]=btrdBalanceRoom($diagnostics);
 if($room===null||$room>=min(1073741824.0,$total/10))return null;
 return'Only '.number_format($room/1073741824,1).' GiB can still be allocated for new chunks. The balance may stop with no space. Snapshots and replication during the balance use space too. Free up space first, or start with a low usage filter.';
}
function btrdBalanceStatus(array $ctx,array $filesystem): array {
 $mark=btrdBalanceMark(btrdStateReadOptional($ctx,'balances',$filesystem['fsid']));
 $reply=btrdExecConfined($ctx,'balance-status',['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$filesystem)],'payload'=>['alias'=>'source/0','state_alias'=>'snapshots/scrubstate']+$mark]);
 $data=$reply['data']??[];
 if(!is_array($data)||($data['known']??false)!==true||!is_bool($data['active']??null))btrdFail('BALANCE_STATE_UNKNOWN','Native balance state is unavailable');
 $active=$data['active'];
 $running=($data['running']??false)===true;
 $paused=($data['paused']??false)===true;
 $pauseRequested=($data['pause_requested']??false)===true;
 $cancelRequested=($data['cancel_requested']??false)===true;
 $decimal=static fn($v):string=>is_string($v)&&preg_match('/^(0|[1-9][0-9]{0,19})$/D',$v)?$v:'0';
 $nativeOwner=isset($data['owner_job_id'])&&is_string($data['owner_job_id'])&&preg_match('/^[A-Za-z0-9_-]{1,96}$/D',$data['owner_job_id'])?$data['owner_job_id']:null;
 $record=btrdStateReadOptional($ctx,'balances',$filesystem['fsid']);
 $owned=$active&&$nativeOwner!==null&&is_array($record)&&($record['fsid']??null)===$filesystem['fsid']&&($record['owner_job_id']??null)===$nativeOwner&&btrdRecoveryStableMatch($filesystem['root_ref'],$record['filesystem']??[]);
 return[
  'known'=>true,
  'active'=>$active,
  'running'=>$running,
  'paused'=>$paused,
  'pause_requested'=>$pauseRequested,
  'cancel_requested'=>$cancelRequested,
  'state'=>isset($data['state'])&&is_string($data['state'])?$data['state']:'0',
  'expected'=>$decimal($data['expected']??'0'),
  'considered'=>$decimal($data['considered']??'0'),
  'completed'=>$decimal($data['completed']??'0'),
  'owned_by_director'=>$owned,
  'owner_job_id'=>$owned?$nativeOwner:null,
  'filters'=>$owned&&is_array($record['filters']??null)?$record['filters']:null,
  'schedule_warning'=>btrdBalanceScheduleWarning($ctx,$filesystem),
 ];
}
function btrdBalancePlan(array $ctx,string $action,array $scope,array $filters=[]): array {
 if(!in_array($action,['start','pause','resume','cancel'],true))btrdFail('INVALID_INPUT','Unknown balance action');
 $scope=btrdScope($scope);
 if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')return btrdOutcome(false,'FILESYSTEM_SCOPE_REQUIRED');
 $normalizedFilters=null;
 if($action==='start')$normalizedFilters=btrdBalanceFilters($filters);
 $current=btrdCurrentRef($ctx,$scope['objects'][0]);
 $fs=$current['filesystem'];
 $data=btrdDiagnostics($ctx,$fs);
 if(!$data['complete'])return btrdOutcome(false,'DIAGNOSTICS_INCOMPLETE');
 $matrixBalance=$data['capability_matrix']['balance']??null;
 if(($matrixBalance['available']??false)!==true||($ctx['capabilities']['balance-'.$action]??false)!==true){
  return btrdOutcome(false,'CAPABILITY_UNAVAILABLE',['reason'=>is_string($matrixBalance['reason']??null)&&$matrixBalance['reason']!==''?$matrixBalance['reason']:'Balance capability is unavailable on this platform']);
 }
 if($data['readonly'])return btrdOutcome(false,'FILESYSTEM_READONLY');
 try{$balance=btrdBalanceStatus($ctx,$fs);}catch(BTRDException$error){return btrdOutcome(false,$error->errorCode==='BALANCE_STATE_UNKNOWN'?'BALANCE_STATE_UNKNOWN':$error->errorCode,['reason'=>$error->getMessage()]);}
 if(($balance['known']??false)!==true)return btrdOutcome(false,'BALANCE_STATE_UNKNOWN');
 if(!$balance['owned_by_director']&&is_string(btrdStateReadOptional($ctx,'balances',$fs['fsid'])['owner_job_id']??null)){
  try{btrdWithBalanceControlLock($ctx,$scope,static function()use($ctx,$fs):array{btrdBalanceRelease($ctx,$fs);return[];},0);}
  catch(BTRDException$error){if($error->errorCode!=='BUSY')throw$error;}
 }
 if(in_array($action,['start','resume'],true)){
  if(($data['maintenance']['replace']['active']??null)!==false)return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>'Another maintenance operation is active']);
  $diagScrub=$data['maintenance']['scrub']??null;
  if(is_array($diagScrub)&&(($diagScrub['known']??false)!==true||($diagScrub['active']??null)!==false)){
   return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>'Another maintenance operation is active']);
  }
  try{$scrub=btrdScrubStatus($ctx,$fs);if(($scrub['kernel_active']??null)===true)return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>'Another maintenance operation is active']);}catch(BTRDException$error){if($error->errorCode!=='SCRUB_STATE_MISSING')return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>'Cannot verify scrub state before balance']);}
 }
 if($action==='start'){
  if($balance['active'])return btrdOutcome(false,'MAINTENANCE_BUSY',['reason'=>$balance['owned_by_director']?'A Director balance is already active':'External balance is active on this filesystem','external'=>!$balance['owned_by_director']]);
 }elseif($action==='pause'){
  if(!$balance['active'])return btrdOutcome(false,'BALANCE_NOT_RUNNING',['reason'=>'No balance is running on this filesystem','idle'=>true]);
  if(!$balance['owned_by_director'])return btrdOutcome(false,'PROCESS_OWNERSHIP_UNPROVEN',['reason'=>'Cannot control a balance started outside BTRFS Director']);
  if($balance['paused']||!$balance['running'])return btrdOutcome(false,'BALANCE_NOT_RUNNING',['reason'=>'Balance is already paused']);
 }elseif($action==='resume'){
  if(!$balance['active'])return btrdOutcome(false,'BALANCE_NOT_PAUSED',['reason'=>'No paused balance to resume']);
  if(!$balance['owned_by_director'])return btrdOutcome(false,'PROCESS_OWNERSHIP_UNPROVEN',['reason'=>'Cannot control a balance started outside BTRFS Director']);
  if(!$balance['paused']||$balance['running'])return btrdOutcome(false,'BALANCE_NOT_PAUSED',['reason'=>'Balance is not paused']);
 }elseif($action==='cancel'){
  if(!$balance['active'])return btrdOutcome(false,'BALANCE_NOT_RUNNING',['reason'=>'No active balance to cancel','idle'=>true]);
  if(!$balance['owned_by_director'])return btrdOutcome(false,'PROCESS_OWNERSHIP_UNPROVEN',['reason'=>'Cannot control a balance started outside BTRFS Director']);
 }
 $evidence=[
  'action'=>$action,
  'filesystem'=>$fs,
  'mountpoint'=>$fs['mountpoint'],
  'scope_kind'=>'entire-filesystem',
  'schedule_warning'=>$balance['schedule_warning']??null,
  'ownership'=>'Tracked by Director (allows Pause / Resume / Cancel)',
 ];
 if(in_array($action,['start','resume'],true))$evidence['space_warning']=btrdBalanceSpaceWarning($data);
 if($normalizedFilters!==null){
  $evidence['filters']=$normalizedFilters;
  $evidence['filter_summary']=btrdBalanceFilterSummary($normalizedFilters);
 }elseif(is_array($balance['filters']??null)){
  $evidence['filters']=$balance['filters'];
  $evidence['filter_summary']=btrdBalanceFilterSummary($balance['filters']);
 }
 return btrdOutcome(true,'BALANCE_PLANNED',$evidence);
}
/** Null when it cannot be read: the words then do without it. */
function btrdBalanceUnallocated(array $ctx,array $filesystem): ?float {
 try{return(float)array_sum(btrdUnallocated(btrdDiagnostics($ctx,$filesystem)));}catch(BTRDException){return null;}
}
/** Refusals that started nothing: the job fails and needs no acknowledgement. */
const BTRD_BALANCE_REFUSALS=['BUSY','MAINTENANCE_BUSY','BALANCE_NOT_RUNNING','BALANCE_NOT_PAUSED','PROCESS_OWNERSHIP_UNPROVEN','INVALID_INPUT','SCRUB_STATE_UNKNOWN'];
/** The kernel ended the balance with an error: the job failed, and there is nothing to recover. */
const BTRD_BALANCE_FAILURES=['NO_SPACE','BALANCE_FAILED','FILESYSTEM_READONLY','BALANCE_MIXED_GROUPS'];
/** The only way balances/<fsid> is written: re-read, change, compare-and-set; a conflict is retried, every error surfaces. */
function btrdBalanceRecordMerge(array $ctx,string $fsid,callable $change): ?array {
 for($attempt=0;;++$attempt){
  $record=btrdStateReadOptional($ctx,'balances',$fsid);
  $next=$change($record);
  if($next===null)return$record;
  try{return btrdStateCas($ctx,'balances',$fsid,$record['revision']??0,$next);}
  catch(BTRDException$error){if($error->errorCode!=='STATE_CONFLICT'||$attempt>=7)throw$error;}
 }
}
function btrdBalanceRecordClear(array $ctx,string $fsid,string $status,?string $expectedOwner=null): void {
 btrdBalanceRecordMerge($ctx,$fsid,static function(?array $record)use($fsid,$status,$expectedOwner):?array{
  if(!$record||(($record['owner_job_id']??null)===null&&($record['active_job_id']??null)===null))return null;
  if($expectedOwner!==null&&($record['owner_job_id']??null)!==$expectedOwner&&($record['active_job_id']??null)!==$expectedOwner)return null;
  return['schema'=>1,'fsid'=>$fsid,'owner_job_id'=>null,'active_job_id'=>null,'paused'=>false,'status'=>$status,'filesystem'=>$record['filesystem']??null,'filters'=>$record['filters']??null];
 });
}
/**
 * The helper's owner mark is in RAM, but the kernel continues a balance after a power cut. The record on the flash keeps
 * the tag the kernel was given: with it the helper knows the balance again, and only if the kernel carries that tag.
 */
function btrdBalanceMark(?array $record): array {return is_string($record['owner_job_id']??null)&&is_string($record['tag']??null)?['mark'=>$record['owner_job_id'].' '.$record['tag']]:[];}
function btrdBalancePayload(string $owner,array $extra=[]): array {return['alias'=>'source/0','state_alias'=>'snapshots/scrubstate','owner_job_id'=>$owner]+$extra;}
/**
 * Forgets the record and the marker of a balance the kernel no longer carries. The helper decides from the kernel
 * and never controls a balance here. Callers hold the balance control lock, so no new claim can race.
 * False: the record stays (its balance is still there, or its job has not finished).
 */
function btrdBalanceRelease(array $ctx,array $fs,?string $finishingJob=null,string $status='idle'): bool {
 $record=btrdStateReadOptional($ctx,'balances',$fs['fsid']);
 $owner=$record['owner_job_id']??null;
 if(!is_string($owner))return true;
 $active=$record['active_job_id']??$owner;
 if($active!==$finishingJob&&in_array(btrdStateReadOptional($ctx,'jobs',$active)['state']??null,['queued','running'],true))return false;
 $reply=btrdExecConfined($ctx,'balance-cancel',['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$fs)],'payload'=>btrdBalancePayload($owner,['release'=>true]+btrdBalanceMark($record))]);
 $data=$reply['data']??[];
 if(($data['known']??false)!==true)btrdFail('BALANCE_STATE_UNKNOWN','Native balance state is unavailable');
 if(($data['owner_job_id']??null)!==null)return false;
 btrdBalanceRecordClear($ctx,$fs['fsid'],$status,$owner);
 return true;
}
/** Releases the records that interrupted balance jobs left behind; only their filesystems are looked at. */
function btrdBalanceReleaseJob(array $ctx,array $job): void {
 $scope=$job['scope'];$fsid=$scope['objects'][0]['fsid']??null;
 if(!is_string($fsid))return;
 $record=btrdStateReadOptional($ctx,'balances',$fsid);
 if(!is_string($record['owner_job_id']??null)||($record['active_job_id']??$record['owner_job_id'])!==$job['id'])return;
 btrdWithBalanceControlLock($ctx,$scope,static function()use($ctx,$scope,$job):array{btrdBalanceRelease($ctx,btrdCurrentRef($ctx,$scope['objects'][0])['filesystem'],$job['id']);return[];});
}
/** Marks the job that runs a balance Director has just cancelled, or records the request before the cancel. */
function btrdBalanceJobMark(array $ctx,string $jobId,callable $change): void {
 $gate=btrdJobTransitionGate($ctx,$jobId);
 try{if(btrdStateReadOptional($ctx,'jobs',$jobId)!==null)btrdJobMerge($ctx,$jobId,$change);}
 finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** A pause or cancel that arrived after the balance had ended: nothing left to do. The caller holds the control lock. */
function btrdBalanceAlreadyFinished(array $ctx,array $job,array $fs): array {
 btrdBalanceRelease($ctx,$fs);
 return btrdOutcome(true,'BALANCE_ALREADY_FINISHED',['verified'=>true,'finished'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>btrdBalanceStatus($ctx,$fs)]);
}
function btrdBalance(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['balance-start','balance-pause','balance-resume','balance-cancel']);
 $action=substr($job['type'],8);
 $control=in_array($action,['pause','cancel'],true);
 $inputFilters=is_array($job['payload']['balance']??null)?$job['payload']['balance']:[];
 $plan=btrdBalancePlan($ctx,$action,$job['scope'],$inputFilters);
 if(!$plan['ok']){
  if($control&&($plan['evidence']['idle']??false)===true)return btrdBalanceAlreadyFinished($ctx,$job,btrdCurrentRef($ctx,$job['scope']['objects'][0])['filesystem']);
  return$plan+['effect'=>false];
 }
 $fs=$plan['evidence']['filesystem'];
 // For the "finished" words: what could be allocated before the first chunk was moved.
 $before=$action==='start'?btrdBalanceUnallocated($ctx,$fs):null;
 $claim=static function()use($ctx,$job,$fs,$action,$plan,$before):array{
  return btrdBalanceRecordMerge($ctx,$fs['fsid'],static function(?array $record)use($job,$fs,$action,$plan,$before):?array{
   if($action==='start'){btrdJobTouched(true);return['schema'=>1,'owner_job_id'=>$job['id'],'tag'=>bin2hex(random_bytes(16)),'active_job_id'=>$job['id'],'fsid'=>$fs['fsid'],'filesystem'=>$job['scope']['objects'][0],'filters'=>$plan['evidence']['filters'],'paused'=>false,'status'=>'running','unallocated_before'=>$before];}
   if(!$record||($record['fsid']??null)!==$fs['fsid']||empty($record['owner_job_id'])||!btrdRecoveryStableMatch($job['scope']['objects'][0],$record['filesystem']??[])){
    btrdFail('PROCESS_OWNERSHIP_UNPROVEN','No matching Director filesystem balance is recorded');
   }
   if($action!=='resume')return null;
   btrdJobTouched(true);
   return array_replace($record,['active_job_id'=>$job['id'],'filesystem'=>$job['scope']['objects'][0],'paused'=>false,'status'=>'running']);
  })??[];
 };
 try{$record=$control?$claim():btrdWithBalanceControlLock($ctx,$job['scope'],$claim);}
 catch(BTRDException$error){
  if(!in_array($error->errorCode,BTRD_BALANCE_REFUSALS,true))throw$error;
  return btrdOutcome(false,$error->errorCode,['reason'=>$error->getMessage()])+['effect'=>false,'message'=>$error->getMessage()];
 }
 $payload=['alias'=>'source/0','state_alias'=>'snapshots/scrubstate'];
 $payload[$action==='start'?'job_id':'owner_job_id']=$record['owner_job_id'];
 if($action==='start')$payload+=['balance'=>$plan['evidence']['filters']]+btrdBalanceMark($record);
 btrdJobCheckpoint($ctx,$job['id'],'balance-intent',['fsid'=>$fs['fsid'],'action'=>$action,'owner_job_id'=>$record['owner_job_id']]+($action==='start'?['filters'=>$plan['evidence']['filters']]:[]));
 $ownerId=$record['active_job_id']??$record['owner_job_id'];
 $space=static function()use($ctx,$fs,$record):array{$before=$record['unallocated_before']??null;$after=$before===null?null:btrdBalanceUnallocated($ctx,$fs);return$after===null?[]:['unallocated_before'=>$before,'unallocated_after'=>$after];};
 if(!$control)btrdAnnounceQuietly($ctx);
 if($action==='cancel'&&is_string($ownerId)&&$ownerId!==''){
  btrdBalanceJobMark($ctx,$ownerId,static function(array $current):?array{
   if(!in_array($current['state'],['running','queued'],true)||($current['cancel_requested']??false)===true)return null;
   $current['cancel_requested']=true;
   return$current;
  });
 }
 try{
  btrdStartDone($ctx);
  $response=btrdExecConfined($ctx,'balance-'.$action,['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$fs)],'payload'=>$payload]);
 }catch(BTRDException$error){
  // The balance ended between the review and the ioctl: a normal result, not a recovery.
  if($control&&in_array($error->errorCode,['BALANCE_NOT_RUNNING','PROCESS_OWNERSHIP_UNPROVEN'],true)&&!btrdBalanceStatus($ctx,$fs)['active'])return btrdBalanceAlreadyFinished($ctx,$job,$fs);
  if(!$control){
   try{btrdWithBalanceControlLock($ctx,$job['scope'],static function()use($ctx,$job,$fs,$action,$record):array{
    if(!btrdBalanceRelease($ctx,$fs,$job['id'],'failed')&&$action==='resume'){
     $live=btrdBalanceStatus($ctx,$fs);
     if($live['owned_by_director']&&$live['paused'])btrdBalanceRecordMerge($ctx,$fs['fsid'],static fn(?array $cur):?array=>($cur['owner_job_id']??null)===$record['owner_job_id']?array_replace($cur,['paused'=>true,'status'=>'paused']):null);
    }
    return[];
   });}catch(BTRDException$cleanup){
    // BUSY: whoever holds the control lock owns the record now; reconcile and the next review release it.
    if($cleanup->errorCode!=='BUSY')throw$cleanup;
   }
  }
  if($error->errorCode==='PROCESS_LIMIT')btrdFail('PROCESS_LIMIT','Balance timed out while rebalancing the filesystem.');
  if(in_array($error->errorCode,BTRD_BALANCE_REFUSALS,true)||in_array($error->errorCode,BTRD_BALANCE_FAILURES,true))return btrdOutcome(false,$error->errorCode,['reason'=>$error->getMessage()]+$space())+['effect'=>false,'message'=>$error->getMessage()];
  throw$error;
 }
 $status=btrdBalanceStatus($ctx,$fs);
 if(!$status['known'])btrdFail('READBACK_UNVERIFIED','Balance status could not be verified');
 $native=is_array($response['data']??null)?$response['data']:[];
 $markPaused=static fn(array $extra=[])=>btrdBalanceRecordMerge($ctx,$fs['fsid'],static fn(?array $cur):?array=>($cur['owner_job_id']??null)===$record['owner_job_id']?array_replace($cur,['paused'=>true,'status'=>'paused']+$extra):null);
 if($action==='pause'){
  if(($native['exit']??1)!==0)btrdFail('READBACK_UNVERIFIED','Balance pause could not be verified');
  if(!$status['active']||!$status['owned_by_director'])return btrdBalanceAlreadyFinished($ctx,$job,$fs);
  if(!$status['paused'])btrdFail('READBACK_UNVERIFIED','Balance pause could not be verified');
  $markPaused(['last_control_job_id'=>$job['id']]);
  return btrdOutcome(true,'BALANCE_PAUSED',['verified'=>true,'paused'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>$status,'native'=>$native]);
 }
 if($action==='cancel'){
  // A paused balance that is cancelled ends here: the job that paused says so.
  if(!$status['owned_by_director']&&is_string($ownerId))btrdBalanceJobMark($ctx,$ownerId,static function(array $current)use($ctx):?array{if($current['state']!=='completed'||!str_starts_with($current['type'],'balance-'))return null;$current['paused_cancelled']=true;$current['ended_at']=($ctx['clock'])();return$current;});
  if(($native['exit']??1)!==0||($status['owned_by_director']&&!$status['cancel_requested']))btrdFail('READBACK_UNVERIFIED','Balance cancellation could not be verified');
  $gone=!$status['owned_by_director'];
  if($gone)btrdBalanceRecordClear($ctx,$fs['fsid'],'cancelled',$record['owner_job_id']);
  if(is_string($ownerId)&&$ownerId!==''){
   btrdBalanceJobMark($ctx,$ownerId,static function(array $current)use($ctx,$job,$status,$gone):?array{
    if($gone?!in_array($current['state'],['running','queued'],true):($current['state']!=='running'||($current['cancel_requested']??false)===true))return null;
    $current['cancel_requested']=true;
    if($gone){
     $current['state']='cancelled';
     $current['stages'][]=['name'=>'balance-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>['verified'=>true,'control_job_id'=>$job['id'],'status'=>$status]];
    }
    return$current;
   });
  }
  return btrdOutcome(true,'BALANCE_CANCELLED',['verified'=>true,'cancelled'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>$status,'native'=>$native]);
 }
 $outcome=is_string($native['outcome']??null)?$native['outcome']:null;
 $exit=(int)($native['exit']??1);
 $owned=$status['owned_by_director'];
 $cancelRequested=(btrdStateReadOptional($ctx,'jobs',$job['id'])['cancel_requested']??false)===true;
 $evidence=['verified'=>true,'objects'=>[$fs['root_ref']],'fsid'=>$fs['fsid'],'status'=>$status,'native'=>$native];
 if($outcome==='paused'||($owned&&$status['paused'])){
  $markPaused();
  return btrdOutcome(true,'BALANCE_PAUSED',['paused'=>true]+$evidence);
 }
 if($outcome==='cancelled'||($outcome!=='completed'&&!$owned&&$cancelRequested)){
  if($owned)btrdFail('READBACK_UNVERIFIED','Balance was cancelled while the kernel still carries it');
  btrdBalanceRecordClear($ctx,$fs['fsid'],'cancelled',$record['owner_job_id']);
  return btrdOutcome(true,'BALANCE_CANCELLED',['cancelled'=>true]+$evidence+$space())+['job_state'=>'cancelled'];
 }
 if($outcome==='completed'||($exit===0&&!$status['active'])){
  if($owned)btrdFail('READBACK_UNVERIFIED','Balance completed while kernel balance is still active');
  btrdBalanceRecordClear($ctx,$fs['fsid'],'idle',$record['owner_job_id']);
  $after=btrdDiagnostics($ctx,$fs);
  if(!$after['complete'])btrdFail('READBACK_UNVERIFIED','Balance diagnostics could not be verified');
  return btrdOutcome(true,'BALANCE_FINISHED',$evidence+['health'=>$after['health']]+(isset($record['unallocated_before'])?['unallocated_before'=>$record['unallocated_before'],'unallocated_after'=>array_sum(btrdUnallocated($after))]:[]));
 }
 if(!$owned){
  btrdBalanceRecordClear($ctx,$fs['fsid'],'failed',$record['owner_job_id']);
  return btrdOutcome(false,'BALANCE_FAILED',['status'=>$status,'native'=>$native])+['effect'=>false];
 }
 btrdFail('BALANCE_FAILED','Native balance did not complete');
}
/**
 * Cancels the balance this job runs, if the kernel still carries it, with a non-request-scoped timeout.
 * 'cancelled' false: there was no live balance of this job (the caller still stops its process).
 */
function btrdBalanceCancelOwned(array $ctx,array $job): array {
 $ctlCtx=$ctx;$ctlCtx['request_scoped']=false;
 return btrdWithBalanceControlLock($ctlCtx,$job['scope'],static function()use($ctlCtx,$job):array{
  $current=btrdCurrentRef($ctlCtx,$job['scope']['objects'][0]);$fs=$current['filesystem'];
  $none=['verified'=>true,'cancelled'=>false,'fsid'=>$fs['fsid'],'owner_job_id'=>$job['id']];
  $record=btrdStateReadOptional($ctlCtx,'balances',$fs['fsid']);
  if(!$record||($record['active_job_id']??$record['owner_job_id']??null)!==$job['id'])return$none;
  if(($record['fsid']??null)!==$fs['fsid']||!btrdRecoveryStableMatch($current['ref'],$record['filesystem']??[]))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Balance filesystem changed');
  if(!btrdBalanceCancelLive($ctlCtx,$fs,$record['owner_job_id']))return$none;
  return['cancelled'=>true,'status'=>btrdBalanceStatus($ctlCtx,$fs)]+$none;
 });
}
/** Cancels the live balance of this owner and verifies it is gone. The caller holds the control lock. */
function btrdBalanceCancelLive(array $ctx,array $fs,string $owner): bool {
 if(!btrdBalanceStatus($ctx,$fs)['owned_by_director'])return false;
 try{btrdExecConfined($ctx,'balance-cancel',['expected_scope'=>['roots'=>btrdScrubNativeRoots($ctx,$fs)],'payload'=>btrdBalancePayload($owner)]);}
 catch(BTRDException$error){
  if(!in_array($error->errorCode,['BALANCE_NOT_RUNNING','PROCESS_OWNERSHIP_UNPROVEN'],true)||btrdBalanceStatus($ctx,$fs)['owned_by_director'])throw$error;
  btrdBalanceRecordClear($ctx,$fs['fsid'],'idle',$owner);
  return false;
 }
 if(btrdBalanceStatus($ctx,$fs)['owned_by_director'])btrdFail('BALANCE_STOP_UNVERIFIED','Owned kernel balance could not be cancelled');
 btrdBalanceRecordClear($ctx,$fs['fsid'],'cancelled',$owner);
 return true;
}
/**
 * Array stop, reboot and plugin removal cancel every balance Director owns, running or paused: finished chunks stay
 * done, and otherwise Btrfs would resume it by itself at the next mount with no owner. A balance that is not ours is
 * never touched. One failure does not keep the others from being stopped. Returns the jobs that were settled.
 */
function btrdBalanceStop(array $ctx): array {
 $ctx['request_scoped']=false;$stopped=[];$failed=null;
 foreach(btrdStateList($ctx,'balances')as$record){
  try{
   $owner=$record['owner_job_id']??null;$active=$record['active_job_id']??$owner;
   if($owner===null&&$active===null)continue;
   if(!is_string($owner)||!is_string($active))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Balance owner record is incomplete');
   $inventory=btrdInventoryOf($ctx,[['fsid'=>$record['fsid']??'']]);$fs=null;
   foreach($inventory['filesystems']as$candidate)if(btrdRecoveryStableMatch($candidate['root_ref'],$record['filesystem']??[]))$fs=$candidate;
   if($fs===null){
    if(($inventory['complete']??false)!==true&&!btrdFilesystemGone($ctx,(string)($record['fsid']??'')))btrdFail('BALANCE_STOP_UNVERIFIED','Balance filesystem could not be looked up');
    btrdBalanceRecordClear($ctx,(string)$record['fsid'],'idle',$owner);continue;
   }
   $proof=btrdWithBalanceControlLock($ctx,['objects'=>[$fs['root_ref']],'targets'=>[],'exclusions'=>[]],static function()use($ctx,$fs,$owner,$active):array{
    $cancelled=btrdBalanceCancelLive($ctx,$fs,$owner);
    if(!$cancelled)btrdBalanceRelease($ctx,$fs,$active);
    return['verified'=>true,'cancelled'=>$cancelled,'fsid'=>$fs['fsid'],'owner_job_id'=>$active];
   });
   $job=btrdStateReadOptional($ctx,'jobs',$active);
   if(($job['state']??null)==='recovery_required'||(in_array($job['state']??null,['running','completed'],true)&&$proof['cancelled'])){
    btrdBalanceJobMark($ctx,$active,static function(array $current)use($ctx,$proof):?array{
     if($current['state']==='running'){$current['state']='cancelled';$current['cancel_requested']=true;}
     if($proof['cancelled'])$current['stopped_by']='array-stop';$current['ended_at']=($ctx['clock'])();
     $current['stages'][]=['name'=>'balance-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>$proof];
     return$current;
    });
    $stopped[]=$active;
   }
  }catch(Throwable$error){$failed??=$error;}
 }
 if($failed!==null)btrdFail('BALANCE_STOP_UNVERIFIED',$failed->getMessage());
 return$stopped;
}

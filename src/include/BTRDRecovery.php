<?php
declare(strict_types=1);
/** Discovery reads exact journal identities; it never reruns a handler or adopts a candidate. */
function btrdRecoveryProcessQuiet(array $ctx,array $job): bool {
 $owned=$job['process']??null;if(!is_array($owned))return true;$boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));if($boot!==''&&isset($owned['boot_id'])&&$boot!==$owned['boot_id'])return true;
 try{$actual=($ctx['process_probe'])($owned['pid']);foreach(['pid','pgid','boot_id','start_time','job_id']as$key)if(!isset($actual[$key],$owned[$key])||$actual[$key]!==$owned[$key])return true;return false;}catch(BTRDException$error){
  // A reused PID without this job's marker, or an unreadable identity, proves the recorded worker is gone.
  if(in_array($error->errorCode,['PROCESS_GONE','PROCESS_OWNERSHIP_UNPROVEN','PROCESS_IDENTITY_UNKNOWN'],true))return true;throw$error;
 }
}
/** The kernel has no such filesystem mounted anywhere, so it runs nothing on it. Unknown, and so false, without its list. */
function btrdFilesystemGone(array $ctx,string $fsid): bool {
 if(preg_match('/^[a-f0-9-]{36}$/D',$fsid)!==1)return false;
 $paths=btrdDevicePaths($ctx);$list=$paths['btrfs_sys'];clearstatcache();if(is_dir($list))return!file_exists($list.'/'.$fsid);
 // No list at all: the kernel has not loaded Btrfs since it started, so none is mounted.
 $known=(string)@file_get_contents($paths['proc'].'/filesystems');return $known!==''&&preg_match('/^(nodev)?\tbtrfs$/m',$known)!==1;
}
/** A pool that was removed can never be asked again. A scrub also ends with the boot it ran in; a balance goes on at the next mount. */
function btrdRecoveryKernelIdle(array $ctx,array $job,bool $endsWithBoot): bool {
 $then=$job['process']['boot_id']??null;$now=btrdBootId();
 return $endsWithBoot&&is_string($then)&&$then!==''&&$now!==''&&$then!==$now||btrdFilesystemGone($ctx,(string)($job['scope']['objects'][0]['fsid']??''));
}
function btrdRecoveryStableMatch(array $actual,array $expected): bool {
 foreach(['fsid','uuid','subvol_id','path_token']as$key)if(isset($expected[$key])&&($actual[$key]??null)!==$expected[$key])return false;return isset($expected['fsid'],$expected['subvol_id']);
}
/**
 * Recovery compares metadata only and never reads file contents: it runs every minute under the worker
 * lock and inside a review request, and a snapshot can hold terabytes. A copy that passes every other
 * check is therefore not verified here; the next run compares the contents before using it.
 */
function btrdRecoveryReceive(array $ctx,array $source,array $target,array $evidence): array {
 $result=btrdReconcileReceive($ctx,['source'=>$source,'target'=>$target,'evidence'=>$evidence]);
 if(($result['verification']['code']??null)==='MANIFEST_MISMATCH')$result['verification']['code']='CONTENT_NOT_VERIFIED';
 return$result;
}
/** A remote candidate is observed under its persisted receiver authority, never adopted. */
function btrdRecoverySshDiscover(array $ctx,array $job,array $intent,array $inventory): array {
 $result=['objects'=>[],'receives'=>[],'issues'=>[]];$target=$intent['receiver']??[];
 try{
  if(($inventory['complete']??false)!==true)btrdFail('INVENTORY_INCOMPLETE','Complete source inventory is required for remote recovery');
  if(($target['type']??null)!=='ssh'||($target['id']??null)!==($intent['target_id']??null))btrdFail('REMOTE_SCOPE_CHANGED','Recorded receiver does not match its target intent');btrdSshTargetValidate($target);
  $credential=btrdCredentialFiles($ctx,$target['credential_id']);$mount=$target['ref']['mount_identity'];
  if($credential['id']!==$target['credential_id']||$credential['revision']!==$target['credential_revision'])btrdFail('CREDENTIAL_CHANGED','Receiver credential changed after the transfer intent');
  foreach(['host','port','user','fingerprint']as$key)if(($credential[$key]??null)!==($mount[$key]??null))btrdFail('CREDENTIAL_CHANGED','Receiver endpoint or host key changed after the transfer intent');
  $prefix=btrdSshTargetUrl($credential,'targets/'.$target['id']);if(($intent['target_prefix']??null)!==$prefix)btrdFail('REMOTE_SCOPE_CHANGED','Recorded transfer URL differs from the pinned receiver');
  $sources=[];foreach($intent['objects']??[]as$expected){$expected=btrdObjectRef($expected);$matches=[];foreach($inventory['filesystems']as$fs)foreach($fs['subvolumes']as$row)if(btrdRecoveryStableMatch($row['ref'],$expected))$matches[]=['filesystem'=>$fs,'object'=>$row,'ref'=>$row['ref']];if(count($matches)!==1)btrdFail('IDENTITY_CHANGED','Recorded snapshot no longer matches one current source');$source=$matches[0];$name=basename(btrdPathTokenDecode($expected['path_token']));if(!preg_match('/^[A-Za-z0-9_.+-]{1,255}$/D',$name)||$name==='.'||$name==='..'||isset($sources[$name]))btrdFail('TRANSFER_AMBIGUOUS','Recorded source snapshot name is ambiguous');$sources[$name]=$source;}
  if(!$sources)btrdFail('IDENTITY_CHANGED','No exact recorded source snapshot is available');$first=reset($sources);$listing=btrdSshQuery($ctx,$credential,[btrdObjectRoot($first)],'list');btrdSshTargetValidate($credential,$target,$listing);
  if(!is_array($listing['subvolumes']??null)||!array_is_list($listing['subvolumes']))btrdFail('REMOTE_SCOPE_CHANGED','Complete receiver object list is required');
  foreach($sources as$name=>$source){$matches=[];foreach($listing['subvolumes']as$row)if(btrdPathTokenDecode($row['path_token']??'')===$name)$matches[]=$row;if(count($matches)!==1){$result['issues'][]=['code'=>count($matches)?'TRANSFER_AMBIGUOUS':'RECEIVE_UNVERIFIED','target_id'=>$target['id'],'source'=>$source['ref']];continue;}
   $listed=$matches[0];$receivedRef=btrdSshReceivedRef($target,$listed);if($receivedRef['fsid']!==$target['ref']['fsid'])btrdFail('REMOTE_SCOPE_CHANGED','Received candidate belongs to a different filesystem');$receive=['source'=>$source['ref'],'target'=>$receivedRef,'target_id'=>$target['id'],'verification'=>['state'=>'recovery_required','retain_partial'=>true,'automatic_retry'=>false,'automatic_cleanup'=>false]];
   try{
    if(($source['object']['ro']??false)!==true||($listed['ro']??false)!==true)btrdFail('RECEIVE_WRITABLE','Recorded source and received candidate must remain read only');if(($listed['received_uuid']??null)!==$source['ref']['uuid']||$listed['uuid']===$source['ref']['uuid'])btrdFail('RECEIVED_UUID_MISMATCH','Candidate does not identify the recorded source snapshot');
    $evidence=['target_fresh'=>is_array($intent['before_uuids']??null)&&!in_array($receivedRef['uuid'],$intent['before_uuids'],true),'expected_source_url'=>'/btrd/snapshots/'.($job['definition_id']??'').'/'.$name,'expected_target_url'=>$prefix.'/'.$name];
    foreach($job['stages']as$proof)if(($proof['name']??null)==='transfer-proof'&&($proof['evidence']['target_id']??null)===$target['id']){$evidence['btrbk_exit']=$proof['evidence']['exit']??null;$evidence['send_record']=in_array($evidence['expected_source_url'],$proof['evidence']['sent']??[],true);$transaction=btrdSendTransaction($proof['evidence']['transactions']??[],$evidence['expected_source_url'],$evidence['expected_target_url']);if($transaction!==null)$evidence['transaction']=$transaction;}
    $receive['verification']=btrdRecoveryReceive($ctx,$source['object'],array_replace($listed,array_intersect_key($receivedRef,['fsid'=>0,'uuid'=>0,'subvol_id'=>0])),$evidence);
   }catch(Throwable$error){$receive['verification']['code']=$error instanceof BTRDException?$error->errorCode:'READBACK_UNAVAILABLE';}
   $result['receives'][]=$receive;$result['objects'][]=['ref'=>$receivedRef,'current_ref'=>$receivedRef,'status'=>'present','candidate_only'=>true];
  }
 }catch(Throwable$error){$result['issues'][]=['code'=>$error instanceof BTRDException?$error->errorCode:'READBACK_UNAVAILABLE','target_id'=>$intent['target_id']??null];}
 return$result;
}
function btrdRecoveryRememberObject(array &$result,array $item): void {
 foreach($result['objects']as$i=>$old)if(btrdIdentityMatches($old['ref'],$item['ref'])){$result['objects'][$i]=$item;return;}$result['objects'][]=$item;
}
function btrdRecoveryDiscover(array $ctx,array $job): array {
 $refs=[];$add=static function(array $ref)use(&$refs):void{try{$ref=btrdScopeRef($ref);$refs[hash('sha256',btrdCanonical(array_intersect_key($ref,array_flip(['kind','fsid','uuid','subvol_id','path_token']))))]=$ref;}catch(BTRDException){}};
 // One damaged journal is an issue of its job, not a failed tick for every job.
 $damaged=false;try{foreach(btrdNativeJournalRefs($ctx,$job)as$item)if(is_array($item['ref']??null))$add($item['ref']);}catch(BTRDException$error){if($error->errorCode!=='STATE_CORRUPT')throw$error;$damaged=true;}foreach($job['retained']as$item)if(is_array($item['ref']??null))$add($item['ref']);foreach($job['stages']as$stage)foreach($stage['objects']??$stage['evidence']['objects']??[]as$ref)if(is_array($ref))$add($ref);
 $result=['schema'=>1,'objects'=>[],'receives'=>[],'issues'=>[],'automatic_retry'=>false,'automatic_cleanup'=>false,'automatic_adoption'=>false];if($damaged)$result['issues'][]=['code'=>'NATIVE_JOURNAL_INVALID'];$inventory=null;
 if($job['type']==='snapshot'&&!$damaged)foreach(btrdNativeJournalRead($ctx,$job)['intended']as$token)$result['issues'][]=['code'=>'SNAPSHOT_UNVERIFIED','path'=>btrdShownPath((string)base64_decode(strtr($token,'-_','+/')))];
 if(isset($ctx['native_helper'])){
  // The disks this job named: its objects, and for each transfer its sources and local receive folder.
  $wanted=array_merge(array_values($refs),$job['scope']['objects'],$job['scope']['targets']??[]);foreach($job['stages']as$stage)if(($stage['name']??null)==='target-intent'){$intent=$stage['evidence']??[];array_push($wanted,...array_values(array_filter(array_merge([$intent['receiver']['ref']??null,$intent['private']['root']??null],$intent['objects']??[]),'is_array')));}
  $inventory=btrdInventoryOf($ctx,$wanted);if(!$inventory['complete'])$result['issues'][]=['code'=>'INVENTORY_INCOMPLETE'];}
 foreach($refs as$ref){$item=['ref'=>$ref,'status'=>'unavailable'];try{if(($ref['mount_identity']['transport']??null)==='ssh')btrdFail('REMOTE_READBACK_PENDING','Remote identity requires its recorded receiver authority');if($inventory!==null){$matches=[];foreach($inventory['filesystems']as$fs)foreach(array_merge([['ref'=>$fs['root_ref']]],$fs['subvolumes'])as$row)if(btrdRecoveryStableMatch($row['ref'],$ref))$matches[]=$row['ref'];if(count($matches)!==1)btrdFail(count($matches)?'IDENTITY_AMBIGUOUS':'IDENTITY_CHANGED','Recorded object cannot be identified uniquely');$actual=$matches[0];}else{$actual=($ctx['identity_probe'])($ref);if(!btrdRecoveryStableMatch($actual,$ref))btrdFail('IDENTITY_CHANGED','Recorded object changed');}$item['status']='present';$item['current_ref']=$actual;}catch(Throwable$error){$item['code']=$error instanceof BTRDException?$error->errorCode:'READBACK_UNAVAILABLE';}$result['objects'][]=$item;}
 foreach($job['stages']as$stage){if(($stage['name']??null)!=='target-intent')continue;$intent=$stage['evidence']??[];$target=$intent['receiver']??[];if(($target['type']??null)==='ssh'){$remote=btrdRecoverySshDiscover($ctx,$job,$intent,$inventory??[]);foreach($remote['objects']as$item)btrdRecoveryRememberObject($result,$item);$result['receives']=array_merge($result['receives'],$remote['receives']);$result['issues']=array_merge($result['issues'],$remote['issues']);continue;}if(($target['type']??null)!=='local'){$result['issues'][]=['code'=>'RECEIVER_SCOPE_UNPROVEN','target_id'=>$intent['target_id']??null];continue;}if($inventory===null)continue;$private=$intent['private']??[];$relative=$private['relative']??null;$native=$private['root']??[];
  if(!is_string($relative)||!preg_match('~^\.btrfs-director/receives/[A-Za-z0-9_-]+$~D',$relative)||($native['fsid']??null)!==($target['ref']['fsid']??null)){$result['issues'][]=['code'=>'RECEIVER_SCOPE_UNPROVEN'];continue;}
  $receiver=null;foreach($inventory['filesystems']as$fs)if($fs['fsid']===$native['fsid'])$receiver=$fs;if($receiver===null){$result['issues'][]=['code'=>'RECEIVER_UNAVAILABLE','target_id'=>$intent['target_id']??null];continue;}$directory=[];foreach($receiver['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$relative&&($row['ref']['uuid']??null)===($native['uuid']??null)&&$row['ref']['subvol_id']===($native['subvol_id']??null))$directory[]=$row;if(count($directory)!==1){$result['issues'][]=['code'=>'RECEIVER_IDENTITY_CHANGED'];continue;}
  foreach($intent['objects']??[]as$sourceRef){$source=null;foreach($inventory['filesystems']as$fs)foreach($fs['subvolumes']as$row)if(btrdRecoveryStableMatch($row['ref'],$sourceRef))$source=['filesystem'=>$fs,'object'=>$row,'ref'=>$row['ref']];if($source===null){$result['issues'][]=['code'=>'RECOVERY_SOURCE_IDENTITY_UNAVAILABLE','target_id'=>$intent['target_id']??null];continue;}$name=basename(btrdPathTokenDecode($sourceRef['path_token']));if(!preg_match('/^[A-Za-z0-9_.+-]{1,255}$/D',$name)||$name==='.'||$name==='..')continue;$found=[];foreach($receiver['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$relative.'/'.$name)$found[]=$row;if(count($found)!==1){$result['issues'][]=['code'=>count($found)?'TRANSFER_AMBIGUOUS':'RECEIVE_NOT_FOUND','target_id'=>$intent['target_id']??null];continue;}$received=$found[0];$receive=['source'=>$source['ref'],'target'=>$received['ref'],'target_id'=>$intent['target_id']??null,'verification'=>['state'=>'recovery_required','retain_partial'=>true,'automatic_retry'=>false]];
   $evidence=['target_fresh'=>is_array($intent['before_uuids']??null)&&!in_array($received['ref']['uuid'],$intent['before_uuids'],true),'expected_source_url'=>'/btrd/snapshots/'.($job['definition_id']??'').'/'.$name,'expected_target_url'=>($intent['target_prefix']??'').'/'.$name];foreach($job['stages']as$proof)if(($proof['name']??null)==='transfer-proof'&&($proof['evidence']['target_id']??null)===($intent['target_id']??null)){$evidence['btrbk_exit']=$proof['evidence']['exit']??null;$evidence['send_record']=in_array($evidence['expected_source_url'],$proof['evidence']['sent']??[],true);$transaction=btrdSendTransaction($proof['evidence']['transactions']??[],$evidence['expected_source_url'],$evidence['expected_target_url']);if($transaction!==null)$evidence['transaction']=$transaction;}
   try{$receive['verification']=btrdRecoveryReceive($ctx,$source['object'],$received,$evidence);}catch(Throwable$error){$receive['verification']['code']=$error instanceof BTRDException?$error->errorCode:'READBACK_UNAVAILABLE';}$result['receives'][]=$receive;btrdRecoveryRememberObject($result,['ref'=>$received['ref'],'current_ref'=>$received['ref'],'status'=>'present','candidate_only'=>true]);
  }
 }
 if(in_array($job['type'],['scrub-start','scrub-resume'],true)){$result['scrub']=['kernel_active'=>null,'code'=>'SCRUB_STATE_UNKNOWN'];try{$expected=$job['scope']['objects'][0]??[];$filesystem=null;foreach($inventory['filesystems']??[]as$fs)if(btrdRecoveryStableMatch($fs['root_ref'],$expected))$filesystem=$fs;if($filesystem===null)btrdFail('IDENTITY_CHANGED','Scrub filesystem is unavailable');$result['scrub']=btrdScrubStatus($ctx,$filesystem);}catch(Throwable$error){$result['scrub']['code']=$error instanceof BTRDException?$error->errorCode:'SCRUB_STATE_UNKNOWN';}if(($result['scrub']['kernel_active']??null)===null&&btrdRecoveryKernelIdle($ctx,$job,true))$result['scrub']['kernel_active']=false;}
 if(in_array($job['type'],['balance-start','balance-resume'],true)){$result['balance']=['known'=>false,'active'=>null,'running'=>null,'paused'=>null,'code'=>'BALANCE_STATE_UNKNOWN'];try{$expected=$job['scope']['objects'][0]??[];$filesystem=null;foreach($inventory['filesystems']??[]as$fs)if(btrdRecoveryStableMatch($fs['root_ref'],$expected))$filesystem=$fs;if($filesystem===null)btrdFail('IDENTITY_CHANGED','Balance filesystem is unavailable');$result['balance']=btrdBalanceStatus($ctx,$filesystem);}catch(Throwable$error){$result['balance']['code']=$error instanceof BTRDException?$error->errorCode:'BALANCE_STATE_UNKNOWN';}if(($result['balance']['known']??false)!==true&&btrdRecoveryKernelIdle($ctx,$job,false))$result['balance']=['known'=>true,'active'=>false,'running'=>false,'paused'=>null,'code'=>'FILESYSTEM_NOT_MOUNTED'];}
 // A device operation the kernel carries on after its worker is gone shows here, with the devices as they are now.
 if(in_array($job['type'],BTRD_DEVICE_JOBS,true)){$result['device']=['code'=>'DEVICE_STATE_UNKNOWN'];try{$expected=$job['scope']['objects'][0]??[];$filesystem=null;foreach($inventory['filesystems']??[]as$fs)if(btrdRecoveryStableMatch($fs['root_ref'],$expected))$filesystem=$fs;if($filesystem===null)btrdFail('IDENTITY_CHANGED','Device filesystem is unavailable');$result['device']=['busy_with'=>btrdSysfsText(btrdDevicePaths($ctx)['btrfs_sys'].'/'.$filesystem['fsid'].'/exclusive_operation',64),'replace'=>$job['type']==='device-replace'?btrdDeviceReplaceStatus($ctx,$filesystem)['state']:null,'devices'=>array_map(static fn($d)=>array_intersect_key($d,array_flip(['devid','path','total_bytes','missing'])),btrdDiagnostics($ctx,$filesystem)['devices'])];}catch(Throwable$error){$result['device']['code']=btrdFilesystemGone($ctx,(string)($job['scope']['objects'][0]['fsid']??''))?'FILESYSTEM_NOT_MOUNTED':($error instanceof BTRDException?$error->errorCode:'DEVICE_STATE_UNKNOWN');}}
 return$result;
}
/** What recovery found. The scrub status text follows the pool's used space ("Total to scrub"): kept as evidence, not compared. */
function btrdRecoveryFindings(array $discovery): array {unset($discovery['scrub']['text'],$discovery['balance']['expected'],$discovery['balance']['considered'],$discovery['balance']['completed']);return$discovery;}
function btrdRecoveryCheckpoint(array $ctx,array $job,?array &$found=null): array {
 $found=$discovery=btrdRecoveryDiscover($ctx,$job);if(btrdCanonical(btrdRecoveryFindings($job['recovery']??[]))===btrdCanonical(btrdRecoveryFindings($discovery)))return$job;$job['recovery']=$discovery;$known=[];foreach($job['retained']as$item)if(isset($item['ref']))$known[hash('sha256',btrdCanonical($item['ref']))]=true;foreach($discovery['objects']as$item){$ref=$item['current_ref']??$item['ref'];$key=hash('sha256',btrdCanonical($ref));if(!isset($known[$key])){$job['retained'][]=['reason'=>'recovery-discovery','ref'=>$ref,'candidate_only'=>true];$known[$key]=true;}}$job['stages'][]=['name'=>'recovery-discovery','time'=>($ctx['clock'])(),'evidence'=>$discovery];return btrdJobSave($ctx,$job);
}
function btrdRecoveryPayload(array $job): array {
 return['scope'=>$job['scope'],'definition_revision'=>$job['revision'],'request'=>['job_id'=>$job['id'],'resolution'=>'acknowledge-retained','discovery_hash'=>hash('sha256',btrdCanonical(btrdRecoveryFindings($job['recovery']??[])))]];
}
function btrdRecoveryReview(array $ctx,string $jobId): array {
 btrdRequireMutationAuth($ctx);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='recovery_required')btrdFail('JOB_STATE','Only recovery jobs can be reviewed');
 // A rollback is finished rather than acknowledged: Review recovery tries again now. Only one that the helper, in this
 // very attempt, found unable to go on gets a token.
 $unknown=false;if($job['type']==='rollback')$job=btrdWithRollbackLocks($ctx,$job,static function()use($ctx,$job,&$unknown):array{return btrdRollbackRecover($ctx,$job,$unknown);});
 if($job['state']!=='recovery_required'||$job['type']==='rollback'&&!$unknown){$summary=['job_id'=>$jobId,'job_state'=>$job['state']];if($job['state']==='recovery_required'){$summary['error']=$job['error']??null;foreach($job['stages']as$stage)if($summary['error']==='ROLLBACK_UNFINISHED'&&$stage['name']==='rollback-unfinished')$summary['unfinished']=$stage['evidence'];}return['action'=>'recovery-acknowledge','token'=>null,'summary'=>$summary];}
 $job=btrdRecoveryCheckpoint($ctx,$job,$found);$review=btrdReviewCreate($ctx,'recovery-acknowledge',btrdRecoveryPayload($job));$where=$job['type']==='rollback'?btrdRollbackWhere($ctx,$job):null;$review['summary']=['job_id'=>$jobId,'job_type'=>$job['type'],'job_revision'=>$job['revision'],'resolution'=>'acknowledge-retained','discovery'=>$found,'retained'=>$job['retained']]+($where===null?[]:['rollback'=>$where]);return$review;
}
/** A rollback that is tried or ended from the web takes the locks of its worker, in the same order; BUSY otherwise. */
function btrdWithRollbackLocks(array $ctx,array $job,callable $operation): array {
 // The disk is read before any lock is held: while it spins up, an array stop or start is not kept waiting. What
 // fails here fails again inside, where the job names it.
 $record=btrdRollbackStages($job)['rollback-intent']??null;if($record!==null)try{btrdRollbackRows($ctx,$record['source']);}catch(BTRDException){}
 return btrdWithLocks($ctx,$job['scope'],static function()use($ctx,$operation):array{$admission=btrdLifecycleSharedEnter($ctx);try{return$operation();}finally{btrdLifecycleSharedLeave($admission);}},btrdLockMode('rollback'));
}
function btrdRecoveryResolve(array $ctx,string $jobId,string $token): array {
 btrdRequireMutationAuth($ctx);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));
 return$job['type']==='rollback'?btrdWithRollbackLocks($ctx,$job,static fn():array=>btrdRecoveryAcknowledge($ctx,$jobId,$token)):btrdRecoveryAcknowledge($ctx,$jobId,$token);
}
/** The disk may have changed since the review: the helper has to say once more, now, that the rollback cannot go on. */
function btrdRollbackClose(array $ctx,array $job): array {
 $unknown=false;$job=btrdRollbackRecover($ctx,$job,$unknown,true);
 if($job['state']!=='recovery_required')btrdFail('JOB_STATE','The rollback has been finished; there is nothing to acknowledge');
 if(!$unknown)btrdFail((string)($job['error']??'BUSY'),'The rollback cannot be closed now; it is tried again later');
 return btrdRollbackAbandon($ctx,$job);
}
/** A refused or interrupted Acknowledge is named in the waiting job, as a failed attempt is. */
function btrdRollbackNamed(array $ctx,string $jobId,callable $operation): mixed {
 try{return$operation();}
 catch(BTRDException$error){btrdJobMerge($ctx,$jobId,static function(array $current)use($error): ?array{if($current['state']!=='recovery_required')return null;$current['error']=$error->errorCode;return$current;});throw$error;}
}
/** The kernel carries a device operation on by itself, so the record says what it did, not that it was cancelled. */
function btrdRecoveryDeviceRecord(array $job,string $outcome): array {
 $job['device_outcome']=$outcome;unset($job['error'],$job['error_message']);
 if($outcome==='finished')$job['state']='completed';
 elseif(isset(['write_errors'=>1,'not_finished'=>1,'unreadable'=>1][$outcome])){$job['state']='failed';$job['error']=['write_errors'=>'REPLACE_WRITE_ERRORS','not_finished'=>'DEVICE_NOT_FINISHED','unreadable'=>'DEVICE_STATE_UNKNOWN'][$outcome];}
 return$job;
}
function btrdRecoveryAcknowledge(array $ctx,string $jobId,string $token): array {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.recovery-'.hash('sha256',$jobId));if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);btrdFail('BUSY','Recovery is being reviewed');}try{$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='recovery_required')btrdFail('JOB_STATE','Recovery is no longer pending');if(!btrdRecoveryProcessQuiet($ctx,$job))btrdFail('RECOVERY_PROCESS_ACTIVE','The owned worker is still active');$record=$job['type']==='rollback'?btrdRollbackStages($job)['rollback-intent']??null:null;if($record!==null)btrdRollbackNamed($ctx,$jobId,static fn():array=>btrdRollbackDisk($ctx,$record['source']));$job=btrdRecoveryCheckpoint($ctx,$job);if(in_array($job['type'],['scrub-start','scrub-resume'],true)&&($job['recovery']['scrub']['kernel_active']??null)!==false)btrdFail('SCRUB_STOP_UNVERIFIED','The recorded kernel scrub must be confirmed idle before acknowledging recovery');if(in_array($job['type'],['balance-start','balance-resume'],true)&&((($job['recovery']['balance']['known']??false)!==true)||(($job['recovery']['balance']['running']??true)!==false&&($job['recovery']['balance']['owned_by_director']??true)!==false)))btrdFail('BALANCE_STOP_UNVERIFIED','The recorded kernel balance must be confirmed idle, paused or external before acknowledging recovery');$outcome=in_array($job['type'],BTRD_DEVICE_JOBS,true)?btrdDeviceOutcome($ctx,$job):null;$proof=btrdReviewConsume($ctx,$token,btrdRecoveryPayload($job));if(($proof['evidence']['action']??null)!=='recovery-acknowledge')btrdFail('REVIEW_ACTION_CHANGED','Review belongs to another action');if($job['type']==='rollback'){$job=btrdRollbackNamed($ctx,$jobId,static fn():array=>btrdRollbackClose($ctx,$job));unset($job['error']);}$job['state']='cancelled';$job['resolution']='acknowledge-retained';if($outcome!==null)$job=btrdRecoveryDeviceRecord($job,$outcome);$job['stages'][]=['name'=>'recovery-acknowledged','time'=>($ctx['clock'])(),'retained'=>true,'effects_replayed'=>false];$job=btrdJobSave($ctx,btrdReleaseAcknowledged($ctx,$job));if(in_array($job['type'],['balance-start','balance-resume'],true))try{btrdBalanceReleaseJob($ctx,$job);}catch(Throwable$error){error_log('BALANCE_RELEASE_FAILED '.($error instanceof BTRDException?$error->errorCode:'WORKER_ERROR'));}return$job;}finally{flock($gate,LOCK_UN);fclose($gate);}
}

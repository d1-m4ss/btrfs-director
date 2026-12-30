<?php
declare(strict_types=1);
function btrdJobValidate(array $job): array {
 if(($job['schema']??null)!==1||!in_array($job['state']??null,['queued','running','completed','failed','cancelled','recovery_required'],true)||!is_array($job['stages']??null)||!is_array($job['retained']??null))btrdFail('STATE_CORRUPT','Invalid job journal');btrdScope($job['scope']??[]);return$job;
}
function btrdLifecycleAdmissionEnter() {
 $gate=btrdOpenPrivate(btrdRuntimeOwner().'/.lifecycle');if(!flock($gate,LOCK_SH|LOCK_NB)){fclose($gate);btrdFail('RUNTIME_BUSY','A runtime transition is in progress');}return$gate;
}
function btrdLifecycleContextCheck(array $ctx): void {
 if(btrdStopRequested($ctx))btrdFail('RUNTIME_STOPPED','A stop of Director is under way');
 if((btrdStateReadOptional($ctx,'runtime','stop')['stopped']??false)===true)btrdFail('RUNTIME_STOPPED','Start Director before submitting or executing work');
 if(!btrdRuntimeReady($ctx))btrdFail('RUNTIME_NOT_READY','Complete the verified startup before submitting or executing work');
}
function btrdLifecycleSharedEnter(array $ctx) {
 $gate=btrdLifecycleAdmissionEnter();try{btrdLifecycleContextCheck($ctx);}catch(Throwable$error){btrdLifecycleSharedLeave($gate);throw$error;}return$gate;
}
function btrdLifecycleSharedLeave($gate): void {flock($gate,LOCK_UN);fclose($gate);}
function btrdJobId(string $owner,string $requestId): string {return'j'.substr(hash('sha256',$owner.':'.$requestId),0,40);}
/** A retry of the exact reviewed request by the same session returns its job; the guards would now refuse it because of that very job. */
function btrdJobRetry(array $ctx,string $requestId,string $clientHash): ?array {
 $job=btrdStateReadOptional($ctx,'jobs',btrdJobId('session:'.hash('sha256',$ctx['auth']['session_id']),$requestId));return$job!==null&&hash_equals($job['client_hash']??'',$clientHash)?btrdJobValidate($job):null;
}
function btrdEnqueue(array $ctx,string $type,array $request): array {
 btrdFields($request,['scope','definition_revision','definition_id','request_id','payload','review','grant','client_hash','schedule_id'],['scope','definition_revision','request_id']);if(!preg_match('/^[a-z][a-z0-9_-]{0,47}$/D',$type)||!is_string($request['request_id'])||!preg_match('/^[A-Za-z0-9_-]{1,96}$/D',$request['request_id'])||!is_int($request['definition_revision'])||$request['definition_revision']<0)btrdFail('INVALID_INPUT','Invalid job intent');
 $scope=btrdScope($request['scope']);btrdScopeAction($scope,$type);$payload=$request['payload']??[];if(!is_array($payload)||strlen(btrdCanonical($payload))>(in_array($type,['archive','restore'],true)?262144:65536))btrdFail('INVALID_INPUT','Invalid job payload');$auth=$ctx['auth']??[];$scheduled=($auth['authenticated']??false)===true&&($auth['method']??null)==='CLI'&&($auth['scheduler']??false)===true;
 if(!$scheduled)btrdRequireMutationAuth($ctx);$lifecycle=btrdLifecycleSharedEnter($ctx);try{$owner=$scheduled?(isset($request['schedule_id'])?'maintenance:'.$request['schedule_id']:'definition:'.($request['definition_id']??'')):'session:'.hash('sha256',$auth['session_id']);$identity=['type'=>$type,'scope'=>$scope,'definition_revision'=>$request['definition_revision'],'definition_id'=>$request['definition_id']??null,'payload'=>$payload,'owner'=>$owner];$fingerprint=hash('sha256',btrdCanonical($identity));$id=btrdJobId($owner,$request['request_id']);$old=btrdStateReadOptional($ctx,'jobs',$id);if($old!==null){if(!hash_equals($old['request_hash']??'',$fingerprint))btrdFail('REQUEST_CONFLICT','Request ID already has a different intent');return btrdJobValidate($old);}
 if($scheduled&&isset($request['schedule_id'])){if(($problem=btrdPlanGrantProblem($ctx,$request['schedule_id'],$request['definition_revision'],$scope))!==null||btrdCanonical(btrdStateRead($ctx,'maintenance',$request['schedule_id'])['grant'])!==btrdCanonical($request['grant']??[]))btrdFail('GRANT_REVISION_CHANGED','The schedule changed');$authorization=['kind'=>'grant','schedule_id'=>$request['schedule_id']];}
 elseif($scheduled){if(!isset($request['definition_id'],$request['grant']))btrdFail('GRANT_REQUIRED','Scheduled job requires a definition grant');$definition=btrdStateRead($ctx,'definitions',$request['definition_id']);if(($definition['enabled']??false)!==true||($definition['revision']??null)!==$request['definition_revision']||btrdCanonical($definition['grant']??[])!==btrdCanonical($request['grant']))btrdFail('GRANT_REVISION_CHANGED','Scheduled definition changed');$guard=btrdGrantCheck($ctx,$definition,$scope);if(!$guard['ok'])btrdFail($guard['code'],'Scheduled scope no longer matches');$authorization=['kind'=>'grant','definition_id'=>$request['definition_id']];}
 else{if(isset($request['grant']))btrdFail('GRANT_FORBIDDEN','HTTP cannot delegate scheduled execution');$reviewPayload=['scope'=>$scope,'definition_revision'=>$request['definition_revision'],'request'=>$payload];if(isset($request['definition_id']))$reviewPayload['definition_id']=$request['definition_id'];$proof=btrdReviewConsume($ctx,$request['review']??'',$reviewPayload);if($proof['evidence']['action']!==$type)btrdFail('REVIEW_ACTION_CHANGED','Review belongs to another action');$authorization=['kind'=>'review','action'=>$type];}
 $now=($ctx['clock'])();$job=['schema'=>1,'type'=>$type,'state'=>'queued','definition_revision'=>$request['definition_revision'],'definition_id'=>$request['definition_id']??null,'scope'=>$scope,'payload'=>$payload,'request_id'=>$request['request_id'],'request_hash'=>$fingerprint,'authorization'=>$authorization,'owner'=>$owner]+(isset($request['client_hash'])?['client_hash'=>$request['client_hash']]:[])+(in_array($type,BTRD_ANNOUNCED_JOBS,true)?['announce'=>true]:[])+['created'=>$now,'updated'=>$now,'started_at'=>null,'stages'=>[['name'=>'intent','time'=>$now,'scope'=>$scope]],'retained'=>[]];return btrdStateCas($ctx,'jobs',$id,0,$job);
 }finally{btrdLifecycleSharedLeave($lifecycle);}
}
/** Long lists keep their newest items, with the total beside them. */
function btrdJournalWindow(array $value): array {
 $list=array_is_list($value);foreach(array_keys($value)as$key){$item=$value[$key];if(!is_array($item))continue;if(array_is_list($item)&&count($item)>100){if(!$list)$value[$key.'_total']=count($item);$item=array_slice($item,-100);}$value[$key]=btrdJournalWindow($item);}return$value;
}
/**
 * The record stays bounded however many objects a job handles: a repeated stage keeps its
 * newest entries and counts the rest, so a long run can never outgrow the state limit.
 */
function btrdJobCompact(array $job): array {
 $seen=[];$kept=[];for($i=count($job['stages'])-1;$i>=0;--$i){$stage=$job['stages'][$i];$name=(string)($stage['name']??'');$seen[$name]=($seen[$name]??0)+1;if($seen[$name]>($name==='recovery-discovery'?1:50)){$job['omitted_stages'][$name]=($job['omitted_stages'][$name]??0)+1;continue;}$kept[]=btrdJournalWindow($stage);}
 $job['stages']=array_reverse($kept);if(isset($job['children']))$job['children']=btrdJournalWindow($job['children']);return$job;
}
/**
 * As in ZFS Director: when a run started and when it ended. An end that nobody saw is stored as
 * null and stays unknown. Records made before these fields get neither.
 */
function btrdJobTimes(array $job,int $now): array {
 if(!array_key_exists('started_at',$job))return$job;
 if($job['state']==='running')$job['started_at']??=$now;elseif($job['state']!=='queued'&&!array_key_exists('finished_at',$job))$job['finished_at']=$now;
 return$job;
}
function btrdJobSave(array $ctx,array $job): array {$now=($ctx['clock'])();$job['updated']=$now;return btrdStateCas($ctx,'jobs',$job['id'],$job['revision'],btrdJobCompact(btrdJobTimes(btrdJobValidate($job),$now)));}
function btrdRunningOperation(array $ctx,array $job,array $types): array {
 if(!isset($ctx['active_job'],$job['id'])||$ctx['active_job']!==$job['id'])btrdFail('JOB_AUTHORIZATION_REQUIRED','Mutation must execute through its owned worker');
 $stored=btrdJobValidate(btrdStateRead($ctx,'jobs',$job['id']));if($stored['state']!=='running'||!in_array($stored['type'],$types,true)||!in_array($stored['authorization']['kind']??null,['review','grant'],true)||btrdCanonical($stored['scope'])!==btrdCanonical($job['scope'])||btrdCanonical($stored['payload'])!==btrdCanonical($job['payload']))btrdFail('JOB_AUTHORIZATION_REQUIRED','Job authorization or scoped intent changed');return$stored;
}
function btrdJobCheckpoint(array $ctx,string $jobId,string $name,array $evidence,array $retained=[],?int $progress=null): array {
 return btrdJobMerge($ctx,$jobId,static function(array $job)use($ctx,$name,$evidence,$retained,$progress): array{
  if($job['state']!=='running')btrdFail('JOB_STATE','Only running jobs may checkpoint');$job['stages'][]=['name'=>$name,'time'=>($ctx['clock'])(),'evidence'=>btrdJournalEvidence($evidence),'verified'=>($evidence['verified']??false)===true,'objects'=>$evidence['objects']??[]];$job['retained']=array_merge($job['retained'],$retained);if($progress!==null)$job['progress']=$progress;return$job;});
}
function btrdWork(array $ctx,string $jobId): array {
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='queued')return$job;
 $lock=$job['type']==='scrub-cancel'?'btrdWithScrubControlLock':(in_array($job['type'],['balance-pause','balance-cancel','replace-cancel'],true)?'btrdWithBalanceControlLock':'btrdWithLocks');// Only the mutation lock has modes; the control locks have their own.
 $mode=$lock!=='btrdWithLocks'?[]:[btrdLockMode(btrdJobKind($job))];
 return $lock($ctx,$job['scope'],static function(?Closure $release=null)use($ctx,$jobId):array{
  if($release!==null)$ctx['start_done']=$release;
  $lifecycle=btrdLifecycleSharedEnter($ctx);try{
  $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='queued')return$job;
  if(isset($job['authorization']['schedule_id'])){if(($problem=btrdPlanGrantProblem($ctx,$job['authorization']['schedule_id'],$job['definition_revision'],$job['scope']))!==null){$job['state']=$problem==='TURNED_OFF'?'cancelled':'failed';$job['error']=$problem;return btrdJobSave($ctx,$job);}
   if(($busy=btrdPlanHeld($ctx,$job))!==null)return btrdJobSave($ctx,btrdPlanDeferred($job,$busy));}
  elseif(($job['authorization']['kind']??null)==='grant'){$definition=btrdStateRead($ctx,'definitions',$job['definition_id']);
   // Turned off by the user while this run waited: nothing to review. A stop after a mount change stays an error.
   if(($definition['enabled']??false)!==true&&!isset($definition['binding_blocked'])){$job['state']='cancelled';$job['error']='TURNED_OFF';return btrdJobSave($ctx,$job);}
   $check=btrdGrantCheck($ctx,$definition,$job['scope']);if(($definition['enabled']??false)!==true||$definition['revision']!==$job['definition_revision']||!$check['ok']){$job['state']='failed';$job['error']='GRANT_CHANGED';return btrdJobSave($ctx,$job);}}
  $handler=$ctx['handlers'][$job['type']]??null;if(!is_callable($handler)){$job['state']='failed';$job['error']='CAPABILITY_UNAVAILABLE';return btrdJobSave($ctx,$job);}
  if(isset($ctx['identity_probe'])){$reviewed=array_merge($job['scope']['objects'],$job['scope']['targets']);$observed=isset($ctx['identity_probe_batch'])?($ctx['identity_probe_batch'])($reviewed):array_map($ctx['identity_probe'],$reviewed);foreach($reviewed as$index=>$ref)if(!btrdIdentityMatches($observed[$index],$ref)){$job['state']='failed';$job['error']='IDENTITY_CHANGED';return btrdJobSave($ctx,$job);}}
  // Checked under the filesystem lock, which a defragment holds while it becomes visible as running.
  // Destructive Mode turned off while the job waited: nothing of it has started.
  try{btrdDestructiveGuard($ctx,$job['type'],$job['payload']??[]);btrdDefragGuard($ctx,$job['type'],$job['scope'],$job['payload']??[]);}catch(BTRDException$error){if(!in_array($error->errorCode,['DESTRUCTIVE_MODE_OFF','DEFRAG_RUNNING'],true))throw$error;$job['state']='failed';$job['error']=$error->errorCode;$job['error_message']=$error->getMessage();return btrdJobSave($ctx,$job);}
  unset($job['waiting']);$job['state']='running';$job['stages'][]=['name'=>'execution_intent','time'=>($ctx['clock'])()];if(isset($ctx['worker_process'])){$owned=$ctx['worker_process'];if(($owned['job_id']??null)!==$jobId||!is_int($owned['pid']??null)||$owned['pid']<2||($owned['pgid']??null)!==$owned['pid']||!is_string($owned['boot_id']??null)||!is_string($owned['start_time']??null))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Dedicated worker identity does not match this job');$job['process']=$owned;}$job=btrdJobSave($ctx,$job);
  }finally{btrdLifecycleSharedLeave($lifecycle);}
  $handled=false;btrdJobTouched(false);
  try{$result=$handler($ctx,$job);$handled=true;if(!is_array($result)||!is_bool($result['ok']??null))btrdFail('INVALID_OUTCOME','Handler returned invalid outcome');$evidence=$result['evidence']??[];if(!is_array($evidence))btrdFail('INVALID_OUTCOME','Invalid handler evidence');$verified=false;
   if(($result['ok']??false)===true){if(isset($ctx['job_verifier'])){$proof=($ctx['job_verifier'])($ctx,$job,$result);$verified=($proof['ok']??false)===true&&($proof['verified']??false)===true;$evidence['readback']=$proof;}else$verified=($evidence['verified']??false)===true;foreach($evidence['objects']??[]as$ref)btrdScopeRef($ref);}
   // Re-read: checkpoint writes and cancellation may have advanced the journal.
   $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='running')return$job;$proven=$verified;
   $children=$result['children']??[];foreach($children as$child)if(($child['verified']??false)!==true)$verified=false;
   // The check takes seconds. A Cancel that was asked and refused meanwhile has written to the journal too: the result is merged into it.
   btrdJobCheck($ctx,$job);$job=btrdJobMerge($ctx,$jobId,static function(array $job)use($ctx,$result,$evidence,$children,$proven,$verified): ?array{if($job['state']!=='running')return null;
   $job['stages'][]=['name'=>'result','time'=>($ctx['clock'])(),'verified'=>$proven,'objects'=>$evidence['objects']??[],'evidence'=>btrdJournalEvidence($evidence)];$job['retained']=array_merge($job['retained'],$result['retained']??[]);if($children)$job['children']=$children;
   $failed=(($result['effect']??true)===false&&$result['ok']===false)||(($result['unsent']??false)===true);// A handler names a warning for what the run found, or for work it did but could not prove.
   $warned=($result['ok']??false)===true&&is_string($result['warning']??null);if($warned)$job['warning']=$result['warning'];
   $done=$verified||$warned;$job['state']=$done?(($result['job_state']??null)==='cancelled'?'cancelled':'completed'):($failed?'failed':'recovery_required');$job['progress']=$done?100:min(99,(int)($result['progress']??0));if(!$done){$job['error']=$result['code']??'READBACK_UNVERIFIED';if(is_string($result['message']??null)&&$result['message']!=='')$job['error_message']=$result['message'];}if($job['type']==='replication')$job['finished_at']=($ctx['clock'])();return$job;});
   // Housekeeping only after the result is recorded: a failure or a kill here leaves what it would have removed.
   if($job['state']==='completed'&&isset($result['tidy']))try{($result['tidy'])();}catch(Throwable$error){try{btrdAudit($ctx,['action'=>'job-tidy-failed','id'=>$jobId,'code'=>$error instanceof BTRDException?$error->errorCode:'WORKER_ERROR']);}catch(Throwable){error_log('JOB_TIDY_FAILED');}}
   return$job;
  }catch(Throwable $error){$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='running')return$job;btrdJobCheck($ctx,$job);
   // Refused before the first step was journalled and before the helper was asked to change anything: nothing to recover.
   if(!$handled&&$error instanceof BTRDException&&!btrdJobTouched()&&$error->errorCode!=='READBACK_UNVERIFIED'&&!isset($error->details['recovery'])&&!isset($error->details['post_hook_failed'])&&($job['stages'][array_key_last($job['stages'])]['name']??null)==='execution_intent')
    return btrdJobMerge($ctx,$jobId,static function(array $job)use($ctx,$error): ?array{if($job['state']!=='running')return null;$job['state']='failed';$job['error']=$error->errorCode;if($error->getMessage()!=='')$job['error_message']=$error->getMessage();$details=btrdJournalEvidence($error->details);if($details)$job['error_details']=$details;if($job['type']==='replication')$job['finished_at']=($ctx['clock'])();$job['stages'][]=['name'=>'result','time'=>($ctx['clock'])(),'verified'=>false,'objects'=>[],'evidence'=>[]];return$job;});
   // The snapshot of this run gets its owner while the job still runs; one that nothing proves is named beside the error.
   try{$unproven=btrdSnapshotSettle($ctx,$jobId);}catch(Throwable){$unproven=null;error_log('SNAPSHOT_SETTLE_FAILED');}
   return btrdJobMerge($ctx,$jobId,static function(array $job)use($ctx,$jobId,$error,$unproven): ?array{if($job['state']!=='running')return null;$job['state']='recovery_required';$job['error']=$error instanceof BTRDException?$error->errorCode:'WORKER_ERROR';if($error instanceof BTRDException&&($error->errorCode==='PROCESS_LIMIT'||isset($error->details['post_hook_failed']))&&$error->getMessage()!=='')$job['error_message']=$error->getMessage();$details=$error instanceof BTRDException?btrdJournalEvidence($error->details):[];if($details)$job['error_details']=$details;if(isset($details['recovery'])){$destination=$job['scope']['targets'][0]??$job['scope']['objects'][0]??null;$retained=['reason'=>'native-recovery','native'=>$details['recovery'],'ref'=>$destination];if($job['type']==='restore'&&is_array($destination)&&is_array($details['recovery']['original_snapshot']??null)&&function_exists('btrdRestoreRetained')){try{$retained=btrdRestoreRetained($destination,$details['recovery'],$jobId);}catch(BTRDException$invalid){$retained['identity_error']=$invalid->errorCode;}}$job['retained'][]=$retained;}if($job['type']==='replication')$job['finished_at']=($ctx['clock'])();if($job['type']==='replication'&&$error instanceof BTRDException&&$error->errorCode==='PROCESS_LIMIT'&&$error->getMessage()!=='')$job['error_message']=$error->getMessage();if($unproven!==null)$job['error_message']=rtrim($job['error_message']??($error instanceof BTRDException?$error->getMessage():'The run did not finish.'),'. ').'. '.$unproven;$job['stages'][]=['name'=>'interrupted','time'=>($ctx['clock'])(),'error'=>$job['error'],'details'=>$details];return$job;});}
 },...$mode);
}
/** The disks of a job are read before its final state is visible; the check never changes the result of the job. */
function btrdJobCheck(array $ctx,array $job): void {
 if(isset($ctx['job_check']))try{($ctx['job_check'])($job);}catch(Throwable){error_log('JOB_CHECK_FAILED');}
}
/** Serialize cancellation and dispatcher completion for one job; worker checkpoints still merge through CAS retry. */
function btrdJobTransitionGate(array $ctx,string $jobId) {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.transition-'.hash('sha256',$jobId));if(!flock($gate,LOCK_EX)){fclose($gate);btrdFail('STATE_UNAVAILABLE','Job transition gate failed');}return$gate;
}
/** Re-read and merge a job transition, retrying the compare-and-set when a concurrent checkpoint advanced the journal. */
function btrdJobMerge(array $ctx,string $jobId,callable $change,int $attempts=8): array {
 for($attempt=0;;++$attempt){$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));$next=$change($job);if($next===null)return$job;try{return btrdJobSave($ctx,$next);}catch(BTRDException$error){if($error->errorCode!=='STATE_CONFLICT'||$attempt+1>=$attempts)throw$error;}}
}
function btrdCancel(array $ctx,string $jobId): array {
 btrdRequireMutationAuth($ctx);$gate=btrdJobTransitionGate($ctx,$jobId);
 try{
  $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if(in_array($job['state'],['completed','failed','cancelled'],true))return$job;if($job['type']==='rollback'&&$job['state']==='running')btrdFail('ROLLBACK_NOT_CANCELLABLE','A running rollback finishes on its own');if(in_array($job['type'],BTRD_DEVICE_JOBS,true)&&$job['state']==='running')btrdFail('DEVICE_NOT_CANCELLABLE',$job['type']==='device-add'?'An added device is in within moments':'Cancel it in Devices & Health');if($job['state']==='recovery_required')btrdFail('RECOVERY_REVIEW_REQUIRED','Review discovery and acknowledge retained objects before resolving recovery');
  if($job['state']==='queued'){$job=btrdJobMerge($ctx,$jobId,static function(array $current): ?array{if($current['state']!=='queued')return null;$current['state']='cancelled';return$current;});btrdArchiveReferencesRelease($ctx,$job);return$job;}
  $owned=$job['process']??null;$matches=is_array($owned)&&isset($ctx['process_probe'],$ctx['cancel_process']);
  if($matches){try{$actual=($ctx['process_probe'])($owned['pid']);foreach(['pid','pgid','boot_id','start_time','job_id']as$key)if(!isset($actual[$key],$owned[$key])||$actual[$key]!==$owned[$key])$matches=false;if(($owned['job_id']??null)!==$jobId)$matches=false;}catch(Throwable){$matches=false;}}
  $scrub=in_array($job['type'],['scrub-start','scrub-resume'],true);
  // A scrub that has returned is being finished by its worker: there is nothing left to cancel.
  $returned=static fn(array $row): bool=>in_array('scrub-returned',array_column($row['stages'],'name'),true);
  if($scrub&&$returned($job))return$job;
  // Persist cancellation intent before any signal. The native terminator must recheck the tuple atomically.
  $requested=false;$control=null;$refusal=null;
  $request=static function()use($ctx,$jobId,&$requested): array{return btrdJobMerge($ctx,$jobId,static function(array $current)use(&$requested): ?array{if($current['state']!=='running')return null;$requested=($current['cancel_requested']??false)===true;$current['cancel_requested']=true;return$current;});};
  // Somebody else holds a disk of this filesystem, or another Cancel is being answered: nothing was stopped, the job goes on and can be asked again.
  $again=static fn(BTRDException$error): bool=>$error->errorCode==='BUSY'||$matches&&in_array($error->errorCode,['SCRUB_CANCEL_SHARED','SCRUB_CANCEL_UNAVAILABLE'],true);
  // The request on a scrub is written and taken back under the lock its Cancel job holds too: neither touches the other's.
  if($scrub){$locked=false;try{$control=btrdWithScrubControlLock($ctx,$job['scope'],static function()use($ctx,$jobId,$request,$again,&$requested,&$job,&$locked,&$refusal): array{
   $locked=true;$job=$request();if($job['state']!=='running')return[];
   try{return btrdScrubCancelLocked($ctx,$job);}catch(BTRDException$error){$refusal=$error;}
   if(!$requested&&$again($refusal)){$back=static fn(): array=>btrdJobMerge($ctx,$jobId,static function(array $current): ?array{if($current['state']!=='running')return null;$current['cancel_requested']=false;return$current;});
    // Left behind, the request would later turn a failure of this scrub into a Cancel.
    try{$back();}catch(BTRDException){$back();}}return[];
  });}catch(BTRDException$error){/* a request that could not be written says nothing about the scrub */if($locked)throw$error;$refusal=$error;}}else$job=$request();
  if($job['state']!=='running'){if($job['state']==='recovery_required')btrdFail('RECOVERY_REVIEW_REQUIRED','Review discovery and acknowledge retained objects before resolving recovery');btrdArchiveReferencesRelease($ctx,$job);return$job;}
  if($scrub){if($refusal!==null){$error=$refusal;
    if($again($error))btrdFail($error->errorCode==='BUSY'?'BUSY':'SCRUB_CANCEL_SHARED',$error->getMessage());
    $job=btrdJobMerge($ctx,$jobId,static function(array $current)use($error): ?array{if(in_array($current['state'],['completed','failed','cancelled'],true))return null;$current['state']='recovery_required';$current['error']=$error->errorCode;if($error->errorCode==='SCRUB_CANCEL_SHARED')$current['error_message']=$error->getMessage();$current['finished_at']=null;return$current;});btrdArchiveReferencesRelease($ctx,$job);return$job;}$job=btrdJobMerge($ctx,$jobId,static function(array $current)use($control,$ctx,$returned,$requested): ?array{
    if($current['state']!=='running')return null;$current['stages'][]=['name'=>'scrub-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>$control];
    // The cancelled scrub ends the worker's btrfs; the worker is left to finish on its own.
    if($control['cancelled'])$current['state']='cancelled';elseif($returned($current)&&!$requested)$current['cancel_requested']=false;return$current;});
   if($job['state']!=='running'||!$control['cancelled']&&$returned($job)){btrdArchiveReferencesRelease($ctx,$job);return$job;}}
  if(in_array($job['type'],['balance-start','balance-resume'],true)){
   // A cancel job takes the balance control lock and then this gate: do not hold the gate while waiting for the lock.
   flock($gate,LOCK_UN);$control=null;$refused=null;
   try{$control=btrdBalanceCancelOwned($ctx,$job);}catch(BTRDException$error){$refused=$error;}finally{flock($gate,LOCK_EX);}
   if($refused!==null&&$refused->errorCode==='BUSY'){
    // Nothing was stopped: take the request back and let the user try again.
    btrdJobMerge($ctx,$jobId,static function(array $current)use($requested): ?array{if($requested||$current['state']!=='running')return null;$current['cancel_requested']=false;return$current;});throw$refused;
   }
   if($refused!==null){$job=btrdJobMerge($ctx,$jobId,static function(array $current)use($refused): ?array{if(in_array($current['state'],['completed','failed','cancelled'],true))return null;$current['state']='recovery_required';$current['error']=$refused->errorCode;$current['finished_at']=null;return$current;});btrdArchiveReferencesRelease($ctx,$job);return$job;}
   $job=btrdJobMerge($ctx,$jobId,static function(array $current)use($control,$ctx): ?array{if($current['state']!=='running')return null;$current['stages'][]=['name'=>'balance-kernel-idle','time'=>($ctx['clock'])(),'evidence'=>$control];if($control['cancelled'])$current['state']='cancelled';return$current;});
   // The cancelled balance ends the worker's ioctl; the worker is left to finish on its own.
   if($job['state']!=='running'){btrdArchiveReferencesRelease($ctx,$job);return$job;}
  }
  if($matches){try{$result=($ctx['cancel_process'])($owned);}catch(Throwable$error){$result=['ok'=>false,'error'=>$error instanceof BTRDException?$error->errorCode:'CANCEL_FAILED'];}if(!is_array($result))$result=['ok'=>false];$outcome=($result['ok']??false)===true?'cancelled':'recovery_required';$errorCode=$outcome==='cancelled'?null:(is_string($result['error']??null)?$result['error']:'PROCESS_NOT_STOPPED');}
  else{$outcome='recovery_required';$errorCode='PROCESS_OWNERSHIP_UNPROVEN';}
  // A stopped directory change leaves private files behind: it ends in recovery, never as a clean cancel.
  if($outcome==='cancelled'&&(in_array($job['type'],BTRD_DIRECTORY_SCOPE,true)||btrdJobKind($job)==='acl-recursive')){$outcome='recovery_required';$errorCode=in_array($job['type'],['convertdirectory','resumeconversion'],true)?'CONVERSION_CANCELLED':'OPERATION_CANCELLED';}
  $stopped=$matches&&($result['ok']??false)===true;
  // The worker may have started its scrub between the look at the kernel and its end.
  if($scrub&&$stopped)try{btrdScrubCancelOwned($ctx,$job);}catch(BTRDException$error){$outcome='recovery_required';$errorCode=$error->errorCode;}
  // Before the state changes: the owner of a snapshot is recorded only for a running job.
  $unproven=btrdRecoveryProcessQuiet($ctx,$job)?btrdSnapshotSettle($ctx,$jobId):null;if($unproven!==null&&$outcome==='cancelled'){$outcome='recovery_required';$errorCode='SNAPSHOT_UNVERIFIED';}
  $left=btrdHookCancel($ctx,$jobId);if($left!==null){$outcome='recovery_required';$errorCode='HOOK_APP_STOPPED';}
  if($unproven!==null)$left=trim($unproven.' '.($left??''));
  $job=btrdJobMerge($ctx,$jobId,static function(array $current)use($outcome,$errorCode,$matches,$stopped,$left,$ctx): ?array{if(in_array($current['state'],['completed','failed','cancelled'],true))return null;$current['cancel_requested']=true;$current['state']=$outcome;if(!$stopped)$current['finished_at']=null;if($errorCode!==null)$current['error']=$errorCode;if($left!==null)$current['error_message']=$left;$current['stages'][]=['name'=>'cancel','time'=>($ctx['clock'])(),'ownership_verified'=>$matches];return$current;});
  btrdArchiveReferencesRelease($ctx,$job);
  if($stopped&&function_exists('btrdDiffNeedsTempCleanup')&&btrdDiffNeedsTempCleanup($job)){btrdDiffCleanupTempForJob($ctx,$jobId);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));}
  // The page is not kept waiting at the gate while the receiver is synced. A stop (it has a deadline) cancels
  // everything first and records afterwards.
  flock($gate,LOCK_UN);return isset($ctx['execution_deadline'])?$job:btrdUnfinishedSettle($ctx,$job);
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** This runs every minute under the worker lock: an interrupted job is looked at once. Review and Resolve look again. */
function btrdReconcileJobs(array $ctx): array {
 // A stop leaves between the steps; what is left is taken up after the next start.
 $jobs=[];foreach(btrdStateList($ctx,'jobs')as$job){if(btrdStopRequested($ctx))break;$job=btrdJobValidate($job);if($job['state']==='running'&&btrdRecoveryProcessQuiet($ctx,$job)&&!btrdHookBusy($ctx,$job)
  // The list is older than this look: a long job that finished or was cancelled since then is not interrupted.
  &&($job=btrdJobValidate(btrdStateRead($ctx,'jobs',$job['id'])))['state']==='running'){$unproven=btrdSnapshotSettle($ctx,$job['id']);$left=btrdHookStopped($ctx,$job);$copies=btrdUnfinishedAtReconcile($ctx,$job);
  $job=btrdJobMerge($ctx,$job['id'],static function(array $job)use($ctx,$unproven,$left,$copies): ?array{if($job['state']!=='running')return null;$job['state']='recovery_required';$job['error']='INTERRUPTED_EXECUTION';if($unproven!==null){$job['error']='SNAPSHOT_UNVERIFIED';$job['error_message']=$unproven;}if($left!==null){$job['error']='HOOK_APP_STOPPED';$job['error_message']=trim(($unproven??'').' '.$left);}$job['finished_at']=null;$job=btrdUnfinishedStage($ctx,$job,$copies);$job['stages'][]=['name'=>'reconciliation_required','time'=>($ctx['clock'])()];return$job;});}
  if(btrdStopRequested($ctx))break;
  $job=btrdUnfinishedLater($ctx,$job);
  $recovered=btrdRollbackRecoverLocked($ctx,$job);if($recovered===null){$jobs[]=$job;continue;}$job=$recovered;
  if(!btrdStopRequested($ctx)&&function_exists('btrdDiffNeedsTempCleanup')&&btrdDiffNeedsTempCleanup($job)&&in_array($job['state'],['completed','failed','cancelled','recovery_required'],true)){
   $warn=btrdDiffCleanupTempForJob($ctx,$job['id']);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$job['id']));
   if($warn===null&&$job['state']==='recovery_required'&&($job['error']??null)==='INTERRUPTED_EXECUTION'&&empty($job['retained'])){
    $job=btrdJobMerge($ctx,$job['id'],static function(array $c)use($ctx): ?array{if($c['state']!=='recovery_required')return null;$c['state']='failed';$c['finished_at']=$c['finished_at']??($ctx['clock'])();return$c;});
   }
  }
  if($job['state']==='recovery_required'&&!isset($job['recovery'])&&!btrdStopRequested($ctx))$job=btrdRecoveryCheckpoint($ctx,$job);if($job['state']==='recovery_required'&&in_array($job['type'],['balance-start','balance-resume'],true)&&!btrdStopRequested($ctx))try{btrdBalanceReleaseJob($ctx,$job);}catch(Throwable$error){error_log('BALANCE_RELEASE_FAILED '.($error instanceof BTRDException?$error->errorCode:'WORKER_ERROR'));}btrdArchiveReferencesRelease($ctx,$job);
  if(in_array($job['state'],['queued','recovery_required'],true))$jobs[]=$job;}if(!btrdStopRequested($ctx))btrdRetentionReconcile($ctx);return['jobs'=>$jobs];
}

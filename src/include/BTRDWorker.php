<?php
declare(strict_types=1);
function btrdDispatchRetryable(array $dispatch,array $job): bool {
 if(($job['state']??null)!=='queued'||($dispatch['state']??null)!=='deferred'||($dispatch['job_id']??null)!==($job['id']??null)||($dispatch['exit']??null)!==1||!in_array($dispatch['reason']??null,['RUNTIME_STOPPED','RUNTIME_NOT_READY','RUNTIME_BUSY','BUSY'],true))return false;foreach($job['stages']??[]as$stage)if(($stage['name']??null)==='execution_intent')return false;return true;
}
function btrdDispatchFinish(array $ctx,string $jobId,int $exit,string $stderr): array {
 // A replication whose worker is gone says what it left unfinished. Before the gate: the sync can take long.
 $seen=btrdStateReadOptional($ctx,'jobs',$jobId);$copies=($seen['state']??null)==='running'?btrdUnfinishedAtReconcile($ctx,$seen):null;
 $gate=btrdJobTransitionGate($ctx,$jobId);
 try{
  $dispatch=btrdStateRead($ctx,'dispatches',$jobId);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));$dispatch['state']='finished';$dispatch['exit']=$exit;$dispatch['stderr']=btrdRedact($stderr);$reason=trim($stderr);$error=json_decode($reason,true);if(is_array($error)&&($error['ok']??null)===false&&is_string($error['code']??null))$reason=$error['code'];$withoutIntent=true;foreach($job['stages']as$stage)if(($stage['name']??null)==='execution_intent')$withoutIntent=false;
  $deferred=[];if($job['state']==='queued'&&$withoutIntent&&$exit===1&&in_array($reason,['RUNTIME_STOPPED','RUNTIME_NOT_READY','RUNTIME_BUSY','BUSY'],true)){$dispatch['state']='deferred';$dispatch['reason']=$reason;$deferred=['deferred'=>$reason];}
  elseif($job['state']==='running'&&!btrdHookOrphan($ctx,$job)){} // Its post hook still runs: reconcile judges the job when that has ended.
  elseif(in_array($job['state'],['queued','running'],true)){$unproven=$job['state']==='running'?btrdSnapshotSettle($ctx,$jobId):null;$left=btrdHookStopped($ctx,$job);$cancelled=$job['state']==='running'&&($job['cancel_requested']??false)===true;$code=$cancelled?'CANCEL_UNVERIFIED':'WORKER_EXITED_UNVERIFIED';$job=btrdJobMerge($ctx,$jobId,static function(array $current)use($cancelled,$code,$left,$unproven,$exit,$ctx,$copies): ?array{if(!in_array($current['state'],['queued','running'],true))return null;if($cancelled&&($current['state']!=='running'||($current['cancel_requested']??false)!==true))return null;$current['state']='recovery_required';$current['error']=$code;if($unproven!==null){$current['error']='SNAPSHOT_UNVERIFIED';$current['error_message']=$unproven;}if($left!==null){$current['error']='HOOK_APP_STOPPED';$current['error_message']=trim(($unproven??'').' '.$left);}if($exit<0)$current['finished_at']=null;if($cancelled)$current['stages'][]=['name'=>'cancel','time'=>($ctx['clock'])(),'ownership_verified'=>false,'dispatcher_exit'=>$exit];return btrdUnfinishedStage($ctx,$current,$copies);});}
  btrdArchiveReferencesRelease($ctx,$job);btrdStateCas($ctx,'dispatches',$jobId,$dispatch['revision'],$dispatch);return['job'=>$job,'launched'=>true,'exit'=>$exit]+$deferred;
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** A browser request may not wait for its worker without a limit; the scheduler and CLI wait to the end. */
const BTRD_WEB_WORKER_WAIT=15;
/** Polls while $running() holds; false when $seconds pass or $released() is true first. */
function btrdDispatchAwait(callable $running,?int $seconds,?callable $released=null): bool {
 $deadline=$seconds===null?null:hrtime(true)+$seconds*1e9;while($running()){if($released!==null&&$released())return false;if($deadline!==null&&hrtime(true)>=$deadline)return false;usleep(100000);}return true;
}
/**
 * These can take hours: copies, and a folder that is walked or removed file by file. Snapshots go on beside them, as
 * btrfs takes one at any moment; everything else on their filesystems waits.
 */
const BTRD_TRANSFER_JOBS=['replication','restore','convertdirectory','resumeconversion','archive','diff','movedirectory','deletedirectory','acl-recursive'];
/**
 * What the lock rules see of a job. A recursive permission change walks a whole tree and runs as a folder deletion
 * does; the single one changes one object and stays in the common queue.
 */
function btrdJobKind(array $job): string {$type=(string)($job['type']??'');return$type==='acl'&&($job['payload']['acl']['recursive']??false)===true?'acl-recursive':$type;}
/** Jobs that last as long as their disks need. Their worker keeps its lock and records its own result. */
const BTRD_DETACHED_JOBS=['balance-start','balance-resume','scrub-start','scrub-resume','defrag','device-add','device-remove','device-replace','device-resize',...BTRD_TRANSFER_JOBS];
/**
 * A running long job no longer holds the queue. While it is queued, its dispatcher still waits for the locks.
 * A transfer is waited for until it starts to copy: its snapshot and hooks stay serial, as for every other job.
 */
function btrdDispatchReleased(array $ctx,string $jobId): bool {
 $job=btrdStateReadOptional($ctx,'jobs',$jobId);if($job===null||$job['state']==='queued'||!in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true))return false;
 return$job['state']!=='running'||!in_array(btrdJobKind($job),BTRD_TRANSFER_JOBS,true)||in_array('transfer-started',array_column($job['stages'],'name'),true);
}
/** A transfer calls this right before it copies: what it took its locks for is done, so snapshots may run. */
function btrdTransferStart(array $ctx,string $jobId): void {btrdJobCheckpoint($ctx,$jobId,'transfer-started',[]);btrdStartDone($ctx);}
/** These have their own lock: they run while a long job holds the filesystem. */
const BTRD_CONTROL_JOBS=['scrub-cancel','balance-pause','balance-cancel','replace-cancel'];
/**
 * How a job takes the mutation locks (btrdWithLocks). 'keep': all to the end; device operations, and rollback, quota and
 * the end of a conversion, which have not been shown safe beside a scrub, balance or defragment. 'convert': the same,
 * but the filesystem and object locks end when the copy starts. 'transfer': replication and restore. 'start': scrub,
 * balance and defragment. 'transfer' also: a ZIP, and the move and delete of a folder. 'snapshot': what may run beside a
 * transfer. null: the ordinary locks.
 */
function btrdLockMode(string $type): ?string {
 if($type==='policy'||$type==='snapshot')return'snapshot';
 if($type==='convertdirectory'||$type==='resumeconversion')return'convert';
 if(in_array($type,BTRD_TRANSFER_JOBS,true))return'transfer';
 if(in_array($type,BTRD_DEVICE_JOBS,true)||in_array($type,['rollback','quota','convert','cancelconversion'],true))return'keep';
 return in_array($type,BTRD_DETACHED_JOBS,true)?'start':null;
}
/** A long job still has its worker: it runs, or it was cancelled or given up while that process lives on with the lock. */
function btrdDetachedActive(array $ctx,array $job): bool {
 if(!in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true))return false;if($job['state']==='running')return true;
 return in_array($job['state'],['cancelled','recovery_required'],true)&&isset($job['process']['pid'])&&$job['process']['pid']!==getmypid()&&!btrdRecoveryProcessQuiet($ctx,$job);
}
/** A long job's worker that ended without recording a result is closed here. The recorded process identity decides. */
function btrdDetachedFinish(array $ctx): bool {
 $closed=false;foreach(btrdStateList($ctx,'jobs')as$job)if(!btrdStopRequested($ctx)&&$job['state']==='running'&&in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true)&&isset($job['process'])&&btrdRecoveryProcessQuiet($ctx,$job)&&btrdStateReadOptional($ctx,'dispatches',$job['id'])!==null){btrdDispatchFinish($ctx,$job['id'],-1,'');$closed=true;}
 return$closed;
}
/**
 * Queued jobs that wait for a lock a long job keeps, each with that job: everything on a filesystem whose devices
 * change; under a scrub, balance or defragment only what takes the maintenance lock; beside a transfer all but
 * snapshots. Starting one only ends in BUSY, so none is started. Maintenance comes before a transfer: it decides
 * whether a job is refused.
 */
function btrdHeldJobs(array $ctx,array $jobs): array {
 // Where a job works: its filesystems and what the scope does not name: SSH receivers, and the one ZIP builder.
 $fsids=static function(array $job)use($ctx):array{
  $on=array_flip(array_column(array_merge($job['scope']['objects']??[],$job['scope']['targets']??[]),'fsid'));
  if($job['type']==='replication'&&isset($job['definition_id']))foreach(btrdStateReadOptional($ctx,'definitions',$job['definition_id'])['targets']??[]as$target)if(($target['type']??null)==='ssh')$on['ssh:'.$target['ref']['fsid'].':'.$target['ref']['uuid']]=true;
  if($job['type']==='archive')$on['archive']=true;
  return$on;
 };
 $active=array_values(array_filter($jobs,static fn($job)=>btrdDetachedActive($ctx,$job)));usort($active,static fn($a,$b)=>in_array(btrdJobKind($a),BTRD_TRANSFER_JOBS,true)<=>in_array(btrdJobKind($b),BTRD_TRANSFER_JOBS,true));
 $devices=[];$locked=['maintenance'=>[],'transfer'=>[]];foreach($active as$job){$classes=match(btrdLockMode(btrdJobKind($job))){'transfer'=>['transfer'],'start'=>['maintenance'],default=>['maintenance','transfer']};foreach($fsids($job)as$fsid=>$unused){foreach($classes as$class)$locked[$class][$fsid]??=$job;if(in_array($job['type'],BTRD_DEVICE_JOBS,true))$devices[$fsid]??=$job;}}
 $waiting=[];if($active)foreach($jobs as$job){if($job['state']!=='queued'||in_array($job['type'],BTRD_CONTROL_JOBS,true))continue;$on=$fsids($job);$held=array_intersect_key($devices,$on);
  foreach(match(btrdLockMode(btrdJobKind($job))){'snapshot'=>[],null,'transfer'=>['transfer'],default=>['maintenance','transfer']}as$class)$held+=array_intersect_key($locked[$class],$on);
  if($job['type']==='diff'){foreach($active as$runningJob)if(in_array($runningJob['type']??'',['balance-start','balance-resume'],true)&&array_intersect_key($fsids($runningJob),$on)){$held['balance']=$runningJob;break;}}
  if($held)$waiting[$job['id']]=reset($held);}
 return$waiting;
}
/** A job as a person names it, with where it works: "the balance of /mnt/pool". */
function btrdJobSubject(array $job): string {
 $kind=['balance-start'=>'balance','balance-resume'=>'balance','scrub-start'=>'scrub','scrub-resume'=>'scrub','defrag'=>'defragment','device-add'=>'device addition','device-remove'=>'device removal','device-replace'=>'device replacement','device-resize'=>'device resize','replication'=>'replication','restore'=>'file restore','convertdirectory'=>'folder conversion','resumeconversion'=>'folder conversion','archive'=>'ZIP download','diff'=>'snapshot diff','movedirectory'=>'folder move','deletedirectory'=>'folder deletion','acl-recursive'=>'recursive permission change'][btrdJobKind($job)]??str_replace('-',' ',$job['type']).' job';
 $ref=$job['scope']['objects'][0]??$job['scope']['targets'][0]??[];$mount=$ref['mount_identity']['root_token']??null;
 if(!is_string($mount))return'the '.$kind;
 $path=(string)base64_decode(strtr($mount,'-_','+/'));if(!isset($ref['kind'])&&isset($ref['path_token']))$path=rtrim($path,'/').'/'.btrdPathTokenDecode($ref['path_token']);
 return'the '.$kind.' of '.$path;
}
/**
 * These would wait for a scrub, balance, defragment or device operation (behind a transfer they wait) and then change what is on a working path
 * hours or days later, with nobody watching. They are refused instead.
 */
const BTRD_REFUSED_BESIDE_MAINTENANCE=['rollback','convert','convertdirectory','resumeconversion','cancelconversion'];
function btrdMaintenanceRefusal(array $blocker): string {
 return ucfirst(btrdJobSubject($blocker)).' is in progress. This would wait for it and then run on its own, so it is refused. Wait until it ends or cancel it in Jobs, then review again. Nothing was changed.';
}
/** At review and confirmation. A job that started later refuses it in the queue (btrdDrainNext). */
function btrdMaintenanceGuard(array $ctx,string $action,array $scope): void {
 if(!in_array($action,BTRD_REFUSED_BESIDE_MAINTENANCE,true))return;
 $jobs=btrdStateList($ctx,'jobs');$jobs[]=['id'=>'','type'=>$action,'state'=>'queued','scope'=>$scope];
 $blocker=btrdHeldJobs($ctx,$jobs)['']??null;if($blocker!==null&&!in_array(btrdJobKind($blocker),BTRD_TRANSFER_JOBS,true))btrdFail('MAINTENANCE_BUSY',btrdMaintenanceRefusal($blocker));
}
/**
 * A recompression or defragment rewrites the files of one subvolume. What would remove, move or freeze that subvolume
 * under it is refused; snapshots, clones, replication and restore into it are not.
 */
function btrdDefragGuard(array $ctx,string $action,array $scope,array $payload): void {
 $folder=in_array($action,['movedirectory','deletedirectory','convertdirectory','resumeconversion'],true);
 if(!$folder&&!in_array($action,['delete','delete-snapshots','rename','rollback','properties','acl'],true))return;
 if($action==='acl'&&($payload['acl']['recursive']??false)!==true)return;
 $path=static fn(array $ref):string=>isset($ref['kind'])?'':btrdPathTokenDecode($ref['path_token']??'');
 // A folder holds everything below it; an empty path is the top level of the filesystem.
 $holds=static fn(string $outer,string $inner):bool=>$outer===''||$outer===$inner||str_starts_with($inner,$outer.'/');
 foreach(btrdStateList($ctx,'jobs')as$job){
  if($job['type']!=='defrag'||!btrdDetachedActive($ctx,$job))continue;$rewritten=$job['scope']['objects'][0];$inner=$path($rewritten);
  foreach($scope['objects']as$ref){
   if($ref['fsid']!==$rewritten['fsid'])continue;
   if($folder){$full=ltrim($path($ref).'/'.btrdPathTokenDecode($payload['path_token']??''),'/');
    // A conversion inside it would move files away under the rewrite.
    $conflict=$holds($full,$inner)||(in_array($action,['convertdirectory','resumeconversion'],true)&&$holds($inner,$full));
   }else$conflict=($ref['uuid']??null)===$rewritten['uuid']||($action!=='properties'&&$holds($path($ref),$inner));
   if($conflict)btrdFail('DEFRAG_RUNNING','A recompression or defragment job is rewriting this subvolume. Wait until it ends or cancel it in Jobs.');
  }
 }
}
/** A long job was not waited for: what stayed queued behind it starts when it ends. */
function btrdWorkerAfter(array $ctx,array $job): void {
 if(in_array($job['type'],BTRD_ANNOUNCED_JOBS,true))btrdAnnounceQuietly($ctx);
 if(($job['type']??null)==='diff'&&($job['state']??null)==='completed'&&function_exists('btrdDiffMaybeNotify')){
  $elapsed=(float)max(0,(int)($job['finished_at']??0)-(int)($job['started_at']??0));
  try{btrdDiffMaybeNotify($ctx,$job,$elapsed);}catch(Throwable){error_log('BTRD_DIFF_NOTIFY_FAILED');}
 }
 if(in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true))btrdDrainLeftovers($ctx);
}
/** A worker still alive after its dispatcher stopped waiting is not an interrupted dispatch. */
function btrdDispatchAlive(array $ctx,?array $dispatch): bool {
 if(($dispatch['state']??null)!=='launched'||!is_int($dispatch['pid']??null)||!isset($ctx['process_probe']))return false;
 try{return(($ctx['process_probe'])($dispatch['pid'])['job_id']??null)===$dispatch['job_id'];}catch(BTRDException){return false;}
}
function btrdDispatchWorker(array $ctx,string $jobId,?int $wait=null): array {
 if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$jobId))btrdFail('INVALID_INPUT','Invalid worker job ID');$auth=$ctx['auth']??[];if(($auth['method']??null)==='CLI'){if(($auth['authenticated']??false)!==true||(($auth['scheduler']??false)!==true&&($auth['worker']??false)!==true))btrdFail('AUTH_REQUIRED','Trusted dispatcher context required');}else btrdRequireMutationAuth($ctx);
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.dispatch-'.hash('sha256',$jobId));if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);btrdFail('BUSY','This job already has a dispatcher');}
 try{$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if($job['state']!=='queued')return['job'=>$job,'launched'=>false];$old=btrdStateReadOptional($ctx,'dispatches',$jobId);if(btrdDispatchAlive($ctx,$old))return['job'=>$job,'launched'=>false];if($old!==null&&!btrdDispatchRetryable($old,$job)){$job['state']='recovery_required';$job['error']='DISPATCH_INTERRUPTED';$job['finished_at']=null;$job=btrdJobSave($ctx,$job);return['job'=>$job,'launched'=>false];}$lifecycle=btrdLifecycleSharedEnter($ctx);btrdLifecycleSharedLeave($lifecycle);
  if(!function_exists('proc_open'))btrdFail('CAPABILITY_UNAVAILABLE','Dedicated worker execution is unavailable');$worker=realpath(__DIR__.'/../scripts/btrd-worker.php');if($worker===false)btrdFail('BOOTSTRAP_UNAVAILABLE','Bundled worker is missing');btrdStateAncestors(dirname($worker));$stat=lstat($worker);if(($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0022)!==0)btrdFail('BOOTSTRAP_UNAVAILABLE','Bundled worker is not protected');if(!str_starts_with(PHP_BINARY,'/')||!is_file(PHP_BINARY))btrdFail('CAPABILITY_UNAVAILABLE','Verified native PHP executable required');
  $dispatch=btrdStateCas($ctx,'dispatches',$jobId,$old['revision']??0,['schema'=>1,'state'=>'intent','job_id'=>$jobId,'created'=>($ctx['clock'])(),'attempts'=>($old['attempts']??0)+1]);$environment=['PATH'=>'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL'=>'C','BTRD_JOB_ID'=>$jobId];if(isset($ctx['paths']['settings']))$environment['BTRD_SETTINGS_PATH']=$ctx['paths']['settings'];$pipes=[];$process=proc_open(btrdClosedCommand([btrdCliPhp(),$worker,$jobId]),[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,null,$environment,['bypass_shell'=>true]);if(!is_resource($process))btrdFail('WORKER_FAILED','Dedicated worker could not start');fclose($pipes[0]);stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);$status=proc_get_status($process);$dispatch['state']='launched';$dispatch['pid']=$status['pid'];btrdStateCas($ctx,'dispatches',$jobId,$dispatch['revision'],$dispatch);$out='';$err='';$done=false;
  try{$done=btrdDispatchAwait(static function()use($process,$pipes,&$out,&$err,&$status){$out=substr($out.stream_get_contents($pipes[1]),-16384);$err=substr($err.stream_get_contents($pipes[2]),-16384);$status=proc_get_status($process);return$status['running'];},$wait,static fn()=>btrdDispatchReleased($ctx,$jobId));$out=substr($out.stream_get_contents($pipes[1]),-16384);$err=substr($err.stream_get_contents($pipes[2]),-16384);}finally{fclose($pipes[1]);fclose($pipes[2]);if($done)$exit=proc_close($process);}
  // The worker keeps running and records its own result; it is neither waited for nor stopped.
  if(!$done){$pending=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));
   // While a long job runs, the minute pass watches its worker.
   if(in_array(btrdJobKind($pending),BTRD_DETACHED_JOBS,true)&&!btrdStopRequested($ctx))try{btrdCronSync($ctx);}catch(Throwable){error_log('CRON_SYNC_FAILED');}
   return['job'=>$pending,'launched'=>true,'pending'=>true];}
  $exit=$exit===-1?$status['exitcode']:$exit;return btrdDispatchFinish($ctx,$jobId,$exit,$err);
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
function btrdWorkerIdentity(array $ctx,string $jobId): array {
 if(PHP_SAPI!=='cli'||getenv('BTRD_JOB_ID')!==$jobId||!function_exists('posix_setsid')||!function_exists('posix_getpgrp'))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Worker requires an initial job environment and POSIX session support');$pid=getmypid();if(@posix_setsid()===-1&&posix_getpgrp()!==$pid)btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Worker session cannot be isolated');$identity=btrdProcessIdentity($ctx,$pid);if($identity['pgid']!==$pid)btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Worker is not its own process-group leader');$identity['job_id']=$jobId;return$identity;
}
function btrdOwnedProcessProbe(array $ctx,int $pid): array {
 $identity=btrdProcessIdentity($ctx,$pid);$environment=@file_get_contents('/proc/'.$pid.'/environ');if($environment===false)btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Worker environment is unavailable');$jobId=null;foreach(explode("\0",$environment)as$entry)if(str_starts_with($entry,'BTRD_JOB_ID='))$jobId=substr($entry,12);if(!is_string($jobId)||!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$jobId))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Process lacks a dedicated job marker');$identity['job_id']=$jobId;return$identity;
}

/** Cancellation and balance pause/cancel are control operations and must not wait behind a blocking job. */
function btrdDispatchScrubControls(array $ctx): array {
 $results=[];foreach(btrdStateList($ctx,'jobs')as$job)if($job['state']==='queued'&&in_array($job['type'],['scrub-cancel','balance-pause','balance-cancel','replace-cancel'],true)&&!btrdRuntimeStopped($ctx)&&!btrdStopRequested($ctx)){try{$results[]=btrdDispatchWorker($ctx,$job['id']);}catch(BTRDException $error){if(!in_array($error->errorCode,['BUSY','RUNTIME_BUSY','RUNTIME_STOPPED'],true))throw$error;}}return$results;
}

/** PHP_BINARY of a web request is php-fpm, which only prints its usage: a worker needs the CLI. */
function btrdCliPhp(string $sapi=PHP_SAPI,string $binary=PHP_BINARY): string {return$sapi==='cli'?$binary:'/usr/bin/php';}

/**
 * bash closes what the parent left open before it becomes the child: PHP files are inherited, so a drain could hold a
 * request or socket of the web server, and a worker the queue lock of a drain that was then killed.
 */
function btrdClosedCommand(array $argv): array {
 return['/bin/bash','-c','for f in /proc/self/fd/*; do n=${f##*/}; if ((n > 2)); then exec {n}>&-; fi; done 2>/dev/null; exec "$@"','bash',...$argv];
}
function btrdDrainCommand(string $php,string $setsid,string $script): array {return btrdClosedCommand([$setsid,'--fork','--',$php,$script,'--drain']);}
/** One of our own scripts in its own session, with nothing attached to the request. */
function btrdDetachedPhp(string|false $script,array $arguments): void {
 if($script===false||!function_exists('proc_open'))btrdFail('WORKER_FAILED','The bundled script is unavailable');btrdStateAncestors(dirname($script));$stat=lstat($script);if(($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0022)!==0)btrdFail('BOOTSTRAP_UNAVAILABLE','The bundled script is not protected');
 $setsid=is_executable('/usr/bin/setsid')?'/usr/bin/setsid':'/bin/setsid';if(!is_executable($setsid)||!is_executable('/usr/bin/php'))btrdFail('CAPABILITY_UNAVAILABLE','PHP CLI or setsid is unavailable');$pipes=[];
 $process=proc_open(btrdClosedCommand([$setsid,'--fork','--','/usr/bin/php',$script,...$arguments]),[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes,'/',['PATH'=>'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL'=>'C'],['bypass_shell'=>true]);if(!is_resource($process)||proc_close($process)!==0)btrdFail('WORKER_FAILED','The bundled script could not start');
}
function btrdDrainSpawn(array $ctx): void {
 $script=realpath(__DIR__.'/../scripts/btrd-protection.php');if($script===false||!function_exists('proc_open'))btrdFail('WORKER_FAILED','Queue drain is unavailable');btrdStateAncestors(dirname($script));$stat=lstat($script);if(($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0022)!==0)btrdFail('BOOTSTRAP_UNAVAILABLE','Bundled queue drain is not protected');
 // PHP_BINARY of a web request is the server process, so the drain uses the CLI the cron launcher uses.
 $setsid=is_executable('/usr/bin/setsid')?'/usr/bin/setsid':'/bin/setsid';if(!is_executable($setsid)||!is_executable('/usr/bin/php'))btrdFail('CAPABILITY_UNAVAILABLE','PHP CLI or setsid is unavailable');
 $environment=['PATH'=>'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL'=>'C'];if(isset($ctx['paths']['settings']))$environment['BTRD_SETTINGS_PATH']=$ctx['paths']['settings'];$pipes=[];
 $process=proc_open(btrdDrainCommand('/usr/bin/php',$setsid,$script),[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes,'/',$environment,['bypass_shell'=>true]);if(!is_resource($process)||proc_close($process)!==0)btrdFail('WORKER_FAILED','Queue drain could not start');
}
/** Queued work starts at once, in its own session; the request does not wait for it. */
function btrdDrainStart(array $ctx): array {
 try{if(isset($ctx['drain_start']))($ctx['drain_start'])();else btrdDrainSpawn($ctx);return[];}
 catch(Throwable){return['warning'=>'The job is queued, but it could not be started now. It runs with the next job, at the next scheduled pass or after a restart of the plugin.'];}
}
function btrdDrainNext(array $ctx,array $tried): ?string {
 if(btrdRuntimeStopped($ctx)||btrdStopRequested($ctx))return null;$jobs=btrdStateList($ctx,'jobs');$held=btrdHeldJobs($ctx,$jobs);
 foreach($jobs as$job)if(isset($held[$job['id']])&&!in_array(btrdJobKind($held[$job['id']]),BTRD_TRANSFER_JOBS,true)&&in_array($job['type'],BTRD_REFUSED_BESIDE_MAINTENANCE,true))btrdJobMerge($ctx,$job['id'],static function(array $current)use($held,$job): ?array{if($current['state']!=='queued')return null;$current['state']='failed';$current['error']='MAINTENANCE_BUSY';$current['error_message']=btrdMaintenanceRefusal($held[$job['id']]);return$current;});
 foreach($jobs as$job)if($job['state']==='queued'&&!isset($tried[$job['id']])&&!isset($held[$job['id']]))return$job['id'];return null;
}
function btrdDrainLeftovers(array $ctx): array {return btrdDrainNext($ctx,[])===null?[]:btrdDrainStart($ctx);}
/** One drain at a time. The queue is read again after the gate is released, so a job queued while a drain ends is not lost. */
function btrdDrainQueue(array $ctx,?callable $dispatch=null,?callable $finish=null,?callable $pause=null): array {
 $dispatch??='btrdDispatchWorker';$finish??='btrdHistoryExpire';$pause??=static fn()=>sleep(2);$tried=[];$rounds=30;
 do{
  $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.worker');if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);break;}
  try{
   $admission=btrdLifecycleSharedEnter($ctx);try{btrdReconcileJobs($ctx);}finally{btrdLifecycleSharedLeave($admission);}
   // Without a schedule there is no later pass, so a job that met a short lock is tried again for a minute. One failure does not hold up the rest.
   do{$busy=[];while(($next=btrdDrainNext($ctx,$tried))!==null){$tried[$next]=true;$refused=null;try{$result=$dispatch($ctx,$next);$refused=$result['deferred']??null;$job=$result['job']??null;
     // A worker that died under a rollback is followed at once: this drain outlives it.
     if(is_array($job)&&btrdRollbackDue($job)){$admission=btrdLifecycleSharedEnter($ctx);try{btrdRollbackRecoverLocked($ctx,$job);}finally{btrdLifecycleSharedLeave($admission);}}
    }catch(Throwable$error){$code=$error instanceof BTRDException?$error->errorCode:'WORKER_FAILED';if(in_array($code,['BUSY','RUNTIME_BUSY'],true))$refused=$code;elseif($code!=='RUNTIME_STOPPED')error_log('JOB_DISPATCH_FAILED '.$code);}
     // A job that now waits for a long job is taken again as soon as its filesystem is free; a short lock is retried below.
     if(in_array($refused,['BUSY','RUNTIME_BUSY'],true)){if(isset(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs'))[$next]))unset($tried[$next]);else$busy[]=$next;}}
    $again=$busy&&$rounds-->0&&!btrdStopRequested($ctx);if($again){$pause();foreach($busy as$id)unset($tried[$id]);}}while($again);
   // Still busy after a minute: the job says so, and the minute pass takes it again, also without a schedule.
   if($busy&&!btrdStopRequested($ctx)){foreach($busy as$id)btrdJobMerge($ctx,$id,static function(array $job): ?array{if($job['state']!=='queued'||isset($job['waiting']))return null;$job['waiting']='BUSY';return$job;});try{btrdCronSync($ctx);}catch(Throwable){error_log('CRON_SYNC_FAILED');}}
   if(!btrdStopRequested($ctx))try{$finish($ctx);}catch(Throwable){error_log('JOB_CLEANUP_FAILED');}
  }finally{flock($gate,LOCK_UN);fclose($gate);}
 }while(btrdDrainNext($ctx,$tried)!==null);
 return['dispatched'=>array_keys($tried)];
}
function btrdMonitorTick(array $ctx): void {
 if(!function_exists('btrdMonitorPass')||btrdStopRequested($ctx))return;
 try{btrdMonitorPass($ctx);}catch(Throwable $error){error_log('BTRD_MONITOR_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));}
}
/** One cron pass. Idle: definitions, cursors and jobs are read, no disk is touched and nothing is written. */
function btrdProtectionTick(array $ctx,?callable $drain=null): ?array {
 if(btrdStopRequested($ctx))return null;
 // A flash that is read only or full fails the writes: the monitor and the queue are still reached, then the pass reports the first failure.
 $failed=null;$closed=false;$tick=null;
 // Cancellation stays ahead of the drain gate and outside blocking dispatch.
 try{btrdDispatchScrubControls($ctx);}catch(Throwable$error){$failed=$error;}
 // A dead long job is closed even while a drain owns the queue.
 $admission=btrdLifecycleSharedEnter($ctx);try{$closed=btrdDetachedFinish($ctx);}catch(Throwable$error){$failed??=$error;}finally{btrdLifecycleSharedLeave($admission);}
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.worker');
 if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);btrdMonitorTick($ctx);if($failed!==null)throw$failed;return null;}
 try{
  $admission=btrdLifecycleSharedEnter($ctx);
  try{
   try{btrdRebindReturned($ctx);}catch(Throwable$error){$failed??=$error;}
   if(!btrdStopRequested($ctx))try{$tick=btrdScheduleTick($ctx,($ctx['clock'])());}catch(Throwable$error){$failed??=$error;}
  }finally{btrdLifecycleSharedLeave($admission);}
 }finally{flock($gate,LOCK_UN);fclose($gate);}
 // Alerts run outside the worker lock and before queue draining: another cron tick reaches
 // them even while a drain owns .worker, and btrdMonitorPass never holds runtime admission
 // or the worker gate across disk checks.
 btrdMonitorTick($ctx);
 if(btrdStopRequested($ctx))return$tick;
 // A running job without a drain holding the gate was left behind, and so was a rollback nothing has tried to finish
 // since; the drain reconciles both.
 // So is the record of an unfinished copy that waited for its receiver.
 $places=null;foreach(btrdStateList($ctx,'jobs')as$job)if($closed||in_array($job['state'],['queued','running'],true)||btrdRollbackDue($job)||btrdUnfinishedDue($ctx,$job,$places)){($drain??'btrdDrainQueue')($ctx);break;}
 // A launcher published for a long job goes once nothing needs it; while it is needed, this writes nothing.
 try{btrdCronSync($ctx,false,false);}catch(Throwable){error_log('CRON_SYNC_FAILED');}
 if($failed!==null)throw$failed;
 return$tick;
}

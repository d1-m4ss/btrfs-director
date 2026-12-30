<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDTypes.php';
function btrdNativeRoot(array $root,bool $mutation): array {
 $alias=$root['alias']??'';
 if(!is_string($alias)||!preg_match('~^(source/[0-9]+|snapshots/[a-zA-Z0-9_-]+|targets/[a-zA-Z0-9_-]+)$~D',$alias))btrdFail('INVALID_SCOPE','Invalid private alias');
 $token=$root['path_token']??'';
 if(!is_string($token)||!preg_match('/^[A-Za-z0-9_-]+$/D',$token))btrdFail('INVALID_SCOPE','Invalid root token');
 $path=base64_decode(strtr($token,'-_','+/'),true);
 if($path===false||btrdPathTokenEncode($path)!==$token||!str_starts_with($path,'/')||str_contains($path,"\0"))btrdFail('INVALID_SCOPE','Root must be an absolute opaque token');
 if(preg_match('~(^|/)\.\.?(/|$)~',$path)||preg_match('~^/mnt/user0?(/|$)~',$path))btrdFail('PATH_OUTSIDE_ROOT','Unsupported native root');
 // The plugin's own state folders are not subvolumes; the helper proves their exact path, filesystem and marker.
 $state=$alias==='snapshots/scrubstate'||($alias==='snapshots/jobstate'&&$path===BTRD_DURABLE_STATE);
 if($mutation&&!$state&&(empty($root['fsid'])||empty($root['subvol_id'])||empty($root['ino'])||($root['subvol_id']!=='5'&&empty($root['uuid']))))btrdFail('IDENTITY_REQUIRED','Filesystem, owning tree, inode and object identity are required');
 foreach(['fsid','uuid']as$field)if(isset($root[$field]))$root[$field]=btrdUuid($root[$field]);
 foreach(['subvol_id','mount_id','ino']as$field)if(isset($root[$field])&&(!is_string($root[$field])||!preg_match('/^[1-9][0-9]*$/D',$root[$field])))btrdFail('INVALID_SCOPE','Invalid numeric identity');
 return array_intersect_key($root,array_flip(['alias','path_token','fsid','uuid','subvol_id','mount_id','ino']));
}
/** Whether the running job has asked the helper to change anything yet, or changed a record that outlives it before its first journalled step. Its own private folders are no change. */
function btrdJobTouched(?bool $set=null): bool {static $wrote=false;if($set!==null)$wrote=$set;return$wrote;}
function btrdExecConfined(array $ctx,string $operation,array $request): array {
 $fileops=['subvolume-create','subvolume-snapshot','file-plan','file-restore','file-manifest','file-diff','manifest','mkdir-private','namespace-create','directory-plan','directory-move','directory-delete','directory-copy','directory-publish','directory-state','directory-discard','directory-cleanup','rollback-check','rollback','acl-get','acl-set','quota-state','quota'];
 $read=['file-plan','file-manifest','file-diff','directory-plan','directory-state','rollback-check','acl-get','quota-state','identity','list','readfile','ssh-query','compression-get','nocow-probe','space-du','subvolume-size','property-get','scrub-status','balance-status','device-replace-status','device-blank-check','diagnostics','manifest','browse'];
 $write=['subvolume-create','subvolume-snapshot','ssh-retention-delete','cancel-owned','file-restore','directory-move','directory-delete','directory-copy','directory-publish','directory-discard','directory-cleanup','rollback','acl-set','quota','create','snapshot','delete','rename','property-set','compression-set','scrub-start','scrub-resume','scrub-cancel','balance-start','balance-pause','balance-resume','balance-cancel','device-add','device-remove','device-replace','device-resize','device-replace-cancel','device-remove-cancel','device-resize-cancel','device-stats-reset','btrbk','mkdir-private','namespace-create','defrag'];
 if(!in_array($operation,array_merge($read,$write),true))btrdFail('OPERATION_FORBIDDEN','Native operation is not allowlisted');
 $scope=$request['expected_scope']??$ctx['native_scope']??[];$roots=$scope['roots']??[];
 if(!is_array($roots)||!array_is_list($roots)||($operation!=='cancel-owned'&&count($roots)<1)||count($roots)>32)btrdFail('INVALID_SCOPE','Pinned roots are required');
 $mutation=in_array($operation,$write,true);$aliases=[];
 foreach($roots as&$root){if(!is_array($root))btrdFail('INVALID_SCOPE','Invalid root');$root=btrdNativeRoot($root,$mutation);if(isset($aliases[$root['alias']]))btrdFail('INVALID_SCOPE','Duplicate root alias');$aliases[$root['alias']]=$root;}unset($root);
 $payload=$request['payload']??[];if(!is_array($payload))btrdFail('INVALID_INPUT','Invalid helper payload');
 $heavy=in_array($operation,['delete','snapshot','create','subvolume-create','subvolume-snapshot','btrbk','file-plan','file-restore','file-diff','manifest','file-manifest','scrub-start','scrub-resume','balance-start','balance-resume','defrag','device-add','device-remove','device-replace','device-resize','directory-plan','directory-move','directory-delete','directory-copy','directory-publish','directory-state','directory-discard','directory-cleanup','rollback','acl-get','acl-set','quota'],true);
 // As long as the data is large: balance-like work, transfers and copies (btrfs send cannot resume), and the
 // content comparison of an interrupted copy. A dead SSH connection ends through ssh's ServerAlive. A scrub is
 // the kernel's: declared failed after a day, its uncorrectable errors never reached the plugin.
 $manifest=$operation==='manifest'||($operation==='ssh-query'&&($payload['command']??null)==='manifest');$long=$manifest||in_array($operation,['btrbk','directory-copy','file-restore','scrub-start','scrub-resume','balance-start','balance-resume','defrag','device-add','device-remove','device-replace','device-resize'],true);$timeout=$ctx['execution_limits'][$manifest?'manifest':$operation]??($long?2592000:($heavy?86400:300));$requestScoped=($ctx['request_scoped']??false)===true;$scan=$manifest||in_array($operation,['file-plan','file-manifest','acl-get','nocow-probe'],true);
 if($requestScoped&&$timeout>10){
  // A read that the user asked for lets a sleeping hard disk spin up, until one deadline for the whole request. A scan
  // counts longer only when a disk may still have to spin up, and a change is never given more or less than before.
  $wait=10;if(isset($ctx['wake_until'])&&!$mutation&&(!$scan||btrdMayBeAsleep($ctx,$roots)))$wait=max(10,min(BTRD_WAKE_SECONDS,$ctx['wake_until']-($ctx['clock'])()));$timeout=min($timeout,$wait);
 }
 if(isset($ctx['execution_deadline'])){if(!is_int($ctx['execution_deadline'])||!isset($ctx['clock'])||!is_callable($ctx['clock']))btrdFail('INVALID_CONTEXT','Invalid execution deadline');$remaining=$ctx['execution_deadline']-($ctx['clock'])();if($remaining<1)btrdFail('PROCESS_LIMIT','Native helper exceeded execution limit');if($timeout>$remaining)$timeout=$remaining;}if(!is_int($timeout)||$timeout<1||$timeout>($long?2592000:172800))btrdFail('INVALID_CONTEXT','Native execution limit outside bounds');$payload['timeout_seconds']=$timeout;
 if(isset($payload['alias'])&&!isset($aliases[$payload['alias']]))btrdFail('INVALID_SCOPE','Unknown root alias');
 if($mutation&&in_array($operation,['delete','snapshot','rename','property-set','compression-set','defrag'],true)){
  $source=$aliases[$payload['alias']??'']??[];if(empty($source['uuid'])||empty($source['subvol_id']))btrdFail('IDENTITY_REQUIRED','Pinned object UUID and ID are required');
 }
 $helper=$ctx['native_helper']??null;$digest=$ctx['helper_sha256']??null;
 if(!is_string($helper)||!str_starts_with($helper,'/')||!is_string($digest)||!preg_match('/^[a-f0-9]{64}$/D',$digest)||!is_file($helper))btrdFail('CAPABILITY_UNAVAILABLE','Verified native helper is unavailable');
 if(!hash_equals($digest,hash_file('sha256',$helper)))btrdFail('DEPENDENCY_CHANGED','Native helper digest changed');
 if(in_array($operation,$fileops,true)){
  $script=__DIR__.'/../scripts/btrd-file-ops.pl';if(!is_file($script))btrdFail('CAPABILITY_UNAVAILABLE','Bundled file operations are unavailable');$payload['fileops_path']=$script;
 }
 // A count of sizes holds the subvolume it reads: what it would block ends it first.
 if(function_exists('btrdSizeYield')&&in_array($operation,['delete','rename','rollback','directory-move','directory-delete','directory-publish','directory-discard','directory-cleanup','device-add','device-remove','device-replace','device-resize'],true))btrdSizeYield($ctx);
 $envelope=['schema'=>1,'operation'=>$operation,'expected_scope'=>['roots'=>$roots],'payload'=>$payload];
 $input=json_encode($envelope,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
 if(strlen($input)>=262144)btrdFail('INVALID_INPUT','Helper request exceeds limit');
 if($mutation&&!in_array($operation,['mkdir-private','namespace-create'],true))btrdJobTouched(true);
 $limits=['timeout'=>$timeout,'max_output'=>$operation==='file-diff'?50331648:16777216]+(isset($ctx['process_abort'])?['abort'=>$ctx['process_abort']]:[]);
 if(isset($ctx['process'])&&is_callable($ctx['process']))$result=($ctx['process'])([$helper],$input,$limits);
 else $result=btrdNativeProcess([$helper],$input,$timeout,$limits);
 if(is_array($result)&&isset($result['stdout'])){
  if(($result['exit']??null)===124)btrdFail('PROCESS_LIMIT',$requestScoped?($scan?'Bounded request preview exceeded its execution limit; submit the operation as a job or narrow the selection':'Native helper exceeded execution limit'):'Native namespace exceeded its execution limit');
  try{$result=json_decode($result['stdout'],true,512,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('NATIVE_PROTOCOL','Malformed native response');}
 }
 if(!is_array($result)||($result['schema']??null)!==1||!is_bool($result['ok']??null))btrdFail('NATIVE_PROTOCOL','Invalid native response envelope');
 if(!$result['ok'])btrdFail($result['error']['code']??'NATIVE_FAILED',$result['error']['message']??'Native operation failed',$result['error']??[]);
 if(($result['operation']??'')!==$operation)btrdFail('NATIVE_PROTOCOL','Native response operation mismatch');
 return$result;
}
/** Terminate a child that may not lead its own session; the wait stays bounded after SIGTERM and SIGKILL. */
function btrdNativeTerminate($process,float $grace=2e9): void {
 if(!is_resource($process))return;@proc_terminate($process,15);$deadline=hrtime(true)+$grace;do{$status=proc_get_status($process);if(!$status['running'])return;usleep(20000);}while(hrtime(true)<$deadline);@proc_terminate($process,9);$deadline=hrtime(true)+2e9;do{$status=proc_get_status($process);if(!$status['running'])return;usleep(20000);}while(hrtime(true)<$deadline);
}
function btrdNativeProcess(array $argv,string $input,int $timeout,array $options=[]): array {
 if(!function_exists('proc_open'))btrdFail('CAPABILITY_UNAVAILABLE','Native process execution is unavailable');
 $environment=['PATH'=>'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL'=>'C'];$jobId=$options['job_id']??getenv('BTRD_JOB_ID');if(!is_string($jobId)||!preg_match('/^[A-Za-z0-9_-]{1,96}$/D',$jobId))$jobId='native-'.bin2hex(random_bytes(16));$environment['BTRD_JOB_ID']=$jobId;
 $pipes=[];$process=proc_open($argv,[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,null,$environment,['bypass_shell'=>true]);
 if(!is_resource($process))btrdFail('NATIVE_FAILED','Cannot start native helper');
 if(isset($options['on_start'])){if(!is_callable($options['on_start']))btrdFail('INVALID_CONTEXT','Process journal callback is invalid');try{$status=proc_get_status($process);$deadline=hrtime(true)+2e9;do{$owned=btrdProcessIdentity([], $status['pid']);if($owned['pgid']===$owned['pid'])break;usleep(1000);}while(hrtime(true)<$deadline);if($owned['pgid']!==$owned['pid'])btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Native worker did not acquire a private session');($options['on_start'])($owned);}catch(Throwable $error){btrdNativeTerminate($process);fclose($pipes[0]);fclose($pipes[1]);fclose($pipes[2]);@proc_close($process);throw$error;}}

 // A command like "crontab -" acts on what it got: after a short write it is ended before its input closes.
 for($offset=0;$offset<strlen($input);$offset+=$written){$written=@fwrite($pipes[0],substr($input,$offset));if($written===false||$written===0){btrdNativeTerminate($process);fclose($pipes[0]);fclose($pipes[1]);fclose($pipes[2]);@proc_close($process);btrdFail('NATIVE_FAILED','The process did not take its whole request');}}
 fclose($pipes[0]);stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);$out='';$err='';$started=hrtime(true);
 do{$out.=stream_get_contents($pipes[1]);$err.=stream_get_contents($pipes[2]);$status=proc_get_status($process);
  // The helper is the init of its own PID namespace: its end takes btrfs with it.
  if(isset($options['abort'])&&$status['running']&&($options['abort'])()){btrdNativeTerminate($process,8e9);fclose($pipes[1]);fclose($pipes[2]);@proc_close($process);btrdFail('PROCESS_ABORTED','Native work was ended for other work');}
  $maxOut=is_int($options['max_output']??null)?$options['max_output']:16777216;
  if(strlen($out)+strlen($err)>$maxOut||hrtime(true)-$started>$timeout*1e9){
   // Native cancellation only applies to a verified session leader; runtime and probe children are terminated directly.
   // One stuck in the kernel is waited for no longer than a tenth of what the call was given: a web request has 10 s.
   $identity=null;try{$identity=btrdProcessIdentity([], $status['pid']);}catch(Throwable){}
   if(($options['cancel']??true)&&is_array($identity)&&isset($identity['job_id'])&&($identity['pgid']??null)===$identity['pid']){try{$cancel=btrdNativeProcess([$argv[0]],json_encode(['schema'=>1,'operation'=>'cancel-owned','payload'=>['owned'=>$identity]],JSON_THROW_ON_ERROR),max(1,min(10,intdiv($timeout,10))),['cancel'=>false]);}catch(Throwable){}}
   btrdNativeTerminate($process);fclose($pipes[1]);fclose($pipes[2]);@proc_close($process);btrdFail('PROCESS_LIMIT','Native helper exceeded execution limit');
  }if($status['running'])usleep(10000);}while($status['running']);
 $out.=stream_get_contents($pipes[1]);$err.=stream_get_contents($pipes[2]);fclose($pipes[1]);fclose($pipes[2]);$exit=proc_close($process);return['stdout'=>$out,'stderr'=>$err,'exit'=>$exit===-1?$status['exitcode']:$exit];
}
function btrdProcessIdentity(array $ctx,int $pid): array {
 if($pid<1)btrdFail('INVALID_PID','PID must be positive');
 $base='/proc/'.$pid;$stat=@file_get_contents($base.'/stat');$boot=@file_get_contents('/proc/sys/kernel/random/boot_id');
 if($stat===false||$boot===false)btrdFail('PROCESS_GONE','Process identity is unavailable');
 $end=strrpos($stat,')');if($end===false)btrdFail('PROCESS_IDENTITY_UNKNOWN','Invalid process identity');
 $fields=preg_split('/\s+/',trim(substr($stat,$end+1)));if(!isset($fields[19]))btrdFail('PROCESS_IDENTITY_UNKNOWN','Missing process start identity');
 $identity=['pid'=>$pid,'pgid'=>(int)$fields[2],'boot_id'=>trim($boot),'start_ticks'=>$fields[19],'start_time'=>$fields[19]];$environment=@file_get_contents($base.'/environ');if(is_string($environment))foreach(explode("\0",$environment)as$variable)if(str_starts_with($variable,'BTRD_JOB_ID=')){$job=substr($variable,12);if(preg_match('/^[A-Za-z0-9_-]{1,96}$/D',$job))$identity['job_id']=$job;}return$identity;
}
function btrdCancelOwnedProcess(array $ctx,array $owned): array {
 if(!is_int($owned['pid']??null)||$owned['pid']<2||($owned['pgid']??null)!==$owned['pid']||!is_string($owned['boot_id']??null)||!is_string($owned['start_time']??null)||!preg_match('/^[1-9][0-9]*$/D',$owned['start_time'])||!is_string($owned['job_id']??null)||!preg_match('/^[A-Za-z0-9_-]{1,96}$/D',$owned['job_id']))btrdFail('PROCESS_OWNERSHIP_UNPROVEN','Owned session identity is incomplete');
 btrdUuid($owned['boot_id']);$reply=btrdExecConfined($ctx,'cancel-owned',['payload'=>['owned'=>$owned]]);return['ok'=>($reply['data']['supervisor_exited']??false)===true,'native'=>$reply['data']];
}

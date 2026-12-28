<?php
declare(strict_types=1);
function btrdInstalledRuntime(): array {
 $home=dirname(__DIR__);btrdStateAncestors($home);$path=$home.'/liveplugin.json';$stat=@lstat($path);if(!$stat||($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0022)||$stat['nlink']!==1)btrdFail('PACKAGE_UNVERIFIED','Installed manifest is not protected');
 try{$manifest=json_decode(file_get_contents($path),true,32,JSON_THROW_ON_ERROR);}catch(Throwable){btrdFail('PACKAGE_UNVERIFIED','Installed manifest is invalid');}
 $helper=$home.'/native/btrd-fs';if(($manifest['schema']??null)!==1||($manifest['architecture']??null)!=='x86_64'||!preg_match('/^[a-f0-9]{64}$/D',$manifest['helper_sha256']??'')||!is_file($helper)||!hash_equals($manifest['helper_sha256'],hash_file('sha256',$helper)))btrdFail('PACKAGE_UNVERIFIED','Native package digest or architecture is invalid');
 foreach($manifest['files']??[]as$relative=>$digest){if(!is_string($relative)||str_starts_with($relative,'/')||preg_match('~(^|/)\.\.(/|$)~',$relative)||!is_string($digest)||!is_file($home.'/'.$relative)||!btrdPackagedFile($home.'/'.$relative,$relative,$digest))btrdFail('PACKAGE_UNVERIFIED','Installed package files changed');}
 return ['paths'=>[],'clock'=>static fn()=>time(),'native_helper'=>$helper,'helper_sha256'=>$manifest['helper_sha256'],'capabilities'=>[]];
}
function btrdPlatformCapabilities(array $base): array {
 if(PHP_OS_FAMILY!=='Linux'||php_uname('m')!=='x86_64'||PHP_VERSION_ID<80300)btrdFail('PLATFORM_UNSUPPORTED','Linux x86_64 and PHP 8.3 or later are required');
 btrdTrustedBtrfsBinary();foreach(['/usr/bin/perl','/usr/bin/rsync','/usr/bin/getfacl','/usr/bin/setfacl']as$tool)if(!is_executable($tool))btrdFail('DEPENDENCY_MISSING','Required tool unavailable: '.basename($tool));
 $caps=[];foreach(['create','snapshot','clone','rename','delete','readfile','property-get','property-set','compression','defrag','recompress','scrub-status','scrub-start','scrub-resume','scrub-cancel','balance-status','balance-start','balance-pause','balance-resume','balance-cancel','device-add','device-remove','device-replace','device-resize','btrbk','archive','restore','acl','quota','rollback']as$key)$caps[$key]=true;$caps['ssh']=is_executable('/usr/bin/ssh');$caps['convert']=false;return$caps;
}
/** Settings of an earlier test build named a state folder on a pool; nothing is migrated or deleted. */
function btrdSettingsRefuseLegacy(mixed $settings,string $path): void {
 if(is_array($settings)&&array_key_exists('state_source_root',$settings))btrdFail('SETTINGS_LEGACY','These settings are from an earlier test build that kept its state on a pool. Remove the BTRFS Director plugin, delete '.$path.' and install the plugin again. The old folder .btrfs-director/state on the pool is not used and is not changed.');
}
function btrdSettingsRead(string $path): array {
 btrdStateAncestors(dirname($path));btrdPrivateFile($path);$raw=file_get_contents($path);if($raw===false||strlen($raw)>65536)btrdFail('SETTINGS_UNAVAILABLE','Settings are unavailable');try{$s=json_decode($raw,true,64,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('SETTINGS_CORRUPT','Settings need inspection');}
 btrdSettingsRefuseLegacy($s,$path);btrdFields($s,['schema','helper_sha256','capabilities'],['schema','helper_sha256','capabilities']);if($s['schema']!==1)btrdFail('SETTINGS_SCHEMA','Unsupported settings schema');
 if(!is_string($s['helper_sha256'])||!preg_match('/^[a-f0-9]{64}$/D',$s['helper_sha256'])||!is_array($s['capabilities']))btrdFail('SETTINGS_SCHEMA','Invalid settings dependency proof');foreach($s['capabilities']as$key=>$value)if(!is_string($key)||!preg_match('/^[a-z][a-z0-9-]{0,47}$/D',$key)||!is_bool($value))btrdFail('SETTINGS_SCHEMA','Invalid settings capability proof');return$s;
}
function btrdRuntimeOwner(): string {
 $path='/var/lib/btrfs.director';btrdStateAncestors('/var/lib');if(!file_exists($path)){if(!mkdir($path,0700))btrdFail('STATE_UNAVAILABLE','Runtime directory could not be created');btrdWritePrivateText($path.'/.owner',"btrfs.director:runtime:1\n");}
 btrdPrivateDirectory($path);btrdPrivateFile($path.'/.owner');if(file_get_contents($path.'/.owner')!=="btrfs.director:runtime:1\n")btrdFail('STATE_NAMESPACE_FOREIGN','Runtime directory has an unknown owner');return$path;
}
/** The RAM state: recreated after every reboot, never on a filesystem that keeps it. */
function btrdRunRoot(): string {
 btrdRuntimeOwner();$path=btrdSubdirectory('/var/lib/btrfs.director','run');btrdRunMount($path);$marker=$path.'/.state-owner';
 if(!file_exists($marker)&&!is_link($marker))btrdWritePrivateText($marker,BTRD_RUN_MARKER);btrdPrivateFile($marker);if(file_get_contents($marker)!==BTRD_RUN_MARKER)btrdFail('STATE_NAMESPACE_FOREIGN','Runtime state folder has an unknown owner');return$path;
}
function btrdRuntimeAuth(): array {return['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'director-lifecycle'];}
function btrdRuntimeStopped(array $ctx): bool {return (btrdStateReadOptional($ctx,'runtime','stop')['stopped']??false)===true;}
/** Set by a stop before it waits for the admission; the start clears it. Background passes leave when they see it. */
const BTRD_STOP_REQUEST='/var/lib/btrfs.director/.stop-requested';
function btrdStopRequested(array $ctx): bool {clearstatcache(true,BTRD_STOP_REQUEST);return is_file(BTRD_STOP_REQUEST);}
/** True when this call raised it. A flag that cannot be written never fails the stop. */
function btrdStopFlag(bool $on): bool {
 btrdRuntimeOwner();$was=btrdStopRequested([]);if($on){if(!$was)@touch(BTRD_STOP_REQUEST);}elseif($was)@unlink(BTRD_STOP_REQUEST);return$on&&!$was;
}
function btrdRuntimeCounts(array $ctx): array {$active=0;$recovery=0;foreach(btrdStateList($ctx,'jobs')as$job){if(in_array($job['state'],['queued','running'],true))$active++;if($job['state']==='recovery_required')$recovery++;}return['active_jobs'=>$active,'recovery_jobs'=>$recovery];}
function btrdRuntimeStatus(string $settingsPath='/boot/config/plugins/btrfs.director/settings.json'): array {
 if(!file_exists($settingsPath))return['schema'=>1,'ok'=>true,'code'=>'START_REQUIRED','state_ready'=>false,'active_jobs'=>0,'recovery_jobs'=>0];
 try{$ctx=btrdLoadContext(btrdRuntimeAuth(),$settingsPath);return['schema'=>1,'ok'=>true,'code'=>btrdRuntimeStopped($ctx)?'STOPPED':(btrdRuntimeReady($ctx)?'READY':'START_REQUIRED'),'state_ready'=>true,'state_schema'=>1]+btrdRuntimeCounts($ctx);}catch(BTRDException $e){return['schema'=>1,'ok'=>true,'code'=>$e->errorCode,'state_ready'=>false,'active_jobs'=>null,'recovery_jobs'=>null];}
}
/** The transition lock lives on the protected runtime directory, never on its bind alias. */
function btrdRuntimeTransitionEnter(int $waitMilliseconds=30000,bool $stop=false) {
 $gate=btrdOpenPrivate(btrdRuntimeOwner().'/.lifecycle');$deadline=hrtime(true)+max(0,$waitMilliseconds)*1e6;
 // A routine monitor holds the shared admission briefly; wait boundedly instead of failing stop/remove/upgrade.
 // A waiting stop raises its flag again on every try: a start that held the transition meanwhile has cleared it.
 if($stop)btrdStopFlag(true);
 while(!flock($gate,LOCK_EX|LOCK_NB)){if(hrtime(true)>=$deadline){fclose($gate);btrdFail('RUNTIME_BUSY','Another lifecycle transition is active');}usleep(100000);if($stop)btrdStopFlag(true);}
 if($stop)btrdStopFlag(true);
 return$gate;
}
/** Why the last start failed, in RAM: the page shows it while Director is paused. */
function btrdRuntimeStartFailed(?Throwable $error): void {
 $file=btrdRuntimeOwner().'/.start-failed';
 if($error===null){if(is_file($file)&&!is_link($file))unlink($file);return;}
 // A start that failed before the runtime could lower the flag of the last stop. Not while a stop holds the transition.
 try{$idle=btrdRuntimeTransitionEnter(0);btrdStopFlag(false);btrdLifecycleSharedLeave($idle);}catch(BTRDException){}
 $code=$error instanceof BTRDException?$error->errorCode:'RUNTIME_FAILED';
 btrdWritePrivateText($file,json_encode(['schema'=>1,'code'=>$code,'reason'=>$error instanceof BTRDException?btrdRedact($error->getMessage()):'BTRFS Director could not start','time'=>time(),'id'=>bin2hex(random_bytes(6))],JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE));
 if(function_exists('openlog')&&openlog('btrfs.director',LOG_PID,LOG_USER)){syslog(LOG_WARNING,'BTRFS Director is paused: '.$code.' '.($error instanceof BTRDException?btrdRedact($error->getMessage()):'start failed'));closelog();}
}
/** Start now is not bound to the array events: an array that stops meanwhile keeps Director stopped, also when its stop event could not wait. */
function btrdRuntimeResumeAllowed(bool $resume,array $ctx=[]): void {if($resume&&!btrdArrayStarted($ctx))btrdFail('ARRAY_STOPPED','The array is not started. Director starts together with it');}
/** Notifications are on by default, so every start publishes the launcher. Where only they need it, a failure does not keep
 * Director paused: it is reported and the reason returned. With an enabled schedule the start fails. */
function btrdRuntimeCronSync(array $ctx,bool $installing): ?string {
 try{btrdCronSync($ctx,$installing);return null;}
 catch(Throwable$error){
  if(!btrdAlertPreferences($ctx)['notifications_enabled']||btrdScheduleCount($ctx)>0)throw$error;
  $text='Notifications are not running. '.($error instanceof BTRDException?btrdRedact($error->getMessage()):'The schedule launcher could not be published');btrdRuntimeLog($text);
  try{($ctx['process'])(['/usr/local/emhttp/webGui/scripts/notify','-e','BTRFS Director','-s','BTRFS Director notifications are not running','-d',$text,'-i','warning','-l','/Main/BTRFSDirector'],'',['timeout'=>30,'max_output'=>65536]);}catch(Throwable){}
  return$text;
 }
}
function btrdRuntimeStart(string $settingsPath='/boot/config/plugins/btrfs.director/settings.json',bool $installing=false,bool $resume=false): array {
 $lifecycle=btrdRuntimeTransitionEnter();$gate=null;
 try{
  // Holding the transition: whatever stop raised the flag has ended, also one that failed.
  btrdStopFlag(false);
  btrdRuntimeResumeAllowed($resume);
  // Old settings are refused before anything is created or changed; those emptied by a power cut are made again.
  $settings=file_exists($settingsPath)&&filesize($settingsPath)!==0?btrdSettingsRead($settingsPath):null;
  $gate=btrdOpenPrivate(btrdSubdirectory(btrdRunRoot(),'runtime').'/.worker');if(!flock($gate,LOCK_EX|LOCK_NB))btrdFail('RUNTIME_BUSY','An owned queue drain is still active');
  btrdRuntimeInvalidate();$base=btrdInstalledRuntime();$caps=btrdPlatformCapabilities($base);
  $parent=dirname($settingsPath);btrdStateAncestors(dirname($parent));if(!is_dir($parent)&&!mkdir($parent,0700))btrdFail('SETTINGS_UNAVAILABLE','Settings directory could not be created');btrdPrivateDirectory($parent);btrdStateRootPrepare($parent.'/state');
  if($settings===null||!hash_equals($settings['helper_sha256'],$base['helper_sha256'])||btrdCanonical($settings['capabilities'])!==btrdCanonical($caps))btrdWritePrivateText($settingsPath,btrdCanonical(['schema'=>1,'helper_sha256'=>$base['helper_sha256'],'capabilities'=>$caps]));
  $ctx=btrdLoadContext(btrdRuntimeAuth(),$settingsPath);btrdStateRepair($ctx);btrdRuntimeMarkStopped($ctx,true);
  // The records of interrupted replications share one deadline; what does not fit is owed to the next pass.
  btrdReconcileJobs(['record_until'=>($ctx['clock'])()+BTRD_START_RECORDS,'record_in_start'=>true]+$ctx);btrdRefreshRuntimeDefinitions($ctx);btrdRuntimeResumeAllowed($resume);$warning=btrdRuntimeCronSync($ctx,$installing);btrdRuntimeResumeAllowed($resume);btrdRuntimeMarkStopped($ctx,false);btrdRuntimeMarkReady($ctx);
 }finally{if(is_resource($gate)){flock($gate,LOCK_UN);fclose($gate);}btrdLifecycleSharedLeave($lifecycle);}
 // Jobs left from before the restart need the gates released above.
 return btrdRuntimeStatus($settingsPath)+($warning===null?[]:['warning'=>$warning])+btrdDrainLeftovers($ctx);
}
/** Written only when it changes: every write here reaches the flash. */
function btrdRuntimeMarkStopped(array $ctx,bool $stopped): void {
 $old=btrdStateReadOptional($ctx,'runtime','stop');if(($old['stopped']??null)!==$stopped)btrdStateCas($ctx,'runtime','stop',$old['revision']??0,['schema'=>1,'stopped'=>$stopped,'changed'=>($ctx['clock'])()]);
}
/** A long job runs outside the queue drain, so its worker process is what has to be gone before the array stops. Cancel ends the job before the worker, so the process decides, not the state. */
function btrdRuntimeWorkers(array $jobs): array {
 return array_filter($jobs,static fn($job)=>$job['state']==='running'||isset($job['process'])&&in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true));
}
function btrdRuntimeWorkersQuiet(array $ctx,array $jobs): bool {
 foreach(btrdRuntimeWorkers($jobs)as$job)if(!btrdRecoveryProcessQuiet($ctx,$job))return false;return true;
}
/** The array stop event has 60 s for everything: the helper calls and lock waits of a stop share this deadline. */
function btrdStopContext(array $ctx): array {$ctx['execution_deadline']=($ctx['clock'])()+45;return$ctx;}
/** What a wait for the transition leaves of those seconds. */
function btrdStopSeconds(float $waited): int {return max(10,min(45,50-(int)ceil($waited)));}
function btrdRuntimeLog(string $text): void {if(function_exists('openlog')&&openlog('btrfs.director',LOG_PID,LOG_USER)){syslog(LOG_WARNING,$text);closelog();}}
function btrdRuntimeLifecycle(array $ctx): array {$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'director-lifecycle'];return$ctx;}
/** Cancel records its request before it signals. A flash that cannot be written does not keep what runs from being stopped. */
function btrdRuntimeCancel(array $ctx,array $job): array {
 try{return btrdCancel($ctx,$job['id']);}
 catch(BTRDException$error){
  if($error->errorCode!=='STATE_UNAVAILABLE')throw$error;
  btrdRuntimeStopUnrecorded($ctx,$job['id']);throw$error;
 }
}
/** What Cancel stops, with the same identity checks and nothing recorded: the next start takes the job up as interrupted. */
function btrdRuntimeStopUnrecorded(array $ctx,string $jobId): void {
 $gate=btrdJobTransitionGate($ctx,$jobId);
 try{
  $job=btrdStateRead($ctx,'jobs',$jobId);if($job['state']!=='running')return;
  // The kernel is asked and the worker left to finish. A failure to save the statistics afterwards changes nothing.
  if(in_array($job['type'],['scrub-start','scrub-resume'],true)){try{btrdScrubCancelOwned($ctx,$job);}catch(BTRDException$error){if(in_array($error->errorCode,BTRD_SCRUB_ASK_AGAIN,true))throw$error;}return;}
  // A balance is asked by btrdBalanceStop; a signal to its worker must not come before that.
  if(in_array($job['type'],['balance-start','balance-resume'],true)||($job['process']['job_id']??null)!==$jobId||btrdRecoveryProcessQuiet($ctx,$job))return;
  ($ctx['cancel_process'])($job['process']);
  btrdHookCancel($ctx,$jobId);
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** Asks again for the scrubs that could not be cancelled yet: the reason while one is left, else null. */
function btrdRuntimeStopShared(array $ctx): ?string {
 $cancel=btrdRuntimeLifecycle($ctx);$shared=null;
 // Each filesystem is asked, also when another one still refuses; a job that ended meanwhile is judged by the kernel below.
 foreach(btrdStateList($cancel,'jobs')as$job)if($job['state']==='running'&&in_array($job['type'],['scrub-start','scrub-resume'],true))try{btrdScrubAskInTime($cancel);btrdRuntimeCancel($cancel,$job);}
  catch(BTRDException$error){if(in_array($error->errorCode,BTRD_SCRUB_ASK_AGAIN,true))$shared??=$error->getMessage();elseif($error->errorCode!=='RECOVERY_REVIEW_REQUIRED')throw$error;}
 try{btrdScrubStopRecoveries($cancel);}catch(BTRDException$error){if(!in_array($error->errorCode,BTRD_SCRUB_ASK_AGAIN,true))throw$error;$shared??=$error->getMessage();}
 return$shared;
}
/** Cancels running jobs and owned kernel operations. One failure does not keep the others from being stopped.
 * Returns why an own scrub could not be cancelled yet because something else holds a disk, for the caller to ask again. */
function btrdRuntimeStopOwned(array $ctx): ?string {
 $cancel=btrdRuntimeLifecycle($ctx);$failed=null;$shared=null;
 $stopJob=static function(array $job)use($cancel,&$failed,&$shared):void{
  // Said by the "finished" notification and on the card; a mark that cannot be saved does not hold up the stop.
  if(in_array($job['type'],BTRD_ANNOUNCED_JOBS,true))try{btrdJobMerge($cancel,$job['id'],static function(array $current)use($cancel): ?array{if($current['state']!=='running')return null;$current['stopped_by']='array-stop';$current['ended_at']=($cancel['clock'])();return$current;});}catch(Throwable){}
  $scrub=in_array($job['type'],['scrub-start','scrub-resume'],true);
  try{
   // An interrupted rollback runs nothing any more; the next start takes it up again.
   if($job['type']==='rollback'&&is_array($job['process']??null)&&btrdRecoveryProcessQuiet($cancel,$job))return;
   $result=btrdRuntimeCancel($cancel,$job);
   // Our btrfs is gone and somebody else's scrub goes on: the job waits for review, and nothing of ours holds a disk.
   if($scrub&&$result['state']==='recovery_required'&&($result['error']??null)==='SCRUB_CANCEL_UNAVAILABLE')return;
   // Unmounted or mounted anew since it began: btrdScrubStopRecoveries asks about the filesystem as it is now.
   if($scrub&&$result['state']==='recovery_required'&&($result['error']??null)==='IDENTITY_CHANGED'){$record=btrdStateReadOptional($cancel,'scrubs',(string)($job['scope']['objects'][0]['fsid']??''));if(($record['active_job_id']??$record['owner_job_id']??null)===$job['id'])return;}
   // An interrupted job whose kernel scrub is verified idle waits for review; it holds no disk.
   if($scrub&&$result['state']==='recovery_required'&&($result['error']??null)==='SCRUB_CANCEL_SHARED')btrdFail('SCRUB_CANCEL_SHARED',$result['error_message']??'Something else holds a disk of this filesystem');
   if($scrub&&$result['state']==='recovery_required'&&!in_array('scrub-kernel-idle',array_column($result['stages'],'name'),true))btrdFail('SCRUB_STOP_UNVERIFIED','Owned kernel scrub could not be stopped'.(isset($result['error_message'])?'. '.$result['error_message']:''));
  }catch(Throwable$error){
   $code=$scrub&&$error instanceof BTRDException?$error->errorCode:null;
   // Ended while another filesystem was asked: the kernel is asked about it below.
   if(in_array($code,BTRD_SCRUB_ASK_AGAIN,true))$shared=$error->getMessage();elseif($code!=='RECOVERY_REVIEW_REQUIRED')$failed??=$error;
  }
 };
 // Device jobs are not cancelled here: btrfs has to be asked, see btrdDeviceStop.
 $running=array_filter(btrdStateList($ctx,'jobs'),static fn($job)=>$job['state']==='running'&&!in_array($job['type'],BTRD_DEVICE_JOBS,true));
 $hooked=static fn(array $job): bool=>(bool)preg_grep('/^hook-/',array_column($job['stages']??[],'name'));
 foreach($running as$job)if(!$hooked($job))$stopJob($job);
 // A balance is judged by the kernel, not by the state of its job.
 foreach(['btrdScrubStopRecoveries','btrdBalanceStop']as$stop)try{$stop($cancel);}catch(Throwable$error){if($stop==='btrdScrubStopRecoveries'&&$error instanceof BTRDException&&in_array($error->errorCode,BTRD_SCRUB_ASK_AGAIN,true))$shared=$error->getMessage();else$failed??=$error;}
 // A device operation is asked here, before a hook takes its share of the deadline; the caller asks again and waits.
 if(btrdDeviceActive($ctx))try{btrdDeviceStop($ctx,btrdDeviceStopInventory($ctx));}catch(Throwable$error){error_log('DEVICE_STOP_FAILED '.$error->getMessage());}
 // Jobs with snapshot hooks come last, replications too: a post hook takes what is left of the deadline.
 foreach($running as$job)if($hooked($job))$stopJob($job);
 if($failed!==null)throw$failed;
 return$shared;
}
function btrdRuntimeStop(string $settingsPath='/boot/config/plugins/btrfs.director/settings.json',bool $upgrade=false,bool $removal=false): array {
 // Raised before the wait: background passes see it and let go of the admission.
 $raised=btrdStopFlag(true);$began=hrtime(true);$lifecycle=null;$gate=null;$locked=false;$late=false;
 try{
  try{$lifecycle=btrdRuntimeTransitionEnter(30000,true);}catch(BTRDException$error){
   // An upgrade and a removal are refused. The array stops anyway, so its stop does what is safe without the admission.
   if($upgrade||$removal||$error->errorCode!=='RUNTIME_BUSY')throw$error;$late=true;
   btrdRuntimeLog('The stop could not wait for background work to end. The schedule is removed and running jobs are cancelled; a disk may still be in use.');}
  if(!file_exists($settingsPath)){btrdRuntimeInvalidate();return btrdRuntimeStatus($settingsPath);}
  $stopped=['schema'=>1,'ok'=>true,'code'=>'STOPPED','state_ready'=>false,'persistent_state_retained'=>true];
  // Old settings: this code never ran with them, so there is nothing of its own to stop.
  try{btrdSettingsRead($settingsPath);}catch(BTRDException$error){if($error->errorCode!=='SETTINGS_LEGACY')throw$error;btrdRuntimeInvalidate();return$stopped+['active_jobs'=>null,'recovery_jobs'=>null];}
  // The flag ends a count of sizes; the array must not unmount under its helper. The wait for it is part of the stop's time.
  $ctx=btrdLoadContext(btrdRuntimeAuth(),$settingsPath);btrdSizeYield($ctx,true);
  $seconds=btrdStopSeconds((hrtime(true)-$began)/1e9);
  $ctx=btrdStopContext($ctx);$ctx['execution_deadline']-=45-$seconds;
  // A flash that cannot be written, or a cron that cannot be changed, does not keep an array stop from stopping what runs: it is told at the end. An upgrade and a removal are refused at once.
  $failed=null;$keep=static function(Throwable$error)use(&$failed,$upgrade,$removal):void{if($upgrade||$removal)throw$error;$failed??=$error;};
  if(!$late)try{btrdStateRepair($ctx);}catch(Throwable$error){$keep($error);}
  $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.worker');
  if($upgrade){$locked=flock($gate,LOCK_EX|LOCK_NB);if(!$locked)btrdFail('UPGRADE_BUSY','An owned queue drain is active');$counts=btrdRuntimeCounts($ctx);if($counts['active_jobs']||$counts['recovery_jobs']||!btrdRuntimeWorkersQuiet($ctx,btrdStateList($ctx,'jobs')))btrdFail('UPGRADE_BUSY','Finish active and recovery jobs before upgrading');}
  if($removal&&btrdDeviceActive($ctx,true))btrdFail('UPGRADE_BUSY','A device operation is active. Wait for it or cancel it in Devices & Health before removing the plugin');
  btrdRuntimeInvalidate();foreach([static fn()=>btrdRuntimeMarkStopped($ctx,true),static fn()=>btrdCronRemove($ctx)]as$step)try{$step();}catch(Throwable$error){$keep($error);}
  if(!$upgrade){btrdScrubPersistAll($ctx);// A scrub that cannot be stopped ends this function, and RAM is lost on a restart.
   $running=btrdRuntimeWorkers(btrdStateList($ctx,'jobs'));
   // One deadline for the whole stop, so that with the wait for the transition it stays below a minute.
   $until=hrtime(true)+($ctx['stop_seconds']??$seconds)*1e9;
   $shared=null;try{$shared=btrdRuntimeStopOwned($ctx);}catch(Throwable$error){$keep($error);}$asked=hrtime(true);$quiet=false;$inventory=null;$foreign=[];do{
    // The other scrub or the replace may end while the array waits; a last question needs a few seconds.
    if($shared!==null&&hrtime(true)-$asked>=1e9&&hrtime(true)<$until-8e9&&$ctx['execution_deadline']-($ctx['clock'])()>=5){try{$shared=btrdRuntimeStopShared($ctx);}catch(Throwable$error){$keep($error);$shared=null;}$asked=hrtime(true);}
    // Asked again on every pass: a device job may still be on its way to btrfs when the stop begins.
    if(btrdDeviceActive($ctx,false,array_keys($foreign)))try{$inventory??=btrdDeviceStopInventory($ctx);$foreign+=btrdDeviceStop($ctx,$inventory);}catch(Throwable$error){error_log('DEVICE_STOP_FAILED '.$error->getMessage());}
    $locked=$locked||flock($gate,LOCK_EX|LOCK_NB);$active=btrdDeviceActive($ctx,false,array_keys($foreign));$quiet=$shared===null&&$locked&&!$active&&btrdRuntimeWorkersQuiet($ctx,$running);if($quiet)break;usleep(100000);
   }while(hrtime(true)<$until);if($failed!==null)throw$failed;if($shared!==null)btrdFail('SCRUB_STOP_UNVERIFIED','Owned kernel scrub could not be stopped. '.$shared);if(!$quiet)btrdFail('STATE_BUSY',$active?'Still running after the stop: '.implode(', ',$active):'Owned worker is still running');
   // Somebody else's operation is left alone and named.
   if($foreign){$stopped['left_running']=array_values(array_unique($foreign));error_log('DEVICE_OPERATION_NOT_OURS '.implode(', ',$stopped['left_running']));}}
  btrdScrubPersistAll($ctx);
  if(!$upgrade&&!$late)btrdUnfinishedAtStop($ctx,$running);
  if($late)btrdFail('RUNTIME_BUSY','Background work did not end in time. The schedule was removed and running jobs were cancelled, but the stop is not verified.');
  return$stopped+btrdRuntimeCounts($ctx);
 }
 // A refused upgrade or removal leaves Director running; a failed array stop keeps the flag until the next start.
 catch(Throwable$error){if(($upgrade||$removal)&&$raised)btrdStopFlag(false);throw$error;}
 finally{if(is_resource($gate)){if($locked)flock($gate,LOCK_UN);fclose($gate);}if(is_resource($lifecycle))btrdLifecycleSharedLeave($lifecycle);}
}

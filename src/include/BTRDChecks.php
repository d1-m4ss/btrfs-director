<?php
declare(strict_types=1);
/**
 * Disks are read once after a start, on Refresh, on a timer the user chose and after a job. The result of each
 * mounted filesystem is kept in RAM and shown until the next check (design notes §C).
 */
const BTRD_REFRESH_VALUES=[0,30,60,120,300,900,1800];
const BTRD_CHECK_LIMIT=60;
/** Mounted Btrfs filesystems, one entry per device, from the mount table alone. */
function btrdCheckGroups(): array {
 $text=@file_get_contents('/proc/self/mountinfo');if($text===false)return[];$groups=[];
 foreach(btrdMounts($text)as$mount){if(isset($groups[$mount['device']])){$groups[$mount['device']]['aliases'][]=$mount['path'];continue;}$groups[$mount['device']]=$mount+['aliases'=>[$mount['path']]];}
 return array_values($groups);
}
/** The filesystem a mount belongs to, as the kernel lists its members in sysfs; null when unknown. */
function btrdMountFsid(array $ctx,array $mount): ?string {
 $sys=$ctx['paths']['sys']??'/sys';$real=realpath($mount['source']);$name=basename($real===false?$mount['source']:$real);if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$name))return null;
 $found=glob($sys.'/fs/btrfs/*/devices/'.$name)?:[];if(count($found)!==1)return null;$fsid=basename(dirname($found[0],2));return preg_match('/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D',$fsid)?$fsid:null;
}
/** True for a rotating disk, false for flash storage, null when the block device cannot be resolved. */
function btrdRotational(string $sys,string $disksIni,string $name,int $depth=0): ?bool {
 // The file behind a loop device (docker.img) may lie on any disk of a user share.
 if($depth>8||str_starts_with($name,'loop'))return null;
 // An Unraid array device has no sysfs link to its disk; emhttp names it in disks.ini.
 if(preg_match('/^md([0-9]+)p1$/D',$name,$md)){$disks=is_file($disksIni)?(@parse_ini_file($disksIni,true,INI_SCANNER_RAW)?:[]):[];$entry=null;foreach($disks as$disk)if(($disk['deviceSb']??null)===$name)$entry=$disk;$entry??=$disks['disk'.$md[1]]??null;
  // An emulated or missing disk is read from the other array members, which this entry does not show.
  $device=($entry['status']??null)==='DISK_OK'?($entry['device']??null):null;return is_string($device)&&preg_match('/^[a-z0-9]{2,32}$/D',$device)?btrdRotational($sys,$disksIni,$device,$depth+1):null;}
 $path=realpath($sys.'/class/block/'.$name);if($path===false)return null;if(is_file($path.'/partition'))$path=dirname($path);
 $slaves=is_dir($path.'/slaves')?array_values(array_diff(scandir($path.'/slaves')?:[],['.','..'])):[];
 if($slaves){$result=false;foreach($slaves as$slave){$one=btrdRotational($sys,$disksIni,$slave,$depth+1);if($one===true)return true;if($one===null)$result=null;}return$result;}
 // A virtual device without slaves (nbd, rbd, drbd) reports nothing about its real storage.
 if(str_starts_with($path,realpath($sys).'/devices/virtual/block/'))return null;
 $value=is_file($path.'/queue/rotational')?trim((string)file_get_contents($path.'/queue/rotational')):'';return$value==='1'?true:($value==='0'?false:null);
}
/** hdd when any member rotates, ssd only when every member is proven not to. No disk is touched. */
function btrdMedia(array $ctx,?string $fsid): string {
 if($fsid===null)return'unknown';$sys=$ctx['paths']['sys']??'/sys';$names=array_values(array_diff(@scandir($sys.'/fs/btrfs/'.$fsid.'/devices')?:[],['.','..']));if(!$names)return'unknown';$result='ssd';
 foreach($names as$name){$one=btrdRotational($sys,$ctx['paths']['disks_ini']??'/var/local/emhttp/disks.ini',$name);if($one===true)return'hdd';if($one===null)$result='unknown';}
 return$result;
}
/** False only when no disk of these roots can still have to spin up: flash storage, or Unraid reports it spinning. */
function btrdMayBeAsleep(array $ctx,array $roots): bool {
 $sys=$ctx['paths']['sys']??'/sys';$ini=$ctx['paths']['disks_ini']??'/var/local/emhttp/disks.ini';$disks=is_file($ini)?(@parse_ini_file($ini,true,INI_SCANNER_RAW)?:[]):[];
 foreach($roots as$root){$fsid=$root['fsid']??null;$names=$fsid===null?[]:array_values(array_diff(@scandir($sys.'/fs/btrfs/'.$fsid.'/devices')?:[],['.','..']));if(!$names)return true;
  foreach($names as$name){if(btrdRotational($sys,$ini,$name)===false)continue;
   $path=realpath($sys.'/class/block/'.$name);$device=$path===false?$name:basename(is_file($path.'/partition')?dirname($path):$path);$awake=false;
   foreach($disks as$disk)if((($disk['deviceSb']??null)===$name||($disk['device']??null)===$device)&&($disk['status']??null)==='DISK_OK'&&($disk['spundown']??null)==='0')$awake=true;
   if(!$awake)return true;}}
 return false;
}
/**
 * Tells one mounting of a filesystem from the next: the kernel makes its sysfs folder anew each time. After an array stop
 * and start the mount table shows the same ID, device and path again, while the helper pins the unique ID of the new mount.
 */
function btrdMountEpoch(array $ctx,?string $fsid): ?int {
 if($fsid===null)return null;$path=($ctx['paths']['sys']??'/sys').'/fs/btrfs/'.$fsid;clearstatcache(true,$path);$inode=@fileinode($path);return$inode===false?null:$inode;
}
function btrdCheckPath(array $ctx,string $mountpoint): string {return btrdRunDirectory($ctx,'checks').'/'.hash('sha256',$mountpoint).'.json';}
/** The stored record of this very mount; one of another mount or boot is not shown. */
function btrdCheckRead(array $ctx,array $group): ?array {
 // A damaged record is no result; it must not hide the other filesystems.
 $path=btrdCheckPath($ctx,$group['path']);if(!file_exists($path))return null;try{btrdPrivateFile($path);}catch(BTRDException){return null;}$record=json_decode((string)file_get_contents($path),true,128);
 $boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));
 return is_array($record)&&($record['schema']??null)===1&&($record['boot_id']??null)===$boot&&($record['mountpoint']??null)===$group['path']&&($record['device']??null)===$group['device']&&($record['mount_id']??null)===$group['mount_id']&&array_key_exists('mount_epoch',$record)&&$record['mount_epoch']===btrdMountEpoch($ctx,btrdMountFsid($ctx,$group))?$record:null;
}
function btrdCheckContext(array $ctx): array {
 // A spun-down disk needs time to start; the web request waits for it.
 $ctx['request_scoped']=false;foreach(['identity','list','diagnostics','quota-state','scrub-status','balance-status','compression-get']as$operation)$ctx['execution_limits'][$operation]??=BTRD_CHECK_LIMIT;return$ctx;
}
/** One check at a time: an older answer must not replace a newer one. Returns the gate and whether it had to wait. */
function btrdCheckGate(array $ctx): array {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.check');$waited=!flock($gate,LOCK_EX|LOCK_NB);if($waited&&!flock($gate,LOCK_EX)){fclose($gate);btrdFail('BUSY','A check of the disks is running');}return[$gate,$waited];
}
/** Read one filesystem now and keep the answer. */
function btrdCheckStore(array $ctx,array $group): array {
 $ctx=btrdCheckContext($ctx);$epoch=btrdMountEpoch($ctx,btrdMountFsid($ctx,$group));$inventory=btrdInventory($ctx,static fn(array $mount)=>$mount['device']===$group['device']);
 $filesystem=$inventory['filesystems'][0]??null;$diagnostics=null;$quota=null;
 if($filesystem!==null){
  $filesystem=btrdStoredCompression($ctx,$filesystem);
  try{$diagnostics=btrdDiagnostics($ctx,$filesystem);try{$diagnostics['scrub']=btrdScrubStatus($ctx,$filesystem);}catch(BTRDException$error){$diagnostics['scrub']=['known'=>false,'reason'=>$error->errorCode];}try{$diagnostics['balance']=btrdBalanceStatus($ctx,$filesystem);}catch(BTRDException$error){$diagnostics['balance']=['known'=>false,'active'=>null,'running'=>false,'paused'=>false,'cancel_requested'=>false,'expected'=>'0','considered'=>'0','completed'=>'0','owned_by_director'=>false,'owner_job_id'=>null,'reason'=>$error->errorCode];}}catch(BTRDException$error){$diagnostics=['health'=>'unknown','reason'=>$error->errorCode];}
  $quota=btrdQuotaView($ctx,$filesystem['root_ref'],static function()use($ctx,$filesystem):array{return btrdQuotaRead($ctx,['ref'=>$filesystem['root_ref'],'filesystem'=>$filesystem]);});
 }
 // A read that failed answers no filesystem: the list shown before stays, marked old.
 if($filesystem===null&&(btrdCheckRead($ctx,$group)['filesystem']??null)!==null){$issue=array_values(array_filter($inventory['issues'],static fn($issue)=>($issue['mountpoint']??null)!==null))[0]??[];return btrdCheckStale($ctx,$group,$issue['code']??'CHECK_FAILED',$issue['message']??'This disk could not be checked')??[];}
 $record=['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>$epoch,'checked_at'=>($ctx['clock'])(),'filesystem'=>$filesystem,
  'issues'=>array_values(array_filter($inventory['issues'],static fn($issue)=>($issue['mountpoint']??null)!==null)),'diagnostics'=>$diagnostics,'quota'=>$quota];
 $gate=btrdCheckWriteGate($ctx,$group);try{btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical($record));}finally{flock($gate,LOCK_UN);fclose($gate);}return$record;
}
/** One writer of a record at a time. Held for the write only, never while a disk is read: a hanging one must not hold up others. */
function btrdCheckWriteGate(array $ctx,array $group) {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.record-'.hash('sha256',$group['path']));if(!flock($gate,LOCK_EX)){fclose($gate);btrdFail('BUSY','A check of the disks is running');}return$gate;
}
/** Marks the last good list as old, with the reason. A record without one is dropped: the filesystem is unchecked then. */
function btrdCheckStale(array $ctx,array $group,string $code,string $message): ?array {
 $gate=btrdCheckWriteGate($ctx,$group);
 try{$record=btrdCheckRead($ctx,$group);$path=btrdCheckPath($ctx,$group['path']);
  if(($record['filesystem']??null)===null){if(is_file($path))unlink($path);return null;}
  $record['stale']=['code'=>$code,'message'=>$message,'since'=>($ctx['clock'])()];btrdWritePrivateText($path,btrdCanonical($record));return$record;
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
const BTRD_HEALTH_SECONDS=300;
const BTRD_HEALTH_LIMIT=10;
/**
 * R-03: health and space of every checked filesystem stay current, also with "No refresh", as in ZFS Director: the helper
 * opens the mount root and asks only what the kernel holds in memory, so a sleeping disk stays asleep. The list of
 * subvolumes and checked_at are left alone. A filesystem that was never checked has no record to add to, and opening its
 * root for the first time could read the disk, so it waits for a full check. The lock is per filesystem: a helper stuck
 * on one holds up neither the next pass nor the others.
 */
function btrdHealthRefresh(array $ctx): array {
 $done=[];$admitted=false;
 $content=static fn(?array $row): ?array=>$row===null?null:array_diff_key($row,['health_missed'=>1]);
 foreach(btrdCheckGroups()as$group){
  if(btrdStopRequested($ctx))break;
  $tried=false;
  try{
   $record=btrdCheckRead($ctx,$group);if(($record['filesystem']??null)===null||!isset($record['diagnostics']['spaces'],$record['diagnostics']['maintenance']))continue;
   $now=($ctx['clock'])();$last=$record['health_checked_at']??$record['checked_at'];if($last<=$now&&$now-$last<BTRD_HEALTH_SECONDS)continue;
   // Refused while a stop or an upgrade runs; not held over the read, which must not make a stop wait.
   if(!$admitted){btrdLifecycleSharedLeave(btrdLifecycleSharedEnter($ctx));$admitted=true;}
   $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.health-'.hash('sha256',$group['path']));
   try{
    $tried=true;
    // A helper stuck on this filesystem still holds the lock.
    if(!flock($gate,LOCK_EX|LOCK_NB)){btrdHealthMissed($ctx,$group);continue;}
    $data=btrdDiagnosticsHealthRead($ctx,$group['path'],$record['filesystem']['fsid']);
    $write=btrdCheckWriteGate($ctx,$group);
    // Whatever was stored meanwhile is newer than this answer.
    try{$current=btrdCheckRead($ctx,$group);if($content($current)!==$content($record))continue;
     unset($current['health_missed']);$current['diagnostics']=btrdDiagnosticsHealth($ctx,$current['diagnostics'],$data,$group['mount_flags']);$current['health_checked_at']=($ctx['clock'])();btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical($current));$done[]=$group['path'];
    }finally{flock($write,LOCK_UN);fclose($write);}
   }finally{flock($gate,LOCK_UN);fclose($gate);}
  }catch(Throwable$error){error_log('BTRD_HEALTH_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));if($tried)try{btrdHealthMissed($ctx,$group);}catch(Throwable){}}
 }
 return$done;
}
/** Notes a read that did not happen. After a gap (a stop, a sleep, another clock) the row of failures starts again: only real attempts count. */
function btrdHealthMissed(array $ctx,array $group): void {
 $write=btrdCheckWriteGate($ctx,$group);
 try{$record=btrdCheckRead($ctx,$group);if($record===null)return;$now=($ctx['clock'])();$last=$record['health_checked_at']??$record['checked_at'];if($last<=$now&&$now-$last<BTRD_HEALTH_SECONDS)return;
  $row=$record['health_missed']??null;$since=$row!==null&&$row['last']<=$now&&$now-$row['last']<=BTRD_HEALTH_SECONDS?$row['since']:$now;
  $record['health_missed']=['since'=>$since,'last'=>$now];btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical($record));
 }finally{flock($write,LOCK_UN);fclose($write);}
}
/** The time of the last good read, once reads have failed until it is three intervals old and still do; else null. */
function btrdHealthUnreadSince(array $record,int $now): ?int {
 $row=$record['health_missed']??null;if($row===null||$row['last']>$now||$now-$row['last']>BTRD_HEALTH_SECONDS||$row['last']-$row['since']<2*BTRD_HEALTH_SECONDS)return null;
 return$record['health_checked_at']??$record['checked_at'];
}
/** The last results, in the shape of a live inventory. Mount table, sysfs and RAM only; no disk is read. */
/**
 * A disk is checked when a job ends, so the stored result does not know the scrub or balance that runs now. The
 * running job does: without it Cancel and Pause would stay off until the job is over. No disk is read.
 */
function btrdLiveMaintenance(array $ctx,string $fsid,mixed $data): mixed {
 if(!is_array($data)||!isset($data['spaces']))return$data;
 foreach(['scrubs'=>'scrub','balances'=>'balance']as$collection=>$kind)try{
  $record=btrdStateReadOptional($ctx,$collection,$fsid);$id=$record['active_job_id']??$record['owner_job_id']??null;$job=is_string($id)?btrdStateReadOptional($ctx,'jobs',$id):null;
  if(($job['state']??null)!=='running'||!in_array($job['type']??null,[$kind.'-start',$kind.'-resume'],true))continue;$old=is_array($data[$kind]??null)?$data[$kind]:[];
  if($kind==='scrub'&&(($old['kernel_active']??null)!==true||($old['owned']??null)!==true)){unset($old['reason']);$data['scrub']=['known'=>true,'kernel_active'=>true,'replace'=>false,'owned'=>true,'finished'=>false,'cancelled'=>false]+$old;}
  if($kind==='balance'&&($old['running']??null)!==true){unset($old['reason']);$data['balance']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'owned_by_director'=>true,'owner_job_id'=>$record['owner_job_id']]+$old;}
 }catch(BTRDException){}
 return$data;
}
function btrdStoredInventory(array $ctx): array {
 $refresh=btrdRefreshPreferences($ctx);$result=['schema'=>1,'timestamp'=>($ctx['clock'])(),'checked_at'=>null,'refresh'=>['hdd'=>$refresh['refresh_hdd'],'ssd'=>$refresh['refresh_ssd']],'complete'=>true,'mutable'=>true,'filesystems'=>[],'issues'=>[]];$seen=[];$alerts=btrdAlertPreferences($ctx);
 foreach(btrdCheckGroups()as$group){
  $record=btrdCheckRead($ctx,$group);foreach($record['issues']??[]as$issue)$result['issues'][]=$issue;$filesystem=$record['filesystem']??null;
  if($filesystem===null){$fsid=btrdMountFsid($ctx,$group);$result['filesystems'][]=['fsid'=>$fsid,'mountpoint'=>$group['path'],'aliases'=>$group['aliases'],'device'=>$group['device'],'mount_flags'=>$group['mount_flags']??['nodatacow'=>false,'nodatasum'=>false],'media'=>btrdMedia($ctx,$fsid),'ro'=>in_array('ro',explode(',',$group['options']),true),'checked'=>false,'checked_at'=>null,'diagnostics'=>null,'subvolumes'=>[],'complete'=>false];continue;}
  if(isset($seen[$filesystem['fsid']]))$result['issues'][]=['mountpoint'=>$group['path'],'code'=>'AMBIGUOUS_IDENTITY','message'=>'Duplicated filesystem UUID on different devices'];$seen[$filesystem['fsid']]=true;
  $old=isset($record['stale'])?['stale'=>$record['stale'],'complete'=>false]:[];
  if($old)$result['issues'][]=['mountpoint'=>$group['path'],'code'=>$record['stale']['code'],'message'=>$group['path'].': the last check failed, so the list shown is old. '.$record['stale']['message']];
  $diagnostics=btrdLiveMaintenance($ctx,$filesystem['fsid'],btrdDiagnosticsRelevel($record['diagnostics'],$alerts));
  // Not an issue of this list: the page would take the filesystem's list for old and hold back its actions.
  $unread=btrdHealthUnreadSince($record,$result['timestamp']);if($unread!==null){$old['health_unread_since']=$unread;if(($diagnostics['health']??null)==='healthy')$diagnostics['health']='unknown';}
  if(is_array($diagnostics)&&isset($diagnostics['spaces']))$diagnostics['balance_advice']=btrdBalanceAdvice($diagnostics);
  $result['filesystems'][]=btrdCompressionView(array_replace($filesystem,$old,['health_checked_at'=>$record['health_checked_at']??$record['checked_at'],'mount_flags'=>$group['mount_flags']??($filesystem['mount_flags']??['nodatacow'=>false,'nodatasum'=>false]),'media'=>btrdMedia($ctx,$filesystem['fsid']),'checked'=>true,'checked_at'=>$record['checked_at'],'diagnostics'=>$diagnostics]),(string)($group['super_options']??''));$result['checked_at']=min($result['checked_at']??$record['checked_at'],$record['checked_at']);
 }
 // Only a check that failed makes the answer incomplete; a filesystem nobody has checked does not.
 if($result['issues'])$result['complete']=false;
 // R-09: a filesystem that failed holds back only itself (the page goes by the mountpoint of its issue, a review reads its
 // own objects again). Only a problem that names no filesystem makes everything view only.
 if(in_array(null,array_map(static fn($issue)=>$issue['mountpoint']??null,$result['issues']),true))$result['mutable']=false;
 return btrdSizeView($ctx,btrdInventoryOwnership($ctx,$result));
}
function btrdStoredRecord(array $ctx,string $fsid): ?array {
 foreach(btrdCheckGroups()as$group){$record=btrdCheckRead($ctx,$group);if(($record['filesystem']['fsid']??null)===$fsid)return$record;}return null;
}
/** Check all or the named filesystems. A record younger than $maxAge is kept; parallel calls share one check. */
function btrdRefresh(array $ctx,?array $mountpoints=null,?int $maxAge=null): array {
 $started=($ctx['clock'])();$failed=[];[$gate,$waited]=btrdCheckGate($ctx);
 try{foreach(btrdCheckGroups()as$group){
   if($mountpoints!==null&&!array_intersect($mountpoints,$group['aliases']))continue;$record=btrdCheckRead($ctx,$group);
   if($record!==null){$now=($ctx['clock'])();$checkedAt=$record['checked_at']??null;if(is_int($checkedAt)&&$checkedAt<=$now){if($waited&&$checkedAt>=$started)continue;if($maxAge!==null&&$record['filesystem']!==null&&!isset($record['stale'])&&$now-$checkedAt<$maxAge)continue;}}
   try{btrdCheckStore($ctx,$group);}catch(Throwable$error){$failed[]=['mountpoint'=>$group['path'],'code'=>$error instanceof BTRDException?$error->errorCode:'CHECK_FAILED','message'=>$error instanceof BTRDException?$error->getMessage():'This disk could not be checked'];}
  }}finally{flock($gate,LOCK_UN);fclose($gate);}
 $result=btrdStoredInventory($ctx);if($failed){$result['issues']=array_merge($result['issues'],$failed);$result['complete']=false;}return$result;
}
/**
 * After an array start or an installation nothing is checked yet, and the page itself reads no disk when it opens. So the
 * plugin checks each filesystem once by itself, in a process that neither the array start nor a request waits for.
 */
function btrdFirstCheckStart(string $action): void {
 try{
  // At boot the plugin is installed before the array is started.
  if($action==='install'&&btrdArrayState([])!=='Started'){btrdFirstCheckExpect(null);return;}
  btrdFirstCheckExpect(60);btrdDetachedPhp(realpath(__DIR__.'/../scripts/btrd-protection.php'),['--first-check']);}
 catch(Throwable$error){btrdFirstCheckLog($error instanceof BTRDException?$error->errorCode:'FIRST_CHECK_FAILED');try{btrdFirstCheckExpect(0);}catch(Throwable){}}
}
const BTRD_FIRST_CHECK_FILE='/var/lib/btrfs.director/.first-check';
/** Announced before the services are ready, so that a page opened before the check has its lock waits too. 0 takes it back;
 * null waits for the array start: emhttp may call the array started long before its last event reaches the plugin. */
function btrdFirstCheckExpect(?int $seconds): void {
 btrdRuntimeOwner();if($seconds!==0){btrdWritePrivateText(BTRD_FIRST_CHECK_FILE,json_encode(['until'=>$seconds===null?'started':time()+$seconds,'id'=>bin2hex(random_bytes(6))],JSON_THROW_ON_ERROR));return;}
 if(is_file(BTRD_FIRST_CHECK_FILE)&&!is_link(BTRD_FIRST_CHECK_FILE))unlink(BTRD_FIRST_CHECK_FILE);
}
/** The process has no one to answer to: a disk that could not be read is told in the syslog. */
function btrdFirstCheckLog(string $text): void {if(function_exists('openlog')&&openlog('btrfs.director',LOG_PID,LOG_USER)){syslog(LOG_WARNING,'The first check of the disks: '.$text);closelog();}}
/** One filesystem at a time: a page may read its own in between, and a stop of the plugin ends the rest. */
function btrdFirstCheck(array $ctx): void {
 // One of an earlier start may still read its last disk; this one then does what that one left.
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.first-check');if(!flock($gate,LOCK_EX)){fclose($gate);btrdFail('BUSY','A check of the disks is running');}$announced=@file_get_contents(BTRD_FIRST_CHECK_FILE);
 try{foreach(btrdCheckGroups()as$group){if(btrdRuntimeStopped($ctx)||btrdStopRequested($ctx))return;$record=btrdCheckRead($ctx,$group);
  // An upgrade may have replaced the helper between two reads of one disk: what an earlier check left half done is read again.
  $partly=($record['filesystem']??null)!==null;if($partly&&!isset($record['diagnostics']['reason']))continue;
  foreach(btrdRefresh($ctx,[$group['path']],$partly?null:PHP_INT_MAX)['issues']as$issue)if(($issue['mountpoint']??null)===$group['path'])btrdFirstCheckLog($group['path'].' '.($issue['code']??'CHECK_FAILED'));
  // Nobody asked for this check: a disk that fails stays unchecked and does not make the other disks view only.
  [$one]=btrdCheckGate($ctx);try{$path=btrdCheckPath($ctx,$group['path']);if(is_file($path)&&(btrdCheckRead($ctx,$group)['filesystem']??null)===null)unlink($path);}finally{flock($one,LOCK_UN);fclose($one);}}}
 // A newer start has announced its own check.
 finally{if($announced!==false&&@file_get_contents(BTRD_FIRST_CHECK_FILE)===$announced)btrdFirstCheckExpect(0);flock($gate,LOCK_UN);fclose($gate);}
}
/** True while the first check runs, or will: the disks are mounted some time before the array start is over. */
function btrdFirstCheckPending(array $ctx): bool {
 $array=btrdArrayState($ctx);if($array==='Starting')return true;
 // A process that died leaves its announcement; that one ends by time, also when the clock was set back.
 $until=json_decode((string)@file_get_contents(BTRD_FIRST_CHECK_FILE),true)['until']??null;if($until==='started'&&$array==='Started')return true;$left=is_int($until)?$until-time():0;if($left>0&&$left<=300)return true;
 $path=btrdRunDirectory($ctx,'locks').'/.first-check';if(!is_file($path))return false;$gate=btrdOpenPrivate($path);$free=flock($gate,LOCK_SH|LOCK_NB);if($free)flock($gate,LOCK_UN);fclose($gate);return!$free;
}
/** Check only what a job touched, before its final state is written. A check that fails leaves the last good list, marked old. */
function btrdCheckAfterJob(array $ctx,array $job): void {
 $wanted=[];foreach(array_merge($job['scope']['objects']??[],$job['scope']['targets']??[])as$ref)if(is_string($ref['fsid']??null))$wanted[$ref['fsid']]=true;if(!$wanted)return;
 [$gate]=btrdCheckGate($ctx);
 try{foreach(btrdCheckGroups()as$group){$fsid=btrdCheckRead($ctx,$group)['filesystem']['fsid']??btrdMountFsid($ctx,$group);if($fsid===null||!isset($wanted[$fsid]))continue;
  try{btrdCheckStore($ctx,$group);}catch(Throwable$error){btrdCheckStale($ctx,$group,$error instanceof BTRDException?$error->errorCode:'CHECK_FAILED',$error instanceof BTRDException?$error->getMessage():'This disk could not be checked');}
 }}finally{flock($gate,LOCK_UN);fclose($gate);}
}

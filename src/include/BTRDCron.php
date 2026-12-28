<?php
declare(strict_types=1);
function btrdCronLines(string $text): array {return array_values(array_filter(array_map('trim',explode("\n",$text)),static fn($line)=>$line!==''&&!str_starts_with($line,'#')));}
function btrdCronCompatible(string $current,array $sources): array {
 $known=[];foreach($sources as$text)foreach(btrdCronLines($text)as$line)$known[$line]=true;foreach(btrdCronLines($current)as$line)if(!isset($known[$line]))btrdFail('CRON_EXTERNAL_UNREGISTERED','Current cron has an unregistered command; publication would overwrite it');return btrdOutcome(true,'CRON_COMPATIBLE');
}
function btrdCronText(): string {return "# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n";}
function btrdWritePrivateText(string $path,string $text): void {
 btrdStateAncestors(dirname($path));$temp=dirname($path).'/.btrd-'.bin2hex(random_bytes(12));$fd=btrdOpenPrivate($temp);try{if(fwrite($fd,$text)!==strlen($text)||!fflush($fd)||!fsync($fd))btrdFail('STATE_UNAVAILABLE','Private text could not be synchronized');}finally{fclose($fd);}try{btrdStatePublish($temp,$path);btrdStateSyncDirectory(dirname($path));if(file_get_contents($path)!==$text)btrdFail('STATE_CORRUPT','Private text readback failed');}finally{if(is_file($temp))unlink($temp);}
}
/** The lines of $wanted that $have lacks, counting copies. */
function btrdCronMissing(array $wanted,array $have): array {
 $spare=array_count_values($have);$missing=[];foreach($wanted as$line)if(empty($spare[$line]))$missing[]=$line;else$spare[$line]--;return$missing;
}
/** What update_cron collects now, without our own source: another plugin may save its file at any moment. */
function btrdCronSources(array $ctx,string $file): array {
 $paths=$ctx['paths']['cron_sources']??null;if($paths===null){$paths=glob('/boot/config/plugins/dynamix/*.cron')?:[];foreach(glob('/var/log/plugins/*.plg')?:[]as$plugin)foreach(glob('/boot/config/plugins/'.basename($plugin,'.plg').'/*.cron')?:[]as$path)$paths[]=$path;}
 $sources=[];foreach(array_unique($paths)as$path)if($path!==$file){if(is_link($path)||!is_readable($path)||filesize($path)>1048576)btrdFail('CRON_UNAVAILABLE','Plugin cron source cannot be verified');$sources[]=file_get_contents($path);}return$sources;
}
/**
 * Commands of others after a rebuild: none is lost, and a new one comes from a saved plugin source. While Unraid boots the
 * table is still empty when plugins install, so the first rebuild brings in the saved lines of all the others.
 */
function btrdCronExternalKept(array $ctx,string $file,array $before,array $after): bool {
 if(btrdCronMissing($before,$after))return false;$new=btrdCronMissing($after,$before);if(!$new)return true;
 $known=array_merge([],...array_map('btrdCronLines',btrdCronSources($ctx,$file)));return!array_diff($new,$known);
}
/** The table before a failed change, with the saved lines of others it lacks: the rebuild may have added them just now, also when it failed. */
function btrdCronRestored(array $ctx,string $file,string $before): string {
 try{$known=array_merge([],...array_map('btrdCronLines',btrdCronSources($ctx,$file)));}catch(Throwable){return$before;}
 $added=btrdCronMissing($known,btrdCronLines($before));return$added?($before===''?'':rtrim($before,"\n")."\n").implode("\n",$added)."\n":$before;
}
function btrdCronPublish(array $ctx,array $definitions,bool $installing=false): array {
 btrdStateAvailable($ctx);$file=$ctx['paths']['cron_source']??'/boot/config/plugins/btrfs.director/worker.cron';$updater=$ctx['paths']['cron_updater']??'/usr/local/sbin/update_cron';$before=is_file($file)?file_get_contents($file):null;if($before==='')$before=null;// Emptied by a power cut.
 if(is_link($file)||is_link($updater)||!is_file($updater))btrdFail('CRON_UNAVAILABLE','Trusted Unraid cron updater is unavailable');$text=btrdCronText();if($before!==null&&$before!==$text)btrdFail('CRON_OWNERSHIP_UNKNOWN','Managed cron source was changed outside Director');
 $sources=array_merge([$before??''],btrdCronSources($ctx,$file));
 $run=static fn($argv,$input='')=>($ctx['process'])($argv,$input,['timeout'=>30,'max_output'=>4194304]);$live=$run(['/usr/bin/crontab','-c','/etc/cron.d','-l']);if(($live['exit']??1)!==0)btrdFail('CRON_UNAVAILABLE','Existing live cron could not be read');btrdCronCompatible($live['stdout'],$sources);btrdWritePrivateText($file,$text);
 try{
  $update=$run(['/bin/bash',$updater]);if(($update['exit']??1)!==0)btrdFail('CRON_UPDATE_FAILED','Unraid update_cron failed');$after=$run(['/usr/bin/crontab','-c','/etc/cron.d','-l']);
  $expected=btrdCronLines($text);$actual=btrdCronLines($after['stdout']??'');$external=static fn($lines)=>array_values(array_filter($lines,static fn($line)=>!in_array($line,$expected,true)));
  if(($after['exit']??1)!==0)btrdFail('CRON_READBACK_FAILED','Live cron could not be verified');
  // Unraid registers the PLG after its install script, so update_cron cannot
  // discover this source yet. Only the trusted install CLI can append our
  // exact launcher, after proving all external commands remain unchanged.
  $registration='/var/log/plugins/btrfs.director.plg';
  if($installing&&$file==='/boot/config/plugins/btrfs.director/worker.cron'&&!file_exists($registration)&&!is_link($registration)&&!array_intersect($expected,$actual)){
   if(!btrdCronExternalKept($ctx,$file,$external(btrdCronLines($live['stdout'])),$external($actual)))btrdFail('CRON_EXTERNAL_CHANGED','Unrelated cron commands changed');
   $publish=$run(['/usr/bin/crontab','-c','/etc/cron.d','-'],rtrim($after['stdout'],"\n")."\n".$text);if(($publish['exit']??1)!==0)btrdFail('CRON_UPDATE_FAILED','Owned install launcher could not be published');
   $after=$run(['/usr/bin/crontab','-c','/etc/cron.d','-l']);$actual=btrdCronLines($after['stdout']??'');if(($after['exit']??1)!==0)btrdFail('CRON_READBACK_FAILED','Live cron could not be verified');
  }
  foreach($expected as$line)if(count(array_keys($actual,$line,true))!==1)btrdFail('CRON_READBACK_FAILED','Owned launcher is missing or duplicated');
  if(!btrdCronExternalKept($ctx,$file,$external(btrdCronLines($live['stdout'])),$external($actual)))btrdFail('CRON_EXTERNAL_CHANGED','Unrelated cron commands changed');
 }catch(Throwable$e){if($before===null)unlink($file);else btrdWritePrivateText($file,$before);$rollback=$run(['/usr/bin/crontab','-c','/etc/cron.d','-'],btrdCronRestored($ctx,$file,$live['stdout']));if(($rollback['exit']??1)!==0)btrdFail('CRON_ROLLBACK_FAILED','Cron rollback requires inspection');throw$e;}
 return btrdOutcome(true,'CRON_PUBLISHED',['verified'=>true,'source'=>$file]);
}
/** The minute pass also keeps health and space current while Director's services run, without any definition. */
function btrdCronHealth(array $ctx): bool {return function_exists('btrdCheckGroups')&&!btrdStopRequested($ctx)&&btrdCheckGroups()!==[];}
function btrdCronNeeded(array $ctx): bool {return btrdCronDue($ctx)||btrdCronHealth($ctx);}
/** Something that does not run without the launcher. */
function btrdCronDue(array $ctx): bool {if(function_exists('btrdAlertPreferences')&&btrdAlertPreferences($ctx)['notifications_enabled'])return true;foreach(btrdStateList($ctx,'definitions')as$definition)if(($definition['enabled']??false)===true)return true;if(btrdPlanEnabled($ctx))return true;foreach(btrdStateList($ctx,'jobs')as$job)if(btrdDetachedActive($ctx,$job)||($job['state']??null)==='running'&&preg_grep('/^hook-(pre|post)-intent$/',array_column($job['stages']??[],'name'))||($job['state']==='queued'&&isset($job['waiting'])))return true;return false;}
/** The launcher exists only while a definition is enabled, notifications are on, a long job has a worker, a job with a started hook runs, a queued job waits or a Btrfs filesystem is mounted. Without $publish it is only ever taken away. */
function btrdCronSync(array $ctx,bool $installing=false,bool $publish=true): array {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.cron');if(!flock($gate,LOCK_EX)){fclose($gate);btrdFail('BUSY','Schedule publication is active');}
 try{$due=btrdCronDue($ctx);if(!$due&&!btrdCronHealth($ctx))return btrdCronRemove($ctx);if(!$publish)return btrdOutcome(true,'CRON_KEPT');
  // Only the health pass would miss it: a launcher that cannot be published then fails no start and no settings change.
  try{return btrdCronPublish($ctx,[],$installing);}catch(BTRDException$error){if($due||$error->errorCode==='CRON_ROLLBACK_FAILED')throw$error;error_log('BTRD_HEALTH_CRON_FAILED '.$error->errorCode);return btrdOutcome(false,$error->errorCode);}
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/**
 * The launcher for a job whose hook starts. Not after an array stop has taken it away; a file that the live crontab
 * does not have (a publish that was cut short) is published again.
 */
function btrdCronEnsure(array $ctx): void {
 if(btrdRuntimeStopped($ctx))return;
 if(is_file($ctx['paths']['cron_source']??'/boot/config/plugins/btrfs.director/worker.cron')){
  $live=($ctx['process'])(['/usr/bin/crontab','-c','/etc/cron.d','-l'],'',['timeout'=>30,'max_output'=>4194304]);
  if(($live['exit']??1)===0&&!array_diff(btrdCronLines(btrdCronText()),btrdCronLines($live['stdout']??'')))return;
 }
 btrdCronSync($ctx);
}
function btrdCronRemove(array $ctx): array {
 btrdStateAvailable($ctx);$file=$ctx['paths']['cron_source']??'/boot/config/plugins/btrfs.director/worker.cron';$updater=$ctx['paths']['cron_updater']??'/usr/local/sbin/update_cron';
 if(is_link($file))btrdFail('CRON_OWNERSHIP_UNKNOWN','Managed cron source is not a regular owned file');
 if(!file_exists($file))return btrdOutcome(true,'CRON_ABSENT',['verified'=>true]);
 $before=file_get_contents($file);if($before==='')$before=btrdCronText();// Emptied by a power cut.
 if($before!==btrdCronText())btrdFail('CRON_OWNERSHIP_UNKNOWN','Managed cron source was changed outside Director');if(is_link($updater)||!is_file($updater))btrdFail('CRON_UNAVAILABLE','Trusted Unraid cron updater is unavailable');
 $run=static fn($argv,$input='')=>($ctx['process'])($argv,$input,['timeout'=>30,'max_output'=>4194304]);$live=$run(['/usr/bin/crontab','-c','/etc/cron.d','-l']);if(($live['exit']??1)!==0)btrdFail('CRON_UNAVAILABLE','Existing live cron could not be read');$owned=btrdCronLines($before);$external=static fn($text)=>array_values(array_filter(btrdCronLines($text),static fn($line)=>!in_array($line,$owned,true)));
 if(!unlink($file))btrdFail('CRON_UNAVAILABLE','Owned cron source could not be removed');btrdStateSyncDirectory(dirname($file));
 try{$update=$run(['/bin/bash',$updater]);if(($update['exit']??1)!==0)btrdFail('CRON_UPDATE_FAILED','Unraid update_cron failed');$after=$run(['/usr/bin/crontab','-c','/etc/cron.d','-l']);if(($after['exit']??1)!==0||!btrdCronExternalKept($ctx,$file,$external($live['stdout']),$external($after['stdout'])))btrdFail('CRON_EXTERNAL_CHANGED','Unrelated cron commands changed');foreach(btrdCronLines($after['stdout'])as$line)if(in_array($line,$owned,true))btrdFail('CRON_READBACK_FAILED','Owned launcher is still present');}
 catch(Throwable $e){btrdWritePrivateText($file,$before);$rollback=$run(['/usr/bin/crontab','-c','/etc/cron.d','-'],btrdCronRestored($ctx,$file,$live['stdout']));if(($rollback['exit']??1)!==0)btrdFail('CRON_ROLLBACK_FAILED','Cron rollback requires inspection');throw$e;}
 return btrdOutcome(true,'CRON_REMOVED',['verified'=>true,'unrelated_preserved'=>true]);
}

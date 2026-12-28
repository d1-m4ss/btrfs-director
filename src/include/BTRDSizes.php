<?php
declare(strict_types=1);
/**
 * Sizes without quotas: the space of the files of one subvolume, read from its own b-tree (helper subvolume-size) while
 * the disks are awake by a run of its own, and kept per filesystem by subvolume UUID (state collection "sizes", key
 * "own"). The tree shows a subvolume with the writable ones inside it. Nothing waits for a count: it takes no lock of the
 * plugin, and a stop or what it would block ends it first (btrdSizeYield). "Show subvolume sizes" turns all of it off.
 */
const BTRD_SIZE_SECONDS=120;
const BTRD_SIZE_AGAIN=86400;
/** After a count that was ended or could not look at the subvolume. */
const BTRD_SIZE_RETRY=3600;
/** A run starts no count it could not give its 2 minutes before this is over. */
const BTRD_SIZE_RUN_SECONDS=600;
const BTRD_SIZE_AFTER_LIMIT=86400;
function btrdSizesEnabled(array $ctx): bool {return(btrdStateReadOptional($ctx,'preferences','sizes')['show_subvolume_sizes']??true)!==false;}
/** Held exclusively by the background run, one per server; shared by a count the user asked for. */
function btrdSizeGate(array $ctx) {return btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.size-count');}
function btrdSizeFlag(array $ctx): string {return btrdRunPath($ctx).'/locks/.size-yield';}
/** Ends the background run and waits for it; $all, for a stop, also waits for a count by hand. Never fails what the caller is about to do. */
function btrdSizeYield(array $ctx,bool $all=false): void {
 if(isset($ctx['size_yield'])){($ctx['size_yield'])($all);return;}
 $path=isset($ctx['paths']['run'])||isset($ctx['paths']['state'])?btrdRunPath($ctx).'/locks/.size-count':null;if($path===null||!is_file($path))return;
 try{$gate=btrdOpenPrivate($path);}catch(BTRDException){return;}
 $mode=($all?LOCK_EX:LOCK_SH)|LOCK_NB;
 if(!flock($gate,$mode)){@touch(btrdSizeFlag($ctx));$until=hrtime(true)+1e10;while(!flock($gate,$mode)&&hrtime(true)<$until)usleep(50000);@unlink(btrdSizeFlag($ctx));}
 flock($gate,LOCK_UN);fclose($gate);
}
/** Asked by the running count. A flag left by a caller that died counts for ten seconds only. */
function btrdSizeAbort(array $ctx): bool {
 if(btrdStopRequested($ctx))return true;$flag=btrdSizeFlag($ctx);clearstatcache(true,$flag);$at=@filemtime($flag);return$at!==false&&abs(time()-$at)<10;
}
/** The writable subvolumes whose files count: hidden ones too, not the snapshot folders and the plugin's own. */
function btrdSizeRows(array $filesystem): array {
 $rows=[];foreach($filesystem['subvolumes']??[]as$row){$name=(string)$row['name'];
  if(($row['ro']??true)!==false||!isset($row['ref']['uuid']))continue;
  if(preg_match('~(^|/)\.snapshots$|(^|/)\.btrd-(restore|create)-|(^|/)btrd_[0-9a-f]{32}$~D',$name)||preg_match('~(^|/)\.btrfs-director(/|$)~D',$name)&&!preg_match('~(^|/)\.btrfs-director/receives/manual/.~',$name))continue;
  $rows[]=$row;}
 return$rows;
}
/** When each filesystem was last read for the user, in RAM. */
function btrdSizeMarks(array $ctx): array {$path=btrdRunPath($ctx).'/locks/.size-refreshed';$marks=is_file($path)?json_decode((string)file_get_contents($path),true):null;return is_array($marks)?$marks:[];}
/** A check the user asked for: what changed on the disks it read, since $since, is counted now and not after the day. */
function btrdSizeRefreshed(array $ctx,?array $mountpoints,int $since): void {
 try{if(!btrdSizesEnabled($ctx)||!is_dir(btrdRunPath($ctx)))return;$marks=btrdSizeMarks($ctx);
  foreach(btrdCheckGroups()as$group){if($mountpoints!==null&&!array_intersect($mountpoints,$group['aliases']))continue;
   $record=btrdCheckRead($ctx,$group);$fsid=$record['filesystem']['fsid']??null;
   if($fsid!==null&&!isset($record['stale'])&&($record['checked_at']??0)>=$since)$marks[$fsid]=$record['checked_at'];}
  btrdWritePrivateText(btrdRunDirectory($ctx,'locks').'/.size-refreshed',json_encode($marks,JSON_THROW_ON_ERROR));btrdSizeStart($ctx);}
 catch(Throwable$error){error_log('BTRD_SIZE_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));}
}
/** The switch was turned off: the running count ends and what was stored goes. */
function btrdSizeDrop(array $ctx): void {
 btrdSizeYield($ctx);
 // So that turning it on again counts at once.
 $tried=btrdRunPath($ctx).'/locks/.size-tried';if(is_file($tried))unlink($tried);
 foreach(btrdStateList($ctx,'sizes')as$record)btrdStateDelete($ctx,'sizes',$record['id'],$record['revision']);
}
/** Before when each subvolume is not tried again and when that count began, in RAM: also for what was not or could not be saved. */
function btrdSizeTried(array $ctx,?array $add=null): array {
 $path=btrdRunDirectory($ctx,'locks').'/.size-tried';$tried=is_file($path)?(json_decode((string)file_get_contents($path),true)?:[]):[];
 if($add!==null){$tried=$add+$tried;btrdWritePrivateText($path,json_encode($tried,JSON_THROW_ON_ERROR));}
 return$tried;
}
/**
 * The next subvolume to count: never counted first, then the longest ago. Only the mount table, sysfs, the last check in
 * RAM and the state are read, never a disk. Quota figures, where the check has them, stand instead of a count. $pending
 * holds what the present run has found and not yet stored. A Refresh lifts the day only for a count begun before it.
 */
function btrdSizeNext(array $ctx,array $pending=[]): ?array {
 $now=($ctx['clock'])();$tried=btrdSizeTried($ctx);$best=null;$marks=btrdSizeMarks($ctx);
 foreach(btrdCheckGroups()as$group){
  $record=btrdCheckRead($ctx,$group);$filesystem=$record['filesystem']??null;
  if($filesystem===null||isset($record['stale'])||($filesystem['complete']??false)!==true||btrdMayBeAsleep($ctx,[['fsid'=>$filesystem['fsid']]]))continue;
  $items=btrdStateReadOptional($ctx,'sizes',$filesystem['fsid'])['own']??[];$refreshed=$marks[$filesystem['fsid']]??0;
  foreach($pending[$filesystem['fsid']]['entries']??[]as$uuid=>$found)$items[$uuid]=$found($items[$uuid]??null);
  $quota=array_column($record['quota']['groups']??[],'id','id');
  foreach(btrdSizeRows($filesystem)as$row){
   $uuid=$row['ref']['uuid'];if(isset($quota['0/'.$row['ref']['subvol_id']]))continue;
   [$after,$began]=$tried[$uuid]??[0,0];if($began>=$refreshed&&$after>$now&&$after-$now<=BTRD_SIZE_AFTER_LIMIT)continue;
   $entry=$items[$uuid]??null;$generation=(string)($row['generation']??0);$at=max($entry['failed']['at']??0,$entry['counted_at']??0);
   if($at>0){
    $failed=isset($entry['failed']);if(!$failed&&($entry['generation']??null)===$generation)continue;
    if(abs($now-$at)<($failed?BTRD_SIZE_AFTER_LIMIT:BTRD_SIZE_AGAIN)&&($failed||$at>=$refreshed))continue;
   }
   if($best===null||$at<$best['at'])$best=['at'=>$at,'filesystem'=>$filesystem,'row'=>$row,'generation'=>$generation];
  }
 }
 return$best;
}
/** One write for what was counted. Entries of subvolumes that are gone go with it. */
function btrdSizeStore(array $ctx,array $filesystem,array $entries): void {
 $present=[];foreach($filesystem['subvolumes']as$row)$present[$row['ref']['uuid']??'']=true;
 for($try=0;;$try++){
  $old=btrdStateReadOptional($ctx,'sizes',$filesystem['fsid']);$items=array_intersect_key($old['own']??[],$present);foreach($entries as$uuid=>$entry)$items[$uuid]=$entry($items[$uuid]??null);
  try{btrdStateCas($ctx,'sizes',$filesystem['fsid'],$old['revision']??0,['schema'=>1,'own'=>$items]);return;}
  catch(BTRDException$error){if($error->errorCode!=='STATE_CONFLICT'||$try>=2)throw$error;}
 }
}
/**
 * Counts one subvolume. Returns what to store for it, null to store nothing, or false when it was ended: then the run ends.
 */
function btrdSizeCount(array $ctx,array $next): Closure|false|null {
 ['filesystem'=>$filesystem,'row'=>$row,'generation'=>$generation]=$next;$uuid=$row['ref']['uuid'];
 $run=['request_scoped'=>false,'execution_deadline'=>($ctx['clock'])()+BTRD_SIZE_SECONDS,'process_abort'=>static fn():bool=>btrdSizeAbort($ctx)]+$ctx;$run['execution_limits']['subvolume-size']=BTRD_SIZE_SECONDS;
 $failed=null;$bytes=null;$later=BTRD_SIZE_AGAIN;$ended=false;$began=($ctx['clock'])();
 try{$bytes=btrdExecConfined($run,'subvolume-size',['expected_scope'=>['roots'=>[btrdObjectRoot(['filesystem'=>$filesystem,'ref'=>$row['ref']])]],'payload'=>['alias'=>'source/0','timeout_seconds'=>BTRD_SIZE_SECONDS]])['data']['bytes']??null;
  if(!is_string($bytes)||!preg_match('/^[0-9]{1,20}$/D',$bytes)){$bytes=null;$later=BTRD_SIZE_RETRY;}}
 catch(BTRDException$error){
  if($error->errorCode==='PROCESS_LIMIT'){$failed=['reason'=>'The count did not finish in 2 minutes.','limit'=>true];$later=BTRD_SIZE_AFTER_LIMIT;}
  else{$later=BTRD_SIZE_RETRY;$ended=$error->errorCode==='PROCESS_ABORTED';if(!$ended)error_log('BTRD_SIZE_SKIPPED '.$error->errorCode);}
 }
 // An array stop ends the helper in other ways too; only a finished number is a result then.
 if($bytes===null&&btrdStopRequested($ctx))return false;
 $now=($ctx['clock'])();btrdSizeTried($ctx,[$uuid=>[$now+$later,$began]]);
 if($ended)return false;
 // Dated by its start: what changed under the count is not in it for sure.
 if($bytes!==null){$entry=['generation'=>$generation,'counted_at'=>$began,'bytes'=>$bytes];return static fn(): array=>$entry;}
 return$failed===null?null:static fn(?array $old): array=>array_diff_key($old??[],['failed'=>1])+['failed'=>['at'=>$now]+$failed];
}
/** No count while the plugin stops or a job waits or runs. */
function btrdSizeWaits(array $ctx): bool {
 if(btrdStopRequested($ctx)||btrdRuntimeStopped($ctx)||!btrdSizesEnabled($ctx))return true;
 foreach(btrdStateList($ctx,'jobs')as$job)if(in_array($job['state'],['queued','running'],true))return true;
 return false;
}
/**
 * The background run: everything that is due, one after another and below everything else, so a disk can sleep afterwards.
 * The flash is written once, at the end, also when the run was ended.
 */
function btrdSizeRun(array $ctx): void {
 try{
  if(btrdSizeWaits($ctx))return;
  $gate=btrdSizeGate($ctx);if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);return;}
  $results=[];
  try{
   if(function_exists('proc_nice'))@proc_nice(19);
   $until=($ctx['clock'])()+BTRD_SIZE_RUN_SECONDS;
   while(($ctx['clock'])()+BTRD_SIZE_SECONDS<=$until&&!btrdSizeAbort($ctx)&&!btrdSizeWaits($ctx)){
    $next=btrdSizeNext($ctx,$results);if($next===null)break;
    $entry=btrdSizeCount($ctx,$next);if($entry===false)break;
    if($entry===null)continue;
    $fsid=$next['filesystem']['fsid'];$results[$fsid]['filesystem']=$next['filesystem'];$results[$fsid]['entries'][$next['row']['ref']['uuid']]=$entry;
   }
  }finally{
   try{if(btrdSizesEnabled($ctx))foreach($results as$result)btrdSizeStore($ctx,$result['filesystem'],$result['entries']);}finally{flock($gate,LOCK_UN);fclose($gate);}
  }
 }catch(Throwable$error){error_log('BTRD_SIZE_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));}
}
/**
 * The end of a minute pass: a count takes minutes and dcron starts no second pass beside a running one, so the run is a
 * process of its own. It is started only when something is due and none runs.
 */
function btrdSizeStart(array $ctx): bool {
 try{
  if(btrdSizeWaits($ctx))return false;
  $gate=btrdSizeGate($ctx);$free=flock($gate,LOCK_EX|LOCK_NB);if($free)flock($gate,LOCK_UN);fclose($gate);
  if(!$free||btrdSizeNext($ctx)===null)return false;
  if(isset($ctx['size_start']))($ctx['size_start'])();else btrdDetachedPhp(realpath(__DIR__.'/../scripts/btrd-protection.php'),['--sizes']);
  return true;
 }catch(Throwable$error){error_log('BTRD_SIZE_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));return false;}
}
/** What the pages get with the last check: the stored sizes summed over what is inside, without a read of a disk. */
function btrdSizeView(array $ctx,array $result): array {
 if(!btrdSizesEnabled($ctx)){foreach($result['filesystems']as&$fs)$fs['sizes_off']=true;unset($fs);return$result;}
 $ids=[];foreach($result['filesystems']as$fs)if(($fs['checked']??false)===true)$ids[]=$fs['fsid'];if(!$ids)return$result;
 try{$records=btrdStateReadMany($ctx,'sizes',$ids,$errors);}catch(BTRDException){return$result;}
 foreach($result['filesystems']as&$fs){
  $own=$records[$fs['fsid']??'']['own']??[];if(!$own)continue;
  $at=[];foreach(btrdSizeRows($fs)as$row)$at[(string)$row['name']]=$row['ref']['uuid'];
  // Float: exact up to 8 PiB, also where an integer has 32 bits.
  $sum=[];$missing=[];$oldest=[];$failedInside=[];
  foreach($at as$name=>$uuid){$bytes=$own[$uuid]['bytes']??null;$parts=explode('/',(string)$name);
   while($parts){$above=$at[implode('/',$parts)]??null;array_pop($parts);if($above===null)continue;if($above!==$uuid&&isset($own[$uuid]['failed']))$failedInside[$above]=true;
    if($bytes===null){$missing[$above]=true;continue;}$sum[$above]=($sum[$above]??0.0)+(float)$bytes;$oldest[$above]=min($oldest[$above]??PHP_INT_MAX,$own[$uuid]['counted_at']);}}
  foreach($at as$uuid){$entry=$own[$uuid]??null;if($entry===null)continue;$shown=array_intersect_key($entry,['counted_at'=>1,'failed'=>1]);
   if(isset($entry['bytes']))$shown=['total'=>number_format($sum[$uuid],0,'.',''),'partial'=>isset($missing[$uuid]),'counted_at'=>$oldest[$uuid]]+$shown;
   if(isset($failedInside[$uuid]))$shown['nested_failed']=true;
   $fs['sizes'][$uuid]=$shown;}
 }unset($fs);
 return$result;
}

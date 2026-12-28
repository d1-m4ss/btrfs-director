<?php
declare(strict_types=1);
/** These collections are forgotten by a reboot on purpose; they never wear the flash. */
const BTRD_RUN_COLLECTIONS=['checks','locks','reviews','downloads','secrets','artifacts','retention_previews'];
/** Kept once only: the audit log is large, is written often and nothing depends on it. */
const BTRD_SINGLE_COLLECTIONS=['audit'];
function btrdStatePath(array $ctx,string $collection,string $id): string {
 btrdStateAvailable($ctx);if(!preg_match('/^[a-z][a-z0-9_-]{0,47}$/D',$collection)||!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$id))btrdFail('INVALID_INPUT','Invalid state key');return btrdStateRootOf($ctx,$collection).'/'.$collection.'/'.$id.'.json';
}
function btrdRunPath(array $ctx): string {return$ctx['paths']['run']??$ctx['paths']['state'];}
function btrdStateRootOf(array $ctx,string $collection): string {return in_array($collection,BTRD_RUN_COLLECTIONS,true)?btrdRunPath($ctx):$ctx['paths']['state'];}
function btrdSubdirectory(string $root,string $name): string {
 $path=$root.'/'.$name;clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path)){if(!@mkdir($path,0700)){clearstatcache(true,$path);if(!is_dir($path))btrdFail('STATE_UNAVAILABLE','Cannot create private collection');}btrdStateSyncDirectory($root);}btrdPrivateDirectory($path);return$path;
}
/** Gates, locks and other files that only coordinate running processes. */
function btrdRunDirectory(array $ctx,string $name): string {btrdStateAvailable($ctx);return btrdSubdirectory(btrdRunPath($ctx),$name);}
function btrdPrivateFile(string $path): void {
 clearstatcache(true,$path);$stat=@lstat($path);if($stat===false||($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0777)!==0600||$stat['nlink']!==1)btrdFail('STATE_UNAVAILABLE','Unsafe private file');
}
/** Open only root-private regular single-link files in a protected directory. */
function btrdOpenPrivate(string $path) {
 $created=false;$oldMask=umask(0077);try{if(file_exists($path)||is_link($path)){btrdPrivateFile($path);$fd=@fopen($path,'r+b');}else{$fd=@fopen($path,'x+b');$created=$fd!==false;}}finally{umask($oldMask);}
 if($created&&!chmod($path,0600)){fclose($fd);btrdFail('STATE_UNAVAILABLE','Private file mode unavailable');}
 if($fd===false)btrdFail('STATE_UNAVAILABLE','Private file open failed');clearstatcache(true,$path);$link=@lstat($path);$opened=fstat($fd);
 if($link===false||$opened===false||$link['dev']!==$opened['dev']||$link['ino']!==$opened['ino']||($opened['mode']&0170000)!==0100000||$opened['uid']!==0||($opened['mode']&0777)!==0600||$opened['nlink']!==1){fclose($fd);btrdFail('STATE_UNAVAILABLE','Private file identity changed');}return$fd;
}
/** Read one existing record; the caller proves state availability around it. */
function btrdStateDecode(string $path,string $id): array {
 btrdPrivateFile($path);
 $raw=file_get_contents($path);if($raw===false||strlen($raw)>4194304)btrdFail('STATE_CORRUPT','Unreadable or oversized state record');
 try{$envelope=json_decode($raw,true,128,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('STATE_CORRUPT','Corrupt state retained for recovery');}
 if(!is_array($envelope)||array_diff(array_keys($envelope),['schema','id','revision','data'])||($envelope['schema']??null)!==1||($envelope['id']??null)!==$id||!is_int($envelope['revision']??null)||$envelope['revision']<1||!is_array($envelope['data']??null)||($envelope['data']['schema']??null)!==1)btrdFail('STATE_CORRUPT','Unsupported or incomplete state envelope');
 return array_merge($envelope['data'],['id'=>$id,'revision'=>$envelope['revision']]);
}
function btrdStateRead(array $ctx,string $collection,string $id): array {
 $path=btrdStatePath($ctx,$collection,$id);if(!file_exists($path)&&!is_link($path))btrdFail('STATE_NOT_FOUND','State record does not exist');btrdPrivateDirectory(dirname($path));$record=btrdStateDecode($path,$id);btrdStateAvailable($ctx);return$record;
}
/**
 * Batch read with one availability proof before and after: the proof starts a native
 * process, so it must not be repeated per record. A missing record is null; with
 * $errors, a damaged record is reported there instead of being read as missing.
 */
function btrdStateReadMany(array $ctx,string $collection,array $ids,?array &$errors=null): array {
 $strict=func_num_args()<4;$errors=[];$records=[];if(!$ids)return$records;$directory=dirname(btrdStatePath($ctx,$collection,'probe'));if(file_exists($directory)||is_link($directory))btrdPrivateDirectory($directory);
 foreach($ids as$id){if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$id))btrdFail('INVALID_INPUT','Invalid state key');$path=$directory.'/'.$id.'.json';clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path)){$records[$id]=null;continue;}try{$records[$id]=btrdStateDecode($path,$id);}catch(BTRDException$error){if($strict)throw$error;$errors[$id]=$error->errorCode;}}
 btrdStateAvailable($ctx);return$records;
}
function btrdStateDirectory(array $ctx,string $collection): string {
 btrdStatePath($ctx,$collection,'probe');return btrdSubdirectory(btrdStateRootOf($ctx,$collection),$collection);
}
function btrdStateSyncDirectory(string $path): void {
 $fd=@fopen($path,'r');if($fd===false)btrdFail('STATE_UNAVAILABLE','Directory sync unavailable');try{if(!fsync($fd))btrdFail('STATE_UNAVAILABLE','Directory sync failed');}finally{fclose($fd);}
}
function btrdStateReadOptional(array $ctx,string $collection,string $id): ?array {try{return btrdStateRead($ctx,$collection,$id);}catch(BTRDException $e){if($e->errorCode==='STATE_NOT_FOUND')return null;throw$e;}}
function btrdStateWrite(array $ctx,string $collection,string $id,array $record): array {return btrdStatePut($ctx,$collection,$id,null,$record);}
function btrdStateCas(array $ctx,string $collection,string $id,int $revision,array $record): array {if($revision<0)btrdFail('INVALID_INPUT','Negative state revision');return btrdStatePut($ctx,$collection,$id,$revision,$record);}
function btrdStatePut(array $ctx,string $collection,string $id,?int $expected,array $record): array {
 if(($record['schema']??null)!==1)btrdFail('STATE_SCHEMA','Only schema 1 is supported');$path=btrdStatePath($ctx,$collection,$id);$directory=btrdStateDirectory($ctx,$collection);
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,$collection).'/.gate');
 try{if(!flock($gate,LOCK_EX))btrdFail('STATE_UNAVAILABLE','State gate failed');if(!in_array($collection,BTRD_RUN_COLLECTIONS,true))btrdStateCaseCheck($directory,$id);$old=btrdStateReadOptional($ctx,$collection,$id);$revision=$old['revision']??0;if($expected!==null&&$expected!==$revision)btrdFail('STATE_CONFLICT','Stale state revision');$revision++;
  unset($record['id'],$record['revision']);$raw=btrdCanonical(['schema'=>1,'id'=>$id,'revision'=>$revision,'data'=>$record]);if(strlen($raw)>4194304)btrdFail('INVALID_INPUT','State record too large');
  $temp=btrdStateTemp($directory,$raw);
  btrdStateAvailable($ctx);btrdStateCopy($collection,$directory,$id,$raw);btrdStatePublish($temp,$path);btrdStateSyncDirectory($directory);$read=btrdStateRead($ctx,$collection,$id);if(btrdCanonical($read)!==btrdCanonical(array_merge($record,['id'=>$id,'revision'=>$revision])))btrdFail('STATE_CORRUPT','State readback mismatch');return$read;
 }finally{flock($gate,LOCK_UN);fclose($gate);if(isset($temp)&&is_file($temp))unlink($temp);}
}
function btrdStateDelete(array $ctx,string $collection,string $id,int $expected): void {
 $path=btrdStatePath($ctx,$collection,$id);$directory=btrdStateDirectory($ctx,$collection);$gate=btrdOpenPrivate(btrdRunDirectory($ctx,$collection).'/.gate');
 try{if(!flock($gate,LOCK_EX))btrdFail('STATE_UNAVAILABLE','State gate failed');$old=btrdStateReadOptional($ctx,$collection,$id);if($old===null)btrdFail('STATE_NOT_FOUND','State record does not exist');if($old['revision']!==$expected)btrdFail('STATE_CONFLICT','Stale state revision');btrdPrivateFile($path);btrdStateForget($directory,$id);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','State delete failed');btrdStateSyncDirectory($directory);if(file_exists($path)||is_link($path))btrdFail('STATE_CORRUPT','State delete readback mismatch');}finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** The flash is case-insensitive: two IDs that differ only by case would be one file. */
function btrdStateCaseCheck(string $directory,string $id): void {
 foreach(scandir($directory)as$name)if($name!==$id.'.json'&&strcasecmp($name,$id.'.json')===0)btrdFail('INVALID_INPUT','This ID differs only by case from an existing one');
}
/** A synced private copy beside the record, ready to be renamed over it. */
function btrdStateTemp(string $directory,string $raw): string {
 $temp=$directory.'/.write-'.bin2hex(random_bytes(16));$fd=btrdOpenPrivate($temp);
 try{$offset=0;while($offset<strlen($raw)){$written=fwrite($fd,substr($raw,$offset));if($written===false||$written===0)btrdFail('STATE_UNAVAILABLE','State write failed');$offset+=$written;}if(!fflush($fd)||!fsync($fd))btrdFail('STATE_UNAVAILABLE','State sync failed');}catch(Throwable$error){unlink($temp);throw$error;}finally{fclose($fd);}return$temp;
}
/**
 * Give a synced file its final name. On the vfat flash a rename leaves the size and the place of the file in memory and
 * syncing the directory does not write them: after a power cut the name is an empty file. Syncing the file again does.
 */
function btrdStatePublish(string $temp,string $path): void {
 if(!rename($temp,$path))btrdFail('STATE_UNAVAILABLE','State publish failed');
 $fd=@fopen($path,'r+b');if($fd===false)btrdFail('STATE_UNAVAILABLE','State sync failed');try{if(!fsync($fd))btrdFail('STATE_UNAVAILABLE','State sync failed');}finally{fclose($fd);}
}
/**
 * The record a power cut during the rename may damage is first written beside it, in place: one of the two is always
 * whole. Only btrdStateRepair reads this copy.
 */
function btrdStateCopy(string $collection,string $directory,string $id,string $raw): void {
 if(in_array($collection,BTRD_RUN_COLLECTIONS,true)||in_array($collection,BTRD_SINGLE_COLLECTIONS,true))return;
 $path=$directory.'/'.$id.'.copy';$new=!file_exists($path);$fd=btrdOpenPrivate($path);
 try{if(!ftruncate($fd,0)||fwrite($fd,$raw)!==strlen($raw)||!fflush($fd)||!fsync($fd))btrdFail('STATE_UNAVAILABLE','State copy failed');}finally{fclose($fd);}
 if($new)btrdStateSyncDirectory($directory);
}
/** The copy goes before its record, so that nothing deleted is left behind or comes back. */
function btrdStateForget(string $directory,string $id): void {
 $path=$directory.'/'.$id.'.copy';clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path))return;btrdPrivateFile($path);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','State delete failed');btrdStateSyncDirectory($directory);
}
/**
 * At start, before anything is read: a record that a power cut damaged is taken from its copy. Without a whole copy it is
 * set aside under another name, never deleted, so that one lost record does not stop all the others.
 */
function btrdStateRepair(array $ctx): array {
 $done=['restored'=>[],'set_aside'=>[]];btrdStateAvailable($ctx);
 foreach(glob($ctx['paths']['state'].'/*',GLOB_ONLYDIR)?:[]as$directory){
  $collection=basename($directory);if(!preg_match('/^[a-z][a-z0-9_-]{0,47}$/D',$collection)||in_array($collection,BTRD_RUN_COLLECTIONS,true))continue;btrdPrivateDirectory($directory);
  $gate=btrdOpenPrivate(btrdRunDirectory($ctx,$collection).'/.gate');
  try{if(!flock($gate,LOCK_EX))btrdFail('STATE_UNAVAILABLE','State gate failed');$changed=false;
   foreach(scandir($directory)?:[]as$name){
    $path=$directory.'/'.$name;
    // Never published: a write that a power cut ended, or the copy of a record that was never made.
    if(preg_match('/^\.write-[a-f0-9]{32}$/D',$name)||preg_match('/^([A-Za-z0-9][A-Za-z0-9_-]{0,95})\.copy$/D',$name,$m)&&!file_exists($directory.'/'.$m[1].'.json')){btrdPrivateFile($path);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','State delete failed');$changed=true;continue;}
    if(!preg_match('/^([A-Za-z0-9][A-Za-z0-9_-]{0,95})\.json$/D',$name,$m))continue;$id=$m[1];
    try{btrdStateDecode($path,$id);continue;}catch(BTRDException$error){if($error->errorCode!=='STATE_CORRUPT')throw$error;}
    $copy=$directory.'/'.$id.'.copy';$whole=false;if(is_file($copy))try{btrdStateDecode($copy,$id);$whole=true;}catch(BTRDException$error){if($error->errorCode!=='STATE_CORRUPT')throw$error;}
    if($whole){$temp=btrdStateTemp($directory,(string)file_get_contents($copy));try{btrdStatePublish($temp,$path);}finally{if(is_file($temp))unlink($temp);}btrdStateDecode($path,$id);$done['restored'][]=$collection.'/'.$id;}
    elseif($collection==='retention_journal')continue;// Its own reconciliation marks the job before it sets the record aside.
    else{$aside=$path.'.damaged-'.($ctx['clock'])();if(file_exists($aside)||!rename($path,$aside))btrdFail('STATE_UNAVAILABLE','A damaged state record cannot be set aside');if(is_file($copy))rename($copy,$copy.substr($aside,strlen($path)));$done['set_aside'][]=$collection.'/'.$id;}
    $changed=true;
   }
   if($changed)btrdStateSyncDirectory($directory);
  }finally{flock($gate,LOCK_UN);fclose($gate);}
 }
 foreach(['restored'=>'state-record-restored','set_aside'=>'state-record-set-aside']as$kind=>$action)foreach(array_slice($done[$kind],0,20)as$record)btrdAudit($ctx,['action'=>$action,'record'=>$record]);
 return$done;
}
/** Batch compare-and-set with one availability proof before and after; a missing or newer record is left alone. */
function btrdStateUpdateMany(array $ctx,string $collection,array $records): void {
 if(!$records)return;$directory=btrdStateDirectory($ctx,$collection);$gate=btrdOpenPrivate(btrdRunDirectory($ctx,$collection).'/.gate');
 try{if(!flock($gate,LOCK_EX))btrdFail('STATE_UNAVAILABLE','State gate failed');$written=[];btrdStateAvailable($ctx);
  foreach($records as$id=>$record){$id=(string)$id;if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$id))btrdFail('INVALID_INPUT','Invalid state key');$path=$directory.'/'.$id.'.json';clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path))continue;$revision=$record['revision']??0;if(btrdStateDecode($path,$id)['revision']!==$revision)continue;++$revision;
   unset($record['id'],$record['revision']);$raw=btrdCanonical(['schema'=>1,'id'=>$id,'revision'=>$revision,'data'=>$record]);if(strlen($raw)>4194304)btrdFail('INVALID_INPUT','State record too large');$temp=btrdStateTemp($directory,$raw);try{btrdStateCopy($collection,$directory,$id,$raw);btrdStatePublish($temp,$path);}finally{if(is_file($temp))unlink($temp);}$written[$id]=array_merge($record,['id'=>$id,'revision'=>$revision]);}
  if($written){btrdStateSyncDirectory($directory);foreach($written as$id=>$expected)if(btrdCanonical(btrdStateDecode($directory.'/'.$id.'.json',(string)$id))!==btrdCanonical($expected))btrdFail('STATE_CORRUPT','State readback mismatch');}
  btrdStateAvailable($ctx);
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** Batch delete with one availability proof before and after; a missing or newer record is left alone. Returns the removed IDs. */
function btrdStateDeleteMany(array $ctx,string $collection,array $revisions): array {
 $removed=[];if(!$revisions)return$removed;$directory=btrdStateDirectory($ctx,$collection);$gate=btrdOpenPrivate(btrdRunDirectory($ctx,$collection).'/.gate');
 try{if(!flock($gate,LOCK_EX))btrdFail('STATE_UNAVAILABLE','State gate failed');
  foreach($revisions as$id=>$expected){$id=(string)$id;if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$id))btrdFail('INVALID_INPUT','Invalid state key');$path=$directory.'/'.$id.'.json';clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path))continue;if(btrdStateDecode($path,$id)['revision']!==$expected)continue;btrdStateForget($directory,$id);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','State delete failed');$removed[]=$id;}
  if($removed){btrdStateSyncDirectory($directory);foreach($removed as$id){clearstatcache(true,$directory.'/'.$id.'.json');if(file_exists($directory.'/'.$id.'.json'))btrdFail('STATE_CORRUPT','State delete readback mismatch');}}
  btrdStateAvailable($ctx);return$removed;
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
function btrdStateList(array $ctx,string $collection): array {
 $directory=dirname(btrdStatePath($ctx,$collection,'probe'));if(!file_exists($directory))return[];btrdPrivateDirectory($directory);$ids=[];foreach(glob($directory.'/*.json')as$path)$ids[]=basename($path,'.json');$rows=[];foreach($ids as$id){$rows[]=btrdStateDecode($directory.'/'.$id.'.json',$id);}btrdStateAvailable($ctx);return$rows;
}

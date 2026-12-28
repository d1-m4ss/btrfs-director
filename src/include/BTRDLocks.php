<?php
declare(strict_types=1);
/**
 * One lock order for everything: configuration gate, maintenance, transfer, filesystem, object. None is waited for.
 * $mode (btrdLockMode). null: transfer, filesystem and object locks to the end. 'snapshot': the same without the
 * transfer lock, so it runs beside a replication, restore or conversion. 'keep': also the maintenance lock, against
 * long maintenance. 'start' is a scrub, balance or defragment: the maintenance lock lasts to the end; the others cover
 * only the checks and the start. 'transfer' and 'convert': the transfer lock (and the maintenance lock) lasts to the
 * end; the filesystem and object locks end when the copy starts. The operation gets the closure that releases them.
 */
function btrdWithLocks(array $ctx,array $scope,callable $operation,?string $mode=null): array {
 static $active=false;if($active)btrdFail('LOCK_ORDER','Nested mutation locks are forbidden');$scope=btrdScope($scope);$directory=btrdRunDirectory($ctx,'locks');$handles=[];
 $open=static function(string $key)use($directory,&$handles):void{$path=$directory.'/'.hash('sha256',$key).'.lock';$fd=btrdOpenPrivate($path);if(!flock($fd,LOCK_EX|LOCK_NB)){fclose($fd);btrdFail('BUSY','Another operation owns the scope');}$handles[]=$fd;};
 try{$open('config');$filesystems=[];$objects=[];foreach(array_merge($scope['objects'],$scope['targets'])as$ref){$filesystems[$ref['fsid']]=true;$objects[$ref['fsid'].':'.($ref['uuid']??'filesystem')]=true;}$fsKeys=array_keys($filesystems);$objectKeys=array_keys($objects);sort($fsKeys,SORT_STRING);sort($objectKeys,SORT_STRING);
  // The short configuration gate is never held while acquiring long-lived locks.
  // Above 256 objects only the exclusive filesystem locks are held: one descriptor per object would exhaust the worker.
  $gate=array_pop($handles);flock($gate,LOCK_UN);fclose($gate);if(in_array($mode,['keep','convert','start'],true))foreach($fsKeys as$key)$open('maintenance:'.$key);$kept=count($handles);if($mode!=='snapshot')foreach($fsKeys as$key)$open('transfer:'.$key);if(in_array($mode,['keep','convert','transfer'],true))$kept=count($handles);foreach($fsKeys as$key)$open('fs:'.$key);if(count($objectKeys)<=256)foreach($objectKeys as$key)$open('object:'.$key);btrdStateAvailable($ctx);$active=true;
  $release=!in_array($mode,['start','convert','transfer'],true)?null:static function()use(&$handles,$kept):void{while(count($handles)>$kept){$fd=array_pop($handles);flock($fd,LOCK_UN);fclose($fd);}};
  return$operation($release);
 }finally{$active=false;foreach(array_reverse($handles)as$fd){flock($fd,LOCK_UN);fclose($fd);}}
}

/** A long job calls this right before the kernel operation or the copy: what may run beside it then starts. */
function btrdStartDone(array $ctx): void {if(isset($ctx['start_done']))($ctx['start_done'])();}

/** Only scrub cancellation may bypass the long mutation lock, with its own FS control lock. */
function btrdWithScrubControlLock(array $ctx,array $scope,callable $operation): array {
 $scope=btrdScope($scope);if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')btrdFail('FILESYSTEM_SCOPE_REQUIRED','Scrub control requires one exact filesystem');$ref=$scope['objects'][0];$fd=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/'.hash('sha256','scrub-control:'.$ref['fsid']).'.lock');if(!flock($fd,LOCK_EX|LOCK_NB)){fclose($fd);btrdFail('BUSY','Another scrub control owns this filesystem');}try{btrdStateAvailable($ctx);return$operation();}finally{flock($fd,LOCK_UN);fclose($fd);}
}
/** Inside a stop nothing waits long for a lock: the whole event has one deadline. */
function btrdLockWait(array $ctx,int $waitMs): int {return isset($ctx['execution_deadline'])?min($waitMs,3000):$waitMs;}
/** Balance pause/cancel bypass the long mutation lock via their own per-FS control lock; a short wait, then BUSY. */
function btrdWithBalanceControlLock(array $ctx,array $scope,callable $operation,int $waitMs=30000): array {
 $scope=btrdScope($scope);if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')btrdFail('FILESYSTEM_SCOPE_REQUIRED','Balance control requires one exact filesystem');$ref=$scope['objects'][0];$fd=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/'.hash('sha256','balance-control:'.$ref['fsid']).'.lock');$deadline=hrtime(true)+max(0,btrdLockWait($ctx,$waitMs))*1000000;while(!flock($fd,LOCK_EX|LOCK_NB)){if(hrtime(true)>=$deadline){fclose($fd);btrdFail('BUSY','Another balance control owns this filesystem');}usleep(100000);}try{btrdStateAvailable($ctx);return$operation();}finally{flock($fd,LOCK_UN);fclose($fd);}
}

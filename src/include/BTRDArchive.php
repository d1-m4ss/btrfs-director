<?php
declare(strict_types=1);
function btrdArchiveLimits(array $ctx): array {return $ctx['archive_limits']??['max_bytes'=>536870912,'total_bytes'=>1073741824,'reserve_bytes'=>268435456];}
function btrdArchiveEstimate(array $plan): int {
 $bytes=1048576;foreach(array_merge($plan['files'],$plan['directories'],$plan['links']??[])as$entry){$size=$entry['type']??'file';$value=$size==='directory'?0:($entry['size']??0);if(!is_int($value)||$value<0)btrdFail('ARCHIVE_LIMIT','Archive entry size is not valid');$amount=$value+1024+4*strlen(btrdPathTokenDecode($entry['path_token']??''));if($bytes>PHP_INT_MAX-$amount)return PHP_INT_MAX;$bytes+=$amount;}return $bytes;
}
function btrdArchiveBudgetForBytes(array $ctx,int $bytes): array {
 $limits=btrdArchiveLimits($ctx);if($bytes>$limits['max_bytes'])btrdFail('ARCHIVE_LIMIT','Archive exceeds the 512 MiB staging budget; use Download folder or select fewer files');
 $directory=btrdStateDirectory($ctx,'artifacts');$used=0;foreach(glob($directory.'/*')as$file){btrdPrivateFile($file);$used+=filesize($file);if($used>$limits['total_bytes'])btrdFail('ARCHIVE_STORAGE_FULL','Remove expired archive artifacts before creating another');}// The ZIP is held in RAM: a quarter of the memory available now stays free. A rootfs reports no size of its own.
 $memory=@file_get_contents($ctx['paths']['meminfo']??'/proc/meminfo');if($memory===false||preg_match('/^MemAvailable:\s+([0-9]+) kB$/m',$memory,$found)!==1||$bytes>(int)$found[1]*1024*3/4)btrdFail('ARCHIVE_STORAGE_FULL','Not enough free memory to prepare this archive; select fewer files');
 $free=disk_total_space($directory)>0?disk_free_space($directory):null;if($bytes>$limits['total_bytes']-$used||$free===false||($free!==null&&$free-$bytes<$limits['reserve_bytes']))btrdFail('ARCHIVE_STORAGE_FULL','Archive staging would consume the reserved memory');return['estimated_bytes'=>$bytes,'used_bytes'=>$used,'reserve_bytes'=>$limits['reserve_bytes']];
}
function btrdArchiveBudget(array $ctx,array $plan): array {return btrdArchiveBudgetForBytes($ctx,btrdArchiveEstimate($plan));}
function btrdArchiveCleanup(array $ctx,bool $ownSessionOnly=false): array {
 if($ownSessionOnly)btrdRequireMutationAuth($ctx);$now=($ctx['clock'])();$removed=[];$directory=btrdStateDirectory($ctx,'artifacts');$session=hash('sha256',$ctx['auth']['session_id']??'');foreach(btrdStateList($ctx,'artifact_records')as$row){if(($row['state']??'complete')==='removed')continue;if($ownSessionOnly){if(!hash_equals($row['session_hash']??'',$session))continue;}elseif(($row['expires']??PHP_INT_MAX)>$now)continue;
  $protected=false;foreach(btrdStateList($ctx,'jobs')as$job)if(in_array($job['state']??null,['running','recovery_required'],true))foreach($job['stages']??[]as$stage)if(($stage['evidence']['artifact_id']??null)===$row['id'])$protected=true;if($protected)continue;if(!preg_match('/^[a-f0-9]{48}$/D',$row['id']))btrdFail('STATE_CORRUPT','Invalid artifact storage identity');foreach(['zip','central']as$suffix){$path=$directory.'/'.$row['id'].'.'.$suffix;if(!file_exists($path)&&!is_link($path))continue;btrdPrivateFile($path);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','Archive cleanup failed');}$row['state']='removed';$row['removed']=$now;btrdStateCas($ctx,'artifact_records',$row['id'],$row['revision'],$row);$removed[]=$row['id'];
 }btrdStateSyncDirectory($directory);return['removed'=>$removed];
}
/** There is no cron for this: expired archives leave when jobs or downloads are next used. */
function btrdArchiveExpire(array $ctx): void {
 if(!glob(btrdRunPath($ctx).'/artifacts/*.zip'))return;$gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.archive');if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);return;}
 try{btrdArchiveCleanup($ctx);}catch(Throwable){error_log('ARCHIVE_EXPIRE_FAILED');}finally{flock($gate,LOCK_UN);fclose($gate);}
}
function btrdArchiveCleanupOwn(array $ctx): array {
 btrdRequireMutationAuth($ctx);$gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.archive');if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);btrdFail('BUSY','An archive is still being prepared');}try{return btrdArchiveCleanup($ctx,true);}finally{flock($gate,LOCK_UN);fclose($gate);}
}
function btrdArchiveEntries(array $ctx,array $root,string $token,int &$listings,int $maxListings): array {
 if(++$listings>$maxListings)btrdFail('ARCHIVE_LIMIT','Archive preview exceeds the bounded directory listing limit; select fewer paths');
 $parent=btrdPathTokenDecode($token);$reply=btrdExecConfined($ctx,'browse',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','path_token'=>$token]]);$data=$reply['data'];if(($data['complete']??false)!==true||!is_array($data['entries']??null))btrdFail('BROWSE_INCOMPLETE','Archive selection needs a complete directory listing');if($maxListings<100000&&count($data['entries'])>2000)btrdFail('ARCHIVE_LIMIT','Archive selection exceeds the bounded preview limit; select fewer paths');
 foreach($data['entries']as$entry){$path=btrdPathTokenDecode($entry['path_token']??'');$directory=dirname($path);if($directory==='.')$directory='';if($path===''||$directory!==$parent)btrdFail('NATIVE_PROTOCOL','Archive entry escaped its listed parent');}return$data['entries'];
}
/** Ported from ZFS Director zfsmValidateLinkTargetPath: relative only and stays inside the snapshot.
 * `..` after a name is refused: that name may itself be a link, so the text does not say where `..` leads. */
function btrdArchiveLinkSafe(string $path,string $target): bool {
 if($target===''||strlen($target)>4096||$target[0]==='/'||str_contains($target,"\0"))return false;$stack=explode('/',$path);array_pop($stack);$named=false;
 foreach(explode('/',$target)as$part){if($part===''||$part==='.')continue;if($part!=='..'){$stack[]=$part;$named=true;}elseif($named||array_pop($stack)===null)return false;}return true;
}
function btrdArchivePlan(array $ctx,array $selection,bool $boundedPreview=false): array {
 $maxEntries=$boundedPreview?2000:100000;$maxListings=$boundedPreview?128:100000;$listings=0;
 btrdReadAuth($ctx);btrdFields($selection,['ref','path_tokens'],['ref','path_tokens']);$ref=btrdObjectRef($selection['ref']);$tokens=$selection['path_tokens'];if(!is_array($tokens)||!array_is_list($tokens)||count($tokens)<1||count($tokens)>10000)btrdFail('ARCHIVE_LIMIT','Select a bounded list of paths');foreach($tokens as$token){if(!is_string($token))btrdFail('INVALID_PATH_TOKEN','Invalid archive path');btrdPathTokenDecode($token);}
 $current=btrdSnapshotCurrent($ctx,$ref);$root=btrdObjectRoot($current);$parents=[];$queue=[];foreach(array_unique($tokens)as$token){if($token===''){$queue[]=['path_token'=>'','type'=>'directory','boundary'=>false];continue;}$path=btrdPathTokenDecode($token);$parent=dirname($path);if($parent==='.')$parent='';$parentToken=btrdPathTokenEncode($parent);if(!isset($parents[$parentToken]))$parents[$parentToken]=btrdArchiveEntries($ctx,$root,$parentToken,$listings,$maxListings);$found=false;foreach($parents[$parentToken]as$entry)if(($entry['path_token']??null)===$token){$queue[]=$entry;$found=true;break;}if(!$found)btrdFail('IDENTITY_CHANGED','Selected archive entry disappeared');}
 $files=[];$directories=[];$links=[];$exclusions=[];$seen=[];$count=0;while($queue){$entry=array_pop($queue);$token=$entry['path_token'];if(isset($seen[$token]))continue;$seen[$token]=true;if(++$count>$maxEntries)btrdFail('ARCHIVE_LIMIT',$boundedPreview?'Archive selection exceeds the bounded preview limit; select fewer paths':'Archive tree exceeds the entry limit');$path=btrdPathTokenDecode($token);if(substr_count($path,'/')>128)btrdFail('ARCHIVE_LIMIT','Archive tree exceeds the depth limit');if(($entry['boundary']??false)===true){$exclusions[]=['path_token'=>$token,'code'=>'NESTED_SUBVOLUME'];continue;}
  if($entry['type']==='directory'){if($token!=='')$directories[]=$entry;foreach(btrdArchiveEntries($ctx,$root,$token,$listings,$maxListings)as$child)$queue[]=$child;}
  elseif($entry['type']==='file'){if(!isset($entry['ino'])||!is_string($entry['ino'])||!ctype_digit($entry['ino'])||!is_int($entry['size'])||$entry['size']<0)btrdFail('NATIVE_PROTOCOL','File inode and size proof required');$files[]=$entry;}
  elseif($entry['type']==='symlink'&&is_string($entry['link_token']??null)&&btrdArchiveLinkSafe($path,$target=(string)base64_decode(strtr($entry['link_token'],'-_','+/'),true))){$entry['target']=$entry['link_token'];$entry['size']=strlen($target);$links[]=$entry;}
  else btrdFail('ARCHIVE_UNSUPPORTED_ENTRY','Archive selection contains a special file, or a symbolic link that is absolute, leaves the snapshot, or has ".." after a folder name, so its text does not say where it leads: '.(preg_match('//u',$path)?$path:'non-UTF-8 name'));
 }
 usort($files,static fn($a,$b)=>strcmp($a['path_token'],$b['path_token']));usort($directories,static fn($a,$b)=>strcmp($a['path_token'],$b['path_token']));usort($links,static fn($a,$b)=>strcmp($a['path_token'],$b['path_token']));$plan=['ref'=>$ref,'root'=>$root,'files'=>$files,'directories'=>$directories,'links'=>$links,'exclusions'=>$exclusions];$plan['plan_hash']=hash('sha256',btrdCanonical($plan));return$plan;
}
function btrdZipStore(array $files): array {
 if(!array_is_list($files)||count($files)<1||count($files)>1000)btrdFail('ARCHIVE_LIMIT','Select between 1 and 1000 files');$body='';$central='';$names=[];
 foreach($files as$file){btrdFields($file,['name','base64'],['name','base64']);if(!is_string($file['name'])||$file['name']===''||strlen($file['name'])>4096)btrdFail('INVALID_INPUT','Invalid archive name');$name=$file['name'];btrdPathTokenDecode(btrdPathTokenEncode($name));if(str_contains($name,'\\')||str_ends_with($name,'/')||isset($names[$name]))btrdFail('INVALID_INPUT','Duplicate or unsupported archive name');$names[$name]=true;$bytes=base64_decode($file['base64'],true);if($bytes===false)btrdFail('INVALID_INPUT','Malformed file bytes');$size=strlen($bytes);if($size>8388608||strlen($body)+$size>33554432)btrdFail('ARCHIVE_LIMIT','Bounded archive limit exceeded');$crc=crc32($bytes);$offset=strlen($body);$flags=preg_match('//u',$name)===1?0x800:0;
  $body.=pack('VvvvvvVVVvv',0x04034b50,20,$flags,0,0,33,$crc,$size,$size,strlen($name),0).$name.$bytes;
  $central.=pack('VvvvvvvVVVvvvvvVV',0x02014b50,0x0314,20,$flags,0,0,33,$crc,$size,$size,strlen($name),0,0,0,0,0100600<<16,$offset).$name;
 }
 $zip=$body.$central.pack('VvvvvVVv',0x06054b50,0,0,count($files),count($files),strlen($central),strlen($body),0);return['base64'=>base64_encode($zip),'bytes'=>strlen($zip),'sha256'=>hash('sha256',$zip),'files'=>count($files)];
}
function btrdLe64(int $number): string {if($number<0)btrdFail('ARCHIVE_LIMIT','Negative ZIP64 size');return pack('V2',$number&0xffffffff,($number>>32)&0xffffffff);}
function btrdArchiveWrite($fd,string $bytes,int &$offset): void {
 $position=0;while($position<strlen($bytes)){$written=fwrite($fd,substr($bytes,$position));if($written===false||$written===0)btrdFail('STATE_UNAVAILABLE','Archive staging write failed');$position+=$written;$offset+=$written;}
}
function btrdZipStream(array $ctx,array $plan,string $id): array {
 $directory=btrdStateDirectory($ctx,'artifacts');$path=$directory.'/'.$id.'.zip';$centralPath=$directory.'/'.$id.'.central';$fd=btrdOpenPrivate($path);$central=btrdOpenPrivate($centralPath);$offset=0;$centralSize=0;$count=0;
 try{foreach(array_merge($plan['directories'],$plan['files'],$plan['links'])as$entry){$isDirectory=$entry['type']==='directory';$name=btrdPathTokenDecode($entry['path_token']).($isDirectory?'/':'');if(str_contains($name,'\\'))btrdFail('ARCHIVE_UNSUPPORTED_ENTRY','Archive path contains an unsupported separator');$size=$isDirectory?0:$entry['size'];$flags=(preg_match('//u',$name)===1?0x800:0)|($isDirectory?0:8);$start=$offset;$extra=pack('vv',1,16).btrdLe64($size).btrdLe64($size);btrdArchiveWrite($fd,pack('VvvvvvVVVvv',0x04034b50,45,$flags,0,0,33,0,0xffffffff,0xffffffff,strlen($name),strlen($extra)).$name.$extra,$offset);$crc=0;
   if($entry['type']==='symlink'){$target=(string)base64_decode(strtr($entry['target'],'-_','+/'),true);$crc=crc32($target);btrdArchiveWrite($fd,$target.pack('VV',0x08074b50,$crc).btrdLe64($size).btrdLe64($size),$offset);}
   elseif(!$isDirectory){$hash=hash_init('crc32b');$read=0;$stamp=null;do{$chunk=btrdReadChunk($ctx,$plan['root'],$entry['path_token'],$read,$entry['ino']);if($stamp===null)$stamp=[$chunk['mtime_ns'],$chunk['ctime_ns']];if($chunk['total_size']!==$size||[$chunk['mtime_ns'],$chunk['ctime_ns']]!==$stamp||(isset($entry['mtime'])&&$chunk['mtime']!==$entry['mtime']))btrdFail('IDENTITY_CHANGED','Selected file changed after archive preview');hash_update($hash,$chunk['raw']);btrdArchiveWrite($fd,$chunk['raw'],$offset);$read+=$chunk['bytes'];if($chunk['eof'])break;}while(true);if($read!==$size)btrdFail('READBACK_UNVERIFIED','Archive file size mismatch');$crc=hexdec(hash_final($hash));btrdArchiveWrite($fd,pack('VV',0x08074b50,$crc).btrdLe64($size).btrdLe64($size),$offset);}
   $extra=pack('vv',1,24).btrdLe64($size).btrdLe64($size).btrdLe64($start);$mode=$entry['mode']??($isDirectory?0040700:0100600);btrdArchiveWrite($central,pack('VvvvvvvVVVvvvvvVV',0x02014b50,0x032d,45,$flags,0,0,33,$crc,0xffffffff,0xffffffff,strlen($name),strlen($extra),0,0,0,($mode&0xffff)<<16,0xffffffff).$name.$extra,$centralSize);$count++;
  }
  $centralOffset=$offset;if(!fflush($central)||!fsync($central)||fseek($central,0)!==0)btrdFail('STATE_UNAVAILABLE','Archive index sync failed');while(!feof($central)){$bytes=fread($central,1048576);if($bytes===false)btrdFail('STATE_UNAVAILABLE','Archive index read failed');if($bytes==='')break;btrdArchiveWrite($fd,$bytes,$offset);}
  $zip64Offset=$offset;$end=pack('V',0x06064b50).btrdLe64(44).pack('vvVV',45,45,0,0).btrdLe64($count).btrdLe64($count).btrdLe64($centralSize).btrdLe64($centralOffset);$locator=pack('VV',0x07064b50,0).btrdLe64($zip64Offset).pack('V',1);$legacy=pack('VvvvvVVv',0x06054b50,0,0,min($count,65535),min($count,65535),min($centralSize,0xffffffff),min($centralOffset,0xffffffff),0);btrdArchiveWrite($fd,$end.$locator.$legacy,$offset);if(!fflush($fd)||!fsync($fd))btrdFail('STATE_UNAVAILABLE','Archive sync failed');
 }finally{fclose($central);fclose($fd);}
 btrdStateSyncDirectory($directory);btrdPrivateFile($path);$digest=hash_file('sha256',$path);if($digest===false||filesize($path)!==$offset)btrdFail('ARTIFACT_CHANGED','Archive independent readback failed');unlink($centralPath);btrdStateSyncDirectory($directory);return['sha256'=>$digest,'bytes'=>$offset,'files'=>count($plan['files']),'directories'=>count($plan['directories']),'exclusions'=>$plan['exclusions']];
}
function btrdArchive(array $ctx,array $selection): array {
 if(isset($selection['schema'],$selection['id'])){$job=btrdRunningOperation($ctx,$selection,['archive']);$payload=$job['payload'];$selection=['ref'=>$payload['ref'],'path_tokens'=>(is_array($payload['selection']??null)&&isset($payload['selection']['path_tokens'])?$payload['selection']['path_tokens']:($payload['selection']??$payload['path_tokens']??[]))];$sessionHash=str_starts_with($job['owner']??'','session:')?substr($job['owner'],8):null;if($sessionHash===null)btrdFail('AUTH_REQUIRED','Archive download requires a user session');}
 else{btrdRequireMutationAuth($ctx);$sessionHash=hash('sha256',$ctx['auth']['session_id']);}
 $ref=btrdObjectRef($selection['ref']??[]);$archiveGate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.archive');if(!flock($archiveGate,LOCK_EX|LOCK_NB)){fclose($archiveGate);btrdFail('BUSY','Another archive operation is active');}$id=bin2hex(random_bytes(24));btrdStateCas($ctx,'references',$id,0,['schema'=>1,'ref'=>$ref,'kind'=>'archive','state'=>'running','job_id'=>$ctx['active_job']??null]);
 try{btrdArchiveCleanup($ctx);$plan=btrdArchivePlan($ctx,$selection);if(isset($job['payload']['archive_plan_hash'])&&(!is_string($job['payload']['archive_plan_hash'])||!hash_equals($job['payload']['archive_plan_hash'],$plan['plan_hash'])))btrdFail('REVIEW_SCOPE_CHANGED','Archive selection changed after review');$budget=btrdArchiveBudget($ctx,$plan);$building=btrdStateCas($ctx,'artifact_records',$id,0,['schema'=>1,'state'=>'building','created'=>($ctx['clock'])(),'expires'=>($ctx['clock'])()+3600,'session_hash'=>$sessionHash,'ref'=>$ref,'budget'=>$budget]);if(isset($job)){btrdJobCheckpoint($ctx,$job['id'],'archive-staging',['artifact_id'=>$id,'verified'=>false]);btrdTransferStart($ctx,$job['id']);}$zip=btrdZipStream($ctx,$plan,$id);btrdStateCas($ctx,'artifact_records',$id,$building['revision'],['schema'=>1,'state'=>'complete','created'=>($ctx['clock'])(),'expires'=>($ctx['clock'])()+86400,'session_hash'=>$sessionHash,'sha256'=>$zip['sha256'],'bytes'=>$zip['bytes'],'ref'=>$ref]);$now=($ctx['clock'])();$token=bin2hex(random_bytes(24));btrdStateCas($ctx,'downloads',$token,0,['schema'=>1,'kind'=>'archive','artifact_id'=>$id,'sha256'=>$zip['sha256'],'created'=>$now,'expires'=>$now+600,'session_hash'=>$sessionHash,'consumed'=>false]);$row=btrdStateRead($ctx,'references',$id);$row['state']='released';btrdStateCas($ctx,'references',$id,$row['revision'],$row);return btrdOutcome(true,'ARCHIVE_VERIFIED',['verified'=>true,'artifact_id'=>$id,'token'=>$token,'expires'=>$now+600]+$zip);}
 catch(Throwable $error){$row=btrdStateRead($ctx,'references',$id);$row['state']='released';btrdStateCas($ctx,'references',$id,$row['revision'],$row);if(isset($building)){$record=btrdStateRead($ctx,'artifact_records',$id);$record['state']='failed';$record['error']=$error instanceof BTRDException?$error->errorCode:'ARCHIVE_FAILED';btrdStateCas($ctx,'artifact_records',$id,$record['revision'],$record);}throw$error;}finally{flock($archiveGate,LOCK_UN);fclose($archiveGate);}
}
/** A one-use grant for a streaming ZIP of selected snapshot paths; no RAM artifact is prepared. */
function btrdArchiveStreamCreate(array $ctx,array $selection): array {
 btrdReadAuth($ctx);$selection=btrdRestoreSelection($selection);$ref=btrdObjectRef($selection['ref']);btrdSnapshotCurrent($ctx,$ref);@set_time_limit(0);$plan=btrdArchivePlan($ctx,['ref'=>$ref,'path_tokens'=>$selection['path_tokens']]);
 $id=bin2hex(random_bytes(24));$now=($ctx['clock'])();btrdStateCas($ctx,'downloads',$id,0,['schema'=>1,'kind'=>'archive-stream','ref'=>$ref,'path_tokens'=>$selection['path_tokens'],'created'=>$now,'expires'=>$now+600,'session_hash'=>hash('sha256',$ctx['auth']['session_id']??''),'consumed'=>false]);
 return['token'=>$id,'expires'=>$now+600,'files'=>count($plan['files']),'directories'=>count($plan['directories']),'links'=>count($plan['links']),'excluded'=>count($plan['exclusions'])];
}
/** The exact length of what btrdZipStreamChunks writes: nothing is compressed and every ZIP64 field has a fixed width. */
function btrdZipStreamSize(array $plan): int {
 $bytes=98;// the three end records
 foreach(array_merge($plan['directories'],$plan['files'],$plan['links'])as$entry){$isDirectory=($entry['type']??'file')==='directory';$size=$isDirectory?0:$entry['size'];if(!is_int($size)||$size<0)btrdFail('ARCHIVE_LIMIT','Archive entry size is not valid');
  // Local header 50 and central record 74 with their ZIP64 extras, the name in both; a file or link adds its data and a 24 byte descriptor.
  $bytes+=124+2*(strlen(btrdPathTokenDecode($entry['path_token']))+($isDirectory?1:0))+($isDirectory?0:$size+24);}
 return$bytes;
}
/** Writes the ZIP through $emit as it reads: local headers, streamed file data, descriptors and the central directory. */
function btrdZipStreamChunks(array $ctx,array $plan,callable $emit): array {
 $central='';$offset=0;$count=0;
 foreach(array_merge($plan['directories'],$plan['files'],$plan['links'])as$entry){
  $isDirectory=($entry['type']??'file')==='directory';$name=btrdPathTokenDecode($entry['path_token']).($isDirectory?'/':'');if(str_contains($name,'\\'))btrdFail('ARCHIVE_UNSUPPORTED_ENTRY','Archive path contains an unsupported separator');$size=$isDirectory?0:$entry['size'];if(!is_int($size)||$size<0)btrdFail('ARCHIVE_LIMIT','Archive entry size is not valid');
  $flags=(preg_match('//u',$name)===1?0x800:0)|($isDirectory?0:8);$start=$offset;
  $localExtra=pack('vv',1,16).btrdLe64($size).btrdLe64($size);$local=pack('VvvvvvVVVvv',0x04034b50,45,$flags,0,0,33,0,0xffffffff,0xffffffff,strlen($name),strlen($localExtra)).$name.$localExtra;$crc=0;
  if($isDirectory){$emit($local);$offset+=strlen($local);}
  elseif($entry['type']==='symlink'){$target=(string)base64_decode(strtr($entry['target'],'-_','+/'),true);$crc=crc32($target);$whole=$local.$target.pack('VV',0x08074b50,$crc).btrdLe64($size).btrdLe64($size);$emit($whole);$offset+=strlen($whole);}
  else{ $hash=hash_init('crc32b');$read=0;$stamp=null;$headerSent=false;
   do{$chunk=btrdReadChunk($ctx,$plan['root'],$entry['path_token'],$read,$entry['ino']);if($stamp===null)$stamp=[$chunk['mtime_ns'],$chunk['ctime_ns']];if($chunk['total_size']!==$size||[$chunk['mtime_ns'],$chunk['ctime_ns']]!==$stamp||(isset($entry['mtime'])&&$chunk['mtime']!==$entry['mtime']))btrdFail('IDENTITY_CHANGED','Selected file changed after archive preview');
    if(!$headerSent){$emit($local);$offset+=strlen($local);$headerSent=true;}if($chunk['raw']!==''){hash_update($hash,$chunk['raw']);$emit($chunk['raw']);$offset+=strlen($chunk['raw']);}$read+=$chunk['bytes'];if($chunk['eof'])break;
   }while(true);if(!$headerSent){$emit($local);$offset+=strlen($local);}if($read!==$size)btrdFail('READBACK_UNVERIFIED','Archive file size mismatch');$crc=hexdec(hash_final($hash));$descriptor=pack('VV',0x08074b50,$crc).btrdLe64($size).btrdLe64($size);$emit($descriptor);$offset+=strlen($descriptor);
  }
  $centralExtra=pack('vv',1,24).btrdLe64($size).btrdLe64($size).btrdLe64($start);$mode=$entry['mode']??($isDirectory?0040700:0100600);$central.=pack('VvvvvvvVVVvvvvvVV',0x02014b50,0x032d,45,$flags,0,0,33,$crc,0xffffffff,0xffffffff,strlen($name),strlen($centralExtra),0,0,0,($mode&0xffff)<<16,0xffffffff).$name.$centralExtra;$count++;
 }
 $centralSize=strlen($central);$centralOffset=$offset;if($centralSize){$emit($central);$offset+=$centralSize;}$zip64Offset=$offset;
 $end=pack('V',0x06064b50).btrdLe64(44).pack('vvVV',45,45,0,0).btrdLe64($count).btrdLe64($count).btrdLe64($centralSize).btrdLe64($centralOffset);$locator=pack('VV',0x07064b50,0).btrdLe64($zip64Offset).pack('V',1);$legacy=pack('VvvvvVVv',0x06054b50,0,0,min($count,65535),min($count,65535),min($centralSize,0xffffffff),min($centralOffset,0xffffffff),0);$tail=$end.$locator.$legacy;$emit($tail);$offset+=strlen($tail);
 return['bytes'=>$offset,'files'=>count($plan['files']),'directories'=>count($plan['directories']),'exclusions'=>$plan['exclusions']];
}

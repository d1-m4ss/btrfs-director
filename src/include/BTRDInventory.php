<?php
declare(strict_types=1);
function btrdMountFlags(string $options,string $superOptions=''): array {
 $nodatacow=false;$nodatasum=false;
 $all=array_merge(explode(',',$options),explode(',',$superOptions));
 foreach($all as$opt){
  $opt=trim($opt);
  if($opt==='')continue;
  if($opt==='nodatacow'){$nodatacow=true;$nodatasum=true;}
  elseif($opt==='datacow'){$nodatacow=false;}
  elseif($opt==='nodatasum'){$nodatasum=true;}
  elseif($opt==='datasum'){$nodatasum=false;$nodatacow=false;}
 }
 return['nodatacow'=>$nodatacow,'nodatasum'=>$nodatasum];
}
function btrdMounts(string $text): array {
 $mounts=[];
 foreach(explode("\n",trim($text))as$line){
  $line=trim($line);if($line==='')continue;
  $parts=explode(' - ',$line,2);if(count($parts)!==2)continue;$left=explode(' ',$parts[0]);$right=explode(' ',$parts[1]);if(($right[0]??'')!=='btrfs'||count($left)<6||count($right)<3)continue;
  $path=preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$left[4]);if(preg_match('~^/mnt/user0?(/|$)~',$path))continue;
  $super=$right[2]??'';
  $mounts[]=['path'=>$path,'device'=>$left[2],'mount_id'=>$left[0],'source'=>$right[1]??'','options'=>$left[5],'super_options'=>$super,'mount_flags'=>btrdMountFlags($left[5],$super)];
 }return$mounts;
}
/** A path for a message: control and broken bytes become "?", a long one keeps its end. */
function btrdInventoryMissPath(string $path): string {
 if(strlen($path)>300)$path='...'.preg_replace('/^[\x80-\xBF]+/','',substr($path,-300)); // not from the middle of a character
 return preg_match('//u',$path)===1?preg_replace('/[\x00-\x1F\x7F]/u','?',$path):preg_replace('/[^\x20-\x7E]/','?',$path);
}
/** Names the first nested subvolume the native listing could not read, and why, in words for the page. */
function btrdInventoryMissText(string $mountpoint,mixed $missed): string {
 $plain='Nested subvolume discovery was incomplete';
 if(!is_array($missed)||!is_string($missed['reason']??null)||!is_string($missed['path_token']??null))return$plain;
 try{$relative=btrdPathTokenDecode($missed['path_token']);}catch(Throwable){return$plain;}
 $path='"'.btrdInventoryMissPath(rtrim($mountpoint,'/').($relative===''?'':'/'.$relative)).'"';
 $id=is_string($missed['subvol_id']??null)&&ctype_digit($missed['subvol_id'])?' ID '.$missed['subvol_id']:'';
 $errno=is_int($missed['errno']??null)?$missed['errno']:0;
 $why=match($errno){18=>'another filesystem is mounted on its path',40=>'its path goes through a symbolic link',2,116=>'it was removed or renamed while the list was read; refresh again',1,13=>'access was denied',5=>'the disk returned a read error',default=>$errno>0?'system error '.$errno:'the kernel gave no reason'};
 $text=match($missed['reason']){
  'OPEN'=>'Subvolume '.$path.' could not be read: '.$why.'.',
  'CHANGED'=>'Subvolume '.$path.' changed while the list was read. Refresh again.',
  'LOOKUP'=>'A subvolume'.$id.' under '.$path.' could not be found: '.$why.'.',
  'NAME','PATH_TOO_LONG'=>'A subvolume'.$id.' under '.$path.' has a name or path that is too long to read.',
  'LIMIT'=>'Too many subvolumes to list: more than 20000, or nested deeper than 64 levels. Reading stopped at '.$path.'.',
  'ROOTREF'=>'The subvolumes under '.$path.' could not be listed: '.$why.'.',
  default=>$plain.' at '.$path.'.',
 };
 $more=is_int($missed['count']??null)?$missed['count']-1:0;
 return$text.($more>0?' '.$more.' more could not be read.':'');
}
/** Subvolumes the native listing left out because they lie behind a nested mount point: where, and how many. */
function btrdInventorySkipped(string $mountpoint,mixed $skipped): array {
 if(!is_array($skipped)||!is_int($skipped['count']??null)||$skipped['count']<1||!is_array($skipped['places']??null))return[];
 $places=[];$named=0;
 foreach(array_slice($skipped['places'],0,8)as$place){
  if(!is_array($place)||!is_int($place['count']??null)||$place['count']<1||!is_string($place['path_token']??null))continue;
  try{$relative=btrdPathTokenDecode($place['path_token']);}catch(Throwable){continue;}
  $places[]=['path'=>btrdInventoryMissPath(rtrim($mountpoint,'/').'/'.$relative),'count'=>$place['count']];$named+=$place['count'];
 }
 if($skipped['count']>$named)$places[]=['path'=>null,'count'=>$skipped['count']-$named];
 return$places;
}
/** True when the listing left this reference out, or may have: it lies behind a nested mount point, so its absence proves nothing. */
function btrdInventoryBehindMount(array $filesystem,array $ref): bool {
 $places=array_column($filesystem['skipped']??[],'path');if(!$places)return false;if(in_array(null,$places,true))return true;
 for($path=btrdPathTokenDecode($ref['path_token']??'');$path!==''&&$path!=='.';$path=dirname($path))if(in_array(btrdInventoryMissPath(rtrim($filesystem['mountpoint'],'/').'/'.$path),$places,true))return true;
 return false;
}
/** $only limits the live read to the mounts it accepts. */
function btrdInventory(array $ctx,?Closure $only=null): array {
 $result=['schema'=>1,'timestamp'=>($ctx['clock'])(),'complete'=>true,'mutable'=>true,'filesystems'=>[],'issues'=>[]];
 $text=@file_get_contents('/proc/self/mountinfo');if($text===false)return array_replace($result,['complete'=>false,'mutable'=>false,'issues'=>[['code'=>'MOUNTINFO_UNAVAILABLE','message'=>'Native mount inventory is unavailable']]]);
 $seen=[];
 foreach(btrdMounts($text)as$mount){if($only!==null&&!$only($mount))continue;try{
  $root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode($mount['path']),'fsid'=>null];
  $proof=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$identity=$proof['data']['identity']??$proof['data'];$fsid=btrdUuid($identity['fsid']??null);
  if(isset($seen[$fsid])){if($seen[$fsid]['device']!==$mount['device'])btrdFail('AMBIGUOUS_IDENTITY','Duplicated filesystem UUID on different devices');$result['filesystems'][$seen[$fsid]['index']]['aliases'][]=$mount['path'];continue;}
  $root=array_replace($root,array_intersect_key($identity,array_flip(['fsid','uuid','subvol_id','mount_id','ino'])));
  $listing=btrdExecConfined($ctx,'list',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$data=$listing['data'];$defaultSubvolume=btrdDefaultSubvolume($data);
  $bootId=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));btrdUuid($bootId);$mountIdentity=['boot_id'=>$bootId,'mount_id'=>(string)($identity['mount_id']??$mount['mount_id']),'root_token'=>$root['path_token'],'device'=>$mount['device']];
  $rootRef=['kind'=>'filesystem','fsid'=>$fsid,'subvol_id'=>(string)$identity['subvol_id'],'mount_identity'=>$mountIdentity];
  $rows=[];foreach(($data['subvolumes']??[])as$object){$token=$object['path_token']??'';btrdPathTokenDecode($token);$ref=['fsid'=>$fsid,'uuid'=>$object['uuid'],'subvol_id'=>(string)$object['subvol_id'],'path_token'=>$token,'mount_identity'=>$mountIdentity];btrdObjectRef($ref);
   $raw=$object['otime']??null;$otime=null;if(is_array($raw)&&is_int($raw['sec']??null)&&$raw['sec']>=0&&is_int($raw['nsec']??null)&&$raw['nsec']>=0&&$raw['nsec']<1000000000)$otime=['sec'=>$raw['sec'],'nsec'=>$raw['nsec']];
   $rows[]=array_replace($object,['ref'=>$ref,'name'=>$object['name']??btrdPathTokenDecode($token),'otime'=>$otime]);}
  $complete=($data['complete']??false)===true;$filesystem=['fsid'=>$fsid,'mountpoint'=>$mount['path'],'aliases'=>[$mount['path']],'device'=>$mount['device'],'mount_flags'=>$mount['mount_flags'],'root'=>$root,'root_ref'=>$rootRef,'subvolumes'=>$rows,'complete'=>$complete,'ro'=>(bool)($identity['ro']??true)]+($defaultSubvolume===null?[]:['default_subvol_id'=>$defaultSubvolume]);
  $skipped=btrdInventorySkipped($mount['path'],$data['skipped']??null);if($skipped)$filesystem['skipped']=$skipped;
  if(!$complete){$result['complete']=false;$result['mutable']=false;$result['issues'][]=['mountpoint'=>$mount['path'],'code'=>'INVENTORY_INCOMPLETE','message'=>btrdInventoryMissText($mount['path'],$data['missed']??null)];$filesystem['complete']=false;}
  $seen[$fsid]=['device'=>$mount['device'],'index'=>count($result['filesystems'])];$result['filesystems'][]=$filesystem;
 }catch(Throwable$e){$result['complete']=false;$result['mutable']=false;$result['issues'][]=['mountpoint'=>$mount['path'],'code'=>$e->errorCode??'NATIVE_DISCOVERY_FAILED','message'=>$e->getMessage()];}}
 return btrdInventoryOwnership($ctx,$result);
}
/** Join the ownership ledger in one batch. An unreadable ledger is reported as unknown, never as unprotected. */
function btrdInventoryOwnership(array $ctx,array $result): array {
 $ids=[];foreach($result['filesystems']as$fs)foreach($fs['subvolumes']as$row)$ids[btrdObjectKey($row['ref'])]=true;$ids=array_keys($ids);
 $owned=[];$errors=[];$failure=null;
 if(isset($ctx['state_pin'],$ctx['state_probe'])){try{$owned=btrdStateReadMany($ctx,'ownership',$ids,$errors);}catch(Throwable$e){$failure=$e->errorCode??'STATE_UNAVAILABLE';$errors=array_fill_keys($ids,$failure);}}
 foreach($result['filesystems']as&$fs){foreach($fs['subvolumes']as&$row){$key=btrdObjectKey($row['ref']);$known=!isset($errors[$key]);$record=$known?($owned[$key]??null):null;$row=array_replace($row,['protection_known'=>$known,'protected'=>$known?($record['protected']??false)===true:null,'managed'=>$known?($record['managed']??false)===true:null,'managed_kind'=>$record['kind']??null,'replaced_by'=>$record['replaced_by']??null,'definition_id'=>$record['definition_id']??null]);}unset($row);}unset($fs);
 if($failure!==null){$result['mutable']=false;$result['issues'][]=['mountpoint'=>null,'code'=>$failure,'message'=>'Protection state is unavailable; protection of existing objects is unknown'];}
 elseif($errors)$result['issues'][]=['mountpoint'=>null,'code'=>reset($errors),'message'=>count($errors).' protection record(s) are unreadable; protection of those objects is unknown'];
 return$result;
}
function btrdStateScopeGuard(array $ctx,string $objectPath): bool {
 $state=$ctx['paths']['state']??null;if(!is_string($state)||!str_starts_with($state,'/')||!str_starts_with($objectPath,'/'))btrdFail('INVALID_CONTEXT','Private state boundary is unavailable');$objectPath=rtrim($objectPath,'/');$state=rtrim($state,'/');if($objectPath===$state||str_starts_with($state,$objectPath.'/')||str_starts_with($objectPath,$state.'/'))btrdFail('STATE_SCOPE_FORBIDDEN','Object overlaps Director private state; choose a separate data subvolume');return true;
}
function btrdInternalObjectGuard(string $relative): bool {
 if(preg_match('~^\\.btrfs-director/(snapshots|receives|state)/[^/]+$~D',$relative)||preg_match('~^\\.btrfs-director/snapshots/staging/rollback-~D',$relative)||preg_match('~(?:^|/)btrd_[0-9a-f]{32}$~D',$relative)||preg_match('~(?:^|/)\\.btrd-(?:(?:restore|create)-j[a-f0-9]{40}|mutation-[a-f0-9]{48})(?:/|$)~D',$relative))btrdFail('INTERNAL_NAMESPACE','Director transaction and namespace objects require their recovery workflow');return true;
}
/** Resolve many reviewed identities against one native inventory. */
function btrdRefResolver(array $ctx,?array $inventory=null): Closure {
 $inventory??=btrdInventory($ctx);if(!$inventory['complete']){foreach($inventory['issues']??[]as$issue)if(($issue['code']??null)==='PROCESS_LIMIT')btrdFail('PROCESS_LIMIT',is_string($issue['message']??null)&&$issue['message']!==''?$issue['message']:'Native helper exceeded execution limit');btrdFail('INVENTORY_INCOMPLETE','Refresh complete native inventory before changing data');}
 $index=[];foreach($inventory['filesystems']as$number=>$fs){foreach(array_merge([['ref'=>$fs['root_ref']]],$fs['subvolumes'])as$object)$index[btrdCanonical($object['ref'])]??=[$number,$object];}
 return static function(array $expected)use($ctx,$inventory,$index): array{
  $expected=btrdScopeRef($expected);$found=$index[btrdCanonical($expected)]??null;if($found===null)btrdFail('IDENTITY_CHANGED','Object identity or native mount changed; refresh and review again');[$number,$object]=$found;$fs=$inventory['filesystems'][$number];
  if(($expected['kind']??null)!=='filesystem'){$relative=btrdPathTokenDecode($expected['path_token']);if(!btrdReleasedOriginal($ctx,$expected,$relative))btrdInternalObjectGuard($relative);btrdStateScopeGuard($ctx,rtrim($fs['mountpoint'],'/').'/'.$relative);}
  return['filesystem'=>$fs,'object'=>$object,'ref'=>$expected];
 };
}
/** A live inventory of the filesystems of these references. A mount whose filesystem sysfs does not name is read too. */
function btrdInventoryOf(array $ctx,array $refs): array {
 $wanted=[];foreach($refs as$ref)$wanted[$ref['fsid']??'']=true;return btrdInventory($ctx,static function(array $mount)use($ctx,$wanted):bool{$fsid=btrdMountFsid($ctx,$mount);return$fsid===null||isset($wanted[$fsid]);});
}
function btrdCurrentRef(array $ctx,array $expected): array {
 $expected=btrdScopeRef($expected);return btrdRefResolver($ctx,btrdInventoryOf($ctx,[$expected]))($expected);
}
function btrdObjectRoot(array $current,string $alias='source/0'): array {
 $ref=$current['ref'];$mount=$current['filesystem'];$path=$mount['mountpoint'];$relative=btrdPathTokenDecode($ref['path_token']??'');if($relative!=='')$path.='/'.$relative;
 $root=['alias'=>$alias,'path_token'=>btrdPathTokenEncode($path),'fsid'=>$ref['fsid'],'subvol_id'=>$ref['subvol_id'],'mount_id'=>$ref['mount_identity']['mount_id']];if(isset($ref['uuid'])){$root['uuid']=$ref['uuid'];$root['ino']='256';}if($relative===''){if(isset($mount['root']['ino']))$root['ino']=$mount['root']['ino'];if(isset($mount['root']['uuid']))$root['uuid']=$mount['root']['uuid'];}return$root;
}

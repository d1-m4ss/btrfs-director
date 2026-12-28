<?php
declare(strict_types=1);
/** Logical bytes a profile can still allocate from the unallocated bytes of each device. */
function btrdSpaceRoom(string $profile,array $free): float {
 $copies=['RAID1'=>2,'RAID1C3'=>3,'RAID1C4'=>4][$profile]??0;$parity=['RAID5'=>1,'RAID6'=>2][$profile]??0;$sum=(float)array_sum($free);
 if($profile==='DUP')return$sum/2;
 // RAID10 always takes an even number of devices, those with the most space first: filled in small steps as btrfs does.
 if($profile==='RAID10'){$room=0.0;while(true){rsort($free);$count=count(array_filter($free,static fn($bytes)=>$bytes>0));$count-=$count%2;if($count<2)return$room;$step=min($sum/1024,$free[$count-1]);for($i=0;$i<$count;$i++)$free[$i]-=$step;$room+=$step*$count/2;}}
 // Every copy needs its own device, so the k largest devices can hold at most k copies.
 if($copies){rsort($free);$room=$sum/$copies;for($k=1;$k<$copies;$k++)$room=min($room,array_sum(array_slice($free,$k))/($copies-$k));return$room;}
 // A stripe spans the devices that still have space; parity takes one or two of them.
 if($parity){sort($free);$room=0.0;$level=0.0;$count=count($free);foreach($free as$index=>$bytes){$room+=($bytes-$level)*max(0,$count-$index-$parity);$level=$bytes;}return$room;}
 return$sum;
}
/**
 * Btrfs allocates space in chunks as it is needed, so a nearly full allocation is normal while the
 * devices still have unallocated space. Pressure counts what each kind can still allocate. Several
 * profiles of one kind (an interrupted balance) share the smallest estimate.
 */
function btrdSpaceLevels(array $spaces,array $free,int $warning=80,int $critical=90): array {
 $kinds=[];$reserve=0.0;foreach($spaces as$space){if($space['kind']==='GlobalReserve'){$reserve+=(float)$space['total_bytes'];continue;}
  $kind=$kinds[$space['kind']]??['total'=>0.0,'used'=>0.0,'room'=>INF];$kinds[$space['kind']]=['total'=>$kind['total']+(float)$space['total_bytes'],'used'=>$kind['used']+(float)$space['used_bytes'],'room'=>min($kind['room'],btrdSpaceRoom($space['profile'],$free))];}
 // The global reserve lives inside metadata and is not available to anything else.
 foreach(['Metadata','Data+Metadata']as$name)if(isset($kinds[$name])){$kinds[$name]['used']+=$reserve;break;}
 $levels=[];foreach($kinds as$name=>$kind){$ratio=$kind['total']+$kind['room']>0?$kind['used']/($kind['total']+$kind['room']):0;$levels[$name]=$ratio>=$critical/100?'critical':($ratio>=$warning/100?'warning':null);}return$levels;
}
/**
 * What new data can still take: the unused part of the data chunks and the chunks that the present devices can still
 * hold. btrfs-progs only divides the unallocated bytes by the copies, which is too much for unequal or missing disks.
 */
function btrdSpaceAvailable(array $spaces,array $free): ?string {
 $unused=0.0;$room=INF;$reserve=0.0;$mixed=false;
 foreach($spaces as$space){if($space['kind']==='GlobalReserve'){$reserve+=(float)$space['total_bytes'];continue;}if(!in_array($space['kind'],['Data','Data+Metadata'],true))continue;
  $mixed=$mixed||$space['kind']==='Data+Metadata';$unused+=max(0.0,(float)$space['total_bytes']-(float)$space['used_bytes']);$room=min($room,btrdSpaceRoom($space['profile'],$free));}
 return$room===INF?null:sprintf('%.0f',max(0.0,floor($unused+$room-($mixed?$reserve:0.0))));
}
function btrdSpacePressure(array $spaces,array $free): array {
 return array_map(static fn($level)=>$level==='critical',btrdSpaceLevels($spaces,$free,90,90));
}
function btrdSpaceLevelFields(array $row,array $levels,int $warning,int $critical): array {
 $level=$levels[$row['kind']]??null;$row['pressure']=$level==='critical';$row['space_level']=$level;$row['level_threshold']=$level==='critical'?$critical:($level==='warning'?$warning:null);return$row;
}
function btrdSpaceLevelWarnings(array $levels,int $warning,int $critical): array {
 $out=[];foreach($levels as$kind=>$level)if($level!==null)$out[]=$kind.' space is at least '.($level==='critical'?$critical:$warning).'% used';return$out;
}
/** A stored result is read with the thresholds of now, from its own numbers: no disk is read. */
function btrdDiagnosticsRelevel(mixed $data,array $alerts): mixed {
 if(!is_array($data)||!is_bool($data['complete']??null)||!is_array($data['warnings']??null)||!is_array($data['devices']??null)||!($data['spaces']??null))return$data;
 foreach($data['spaces']as$space)if(!isset($space['kind'],$space['profile'],$space['total_bytes'],$space['used_bytes']))return$data;
 $warning=(int)($alerts['space_warning_percent']??80);$critical=(int)($alerts['space_critical_percent']??90);
 $free=[];foreach($data['devices']as$device)if(!($device['missing']??false)&&($device['state']??null)!=='missing'&&isset($device['total_bytes'],$device['used_bytes']))$free[]=max(0.0,(float)$device['total_bytes']-(float)$device['used_bytes']);
 $levels=btrdSpaceLevels($data['spaces'],$free,$warning,$critical);$data['available_bytes']=btrdSpaceAvailable($data['spaces'],$free);
 foreach(['spaces','profiles']as$list)foreach($data[$list]??[]as$index=>$row)$data[$list][$index]=btrdSpaceLevelFields($row,$levels,$warning,$critical);
 $data['warnings']=array_values(array_unique(array_merge(array_filter($data['warnings'],static fn($text)=>preg_match('/ space is at least [0-9]+% used$/D',(string)$text)!==1),btrdSpaceLevelWarnings($levels,$warning,$critical))));
 $data['health']=in_array('Missing device',$data['warnings'],true)?'error':(!$data['complete']?'unknown':($data['warnings']?'warning':'healthy'));
 $data['mutable']=$data['complete']&&!($data['readonly']??false)&&!$data['warnings'];return$data;
}
/** Exact unsigned decimal addition without converting large byte counters to float. */
function btrdDecimalSum(string $left,string $right): string {
 $i=strlen($left)-1;$j=strlen($right)-1;$carry=0;$out='';
 while($i>=0||$j>=0||$carry){$digit=$carry+($i>=0?ord($left[$i--])-48:0)+($j>=0?ord($right[$j--])-48:0);$out=(string)($digit%10).$out;$carry=intdiv($digit,10);}
 $out=ltrim($out,'0');return$out===''?'0':$out;
}
/** Decoded device path only when it is a safe /dev path; raw path tokens never leave the backend. */
function btrdDevicePath(mixed $value): ?string {
 if(!is_string($value)||$value==='')return null;
 if(str_starts_with($value,'/'))$path=$value;
 elseif(preg_match('/^[A-Za-z0-9_-]+$/D',$value)){$decoded=base64_decode(strtr($value,'-_','+/'),true);if($decoded===false||strtr(rtrim(base64_encode($decoded),'='),'+/','-_')!==$value)return null;$path=$decoded;}
 else return null;
 if(strlen($path)>200||!str_starts_with($path,'/dev/'))return null;
 $segments=explode('/',$path);foreach($segments as$index=>$segment){if($index===0&&$segment==='')continue;if($segment===''||$segment==='.'||$segment==='..'||preg_match('/^[A-Za-z0-9._+:@-]+$/D',$segment)!==1)return null;}
 return count($segments)>2?$path:null;
}
function btrdSysfsText(string $path,int $maximum=128): ?string {
 if(!is_file($path)||!is_readable($path))return null;
 $raw=@file_get_contents($path,false,null,0,$maximum+1);if(!is_string($raw))return null;
 $value=trim($raw);if($value===''||strlen($value)>$maximum||preg_match('/[\x00-\x1f\x7f]/',$value))return null;return$value;
}
/** Normalized sysfs block/device state: returns [category: ok|degraded|unknown|null, raw: ?string]. */
function btrdKernelDeviceState(?string $raw): array {
 if($raw===null)return[null,null];
 $safe=preg_match('/^[A-Za-z][A-Za-z0-9 _()-]{0,31}$/D',$raw)===1?$raw:null;
 if($safe===null)return['unknown',null];
 $lower=strtolower($safe);
 if(in_array($lower,['running','live','online'],true))return['ok',$safe];
 if(in_array($lower,['offline','transport-offline','blocked','created-blocked','quiesce','cancel','deleted','deleting','deleting (no io)','dead','resetting','connecting','new'],true))return['degraded',$safe];
 return['unknown',$safe];
}
/** Read sysfs device/state fail-closed: absent file is [null,null], present unreadable/malformed is ['unknown',null]. */
function btrdSysfsStateRead(string $blockPath): array {
 foreach([$blockPath.'/device/state',$blockPath.'/state']as$path){
  if(!file_exists($path)&&!is_link($path))continue;
  if(!is_file($path)||!is_readable($path))return['unknown',null];
  $raw=@file_get_contents($path,false,null,0,33);if(!is_string($raw))return['unknown',null];
  $value=trim($raw);if($value===''||strlen($value)>32||preg_match('/[\x00-\x1f\x7f]/',$value))return['unknown',null];
  return btrdKernelDeviceState($value);
 }
 return[null,null];
}
/** No disk behind the member: the kernel says so, or only sysfs does because the disk was pulled and btrfs keeps its name. */
function btrdDeviceMissing(array $device): bool {return($device['missing']??null)===true||($device['state']??null)==='missing';}
/** Read-only normalized device model; sysfs fields are optional evidence, never assumptions. */
function btrdDeviceModel(array $device,array &$result,string $sys,string $disksIni,bool &$counterError,?string &$kernelCategory=null): array {
 $decimal=static function($value){if(!is_string($value)||!preg_match('/^(0|[1-9][0-9]{0,19})$/D',$value))btrdFail('DIAGNOSTICS_INCOMPLETE','Exact native counter is unavailable');return$value;};
 $devid=$decimal($device['devid']??null);$total=$decimal($device['total_bytes']??null);$used=$decimal($device['used_bytes']??null);
 if(!is_bool($device['missing']??null))btrdFail('DIAGNOSTICS_INCOMPLETE','Native device state is incomplete');$missing=$device['missing'];
 $uuid=null;if(array_key_exists('uuid',$device)&&$device['uuid']!==null)$uuid=btrdUuid($device['uuid']);
 $errors=is_array($device['errors']??null)?$device['errors']:null;$nonzero=false;
 if($errors===null||count($errors)!==5){$result['complete']=false;$errors=null;}else{foreach($errors as&$value){$value=$decimal($value);if($value!=='0')$nonzero=true;}unset($value);}
 if($errors===null)$counterError=true;
 $path=null;if(array_key_exists('path_token',$device))$path=btrdDevicePath($device['path_token']);elseif(isset($device['path']))$path=btrdDevicePath($device['path']);
 $name=null;if($path!==null){$parts=explode('/',$path);$name=end($parts)===''?null:end($parts);}
 $serial=null;$rotation=null;$rotational=null;$kernelCategory=null;$kernelState=null;
 if($name!==null&&preg_match('/^[A-Za-z0-9._+:-]{1,64}$/D',$name)){
  $rot=btrdRotational($sys,$disksIni,$name);$rotational=$rot;$rotation=$rot===true?'hdd':($rot===false?'ssd':null);
  $blockPath=realpath($sys.'/class/block/'.$name);if($blockPath===false)$blockPath=$sys.'/class/block/'.$name;
  if(is_file($blockPath.'/partition'))$blockPath=dirname($blockPath);
  $serial=btrdSysfsText($blockPath.'/device/serial',128);
  [$kernelCategory,$kernelState]=btrdSysfsStateRead($blockPath);
 }
 $state=$missing?'missing':($nonzero||$kernelCategory==='degraded'?'error':($errors===null||$kernelCategory==='unknown'?'unknown':'online'));
 $health=$missing?'missing':($nonzero||$kernelCategory==='degraded'?'error':($errors===null||$kernelCategory==='unknown'?'unknown':'ok'));
 // A pulled disk keeps its name in btrfs until the next mount (btrfs_ioctl_dev_info). Only a plain kernel
 // disk name can be judged: sysfs has no entry under the alias of a mapper or md device.
 if(!$missing&&$name!==null&&$path==='/dev/'.$name&&preg_match('/^((sd|vd)[a-z]+[0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?)$/D',$name)===1&&is_dir($sys.'/class/block')&&!file_exists($sys.'/class/block/'.$name))$state=$health='missing';
 $labels=['write','read','flush','corruption','generation'];$stats=null;if($errors!==null){$stats=[];foreach($labels as$index=>$label)$stats[$label]=$errors[$index];}
 $model=['devid'=>$devid,'path'=>$path,'missing'=>$missing,'total_bytes'=>$total,'used_bytes'=>$used,'errors'=>$errors,'stats'=>$stats,'error_labels'=>$labels,'serial'=>$serial,'state'=>$state,'kernel_state'=>$kernelState,'health'=>$health,'rotation'=>$rotation,'rotational'=>$rotational];
 if($uuid!==null)$model['uuid']=$uuid;
 return$model;
}
function btrdDiagnosticData(array $data,?array $alertPreferences=null,array $ctx=[],?array $mountFlags=null): array {
 $warning=(int)($alertPreferences['space_warning_percent']??80);$critical=(int)($alertPreferences['space_critical_percent']??90);if($warning<1||$warning>99||$critical<2||$critical>100||$critical<=$warning){$warning=80;$critical=90;}
 if(($data['schema']??null)!==1||!is_bool($data['complete']??null)||!is_bool($data['readonly']??null)||!is_array($data['spaces']??null)||!is_array($data['devices']??null)||!is_array($data['maintenance']??null)||($data['counters_reset']??null)!==false)btrdFail('DIAGNOSTICS_INCOMPLETE','Native diagnostic evidence is incomplete');btrdUuid($data['fsid']);$warnings=[];$errors=false;$fatal=false;
 $decimal=static function($value){if(!is_string($value)||!preg_match('/^(0|[1-9][0-9]{0,19})$/D',$value))btrdFail('DIAGNOSTICS_INCOMPLETE','Exact native counter is unavailable');return$value;};
 $platform=['kernel'=>null,'btrfs_progs'=>null,'known'=>false];
 if(array_key_exists('platform',$data)){
  $raw=$data['platform'];if(!is_array($raw)||!is_bool($raw['known']??null))btrdFail('DIAGNOSTICS_INCOMPLETE','Platform version evidence is incomplete');
  if($raw['known']===true&&(!is_string($raw['kernel']??null)||!is_string($raw['btrfs_progs']??null)))btrdFail('DIAGNOSTICS_INCOMPLETE','Platform version evidence is malformed');
  $kernel=is_string($raw['kernel']??null)&&btrdVersionParts($raw['kernel'],'kernel')!==null?$raw['kernel']:null;
  $progs=is_string($raw['btrfs_progs']??null)&&btrdVersionParts($raw['btrfs_progs'],'progs')!==null?$raw['btrfs_progs']:null;
  $platform=['kernel'=>$kernel,'btrfs_progs'=>$progs,'known'=>$raw['known']===true&&$kernel!==null&&$progs!==null];
 }
 foreach($data['spaces']as&$space){$decimal($space['flags']??null);$decimal($space['total_bytes']??null);$decimal($space['used_bytes']??null);$flags=(int)$space['flags'];$space['kind']=($flags&5)===5?'Data+Metadata':(($flags&1)?'Data':(($flags&4)?'Metadata':(($flags&2)?'System':(($flags&562949953421312)?'GlobalReserve':'Unknown'))));$space['profile']='single';foreach([8=>'RAID0',16=>'RAID1',32=>'DUP',64=>'RAID10',128=>'RAID5',256=>'RAID6',512=>'RAID1C3',1024=>'RAID1C4']as$bit=>$profile)if($flags&$bit)$space['profile']=$profile;}unset($space);
 $sys=$ctx['paths']['sys']??'/sys';$disksIni=$ctx['paths']['disks_ini']??'/var/local/emhttp/disks.ini';$devices=[];$counterError=false;
 foreach($data['devices']as$device){
  if(!is_array($device))btrdFail('DIAGNOSTICS_INCOMPLETE','Native device entry is malformed');
  $kCat=null;$model=btrdDeviceModel($device,$data,$sys,$disksIni,$counterError,$kCat);$devices[]=$model;
  if($model['missing']||$model['state']==='missing'){$errors=$fatal=true;$warnings[]='Missing device';}
  else{
   $hasNonzero=is_array($model['errors'])&&count(array_filter($model['errors'],static fn($v)=>$v!=='0'))>0;
   if($hasNonzero){$errors=true;$warnings[]='Nonzero device error counters';}
   if($kCat==='degraded'){$errors=true;$warnings[]='Device kernel state is degraded';}
   elseif($kCat==='unknown'){$warnings[]='Device kernel state is unknown';}
  }
 }
 $data['devices']=$devices;
 $free=[];foreach($data['devices']as$device)if(!$device['missing']&&$device['state']!=='missing')$free[]=max(0.0,(float)$device['total_bytes']-(float)$device['used_bytes']);
 $levels=btrdSpaceLevels($data['spaces'],$free,$warning,$critical);$data['available_bytes']=btrdSpaceAvailable($data['spaces'],$free);foreach($data['spaces']as&$space)$space=btrdSpaceLevelFields($space,$levels,$warning,$critical);unset($space);$warnings=array_merge($warnings,btrdSpaceLevelWarnings($levels,$warning,$critical));
 $profiles=[];$globalReserve=null;
 foreach($data['spaces']as$space){
  if($space['kind']==='GlobalReserve'){
   if($globalReserve===null)$globalReserve=['total_bytes'=>'0','used_bytes'=>'0'];
   $globalReserve['total_bytes']=btrdDecimalSum($globalReserve['total_bytes'],$space['total_bytes']);
   $globalReserve['used_bytes']=btrdDecimalSum($globalReserve['used_bytes'],$space['used_bytes']);
   continue;
  }
  $key=$space['kind']."\0".$space['profile'];if(!isset($profiles[$key]))$profiles[$key]=['kind'=>$space['kind'],'profile'=>$space['profile'],'total_bytes'=>'0','used_bytes'=>'0'];$profiles[$key]['total_bytes']=btrdDecimalSum($profiles[$key]['total_bytes'],$space['total_bytes']);$profiles[$key]['used_bytes']=btrdDecimalSum($profiles[$key]['used_bytes'],$space['used_bytes']);
 }
 $data['profiles']=[];foreach($profiles as$profile){$level=$levels[$profile['kind']]??null;$profile['space_level']=$level;$profile['pressure']=$level==='critical';$profile['level_threshold']=$level==='critical'?$critical:($level==='warning'?$warning:null);$data['profiles'][]=$profile;}
 $data['global_reserve']=$globalReserve;
 $data['usage']=btrdSpaceUsageData($data['usage']??null);
 $profileWarnings=[];$profileNames=array_values(array_unique(array_column($data['profiles'],'profile')));
 if(in_array('RAID5',$profileNames,true)){$profileWarnings[]='RAID5 profile is experimental and does not protect against write-hole data loss';$warnings[]=$profileWarnings[count($profileWarnings)-1];}
 if(in_array('RAID6',$profileNames,true)){$profileWarnings[]='RAID6 profile is experimental and does not protect against write-hole data loss';$warnings[]=$profileWarnings[count($profileWarnings)-1];}
 $data['profile_warnings']=$profileWarnings;
 foreach(['balance','replace']as$name){$state=$data['maintenance'][$name]??[];if(($state['known']??false)!==true)$data['complete']=false;if(($state['active']??null)!==false)$warnings[]=$name.' operation active or unknown';}
 if(array_key_exists('scrub',$data['maintenance'])){$scrubState=$data['maintenance']['scrub'];/* A running scrub is normal and is no health warning; only an unreadable state is. */if(!is_array($scrubState)||($scrubState['known']??false)!==true){$data['complete']=false;$warnings[]='scrub state unknown';}}
 if($mountFlags!==null){
  $nodatacow=($mountFlags['nodatacow']??false)===true;$nodatasum=($mountFlags['nodatasum']??false)===true;
  $data['nocow_mount']=['nodatacow'=>$nodatacow,'nodatasum'=>$nodatasum];
  if($nodatacow)$warnings[]='Filesystem mounted with nodatacow: new files skip copy-on-write, data checksums and compression';
  elseif($nodatasum)$warnings[]='Filesystem mounted with nodatasum: new file data has no checksums and cannot be verified by scrub';
 }elseif(!array_key_exists('nocow_mount',$data)){
  $data['nocow_mount']=null;
 }
 if($data['readonly'])$warnings[]='Filesystem mounted read only';/* As in ZFS Director: an error is never lowered by a milder reason. */$data['health']=$fatal?'error':(!$data['complete']?'unknown':($errors||$warnings?'warning':'healthy'));$data['mutable']=$data['complete']&&!$data['readonly']&&!$warnings;$data['warnings']=array_values(array_unique($warnings));$data['platform']=$platform;$data['capability_matrix']=btrdCapabilityMatrix($ctx['capabilities']??[],$platform['known']?$platform['kernel']:null,$platform['known']?$platform['btrfs_progs']:null);$data['space_release_guaranteed']=false;$data['space_note']='Allocated logical space is not a sum of reclaimable snapshot sizes; shared extents, profiles and delayed references affect physical use.';$data['checksum_note']='NOCOW or nodatasum file data may lack checksums; scrub cannot verify bytes without a checksum.';return$data;
}
function btrdDiagnostics(array $ctx,array $filesystem): array {
 $root=$filesystem['root']??null;if(!is_array($root)||!isset($filesystem['fsid']))btrdFail('FILESYSTEM_SCOPE_REQUIRED','Select a complete filesystem');$root['alias']='source/0';$reply=btrdExecConfined($ctx,'diagnostics',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$mountFlags=is_array($filesystem['mount_flags']??null)?$filesystem['mount_flags']:null;$data=btrdDiagnosticData($reply['data'],btrdAlertPreferences($ctx),$ctx,$mountFlags);if($data['fsid']!==$filesystem['fsid'])btrdFail('IDENTITY_CHANGED','Diagnostic filesystem changed');return$data;
}
/** R-03: counters, device presence, space and statfs of one mounted filesystem; the helper reads no disk for them. */
function btrdDiagnosticsHealthRead(array $ctx,string $mountpoint,string $fsid): array {
 $ctx['request_scoped']=false;$ctx['execution_limits']['diagnostics']=BTRD_HEALTH_LIMIT;$root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode($mountpoint),'fsid'=>$fsid];
 $data=btrdExecConfined($ctx,'diagnostics',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','health_only'=>true]])['data'];
 if(($data['fsid']??null)!==$fsid)btrdFail('IDENTITY_CHANGED','Diagnostic filesystem changed');return$data;
}
/** A stored full result with the health and space of now. What only a full check knows (maintenance, usage, versions) stays. */
function btrdDiagnosticsHealth(array $ctx,array $stored,array $data,array $mountFlags): array {
 $now=btrdDiagnosticData(['counters_reset'=>false,'maintenance'=>$stored['maintenance']]+$data+(isset($stored['platform'])?['platform'=>$stored['platform']]:[]),btrdAlertPreferences($ctx),$ctx,$mountFlags);
 return array_replace($stored,array_intersect_key($now,array_flip(['complete','readonly','expected_devices','spaces','devices','profiles','global_reserve','available_bytes','profile_warnings','warnings','health','nocow_mount'])));
}

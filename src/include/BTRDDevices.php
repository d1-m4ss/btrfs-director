<?php
declare(strict_types=1);

/** Jobs that move data between devices. A replace, a removal and a shrink have a Cancel of their own. */
const BTRD_DEVICE_JOBS=['device-add','device-remove','device-replace','device-resize'];
/** Fewest devices the kernel keeps each of these profiles on; other profiles are left to the kernel. */
const BTRD_DEVICE_MINIMUM=['RAID1'=>2,'RAID1C3'=>3,'RAID1C4'=>4,'RAID5'=>2,'RAID6'=>3];
/** Profiles from the least to the most redundant, in the order the kernel prefers them for new chunks. */
const BTRD_PROFILES=['single','RAID0','DUP','RAID1','RAID10','RAID5','RAID1C3','RAID6','RAID1C4'];
/** A replace the kernel still owns: copying, or waiting to go on. */
const BTRD_REPLACE_ACTIVE=['running','suspended'];
/** How the kernel names, in exclusive_operation, the operations that btrfs can cancel. */
const BTRD_DEVICE_EXCLUSIVE=['replace'=>'device replace','remove'=>'device remove','resize'=>'resize'];
/** Refusals of the helper that started nothing. */
const BTRD_DEVICE_REFUSALS=['IDENTITY_CHANGED','DEVICE_BUSY','DEVICE_CHECK_FAILED','DEVICE_NOT_BLANK','DEVICE_READ_FAILED','INVALID_INPUT','INVALID_SCOPE','DEPENDENCY_CHANGED','CAPABILITY_UNAVAILABLE','OPERATION_FORBIDDEN'];

function btrdDevicePaths(array $ctx): array {
 return($ctx['paths']??[])+['sys'=>'/sys','dev'=>'/dev','mountinfo'=>'/proc/self/mountinfo','swaps'=>'/proc/swaps','disks_ini'=>'/var/local/emhttp/disks.ini','var_ini'=>'/var/local/emhttp/var.ini','pools'=>'/boot/config/pools','btrfs_sys'=>'/sys/fs/btrfs','proc'=>'/proc','libvirt'=>'/etc/libvirt/qemu','libvirt_mount'=>'/etc/libvirt','domain_cfg'=>'/boot/config/domain.cfg','ud_cfg'=>'/tmp/unassigned.devices/config/unassigned.devices.cfg','ud_flash_cfg'=>'/boot/config/plugins/unassigned.devices/unassigned.devices.cfg'];
}
/**
 * What Unraid says it has assigned. Anything missing, unreadable, cut off or implausible is a refusal, never an
 * empty answer: an empty answer would switch the protection off.
 */
function btrdUnraidState(array $ctx): array {
 $paths=btrdDevicePaths($ctx);$unknown=static fn(string $why)=>btrdFail('UNRAID_STATE_UNKNOWN',$why);
 $text=@file_get_contents($paths['disks_ini']);if(!is_string($text)||strlen($text)>1048576||!str_ends_with($text,"\n"))$unknown('disks.ini cannot be read completely');
 $parts=preg_split('/^\["?([^"\]\r\n]+)"?\]\n/m',$text,-1,PREG_SPLIT_DELIM_CAPTURE);if(count($parts)<3||trim($parts[0])!=='')$unknown('disks.ini has an unexpected form');
 $sections=[];$disks=[];
 for($i=1;$i<count($parts);$i+=2){
  preg_match_all('/^([A-Za-z0-9_]+)="(.*)"$/m',$parts[$i+1],$found);$keys=array_combine($found[1],$found[2]);
  foreach(['name','device','status','type']as$key)if(!isset($keys[$key]))$unknown('disks.ini section '.$parts[$i].' is incomplete');
  $sections[$parts[$i]]=$keys;if($keys['device']!=='')$disks[]=$keys['device'];
 }
 // Unraid always writes the parity slot and the flash it booted from, and the first data slot unless it says that
 // the array has no slots at all (a server with pools only).
 $slots=preg_match('/^SYS_ARRAY_SLOTS="([0-9]+)"$/m',(string)@file_get_contents($paths['var_ini'],false,null,0,1048576),$m)===1?(int)$m[1]:null;
 foreach($slots===0?['parity','flash']:['parity','disk1','flash']as$name)if(!isset($sections[$name]))$unknown('disks.ini has no '.$name.' entry');
 if($sections['flash']['device']==='')$unknown('disks.ini does not name the flash device');
 $pools=[];
 if(is_dir($paths['pools'])){
  $files=@scandir($paths['pools']);if($files===false)$unknown('the pool definitions cannot be read');
  foreach($files as$file)if(str_ends_with($file,'.cfg')){$pool=substr($file,0,-4);if(!isset($sections[$pool]))$unknown('disks.ini has no entry for the pool '.$pool);$pools[]=$pool;}
 }elseif(!is_dir(dirname($paths['pools'])))$unknown('the Unraid configuration is not available');
 return['disks'=>$disks,'pools'=>$pools];
}
/** A whole physical disk; loop images only where the caller says it is the test environment. */
function btrdWholeDisk(array $ctx,string $name): bool {
 if(is_file(btrdDevicePaths($ctx)['sys'].'/class/block/'.$name.'/partition'))return false;
 return preg_match('/^(sd[a-z]+|nvme[0-9]+n[0-9]+)$/D',$name)===1||($ctx['device_loops']??false)===true&&preg_match('/^loop[0-9]+$/D',$name)===1;
}
function btrdDeviceParent(string $sys,string $name): string {
 if(!is_file($sys.'/class/block/'.$name.'/partition'))return$name;
 $real=realpath($sys.'/class/block/'.$name);return$real===false?$name:basename(dirname($real));
}
/** The drive's own serial: NVMe has an attribute, SATA and SAS only the VPD page. */
function btrdDeviceSerial(string $disk): ?string {
 $serial=btrdSysfsText($disk.'/device/serial',128);if($serial!==null)return$serial;
 $page=@file_get_contents($disk.'/device/vpd_pg80',false,null,0,260);if(!is_string($page)||strlen($page)<4)return null;
 $serial=trim(substr($page,4,(ord($page[2])<<8)|ord($page[3])),"\0 \t\n");return$serial===''||preg_match('/[^\x20-\x7e]/',$serial)?null:$serial;
}
/** What the user types to confirm a target: the end of its serial, or without one its stable name. */
function btrdDeviceConfirmation(array $device): ?string {
 if(is_string($device['serial']??null)&&$device['serial']!=='')return substr($device['serial'],-4);
 return is_string($device['by_id']??null)?basename($device['by_id']):null;
}
function btrdDeviceConfirm(string $action,array $plan,mixed $typed): void {
 if($action!=='device-add'&&$action!=='device-replace')return;
 $want=btrdDeviceConfirmation($plan['device']??[]);
 if($want===null||!is_string($typed)||strcasecmp(trim($typed),$want)!==0)btrdFail('CONFIRMATION_MISMATCH','The typed text does not match the disk. Nothing was started.');
}
/**
 * Every block device of the system with the reasons it cannot become a member of a filesystem. Only sysfs and mount
 * tables are read, so no disk is spun up.
 */
function btrdBlockDevices(array $ctx): array {
 $paths=btrdDevicePaths($ctx);$sys=$paths['sys'];
 $mounted=[];foreach(preg_split('/\n/',(string)@file_get_contents($paths['mountinfo']))as$line){
  $parts=explode(' - ',$line,2);if(count($parts)!==2)continue;$left=explode(' ',$parts[0]);$right=explode(' ',$parts[1]);if(count($left)<5||count($right)<2)continue;
  $target=stripcslashes($left[4]);$mounted[$left[2]]??=$target;
  if(str_starts_with($right[1],'/dev/')){$real=realpath($right[1]);$mounted[basename($real===false?$right[1]:$real)]??=$target;}
 }
 $swaps=[];foreach(array_slice(preg_split('/\n/',(string)@file_get_contents($paths['swaps'])),1)as$line)if(str_starts_with($line,'/')){$source=strtok($line," \t");$real=realpath($source);$swaps[basename($real===false?$source:$real)]=true;}
 $links=[];foreach(glob($paths['dev'].'/disk/by-id/*')?:[]as$link){$real=realpath($link);if($real===false)continue;$name=basename($real);
  // A name built from model and serial is preferred to the opaque wwn form.
  if(!isset($links[$name])||str_starts_with(basename($links[$name]),'wwn-'))$links[$name]=$link;}
 $rows=[];try{$unraid=btrdUnraidState($ctx)['disks'];}catch(BTRDException){$unraid=null;}
 foreach(glob($sys.'/class/block/*')?:[]as$entry){
  $name=basename($entry);if(preg_match('/^(ram|zram|sr|fd|nbd|md)/',$name)||!preg_match('/^[A-Za-z0-9._-]{1,64}$/D',$name))continue;
  if(str_starts_with($name,'loop')&&!is_file($sys.'/class/block/'.btrdDeviceParent($sys,$name).'/loop/backing_file'))continue;
  $rdev=btrdSysfsText($entry.'/dev',32);$sectors=btrdSysfsText($entry.'/size',20);if($rdev===null||$sectors===null||!ctype_digit($sectors)||(int)$sectors===0)continue;
  $parent=btrdDeviceParent($sys,$name);$disk=$sys.'/class/block/'.$parent;$refusals=[];
  $family=array_unique([$name,$parent]);
  foreach($family as$member){$memberRdev=btrdSysfsText($sys.'/class/block/'.$member.'/dev',32);if(($mounted[$member]??null)==='/boot'||($mounted[(string)$memberRdev]??null)==='/boot')$refusals['Unraid boot flash']=true;}
  foreach(glob($disk.'/*/partition')?:[]as$partition){$child=basename(dirname($partition));if(($mounted[$child]??null)==='/boot')$refusals['Unraid boot flash']=true;}
  if(!btrdWholeDisk($ctx,$name))$refusals['Not a whole disk']=true;
  if($unraid===null)$refusals['The Unraid disk assignment cannot be read']=true;
  elseif(array_intersect($family,$unraid))$refusals['Assigned by Unraid to the array, a pool or the flash']=true;
  $at=$mounted[$name]??$mounted[$rdev]??null;if($at!==null)$refusals['Mounted at '.$at]=true;
  if(glob($paths['btrfs_sys'].'/*/devices/'.$name))$refusals['Part of a mounted Btrfs filesystem']=true;
  if(isset($swaps[$name]))$refusals['Used as swap']=true;
  if(glob($entry.'/holders/*'))$refusals['Held by another block device']=true;
  if($parent===$name&&glob($entry.'/'.$name.'*/partition'))$refusals['Has partitions']=true;
  $rows[$name]=['name'=>$name,'path'=>'/dev/'.$name,'by_id'=>$links[$name]??null,'rdev'=>$rdev,'bytes'=>(string)((int)$sectors*512),
   'serial'=>btrdDeviceSerial($disk),'model'=>btrdSysfsText($disk.'/device/model',128),'refusals'=>array_keys($refusals)];
 }
 ksort($rows,SORT_NATURAL);return array_values($rows);
}
/**
 * Null only when it is proven that Unraid does not manage the filesystem: every member is a whole disk, or a partition
 * of one, on a disk Unraid has not assigned, and no mount point is one of the places Unraid uses. Otherwise the reason, and no device action.
 */
function btrdUnraidManaged(array $ctx,array $filesystem,array $devices): ?string {
 try{$state=btrdUnraidState($ctx);}catch(BTRDException$error){return'It cannot be proven that Unraid does not manage this filesystem: '.$error->getMessage().'. Device operations are not offered.';}
 $managed=static fn(string $why)=>'Unraid keeps the device assignment of this filesystem: '.$why.'. Change its devices on the Unraid Main page.';
 foreach(array_unique([$filesystem['mountpoint']??'',...($filesystem['aliases']??[])])as$mount){
  if(preg_match('#^/mnt/disk[0-9]+(/|$)#D',$mount))return$managed('it is an Unraid array disk');
  if(preg_match('#^/mnt/user0?(/|$)#D',$mount))return$managed('it is mounted under the Unraid user share');
  if(preg_match('#^/mnt/([^/]+)(/|$)#D',$mount,$match)&&in_array($match[1],$state['pools'],true))return$managed('it is the Unraid pool "'.$match[1].'"');
  if(preg_match('#^(/var/lib/docker|/etc/libvirt)(/|$)#D',$mount))return$managed('it holds the Docker or VM system of Unraid ('.$mount.')');
 }
 $sys=btrdDevicePaths($ctx)['sys'];
 foreach($devices as$device){
  if(($device['missing']??null)===true)continue;
  $path=(string)($device['path']??'');$pulled=btrdDeviceMissing($device);
  // A pulled disk has left sysfs: only its name still tells whose disk it was.
  if(!preg_match('#^/dev/([A-Za-z0-9_-]+)$#D',$path,$match)||!$pulled&&!btrdWholeDisk($ctx,btrdDeviceParent($sys,$match[1])))return'A member of this filesystem is not a whole disk or a partition of one ('.($path===''?'unknown':$path).'). Device actions are offered only for filesystems made of disks and their partitions.';
  $parent=$pulled?preg_replace('/^((?:sd|vd)[a-z]+)[0-9]+$|^(nvme[0-9]+n[0-9]+)p[0-9]+$/D','$1$2',$match[1]):btrdDeviceParent($sys,$match[1]);
  if(array_intersect([$match[1],$parent],$state['disks']))return$managed('Unraid has assigned '.$match[1].' to its array, a pool or the flash');
 }
 return null;
}
/** dev_t as sysfs writes it. */
function btrdDeviceNumber(int $rdev): string {return((($rdev>>8)&0xfff)|(($rdev>>32)&~0xfff)).':'.(($rdev&0xff)|(($rdev>>12)&~0xff));}
/** A virtual machine that has the disk in its definition, running or not. Its guest may not have written to it yet. */
function btrdDeviceVirtualMachine(array $ctx,array $names): ?string {
 $paths=btrdDevicePaths($ctx);$unknown='It cannot be checked whether a virtual machine uses the disk';
 // Unraid keeps the definitions in an image that is mounted only while the VM service runs.
 if(file_exists($paths['domain_cfg'])){
  $config=@file_get_contents($paths['domain_cfg']);if(!is_string($config))return$unknown;
  if(preg_match('/^IMAGE_FILE="([^"]+)"/m',$config,$image)&&file_exists($image[1])){
   $mounted=false;foreach(btrdBusyMounts((string)@file_get_contents($paths['mountinfo']))as$mount)if($mount['path']===$paths['libvirt_mount'])$mounted=true;
   if(!$mounted||!is_dir($paths['libvirt']))return$unknown.': the VM definitions are not available. Enable the VM service in Settings > VM Manager.';
  }
 }
 if(!is_dir($paths['libvirt']))return null;
 $files=@scandir($paths['libvirt']);if($files===false)return$unknown;
 foreach($files as$file){
  if(!str_ends_with($file,'.xml'))continue;$text=@file_get_contents($paths['libvirt'].'/'.$file);if(!is_string($text))return$unknown;
  // A passed through SCSI device is named by host, bus, target and unit, not by a path, so no disk can be ruled out.
  if(preg_match('#<hostdev\b[^>]*\btype\s*=\s*([\'"])scsi(_host)?\1#',$text))return'The virtual machine '.substr($file,0,-4).' passes a SCSI device through, and which disk that is cannot be told';
  preg_match_all('#\s(?:dev|file)\s*=\s*([\'"])(/dev/[^\'"]+)\1#',$text,$found);
  // qemu arguments name a disk inside one value: file=/dev/...,format=raw.
  preg_match_all('#\bfile(?:name)?=(/dev/[^,\'"\s<]+)#',$text,$arguments);
  foreach([...$found[2],...$arguments[1]]as$source){
   $source=html_entity_decode($source,ENT_QUOTES|ENT_XML1);$real=realpath($paths['dev']==='/dev'?$source:$paths['dev'].substr($source,4));
   if($real!==false&&in_array(basename($real),$names,true))return'The virtual machine '.substr($file,0,-4).' uses it';
  }
 }
 return null;
}
/** A disk marked "pass through" in Unassigned Devices is kept for a virtual machine. */
function btrdDevicePassThrough(array $ctx,array $names): ?string {
 $paths=btrdDevicePaths($ctx);$marked=[];
 foreach([$paths['ud_cfg'],$paths['ud_flash_cfg']]as$file){
  if(!file_exists($file))continue;$text=@file_get_contents($file,false,null,0,1048576);$config=is_string($text)?@parse_ini_string($text,true,INI_SCANNER_RAW):false;
  if(!is_array($config))return'It cannot be checked whether the disk is in use: the settings of Unassigned Devices cannot be read';
  foreach($config as$id=>$keys)if(is_array($keys))foreach($keys as$key=>$value)if(preg_match('/^pass_through(\.|$)/D',(string)$key)&&trim((string)$value,'"\'')==='yes')$marked[]=(string)$id;
 }
 if(!$marked)return null;
 // Unassigned Devices names a disk "model_serial", as its stable links do.
 $ids=[];
 foreach(glob($paths['dev'].'/disk/by-id/*')?:[]as$link){$real=realpath($link);if($real!==false&&in_array(basename($real),$names,true))$ids[]=basename($link);}
 foreach($names as$name){$serial=btrdDeviceSerial($paths['sys'].'/class/block/'.$name);if($serial!==null&&$serial!=='')$ids[]=$serial;}
 foreach($marked as$mark)foreach($ids as$id)if(str_contains($id,$mark)||str_contains($mark,$id))return'It is marked "pass through" in Unassigned Devices ('.$mark.')';
 return null;
}
/**
 * Who else uses these disks: a process with an open descriptor, a loop device built on one, a virtual machine.
 * Null when nobody does. A check that could not be finished is a reason of its own.
 */
function btrdDeviceUsers(array $ctx,array $names,array $rdevs): ?string {
 $paths=btrdDevicePaths($ctx);$proc=$paths['proc'];$unknown='It cannot be checked whether the disk is in use';
 foreach(glob($paths['sys'].'/class/block/loop*/loop/backing_file')?:[]as$file){
  $backing=btrdSysfsText($file,4096);if($backing===null)continue;$real=realpath($backing);
  if(in_array(basename($real===false?$backing:$real),$names,true))return'The loop device '.basename(dirname($file,2)).' is built on it';
 }
 if(($reason=btrdDeviceVirtualMachine($ctx,$names))!==null)return$reason;
 if(($reason=btrdDevicePassThrough($ctx,$names))!==null)return$reason;
 // A SCSI, SAS or SATA disk can be written to through its generic node as well, which is a character device.
 $generic=[];foreach($names as$name)if(($number=btrdSysfsText($paths['sys'].'/class/block/'.$name.'/device/generic/dev',32))!==null)$generic[]=$number;
 $stat=$ctx['fd_stat']??static fn(string $link)=>@stat($link);
 $pids=@scandir($proc);if($pids===false)return$unknown;$deadline=hrtime(true)+20e9;$mounts=[];$seen=0;
 foreach($pids as$pid){
  if(!ctype_digit((string)$pid))continue;if(++$seen>BTRD_BUSY_PROCESSES||hrtime(true)>$deadline)return$unknown.': too many processes';
  $base=$proc.'/'.$pid;$links=[];
  foreach(['/fd','/map_files']as$folder){
   if($folder==='/map_files'&&!file_exists($base.$folder))continue;
   $entries=@scandir($base.$folder);if($entries===false){if(btrdBusyAlive($base))return$unknown.': process '.$pid.' cannot be inspected';continue;}
   foreach($entries as$entry)if($entry!=='.'&&$entry!=='..')$links[]=$base.$folder.'/'.$entry;
  }
  if(!$links)continue;
  $namespace=(string)@readlink($base.'/ns/mnt');$mounts[$namespace]??=btrdBusyMounts((string)@file_get_contents($base.'/mountinfo'));
  foreach($links as$link){
   $path=@readlink($link);if($path===false||preg_match('~^(socket|pipe|anon_inode):~',$path)===1)continue;
   // A file on a FUSE mount is not a device node, and a hung one must not hang the check.
   $mount=btrdBusyMountOf($mounts[$namespace],$path);if($mount!==null&&str_starts_with($mount['fs'],'fuse'))continue;
   $info=$stat($link);if($info===false)continue;
   $type=$info['mode']&0170000;$numbers=$type===0060000?$rdevs:($type===0020000?$generic:[]);
   if(in_array(btrdDeviceNumber($info['rdev']),$numbers,true))return'Process '.$pid.' ('.trim((string)@file_get_contents($base.'/comm')).') has it open';
  }
 }
 return null;
}
/** What the helper compares right before it works on a target. */
function btrdDeviceTarget(array $device): array {
 return['device'=>$device['path'],'rdev'=>$device['rdev'],'bytes'=>$device['bytes'],'serial'=>(string)($device['serial']??''),'by_id'=>(string)($device['by_id']??'')];
}
/** The helper reads samples of the target; returns the refusal [code, reason] or null. */
function btrdDeviceBlank(array $ctx,array $filesystem,array $target): ?array {
 // A web request caps a helper call at 10 s; reading a spinning disk takes longer.
 $ctx['request_scoped']=false;$ctx['execution_limits']['device-blank-check']=60;
 try{btrdExecConfined($ctx,'device-blank-check',['expected_scope'=>btrdDeviceRoots($filesystem),'payload'=>['alias'=>'source/0']+btrdDeviceTarget($target)]);}
 catch(BTRDException$error){if(in_array($error->errorCode,BTRD_DEVICE_REFUSALS,true))return[$error->errorCode,$error->getMessage()];throw$error;}
 return null;
}
/** blkid reads the chosen target only. A target with any signature is refused; nothing is ever wiped. */
function btrdDeviceSignature(array $ctx,string $path): ?string {
 // Unraid has blkid only in /sbin, and a configured process runner takes the path as it is.
 $blkid=array_values(array_filter($ctx['paths']['blkid']??['/usr/sbin/blkid','/sbin/blkid'],'is_file'))[0]??'/sbin/blkid';
 $argv=[$blkid,'-p','-o','export','--',$path];
 if(isset($ctx['process'])&&is_callable($ctx['process']))$result=($ctx['process'])($argv,'',['timeout'=>30,'max_output'=>65536]);
 else{$argv[0]=btrdTrustedRuntimeBinary($blkid);$result=btrdNativeProcess($argv,'',30);}
 // blkid exits 2 for "nothing found" and for a read error alike; only silence means nothing.
 if(trim((string)($result['stderr']??''))!=='')btrdFail('DEVICE_UNREADABLE','The target device cannot be checked for existing data');
 if(($result['exit']??null)===2)return null;
 if(($result['exit']??null)!==0)btrdFail('DEVICE_UNREADABLE','The target device cannot be checked for existing data');
 $found=[];foreach(['TYPE','PTTYPE','LABEL']as$key)if(preg_match('/^'.$key.'=(.*)$/m',(string)$result['stdout'],$match))$found[]=$match[1];
 return$found?implode(' ',$found):'an unknown signature';
}
function btrdDeviceRoots(array $filesystem): array {$root=$filesystem['root'];$root['alias']='source/0';return['roots'=>[$root]];}
function btrdDeviceReplaceStatus(array $ctx,array $filesystem): array {
 return btrdExecConfined($ctx,'device-replace-status',['expected_scope'=>btrdDeviceRoots($filesystem),'payload'=>['alias'=>'source/0']])['data'];
}
/** An interrupted replace closed while its filesystem was mounted nowhere: the kernel goes on with it at the next mount. */
function btrdDeviceReplaceLeft(array $job): bool {return $job['type']==='device-replace'&&$job['state']==='failed'&&($job['device_outcome']??null)==='unreadable';}
/** Such a job lets go once its replace is cancelled, so that a later replace of the same disks is not taken for its own. */
function btrdDeviceReplaceLetGo(array $ctx,array $filesystem,array $job,int $seconds): void {
 if(!btrdDeviceReplaceLeft($job))return;
 for($deadline=hrtime(true)+$seconds*1_000_000_000;($state=btrdDeviceReplaceStatus($ctx,$filesystem)['state'])!=='canceled';usleep(200000))if(!in_array($state,BTRD_REPLACE_ACTIVE,true)||hrtime(true)>=$deadline)return;
 btrdBalanceJobMark($ctx,$job['id'],static function(array $current): ?array{if(!btrdDeviceReplaceLeft($current))return null;$current['state']=$current['device_outcome']='cancelled';unset($current['error'],$current['error_message']);return$current;});
}
/**
 * Whether the stored job started the replace that is on the filesystem now: the source device must still be the
 * reviewed one and the disk being written the reviewed target. After a reboot or a dead worker the kernel carries the
 * copy on, and device names and numbers may have changed by then. A journal that says running proves nothing alone.
 */
function btrdDeviceOwnsReplace(array $job,string $fsid,array $members,?array $target): bool {
 if($job['type']!=='device-replace'||($job['scope']['objects'][0]['fsid']??null)!==$fsid)return false;
 $plan=$job['payload']['device_plan']??[];$disk=$plan['device']??null;
 if(!in_array($job['state'],['running','recovery_required'],true)&&!btrdDeviceReplaceLeft($job)||$target===null||!is_array($disk)||($target['bytes']??null)!==($disk['bytes']??null))return false;
 if(($disk['serial']??'')!==''?($target['serial']??null)!==$disk['serial']:($disk['by_id']??null)===null||($target['by_id']??null)!==$disk['by_id'])return false;
 foreach($members as$member)if($member['devid']===($plan['devid']??null))return($member['uuid']??null)===($plan['current']['uuid']??null);
 return false;
}
/** The Director job whose replace the kernel is working on. */
function btrdDeviceReplaceJob(array $ctx,array $filesystem,array $status): ?array {
 $target=null;foreach(btrdBlockDevices($ctx)as$row)if($row['name']===basename((string)($status['target']??'')))$target=$row;
 if($target===null)return null;
 $members=btrdDiagnostics($ctx,$filesystem)['devices'];$found=null;
 foreach(btrdStateList($ctx,'jobs')as$job)if(btrdDeviceOwnsReplace($job,$filesystem['fsid'],$members,$target)&&($found===null||$job['state']==='running'))$found=$job;
 return$found;
}
/** What an interrupted device job left behind, from the devices as they are: finished, cancelled, write_errors or not_finished. */
function btrdDeviceOutcomeCode(string $action,array $plan,array $devices,array $names,?array $status): string {
 $holds=static fn(array $d)=>!btrdDeviceMissing($d)&&in_array(basename((string)($d['path']??'')),$names,true);
 $devid=(string)($plan['devid']??'');$old=null;foreach($devices as$d)if((string)$d['devid']===$devid)$old=$d;
 if($action==='device-add')return array_filter($devices,$holds)?'finished':'not_finished';
 if($action==='device-remove')return$old===null?'finished':'not_finished';
 if($action==='device-resize')return$old!==null&&btrdDeviceVerify($action,$plan,[],$devices)?'finished':'not_finished';
 // A finished replace leaves the reviewed disk under the devid of the old one.
 if($old!==null&&$holds($old))return($status['write_errors']??null)==='0'?'finished':'write_errors';
 return$old!==null&&($status['state']??null)==='canceled'&&!array_filter($devices,$holds)?'cancelled':'not_finished';
}
/** Whether the kernel may still be at this kind of operation: its outcome is then not known yet. */
function btrdDeviceStillRunning(array $ctx,string $fsid,string $action,?array $status): bool {
 return in_array($status['state']??null,BTRD_REPLACE_ACTIVE,true)||in_array(btrdDeviceBusy($ctx,$fsid),['unknown',$action==='device-add'?'device add':BTRD_DEVICE_EXCLUSIVE[substr($action,7)]],true);
}
/** Reads the real state of an interrupted device job; nothing is changed or repeated. */
function btrdDeviceOutcome(array $ctx,array $job): string {
 if(!in_array('device-intent',array_column($job['stages'],'name'),true))return'not_started';
 $fsid=(string)($job['scope']['objects'][0]['fsid']??'');$filesystem=null;
 foreach(btrdInventoryOf($ctx,[['fsid'=>$fsid]])['filesystems']as$row)if($row['fsid']===$fsid)$filesystem=$row;
 // Mounted nowhere, it may never come back: the record then says that the result is not known.
 if($filesystem===null){if(btrdFilesystemGone($ctx,$fsid))return'unreadable';btrdFail('DEVICE_STATE_UNKNOWN','The filesystem of this job cannot be read, so what the operation did is not known');}
 $plan=$job['payload']['device_plan']??[];$disk=$plan['device']??null;$names=[];
 // The disk may have another name since the reboot: its serial or stable name and its size tell it.
 if(is_array($disk))foreach(btrdBlockDevices($ctx)as$row)if($row['bytes']===($disk['bytes']??null)&&(($disk['serial']??'')!==''?($row['serial']??null)===$disk['serial']:($disk['by_id']??null)!==null&&($row['by_id']??null)===$disk['by_id']))$names[]=$row['name'];
 $status=$job['type']==='device-replace'?btrdDeviceReplaceStatus($ctx,$filesystem):null;
 if(btrdDeviceStillRunning($ctx,$fsid,$job['type'],$status))btrdFail('DEVICE_STILL_RUNNING','The kernel is still working on this operation. Wait until it ends, or cancel it in Devices & Health.');
 return btrdDeviceOutcomeCode($job['type'],$plan,btrdDiagnostics($ctx,$filesystem)['devices'],$names,$status);
}
/** What the kernel is busy with on this filesystem, or null. A mounted filesystem that does not say is 'unknown'. */
function btrdDeviceBusy(array $ctx,string $fsid): ?string {
 $folder=btrdDevicePaths($ctx)['btrfs_sys'].'/'.$fsid;$value=btrdSysfsText($folder.'/exclusive_operation',64);
 return $value==='none'||$value===null&&!is_dir($folder)?null:$value??'unknown';
}
/** The cancellable operation a device job stands for. */
function btrdDeviceOperation(array $job): ?string {
 $operation=substr((string)$job['type'],7);return isset(BTRD_DEVICE_EXCLUSIVE[$operation])?$operation:null;
}
/** A removal or a resize ends with the system, so only a job of this boot can be the one the kernel is busy with. */
function btrdDeviceOwnJob(array $ctx,string $fsid,string $operation): ?array {
 $found=null;$boot=trim((string)@file_get_contents(btrdDevicePaths($ctx)['proc'].'/sys/kernel/random/boot_id'));
 foreach(btrdStateList($ctx,'jobs')as$job)if($boot!==''&&($job['process']['boot_id']??null)===$boot&&$job['type']==='device-'.$operation&&in_array($job['state'],['running','recovery_required'],true)&&($job['scope']['objects'][0]['fsid']??null)===$fsid&&($found===null||$job['state']==='running'))$found=$job;
 return$found;
}
/**
 * Director device operations that still run: a job with a worker, or the kernel still busy with an interrupted one.
 * $foreign names jobs whose kernel operation is known to be somebody else's.
 */
function btrdDeviceActive(array $ctx,bool $queued=false,array $foreign=[]): array {
 $active=[];$titles=['device-add'=>'Add device','device-remove'=>'Remove device','device-replace'=>'Replace device','device-resize'=>'Resize device'];
 foreach(btrdStateList($ctx,'jobs')as$job){
  if(!isset($titles[$job['type']])||!in_array($job['state'],['queued','running','recovery_required'],true)&&!btrdDeviceReplaceLeft($job)||$job['state']==='queued'&&!$queued||in_array($job['id'],$foreign,true))continue;
  if($job['state']!=='queued'){
   $busy=btrdDeviceBusy($ctx,(string)($job['scope']['objects'][0]['fsid']??''));$operation=btrdDeviceOperation($job);
   // A closed job says nothing about an operation that cannot be read: it must not hold the array for ever.
   $kernel=$busy==='unknown'&&!btrdDeviceReplaceLeft($job)||$busy!==null&&($operation===null?$busy==='device add':$busy===BTRD_DEVICE_EXCLUSIVE[$operation]);
   if(!$kernel&&($job['state']!=='running'||isset($job['process'])&&btrdRecoveryProcessQuiet($ctx,$job)))continue;
  }
  $mount=$job['payload']['device_plan']['mountpoint']??null;$active[]=$titles[$job['type']].($mount===null?'':' on '.$mount);
 }
 return$active;
}
/** A cancelled removal or shrink comes back from the kernel as ECANCELED, which btrfs prints as an error. */
function btrdDeviceCancelled(string $operation,mixed $exit,string $output): bool {
 return $exit===0||$operation!=='replace'&&str_contains($output,'Operation canceled');
}
/** Asks btrfs to stop one kind of operation on a filesystem. */
function btrdDeviceCancel(array $ctx,array $filesystem,string $operation): array {
 return btrdExecConfined($ctx,'device-'.$operation.'-cancel',['expected_scope'=>btrdDeviceRoots($filesystem),'payload'=>['alias'=>'source/0']])['data'];
}
/** The disks of unfinished device jobs, read live: a stop asks btrfs about no other. */
function btrdDeviceStopInventory(array $ctx): array {
 $refs=[];foreach(btrdStateList($ctx,'jobs')as$job)if(in_array($job['type'],BTRD_DEVICE_JOBS,true)&&(in_array($job['state'],['running','recovery_required'],true)||btrdDeviceReplaceLeft($job)))$refs[]=$job['scope']['objects'][0]??[];
 return btrdInventoryOf($ctx,$refs);
}
/**
 * Array stop: Unassigned Devices unmounts its filesystems, and the helper of a device job keeps the root open. Ask
 * btrfs to stop what it can stop; an added device is in within moments and is only waited for. A job that has not
 * reached btrfs yet finds the mark and starts nothing. An operation that cannot be proven to be a job's own is not
 * cancelled; it is returned by job id with its name.
 */
function btrdDeviceStop(array $ctx,array $inventory): array {
 $ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'director-lifecycle'];$failed=null;$foreign=[];
 foreach(btrdStateList($ctx,'jobs')as$job){
  if(!in_array($job['type'],BTRD_DEVICE_JOBS,true)||!in_array($job['state'],['running','recovery_required'],true)&&!btrdDeviceReplaceLeft($job))continue;
  try{
   // A flash that cannot be written does not keep btrfs from being asked to stop: it is told at the end.
   if($job['state']==='running')try{btrdBalanceJobMark($ctx,$job['id'],static function(array $current): ?array{if($current['state']!=='running'||($current['cancel_requested']??false)===true)return null;$current['cancel_requested']=true;return$current;});}
   catch(BTRDException$error){if($error->errorCode!=='STATE_UNAVAILABLE')throw$error;$failed??=$error;}
   $operation=btrdDeviceOperation($job);$expected=$job['scope']['objects'][0]??[];$filesystem=null;
   foreach($inventory['filesystems']??[]as$candidate)if(btrdRecoveryStableMatch($candidate['root_ref'],$expected))$filesystem=$candidate;
   if($operation===null||$filesystem===null||btrdDeviceBusy($ctx,$filesystem['fsid'])!==BTRD_DEVICE_EXCLUSIVE[$operation])continue;
   $own=$operation==='replace'?btrdDeviceReplaceJob($ctx,$filesystem,btrdDeviceReplaceStatus($ctx,$filesystem)):btrdDeviceOwnJob($ctx,$filesystem['fsid'],$operation);
   // A removal or a shrink without a living worker of its job cannot be proven to be that job's.
   if($own!==null&&$operation!=='replace'&&($own['state']!=='running'||btrdRecoveryProcessQuiet($ctx,$own)))$own=null;
   if($own===null){$foreign[$job['id']]=['replace'=>'Replace device','remove'=>'Remove device','resize'=>'Resize device'][$operation];continue;}
   if($own['id']===$job['id']){btrdDeviceCancel($ctx,$filesystem,$operation);btrdDeviceReplaceLetGo($ctx,$filesystem,$own,5);}
  }catch(Throwable$error){$failed??=$error;}
 }
 if($failed!==null)throw$failed;
 return$foreign;
}
/** What the Devices screen needs for one filesystem. */
function btrdDeviceOptions(array $ctx,array $scope): array {
 $current=btrdCurrentRef($ctx,$scope['objects'][0]);$filesystem=$current['filesystem'];
 $data=btrdDiagnostics($ctx,$filesystem);$managed=btrdUnraidManaged($ctx,$filesystem,$data['devices']);
 $result=['managed'=>$managed,'candidates'=>[],'members'=>[],'replace'=>null,'job_id'=>null,'busy'=>null];
 if($managed!==null)return$result;
 $result['candidates']=btrdBlockDevices($ctx);
 $rows=array_column($result['candidates'],null,'name');
 foreach($data['devices']as$device)if(($row=$rows[basename((string)$device['path'])]??null)!==null)$result['members'][$device['devid']]=array_intersect_key($row,array_flip(['by_id','serial','model']));
 // Replace and Remove that Review would refuse are told before a new disk is chosen and filled with zeros.
 $devices=array_column($data['devices'],null,'devid');
 foreach(array_keys($devices)as$devid)if(($no=btrdDevicePartitionRefusal($ctx,$devices,(string)$devid))!==null)$result['blocked'][$devid]=$no[1];
 $operation=array_search(btrdDeviceBusy($ctx,$filesystem['fsid']),BTRD_DEVICE_EXCLUSIVE,true);
 if($operation==='remove'||$operation==='resize')$result['busy']=['operation'=>$operation,'job_id'=>btrdDeviceOwnJob($ctx,$filesystem['fsid'],$operation)['id']??null];
 if(($ctx['capabilities']['device-replace']??false)===true){
  $result['replace']=btrdDeviceReplaceStatus($ctx,$filesystem);
  if(in_array($result['replace']['state'],BTRD_REPLACE_ACTIVE,true))$result['job_id']=btrdDeviceReplaceJob($ctx,$filesystem,$result['replace'])['id']??null;
 }
 return$result;
}
function btrdDevicePlan(array $ctx,string $action,array $scope,array $input=[]): array {
 if(!in_array($action,[...BTRD_DEVICE_JOBS,'replace-cancel'],true))btrdFail('INVALID_INPUT','Unknown device action');
 $scope=btrdScope($scope);
 if(count($scope['objects'])!==1||$scope['targets']||($scope['objects'][0]['kind']??null)!=='filesystem')return btrdOutcome(false,'FILESYSTEM_SCOPE_REQUIRED');
 $fields=['device-add'=>['device'],'device-remove'=>['devid'],'device-replace'=>['devid','device'],'device-resize'=>['devid','size'],'replace-cancel'=>[]][$action];
 if($action==='replace-cancel')btrdFields($input,['operation'],[]);else btrdFields($input,$fields,$fields);
 foreach($input as$value)if(!is_string($value)||!preg_match('/^[A-Za-z0-9._-]{1,64}$/D',$value))btrdFail('INVALID_INPUT','Invalid device selection');
 $refuse=static fn(string $code,string $reason,array $extra=[])=>btrdOutcome(false,$code,['reason'=>$reason]+$extra);
 $current=btrdCurrentRef($ctx,$scope['objects'][0]);$filesystem=$current['filesystem'];
 $data=btrdDiagnostics($ctx,$filesystem);
 $operation=$input['operation']??'replace';if($action==='replace-cancel'&&!isset(BTRD_DEVICE_EXCLUSIVE[$operation]))btrdFail('INVALID_INPUT','Unknown operation to cancel');
 $capability=$action==='replace-cancel'?'device-'.$operation:$action;$matrix=$data['capability_matrix'][$capability]??null;
 if(($matrix['available']??false)!==true||($ctx['capabilities'][$capability]??false)!==true)return$refuse('CAPABILITY_UNAVAILABLE',is_string($matrix['reason']??null)&&$matrix['reason']!==''?$matrix['reason']:'Device operations are unavailable on this platform');
 $managed=btrdUnraidManaged($ctx,$filesystem,$data['devices']);
 if($managed!==null)return$refuse('UNRAID_MANAGED',$managed);
 $evidence=['action'=>$action,'mountpoint'=>$filesystem['mountpoint'],'fsid'=>$filesystem['fsid']];
 if($action==='replace-cancel'&&$operation!=='replace'){
  if(btrdDeviceBusy($ctx,$filesystem['fsid'])!==BTRD_DEVICE_EXCLUSIVE[$operation])return$refuse('DEVICE_NOT_RUNNING','Nothing of this kind is running on this filesystem');
  if(btrdDeviceOwnJob($ctx,$filesystem['fsid'],$operation)===null)return$refuse('PROCESS_OWNERSHIP_UNPROVEN','Cannot control an operation started outside BTRFS Director');
  return btrdOutcome(true,'DEVICE_PLANNED',$evidence+['operation'=>$operation]);
 }
 if($action==='replace-cancel'){
  $status=btrdDeviceReplaceStatus($ctx,$filesystem);
  if(!in_array($status['state'],BTRD_REPLACE_ACTIVE,true))return$refuse('REPLACE_NOT_RUNNING','No replace is running on this filesystem');
  if(btrdDeviceReplaceJob($ctx,$filesystem,$status)===null)return$refuse('PROCESS_OWNERSHIP_UNPROVEN','Cannot control a replace started outside BTRFS Director');
  return btrdOutcome(true,'DEVICE_PLANNED',$evidence);
 }
 if($data['readonly'])return$refuse('FILESYSTEM_READONLY','The filesystem is mounted read-only');
 $maintenance=$data['maintenance'];
 foreach(['balance'=>'A balance is active or paused; finish or cancel it first','replace'=>'A device replace is active','scrub'=>'A scrub is running; wait for it or cancel it first']as$name=>$reason){
  if($name==='scrub'&&!isset($maintenance[$name]))continue;
  if(($maintenance[$name]['known']??false)!==true||($maintenance[$name]['active']??null)!==false)return$refuse('MAINTENANCE_BUSY',$reason);
 }
 $exclusive=btrdSysfsText(btrdDevicePaths($ctx)['btrfs_sys'].'/'.$filesystem['fsid'].'/exclusive_operation',64);
 if($exclusive===null)return$refuse('MAINTENANCE_BUSY','It cannot be read whether Btrfs is busy with another operation');
 if($exclusive!=='none')return$refuse('MAINTENANCE_BUSY','Btrfs is busy with: '.$exclusive);
 $devices=[];foreach($data['devices']as$device)$devices[$device['devid']]=$device;
 if(($degraded=btrdDeviceDegraded($action,$input['devid']??null,$devices))!==null)return$refuse('DEVICE_DEGRADED',$degraded);
 if(isset($input['devid'])){
  $old=$devices[$input['devid']]??null;if($old===null)return$refuse('DEVICE_UNAVAILABLE','The device is no longer part of this filesystem');
  $evidence['devid']=$input['devid'];
  // Only what stays put on a filesystem in use: Confirm computes this plan again and compares it.
  $evidence['current']=array_intersect_key($old,array_flip(['path','uuid','serial','total_bytes','missing']));
  $evidence['current']['missing']=btrdDeviceMissing($old);
  foreach(btrdBlockDevices($ctx)as$row)if($row['name']===basename((string)$old['path']))$evidence['current']=array_replace($evidence['current'],array_intersect_key($row,array_flip(['serial','model','by_id'])));
 }
 if(isset($input['device'])){
  $target=null;foreach(btrdBlockDevices($ctx)as$row)if($row['name']===$input['device'])$target=$row;
  if($target===null)return$refuse('DEVICE_UNAVAILABLE','The selected device is no longer present');
  if($target['refusals'])return$refuse('DEVICE_IN_USE',$target['path'].' cannot be used: '.implode('; ',$target['refusals']));
  $sys=btrdDevicePaths($ctx)['sys'];$names=[$target['name']];$rdevs=[$target['rdev']];
  foreach(glob($sys.'/class/block/'.$target['name'].'/*/partition')?:[]as$partition){$child=basename(dirname($partition));$names[]=$child;$rdevs[]=(string)btrdSysfsText($sys.'/class/block/'.$child.'/dev',32);}
  $user=btrdDeviceUsers($ctx,$names,$rdevs);if($user!==null)return$refuse('DEVICE_IN_USE',$target['path'].' cannot be used: '.$user);
  if(btrdDeviceConfirmation($target)===null)return$refuse('DEVICE_UNIDENTIFIED',$target['path'].' has no serial number and no stable name, so it cannot be told apart from another disk');
  if(($blank=btrdDeviceBlank($ctx,$filesystem,$target))!==null)return$refuse($blank[0],$blank[1]);
  $signature=btrdDeviceSignature($ctx,$target['path']);
  if($signature!==null)return$refuse('DEVICE_NOT_BLANK','This disk is not blank ('.$signature.'). A new disk, or one filled with zeros completely, is needed. Preclear leaves its signature and Clear of Unassigned Devices removes only signatures. Zeroing a disk destroys everything on it.');
  unset($target['refusals']);$evidence['device']=$target;$evidence['checked']='No known signature, samples of the disk are zero';
 }
 if($action==='device-replace'&&($warnings=btrdDeviceReplaceWarnings($data['profiles'],$data['devices'],$input['devid'])))$evidence['warnings']=$warnings;
 if($action==='device-remove'&&($no=btrdDeviceRemoveRefusal($devices,$input['devid'],$data['profiles']))!==null)return$refuse($no[0],$no[1]);
 if($action==='device-replace'&&(float)$evidence['device']['bytes']<(float)$evidence['current']['total_bytes'])return$refuse('DEVICE_TOO_SMALL','The new device is smaller than the space Btrfs uses on the old one');
 if(($action==='device-remove'||$action==='device-replace')&&($no=btrdDevicePartitionRefusal($ctx,$devices,$input['devid']))!==null)return$refuse($no[0],$no[1]);
 if(isset($evidence['current'])&&($warnings=btrdDevicePartitionWarnings($ctx,$action,$evidence['current'])))$evidence['warnings']=[...$evidence['warnings']??[],...$warnings];
 if($action==='device-resize'){
  $old=$evidence['current'];if($old['missing'])return$refuse('DEVICE_UNAVAILABLE','A missing device cannot be resized');
  $sectors=btrdSysfsText(btrdDevicePaths($ctx)['sys'].'/class/block/'.basename((string)$old['path']).'/size',20);
  if($sectors===null||!ctype_digit($sectors))return$refuse('DEVICE_UNAVAILABLE','The size of the device is unknown');
  $whole=(int)$sectors*512;$size=$input['size'];
  if($size!=='max'){
   if(!preg_match('/^[1-9][0-9]{0,18}$/D',$size))btrdFail('INVALID_INPUT','Size must be a number of bytes or max');
   if((int)$size<268435456)return$refuse('DEVICE_TOO_SMALL','The new size must be at least 256 MiB');
   if((int)$size>$whole)return$refuse('DEVICE_TOO_SMALL','The new size is larger than the device');
   if(($no=btrdDeviceResizeRefusal($devices,$input['devid'],$size,$data['profiles']))!==null)return$refuse($no[0],$no[1]);
  }
  $evidence['size']=$size;$evidence['device_bytes']=(string)$whole;
 }
 return btrdOutcome(true,'DEVICE_PLANNED',$evidence);
}
/** What the Review must see unchanged when the job starts: the exact devices, not their counters. */
function btrdDeviceIdentity(array $evidence): array {
 $current=$evidence['current']??null;
 return['fsid'=>$evidence['fsid']??null,'devid'=>$evidence['devid']??null,'uuid'=>$current['uuid']??null,'missing'=>$current['missing']??null,'device'=>$evidence['device']??null,'size'=>$evidence['size']??null];
}
/**
 * Whether the data can still be placed on the devices that stay. A lower bound: only what clearly cannot fit is
 * refused, btrfs itself decides the rest. The kernel writes new chunks in the most redundant profile a kind has, so
 * all of that kind is counted in it, and 4 GiB (a twentieth where that is less) stay free for btrfs itself.
 */
function btrdDeviceRoom(array $profiles,array $remaining): bool {
 $free=array_values(array_map(static fn($d)=>(float)($d['total_bytes']??0),$remaining));$count=count($free);
 $left=static fn(float $bytes)=>$bytes-min(4*1024**3,$bytes/20);$kinds=[];
 foreach($profiles as$row){
  if(($row['kind']??null)==='GlobalReserve')continue;
  $kind=$kinds[$row['kind']??'']??['used'=>0.0,'rank'=>0];
  $kinds[$row['kind']??'']=['used'=>$kind['used']+(float)($row['used_bytes']??0),'rank'=>max($kind['rank'],(int)array_search($row['profile']??null,BTRD_PROFILES,true))];
 }
 $raw=0.0;foreach($kinds as$kind){
  $profile=BTRD_PROFILES[$kind['rank']];
  if($kind['used']>$left(btrdSpaceRoom($profile,$free)))return false;
  $raw+=$kind['used']*match($profile){'DUP','RAID1','RAID10'=>2,'RAID1C3'=>3,'RAID1C4'=>4,'RAID5'=>$count>1?$count/($count-1):1,'RAID6'=>$count>2?$count/($count-2):1,default=>1};
 }
 return $raw<=$left((float)array_sum($free));
}
/** A finished replace that could not write everything is not a success. */
function btrdDeviceReplaceFailed(array $status): ?string {
 $errors=$status['write_errors']??null;
 if($errors==='0')return null;
 return $errors===null?'The errors of the replace cannot be read':'The replace finished with '.$errors.' write errors on the new disk. Run a Scrub, and do not format the old disk before it is clean.';
}
/**
 * The kernel skips data it cannot read from the old disk and goes on; it counts no such errors. Review says when that
 * can lose data.
 */
function btrdDeviceReplaceWarnings(array $profiles,array $devices,string $devid): array {
 $warnings=[];$degraded=false;
 foreach($devices as$device){
  if(btrdDeviceMissing($device))$degraded=true;
  if(($device['devid']??null)===$devid&&array_filter($device['errors']??[],static fn($n)=>(string)$n!=='0'))$warnings[]='The old disk has recorded errors. What cannot be read from it and has no other copy is lost.';
 }
 $single=(bool)array_filter($profiles,static fn($row)=>in_array($row['profile']??null,['single','RAID0'],true));
 if($single||$degraded)$warnings[]='Some data has no second copy: what cannot be read from the old disk is lost.';
 return$warnings;
}
/** With a device missing, only removing or replacing that one does not move the data to fewer copies. */
function btrdDeviceDegraded(string $action,?string $devid,array $devices): ?string {
 $missing=array_keys(array_filter($devices,'btrdDeviceMissing'));
 if(!$missing||in_array($action,['device-remove','device-replace'],true)&&$devid!==null&&in_array((int)$devid,$missing,true))return null;
 return'A device of this filesystem is missing (devid '.implode(', ',$missing).'). Remove or replace the missing one first.';
}
/** Removing is refused when the devices that are really there cannot take over: [code, reason] or null. */
function btrdDeviceRemoveRefusal(array $devices,string $devid,array $profiles): ?array {
 $remaining=array_filter(array_diff_key($devices,[$devid=>true]),static fn($d)=>!btrdDeviceMissing($d));
 $needed=1;$profile=null;
 foreach($profiles as$row)if((BTRD_DEVICE_MINIMUM[$row['profile']]??1)>$needed){$needed=BTRD_DEVICE_MINIMUM[$row['profile']];$profile=$row['profile'];}
 if(count($remaining)<$needed)return['DEVICE_TOO_FEW',$profile===null?'The last device of a filesystem cannot be removed':$profile.' needs at least '.$needed.' devices. Convert the profile first, outside BTRFS Director (btrfs balance start -dconvert/-mconvert), or replace the device.'];
 if(!btrdDeviceRoom($profiles,$remaining))return['NO_SPACE','The other devices do not have room for the data of this one'];
 return null;
}
/** A shrink that clearly cannot hold the data: the same lower bound as for a Remove, with the new size. */
function btrdDeviceResizeRefusal(array $devices,string $devid,string $size,array $profiles): ?array {
 if($size==='max'||(float)$size>=(float)($devices[$devid]['total_bytes']??0))return null;
 $devices[$devid]['total_bytes']=$size;
 return btrdDeviceRoom($profiles,array_filter($devices,static fn($d)=>!btrdDeviceMissing($d)))?null:['NO_SPACE','The new size leaves no room for the data of this filesystem'];
}
function btrdDeviceOnPartition(array $ctx,array $device): bool {
 return!btrdDeviceMissing($device)&&is_file(btrdDevicePaths($ctx)['sys'].'/class/block/'.basename((string)($device['path']??'')).'/partition');
}
/** What Review says when a member on a partition is taken away. */
function btrdDevicePartitionWarnings(array $ctx,string $action,array $device): array {
 return in_array($action,['device-remove','device-replace'],true)&&btrdDeviceOnPartition($ctx,$device)?['Unassigned Devices binds automount and the mount point to the disk. Check both for the remaining disk, otherwise the path can be missing after a reboot.']:[];
}
/** Unassigned Devices mounts a disk without a partition table by no means, so one member stays on a partition. */
function btrdDevicePartitionRefusal(array $ctx,array $devices,string $devid): ?array {
 if(!btrdDeviceOnPartition($ctx,$devices[$devid]??[]))return null;
 foreach(array_diff_key($devices,[$devid=>true])as$device)if(btrdDeviceOnPartition($ctx,$device))return null;
 return['DEVICE_LAST_PARTITION','This is the only member on a partition. Without one, Unassigned Devices could not mount the filesystem again. To move to another disk, format it in Unassigned Devices and copy the data to it, or replicate it there with BTRFS Director.'];
}
/** btrfs-progs reports the kernel's refusal as text; the frequent ones get a code the screens explain. */
function btrdDeviceError(string $output): string {
 foreach(['DEVICE_TOO_FEW'=>'/unable to go below|cannot remove the last|minimum (number of )?devices/i','NO_SPACE'=>'/no space left|not enough (free )?space/i','DEVICE_NOT_BLANK'=>'/appears to contain|contains? (an existing )?filesystem|use the -f/i','MAINTENANCE_BUSY'=>'/operation (is )?in progress/i','DEVICE_TOO_SMALL'=>'/too small|smaller than/i','IDENTITY_CHANGED'=>'/not the reviewed disk/']as$code=>$pattern)if(preg_match($pattern,$output))return$code;
 return'DEVICE_FAILED';
}
/** Read-back of the finished operation: the filesystem itself must show what was reviewed. */
function btrdDeviceVerify(string $action,array $plan,array $before,array $after): bool {
 $devices=[];foreach($after as$device)$devices[$device['devid']]=$device;
 $named=static fn(array $device,string $name)=>!btrdDeviceMissing($device)&&basename((string)$device['path'])===$name;
 if($action==='device-add'){foreach($devices as$id=>$device)if($named($device,$plan['device']['name']))return count($after)===count($before)+1;return false;}
 if($action==='device-remove')return!isset($devices[$plan['devid']])&&count($after)===count($before)-1;
 $device=$devices[$plan['devid']]??null;if($device===null)return false;
 if($action==='device-replace')return$named($device,$plan['device']['name'])&&count($after)===count($before);
 $want=(int)($plan['size']==='max'?$plan['device_bytes']:$plan['size']);
 // Btrfs rounds a size down to its sector size.
 return abs((int)$device['total_bytes']-$want)<65536&&(int)$device['total_bytes']<=$want;
}
function btrdDevice(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,[...BTRD_DEVICE_JOBS,'replace-cancel']);
 $action=$job['type'];$input=$job['payload']['device']??[];
 $plan=btrdDevicePlan($ctx,$action,$job['scope'],$input);
 $refused=static fn(string $code,string $message)=>['ok'=>false,'effect'=>false,'code'=>$code,'message'=>$message,'evidence'=>['verified'=>false]];
 if(!$plan['ok'])return$refused($plan['code'],(string)($plan['evidence']['reason']??''));
 $evidence=$plan['evidence'];
 if(btrdCanonical(btrdDeviceIdentity($evidence))!==btrdCanonical(btrdDeviceIdentity($job['payload']['device_plan']??[])))return$refused('IDENTITY_CHANGED','The devices changed since the review');
 $filesystem=btrdCurrentRef($ctx,$job['scope']['objects'][0])['filesystem'];
 $payload=['alias'=>'source/0'];
 if(isset($evidence['devid']))$payload['devid']=$evidence['devid'];
 if(isset($evidence['device']))$payload+=btrdDeviceTarget($evidence['device']);
 if(isset($evidence['size']))$payload['size']=$evidence['size'];
 $operation=$action==='replace-cancel'?($evidence['operation']??'replace'):null;$helper=$operation===null?$action:'device-'.$operation.'-cancel';
 $before=btrdDiagnostics($ctx,$filesystem)['devices'];
 // An array stop that came while the disks were being checked: nothing is started any more.
 if($operation===null&&(btrdStateRead($ctx,'jobs',$job['id'])['cancel_requested']??false)===true)return['job_state'=>'cancelled']+btrdOutcome(true,'DEVICE_CANCELLED',['verified'=>true,'objects'=>[$filesystem['root_ref']]]);
 btrdJobCheckpoint($ctx,$job['id'],'device-intent',['operation'=>$action,'plan'=>btrdDeviceIdentity($evidence)]);
 // The mark tells the replace job that its end was asked for; a replace the kernel aborts by itself is a failure.
 if($operation!==null&&($running=$operation==='replace'?btrdDeviceReplaceJob($ctx,$filesystem,btrdDeviceReplaceStatus($ctx,$filesystem)):btrdDeviceOwnJob($ctx,$filesystem['fsid'],$operation))!==null)btrdBalanceJobMark($ctx,$running['id'],static function(array $current): ?array{if($current['state']!=='running')return null;$current['cancel_requested']=true;return$current;});
 try{$reply=btrdExecConfined($ctx,$helper,['expected_scope'=>btrdDeviceRoots($filesystem),'payload'=>$payload])['data'];}
 catch(BTRDException$error){if(in_array($error->errorCode,BTRD_DEVICE_REFUSALS,true))return$refused($error->errorCode,$error->getMessage());throw$error;}
 $exit=$reply['exit']??null;$output=trim((string)($reply['output']??''));
 if($operation!==null){
  if(!btrdDeviceCancelled($operation,$exit,$output))return$refused($operation==='replace'?'REPLACE_NOT_RUNNING':'DEVICE_NOT_RUNNING',$output);
  // The kernel answers the cancel before the work has wound down.
  $over=static fn(): bool=>$operation==='replace'?!in_array(btrdDeviceReplaceStatus($ctx,$filesystem)['state'],BTRD_REPLACE_ACTIVE,true):!in_array(btrdDeviceBusy($ctx,$filesystem['fsid']),[BTRD_DEVICE_EXCLUSIVE[$operation],'unknown'],true);
  for($deadline=hrtime(true)+30_000_000_000;!($stopped=$over())&&hrtime(true)<$deadline;)usleep(200000);
  if($stopped&&$running!==null)btrdDeviceReplaceLetGo($ctx,$filesystem,$running,0);
  return btrdOutcome(true,$operation==='replace'?'REPLACE_CANCELLED':'DEVICE_CANCELLED',['verified'=>$stopped,'objects'=>[$filesystem['root_ref']]]);
 }
 $after=btrdDiagnostics($ctx,$filesystem)['devices'];
 $result=['objects'=>[$filesystem['root_ref']],'devices'=>array_map(static fn($d)=>array_intersect_key($d,array_flip(['devid','path','total_bytes','missing'])),$after)];
 $verified=btrdDeviceVerify($action,$evidence,$before,$after);
 $same=static fn(array $list)=>array_map(static fn($d)=>[$d['devid'],$d['path'],$d['total_bytes']],$list);
 // A cancel that was asked for and left devices and sizes as they were.
 if(!$verified&&$action!=='device-add'&&$same($before)===$same($after)&&(btrdStateRead($ctx,'jobs',$job['id'])['cancel_requested']??false)===true&&($action!=='device-replace'||btrdDeviceReplaceStatus($ctx,$filesystem)['state']==='canceled'))return['job_state'=>'cancelled']+btrdOutcome(true,$action==='device-replace'?'REPLACE_CANCELLED':'DEVICE_CANCELLED',['verified'=>true]+$result);
 if($exit!==0||!$verified&&$action==='device-replace'){
  // A refused or aborted btrfs command leaves the membership as it was. Anything else needs a look.
  return['ok'=>false,'effect'=>$same($before)!==$same($after),'code'=>btrdDeviceError($output),'message'=>$output,'evidence'=>['verified'=>false]+$result];
 }
 if($action==='device-replace'&&($failure=btrdDeviceReplaceFailed(btrdDeviceReplaceStatus($ctx,$filesystem)))!==null)return['ok'=>false,'effect'=>true,'code'=>'REPLACE_WRITE_ERRORS','message'=>$failure,'evidence'=>['verified'=>false]+$result];
 // Read-back of the identity: the new member must still be the disk that was reviewed.
 if(isset($evidence['device'])){
  $now=null;foreach(btrdBlockDevices($ctx)as$row)if($row['name']===$evidence['device']['name'])$now=$row;
  if($now===null||btrdDeviceTarget($now)!==btrdDeviceTarget($evidence['device']))return['ok'=>false,'effect'=>true,'code'=>'IDENTITY_CHANGED','message'=>'The new member is not the reviewed disk','evidence'=>['verified'=>false]+$result];
 }
 return btrdOutcome(true,'DEVICE_CHANGED',['verified'=>$verified]+$result);
}

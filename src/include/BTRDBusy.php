<?php
declare(strict_types=1);
/**
 * What uses a subvolume right now, as ZFSMDestroyBusy.php reports it. Btrfs gives every subvolume its own st_dev,
 * so open files are matched by that, and bind mounts by the filesystem device and the root path in mountinfo.
 * A target is ['path'=>live path, 'device'=>major:minor, 'root'=>path inside the filesystem, 'user_path'=>path below /mnt/user,
 * 'folder'=>the target is an ordinary folder inside a subvolume].
 * Almost every container and Samba on Unraid reach the disk through /mnt/user, where the kernel holder is shfs.
 * Those files are matched by path, and nothing on a FUSE mount is ever touched: a hung one must not hang the scan.
 */
const BTRD_BUSY_PROCESSES=20000;
/** As zfsmProtectedProcessNames(): shared daemons, where stopping one would affect far more than this subvolume. */
const BTRD_PROTECTED_PROCESSES=['init','systemd','php','php-fpm','php-fpm8','emhttpd','nginx','zfs','zpool','shfs','dockerd','containerd','containerd-shim','containerd-shim-runc-v2','libvirtd','virtlogd','qemu-system-x86','smbd','nmbd','winbindd','nfsd','rpc.mountd','rpc.statd','rpcbind','sshd','crond','cron','udevd','mover'];
/** Boot-relative start time (field 22) distinguishes a reused PID from the reviewed process. */
function btrdProcessStartTime(int $pid): ?string {
 $raw=@file_get_contents('/proc/'.$pid.'/stat');if(!is_string($raw)||($close=strrpos($raw,')'))===false)return null;return explode(' ',substr($raw,$close+2))[19]??null;
}
/** A process of one of our own jobs: the helper, or anything started by it (btrfs, btrbk, rsync). */
function btrdBusyOurs(int $pid): bool {
 for($depth=0;$pid>1&&$depth<64;$depth++){$raw=(string)@file_get_contents('/proc/'.$pid.'/stat');$close=(int)strrpos($raw,')');
  if(str_contains($raw,' (btrd-fs)')||str_contains("\0".(string)@file_get_contents('/proc/'.$pid.'/environ'),"\0BTRD_JOB_ID="))return true;$pid=(int)(explode(' ',substr($raw,$close+2))[1]??0);}
 return false;
}
/** The mount that holds a path as one mount namespace sees it: the longest mount point, the last one stacked there. */
function btrdBusyMountOf(array $mounts,string $path): ?array {
 $found=null;foreach($mounts as$mount){$point=rtrim($mount['path'],'/');if(($path===$mount['path']||str_starts_with($path,$point.'/'))&&($found===null||strlen($point)>=strlen(rtrim($found['path'],'/'))))$found=$mount;}
 return$found;
}
/** One link of a process. The mount is decided from the link text; on a FUSE mount the file is not stat'ed. */
function btrdBusyRef(array $mounts,array $devs,string $kind,string $link,string $path,Closure $stat): ?array {
 if(preg_match('~^(socket|pipe|anon_inode):~',$path)===1)return null;$mount=btrdBusyMountOf($mounts,$path);
 if($mount!==null&&str_starts_with($mount['fs'],'fuse'))return$mount['fs']==='fuse.shfs'?['kind'=>$kind,'shfs'=>true,'path'=>$path]:null;
 // stat() of the link reaches the file itself; the maps file would name the device of the filesystem, not of the subvolume.
 $info=$stat($link);return$info!==false&&isset($devs[$info['dev']])?['kind'=>$kind,'dev'=>$info['dev'],'path'=>$path]:null;
}
/** A process that ended or is a zombie holds nothing; any other unreadable one leaves the answer unknown. */
function btrdBusyAlive(string $base): bool {
 $stat=@file_get_contents($base.'/stat');return is_string($stat)&&!in_array(substr($stat,(int)strrpos($stat,')')+2,1),['Z','X'],true);
}
function btrdBusyScan(array $ctx,array $paths): array {
 // A count of sizes would be named as a user of the subvolume.
 if(function_exists('btrdSizeYield'))btrdSizeYield($ctx);
 if(isset($ctx['busy_scan']))return($ctx['busy_scan'])($paths);
 $scan=['devs'=>[],'self'=>(string)@readlink('/proc/self/ns/mnt'),'mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>[]];clearstatcache();$devs=[];
 foreach($paths as$path){$stat=@stat($path);if($stat===false){$scan['warnings'][]='Cannot read '.$path;continue;}$devs[$stat['dev']]=true;}$scan['devs']=array_keys($devs);
 $deadline=hrtime(true)+15e9;$count=0;$mounts=[];$stat=static fn(string $link)=>@stat($link);$handle=@opendir('/proc');if($handle===false){$scan['warnings'][]='Process list unavailable';return$scan;}
 while(($pid=readdir($handle))!==false){
  if(!ctype_digit($pid))continue;if(++$count>BTRD_BUSY_PROCESSES||hrtime(true)>$deadline){$scan['warnings'][]='Process scan limit reached';break;}
  $base='/proc/'.$pid;$namespace=@readlink($base.'/ns/mnt');if($namespace===false){if(btrdBusyAlive($base))$scan['warnings'][]='Cannot inspect process '.$pid;continue;}
  if(!isset($scan['mountinfo'][$namespace])){$text=@file_get_contents($base.'/mountinfo');if($text===false){if(btrdBusyAlive($base))$scan['warnings'][]='Cannot read mounts of process '.$pid;continue;}$scan['mountinfo'][$namespace]=$text;}
  $links=['cwd'=>[$base.'/cwd'],'root'=>[$base.'/root'],'open_file'=>[],'map'=>[]];
  foreach(['open_file'=>'/fd','map'=>'/map_files']as$kind=>$folder){$names=@scandir($base.$folder);if($names===false){if(btrdBusyAlive($base))$scan['warnings'][]='Cannot read '.$folder.' of process '.$pid;continue;}foreach($names as$name)if($name!=='.'&&$name!=='..')$links[$kind][]=$base.$folder.'/'.$name;}
  $mounts[$namespace]??=btrdBusyMounts($scan['mountinfo'][$namespace]);
  $refs=[];foreach($links as$kind=>$list)foreach($list as$link){$path=@readlink($link);if($path===false)continue;$ref=btrdBusyRef($mounts[$namespace],$devs,$kind,$link,$path,$stat);if($ref!==null)$refs[]=$ref;}
  $scan['processes'][]=['pid'=>(int)$pid,'start'=>btrdProcessStartTime((int)$pid),'command'=>trim((string)@file_get_contents($base.'/comm')),'namespace'=>$namespace,'container'=>preg_match('~(?:/docker/|docker-)([a-f0-9]{64})(?:/|\.|$)~m',(string)@file_get_contents($base.'/cgroup'),$match)?$match[1]:null,'job'=>$refs!==[]&&btrdBusyOurs((int)$pid),'refs'=>$refs];
 }
 closedir($handle);
 $backing=[];foreach(glob('/sys/block/loop*/loop/backing_file')?:[]as$file)$backing[]=['loop_device',basename(dirname($file,2)),trim((string)@file_get_contents($file))];
 foreach(array_slice(explode("\n",trim((string)@file_get_contents('/proc/swaps'))),1)as$line){$swap=preg_split('/\s+/',$line);if(($swap[1]??'')==='file')$backing[]=['swap_file','swap',$swap[0]];}
 foreach($backing as[$kind,$name,$path]){$ref=btrdBusyRef($mounts[$scan['self']]??[],$devs,$kind,$path,$path,$stat);if($ref!==null)$scan['loops'][]=['name'=>$name]+$ref;}
 return$scan;
}
function btrdBusyMounts(string $text): array {
 $decode=static fn(string $value)=>preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$value);$mounts=[];
 foreach(explode("\n",trim($text))as$line){$parts=explode(' - ',$line,2);if(count($parts)!==2)continue;$left=explode(' ',$parts[0]);if(count($left)<6)continue;$mounts[]=['id'=>$left[0],'device'=>$left[2],'root'=>$decode($left[3]),'path'=>$decode($left[4]),'fs'=>explode(' ',$parts[1])[0]];}
 return$mounts;
}
function btrdContainerNames(array $ctx,array $scan): array {
 if(!array_filter(array_column($scan['processes'],'container')))return[];
 $argv=['/usr/bin/docker','ps','--no-trunc','--format','{{.ID}} {{.Names}}'];$names=[];
 try{$result=isset($ctx['process'])?($ctx['process'])($argv,'',['timeout'=>3,'max_output'=>1048576]):btrdNativeProcess($argv,'',3,['cancel'=>false]);}catch(Throwable){return[];}
 if(($result['exit']??1)===0)foreach(explode("\n",trim((string)($result['stdout']??'')))as$line){$parts=explode(' ',$line,2);if(count($parts)===2)$names[$parts[0]]=$parts[1];}
 return$names;
}
/** Blockers are users of the subvolume; viewers are containers that only see the folder and are named as advice. */
function btrdBusyReport(array $target,array $scan,array $names=[]): array {
 $blockers=[];$viewers=[];$owners=[];$seen=[];$devs=array_flip($scan['devs']);$path=rtrim($target['path'],'/');
 $under=static fn(string $value,string $base)=>$value===$base||str_starts_with($value,rtrim($base,'/').'/');
 $lists=[];$mountsOf=static function(string $namespace)use($scan,&$lists): array{return$lists[$namespace]??=btrdBusyMounts($scan['mountinfo'][$namespace]??'');};
 // A path on /mnt/user counts only when the file it names exists on this subvolume; other disks share the same tree.
 $ours=static function(string $namespace,string $seen)use($mountsOf,$target,$path,$under): bool{
  $mount=btrdBusyMountOf($mountsOf($namespace),$seen);if($target['user_path']===null||$mount===null||$mount['fs']!=='fuse.shfs')return false;
  $share=rtrim($mount['root'],'/').substr($seen,strlen(rtrim($mount['path'],'/')));return$under($share,$target['user_path'])&&@lstat($path.substr($share,strlen($target['user_path'])))!==false;
 };
 // A folder shares its st_dev with the whole subvolume, so the path has to prove that a file is inside. A path
 // that no mount of this filesystem holds stays: it is not known to be elsewhere.
 $within=static function(string $namespace,string $seen)use($mountsOf,$target,$under): bool{
  if(!($target['folder']??false))return true;
  // The kernel marks a deleted file by a suffix, which a real name may also end with.
  foreach([$seen,preg_replace('/ \(deleted\)$/D','',$seen)]as$name){$mount=btrdBusyMountOf($mountsOf($namespace),$name);if($mount===null||$mount['device']!==$target['device']||$under(rtrim($mount['root'],'/').substr($name,strlen(rtrim($mount['path'],'/'))),$target['root']))return true;}
  return false;
 };
 $real=false;
 $who=static function(?array $process)use($names): array{
  if($process===null)return['name'=>'host'];$row=['name'=>$process['command'],'pid'=>$process['pid'],'start'=>$process['start'],'command'=>$process['command']];
  if($process['container']!==null)$row['name']=$row['container']=$names[$process['container']]??substr($process['container'],0,12);if($process['job']??false)$row['job']=true;return$row;
 };
 foreach($scan['processes']as$process){$owners[$process['namespace']]??=$process;foreach($process['refs']as$ref){
  if($ref['shfs']??false){if(!$ours($process['namespace'],$ref['path']))continue;$real=true;}elseif(!isset($devs[$ref['dev']])||!$within($process['namespace'],$ref['path']))continue;
  if(isset($seen[$process['pid'].' '.$ref['kind']]))continue;$seen[$process['pid'].' '.$ref['kind']]=true;$blockers[]=['kind'=>$ref['kind']]+$who($process)+['detail'=>$ref['path']];
 }}
 foreach($scan['mountinfo']as$namespace=>$text){
  $self=$namespace===$scan['self'];$process=$self?null:($owners[$namespace]??null);
  foreach(btrdBusyMounts($text)as$mount){
   $same=$mount['fs']==='btrfs'&&$mount['device']===$target['device'];
   if($same&&$under($mount['root'],$target['root']))$blockers[]=['kind'=>'bind_mount']+$who($process)+['detail'=>$mount['path']];
   elseif($self){if(str_starts_with($mount['path'],$path.'/'))$blockers[]=['kind'=>'nested_mount']+$who(null)+['detail'=>$mount['path']];}
   elseif(($process['container']??null)!==null){
    $share=$mount['fs']==='fuse.shfs'&&$target['user_path']!==null&&($under($target['user_path'],$mount['root'])||$under($mount['root'],$target['user_path']));
    if($share||($same&&$under($target['root'],$mount['root']))){$row=$who($process);$viewers[$row['name']]??=['kind'=>'viewer']+$row+['detail'=>$mount['path'].' is '.($share?'/mnt/user'.rtrim($mount['root'],'/'):'a parent folder of it')];}
   }
  }
 }
 foreach($scan['loops']as$loop){if($loop['shfs']??false){if(!$ours($scan['self'],$loop['path']))continue;$real=true;}elseif(!isset($devs[$loop['dev']])||!$within($scan['self'],$loop['path']))continue;$blockers[]=['kind'=>$loop['kind']??'loop_device','name'=>$loop['name'],'detail'=>$loop['path']];}
 // With the real holder named, the shfs row that stands for it says nothing more.
 if($real)$blockers=array_values(array_filter($blockers,static fn($row)=>($row['command']??null)!=='shfs'||isset($row['container'])));
 foreach($scan['warnings']as$warning)$blockers[]=['kind'=>'scan_incomplete','name'=>'host','detail'=>$warning];
 // A container that already blocks is not also only a viewer.
 foreach($blockers as$row)unset($viewers[$row['name']]);
 return['blockers'=>$blockers,'viewers'=>array_values($viewers)];
}
function btrdBusy(array $ctx,array $target,array $paths): array {$scan=btrdBusyScan($ctx,$paths);return btrdBusyReport($target,$scan,btrdContainerNames($ctx,$scan));}
/**
 * The busy report of one resolved subvolume, or of one folder in it, and everything nested there; used by delete,
 * rollback and the folder actions.
 */
function btrdSubvolumeBusy(array $ctx,array $current,string $folder=''): array {
 $filesystem=$current['filesystem'];$relative=isset($current['ref']['kind'])?'':btrdPathTokenDecode($current['ref']['path_token']);if($folder!=='')$relative=ltrim($relative.'/'.$folder,'/');$mountpoint=rtrim($filesystem['mountpoint'],'/');$path=$mountpoint.($relative===''?'':'/'.$relative);
 $paths=[$path];foreach($filesystem['subvolumes']as$row){$inner=btrdPathTokenDecode($row['ref']['path_token']);if($inner!==$relative&&($relative===''||str_starts_with($inner,$relative.'/')))$paths[]=$mountpoint.'/'.$inner;}
 $mounted='/';foreach(btrdBusyMounts((string)@file_get_contents('/proc/self/mountinfo'))as$mount)if($mount['path']===$filesystem['mountpoint'])$mounted=$mount['root'];
 return['path'=>$path]+btrdBusy($ctx,['path'=>$path,'device'=>$filesystem['device'],'root'=>rtrim(rtrim($mounted,'/').'/'.$relative,'/')?:'/','user_path'=>preg_match('~^/mnt/(?!user0?/)[^/]+(/.+)$~D',$path,$match)?$match[1]:null,'folder'=>$folder!==''],$paths);
}
/**
 * As zfsmDestroyStoppableBlockers(): host processes whose working directory or open file holds the subvolume.
 * A container, a shared daemon and our own jobs stay with their owner, judged over all rows of the process.
 * Samba renames its children ("smbd[<client address>", "smbd-notifyd"), so the name alone would let a client session through.
 */
function btrdStoppable(array $blockers): array {
 $own=[getmypid(),function_exists('posix_getppid')?posix_getppid():0];$excluded=[];$rows=[];
 foreach($blockers as$row){
  $pid=$row['pid']??null;if(!is_int($pid))continue;
  if(isset($row['container'])||($row['job']??false)||in_array($row['command']??'',BTRD_PROTECTED_PROCESSES,true)||preg_match('~^(?:smbd|wb)[\[:-]~',(string)($row['command']??''))===1){$excluded[$pid]=true;continue;}
  if(($row['kind']!=='cwd'&&$row['kind']!=='open_file')||$pid<=1||in_array($pid,$own,true)||!is_string($row['start']??null))continue;
  $rows[$pid.':'.$row['start']]=['pid'=>$pid,'start'=>$row['start'],'command'=>(string)$row['command']];
 }
 return array_values(array_filter($rows,static fn($row)=>!isset($excluded[$row['pid']])));
}
/** The processes of a Stop processes request, keyed pid:start. */
function btrdStopRequest(mixed $list): array {
 if(!is_array($list)||!array_is_list($list)||!$list||count($list)>64)btrdFail('INVALID_INPUT','Select between 1 and 64 reviewed processes');$out=[];
 foreach($list as$item){if(!is_array($item))btrdFail('INVALID_INPUT','Invalid process selection');btrdFields($item,['pid','start'],['pid','start']);
  if(!is_int($item['pid'])||$item['pid']<2||!is_string($item['start'])||preg_match('/^[0-9]{1,20}$/D',$item['start'])!==1)btrdFail('INVALID_INPUT','Invalid process selection');$out[$item['pid'].':'.$item['start']]=$item;}
 return$out;
}
/** SIGTERM to each reviewed process that a fresh scan still shows as a holder with an unchanged start time. */
function btrdStopProcesses(array $ctx,array $requested,array $stoppable,string $target): array {
 if(!isset($ctx['process_kill'])&&!function_exists('posix_kill'))btrdFail('CAPABILITY_UNAVAILABLE','Stopping processes is unavailable on this system; stop them through their owner');
 $start=$ctx['process_start']??'btrdProcessStartTime';$kill=$ctx['process_kill']??static fn(int $pid)=>@posix_kill($pid,15);
 $holders=[];foreach($stoppable as$row)$holders[$row['pid'].':'.$row['start']]=$row;$answer=['succeeded'=>[],'failed'=>[]];
 foreach($requested as$key=>$process){
  $pid=$process['pid'];$row=$holders[$key]??null;
  if($row===null||$start($pid)!==$row['start']){$answer['failed'][]='Not stopped: PID '.$pid.' no longer holds '.$target.' or is a different process now.';continue;}
  if(!$kill($pid)){$answer['failed'][]='Unable to signal '.$row['command'].' (PID '.$pid.')';continue;}
  $answer['succeeded'][]='Sent SIGTERM to '.$row['command'].' (PID '.$pid.')';btrdAudit($ctx,['action'=>'process-stopped','pid'=>$pid,'command'=>$row['command'],'target'=>$target]);
 }
 return$answer;
}

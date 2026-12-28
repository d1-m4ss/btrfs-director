<?php
declare(strict_types=1);
/*
 * Who uses a subvolume: SMB, NFS, Docker and VM references. Read-only. Ported from ZFSMUsage.php and
 * ZFSMUsageOwnership.php of ZFS Director; ambiguity never becomes absence. No service output is logged.
 * The difference is how a path is assigned: a Btrfs subvolume is a directory of its filesystem, so a
 * configured path is translated to its place inside the filesystem through the deepest live mount.
 */
function btrdUsageResult(string $status,string $reason='',?array $entries=null): array {return['status'=>$status,'entries'=>$entries,'reason'=>$reason];}
function btrdUsageTool(string $name): ?string {
 $paths=['docker'=>['/usr/bin/docker','/usr/local/bin/docker'],'virsh'=>['/usr/bin/virsh','/usr/sbin/virsh'],'getfattr'=>['/usr/bin/getfattr','/bin/getfattr']];
 foreach($paths[$name]??[]as$path){
  $resolved=realpath($path);if($resolved===false||!is_executable($resolved))continue;
  $stat=@lstat($resolved);if(!$stat||($stat['mode']&0170000)!==0100000||(int)$stat['uid']!==0||($stat['mode']&0022)!==0)continue;
  $trusted=true;
  for($parent=dirname($resolved);;$parent=dirname($parent)){
   $stat=@lstat($parent);if(!$stat||($stat['mode']&0170000)!==0040000||(int)$stat['uid']!==0||($stat['mode']&0022)!==0){$trusted=false;break;}
   if($parent==='/')break;
  }
  if($trusted)return$resolved;
 }
 return null;
}
/** Bound stdout and stderr together, wall time and argv; never invoke a shell. */
function btrdUsageProcess(string $tool,array $args,float $deadline): array {
 if(count($args)>140||(hrtime(true)/1e9)>=$deadline)return['code'=>-1,'output'=>''];
 $pipes=[];$process=@proc_open(array_merge([$tool],$args),[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,null,null,['bypass_shell'=>true]);
 if(!is_resource($process))return['code'=>-1,'output'=>''];
 fclose($pipes[0]);stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);
 $output='';$size=0;$code=-1;
 try{
  while(true){
   foreach([1,2]as$index){
    $chunk=fread($pipes[$index],65536);
    if($chunk===false)throw new RuntimeException('Read failed');
    $size+=strlen($chunk);
    if($size>524288)throw new RuntimeException('Output limit');
    if($index===1)$output.=$chunk;
   }
   $state=proc_get_status($process);
   if(!$state['running']){$code=$state['exitcode'];break;}
   if((hrtime(true)/1e9)>=$deadline)throw new RuntimeException('Metadata deadline');
   usleep(10000);
  }
  foreach([1,2]as$index){
   $tail=stream_get_contents($pipes[$index],524289-$size);
   if($tail===false)throw new RuntimeException('Read failed');
   $size+=strlen($tail);if($size>524288)throw new RuntimeException('Output limit');
   if($index===1)$output.=$tail;
  }
 }catch(Throwable){@proc_terminate($process,9);$code=-1;$output='';}
 finally{fclose($pipes[1]);fclose($pipes[2]);$closed=proc_close($process);if($code<0&&$output!=='')$code=$closed;}
 return['code'=>$code,'output'=>$output];
}
function btrdUsageLexicalPath(mixed $path): bool {
 if(!is_string($path)||strlen($path)>4096||!str_starts_with($path,'/')||$path==='/'||preg_match('/[\x00-\x1F\x7F]/',$path))return false;
 foreach(explode('/',substr($path,1))as$part)if($part===''||$part==='.'||$part==='..')return false;
 return true;
}
function btrdUsageHasSymlink(string $path): bool {
 $current='';foreach(explode('/',trim($path,'/'))as$part){if($part===''||$part==='.'||$part==='..')return true;$current.='/'.$part;if(is_link($current))return true;}return false;
}
function btrdUsageSafePath(mixed $path): bool {return btrdUsageLexicalPath($path)&&!btrdUsageHasSymlink($path)&&realpath($path)===$path;}
function btrdUsageReadFile(string $path): array {
 if(!file_exists($path))return['status'=>'unavailable','reason'=>'Generated service configuration is unavailable'];
 if(btrdUsageHasSymlink($path)||realpath($path)!==$path)return['status'=>'error','reason'=>'Service configuration path is not trusted'];
 clearstatcache(true,$path);$stat=@lstat($path);
 if(!$stat||($stat['mode']&0170000)!==0100000||$stat['size']>524288)return['status'=>'error','reason'=>'Service configuration exceeds the read limit or is not a regular file'];
 $handle=@fopen($path,'rb');if(!$handle)return['status'=>'error','reason'=>'Service configuration cannot be read'];
 try{$opened=fstat($handle);$content=stream_get_contents($handle,524289);}finally{fclose($handle);}
 if(!$opened||$opened['dev']!==$stat['dev']||$opened['ino']!==$stat['ino']||!is_string($content)||strlen($content)>524288||btrdUsageHasSymlink($path))return['status'=>'error','reason'=>'Service configuration changed or exceeded its read limit'];
 return['status'=>'known','content'=>$content];
}
function btrdUsageParseMounts(mixed $text): array {
 if(!is_string($text)||$text===''||strlen($text)>524288)return[];
 $mounts=[];
 $decode=static fn($value)=>preg_replace_callback('/\\\\([0-7]{3})/',static fn($match)=>chr(octdec($match[1])),$value);
 foreach(explode("\n",rtrim($text,"\n"))as$line){
  $halves=explode(' - ',$line,2);if(count($halves)!==2)return[];
  $left=explode(' ',$halves[0]);$right=explode(' ',$halves[1]);
  if(count($left)<6||count($right)<2||!ctype_digit($left[0])||!ctype_digit($left[1]))return[];
  $mounts[]=['id'=>$left[0],'parent'=>$left[1],'root'=>$decode($left[3]),'path'=>rtrim($decode($left[4]),'/')?:'/','fs'=>$right[0],'source'=>$decode($right[1])];
  if(count($mounts)>4096)return[];
 }
 return$mounts;
}
/** Device names of one mounted Btrfs filesystem: another member of a pool is the same filesystem. */
function btrdUsageMember(string $source,string $fsid): bool {
 $actual=realpath($source);return$actual!==false&&file_exists('/sys/fs/btrfs/'.$fsid.'/devices/'.basename($actual));
}
function btrdUsageIO(array $overrides=[]): array {
 $deadline=min((hrtime(true)/1e9)+4.0,$overrides['deadline']??INF);
 return array_replace(['deadline'=>$deadline,'tool'=>'btrdUsageTool','read'=>'btrdUsageReadFile','stat'=>static fn($p)=>@lstat($p),'safe'=>'btrdUsageSafePath','member'=>'btrdUsageMember',
  'mounts'=>static fn()=>btrdUsageParseMounts(@file_get_contents('/proc/self/mountinfo',false,null,0,524289)),
  'process'=>static fn($tool,$args)=>btrdUsageProcess($tool,$args,$deadline)],$overrides,['deadline'=>$deadline]);
}
function btrdUsageHasTime(array $io): bool {return (hrtime(true)/1e9)<($io['deadline']??0);}
function btrdUsageVisibleMount(array $mount,array $mounts): bool {
 $same=0;$byId=[];
 foreach($mounts as$row){if($row['path']===$mount['path'])$same++;if(isset($byId[$row['id']]))return false;$byId[$row['id']]=$row;}
 if($same!==1)return false;
 $ancestors=[];$current=$mount;
 while($current&&!isset($ancestors[$current['id']])){$ancestors[$current['id']]=true;$current=$byId[$current['parent']]??null;}
 foreach($mounts as$row)if(($row['path']==='/'||str_starts_with($mount['path'],$row['path'].'/'))&&!isset($ancestors[$row['id']]))return false;
 return true;
}
/** Where a path lies inside this filesystem. False: proven to be elsewhere. Null: cannot be proven. */
function btrdUsageLocate(mixed $path,string $fsid,array $io): string|false|null {
 if(!btrdUsageHasTime($io)||!btrdUsageLexicalPath($path))return null;
 $mounts=($io['mounts'])();$candidates=[];
 foreach($mounts as$mount)if($mount['path']==='/'||$path===$mount['path']||str_starts_with($path,$mount['path'].'/'))$candidates[]=$mount;
 usort($candidates,static fn($a,$b)=>strlen($b['path'])<=>strlen($a['path']));
 if(!$candidates||!btrdUsageVisibleMount($candidates[0],$mounts)||!($io['safe'])($path))return null;
 $mount=$candidates[0];
 // Only canonical paths on known local filesystems prove unrelatedness.
 // FUSE, network mounts and symlink aliases retain unresolved status.
 if($mount['fs']!=='btrfs')return in_array($mount['fs'],['tmpfs','ramfs','rootfs','overlay','ext2','ext3','ext4','xfs','zfs','squashfs','vfat'],true)?false:null;
 if(!($io['member'])($mount['source'],$fsid))return false;
 $rest=$mount['path']==='/'?$path:substr($path,strlen($mount['path']));
 return rtrim($mount['root'],'/').$rest;
}
function btrdUsageLabel(mixed $value): bool {return is_string($value)&&$value!==''&&strlen($value)<=255&&!preg_match('/[\x00-\x1F\x7F]/',$value);}
/** An Unraid user share path, resolved to every disk and pool that holds it. Null: cannot be proven. */
function btrdUsageUserPaths(string $path,array $io): ?array {
 if(!str_starts_with($path,'/mnt/user/')||!btrdUsageLexicalPath($path))return null;
 $parts=explode('/',substr($path,10),2);$share='/mnt/user/'.$parts[0];$suffix=isset($parts[1])?'/'.$parts[1]:'';
 if(is_link($share)){
  $target=realpath($share);$resolved=realpath($path);
  if(!is_string($target)||!preg_match('~^/mnt/(?!user(?:0)?/)[A-Za-z0-9_.-]+/.+~D',$target)||$resolved!==$target.$suffix||!($io['safe'])($resolved))return null;
  return[$resolved];
 }
 if(!($io['safe'])($path))return null;$mounts=($io['mounts'])();$fuse=null;
 foreach($mounts as$m)if($m['path']==='/mnt/user'&&($m['fs']==='fuse.shfs'||$m['fs']==='fuse'&&$m['source']==='shfs'))$fuse=$m;
 if(!$fuse||!btrdUsageVisibleMount($fuse,$mounts)||!($tool=($io['tool'])('getfattr')))return null;
 // As the Unraid webgui does: system.LOCATIONS names all of them, comma separated; system.LOCATION only one.
 $before=($io['stat'])($path);$args=['--absolute-names','--only-values','-n','system.LOCATIONS','--',$path];$first=($io['process'])($tool,$args);$value=trim($first['output']??'');
 if(($first['code']??1)!==0||strlen($value)>4096)return null;
 $resolved=[];
 foreach(explode(',',$value)as$location){
  if(!preg_match('/^[A-Za-z0-9][A-Za-z0-9_.-]*$/D',$location)||in_array($location,['user','user0'],true))return null;
  $disk='/mnt/'.$location.'/'.substr($path,10);if(!($io['safe'])($disk))return null;$resolved[]=$disk;
 }
 $second=($io['process'])($tool,$args);clearstatcache(true,$path);$after=($io['stat'])($path);
 if(!$before||!$after||array_intersect_key($before,array_flip(['dev','ino','mode']))!==array_intersect_key($after,array_flip(['dev','ino','mode']))||($second['code']??1)!==0||trim($second['output']??'')!==$value)return null;
 return$resolved;
}
function btrdUsageSMBPaths(string $text): ?array {
 $entries=[];$name=null;$sectionPaths=[];
 foreach(preg_split('/\r\n|\r|\n/',$text)as$line){
  $line=trim($line);if($line===''||$line[0]==='#'||$line[0]===';')continue;
  if(preg_match('/^\[([^\]]+)\]$/D',$line,$match)){$name=$match[1];if(!btrdUsageLabel($name)||isset($sectionPaths[$name]))return null;$sectionPaths[$name]=false;continue;}
  if(!preg_match('/^([^=]+)=(.*)$/D',$line,$match))return null;
  $key=strtolower(trim($match[1]));$value=trim($match[2]);
  // Includes and variable expansion are not interpreted as verified paths.
  if($key==='include'||$key==='copy')return null;
  if($key!=='path')continue;
  if($name===null||strtolower($name)==='global'||$sectionPaths[$name]||str_contains($value,'%'))return null;
  if(strlen($value)>1&&$value[0]==='"'&&substr($value,-1)==='"')$value=substr($value,1,-1);
  $sectionPaths[$name]=true;$entries[]=['name'=>$name,'path'=>rtrim($value,'/')];
  if(count($entries)>512)return null;
 }
 return$entries;
}
function btrdUsageNFSPaths(string $text): ?array {
 $entries=[];
 foreach(preg_split('/\r\n|\r|\n/',$text)as$line){
  $line=trim($line);if($line===''||$line[0]==='#')continue;
  if(!preg_match('/^(?:"([^"\r\n]+)"|([^\s]+))\s+[^\r\n]+$/D',$line,$match))return null;
  $path=($match[1]??'')!==''?$match[1]:$match[2];
  $path=preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$path);
  if(str_contains($path,'\\'))return null;
  $entries[]=['name'=>'NFS export','path'=>rtrim($path,'/')];if(count($entries)>512)return null;
 }
 return$entries;
}
/** $subvolume is ['fsid'=>…,'inner'=>path of the subvolume inside the filesystem]. */
function btrdUsageMatchEntries(array $entries,array $subvolume,array $io): array {
 $matched=[];$unresolved=0;$target=rtrim($subvolume['inner'],'/');
 foreach($entries as$entry){
  if(!btrdUsageHasTime($io))return btrdUsageResult('unknown','Read-only service discovery exceeded its time budget',$matched);
  $path=$entry['path']??null;$places=[$entry];
  if(is_string($path)&&str_starts_with($path,'/mnt/user/')){$resolved=btrdUsageUserPaths($path,$io);if($resolved===null){$unresolved++;continue;}$places=array_map(static fn($disk)=>array_merge($entry,['configured_path'=>$path,'path'=>$disk,'evidence'=>'verified_user_share_location']),$resolved);}
  foreach($places as$entry){
  $path=$entry['path']??null;
  $inner=btrdUsageLocate($path,$subvolume['fsid'],$io);
  if($inner===null){$unresolved++;continue;}
  if($inner===false)continue;
  $inner=rtrim($inner,'/');
  if($inner===$target||str_starts_with($inner,$target.'/'))$matched[]=$entry;
  // A nested subvolume is visible through a share or bind of any folder above it.
  elseif(str_starts_with($target,$inner.'/')){$entry['evidence']='parent_folder';$matched[]=$entry;}
  }
 }
 return btrdUsageResult($unresolved?'unknown':'known',$unresolved?'Some configured paths could not be assigned to a verified filesystem':'',$matched);
}
function btrdUsageConfig(string $path,callable $parser,array $subvolume,array $io): array {
 $file=($io['read'])($path);
 if(($file['status']??'error')!=='known')return btrdUsageResult($file['status']??'error',$file['reason']??'Service configuration cannot be read');
 if(!is_string($file['content']??null)||strlen($file['content'])>524288)return btrdUsageResult('error','Service configuration exceeds its read limit');
 $entries=$parser($file['content']);
 return$entries===null?btrdUsageResult('unknown','Service configuration contains unsupported or ambiguous syntax'):btrdUsageMatchEntries($entries,$subvolume,$io);
}
function btrdUsageDocker(array $subvolume,array $io): array {
 $tool=($io['tool'])('docker');if(!$tool)return btrdUsageResult('unavailable','Trusted Docker client is unavailable');
 $ids=($io['process'])($tool,['container','ls','--all','--quiet','--no-trunc']);
 if(($ids['code']??-1)!==0)return btrdUsageResult('error','Docker container inventory failed or exceeded its read limit');
 $ids=preg_split('/\s+/',trim($ids['output']??''),-1,PREG_SPLIT_NO_EMPTY);
 if(!$ids)return btrdUsageResult('known','',[]);
 if(count($ids)>64||count(array_unique($ids))!==count($ids))return btrdUsageResult('unknown','Docker container inventory exceeds the supported limit');
 foreach($ids as$id)if(!preg_match('/^[a-f0-9]{64}$/D',$id))return btrdUsageResult('error','Docker container inventory is malformed');
 $format='{"name":{{json .Name}},"state":{{json .State.Status}},"mounts":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{"source":{{json $m.Source}},"destination":{{json $m.Destination}},"type":{{json $m.Type}},"rw":{{json $m.RW}}}{{end}}]}';
 $result=($io['process'])($tool,array_merge(['container','inspect','--format',$format],$ids));
 if(($result['code']??-1)!==0)return btrdUsageResult('error','Docker mount inspection failed or exceeded its read limit');
 $lines=preg_split('/\r\n|\r|\n/',rtrim($result['output']??'',"\r\n"));
 if(count($lines)!==count($ids))return btrdUsageResult('error','Docker mount inspection is incomplete');
 $entries=[];
 foreach($lines as$line){
  $row=json_decode($line,true,16);
  if(!is_array($row)||!btrdUsageLabel($row['name']??null)||!in_array($row['state']??'',['created','running','paused','restarting','removing','exited','dead'],true)||!is_array($row['mounts']??null)||count($row['mounts'])>512)return btrdUsageResult('error','Docker mount inspection is malformed');
  foreach($row['mounts']as$mount){
   if(!is_array($mount)||!in_array($mount['type']??'',['bind','volume','tmpfs','npipe','cluster','image'],true))return btrdUsageResult('error','Docker mount inspection is malformed');
   if(in_array($mount['type'],['tmpfs','npipe'],true))continue;
   if(!btrdUsageLabel($mount['destination']??null)||!is_string($mount['source']??null))return btrdUsageResult('error','Docker mount inspection is malformed');
   $entries[]=['name'=>ltrim($row['name'],'/'),'state'=>$row['state'],'path'=>$mount['source'],'destination'=>$mount['destination'],'read_only'=>is_bool($mount['rw']??null)?!$mount['rw']:null];
  }
 }
 return btrdUsageMatchEntries($entries,$subvolume,$io);
}
function btrdUsageVMPaths(string $xml,string $name): ?array {
 if(!class_exists('DOMDocument')||strlen($xml)>524288||preg_match('/<!DOCTYPE|<!ENTITY/i',$xml))return null;
 $previous=libxml_use_internal_errors(true);
 try{
  $document=new DOMDocument();$document->resolveExternals=false;$document->substituteEntities=false;
  if(!$document->loadXML($xml,LIBXML_NONET)||$document->doctype||$document->documentElement->nodeName!=='domain')return null;
  $xpath=new DOMXPath($document);$entries=[];
  foreach($xpath->query('/domain/devices/disk/source | /domain/devices/disk/backingStore//source')as$source){
   $attributes=0;foreach(['file','dev','dir']as$attribute)if($source->hasAttribute($attribute))$attributes++;
   if($attributes>1)return null;
   $path=$source->getAttribute('file')?:$source->getAttribute('dev')?:$source->getAttribute('dir');
   if($path===''){if($source->attributes->length>0)$entries[]=['name'=>$name,'path'=>''];continue;}
   $entries[]=['name'=>$name,'path'=>$path];if(count($entries)>512)return null;
  }
  return$entries;
 }finally{libxml_clear_errors();libxml_use_internal_errors($previous);}
}
function btrdUsageVM(array $subvolume,array $io): array {
 $tool=($io['tool'])('virsh');if(!$tool)return btrdUsageResult('unavailable','Trusted Libvirt client is unavailable');
 if(!class_exists('DOMDocument'))return btrdUsageResult('unavailable','Safe VM XML parser is unavailable');
 $result=($io['process'])($tool,['--readonly','--connect','qemu:///system','list','--all','--name']);
 if(($result['code']??-1)!==0)return btrdUsageResult('error','VM inventory failed or exceeded its read limit');
 $names=preg_split('/\r\n|\r|\n/',trim($result['output']??''),-1,PREG_SPLIT_NO_EMPTY);
 if(count($names)>32||count(array_unique($names))!==count($names))return btrdUsageResult('unknown','VM inventory exceeds the supported limit');
 $entries=[];
 foreach($names as$name){
  if(!btrdUsageHasTime($io))return btrdUsageResult('unknown','Read-only VM discovery exceeded its time budget');
  if(!btrdUsageLabel($name)||str_starts_with($name,'-'))return btrdUsageResult('error','VM inventory is malformed');
  $result=($io['process'])($tool,['--readonly','--connect','qemu:///system','dumpxml',$name]);
  if(($result['code']??-1)!==0)return btrdUsageResult('error','VM disk inspection failed or exceeded its read limit');
  $paths=btrdUsageVMPaths($result['output']??'',$name);
  if($paths===null)return btrdUsageResult('error','VM disk XML is unsupported or malformed');
  $entries=array_merge($entries,$paths);
  if(count($entries)>512)return btrdUsageResult('unknown','VM disk inventory exceeds the supported limit');
 }
 return btrdUsageMatchEntries($entries,$subvolume,$io);
}
/** The four services of one subvolume. $path is its mounted path. */
function btrdUsageServices(string $fsid,string $path,array $overrides=[]): array {
 $io=btrdUsageIO($overrides);$unknown=btrdUsageResult('unknown','Usage requires a verified mounted path of this subvolume');
 $answer=array_fill_keys(['smb','nfs','docker','vm'],$unknown);
 try{
  $inner=btrdUsageLocate($path,$fsid,$io);if(!is_string($inner))return$answer;$subvolume=['fsid'=>$fsid,'inner'=>$inner];
  $answer['smb']=btrdUsageConfig('/etc/samba/smb-shares.conf','btrdUsageSMBPaths',$subvolume,$io);
  $answer['nfs']=btrdUsageConfig('/etc/exports','btrdUsageNFSPaths',$subvolume,$io);
  $answer['docker']=btrdUsageDocker($subvolume,$io);
  $answer['vm']=btrdUsageVM($subvolume,$io);
  if(!btrdUsageHasTime($io))return array_fill_keys(array_keys($answer),btrdUsageResult('unknown','Read-only service metadata time budget is exhausted'));
  if(btrdUsageLocate($path,$fsid,$io)!==$inner)return array_fill_keys(array_keys($answer),$unknown);
 }catch(Throwable){return array_fill_keys(array_keys($answer),btrdUsageResult('error','Read-only service metadata could not be verified'));}
 return$answer;
}
/** Read on request only: resolving configured paths can wake a disk. */
function btrdUsage(array $ctx,array $ref): array {
 btrdReadAuth($ctx);$current=btrdCurrentRef($ctx,btrdObjectRef($ref));$fs=$current['filesystem'];
 $relative=btrdPathTokenDecode($current['ref']['path_token']??'');
 return btrdUsageServices($fs['fsid'],$relative===''?$fs['mountpoint']:rtrim($fs['mountpoint'],'/').'/'.$relative);
}

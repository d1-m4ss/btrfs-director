<?php
declare(strict_types=1);
/**
 * Durable records live on the flash; gates, reviews, tokens and everything that a reboot may
 * forget live in RAM, so that neither touches a pool.
 */
const BTRD_DURABLE_STATE='/boot/config/plugins/btrfs.director/state';
const BTRD_RUN_STATE='/var/lib/btrfs.director/run';
const BTRD_STATE_MARKER="btrfs.director:state:1\n";
const BTRD_RUN_MARKER="btrfs.director:run:1\n";
/** The mount that really holds a path, read from the mount table only. */
function btrdMountOf(string $path,?string $mountInfo=null): array {
 $text=$mountInfo??@file_get_contents('/proc/self/mountinfo');if($text===false)btrdFail('STATE_UNAVAILABLE','Persistent mount proof is unavailable');$match=null;
 foreach(explode("\n",$text)as$line){$parts=explode(' - ',$line,2);if(count($parts)!==2)continue;$left=explode(' ',$parts[0]);$right=explode(' ',$parts[1]);$mount=preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$left[4]??'');if($mount===''||($path!==$mount&&!str_starts_with($path,rtrim($mount,'/').'/')))continue;if($match===null||strlen($mount)>=strlen($match['mount']))$match=['mount'=>$mount,'mount_id'=>$left[0],'device'=>$left[2],'fstype'=>$right[0],'source'=>$right[1]??''];}
 if($match===null)btrdFail('STATE_UNAVAILABLE','The state folder is on no known mount');return$match;
}
/** The product state must be on the mounted boot device: a vfat flash, or ZFS with the internal boot of Unraid 7.3. Without it the RAM root would silently take the writes. */
function btrdStateMount(string $path,?string $mountInfo=null): array {
 $mount=btrdMountOf($path,$mountInfo);
 if($path===BTRD_DURABLE_STATE?(!str_starts_with($mount['mount'].'/','/boot/')||!in_array($mount['fstype'],['vfat','zfs'],true)):!in_array($mount['fstype'],['btrfs','ext4','xfs','vfat'],true))btrdFail('STATE_UNAVAILABLE',$path===BTRD_DURABLE_STATE?'The boot device is not mounted at /boot':'State must be on a persistent local filesystem');return$mount;
}
function btrdRunMount(string $path,?string $mountInfo=null): array {
 $mount=btrdMountOf($path,$mountInfo);if(!in_array($mount['fstype'],['tmpfs','ramfs','rootfs'],true))btrdFail('STATE_UNAVAILABLE','Runtime files must stay in memory');return$mount;
}
function btrdStateRootCheck(string $path): void {
 $marker=$path.'/.state-owner';btrdPrivateFile($marker);if(file_get_contents($marker)!==BTRD_STATE_MARKER)btrdFail('STATE_NAMESPACE_FOREIGN','State owner marker changed');
}
/** Create or adopt the durable state folder. A folder with unknown content is never taken over. */
function btrdStateRootPrepare(string $path): void {
 btrdStateMount($path);btrdStateAncestors(dirname($path));
 if(!file_exists($path)&&!is_link($path)){if(!mkdir($path,0700))btrdFail('STATE_UNAVAILABLE','Cannot create the state folder');btrdStateSyncDirectory(dirname($path));}btrdPrivateDirectory($path);
 $marker=$path.'/.state-owner';
 if(!file_exists($marker)&&!is_link($marker)){foreach(scandir($path)as$entry)if($entry!=='.'&&$entry!=='..'&&!preg_match('/^\.btrd-[a-f0-9]{24}$/D',$entry))btrdFail('STATE_NAMESPACE_FOREIGN',$path.' is not empty and was not created by BTRFS Director; move its content away first');btrdWritePrivateText($marker,BTRD_STATE_MARKER);}
 // Emptied by a power cut: only this plugin makes a file of this name.
 elseif(!is_link($marker)&&filesize($marker)===0){btrdPrivateFile($marker);btrdWritePrivateText($marker,BTRD_STATE_MARKER);}
 btrdStateRootCheck($path);
}
function btrdPrivateDirectory(string $path): array {
 clearstatcache(true,$path);$stat=@lstat($path);
 if($stat===false||($stat['mode']&0170000)!==0040000||$stat['uid']!==0||($stat['mode']&0777)!==0700)btrdFail('STATE_UNAVAILABLE','State directory is missing or unsafe');return$stat;
}
function btrdStateAncestors(string $path): void {
 $current='/';foreach(array_merge([''],explode('/',trim($path,'/')))as$part){if($part!=='')$current=rtrim($current,'/').'/'.$part;clearstatcache(true,$current);$stat=@lstat($current);if($stat===false||($stat['mode']&0170000)!==0040000||$stat['uid']!==0||($stat['mode']&0022)!==0)btrdFail('STATE_UNAVAILABLE','Persistent state ancestors must be protected root-owned directories');}
}
function btrdContext(array $settings): array {
 btrdFields($settings,['paths','clock','process','capabilities','state_probe','state_identity','native_helper','helper_sha256','native_scope','auth','handlers','process_probe','cancel_process','identity_probe','identity_probe_batch','job_verifier','review_secret','execution_limits','drain_start','job_check'],['paths']);
 $path=$settings['paths']['state']??null;if(!is_string($path)||!str_starts_with($path,'/')||str_starts_with($path,'/mnt/user/')||str_starts_with($path,'/mnt/user0/')||$path==='/mnt/user'||$path==='/mnt/user0'||realpath($path)!==$path)btrdFail('STATE_UNAVAILABLE','An explicit canonical persistent state directory is required');
 btrdStateAncestors($path);$stat=btrdPrivateDirectory($path);$probe=$settings['state_probe']??static function()use($path):array{return array_intersect_key(btrdStateMount($path),['mount_id'=>1,'device'=>1]);};if(!is_callable($probe))btrdFail('INVALID_CONTEXT','State probe must be trusted code');$identity=$probe();if(!is_array($identity)||empty($identity['mount_id'])||empty($identity['device']))btrdFail('STATE_UNAVAILABLE','Incomplete state mount identity');
 if(isset($settings['state_identity'])&&btrdCanonical($settings['state_identity'])!==btrdCanonical($identity))btrdFail('STATE_UNAVAILABLE','State mount changed');
 foreach(['clock','process','process_probe','cancel_process','identity_probe','identity_probe_batch','job_verifier','drain_start','job_check']as$key)if(isset($settings[$key])&&!is_callable($settings[$key]))btrdFail('INVALID_CONTEXT','Callbacks must be trusted code');
 foreach($settings['execution_limits']??[]as$operation=>$seconds)if(!is_string($operation)||!preg_match('/^[a-z][a-z-]{0,47}$/D',$operation)||!is_int($seconds)||$seconds<1||$seconds>172800)btrdFail('INVALID_CONTEXT','Invalid bounded operation execution limit');
 $ctx=$settings;$ctx['clock']=$settings['clock']??static fn()=>time();$ctx['process']=$settings['process']??static function(array $argv,string $input,array $limits=[]):array{if(!function_exists('btrdNativeProcess'))btrdFail('CAPABILITY_UNAVAILABLE','No process executor');return btrdNativeProcess($argv,$input,$limits['timeout']??300,$limits);};$ctx['capabilities']=$settings['capabilities']??[];$ctx['state_probe']=$probe;$ctx['state_identity']=$identity;$ctx['state_pin']=['dev'=>$stat['dev']];if(!isset($ctx['process_probe']))$ctx['process_probe']=static fn(int $pid)=>btrdOwnedProcessProbe($ctx,$pid);if(!isset($ctx['cancel_process']))$ctx['cancel_process']=static fn(array $owned)=>btrdCancelOwnedProcess($ctx,$owned);return$ctx;
}
function btrdStateAvailable(array $ctx): void {
 if(!isset($ctx['state_pin'],$ctx['state_probe'])||!is_callable($ctx['state_probe']))btrdFail('INVALID_CONTEXT','Bootstrap context required');
 btrdStateAncestors($ctx['paths']['state']);$stat=btrdPrivateDirectory($ctx['paths']['state']);if($stat['dev']!==$ctx['state_pin']['dev']||btrdCanonical(($ctx['state_probe'])())!==btrdCanonical($ctx['state_identity']))btrdFail('STATE_UNAVAILABLE','Persistent state identity changed');
}

<?php
declare(strict_types=1);
function btrdCodeFile(string $path,bool $singleLink=true): array {
 $stat=@lstat($path);if($stat===false||($stat['mode']&0170000)!==0100000||$stat['uid']!==0||($stat['mode']&0022)!==0||($singleLink&&$stat['nlink']!==1))btrdFail('PACKAGE_PERMISSIONS','Protected root-owned regular file required: '.basename($path));return$stat;
}
/**
 * Whether a packaged file is what was installed. A page (*.page beside liveplugin.json) is Unraid's to edit: Favorites
 * rewrites its Menu line on a click and again at every boot. It must only be there; all code it loads is compared.
 */
function btrdPackagedFile(string $file,string $name,string $sha): bool {
 if(preg_match('~^[A-Za-z0-9_-]+\.page$~D',$name)===1)return is_file($file)&&!is_link($file)&&filesize($file)>0;
 return hash_equals($sha,(string)@hash_file('sha256',$file));
}
function btrdInstalledManifest(string $base): array {
 btrdStateAncestors($base);$path=$base.'/liveplugin.json';btrdCodeFile($path);try{$manifest=json_decode(file_get_contents($path),true,128,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('PACKAGE_SCHEMA','Installed manifest is unreadable');}
 if(($manifest['schema']??null)!==1||($manifest['plugin_id']??null)!=='btrfs.director'||($manifest['state_schema']??null)!==1||($manifest['automation_default']??null)!==false||!in_array($manifest['architecture']??null,['x86_64','aarch64'],true)||!is_array($manifest['files']??null))btrdFail('PACKAGE_SCHEMA','Installed manifest is unsupported');
 foreach($manifest['files']as$name=>$sha){if(!is_string($name)||!preg_match('~^[A-Za-z0-9_./-]+$~D',$name)||str_starts_with($name,'/')||preg_match('~(^|/)\.{1,2}(/|$)~',$name)||!is_string($sha)||!preg_match('/^[a-f0-9]{64}$/D',$sha))btrdFail('PACKAGE_SCHEMA','Invalid installed code path');$file=$base.'/'.$name;btrdStateAncestors(dirname($file));btrdCodeFile($file);if(!btrdPackagedFile($file,$name,$sha))btrdFail('PACKAGE_HASH','Installed code or dependency changed');}
 if(!isset($manifest['files']['native/btrd-fs'])||!hash_equals($manifest['helper_sha256']??'',$manifest['files']['native/btrd-fs']))btrdFail('PACKAGE_SCHEMA','Native helper provenance is missing');return$manifest;
}
/** The code and the reason of a refused lifecycle action, as the runtime reported them. */
function btrdLifecycleRefusal(array $result): array {
 foreach(['stderr','stdout']as$stream){$error=json_decode(trim($result[$stream]??''),true);if(is_array($error)&&is_string($error['code']??null)&&preg_match('/^[A-Z][A-Z0-9_]{0,63}$/D',$error['code']))return[$error['code'],is_string($error['message']??null)&&$error['message']!==''?btrdRedact($error['message']):'Lifecycle action was refused: '.$error['code']];}
 return['LIFECYCLE_FAILED','Lifecycle action was refused: LIFECYCLE_FAILED'];
}
function btrdLifecycleRun(array $argv,int $seconds=60): array {
 $result=btrdNativeProcess($argv,'',$seconds);if(($result['exit']??1)!==0){[$code,$message]=btrdLifecycleRefusal($result);btrdFail($code,$message,['exit'=>$result['exit']??null,'stderr'=>btrdRedact($result['stderr']??''),'stdout'=>btrdRedact($result['stdout']??'')]);}return$result;
}
function btrdTrustedRuntimeBinary(string $literal): string {
 if(!in_array($literal,['/usr/bin/perl','/usr/bin/btrfs','/usr/sbin/btrfs','/sbin/btrfs','/bin/btrfs','/usr/bin/rsync','/usr/bin/getfacl','/usr/bin/setfacl','/usr/bin/ssh','/usr/bin/mbuffer','/usr/sbin/blkid','/sbin/blkid'],true))btrdFail('DEPENDENCY_MISSING','Runtime binary is not allowlisted');$canonical=realpath($literal);if($canonical===false||!is_executable($canonical))btrdFail('DEPENDENCY_MISSING','Required runtime tool is missing: '.basename($literal));btrdStateAncestors(dirname($canonical));btrdCodeFile($canonical,false);return$canonical;
}
function btrdTrustedBtrfsBinary(): string {
 foreach(['/usr/bin/btrfs','/usr/sbin/btrfs','/sbin/btrfs','/bin/btrfs']as$path){$canonical=realpath($path);if($canonical===false||!is_executable($canonical))continue;return btrdTrustedRuntimeBinary($path);}btrdFail('DEPENDENCY_MISSING','A protected btrfs-progs executable is required');
}
function btrdLifecyclePreflight(string $base): array {
 $manifest=btrdInstalledManifest($base);if(PHP_OS_FAMILY!=='Linux'||PHP_VERSION_ID<80300||php_uname('m')!==$manifest['architecture'])btrdFail('HELPER_ABI','Native Linux PHP and the matching helper architecture are required');
 $probes=[['/usr/bin/perl','-MJSON::PP','-MDigest::SHA','-MMIME::Base64','-e','print $^V'],[btrdTrustedBtrfsBinary(),'version'],['/usr/bin/rsync','--version'],['/usr/bin/getfacl','--version'],['/usr/bin/setfacl','--version']];$versions=[];foreach($probes as$argv){$name=basename($argv[0]);$argv[0]=btrdTrustedRuntimeBinary($argv[0]);$r=btrdLifecycleRun($argv);$versions[$name]=substr($r['stdout'],0,4096);}
 $optional=[];foreach(['ssh','mbuffer']as$name){$path='/usr/bin/'.$name;$canonical=realpath($path);$optional[$name]=$canonical!==false&&is_executable($canonical);if($optional[$name])btrdTrustedRuntimeBinary($path);}
 return btrdOutcome(true,'PREFLIGHT_VERIFIED',['manifest'=>$manifest,'runtime_versions'=>$versions,'optional'=>$optional,'filesystem_capabilities'=>'REQUIRE_SELECTED_FILESYSTEM_PROBE','automation_default'=>false]);
}
function btrdLifecyclePaths(?string $fixtureRoot=null): array {
 $base=dirname(__DIR__);$prefix='';if($fixtureRoot!==null){if(!preg_match('~^/var/lib/btrfs-director-[0-9]{8}/run_[A-Za-z0-9_-]+/lifecycle-root$~D',$fixtureRoot))btrdFail('INVALID_FIXTURE','Explicit disposable lifecycle prefix required');btrdStateAncestors($fixtureRoot);$marker=$fixtureRoot.'/ISOLATED-LIFECYCLE-ONLY';btrdCodeFile($marker);if(file_get_contents($marker)!=="BTRD-LIFECYCLE-FIXTURE\n")btrdFail('INVALID_FIXTURE','Lifecycle fixture marker differs');$prefix=$fixtureRoot;}
 $expected=$prefix.'/usr/local/emhttp/plugins/btrfs.director';if($base!==$expected&&!str_starts_with($base,$prefix.'/usr/local/emhttp/plugins/.btrd-stage-'))btrdFail('LIFECYCLE_NAMESPACE','Lifecycle must run from the fixed Director namespace');
 return['base'=>$base,'settings'=>$prefix.'/boot/config/plugins/btrfs.director/settings.json','cron_source'=>$prefix.'/boot/config/plugins/btrfs.director/worker.cron','cron_updater'=>$prefix.'/usr/local/sbin/update_cron','cron_sources'=>null];
}
/** The runtime command behind a plugin action. Removal refuses while a device operation is active. */
function btrdRuntimeOperation(string $action): string {
 return match($action){'install'=>'install-start','start'=>'start','upgrade'=>'upgrade-stop','remove'=>'remove-stop',default=>$action};
}
/** Also a start that was refused or cut off before the runtime could answer leaves its reason. */
function btrdLifecycle(string $action,?string $fixtureRoot=null): array {
 if($fixtureRoot!==null||!in_array($action,['install','start','resume'],true)){
  $result=btrdLifecycleAct($action,$fixtureRoot);if($action==='stop'&&$fixtureRoot===null)try{btrdFirstCheckExpect(null);}catch(Throwable){}return$result;
 }
 try{btrdFirstCheckExpect(240);}catch(Throwable){}
 try{$result=btrdLifecycleAct($action,null);}
 catch(Throwable$error){
  try{btrdFirstCheckExpect(0);}catch(Throwable){}
  $told=$error instanceof BTRDException&&preg_match('/LIMIT|TIMEOUT/',$error->errorCode)?new BTRDException('START_TIMEOUT','The start took too long, for example because a disk had to spin up. Start it again.'):$error;
  if(!$error instanceof BTRDException||!in_array($error->errorCode,['AUTH_REQUIRED','ARRAY_STOPPED'],true)){try{btrdRuntimeStartFailed($told);}catch(Throwable){}
   // The array start has no one watching; Start now shows the reason on the page.
   if($action==='start')try{btrdServicesNotifyFailed(btrdLoadContext(btrdRuntimeAuth(),btrdLifecyclePaths()['settings']),$told);}catch(Throwable){}}
  throw$error;
 }
 try{btrdRuntimeStartFailed(null);}catch(Throwable){}btrdFirstCheckStart($action);return$result;
}
function btrdLifecycleAct(string $action,?string $fixtureRoot): array {
 if(PHP_SAPI!=='cli'||!function_exists('posix_geteuid')||posix_geteuid()!==0)btrdFail('AUTH_REQUIRED','Lifecycle requires the trusted root CLI');if(!in_array($action,['preflight','install','start','resume','stop','status','upgrade','remove'],true))btrdFail('INVALID_INPUT','Unknown lifecycle action');$paths=btrdLifecyclePaths($fixtureRoot);$manifest=btrdInstalledManifest($paths['base']);if($action==='preflight'){if(is_file($paths['settings']))btrdSettingsRefuseLegacy(json_decode((string)file_get_contents($paths['settings']),true),$paths['settings']);return btrdLifecyclePreflight($paths['base']);}
 $operation=btrdRuntimeOperation($action);if(in_array($action,['install','start','resume'],true)){$checked=btrdLifecyclePreflight($paths['base']);
  // Read once per start, for the note in "Compatibility & diagnostics"; a note that cannot be kept never stops the start.
  if($fixtureRoot===null)try{btrdProgsRecord($checked['evidence']['runtime_versions']['btrfs']??'');}catch(Throwable){}}
 $reply=btrdLifecycleRun([PHP_BINARY,$paths['base'].'/scripts/btrd-runtime.php',$operation,$paths['settings']],$action==='resume'?180:60);try{$result=json_decode($reply['stdout'],true,128,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('LIFECYCLE_PROTOCOL','Runtime returned an unreadable status');}if(!is_array($result)||($result['ok']??false)!==true)btrdFail($result['code']??'LIFECYCLE_FAILED','Runtime did not verify the requested lifecycle action');
 return btrdOutcome(true,'LIFECYCLE_'.strtoupper($action),['runtime'=>$result,'version'=>$manifest['version'],'data_preserved'=>true,'settings_preserved'=>true]);
}

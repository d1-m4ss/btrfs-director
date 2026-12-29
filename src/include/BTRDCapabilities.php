<?php
declare(strict_types=1);
function btrdVersionParts(?string $value,string $kind='plain'): ?array {
 if(!is_string($value))return null;
 if($kind==='progs'){
  if(!preg_match('~^(?:btrfs-progs\s+)?v?([0-9]+)\.([0-9]+)(?:\.([0-9]+))?\+?$~D',$value,$m))return null;
  return[(int)$m[1],(int)$m[2],isset($m[3])&&$m[3]!==''?(int)$m[3]:0];
 }
 if(!preg_match('~^([0-9]+)\.([0-9]+)(?:\.([0-9]+))?([A-Za-z0-9._+-]*)$~D',$value,$m))return null;
 $rest=$m[4]??'';
 if($rest!==''){
  if($kind==='kernel'&&$rest[0]==='.'&&!preg_match('~^\.[0-9]~',$rest))return null;
  if($kind!=='kernel'&&$rest!=='')return null;
  if(preg_match('/(?:^|[-._+])(?:rc|alpha|beta|pre)[0-9]*(?:$|[-._+])/i',$rest))return null;
 }
 return[(int)$m[1],(int)$m[2],isset($m[3])&&$m[3]!==''?(int)$m[3]:0];
}
function btrdVersionAtLeast(?string $value,string $minimum,string $kind='plain'): bool {
 $have=btrdVersionParts($value,$kind);$need=btrdVersionParts($minimum,'plain');if($have===null||$need===null)return false;
 for($i=0;$i<3;$i++){if($have[$i]!==$need[$i])return$have[$i]>$need[$i];}return true;
}
/** btrfs-progs versions Director was run against: 6.14 and 7.3 in native Linux tests, 7.1 on Unraid 7.3.3. Any patch of them counts. */
const BTRD_TESTED_PROGS=['6.14','7.1','7.3'];
/** The first line of `btrfs --version` as the last start read it. */
const BTRD_PROGS_FILE='/var/lib/btrfs.director/.btrfs-progs';
function btrdProgsRecord(string $output): void {btrdRuntimeOwner();btrdWritePrivateText(BTRD_PROGS_FILE,substr(trim(explode("\n",$output,2)[0]),0,160));}
/** The text for "Compatibility & diagnostics" when the version is not a tested one. It refuses nothing. */
function btrdProgsWarning(): ?string {
 clearstatcache(true,BTRD_PROGS_FILE);$line=is_file(BTRD_PROGS_FILE)&&!is_link(BTRD_PROGS_FILE)?@file_get_contents(BTRD_PROGS_FILE,false,null,0,160):false;if($line===false)return null;
 $parts=btrdVersionParts($line,'progs');if($parts!==null&&in_array($parts[0].'.'.$parts[1],BTRD_TESTED_PROGS,true))return null;
 return($parts===null?'The version of btrfs-progs could not be read':'btrfs-progs '.preg_replace('/^(?:btrfs-progs\s+)?v?/','',$line).' has not been tested with BTRFS Director').' (tested: '.implode(', ',BTRD_TESTED_PROGS).'). Nothing is switched off; if a result looks wrong, check it with the btrfs command.';
}
/** Platform capability matrix; missing evidence never means available. */
function btrdCapabilityMatrix(array $caps=[],?string $kernel=null,?string $btrfsProgs=null): array {
 $rules=[
  'compression'=>['capability'=>['compression'],'kernel'=>'4.14','btrfs_progs'=>'5.0'],
  'quota'=>['capability'=>['quota'],'kernel'=>'4.0','btrfs_progs'=>'4.0'],
  'scrub'=>['capability'=>['scrub-start','scrub-status'],'kernel'=>'4.0','btrfs_progs'=>'4.0'],
  'balance'=>['capability'=>['balance-start','balance-status'],'kernel'=>'4.0','btrfs_progs'=>'4.0'],
  'device-add'=>['capability'=>['device-add'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'device-remove'=>['capability'=>['device-remove'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'device-replace'=>['capability'=>['device-replace'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'device-resize'=>['capability'=>['device-resize'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'defrag'=>['capability'=>['defrag'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'recompress'=>['capability'=>['recompress'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
  'send-v2'=>['capability'=>['send-v2'],'kernel'=>'6.0','btrfs_progs'=>'6.0'],
  'squota'=>['capability'=>['squota'],'kernel'=>'6.7','btrfs_progs'=>'6.7'],
  'rollback'=>['capability'=>['rollback'],'kernel'=>'5.0','btrfs_progs'=>'5.0'],
 ];
 $out=[];
 foreach($rules as$name=>$rule){
  $reasons=[];$capability=$rule['capability'];
  foreach($capability as$required)if(($caps[$required]??false)!==true){$reasons[]='Platform capability not verified: '.$required;}
  if($kernel===null){$reasons[]='Kernel version unavailable';}elseif(!btrdVersionAtLeast($kernel,$rule['kernel'],'kernel')){$reasons[]='Kernel '.$rule['kernel'].'+ required';}
  if($btrfsProgs===null){$reasons[]='btrfs-progs version unavailable';}elseif(!btrdVersionAtLeast($btrfsProgs,$rule['btrfs_progs'],'progs')){$reasons[]='btrfs-progs '.$rule['btrfs_progs'].'+ required';}
  $out[$name]=['available'=>$reasons===[],'requires'=>['capabilities'=>$capability,'kernel'=>$rule['kernel'],'btrfs_progs'=>$rule['btrfs_progs']],'reason'=>implode('; ',$reasons)];
 }
 return$out;
}
function btrdCapabilities(array $ctx): array {
 $helper=$ctx['native_helper']??'';$hash=$ctx['helper_sha256']??'';$native=is_string($helper)&&is_file($helper)&&is_string($hash)&&strlen($hash)===64&&hash_equals($hash,hash_file('sha256',$helper));
 $out=['inventory'=>['available'=>$native,'reason'=>$native?'':'Verified native helper unavailable']];
 foreach(['create','snapshot','clone','rename','delete','readfile','property-get','property-set','defrag','recompress','scrub-status','scrub-start','scrub-resume','scrub-cancel','balance-status','balance-start','balance-pause','balance-resume','balance-cancel','device-add','device-remove','device-replace','device-resize','btrbk','archive','restore','convert','rollback','acl','quota','ssh']as$feature){$verified=($ctx['capabilities'][$feature]??false)===true;$out[$feature]=['available'=>$native&&$verified,'reason'=>($native&&$verified)?'':($feature==='convert'?'Offline writer exclusion is unavailable; take a snapshot and clone it, or restore files from it':($feature==='scrub-cancel'?'Kernel cancellation is filesystem-wide; Director cannot prove ownership against an external scrub':'Native platform verification required'))];}
 // Not a feature: present only as a notice, which the capability list of Settings shows as it stands.
 $warning=btrdProgsWarning();if($warning!==null)$out['btrfs-progs']=['available'=>false,'reason'=>$warning];
 return$out;
}

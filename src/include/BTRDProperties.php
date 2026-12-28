<?php
declare(strict_types=1);
/** What the ledger forbids. Review asks it too, so that a refusal is known before a job. */
function btrdPropertyHeld(array $ctx,array $ref,string $name,mixed $value): void {
 if($ref['subvol_id']==='5')btrdFail('TOP_LEVEL_FORBIDDEN','ID 5 property changes are forbidden');
 if(($name==='ro'&&$value===false)||($name==='compression'&&$value!==null)){$ownership=btrdStateReadOptional($ctx,'ownership',btrdObjectKey($ref));if(($ownership['protected']??false)===true)btrdFail('PROTECTED','Application-protected snapshot properties cannot change');$refs=btrdReferences($ctx,$ref);foreach($refs['references']as$reference){
   // Compression changes what is written from now on; a policy or replication of the subvolume goes on as it is.
   if($name==='compression'&&$reference['kind']==='enabled-definition'||isset($ctx['active_job'])&&($reference['job_id']??null)===$ctx['active_job'])continue;
   btrdFail('REPLICATION_REFERENCE','Referenced snapshot properties cannot change');}}
}
/** What the subvolume itself forbids. */
function btrdPropertyObject(array $current,string $name,mixed $value): void {
 if(($value===false||$name==='compression')&&($current['object']['received_uuid']??null)!==null)btrdFail('REPLICATION_REFERENCE','Received backup properties cannot change');if($name==='compression'&&($current['object']['ro']??null)!==false)btrdFail('READONLY_SOURCE','Compression changes require a writable source');
}
function btrdProperty(array $ctx,array $ref,string $name,mixed $value,bool &$sent=false): array {
 if(!in_array($name,['ro','compression'],true))btrdFail('PROPERTY_FORBIDDEN','Property is not allowlisted');if($name==='ro'&&$value!==null&&!is_bool($value))btrdFail('INVALID_INPUT','Readonly value must be boolean');if($name==='compression'&&$value!==null&&(!is_string($value)||!in_array($value,['','no','none','lzo','zlib','zstd'],true)))btrdFail('INVALID_INPUT','Unsupported compression value');$ref=btrdObjectRef($ref);btrdPropertyHeld($ctx,$ref,$name,$value);
 $current=btrdCurrentRef($ctx,$ref);if($value===null){btrdReadAuth($ctx);$reply=btrdExecConfined($ctx,$name==='compression'?'compression-get':'property-get',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0']]);$read=$reply['data'][$name]??null;if($name==='ro'?!is_bool($read):(!is_string($read)||!in_array($read,['','none','lzo','zlib','zstd'],true)))btrdFail('NATIVE_PROTOCOL','Invalid property readback');return btrdOutcome(true,'PROPERTY_READ',[$name=>$read]);}
 btrdPropertyObject($current,$name,$value);if(!isset($ctx['active_job']))btrdFail('JOB_AUTHORIZATION_REQUIRED','Property mutation requires a reviewed job');$job=btrdRunningOperation($ctx,btrdStateRead($ctx,'jobs',$ctx['active_job']),['properties']);if(($job['payload']['property']??null)!==$name||($job['payload']['value']??null)!==$value||!btrdIdentityMatches($job['payload']['ref']??[],$ref))btrdFail('REVIEW_SCOPE_CHANGED','Property intent changed');
 $expected=$name==='compression'&&$value==='no'?'none':$value;$payload=['alias'=>'source/0','value'=>$value];if($name==='ro')$payload['property']=$name;$sent=true;$reply=btrdExecConfined($ctx,$name==='compression'?'compression-set':'property-set',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>$payload]);if(($reply['data'][$name]??null)!==$expected||($name==='compression'&&(($reply['data']['verified']??false)!==true||($reply['data']['rewrites_extents']??null)!==false)))btrdFail('READBACK_UNVERIFIED','Property value did not match requested state');return btrdOutcome(true,'PROPERTY_VERIFIED',['verified'=>true,'objects'=>[$ref],$name=>$expected,'compression_rewrites_extents'=>false]);
}
function btrdPropertyJob(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['properties']);$sent=false;
 try{return btrdProperty($ctx,$job['payload']['ref'],$job['payload']['property'],$job['payload']['value']??null,$sent);}
 // Before the helper writes nothing has changed: a refusal is a failed job, not one to recover.
 catch(BTRDException$error){if($sent)throw$error;return btrdOutcome(false,$error->errorCode,['verified'=>false])+['effect'=>false,'message'=>$error->getMessage()];}
}

/** Collects compression for writable user subvolumes during a filesystem check; stored for the page. */
function btrdStoredCompression(array $ctx,array $filesystem): array {
 if(!isset($filesystem['subvolumes'])||!is_array($filesystem['subvolumes']))return$filesystem;
 foreach($filesystem['subvolumes']as$index=>$row){
  if(!is_array($row)||!isset($row['ref'])||!is_array($row['ref']))continue;
  $relative=btrdPathTokenDecode($row['ref']['path_token']??'');$value=null;$property=null;$flags=[];
  if(($row['ro']??false)!==true&&$relative!==''&&!str_starts_with($relative,'.btrfs-director/')&&!preg_match('~(^|/)\.btrd-(restore|create)-~',$relative)){
   try{$root=btrdObjectRoot(['filesystem'=>$filesystem,'ref'=>$row['ref']]);$reply=btrdExecConfined($ctx,'compression-get',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$raw=$reply['data']['compression']??null;if(is_string($raw)&&in_array($raw,['','none','no','lzo','zlib','zstd'],true)){$property=$raw;$value=$raw===''||$raw==='no'?'none':$raw;$flags=['compression_nocow'=>($reply['data']['nocow']??false)===true,'compression_nocompress'=>($reply['data']['nocompress']??false)===true];}}catch(Throwable$error){$value=null;}
  }
  $filesystem['subvolumes'][$index]['compression']=$value;
  if($property!==null)$filesystem['subvolumes'][$index]=['compression_property'=>$property]+$flags+$filesystem['subvolumes'][$index];
 }
 return$filesystem;
}

/** Escapes control characters and invalid UTF-8 bytes to \xNN so sample paths stay valid UTF-8 JSON. */
function btrdSanitizeDisplayPath(string $bytes): string {
 $out='';$len=strlen($bytes);$i=0;
 while($i<$len){
  $byte=ord($bytes[$i]);
  if($byte<0x20||$byte===0x7f){$out.=sprintf('\\x%02x',$byte);$i++;continue;}
  if($byte<0x80){$out.=$bytes[$i];$i++;continue;}
  $chunk=substr($bytes,$i,4);
  if(preg_match('/^(?:[\xc2-\xdf][\x80-\xbf]|\xe0[\xa0-\xbf][\x80-\xbf]|[\xe1-\xec\xee\xef][\x80-\xbf]{2}|\xed[\x80-\x9f][\x80-\xbf]|\xf0[\x90-\xbf][\x80-\xbf]{2}|[\xf1-\xf3][\x80-\xbf]{3}|\xf4[\x80-\x8f][\x80-\xbf]{2})/s',$chunk,$m)===1){
   $out.=$m[0];$i+=strlen($m[0]);
  }else{
   $out.=sprintf('\\x%02x',$byte);$i++;
  }
 }
 return$out;
}

/** Bounded on-demand NOCOW/NODATASUM visibility probe; never run implicitly during inventory/refresh. */
function btrdNocowProbe(array $ctx,array $ref,array $options=[]): array {
 btrdReadAuth($ctx);
 $maxEntries=$options['max_entries']??1000;$maxDepth=$options['max_depth']??8;
 if(!is_int($maxEntries)||$maxEntries<1||$maxEntries>2000)btrdFail('INVALID_INPUT','max_entries must be an integer between 1 and 2000');
 if(!is_int($maxDepth)||$maxDepth<0||$maxDepth>16)btrdFail('INVALID_INPUT','max_depth must be an integer between 0 and 16');
 $current=btrdCurrentRef($ctx,btrdScopeRef($ref));
 $filesystem=$current['filesystem'];$relative=btrdPathTokenDecode($current['ref']['path_token']??'');
 $reply=btrdExecConfined($ctx,'nocow-probe',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','max_entries'=>$maxEntries,'max_depth'=>$maxDepth]]);
 $d=$reply['data']??null;
 if(!is_array($d)||!is_bool($d['root_nocow']??null)||!is_bool($d['truncated']??null)||!is_array($d['sample_tokens']??null)||count($d['sample_tokens'])>20)btrdFail('NATIVE_PROTOCOL','Invalid NOCOW probe output');
 $intField=static function(array $arr,string $key): int {
  if(!is_int($arr[$key]??null)||$arr[$key]<0)btrdFail('NATIVE_PROTOCOL','Invalid NOCOW probe counter: '.$key);
  return$arr[$key];
 };
 $scanned=$intField($d,'scanned_entries');$nocowFiles=$intField($d,'nocow_files');$nocowDirs=$intField($d,'nocow_dirs');
 $skippedNested=$intField($d,'skipped_nested');$unreadable=$intField($d,'unreadable_entries');
 $samples=[];
 foreach($d['sample_tokens']as$token){
  if(!is_string($token)||$token==='')btrdFail('NATIVE_PROTOCOL','Invalid NOCOW sample token');
  try{$decoded=btrdPathTokenDecode($token);}catch(BTRDException){btrdFail('NATIVE_PROTOCOL','Unsafe NOCOW sample token');}
  if($decoded===''||str_starts_with($decoded,'/'))btrdFail('NATIVE_PROTOCOL','Unsafe NOCOW sample path');
  $samples[]=btrdSanitizeDisplayPath($decoded);
 }
 $mountFlags=is_array($filesystem['mount_flags']??null)?$filesystem['mount_flags']:['nodatacow'=>false,'nodatasum'=>false];
 $mountNodatacow=($mountFlags['nodatacow']??false)===true;$mountNodatasum=($mountFlags['nodatasum']??false)===true;
 $inodeNocow=$d['root_nocow']||$nocowFiles>0||$nocowDirs>0;
 $hasNocow=$mountNodatacow||$mountNodatasum||$inodeNocow;
 $warnings=[];
 if($mountNodatacow)$warnings[]='Filesystem mounted with nodatacow: new files skip copy-on-write, data checksums and compression.';
 elseif($mountNodatasum)$warnings[]='Filesystem mounted with nodatasum: new file data has no checksums and cannot be verified by scrub.';
 if($inodeNocow)$warnings[]='NOCOW flag (+C) detected. Files created with NOCOW lack data checksums, cannot be verified or repaired by scrub, and do not use Btrfs compression.';
 if($unreadable>0)$warnings[]=$unreadable.' '.($unreadable===1?'entry':'entries').' could not be inspected during the bounded probe.';
 if($d['truncated'])$warnings[]='Bounded scan reached its limit ('.$maxEntries.' entries / depth '.$maxDepth.'); unchecked paths may also carry NOCOW flags.';
 return[
  'schema'=>1,
  'scope'=>$relative===''?$filesystem['mountpoint']:$relative,
  'mount_nodatacow'=>$mountNodatacow,
  'mount_nodatasum'=>$mountNodatasum,
  'root_nocow'=>$d['root_nocow'],
  'inode_nocow'=>$inodeNocow,
  'scanned_entries'=>$scanned,
  'nocow_files'=>$nocowFiles,
  'nocow_dirs'=>$nocowDirs,
  'skipped_nested'=>$skippedNested,
  'unreadable_entries'=>$unreadable,
  'truncated'=>$d['truncated'],
  'max_entries'=>$maxEntries,
  'max_depth'=>$maxDepth,
  'samples'=>$samples,
  'has_nocow'=>$hasNocow,
  'warnings'=>$warnings,
  'checksum_note'=>'NOCOW or nodatasum file data may lack checksums; scrub cannot verify bytes without a checksum.',
 ];
}

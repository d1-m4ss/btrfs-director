<?php
declare(strict_types=1);
function btrdCredentialValidate(array $input): array {
 btrdFields($input,['id','revision','name','host','port','user','known_hosts','private_key'],['name','host','port','user','known_hosts','private_key']);$id=$input['id']??bin2hex(random_bytes(16));if(!is_string($id)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$id)||!is_string($input['name'])||$input['name']===''||strlen($input['name'])>120||preg_match('/[\x00-\x1f]/',$input['name']))btrdFail('INVALID_CREDENTIAL','Invalid credential identity');
 $host=$input['host'];$ipv6=is_string($host)&&str_contains($host,':')&&filter_var($host,FILTER_VALIDATE_IP,FILTER_FLAG_IPV6)!==false;$dns=is_string($host)&&strlen($host)<=253&&preg_match('/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/D',$host)&&!str_contains($host,'..');if(!$ipv6&&!$dns)btrdFail('INVALID_CREDENTIAL','Host must be a literal hostname or IP address');if(!is_int($input['port'])||$input['port']<1||$input['port']>65535||!is_string($input['user'])||!preg_match('/^[a-z_][a-z0-9_-]{0,31}$/D',$input['user']))btrdFail('INVALID_CREDENTIAL','Invalid SSH port or user');
 $known=$input['known_hosts'];if(!is_string($known)||strlen($known)>16384||!preg_match('/^([^\s]+) ssh-ed25519 ([A-Za-z0-9+\/]+={0,2})(?: [^\r\n]*)?\r?\n?$/D',$known,$match))btrdFail('INVALID_CREDENTIAL','Supply exactly one pinned ed25519 known_hosts entry');$expected=$input['port']===22?$host:'['.$host.']:'.$input['port'];if($match[1]!==$expected)btrdFail('INVALID_CREDENTIAL','Pinned host key belongs to a different endpoint');$blob=base64_decode($match[2],true);if($blob===false||strlen($blob)!==51||substr($blob,0,19)!==pack('N',11).'ssh-ed25519'.pack('N',32))btrdFail('INVALID_CREDENTIAL','Malformed ed25519 host key');
 $private=$input['private_key'];if(!is_string($private)||strlen($private)>65536||!preg_match('/\A-----BEGIN OPENSSH PRIVATE KEY-----\r?\n[A-Za-z0-9+\/=\r\n]+-----END OPENSSH PRIVATE KEY-----\r?\n?\z/D',$private))btrdFail('INVALID_CREDENTIAL','An OpenSSH private key is required');
 return['schema'=>1,'id'=>$id,'revision'=>$input['revision']??0,'name'=>$input['name'],'host'=>$host,'port'=>$input['port'],'user'=>$input['user'],'known_hosts'=>$match[1].' ssh-ed25519 '.$match[2]."\n",'private_key'=>$private,'fingerprint'=>'SHA256:'.rtrim(base64_encode(hash('sha256',$blob,true)),'=')];
}
/** The private key is part of the state, which is on the flash drive: every answer says so. */
const BTRD_KEY_NOTICE=['key_folder'=>'/boot/config/plugins/btrfs.director/state','key_notice'=>'The private key is stored unencrypted on the flash drive, in /boot/config/plugins/btrfs.director/state. Flash backups contain it. Removing the plugin does not delete it.'];
/** What the dialogs list row by row. */
function btrdCredentialSummary(array $record): array {return array_intersect_key($record,array_flip(['id','revision','name','host','port','user','fingerprint']));}
function btrdCredentialPublic(array $record): array {return btrdCredentialSummary($record)+BTRD_KEY_NOTICE;}
function btrdCredentialWrite(array $ctx,array $input): array {
 btrdRequireMutationAuth($ctx);$record=btrdCredentialValidate($input);$old=btrdStateReadOptional($ctx,'credentials',$record['id']);if($old!==null){foreach(btrdStateList($ctx,'definitions')as$d)foreach($d['targets']as$target)if(($target['credential_id']??null)===$record['id']&&$d['enabled'])btrdFail('CREDENTIAL_IN_USE','Disable dependent definitions before rotating credentials');}
 $saved=btrdStateCas($ctx,'credentials',$record['id'],$record['revision'],$record);btrdAudit($ctx,['action'=>'credential-saved','id'=>$record['id'],'fingerprint'=>$record['fingerprint']]);return btrdCredentialPublic($saved);
}
/** One lock per key, shared by everything that writes its files or starts to use it. */
function btrdCredentialLock(array $ctx,string $id,bool $wait=false): mixed {
 $lock=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/'.hash('sha256','credential:'.$id).'.lock');if(!flock($lock,$wait?LOCK_EX:LOCK_EX|LOCK_NB)){fclose($lock);btrdFail('BUSY','Another operation is using this SSH key');}return$lock;
}
function btrdCredentialFiles(array $ctx,string $id): array {
 $lock=btrdCredentialLock($ctx,$id,true);try{return btrdCredentialFilesLocked($ctx,$id);}finally{flock($lock,LOCK_UN);fclose($lock);}
}
function btrdCredentialFilesLocked(array $ctx,string $id): array {
 $record=btrdStateRead($ctx,'credentials',$id);$valid=btrdCredentialValidate(array_intersect_key($record,array_flip(['id','revision','name','host','port','user','known_hosts','private_key'])));$directory=btrdStateDirectory($ctx,'ssh');$key=$directory.'/'.$id.'.key';$known=$directory.'/'.$id.'.known_hosts';
 // The state is on the flash drive: private files that already hold this text are not written again.
 foreach([[$key,$valid['private_key']],[$known,$valid['known_hosts']]]as[$path,$text]){try{btrdPrivateFile($path);$same=file_get_contents($path)===$text;}catch(BTRDException){$same=false;}if(!$same)btrdWritePrivateText($path,$text);}
 return['id'=>$id,'revision'=>$record['revision'],'private_key_path'=>$key,'known_hosts_path'=>$known,'host'=>$record['host'],'port'=>$record['port'],'user'=>$record['user'],'fingerprint'=>$record['fingerprint']];
}
/** Read-only preflight gets ephemeral RAM copies; persistent state/ssh is never created or rewritten. */
function btrdCredentialFilesPreview(array $ctx,string $id,array &$cleanup): array {
 $record=btrdStateRead($ctx,'credentials',$id);$valid=btrdCredentialValidate(array_intersect_key($record,array_flip(['id','revision','name','host','port','user','known_hosts','private_key'])));
 $root=btrdRunDirectory($ctx,'credential-preview');$directory=btrdSubdirectory($root,'p'.bin2hex(random_bytes(8)));$key=$directory.'/key';$known=$directory.'/known_hosts';$cleanup[]=$directory;
 $write=static function(string $path,string $text): void{$fd=btrdOpenPrivate($path);try{if(fwrite($fd,$text)!==strlen($text)||!fflush($fd)||!fsync($fd))btrdFail('STATE_UNAVAILABLE','Ephemeral credential copy could not be written');}finally{fclose($fd);}};
 $write($key,$valid['private_key']);$write($known,$valid['known_hosts']);
 return['id'=>$id,'revision'=>$record['revision'],'private_key_path'=>$key,'known_hosts_path'=>$known,'host'=>$record['host'],'port'=>$record['port'],'user'=>$record['user'],'fingerprint'=>$record['fingerprint']];
}
function btrdCredentialReview(array $ctx,array $input): array {
 $record=btrdCredentialValidate($input);$payload=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>$record['revision'],'request'=>['credential_hash'=>hash('sha256',btrdCanonical($record))]];$review=btrdReviewCreate($ctx,'credential-save',$payload);$review['summary']=btrdCredentialSummary($record);return$review+BTRD_KEY_NOTICE;
}
function btrdCredentialConfirm(array $ctx,array $input,string $token): array {
 $record=btrdCredentialValidate($input);$proof=btrdReviewConsume($ctx,$token,['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>$record['revision'],'request'=>['credential_hash'=>hash('sha256',btrdCanonical($record))]]);if($proof['evidence']['action']!=='credential-save')btrdFail('REVIEW_ACTION_CHANGED','Credential confirmation belongs to another action');return btrdCredentialWrite($ctx,$input);
}
/** Names of the definitions that send to each credential, keyed by credential ID. */
function btrdCredentialUse(array $ctx): array {
 $used=[];foreach(btrdStateList($ctx,'definitions')as$d)foreach($d['targets']??[]as$target)if(isset($target['credential_id']))$used[$target['credential_id']][$d['id']]=(string)($d['name']??$d['id']);return array_map('array_values',$used);
}
function btrdCredentialUnused(array $ctx,array $input): array {
 btrdRequireMutationAuth($ctx);$id=$input['id']??null;if(!is_string($id)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$id))btrdFail('INVALID_CREDENTIAL','Invalid credential identity');$record=btrdStateRead($ctx,'credentials',$id);$used=btrdCredentialUse($ctx)[$id]??[];if($used)btrdFail('CREDENTIAL_IN_USE','Choose another key in '.implode(', ',array_slice($used,0,10)).' first');return$record;
}
function btrdCredentialRemovePayload(array $record): array {
 return['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>$record['revision'],'request'=>['remove_credential'=>$record['id'],'fingerprint'=>$record['fingerprint']]];
}
function btrdCredentialRemoveReview(array $ctx,array $input): array {
 btrdFields($input,['id'],['id']);$record=btrdCredentialUnused($ctx,$input);$review=btrdReviewCreate($ctx,'credential-delete',btrdCredentialRemovePayload($record));$review['summary']=btrdCredentialSummary($record);return$review+BTRD_KEY_NOTICE;
}
function btrdCredentialRemove(array $ctx,array $input): array {
 btrdFields($input,['id','token'],['id','token']);if(!is_string($input['token']))btrdFail('REVIEW_INVALID','Invalid signed review');$lock=btrdCredentialLock($ctx,is_string($input['id'])?$input['id']:'');try{return btrdCredentialRemoveLocked($ctx,$input);}finally{flock($lock,LOCK_UN);fclose($lock);}
}
function btrdCredentialRemoveLocked(array $ctx,array $input): array {
 $record=btrdCredentialUnused($ctx,$input);$proof=btrdReviewConsume($ctx,$input['token'],btrdCredentialRemovePayload($record));if($proof['evidence']['action']!=='credential-delete')btrdFail('REVIEW_ACTION_CHANGED','Removal confirmation belongs to another action');
 $directory=btrdStateDirectory($ctx,'ssh');foreach(['.key','.known_hosts']as$suffix){$path=$directory.'/'.$record['id'].$suffix;clearstatcache(true,$path);if(!file_exists($path)&&!is_link($path))continue;btrdPrivateFile($path);if(!unlink($path))btrdFail('STATE_UNAVAILABLE','Key file removal failed');}
 btrdStateDelete($ctx,'credentials',$record['id'],$record['revision']);
 btrdAudit($ctx,['action'=>'credential-removed','id'=>$record['id'],'fingerprint'=>$record['fingerprint']]);return['removed'=>$record['id']];
}

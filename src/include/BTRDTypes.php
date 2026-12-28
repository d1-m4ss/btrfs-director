<?php
declare(strict_types=1);
final class BTRDException extends RuntimeException { public function __construct(public string $errorCode,string $message,public array $details=[]){parent::__construct($message);} }
function btrdFail(string $code,string $message,array $details=[]): never { throw new BTRDException($code,$message,$details); }
function btrdFields(array $record,array $allowed,array $required=[]): void {
 foreach($required as $key)if(!array_key_exists($key,$record))btrdFail('INVALID_INPUT','Missing '.$key);
 foreach($record as $key=>$_)if(!in_array($key,$allowed,true))btrdFail('INVALID_INPUT','Unknown field '.$key);
}
function btrdUuid(mixed $value): string {
 if(!is_string($value)||!preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iD',$value))btrdFail('INVALID_IDENTITY','Invalid UUID');
 return strtolower($value);
}
function btrdCanonical(mixed $value): string {
 $sort=static function(mixed $v)use(&$sort):mixed {if(!is_array($v))return$v;if(!array_is_list($v))ksort($v,SORT_STRING);foreach($v as$key=>$item)$v[$key]=$sort($item);return$v;};
 try{return json_encode($sort($value),JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);}catch(JsonException){btrdFail('INVALID_INPUT','Value is not valid JSON');}
}
function btrdPathTokenEncode(string $bytes): string {return rtrim(strtr(base64_encode($bytes),'+/','-_'),'=');}
function btrdPathTokenDecode(string $token): string {
 if(!preg_match('/^[A-Za-z0-9_-]*$/D',$token))btrdFail('INVALID_PATH_TOKEN','Malformed path token');
 $bytes=base64_decode(strtr($token,'-_','+/'),true);
 if($bytes===false||btrdPathTokenEncode($bytes)!==$token)btrdFail('INVALID_PATH_TOKEN','Noncanonical path token');
 if(str_contains($bytes,"\0")||str_starts_with($bytes,'/'))btrdFail('PATH_OUTSIDE_ROOT','Path is not relative');
 foreach(explode('/',$bytes)as$part)if($part==='..'||$part==='.')btrdFail('PATH_OUTSIDE_ROOT','Traversal is forbidden');
 return$bytes;
}
function btrdObjectRef(array $ref): array {
 btrdFields($ref,['fsid','uuid','subvol_id','path_token','mount_identity'],['fsid','uuid','subvol_id','path_token','mount_identity']);
 $ref['fsid']=btrdUuid($ref['fsid']);$ref['uuid']=btrdUuid($ref['uuid']);
 if(!is_string($ref['subvol_id'])||!preg_match('/^[1-9][0-9]*$/D',$ref['subvol_id'])||strlen($ref['subvol_id'])>20||(int)$ref['subvol_id']<5)btrdFail('INVALID_IDENTITY','Invalid subvolume ID');
 if(!is_string($ref['path_token']))btrdFail('INVALID_PATH_TOKEN','Expected opaque token');btrdPathTokenDecode($ref['path_token']);
 if((!is_string($ref['mount_identity'])&&!is_array($ref['mount_identity']))||empty($ref['mount_identity']))btrdFail('INVALID_IDENTITY','Mount identity is required');
 return$ref;
}
function btrdFilesystemRef(array $ref): array {
 btrdFields($ref,['kind','fsid','subvol_id','mount_identity'],['kind','fsid','subvol_id','mount_identity']);if($ref['kind']!=='filesystem')btrdFail('INVALID_IDENTITY','Expected filesystem authority');$ref['fsid']=btrdUuid($ref['fsid']);if(!is_string($ref['subvol_id'])||!preg_match('/^[1-9][0-9]*$/D',$ref['subvol_id'])||strlen($ref['subvol_id'])>20||(int)$ref['subvol_id']<5)btrdFail('INVALID_IDENTITY','Invalid mounted-root ID');if((!is_string($ref['mount_identity'])&&!is_array($ref['mount_identity']))||empty($ref['mount_identity']))btrdFail('INVALID_IDENTITY','Mount identity is required');return$ref;
}
function btrdScopeRef(array $ref): array {return isset($ref['kind'])?btrdFilesystemRef($ref):btrdObjectRef($ref);}
/** A directory of the mounted root belongs to no other subvolume, so these actions accept the filesystem authority. */
const BTRD_DIRECTORY_SCOPE=['movedirectory','deletedirectory','convertdirectory','resumeconversion','cancelconversion','cleanupmutation'];
function btrdScopeAction(array $scope,string $action): void {
 foreach(['objects','targets']as$kind)foreach($scope[$kind]as$ref)if(($ref['kind']??null)==='filesystem'){
  // definition-control (enable, disable, delete) names the receivers of the job it switches; it writes nothing there.
  $allowed=$kind==='objects'?['create','quota','scrub-start','scrub-resume','scrub-cancel','balance-start','balance-pause','balance-resume','balance-cancel','device-add','device-remove','device-replace','device-resize','replace-cancel','device-stats-reset','maintenance-schedule','recovery-acknowledge','retained-release','journal-quarantine',...BTRD_DIRECTORY_SCOPE]:['create','snapshot','clone','replication','policy','definition-control','recovery-acknowledge','retained-release','journal-quarantine'];
  if(!in_array($action,$allowed,true))btrdFail('FILESYSTEM_SCOPE_FORBIDDEN','Filesystem authority cannot authorize this object operation');
 }
}
function btrdScope(array $scope): array {
 btrdFields($scope,['objects','targets','exclusions'],['objects','targets','exclusions']);
 foreach(['objects','targets']as$kind){if(!is_array($scope[$kind])||!array_is_list($scope[$kind]))btrdFail('INVALID_INPUT','Scope must contain lists');foreach($scope[$kind]as&$ref)$ref=btrdScopeRef($ref);unset($ref);}
 if(!is_array($scope['exclusions']))btrdFail('INVALID_INPUT','Invalid exclusions');return$scope;
}
function btrdOutcome(bool $ok,string $code,array $evidence=[]): array {return['ok'=>$ok,'code'=>$code,'evidence'=>$evidence];}

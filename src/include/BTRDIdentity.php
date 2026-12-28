<?php
declare(strict_types=1);
function btrdParseIdentity(string $kind,string $text,string $version): array {
 if(!preg_match('/^(?:btrfs-progs\s+)?v?[67]\.[0-9]+(?:\.[0-9]+)?$/D',$version))btrdFail('UNSUPPORTED_VERSION','Unsupported identity output version');
 if($kind==='subvolume-show'){
  $fields=[];foreach(explode("\n",$text)as$line)if(preg_match('/^\t([^:]+):\s*(.*)$/D',$line,$m)){if(isset($fields[$m[1]]))btrdFail('IDENTITY_AMBIGUOUS','Duplicate identity field');$fields[$m[1]]=$m[2];}
  foreach(['UUID','Subvolume ID']as$key)if(!isset($fields[$key]))btrdFail('IDENTITY_INCOMPLETE','Missing native identity');
  $uuid=btrdUuid($fields['UUID']);$id=$fields['Subvolume ID'];if(!preg_match('/^[1-9][0-9]*$/D',$id)||(int)$id<5)btrdFail('IDENTITY_INCOMPLETE','Invalid native ID');
  $out=['uuid'=>$uuid,'subvol_id'=>$id,'ro'=>str_contains($fields['Flags']??'','readonly')];
  foreach(['Parent UUID'=>'parent_uuid','Received UUID'=>'received_uuid']as$key=>$target)$out[$target]=!isset($fields[$key])||$fields[$key]==='-'?null:btrdUuid($fields[$key]);
  foreach(['Generation'=>'generation','Gen at creation'=>'creation_generation','Send transid'=>'send_transid','Receive transid'=>'receive_transid']as$key=>$target)if(isset($fields[$key])){if(!ctype_digit($fields[$key]))btrdFail('IDENTITY_INCOMPLETE','Invalid generation');$out[$target]=$fields[$key];}return$out;
 }
 if($kind==='filesystem-show'){
  if(!preg_match_all('/uuid:\s*([a-f0-9-]{36})/i',$text,$matches)||count($matches[1])!==1)btrdFail('IDENTITY_AMBIGUOUS','Expected one filesystem');
  preg_match_all('/devid\s+([0-9]+)\s+size\s+\S+\s+used\s+\S+\s+path\s+([^\n]+)/',$text,$devices,PREG_SET_ORDER);
  if(!$devices||!preg_match('/Total devices\s+([0-9]+)/',$text,$total)||count($devices)!==(int)$total[1])btrdFail('IDENTITY_INCOMPLETE','Incomplete device membership');
  return['fsid'=>btrdUuid($matches[1][0]),'devices'=>array_map(static fn($d)=>['devid'=>$d[1],'path_token'=>btrdPathTokenEncode($d[2])],$devices)];
 }
 btrdFail('INVALID_INPUT','Unknown identity output kind');
}
/** Reads the helper's optional default-subvolume readback; null means the native fixture did not report it. */
function btrdDefaultSubvolume(array $data): ?string {
 if(!array_key_exists('default_subvol_id',$data)||$data['default_subvol_id']===null)return null;
 $id=$data['default_subvol_id'];
 if(!is_string($id)||!preg_match('/^[1-9][0-9]{0,19}$/D',$id)||strlen($id)===20&&strcmp($id,'18446744073709551615')>0||strlen($id)===1&&$id<'5')btrdFail('NATIVE_PROTOCOL','Invalid default subvolume identity');return$id;
}
/** The default subvolume must be known before a destructive rename/delete; missing or null fails closed. */
function btrdDefaultSubvolumeId(array $filesystem): string {
 $id=$filesystem['default_subvol_id']??null;
 if(!is_string($id)||!preg_match('/^[1-9][0-9]{0,19}$/D',$id)||strlen($id)===20&&strcmp($id,'18446744073709551615')>0||strlen($id)===1&&$id<'5')btrdFail('DEFAULT_SUBVOLUME_UNKNOWN','The filesystem default subvolume could not be confirmed, so the change was refused.');return$id;
}
function btrdIdentityMatches(array $actual,array $expected): bool {
 if(($actual['ambiguous']??false)||($expected['ambiguous']??false))return false;
 try{return btrdCanonical(btrdScopeRef($actual))===btrdCanonical(btrdScopeRef($expected));}catch(BTRDException){return false;}
}

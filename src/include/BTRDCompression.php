<?php
declare(strict_types=1);
/** compress= or compress-force= of a mount; null when the mount sets none. */
function btrdMountCompression(array $options): ?array {
 $found=null;
 foreach($options as$option){
  if(!preg_match('/^compress(-force)?(?:=([a-z]+)(?::(-?\d+))?)?$/D',trim($option),$m))continue;
  $algorithm=($m[2]??'')===''?'zlib':$m[2];
  $found=in_array($algorithm,['no','none'],true)?null:['algorithm'=>$algorithm,'level'=>$m[3]??null,'force'=>($m[1]??'')!==''];
 }
 return$found;
}
/**
 * What a new file in this folder gets, as the kernel decides it: no data COW or checksums, on the mount
 * or on the folder (chattr +C), means no compression; the property names the algorithm; compress-force
 * overrides chattr +m, the "no" property and the heuristic.
 */
function btrdCompressionEffective(string $property,array $mountFlags,?array $mount,bool $nocow=false,bool $nocompress=false): array {
 $result=static fn(string $algorithm,string $source,?string $level=null,bool $forced=false):array=>['algorithm'=>$algorithm,'level'=>$level,'source'=>$source,'forced'=>$forced];
 if(($mountFlags['nodatacow']??false)===true||($mountFlags['nodatasum']??false)===true)return$result('none','nocow');
 if($nocow)return$result('none','nocow-flag');
 $forced=($mount['force']??false)===true;
 $refused=in_array($property,['no','none'],true);
 if($refused||$nocompress){
  if(!$forced)return$result('none',$refused?'property':'nocompress');
  if($refused||$property==='')return$result($mount['algorithm'],'mount',$mount['level'],true);
 }
 // The property names no level; with the same algorithm the mount option's level applies.
 if($property!=='')return$result($property,'property',$mount!==null&&$mount['algorithm']===$property?$mount['level']:null,$forced);
 return$mount===null?$result('none','default'):$result($mount['algorithm'],'mount',$mount['level'],$forced);
}
/** Adds the mount option and, for every subvolume whose property was read, the effective result. */
function btrdCompressionView(array $filesystem,string $mountOptions): array {
 $flags=is_array($filesystem['mount_flags']??null)?$filesystem['mount_flags']:[];
 $mount=btrdMountCompression(explode(',',$mountOptions));$filesystem['compression_mount']=$mount;
 foreach($filesystem['subvolumes']??[]as$index=>$row)if(is_string($row['compression_property']??null))$filesystem['subvolumes'][$index]['compression_effective']=btrdCompressionEffective($row['compression_property'],$flags,$mount,($row['compression_nocow']??false)===true,($row['compression_nocompress']??false)===true);
 return$filesystem;
}
/** How a bounded number of existing files are stored; read only when the user asks. */
function btrdCompressionProbe(array $ctx,array $ref): array {
 btrdReadAuth($ctx);
 $current=btrdCurrentRef($ctx,btrdScopeRef($ref));
 $d=btrdExecConfined($ctx,'nocow-probe',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','max_entries'=>2000,'max_depth'=>16,'extents'=>true]])['data']??null;
 $out=[];
 foreach(['data_bytes','compressed_bytes','shared_bytes']as$key){if(!is_string($d[$key]??null)||!preg_match('/^\d{1,20}$/D',$d[$key]))btrdFail('NATIVE_PROTOCOL','Invalid compression measurement');$out[$key]=$d[$key];}
 foreach(['files','unreadable_entries','skipped_nested']as$key){if(!is_int($d[$key]??null)||$d[$key]<0)btrdFail('NATIVE_PROTOCOL','Invalid compression measurement');$out[$key]=$d[$key];}
 if(!is_bool($d['truncated']??null))btrdFail('NATIVE_PROTOCOL','Invalid compression measurement');
 return$out+['truncated'=>$d['truncated']];
}

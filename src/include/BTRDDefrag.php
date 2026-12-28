<?php
declare(strict_types=1);
/** Free and total bytes of a mount, as statvfs reports them. */
function btrdDefragSpace(array $ctx,string $mountpoint): array {
 if(isset($ctx['defrag_space']))return($ctx['defrag_space'])($mountpoint);
 $free=@disk_free_space($mountpoint);$total=@disk_total_space($mountpoint);if($free===false||$total===false)btrdFail('DIAGNOSTICS_INCOMPLETE','Free space of the filesystem is unknown');return['free'=>(int)$free,'total'=>(int)$total];
}
/** chattr +C on the subvolume itself: files made in it are NOCOW. */
function btrdDefragNocow(array $ctx,array $current): bool {
 if(isset($ctx['defrag_nocow']))return($ctx['defrag_nocow'])($current);
 $nocow=btrdExecConfined($ctx,'compression-get',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0']])['data']['nocow']??null;
 if(!is_bool($nocow))btrdFail('NATIVE_PROTOCOL','Invalid property readback');return$nocow;
}
/**
 * The reviewed request. It must come out the same at review and at execute, so the default limit
 * follows the size of the filesystem and the critical space alert, never the current free space.
 */
function btrdDefragRequest(array $ctx,array $current,mixed $input): array {
 if(!is_array($input)||array_diff(array_keys($input),['compression','reserve_bytes']))btrdFail('INVALID_INPUT','Recompression options must be an object');
 $compression=$input['compression']??null;if(!in_array($compression,['','zlib','lzo','zstd'],true))btrdFail('INVALID_INPUT','Choose zstd, lzo, zlib or defragment without compression');
 if(($current['ref']['kind']??null)==='filesystem'||(string)($current['ref']['subvol_id']??'')==='5')btrdFail('TOP_LEVEL_FORBIDDEN','Select a subvolume below the top level');
 if(($current['object']['ro']??null)!==false)btrdFail('READONLY_SOURCE','Only a writable subvolume can be rewritten');
 if(($ctx['capabilities']['defrag']??false)!==true)btrdFail('CAPABILITY_UNAVAILABLE','Recompression is unavailable on this system');
 if($compression!==''){
  $mount=$current['filesystem']['mount_flags']??[];
  if(($mount['nodatacow']??false)===true||($mount['nodatasum']??false)===true||btrdDefragNocow($ctx,$current))btrdFail('DEFRAG_NOCOW','NOCOW data cannot be compressed; choose Defragment only');
 }
 $space=btrdDefragSpace($ctx,$current['filesystem']['mountpoint']);
 $reserve=(string)($input['reserve_bytes']??'');
 if($reserve==='')$reserve=(string)intdiv($space['total']*(100-(int)btrdAlertPreferences($ctx)['space_critical_percent']),100);
 if(!preg_match('/^[1-9][0-9]{0,17}$/D',$reserve))btrdFail('INVALID_INPUT','The free space limit must be a positive number of bytes');
 if($space['free']<=(int)$reserve)btrdFail('DEFRAG_NO_SPACE','Free space is already at the limit');
 return['compression'=>$compression,'reserve_bytes'=>$reserve];
}
/** What the review shows beside the request; live values that may differ at execute. */
function btrdDefragSummary(array $ctx,array $intent): array {
 $ref=$intent['scope']['objects'][0];$current=btrdCurrentRef($ctx,$ref);$space=btrdDefragSpace($ctx,$current['filesystem']['mountpoint']);
 $path=btrdPathTokenDecode($ref['path_token']);$snapshots=0;$nested=0;
 foreach($current['filesystem']['subvolumes']as$row){if(($row['parent_uuid']??null)===$ref['uuid']&&($row['ro']??false)===true)$snapshots++;if(str_starts_with(btrdPathTokenDecode($row['ref']['path_token']),$path.'/'))$nested++;}
 try{$measured=btrdCompressionProbe($ctx,$ref);}catch(BTRDException){$measured=null;}
 return['ok'=>true,'path'=>rtrim($current['filesystem']['mountpoint'],'/').'/'.$path,'free_bytes'=>(string)$space['free'],'snapshots'=>$snapshots,'nested'=>$nested,'measured'=>$measured]+$intent['request']['defrag'];
}
function btrdDefrag(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['defrag']);$ref=btrdObjectRef($job['payload']['ref']);
 if(!btrdIdentityMatches($job['scope']['objects'][0]??[],$ref))btrdFail('REVIEW_SCOPE_CHANGED','Recompression intent changed');
 $current=btrdCurrentRef($ctx,$ref);$options=btrdDefragRequest($ctx,$current,$job['payload']['defrag']??null);
 btrdStartDone($ctx);
 $data=btrdExecConfined($ctx,'defrag',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','display'=>btrdSanitizeDisplayPath(rtrim($current['filesystem']['mountpoint'],'/').'/'.btrdPathTokenDecode($ref['path_token'])),'compression'=>$options['compression'],'reserve_bytes'=>(int)$options['reserve_bytes']]])['data']??null;
 if(!is_array($data))btrdFail('NATIVE_PROTOCOL','Invalid recompression result');
 btrdCurrentRef($ctx,$ref);
 return btrdDefragResult($ctx,$ref,$options['compression'],$data);
}
/** What the helper reported, as the outcome of the job. */
function btrdDefragResult(array $ctx,array $ref,string $compression,array $data): array {
 if(!is_bool($data['stopped']??null)||!is_bool($data['metadata']??null)||!is_bool($data['metadata_unknown']??null)||!is_int($data['exit']??null)||!is_string($data['messages']??null))btrdFail('NATIVE_PROTOCOL','Invalid recompression result');
 $messages=btrdSanitizeDisplayPath(str_replace("\n",' ',substr(trim((string)base64_decode(strtr($data['messages'],'-_','+/'))),-600)));
 $skipped=$data['skipped']??null;if(!is_array($skipped)||array_filter($skipped,static fn($count)=>!is_int($count)||$count<0))btrdFail('NATIVE_PROTOCOL','Invalid recompression result');
 $evidence=['objects'=>[$ref],'compression'=>$compression,'skipped'=>$skipped,'steps'=>$data['steps']??null,'free_before'=>$data['free_before']??null,'free_after'=>$data['free_after']??null,'exit'=>$data['exit'],'messages'=>$messages];
 $unread=$data['exit']===0?'':' Some files were not rewritten: '.$messages;
 $failed=static fn(string $code,string $message):array=>array_replace(btrdOutcome(false,$code,$evidence),['effect'=>false,'message'=>$message]);
 if($data['metadata_unknown'])return$failed('DEFRAG_METADATA_UNKNOWN','Stopped: the room left for metadata could not be read.'.$unread);
 if($data['metadata'])return$failed('DEFRAG_METADATA_LIMIT','Stopped: there is too little room for metadata, and no unallocated space for more. Free up space or run a balance.'.$unread);
 if($data['stopped'])return$failed('DEFRAG_SPACE_LIMIT','Stopped at the free space limit. What is already rewritten stays so; the rest is unchanged. A new run starts from the beginning'.($compression===''?'.':' and rewrites the parts that are not compressed with '.$compression.' yet. Parts that hardly compress are rewritten again.').$unread);
 if($data['exit']!==0)return$failed('DEFRAG_FAILED',ltrim($unread));
 return btrdDefragDone($ctx,$ref,$evidence);
}
/** Every step finished; only a new S09 measurement that saw data lets the run be called verified. */
function btrdDefragDone(array $ctx,array $ref,array $evidence): array {
 try{$measured=isset($ctx['defrag_measure'])?($ctx['defrag_measure'])($ref):btrdCompressionProbe($ctx,$ref);}
 catch(BTRDException){$measured=null;}
 // The work is done either way; without a measurement it is only not proven.
 if($measured===null||$measured['data_bytes']==='0')return btrdOutcome(true,'DEFRAG_UNMEASURED',$evidence+($measured===null?[]:['measured'=>$measured]))+['warning'=>'DEFRAG_UNMEASURED'];
 // Compression was asked for and none is seen: done, but nothing proves that it worked.
 if(($evidence['compression']??'')!==''&&($measured['compressed_bytes']??null)==='0')return btrdOutcome(true,'DEFRAG_NOT_COMPRESSED',$evidence+['measured'=>$measured])+['warning'=>'DEFRAG_NOT_COMPRESSED'];
 return btrdOutcome(true,'DEFRAG_DONE',$evidence+['measured'=>$measured,'verified'=>true]);
}

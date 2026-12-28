<?php
declare(strict_types=1);
/** `btrfs filesystem usage -b`: the overall block only. Null when a value is not exactly there. */
function btrdSpaceOverall(string $text): ?array {
 $labels=['device_size'=>'Device size','device_allocated'=>'Device allocated','device_unallocated'=>'Device unallocated','used'=>'Used','free_estimated'=>'Free (estimated)','global_reserve'=>'Global reserve'];$out=[];
 foreach($labels as$key=>$label){$sign=$key==='device_unallocated'?'-?':'';if(!preg_match('/^[ \t]+'.preg_quote($label,'/').':[ \t]+('.$sign.'[0-9]{1,20})(?:[ \t]+\((?:min|used): ([0-9]{1,20})\))?[ \t]*$/m',$text,$m))return null;$out[$key]=$m[1];if($key==='free_estimated')$out['free_min']=$m[2]??null;if($key==='global_reserve')$out['global_reserve_used']=$m[2]??null;}
 return$out;
}
/** `btrfs device usage -b`: what each device holds per kind and profile. Its "Device size" is 0 without /dev, so sizes come from the diagnostic ioctls. */
function btrdSpaceDevices(string $text): ?array {
 $devices=[];foreach(preg_split('/\n[ \t]*\n/',trim($text))as$block){
  $lines=preg_split('/\n/',$block);if(!preg_match('/^(.*), ID: ([0-9]{1,6})$/D',array_shift($lines),$head))return null;
  $device=['devid'=>$head[2],'path'=>btrdDevicePath($head[1]),'unallocated'=>null,'kinds'=>[]];
  foreach($lines as$line){if(!preg_match('/^[ \t]+([A-Za-z0-9+ ]+?)(?:,([A-Za-z0-9]+(?:\/[0-9]+)?))?:[ \t]*(-?[0-9]{1,20})$/D',$line,$m))return null;
   // RAID0/10/5/6 carry the stripe count (RAID10/4); only Unallocated can be negative.
   if($m[3][0]==='-'&&($m[2]!==''||$m[1]!=='Unallocated'))continue;
   if($m[2]!=='')$device['kinds'][]=['kind'=>$m[1],'profile'=>$m[2],'bytes'=>$m[3]];elseif($m[1]==='Unallocated')$device['unallocated']=$m[3];}
  if($device['unallocated']===null)return null;$devices[]=$device;if(count($devices)>256)return null;
 }
 return$devices?:null;
}
/** `btrfs subvolume list -d`: deleted subvolumes whose space the cleaner has not released yet. */
function btrdSpacePendingDeletion(string $text): ?int {
 $count=0;foreach(preg_split('/\n/',trim($text))as$line){if($line==='')continue;if(!preg_match('/^ID [0-9]+ gen [0-9]+ .*path DELETED$/D',$line))return null;$count++;}return$count;
}
/** A message of the helper: base64url, so that names in any language arrive whole. */
function btrdSpaceText(mixed $messages): string {
 return is_string($messages)?(string)base64_decode(strtr($messages,'-_','+/')):'';
}
/** Standard error of a tool, one line, for a reason; the confined path means nothing to the user. */
function btrdSpaceSaid(mixed $messages): string {
 $messages=btrdSpaceText($messages);if(trim($messages)==='')return'';
 return' It said: '.btrdSanitizeDisplayPath(str_replace(['/btrd/source/0',"\n"],['the filesystem',' '],substr(trim($messages),-300)));
}
/** Each section stands alone: an unknown one is null and never a zero. */
function btrdSpaceUsageData(mixed $raw): ?array {
 if(!is_array($raw))return null;
 $read=static fn(string $key,callable $parse)=>is_string($raw[$key]??null)?$parse($raw[$key]):null;
 $out=['overall'=>$read('filesystem','btrdSpaceOverall'),'devices'=>$read('devices','btrdSpaceDevices'),'pending_deletion'=>$read('deleted','btrdSpacePendingDeletion')];
 foreach(['overall'=>['filesystem','filesystem usage'],'devices'=>['devices','device usage'],'pending_deletion'=>['deleted','subvolume list -d']]as$section=>[$key,$command])if($out[$section]===null)$out[$section.'_reason']=(is_string($raw[$key]??null)?"The output of btrfs $command was not understood.":"btrfs $command did not answer.").btrdSpaceSaid($raw[$key.'_messages']??null);
 return$out;
}
/** `btrfs filesystem du -s --raw`: one line of totals on standard output; warnings mean files were left out. */
function btrdSpaceDuResult(array $data): array {
 $messages=btrdSpaceText($data['messages']??null);
 if(($data['exit']??1)!==0)return['ok'=>true,'reason'=>str_contains($messages,'No such file or directory')?'Files changed while they were counted. Count again.':'btrfs filesystem du failed.'.btrdSpaceSaid($data['messages']??null)];
 if(!preg_match('/^[ \t]*([0-9]{1,20})[ \t]+([0-9]{1,20})[ \t]+([0-9]{1,20})[ \t]+\/btrd\//m',is_string($data['output']??null)?$data['output']:'',$m))return['ok'=>true,'reason'=>'The output of btrfs filesystem du was not understood.'];
 return['ok'=>true,'total'=>$m[1],'exclusive'=>$m[2],'set_shared'=>$m[3],'partial'=>str_contains($messages,'WARNING:')];
}
/** Read on request: it asks for the extents of every file, nested subvolumes included. */
function btrdSpaceDu(array $ctx,array $ref): array {
 btrdReadAuth($ctx);$current=btrdCurrentRef($ctx,btrdScopeRef($ref));
 // One count at a time: the background run ends, and none starts beside this one.
 btrdSizeYield($ctx);$gate=btrdSizeGate($ctx);flock($gate,LOCK_SH|LOCK_NB);
 // Given a minute, as the explicit wake of the file browser is.
 $ctx['request_scoped']=false;$ctx['execution_deadline']=($ctx['clock'])()+60;$ctx['execution_limits']['space-du']=60;
 // A stop must not wait for it: the count holds the disk.
 $ctx['process_abort']=static fn():bool=>btrdStopRequested([]);
 try{$data=btrdExecConfined($ctx,'space-du',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0']])['data']??[];}
 catch(BTRDException$e){if($e->errorCode==='PROCESS_ABORTED')return['ok'=>true,'reason'=>'Director was stopped while it counted.'];if($e->errorCode!=='PROCESS_LIMIT')throw$e;return['ok'=>true,'reason'=>'btrfs filesystem du did not finish in 60 seconds.'];}
 return btrdSpaceDuResult($data);
}

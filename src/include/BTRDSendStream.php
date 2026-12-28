<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDCapabilities.php';
/**
 * S13: the send stream of one receiver. Version 2, with or without compressed data, is used only when the
 * definition asks for it and kernel and btrfs-progs can do it on this server and on the receiver; else version 1.
 */
function btrdSendStream(string $wanted,array $sender,?array $receiver): array {
 $result=['requested'=>$wanted,'used'=>'v1','reason'=>''];if($wanted==='v1')return$result;
 foreach(['This server'=>$sender,'Receiver'=>$receiver]as$side=>$platform){
  if($platform===null)return array_replace($result,['reason'=>$side.': it did not report its versions. Update BTRFS Director there.']);
  $row=btrdCapabilityMatrix(['send-v2'=>true],$platform['kernel']??null,$platform['btrfs_progs']??null)['send-v2'];
  if(!$row['available'])return array_replace($result,['reason'=>$side.': '.$row['reason']]);
 }
 return array_replace($result,['used'=>$wanted]);
}
/** The versions of this server, as the diagnostics of the source filesystem report them. Unknown means version 1. */
function btrdSendPlatform(array $ctx,array $filesystem): array {
 try{return btrdDiagnostics($ctx,$filesystem)['platform'];}catch(BTRDException){return['kernel'=>null,'btrfs_progs'=>null];}
}
/** A local receiver is this server; an SSH receiver reports its own versions with its listing. */
function btrdTargetStream(array $ctx,array $definition,array $filesystem,string $type,?array $listing): array {
 $wanted=$definition['send_stream']??'v1';if($wanted==='v1')return btrdSendStream('v1',[],null);
 $sender=btrdSendPlatform($ctx,$filesystem);
 return btrdSendStream($wanted,$sender,$type==='ssh'?($listing['platform']??null):$sender);
}

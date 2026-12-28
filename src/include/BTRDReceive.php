<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDTypes.php';
/** S13: the destination checks of btrdVerifyReceive, named by the code a failed one returns, in the order they are made. */
const BTRD_RECEIVE_CHECKS=['IDENTITY_INCOMPLETE','RECEIVE_WRITABLE','RECEIVED_UUID_MISMATCH','TRANSFER_INCOMPLETE','READBACK_REQUIRED','MANIFEST_MISMATCH','TARGET_IDENTITY_CHANGED'];
function btrdReceiveChecks(string $result,bool $hasReceiver,bool $compared=true): array {
 $failed=array_search($result,BTRD_RECEIVE_CHECKS,true);$last=count(BTRD_RECEIVE_CHECKS)-1;$rows=[];
 foreach(BTRD_RECEIVE_CHECKS as$i=>$code)$rows[]=['code'=>$code,'state'=>$failed===false?($i===$last&&!$hasReceiver?'not-run':'passed'):($i<$failed?'passed':($i===$failed?'failed':'not-run'))];
 // A delivery checks metadata only (design, ReceiveVerified): the list says that the contents were not compared.
 if(!$compared)$rows[array_search('MANIFEST_MISMATCH',BTRD_RECEIVE_CHECKS,true)]['state']='not-run';
 return$rows;
}
function btrdVerifyReceive(array $ctx,array $source,array $target,array $jobEvidence): array {
 $hasReceiver=isset($jobEvidence['expected_receiver_fsid'])||isset($jobEvidence['expected_target']);$compared=($jobEvidence['content_compared']??true)!==false;
 $fail=static fn(string $code):array=>['ok'=>false,'verified'=>false,'code'=>$code,'checks'=>btrdReceiveChecks($code,$hasReceiver,$compared)];
 foreach(['fsid','uuid','subvol_id']as$key)if(empty($source[$key])||empty($target[$key]))return$fail('IDENTITY_INCOMPLETE');
 try{foreach([$source,$target]as$object){btrdUuid($object['fsid']);btrdUuid($object['uuid']);if(!is_string($object['subvol_id'])||!preg_match('/^[1-9][0-9]*$/D',$object['subvol_id'])||(int)$object['subvol_id']<5)return$fail('IDENTITY_INCOMPLETE');}}catch(BTRDException){return$fail('IDENTITY_INCOMPLETE');}
 if(($source['ro']??false)!==true||($target['ro']??false)!==true)return$fail('RECEIVE_WRITABLE');
 if(!isset($target['received_uuid'])||$target['received_uuid']!==$source['uuid']||$target['uuid']===$source['uuid'])return$fail('RECEIVED_UUID_MISMATCH');
 $direct=($jobEvidence['sender_exit']??null)===0&&($jobEvidence['receiver_exit']??null)===0;
 $transaction=$jobEvidence['transaction']??[];// btrbk's success alone is no proof: `send | receive` has no pipefail. The helper's record of the send's own end is.
 $native=($jobEvidence['send_record']??false)===true&&($jobEvidence['btrbk_exit']??null)===0&&is_array($transaction)&&($transaction['type']??null)==='send-receive'&&($transaction['status']??null)==='success';
 if($native){$su=$transaction['source_url']??'';$tu=$transaction['target_url']??'';$native=is_string($su)&&is_string($tu)&&preg_match('~^/btrd/snapshots/[A-Za-z0-9_-]+/[A-Za-z0-9_.+-]+$~D',$su)&&preg_match('~^(?:ssh://[A-Za-z0-9.\[\]:-]+)?/btrd/targets/[A-Za-z0-9_-]+/[A-Za-z0-9_.+-]+$~D',$tu)&&basename($su)===basename($tu);foreach(['source_url','target_url']as$key)if(isset($jobEvidence['expected_'.$key])&&$jobEvidence['expected_'.$key]!==$transaction[$key])$native=false;}
 if(!$direct&&!$native)return$fail('TRANSFER_INCOMPLETE');
 if(($jobEvidence['target_fresh']??false)!==true)return$fail('READBACK_REQUIRED');
 $sm=$jobEvidence['source_manifest']??'';$tm=$jobEvidence['target_manifest']??'';
 if($compared&&(!is_string($sm)||!preg_match('/^[a-f0-9]{64}$/D',$sm)||!is_string($tm)||!hash_equals($sm,$tm)))return$fail('MANIFEST_MISMATCH');
 if(isset($jobEvidence['expected_receiver_fsid'])&&$target['fsid']!==$jobEvidence['expected_receiver_fsid'])return$fail('TARGET_IDENTITY_CHANGED');
 if(isset($jobEvidence['expected_target'])&&function_exists('btrdIdentityMatches')&&!btrdIdentityMatches(array_intersect_key($target,array_flip(['fsid','uuid','subvol_id','path_token','mount_identity'])),$jobEvidence['expected_target']))return$fail('TARGET_IDENTITY_CHANGED');
 return['ok'=>true,'verified'=>true,'code'=>'VERIFIED','source_uuid'=>$source['uuid'],'target_uuid'=>$target['uuid'],'received_uuid'=>$target['received_uuid'],'manifest'=>$compared?$sm:null,'checks'=>btrdReceiveChecks('VERIFIED',$hasReceiver,$compared)];
}
function btrdReconcileReceive(array $ctx,array $job): array {
 $verification=btrdVerifyReceive($ctx,$job['source']??[],$job['target']??[],$job['evidence']??[]);
 if(!$verification['ok'])return['state'=>'recovery_required','verification'=>$verification,'retain_partial'=>true,'automatic_cleanup'=>false,'automatic_retry'=>false];
 return['state'=>isset($job['checkpoint'])?'verified':'verified_uncheckpointed','verification'=>$verification,'retain_partial'=>true,'automatic_cleanup'=>false,'automatic_retry'=>false];
}

<?php
declare(strict_types=1);
function btrdObjectKey(array $ref): string {$ref=btrdObjectRef($ref);return hash('sha256',$ref['fsid'].':'.$ref['uuid']);}
function btrdSameObject(array $left,array $right): bool {try{return btrdObjectKey($left)===btrdObjectKey($right);}catch(BTRDException){return false;}}
function btrdOwnershipRecord(array $ctx,array $creationEvidence): array {
 btrdFields($creationEvidence,['job_id','ref','kind','definition_id','source'],['job_id','ref','kind']);$ref=btrdObjectRef($creationEvidence['ref']);if(!in_array($creationEvidence['kind'],['subvolume','snapshot','clone','received','restore'],true))btrdFail('INVALID_INPUT','Invalid creation classification');
 $job=btrdStateReadOptional($ctx,'jobs',$creationEvidence['job_id']);$verified=false;if($job!==null&&in_array($job['state']??null,['running','completed'],true))foreach($job['stages']??[]as$stage)if(($stage['verified']??false)===true&&in_array($stage['name']??'',['creation','snapshot-created','subvolume-created','clone-created','receive-verified'],true))foreach($stage['objects']??[]as$observed)if(btrdIdentityMatches($observed,$ref))$verified=true;
 if(!$verified)btrdFail('OWNERSHIP_UNPROVEN','No durable verified creation stage');$key=btrdObjectKey($ref);$existing=btrdStateReadOptional($ctx,'ownership',$key);if($existing!==null&&($existing['managed']??false)===true){if(($existing['job_id']??null)!==$creationEvidence['job_id'])btrdFail('OWNERSHIP_CONFLICT','Object already belongs to another creation job');return$existing;}
 $record=['schema'=>1,'ref'=>$ref,'managed'=>true,'protected'=>$existing['protected']??false,'job_id'=>$creationEvidence['job_id'],'definition_id'=>$creationEvidence['definition_id']??($job['definition_id']??null),'kind'=>$creationEvidence['kind'],'created'=>($ctx['clock'])()];
 if(isset($creationEvidence['source']))$record['source']=btrdObjectRef($creationEvidence['source']);return btrdStateCas($ctx,'ownership',$key,$existing['revision']??0,$record);
}
function btrdProtectionSet(array $ctx,array $ref,bool $protected): array {
 $ref=btrdObjectRef($ref);if(isset($ctx['active_job'])){$job=btrdStateRead($ctx,'jobs',$ctx['active_job']);btrdRunningOperation($ctx,$job,[$protected?'protect':'unprotect']);$selected=false;foreach($job['scope']['objects']as$expected)if(btrdIdentityMatches($ref,$expected))$selected=true;if(!$selected)btrdFail('REVIEW_SCOPE_CHANGED','Protection object is outside reviewed scope');}else btrdRequireMutationAuth($ctx);if($ref['subvol_id']==='5')btrdFail('TOP_LEVEL_FORBIDDEN','ID 5 is not a managed object');$key=btrdObjectKey($ref);$old=btrdStateReadOptional($ctx,'ownership',$key);$record=$old??['schema'=>1,'ref'=>$ref,'managed'=>false,'kind'=>'external'];$record['protected']=$protected;$record['protection_kind']='application-ledger';$record['updated']=($ctx['clock'])();return btrdStateCas($ctx,'ownership',$key,$old['revision']??0,$record);
}
function btrdDeleteRequest(array $request): array {
 btrdFields($request,['mode','explicit_foreign','job_id','definition_id','target_id'],['mode']);if(!in_array($request['mode'],['manual','auto-prune','target-prune'],true))btrdFail('INVALID_INPUT','Unknown deletion mode');return$request;
}
/** A manual foreign deletion is authorized only by the running reviewed job that selected it. */
function btrdForeignJob(array $ctx,array $request): ?array {
 if(($request['explicit_foreign']??false)!==true||!isset($request['job_id']))return null;$job=btrdStateReadOptional($ctx,'jobs',$request['job_id']);return$job!==null&&($job['state']??null)==='running'&&($job['authorization']['kind']??null)==='review'&&in_array($job['type']??'', ['delete','delete-snapshots','directory-delete','cleanup'],true)&&($job['payload']['explicit_foreign']??false)===true?$job:null;
}
function btrdDeleteDecision(?array $row,array $references,array $request,bool $foreignAllowed): array {
 if(($row['protected']??false)===true)return btrdOutcome(false,'PROTECTED',['kind'=>'application-ledger']);$blocking=[];foreach($references as$reference){if(($reference['job_id']??null)===($request['job_id']??null)&&($reference['kind']??'')==='active-job')continue;$blocking[]=$reference;}if($blocking)return btrdOutcome(false,array_diff(array_column($blocking,'kind'),['damaged-journal'])?'OBJECT_REFERENCED':'NATIVE_JOURNAL_DAMAGED',['references'=>$blocking]);
 if($request['mode']!=='manual'){
  if(($row['managed']??false)!==true)return btrdOutcome(false,'OWNERSHIP_UNKNOWN');if(isset($request['definition_id'])&&($row['definition_id']??null)!==$request['definition_id'])return btrdOutcome(false,'OWNERSHIP_SCOPE_MISMATCH');if($request['mode']==='target-prune'&&!isset($request['target_id']))return btrdOutcome(false,'TARGET_SCOPE_REQUIRED');
 }elseif(($row['managed']??false)!==true&&!$foreignAllowed)return btrdOutcome(false,'FOREIGN_REVIEW_REQUIRED');
 return btrdOutcome(true,'DELETE_ALLOWED',['managed'=>($row['managed']??false)===true]);
}
function btrdForeignSelected(?array $job,array $ref): bool {
 foreach($job['scope']['objects']??[]as$expected)if(btrdIdentityMatches($ref,$expected))return true;return false;
}
function btrdDeleteGuard(array $ctx,array $ref,array $request): array {
 $ref=btrdObjectRef($ref);$request=btrdDeleteRequest($request);if($ref['subvol_id']==='5')return btrdOutcome(false,'TOP_LEVEL_FORBIDDEN');$row=btrdStateReadOptional($ctx,'ownership',btrdObjectKey($ref));
 $foreign=($row['managed']??false)!==true&&btrdForeignSelected(btrdForeignJob($ctx,$request),$ref);return btrdDeleteDecision($row,btrdReferences($ctx,$ref)['references'],$request,$foreign);
}
/**
 * The same guard for a whole selection with one read of the ledger. A preview has no
 * job yet, so the reviewed explicit_foreign choice alone stands for its authorization.
 */
function btrdDeleteGuardMany(array $ctx,array $refs,array $request,bool $preview=false,array $perRef=[]): array {
 $request=btrdDeleteRequest($request);$perRef=array_map('btrdDeleteRequest',$perRef);$keys=[];foreach($refs as$index=>$ref)$keys[$index]=btrdObjectKey($ref);$rows=btrdStateReadMany($ctx,'ownership',array_values(array_unique($keys)));$graph=btrdReferenceGraph($ctx);$job=$preview?null:btrdForeignJob($ctx,$request);
 $selected=[];foreach($job['scope']['objects']??[]as$expected)$selected[btrdCanonical($expected)]=true;$results=[];
 foreach($refs as$index=>$ref){if($ref['subvol_id']==='5'){$results[$index]=btrdOutcome(false,'TOP_LEVEL_FORBIDDEN');continue;}$foreign=$preview?($request['explicit_foreign']??false)===true:isset($selected[btrdCanonical($ref)]);$results[$index]=btrdDeleteDecision($rows[$keys[$index]]??null,btrdReferenceRows($graph,$ref,$rows[$keys[$index]]??null),$perRef[$index]??$request,$foreign);}
 return$results;
}

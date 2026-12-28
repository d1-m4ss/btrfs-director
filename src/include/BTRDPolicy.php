<?php
declare(strict_types=1);
function btrdPolicyNewSnapshots(array $before,array $after,string $sourceUuid,string $directory,string $id): array {
 $known=array_fill_keys(array_column($before,'uuid'),true);$created=[];$prefix=rtrim($directory,'/').'/btrd_'.$id.'.';foreach($after as$row){if(isset($known[$row['uuid']??'']))continue;$path=btrdPathTokenDecode($row['path_token']??'');if(!str_starts_with($path,$prefix))continue;if(($row['ro']??false)!==true||($row['parent_uuid']??null)!==$sourceUuid||!isset($row['uuid'],$row['subvol_id']))btrdFail('SNAPSHOT_UNVERIFIED','Fresh snapshot identity or read-only state did not match');$created[]=$row;}if(!$created)btrdFail('SNAPSHOT_NOT_CREATED','No fresh managed snapshot was verified');return$created;
}
function btrdDefinitionForJob(array $ctx,array $job): array {
 $d=btrdStateRead($ctx,'definitions',$job['definition_id']??$job['payload']['definition_id']??'');if($d['revision']!==$job['definition_revision']||btrdCanonical($d['scope'])!==btrdCanonical($job['scope']))btrdFail('DEFINITION_CHANGED','Definition changed after review');return$d;
}
/** What a person can do with a snapshot in the folder that Director does not own. */
const BTRD_FOREIGN_WAY_OUT=' To go on, delete it in Subvolumes, on the Snapshots tab of the source, as one not created by Director.';
/**
 * A run that ended between btrbk and the ownership record. The journal decides: a verified snapshot gets its owner
 * now; where btrbk was about to run and nothing proves its result, the words naming the folder are returned.
 */
function btrdSnapshotSettle(array $ctx,string $jobId): ?string {
 $job=btrdStateRead($ctx,'jobs',$jobId);$intent=null;$made=[];
 foreach($job['stages']??[]as$stage){if($stage['name']==='snapshot-intent')$intent=$stage['evidence']??[];if($stage['name']==='snapshot-created')$made=array_merge($made,$stage['objects']??[]);}
 if($intent===null)return null;
 try{if($made){foreach($made as$ref)btrdOwnershipRecord($ctx,['job_id'=>$jobId,'ref'=>$ref,'kind'=>'snapshot','definition_id'=>$job['definition_id']??null,'source'=>$intent['source']]);return null;}}
 catch(BTRDException$error){error_log('SNAPSHOT_OWNER_FAILED '.$error->errorCode);}
 return'A snapshot may have been taken but was not recorded: check the folder '.($intent['path']??$intent['directory']??'of this definition').'. A replication stops at a snapshot there that it does not own.'.BTRD_FOREIGN_WAY_OUT;
}
function btrdPolicySnapshot(array $ctx,array $job,array $definition): array {
 $current=btrdCurrentRef($ctx,$definition['source']);if(($current['object']['ro']??false)===true)btrdFail('SOURCE_READONLY','Policy source is read only');$fs=$current['filesystem'];$private=btrdSnapshotNamespace($ctx,$fs,$definition);$source=btrdObjectRoot($current);$nativeScope=['roots'=>[$source,$private['root']]];
 // A replication refuses a foreign snapshot anyway: before the application is stopped and one more is added.
 if(($definition['kind']??null)==='replication'&&($foreign=btrdSourceForeign($ctx,$definition,$fs['subvolumes'],$private['relative']))!==null)btrdFail('OWNERSHIP_UNKNOWN','The snapshot folder holds '.rtrim($fs['mountpoint'],'/').'/'.$foreign.', which this definition does not own: nothing was stopped, taken or sent.'.BTRD_FOREIGN_WAY_OUT);
 $native=['id'=>$definition['id'],'source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>$definition['timing']??[],'native_scope'=>$nativeScope];
 // Read-back, journal and ownership are part of the snapshot step: they are done before the post hook starts, so
 // that a run cancelled or lost while post runs leaves no snapshot without an owner.
 $take=static function(string $consistency,callable $taken)use($ctx,$job,$definition,$native,$fs,$private):array{
  // Written after the pre hook, right before btrbk: without it there is no snapshot to look for.
  btrdJobCheckpoint($ctx,$job['id'],'snapshot-intent',['source'=>$definition['source'],'directory'=>$private['relative'],'path'=>rtrim($fs['mountpoint'],'/').'/'.$private['relative']]);
  $made=btrdBtrbk($ctx,'snapshot',$native);if(($made['data']['exit']??1)!==0)btrdFail('SNAPSHOT_FAILED','btrbk snapshot did not complete');
  $taken();btrdHookRecord($ctx,$job['id'],'snapshot-taken',[]);
  $after=btrdInventoryOf($ctx,[$definition['source']]);if(!$after['complete'])btrdFail('READBACK_UNVERIFIED','Snapshot inventory is incomplete');$actual=null;foreach($after['filesystems']as$item)if($item['fsid']===$fs['fsid'])$actual=$item;if($actual===null)btrdFail('IDENTITY_CHANGED','Source filesystem disappeared');$created=btrdPolicyNewSnapshots($fs['subvolumes'],$actual['subvolumes'],$definition['source']['uuid'],$private['relative'],$definition['id']);$refs=[];
  foreach($created as$row){$ref=btrdCreatedRef($ctx,$actual,$private['root'],btrdPathTokenDecode($row['ref']['path_token']),$row);btrdHookRecord($ctx,$job['id'],'snapshot-created',['verified'=>true,'objects'=>[$ref],'consistency'=>$consistency]);btrdOwnershipRecord($ctx,['job_id'=>$job['id'],'ref'=>$ref,'kind'=>'snapshot','definition_id'=>$definition['id'],'source'=>$definition['source']]);$refs[]=$ref;}
  return$refs;
 };
 $bracket=btrdHooksAround($ctx,$definition['hooks']??null,rtrim($fs['mountpoint'],'/').'/'.btrdPathTokenDecode($current['ref']['path_token']),$take,static function(string $name,array $run)use($ctx,$job): void{
  btrdHookRecord($ctx,$job['id'],$name,$run);
  // The minute pass judges a job whose worker is gone: without a schedule or notifications there is no launcher yet.
  if(str_ends_with($name,'-intent'))try{btrdCronEnsure($ctx);}catch(Throwable){error_log('CRON_SYNC_FAILED');}
 });$refs=$bracket['result'];$consistency=$bracket['consistency'];
 return['refs'=>$refs,'native_scope'=>$nativeScope,'private'=>$private,'definition'=>$native,'consistency'=>$consistency,'post_failed'=>$bracket['post_failed']];
}
function btrdPolicyExecute(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['policy']);$d=btrdDefinitionForJob($ctx,$job);
 try{$created=btrdPolicySnapshot($ctx,$job,$d);}catch(BTRDException$error){
  // A hook or the snapshot folder stopped the run before any snapshot: a plain failure with nothing to recover.
  if(!str_starts_with($error->errorCode,'HOOK_')&&$error->errorCode!=='SNAPSHOT_FOLDER_UNUSABLE')throw$error;return array_replace(btrdOutcome(false,$error->errorCode,['verified'=>false,'objects'=>[]]),['effect'=>false,'message'=>$error->getMessage()]);}
 $evidence=['verified'=>true,'objects'=>$created['refs'],'consistency'=>$created['consistency']];
 if($d['cleanup'])try{$retention=btrdRetentionPlan($ctx,$d);$evidence['retention']=$retention;if($retention['delete']??[])btrdRetentionApply($ctx,$job,$retention);}catch(BTRDException$error){throw btrdHookAlso($error,$created['post_failed']);}
 // The snapshot is verified and owned, but what pre stopped may still be stopped: failed, not recovery.
 if($created['post_failed']!==null)return array_replace(btrdOutcome(false,'HOOK_POST_FAILED',$evidence),['effect'=>false,'message'=>'The snapshot was taken and verified. '.$created['post_failed']]);
 return btrdOutcome(true,'POLICY_VERIFIED',$evidence);
}

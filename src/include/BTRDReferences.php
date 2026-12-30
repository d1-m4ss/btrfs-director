<?php
declare(strict_types=1);
function btrdReferences(array $ctx,array $ref,?array $graph=null): array {
 $ref=btrdObjectRef($ref);$graph??=btrdReferenceGraph($ctx);$owner=isset($graph['damaged:'.$ref['fsid']])?btrdStateReadOptional($ctx,'ownership',btrdObjectKey($ref)):null;$references=btrdReferenceRows($graph,$ref,$owner);
 return['ref'=>$ref,'references'=>$references,'blocked'=>count($references)>0];
}
/**
 * A damaged journal covers every object on its job's filesystems, except one that another
 * job is recorded to have created: a journal only ever names what its own job made.
 */
function btrdReferenceRows(array $graph,array $ref,?array $owner): array {
 $rows=$graph[btrdObjectKey($ref)]??[];
 foreach($graph['damaged:'.$ref['fsid']]??[]as$damaged)if(($owner['managed']??false)!==true||!isset($owner['job_id'])||$owner['job_id']===$damaged['job_id'])$rows[]=$damaged;
 return$rows;
}
/** Every live reference in the ledger, keyed by object, read once for any number of objects. */
function btrdReferenceGraph(array $ctx): array {
 $graph=[];$key=static function($value): ?string{if(!is_array($value))return null;try{return btrdObjectKey($value);}catch(BTRDException){return null;}};$jobs=[];foreach(btrdStateList($ctx,'jobs')as$job)$jobs[$job['id']]=btrdJobValidate($job);
 foreach(btrdStateList($ctx,'references')as$row){
  if(!isset($row['kind'],$row['state']))btrdFail('STATE_CORRUPT','Incomplete reference graph record');if($row['state']==='released'&&($row['reachable']??true)!==false)continue;
  if($row['kind']==='archive'&&isset($row['job_id'])){if(!is_string($row['job_id']))btrdFail('STATE_CORRUPT','Invalid archive reference job');$owner=$jobs[$row['job_id']]??null;if($owner===null||!in_array($owner['state']??null,['queued','running'],true))continue;}
  $selected=[];foreach(['ref','source','target']as$field)if(isset($row[$field]))$selected[]=$key($row[$field]);foreach($row['parents']??[]as$parent)$selected[]=$key($parent);
  foreach(array_unique(array_filter($selected))as$object)$graph[$object][]=['kind'=>$row['kind'],'reference_id'=>$row['id'],'state'=>$row['state'],'reachable'=>$row['reachable']??null];
 }
 foreach($jobs as$job){if(!in_array($job['state'],['queued','running','recovery_required'],true))continue;$selected=[];foreach(array_merge($job['scope']['objects'],$job['scope']['targets'])as$object)$selected[]=$key($object);
  // A waiting rollback also holds the new version and the nested subvolumes, and says so.
  $held=btrdRollbackHeld($job);foreach(array_unique(array_filter($selected))as$object)if(!isset($held[$object]))$graph[$object][]=['kind'=>'active-job','job_id'=>$job['id'],'state'=>$job['state']];foreach($held as$object=>$unused)$graph[$object][]=['kind'=>'unfinished-rollback','job_id'=>$job['id'],'state'=>$job['state']];}
 foreach(btrdRetainedHolds($ctx,$jobs,$damaged)as$jobId=>$holds)foreach($holds as$hold)$graph[$hold['key']][]=['kind'=>'retained-object','job_id'=>$jobId,'state'=>$jobs[$jobId]['state']];
 foreach($damaged as$jobId=>$journal){$row=['kind'=>'damaged-journal','job_id'=>$jobId,'state'=>$jobs[$jobId]['state']];foreach(btrdJobFilesystems($jobs[$jobId])as$fsid){$graph['damaged:'.$fsid][]=$row;foreach($journal['mentioned']as$uuid)$graph[hash('sha256',$fsid.':'.$uuid)][]=$row;}}
 foreach(btrdStateList($ctx,'definitions')as$definition){if(($definition['enabled']??false)!==true)continue;$selected=[];foreach(array_merge([$definition['source']],$definition['scope']['objects']??[],$definition['scope']['targets']??[])as$object)if(is_array($object)&&!isset($object['kind']))$selected[]=$key($object);foreach(array_unique(array_filter($selected))as$object)$graph[$object][]=['kind'=>'enabled-definition','definition_id'=>$definition['id']];}
 return$graph;
}
/** The versions and nested subvolumes of a rollback that waits for recovery, keyed by object. */
function btrdRollbackHeld(array $job): array {
 if(($job['type']??null)!=='rollback'||($job['state']??null)!=='recovery_required')return[];
 $uuids=[];$fsid=null;foreach($job['stages']as$stage){$evidence=$stage['evidence']??[];if($stage['name']==='rollback-intent'){$fsid=$evidence['source']['fsid']??null;$uuids[]=$evidence['source']['uuid']??null;}elseif($stage['name']==='rollback-staged')$uuids[]=$evidence['new_uuid']??null;elseif($stage['name']==='rollback-swap-intent')$uuids=array_merge($uuids,btrdRollbackNestedUuids([$stage['name']=>$evidence]));}
 $held=[];foreach($uuids as$uuid)if(is_string($fsid)&&is_string($uuid))$held[hash('sha256',$fsid.':'.$uuid)]=true;return$held;
}
/** The job of the unfinished rollback that holds a subvolume, or null. */
function btrdUnfinishedRollback(array $references): ?string {foreach($references as$reference)if(($reference['kind']??null)==='unfinished-rollback')return$reference['job_id'];return null;}
/** Reasons that name a saved original: the only copy of what a job replaced. */
const BTRD_ORIGINAL_REASONS=['retained-original','native-original_snapshot'];
function btrdJobFilesystems(array $job): array {return array_values(array_unique(array_column(array_merge($job['scope']['objects'],$job['scope']['targets']),'fsid')));}
/** Objects a job record or its native journal names, keyed by object; an original wins over a marker. */
function btrdRetainedRows(array $job,array $journal): array {
 $rows=[];foreach(array_merge($job['retained'],$journal)as$retained){$selected=$retained['ref']??$retained;if(!is_array($selected)||!isset($selected['fsid']))continue;
  // A UUID saved from an unreadable journal line has no path or mount to hold it by.
  try{$object=count($selected)===2&&isset($selected['uuid'])?hash('sha256',btrdUuid($selected['fsid']).':'.btrdUuid($selected['uuid'])):btrdObjectKey($selected);}catch(BTRDException){continue;}
  $reason=$retained['reason']??null;if(isset($rows[$object])&&(!in_array($reason,BTRD_ORIGINAL_REASONS,true)||in_array($rows[$object]['reason'],BTRD_ORIGINAL_REASONS,true)))continue;$rows[$object]=['key'=>$object,'ref'=>$selected,'reason'=>$reason];}
 return$rows;
}
/**
 * What each job still holds. A completed snapshot job does not hold what Director owns and manages as its result.
 * A damaged native journal is reported in $damaged; what its job record and readable lines name stays held.
 */
function btrdRetainedHolds(array $ctx,array $jobs,?array &$damaged=null): array {
 $damaged=[];
 if(isset($ctx['paths']['state'])&&file_exists($ctx['paths']['state'].'/native_journals'))btrdStateAvailable($ctx);
 $pending=[];$created=[];foreach($jobs as$id=>$job){$released=array_flip($job['released_holds']??[]);$journal=btrdNativeJournalRead($ctx,$job,true);if($journal['bad'])$damaged[$id]=$journal;foreach(btrdRetainedRows($job,$journal['refs'])as$object=>$row){if(isset($released[$object]))continue;$own=$row['reason']==='native-created_snapshot'&&$job['state']==='completed';if($own)$created[$object]=true;$pending[]=[$id,$row,$own];}}
 $owners=btrdStateReadMany($ctx,'ownership',array_keys($created));$holds=[];foreach($pending as[$id,$row,$own]){if($own&&($owners[$row['key']]['managed']??false)===true&&($owners[$row['key']]['job_id']??null)===$id)continue;$holds[$id][]=$row;}
 return$holds;
}
/**
 * Acknowledging an interrupted job ends its transaction, so the live objects it worked on
 * are no longer held. Saved originals and other results stay until they are released.
 */
function btrdReleaseAcknowledged(array $ctx,array $job): array {
 $live=[];foreach(array_merge($job['scope']['objects'],$job['scope']['targets'])as$object)if(!isset($object['kind']))$live[btrdObjectKey($object)]=true;
 foreach(btrdRetainedRows($job,btrdNativeJournalRefs($ctx,$job))as$object=>$row)if(isset($live[$object])&&!in_array($row['reason'],BTRD_ORIGINAL_REASONS,true))$job['released_holds'][]=$object;
 if(isset($job['released_holds']))$job['released_holds']=array_values(array_unique($job['released_holds']));return$job;
}
function btrdReleasable(array $ctx,string $jobId): array {
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if(in_array($job['state'],['queued','running','recovery_required'],true))btrdFail('JOB_STATE',$job['state']==='recovery_required'?'Review recovery first':'The job is still running');
 $holds=btrdRetainedHolds($ctx,[$jobId=>$job],$damaged)[$jobId]??[];if($damaged)btrdFail('STATE_CORRUPT',btrdNativeJournalDamagedMessage($jobId));if(!$holds)btrdFail('NOTHING_RETAINED','This job holds no objects');return[$job,$holds];
}
function btrdReleasePayload(array $job,array $holds): array {
 return['scope'=>$job['scope'],'definition_revision'=>$job['revision'],'request'=>['job_id'=>$job['id'],'resolution'=>'release-retained','holds_hash'=>hash('sha256',btrdCanonical(array_column($holds,'key')))]];
}
function btrdReleaseReview(array $ctx,string $jobId): array {
 btrdRequireMutationAuth($ctx);[$job,$holds]=btrdReleasable($ctx,$jobId);$review=btrdReviewCreate($ctx,'retained-release',btrdReleasePayload($job,$holds));
 $why=['retained-original'=>'Original snapshot kept by an overwrite restore','native-original_snapshot'=>'Original snapshot kept by an interrupted restore','native-restore-transaction'=>'Destination of a restore that did not finish','native-recovery'=>'Object of an interrupted operation','recovery-discovery'=>'Found while reviewing recovery','native-created_snapshot'=>'Snapshot created by the job','native-damaged-mention'=>'Named only in a damaged journal line','diff-temp-snapshot'=>'Temporary read-only snapshot created for a Live comparison (will be deleted to free space)'];
 // A cancelled or failed overwrite never published its result: the original is all that is left of the replaced files.
 $originals=array_filter($holds,static fn($hold)=>in_array($hold['reason'],BTRD_ORIGINAL_REASONS,true));
 $hasDiffTemp=(bool)array_filter($holds,static fn($hold)=>($hold['reason']??null)==='diff-temp-snapshot');
 $review['summary']=($job['type']==='restore'&&$job['state']!=='completed'&&$originals?['warning'=>'This restore did not finish. The retained original is the only copy of the replaced files.']:[])+($hasDiffTemp?['deletes_temp_snapshot'=>true,'notice'=>'Confirming this action deletes Director’s hidden temporary comparison snapshot to free space and clears the hold. Your data and regular snapshots are not touched.']:[])+['job_id'=>$jobId,'holds'=>array_map(static fn($hold)=>['path'=>isset($hold['ref']['path_token'])?btrdPathTokenDecode($hold['ref']['path_token']):'UUID '.$hold['ref']['uuid'],'reason'=>$why[$hold['reason']]??'Recorded result of the job'],$holds)];return$review;
}
/** Releasing removes normal holds without modifying objects; for hidden `diff-temp-snapshot` holds explicitly disclosed in review, it deletes the temporary comparison snapshot first so it is never orphaned. */
function btrdReleaseConfirm(array $ctx,string $jobId,string $token): array {
 btrdRequireMutationAuth($ctx);[$job,$holds]=btrdReleasable($ctx,$jobId);$proof=btrdReviewConsume($ctx,$token,btrdReleasePayload($job,$holds));if(($proof['evidence']['action']??null)!=='retained-release')btrdFail('REVIEW_ACTION_CHANGED','Review belongs to another action');
 $hasDiffTemp=false;foreach($holds as$hold)if(($hold['reason']??null)==='diff-temp-snapshot')$hasDiffTemp=true;
 if($hasDiffTemp&&function_exists('btrdDiffCleanupTempForJob')){$warn=btrdDiffCleanupTempForJob($ctx,$jobId);if($warn!==null)btrdFail('DELETE_FAILED',$warn);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));}
 foreach($holds as$hold)btrdStateWrite($ctx,'released_holds',hash('sha256',$hold['key']),['schema'=>1,'key'=>$hold['key'],'job_id'=>$jobId,'time'=>($ctx['clock'])()]);$job['released_holds']=array_values(array_unique(array_merge($job['released_holds']??[],array_column($holds,'key'))));$job['stages'][]=['name'=>'retained-released','time'=>($ctx['clock'])(),'objects'=>array_column($holds,'ref')];return btrdJobSave($ctx,$job);
}
/** The damaged journal of a stopped job, with every object that can still be named for it. */
function btrdJournalDamaged(array $ctx,string $jobId): array {
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));if(in_array($job['state'],['queued','running'],true))btrdFail('JOB_STATE','The job is still running');
 $journal=btrdNativeJournalRead($ctx,$job);if(!$journal['bad'])btrdFail('JOURNAL_NOT_DAMAGED','This job has no damaged journal');
 // Unread means unknown: nothing can be promised about what it protects, so it stays where it is.
 if($journal['oversized'])btrdFail('JOURNAL_TOO_LARGE','The journal of job '.$jobId.' is larger than 4 MiB and cannot be read, so it is not set aside: what it protects cannot be listed. It stays at '.$journal['path'].'.');
 $found=[];foreach($journal['refs']as$item)$found[btrdObjectKey($item['ref'])]=$item;
 // What the job saved or staged can also be found by its private directory names.
 $names=['.btrd-restore-'.$jobId.'/','.btrd-create-'.$jobId.'/'];foreach($job['stages']as$stage)if(is_string($stage['evidence']['stage_id']??null))$names[]='.btrd-create-'.$stage['evidence']['stage_id'].'/';
 $searched=[];try{$inventory=btrdInventoryOf($ctx,array_merge($job['scope']['objects'],$job['scope']['targets']));foreach($inventory['filesystems']as$fs){if(!in_array($fs['fsid'],btrdJobFilesystems($job),true))continue;if(($fs['complete']??false)===true)$searched[$fs['fsid']]=true;foreach($fs['subvolumes']as$row){$path=btrdPathTokenDecode($row['ref']['path_token']);foreach($names as$name)if(str_contains('/'.$path,'/'.$name))$found[btrdObjectKey($row['ref'])]??=['ref'=>$row['ref'],'reason'=>str_ends_with($path,'/original')?'native-original_snapshot':'native-created_snapshot','job_id'=>$jobId];}}}catch(BTRDException){}
 $unchecked=[];foreach(array_merge($job['scope']['objects'],$job['scope']['targets'])as$object){if(isset($searched[$object['fsid']]))continue;$mount=base64_decode(strtr((string)($object['mount_identity']['root_token']??''),'-_','+/'),true);$unchecked[$object['fsid']]=is_string($mount)&&$mount!==''?$mount:'filesystem '.$object['fsid'];}
 ksort($found,SORT_STRING);$unchecked=array_values($unchecked);sort($unchecked,SORT_STRING);
 return[$job,$journal,$found,$unchecked];
}
function btrdJournalPayload(array $job,array $journal,array $found,array $unchecked): array {
 // The token covers the list the review showed, not only the file it came from.
 return['scope'=>$job['scope'],'definition_revision'=>$job['revision'],'request'=>['job_id'=>$job['id'],'resolution'=>'journal-quarantine','journal_sha256'=>$journal['sha256'],'identified'=>array_keys($found),'unchecked'=>$unchecked]];
}
function btrdJournalReview(array $ctx,string $jobId): array {
 btrdRequireMutationAuth($ctx);[$job,$journal,$found,$unchecked]=btrdJournalDamaged($ctx,$jobId);$review=btrdReviewCreate($ctx,'journal-quarantine',btrdJournalPayload($job,$journal,$found,$unchecked));$count=$journal['bad'];
 $review['summary']=['job_id'=>$jobId,'unreadable_lines'=>$count,'identified'=>array_map(static fn($item)=>['path'=>btrdPathTokenDecode($item['ref']['path_token']),'kind'=>$item['reason']==='native-original_snapshot'?'original':'created'],array_values($found)),'unchecked'=>$unchecked,'mentioned'=>$journal['mentioned'],
  'unknown'=>$count.($count===1?' journal line':' journal lines').' cannot be read.'.' UUIDs written there stay held, but an object that the unreadable part names in any other way can no longer be protected.'];
 return$review;
}
/** The damaged file is moved aside, never changed or deleted; what can be named becomes a hold of the job. */
function btrdJournalConfirm(array $ctx,string $jobId,string $token): array {
 btrdRequireMutationAuth($ctx);$gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.recovery-'.hash('sha256',$jobId));if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);btrdFail('BUSY','Recovery is being reviewed');}
 try{
  [$job,$journal,$found,$unchecked]=btrdJournalDamaged($ctx,$jobId);if($job['state']==='recovery_required'&&!btrdRecoveryProcessQuiet($ctx,$job))btrdFail('RECOVERY_PROCESS_ACTIVE','The owned worker is still active');
  $proof=btrdReviewConsume($ctx,$token,btrdJournalPayload($job,$journal,$found,$unchecked));if(($proof['evidence']['action']??null)!=='journal-quarantine')btrdFail('REVIEW_ACTION_CHANGED','Review belongs to another action');
  $job['retained']=array_merge($job['retained'],array_values($found));foreach($journal['mentioned']as$uuid)foreach(btrdJobFilesystems($job)as$fsid)$job['retained'][]=['ref'=>['fsid'=>$fsid,'uuid'=>$uuid],'reason'=>'native-damaged-mention','job_id'=>$jobId];
  $aside=$journal['path'].'.damaged-'.($ctx['clock'])().'-'.substr($journal['sha256'],0,12);
  $job['stages'][]=['name'=>'journal-quarantined','time'=>($ctx['clock'])(),'evidence'=>['unreadable_lines'=>$journal['bad'],'sha256'=>$journal['sha256'],'file'=>basename($aside),'unchecked'=>$unchecked]];$job=btrdJobSave($ctx,$job);
  if(file_exists($aside)||!rename($journal['path'],$aside))btrdFail('STATE_UNAVAILABLE','The damaged journal cannot be set aside');btrdAudit($ctx,['action'=>'native-journal-quarantined','id'=>$jobId,'lines'=>$journal['bad']]);return$job;
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/**
 * A released original leaves the restore namespace guard, so it can be deleted like any snapshot.
 * Only a recorded release does that: a lost or missing job record keeps the guard.
 */
function btrdReleasedOriginal(array $ctx,array $ref,string $relative): bool {
 return preg_match('~(?:^|/)\.btrd-restore-j[a-f0-9]{40}/original$~D',$relative)===1&&btrdStateReadOptional($ctx,'released_holds',hash('sha256',btrdObjectKey($ref)))!==null;
}
/** Release archive references once their owning job is terminal so an interrupted archive cannot pin snapshots. */
function btrdArchiveReferencesRelease(array $ctx,array $job): array {
 if(($job['type']??null)!=='archive'||!is_string($job['id']??null)||in_array($job['state']??null,['queued','running'],true))return[];
 $released=[];foreach(btrdStateList($ctx,'references')as$row){if(($row['kind']??null)!=='archive'||($row['job_id']??null)!==$job['id'])continue;for($attempt=0;$attempt<4&&($row['state']??null)!=='released';++$attempt){$row['state']='released';$row['released']=($ctx['clock'])();try{btrdStateCas($ctx,'references',$row['id'],$row['revision'],$row);$released[]=$row['id'];break;}catch(BTRDException$error){if($error->errorCode!=='STATE_CONFLICT')throw$error;$row=btrdStateRead($ctx,'references',$row['id']);}}}
 return$released;
}

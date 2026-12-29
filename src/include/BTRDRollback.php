<?php
declare(strict_types=1);
/**
 * design notes: the path gets a writable copy of the snapshot by one atomic exchange, the
 * present version is kept read-only, and nested subvolumes move over to the new version (G).
 */
const BTRD_ROLLBACK_METADATA_ROOM=67108864;
function btrdRollbackKeptName(string $relative,int $time): string {
 $parts=explode('/',$relative);$base=end($parts);if(strlen($base)>239)$base=preg_replace('/[\xC0-\xFF][\x80-\xBF]*$/','',substr($base,0,240));return$base.'_'.date('Ymd-His',$time);
}
function btrdRollbackKeptNameCheck(mixed $name): string {
 if(!is_string($name)||strlen($name)>255||preg_match('~\A[^/\x00]*_[0-9]{8}-[0-9]{6}\z~',$name)!==1)btrdFail('INVALID_INPUT','Invalid name for the kept version');return$name;
}
/** Every refusal is a row, so that the dialog can show it and check again. A changed identity still throws. */
function btrdRollbackPlan(array $ctx,array $source,array $snapshot): array {
 $source=btrdObjectRef($source);$snapshot=btrdObjectRef($snapshot);$relative=btrdPathTokenDecode($source['path_token']);$plan=['blockers'=>[],'viewers'=>[],'nested'=>[],'definitions'=>[]];
 $block=static function(string $kind,string $name,string $detail)use(&$plan):void{$plan['blockers'][]=['kind'=>$kind,'name'=>$name,'detail'=>$detail];};
 if($source['subvol_id']==='5'||$snapshot['subvol_id']==='5')$block('top_level',$relative,'The top level of a filesystem cannot be rolled back');
 elseif($source['fsid']!==$snapshot['fsid'])$block('cross_filesystem',$relative,'The snapshot belongs to another filesystem');
 elseif(btrdSameObject($source,$snapshot))$block('same_object',$relative,'The snapshot is the subvolume itself');
 elseif($relative==='')$block('mount_root',$relative,'The subvolume is mounted on its own');
 if($plan['blockers'])return$plan;
 $resolve=btrdRefResolver($ctx,btrdInventoryOf($ctx,[$source]));$live=$resolve($source);$snap=$resolve($snapshot);$filesystem=$live['filesystem'];$path=rtrim($filesystem['mountpoint'],'/').'/'.$relative;
 try{btrdDefaultSubvolumeGuard($live,$source,'rolled back');btrdDefaultSubvolumeGuard($snap,$snapshot,'rolled back');}catch(BTRDException $error){if(!in_array($error->errorCode,['DEFAULT_SUBVOLUME_FORBIDDEN','DEFAULT_SUBVOLUME_UNKNOWN'],true))throw $error;$block('default_subvolume',$relative,$error->getMessage());}
 $snapshotReadonly=($snap['object']['ro']??false)===true;if(!$snapshotReadonly)$block('snapshot_writable',$relative,'The snapshot is no longer read-only');
 if(($live['object']['ro']??false)===true)$block('source_readonly',$relative,'The subvolume is read-only');
 if((btrdStateReadOptional($ctx,'ownership',btrdObjectKey($source))['protected']??false)===true)$block('protected',$relative,'The subvolume is protected');
 $nested=[];foreach($filesystem['subvolumes']as$row){$inner=btrdPathTokenDecode($row['ref']['path_token']);if(str_starts_with($inner,$relative.'/'))$nested[substr($inner,strlen($relative)+1)]=$row;}
 ksort($nested,SORT_STRING);$direct=[];foreach($nested as$inner=>$row){$inner=(string)$inner;foreach($direct as$parent=>$unused)if(str_starts_with($inner,$parent.'/'))continue 2;$direct[$inner]=$row;}
 $graph=btrdReferenceGraph($ctx);
 foreach(btrdReferences($ctx,$source,$graph)['references']as$reference){
  if($reference['kind']==='enabled-definition'||($reference['job_id']??null)===($ctx['active_job']??false))continue;
  if($reference['kind']==='unfinished-rollback'){$block('unfinished_rollback',$reference['job_id'],'The rollback of this subvolume is not finished');continue;}
  $block(in_array($reference['kind'],['active-job','retained-object','damaged-journal'],true)?'job':'reference',(string)($reference['job_id']??$reference['reference_id']??$reference['kind']),$reference['kind']);
 }
 foreach($nested as$inner=>$row)foreach(btrdReferences($ctx,$row['ref'],$graph)['references']as$reference){
  if(!in_array($reference['kind'],['active-job','unfinished-rollback'],true)||$reference['job_id']===($ctx['active_job']??false))continue;
  if($reference['kind']==='active-job')$block('job',$reference['job_id'],'A job works on the nested subvolume '.$inner);
  elseif(!in_array($reference['job_id'],array_column($plan['blockers'],'name'),true))$block('unfinished_rollback',$reference['job_id'],'The rollback of the nested subvolume '.$inner.' is not finished');
 }
 $diagnostics=btrdDiagnostics($ctx,$filesystem);if($diagnostics['readonly']||$filesystem['ro'])$block('read_only',$filesystem['mountpoint'],'The filesystem is read-only');
 $free=[];foreach($diagnostics['devices']as$device)if(!btrdDeviceMissing($device))$free[]=max(0.0,(float)$device['total_bytes']-(float)$device['used_bytes']);
 $room=null;$reserve=0.0;foreach($diagnostics['spaces']as$space){if($space['kind']==='GlobalReserve')$reserve+=(float)$space['total_bytes'];elseif($space['kind']==='Metadata'||$space['kind']==='Data+Metadata')$room=min($room??INF,(float)$space['total_bytes']-(float)$space['used_bytes']+btrdSpaceRoom($space['profile'],$free));}
 if($room!==null&&$room-$reserve<BTRD_ROLLBACK_METADATA_ROOM)$block('metadata_space',$filesystem['mountpoint'],'Too little space for metadata');
 // G.2: a nested subvolume must be movable and its place in the snapshot free or an empty folder.
 foreach($direct as$inner=>$row)if(($row['ro']??false)===true)$block('nested_readonly',(string)$inner,'Read-only nested subvolume: moving it would need clearing the flag');
 if($direct&&$snapshotReadonly){
  $root=$filesystem['root'];$root['alias']='targets/create-fs';$tokens=[];foreach($direct as$inner=>$row)$tokens[]=btrdPathTokenEncode((string)$inner);
  $states=btrdExecConfined($ctx,'rollback-check',['expected_scope'=>['roots'=>[$root,btrdObjectRoot($snap,'snapshots/rollback')]],'payload'=>['alias'=>'snapshots/rollback','nested'=>$tokens]])['data']['states']??[];
  foreach($direct as$inner=>$row){$state=$states[btrdPathTokenEncode((string)$inner)]??'unknown';if($state!=='free'&&$state!=='empty')$block('nested_target',(string)$inner,'Its place in the snapshot is taken: '.$state);}
 }
 $busy=btrdSubvolumeBusy($ctx,$live);
 $plan['blockers']=array_merge($plan['blockers'],$busy['blockers']);$plan['viewers']=$busy['viewers'];
 foreach(btrdStateList($ctx,'definitions')as$d)if(btrdSameObject($d['source'],$source))$plan['definitions'][]=['id'=>$d['id'],'name'=>$d['name'],'kind'=>$d['kind'],'enabled'=>($d['enabled']??false)===true]+(isset($d['timing'])?['timing'=>$d['timing']]:[]);
 foreach($nested as$inner=>$row)$plan['nested'][]=['name'=>(string)$inner,'path'=>$path.'/'.$inner];
 $moves=[];foreach($direct as$inner=>$row)$moves[]=['path'=>btrdPathTokenEncode((string)$inner),'uuid'=>$row['ref']['uuid']];
 $tree=[];foreach($nested as$row)$tree[]=$row['ref']['uuid'];
 return$plan+['relative'=>$relative,'path'=>$path,'filesystem'=>$filesystem,'snap'=>$snap,'moves'=>$moves,'tree'=>$tree];
}
/** The review data of the dialog; docs/API-rollback.md. */
function btrdRollbackSummary(array $plan,string $kept): array {
 $snapshot=null;if(isset($plan['snap'])){$relative=btrdPathTokenDecode($plan['snap']['ref']['path_token']);$parts=explode('/',$relative);$snapshot=['uuid'=>$plan['snap']['ref']['uuid'],'path'=>rtrim($plan['filesystem']['mountpoint'],'/').'/'.$relative,'label'=>end($parts),'time'=>$plan['snap']['object']['otime']['sec']??null];}
 return['ok'=>!$plan['blockers'],'subvolume'=>['path'=>$plan['path']??null],'snapshot'=>$snapshot,'kept_name'=>$kept,'kept_path'=>isset($plan['filesystem'])?rtrim($plan['filesystem']['mountpoint'],'/').'/.btrfs-director/replaced/'.$kept:null,'nested'=>$plan['nested'],'definitions'=>$plan['definitions'],'viewers'=>$plan['viewers'],'blockers'=>$plan['blockers'],'stoppable'=>btrdStoppable($plan['blockers'])];
}
function btrdRollbackBlocked(array $plan): array {return['ok'=>false,'code'=>'ROLLBACK_BLOCKED','effect'=>false,'evidence'=>['blockers'=>$plan['blockers']]];}
/** One native step. The live subvolume is not pinned: the helper reaches both names through the filesystem root. */
function btrdRollbackStep(array $ctx,string $jobId,array $record,array $filesystem,array $staging,string $step,array $extra=[],?array $snapshotRoot=null): array {
 $root=$filesystem['root'];$root['alias']='targets/create-fs';$roots=[$root,$staging['root'],btrdJobNativeStateRoot($ctx)];if($snapshotRoot!==null)$roots[]=$snapshotRoot;
 $payload=['step'=>$step,'job_id'=>$jobId,'job_state_alias'=>'snapshots/jobstate','filesystem_alias'=>'targets/create-fs','staging_alias'=>'snapshots/staging','staging_token'=>btrdPathTokenEncode($staging['relative']),'source_token'=>$record['source']['path_token'],'old_uuid'=>$record['source']['uuid'],'stage_name'=>$record['stage_name'],'kept_name'=>$record['kept_name']]+$extra;
 return btrdExecConfined($ctx,'rollback',['expected_scope'=>['roots'=>$roots],'payload'=>$payload])['data'];
}
/**
 * After a swap: make the old version the kept one. Otherwise: keep a new version that was at the live path, remove one
 * that never was. The helper decides from the UUIDs and the journal, and never exchanges the names here.
 */
function btrdRollbackSettle(array $ctx,string $jobId,array $record,array $filesystem,array $staging,?string $new,array $moves): array {
 $data=btrdRollbackStep($ctx,$jobId,$record,$filesystem,$staging,'settle',['nested'=>$moves]+($new===null?[]:['new_uuid'=>$new]));
 if(!in_array($data['state']??null,['swapped','not-swapped','unfinished'],true))btrdFail('NATIVE_PROTOCOL','Unknown rollback state');return$data;
}
/** Where everything is while nested subvolumes still have to move; recorded again only when it changes. */
function btrdRollbackUnfinished(array $ctx,string $jobId,array $record,array $filesystem,array $staging,array $data): array {
 $mount=rtrim($filesystem['mountpoint'],'/').'/';$live=$mount.btrdPathTokenDecode($record['source']['path_token']);$staged=$mount.$staging['relative'].'/'.$record['stage_name'];$reversed=($data['reversed']??false)===true;
 $unmoved=[];foreach($data['unmoved']??[]as$row){$name=btrdPathTokenDecode($row['path']);$unmoved[]=['name'=>$name,'reason'=>(string)$row['reason'],'from'=>$staged.'/'.$name,'to'=>$live.'/'.$name];}
 $evidence=btrdJournalEvidence(['live'=>$live,'previous'=>$staged,'reversed'=>$reversed,'unmoved'=>$unmoved]);
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));$last=null;foreach($job['stages']as$stage)if($stage['name']==='rollback-unfinished')$last=$stage['evidence'];
 if($last===null||btrdCanonical($last)!==btrdCanonical($evidence)){$job['stages'][]=['name'=>'rollback-unfinished','time'=>($ctx['clock'])(),'evidence'=>$evidence];btrdJobSave($ctx,$job);}
 return$evidence;
}
/** The new version that was at the live path for a moment: a read-only replaced version of the one that is there now. */
function btrdRollbackPreserved(array $ctx,string $jobId,array $record,string $new): string {
 $relative='.btrfs-director/replaced/'.$record['kept_name'];$found=null;
 foreach(btrdInventoryOf($ctx,[$record['source']])['filesystems']as$filesystem)if($filesystem['fsid']===$record['source']['fsid'])foreach($filesystem['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$relative)$found=[$row,rtrim($filesystem['mountpoint'],'/').'/'.$relative];
 if($found===null||$found[0]['ref']['uuid']!==$new||($found[0]['ro']??false)!==true)btrdFail('READBACK_UNVERIFIED','The preserved version did not read back');
 $key=btrdObjectKey($found[0]['ref']);if(btrdStateReadOptional($ctx,'ownership',$key)===null)btrdStateCas($ctx,'ownership',$key,0,['schema'=>1,'ref'=>$found[0]['ref'],'managed'=>true,'protected'=>false,'kind'=>'replaced','replaced_by'=>$record['source']['uuid'],'created'=>($ctx['clock'])()]);
 btrdJobCheckpointOnce($ctx,$jobId,'rollback-preserved',['path'=>$found[1]]);return$found[1];
}
/** Where the subvolumes of the disk of a rollback are now, by path and by UUID, and whether all of them were listed. */
function btrdRollbackRows(array $ctx,array $source): array {
 $out=['path'=>[],'uuid'=>[],'mount'=>null,'complete'=>false];$inventory=btrdInventoryOf($ctx,[$source]);
 foreach($inventory['filesystems']as$filesystem){if($filesystem['fsid']!==$source['fsid'])continue;$out['filesystem']=$filesystem;$out['mount']=rtrim($filesystem['mountpoint'],'/').'/';$out['complete']=($inventory['complete']??false)===true;foreach($filesystem['subvolumes']as$row){$out['path'][btrdPathTokenDecode($row['ref']['path_token'])]=$row;$out['uuid'][$row['ref']['uuid']]=$row;}}
 return$out;
}
/** Nothing of a rollback is decided or moved unless its disk is mounted and every subvolume was listed. */
function btrdRollbackDisk(array $ctx,array $source): array {
 $rows=btrdRollbackRows($ctx,$source);
 if($rows['mount']===null)btrdFail('FILESYSTEM_UNAVAILABLE','The filesystem of this subvolume is not mounted');
 if(!$rows['complete'])btrdFail('INVENTORY_INCOMPLETE','Not every subvolume could be listed');
 return$rows;
}
/** The new version: as recorded or, when the worker died before recording it, what has the name only this job stages under. */
function btrdRollbackNew(array $stages,array $record,array $rows): ?string {
 if(isset($stages['rollback-staged']['new_uuid']))return$stages['rollback-staged']['new_uuid'];
 $uuid=$rows['path']['.btrfs-director/snapshots/staging/'.$record['stage_name']]['ref']['uuid']??null;return$uuid===$record['source']['uuid']?null:$uuid;
}
/** Every subvolume that goes along with the nested ones, however deep. Records made before 'tree' name the direct ones only. */
function btrdRollbackNestedUuids(array $stages): array {$swap=$stages['rollback-swap-intent']??[];return array_values(array_unique(array_merge(array_column($swap['nested']??[],'uuid'),$swap['tree']??[])));}
/** Nested subvolumes that are no longer at their place were renamed or deleted by the user: the job says where they are. */
function btrdRollbackNested(array $ctx,string $jobId,array $record,array $moves): void {
 if(!$moves)return;$rows=btrdRollbackRows($ctx,$record['source']);if(!$rows['complete'])return;$live=btrdPathTokenDecode($record['source']['path_token']).'/';$changed=[];
 foreach($moves as$move){$name=btrdPathTokenDecode($move['path']);if(($rows['path'][$live.$name]['ref']['uuid']??null)===$move['uuid'])continue;$found=$rows['uuid'][$move['uuid']]??null;if($found===null&&btrdInventoryBehindMount($rows['filesystem'],['path_token'=>btrdPathTokenEncode($live.$name)]))continue;$changed[]=['name'=>$name,'path'=>$found===null?null:$rows['mount'].btrdPathTokenDecode($found['ref']['path_token'])];}
 if($changed)btrdJobCheckpointOnce($ctx,$jobId,'rollback-nested-changed',['nested'=>$changed]);
}
/**
 * Definitions that name one of $uuids take its identity and mount of now, after $swap. A reboot while the job waited
 * leaves their mounts stale.
 */
function btrdRollbackDefinitions(array $ctx,array $source,array $uuids,array $rows,?array $new=null): void {
 $bind=static function(array $ref)use($source,$uuids,$rows,$new):array{
  if(($ref['fsid']??null)!==$source['fsid']||!isset($ref['uuid']))return$ref;
  if($new!==null&&$ref['uuid']===$source['uuid'])$ref=array_replace($ref,['uuid'=>$new['uuid'],'subvol_id'=>$new['subvol_id']]);elseif(!in_array($ref['uuid'],$uuids,true))return$ref;
  $now=$rows['uuid'][$ref['uuid']]['ref']??null;return$now!==null&&$now['subvol_id']===$ref['subvol_id']&&$now['path_token']===($ref['path_token']??null)?array_replace($ref,['mount_identity'=>$now['mount_identity']]):$ref;
 };
 foreach(btrdStateList($ctx,'definitions')as$d){
  $next=$d;$next['source']=$bind($d['source']);foreach(['objects','targets']as$kind)foreach($d['scope'][$kind]??[]as$i=>$ref)$next['scope'][$kind][$i]=$bind($ref);foreach($d['targets']??[]as$i=>$target)if(isset($target['ref']))$next['targets'][$i]['ref']=$bind($target['ref']);
  if(btrdCanonical($next)===btrdCanonical($d))continue;
  if(($next['enabled']??false)===true)$next['grant']=['revision'=>$d['revision']+1,'scope'=>$next['scope'],'created_at'=>$d['grant']['created_at']??($ctx['clock'])()]+(($d['grant']['first_full']??false)===true?['first_full'=>true]:[]);
  btrdStateCas($ctx,'definitions',$d['id'],$d['revision'],$next);
 }
}
/** Definitions continue with the new subvolume; the old one becomes a kept version that no policy deletes. */
function btrdRollbackRebind(array $ctx,array $old,array $new,array $kept,array $nested,array $rows): void {
 btrdRollbackDefinitions($ctx,$old,$nested,$rows,$new);
 $oldKey=btrdObjectKey($old);$newKey=btrdObjectKey($new);
 // Retention and replication accept only snapshots recorded as made from the source of the definition.
 foreach(btrdStateList($ctx,'ownership')as$row)if(isset($row['source'])&&btrdSameObject($row['source'],$old)){$row['source']=$new;btrdStateCas($ctx,'ownership',$row['id'],$row['revision'],$row);}
 foreach(btrdStateList($ctx,'references')as$row)if(($row['kind']??null)==='replication-parent'&&($row['of']??null)===hash('sha256',$oldKey)){$row['of']=hash('sha256',$newKey);btrdStateCas($ctx,'references',$row['id'],$row['revision'],$row);}
 // replaced_by names the direct successor: a name alone breaks as soon as the subvolume is renamed.
 $previous=btrdStateReadOptional($ctx,'ownership',$oldKey);if(($previous['replaced_by']??null)===$new['uuid'])return;
 if($previous!==null&&($previous['kind']??null)!=='replaced'&&btrdStateReadOptional($ctx,'ownership',$newKey)===null)btrdStateCas($ctx,'ownership',$newKey,0,array_replace(array_diff_key($previous,['id'=>1,'revision'=>1]),['ref'=>$new]));
 btrdStateCas($ctx,'ownership',$oldKey,$previous['revision']??0,['schema'=>1,'ref'=>$kept,'managed'=>true,'protected'=>false,'kind'=>'replaced','replaced_by'=>$new['uuid'],'created'=>($ctx['clock'])()]);
}
/** Read back both names and the moved subvolumes, then continue the definitions. Safe to repeat. */
function btrdRollbackFinish(array $ctx,string $jobId,array $record,string $new,array $moves): array {
 btrdJobCheckpointOnce($ctx,$jobId,'rollback-swapped',[]);
 $all=btrdRollbackDisk($ctx,$record['source']);$rows=$all['path'];
 $relative=btrdPathTokenDecode($record['source']['path_token']);$live=$rows[$relative]??null;$kept=$rows['.btrfs-director/replaced/'.$record['kept_name']]??null;
 if(($live['ref']['uuid']??null)!==$new||($kept['ref']['uuid']??null)!==$record['source']['uuid']||($kept['ro']??false)!==true)btrdFail('READBACK_UNVERIFIED','The names do not hold the expected versions');
 // One the user renamed or deleted while the job waited is fine and is named; one left at its place in the old version is not.
 foreach($moves as$move)if(($rows['.btrfs-director/replaced/'.$record['kept_name'].'/'.btrdPathTokenDecode($move['path'])]['ref']['uuid']??null)===$move['uuid'])btrdFail('READBACK_UNVERIFIED','A nested subvolume is still in the old version');
 btrdJobCheckpointOnce($ctx,$jobId,'rollback-kept',['kept'=>$kept['ref']]);
 btrdRollbackNested($ctx,$jobId,$record,$moves);
 btrdRollbackRebind($ctx,$record['source'],$live['ref'],$kept['ref'],btrdRollbackNestedUuids(btrdRollbackStages(btrdStateRead($ctx,'jobs',$jobId))),$all);btrdJobCheckpointOnce($ctx,$jobId,'rollback-rebound',[]);
 return['verified'=>true,'objects'=>[$live['ref'],$kept['ref']],'kept_name'=>$record['kept_name']];
}
/** A stage of a rollback job, also while it is being recovered. */
function btrdJobCheckpointOnce(array $ctx,string $jobId,string $name,array $evidence): void {
 $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$jobId));foreach($job['stages']as$stage)if($stage['name']===$name)return;
 $job['stages'][]=['name'=>$name,'time'=>($ctx['clock'])(),'evidence'=>btrdJournalEvidence($evidence)];btrdJobSave($ctx,$job);
}
function btrdRollback(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['rollback']);$p=$job['payload'];$snapshot=$p['snapshot']??null;if(!is_array($snapshot))btrdFail('INVALID_INPUT','Rollback requires an exact snapshot identity');
 $kept=btrdRollbackKeptNameCheck($p['name']??null);$id=$job['id'];$ctx['active_job']=$id;
 $plan=btrdRollbackPlan($ctx,$p['ref'],$snapshot);if($plan['blockers'])return btrdRollbackBlocked($plan);
 $filesystem=$plan['filesystem'];$staging=btrdPrivateNamespace($ctx,$filesystem,'snapshots','staging');
 $record=['source'=>btrdObjectRef($p['ref']),'snapshot'=>btrdObjectRef($snapshot),'stage_name'=>'rollback-'.$id,'kept_name'=>$kept];
 btrdJobCheckpoint($ctx,$id,'rollback-intent',$record);$new=null;$moves=$plan['moves'];
 try{
  $new=btrdUuid(btrdRollbackStep($ctx,$id,$record,$filesystem,$staging,'stage',[],btrdObjectRoot($plan['snap'],'snapshots/rollback'))['uuid']??null);
  btrdJobCheckpoint($ctx,$id,'rollback-staged',['new_uuid'=>$new]);
  // The snapshot took time; users, references and nested subvolumes are read again right before the swap.
  $again=btrdRollbackPlan($ctx,$p['ref'],$snapshot);
  if($again['blockers']){btrdRollbackSettle($ctx,$id,$record,$filesystem,$staging,$new,$moves);return btrdRollbackBlocked($again);}
  $moves=$again['moves'];btrdJobCheckpoint($ctx,$id,'rollback-swap-intent',['nested'=>$moves,'tree'=>$again['tree']]);
  btrdRollbackStep($ctx,$id,$record,$filesystem,$staging,'swap',['new_uuid'=>$new,'nested'=>$moves]);
  $settled=btrdRollbackSettle($ctx,$id,$record,$filesystem,$staging,$new,$moves);
  if($settled['state']==='not-swapped')btrdFail('ROLLBACK_SWAP_REFUSED','The swap did not take effect');
 }catch(BTRDException$error){
  // A failed step says nothing about the effect; the helper reads both names and settles them.
  $settled=btrdRollbackSettle($ctx,$id,$record,$filesystem,$staging,$new,$moves);
  if($settled['state']==='not-swapped'){$evidence=['error'=>$error->errorCode];if(($settled['preserved']??false)===true)$evidence['preserved']=btrdRollbackPreserved($ctx,$id,$record,(string)($new??$settled['uuid']??''));return['ok'=>false,'code'=>$error->errorCode,'effect'=>false,'evidence'=>$evidence];}
 }
 if($settled['state']==='unfinished')btrdRollbackAttempted($ctx,$id,btrdBootId());
 if($settled['state']==='unfinished')return['ok'=>false,'code'=>'ROLLBACK_UNFINISHED','effect'=>true,'evidence'=>btrdRollbackUnfinished($ctx,$id,$record,$filesystem,$staging,$settled)];
 $evidence=btrdRollbackFinish($ctx,$id,$record,$new,$moves);btrdJobCheckpoint($ctx,$id,'rollback-completed',['verified'=>true,'objects'=>$evidence['objects']]);
 return btrdOutcome(true,'ROLLBACK_COMPLETED',$evidence);
}
function btrdBootId(): string {return trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));}
/** This boot had its attempt (null: one is under way). The minute pass reads no disk again for such a job. */
function btrdRollbackAttempted(array $ctx,string $jobId,?string $boot): array {
 return btrdJobMerge($ctx,$jobId,static function(array $job)use($boot): ?array{if(($job['recovery_attempt']??null)===$boot)return null;if($boot===null)unset($job['recovery_attempt']);else$job['recovery_attempt']=$boot;return$job;});
}
/** A rollback that nothing has tried to finish since its worker died or since the boot. */
function btrdRollbackDue(array $job): bool {return($job['type']??null)==='rollback'&&($job['state']??null)==='recovery_required'&&($job['recovery_attempt']??null)!==btrdBootId();}
/**
 * The automatic recovery moves the same names as the rollback, and a helper of a dead worker may still be at it:
 * it takes the ordinary locks, which that helper inherited. No mode: it does not wait for long maintenance.
 * null when another holds them; the job is left as it is for the next pass.
 */
function btrdRollbackRecoverLocked(array $ctx,array $job): ?array {
 if($job['type']!=='rollback'||$job['state']!=='recovery_required')return$job;
 try{return btrdWithLocks($ctx,$job['scope'],static fn():array=>btrdRollbackRecover($ctx,$job));}
 catch(BTRDException$error){if($error->errorCode!=='BUSY')throw$error;return null;}
}
/**
 * Finish or remove an interrupted rollback from what the two names hold. It never swaps the names or deletes the old version.
 * $unknown: this attempt heard from the helper that it cannot go on. $gated: the caller holds the gate of the job.
 */
function btrdRollbackRecover(array $ctx,array $job,bool &$unknown=false,bool $gated=false): array {
 $unknown=false;
 if($job['type']!=='rollback'||$job['state']!=='recovery_required'||!btrdRecoveryProcessQuiet($ctx,$job))return$job;
 $gate=null;if(!$gated){$gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.recovery-'.hash('sha256',$job['id']));if(!flock($gate,LOCK_EX|LOCK_NB)){fclose($gate);return$job;}}
 try{
  $id=$job['id'];$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$id));if($job['state']!=='recovery_required')return$job;
  // Cleared first: an attempt that is itself killed counts as none.
  $job=btrdRollbackAttempted($ctx,$id,null);
  $stages=btrdRollbackStages($job);
  $state='not-swapped';$preserved=null;$record=$stages['rollback-intent']??null;
  if($record!==null){
   $filesystem=btrdRollbackDisk($ctx,$record['source'])['filesystem'];
   $new=$stages['rollback-staged']['new_uuid']??null;$moves=$stages['rollback-swap-intent']['nested']??[];
   $staging=btrdPrivateNamespace(btrdRollbackWriting($ctx),$filesystem,'snapshots','staging');$settled=btrdRollbackSettle(btrdRollbackWriting($ctx),$id,$record,$filesystem,$staging,$new,$moves);$state=$settled['state'];
   if($state==='swapped')btrdRollbackFinish($ctx,$id,$record,(string)$new,$moves);
   elseif($state==='unfinished'){
    btrdRollbackUnfinished($ctx,$id,$record,$filesystem,$staging,$settled);$job=btrdJobValidate(btrdStateRead($ctx,'jobs',$id));
    if(($job['error']??null)!=='ROLLBACK_UNFINISHED'){$job['error']='ROLLBACK_UNFINISHED';$job=btrdJobSave($ctx,$job);}return btrdRollbackAttempted($ctx,$id,btrdBootId());
   }
   else{
    if(($settled['preserved']??false)===true)$preserved=btrdRollbackPreserved($ctx,$id,$record,(string)($new??$settled['uuid']??''));
    btrdRollbackNested($ctx,$id,$record,$moves);btrdRollbackDefinitions($ctx,$record['source'],array_merge([$record['source']['uuid']],btrdRollbackNestedUuids($stages)),btrdRollbackDisk($ctx,$record['source']));
   }
  }
  $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$id));unset($job['error']);
  if($state==='swapped'){$job['state']='completed';$job['progress']=100;}else{$job['state']='failed';$job['error']='ROLLBACK_NOT_APPLIED';}
  $job['stages'][]=['name'=>'rollback-recovered','time'=>($ctx['clock'])(),'evidence'=>['state'=>$state]+($preserved===null?[]:['preserved'=>$preserved])];$job=btrdJobSave($ctx,$job);btrdJobCheck($ctx,$job);return$job;
 }catch(BTRDException$error){
  // Stopped before a write: the attempt counts as none and is made again.
  if($error->errorCode==='RUNTIME_STOPPED'&&($ctx['request_scoped']??false)===true)throw$error;
  $job=btrdJobValidate(btrdStateRead($ctx,'jobs',$job['id']));$last=$job['stages']?$job['stages'][count($job['stages'])-1]['name']:'';
  if($job['state']==='recovery_required'){
   // Only the helper, on a mounted and fully listed disk, says that something is not where the rollback left it: then
   // only Acknowledge ends it. Every other failure may pass. The job names whichever it was.
   $unknown=$error->errorCode==='ROLLBACK_STATE_UNKNOWN';
   if($last!=='rollback-recovery-failed'||($job['error']??null)!==$error->errorCode){$job['stages'][]=['name'=>'rollback-recovery-failed','time'=>($ctx['clock'])(),'error'=>$error->errorCode];$job['error']=$error->errorCode;$job=btrdJobSave($ctx,$job);}
  }
  return btrdRollbackAttempted($ctx,$job['id'],btrdBootId());
 }finally{if($gate!==null){flock($gate,LOCK_UN);fclose($gate);}}
}
/**
 * For a write of a rollback recovery. From the web it runs as long as in the worker: cut in the middle it would need
 * another recovery. A stop asked for while the disk was spinning up prevents it.
 */
function btrdRollbackWriting(array $ctx): array {
 if(($ctx['request_scoped']??false)!==true)return$ctx;btrdLifecycleContextCheck($ctx);ignore_user_abort(true);$ctx['request_scoped']=false;return$ctx;
}
/** The stage evidence a recovery needs. */
function btrdRollbackStages(array $job): array {$stages=[];foreach($job['stages']??[]as$stage)if(isset($stage['evidence']))$stages[$stage['name']]=$stage['evidence'];return$stages;}
/** Where the two versions and the nested subvolumes of a rollback are now, found by UUID. Null before anything was done. */
function btrdRollbackWhere(array $ctx,array $job): ?array {
 $stages=btrdRollbackStages($job);$record=$stages['rollback-intent']??null;if($record===null)return null;$rows=btrdRollbackRows($ctx,$record['source']);if($rows['mount']===null)return null;
 $new=btrdRollbackNew($stages,$record,$rows);$path=static fn(?string $uuid):?string=>isset($rows['uuid'][$uuid??''])?$rows['mount'].btrdPathTokenDecode($rows['uuid'][$uuid]['ref']['path_token']):null;
 $nested=[];foreach($stages['rollback-swap-intent']['nested']??[]as$move)$nested[]=['name'=>btrdPathTokenDecode($move['path']),'path'=>$path($move['uuid'])];
 return['previous'=>$path($record['source']['uuid']),'new'=>$path($new),'destination'=>$rows['mount'].'.btrfs-director/replaced/'.$record['kept_name'],'nested'=>$nested];
}
/**
 * Acknowledging a rollback that cannot go on: a version still in staging is moved to replaced/, where it can be seen,
 * rolled back to or deleted. Nothing is deleted; what cannot be moved is named with its exact path. Interrupted, it
 * fails and the next Acknowledge does the rest.
 */
function btrdRollbackAbandon(array $ctx,array $job): array {
 $id=$job['id'];$stages=btrdRollbackStages($job);$record=$stages['rollback-intent']??null;if($record===null)return$job;
 $rows=btrdRollbackDisk($ctx,$record['source']);$old=$record['source']['uuid'];$new=btrdRollbackNew($stages,$record,$rows);
 // Recorded before the move: a repeat no longer finds it under its staging name.
 if($new!==null)btrdJobCheckpointOnce($ctx,$id,'rollback-staged',['new_uuid'=>$new]);
 $staged='.btrfs-director/snapshots/staging/';$replaced='.btrfs-director/replaced/'.$record['kept_name'];
 $evidence=['kept'=>null,'left'=>null,'reason'=>null];$moved=null;
 // An interrupted Acknowledge has already moved it: then only the rest is left to do.
 $held=$rows['path'][$replaced]??null;$name=$record['stage_name'];
 if(!in_array($held['ref']['uuid']??null,array_filter([$old,$new]),true)){
  $held=null;
  foreach(array_filter([$old,$new])as$uuid){$row=$rows['uuid'][$uuid]??null;$path=$row===null?'':btrdPathTokenDecode($row['ref']['path_token']);if(str_starts_with($path,$staged)&&!str_contains(substr($path,strlen($staged)),'/')){$held=$row;$name=substr($path,strlen($staged));break;}}
 }
 if($held!==null){
  try{
   $staging=btrdPrivateNamespace(btrdRollbackWriting($ctx),$rows['filesystem'],'snapshots','staging');
   btrdRollbackStep(btrdRollbackWriting($ctx),$id,$record,$rows['filesystem'],$staging,'abandon',['found_token'=>btrdPathTokenEncode($name)]+($new===null?[]:['new_uuid'=>$new]));
   $moved=btrdRollbackDisk($ctx,$record['source'])['path'][$replaced]??null;
   if(($moved['ref']['uuid']??null)!==$held['ref']['uuid']||($moved['ro']??false)!==true)btrdFail('READBACK_UNVERIFIED','The kept version did not read back');
   $evidence['kept']=$rows['mount'].$replaced;
  }catch(BTRDException$error){
   // A taken name leaves the version in staging for good: it is named. Everything else may pass.
   if($error->errorCode!=='NAME_OCCUPIED')throw$error;
   $evidence['reason']=$error->errorCode;$evidence['left']=$rows['mount'].btrdPathTokenDecode($held['ref']['path_token']);
  }
 }
 $rows=btrdRollbackDisk($ctx,$record['source']);$live=$rows['path'][btrdPathTokenDecode($record['source']['path_token'])]??null;$applied=$new!==null&&($live['ref']['uuid']??null)===$new;
 $nested=btrdRollbackNestedUuids($stages);
 // Nested subvolumes that are at their places keep their definitions; a new version at the path takes over those of the old one.
 $previous=$rows['uuid'][$old]??null;
 if($applied&&$previous!==null)btrdRollbackRebind($ctx,$record['source'],$live['ref'],$previous['ref'],$nested,$rows);
 else btrdRollbackDefinitions($ctx,$record['source'],array_merge([$old],$nested),$rows);
 // One that still names a subvolume which is not at its path cannot run: it is turned off, as after a changed mount.
 $off=[];$gone=array_merge([$old],$nested);
 foreach(btrdStateList($ctx,'definitions')as$d){if(($d['enabled']??false)!==true&&($d['binding_blocked']??null)!=='REBIND_REVIEW_REQUIRED')continue;foreach(array_merge([$d['source']],$d['scope']['objects']??[])as$ref){
  if(($ref['fsid']??null)!==$record['source']['fsid']||!in_array($ref['uuid']??null,$gone,true)||($rows['uuid'][$ref['uuid']]['ref']['path_token']??null)===$ref['path_token'])continue;
  if(($d['enabled']??false)===true){$d['enabled']=false;unset($d['grant']);$d['binding_blocked']='REBIND_REVIEW_REQUIRED';btrdStateCas($ctx,'definitions',$d['id'],$d['revision'],$d);}$off[]=(string)($d['name']??$d['id']);break;}}
 if($moved!==null){$key=btrdObjectKey($moved['ref']);$other=$moved['ref']['uuid']===$old?$new:$old;if(btrdStateReadOptional($ctx,'ownership',$key)===null)btrdStateCas($ctx,'ownership',$key,0,['schema'=>1,'ref'=>$moved['ref'],'managed'=>true,'protected'=>false,'kind'=>'replaced','replaced_by'=>$other??$old,'created'=>($ctx['clock'])()]);}
 $where=btrdRollbackWhere($ctx,btrdStateRead($ctx,'jobs',$id))??[];
 btrdJobCheckpointOnce($ctx,$id,'rollback-abandoned',$evidence+['turned_off'=>$off,'previous'=>$where['previous']??null,'new'=>$where['new']??null,'nested'=>$where['nested']??[]]);
 return btrdJobValidate(btrdStateRead($ctx,'jobs',$id));
}

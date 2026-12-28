<?php
declare(strict_types=1);
function btrdSendTransaction(array $rows,string $sourceUrl,string $targetUrl): ?array {
 $matches=array_values(array_filter($rows,static fn($r)=>($r['type']??null)==='send-receive'&&($r['status']??null)==='success'&&($r['source_url']??null)===$sourceUrl&&($r['target_url']??null)===$targetUrl));if(count($matches)>1)btrdFail('TRANSFER_AMBIGUOUS','Duplicate transfer proof');return$matches[0]??null;
}
function btrdReplicationProbe(string $label,callable $probe): mixed {
 try{return$probe();}catch(BTRDException $error){if($error->errorCode==='PROCESS_LIMIT')btrdFail('PROCESS_LIMIT','Replication timed out while checking '.$label.'.');throw$error;}
}
function btrdReplicationOutcome(array $children): array {
 $verified=count($children)>0;$objects=[];$allUnsent=count($children)>0;$codes=[];$message=null;foreach($children as$child){if(($child['verified']??false)!==true){$verified=false;$codes[]=$child['code']??'TARGET_FAILED';if($message===null&&is_string($child['message']??null)&&$child['message']!=='')$message=$child['message'];}$allUnsent=$allUnsent&&(($child['unsent']??false)===true);$objects=array_merge($objects,$child['objects']??[]);}
 $code=$verified?'REPLICATION_VERIFIED':'PARTIAL_DELIVERY';if(!$verified&&$allUnsent&&$codes)$code=$codes[0];elseif(!$verified&&count($children)===1&&$codes)$code=$codes[0];
 return['ok'=>$verified,'code'=>$code,'evidence'=>['verified'=>$verified,'objects'=>$objects],'children'=>$children,'effect'=>true]+($verified&&array_filter(array_column($children,'removed_unfinished'))?['warning'=>'UNFINISHED_COPY_REMOVED']:[])+(!$verified&&$allUnsent?['unsent'=>true]:[])+(!$verified&&$message!==null?['message'=>$message]:[]);
}
function btrdManifestData(array $data): array {
 if(($data['verified']??false)!==true||!preg_match('/^[a-f0-9]{64}$/D',$data['manifest_sha256']??''))btrdFail('MANIFEST_UNVERIFIED','Native content and metadata manifest is incomplete');$excluded=$data['exclusions']??[];if(!is_array($excluded)||!array_is_list($excluded)||count($excluded)>100000)btrdFail('MANIFEST_UNVERIFIED','Invalid manifest exclusions');$seen=[];foreach($excluded as$row){if(!is_array($row)||($row['code']??null)!=='NESTED_SUBVOLUME_PLACEHOLDER'||!is_string($row['path_token']??null)||$row['path_token']===''||isset($seen[$row['path_token']]))btrdFail('MANIFEST_UNVERIFIED','Invalid nested placeholder evidence');btrdPathTokenDecode($row['path_token']);$seen[$row['path_token']]=true;}$data['exclusions']=$excluded;return$data;
}
function btrdNativeManifestProof(array $ctx,array $current): array {
 $root=btrdObjectRoot($current);$reply=btrdExecConfined($ctx,'manifest',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);return btrdManifestData($reply['data']);
}
function btrdNativeManifest(array $ctx,array $current): string {
 return btrdNativeManifestProof($ctx,$current)['manifest_sha256'];
}
function btrdManifestExclusionEvidence(array $data): array {
 return array_map(static fn($row)=>['relative_path_base64'=>$row['path_token'],'code'=>$row['code']],btrdManifestData($data)['exclusions']);
}
/** Which source a recorded delivery belongs to; another source starts its receiver anew. */
function btrdReplicationDelivered(array $definition): string {
 return hash('sha256',btrdObjectKey($definition['source']));
}
/**
 * A copy of this source that the job once verified on this receiver: the parent record names only finished
 * deliveries, so a run that failed on a later snapshot and an adopted copy are known by their ownership.
 */
function btrdReceiverHadCopy(array $ctx,array $definition,array $target): bool {
 foreach(btrdStateList($ctx,'ownership')as$row){
  if(($row['kind']??null)!=='received'||($row['definition_id']??null)!==$definition['id']||($row['ref']['fsid']??null)!==$target['ref']['fsid'])continue;
  // Two receivers can share a filesystem: the run that verified the copy says which one holds it.
  // Without that journal the copy counts, so a review is asked rather than a full copy sent again.
  $job=isset($row['job_id'])?btrdStateReadOptional($ctx,'jobs',$row['job_id']):null;$holder=null;
  foreach($job['stages']??[]as$stage)if(($stage['name']??null)==='receive-verified')foreach($stage['objects']??[]as$object)if(btrdSameObject($object,$row['ref']))$holder=$stage['evidence']['target_id']??null;
  if($holder!==null&&$holder!==$target['id'])continue;
  $origin=isset($row['source'])?btrdStateReadOptional($ctx,'ownership',btrdObjectKey($row['source'])):null;
  if(!isset($origin['source'])||btrdSameObject($origin['source'],$definition['source']))return true;
 }
 return false;
}
/**
 * What the copies on one receiver allow without a review: an incremental send, or the first full copy that the
 * enabled job was permitted to send. A receiver that had a copy, or holds one without a common parent, gets neither.
 */
function btrdReplicationTransfer(array $definition,array $candidates,array $sourceUuids,?array $reference,bool $hadCopy=false): string {
 foreach($candidates as[$row])if(($row['ro']??false)===true&&in_array($row['received_uuid']??null,$sourceUuids,true))return'strict';
 $delivered=$hadCopy||isset($reference['target'])&&(!isset($reference['of'])||$reference['of']===btrdReplicationDelivered($definition));$grant=$definition['grant']??null;
 if(!$candidates&&!$delivered&&($definition['enabled']??false)===true&&($grant['first_full']??false)===true&&($grant['revision']??null)===($definition['revision']??null))return'first-full';
 btrdFail('FULL_REVIEW_REQUIRED','The receiver has no copy to continue from. Use Run full to review a full transfer.');
}
function btrdReplicationReference(array $ctx,array $definition,string $targetId,array $source,?array $received,bool $reachable): array {
 $id=hash('sha256',$definition['id'].':'.$targetId);$old=btrdStateReadOptional($ctx,'references',$id);$record=$received===null&&$old!==null?$old:['schema'=>1,'kind'=>'replication-parent','definition_id'=>$definition['id'],'target_id'=>$targetId,'source'=>$source,'parents'=>[$source],'state'=>'active'];if($received!==null){$record['target']=$received;$record['of']=btrdReplicationDelivered($definition);}$record['reachable']=$reachable;$record['updated']=($ctx['clock'])();return btrdStateCas($ctx,'references',$id,$old['revision']??0,$record);
}
/** Direct children of the receiver that carry this definition's snapshot name. */
function btrdReceiverCandidates(array $definition,array $target,array $rows,?string $relative): array {
 $candidates=[];foreach($rows as$row){$ref=$target['type']==='ssh'?btrdSshReceivedRef($target,$row):($row['ref']??null);if(!is_array($ref))btrdFail('REMOTE_SCOPE_CHANGED','Receiver inventory lacks exact identities');$path=btrdPathTokenDecode($ref['path_token']);if($relative!==null){$prefix=rtrim($relative,'/').'/';if(!str_starts_with($path,$prefix))continue;$path=substr($path,strlen($prefix));}if($path===''||str_contains($path,'/'))continue;if(!str_starts_with($path,'btrd_'.$definition['id'].'.'))continue;$candidates[]=[$row,$ref];}
 return$candidates;
}
/** The path of the first snapshot in the folder of this definition that it does not own, or null. A run refuses one. */
function btrdSourceForeign(array $ctx,array $definition,array $rows,string $relative): ?string {
 $prefix=$relative.'/btrd_'.$definition['id'].'.';$existing=[];foreach($rows as$row)if(str_starts_with(btrdPathTokenDecode($row['ref']['path_token']),$prefix))$existing[]=$row;$ledger=btrdRetentionOwnershipRows($ctx,array_column($existing,'ref'));
 foreach($existing as$row){$owner=$ledger[btrdObjectKey($row['ref'])]??null;if(($owner['managed']??false)!==true||($owner['definition_id']??null)!==$definition['id']||!btrdSameObject($owner['source']??[],$definition['source']))return btrdPathTokenDecode($row['ref']['path_token']);}
 return null;
}
/** A copy that a later run may take over once its content proves equal: everything but the content matches. */
function btrdReceiverAdoptable(array $definition,array $ledger,array $row,array $ref,array $origin): bool {
 $owner=$ledger[btrdObjectKey($origin['ref'])]??null;
 return($ledger[btrdObjectKey($ref)]['managed']??false)!==true&&($owner['managed']??false)===true&&($owner['definition_id']??null)===$definition['id']&&btrdSameObject($owner['source']??[],$definition['source'])&&($origin['ro']??false)===true&&($row['ro']??false)===true&&($row['received_uuid']??null)===$origin['ref']['uuid']&&$ref['uuid']!==$origin['ref']['uuid'];
}
/**
 * btrbk sends every snapshot in one call and they are verified afterwards, so a killed run can
 * leave complete copies that nothing owns. Each is taken over only with proof: this
 * definition's source of the same name, the received UUID, both read only, the reviewed
 * filesystem and equal content manifests. Anything less stays unowned and blocks.
 * The comparison reads both snapshots whole: it has no short time limit and shows as a stage of the job.
 * Returns why a copy was not taken over, by snapshot name.
 */
function btrdReceiverAdopt(array $ctx,array $job,array $definition,array $target,array $rows,?string $relative,array $sourceByName,?array $credential): array {
 $why=[];$candidates=btrdReceiverCandidates($definition,$target,$rows,$relative);
 // A copy that differed is not read again, which takes hours under the transfer lock; forgotten once one of the two is gone.
 $copies=[];foreach($candidates as[,$ref])$copies[$ref['uuid']]=true;$sources=[];foreach($sourceByName as$origin)$sources[$origin['ref']['uuid']]=true;
 $refused=[];foreach(btrdStateList($ctx,'refused')as$record){if($record['definition_id']!==$definition['id']||$record['target_id']!==$target['id'])continue;if(isset($copies[$record['received']['uuid']],$sources[$record['source']['uuid']]))$refused[$record['id']]=$record['reason'];else btrdStateDelete($ctx,'refused',$record['id'],$record['revision']);}
 if(!$candidates)return$why;$ledger=btrdRetentionOwnershipRows($ctx,array_merge(array_column($candidates,1),array_column(array_values($sourceByName),'ref')));$resolve=null;
 foreach($candidates as[$row,$ref]){
  $name=basename(btrdPathTokenDecode($ref['path_token']));$origin=$sourceByName[$name]??null;
  if($origin===null||$ref['fsid']!==$target['ref']['fsid']||!btrdReceiverAdoptable($definition,$ledger,$row,$ref,$origin))continue;
  $pair=hash('sha256',$definition['id'].':'.$target['id'].':'.$origin['ref']['uuid'].':'.$ref['uuid']);if(isset($refused[$pair])){$why[$name]=$refused[$pair];continue;}
  try{
   btrdJobCheckpoint($ctx,$job['id'],'receive-compare',['target_id'=>$target['id'],'snapshot'=>$name]);
   $resolve??=btrdRefResolver($ctx,btrdInventoryOf($ctx,$target['type']==='local'?[$definition['source'],$target['ref']]:[$definition['source']]));$source=$resolve($origin['ref']);
   if($target['type']==='local')$received=btrdNativeManifest($ctx,$resolve($ref));
   else{$probe=btrdSshQuery($ctx,$credential,[btrdObjectRoot($source)],'manifest',$name,$ref['uuid']);if(!btrdSameObject(btrdSshReceivedRef($target,$probe['identity']??[]),$ref)||($probe['identity']['ro']??false)!==true||($probe['manifest']['verified']??false)!==true){$why[$name]='IDENTITY_CHANGED';continue;}$received=$probe['manifest']['manifest_sha256']??'';}
   $proof=btrdNativeManifestProof($ctx,$source);if($received!==$proof['manifest_sha256']){$why[$name]='differs';btrdStateWrite($ctx,'refused',$pair,['schema'=>1,'definition_id'=>$definition['id'],'target_id'=>$target['id'],'source'=>$origin['ref'],'received'=>$ref,'reason'=>'differs','time'=>($ctx['clock'])()]);continue;}
  }catch(BTRDException$error){$why[$name]=$error->errorCode;btrdAudit($ctx,['action'=>'receive-adoption-deferred','id'=>$definition['id'],'code'=>$error->errorCode]);continue;}
  btrdJobCheckpoint($ctx,$job['id'],'receive-verified',['verified'=>true,'adopted'=>true,'objects'=>[$ref],'target_id'=>$target['id'],'source'=>$origin['ref'],'manifest_exclusions'=>btrdManifestExclusionEvidence($proof)]);
  btrdOwnershipRecord($ctx,['job_id'=>$job['id'],'ref'=>$ref,'kind'=>'received','definition_id'=>$definition['id'],'source'=>$origin['ref']]);
 }
 return$why;
}
function btrdReceiverParentsGuard(array $ctx,array $definition,array $target,array $rows,?string $relative,array $sourceByName=[],array $why=[],array $kept=[]): void {
 $candidates=btrdReceiverCandidates($definition,$target,$rows,$relative);
 $ledger=btrdRetentionOwnershipRows($ctx,array_column($candidates,1));
 foreach($candidates as[$row,$ref]){$owner=$ledger[btrdObjectKey($ref)]??null;$origin=isset($owner['source'])?($ledger[btrdObjectKey($owner['source'])]??null):null;if(($owner['managed']??false)!==true||($owner['kind']??null)!=='received'||($owner['definition_id']??null)!==$definition['id']||($origin['managed']??false)!==true||($origin['definition_id']??null)!==$definition['id']||!btrdSameObject($origin['source']??[],$definition['source'])||($row['ro']??false)!==true||($row['received_uuid']??null)!==($owner['source']['uuid']??null)){
  $path=btrdPathTokenDecode($ref['path_token']);$name=basename($path);$origin=$sourceByName[$name]??null;
  // Btrfs refuses to move a read-only subvolume into another folder, so the way aside has to say how.
  $aside=($row['ro']??false)===true?'Move it to another folder on the receiver, then run again. Btrfs moves it only after `btrfs property set -f '.$path.' ro false`, which makes the copy writable and removes its received mark and keeps the files.':'Move it to another folder on the receiver, then run again.';
  if($origin===null||($row['ro']??false)!==true||($row['received_uuid']??null)!==$origin['ref']['uuid'])btrdFail('RECEIVER_PARENT_UNVERIFIED','The receiver holds an unverified copy, '.$path.', that could become an incremental parent. '.(isset($kept[$name])?$kept[$name].' ':'').$aside);
  // A complete copy of a snapshot of this job: its deletion is never advised.
  $reason=$why[$name]??null;
  btrdFail('RECEIVER_PARENT_UNVERIFIED','The receiver holds '.$path.', a read-only copy of this job\'s snapshot that is not verified yet, usually after an interrupted run. A run takes it over once it has compared its contents with the source and they are equal. '.($reason==='differs'?'They differ, so it is not used and not removed. '.$aside:($reason!==null?'The comparison did not finish ('.$reason.'); run again.':'This job does not own its source snapshot, so it cannot compare the two. '.$aside)));
 }}
}
/** Why an unfinished copy on an SSH receiver stays: the command allowed there deletes only finished read-only copies. */
const BTRD_UNFINISHED_SSH='It is an unfinished copy of an interrupted run; Director cannot remove it over SSH, because the receiver deletes only finished read-only copies.';
/** `btrfs receive` sets the received UUID, read only and its transaction number when it ends: a received copy that a person made writable again keeps that number. */
function btrdReplicationLooksUnfinished(array $row): bool {
 return($row['ro']??null)===false&&array_key_exists('received_uuid',$row)&&$row['received_uuid']===null&&($row['receive_transid']??null)==='0'&&($row['send_transid']??null)==='0';
}
/**
 * fsid, UUID, subvolume ID and generation of a copy. With `sync` everything written to its filesystem has reached it
 * first: from then on the generation moves with any change of the copy. A record syncs beforehand, with a bound.
 */
function btrdUnfinishedIdentity(array $ctx,array $filesystem,array $ref,bool $sync=true,?array &$times=null): array {
 // The sync may have gigabytes of a cut transfer to write out.
 $ctx['execution_limits']['identity']=600;$data=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[btrdObjectRoot(['filesystem'=>$filesystem,'ref'=>$ref])]],'payload'=>['alias'=>'source/0','sync'=>$sync]])['data'];$now=$data['identity']??[];
 // Creation and change time, for the record only: they are never part of what it stores.
 $times=['otime'=>$now['otime']??null,'ctime'=>$data['ctime']??null];
 $out=[];foreach(['fsid','uuid','subvol_id','generation']as$key){if(!is_string($now[$key]??null))btrdFail('IDENTITY_UNKNOWN','The unfinished copy could not be identified');$out[$key]=$now[$key];}
 return$out;
}
/** Whether anything of this job's transfer still runs: the helper marks btrbk and all it starts, `btrfs receive` included. */
function btrdTransferRunning(array $ctx,string $jobId): bool {
 foreach(glob(btrdDevicePaths($ctx)['proc'].'/[0-9]*/environ')?:[]as$file)if(in_array('BTRD_TRANSFER_JOB='.$jobId,explode("\0",(string)@file_get_contents($file)),true))return true;
 return false;
}
/** Seconds a stop keeps for itself after the records it makes. */
const BTRD_STOP_RESERVE=8;
/** Seconds that all the records made inside a start have together: the start has 60 for everything. */
const BTRD_START_RECORDS=20;
/** Whether a record is to be given up: inside a stop its time is used up, elsewhere a stop has been asked for; inside a start either. */
function btrdRecordAbort(array $ctx): bool {
 if(!isset($ctx['record_until']))return btrdStopRequested($ctx);
 return($ctx['clock'])()>=$ctx['record_until']||isset($ctx['record_in_start'])&&btrdStopRequested($ctx);
}
/** `sync -f` as a process of its own: an ioctl cannot be left. Returns a poll: null while it runs, then whether it succeeded. */
function btrdSyncStart(string $path): Closure {
 $pipes=[];$process=function_exists('proc_open')?@proc_open(['/bin/sync','-f',$path],[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes,null,null,['bypass_shell'=>true]):false;
 return static function()use($process): ?bool{if(!is_resource($process))return false;$status=proc_get_status($process);if($status['running'])return null;proc_close($process);return$status['exitcode']===0;};
}
/** Waits for the sync of a receiver only while a record may still be made. One that is left ends on its own. */
function btrdSyncWithin(array $ctx,string $path): bool {
 $poll=($ctx['sync_start']??'btrdSyncStart')($path);$deadline=hrtime(true)+600e9;
 while(($done=$poll())===null){if(btrdRecordAbort($ctx)||hrtime(true)>=$deadline)return false;usleep(50000);}
 return$done;
}
/** A transfer ends within moments of its worker. Waits for that; false while it may still write. */
function btrdTransferStopped(array $ctx,string $jobId,?array $job=null): bool {
 $deadline=hrtime(true)+($ctx['execution_limits']['transfer-stop']??30)*1e9;
 while(($job!==null&&!btrdRecoveryProcessQuiet($ctx,$job))||btrdTransferRunning($ctx,$jobId)){if(btrdRecordAbort($ctx)||hrtime(true)>=$deadline)return false;usleep(100000);}
 return true;
}
/** When this boot began, or 0 when the kernel does not say. */
function btrdBootTime(array $ctx): int {
 return preg_match('/^btime (\d+)$/m',(string)@file_get_contents(btrdDevicePaths($ctx)['proc'].'/stat'),$m)===1?(int)$m[1]:0;
}
/** Whether a subvolume was neither created nor changed after this second. A time that is missing proves nothing. */
function btrdUnchangedSince(array $times,int $until): bool {
 return max($times['otime']['sec']??PHP_INT_MAX,$times['ctime']['sec']??PHP_INT_MAX)<=$until;
}
/** True when nothing of the receiver is where it was mounted: the mount table and sysfs say so, no disk is read. */
function btrdUnfinishedAway(array $ctx,array $ref): bool {
 $places=btrdMountedPlaces($ctx);return$places===null||in_array(btrdRefPlace($ref,$places),['absent','replaced'],true);
}
/**
 * The journal record of what one interrupted transfer left unfinished on a local receiver, as it is now. It is made
 * once, when the receiver can first be looked at, and never again: a later state may hold the owner's work. A copy that
 * cannot be read is left out, and what is not recorded is never removed. While the receiver is not mounted, or a start
 * has no time left, the answer has a `reason` instead: the record is then owed, and $noticed is the time of that marker.
 * A record that is made late, or after a reboot, holds only what is proven unchanged since the interruption: neither
 * created nor changed after the marker was written, nor after this boot began.
 */
function btrdUnfinishedRecord(array $ctx,string $jobId,array $intent,array $before,?int $noticed=null): array {
 // A Cancel from the page records too: the sync has the time it needs, also when the browser stops waiting.
 $ctx['request_scoped']=false;ignore_user_abort(true);
 $target=$intent['receiver']??[];$relative=$intent['private']['relative']??null;$id=$intent['target_id']??null;
 // Inside a start every helper call has only what is left of the time of the records.
 if(isset($ctx['record_in_start']))$ctx['execution_deadline']=$ctx['record_until'];
 $later=$noticed!==null||isset($ctx['record_in_start']);$copies=[];$cut=false;try{
  if(isset($target['ref'])&&btrdUnfinishedAway($ctx,$target['ref']))return['target_id'=>$id,'reason'=>'RECEIVER_NOT_MOUNTED'];
  if(!btrdTransferStopped($ctx,$jobId)||btrdRecordAbort($ctx))return$later&&btrdRecordAbort($ctx)?['target_id'=>$id,'reason'=>'OUT_OF_TIME']:['target_id'=>$id,'copies'=>[]];
  $names=$intent['sending']??[];foreach($intent['objects']??[]as$object)$names[basename(btrdPathTokenDecode($object['path_token']??''))]=$object['uuid']??null;
  $inventory=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdInventoryOf($ctx,[$target['ref']]));
  // Something else is mounted under a name that sysfs does not tell apart: the receiver is still not there.
  $places=btrdMountedPlaces($ctx);if($places!==null&&btrdRefPlace($target['ref'],$places)==='unknown'&&!in_array($target['ref']['fsid'],array_column($inventory['filesystems'],'fsid'),true))return['target_id'=>$id,'reason'=>'RECEIVER_NOT_MOUNTED'];
  // A late look that cannot see the receiver folder whole, or finds it under another path, has not looked yet.
  if($noticed!==null){
   if($inventory['complete']!==true)return['target_id'=>$id,'reason'=>'RECEIVER_UNREADABLE'];
   // The root token is the mount path, not a path inside the filesystem.
   $path=(string)base64_decode(strtr($target['ref']['mount_identity']['root_token'],'-_','+/'));
   if(!array_filter($inventory['filesystems'],static fn($fs)=>$fs['fsid']===$target['ref']['fsid']&&$fs['mountpoint']===$path))return['target_id'=>$id,'reason'=>'RECEIVER_NOT_MOUNTED'];
  }
  $boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));$until=$noticed;
  if(($target['ref']['mount_identity']['boot_id']??null)!==$boot)$until=min($until??PHP_INT_MAX,btrdBootTime($ctx));
  // The journal names the mount of the time of the transfer: after a restart it is the same subvolume, mounted anew.
  $ref=$until===null?$target['ref']:btrdRebindStableRef($target['ref'],$inventory,$boot,true);
  $filesystem=btrdRefResolver($ctx,$inventory)($ref)['filesystem'];
  $found=[];foreach($filesystem['subvolumes']as$row){$path=btrdPathTokenDecode($row['ref']['path_token']);$name=basename($path);
   if(isset($names[$name])&&$path===$relative.'/'.$name&&!isset($before[$row['ref']['uuid']])&&btrdReplicationLooksUnfinished($row))$found[$name]=$row['ref'];
  }
  if($found){
   if(!btrdRecordAbort($ctx)&&btrdSyncWithin($ctx,$filesystem['mountpoint']))foreach($found as$name=>$copy){if(btrdRecordAbort($ctx)){$cut=true;break;}try{$identity=btrdUnfinishedIdentity($ctx,$filesystem,$copy,false,$times);if($until===null||btrdUnchangedSince($times,$until))$copies[$name]=$identity;}catch(BTRDException){$cut=$cut||btrdRecordAbort($ctx);}}
   else$cut=btrdRecordAbort($ctx);
  }
 }catch(Throwable){$copies=[];$cut=btrdRecordAbort($ctx);}
 return$cut&&$later?['target_id'=>$id,'reason'=>'OUT_OF_TIME']:['target_id'=>$id,'copies'=>$copies];
}
/** The journal name of an answer of btrdUnfinishedRecord: the record itself, or the marker that it is owed. */
function btrdUnfinishedName(array $record): string {return isset($record['reason'])?'unfinished-copy-waiting':'unfinished-copy-recorded';}
/** The last transfer of a run to a local receiver, unless what it left is recorded already or marked as owed. */
function btrdUnfinishedIntent(array $job): ?array {
 $intent=null;foreach($job['stages']as$stage){$evidence=$stage['evidence']??[];if(($stage['name']??null)==='target-intent')$intent=$evidence;elseif(in_array($stage['name']??null,['unfinished-copy-recorded','unfinished-copy-waiting'],true)&&($evidence['target_id']??null)===($intent['target_id']??null))$intent=null;}
 return$intent!==null&&($intent['receiver']['type']??null)==='local'?$intent:null;
}
/** The transfers whose record is still owed, each with the time of its marker. */
function btrdUnfinishedWaiting(array $job): array {
 $intents=[];$waiting=[];foreach($job['stages']as$stage){$name=$stage['name']??null;$id=(string)($stage['evidence']['target_id']??'');
  if($name==='target-intent')$intents[$id]=$stage['evidence'];elseif($name==='unfinished-copy-waiting'&&isset($intents[$id]))$waiting[$id]=[$intents[$id],(int)($stage['time']??0)];elseif($name==='unfinished-copy-recorded')unset($waiting[$id]);}
 return$waiting;
}
/** The attempts at owed records, by job and receiver. In memory: the mount table they met and when to ask again. */
function btrdUnfinishedAttempts(array $ctx): array {
 $path=btrdRunDirectory($ctx,'locks').'/.unfinished-wait';$old=is_file($path)?json_decode((string)file_get_contents($path),true):null;
 return[$path,is_array($old)?$old:[]];
}
/** The next attempt of the minute pass comes after 1, 2, 4 … 60 minutes, or at once after another mount table. */
function btrdUnfinishedAttempted(array $ctx,string $key,?array $places): void {
 [$path,$wait]=btrdUnfinishedAttempts($ctx);$now=($ctx['clock'])();
 $delay=min(3600,max(60,2*(int)($wait[$key]['delay']??0)));
 $wait=array_filter($wait,static fn($row)=>($row['next']??0)>$now-3600);
 $wait[$key]=['mounts'=>hash('sha256',serialize($places['mounts']??null)),'delay'=>$delay,'next'=>$now+$delay];
 btrdWritePrivateText($path,json_encode($wait));
}
/**
 * Whether the minute pass has a record to make: one is owed, its receiver is mounted at its place and nothing of the
 * transfer runs. Only the mount table, sysfs and memory are read, so no disk is woken and nothing is written.
 */
function btrdUnfinishedDue(array $ctx,array $job,?array &$places): bool {
 if($job['type']!=='replication'||!in_array($job['state'],['failed','cancelled','recovery_required'],true))return false;
 // One job that cannot be judged does not keep the pass from the queue.
 try{foreach(btrdUnfinishedWaiting($job)as$id=>[$intent]){
  $ref=$intent['receiver']['ref']??null;$token=$ref['mount_identity']['root_token']??null;if(!is_string($token))continue;
  $places??=btrdMountedPlaces($ctx);
  // An inventory names a filesystem by its first mount; the record is not made while that is another path.
  $path=(string)base64_decode(strtr($token,'-_','+/'));$first=$places['epochs'][$ref['fsid']??'']['mounts'][0]??null;
  if($first===null||explode("\0",$first,2)[1]!==$path)continue;
  $last=btrdUnfinishedAttempts($ctx)[1][$job['id'].':'.$id]??null;$now=($ctx['clock'])();
  if(($last['mounts']??null)===hash('sha256',serialize($places['mounts']))&&$last['next']>$now&&$last['next']-$now<=3600)continue;
  return btrdRecoveryProcessQuiet($ctx,$job)&&!btrdTransferRunning($ctx,$job['id']);
 }}catch(Throwable){error_log('UNFINISHED_RECORD_FAILED');}
 return false;
}
/** Makes the records that are owed, once the receiver can be looked at. The journal is written only with a record. */
function btrdUnfinishedLater(array $ctx,array $job): array {
 if($job['type']!=='replication'||!in_array($job['state'],['failed','cancelled','recovery_required'],true))return$job;
 try{
  foreach(btrdUnfinishedWaiting($job)as$id=>[$intent,$noticed]){
   // A transfer that still writes is not waited for: the next pass asks again.
   if(!btrdRecoveryProcessQuiet($ctx,$job)||btrdTransferRunning($ctx,$job['id']))break;
   $ref=$intent['receiver']['ref']??null;if($ref!==null&&btrdUnfinishedAway($ctx,$ref))continue;
   // Noted before the look: however it ends, the minute pass does not repeat it at once.
   btrdUnfinishedAttempted($ctx,$job['id'].':'.$id,btrdMountedPlaces($ctx));
   $record=btrdUnfinishedRecord($ctx,$job['id'],$intent,array_fill_keys($intent['before_uuids']??[],true),$noticed);
   if(isset($record['reason']))continue;
   $job=btrdJobMerge($ctx,$job['id'],static function(array $current)use($ctx,$record,$id): ?array{if(!isset(btrdUnfinishedWaiting($current)[$id]))return null;$current['stages'][]=['name'=>'unfinished-copy-recorded','time'=>($ctx['clock'])(),'evidence'=>$record];return$current;});
  }
 }catch(Throwable){error_log('UNFINISHED_RECORD_FAILED');}
 return$job;
}
/** The record for a run that ended without its worker saying anything. */
function btrdUnfinishedAtReconcile(array $ctx,array $job): ?array {
 $intent=$job['type']==='replication'?btrdUnfinishedIntent($job):null;
 return$intent===null?null:btrdUnfinishedRecord($ctx,$job['id'],$intent,array_fill_keys($intent['before_uuids']??[],true));
}
/** The journal entry of such a record or marker, for the transition that stores it. It is stored once. */
function btrdUnfinishedStage(array $ctx,array $job,?array $record): array {
 if($record!==null&&btrdUnfinishedIntent($job)!==null)$job['stages'][]=['name'=>btrdUnfinishedName($record),'time'=>($ctx['clock'])(),'evidence'=>$record];
 return$job;
}
/**
 * The record after a Cancel. It is made outside the transition gate, since the sync can take long, and only when the
 * worker and everything of its transfer are gone; otherwise nothing is written and the copy stays.
 */
function btrdUnfinishedSettle(array $ctx,array $job): array {
 if($job['type']!=='replication'||!in_array($job['state'],['cancelled','recovery_required'],true)||btrdUnfinishedIntent($job)===null)return$job;
 try{
  if(!btrdTransferStopped($ctx,$job['id'],$job))return$job;
  $record=btrdUnfinishedAtReconcile($ctx,$job);
  return btrdJobMerge($ctx,$job['id'],static function(array $current)use($ctx,$record): ?array{return in_array($current['state'],['cancelled','recovery_required'],true)&&btrdUnfinishedIntent($current)!==null?btrdUnfinishedStage($ctx,$current,$record):null;});
 }catch(Throwable){error_log('UNFINISHED_RECORD_FAILED');return$job;}
}
/**
 * The records a stop owes for the replications it cancelled, made when everything has stopped, for all of them in the
 * time the event has left. What does not fit is not recorded, and that copy stays.
 */
function btrdUnfinishedAtStop(array $ctx,array $jobs): void {
 if(!isset($ctx['execution_deadline']))return;$ctx['record_until']=$ctx['execution_deadline']-BTRD_STOP_RESERVE;
 $waiting=[];foreach($jobs as$job)if($job['type']==='replication'&&$job['state']==='running')$waiting[$job['id']]=true;
 // A process that has not ended by now is stuck on a disk: the array does not wait for it.
 $patience=hrtime(true)+($ctx['execution_limits']['transfer-stop']??10)*1e9;
 try{
  while($waiting&&!btrdRecordAbort($ctx)){
   foreach(array_keys($waiting)as$id){$job=btrdJobValidate(btrdStateRead($ctx,'jobs',(string)$id));
    if(btrdUnfinishedIntent($job)!==null&&(!btrdRecoveryProcessQuiet($ctx,$job)||btrdTransferRunning($ctx,$job['id'])))continue;
    btrdUnfinishedSettle($ctx,$job);unset($waiting[$id]);}
   if(!$waiting||hrtime(true)>=$patience)break;usleep(100000);
  }
 }catch(Throwable){error_log('UNFINISHED_RECORD_FAILED');}
}
/**
 * R-08. The unfinished copies that a run of this definition started to receive into this folder, by snapshot name.
 * Only the journal written before a transfer names one. On a local receiver the copy must also be the very one that
 * was recorded when the transfer was interrupted; its generation is compared before it is removed.
 */
function btrdReplicationStarted(array $ctx,array $definition,array $target,array $rows,?array $private,array $sourceByName,string $jobId): array {
 $open=[];foreach(btrdReceiverCandidates($definition,$target,$rows,$private['relative']??null)as[$row,$ref]){
  $name=basename(btrdPathTokenDecode($ref['path_token']));$origin=$sourceByName[$name]??null;
  if($origin===null||($origin['ro']??false)!==true||$ref['fsid']!==$target['ref']['fsid']||$ref['uuid']===$origin['ref']['uuid']||!btrdReplicationLooksUnfinished($row))continue;
  $open[$name]=['row'=>$row,'ref'=>$ref,'origin'=>$origin,'jobs'=>[]];
 }
 if(!$open)return[];
 foreach(btrdStateList($ctx,'jobs')as$job){
  if(($job['definition_id']??null)!==$definition['id']||$job['id']===$jobId||!in_array($job['state']??null,['failed','cancelled','recovery_required'],true)||!btrdRecoveryProcessQuiet($ctx,$job))continue;
  $recorded=[];foreach($job['stages']as$stage){$evidence=$stage['evidence']??[];if(($stage['name']??null)==='unfinished-copy-recorded'&&($evidence['target_id']??null)===$target['id'])$recorded+=$evidence['copies']??[];}
  foreach($job['stages']as$stage){
   $intent=$stage['evidence']??[];if(($stage['name']??null)!=='target-intent'||($intent['target_id']??null)!==$target['id'])continue;
   if($target['type']==='ssh'){if(!btrdSameObject($intent['receiver']['ref']??[],$target['ref']))continue;}
   else{$then=$intent['private']??[];if(($then['relative']??null)!==($private['relative']??null))continue;foreach(['fsid','uuid','subvol_id']as$key)if(($then['root'][$key]??null)!==($private['root'][$key]??null))continue 2;}
   $sent=$intent['sending']??[];foreach($intent['objects']??[]as$object)$sent[basename(btrdPathTokenDecode($object['path_token']??''))]=$object['uuid']??null;
   foreach($open as$name=>$item){
    if(($sent[$name]??null)!==$item['origin']['ref']['uuid']||in_array($item['ref']['uuid'],$intent['before_uuids']??[],true))continue;
    // A copy made before the record was written is not from that transfer. An SSH receiver has its own clock.
    if($target['type']==='local'&&($item['row']['otime']['sec']??0)<($stage['time']??PHP_INT_MAX)-2)continue;
    // Recovery saw another object under this name.
    foreach($job['recovery']['receives']??[]as$seen)if(($seen['target_id']??null)===$target['id']&&basename(btrdPathTokenDecode($seen['target']['path_token']??''))===$name&&(($seen['target']['uuid']??null)!==$item['ref']['uuid']||($seen['target']['subvol_id']??null)!==$item['ref']['subvol_id']))continue 2;
    $open[$name]['jobs'][]=$job['id'];
    $record=$recorded[$name]??null;if($record!==null&&($record['fsid']??null)===$item['ref']['fsid']&&($record['uuid']??null)===$item['ref']['uuid']&&($record['subvol_id']??null)===$item['ref']['subvol_id'])$open[$name]['record']=$record;
   }
  }
 }
 // Over SSH nothing is removed. Here, only what was recorded: another subvolume of this name is the owner's.
 return array_filter($open,static fn($item)=>$item['jobs']!==[]&&($target['type']==='ssh'||isset($item['record'])));
}
/** Why Director leaves an unfinished copy that it started, or null when it may remove it. */
function btrdReplicationKept(array $ctx,array $filesystem,array $item,string $jobId): ?string {
 $ref=$item['ref'];try{btrdDefaultSubvolumeGuard(['filesystem'=>$filesystem],$ref,'deleted');}catch(BTRDException$error){return$error->getMessage().'.';}
 if(btrdNestedSubvolumes($filesystem,$ref))return'It holds other subvolumes.';
 $owner=btrdStateReadOptional($ctx,'ownership',btrdObjectKey($ref));if(($owner['protected']??false)===true)return'It is protected.';if(($owner['managed']??false)===true)return'Another record of Director owns it.';
 // The interrupted jobs that started it may hold it for their recovery; nothing else may.
 foreach(btrdReferences($ctx,$ref)['references']as$reference)if(!in_array($reference['kind']??null,['retained-object','active-job'],true)||!in_array($reference['job_id']??null,array_merge($item['jobs'],[$jobId]),true))return'Another record of Director refers to it.';
 if(btrdSubvolumeBusy($ctx,['filesystem'=>$filesystem,'ref'=>$ref])['blockers'])return'It is in use, or that could not be ruled out.';
 // Last, right before the removal: what the owner changed or completed since the interruption is theirs.
 try{$now=btrdUnfinishedIdentity($ctx,$filesystem,$ref);}catch(BTRDException){return'Its present state could not be read.';}
 if($now!=$item['record'])return'It was changed after the run was interrupted.';
 return null;
}
/** The unfinished copies a run may remove from a local receive folder, and why it leaves the others. */
function btrdReplicationUnfinished(array $ctx,array $definition,array $target,array $filesystem,array $private,array $sourceByName,string $jobId): array {
 $remove=[];$kept=[];foreach(btrdReplicationStarted($ctx,$definition,$target,$filesystem['subvolumes'],$private,$sourceByName,$jobId)as$name=>$item){$why=btrdReplicationKept($ctx,$filesystem,$item,$jobId);if($why===null)$remove[$name]=$item;else$kept[$name]='Director did not remove this unfinished copy. '.$why;}
 return[$remove,$kept];
}
/** Deletes one unfinished copy by its subvolume ID, between two journal records. A death in between leaves only work for the next run. */
function btrdReplicationDiscard(array $ctx,array $job,array $definition,array $target,array $filesystem,array $item): void {
 $ref=$item['ref'];btrdJobCheckpoint($ctx,$job['id'],'unfinished-copy-intent',['target_id'=>$target['id'],'ref'=>$ref,'source'=>$item['origin']['ref'],'record'=>$item['record'],'recorded_jobs'=>$item['jobs']]);
 $stopped=btrdDeleteEach($ctx,$job,[$ref],[btrdObjectRoot(['filesystem'=>$filesystem,'ref'=>$ref])],null);if($stopped!==null)btrdFail($stopped['code'],$stopped['message']);
 foreach(btrdCurrentRef($ctx,$target['ref'])['filesystem']['subvolumes']as$row)if($row['ref']['uuid']===$ref['uuid'])btrdFail('READBACK_UNVERIFIED','Deleted UUID is still present');
 btrdJobCheckpoint($ctx,$job['id'],'unfinished-copy-removed',['verified'=>true,'target_id'=>$target['id'],'deleted'=>$ref]);
 btrdAudit($ctx,['action'=>'replication-unfinished-removed','id'=>$definition['id'],'job'=>$job['id'],'uuid'=>$ref['uuid'],'path'=>btrdShownPath(btrdPathTokenDecode($ref['path_token']))]);
}
/** A probe of identities or a listing that hangs ends after 90 s. A filesystem under scrub, balance or defragment is slow, not hung: its local probes keep the long limits. */
function btrdReplicationProbeLimits(array &$ctx,array $definition): void {
 if(($ctx['request_scoped']??false)===true)return;
 $fsids=[$definition['source']['fsid']??null];foreach($definition['targets']??[]as$target)if(($target['type']??null)==='local')$fsids[]=$target['ref']['fsid']??null;
 // Scrub, balance and defragment cannot start under a running replication, which holds the transfer lock: asking once is enough.
 $slow=false;foreach(btrdStateList($ctx,'jobs')as$job)if(!in_array(btrdJobKind($job),BTRD_TRANSFER_JOBS,true)&&btrdDetachedActive($ctx,$job)&&array_intersect($fsids,array_column($job['scope']['objects'],'fsid')))$slow=true;
 foreach($slow?['ssh-query']:['identity','list','ssh-query']as$operation)$ctx['execution_limits'][$operation]=min($ctx['execution_limits'][$operation]??90,90);
}
function btrdReplicationPlan(array $ctx,array $definition): array {
 btrdReplicationProbeLimits($ctx,$definition);
 $source=btrdReplicationProbe('source snapshot inventory',static fn()=>btrdCurrentRef($ctx,$definition['source']));$targets=[];
 foreach($definition['targets']as$target){$credential=null;try{if($target['type']==='local'){$current=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdCurrentRef($ctx,$target['ref']));if($current['filesystem']['ro'])btrdFail('READONLY_DESTINATION','Receiver filesystem is read only');$targets[]=['id'=>$target['id'],'type'=>'local','ref'=>$current['ref']];}
  else{$credential=!empty($ctx['credential_preview'])&&function_exists('btrdCredentialFilesPreview')?btrdCredentialFilesPreview($ctx,$target['credential_id'],$ctx['credential_preview_cleanup']):btrdCredentialFiles($ctx,$target['credential_id']);$listing=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdSshQuery($ctx,$credential,[btrdObjectRoot($source)],'list'));$authority=btrdSshTargetValidate($credential,$target,$listing);$targets[]=$authority+['credential'=>btrdCredentialPublic($credential)];}}catch(Throwable$error){$unavailable=['id'=>$target['id'],'type'=>$target['type'],'available'=>false,'code'=>$error instanceof BTRDException?$error->errorCode:'TARGET_UNAVAILABLE'];if($error instanceof BTRDException&&$error->getMessage()!=='')$unavailable['message']=$error->getMessage();if(isset($target['ref'])&&is_array($target['ref']))$unavailable['ref']=$target['ref'];if(is_array($credential)&&isset($credential['host']))$unavailable['credential']=btrdCredentialPublic($credential);$targets[]=$unavailable;}}
 return['source'=>$source['ref'],'source_rows'=>$source['filesystem']['subvolumes'],'source_ro'=>($source['object']['ro']??false)===true,'targets'=>$targets,'incremental'=>'strict','initial_full_requires_review'=>true];
}
function btrdSshTargetUrl(array $credential,string $alias): string {$host=$credential['host'];return'ssh://'.(str_contains($host,':')?'['.$host.']':$host).':'.$credential['port'].'/btrd/'.$alias;}
function btrdReplicationDeliver(array $ctx,array $job,array $definition,array $snapshot,array $target): array {
 btrdReplicationProbeLimits($ctx,$definition);
 $native=$snapshot['definition'];$native['timing']=$definition['timing']??[];
 $credential=null;$private=null;$lock=null;$verifiedRefs=[];$attempted=false;$listing=null;$stream=null;$checks=null;$removed=[];
 try{
  $sourceNow=btrdReplicationProbe('source snapshot inventory',static fn()=>btrdCurrentRef($ctx,$definition['source']));$sourcePrefix=$snapshot['private']['relative'].'/btrd_'.$definition['id'].'.';$sourceByName=[];foreach($sourceNow['filesystem']['subvolumes']as$row)if(str_starts_with(btrdPathTokenDecode($row['ref']['path_token']),$sourcePrefix))$sourceByName[basename(btrdPathTokenDecode($row['ref']['path_token']))]=$row;
  if($target['type']==='local'){$receiver=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdCurrentRef($ctx,$target['ref']));$private=btrdPrivateNamespace($ctx,$receiver['filesystem'],'receives',$target['id']);$before=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdCurrentRef($ctx,$target['ref']))['filesystem']['subvolumes'];$native['native_scope']['roots'][]=$private['root'];$native['targets']=[['id'=>$target['id'],'alias'=>$private['root']['alias'],'type'=>'local']];$targetPrefix='/btrd/'.$private['root']['alias'];}
  else{$lock=btrdSshTargetLock($ctx,$target);$credential=btrdCredentialFiles($ctx,$target['credential_id']);$listing=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdSshQuery($ctx,$credential,[btrdObjectRoot($sourceNow)],'list'));btrdSshTargetValidate($credential,$target,$listing);$before=$listing['subvolumes'];$native['targets']=[['id'=>$target['id'],'alias'=>'targets/'.$target['id'],'type'=>'ssh','credential'=>$credential]];$targetPrefix=btrdSshTargetUrl($credential,'targets/'.$target['id']);}
  // S13: the chosen send stream where both sides can receive it, and what was chosen in the journal.
  if(($definition['send_stream']??'v1')!=='v1'){$stream=btrdTargetStream($ctx,$definition,$sourceNow['filesystem'],$target['type'],$listing);if($stream['used']!=='v1')$native['targets'][0]['stream']=$stream['used'];}
  $why=btrdReceiverAdopt($ctx,$job,$definition,$target,$before,$private['relative']??null,$sourceByName,$credential);
  $remove=[];$kept=[];$filesystem=null;
  if($target['type']==='ssh')$kept=array_fill_keys(array_keys(btrdReplicationStarted($ctx,$definition,$target,$before,null,$sourceByName,$job['id'])),BTRD_UNFINISHED_SSH);
  // The comparison above may have taken hours: what is removed is decided on a fresh inventory.
  elseif(btrdReplicationStarted($ctx,$definition,$target,$before,$private,$sourceByName,$job['id'])){$filesystem=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdCurrentRef($ctx,$target['ref']))['filesystem'];[$remove,$kept]=btrdReplicationUnfinished($ctx,$definition,$target,$filesystem,$private,$sourceByName,$job['id']);$gone=[];foreach($remove as$item)$gone[$item['ref']['uuid']]=true;$before=array_values(array_filter($filesystem['subvolumes'],static fn($row)=>!isset($gone[$row['ref']['uuid']])));}
  // Every refusal of this run comes before a removal.
  btrdReceiverParentsGuard($ctx,$definition,$target,$before,$private['relative']??null,$sourceByName,$why,$kept);$beforeUuids=array_fill_keys(array_column($before,'uuid'),true);$full=($job['payload']['full']??false)===true;if($full&&($job['authorization']['kind']??null)!=='review')btrdFail('FULL_REVIEW_REQUIRED','Scheduled execution cannot authorize a full transfer');
  $candidates=$full?[]:btrdReceiverCandidates($definition,$target,$before,$private['relative']??null);
  try{$transfer=$full?'full':btrdReplicationTransfer($definition,$candidates,array_map(static fn($row)=>$row['ref']['uuid'],array_values($sourceByName)),btrdStateReadOptional($ctx,'references',hash('sha256',$definition['id'].':'.$target['id'])),!$candidates&&btrdReceiverHadCopy($ctx,$definition,$target));}
  catch(BTRDException$error){if(!$remove||$error->errorCode!=='FULL_REVIEW_REQUIRED')throw$error;btrdFail($error->errorCode,'The receiver holds an unfinished copy, '.implode(', ',array_keys($remove)).', left by an interrupted run, and no copy to continue from. Use Run full to review a full transfer: it removes the unfinished copy and sends again.');}
  foreach($remove as$name=>$item){btrdReplicationDiscard($ctx,$job,$definition,$target,$filesystem,$item);$removed[]=$name;}
  if(($definition['bandwidth']??'')!=='')$native['bandwidth']=$definition['bandwidth'];
  $full=$transfer!=='strict';$native['incremental']=['full'=>'no','first-full'=>'yes','strict'=>'strict'][$transfer];$native['full_reviewed']=$full;
  // The journal keeps only what recovery can match: the new snapshot names, never the whole receiver.
  $names=[];foreach($snapshot['refs']as$sourceRef)$names[basename(btrdPathTokenDecode($sourceRef['path_token']))]=true;$named=static fn(string $path):bool=>isset($names[basename($path)]);
  $known=array_values(array_filter($before,static fn($row)=>$named(btrdPathTokenDecode($row['ref']['path_token']??$row['path_token']??''))));
  // btrbk also sends older snapshots the receiver lacks: a cut copy of one of them must be named too. A map is not cut down by the journal.
  $sending=[];foreach($sourceByName as$name=>$row)$sending[$name]=$row['ref']['uuid'];foreach(btrdReceiverCandidates($definition,$target,$before,$private['relative']??null)as[,$ref])unset($sending[basename(btrdPathTokenDecode($ref['path_token']))]);ksort($sending,SORT_STRING);$sending=array_slice($sending,0,500,true);
  btrdJobCheckpoint($ctx,$job['id'],'target-intent',['target_id'=>$target['id'],'full'=>$full,'objects'=>$snapshot['refs'],'sending'=>$sending,'receiver'=>$target,'private'=>$private,'before_uuids'=>array_column($known,'uuid'),'before_count'=>count($beforeUuids),'source_prefix'=>$sourcePrefix,'target_prefix'=>$targetPrefix]+($stream===null?[]:['send_stream'=>$stream]));$attempted=true;$sent=btrdReplicationProbe('destination transfer',static fn()=>btrdBtrbk($ctx,'send',$native));btrdJobCheckpoint($ctx,$job['id'],'transfer-proof',['target_id'=>$target['id'],'sent'=>array_values(array_filter($sent['data']['sent']??[],$named)),'exit'=>$sent['data']['exit']??null,'sends'=>count($sent['data']['successful_sends']??[]),'transactions'=>array_values(array_filter($sent['data']['successful_sends']??[],static fn($row)=>$named((string)($row['target_url']??''))))]);if(($sent['data']['exit']??1)!==0){
   // Older kernels refuse a send while a balance runs. Nothing reached the receiver, so the run failed without anything to recover.
   if(!($sent['data']['successful_sends']??[])&&preg_match('/send ioctl failed with -11\b|balance (operation )?is (in progress|running)/i',(string)base64_decode(strtr((string)($sent['data']['output_base64']??''),'-_','+/')))){$attempted=false;btrdFail('SEND_KERNEL_BUSY','Btrfs refused to send while a balance or deduplication is in progress. The next run sends again.');}
   btrdFail('TRANSFER_FAILED','btrbk target transfer did not complete');}
  $delivered=[];$receivedBySource=[];$sends=$sent['data']['successful_sends']??[];
  // One inventory and one receiver listing after the send, not one per transferred snapshot.
  if($sends){$resolve=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdRefResolver($ctx,btrdInventoryOf($ctx,$target['type']==='local'?[$definition['source'],$target['ref']]:[$definition['source']])));$byName=[];if($target['type']==='local'){foreach($resolve($target['ref'])['filesystem']['subvolumes']as$row)$byName[btrdPathTokenDecode($row['ref']['path_token'])][]=$row;}else{$listing=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdSshQuery($ctx,$credential,[btrdObjectRoot($resolve($definition['source']))],'list'));btrdSshTargetValidate($credential,$target,$listing);foreach($listing['subvolumes']as$row)$byName[btrdPathTokenDecode($row['path_token']??'')][]=$row;}}
  foreach($sends as$transaction){$sourceUrl=$transaction['source_url']??'';$targetUrl=$transaction['target_url']??'';$name=basename($sourceUrl);$expectedSource='/btrd/snapshots/'.$definition['id'].'/'.$name;$expectedTarget=$targetPrefix.'/'.$name;if($sourceUrl!==$expectedSource||$targetUrl!==$expectedTarget||!isset($sourceByName[$name])||isset($delivered[$sourceUrl]))btrdFail('TRANSFER_AMBIGUOUS','Transfer proof is outside the exact reviewed source and receiver');$sourceRef=$sourceByName[$name]['ref'];$source=$resolve($sourceRef);
   // Metadata only (design, ReceiveVerified): btrbk's result, the receiving filesystem, a new UUID, read only, the received UUID.
   $found=$byName[$target['type']==='local'?$private['relative'].'/'.$name:$name]??[];if(count($found)!==1){$checks=['snapshot'=>$name,'checks'=>btrdReceiveChecks('IDENTITY_INCOMPLETE',true,false)];btrdFail('RECEIVE_UNVERIFIED',$target['type']==='local'?'Exact received subvolume is missing or ambiguous':'Remote received subvolume is missing or ambiguous');}
   $received=$found[0];$receivedRef=$target['type']==='local'?$received['ref']:btrdSshReceivedRef($target,$received);
   $fresh=!isset($beforeUuids[$receivedRef['uuid']]);$evidence=['btrbk_exit'=>$sent['data']['exit'],'transaction'=>$transaction,'expected_source_url'=>$expectedSource,'expected_target_url'=>$expectedTarget,'target_fresh'=>$fresh,'expected_receiver_fsid'=>$target['ref']['fsid'],'content_compared'=>false,'send_record'=>in_array($sourceUrl,$sent['data']['sent']??[],true)];$proof=btrdVerifyReceive($ctx,$source['object'],$received,$evidence);if(!$fresh){$checks=['snapshot'=>$name,'checks'=>$proof['checks']];btrdFail('RECEIVE_NOT_FRESH','Transfer did not produce a new receiver UUID');}if(!$proof['ok']){$checks=['snapshot'=>$name,'checks'=>$proof['checks']];btrdFail($proof['code'],$evidence['send_record']?'Received backup could not be verified':'The send of '.$name.' did not report a successful end, so its copy on the receiver is not accepted and nothing was removed. Run again: the run compares the copy with the source and says what to do.');}
   btrdJobCheckpoint($ctx,$job['id'],'receive-verified',['verified'=>true,'objects'=>[$receivedRef],'target_id'=>$target['id'],'source'=>$sourceRef,'proof'=>$proof,'receive_verification'=>['source'=>$source['object'],'target'=>$received,'evidence'=>$evidence]]);btrdOwnershipRecord($ctx,['job_id'=>$job['id'],'ref'=>$receivedRef,'kind'=>'received','definition_id'=>$definition['id'],'source'=>$sourceRef]);$verifiedRefs[]=$receivedRef;$delivered[$sourceUrl]=true;$receivedBySource[$sourceRef['uuid']]=$receivedRef;
  }
  foreach($snapshot['refs']as$sourceRef)if(!isset($receivedBySource[$sourceRef['uuid']]))btrdFail('TRANSFER_NOT_SENT','No matching successful send transaction was observed for the new snapshot');$latest=$snapshot['refs'][count($snapshot['refs'])-1];btrdReplicationReference($ctx,$definition,$target['id'],$latest,$receivedBySource[$latest['uuid']],true);return['id'=>$target['id'],'verified'=>true,'objects'=>$verifiedRefs]+($stream===null?[]:['send_stream'=>$stream])+($removed?['removed_unfinished'=>$removed]:[]);
 }catch(Throwable $error){
  // What this transfer left unfinished is recorded now, while nothing else has touched it.
  if($attempted&&$target['type']==='local')try{$record=btrdUnfinishedRecord($ctx,$job['id'],['target_id'=>$target['id'],'receiver'=>$target,'private'=>$private,'objects'=>$snapshot['refs'],'sending'=>$sending],$beforeUuids);btrdJobCheckpoint($ctx,$job['id'],btrdUnfinishedName($record),$record);}catch(Throwable){error_log('UNFINISHED_RECORD_FAILED');}
  btrdReplicationReference($ctx,$definition,$target['id'],$snapshot['refs'][count($snapshot['refs'])-1],null,false);$code=$error instanceof BTRDException?$error->errorCode:'TARGET_FAILED';$message=$error->getMessage();if($removed)$message=trim($message.' An unfinished copy of an interrupted run was removed before: '.implode(', ',$removed).'.');return['id'=>$target['id'],'verified'=>false,'objects'=>$verifiedRefs,'code'=>$code,'unsent'=>!$attempted]+($message!==''?['message'=>$message]:[])+($stream===null?[]:['send_stream'=>$stream])+($checks===null?[]:['receive_checks'=>$checks])+($removed?['removed_unfinished'=>$removed]:[]);}
 finally{if(is_resource($lock)){flock($lock,LOCK_UN);fclose($lock);}}
}
function btrdReplicate(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['replication']);$definition=btrdDefinitionForJob($ctx,$job);if(!$definition['targets'])return btrdOutcome(false,'TARGET_REQUIRED')+['effect'=>false];
 btrdReplicationProbeLimits($ctx,$definition);
 $limit=btrdRateLimitProblem($definition);if($limit!==null)return array_replace(btrdOutcome(false,'RATE_LIMIT_UNAVAILABLE',['verified'=>false,'objects'=>[]]),['effect'=>false,'unsent'=>true,'message'=>$limit]);
 try{$preflight=btrdReplicationPlan($ctx,$definition);}catch(Throwable$error){$code=$error instanceof BTRDException?$error->errorCode:'TARGET_UNAVAILABLE';$message=$error->getMessage();return array_replace(btrdOutcome(false,$code,['verified'=>false,'objects'=>[]]),['effect'=>false,'unsent'=>true]+($message!==''?['message'=>$message]:[]));}
 $unavailable=[];foreach($preflight['targets']as$target)if(($target['available']??true)===false)$unavailable[$target['id']]=$target;if(count($unavailable)===count($definition['targets']))return array_replace(btrdReplicationOutcome(array_map(static fn($target)=>['id'=>$target['id'],'verified'=>false,'objects'=>[],'code'=>$target['code'],'unsent'=>true]+(is_string($target['message']??null)&&$target['message']!==''?['message'=>$target['message']]:[]),array_values($unavailable))),['effect'=>false]);
 try{$snapshot=btrdPolicySnapshot($ctx,$job,$definition);}catch(Throwable$error){$started=false;try{$stored=btrdStateReadOptional($ctx,'jobs',$job['id']);foreach($stored['stages']??[]as$stage)if(in_array($stage['name'],['snapshot-intent','snapshot-created'],true)){$started=true;break;}}catch(Throwable){}if($started)throw$error;$code=$error instanceof BTRDException?$error->errorCode:'SNAPSHOT_FAILED';$message=$error instanceof BTRDException?$error->getMessage():'Source snapshot could not be prepared.';if($code==='PROCESS_LIMIT'&&!str_contains($message,'timed out'))$message='Replication timed out while checking source snapshot inventory.';return array_replace(btrdOutcome(false,$code,['verified'=>false,'objects'=>[]]),['effect'=>false,'unsent'=>true,'message'=>$message]);}
 $children=[];
 try{
  $sourceNow=btrdReplicationProbe('source snapshot inventory',static fn()=>btrdCurrentRef($ctx,$definition['source']));if(btrdSourceForeign($ctx,$definition,$sourceNow['filesystem']['subvolumes'],$snapshot['private']['relative'])!==null)btrdFail('OWNERSHIP_UNKNOWN','Snapshot directory contains an object outside this definition ownership');
 }catch(Throwable$error){$code=$error instanceof BTRDException?$error->errorCode:'SOURCE_FAILED';$message=$error instanceof BTRDException?$error->getMessage():'Source snapshot inventory could not be prepared.';if($code==='PROCESS_LIMIT'&&!str_contains($message,'timed out'))$message='Replication timed out while checking source snapshot inventory.';return array_replace(btrdOutcome(false,$code,['verified'=>false,'objects'=>[]]),['effect'=>false,'unsent'=>true,'message'=>$message]);}
 // The snapshot and its hooks are done: from here a snapshot may run beside the copy.
 btrdTransferStart($ctx,$job['id']);
 foreach($definition['targets']as$target){if(isset($unavailable[$target['id']])){$children[]=['id'=>$target['id'],'verified'=>false,'objects'=>[],'code'=>$unavailable[$target['id']]['code'],'unsent'=>true]+(is_string($unavailable[$target['id']]['message']??null)&&$unavailable[$target['id']]['message']!==''?['message'=>$unavailable[$target['id']]['message']]:[]);}else$children[]=btrdReplicationDeliver($ctx,$job,$definition,$snapshot,$target);}$outcome=btrdReplicationOutcome($children);
 if($definition['cleanup']){try{$retention=btrdRetentionPlan($ctx,$definition);$outcome['evidence']['retention']=$retention;if($retention['delete']??[])$outcome['evidence']['retention_result']=btrdRetentionApply($ctx,$job,$retention);}catch(Throwable$error){$outcome['evidence']['retention']=['blocked'=>true,'code'=>$error instanceof BTRDException?$error->errorCode:'RETENTION_UNAVAILABLE'];}}return$outcome;
}
/** A receiver is its filesystem, subvolume, host key and alias. Its mount number changes with every restart there, so it is not part of this. */
function btrdSshTargetAuthority(array $credential,string $id,array $listing): array {
 if(!preg_match('/^[A-Za-z0-9_-]{1,64}$/D',$id)||($listing['alias']??null)!=='targets/'.$id||($listing['complete']??false)!==true)btrdFail('REMOTE_SCOPE_CHANGED','Receiver alias or inventory is incomplete');
 $identity=$listing['identity']??[];if(($identity['ro']??true)!==false||($identity['ino']??null)!=='256'||!is_string($identity['subvol_id']??null)||(int)$identity['subvol_id']<256||!is_string($identity['mount_id']??null)||!preg_match('/^[1-9][0-9]*$/D',$identity['mount_id']))btrdFail('REMOTE_SCOPE_CHANGED','Receiver must be one writable private subvolume');
 if(!is_int($credential['revision']??null)||$credential['revision']<1)btrdFail('INVALID_CREDENTIAL','Persisted credential revision is required');
 $mount=['transport'=>'ssh','credential_id'=>$credential['id'],'credential_revision'=>$credential['revision'],'host'=>$credential['host'],'port'=>$credential['port'],'user'=>$credential['user'],'fingerprint'=>$credential['fingerprint'],'alias'=>'targets/'.$id];
 $ref=btrdObjectRef(['fsid'=>$identity['fsid']??null,'uuid'=>$identity['uuid']??null,'subvol_id'=>$identity['subvol_id'],'path_token'=>'','mount_identity'=>$mount]);return['id'=>$id,'type'=>'ssh','credential_id'=>$credential['id'],'credential_revision'=>$credential['revision'],'ref'=>$ref];
}
function btrdSshTargetValidate(array $credential,array $target=[],array $listing=[]): array {
 if(func_num_args()===1){$target=$credential;$ref=btrdObjectRef($target['ref']??[]);$mount=$ref['mount_identity'];if(!is_array($mount)||($mount['transport']??null)!=='ssh'||($mount['alias']??null)!=='targets/'.($target['id']??'')||($mount['credential_id']??null)!==($target['credential_id']??null)||!is_int($target['credential_revision']??null)||$target['credential_revision']<1||($mount['credential_revision']??null)!==$target['credential_revision']||$ref['path_token']!==''||$ref['subvol_id']==='5')btrdFail('REMOTE_SCOPE_CHANGED','Definition requires a probed private receiver authority');btrdBtrbkConfig(['id'=>'probe','source'=>['alias'=>'source/0'],'targets'=>[['id'=>$target['id'],'type'=>'ssh','credential'=>['id'=>$target['credential_id'],'host'=>$mount['host']??null,'port'=>$mount['port']??null,'user'=>$mount['user']??null]]]],'send');return$target;}

 if(($credential['id']??null)!==($target['credential_id']??null)||($credential['revision']??null)!==($target['credential_revision']??null))btrdFail('CREDENTIAL_CHANGED','Receiver credential changed after review');
 $actual=btrdSshTargetAuthority($credential,$target['id'],$listing);if(!isset($target['ref'])||!btrdIdentityMatches($actual['ref'],$target['ref']))btrdFail('REMOTE_SCOPE_CHANGED','Receiver filesystem, UUID, mount or endpoint changed after review');return$actual;
}
function btrdSshPrepareTarget(array $ctx,string $credentialId,array $sourceRef,string $targetId=''): array {
 $source=btrdCurrentRef($ctx,$sourceRef);$credential=btrdCredentialFiles($ctx,$credentialId);$listing=btrdSshQuery($ctx,$credential,[btrdObjectRoot($source)],'list');if($targetId===''){$alias=$listing['alias']??'';if(!is_string($alias)||!str_starts_with($alias,'targets/'))btrdFail('REMOTE_SCOPE_CHANGED','Receiver did not advertise its private alias');$targetId=substr($alias,8);}return btrdSshTargetAuthority($credential,$targetId,$listing);
}
function btrdSshReceivedRef(array $target,array $identity): array {
 return btrdObjectRef(['fsid'=>$identity['fsid']??null,'uuid'=>$identity['uuid']??null,'subvol_id'=>(string)($identity['subvol_id']??''),'path_token'=>$identity['path_token']??'','mount_identity'=>$target['ref']['mount_identity']]);
}
function btrdSshTargetLock(array $ctx,array $target): mixed {
 $path=btrdRunDirectory($ctx,'locks').'/'.hash('sha256','remote:'.$target['ref']['fsid'].':'.$target['ref']['uuid']).'.lock';$lock=btrdOpenPrivate($path);if(!flock($lock,LOCK_EX|LOCK_NB)){fclose($lock);btrdFail('BUSY','Another operation owns this SSH receiver');}return$lock;
}

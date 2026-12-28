<?php
declare(strict_types=1);
/** Read-only preflight for "Inspect before running": no snapshot is created and no persistent state is written. */
function btrdReplicationPreview(array $ctx,string $id): array {
 $cleanup=[];$ctx['credential_preview']=true;$ctx['credential_preview_cleanup']=&$cleanup;
 try{return btrdReplicationPreviewInspect($ctx,$id);}
 finally{foreach($cleanup as$directory){foreach(['key','known_hosts']as$name){$file=$directory.'/'.$name;if(is_file($file))@unlink($file);}@rmdir($directory);}}
}
function btrdReplicationPreviewLabel(array $ctx,array $target): string {
 if(($target['type']??'local')==='local'){$ref=$target['ref']??[];if(!is_array($ref))$ref=[];$path=function_exists('btrdLocalRefLabel')?btrdLocalRefLabel($ref):btrdPathTokenDecode($ref['path_token']??'');if($path!=='')return$path;$fsid=$ref['fsid']??null;if(is_string($fsid)){try{foreach(btrdStoredInventory($ctx)['filesystems']??[]as$fs)if(($fs['fsid']??null)===$fsid)return(string)($fs['mountpoint']??'Local filesystem');}catch(Throwable){}}return'Local filesystem';}
 $credential=$target['credential']??[];if(is_array($credential)&&is_string($credential['host']??null))return(string)($credential['user']??'root').'@'.$credential['host'].(isset($credential['port'])?':'.(string)$credential['port']:'');
 return'Remote SSH receiver';
}
function btrdReplicationPreviewInspect(array $ctx,string $id): array {
 $definition=btrdStateRead($ctx,'definitions',$id);
 btrdReplicationProbeLimits($ctx,$definition);
 if(($definition['kind']??null)!=='replication')btrdFail('ACTION_FORBIDDEN','Inspect before running is available only for replication jobs');
 $sourcePath=btrdPathTokenDecode($definition['source']['path_token']??'');$sourceLabel=$sourcePath!==''?$sourcePath:'filesystem root';
 if(empty($definition['targets']))return['schema'=>1,'ready'=>false,'definition_id'=>$id,'source_label'=>$sourceLabel,'targets'=>[],'blockers'=>[['code'=>'TARGET_REQUIRED','message'=>'Choose at least one destination before running this replication.','target_id'=>null,'target_label'=>null,'snapshots'=>[]]]];
 try{$plan=btrdReplicationPlan($ctx,$definition);}catch(Throwable$error){
  $code=$error instanceof BTRDException?$error->errorCode:'TARGET_UNAVAILABLE';$message=$error instanceof BTRDException?$error->getMessage():'The source could not be inspected.';
  return['schema'=>1,'ready'=>false,'definition_id'=>$id,'source_label'=>$sourceLabel,'targets'=>[],'blockers'=>[['code'=>$code,'message'=>$message,'target_id'=>null,'target_label'=>null,'snapshots'=>[]]]];
 }
 if(($plan['source_ro']??false)===true)return['schema'=>1,'ready'=>false,'definition_id'=>$id,'source_label'=>$sourceLabel,'targets'=>[],'blockers'=>[['code'=>'SOURCE_READONLY','message'=>'The source subvolume is read only and cannot be snapshotted.','target_id'=>null,'target_label'=>'Source','snapshots'=>[]]]];
 $targets=[];$blockers=[];$ready=true;
 if(($limit=btrdRateLimitProblem($definition))!==null){$ready=false;$blockers[]=['code'=>'RATE_LIMIT_UNAVAILABLE','message'=>$limit,'target_id'=>null,'target_label'=>null,'snapshots'=>[]];}
 // The snapshots of this job on the source, by name: only these can have been in a transfer of it.
 $sent=[];$prefix=btrdSnapshotJobPath($definition).'/btrd_'.$definition['id'].'.';foreach($plan['source_rows']as$sourceRow){$name=btrdPathTokenDecode($sourceRow['ref']['path_token']);if(str_starts_with($name,$prefix))$sent[basename($name)]=$sourceRow;}
 foreach($plan['targets']as$target){
  $label=btrdReplicationPreviewLabel($ctx,$target);
  if(($target['available']??true)!==true){$ready=false;$code=$target['code']??'TARGET_UNAVAILABLE';$message=is_string($target['message']??null)&&$target['message']!==''?$target['message']:'The destination could not be reached or verified.';$blockers[]=['code'=>$code,'message'=>$message,'target_id'=>$target['id'],'target_label'=>$label,'snapshots'=>[]];$targets[]=['id'=>$target['id'],'type'=>$target['type'],'label'=>$label,'available'=>false];continue;}
  $entry=['id'=>$target['id'],'type'=>$target['type'],'label'=>$label,'available'=>true];
  try{
   if($target['type']==='local'){
    $current=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdCurrentRef($ctx,$target['ref']));$filesystem=$current['filesystem'];$label=$filesystem['mountpoint'];$entry['label']=$label;$entry['fsid']=$filesystem['fsid'];$entry['mountpoint']=$filesystem['mountpoint'];
    $namespace=null;try{$namespace=btrdPrivateNamespaceRead($ctx,$filesystem,'receives',$target['id']);}catch(BTRDException $error){if($error->errorCode!=='RETENTION_NAMESPACE_MISSING')throw$error;}
    $rows=$namespace===null?[]:$filesystem['subvolumes'];$relative=$namespace['relative']??null;
   }else{
    $credential=btrdCredentialFilesPreview($ctx,$target['credential_id'],$ctx['credential_preview_cleanup']);
    $sourceCurrent=btrdReplicationProbe('source snapshot inventory',static fn()=>btrdCurrentRef($ctx,$plan['source']));
    $listing=btrdReplicationProbe('destination snapshot inventory',static fn()=>btrdSshQuery($ctx,$credential,[btrdObjectRoot($sourceCurrent)],'list'));
    btrdSshTargetValidate($credential,$target,$listing);$rows=$listing['subvolumes']??[];$relative=null;
   }
   if($rows){
    // R-08: what a run removes by itself does not block; what it has to leave says why.
    $kept=[];
    if($target['type']==='ssh')$kept=array_fill_keys(array_keys(btrdReplicationStarted($ctx,$definition,$target,$rows,null,$sent,'')),BTRD_UNFINISHED_SSH);
    elseif(btrdReplicationStarted($ctx,$definition,$target,$rows,$namespace,$sent,'')){[$remove,$kept]=btrdReplicationUnfinished($ctx,$definition,$target,$filesystem,$namespace,$sent,'');$gone=[];foreach($remove as$item){$gone[$item['ref']['uuid']]=true;$entry['unfinished'][]=['uuid'=>$item['ref']['uuid'],'name'=>btrdShownPath(btrdPathTokenDecode($item['ref']['path_token']))];}$rows=array_values(array_filter($rows,static fn($row)=>!isset($gone[$row['ref']['uuid']])));}
    $candidates=btrdReceiverCandidates($definition,$target,$rows,$relative);$ledger=btrdRetentionOwnershipRows($ctx,array_column($candidates,1));$bad=[];
    foreach($candidates as[$row,$ref]){
     $owner=$ledger[btrdObjectKey($ref)]??null;$origin=isset($owner['source'])?($ledger[btrdObjectKey($owner['source'])]??null):null;
     $ok=($owner['managed']??false)===true&&($owner['kind']??null)==='received'&&($owner['definition_id']??null)===$definition['id']&&($origin['managed']??false)===true&&($origin['definition_id']??null)===$definition['id']&&btrdSameObject($origin['source']??[],$definition['source'])&&($row['ro']??false)===true&&($row['received_uuid']??null)===($owner['source']['uuid']??null);
     if(!$ok)$bad[]=[$row,$ref];
    }
    // A complete copy of a snapshot of this job does not block: a run compares it with the source and takes it over.
    // One it cannot take over blocks, and its removal is never advised.
    $copies=[];$others=[];$differing=[];$unfinished=[];
    if($bad){
     $byName=[];foreach($plan['source_rows']as$sourceRow){$name=basename(btrdPathTokenDecode($sourceRow['ref']['path_token']));if(str_starts_with($name,'btrd_'.$definition['id'].'.'))$byName[$name]=$sourceRow;}
     $origins=btrdRetentionOwnershipRows($ctx,array_merge(array_column($bad,1),array_column(array_values($byName),'ref')));
     foreach($bad as[$row,$ref]){
      $path=btrdPathTokenDecode($ref['path_token']);$origin=$byName[basename($path)]??null;$item=['uuid'=>$ref['uuid'],'name'=>$path];$why=$kept[basename($path)]??null;
      if($why!==null&&$target['type']==='ssh')$unfinished[]=$item;
      elseif($why!==null)$others[]=$item+['reason'=>$why];
      elseif($origin===null||($row['ro']??false)!==true||($row['received_uuid']??null)!==$origin['ref']['uuid'])$others[]=$item;
      elseif($ref['fsid']!==($target['type']==='ssh'?$target['ref']['fsid']:$filesystem['fsid'])||!btrdReceiverAdoptable($definition,$origins,$row,$ref,$origin))$copies[]=$item+['copy'=>true];
      // A run remembers that this one differed and refuses it at once: it is not ready.
      elseif(btrdStateReadOptional($ctx,'refused',hash('sha256',$definition['id'].':'.$target['id'].':'.$origin['ref']['uuid'].':'.$ref['uuid']))!==null)$differing[]=$item+['copy'=>true];
     }
    }
    foreach([[$others,'The destination holds snapshot copies that could not be verified and could become the next incremental parent. Move them to another folder on the destination, then run again. Btrfs moves a read-only one only after `btrfs property set -f <copy> ro false`, which keeps the files.'],[$copies,'The destination holds a read-only copy of a snapshot of this job that this job cannot compare with its source and take over. Move it to another folder on the destination, then run again. Btrfs moves it only after `btrfs property set -f <copy> ro false`, which keeps the files.'],[$differing,'The destination holds a copy of a snapshot of this job whose contents an earlier run found to differ from the source, so a run refuses it. Move it to another folder on the destination, then run again. Btrfs moves it only after `btrfs property set -f <copy> ro false`, which keeps the files.'],[$unfinished,'The destination holds an unfinished copy left by an interrupted run. Director cannot remove it over SSH: the receiver deletes only finished read-only copies. Move it to another folder on the destination or delete it there, then run again.']]as[$snapshots,$message]){
     if(!$snapshots)continue;$ready=false;$blocker=['code'=>'RECEIVER_PARENT_UNVERIFIED','message'=>$message,'target_id'=>$target['id'],'target_label'=>$label,'snapshots'=>$snapshots];if($target['type']==='local'){$blocker['fsid']=$filesystem['fsid'];$blocker['mountpoint']=$filesystem['mountpoint'];}$blockers[]=$blocker;
    }
   }
  }catch(Throwable$error){$ready=false;$blockers[]=['code'=>$error instanceof BTRDException?$error->errorCode:'TARGET_UNAVAILABLE','message'=>$error instanceof BTRDException?$error->getMessage():'The destination could not be inspected.','target_id'=>$target['id'],'target_label'=>$label,'snapshots'=>[]];}
  $targets[]=$entry;
 }
 return['schema'=>1,'ready'=>$ready,'definition_id'=>$id,'source_label'=>$sourceLabel,'targets'=>$targets,'blockers'=>$blockers];
}

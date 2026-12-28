<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDTypes.php';
/**
 * "Check with btrbk" (S12): btrbk itself reads the configuration that Director generates for this definition and
 * shows in a dry run what a run would do. The confined helper has no /etc/btrbk.conf, and nothing is created:
 * a private folder that does not exist yet ends the check after the configuration.
 */
function btrdBtrbkPreflight(array $ctx,string $id): array {
 $cleanup=[];
 try{
  $definition=btrdStateRead($ctx,'definitions',$id);$current=btrdCurrentRef($ctx,$definition['source']);
  $native=['id'=>$definition['id'],'source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>$definition['timing']??[],'native_scope'=>['roots'=>[btrdObjectRoot($current)]]];
  if(($definition['bandwidth']??'')!=='')$native['bandwidth']=$definition['bandwidth'];
  $missing=[];$silent=[];$streams=[];$stream=static function(array &$entry,?array $listing,bool $answered=true)use($ctx,$definition,$current,&$streams): void{if(($definition['send_stream']??'v1')==='v1')return;$chosen=btrdTargetStream($ctx,$definition,$current['filesystem'],$entry['type'],$listing);if(!$answered&&str_starts_with($chosen['reason'],'Receiver:'))$chosen['reason']='Receiver: it did not answer.';$streams[]=['target'=>$entry['id']]+$chosen;if($chosen['used']!=='v1')$entry['stream']=$chosen['used'];};
  $namespace=static function(array $filesystem,string $kind,string $name)use($ctx): ?array{try{return btrdPrivateNamespaceRead($ctx,$filesystem,$kind,$name);}catch(BTRDException$error){if($error->errorCode!=='RETENTION_NAMESPACE_MISSING')throw$error;return null;}};
  try{$snapshots=btrdSnapshotNamespace($ctx,$current['filesystem'],$definition,true);}catch(BTRDException$error){if($error->errorCode!=='RETENTION_NAMESPACE_MISSING')throw$error;$snapshots=null;}if($snapshots===null)$missing[]='the snapshot folder';else$native['native_scope']['roots'][]=$snapshots['root'];
  $replication=($definition['kind']??null)==='replication';$inspect=[];
  foreach($definition['targets']??[]as$target){
   if(($target['type']??'local')==='ssh'){$entry=['id'=>$target['id'],'alias'=>'targets/'.$target['id'],'type'=>'ssh','credential'=>btrdCredentialFilesPreview($ctx,$target['credential_id'],$cleanup)];
    // A receiver that does not answer here gets version 1; btrbk then reports what is wrong with it.
    // One that is silent up to the request limit is not asked again: the check of the configuration still answers.
    $listing=null;if($replication||($definition['send_stream']??'v1')!=='v1'){$answered=true;try{$listing=btrdSshQuery($ctx,$entry['credential'],[btrdObjectRoot($current)],'list');}catch(BTRDException$error){$answered=!in_array($error->errorCode,['PROCESS_LIMIT','SSH_QUERY_FAILED'],true);if($error->errorCode==='PROCESS_LIMIT')$silent[]=$target['id'];}$stream($entry,$listing,$answered);}if($listing!==null)$inspect[]=[$target,$listing,$entry['credential']];$native['targets'][]=$entry;continue;}
   $entry=['id'=>$target['id'],'alias'=>'targets/'.$target['id'],'type'=>'local'];$stream($entry,null);$native['targets'][]=$entry;
   $filesystem=btrdCurrentRef($ctx,$target['ref'])['filesystem'];$receiver=$namespace($filesystem,'receives',$target['id']);if($receiver===null)$missing[]='a receive folder';else$native['native_scope']['roots'][]=$receiver['root'];$inspect[]=[$target,$filesystem,$receiver['relative']??null];
  }
  $text=static fn(array $result): string=>(string)json_decode((string)json_encode(substr((string)base64_decode($result['data']['output_base64'],true),0,16384),JSON_INVALID_UTF8_SUBSTITUTE));
  // btrbk runs neither the cleanup nor the hooks: they are listed beside its words, with what would stop a run.
  $problems=[];$hooks=[];
  if(($current['object']['ro']??false)===true)$problems[]='The source subvolume is read-only: no snapshot can be taken.';
  // What Director itself refuses in a replication run, before or after btrbk: the dry run knows none of it.
  if($replication){
   $sources=[];if($snapshots!==null){$rows=$current['filesystem']['subvolumes'];$foreign=btrdSourceForeign($ctx,$definition,$rows,$snapshots['relative']);if($foreign!==null)$problems[]='The snapshot folder holds '.$foreign.', which this definition does not own: replication stops at it.';foreach($rows as$row)if(str_starts_with(btrdPathTokenDecode($row['ref']['path_token']),$snapshots['relative'].'/'))$sources[basename(btrdPathTokenDecode($row['ref']['path_token']))]=$row;}
   foreach($inspect as[$target,$seen,$proof]){
    try{
     if(($target['type']??'local')==='ssh'){btrdSshTargetValidate($proof,$target,$seen);$rows=$seen['subvolumes']??[];$relative=null;}
     else{if($seen['ro'])btrdFail('READONLY_DESTINATION','It is on a read-only filesystem.');$relative=$proof;if($relative===null)continue;$rows=$seen['subvolumes'];}
     // A complete copy of an interrupted run does not stop the next one: that run compares it and takes it over.
     $candidates=btrdReceiverCandidates($definition,$target,$rows,$relative);$ledger=btrdRetentionOwnershipRows($ctx,array_merge(array_column($candidates,1),array_column(array_values($sources),'ref')));$other=[];
     foreach($candidates as[$row,$ref]){$origin=$sources[basename(btrdPathTokenDecode($ref['path_token']))]??null;if($origin===null||!btrdReceiverAdoptable($definition,$ledger,$row,$ref,$origin))$other[]=$row;}
     btrdReceiverParentsGuard($ctx,$definition,$target,$other,$relative);
    }catch(BTRDException$error){$problems[]='The receiver '.$target['id'].': '.$error->getMessage();}
   }
  }
  foreach(['pre','post']as$phase)if(isset($definition['hooks'][$phase])){$name=$definition['hooks'][$phase];$hooks[]=['phase'=>$phase,'name'=>$name];$problem=btrdHookProblem(btrdHookDirectory($ctx),$name);if($problem!==null)$problems[]=$problem[1];}
  $check=btrdBtrbk($ctx,'check-config',$native);$accepted=$check['data']['exit']===0;$dry=null;$notRun=null;
  if(!$accepted)$notRun='btrbk rejected the configuration.';
  elseif($missing){$missing=array_values(array_unique($missing));$notRun='No dry run: '.implode(' and ',$missing).(count($missing)>1?' do not exist yet. The first run creates them.':' does not exist yet. The first run creates it.');}
  elseif($silent)$notRun='No dry run: the receiver '.implode(' and ',$silent).' did not answer.';
  else try{$run=btrdBtrbk($ctx,'dry-run',$native);$dry=['ok'=>$run['data']['exit']===0,'exit'=>$run['data']['exit'],'actions'=>array_values(array_map(static fn($row)=>['type'=>$row['type'],'status'=>$row['status'],'target'=>$row['target_url']??'','source'=>$row['source_url']??'','message'=>$row['message']??''],array_filter($run['data']['transactions'],static fn($row)=>$row['type']!=='startup'&&$row['type']!=='finished'))),'output'=>$text($run)];}
  catch(BTRDException$error){if($error->errorCode!=='PROCESS_LIMIT')throw$error;$notRun='btrbk did not finish the dry run in time. Check that every receiver answers.';}
  return['schema'=>1,'definition_id'=>$id,'btrbk'=>'0.32.7','config'=>btrdBtrbkConfig($native,'check-config'),'config_check'=>['ok'=>$accepted,'output'=>$text($check)],'dry_run'=>$dry,'not_run'=>$notRun,'cleanup'=>($definition['cleanup']??false)===true,'hooks'=>$hooks,'problems'=>$problems]+($streams?['streams'=>$streams]:[]);
 }finally{foreach($cleanup as$directory){foreach(['key','known_hosts']as$name)if(is_file($directory.'/'.$name))@unlink($directory.'/'.$name);@rmdir($directory);}}
}

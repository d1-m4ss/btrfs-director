<?php
declare(strict_types=1);
/** Only the trusted boot lifecycle may replace ephemeral mount identities.
 * HTTP reviews always retain strict current-boot equality in CurrentRef.
 * $remounted: the boot lifecycle and the minute pass also follow a pool that was mounted again in the same boot.
 */
function btrdRebindStableRef(array $expected,array $inventory,string $bootId,bool $remounted=false): array {
 $expected=btrdScopeRef($expected);btrdUuid($bootId);$old=$expected['mount_identity'];if(!is_array($old)||!isset($old['boot_id'],$old['root_token']))btrdFail('REBIND_REVIEW_REQUIRED','Legacy or incomplete mount binding requires a fresh review');btrdUuid($old['boot_id']);
 $candidates=[];foreach($inventory['filesystems']??[]as$fs){$rows=($expected['kind']??null)==='filesystem'?[['ref'=>$fs['root_ref']]]:$fs['subvolumes'];foreach($rows as$row){$ref=$row['ref'];if(($ref['fsid']??null)!==$expected['fsid']||($ref['subvol_id']??null)!==$expected['subvol_id']||($ref['uuid']??null)!==($expected['uuid']??null)||($ref['path_token']??null)!==($expected['path_token']??null)||($ref['mount_identity']['root_token']??null)!==$old['root_token'])continue;$candidates[]=$ref;}}
 if(($inventory['complete']??false)!==true||count($candidates)!==1)btrdFail('REBIND_REVIEW_REQUIRED','Permanent identity or path no longer matches uniquely');$fresh=$candidates[0];if(($fresh['mount_identity']['boot_id']??null)!==$bootId)btrdFail('IDENTITY_CHANGED','Inventory does not belong to this boot');if(!$remounted&&$old['boot_id']===$bootId&&btrdCanonical($fresh)!==btrdCanonical($expected))btrdFail('IDENTITY_CHANGED','A mount changed during the current boot');return$fresh;
}
/** What is mounted now, from the mount table and sysfs only; no disk is read. null: the table cannot be read. */
function btrdMountedPlaces(array $ctx): ?array {
 $text=@file_get_contents('/proc/self/mountinfo');if($text===false)return null;$places=['fsids'=>[],'paths'=>[],'mounts'=>[],'unnamed'=>[],'epochs'=>[]];
 foreach(explode("\n",$text)as$line){$left=explode(' ',explode(' - ',$line,2)[0]);if(isset($left[4]))$places['paths'][preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$left[4])]=true;}
 foreach(btrdMounts($text)as$mount){$places['mounts'][$mount['mount_id']."\0".$mount['path']]=true;$fsid=btrdMountFsid($ctx,$mount);if($fsid===null)$places['unnamed'][$mount['path']]=true;else{$places['fsids'][$fsid]=true;$places['epochs'][$fsid]??=['epoch'=>btrdMountEpoch($ctx,$fsid),'mounts'=>[]];$places['epochs'][$fsid]['mounts'][]=$mount['mount_id']."\0".$mount['path'];}}
 return$places;
}
/**
 * 'present': the filesystem of the reference is mounted. 'replaced': something else is mounted where it was.
 * 'absent': neither, as with a pool that is not mounted yet; that says nothing about the reference. 'unknown': cannot tell.
 */
function btrdRefPlace(array $ref,array $places): string {
 $token=$ref['mount_identity']['root_token']??null;if(!is_string($token)||!isset($ref['fsid']))return'unknown';
 if(isset($places['fsids'][$ref['fsid']]))return'present';
 $path=(string)base64_decode(strtr($token,'-_','+/'));if(isset($places['unnamed'][$path]))return'unknown';
 return isset($places['paths'][$path])?'replaced':'absent';
}
/** Every reference of a definition: its source, its scope and its local targets. */
function btrdDefinitionRefs(array $d): array {
 $refs=array_merge([$d['source']],$d['scope']['objects'],$d['scope']['targets']);foreach($d['targets']??[]as$target)if(($target['type']??null)==='local')$refs[]=$target['ref'];return$refs;
}
/**
 * A scheduled run has nothing to work on: the source is not mounted, or no target at all can be reached. Such a run
 * is not queued and its slot is not spent, so the last one runs when the pool is back.
 */
function btrdDefinitionAbsent(array $d,array $places): bool {
 foreach(array_merge([$d['source']],$d['scope']['objects'])as$ref)if(btrdRefPlace($ref,$places)==='absent')return true;
 $targets=$d['targets']??[];if(!$targets)return false;
 foreach($targets as$target)if(($target['type']??null)!=='local'||btrdRefPlace($target['ref'],$places)!=='absent')return false;return true;
}
/** What a definition was bound to. The mount table has reusable IDs and a reference the unique one, so the two cannot be compared. */
function btrdBoundMark(array $d,array $places): string {
 $refs=btrdDefinitionRefs($d);$mounts=[];foreach($refs as$ref)if(isset($ref['fsid']))$mounts[$ref['fsid']]=$places['epochs'][$ref['fsid']]??null;ksort($mounts);return hash('sha256',serialize([array_column($refs,'mount_identity'),$mounts]));
}
/** A pool mounted after the started event, or again: the minute pass binds the enabled definitions that wait for it. */
function btrdRebindReturned(array $ctx): void {
 if(($ctx['auth']['worker']??false)!==true)return;$places=null;$boot=null;$stale=[];$file=btrdRunDirectory($ctx,'locks').'/.rebind-bound';$known=is_file($file)?json_decode((string)file_get_contents($file),true):null;$known=is_array($known)?$known:[];$bound=[];$marks=[];$held=null;
 foreach(btrdStateList($ctx,'definitions')as$d){if(($d['enabled']??false)!==true)continue;$places??=btrdMountedPlaces($ctx);if($places===null)return;$boot??=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));
  // A waiting rollback holds this reference: reading the disk every hour changes nothing until it ends.
  if($held===null){$held=[];foreach(btrdStateList($ctx,'jobs')as$job)$held+=btrdRollbackHeld($job);}
  foreach($held?btrdDefinitionRefs($d):[]as$ref)if(isset($ref['fsid'],$ref['uuid'],$held[hash('sha256',$ref['fsid'].':'.$ref['uuid'])]))continue 2;
  $marks[$d['id']]=btrdBoundMark($d,$places);if(($known[$d['id']]??null)===$marks[$d['id']]){$bound[$d['id']]=$marks[$d['id']];continue;}
  foreach(btrdDefinitionRefs($d)as$ref){$place=btrdRefPlace($ref,$places);$mount=$ref['mount_identity']??null;
   if($place==='replaced'||$place==='present'&&(($mount['boot_id']??null)!==$boot||!isset($places['mounts'][($mount['mount_id']??'')."\0".base64_decode(strtr($mount['root_token'],'-_','+/'))]))){$stale[$d['id']]=true;break;}}}
 // A definition that could not be bound is asked again after 1, 2, 4 … 60 minutes: every try reads the disk.
 // Another mount table may be the repair, so then it asks at once.
 $path=btrdRunDirectory($ctx,'locks').'/.rebind-wait';$old=is_file($path)?json_decode((string)file_get_contents($path),true):null;$mounts=hash('sha256',serialize($places['mounts']??null));$now=($ctx['clock'])();
 $wait=($old['mounts']??null)===$mounts?array_intersect_key($old['wait'],$stale):[];
 foreach($wait as$id=>$row)if(($row['next']??0)>$now&&$row['next']-$now<=3600)unset($stale[$id]);
 if($stale){$current=[];$done=btrdRefreshRuntimeDefinitions($ctx,$stale,$current);
  // Cut short by a stop: what was not read is not put on hold.
  if(btrdStopRequested($ctx))return;
 $ended=array_fill_keys(array_merge($done['updated'],array_column($done['blocked'],'id')),true);
  foreach($current as$id)if(isset($marks[$id])){$bound[$id]=$marks[$id];$ended[$id]=true;}
  foreach($stale as$id=>$_){if(isset($ended[$id])){unset($wait[$id]);continue;}$delay=min(3600,max(60,2*(int)($wait[$id]['delay']??0)));$wait[$id]=['delay'=>$delay,'next'=>$now+$delay];}}
 if($bound!==$known){if($bound)btrdWritePrivateText($file,json_encode($bound));else@unlink($file);}
 $next=$wait?['mounts'=>$mounts,'wait'=>$wait]:null;if($next!==$old){if($next)btrdWritePrivateText($path,json_encode($next));else@unlink($path);}
}
/** $current: definitions that were read and already name what is mounted. */
function btrdRefreshRuntimeDefinitions(array $ctx,?array $only=null,array &$current=[]): array {
 if(($ctx['auth']['authenticated']??false)!==true||($ctx['auth']['method']??null)!=='CLI'||($ctx['auth']['worker']??false)!==true)btrdFail('AUTH_REQUIRED','Only the trusted boot lifecycle may refresh mount bindings');$definitions=btrdStateList($ctx,'definitions');if($only!==null)$definitions=array_filter($definitions,static fn($d)=>isset($only[$d['id']]));if(!$definitions)return['updated'=>[],'blocked'=>[]];$places=btrdMountedPlaces($ctx);$boot=trim((string)file_get_contents('/proc/sys/kernel/random/boot_id'));$out=['updated'=>[],'blocked'=>[]];
 // What a waiting rollback holds is not at its place: such a binding stays as it is, and the rollback renews it when it ends.
 $held=[];foreach(btrdStateList($ctx,'jobs')as$job)$held+=btrdRollbackHeld($job);
 // A filesystem that is not mounted leaves its reference as it is; one that is mounted must still match, and so must the place.
 $bind=static function(array $ref)use(&$inventory,&$mounted,&$waits,$places,$boot,$held):array{if(!isset($mounted[$ref['fsid']??''])){if($places!==null&&btrdRefPlace($ref,$places)==='replaced')btrdFail('REBIND_REVIEW_REQUIRED','Another filesystem is mounted where this one was');return$ref;}try{return btrdRebindStableRef($ref,$inventory,$boot,true);}catch(BTRDException$error){if(isset($ref['fsid'],$ref['uuid'])&&isset($held[hash('sha256',$ref['fsid'].':'.$ref['uuid'])])){$waits=true;return$ref;}throw$error;}};
 foreach($definitions as$d){
  if(btrdStopRequested($ctx))break;
  // What could not be read says nothing either: the definition stays and the next pass asks again.
  $inventory=btrdInventoryOf($ctx,btrdDefinitionRefs($d));if($inventory['complete']!==true)continue;$mounted=array_fill_keys(array_column($inventory['filesystems'],'fsid'),true);
  try{$waits=false;$next=$d;$next['source']=$bind($d['source']);foreach(['objects','targets']as$kind)foreach($d['scope'][$kind]as$i=>$ref)$next['scope'][$kind][$i]=$bind($ref);foreach($next['targets']as$i=>$target)if($target['type']==='local')$next['targets'][$i]['ref']=$bind($target['ref']);if(btrdCanonical($next)==btrdCanonical($d)){if(!$waits)$current[]=$d['id'];continue;}
   // An open warning about a stopped application or an unrecorded snapshot says nothing unknown about the data: the schedule goes on.
   foreach(btrdStateList($ctx,'jobs')as$job)if(($job['definition_id']??null)===$d['id']&&$job['state']==='recovery_required'&&!in_array($job['error']??null,['HOOK_APP_STOPPED','SNAPSHOT_UNVERIFIED'],true))btrdFail('RECOVERY_PENDING','Resolve the interrupted job before enabling automation');if($next['enabled'])$next['grant']=['revision'=>$d['revision']+1,'scope'=>$next['scope'],'created_at'=>$d['grant']['created_at']??($ctx['clock'])()]+(($d['grant']['first_full']??false)===true?['first_full'=>true]:[]);$saved=btrdStateCas($ctx,'definitions',$d['id'],$d['revision'],$next);btrdAudit($ctx,['action'=>'boot-mount-binding-refreshed','definition_id'=>$d['id'],'revision'=>$saved['revision'],'boot_id'=>$boot]);$out['updated'][]=$d['id'];
  }catch(BTRDException $e){if(($d['enabled']??false)===true){$d['enabled']=false;unset($d['grant']);$d['binding_blocked']=$e->errorCode;btrdStateCas($ctx,'definitions',$d['id'],$d['revision'],$d);}$out['blocked'][]=['id'=>$d['id'],'code'=>$e->errorCode];}}
 return$out;
}

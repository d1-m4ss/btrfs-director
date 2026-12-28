<?php
declare(strict_types=1);
function btrdObjectName(string $name): string {
 if($name===''||strlen($name)>255||preg_match('/[\x00-\x1f\x7f\/\\\\]/',$name)||in_array($name,['.','..','.btrfs-director'],true))btrdFail('INVALID_NAME','Choose one non-reserved name without path separators or control characters');return$name;
}
/** Snapshot names are generated: subvolume path + UTC date/time + subvolume id + short random suffix. */
function btrdSnapshotAutoName(array $ctx,array $ref): string {
 $relative=btrdPathTokenDecode($ref['path_token']??'');$base=$relative!==''?$relative:'root';$clean=preg_replace('/[^\p{L}\p{N}._-]+/u','-',$base);if($clean===null)$clean=preg_replace('/[^A-Za-z0-9._-]+/','-',$base);$clean=trim(preg_replace('/-+/','-',$clean),'-._');if($clean==='')$clean='snapshot';
 $naming=function_exists('btrdSnapshotPreferences')?btrdSnapshotPreferences($ctx):BTRD_SNAP_DEFAULTS;if(!isset($naming['snap_prefix'],$naming['snap_pattern']))$naming=BTRD_SNAP_DEFAULTS;
 $now=($ctx['clock'])();$stamp=gmdate($naming['snap_pattern'],$now);if($stamp===''||!function_exists('btrdSnapshotNamingCheck')||!btrdSnapshotNamingCheck($naming['snap_prefix'],$naming['snap_pattern'],$now)['valid']){$naming=BTRD_SNAP_DEFAULTS;$stamp=gmdate($naming['snap_pattern'],$now);}
 $id=preg_replace('/[^0-9]/','',(string)($ref['subvol_id']??''));if($id==='')$id='0';
 try{$short=bin2hex(random_bytes(2));}catch(Throwable){$short=substr(hash('sha256',$base."\0".$id."\0".$stamp.microtime(true)),0,4);}
 $suffix='-'.$naming['snap_prefix'].$stamp.'-'.$id.'-'.$short;$limit=255-1-strlen($suffix)-24;if($limit<1)$limit=1;
 $chars=preg_split('//u',$clean,-1,PREG_SPLIT_NO_EMPTY);if($chars===false)$chars=str_split($clean);$kept='';foreach($chars as$char){if(strlen($kept)+strlen($char)>$limit)break;$kept.=$char;}$kept=rtrim($kept,'-._');if($kept==='')$kept='snapshot';return btrdObjectName($kept.$suffix);
}
function btrdPrivateNamespace(array $ctx,array $filesystem,string $kind,string $id,string $folder=''): array {
 $root=$filesystem['root'];$root['alias']='source/0';$response=btrdExecConfined($ctx,'mkdir-private',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','kind'=>$kind,'id'=>$id]+($folder===''?[]:['folder_token'=>btrdPathTokenEncode($folder)])]);$identity=$response['data']['identity'];
 $absolute=base64_decode(strtr($identity['path_token'],'-_','+/'),true);$prefix=rtrim($filesystem['mountpoint'],'/').'/';if($absolute===false||!str_starts_with($absolute,$prefix)||$identity['fsid']!==$filesystem['fsid']||empty($identity['ino']))btrdFail('NATIVE_PROTOCOL','Invalid private namespace proof');
 $dest=['alias'=>$response['data']['alias'],'path_token'=>$identity['path_token'],'fsid'=>$identity['fsid'],'subvol_id'=>(string)$identity['subvol_id'],'mount_id'=>(string)$identity['mount_id'],'ino'=>(string)$identity['ino']];if(!empty($identity['uuid']))$dest['uuid']=$identity['uuid'];return['root'=>$dest,'relative'=>substr($absolute,strlen($prefix))];
}
/** What is wrong with a snapshot folder below the pool root, or null. */
function btrdSnapshotFolderError(string $folder): ?string {
 $help='Enter a folder below the pool root, for example .snapshots: one to three names separated by /.';
 if($folder===''||strlen($folder)>128||preg_match('//u',$folder)!==1||preg_match('/[\x00-\x1f\x7f\\\\]/',$folder))return$help;$parts=explode('/',$folder);if(count($parts)>3)return$help;
 foreach($parts as$part){if(in_array($part,['','.','..'],true))return$help;if($part==='.btrfs-director'||str_starts_with($part,'.btrd-')||str_starts_with($part,'btrd_'))return'The names .btrfs-director, .btrd-* and btrd_* are reserved. Choose another folder.';}
 return null;
}
/** The folder of one source below the snapshot folder: / becomes a dot and a real dot is %2E, so a.b and a/b stay apart. */
function btrdSnapshotSourceFolder(string $path): string {
 if($path==='')return'%root';$unsafe=preg_match('//u',$path)===1?'/[%.\x00-\x1f\x7f]/':'/[%.\x00-\x1f\x7f-\xff]/';
 $name=strtr((string)preg_replace_callback($unsafe,static fn($found)=>sprintf('%%%02X',ord($found[0])),$path),'/','.');
 if(strlen($name)<=200)return$name;$cut=substr($name,0,180);while($cut!==''&&preg_match('//u',$cut)!==1)$cut=substr($cut,0,-1);return$cut.'%~'.substr(hash('sha256',$path),0,16);
}
/** The own snapshot folder chosen in Settings, or '' for the hidden folder of the plugin. */
function btrdSnapshotFolder(array $ctx): string {
 $folder=btrdStateReadOptional($ctx,'preferences','folder')['snapshot_folder']??'';if($folder==='')return'';
 if(!is_string($folder)||btrdSnapshotFolderError($folder)!==null)btrdFail('SNAPSHOT_FOLDER_UNUSABLE','The saved snapshot folder is not valid. Choose it again in Settings.');return$folder;
}
/**
 * Why this pool cannot hold the folder. The only subvolume that may be on the way to it is one named .snapshots.
 * $source is the folder of one source below it, where only a link or a file is in the way. Without $disk the saved
 * list of subvolumes alone is asked, so that no disk is woken.
 */
function btrdSnapshotPlaceError(array $filesystem,string $folder,string $advice='Choose another folder in Settings.',string $source='',bool $disk=true): ?string {
 $at=[];foreach($filesystem['subvolumes']??[]as$row)$at[btrdPathTokenDecode($row['ref']['path_token'])]=true;
 $mount=rtrim((string)($filesystem['mountpoint']??''),'/');clearstatcache();$path='';
 $parts=explode('/',$folder);
 foreach(array_merge($parts,$source===''?[]:[$source])as$index=>$part){$path.=($path===''?'':'/').$part;
  if($index<count($parts)&&isset($at[$path])&&$part!=='.snapshots')return'The snapshot folder '.$folder.' uses the subvolume '.btrdShownPath($path).' of '.($mount===''?'this pool':$mount).'. Of the subvolumes, only one named .snapshots may hold snapshots. '.$advice;
  $stat=!$disk||$mount===''?false:@lstat($mount.'/'.$path);if($stat!==false&&($stat['mode']&0170000)!==0040000)return'The snapshot folder '.$folder.' holds a link or a file at '.$mount.'/'.$path.', where a folder is needed. Remove what lies there, or '.lcfirst($advice);
 }
 return null;
}
function btrdSnapshotPlace(array $filesystem,string $folder,string $advice='Choose another folder in Settings.',string $source=''): void {
 if(($problem=btrdSnapshotFolderError($folder)??btrdSnapshotPlaceError($filesystem,$folder,$advice,$source))!==null)btrdFail('SNAPSHOT_FOLDER_UNUSABLE',$problem);
}
/** Where a definition with an own folder keeps its snapshots: <folder>/<source>/btrd_<id>, a subvolume that only this job writes. */
function btrdSnapshotJobPath(array $definition): string {
 $folder=$definition['snapshot_folder']??'';if($folder==='')return'.btrfs-director/snapshots/'.$definition['id'];return$folder.'/btrd_'.$definition['id'];
}
/** The snapshot folder of a definition; $read only looks for it. */
function btrdSnapshotNamespace(array $ctx,array $filesystem,array $definition,bool $read=false): array {
 $folder=$definition['snapshot_folder']??'';$id=$definition['id'];
 if($folder==='')return$read?btrdPrivateNamespaceRead($ctx,$filesystem,'snapshots',$id):btrdPrivateNamespace($ctx,$filesystem,'snapshots',$id);
 btrdSnapshotPlace($filesystem,dirname($folder),'Choose another folder in Settings, then edit and save the job.',substr((string)strrchr($folder,'/'),1));
 return$read?btrdPrivateNamespaceRead($ctx,$filesystem,'snapshots',$id,btrdSnapshotJobPath($definition)):btrdPrivateNamespace($ctx,$filesystem,'snapshots',$id,$folder);
}
function btrdPrivateNamespaceRead(array $ctx,array $filesystem,string $kind,string $id,?string $at=null): array {
 if(!in_array($kind,['snapshots','receives'],true)||preg_match('/^[A-Za-z0-9_-]{1,64}$/D',$id)!==1)btrdFail('INVALID_SCOPE','Invalid private namespace');if(($filesystem['complete']??false)!==true)btrdFail('INVENTORY_INCOMPLETE','Private namespace requires complete inventory');
 $relative=$at??'.btrfs-director/'.$kind.'/'.$id;$matches=[];foreach($filesystem['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$relative)$matches[]=$row;if(!$matches)btrdFail('RETENTION_NAMESPACE_MISSING','No existing private retention namespace');if(count($matches)!==1)btrdFail('IDENTITY_AMBIGUOUS','Private namespace identity is ambiguous');
 $ref=btrdObjectRef($matches[0]['ref']);if($ref['fsid']!==$filesystem['fsid'])btrdFail('IDENTITY_CHANGED','Private namespace filesystem changed');$root=btrdObjectRoot(['filesystem'=>$filesystem,'ref'=>$ref],($kind==='snapshots'?'snapshots/':'targets/').$id);
 $identity=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>$root['alias']]])['data']['identity'];foreach(['fsid','uuid','subvol_id','ino']as$key)if((string)($identity[$key]??'')!==(string)$root[$key])btrdFail('IDENTITY_CHANGED','Private namespace identity changed');return['root'=>$root,'relative'=>$relative];
}
function btrdCreatedRef(array $ctx,array $filesystem,array $parentRoot,string $relative,array $identity): array {
 $ref=['fsid'=>$filesystem['fsid'],'uuid'=>btrdUuid($identity['uuid']??null),'subvol_id'=>(string)$identity['subvol_id'],'path_token'=>btrdPathTokenEncode($relative),'mount_identity'=>$filesystem['root_ref']['mount_identity']];btrdObjectRef($ref);
 $absolute=rtrim($filesystem['mountpoint'],'/').'/'.$relative;$root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode($absolute),'fsid'=>$ref['fsid'],'uuid'=>$ref['uuid'],'subvol_id'=>$ref['subvol_id'],'mount_id'=>$ref['mount_identity']['mount_id'],'ino'=>'256'];
 $readback=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$actual=$readback['data']['identity']??$readback['data'];if(isset($identity['ro'])&&($actual['ro']??null)!==$identity['ro'])btrdFail('READBACK_UNVERIFIED','Created read-only state did not match');foreach(['fsid','uuid','subvol_id']as$key)if((string)($actual[$key]??'')!==$ref[$key])btrdFail('READBACK_UNVERIFIED','Created object identity did not match');return$ref;
}
function btrdSubvolume(array $ctx,string $action,array $job): array {
 $job=btrdRunningOperation($ctx,$job,[$action]);
 // Checked again in the job: something may have started using the subvolume since the review.
 if(in_array($action,['delete','rename'],true)){$busy=btrdSubvolumeBusy($ctx,btrdCurrentRef($ctx,$job['payload']['ref']??$job['scope']['objects'][0]));if($busy['blockers'])return['ok'=>false,'code'=>'SUBVOLUME_IN_USE','effect'=>false,'evidence'=>['blockers'=>$busy['blockers']]];}
 return btrdSubvolumeApply($ctx,$action,$job,$job['payload']);
}
/** A helper refusal that left everything as it was ends as failed; any other error waits for recovery. */
function btrdRefusedUnchanged(BTRDException $error,array $codes): array {
 if(!in_array($error->errorCode,$codes,true))throw$error;return['ok'=>false,'code'=>$error->errorCode,'effect'=>false,'message'=>$error->getMessage()];
}
function btrdDefaultSubvolumeGuard(array $current,array $ref,string $verb): void {
 if(($ref['subvol_id']??null)==='5')return;
 $default=btrdDefaultSubvolumeId(is_array($current['filesystem']??null)?$current['filesystem']:[]);
 if($default===$ref['subvol_id'])btrdFail('DEFAULT_SUBVOLUME_FORBIDDEN','The filesystem default subvolume cannot be '.$verb);
}
/** A rename would take the job folders inside a subvolume away from their definitions. */
function btrdJobFolderGuard(array $ctx,array $filesystem,array $ref): void {
 foreach(btrdNestedSubvolumes($filesystem,$ref)as$row)if(preg_match('~(?:^|/)btrd_([0-9a-f]{32})$~D',btrdPathTokenDecode($row['ref']['path_token']),$found)&&($definition=btrdStateReadOptional($ctx,'definitions',$found[1]))!==null)btrdFail('OBJECT_REFERENCED','This subvolume holds the snapshots of the job '.$definition['name'].', so it cannot be renamed. Delete that job first.');
}
/** What a subvolume holds, deepest first, as one complete native listing names it: Btrfs deletes no subvolume that still holds one. */
function btrdNestedSubvolumes(array $filesystem,array $ref): array {
 $path=btrdPathTokenDecode($ref['path_token']??'');if($path==='')return[];$rows=[];
 foreach($filesystem['subvolumes']as$row){$inner=btrdPathTokenDecode($row['ref']['path_token']);if(str_starts_with($inner,$path.'/'))$rows[]=[substr_count($inner,'/'),$inner,$row];}
 usort($rows,static fn($a,$b)=>($b[0]<=>$a[0])?:strcmp($a[1],$b[1]));return array_column($rows,2);
}
/** Every folder and subvolume path of a filesystem below which another subvolume lies. */
function btrdHoldingPaths(array $filesystem): array {
 $held=[];foreach($filesystem['subvolumes']as$row)for($path=dirname(btrdPathTokenDecode($row['ref']['path_token']));$path!=='.'&&!isset($held[$path]);$path=dirname($path))$held[$path]=true;return$held;
}
/** A name for a message that is also stored: a Linux name need not be UTF-8. */
function btrdShownPath(string $path): string {return preg_match('//u',$path)===1?$path:addcslashes($path,"\x80..\xff");}
function btrdShownRefs(array $refs): string {
 $names=array_map(static fn($ref)=>btrdShownPath(btrdPathTokenDecode($ref['path_token'])),array_slice($refs,0,10));return implode(', ',$names).(count($refs)>10?' and '.(count($refs)-10).' more':'');
}
/** Every guard of a single delete for each of these subvolumes. One blocked item refuses all of them, before anything is removed. */
function btrdDeleteTreeCheck(array $ctx,array $filesystem,array $refs,array $request,bool $preview): array {
 $resolve=btrdRefResolver($ctx,['complete'=>true,'filesystems'=>[$filesystem]]);$readOnly=[];foreach($filesystem['subvolumes']as$row)$readOnly[btrdPathTokenDecode($row['ref']['path_token'])]=($row['ro']??false)===true;
 $names=[];$results=[];$roots=[];
 foreach($refs as$index=>$ref){$path=btrdPathTokenDecode($ref['path_token']);$names[$index]=btrdShownPath($path);
  try{$current=$resolve($ref);btrdDefaultSubvolumeGuard($current,$ref,'deleted');
   // Btrfs removes nothing out of a read-only subvolume: met only during the delete, it would stop it half way.
   for($parent=dirname($path);$parent!=='.';$parent=dirname($parent))if(isset($readOnly[$parent])){if($readOnly[$parent])btrdFail('PARENT_READONLY','Lies in a read-only subvolume');break;}
   $roots[$index]=btrdObjectRoot($current);
  }catch(BTRDException$error){$results[$index]=btrdOutcome(false,$error->errorCode);}
 }
 foreach(btrdDeleteGuardMany($ctx,$refs,$request,$preview)as$index=>$guard)$results[$index]??=$guard;
 ksort($results);btrdDeleteBatchRefuse($results,$names,'subvolumes');return$roots;
}
/** The helper names every errno alike: a refusal changed nothing only when the subvolume reads back as itself. */
function btrdDeleteKept(array $ctx,array $root): bool {
 try{$identity=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>$root['alias']]])['data']['identity']??[];}catch(BTRDException){return false;}
 foreach(['fsid','uuid','subvol_id']as$key)if((string)($identity[$key]??'')!==(string)$root[$key])return false;return true;
}
/** One helper call by subvolume ID each, in the given order, marked after each. Null when all are gone, otherwise what happened. */
function btrdDeleteEach(array $ctx,array $job,array $refs,array $roots,?string $stage): ?array {
 $deleted=[];foreach($refs as$index=>$ref){
  try{btrdExecConfined($ctx,'delete',['expected_scope'=>['roots'=>[$roots[$index]]],'payload'=>['alias'=>'source/0']]);}
  catch(BTRDException$error){
   $kept=$error->errorCode==='IDENTITY_CHANGED'||($error->errorCode==='NATIVE_FAILED'&&btrdDeleteKept($ctx,$roots[$index]));
   if(!$deleted){if(!$kept)throw$error;return['ok'=>false,'code'=>$error->errorCode,'effect'=>false,'message'=>'Nothing was deleted. '.btrdShownRefs([$ref]).': '.$error->getMessage()];}
   $left=array_slice($refs,$kept?$index:$index+1);
   return['ok'=>false,'code'=>$error->errorCode,'message'=>'Deleted '.count($deleted).' of '.count($refs).': '.btrdShownRefs($deleted).'.'.($kept?'':' Not known whether deleted: '.btrdShownRefs([$ref]).'.').($left?' Still there: '.btrdShownRefs($left).'.':'').' '.btrdShownRefs([$ref]).': '.$error->getMessage(),'evidence'=>['verified'=>false,'objects'=>[],'deleted'=>$deleted]];
  }
  $deleted[]=$ref;if($stage!==null)btrdJobCheckpoint($ctx,$job['id'],$stage,['verified'=>true,'objects'=>[],'deleted'=>$ref,'index'=>$index],[],min(99,intdiv(count($deleted)*100,count($refs))));
 }
 return null;
}
/** Reads back the filesystems of what was deleted, and only those. One that was not read proves nothing. */
function btrdDeletedReadback(array $ctx,array $refs): void {
 $after=btrdInventoryOf($ctx,$refs);if(!$after['complete'])btrdFail('READBACK_UNVERIFIED','Deletion inventory could not be verified');
 $read=[];$remaining=[];foreach($after['filesystems']as$fs){$read[$fs['fsid']]=true;foreach($fs['subvolumes']as$item)$remaining[$item['ref']['fsid'].':'.$item['ref']['uuid']]=true;}
 foreach($refs as$ref){if(!isset($read[$ref['fsid']]))btrdFail('READBACK_UNVERIFIED','The filesystem of a deleted subvolume could not be read back');if(isset($remaining[$ref['fsid'].':'.$ref['uuid']]))btrdFail('READBACK_UNVERIFIED','Deleted UUID is still present');}
}
function btrdDeleteSubvolume(array $ctx,array $job,array $current,array $payload): array {
 $ref=$current['ref'];$nested=btrdNestedSubvolumes($current['filesystem'],$ref);$refs=array_column($nested,'ref');$refs[]=$ref;
 // The list is read again: anything other than what the review signed changes nothing.
 $signed=array_map('btrdCanonical',$job['scope']['objects']);$found=array_map('btrdCanonical',$refs);sort($signed,SORT_STRING);sort($found,SORT_STRING);
 if($signed!==$found||($nested&&($payload['recursive']??false)!==true))return['ok'=>false,'code'=>'REVIEW_SCOPE_CHANGED','effect'=>false,'message'=>'Nothing was deleted. The subvolumes inside this one changed after the review. Review the delete again.'];
 $request=['mode'=>'manual','job_id'=>$job['id'],'explicit_foreign'=>($payload['explicit_foreign']??false)===true];
 if($nested)$roots=btrdDeleteTreeCheck($ctx,$current['filesystem'],$refs,$request,false);
 else{$guard=btrdDeleteGuard($ctx,$ref,$request);if(!$guard['ok'])btrdFail($guard['code'],'Deletion is blocked by protection or references');$roots=[btrdObjectRoot($current)];}
 $stopped=btrdDeleteEach($ctx,$job,$refs,$roots,$nested?'subvolume-deleted':null);if($stopped!==null)return$stopped;
 btrdDeletedReadback($ctx,$refs);
 return btrdOutcome(true,'DELETED',['verified'=>true,'objects'=>[],'deleted'=>$ref]+($nested?['count'=>count($refs)]:[]));
}
function btrdSubvolumeApply(array $ctx,string $action,array $job,array $payload): array {
 $ref=$payload['ref']??$job['scope']['objects'][0];$selected=false;foreach($job['scope']['objects']as$allowed)if(btrdIdentityMatches($ref,$allowed))$selected=true;if(!$selected)btrdFail('REVIEW_SCOPE_CHANGED','Object is outside the reviewed group');$current=btrdCurrentRef($ctx,$ref);if(in_array($action,['delete','rename'],true))btrdDefaultSubvolumeGuard($current,$ref,$action==='delete'?'deleted':'renamed');$filesystem=$current['filesystem'];$readOnly=(($current['object']['ro']??null)===true)||(($current['ref']['kind']??null)==='filesystem'&&($filesystem['ro']??false)===true);if($readOnly&&in_array($action,['snapshot','create'],true))btrdFail('READONLY_SOURCE', 'Read-only snapshots cannot be snapshotted or hold new subvolumes. Select the original subvolume instead.');
 if(($ref['kind']??null)==='filesystem'&&$action!=='create')btrdFail('FILESYSTEM_SCOPE_FORBIDDEN','Choose a specific subvolume');
 if($action==='protect'||$action==='unprotect'){$state=btrdProtectionSet($ctx,$ref,$action==='protect');return btrdOutcome(true,'PROTECTION_UPDATED',['verified'=>($state['protected']===($action==='protect')),'objects'=>[$ref],'protection_kind'=>'application-ledger']);}
 if($action==='rename')return btrdRenameObject($ctx,$current,$job,btrdObjectName($payload['name']??''));
 if($action==='delete')return btrdDeleteSubvolume($ctx,$job,$current,$payload);
 if(!in_array($action,['create','snapshot','clone'],true))btrdFail('ACTION_FORBIDDEN','Unknown object operation');$name=btrdObjectName($payload['name']??'');$source=btrdObjectRoot($current);$roots=[$source];
 if($action==='create'){$native='subvolume-create';$parent=$source;$relative=trim(btrdPathTokenDecode($ref['path_token']??'').'/'.$name,'/');$request=['alias'=>'source/0','name'=>$name];}
 else{if($action==='clone'&&($current['object']['ro']??false)!==true)btrdFail('SNAPSHOT_READONLY_REQUIRED','Clone a read-only snapshot');try{$own=$action==='snapshot'?btrdSnapshotFolder($ctx):'';if($own!=='')btrdSnapshotPlace($filesystem,$own,'Choose another folder in Settings.',btrdSnapshotSourceFolder(btrdPathTokenDecode($ref['path_token']??'')));}catch(BTRDException$error){return btrdRefusedUnchanged($error,['SNAPSHOT_FOLDER_UNUSABLE']);}if($own!==''){$own.='/'.btrdSnapshotSourceFolder(btrdPathTokenDecode($ref['path_token']??''));$parent=$filesystem['root'];$relative=$own.'/'.$name;$native='subvolume-snapshot';$request=['alias'=>'source/0','name'=>$name,'writable'=>false,'folder_token'=>btrdPathTokenEncode($own)];}
 else{$private=btrdPrivateNamespace($ctx,$filesystem,$action==='clone'?'receives':'snapshots','manual');$parent=$private['root'];$roots[]=$parent;$relative=$private['relative'].'/'.$name;$native='subvolume-snapshot';$request=['alias'=>'source/0','destination_alias'=>$parent['alias'],'name'=>$name,'writable'=>$action==='clone'];}}
 $filesystemRoot=$filesystem['root'];$filesystemRoot['alias']='targets/create-fs';
 if(isset($request['folder_token'])){$roots[]=$filesystemRoot;$request['filesystem_alias']=$filesystemRoot['alias'];}
 else{$staging=btrdPrivateNamespace($ctx,$filesystem,'snapshots','staging');$roots[]=$staging['root'];$request['staging_alias']=$staging['root']['alias'];$roots[]=$filesystemRoot;$request['filesystem_alias']=$filesystemRoot['alias'];$destinationRelative=dirname($relative);if($destinationRelative==='.')$destinationRelative='';$request['destination_token']=btrdPathTokenEncode($destinationRelative);$request['staging_token']=btrdPathTokenEncode($staging['relative']);}
 $stateRoot=btrdJobNativeStateRoot($ctx);$roots[]=$stateRoot;$request['job_state_alias']=$stateRoot['alias'];$request['job_id']=$job['id'];$request['stage_id']='j'.substr(hash('sha256',$job['id'].':'.$action.':'.btrdCanonical($ref).':'.$name),0,40);btrdJobCheckpoint($ctx,$job['id'],'creation-intent',['verified'=>false,'stage_id'=>$request['stage_id'],'name'=>$name]);
 try{$response=btrdExecConfined($ctx,$native,['expected_scope'=>['roots'=>$roots],'payload'=>$request]);}catch(BTRDException$error){
  // The staged create looks at the name before it makes anything: a taken name ends the job with nothing to recover.
  if($error->errorCode==='NAME_TAKEN'){if($action!=='create')btrdFail('NAME_OCCUPIED',$error->getMessage());return['ok'=>false,'code'=>'NAME_OCCUPIED','effect'=>false,'message'=>'Nothing was created: a file or folder named "'.$name.'" is already there. Choose another name.'];}
  if(!isset($request['folder_token']))throw$error;return btrdRefusedUnchanged($error,['SNAPSHOT_FOLDER_UNUSABLE','NAME_OCCUPIED']);}$data=$response['data'];$identity=$data['identity']??[];$recovery=$data['retained']??[];btrdJobCheckpoint($ctx,$job['id'],'creation-native-returned',['verified'=>false,'identity'=>$identity],[['reason'=>'native-create-stage','native'=>$recovery]]);try{$created=btrdCreatedRef($ctx,$filesystem,$parent,$relative,$identity);}catch(BTRDException$error){btrdFail($error->errorCode,$error->getMessage(),$error->details+['recovery'=>$recovery]);}$kind=$action==='create'?'subvolume':($action==='clone'?'clone':'snapshot');
 btrdJobCheckpoint($ctx,$job['id'],$kind.'-created',['verified'=>true,'objects'=>[$created]]);$evidence=['job_id'=>$job['id'],'ref'=>$created,'kind'=>$kind];if(($ref['kind']??null)!=='filesystem')$evidence['source']=$ref;btrdOwnershipRecord($ctx,$evidence);
 return btrdOutcome(true,'CREATED',['verified'=>true,'objects'=>[$created],'readback'=>$identity]);
}
function btrdDeleteSnapshots(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['delete-snapshots']);$explicit=($job['payload']['explicit_foreign']??false)===true;$refs=$job['scope']['objects'];
 // Every identity and guard is checked against one inventory before the first removal.
 $resolve=btrdRefResolver($ctx,btrdInventoryOf($ctx,$refs));$targets=[];$holding=[];foreach($refs as$index=>$ref){$current=$resolve($ref);btrdDefaultSubvolumeGuard($current,$ref,'deleted');if(($current['object']['ro']??false)!==true)btrdFail('IDENTITY_CHANGED','Selected snapshot is no longer read-only');$targets[$index]=btrdObjectRoot($current);
  if(isset(($holding[$ref['fsid']]??=btrdHoldingPaths($current['filesystem']))[btrdPathTokenDecode($ref['path_token'])]))return['ok'=>false,'code'=>'NESTED_SUBVOLUMES','effect'=>false,'message'=>'Nothing was deleted. '.btrdShownRefs([$ref]).' holds other subvolumes; delete it on its own.'];}
 foreach(btrdDeleteGuardMany($ctx,$refs,['mode'=>'manual','job_id'=>$job['id'],'explicit_foreign'=>$explicit])as$guard)if(!$guard['ok'])return btrdOutcome(false,$guard['code'],['verified'=>false,'objects'=>[],'deleted'=>[]])+['effect'=>false];
 $stopped=btrdDeleteEach($ctx,$job,$refs,$targets,'snapshot-deleted');if($stopped!==null)return$stopped;
 $deleted=$refs;
 btrdDeletedReadback($ctx,$deleted);
 return btrdOutcome(true,'SNAPSHOTS_DELETED',['verified'=>true,'objects'=>[],'deleted'=>$deleted,'count'=>count($deleted)]);
}
function btrdSnapshotGroup(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['snapshot']);$children=[];$objects=[];$refused=[];foreach($job['scope']['objects']as$ref){$child=$job;$child['payload']['ref']=$ref;$base=(string)($job['payload']['name']??'snapshot');$tail='-'.$ref['subvol_id'];$name=$base.$tail;if(strlen($name)>255){$cut=substr($base,0,max(1,255-strlen($tail)));while($cut!==''&&!preg_match('//u',$cut))$cut=substr($cut,0,-1);$cut=rtrim($cut,'-._');if($cut==='')$cut='snapshot';$name=$cut.$tail;}$child['payload']['name']=btrdObjectName($name);try{$result=btrdSubvolumeApply($ctx,'snapshot',$job,$child['payload']);$verified=$result['ok']&&($result['evidence']['verified']??false);$objects=array_merge($objects,$result['evidence']['objects']??[]);if(!$result['ok']&&($result['effect']??null)===false)$refused[]=btrdShownPath(btrdPathTokenDecode($ref['path_token'])).': '.($result['message']??$result['code']);$children[]=['ref'=>$ref,'verified'=>$verified,'time'=>($ctx['clock'])()]+(isset($result['code'])&&!$result['ok']?['code'=>$result['code']]:[]);}catch(Throwable$e){$children[]=['ref'=>$ref,'verified'=>false,'code'=>$e->errorCode??'SNAPSHOT_FAILED'];}}
 $missing=count(array_keys(array_column($children,'verified'),false,true));$group=['ok'=>true,'code'=>'SNAPSHOT_GROUP','evidence'=>['verified'=>$missing===0,'objects'=>$objects],'children'=>$children];
 // Every part that is missing was refused before the disk was changed: the run failed, there is nothing to recover.
 if($refused&&count($refused)===$missing)$group=array_replace($group,['ok'=>false,'effect'=>false,'message'=>'Taken '.(count($children)-$missing).' of '.count($children).'. Not taken: '.implode('; ',array_slice($refused,0,10)).($missing>10?'; and '.($missing-10).' more':'')]);
 return$group;
}

function btrdRenameObject(array $ctx,array $current,array $job,string $name): array {
 $ref=$current['ref'];if(($ref['kind']??null)==='filesystem'||$ref['subvol_id']==='5')btrdFail('TOP_LEVEL_FORBIDDEN','Choose an exact subvolume');btrdDefaultSubvolumeGuard($current,$ref,'renamed');btrdJobFolderGuard($ctx,$current['filesystem'],$ref);
 foreach(btrdReferences($ctx,$ref)['references']as$reference)if(($reference['kind']??null)!=='active-job'||($reference['job_id']??null)!==$job['id'])btrdFail('OBJECT_REFERENCED','Renaming would invalidate an active or retained reference');foreach(btrdStateList($ctx,'definitions')as$d)if(($d['enabled']??false)&&btrdSameObject($d['source'],$ref))btrdFail('DEFINITION_ENABLED','Disable dependent definitions before changing their source path');
 $relative=btrdPathTokenDecode($ref['path_token']);if($relative==='')btrdFail('MOUNT_ROOT_FORBIDDEN','A mounted root cannot be renamed');$parentRelative=dirname($relative);if($parentRelative==='.')$parentRelative='';$parentPath=rtrim($current['filesystem']['mountpoint'],'/').($parentRelative===''?'':'/'.$parentRelative);$parent=['alias'=>'targets/rename','path_token'=>btrdPathTokenEncode($parentPath),'fsid'=>$ref['fsid']];$identity=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$parent]],'payload'=>['alias'=>'targets/rename']])['data']['identity'];$parent=array_replace($parent,array_intersect_key($identity,array_flip(['uuid','subvol_id','mount_id','ino'])));
 try{$response=btrdExecConfined($ctx,'rename',['expected_scope'=>['roots'=>[btrdObjectRoot($current),$parent]],'payload'=>['alias'=>'source/0','parent_alias'=>'targets/rename','old_name_token'=>btrdPathTokenEncode(basename($relative)),'name'=>$name]]);}catch(BTRDException$error){return btrdRefusedUnchanged($error,['IDENTITY_CHANGED','NAME_OCCUPIED']);}if(($response['data']['verified']??false)!==true)btrdFail('READBACK_UNVERIFIED','Rename did not provide independent identity readback');$newRelative=($parentRelative===''?'':$parentRelative.'/').$name;$renamed=btrdCreatedRef($ctx,$current['filesystem'],$parent,$newRelative,$response['data']['identity']);if(!btrdSameObject($renamed,$ref))btrdFail('READBACK_UNVERIFIED','Rename changed object identity');$owner=btrdStateReadOptional($ctx,'ownership',btrdObjectKey($ref));if($owner!==null){$owner['ref']=$renamed;$owner['last_path_change_job']=$job['id'];btrdStateCas($ctx,'ownership',$owner['id'],$owner['revision'],$owner);}return btrdOutcome(true,'RENAMED',['verified'=>true,'objects'=>[$renamed],'uuid_preserved'=>true,'automation_rebind_required'=>true]);
}

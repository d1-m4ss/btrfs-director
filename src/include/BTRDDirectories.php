<?php
declare(strict_types=1);
/** Actions on ordinary directories, with the steps and refusals of ZFS Director. API: docs/API-directories.md */
const BTRD_DIRECTORY_ACTIONS=BTRD_DIRECTORY_SCOPE;
const BTRD_DIRECTORY_FIELDS=['action','ref','path_token','destination_token','recursive','offline_confirmed','job_id'];
const BTRD_MUTATION_NAME='~^\.btrd-mutation-[a-f0-9]{48}$~D';
const BTRD_RESTORE_NAME='~^\.btrd-restore-(j[a-f0-9]{40})$~D';

/** The private folder of a job's transaction; the native helper derives the same name. */
function btrdMutationName(string $jobId): string {return'.btrd-mutation-'.substr(hash('sha256',$jobId),0,48);}
function btrdDirectoryReserved(string $relative): bool {
 foreach(explode('/',$relative)as$part)if($part==='.btrfs-director'||str_starts_with($part,'.btrd-'))return true;return false;
}
/** A folder is busy when something is inside it; a user elsewhere in the subvolume does not count. */
function btrdDirectoryBusyCheck(array $ctx,array $current,string $relative): void {
 $blockers=btrdSubvolumeBusy($ctx,$current,$relative)['blockers'];if($blockers)btrdFail('DIRECTORY_IN_USE','In use: '.implode(', ',array_map(static fn($b)=>$b['kind'].' '.$b['name'],array_slice($blockers,0,10))),['path'=>$relative,'blockers'=>$blockers]);
}
/** Mount points inside, or at, the directory, under every path the filesystem is mounted at. */
function btrdDirectoryMounts(array $filesystem,string $relative): array {
 $text=@file_get_contents('/proc/self/mountinfo');if($text===false)btrdFail('INVENTORY_INCOMPLETE','Native mount inventory is unavailable');
 $inside=[];$exact=false;foreach(explode("\n",trim($text))as$line){$left=explode(' ',$line);if(count($left)<6)continue;$point=preg_replace_callback('/\\\\([0-7]{3})/',static fn($m)=>chr(octdec($m[1])),$left[4]);
  foreach($filesystem['aliases']as$alias){$path=rtrim($alias,'/').'/'.$relative;if($point===$path)$exact=true;elseif(str_starts_with($point,$path.'/'))$inside[$point]=true;}}
 return[$exact,array_keys($inside)];
}
function btrdDirectoryOverlap(string $a,string $b): bool {return$a===$b||str_starts_with($a,$b.'/')||str_starts_with($b,$a.'/');}
/** A queued, running or interrupted directory job on this folder, a parent or a child blocks a new one. */
function btrdDirectoryPending(array $ctx,string $fsid,array $paths,string $exclude): void {
 foreach(btrdStateList($ctx,'jobs')as$job){
  if(!in_array($job['type']??null,BTRD_DIRECTORY_ACTIONS,true)||!in_array($job['state']??null,['queued','running','recovery_required'],true))continue;
  if($exclude!==''&&($job['id']===$exclude||($job['payload']['job_id']??null)===$exclude))continue;
  $ref=$job['scope']['objects'][0]??[];if(($ref['fsid']??null)!==$fsid)continue;
  $base=isset($ref['kind'])?'':btrdPathTokenDecode($ref['path_token']??'');
  foreach(['path_token','destination_token']as$key){if(!is_string($job['payload'][$key]??null))continue;$other=ltrim($base.'/'.btrdPathTokenDecode($job['payload'][$key]),'/');
   foreach($paths as$path)if(btrdDirectoryOverlap($path,$other)){
    if($job['state']==='recovery_required'&&in_array($job['type'],['convertdirectory','resumeconversion'],true))btrdFail('CONVERSION_UNFINISHED','A conversion of '.$other.' is unfinished (job '.$job['id'].'). Resume or cancel it first.');
    btrdFail('DIRECTORY_JOB_PENDING','An earlier request for '.$other.' is still '.$job['state'].' (job '.$job['id'].').');}}
 }
}
/**
 * Every check of a directory action that needs no change: the same list runs at preview and again in the
 * worker. $job_id names the job whose own records do not block it.
 */
function btrdDirectoryPlan(array $ctx,string $action,array $request): array {
 if(!in_array($action,['move','delete','convert','cleanup'],true))btrdFail('INVALID_INPUT','Unknown directory action');
 btrdFields($request,['ref','path_token','destination_token','recursive','offline_confirmed','job_id'],['ref','path_token']);
 $path=btrdPathTokenDecode($request['path_token']);if($path==='')return btrdOutcome(false,'DIRECTORY_ROOT_FORBIDDEN');
 $ref=btrdScopeRef($request['ref']);$destination=null;$exclude=(string)($request['job_id']??'');
 $container=(bool)preg_match(BTRD_MUTATION_NAME,$path);$retained=$action==='delete'&&($container||preg_match(BTRD_RESTORE_NAME,$path));
 if($action==='cleanup'){if(!$container)btrdFail('CLEANUP_NOT_ELIGIBLE','Only a completed journal-only recovery folder can be cleaned');}
 elseif(!$retained&&btrdDirectoryReserved($path))btrdFail('SERVICE_DIRECTORY','Protected service directory: '.$path);
 if($action==='move'){
  if(!isset($request['destination_token']))btrdFail('INVALID_INPUT','Destination is required');$destination=btrdPathTokenDecode($request['destination_token']);
  if($destination===''||$destination===$path)btrdFail('DESTINATION_EXISTS','Choose a destination that does not exist');
  if(str_starts_with($destination,$path.'/'))btrdFail('DESTINATION_INSIDE_SOURCE','The destination is inside the selected directory');
  if(btrdDirectoryReserved($destination))btrdFail('SERVICE_DIRECTORY','Protected service directory: '.$destination);
 }
 if($action==='convert'&&($request['offline_confirmed']??false)!==true)btrdFail('OFFLINE_CONFIRMATION_REQUIRED','Stop all writers and explicitly confirm before conversion');

 $base=isset($ref['kind'])?'':btrdPathTokenDecode($ref['path_token']);$full=ltrim($base.'/'.$path,'/');
 if($retained&&preg_match(BTRD_RESTORE_NAME,$path,$m)){$owner=btrdStateReadOptional($ctx,'jobs',$m[1]);if(in_array($owner['state']??null,['queued','running','recovery_required'],true))btrdFail('RESTORE_UNFINISHED','The restore that owns these files is unfinished (job '.$m[1].')');}
 if($retained&&$container)foreach(btrdStateList($ctx,'jobs')as$job)if(in_array($job['state']??null,['queued','running','recovery_required'],true)&&in_array($job['type']??null,BTRD_DIRECTORY_ACTIONS,true)&&$job['id']!==$exclude&&btrdMutationName($job['id'])===$path)btrdFail('CONVERSION_UNFINISHED','These files belong to the unfinished job '.$job['id']);
 btrdDirectoryPending($ctx,$ref['fsid'],array_values(array_filter([$full,$destination===null?null:ltrim($base.'/'.$destination,'/')])),$exclude);

 $current=btrdCurrentRef($ctx,$ref);$filesystem=$current['filesystem'];
 if(($filesystem['ro']??true)===true||(!isset($ref['kind'])&&($current['object']['ro']??true)===true))btrdFail('READONLY_OBJECT','The subvolume is read-only');
 $mounted=rtrim($filesystem['mountpoint'],'/').'/'.$full;
 if(!$retained&&$action!=='cleanup'){
  $nested=[];foreach($filesystem['subvolumes']as$row){$inner=btrdPathTokenDecode($row['ref']['path_token']);if($inner===$full)btrdFail('DIRECTORY_IS_SUBVOLUME','This is a subvolume, not an ordinary directory');if(str_starts_with($inner,$full.'/'))$nested[]=$inner;}
  if($nested)btrdFail('NESTED_SUBVOLUME','Contains nested subvolumes: '.implode(', ',array_slice($nested,0,10)),['nested'=>$nested]);
  [$is,$inside]=btrdDirectoryMounts($filesystem,$full);if($is)btrdFail('NESTED_MOUNT','Something is mounted on '.$mounted);if($inside)btrdFail('NESTED_MOUNT','Contains mounts: '.implode(', ',array_slice($inside,0,10)),['mounts'=>$inside]);
 }
 $root=btrdObjectRoot($current);
 $plan=btrdExecConfined($ctx,'directory-plan',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','action'=>$retained?'retained':$action,'path_token'=>$request['path_token'],'destination_token'=>$request['destination_token']??null]
  // A preview inside a web request counts for a few seconds; the worker reads the whole tree before any change.
  +(($ctx['request_scoped']??false)===true?['budget'=>4]:[])])['data'];
 if($action==='delete'&&($request['recursive']??false)!==true&&($plan['empty']??false)!==true)btrdFail('DIRECTORY_NOT_EMPTY','Directory is not empty; recursive deletion is required');
 // After the native plan: only a folder that it found to be there, and not a link, is scanned.
 if(!$retained&&$action!=='cleanup')btrdDirectoryBusyCheck($ctx,$current,$path);
 return btrdOutcome(true,'DIRECTORY_PLANNED',['plan'=>$plan,'current'=>$current,'root'=>$root,'path'=>$full,'mounted'=>$mounted,'retained'=>(bool)$retained]);
}
function btrdDirectoryNative(array $ctx,string $operation,array $root,array $payload): array {
 return btrdExecConfined($ctx,'directory-'.$operation,['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']+$payload])['data'];
}
/** The object of an interrupted job as it is mounted now: the mount identity changes with every boot. */
function btrdDirectoryRelocate(array $ctx,array $old): array {
 $inventory=btrdInventoryOf($ctx,[$old]);$resolve=btrdRefResolver($ctx,$inventory);
 foreach($inventory['filesystems']as$fs){if($fs['fsid']!==$old['fsid'])continue;if(isset($old['kind'])){if($fs['root_ref']['subvol_id']===$old['subvol_id'])return$resolve($fs['root_ref']);continue;}foreach($fs['subvolumes']as$row)if(btrdRecoveryStableMatch($row['ref'],$old))return$resolve($row['ref']);}
 btrdFail('IDENTITY_CHANGED','The subvolume of this job is not mounted as it was');
}
/** Resume and Cancel read what is on disk; the job record alone never decides. */
function btrdDirectoryUnfinished(array $ctx,array $request,string $selfId): array {
 btrdFields($request,['action','job_id'],['action','job_id']);
 $old=is_string($request['job_id'])?btrdStateReadOptional($ctx,'jobs',$request['job_id']):null;
 if(($old['type']??null)!=='convertdirectory'||$old['state']!=='recovery_required')btrdFail('CONVERSION_NOT_UNFINISHED','Only an unfinished conversion can be resumed or cancelled');
 if(!btrdRecoveryProcessQuiet($ctx,$old))btrdFail('RECOVERY_PROCESS_ACTIVE','The owned worker is still active');
 foreach(btrdStateList($ctx,'jobs')as$job)if($job['id']!==$selfId&&($job['payload']['job_id']??null)===$old['id']&&in_array($job['state'],['queued','running'],true))btrdFail('DIRECTORY_JOB_PENDING','An earlier request for this conversion is still '.$job['state'].' (job '.$job['id'].').');
 $current=btrdDirectoryRelocate($ctx,$old['scope']['objects'][0]);$root=btrdObjectRoot($current);
 $state=btrdDirectoryNative($ctx,'state',$root,['path_token'=>$old['payload']['path_token'],'job_id'=>$old['id'],'expected'=>$old['payload']['directory']]);
 if(!in_array($state['state']??null,['original','swapped','published'],true))btrdFail('CONVERSION_STATE_UNKNOWN','The directory is neither the original nor the copy of this job; nothing is changed');
 return[$old,$current,$root,$state];
}
/** The policies and replications of a subvolume: a converted folder leaves the snapshots they take of it. */
function btrdDirectorySnapshotsNote(array $ctx,array $ref): array {
 $note=['policies'=>[],'replications'=>[]];
 foreach(btrdStateList($ctx,'definitions')as$definition)foreach(array_merge([$definition['source']??null],$definition['scope']['objects']??[])as$object){
  // The top level of a filesystem is selected without a UUID; its subvolume ID names it.
  $same=isset($ref['uuid'])?'uuid':'subvol_id';if(!is_array($object)||($object['fsid']??null)!==$ref['fsid']||($object[$same]??null)!==$ref[$same])continue;
  $note[($definition['kind']??'policy')==='replication'?'replications':'policies'][]=['id'=>$definition['id'],'name'=>(string)($definition['name']??$definition['id'])];break;
 }
 return$note;
}
/** Preview of a directory action: the request the review token binds, and what the page shows. */
function btrdDirectoryIntent(array $ctx,array $payload,string $selfId=''): array {
 btrdFields($payload,BTRD_DIRECTORY_FIELDS,['action']);$action=$payload['action'];
 if($action==='resumeconversion'||$action==='cancelconversion'){
  [$old,$current,$root,$state]=btrdDirectoryUnfinished($ctx,$payload,$selfId);
  if($action==='cancelconversion'&&$state['state']!=='original')btrdFail('CONVERSION_ALREADY_PUBLISHED','The copy is already in place; resume the conversion to finish it');
  if($action==='resumeconversion'&&$state['state']==='original'){$plan=btrdDirectoryPlan($ctx,'convert',['ref'=>$current['ref'],'path_token'=>$old['payload']['path_token'],'offline_confirmed'=>true,'job_id'=>$old['id']]);if(!$plan['ok'])btrdFail($plan['code'],'Directory action is not available here');}
  $request=$payload+['path_token'=>$old['payload']['path_token'],'directory'=>$old['payload']['directory'],'state'=>$state['state']];
  return['scope'=>['objects'=>[$current['ref']],'targets'=>[],'exclusions'=>[]],'definition_revision'=>0,'request'=>$request,'summary'=>['action'=>$action,'job_id'=>$old['id'],'path'=>btrdPathTokenDecode($old['payload']['path_token']),'state'=>$state['state']]];
 }
 $kind=['movedirectory'=>'move','deletedirectory'=>'delete','convertdirectory'=>'convert','cleanupmutation'=>'cleanup'][$action]??null;
 if($kind===null)btrdFail('ACTION_FORBIDDEN','Unknown mutation');btrdFields($payload,['action','ref','path_token','destination_token','recursive','offline_confirmed'],['action','ref','path_token']);
 if(!is_array($payload['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');
 $plan=btrdDirectoryPlan($ctx,$kind,array_diff_key($payload,['action'=>0])+($selfId===''?[]:['job_id'=>$selfId]));if(!$plan['ok'])btrdFail($plan['code'],'The root of a subvolume cannot be changed here');
 $found=$plan['evidence'];$native=$found['plan'];$request=$payload+['directory'=>$native['identity']];
 if($kind==='cleanup'){$request['journal_sha256']=$native['journal_sha256'];}
 $summary=['action'=>$action,'path'=>btrdPathTokenDecode($payload['path_token'])]+($kind==='move'?['destination'=>btrdPathTokenDecode($payload['destination_token'])]:[])+array_intersect_key($native,['complete'=>0,'entries'=>0,'bytes'=>0,'empty'=>0,'hardlinks_outside'=>0,'fifos'=>0,'sockets'=>0])+($found['retained']?['retained'=>true]:[])+($kind==='convert'?['snapshots_note'=>btrdDirectorySnapshotsNote($ctx,$found['current']['ref'])]:[]);
 return['scope'=>['objects'=>[$found['current']['ref']],'targets'=>[],'exclusions'=>[]],'definition_revision'=>0,'request'=>$request,'summary'=>$summary];
}
/** The original job and every failed Resume or Cancel of it end together; nothing on disk changes here. */
function btrdDirectoryClose(array $ctx,string $oldId,string $selfId,string $resolution): void {
 btrdJobTouched(true);
 foreach(btrdStateList($ctx,'jobs')as$job){
  if($job['id']===$selfId||($job['id']!==$oldId&&($job['payload']['job_id']??null)!==$oldId))continue;
  btrdJobMerge($ctx,$job['id'],static function(array $current)use($ctx,$resolution,$selfId): ?array{if($current['state']!=='recovery_required')return null;$current['state']='cancelled';$current['resolution']=$resolution;$current['stages'][]=['name'=>$resolution,'time'=>($ctx['clock'])(),'by'=>$selfId];return btrdReleaseAcknowledged($ctx,$current);});
 }
}
/** The journal is saved on the boot device before the folder that holds it goes. */
function btrdDirectoryDropJournal(array $ctx,array $root,string $jobId,string $path,string $sha256,string $journal): array {
 // Nothing is saved for a folder that was stopped after its journal had already gone.
 if($journal!=='')btrdStateWrite($ctx,'mutation-cleanup',$jobId,['schema'=>1,'path'=>$path,'journal_base64'=>$journal,'time'=>($ctx['clock'])()]);
 return btrdDirectoryNative($ctx,'cleanup',$root,['path_token'=>btrdPathTokenEncode($path),'job_id'=>$jobId,'expected_journal_sha256'=>$sha256]);
}
/** A completed job leaves no plugin folder on the disk: the same proof and steps as "Clean completed recovery". */
function btrdDirectoryTidy(array $ctx,array $root,string $jobId,string $owner): void {
 $path=btrdMutationName($owner);$plan=btrdDirectoryNative($ctx,'plan',$root,['action'=>'cleanup','path_token'=>btrdPathTokenEncode($path)]);
 btrdDirectoryDropJournal($ctx,$root,$jobId,$path,$plan['journal_sha256'],$plan['journal_base64']);
}
/** Copy to a new subvolume, look for users again, then swap it in. $jobId owns the private folder. */
function btrdDirectoryConvert(array $ctx,array $job,string $jobId,array $current,array $root,array $payload,string $state): array {
 $path=$payload['path_token'];$common=['path_token'=>$path,'job_id'=>$jobId,'expected'=>$payload['directory']];
 if($state==='original'){
  $copy=btrdDirectoryNative($ctx,'copy',$root,$common);if(($copy['verified']??false)!==true)btrdFail('READBACK_UNVERIFIED','The copy was not verified');
  btrdJobCheckpoint($ctx,$job['id'],'conversion-copy-verified',$copy,[],50);
  btrdDirectoryBusyCheck($ctx,$current,btrdPathTokenDecode($path));
 }
 $done=btrdDirectoryNative($ctx,'publish',$root,$common+['archive_stamp'=>date('Ymd-His',($ctx['clock'])())]);
 // A plain path: the job record redacts anything named like a token.
 if(($done['original_changed']??false)===true)$done['archived_path']=btrdPathTokenDecode($done['archived_token']);
 return$done+['retained_original'=>['reason'=>'conversion-original','path_token'=>$done['archived_token']??null]];
}
function btrdDirectory(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,BTRD_DIRECTORY_ACTIONS);$payload=$job['payload'];$action=$job['type'];
 // The checks already walk the whole folder; the transfer lock keeps everything but snapshots away meanwhile.
 if(in_array($action,BTRD_TRANSFER_JOBS,true))btrdTransferStart($ctx,$job['id']);
 // Everything is read again first; a refusal here has changed nothing.
 try{
  $fresh=btrdDirectoryIntent($ctx,array_intersect_key($payload,in_array($action,['resumeconversion','cancelconversion'],true)?['action'=>0,'job_id'=>0]:array_flip(BTRD_DIRECTORY_FIELDS)),$job['id']);
  if(btrdCanonical($fresh['request'])!==btrdCanonical($payload))btrdFail('REVIEW_SCOPE_CHANGED','The directory changed after the preview');
  if($action==='resumeconversion'||$action==='cancelconversion')[$old,$current,$root,$state]=btrdDirectoryUnfinished($ctx,['action'=>$action,'job_id'=>$payload['job_id']],$job['id']);
  else{$current=btrdCurrentRef($ctx,$payload['ref']);$root=btrdObjectRoot($current);}
 }catch(BTRDException$error){return['ok'=>false,'code'=>$error->errorCode,'effect'=>false,'evidence'=>['message'=>$error->getMessage()]+($error->errorCode==='DIRECTORY_IN_USE'?['blockers'=>$error->details['blockers']]:[])];}
 $common=['path_token'=>$payload['path_token'],'job_id'=>$job['id'],'expected'=>$payload['directory']];$retained=[];
 // Whose private folder goes once the job is recorded as completed.
 $owner=$job['id'];
 // Only the second busy check, after the copy of a conversion, is refused here; its rows are the result.
 try{
 // A run that stopped after it set a copy aside could not name it: the journal does.
 foreach(($state??[])['kept_copy_tokens']??[]as$kept)btrdJobCheckpoint($ctx,$job['id'],'conversion-copy-kept',['path'=>btrdPathTokenDecode($kept)]);
 if($action==='movedirectory')$done=btrdDirectoryNative($ctx,'move',$root,$common+['destination_token'=>$payload['destination_token']]);
 elseif($action==='deletedirectory'){
  $done=btrdDirectoryNative($ctx,'delete',$root,$common+['recursive'=>($payload['recursive']??false)===true,'retained'=>str_starts_with(btrdPathTokenDecode($payload['path_token']),'.btrd-')]);
  // Deleting retained files makes no private folder of its own.
  if(str_starts_with(btrdPathTokenDecode($payload['path_token']),'.btrd-'))$owner=null;
  if(isset($done['journal_base64'])){btrdStateWrite($ctx,'mutation-cleanup',$job['id'],['schema'=>1,'path'=>btrdPathTokenDecode($payload['path_token']),'journal_base64'=>$done['journal_base64'],'time'=>($ctx['clock'])()]);unset($done['journal_base64']);}
 }
 elseif($action==='cleanupmutation'){
  $plan=btrdDirectoryNative($ctx,'plan',$root,['action'=>'cleanup','path_token'=>$payload['path_token']]);
  $done=btrdDirectoryDropJournal($ctx,$root,$job['id'],btrdPathTokenDecode($payload['path_token']),$payload['journal_sha256'],$plan['journal_base64']);$owner=null;
 }
 elseif($action==='convertdirectory'){btrdJobCheckpoint($ctx,$job['id'],'conversion-intent',['directory'=>$payload['directory'],'folder'=>btrdMutationName($job['id'])]);$done=btrdDirectoryConvert($ctx,$job,$job['id'],$current,$root,$payload,'original');$retained=[$done['retained_original']];}
 elseif($action==='cancelconversion'){
  // A partial copy is kept, as ZFS Director keeps it; a folder with only the journal is closed and removed.
  $partial=($state['staged']??false)===true;$owner=null;
  if(!$partial){$closed=btrdDirectoryNative($ctx,'discard',$root,['path_token'=>$old['payload']['path_token'],'job_id'=>$old['id'],'expected'=>$old['payload']['directory'],'close'=>true]);if(($closed['verified']??false)!==true)btrdFail('READBACK_UNVERIFIED','The journal was not closed');$owner=$old['id'];}
  btrdDirectoryClose($ctx,$old['id'],$job['id'],'conversion-cancelled');$done=['verified'=>true]+($partial?['retained_folder'=>btrdMutationName($old['id']),'partial_copy'=>'kept']:[]);
 }
 else{
  if($state['state']==='original'&&($state['staged']??false)===true){$dropped=btrdDirectoryNative($ctx,'discard',$root,['path_token'=>$old['payload']['path_token'],'job_id'=>$old['id'],'expected'=>$old['payload']['directory'],'archive_stamp'=>date('Ymd-His',($ctx['clock'])())]);if(($dropped['verified']??false)!==true)btrdFail('READBACK_UNVERIFIED','The partial copy was not removed');
   // Changed after it had been in place: the helper set it aside instead of removing it.
   if(isset($dropped['kept_copy_token']))btrdJobCheckpoint($ctx,$job['id'],'conversion-copy-kept',['path'=>btrdPathTokenDecode($dropped['kept_copy_token'])]);
  }
  // A published copy still goes through publish: it records the end the interrupted run could not.
  $done=btrdDirectoryConvert($ctx,$job,$old['id'],$current,$root,$payload,$state['state']);$retained=[$done['retained_original']];$owner=$old['id'];
  if(($done['verified']??false)===true)btrdDirectoryClose($ctx,$old['id'],$job['id'],'conversion-resumed');
 }
 }catch(BTRDException$error){if($error->errorCode!=='DIRECTORY_IN_USE')throw$error;return['ok'=>false,'code'=>$error->errorCode,'evidence'=>['message'=>$error->getMessage(),'blockers'=>$error->details['blockers']]];}
 unset($done['retained_original']);$verified=($done['verified']??false)===true;
 return['ok'=>$verified,'code'=>$verified?'DIRECTORY_RESULT':'READBACK_UNVERIFIED','evidence'=>['verified'=>$verified,'native'=>$done],'retained'=>$retained]+($owner===null?[]:['tidy'=>static fn()=>btrdDirectoryTidy($ctx,$root,$job['id'],$owner)]);
}

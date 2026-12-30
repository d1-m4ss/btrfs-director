<?php
declare(strict_types=1);
// Tokens are intentionally returned only to the authenticated caller. Audit
// redaction is a separate boundary; redacting here breaks one-use confirmation.
/** How long one request of the user may wait for sleeping disks. */
const BTRD_WAKE_SECONDS=60;
function btrdHttpResponse(array $result): array {return ['ok'=>true,'result'=>$result];}
function btrdHttpRead(string $action,array $query,array $ctx): array {
 btrdRequireMutationAuth($ctx);$ctx['request_scoped']=true;
 // Asked before the results are read: a check that ends in between is then seen with the next read.
 $first=in_array($action,['inventory','refresh'],true)&&btrdFirstCheckPending($ctx);
 $server=static fn(array $inventory)=>array_replace(btrdHideFiltered($ctx,$inventory),['first_check'=>$first,'server_timezone'=>date_default_timezone_get(),'capabilities'=>btrdCapabilities($ctx)]);
 // Reads that the page sends for a button or a dialog. The others run by themselves and must leave a sleeping disk alone.
 if(in_array($action,['retention_plan','replication_preview','btrbk_preflight','compression_probe','nocow_probe','space_du','usage'],true)||($action==='quota_state'&&($query['live']??false)===true))$ctx['wake_until']=($ctx['clock'])()+BTRD_WAKE_SECONDS;
 if($action==='inventory'){btrdFields($query,[]);return$server(btrdStoredInventory($ctx));}
 if($action==='refresh'){btrdFields($query,['mountpoints','max_age']);$mountpoints=$query['mountpoints']??null;$maxAge=$query['max_age']??null;
  if($mountpoints!==null&&(!is_array($mountpoints)||!array_is_list($mountpoints)||count($mountpoints)>256||count(array_filter($mountpoints,'is_string'))!==count($mountpoints)))btrdFail('INVALID_INPUT','Mount points must be a list of paths');
  if($maxAge!==null&&(!is_int($maxAge)||$maxAge<0||$maxAge>86400))btrdFail('INVALID_INPUT','Invalid result age');$since=($ctx['clock'])();$found=btrdRefresh($ctx,$mountpoints,$maxAge);
  if($maxAge===null)btrdSizeRefreshed($ctx,$mountpoints,$since);return$server($found);}
 if($action==='jobs')return btrdJobsLive($ctx,btrdHistory($ctx,$query))+['services'=>btrdServices($ctx)];
 if($action==='credentials'){$used=btrdCredentialUse($ctx);return array_map(static fn($record)=>btrdCredentialPublic($record)+['used_by'=>$used[$record['id']]??[]],btrdStateList($ctx,'credentials'));}
 if($action==='directories'){btrdFields($query,['ref'],['ref']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');return btrdDirectoryNames($ctx,$query['ref']);}
 if($action==='preferences'){btrdFields($query,[]);return btrdPreferences($ctx);}
 if($action==='preferences_preview')return btrdPreferencesPreview($ctx,$query);
 if($action==='replication_preview'){btrdFields($query,['id'],['id']);if(!is_string($query['id'])||preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$query['id'])!==1)btrdFail('INVALID_INPUT','An exact definition ID is required');return btrdReplicationPreview($ctx,$query['id']);}
 if($action==='overview')return btrdOverview($ctx);
 if($action==='diagnostics_bundle'){btrdFields($query,[]);return btrdDiagnosticBundle($ctx);}
 if($action==='maintenance_schedules')return btrdMaintenanceSchedules($ctx);
 if($action==='maintenance_plans'){btrdFields($query,[]);return btrdPlanView($ctx);}
 if($action==='definitions')return btrdScheduledDefinitions($ctx);
 if($action==='definition_inspect'){btrdFields($query,['id'],['id']);if(!is_string($query['id'])||preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$query['id'])!==1)btrdFail('INVALID_INPUT','An exact definition ID is required');foreach(btrdScheduledDefinitions($ctx)as$row)if(($row['id']??null)===$query['id'])return['definition'=>$row];btrdFail('DEFINITION_NOT_FOUND','Definition no longer exists');}
 if($action==='retention_plan'){
  btrdFields($query,['id','revision','retention','timing'],['id','revision']);if(!is_string($query['id'])||preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$query['id'])!==1||!is_int($query['revision'])||$query['revision']<1)btrdFail('INVALID_INPUT','An exact definition ID and revision are required');
  $definition=btrdStateRead($ctx,'definitions',$query['id']);if($definition['revision']!==$query['revision'])btrdFail('DEFINITION_CHANGED','Refresh definition');
  // What a proposed retention would delete, for the review of a change; nothing is saved.
  if(isset($query['retention'])){if(!is_array($query['retention']))btrdFail('INVALID_INPUT','Retention periods are required');$definition['retention']=btrdRetentionSettings($query['retention']);}
  // A change of the schedule alone changes what the periods keep, so the review counts with the new one.
  if(isset($query['timing'])){if(!is_array($query['timing']))btrdFail('INVALID_TIMING','A schedule is required');$definition['timing']=btrdTiming($query['timing']);}
  return btrdRetentionPlan($ctx,$definition,true);
 }
 if($action==='external')return btrdExternalInspect($ctx);
 if($action==='btrbk_preflight'){btrdFields($query,['id'],['id']);if(!is_string($query['id'])||preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$query['id'])!==1)btrdFail('INVALID_INPUT','An exact definition ID is required');return btrdBtrbkPreflight($ctx,$query['id']);}
 if($action==='hooks'){btrdFields($query,[]);return btrdHookList($ctx);}
 if($action==='files'){$ref=btrdObjectRef($query['ref']??[]);unset($query['ref']);if(isset($query['page'])){if(!is_int($query['page'])||$query['page']<0||$query['page']>100000)btrdFail('INVALID_INPUT','Invalid page');$query['offset']=$query['page']*100;unset($query['page']);}return btrdExplore($ctx,$ref,$query);}
 if($action==='diff_info'){btrdFields($query,['from_ref','to_ref','is_live','prefix'],['from_ref']);if(!is_array($query['from_ref']))btrdFail('INVALID_INPUT','An exact snapshot is required');$isLive=($query['is_live']??false)===true;$toRef=isset($query['to_ref'])&&is_array($query['to_ref'])?$query['to_ref']:null;$prefix=is_string($query['prefix']??null)?$query['prefix']:'';return btrdDiffResolvePair($ctx,$query['from_ref'],$toRef,$isLive,$prefix,true);}
 if($action==='diff_page')return btrdDiffReadPage($ctx,$query);
 if($action==='property_read'){btrdFields($query,['ref','property'],['ref','property']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');if(!is_string($query['property'])||!in_array($query['property'],['compression','ro'],true))btrdFail('PROPERTY_FORBIDDEN','Property is not allowlisted');$result=btrdProperty($ctx,btrdObjectRef($query['ref']),$query['property'],null);return ['property'=>$query['property'],'value'=>$result['evidence'][$query['property']]??null];}
 if($action==='compression_probe'){btrdFields($query,['ref'],['ref']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');return btrdCompressionProbe($ctx,$query['ref']);}
 if($action==='nocow_probe'){btrdFields($query,['ref','max_entries','max_depth'],['ref']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume or filesystem is required');$opts=[];if(array_key_exists('max_entries',$query))$opts['max_entries']=$query['max_entries'];if(array_key_exists('max_depth',$query))$opts['max_depth']=$query['max_depth'];return btrdNocowProbe($ctx,$query['ref'],$opts);}
 if($action==='balance_status'){btrdFields($query,['ref'],['ref']);if(($ctx['capabilities']['balance-status']??false)!==true)btrdFail('CAPABILITY_UNAVAILABLE','Balance status is unavailable on this platform');$ref=btrdFilesystemRef($query['ref']);return btrdBalanceStatus($ctx,btrdCurrentRef($ctx,$ref)['filesystem']);}
 if($action==='device_options'){btrdFields($query,['ref'],['ref']);return btrdDeviceOptions($ctx,['objects'=>[btrdFilesystemRef($query['ref'])]]);}
 if($action==='quota_state'){
  btrdFields($query,['ref','live'],['ref']);$ref=btrdFilesystemRef($query['ref']);
  if(($query['live']??false)===true)return btrdQuotaView($ctx,$ref,static fn()=>btrdQuotaState($ctx,$ref));
  return btrdStoredRecord($ctx,$ref['fsid'])['quota']??['ref'=>$ref,'fsid'=>$ref['fsid'],'known'=>false,'reason'=>'NOT_CHECKED','observed_at'=>null];
 }
 if($action==='space_du'){btrdFields($query,['ref'],['ref']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');return btrdSpaceDu($ctx,$query['ref']);}
 if($action==='usage'){btrdFields($query,['ref'],['ref']);if(!is_array($query['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');return btrdUsage($ctx,$query['ref']);}
 if($action==='diagnostics'){btrdFields($query,['ref'],['ref']);$ref=btrdFilesystemRef($query['ref']);return btrdStoredRecord($ctx,$ref['fsid'])['diagnostics']??btrdFail('NOT_CHECKED','This disk has not been checked since the server started.');}
 btrdFail('ACTION_FORBIDDEN','Unknown read operation');
}
/** A blocked member refuses the whole selection before anything is removed. */
function btrdDeleteBatchRefuse(array $results,array $names,string $members='selected snapshots'): void {
 $blocked=[];$first=null;$reasons=['PROTECTED'=>'protected','OBJECT_REFERENCED'=>'referenced by a definition, job or replication','FOREIGN_REVIEW_REQUIRED'=>'not created by Director','TOP_LEVEL_FORBIDDEN'=>'top level','NESTED_SUBVOLUMES'=>'holds other subvolumes; delete it on its own','PARENT_READONLY'=>'lies in a read-only subvolume; make that one writable first','INTERNAL_NAMESPACE'=>'internal object of BTRFS Director','STATE_SCOPE_FORBIDDEN'=>'holds the private state of BTRFS Director','DEFAULT_SUBVOLUME_FORBIDDEN'=>'default subvolume of the filesystem','DEFAULT_SUBVOLUME_UNKNOWN'=>'the default subvolume of the filesystem is unknown'];
 foreach($results as$index=>$result)if(!$result['ok']){$first??=$result['code'];$blocked[]=$names[$index].' ('.($result['code']==='NATIVE_JOURNAL_DAMAGED'?'covered by a damaged journal of job '.$result['evidence']['references'][0]['job_id']:($reasons[$result['code']]??$result['code'])).')';}
 if($first!==null)btrdFail($first,'Nothing was deleted. '.(count($results)===1?'This cannot be deleted: ':count($blocked).' of '.count($results).' '.$members.' cannot be deleted: ').implode(', ',array_slice($blocked,0,10)).(count($blocked)>10?' and '.(count($blocked)-10).' more':''));
}
/** Raw file selections (archive_stream) and archive/restore reviews travel up to 256 KiB; everything else stays at 64 KiB. */
function btrdRequestLimit(string $action,array $payload,int $bytes): void {
 $target=in_array($action,['review','execute'],true)?($payload['action']??null):null;
 if($bytes>((in_array($target,['archive','restore'],true)||$action==='archive_stream')?262144:65536))btrdFail('INVALID_INPUT','Request exceeds supported size');
}
function btrdApiIntent(array $ctx,array $payload): array {
 if(in_array($payload['action']??null,BTRD_DIRECTORY_ACTIONS,true))return btrdDirectoryIntent($ctx,$payload);
 btrdFields($payload,['action','ref','name','children','exclude_uuids','explicit_foreign','property','value','acl','acl_recursive','limit','snapshot_uuid','selection','destination','mode','path_token','relative_path','destination_token','quota_action','qgroup','snapshot_uuids','balance','defrag','device','recursive'],['action','ref']);
 $action=$payload['action'];if(!is_string($action)||!in_array($action,['create','snapshot','clone','rename','delete','delete-snapshots','protect','unprotect','archive','restore','properties','acl','quota','convert','rollback','scrub-start','scrub-resume','scrub-cancel','balance-start','balance-pause','balance-resume','balance-cancel','defrag','device-add','device-remove','device-replace','device-resize','replace-cancel','device-stats-reset'],true))btrdFail('ACTION_FORBIDDEN','Unknown mutation');
 if($action==='rollback'&&($ctx['capabilities'][$action]??false)!==true)btrdFail('CAPABILITY_UNAVAILABLE','Rollback is unavailable on this system');
 if($action==='convert'&&($ctx['capabilities'][$action]??false)!==true)btrdFail('QUIESCENCE_UNPROVEN','A kernel-enforced offline writer exclusion proof is unavailable; take a snapshot and clone it, or restore files from it');
 if($action==='properties'){$name=$payload['property']??null;$value=$payload['value']??null;if(!in_array($name,['ro','compression'],true))btrdFail('PROPERTY_FORBIDDEN','Property is not allowlisted');if($name==='ro'?!is_bool($value):!in_array($value,['','no','none','lzo','zlib','zstd'],true))btrdFail('INVALID_INPUT','Unsupported property value');}
 $resolve=btrdRefResolver($ctx,btrdInventoryOf($ctx,array_values(array_filter([$payload['ref'],$payload['destination']??null],'is_array'))));$current=$resolve($payload['ref']);if(($current['ref']['kind']??null)==='filesystem'&&!in_array($action,['create','quota','delete-snapshots','scrub-start','scrub-resume','scrub-cancel','balance-start','balance-pause','balance-resume','balance-cancel','device-add','device-remove','device-replace','device-resize','replace-cancel','device-stats-reset'],true))btrdFail('FILESYSTEM_SCOPE_FORBIDDEN','This action requires a specific subvolume');if(in_array($action,['delete','rename'],true))btrdDefaultSubvolumeGuard($current,$current['ref'],$action==='delete'?'deleted':'renamed');$scope=['objects'=>[$current['ref']],'targets'=>[],'exclusions'=>[]];
 if($action==='rename')btrdJobFolderGuard($ctx,$current['filesystem'],$current['ref']);
 if(array_key_exists('recursive',$payload)&&($action!=='delete'||!is_bool($payload['recursive'])))btrdFail('INVALID_INPUT','The recursive choice belongs to a delete and is true or false');
 // As ZFS Director: what lies inside is named, and goes only with an explicit recursive choice.
 // A target that an unfinished rollback holds is answered with that alone: nothing in it can be chosen.
 if($action==='delete'&&($nested=btrdNestedSubvolumes($current['filesystem'],$current['ref']))&&btrdUnfinishedRollback(btrdReferences($ctx,$current['ref'])['references'])===null){
  $mount=rtrim($current['filesystem']['mountpoint'],'/').'/';$list=array_map(static fn($row)=>['path'=>$mount.btrdPathTokenDecode($row['ref']['path_token']),'uuid'=>$row['ref']['uuid'],'ro'=>($row['ro']??false)===true],$nested);
  if(($payload['recursive']??false)!==true)btrdFail('NESTED_SUBVOLUMES','This subvolume holds '.count($nested).' other '.(count($nested)===1?'subvolume':'subvolumes').', so it cannot be deleted alone: '.btrdShownRefs(array_column($nested,'ref')).'. Nothing was deleted.',['nested'=>$list]);
  if(count($nested)>999)btrdFail('INVALID_SCOPE','Nothing was deleted. This subvolume holds '.count($nested).' others; at most 999 are deleted in one action');
  foreach($nested as$row)$scope['objects'][]=$row['ref'];
  $summary=['ok'=>true,'path'=>$mount.btrdPathTokenDecode($current['ref']['path_token']),'nested'=>$list];
 }
 if(isset($payload['destination'])){$destination=$resolve($payload['destination']);$scope['targets'][]=$destination['ref'];}
 $readOnly=(($current['object']['ro']??null)===true)||(($current['ref']['kind']??null)==='filesystem'&&($current['filesystem']['ro']??false)===true);
 if($action==='snapshot'){if($readOnly)btrdFail('READONLY_SOURCE','Read-only snapshots cannot be snapshotted. Select the original subvolume instead.');if(!isset($payload['name'])||(is_string($payload['name'])&&trim($payload['name'])===''))$payload['name']=btrdSnapshotAutoName($ctx,$current['ref']);$own=btrdSnapshotFolder($ctx);if($own!==''){btrdSnapshotPlace($current['filesystem'],$own);$payload['snapshot_folder']=$own;}}elseif($action==='create'&&$readOnly)btrdFail('READONLY_SOURCE','A read-only snapshot cannot hold a new subvolume. Select a writable subvolume instead.');
 // What the job would refuse is refused here, before one exists.
 if($action==='clone'&&!$readOnly)btrdFail('SNAPSHOT_READONLY_REQUIRED','Clone works on a snapshot: take one, then use Snapshots, Operations, Clone.');
 if(in_array($action,['create','clone','rename'],true)&&is_string($payload['name']??null))btrdObjectName($payload['name']);
 // A taken name is refused here, before a job exists. A plain folder of that name is what the user most often means to convert.
 if($action==='create'&&is_string($payload['name']??null)&&$payload['name']!==''&&($taken=btrdNameTaken($ctx,$current,$payload['name']))!==null){$place=rtrim(rtrim($current['filesystem']['mountpoint'],'/').'/'.btrdPathTokenDecode($current['ref']['path_token']??''),'/');btrdFail('NAME_OCCUPIED','A '.$taken.' named "'.$payload['name'].'" is already in '.$place.'. Choose another name.'.($taken==='folder'?' To make that folder a subvolume, open Actions, use "Show folders in tree", select the folder and use "Convert to subvolume".':''));}
 if($action==='delete-snapshots'){
  // UUIDs keep the request small for the advertised 1000; exact refs come from the native inventory.
  $uuids=$payload['snapshot_uuids']??null;if(!is_array($uuids)||!array_is_list($uuids)||count($uuids)<1||count($uuids)>1000)btrdFail('INVALID_SCOPE','Select between 1 and 1000 exact snapshots to delete');
  $rows=[];foreach($current['filesystem']['subvolumes']as$item)$rows[$item['ref']['uuid']]=$item;$refs=[];$names=[];$holding=btrdHoldingPaths($current['filesystem']);$held=[];
  foreach(array_values(array_unique(array_map('btrdUuid',$uuids)))as$uuid){$item=$rows[$uuid]??null;if($item===null){foreach(btrdStoredInventory($ctx)['filesystems']as$fs)if($fs['fsid']!==$current['filesystem']['fsid'])foreach($fs['subvolumes']as$other)if($other['ref']['uuid']===$uuid)btrdFail('CROSS_FILESYSTEM','Snapshots must belong to the selected filesystem');btrdFail('IDENTITY_CHANGED','Selected snapshot no longer exists');}
   if(($item['ro']??false)!==true)btrdFail('IDENTITY_CHANGED','Selected snapshot is no longer a read-only subvolume');$ref=$resolve($item['ref'])['ref'];btrdDefaultSubvolumeGuard($current,$ref,'deleted');if(isset($holding[btrdPathTokenDecode($ref['path_token'])]))$held[count($refs)]=btrdOutcome(false,'NESTED_SUBVOLUMES');$refs[]=$ref;$names[]=btrdPathTokenDecode($ref['path_token']);}
  $explicit=($payload['explicit_foreign']??false)===true;btrdDeleteBatchRefuse(array_replace(btrdDeleteGuardMany($ctx,$refs,['mode'=>'manual','explicit_foreign'=>$explicit],true),$held),$names);
  $scope['objects']=$refs;$payload=['action'=>$action,'ref'=>$current['filesystem']['root_ref'],'explicit_foreign'=>$explicit];
 }
 if(in_array($action,['balance-start','balance-pause','balance-resume','balance-cancel'],true)){
  if($action!=='balance-start'&&array_key_exists('balance',$payload))btrdFail('INVALID_INPUT','Balance filter options are only allowed for balance-start');
  $balanceInput=is_array($payload['balance']??null)?$payload['balance']:[];
  if(array_key_exists('balance',$payload)&&!is_array($payload['balance']))btrdFail('INVALID_INPUT','Balance options must be an object');
  $plan=btrdBalancePlan($ctx,substr($action,8),$scope,$balanceInput);
  if(!$plan['ok'])btrdFail($plan['code'],$plan['evidence']['reason']??'Balance preview is blocked');
  $evidence=$plan['evidence'];unset($evidence['filesystem']);
  $payload['balance_plan']=$evidence;
  if(isset($evidence['filters']))$payload['balance']=$evidence['filters'];
 }
 if($action==='device-stats-reset'){$plan=btrdStatsResetPlan($ctx,$scope);if(!$plan['ok'])btrdFail($plan['code'],$plan['evidence']['reason']);$payload['stats_plan']=$plan['evidence']['devices'];$summary=['action'=>$action,'mountpoint'=>$plan['evidence']['filesystem']['mountpoint'],'fsid'=>$plan['evidence']['filesystem']['fsid'],'devices'=>$plan['evidence']['devices'],'missing'=>$plan['evidence']['missing']];}
 if($action==='defrag')$payload['defrag']=btrdDefragRequest($ctx,$current,$payload['defrag']??null);
 if(in_array($action,[...BTRD_DEVICE_JOBS,'replace-cancel'],true)){
  $deviceInput=$payload['device']??[];if(!is_array($deviceInput))btrdFail('INVALID_INPUT','Device options must be an object');
  $plan=btrdDevicePlan($ctx,$action,$scope,$deviceInput);
  if(!$plan['ok'])btrdFail($plan['code'],$plan['evidence']['reason']??'Device operation is blocked');
  $payload['device']=$deviceInput;$payload['device_plan']=$plan['evidence'];
 }elseif(array_key_exists('device',$payload))btrdFail('INVALID_INPUT','Device options are only allowed for device actions');
 if($action==='properties'){btrdPropertyHeld($ctx,$current['ref'],$name,$value);btrdPropertyObject($current,$name,$value);}
 if($action==='scrub-start'||$action==='scrub-resume'){$plan=btrdScrubPlan($ctx,substr($action,6),$scope);if(!$plan['ok'])btrdFail($plan['code'],$plan['evidence']['reason']??'Scrub is blocked');}
 if($action==='quota'){$payload['qgroup']=$payload['qgroup']??'0/'.$current['ref']['subvol_id'];$payload['quota_action']=$payload['quota_action']??'limit';$payload['ref']=$current['filesystem']['root_ref'];$scope['objects']=[$payload['ref']];$payload['limit']=isset($payload['limit'])?(string)$payload['limit']:'';if($payload['limit']==='0')$payload['limit']='none';$plan=btrdQuotaPlan($ctx,$payload['quota_action'],['ref'=>$payload['ref'],'qgroup'=>$payload['qgroup'],'bytes'=>$payload['limit']]);if(!$plan['ok'])btrdFail($plan['code'],'Quota preview is blocked');}
 if($action==='acl'&&is_string($payload['acl']??null))$payload['acl']=btrdAclForm($payload['acl']);if($action==='acl'&&isset($payload['acl_recursive'])){if(!is_bool($payload['acl_recursive']))btrdFail('INVALID_ACL','Recursive option must be explicit');$payload['acl']['recursive']=$payload['acl_recursive'];}
 if($action==='acl'){$plan=btrdAclPlan($ctx,$current['ref'],$payload['acl']??[]);if(!$plan['ok'])btrdFail($plan['code'],'ACL preview is blocked');
  // The job needs the hash only; up to 1000 skipped paths would not fit into its journal.
  $summary=$plan['evidence']['plan'];$payload['acl_plan']=array_diff_key($summary,['exclusions'=>1])+['exclusion_count'=>count($summary['exclusions']??[])];}
 if(isset($payload['relative_path'])){if(!is_string($payload['relative_path']))btrdFail('INVALID_INPUT','Relative path required');$payload['path_token']=btrdPathTokenEncode($payload['relative_path']);btrdPathTokenDecode($payload['path_token']);}
 if($action==='rollback'){$snapshot=null;foreach($current['filesystem']['subvolumes']as$item)if($item['ref']['uuid']===($payload['snapshot_uuid']??null))$snapshot=$item['ref'];if($snapshot===null)btrdFail('IDENTITY_CHANGED','Snapshot no longer exists');$payload['snapshot']=$snapshot;$scope['objects'][]=$snapshot;
  // The review names the kept version; execute sends that name back, so both see the same request.
  $payload['name']=isset($payload['name'])?btrdRollbackKeptNameCheck($payload['name']):btrdRollbackKeptName(btrdPathTokenDecode($current['ref']['path_token']),($ctx['clock'])());}
 if(in_array($action,['archive','restore'],true)){$selection=btrdRestoreSelection($payload['selection']??[]);if(!btrdIdentityMatches($selection['ref'],$current['ref']))btrdFail('REVIEW_SCOPE_CHANGED','Selection source changed');$payload['selection']=$selection;}
 if($action==='archive'){$plan=btrdArchivePlan($ctx,$payload['selection'],true);$payload['archive_plan_hash']=$plan['plan_hash'];$payload['archive_summary']=['files'=>count($plan['files']),'directories'=>count($plan['directories']),'links'=>count($plan['links']),'estimated_bytes'=>btrdArchiveEstimate($plan),'max_bytes'=>btrdArchiveLimits($ctx)['max_bytes']];$summary=$payload['archive_summary']+['exclusions'=>$plan['exclusions']];}
 if($action==='restore'){$payload['selection']['target_token']=btrdPathTokenEncode(($payload['mode']??'new-only')==='new-only'?btrdObjectName($payload['name']??''):'');$plan=btrdRestorePlan($ctx,$payload['selection'],$payload['destination']??[],$payload['mode']??'new-only');if(!$plan['ok'])btrdFail($plan['code'],'Restore preview is blocked');$summary=$plan['evidence']['plan'];$payload['restore_plan']=array_diff_key($summary,['conflicts'=>1,'selection'=>1,'exclusions'=>1,'links'=>1]);}
 if(!empty($payload['children'])&&$action!=='snapshot')btrdFail('ACTION_FORBIDDEN','Child scope is available only for grouped snapshots');
 if(isset($payload['exclude_uuids'])){if(!is_array($payload['exclude_uuids'])||!array_is_list($payload['exclude_uuids'])||count($payload['exclude_uuids'])>1000)btrdFail('INVALID_SCOPE','Exclusions must be exact UUIDs');$payload['exclude_uuids']=array_values(array_unique(array_map('btrdUuid',$payload['exclude_uuids'])));$scope['exclusions']=$payload['exclude_uuids'];}
 if(!empty($payload['children'])){$sourcePath=btrdPathTokenDecode($current['ref']['path_token']??'');foreach($current['filesystem']['subvolumes']as$child){$path=btrdPathTokenDecode($child['ref']['path_token']);if($path!==$sourcePath&&($sourcePath===''||str_starts_with($path,$sourcePath.'/'))){if(in_array($child['ref']['uuid'],$scope['exclusions'],true)||($child['ro']??false)===true)continue;try{$resolve($child['ref']);$scope['objects'][]=$child['ref'];}catch(BTRDException $e){if(!in_array($e->errorCode,['STATE_SCOPE_FORBIDDEN','INTERNAL_NAMESPACE'],true))throw$e;}}}}
 return['scope'=>$scope,'definition_revision'=>0,'request'=>$payload]+(isset($summary)?['summary'=>$summary]:[]);
}
/** The folder actions that offer Stop processes, with the field of their own payload that is accepted and ignored. */
const BTRD_DIRECTORY_STOP=['movedirectory'=>'destination_token','deletedirectory'=>'recursive','convertdirectory'=>'offline_confirmed'];
/** Stop processes of the rollback, delete, rename or folder dialog: nothing but SIGTERM to what a fresh scan still offers. */
function btrdHttpStopProcesses(array $ctx,array $payload): array {
 $for=$payload['action']??null;
 if(is_string($for)&&isset(BTRD_DIRECTORY_STOP[$for])){
  btrdFields($payload,['action','ref','path_token','processes',BTRD_DIRECTORY_STOP[$for]],['action','ref','path_token','processes']);if(!is_array($payload['ref']))btrdFail('INVALID_INPUT','An exact subvolume is required');
  $folder=btrdPathTokenDecode($payload['path_token']);if($folder==='')btrdFail('DIRECTORY_ROOT_FORBIDDEN','The root of a subvolume cannot be changed here');
  $requested=btrdStopRequest($payload['processes']);$busy=btrdSubvolumeBusy($ctx,btrdCurrentRef($ctx,btrdScopeRef($payload['ref'])),$folder);
  return btrdStopProcesses($ctx,$requested,btrdStoppable($busy['blockers']),$busy['path']);
 }
 if(!in_array($for,['rollback','delete','rename'],true))btrdFail('ACTION_FORBIDDEN','Processes are stopped for a rollback, a delete, a rename or a folder action');
 btrdFields($payload,array_merge(['action','ref','snapshot_uuid','processes'],['rename'=>['name'],'delete'=>['explicit_foreign','recursive']][$for]??[]),['action','ref','processes']);
 if($for==='rollback'&&($ctx['capabilities']['rollback']??false)!==true)btrdFail('CAPABILITY_UNAVAILABLE','Rollback is unavailable on this system');
 if(($for==='rollback')!==isset($payload['snapshot_uuid'])||!is_array($payload['ref']))btrdFail('INVALID_INPUT','Send the reviewed subvolume');if(isset($payload['snapshot_uuid']))btrdUuid($payload['snapshot_uuid']);
 $requested=btrdStopRequest($payload['processes']);$busy=btrdSubvolumeBusy($ctx,btrdCurrentRef($ctx,btrdObjectRef($payload['ref'])));
 return btrdStopProcesses($ctx,$requested,btrdStoppable($busy['blockers']),$busy['path']);
}
/** The rows of a folder in use and the processes that may be stopped for this action. */
function btrdHttpBusyDetails(string $action,BTRDException $error): array {return$error->details+['stoppable'=>isset(BTRD_DIRECTORY_STOP[$action])?btrdStoppable($error->details['blockers']):[]];}
/** The error of a failed request; only a folder in use carries details, the rows that the dialog shows. */
function btrdHttpError(Throwable $error): array {
 if(!$error instanceof BTRDException)return['code'=>'REQUEST_FAILED','message'=>'Request could not be processed; inspect Jobs'];
 return['code'=>$error->errorCode,'message'=>$error->getMessage()]+($error->errorCode==='DIRECTORY_IN_USE'?array_intersect_key($error->details,['blockers'=>1,'stoppable'=>1]):[])+($error->errorCode==='NESTED_SUBVOLUMES'?array_intersect_key($error->details,['nested'=>1]):[]);
}
function btrdHttpMutation(string $action,array $payload,array $ctx): array {
 btrdRequireMutationAuth($ctx);$ctx['request_scoped']=true;$ctx['wake_until']=($ctx['clock'])()+BTRD_WAKE_SECONDS;
 if($action==='download'){$record=btrdDownloadCreate($ctx,btrdObjectRef($payload['ref']??[]),$payload['path_token']??'');return array_replace($record,['url'=>'/plugins/btrfs.director/backend/BTRDDownload.php?token='.rawurlencode($record['token'])]);}
 if($action==='archive_stream'){btrdFields($payload,['selection'],['selection']);$record=btrdArchiveStreamCreate($ctx,$payload['selection']);return array_replace($record,['url'=>'/plugins/btrfs.director/backend/BTRDDownload.php?token='.rawurlencode($record['token'])]);}
 if($action==='review'){
  // Destructive Mode off is said before anything is read; a resize is judged by its plan, below.
  $for=$payload['action']??null;if(is_string($for)&&!in_array($for,BTRD_DESTRUCTIVE_SHRINK,true))btrdDestructiveGuard($ctx,$for);
  // A folder in use is answered like a blocked rollback: the rows to show, and nothing to confirm.
  // Resume and cancel get the rows only: there is no Stop processes for them.
  try{$intent=btrdApiIntent($ctx,$payload);}catch(BTRDException$error){
   if(($payload['action']??null)==='archive'&&$error->errorCode==='ARCHIVE_LIMIT'&&(str_contains($error->getMessage(),'bounded preview limit')||str_contains($error->getMessage(),'bounded directory listing limit')))return['action'=>'archive','token'=>null,'summary'=>['ok'=>false,'over_limit'=>true,'limited_preview'=>true,'code'=>'ARCHIVE_LIMIT','max_bytes'=>btrdArchiveLimits($ctx)['max_bytes'],'message'=>$error->getMessage()]];
   if($error->errorCode!=='DIRECTORY_IN_USE')throw$error;return['action'=>$payload['action'],'token'=>null,'summary'=>['ok'=>false,'action'=>$payload['action']]+btrdHttpBusyDetails($payload['action'],$error)];}
  btrdDestructiveGuard($ctx,$payload['action'],$intent['request']);
  $summary=$intent['summary']??null;unset($intent['summary']);
  btrdDefragGuard($ctx,$payload['action'],$intent['scope'],$intent['request']);
  btrdMaintenanceGuard($ctx,$payload['action'],$intent['scope']);
  if($payload['action']==='archive'){$archive=$summary??[];try{btrdArchiveBudgetForBytes($ctx,(int)($archive['estimated_bytes']??0));}catch(BTRDException$error){if(!in_array($error->errorCode,['ARCHIVE_LIMIT','ARCHIVE_STORAGE_FULL'],true))throw$error;return['action'=>'archive','token'=>null,'summary'=>['ok'=>false,'over_limit'=>$error->errorCode==='ARCHIVE_LIMIT','code'=>$error->errorCode,'files'=>$archive['files']??0,'directories'=>$archive['directories']??0,'estimated_bytes'=>$archive['estimated_bytes']??null,'exclusions'=>$archive['exclusions']??[],'max_bytes'=>$archive['max_bytes']??btrdArchiveLimits($ctx)['max_bytes'],'message'=>$error->getMessage()]];}}
  if($payload['action']==='rollback'){$summary=btrdRollbackSummary(btrdRollbackPlan($ctx,$intent['request']['ref'],$intent['request']['snapshot']),$intent['request']['name']);if(!$summary['ok'])return['action'=>'rollback','token'=>null,'summary'=>$summary];}
  if($payload['action']==='defrag')$summary=btrdDefragSummary($ctx,$intent);
  // Btrfs deletes or renames a subvolume with open files, so a used one gets no token; a free one is reviewed as before.
  // Delete and rename would take away what a waiting rollback still needs.
  if(in_array($payload['action'],['delete','rename'],true)&&($held=btrdUnfinishedRollback(btrdReferences($ctx,$intent['scope']['objects'][0])['references']))!==null){
   if($payload['action']==='rename')btrdFail('ROLLBACK_HOLDS','The rollback of job '.$held.' is not finished. Finish it in Jobs first.');
   $object=$intent['scope']['objects'][0];$mount=base64_decode(strtr((string)($object['mount_identity']['root_token']??''),'-_','+/'));
   return['action'=>'delete','token'=>null,'summary'=>['ok'=>false,'subvolume'=>['path'=>rtrim($mount,'/').'/'.btrdPathTokenDecode($object['path_token'])],'viewers'=>[],'blockers'=>[['kind'=>'unfinished_rollback','name'=>$held,'detail'=>'The rollback of this subvolume is not finished']],'stoppable'=>[]]];}
  // As for a selection of snapshots: what the job would refuse gets no token, and no offer to stop
  // the processes of something that cannot be deleted anyway.
  if($payload['action']==='delete'){$objects=$intent['scope']['objects'];$object=$objects[0];$request=['mode'=>'manual','explicit_foreign'=>($intent['request']['explicit_foreign']??false)===true];
   if(count($objects)===1)btrdDeleteBatchRefuse(btrdDeleteGuardMany($ctx,$objects,$request,true),[btrdPathTokenDecode($object['path_token'])]);
   else{$live=btrdCurrentRef($ctx,$object);btrdDeleteTreeCheck($ctx,$live['filesystem'],[...array_slice($objects,1),$object],$request,true);}}
  if(in_array($payload['action'],['delete','rename'],true)){$busy=btrdSubvolumeBusy($ctx,$live??btrdCurrentRef($ctx,$intent['scope']['objects'][0]));if($busy['blockers'])return['action'=>$payload['action'],'token'=>null,'summary'=>['ok'=>false,'subvolume'=>['path'=>$busy['path']],'viewers'=>$busy['viewers'],'blockers'=>$busy['blockers'],'stoppable'=>btrdStoppable($busy['blockers'])]];}
  $review=btrdReviewCreate($ctx,$payload['action'],$intent);foreach(['archive_summary','restore_plan','acl_plan','balance_plan','device_plan']as$plan)if(isset($intent['request'][$plan]))$review['summary']=$intent['request'][$plan];if($summary!==null)$review['summary']=$summary;if($payload['action']==='snapshot'&&is_string($intent['request']['name']??null))$review['name']=$intent['request']['name'];
  // Where the snapshot goes, for the dialog: the page does not work it out itself.
  if($payload['action']==='snapshot'){$source=$intent['scope']['objects'][0];$own=$intent['request']['snapshot_folder']??'';$each=$own!==''&&count($intent['scope']['objects'])>1;$mount=rtrim((string)base64_decode(strtr((string)($source['mount_identity']['root_token']??''),'-_','+/')),'/');$review['stored_in']=btrdShownPath($mount.($own===''?'/.btrfs-director/snapshots/manual/':'/'.$own.'/'.($each?'':btrdSnapshotSourceFolder(btrdPathTokenDecode($source['path_token']??'')).'/')));$review['stored_each']=$each;}
  return$review;}
 if($action==='execute'){btrdFields($payload,['token','action','payload','confirm'],['token','action','payload']);if(($payload['payload']['action']??null)!==$payload['action'])btrdFail('REVIEW_ACTION_CHANGED','Action mismatch');if(!is_string($payload['token']))btrdFail('REVIEW_INVALID','Invalid signed review');$requestId=substr($payload['token'],0,48);$clientHash=hash('sha256',btrdCanonical([$payload['token'],$payload['payload']]));$job=btrdJobRetry($ctx,$requestId,$clientHash);if($job===null){if(!in_array($payload['action'],BTRD_DESTRUCTIVE_SHRINK,true))btrdDestructiveGuard($ctx,$payload['action']);try{$intent=btrdApiIntent($ctx,$payload['payload']);}catch(BTRDException$error){if($error->errorCode!=='DIRECTORY_IN_USE')throw$error;btrdFail($error->errorCode,$error->getMessage(),btrdHttpBusyDetails($payload['action'],$error));}btrdDestructiveGuard($ctx,$payload['action'],$intent['request']);btrdMaintenanceGuard($ctx,$payload['action'],$intent['scope']);btrdDeviceConfirm($payload['action'],$intent['request']['device_plan']??[],$payload['confirm']??null);if(($intent['request']['action']??null)==='archive')btrdArchiveBudgetForBytes($ctx,(int)($intent['request']['archive_summary']['estimated_bytes']??0));$job=btrdEnqueue($ctx,$payload['action'],['scope'=>$intent['scope'],'definition_revision'=>0,'request_id'=>$requestId,'payload'=>$intent['request'],'review'=>$payload['token'],'client_hash'=>$clientHash]);}if(in_array($job['type'],['scrub-cancel','balance-pause','balance-cancel','replace-cancel'],true))return btrdDispatchWorker($ctx,$job['id'],BTRD_WEB_WORKER_WAIT);return['job'=>$job]+($job['state']==='queued'?btrdDrainStart($ctx):[]);}
 if($action==='services_start'){btrdFields($payload,[]);return btrdServicesStart($ctx);}
 if($action==='stop_processes'){btrdDestructiveGuard($ctx,$action);return btrdHttpStopProcesses($ctx,$payload);}
 if($action==='credential_review')return btrdCredentialReview($ctx,$payload);
 if($action==='credential_confirm'){btrdFields($payload,['input','token'],['input','token']);return btrdCredentialConfirm($ctx,$payload['input'],$payload['token']);}
 if($action==='credential_remove_review')return btrdCredentialRemoveReview($ctx,$payload);
 if($action==='credential_remove')return btrdCredentialRemove($ctx,$payload);
 if($action==='artifact_download'){btrdFields($payload,['artifact_id'],['artifact_id']);$record=btrdArchiveDownloadCreate($ctx,$payload['artifact_id']);return array_replace($record,['url'=>'/plugins/btrfs.director/backend/BTRDDownload.php?token='.rawurlencode($record['token'])]);}
 if($action==='maintenance_review')return btrdPlanReview($ctx,$payload);
 if($action==='maintenance_save')return btrdPlanSave($ctx,$payload);
 if($action==='definition_save')return btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,$payload));
 if($action==='definition_review')return btrdDefinitionReview($ctx,$payload);
 if($action==='definition_control'){$result=btrdDefinitionControl($ctx,$payload);return in_array($payload['action'],['run','run-full'],true)?$result+btrdDrainStart($ctx):$result;}
 if($action==='recovery_review'){btrdFields($payload,['job_id'],['job_id']);return btrdRecoveryReview($ctx,$payload['job_id']);}
 if($action==='recovery_resolve'){btrdFields($payload,['job_id','token'],['job_id','token']);return btrdRecoveryResolve($ctx,$payload['job_id'],$payload['token']);}
 if($action==='release_review'){btrdFields($payload,['job_id'],['job_id']);return btrdReleaseReview($ctx,$payload['job_id']);}
 if($action==='release_confirm'){btrdFields($payload,['job_id','token'],['job_id','token']);return btrdReleaseConfirm($ctx,$payload['job_id'],$payload['token']);}
 if($action==='journal_review'){btrdFields($payload,['job_id'],['job_id']);return btrdJournalReview($ctx,$payload['job_id']);}
 if($action==='journal_confirm'){btrdFields($payload,['job_id','token'],['job_id','token']);return btrdJournalConfirm($ctx,$payload['job_id'],$payload['token']);}
 if($action==='artifact_cleanup'){btrdFields($payload,[]);return btrdArchiveCleanupOwn($ctx);}
 if($action==='cancel'){btrdFields($payload,['job_id'],['job_id']);return btrdCancel($ctx,$payload['job_id']);}
 if($action==='preferences_save')return btrdJobPreferencesSave($ctx,$payload);
 if($action==='jobs_delete_finished')return btrdHistoryDeleteFinished($ctx,$payload);
 if($action==='jobs_delete_one')return btrdHistoryDeleteOne($ctx,$payload);
 if($action==='diff_start'){
  btrdFields($payload,['from_ref','to_ref','is_live','prefix','force'],['from_ref']);
  if(!is_array($payload['from_ref']))btrdFail('INVALID_INPUT','An exact snapshot is required');
  $isLive=($payload['is_live']??false)===true;
  $toRef=isset($payload['to_ref'])&&is_array($payload['to_ref'])?$payload['to_ref']:null;
  $prefix=is_string($payload['prefix']??null)?$payload['prefix']:'';
  $force=($payload['force']??false)===true;
  $pair=btrdDiffResolvePair($ctx,$payload['from_ref'],$toRef,$isLive,$prefix);
  if(!$force&&!empty($pair['reusable_job']['id'])){
   $existing=btrdJobValidate(btrdStateRead($ctx,'jobs',$pair['reusable_job']['id']));
   return ['job'=>$existing,'diff'=>btrdDiffJobMeta($ctx,$existing),'reused'=>true];
  }
  $scope=['objects'=>[$pair['from_ref'],$isLive?$pair['live_ref']:$pair['to_ref']],'targets'=>[],'exclusions'=>[]];
  $jobPayload=['action'=>'diff','fsid'=>$pair['fsid'],'is_live'=>$isLive,'swapped'=>$pair['swapped'],'prefix'=>$pair['prefix'],'from_ref'=>$pair['from_ref'],'to_ref'=>$pair['to_ref'],'live_ref'=>$pair['live_ref'],'from_meta'=>$pair['from_meta'],'to_meta'=>$pair['to_meta']];
  $review=btrdReviewCreate($ctx,'diff',['scope'=>$scope,'definition_revision'=>0,'request'=>$jobPayload]);
  $requestId=substr($review['token'],0,48);
  $job=btrdEnqueue($ctx,'diff',['scope'=>$scope,'definition_revision'=>0,'request_id'=>$requestId,'payload'=>$jobPayload,'review'=>$review['token']]);
  return ['job'=>$job,'diff'=>btrdDiffJobMeta($ctx,$job)]+($job['state']==='queued'?btrdDrainStart($ctx):[]);
 }
 btrdFail('ACTION_FORBIDDEN','Unknown administrative operation');
}

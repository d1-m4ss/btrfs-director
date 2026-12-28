<?php
declare(strict_types=1);
function btrdRetentionSettings(array $input): array {
 btrdFields($input,['hourly','daily','weekly','monthly','yearly','minimum_hours','frequent_minutes']);$values=[];
 foreach(['hourly','daily','weekly','monthly','yearly','minimum_hours','frequent_minutes']as$key){$v=$input[$key]??0;if(!is_int($v)||$v<0||$v>100000)btrdFail('INVALID_RETENTION','Retention periods must be whole nonnegative numbers');$values[$key]=$v;}return$values;
}
/** No period and no recent window: btrbk would keep only the newest snapshot. */
function btrdRetentionEmpty(array $settings): bool {
 foreach(['hourly','daily','weekly','monthly','yearly','frequent_minutes']as$key)if(($settings[$key]??0)>0)return false;return true;
}
function btrdDefinitionValidate(array $input): array {
 btrdFields($input,['id','revision','name','source','scope','timing','retention','targets','cleanup','template','kind','missed_alert','hooks','send_stream','bandwidth','snapshot_folder'],['name','source','scope','timing','retention','targets']);
 if(!is_string($input['name'])||$input['name']===''||strlen($input['name'])>120||preg_match('/[\x00-\x1f]/',$input['name']))btrdFail('INVALID_INPUT','Choose a short definition name');
 $source=btrdObjectRef($input['source']);$scope=btrdScope($input['scope']);if(!in_array(btrdCanonical($source),array_map('btrdCanonical',$scope['objects']),true))btrdFail('INVALID_SCOPE','Source is outside reviewed scope');
 $id=$input['id']??bin2hex(random_bytes(16));if(!is_string($id)||!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$id))btrdFail('INVALID_INPUT','Invalid definition ID');
 if(!is_array($input['targets'])||!array_is_list($input['targets'])||count($input['targets'])>16)btrdFail('INVALID_INPUT','Invalid target list');
 $kind=$input['kind']??'policy';if(!in_array($kind,['policy','replication'],true))btrdFail('INVALID_INPUT','Invalid definition kind');
 $targets=[];foreach($input['targets']as$target){btrdFields($target,['id','type','ref','credential_id','credential_revision','path_token','host','port','user','retention'],['id','type']);if(!is_string($target['id'])||!preg_match('/^[A-Za-z0-9_-]{1,64}$/D',$target['id'])||isset($targets[$target['id']]))btrdFail('INVALID_TARGET','Duplicate or invalid target ID');if(!in_array($target['type'],['local','ssh'],true))btrdFail('INVALID_TARGET','Unsupported target type');if($target['type']==='local'){$target['ref']=btrdScopeRef($target['ref']??[]);if(!in_array(btrdCanonical($target['ref']),array_map('btrdCanonical',$scope['targets']),true))btrdFail('INVALID_SCOPE','Receiver is outside reviewed target scope');if($target['ref']['fsid']===$source['fsid']&&($target['ref']['uuid']??null)===$source['uuid'])btrdFail('SCOPE_OVERLAP','Source and receiver overlap');}else{if(!is_string($target['credential_id']??null)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$target['credential_id']))btrdFail('INVALID_TARGET','A credential reference is required');if(!is_int($target['credential_revision']??null)||$target['credential_revision']<1)btrdFail('INVALID_TARGET','An exact credential revision is required');btrdSshTargetValidate($target);}if(isset($target['retention']))$target['retention']=btrdRetentionSettings($target['retention']);$targets[$target['id']]=$target;}
 $retention=btrdRetentionSettings($input['retention']);
 if(($input['cleanup']??false)===true)foreach(array_merge([$retention],array_column($targets,'retention'))as$settings)if(btrdRetentionEmpty($settings))btrdFail('RETENTION_REQUIRED','Automatic deletion needs at least one Retain for value above 0. Set one, or turn off automatic deletion.');
 if(array_key_exists('missed_alert',$input)&&!is_bool($input['missed_alert']))btrdFail('INVALID_INPUT','Missed-run alert must be on or off');
 $definition=['schema'=>1,'id'=>$id,'revision'=>$input['revision']??0,'name'=>$input['name'],'source'=>$source,'scope'=>$scope,'timing'=>btrdTiming($input['timing']),'retention'=>$retention,'targets'=>array_values($targets),'cleanup'=>($input['cleanup']??false)===true,'enabled'=>false,'kind'=>$input['kind']??'policy','template'=>$input['template']??null];
 if(array_key_exists('missed_alert',$input))$definition['missed_alert']=$input['missed_alert'];
 $stream=$input['send_stream']??'v1';if(!in_array($stream,['v1','v2','compressed'],true)||($stream!=='v1'&&$kind!=='replication'))btrdFail('INVALID_INPUT','Choose a send stream of a replication');if($stream!=='v1')$definition['send_stream']=$stream;
 $limit=$input['bandwidth']??'';if(!is_string($limit)||($limit!==''&&($kind!=='replication'||!preg_match(BTRD_BANDWIDTH,$limit))))btrdFail('INVALID_INPUT','Choose a supported bandwidth limit.');if($limit!=='')$definition['bandwidth']=$limit;
 $folder=$input['snapshot_folder']??'';if(!is_string($folder)||($folder!==''&&(!str_contains($folder,'/')||btrdSnapshotFolderError(dirname($folder))!==null||in_array(basename($folder),['.','..'],true)||strlen(basename($folder))>255||str_ends_with($folder,'/'))))btrdFail('INVALID_INPUT','Choose a supported snapshot folder');if($folder!=='')$definition['snapshot_folder']=$folder;
 $hooks=btrdHookSettings($input['hooks']??null);if($hooks!==null){if($kind!=='policy')btrdFail('INVALID_HOOK','Snapshot hooks belong to a snapshot policy');$definition['hooks']=$hooks;}return$definition;
}
function btrdDefinitionSave(array $ctx,array $input): array {
 $definition=btrdDefinitionValidate($input);btrdTimezoneRequire($definition['timing']['timezone']);$expected=$definition['revision'];
 $previous=btrdStateReadOptional($ctx,'definitions',$definition['id']);
 // Saving the same settings changes nothing, so the grant stays; a repeated create (revision 0) finds its first result.
 if($previous!==null&&in_array($expected,[0,$previous['revision']],true)&&btrdDefinitionContent($previous)===btrdDefinitionContent($definition))return$previous;
 foreach(btrdStateList($ctx,'jobs')as$job)if(($job['definition_id']??null)===$definition['id']&&!in_array($job['state'],['completed','failed','cancelled'],true))btrdFail('DEFINITION_BUSY','Finish pending jobs before changing this definition');
 // The key a receiver uses must still exist, and must not be removed while the definition is written.
 $credentials=[];foreach($definition['targets']as$target)if($target['type']==='ssh')$credentials[$target['credential_id']]=$target['credential_revision'];ksort($credentials,SORT_STRING);$locks=[];
 try{
  foreach($credentials as$id=>$revision){$locks[]=btrdCredentialLock($ctx,(string)$id);if((btrdStateReadOptional($ctx,'credentials',(string)$id)['revision']??null)!==$revision)btrdFail('CREDENTIAL_CHANGED','The SSH key of a receiver changed; choose the receiver again');}
  $definition['created_at']=$previous['created_at']??($ctx['clock'])();$definition['updated_at']=($ctx['clock'])();$saved=btrdStateCas($ctx,'definitions',$definition['id'],$expected,$definition);
  // Changed settings are saved turned off.
  if(($previous['enabled']??false)===true)btrdCronSync($ctx,false,false);return$saved;
 }finally{foreach($locks as$lock){flock($lock,LOCK_UN);fclose($lock);}}
}
/** The settings a user chose, without the bookkeeping around them. */
function btrdDefinitionContent(array $definition): string {
 $content=array_diff_key($definition,array_flip(['revision','enabled','grant','created_at','updated_at']))+['kind'=>'policy','template'=>null];
 $content['missed_alert']=($content['missed_alert']??true)!==false;
 return btrdCanonical($content);
}
function btrdDefinitionReview(array $ctx,array $input): array {
 btrdFields($input,['id','revision','action'],['id','revision','action']);$d=btrdStateRead($ctx,'definitions',$input['id']);if($d['revision']!==$input['revision'])btrdFail('DEFINITION_CHANGED','Refresh definition');if(!in_array($input['action'],['enable','disable','run','run-full','delete'],true))btrdFail('ACTION_FORBIDDEN','Unknown definition action');
 $run=in_array($input['action'],['run','run-full'],true);if($input['action']==='run-full'&&$d['kind']!=='replication')btrdFail('ACTION_FORBIDDEN','Full transfer applies only to replication');if(!in_array($input['action'],['disable','delete'],true))btrdTimezoneRequire($d['timing']['timezone']);if($run&&($problem=btrdRateLimitProblem($d))!==null)btrdFail('RATE_LIMIT_UNAVAILABLE',$problem);return btrdReviewCreate($ctx,$run?$d['kind']:'definition-control',['scope'=>$d['scope'],'definition_revision'=>$d['revision'],'definition_id'=>$d['id'],'request'=>$run?array_merge(['definition_id'=>$d['id']],$input['action']==='run-full'?['full'=>true]:[]):['action'=>$input['action']]]);
}
/** The permission a user confirms for scheduled runs. For a replication it includes the first full copy to an empty receiver. */
function btrdDefinitionGrant(array $d,int $now): array {
 return['revision'=>$d['revision']+1,'scope'=>$d['scope'],'created_at'=>$now]+($d['kind']==='replication'?['first_full'=>true]:[]);
}
function btrdDefinitionControl(array $ctx,array $input): array {
 btrdFields($input,['id','revision','action','token'],['id','revision','action','token']);$d=btrdStateRead($ctx,'definitions',$input['id']);if($d['revision']!==$input['revision'])btrdFail('DEFINITION_CHANGED','Refresh definition');$action=$input['action'];if(!in_array($action,['enable','disable','run','run-full','delete'],true))btrdFail('ACTION_FORBIDDEN','Unknown definition action');
 if(!in_array($action,['disable','delete'],true))btrdTimezoneRequire($d['timing']['timezone']);
 if(in_array($action,['run','run-full'],true))return btrdEnqueue($ctx,$d['kind'],['scope'=>$d['scope'],'definition_revision'=>$d['revision'],'definition_id'=>$d['id'],'request_id'=>substr($input['token'],0,48),'payload'=>array_merge(['definition_id'=>$d['id']],$action==='run-full'?['full'=>true]:[]),'review'=>$input['token']]);
 $proof=btrdReviewConsume($ctx,$input['token'],['scope'=>$d['scope'],'definition_revision'=>$d['revision'],'definition_id'=>$d['id'],'request'=>['action'=>$action]]);if($proof['evidence']['action']!=='definition-control')btrdFail('REVIEW_ACTION_CHANGED','Wrong definition review');
 if($action==='delete'){$remembered=btrdStateReadOptional($ctx,'last-results',$d['id']);foreach(btrdStateList($ctx,'jobs')as$job)if(($job['definition_id']??null)===$d['id']&&!in_array($job['state'],['completed','failed','cancelled'],true))btrdFail('DEFINITION_BUSY','Finish pending jobs before removing this definition');foreach(btrdStateList($ctx,'references')as$row)if(($row['kind']??null)==='replication-parent'&&($row['definition_id']??null)===$d['id'])btrdStateDelete($ctx,'references',$row['id'],$row['revision']);foreach(btrdStateList($ctx,'refused')as$row)if(($row['definition_id']??null)===$d['id'])btrdStateDelete($ctx,'refused',$row['id'],$row['revision']);btrdStateDelete($ctx,'definitions',$d['id'],$d['revision']);if($remembered!==null)btrdStateDelete($ctx,'last-results',$d['id'],$remembered['revision']);if(($d['enabled']??false)===true)btrdCronSync($ctx,false,false);return['id'=>$d['id'],'deleted'=>true];}
 $previous=$d;
 if($action==='enable'){$external=btrdExternalInspect($ctx);if(in_array('snapshots-plugin',array_column($external['blockers'],'owner'),true))btrdFail('SNAPSHOTS_PLUGIN_ACTIVE','Snapshots plugin is installed and can create and delete the same snapshots. Remove it in Plugins → Installed Plugins so that only BTRFS Director manages them. Its existing snapshots stay on disk.');if(!$external['complete']||$external['blockers'])btrdFail('EXTERNAL_OWNER',btrdExternalRefusal($external['blockers']));$d['enabled']=true;$d['grant']=btrdDefinitionGrant($d,($ctx['clock'])());}else{$d['enabled']=false;unset($d['grant']);}
 // A decision of the user replaces an earlier automatic stop after a mount change.
 unset($d['binding_blocked']);
 $saved=btrdStateCas($ctx,'definitions',$d['id'],$d['revision'],$d);
 // The definition is saved first; a launcher that cannot be published undoes the enable.
 try{btrdCronSync($ctx,false,$action==='enable');}catch(Throwable$error){if($action==='enable')btrdStateCas($ctx,'definitions',$d['id'],$saved['revision'],$previous);throw$error;}
 return$saved;
}
function btrdDefinitionFromForm(array $ctx,array $input): array {
 btrdFields($input,['id','revision','kind','name','source_uuid','target_type','target_fsid','target_fsids','credential_id','credential_ids','frequency','hour','minute','daily','cleanup','timezone','interval','weekday','day','month','hourly','weekly','monthly','yearly','minimum_hours','frequent_minutes','template','keep_target_ids','missed_alert','pre_hook','post_hook','hook_timeout','send_stream','bandwidth'],['kind','name','source_uuid','frequency']);
 // Only the disks of the chosen source and receivers are read; the last check says where the source lies. A source it
 // does not list is searched for everywhere. What could not be read is never taken for absent.
 $listed=[];foreach(btrdCheckGroups()as$group)foreach(btrdCheckRead($ctx,$group)['filesystem']['subvolumes']??[]as$o)if($o['ref']['uuid']===$input['source_uuid'])$listed[]=$o['ref'];
 if(count($listed)>1)btrdFail('IDENTITY_AMBIGUOUS','Source is ambiguous');
 foreach((array)($input['target_fsids']??$input['target_fsid']??[])as$fsid)if($listed&&is_string($fsid))$listed[]=['fsid'=>$fsid];
 $inventory=$listed?btrdInventoryOf($ctx,$listed):btrdInventory($ctx);$read=array_values(array_filter($inventory['filesystems'],static fn($fs)=>$fs['complete']===true));
 $missing=static function(string $message)use($inventory): void{if($inventory['complete']!==true)btrdFail('INVENTORY_INCOMPLETE','A disk of this job cannot be read; check it in Devices & Health');btrdFail('IDENTITY_CHANGED',$message);};
 $source=null;$targets=[];$scope=['objects'=>[],'targets'=>[],'exclusions'=>[]];foreach($read as$fs)foreach($fs['subvolumes']as$o)if($o['ref']['uuid']===$input['source_uuid']){if($source!==null)btrdFail('IDENTITY_AMBIGUOUS','Source is ambiguous');$source=$o['ref'];}if($source===null)$missing('Source no longer exists');btrdCurrentRef($ctx,$source);$scope['objects'][]=$source;
 $previous=isset($input['id'])&&is_string($input['id'])&&preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/D',$input['id'])===1?btrdStateReadOptional($ctx,'definitions',$input['id']):null;
 if($input['kind']==='replication'){
  $locals=$input['target_fsids']??((($input['target_type']??null)==='local')?[$input['target_fsid']??'']:[]);$credentials=$input['credential_ids']??((($input['target_type']??null)==='ssh')?[$input['credential_id']??'']:[]);foreach([$locals,$credentials]as$list)if(!is_array($list)||!array_is_list($list)||count($list)>16)btrdFail('INVALID_TARGET','Select a bounded receiver list');
  foreach(array_unique($locals)as$fsid){btrdUuid($fsid);$found=false;foreach($read as$fs)if($fs['fsid']===$fsid){$target=['id'=>'local_'.str_replace('-','',$fsid),'type'=>'local','ref'=>$fs['root_ref']];$targets[]=$target;$scope['targets'][]=$target['ref'];$found=true;}if(!$found)$missing('Selected receiver filesystem disappeared');}
  foreach(array_unique($credentials)as$credential)$targets[]=btrdSshPrepareTarget($ctx,$credential,$source,'');
  // A receiver the form cannot offer (pool not mounted, key not read) stays exactly as saved.
  $keep=$input['keep_target_ids']??[];if(!is_array($keep)||!array_is_list($keep)||count($keep)>16)btrdFail('INVALID_TARGET','Select a bounded receiver list');
  foreach(array_unique($keep,SORT_REGULAR)as$keptId){$old=null;foreach($previous['targets']??[]as$candidate)if($candidate['id']===$keptId)$old=$candidate;if($old===null)btrdFail('IDENTITY_CHANGED','A kept receiver is no longer part of this job');
   foreach($targets as$chosen)if(btrdDefinitionSameTarget($old,$chosen))continue 2;
   $targets[]=$old;if($old['type']==='local')$scope['targets'][]=$old['ref'];}
  if(!$targets)btrdFail('TARGET_REQUIRED','Select at least one local or pinned SSH receiver');
 }
 $number=static function($value,$default=0){if($value===null||$value==='')return$default;if(is_int($value))return$value;if(!is_string($value)||!preg_match('/^[0-9]{1,6}$/D',$value))btrdFail('INVALID_INPUT','Whole numeric value required');return(int)$value;};$timing=['frequency'=>$input['frequency'],'timezone'=>$input['timezone']??date_default_timezone_get()];
 // The form sends only the fields its schedule uses; the others keep their saved value.
 if($previous!==null&&($previous['timing']['frequency']??null)===$input['frequency'])$timing+=$previous['timing'];foreach(['hour','minute','interval','weekday','day','month']as$key)if(isset($input[$key]))$timing[$key]=$number($input[$key]);$retention=btrdDefinitionTemplate($input['template']??'custom');foreach(['hourly','daily','weekly','monthly','yearly','minimum_hours','frequent_minutes']as$key)$retention[$key]=$number($input[$key]??null,$retention[$key]??0);
 if($previous!==null)[$targets,$scope]=btrdDefinitionKeepTargets($previous,$targets,$scope);
 $out=['name'=>$input['name'],'kind'=>$input['kind'],'source'=>$source,'scope'=>$scope,'targets'=>$targets,'timing'=>$timing,'retention'=>$retention,'cleanup'=>$input['cleanup']??false,'template'=>$input['template']??null];if(isset($input['id'])){$out['id']=$input['id'];$out['revision']=$input['revision']??0;}if(array_key_exists('missed_alert',$input)){$value=$input['missed_alert'];if(is_bool($value))$out['missed_alert']=$value;elseif(in_array($value,['0',0,false],true))$out['missed_alert']=false;elseif(in_array($value,['1',1,true],true))$out['missed_alert']=true;else btrdFail('INVALID_INPUT','Missed-run alert must be on or off');}elseif($previous!==null&&array_key_exists('missed_alert',$previous))$out['missed_alert']=$previous['missed_alert'];
 $stream=$input['send_stream']??($previous['send_stream']??null);if($stream!==null)$out['send_stream']=$stream;
 $limit=$input['bandwidth']??($previous['bandwidth']??'');if($limit!=='')$out['bandwidth']=$limit;
 // A job keeps the folder it was created with; the part of its source follows a source chosen anew. Only a folder the
 // pool can no longer hold is given up, for the one of Settings.
 $own=$previous!==null?($previous['snapshot_folder']??''):btrdSnapshotFolder($ctx);
 if($own!==''){$path=btrdPathTokenDecode($source['path_token']??'');$pool=null;foreach($read as$fs)if($fs['fsid']===$source['fsid'])$pool=$fs;
  $folder=$previous===null?$own:dirname($own);$name=btrdSnapshotSourceFolder($path);$moved=($previous['source']['uuid']??null)!==$source['uuid'];
  // The folder of the source counts as well: a link or a file there stops the job as much as one above it.
  $anew=$previous===null||$pool!==null&&(btrdSnapshotFolderError($folder)??btrdSnapshotPlaceError($pool,$folder,'',$moved?$name:substr((string)strrchr($own,'/'),1)))!==null;
  if($anew&&$previous!==null)$folder=btrdSnapshotFolder($ctx);
  if($folder==='')$own='';elseif($anew||$moved)$own=$folder.'/'.$name;
  if($own!==''&&$pool!==null)btrdSnapshotPlace($pool,$folder,'Choose another folder in Settings.',substr((string)strrchr($own,'/'),1));
  if($own!=='')$out['snapshot_folder']=$own;}
 $hooks=btrdHookFromForm($input,$previous);if($hooks!==null)$out['hooks']=$hooks;return$out;
}
function btrdDefinitionSameTarget(array $a,array $b): bool {
 return$a['type']===$b['type']&&($a['type']==='ssh'?$a['credential_id']===$b['credential_id']:($a['ref']['fsid']??null)===($b['ref']['fsid']??null));
}
/** A receiver chosen again keeps what the form does not show: its ID, its own retention, its place and the exclusions. */
function btrdDefinitionKeepTargets(array $previous,array $targets,array $scope): array {
 $kept=[];$added=[];foreach($targets as$target){foreach($previous['targets']??[]as$index=>$old)if(btrdDefinitionSameTarget($old,$target)&&!isset($kept[$index])){$target['id']=$target['type']==='local'?$old['id']:$target['id'];if(isset($old['retention']))$target['retention']=$old['retention'];$kept[$index]=$target;continue 2;}$added[]=$target;}
 ksort($kept);
 if(btrdCanonical($scope['objects'])===btrdCanonical($previous['scope']['objects']??[]))$scope['exclusions']=$previous['scope']['exclusions']??[];
 $order=array_map('btrdCanonical',$previous['scope']['targets']??[]);usort($scope['targets'],static function(array $a,array $b)use($order):int{$x=array_search(btrdCanonical($a),$order,true);$y=array_search(btrdCanonical($b),$order,true);return($x===false?PHP_INT_MAX:$x)<=>($y===false?PHP_INT_MAX:$y);});
 return[array_merge(array_values($kept),$added),$scope];
}
function btrdDefinitionTemplate(string $name): array {
 return match($name){'custom'=>[],'balanced'=>['hourly'=>24,'daily'=>7,'weekly'=>4,'monthly'=>12],'archive'=>['daily'=>30,'weekly'=>12,'monthly'=>24,'yearly'=>5],'frequent'=>['hourly'=>48,'daily'=>14,'frequent_minutes'=>60,'minimum_hours'=>24],default=>btrdFail('INVALID_TEMPLATE','Unknown built-in retention template')};
}

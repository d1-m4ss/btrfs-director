<?php
declare(strict_types=1);
/**
 * Scrub and balance schedules (design notes). One record per filesystem and type in
 * its own collection, the cursor apart from it; the pass of btrdScheduleTick runs both.
 */
const BTRD_PLAN_TYPES=['scrub','balance'];
/** A slot that could not start for this long is missed. */
const BTRD_PLAN_WAIT_SECONDS=604800;
/** What a scheduled balance does: data chunks that are at most half full, a bounded number of them. */
const BTRD_PLAN_BALANCE=['dusage'=>50,'limit'=>20];
function btrdPlanId(string $type,string $fsid): string {
 if(!in_array($type,BTRD_PLAN_TYPES,true))btrdFail('INVALID_INPUT','Unknown schedule type');return$type.'-'.btrdUuid($fsid);
}
function btrdPlanTiming(array $input): array {
 $timing=btrdTiming($input);if(!in_array($timing['frequency'],['weekly','monthly','yearly'],true))btrdFail('INVALID_TIMING','A scrub or balance runs weekly, monthly or yearly');return$timing;
}
/** Unraid's own schedule of this type for the disk or pool: 'active', 'unknown' (cannot be read) or null. */
function btrdPlanUnraid(array $ctx,string $type,string $mountpoint): ?string {
 $found=btrdMaintenanceSchedules($ctx);$pool=strtolower(basename($mountpoint));
 foreach($found['schedules']??[]as$row)if(($row['type']??null)===$type&&strtolower((string)($row['pool']??''))===$pool){
  if(($row['active']??null)===true)return'active';if(($row['active']??null)===null)return'unknown';}
 // No configuration file means that nothing was ever scheduled; one that is there and unreadable says nothing.
 return($found['complete']??false)!==true&&file_exists($ctx['paths']['maintenance_config']??'/boot/config/plugins/dynamix/dynamix.cfg')?'unknown':null;
}
function btrdPlanRequest(array $input): array {
 $ref=btrdFilesystemRef(is_array($input['ref'])?$input['ref']:[]);
 if(!is_string($input['type'])||!is_bool($input['enabled'])||!is_array($input['timing'])||!is_int($input['revision'])||$input['revision']<0)btrdFail('INVALID_INPUT','Send the disk, the type, on or off, the timing and the revision');
 $id=btrdPlanId($input['type'],$ref['fsid']);$timing=btrdPlanTiming($input['timing']);$scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
 return[$id,$ref,$timing,['scope'=>$scope,'definition_revision'=>$input['revision'],'definition_id'=>$id,'request'=>['type'=>$input['type'],'enabled'=>$input['enabled'],'timing'=>$timing]]];
}
/** What enabling needs: the disk as it is now, a helper that can do the work and no schedule of Unraid. */
function btrdPlanCheck(array $ctx,string $type,array $ref,array $timing): array {
 btrdTimezoneRequire($timing['timezone']);$current=btrdCurrentRef($ctx,$ref);
 if(($ctx['capabilities'][$type.'-start']??false)!==true)btrdFail('CAPABILITY_UNAVAILABLE',ucfirst($type).' is unavailable on this system');
 if(btrdPlanUnraid($ctx,$type,(string)$current['filesystem']['mountpoint'])==='active')btrdFail('UNRAID_SCHEDULE_ACTIVE','Unraid already has an active '.$type.' schedule for '.$current['filesystem']['mountpoint'].'. Turn it off in Unraid first.');
 return$current;
}
function btrdPlanReview(array $ctx,array $input): array {
 btrdFields($input,['ref','type','enabled','timing','revision'],['ref','type','enabled','timing','revision']);[$id,$ref,$timing,$payload]=btrdPlanRequest($input);
 if((btrdStateReadOptional($ctx,'maintenance',$id)['revision']??0)!==$input['revision'])btrdFail('DEFINITION_CHANGED','The schedule changed; open it again');
 if($input['enabled'])btrdPlanCheck($ctx,$input['type'],$ref,$timing);
 return btrdReviewCreate($ctx,'maintenance-schedule',$payload);
}
function btrdPlanSave(array $ctx,array $input): array {
 btrdFields($input,['ref','type','enabled','timing','revision','token'],['ref','type','enabled','timing','revision','token']);[$id,$ref,$timing,$payload]=btrdPlanRequest($input);
 $previous=btrdStateReadOptional($ctx,'maintenance',$id);if(($previous['revision']??0)!==$input['revision'])btrdFail('DEFINITION_CHANGED','The schedule changed; open it again');
 $current=$input['enabled']?btrdPlanCheck($ctx,$input['type'],$ref,$timing):null;
 $proof=btrdReviewConsume($ctx,(string)$input['token'],$payload);if($proof['evidence']['action']!=='maintenance-schedule')btrdFail('REVIEW_ACTION_CHANGED','Wrong schedule review');
 $now=($ctx['clock'])();$stored=$current['ref']??$previous['ref']??$ref;$scope=['objects'=>[$stored],'targets'=>[],'exclusions'=>[]];
 // created_at is this confirmation: a slot that passed before it does not run.
 $plan=['schema'=>1,'type'=>$input['type'],'fsid'=>$stored['fsid'],'ref'=>$stored,'scope'=>$scope,'mountpoint'=>$current['filesystem']['mountpoint']??$previous['mountpoint']??btrdShownMount($stored),
  'root_uuid'=>$current?($current['filesystem']['root']['uuid']??null):($previous['root_uuid']??null),'enabled'=>$input['enabled'],'timing'=>$timing,'created_at'=>$now,'updated_at'=>$now];
 if($input['enabled'])$plan['grant']=['revision'=>$input['revision']+1,'scope'=>$scope,'created_at'=>$now];
 $saved=btrdStateCas($ctx,'maintenance',$id,$input['revision'],$plan);
 // As for a definition: a launcher that cannot be published undoes the enable.
 try{btrdCronSync($ctx,false,$input['enabled']);}catch(Throwable$error){
  if($input['enabled']){if($previous===null)btrdStateDelete($ctx,'maintenance',$id,$saved['revision']);else btrdStateCas($ctx,'maintenance',$id,$saved['revision'],$previous);}throw$error;}
 return$saved;
}
function btrdShownMount(array $ref): string {return(string)base64_decode(strtr((string)($ref['mount_identity']['root_token']??''),'-_','+/'));}
function btrdPlanEnabled(array $ctx): array {return array_values(array_filter(btrdStateList($ctx,'maintenance'),static fn($plan)=>($plan['enabled']??false)===true));}
/** True only when Unraid says that every member of the filesystem is spun down: then nothing can be reading it. */
function btrdPlanSpunDown(array $ctx,string $fsid): bool {
 $sys=$ctx['paths']['sys']??'/sys';$ini=$ctx['paths']['disks_ini']??'/var/local/emhttp/disks.ini';$disks=is_file($ini)?(@parse_ini_file($ini,true,INI_SCANNER_RAW)?:[]):[];
 $names=array_values(array_diff(@scandir($sys.'/fs/btrfs/'.$fsid.'/devices')?:[],['.','..']));
 foreach($names as$name){$path=realpath($sys.'/class/block/'.$name);$device=$path===false?$name:basename(is_file($path.'/partition')?dirname($path):$path);$down=false;
  foreach($disks as$disk)if((($disk['deviceSb']??null)===$name||($disk['device']??null)===$device)&&($disk['spundown']??null)==='1')$down=true;
  if(!$down)return false;}
 return$names!==[];
}
/** The parity check, sync, rebuild or clear that emhttp reports, or why that cannot be told. */
function btrdPlanArrayBusy(array $ctx): ?array {
 $var=@parse_ini_file($ctx['paths']['var_ini']??'/var/local/emhttp/var.ini',false,INI_SCANNER_RAW);$unknown=['STATE_UNKNOWN',"Unraid's array state cannot be read"];
 if(!is_array($var))return$unknown;
 // A server without array slots may have no md driver to report.
 if(!isset($var['mdResync'])&&!isset($var['mdResyncPos']))return($var['SYS_ARRAY_SLOTS']??null)==='0'?null:$unknown;
 $running=(int)($var['mdResync']??0)>0;if(!$running&&(int)($var['mdResyncPos']??0)<=0)return null;
 $action=(string)($var['mdResyncAction']??'');$what=str_starts_with($action,'check')?'a parity check':(str_starts_with($action,'recon')?'a parity sync or rebuild':(str_starts_with($action,'clear')?'a disk clear':'a parity operation'));
 return['PARITY',$what.($running?' is running':' is paused')];
}
/**
 * Why a due run of this schedule has to wait, or null. emhttp's files, the mount table, sysfs, the job records and the
 * kernel's memory only: a slot that waits is asked every minute and must not wake a disk.
 */
function btrdPlanWaiting(array $ctx,array $plan,?string $self=null): ?array {
 if(($busy=btrdPlanArrayBusy($ctx))!==null)return$busy;
 $sys=$ctx['paths']['sys']??'/sys';$groups=[];$mine=null;
 foreach(btrdCheckGroups()as$group){$fsid=btrdMountFsid($ctx,$group);$groups[]=[$group,$fsid];if($fsid===$plan['fsid'])$mine=$group;}
 if($mine===null)return['FILESYSTEM_ABSENT','the filesystem is not mounted'];
 if(in_array('ro',explode(',',$mine['options']),true))return['FILESYSTEM_READONLY','the filesystem is mounted read only'];
 foreach(btrdStateList($ctx,'jobs')as$job){
  $type=$job['type'];$queued=$job['state']==='queued';
  // At the start of a queued run ($self) only what runs counts: what is queued behind it waits for it.
  if($job['id']===$self||!($queued&&$self===null||$job['state']==='running'||btrdDetachedActive($ctx,$job)))continue;
  if(!in_array($type,['scrub-start','scrub-resume','balance-start','balance-resume'],true)&&!in_array($type,BTRD_DEVICE_JOBS,true)){
   // Every other long job holds its own disk only.
   if(!in_array(btrdJobKind($job),BTRD_DETACHED_JOBS,true)||!in_array($plan['fsid'],array_column(array_merge($job['scope']['objects'],$job['scope']['targets']),'fsid'),true))continue;
  }
  return[in_array($type,['replication','restore'],true)?'TRANSFER_BUSY':'MAINTENANCE_BUSY',btrdJobSubject($job).($queued?' is queued':' is running')];
 }
 foreach($groups as[$group,$fsid]){
  $path=$group['path'];if($fsid===null)return['STATE_UNKNOWN','the state of '.$path.' cannot be read'];
  $operation=trim((string)@file_get_contents($sys.'/fs/btrfs/'.$fsid.'/exclusive_operation'));
  if($operation==='')return['STATE_UNKNOWN','the state of '.$path.' cannot be read'];
  if($operation!=='none')return['MAINTENANCE_BUSY','"'.$operation.'" is in progress on '.$path];
  // A scrub is no exclusive operation: the kernel is asked, unless the disks are spun down and so idle.
  if(btrdPlanSpunDown($ctx,$fsid))continue;
  // The health read: ioctls answered from the kernel's memory, so a disk that emhttp does not list is not woken either.
  try{$found=btrdDiagnosticsHealthRead($ctx,$path,$fsid)['scrub']??[];}catch(BTRDException$error){if(str_starts_with($error->errorCode,'RUNTIME_'))throw$error;$found=[];}
  $active=($found['known']??false)===true?$found['active']:null;
  if($active===true)return['MAINTENANCE_BUSY','a scrub is running on '.$path];
  if($active!==false)return['STATE_UNKNOWN','the scrub state of '.$path.' cannot be read'];
 }
 return null;
}
function btrdPlanCursor(array $ctx,string $id,int $revision): array {
 $cursor=btrdStateReadOptional($ctx,'maintenance-cursor',$id)??['schema'=>1,'definition_revision'=>$revision,'seen_slots'=>[],'last_run'=>0,'pending'=>null,'outcome'=>null,'job_id'=>null,'revision'=>0];
 // A schedule that was saved anew starts without the slot that waited under the old settings.
 if($cursor['definition_revision']!==$revision){$cursor['definition_revision']=$revision;$cursor['pending']=null;unset($cursor['queued']);}
 return$cursor;
}
function btrdPlanCursorSave(array $ctx,string $id,array &$cursor,array &$stored): void {
 if($cursor===$stored)return;$data=$cursor;unset($data['id'],$data['revision']);$cursor=$stored=btrdStateCas($ctx,'maintenance-cursor',$id,$cursor['revision']??0,$data);
}
function btrdPlanEnded(string $code,string $text,int $at): array {return['code'=>$code,'text'=>$text,'at'=>$at];}
/** A queued run whose disk another job or the array took meanwhile: not a failure, its slot waits again. */
function btrdPlanDeferred(array $job,array $busy): array {
 $job['state']='cancelled';$job['error']='SCHEDULE_WAITING';$job['error_message']='The scheduled run waits again: '.$busy[1].'.';return$job;
}
/** The check of the slot once more, right before its queued job starts. */
function btrdPlanHeld(array $ctx,array $job): ?array {
 try{return btrdPlanWaiting($ctx,btrdStateRead($ctx,'maintenance',$job['authorization']['schedule_id']),$job['id']);}
 catch(BTRDException$error){if(str_starts_with($error->errorCode,'RUNTIME_'))throw$error;return['STATE_UNKNOWN','the state of the disks cannot be read'];}
}
/** One schedule of the pass. Returns the job it queued. */
function btrdPlanPass(array $ctx,array $plan,int $now): ?array {
 $id=$plan['id'];$cursor=btrdPlanCursor($ctx,$id,$plan['revision']);$stored=btrdStateReadOptional($ctx,'maintenance-cursor',$id)??[];
 $request=static fn(array $slot): string=>'slot-'.substr(hash('sha256',$id.':'.$slot['key'].(isset($slot['attempt'])?':'.$slot['attempt']:'')),0,64);
 if(is_string($cursor['job_id'])){$job=btrdStateReadOptional($ctx,'jobs',$cursor['job_id']);
  if($job!==null&&$job['state']==='queued'&&($busy=btrdPlanWaiting($ctx,$plan,$job['id']))!==null)$job=btrdJobMerge($ctx,$job['id'],static fn(array $current): ?array=>$current['state']==='queued'?btrdPlanDeferred($current,$busy):null);
  if($job===null)$cursor['job_id']=null;
  elseif(($job['error']??null)==='SCHEDULE_WAITING'){
   // The slot comes back with the days it has waited, unless a newer one took its place.
   if($cursor['pending']===null&&isset($cursor['queued']))$cursor['pending']=['attempt'=>($cursor['queued']['attempt']??0)+1,'code'=>null,'reason'=>null]+$cursor['queued'];
   $cursor['job_id']=null;unset($cursor['queued']);}
  elseif(($ended=btrdMaintenanceOutcome($job))!==null){$cursor['outcome']=btrdPlanEnded($ended['code'],$ended['text'],$ended['at']);$cursor['job_id']=null;unset($cursor['queued']);
   // A balance that moved nothing: with the same numbers the next one would move nothing either.
   if($ended['code']==='completed'&&isset($cursor['numbers'],$ended['moved'])){if((string)$ended['moved']==='0')$cursor['idle']=$cursor['numbers'];else unset($cursor['idle']);}}}
 // Unraid writes "Started"; anything else than that or nothing is a stop or a start under way, and quiet.
 $started=btrdArrayStarted($ctx);$pending=$cursor['pending'];
 if($pending!==null){
  // A pass that died after it queued the job: the slot has its job, never a second one.
  $old=btrdJobId('maintenance:'.$id,$request($pending));
  if(btrdStateReadOptional($ctx,'jobs',$old)!==null){$cursor['job_id']=$old;$cursor['queued']=$pending;$cursor['outcome']=null;$pending=null;}
  elseif($pending['since']>$now)$pending['since']=$now;
 }
 $definition=['timing'=>$plan['timing'],'enabled'=>true,'created_at'=>$plan['created_at'],'last_run'=>$cursor['last_run'],'seen_slots'=>$cursor['seen_slots']];
 foreach(btrdScheduleDue($definition,$now)['slots']as$slot){
  if($pending!==null)$cursor['outcome']=btrdPlanEnded('missed','Missed: '.($pending['reason']??'it could not be started'),$now)+['slot'=>$pending['key']];
  $pending=['key'=>$slot['key'],'scheduled_at'=>$slot['scheduled_at'],'since'=>$now,'code'=>null,'reason'=>null];
  $cursor['seen_slots']=array_slice(array_values(array_unique([...$cursor['seen_slots'],$slot['key']])),-64);$cursor['last_run']=$slot['scheduled_at'];
 }
 $cursor['pending']=$pending;
 // The slot is saved before anything is done for it.
 btrdPlanCursorSave($ctx,$id,$cursor,$stored);
 if($pending===null||!$started)return null;
 $finish=static function(string $code,string $text)use($ctx,$id,&$cursor,&$stored,$now): void {$cursor['pending']=null;$cursor['outcome']=btrdPlanEnded($code,$text,$now);btrdPlanCursorSave($ctx,$id,$cursor,$stored);};
 // Missed only when this very pass has found a reason to wait again: a server that was off for a week runs it late.
 $wait=static function(string $code,string $reason)use($ctx,$id,&$cursor,&$stored,$now): void {$cursor['pending']['code']=$code;$cursor['pending']['reason']=$reason;
  if($now-max($cursor['pending']['since'],btrdStateReadOptional($ctx,'runtime','stop')['changed']??0)>=BTRD_PLAN_WAIT_SECONDS){$cursor['outcome']=btrdPlanEnded('missed','Missed: '.$reason,$now)+['slot'=>$cursor['pending']['key']];$cursor['pending']=null;}
  btrdPlanCursorSave($ctx,$id,$cursor,$stored);};
 $type=$plan['type'];$external=btrdPlanUnraid($ctx,$type,$plan['mountpoint']);
 if($external==='active'){$finish('skipped','Skipped: Unraid has its own schedule');return null;}
 if($external==='unknown'){$wait('STATE_UNKNOWN',"Unraid's own schedules cannot be read");return null;}
 if(($busy=btrdPlanWaiting($ctx,$plan))!==null){$wait(...$busy);return null;}
 try{
  $filesystem=null;foreach(btrdInventoryOf($ctx,[$plan['ref']])['filesystems']as$row)if($row['fsid']===$plan['fsid'])$filesystem=$row;
  if($filesystem===null){$wait('FILESYSTEM_ABSENT','the filesystem is not mounted');return null;}
  $ref=$filesystem['root_ref'];
  // Another filesystem under the same UUID, or mounted elsewhere: the confirmation was not for this.
  if(!btrdRecoveryStableMatch($ref,$plan['ref'])||btrdShownMount($ref)!==btrdShownMount($plan['ref'])||isset($plan['root_uuid'],$filesystem['root']['uuid'])&&$filesystem['root']['uuid']!==$plan['root_uuid']){
   $off=$plan;unset($off['id'],$off['revision'],$off['grant']);$off['enabled']=false;$off['off_reason']='The disk at '.$plan['mountpoint'].' is not the one this schedule was confirmed for. Review it and turn it on again.';
   btrdStateCas($ctx,'maintenance',$id,$plan['revision'],$off);$finish('skipped','Skipped: the disk changed');return null;}
  $scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];$payload=[];
  if($type==='balance'){
   $advice=btrdBalanceAdvice(btrdDiagnostics($ctx,$filesystem));
   if($advice['verdict']!=='needed'){$finish('skipped','Skipped: '.match($advice['verdict']){'not-needed'=>'not needed','no-help'=>'a balance would not help, the space is really used',default=>lcfirst(rtrim($advice['text'],'.'))});return null;}
   $numbers=[$advice['allocated'],$advice['used']];
   if(isset($cursor['idle'])&&(float)$cursor['idle'][0]===$numbers[0]&&abs($numbers[1]-(float)$cursor['idle'][1])<1073741824){$finish('skipped','Skipped: a balance would not help, the last one moved nothing and the numbers have not changed');return null;}
   $filters=btrdBalanceFilters(BTRD_PLAN_BALANCE);$check=btrdBalancePlan($ctx,'start',$scope,$filters);$payload=['balance'=>$filters];
  }else$check=btrdScrubPlan($ctx,'start',$scope);
  if(!$check['ok']){$wait($check['code'],(string)($check['evidence']['reason']??btrdReasonWords($check['code'])));return null;}
  if(!btrdGrantCheck($ctx,$plan,$plan['scope'])['ok']){$wait('GRANT_CHANGED','the confirmation no longer matches; turn the schedule off and on');return null;}
  $job=btrdEnqueue($ctx,$type.'-start',['scope'=>$scope,'definition_revision'=>$plan['revision'],'schedule_id'=>$id,'request_id'=>$request($pending),'payload'=>$payload,'grant'=>$plan['grant']]);
 }catch(BTRDException$error){
  if(str_starts_with($error->errorCode,'RUNTIME_')||$error->errorCode==='STATE_CONFLICT')throw$error;$wait($error->errorCode,lcfirst(rtrim(btrdReasonWords($error->errorCode,$error->getMessage()),'.')));return null;
 }
 if($type==='balance')$cursor['numbers']=$numbers;$cursor['queued']=$cursor['pending'];$cursor['pending']=null;$cursor['job_id']=$job['id'];$cursor['outcome']=null;btrdPlanCursorSave($ctx,$id,$cursor,$stored);return$job;
}
/** The maintenance part of the pass. One schedule that fails does not stop the next. */
function btrdPlanTick(array $ctx,int $now): array {
 $jobs=[];$failed=null;
 foreach(btrdPlanEnabled($ctx)as$plan){
  try{if(($job=btrdPlanPass($ctx,$plan,$now))!==null)$jobs[]=$job;}
  catch(BTRDException$error){if(str_starts_with($error->errorCode,'RUNTIME_'))throw$error;if($error->errorCode!=='STATE_CONFLICT'){error_log('BTRD_SCHEDULE_FAILED '.$plan['id'].' '.$error->errorCode);$failed??=$error;}}
 }
 if($failed!==null)throw$failed;return$jobs;
}
/** A queued job of a schedule, before it runs or is enqueued: still on, same revision, same disk. */
function btrdPlanGrantProblem(array $ctx,string $id,int $revision,array $scope): ?string {
 $plan=btrdStateReadOptional($ctx,'maintenance',$id);if($plan===null||($plan['enabled']??false)!==true)return'TURNED_OFF';
 $ref=$scope['objects'][0]??[];
 return$plan['revision']===$revision&&btrdGrantCheck($ctx,$plan,$plan['scope'])['ok']&&btrdRecoveryStableMatch($ref,$plan['ref'])&&btrdShownMount($ref)===btrdShownMount($plan['ref'])?null:'GRANT_CHANGED';
}
/** A schedule whose slot was missed, for the overview and one notification. */
function btrdPlanIssues(array $ctx): array {
 $issues=[];try{foreach(btrdPlanEnabled($ctx)as$plan){$outcome=btrdStateReadOptional($ctx,'maintenance-cursor',$plan['id'])['outcome']??null;if(($outcome['code']??null)!=='missed')continue;
  $text=$plan['mountpoint'].': the scheduled '.$plan['type'].' was missed: '.lcfirst(substr($outcome['text'],8)).'.';
  $issues[]=['key'=>$plan['fsid'].':maintenance-missed:'.$plan['type'],'code'=>'MAINTENANCE_MISSED','message'=>$text,'mark'=>$plan['id'].':missed:'.($outcome['slot']??$outcome['at']),'severity'=>'warning'];}}
 catch(BTRDException$error){error_log('BTRD_SCHEDULE_ISSUES '.$error->errorCode);}
 return$issues;
}
/** What the Maintenance cards show: the schedules, what Unraid schedules itself and how the last runs ended. */
function btrdPlanView(array $ctx): array {
 $now=($ctx['clock'])();$plans=[];
 foreach(btrdStateList($ctx,'maintenance')as$plan){
  $cursor=btrdPlanCursor($ctx,$plan['id'],$plan['revision']);$outcome=$cursor['outcome'];$running=false;
  if(is_string($cursor['job_id'])&&($job=btrdStateReadOptional($ctx,'jobs',$cursor['job_id']))!==null){$ended=btrdMaintenanceOutcome($job);$running=$ended===null&&$job['state']!=='queued'&&($job['error']??null)!=='SCHEDULE_WAITING';$outcome=$ended===null?null:btrdPlanEnded($ended['code'],$ended['text'],$ended['at']);}
  $next=null;$problem=$plan['off_reason']??null;
  if($plan['enabled'])try{btrdTimezoneRequire($plan['timing']['timezone']);$next=btrdScheduleNext(['timing'=>$plan['timing'],'created_at'=>$plan['created_at'],'last_run'=>$cursor['last_run'],'seen_slots'=>$cursor['seen_slots']],$now);
   if($cursor['last_run']>$now)$problem='The clock was set back: the next run waits until '.date('Y-m-d H:i',$cursor['last_run']).' has passed.';}
  catch(BTRDException$error){$problem=$error->getMessage();}
  $plans[]=['id'=>$plan['id'],'fsid'=>$plan['fsid'],'ref'=>$plan['ref'],'mountpoint'=>$plan['mountpoint'],'type'=>$plan['type'],'enabled'=>$plan['enabled'],'revision'=>$plan['revision'],'timing'=>$plan['timing'],'next_run'=>$next,'running'=>$running,
   'waiting'=>$plan['enabled']&&isset($cursor['pending']['reason'])?['reason'=>$cursor['pending']['reason'],'since'=>$cursor['pending']['since']]:null,'last'=>$outcome===null?null:['code'=>$outcome['code'],'text'=>$outcome['text'],'at'=>$outcome['at']],'problem'=>$problem];
 }
 $unraid=[];foreach(btrdCheckGroups()as$group){$fsid=btrdMountFsid($ctx,$group);if($fsid===null)continue;foreach(BTRD_PLAN_TYPES as$type)if(btrdPlanUnraid($ctx,$type,$group['path'])==='active')$unraid[$fsid][]=$type;}
 $runs=[];foreach(btrdStateList($ctx,'jobs')as$job){
  if(!preg_match('/^(scrub|balance)-(start|resume|cancel)$/D',$job['type'],$match)||($ended=btrdMaintenanceOutcome($job))===null)continue;$fsid=$job['scope']['objects'][0]['fsid']??null;
  if($match[2]!=='cancel'&&$fsid!==null&&$ended['at']>=($runs[$fsid][$match[1]]['at']??0))$runs[$fsid][$match[1]]=['text'=>$ended['text'],'at'=>$ended['at'],'severity'=>$ended['severity']];}
 return['schedules'=>$plans,'unraid'=>(object)$unraid,'runs'=>(object)$runs,'server_timezone'=>date_default_timezone_get()];
}

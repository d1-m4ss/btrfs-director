import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime,scenario} from '../php-runtime.mjs';

// Destructive Mode, as in ZFS Director: off until it is turned on in Settings; checked at review, execution and in the worker.
const helper=createHash('sha256').update('verified').digest('hex');
const fixture={settings:{native_helper:'/helper',helper_sha256:helper,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}};
const prelude=`
$GLOBALS['seen']=[];
$ctx['process']=static function(array $argv,string $input){
 if($argv[0]==='/usr/bin/docker')return['exit'=>0,'stdout'=>''];$r=json_decode($input,true);$op=$r['operation'];$GLOBALS['seen'][]=$op;
 $identity=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'5','ro'=>false,'mount_id'=>'31','path_token'=>'','ino'=>'256'];
 $data=match($op){'identity'=>['identity'=>$identity],'list'=>['identity'=>$identity,'complete'=>true,'subvolumes'=>[]],
  'directory-plan'=>['identity'=>['ino'=>'900','subvol_id'=>'5'],'entries'=>3,'bytes'=>12,'empty'=>false,'hardlinks_outside'=>0,'fifos'=>0,'sockets'=>0,'journal_sha256'=>str_repeat('d',64),'journal_base64'=>base64_encode("{}\\n")],
  default=>['verified'=>true]};
 return['schema'=>1,'operation'=>$op,'ok'=>true,'data'=>$data];};
$ctx['busy_scan']=static fn(array $paths)=>['devs'=>[1],'self'=>'mnt:[1]','mountinfo'=>['mnt:[1]'=>(string)file_get_contents('/proc/self/mountinfo')],'processes'=>[],'loops'=>[],'warnings'=>[]];
$ctx['drain_start']=static fn()=>[];
$ctx=btrdRegisterHandlers($ctx);
$mode=static fn(bool $on)=>btrdHttpMutation('preferences_save',['destructive_mode'=>$on],$ctx);
$move=static fn()=>['action'=>'movedirectory','ref'=>btrdInventory($ctx)['filesystems'][0]['root_ref'],'path_token'=>btrdPathTokenEncode('share/data'),'destination_token'=>btrdPathTokenEncode('share/moved')];
$code=static function(callable $call){try{$call();return'accepted';}catch(BTRDException$e){return$e->errorCode.' '.$e->getMessage();}};
`;
const php=script=>scenario(prelude+script,fixture);
const off='DESTRUCTIVE_MODE_OFF Destructive Mode is disabled. Enable it in Settings before this operation.';
const gated=['delete','delete-snapshots','rollback','movedirectory','deletedirectory','cleanupmutation','convertdirectory','resumeconversion','convert','restore','device-add','device-remove','device-replace','stop_processes'];

test('the mode is off by default and after an upgrade, is validated and saved, and the page is told what it gates',async()=>{
 const out=await php(`
  btrdStateWrite($ctx,'preferences','alerts',['schema'=>1,'notifications_enabled'=>true,'space_warning_percent'=>70,'space_critical_percent'=>80,'snap_max_days_alert'=>3]);
  $first=btrdPreferences($ctx);$bad=$code(static fn()=>btrdHttpMutation('preferences_save',['destructive_mode'=>1],$ctx));
  $on=$mode(true);$other=btrdHttpMutation('preferences_save',['job_retention_days'=>9],$ctx);$read=btrdHttpRead('preferences',[],$ctx);$back=$mode(false);
  $audit=array_values(array_filter(array_column(btrdStateRead($ctx,'audit','events')['entries'],'event'),static fn($e)=>($e['id']??null)==='safety'));
  return compact('first','bad','on','other','read','back','audit');`);
 assert.equal(out.first.destructive_mode,false);assert.equal(out.first.space_warning_percent,70);
 assert.equal(out.bad,'INVALID_INPUT Destructive Mode must be enabled or disabled');
 assert.equal(out.on.destructive_mode,true);assert.equal(out.other.destructive_mode,true);assert.equal(out.read.destructive_mode,true);assert.equal(out.back.destructive_mode,false);
 assert.deepEqual([...out.first.destructive_actions].sort(),[...gated].sort());
 assert.deepEqual(out.first.destructive_shrink_actions,['device-resize']);
 assert.deepEqual(out.audit.map(e=>e.destructive_mode),[true,false]);
});

test('every gated action is refused while the mode is off, before anything is read; the others are not',async()=>{
 const out=await php(`$ask=static fn($action)=>$code(static fn()=>btrdHttpMutation('review',['action'=>$action,'ref'=>['kind'=>'none']],$ctx));
  $run=static fn($action)=>$code(static fn()=>btrdHttpMutation('execute',['token'=>str_repeat('a',48).'.'.str_repeat('b',64),'action'=>$action,'payload'=>['action'=>$action,'ref'=>['kind'=>'none']]],$ctx));
  $names=['delete','delete-snapshots','rollback','movedirectory','deletedirectory','cleanupmutation','convertdirectory','resumeconversion','convert','restore','device-add','device-remove','device-replace'];
  $review=array_map($ask,array_combine($names,$names));$execute=array_map($run,array_combine($names,$names));
  $stop=$code(static fn()=>btrdHttpMutation('stop_processes',['action'=>'delete','ref'=>[],'processes'=>[]],$ctx));
  $read=$GLOBALS['seen'];
  $open=['create','snapshot','clone','rename','protect','unprotect','properties','acl','quota','archive','scrub-start','scrub-cancel','balance-start','balance-cancel','defrag','replace-cancel','cancelconversion'];
  $rest=array_map($ask,array_combine($open,$open));
  $mode(true);$enabled=array_map($ask,array_combine($names,$names));
  return compact('review','execute','stop','read','rest','enabled');`);
 for(const [action,answer] of Object.entries(out.review))assert.equal(answer,off,action);
 for(const [action,answer] of Object.entries(out.execute))assert.equal(answer,off,action);
 assert.equal(out.stop,off);assert.deepEqual(out.read,[]);
 for(const [action,answer] of Object.entries(out.rest))assert.doesNotMatch(answer,/^DESTRUCTIVE_MODE_OFF/,action);
 for(const [action,answer] of Object.entries(out.enabled))assert.doesNotMatch(answer,/^DESTRUCTIVE_MODE_OFF/,action);
});

test('turned off after the review: the confirmation is refused and no job is made',async()=>{
 const out=await php(`$mode(true);$request=$move();$review=btrdHttpMutation('review',$request,$ctx);$mode(false);
  $answer=$code(static fn()=>btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'movedirectory','payload'=>$request],$ctx));
  return['token'=>is_string($review['token']),'answer'=>$answer,'jobs'=>count(btrdStateList($ctx,'jobs'))];`);
 assert.equal(out.token,true);assert.equal(out.answer,off);assert.equal(out.jobs,0);
});

test('turned off after queueing: the worker does not start the job, and a confirmation sent again only shows it',async()=>{
 const out=await php(`$mode(true);$request=$move();$review=btrdHttpMutation('review',$request,$ctx);
  $send=['token'=>$review['token'],'action'=>'movedirectory','payload'=>$request];$queued=btrdHttpMutation('execute',$send,$ctx)['job'];
  $mode(false);$GLOBALS['seen']=[];$job=btrdWork($ctx,$queued['id']);$again=btrdHttpMutation('execute',$send,$ctx)['job'];
  return compact('queued','job','again')+['seen'=>$GLOBALS['seen']];`);
 assert.equal(out.queued.state,'queued');
 assert.equal(out.job.state,'failed');assert.equal(out.job.error,'DESTRUCTIVE_MODE_OFF');assert.equal(out.job.error_message,off.slice('DESTRUCTIVE_MODE_OFF '.length));
 assert.equal(out.again.id,out.job.id);assert.equal(out.seen.includes('directory-move'),false);
 assert.equal(out.job.stages.some(s=>s.name==='execution_intent'),false);
});

test('a job that already runs finishes although the mode is turned off',async()=>{
 const out=await php(`$mode(true);$request=$move();$review=btrdHttpMutation('review',$request,$ctx);
  $queued=btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'movedirectory','payload'=>$request],$ctx)['job'];
  $handler=$ctx['handlers']['movedirectory'];$ctx['handlers']['movedirectory']=static function($context,$job)use($handler,$mode){$mode(false);return$handler($context,$job);};
  return btrdWork($ctx,$queued['id']);`);
 assert.equal(out.state,'completed');
});

test('a device resize is gated only when it shrinks; an unknown size counts as shrinking',async()=>{
 const out=await php(`$ask=static fn(array $plan)=>$code(static fn()=>btrdDestructiveGuard($ctx,'device-resize',$plan?['device_plan'=>$plan]:[]));
  $current=['current'=>['total_bytes'=>'1000000000']];
  return['shrink'=>$ask($current+['size'=>'500000000']),'grow'=>$ask($current+['size'=>'1000000000']),'max'=>$ask($current+['size'=>'max']),'unknown'=>$ask(['size'=>'500000000']),'none'=>$ask([])];`);
 assert.equal(out.shrink,off);assert.equal(out.grow,'accepted');assert.equal(out.max,'accepted');assert.equal(out.unknown,off);assert.equal(out.none,off);
});

// A shrink is known only from its plan, which HTTP review and execute make: both have to ask the mode about it.
// The plan itself is put in by name; reading a real one needs a whole server of disks.
async function shrinking(script){
 const php=await runtime();try{
  const file='/app/src/include/BTRDDevices.php',source=php.readFileAsText(file);assert.ok(source.includes('function btrdDevicePlan('));
  php.writeFile(file,source.replace('function btrdDevicePlan(','function fixtureOriginal_btrdDevicePlan(')+"\nfunction btrdDevicePlan(array $ctx,string $action,array $scope,array $input=[]): array {return btrdOutcome(true,'DEVICE_PLANNED',['action'=>$action,'mountpoint'=>'/mnt/pool','fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','devid'=>$input['devid'],'size'=>$input['size'],'current'=>['total_bytes'=>'1000000000']]);}\n");
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture:{...fixture,script:prelude+script}}));
  const parsed=JSON.parse((await php.run({scriptPath:'/app/php-runner.php'})).text);if(parsed.error)throw new Error(parsed.error.code+' '+parsed.error.message);return parsed.result;
 }finally{php.exit();}
}

test('shrinking a device with the mode off is refused at HTTP review and at execute; growing is not',async()=>{
 const out=await shrinking(`
  $request=static fn(string $size)=>['action'=>'device-resize','ref'=>btrdInventory($ctx)['filesystems'][0]['root_ref'],'device'=>['devid'=>'1','size'=>$size]];
  $shrink=$request('500000000');$reviewOff=$code(static fn()=>btrdHttpMutation('review',$shrink,$ctx));
  $grow=$code(static fn()=>btrdHttpMutation('review',$request('2000000000'),$ctx));
  // Reviewed while the mode was on, confirmed after it was turned off.
  $mode(true);$review=btrdHttpMutation('review',$shrink,$ctx);$mode(false);
  $executeOff=$code(static fn()=>btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'device-resize','payload'=>$shrink],$ctx));
  return ['review'=>$reviewOff,'grow'=>$grow,'execute'=>$executeOff,'jobs'=>count(btrdStateList($ctx,'jobs'))];`);
 assert.deepEqual(out,{review:off,grow:'accepted',execute:off,jobs:0});
});

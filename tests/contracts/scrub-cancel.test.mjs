import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// A scrub is cancelled only while the helper that runs the recorded job's "btrfs scrub start -B" is alive: the kernel
// runs one scrub per device, so that scrub is the plugin's. A scrub started by Unraid or a console is left alone.
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const boot='dddddddd-dddd-dddd-dddd-dddddddddddd';
const mount={boot_id:boot,mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
const scope={objects:[ref],targets:[],exclusions:[]};
const identity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const found=[reply('identity',{identity}),reply('list',{identity,complete:true,subvolumes:[]})];
const status=(active,ours,text='running')=>reply('scrub-status',{exit:0,kernel_active:active,director_process:ours,output_base64:Buffer.from(`Status:           ${text}`).toString('base64')});
const cancelled=(owned=true)=>reply('scrub-cancel',{exit:0,owned,cancelled:owned,kernel_active:!owned});
const fixture=(...results)=>({files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 process_results:results});
const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
const owned={pid:123,pgid:123,boot_id:boot,start_time:'20',job_id:'scrubber'};
const job=(over={})=>({schema:1,id:'scrubber',type:'scrub-start',state:'running',scope,stages:[],retained:[],payload:{},authorization:{kind:'review'},process:owned,...over});
const record=(over={})=>({schema:1,owner_job_id:'scrubber',fsid,filesystem:ref,...over});
const operations=`array_map(static fn($call)=>json_decode($call[1],true),$GLOBALS['btrd_test_calls'])`;
const seed=(jobRow,recordRow=record())=>`btrdStateCas($ctx,'scrubs','${fsid}',0,${php(recordRow)});btrdStateCas($ctx,'jobs',${php(jobRow.id)},0,${php(jobRow)});`;
const cancelScript=(jobRow,recordRow)=>`${seed(jobRow,recordRow)}
 $killed=0;$ctx['process_probe']=static fn()=>${php(owned)};$ctx['cancel_process']=static function()use(&$killed){$killed++;return ['ok'=>true];};
 $done=btrdCancel($ctx,'${jobRow.id}');
 return ['state'=>$done['state'],'requested'=>$done['cancel_requested']??false,'killed'=>$killed,'stages'=>array_column($done['stages'],'name'),'operations'=>${operations}];`;
const ops=out=>out.operations.map(call=>call.operation);

test('cancelling the own scrub asks the kernel, and the worker is left to finish',async()=>{
 const out=await scenario(cancelScript(job()),fixture(...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.equal(out.state,'cancelled',JSON.stringify(out));assert.equal(out.killed,0);
 assert.deepEqual(ops(out),['identity','list','scrub-status','scrub-cancel','scrub-status']);
 assert.equal(out.operations[3].payload.owner_job_id,'scrubber');assert.ok(out.stages.includes('scrub-kernel-idle'));
});
test('a resumed scrub is cancelled under the owner that started it',async()=>{
 const out=await scenario(cancelScript(job({type:'scrub-resume'}),record({owner_job_id:'first',active_job_id:'scrubber'})),fixture(...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.equal(out.state,'cancelled',JSON.stringify(out));assert.equal(out.operations[3].payload.owner_job_id,'first');
});
// A refusal because somebody else holds a disk changes nothing: the job goes on, and Cancel can be asked again.
const refusedScript=(jobRow,then='',more='')=>`${seed(jobRow)}
 $killed=0;$ctx['process_probe']=static fn()=>${php(owned)};$ctx['cancel_process']=static function()use(&$killed){$killed++;return ['ok'=>true];};$code=null;$why=null;
 try{btrdCancel($ctx,'scrubber');}catch(BTRDException $e){$code=$e->errorCode;$why=$e->getMessage();}
 $job=btrdStateRead($ctx,'jobs','scrubber');${then}
 return [${more}'code'=>$code,'why'=>$why,'state'=>$job['state'],'requested'=>$job['cancel_requested']??false,'killed'=>$killed,'operations'=>${operations}];`;
test('a kernel scrub that the recorded process does not run is never cancelled',async()=>{
 const out=await scenario(refusedScript(job()),fixture(...found,status(true,false)));
 assert.deepEqual([out.code,out.state,out.requested,out.killed],['SCRUB_CANCEL_SHARED','running',false,0],JSON.stringify(out));assert.ok(!ops(out).includes('scrub-cancel'));
});
test('a record of another boot proves nothing',async()=>{
 const old=record({filesystem:{...ref,mount_identity:{...mount,boot_id:'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'}}});
 const out=await scenario(cancelScript(job(),old),fixture(...found,status(true,true),cancelled()));
 assert.equal(out.state,'recovery_required',JSON.stringify(out));assert.ok(!ops(out).includes('scrub-cancel'));
});
test('a scrub that ended by itself is left to its worker: cancel takes its request back',async()=>{
 const out=await scenario(cancelScript(job({stages:[{name:'scrub-returned',time:1,evidence:{exit:0}}]})),fixture());
 assert.equal(out.state,'running',JSON.stringify(out));assert.equal(out.requested,false);assert.equal(out.killed,0);assert.deepEqual(ops(out),[]);
});
test('a worker that has not started its scrub yet is stopped, and the kernel is looked at once more',async()=>{
 const out=await scenario(cancelScript(job()),fixture(...found,status(false,false,'finished'),...found,status(false,false,'finished')));
 assert.equal(out.state,'cancelled',JSON.stringify(out));assert.equal(out.killed,1);assert.deepEqual(ops(out),['identity','list','scrub-status','identity','list','scrub-status']);
});
test('an array stop cancels the own scrub, also when its worker died',async()=>{
 const out=await scenario(`${seed(job({state:'recovery_required'}))}
  $ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};
  $stopped=btrdScrubStopRecoveries($ctx);return ['stopped'=>$stopped,'operations'=>${operations}];`,fixture(...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.deepEqual(out.stopped,['scrubber'],JSON.stringify(out));assert.ok(ops(out).includes('scrub-cancel'));
});
// The pool was unmounted and mounted again since the scrub began: another mount id, the same filesystem.
const before=(subvol_id='5')=>{const old={...ref,subvol_id,mount_identity:{...mount,mount_id:'12'}};return[over=>job({scope:{...scope,objects:[old]},...over}),record({filesystem:old})];};
for(const [name,state,active,subvolume] of [['interrupted','recovery_required',false],['still recorded as running','running',false],['interrupted, with its scrub going on','recovery_required',true],['interrupted, mounted by another subvolume now','recovery_required',false,'300']])
 test('an array stop asks a filesystem that was mounted anew about its scrub: '+name,async()=>{
  const seen=[...found,...active?[status(true,true),cancelled(),status(false,false,'aborted')]:[status(false,false,'finished')]];
  const out=await scenario(`${seed(before(subvolume)[0]({state}),before(subvolume)[1])}
   $ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};$code=null;
   try{btrdRuntimeStopOwned($ctx);}catch(BTRDException $e){$code=$e->errorCode.' '.$e->getMessage();}
   $job=btrdStateRead($ctx,'jobs','scrubber');return ['code'=>$code,'state'=>$job['state'],'stages'=>array_column($job['stages'],'name'),'operations'=>${operations}];`,fixture(...state==='running'?found:[],...seen));
  assert.equal(out.code,null,JSON.stringify(out));assert.equal(out.state,'recovery_required');assert.ok(out.stages.includes('scrub-kernel-idle'));
  assert.equal(ops(out).includes('scrub-cancel'),active);
 });
test('an array stop passes over a running scrub job whose pool is mounted nowhere',async()=>{
 const base=fixture();const out=await scenario(`${seed(job())}mkdir('/fx/btrfs/features',0755,true);$ctx['paths']['btrfs_sys']='/fx/btrfs';
  $ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};$code=null;
  try{btrdRuntimeStopOwned($ctx);}catch(BTRDException $e){$code=$e->errorCode;}return [$code,btrdStateRead($ctx,'jobs','scrubber')['state']];`,{...base,files:{...base.files,'/proc/self/mountinfo':''}});
 assert.deepEqual(out,[null,'recovery_required']);
});
test('an array stop waits for a rollback that works, not for one whose worker is gone',async()=>{
 const run=alive=>scenario(`btrdStateCas($ctx,'jobs','scrubber',0,${php(job({type:'rollback'}))});
  $ctx['process_probe']=static function()use(&$ctx){${alive?`return ${php(owned)};`:"btrdFail('PROCESS_GONE','gone');"}};$code=null;
  try{btrdRuntimeStopOwned($ctx);}catch(BTRDException $e){$code=$e->errorCode;}return [$code,btrdStateRead($ctx,'jobs','scrubber')['state']];`,fixture());
 assert.deepEqual(await run(true),['ROLLBACK_NOT_CANCELLABLE','running']);assert.deepEqual(await run(false),[null,'running']);
});
test('an array stop does not fail over a scrub that ended with its killed worker',async()=>{
 const out=await scenario(`${seed(job())}
  $ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};$code=null;
  try{btrdRuntimeStopOwned($ctx);}catch(BTRDException $e){$code=$e->errorCode;}
  return ['code'=>$code,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,fixture(...found,status(false,false,'interrupted'),...found,status(false,false,'interrupted')));
 assert.deepEqual(out,{code:null,state:'recovery_required'});
});
test('a foreign scrub beside an interrupted job of ours does not stop the array stop',async()=>{
 const out=await scenario(`${seed(job({state:'recovery_required'}))}
  return ['stopped'=>btrdScrubStopRecoveries($ctx),'operations'=>${operations}];`,fixture(...found,status(true,false),...found,status(true,false)));
 assert.deepEqual(out.stopped,[],JSON.stringify(out));assert.ok(!ops(out).includes('scrub-cancel'));
});
// The kernel cancels all scrubs of a filesystem together: what else holds a disk is named, and nothing is cancelled.
const held=(data)=>reply('scrub-cancel',{exit:0,owned:true,cancelled:false,kernel_active:true,replace:false,foreign:[],...data});
for(const [name,data,words] of [['a foreign scrub on one device',{foreign:[1]},/did not start runs on device 1 .*none was cancelled/],['a running device replace',{replace:true},/device replace is running .*nothing was cancelled/]]){
 test(`cancel and the array stop beside ${name}`,async()=>{
  // Refused, the job stays running with no request; asked again after the other operation ended, it is cancelled.
  const out=await scenario(refusedScript(job(),"try{$second=btrdCancel($ctx,'scrubber')['state'];}catch(BTRDException $e){$second=$e->errorCode;}","'second'=>$second,"),
   fixture(...found,status(true,true),held(data),...found,status(true,true),cancelled(),status(false,false,'aborted')));
  assert.deepEqual([out.code,out.state,out.requested,out.killed,out.second],['SCRUB_CANCEL_SHARED','running',false,0,'cancelled'],JSON.stringify(out));assert.match(out.why,words);
  const stop=await scenario(`${seed(job())}
   $ctx['process_probe']=static fn()=>${php(owned)};$first=btrdRuntimeStopOwned($ctx);$again=btrdRuntimeStopShared($ctx);
   return ['first'=>$first,'again'=>$again,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,fixture(...found,status(true,true),held(data),...found,status(true,true),cancelled(),status(false,false,'aborted')));
  assert.match(stop.first??'',words,JSON.stringify(stop));assert.deepEqual([stop.again,stop.state],[null,'cancelled']);
 });
}
// The Scrub cancel button runs a job of its own: it fails with the reason, and the owner keeps no request.
for(const [name,data,code,words] of [['a foreign scrub',{foreign:[2]},'SCRUB_CANCEL_SHARED',/device 2 /],['a scrub that is not ours',{owned:false},'SCRUB_CANCEL_UNAVAILABLE',/not started by BTRFS Director/]]){
 test(`the Scrub cancel job beside ${name} fails and changes nothing`,async()=>{
  const out=await scenario(`${seed(job())}
   btrdStateCas($ctx,'jobs','canceller',0,${php(job({id:'canceller',type:'scrub-cancel'}))});$ctx['active_job']='canceller';
   $done=btrdScrub($ctx,btrdStateRead($ctx,'jobs','canceller'));$owner=btrdStateRead($ctx,'jobs','scrubber');
   return ['ok'=>$done['ok'],'code'=>$done['code'],'effect'=>$done['effect']??null,'message'=>$done['message']??'','owner'=>$owner['state'],'requested'=>$owner['cancel_requested']??false];`,fixture(...found,status(true,true),held(data)));
  assert.deepEqual([out.ok,out.code,out.effect,out.owner,out.requested],[false,code,false,'running',false],JSON.stringify(out));assert.match(out.message,words);
 });
}

// Another Cancel holds the control lock for a moment: that is no verdict about the scrub.
const refusal=(code)=>({schema:1,ok:false,operation:'scrub-cancel',error:{code,message:code}});
const gone="$ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};";
test('a Cancel that meets another one leaves the job running, and the array stop asks again',async()=>{
 const out=await scenario(refusedScript(job(),"$second=btrdCancel($ctx,'scrubber')['state'];","'second'=>$second,"),
  fixture(...found,status(true,true),refusal('BUSY'),...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.deepEqual([out.code,out.state,out.requested,out.second],['BUSY','running',false,'cancelled'],JSON.stringify(out));
 const stop=await scenario(`${seed(job())}
  $ctx['process_probe']=static fn()=>${php(owned)};$first=btrdRuntimeStopOwned($ctx);$again=btrdRuntimeStopShared($ctx);
  return ['first'=>$first,'again'=>$again,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,fixture(...found,status(true,true),refusal('BUSY'),...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.equal(typeof stop.first,'string',JSON.stringify(stop));assert.deepEqual([stop.again,stop.state],[null,'cancelled']);
});
test('a killed worker beside a foreign scrub: the array stop waits for the other scrub instead of failing',async()=>{
 const out=await scenario(`${seed(job())}${gone}
  $first=btrdRuntimeStopOwned($ctx);$again=btrdRuntimeStopShared($ctx);return ['first'=>$first,'again'=>$again,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,
  fixture(...found,status(true,true),held({foreign:[1]}),...found,status(true,true),held({foreign:[1]}),...found,status(true,true),cancelled(),status(false,false,'aborted')));
 assert.match(out.first??'',/device 1 /,JSON.stringify(out));assert.deepEqual([out.again,out.state],[null,'recovery_required']);
});
test('the own scrub that ends while a foreign one goes on is left to its worker',async()=>{
 const out=await scenario(refusedScript(job()),fixture(...found,status(true,true),held({owned:false})));
 assert.deepEqual([out.code,out.state,out.requested,out.killed],['SCRUB_CANCEL_SHARED','running',false,0],JSON.stringify(out));
});
test('a filesystem that refuses does not keep the next one from being asked',async()=>{
 const out=await scenario(`${seed(job())}
  btrdStateCas($ctx,'jobs','scrubber2',0,${php(job({id:'scrubber2'}))});$ctx['process_probe']=static fn()=>${php(owned)};
  $again=btrdRuntimeStopShared($ctx);return ['again'=>$again,'states'=>[btrdStateRead($ctx,'jobs','scrubber')['state'],btrdStateRead($ctx,'jobs','scrubber2')['state']]];`,
  fixture(...found,status(true,true),held({foreign:[1]}),...found));
 // The second job has no scrub record here: being judged at all shows that it was asked.
 assert.match(out.again??'',/device 1 /,JSON.stringify(out));assert.deepEqual(out.states,['running','recovery_required']);
});
test('a killed worker whose scrub is over does not fail the array stop because of a foreign scrub',async()=>{
 const out=await scenario(`${seed(job())}${gone}
  $first=btrdRuntimeStopOwned($ctx);$row=btrdStateRead($ctx,'jobs','scrubber');return ['first'=>$first,'state'=>$row['state'],'error'=>$row['error']??null];`,
  fixture(...found,status(true,false),...found,status(true,false)));
 assert.deepEqual(out,{first:null,state:'recovery_required',error:'SCRUB_CANCEL_UNAVAILABLE'});
});
test('a scrub that ended for review while another filesystem was asked does not fail the first question of the array stop',async()=>{
 const out=await scenario(`${seed(job())}
  btrdStateCas($ctx,'jobs','another',0,${php(job({id:'another',type:'snapshot'}))});$ctx['cancel_process']=static fn()=>true;
  $ctx['process_probe']=static function()use($ctx){$row=btrdStateRead($ctx,'jobs','scrubber');if($row['state']==='running'){$row['state']='recovery_required';btrdJobSave($ctx,$row);}btrdFail('PROCESS_GONE','gone');};
  try{$first=btrdRuntimeStopOwned($ctx);}catch(BTRDException $e){$first=$e->errorCode;}return ['first'=>$first,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,
  fixture(...found,status(false,false,'finished')));
 assert.deepEqual(out,{first:null,state:'recovery_required'});
});
test('a request that could not be written leaves the live job running and asks nobody',async()=>{
 const out=await scenario(`${seed(job())}
  $clock=$ctx['clock'];$fail=false;$ctx['clock']=static function()use($clock,&$fail){if($fail){$fail=false;btrdFail('STATE_UNAVAILABLE','flash');}return $clock();};
  $ctx['process_probe']=static function()use(&$fail){$fail=true;return ${php(owned)};};$ctx['cancel_process']=static fn()=>['ok'=>true];$code=null;
  try{btrdCancel($ctx,'scrubber');}catch(BTRDException $e){$code=$e->errorCode;}
  return ['code'=>$code,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state'],'operations'=>${operations}];`,fixture());
 assert.deepEqual([out.code,out.state,ops(out)],['STATE_UNAVAILABLE','running',[]],JSON.stringify(out));
});
test('a refused Cancel takes its request back also when the first write fails',async()=>{
 const out=await scenario(`${seed(job())}
  $clock=$ctx['clock'];$fail=true;$ctx['clock']=static function()use($clock,&$fail,&$ctx){if($fail&&(btrdStateRead($ctx,'jobs','scrubber')['cancel_requested']??false)&&count($GLOBALS['btrd_test_calls'])>=4){$fail=false;btrdFail('STATE_UNAVAILABLE','flash');}return $clock();};
  $ctx['process_probe']=static fn()=>${php(owned)};$ctx['cancel_process']=static fn()=>['ok'=>true];$code=null;
  try{btrdCancel($ctx,'scrubber');}catch(BTRDException $e){$code=$e->errorCode;}$row=btrdStateRead($ctx,'jobs','scrubber');
  return ['code'=>$code,'failed'=>!$fail,'state'=>$row['state'],'requested'=>$row['cancel_requested']];`,fixture(...found,status(true,true),held({foreign:[1]})));
 assert.deepEqual(out,{code:'SCRUB_CANCEL_SHARED',failed:true,state:'running',requested:false});
});
test('the array stop asks nobody when its time is nearly over: a live job stays running',async()=>{
 const out=await scenario(`${seed(job())}
  $ctx['process_probe']=static fn()=>${php(owned)};$ctx['execution_deadline']=($ctx['clock'])()+4;
  $again=btrdRuntimeStopShared($ctx);$row=btrdStateRead($ctx,'jobs','scrubber');return ['again'=>$again,'state'=>$row['state'],'requested'=>$row['cancel_requested']??false];`,fixture());
 assert.deepEqual(out,{again:'No time was left to ask for every filesystem',state:'running',requested:false});
});
test('a job that ended between the list and the question does not break the array stop',async()=>{
 const out=await scenario(`${seed(job())}
  // The worker's own end is written while the stop asks.
  $ctx['process_probe']=static function()use($ctx){$row=btrdStateRead($ctx,'jobs','scrubber');$row['state']='recovery_required';btrdJobSave($ctx,$row);return ${php(owned)};};
  $again=btrdRuntimeStopShared($ctx);return ['again'=>$again,'state'=>btrdStateRead($ctx,'jobs','scrubber')['state']];`,fixture(...found,status(false,false,'finished')));
 assert.deepEqual(out,{again:null,state:'recovery_required'});
});
test('a Scrub cancel job without an answer takes its request back only while the scrub is seen running',async()=>{
 for(const [after,requested] of [[status(true,true),false],[status(false,false,'aborted'),true]]){
  const out=await scenario(`${seed(job())}
   btrdStateCas($ctx,'jobs','canceller',0,${php(job({id:'canceller',type:'scrub-cancel'}))});$ctx['active_job']='canceller';$code=null;
   try{btrdScrub($ctx,btrdStateRead($ctx,'jobs','canceller'));}catch(BTRDException $e){$code=$e->errorCode;}
   return ['code'=>$code,'requested'=>btrdStateRead($ctx,'jobs','scrubber')['cancel_requested']??false];`,fixture(...found,status(true,true),refusal('SCRUB_STATE_UNKNOWN'),after));
  assert.deepEqual(out,{code:'SCRUB_STATE_UNKNOWN',requested});
 }
});

for(const [name,answer,code] of [['the own running scrub',status(true,true),'SCRUB_PLANNED'],['a foreign scrub',status(true,false),'SCRUB_CANCEL_UNAVAILABLE'],['no scrub',status(false,false,'finished'),'SCRUB_NOT_RUNNING']]){
 test(`review of Cancel for ${name}`,async()=>{
  const out=await scenario(`return btrdScrubPlan($ctx,'cancel',${php(scope)});`,fixture(...found,answer));
  assert.equal(out.code,code,JSON.stringify(out));assert.equal(out.ok,code==='SCRUB_PLANNED');
 });
}

// The owner's worker records "scrub-returned" while the Scrub cancel job is marking the owner cancelled.
test('the Scrub cancel job does not lose the race with the worker of the scrub it cancelled',async()=>{
 const out=await scenario(`${seed(job())}
  btrdStateCas($ctx,'jobs','canceller',0,${php(job({id:'canceller',type:'scrub-cancel'}))});$ctx['active_job']='canceller';
  $clock=$ctx['clock'];$raced=false;$ctx['clock']=static function()use($ctx,$clock,&$raced){
   if(!$raced&&count($GLOBALS['btrd_test_calls'])>=5){$raced=true;$theirs=btrdStateRead($ctx,'jobs','scrubber');$theirs['stages'][]=['name'=>'scrub-returned','time'=>1,'evidence'=>['exit'=>1]];btrdStateCas($ctx,'jobs','scrubber',$theirs['revision'],$theirs);}
   return $clock();};
  $code=null;try{btrdScrub($ctx,btrdStateRead($ctx,'jobs','canceller'));}catch(BTRDException $e){$code=$e->errorCode;}
  $owner=btrdStateRead($ctx,'jobs','scrubber');
  return ['code'=>$code,'raced'=>$raced,'state'=>$owner['state'],'stages'=>array_column($owner['stages'],'name'),'operations'=>${operations}];`,fixture(...found,status(true,true),cancelled(),status(false,false,'aborted'),
  {schema:1,ok:false,operation:'diagnostics',error:{code:'NATIVE_FAILED',message:'the readback after the save is not this test'}}));
 assert.equal(out.raced,true,JSON.stringify(out));assert.notEqual(out.code,'STATE_CONFLICT',JSON.stringify(out));
 assert.deepEqual([out.state,out.stages],['cancelled',['scrub-returned','scrub-kernel-idle']],JSON.stringify(out));
});

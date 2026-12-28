import assert from 'node:assert/strict';
import test from 'node:test';
import {call,scenario} from '../php-runtime.mjs';
const files={'/hooks/pre.sh':'echo pre\n','/hooks/post.sh':'echo post\n'};
const settings={paths:{hooks:'/hooks'}};
const ok={exit:0,stdout:'done\n',stderr:''};
// Runs the hook bracket around a fake snapshot and returns what happened, in order.
const bracket=(hooks,{snapshotFails=false,setup=''}={})=>`
chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0600);${setup}
$events=[];$out=null;$error=null;
try{$out=btrdHooksAround($ctx,${hooks},'/mnt/pool/app',function()use(&$events){$events[]='snapshot';${snapshotFails?"btrdFail('SNAPSHOT_FAILED','btrbk snapshot did not complete');":''}return'made';},function($name,$evidence)use(&$events){if(!str_ends_with($name,'-intent'))$events[]=[$name,$evidence];});}
catch(BTRDException$e){$error=['code'=>$e->errorCode,'message'=>$e->getMessage()];}
return['events'=>$events,'out'=>$out,'error'=>$error,'argv'=>array_column($GLOBALS['btrd_test_calls'],0),'limits'=>array_column($GLOBALS['btrd_test_calls'],2)];`;
const both="['pre'=>'pre.sh','post'=>'post.sh','timeout'=>30]";
const run=(script,results)=>scenario(script,{files,settings,process_results:results});

test('pre hook, snapshot and post hook run in that order as argument lists',async()=>{
 const r=await run(bracket(both),[ok,ok]);
 assert.equal(r.error,null);assert.equal(r.out.result,'made');assert.equal(r.out.consistency,'application-consistent');assert.equal(r.out.post_failed,null);
 assert.deepEqual(r.events.map(e=>typeof e==='string'?e:e[0]),['hook-pre','snapshot','hook-post']);
 // The script and its arguments follow the wrapper: they stay separate list items, never shell text.
 assert.deepEqual(r.argv[0].slice(0,5),['/usr/bin/timeout','--kill-after=5','30s','/bin/bash','-c']);
 assert.deepEqual(r.argv[0].slice(-3),['/hooks/pre.sh','pre','/mnt/pool/app']);
 assert.deepEqual(r.argv[1].slice(-4),['/hooks/post.sh','post','/mnt/pool/app','created']);
 assert.equal(r.limits[0].timeout,45);
 assert.equal(r.events[0][1].exit,0);assert.equal(r.events[0][1].verified,true);assert.equal(r.events[0][1].log,'done\n');assert.match(r.events[0][1].sha256,/^[a-f0-9]{64}$/);
});
test('a failed pre hook takes no snapshot, still runs the post hook and fails',async()=>{
 const r=await run(bracket(both),[{exit:3,stdout:'',stderr:'database busy\n'},ok]);
 assert.equal(r.error.code,'HOOK_PRE_FAILED');assert.match(r.error.message,/pre\.sh failed with exit code 3\. No snapshot was taken\./);
 assert.deepEqual(r.events.map(e=>typeof e==='string'?e:e[0]),['hook-pre','hook-post']);
 assert.equal(r.argv[1].at(-1),'failed');assert.equal(r.events[0][1].log,'database busy\n');assert.equal(r.events[0][1].verified,false);
});
test('a pre hook that exceeds its time limit is reported as such',async()=>{
 const r=await run(bracket(both),[{exit:124,stdout:'',stderr:''},ok]);
 assert.equal(r.error.code,'HOOK_PRE_FAILED');assert.match(r.error.message,/did not finish within 30 s/);assert.equal(r.events[0][1].timed_out,true);
});
test('the post hook runs when the snapshot itself fails and that error is kept',async()=>{
 const r=await run(bracket(both,{snapshotFails:true}),[ok,ok]);
 assert.equal(r.error.code,'SNAPSHOT_FAILED');assert.equal(r.argv.length,2);assert.equal(r.argv[1].at(-1),'failed');
});
test('a failed post hook after a failed pre hook is named too',async()=>{
 const r=await run(bracket(both),[{exit:1,stdout:'',stderr:''},{exit:1,stdout:'',stderr:''}]);
 assert.equal(r.error.code,'HOOK_PRE_FAILED');assert.match(r.error.message,/The post hook post\.sh failed with exit code 1/);
});
test('a failed post hook keeps the snapshot and is reported',async()=>{
 const r=await run(bracket(both),[ok,{exit:2,stdout:'',stderr:'cannot resume\n'}]);
 assert.equal(r.error,null);assert.equal(r.out.result,'made');assert.equal(r.out.consistency,'application-consistent');
 assert.match(r.out.post_failed,/post\.sh failed with exit code 2/);
});
// The status file in RAM marks the start; without it, and without the journal, there is nothing to prevent a second run.
test('the post hook is not started when neither the journal nor its mark in RAM can be written',async()=>{
 const r=await run(`chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0600);mkdir(btrdHookFile($ctx,'review','post','status'),0700,true);
  $out=btrdHooksAround($ctx,${both},'/mnt/pool/app',static fn()=>'made',static function($name){if($name==='hook-post-intent')throw new BTRDException('STATE_CONFLICT','changed');});
  return['post'=>$out['post_failed'],'runs'=>count($GLOBALS['btrd_test_calls'])];`,[ok]);
 assert.equal(r.runs,1);assert.match(r.post,/post\.sh was not started.*by hand: bash '\/hooks\/post\.sh' post '\/mnt\/pool\/app' created/);
});
test('without a pre hook the result is only filesystem-consistent; without hooks nothing runs',async()=>{
 const post=await run(bracket("['post'=>'post.sh','timeout'=>30]"),[ok]);assert.equal(post.out.consistency,'filesystem-consistent');assert.equal(post.argv.length,1);
 const none=await run(bracket('null'),[]);assert.equal(none.out.consistency,'filesystem-consistent');assert.deepEqual(none.argv,[]);assert.deepEqual(none.events,['snapshot']);
});
test('the log is bounded to its newest bytes and stays valid text',async()=>{
 const r=await run(bracket("['pre'=>'pre.sh','timeout'=>30]"),[{exit:0,stdout:'x'.repeat(9000)+'END',stderr:''}]);
 const log=r.events[0][1].log;assert.ok(log.length<=4096);assert.ok(log.endsWith('END'));
});
// The test filesystem cannot change an owner; tests/native/hooks.php proves the root-ownership rule.
test('an unsafe or missing hook stops the run before anything is executed',async()=>{
 for(const [setup,code] of [["chmod('/hooks/post.sh',0622);",'HOOK_UNSAFE'],["chmod('/hooks',0777);",'HOOK_UNSAFE'],["unlink('/hooks/post.sh');",'HOOK_MISSING'],["unlink('/hooks/post.sh');symlink('/hooks/pre.sh','/hooks/post.sh');",'HOOK_UNSAFE']]){
  const r=await run(bracket(both,{setup}),[]);
  assert.equal(r.error?.code,code,setup);assert.deepEqual(r.argv,[],setup);assert.deepEqual(r.events,[],setup);
 }
});
test('hook names cannot leave the hook folder',async()=>{
 for(const name of ['../etc/passwd','/bin/sh','a b','-x','','.hidden'])await assert.rejects(call('btrdHookName',[name]),{code:'INVALID_HOOK'},JSON.stringify(name));
 assert.equal(await call('btrdHookName',['stop-db_1.sh']),'stop-db_1.sh');
});
test('the list names every file of the folder and says why one cannot be used',async()=>{
 const r=await run(`chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0666);return btrdHookList($ctx);`,[]);
 assert.equal(r.directory,'/hooks');assert.deepEqual(r.hooks.map(h=>[h.name,h.usable]),[['post.sh',false],['pre.sh',true]]);assert.match(r.hooks[0].problem,/writable/);
});
test('the hook folder may be absent',async()=>{
 const r=await scenario(`return btrdHookList($ctx);`,{settings:{paths:{hooks:'/nothing'}}});
 assert.deepEqual(r,{directory:'/nothing',hooks:[]});
});

const uuid=n=>`${n}`.repeat(8)+'-'+`${n}`.repeat(4)+'-'+`${n}`.repeat(4)+'-'+`${n}`.repeat(4)+'-'+`${n}`.repeat(12);
const ref={fsid:uuid(1),uuid:uuid(2),subvol_id:'256',path_token:'YXBw',mount_identity:'m1'};
const definition={name:'p',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'daily',hour:1,minute:0,timezone:'UTC'},retention:{daily:7},targets:[]};
test('a policy keeps reviewed hooks; an old policy stays unchanged; a replication cannot have them',async()=>{
 const saved=await call('btrdDefinitionValidate',[{...definition,hooks:{pre:'stop.sh',post:'start.sh'}}]);
 assert.deepEqual(saved.hooks,{pre:'stop.sh',post:'start.sh',timeout:60});
 assert.equal('hooks' in await call('btrdDefinitionValidate',[definition]),false);
 assert.equal('hooks' in await call('btrdDefinitionValidate',[{...definition,hooks:{pre:'',post:''}}]),false);
 await assert.rejects(call('btrdDefinitionValidate',[{...definition,kind:'replication',hooks:{pre:'stop.sh'}}]),{code:'INVALID_HOOK'});
 for(const timeout of [0,601,3600,'60',1.5])await assert.rejects(call('btrdDefinitionValidate',[{...definition,hooks:{pre:'stop.sh',timeout}}]),{code:'INVALID_HOOK'});
 await assert.rejects(call('btrdDefinitionValidate',[{...definition,hooks:{pre:'stop.sh',shell:'sh -c id'}}]),{code:'INVALID_INPUT'});
});
test('form fields map to hooks and fields the form does not send are kept',async()=>{
 const previous={hooks:{pre:'a.sh',post:'b.sh',timeout:90}};
 assert.deepEqual(await call('btrdHookFromForm',[{pre_hook:'a.sh',post_hook:'',hook_timeout:'120'},previous]),{pre:'a.sh',timeout:120});
 assert.deepEqual(await call('btrdHookFromForm',[{},previous]),previous.hooks);
 assert.equal(await call('btrdHookFromForm',[{pre_hook:'',post_hook:''},previous]),null);
 assert.equal(await call('btrdHookFromForm',[{},null]),null);
});
// What pre did not start to stop is not "started again".
test('post does not run when the intent of pre could not be written',async()=>{
 const r=await run(`chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0600);$code=null;
  try{btrdHooksAround($ctx,${both},'/mnt/pool/app',static fn()=>'made',static function($name){if($name==='hook-pre-intent')throw new BTRDException('STATE_UNAVAILABLE','full');});}catch(BTRDException$error){$code=$error->errorCode;}
  return['code'=>$code,'runs'=>count($GLOBALS['btrd_test_calls'])];`,[ok,ok]);
 assert.deepEqual(r,{code:'STATE_UNAVAILABLE',runs:0});
});
test('an error of any class keeps the words about a failed post hook',async()=>{
 const r=await run(`chmod('/hooks',0700);chmod('/hooks/post.sh',0600);$said=null;
  try{btrdHooksAround($ctx,['post'=>'post.sh','timeout'=>30],'/mnt/pool/app',static function(){throw new TypeError('inventory broke');},static function(){});}catch(BTRDException$error){$said=[$error->errorCode,$error->getMessage(),isset($error->details['post_hook_failed'])];}
  return$said;`,[{exit:2,stdout:'',stderr:''}]);
 assert.equal(r[0],'WORKER_ERROR');assert.match(r[1],/inventory broke.*post hook post\.sh failed with exit code 2/);assert.equal(r[2],true);
});

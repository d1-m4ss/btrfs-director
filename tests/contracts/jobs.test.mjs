import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario,call} from '../php-runtime.mjs';
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'jobs-session'};
const start=`$p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>[]];$r=btrdReviewCreate($ctx,'snapshot',$p);$request=['scope'=>$p['scope'],'definition_revision'=>1,'request_id'=>'request-1','payload'=>[],'review'=>$r['token']];`;
test('effect without independent readback becomes recovery and durable intent precedes handler',async()=>{
 const out=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);if(!isset($j['id']))return ['state'=>null];$ctx['handlers']['snapshot']=static function($ctx,$job){$stored=btrdStateRead($ctx,'jobs',$job['id']);return ['ok'=>true,'effect'=>true,'verified'=>false,'evidence'=>['durable_state'=>$stored['state'],'intent'=>$stored['stages'][0]['name']]];};$done=btrdWork($ctx,$j['id']);return $done;`,{settings:{auth}});
 assert.equal(out.state,'recovery_required');assert.equal(out.stages.at(-1).evidence.durable_state,'running');assert.equal(out.stages.at(-1).evidence.intent,'intent');
});
test('verified readback completes; worker never replays completed job',async()=>{
 const out=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);if(!isset($j['id']))return ['state'=>null];$GLOBALS['effects']=0;$ctx['handlers']['snapshot']=static function(){++$GLOBALS['effects'];return ['ok'=>true,'effect'=>true,'evidence'=>['objects'=>[]]];};$ctx['job_verifier']=static fn()=>['ok'=>true,'verified'=>true];$done=btrdWork($ctx,$j['id']);btrdWork($ctx,$j['id']);return ['state'=>$done['state'],'effects'=>$GLOBALS['effects']];`,{settings:{auth}});
 assert.deepEqual(out,{state:'completed',effects:1});
});
test('a run whose steps all finished but could not be measured completes with a warning',async()=>{
 const out=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);$ctx['handlers']['snapshot']=static fn()=>['ok'=>true,'code'=>'DEFRAG_UNMEASURED','warning'=>'DEFRAG_UNMEASURED','evidence'=>['objects'=>[]]];return btrdWork($ctx,$j['id']);`,{settings:{auth}});
 assert.deepEqual([out.state,out.warning,out.progress,out.error??null,out.stages.at(-1).verified],['completed','DEFRAG_UNMEASURED',100,null,false]);
});
test('a proven run that names a warning keeps it',async()=>{
 const out=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);$ctx['handlers']['snapshot']=static fn()=>['ok'=>true,'code'=>'SCRUB_UNCORRECTABLE','warning'=>'SCRUB_UNCORRECTABLE','evidence'=>['verified'=>true,'objects'=>[]]];return btrdWork($ctx,$j['id']);`,{settings:{auth}});
 assert.deepEqual([out.state,out.warning,out.stages.at(-1).verified],['completed','SCRUB_UNCORRECTABLE',true]);
});
test('restart never replays running side effects and retains evidence',async()=>{
 const out=await scenario(`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[['name'=>'intent']],'retained'=>[['reason'=>'partial']]]);return btrdReconcileJobs($ctx);`);
 assert.equal(out.jobs[0].state,'recovery_required');assert.equal(out.jobs[0].retained[0].reason,'partial');
});
test('a job that finishes while the interrupted ones are looked at is left as it ended, and the pass goes on',async()=>{
 const out=await scenario(`foreach(['j1','j2']as$n=>$id)btrdStateWrite($ctx,'jobs',$id,['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'process'=>['pid'=>123+$n,'pgid'=>123+$n,'start_time'=>'10','job_id'=>$id]]);
  // Each worker is gone when it is looked at; the one of j1 wrote its result just before, a Cancel marks j2 while its row is saved.
  $clock=$ctx['clock'];$race=null;$end=static function(string $id,string $state)use(&$ctx,$clock){$plain=['clock'=>$clock]+$ctx;btrdJobMerge($plain,$id,static function(array $row)use($state){$row['state']=$state;return$row;});};
  $ctx['clock']=static function()use(&$race,$clock,$end){if($race!==null){$id=$race;$race=null;$end($id,'cancelled');}return $clock();};
  $ctx['process_probe']=static function(int $pid)use(&$race,$end){if($pid===123)$end('j1','completed');else$race='j2';btrdFail('PROCESS_GONE','gone');};
  $left=btrdReconcileJobs($ctx);return ['left'=>count($left['jobs']),'states'=>array_map(static fn($id)=>btrdStateRead($ctx,'jobs',$id)['state'],['j1','j2'])];`);
 assert.deepEqual(out,{left:0,states:['completed','cancelled']});
});
test('cancellation rejects reused PID and does not invoke terminator',async()=>{
 const out=await scenario(`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'process'=>['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'10','job_id'=>'j1']]);$GLOBALS['kills']=0;$ctx['process_probe']=static fn()=>['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'11','job_id'=>'j1'];$ctx['cancel_process']=static function(){++$GLOBALS['kills'];return ['ok'=>true];};$job=btrdCancel($ctx,'j1');return ['state'=>$job['state']??null,'kills'=>$GLOBALS['kills']];`,{settings:{auth}});
 assert.deepEqual(out,{state:'recovery_required',kills:0});
});
test('history keeps recovery visible independently of completed pagination',async()=>{
 const out=await scenario("$base=['schema'=>1,'type'=>'snapshot','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]];btrdStateWrite($ctx,'jobs','done',array_merge($base,['state'=>'completed','updated'=>10]));btrdStateWrite($ctx,'jobs','recovery',array_merge($base,['state'=>'recovery_required','retained'=>[['reason'=>'original']]]));return btrdHistory($ctx,['offset'=>1,'limit'=>1]);");
 assert.equal(out.jobs.length,0);assert.equal(out.total,1);assert.equal(out.active[0].state,'recovery_required');assert.equal(out.active[0].retained[0].reason,'original');
});
test('dedicated worker identity is durable before invoking any operation handler',async()=>{
 const out=await scenario(start+"$job=btrdEnqueue($ctx,'snapshot',$request);$ctx['worker_process']=['pid'=>123,'pgid'=>123,'boot_id'=>'boot-a','start_time'=>'900','job_id'=>$job['id']];$ctx['handlers']['snapshot']=static function($ctx,$job){$stored=btrdStateRead($ctx,'jobs',$job['id']);return ['ok'=>true,'evidence'=>['verified'=>true,'process'=>$stored['process']??null]];};return btrdWork($ctx,$job['id']);",{settings:{auth}});
 assert.equal(out.stages.at(-1).evidence.process?.start_time,'900');assert.equal(out.process?.pgid,123);
});
test('worker dispatcher rejects command-shaped job IDs before native launch',async()=>{
 await assert.rejects(call('btrdDispatchWorker',[{$ctx:true},'j1; touch /outside']),{code:'INVALID_INPUT'});
});
test('stopped runtime rejects enqueue without consuming its review and preserves queued intents',async()=>{
 const out=await scenario(start+"btrdStateWrite($ctx,'runtime','stop',['schema'=>1,'stopped'=>true]);$code=null;try{btrdEnqueue($ctx,'snapshot',$request);}catch(BTRDException $e){$code=$e->errorCode;}$review=btrdStateRead($ctx,'reviews',explode('.',$r['token'])[0]);return ['code'=>$code,'consumed'=>$review['consumed'],'jobs'=>count(btrdStateList($ctx,'jobs'))];",{settings:{auth}});assert.deepEqual(out,{code:'RUNTIME_STOPPED',consumed:false,jobs:0});
 const queued=await scenario(start+"$j=btrdEnqueue($ctx,'snapshot',$request);btrdStateWrite($ctx,'runtime','stop',['schema'=>1,'stopped'=>true]);$GLOBALS['effects']=0;$ctx['handlers']['snapshot']=static function(){++$GLOBALS['effects'];return ['ok'=>true,'evidence'=>['verified'=>true]];};$code=null;try{btrdWork($ctx,$j['id']);}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'state'=>btrdStateRead($ctx,'jobs',$j['id'])['state'],'effects'=>$GLOBALS['effects']];",{settings:{auth}});assert.deepEqual(queued,{code:'RUNTIME_STOPPED',state:'queued',effects:0});
});
test('known stopped worker without execution intent remains queued and its dispatch can retry',async()=>{
 const out=await scenario(start+"$j=btrdEnqueue($ctx,'snapshot',$request);$d=btrdStateCas($ctx,'dispatches',$j['id'],0,['schema'=>1,'job_id'=>$j['id'],'state'=>'launched']);$r=btrdDispatchFinish($ctx,$j['id'],1,\"RUNTIME_STOPPED\\n\");$d=btrdStateRead($ctx,'dispatches',$j['id']);return ['state'=>$r['job']['state'],'dispatch'=>$d['state'],'retryable'=>btrdDispatchRetryable($d,$r['job'])];",{settings:{auth}});assert.deepEqual(out,{state:'queued',dispatch:'deferred',retryable:true});
 const unknown=await scenario(start+"$j=btrdEnqueue($ctx,'snapshot',$request);btrdStateCas($ctx,'dispatches',$j['id'],0,['schema'=>1,'job_id'=>$j['id'],'state'=>'launched']);return btrdDispatchFinish($ctx,$j['id'],1,\"unknown failure\\n\");",{settings:{auth}});assert.equal(unknown.job.state,'recovery_required');
});
test('cancellation merges a concurrent checkpoint revision and records verified ownership',async()=>{
 const out=await scenario(`$owned=['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'10','job_id'=>'j1'];btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'process'=>$owned]);$GLOBALS['bumped']=0;$ctx['clock']=static function()use(&$ctx){if($GLOBALS['bumped']===0){$GLOBALS['bumped']=1;$j=btrdStateRead($ctx,'jobs','j1');$j['stages'][]=['name'=>'worker-checkpoint','time'=>1];btrdStateWrite($ctx,'jobs','j1',$j);}return 1000;};$ctx['process_probe']=static fn()=>['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'10','job_id'=>'j1'];$ctx['cancel_process']=static fn()=>['ok'=>true];$job=btrdCancel($ctx,'j1');return ['state'=>$job['state'],'requested'=>$job['cancel_requested']??false,'stage'=>$job['stages'][count($job['stages'])-1],'checkpoints'=>count(array_filter($job['stages'],static fn($s)=>$s['name']==='worker-checkpoint'))];`,{settings:{auth}});
 assert.equal(out.state,'cancelled');assert.equal(out.requested,true);assert.equal(out.stage.name,'cancel');assert.equal(out.stage.ownership_verified,true);assert.equal(out.checkpoints,1);
});
test('dispatcher completion preserves cancellation and records explicit recovery for an uncommitted cancel request',async()=>{
 const cancelled=await scenario(`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'cancelled','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[['name'=>'cancel','ownership_verified'=>true]],'retained'=>[]]);btrdStateCas($ctx,'dispatches','j1',0,['schema'=>1,'job_id'=>'j1','state'=>'launched']);$r=btrdDispatchFinish($ctx,'j1',143,'');$d=btrdStateRead($ctx,'dispatches','j1');return ['state'=>$r['job']['state'],'dispatch'=>$d['state'],'exit'=>$d['exit']];`,{settings:{auth}});
 assert.deepEqual(cancelled,{state:'cancelled',dispatch:'finished',exit:143});
 const interrupted=await scenario(`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'running','cancel_requested'=>true,'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);btrdStateCas($ctx,'dispatches','j1',0,['schema'=>1,'job_id'=>'j1','state'=>'launched']);$r=btrdDispatchFinish($ctx,'j1',143,'');return ['state'=>$r['job']['state'],'error'=>$r['job']['error']??null,'stage'=>$r['job']['stages'][count($r['job']['stages'])-1]??null];`,{settings:{auth}});
 assert.equal(interrupted.state,'recovery_required');assert.equal(interrupted.error,'CANCEL_UNVERIFIED');assert.equal(interrupted.stage.name,'cancel');assert.equal(interrupted.stage.ownership_verified,false);
});
test('cancellation records explicit recovery when the owned terminator fails',async()=>{
 const out=await scenario(`$owned=['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'10','job_id'=>'j1'];btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'process'=>$owned]);$ctx['process_probe']=static fn()=>$owned;$ctx['cancel_process']=static function(){btrdFail('PROCESS_GONE','owned worker vanished');};$job=btrdCancel($ctx,'j1');return ['state'=>$job['state'],'error'=>$job['error']??null,'stage'=>$job['stages'][count($job['stages'])-1],'requested'=>$job['cancel_requested']??false];`,{settings:{auth}});
 assert.equal(out.state,'recovery_required');assert.equal(out.error,'PROCESS_GONE');assert.equal(out.stage.name,'cancel');assert.equal(out.stage.ownership_verified,true);assert.equal(out.requested,true);
});

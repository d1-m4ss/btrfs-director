import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runtime,scenario} from '../php-runtime.mjs';

const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};
const run=script=>scenario(script,{settings:{auth:cli}});
const ref=fsid=>({fsid,uuid:fsid,subvol_id:'5',path_token:'ZGF0YQ',mount_identity:'mount'});
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const job=(id,type,state,fsid=A,extra='')=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'${state}','scope'=>['objects'=>[json_decode('${JSON.stringify(ref(fsid))}',true)],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]${extra}]);`;
const process_=`$owned=['pid'=>77,'pgid'=>77,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'start_time'=>'1','job_id'=>'long'];$ctx['process_probe']=static fn(int $pid)=>$owned;`;

test('the drain stops waiting for a long job as soon as it runs, and for no other job',async()=>{
  const out=await run(`${job('b1','balance-start','queued')}${job('b2','balance-resume','running')}${job('s1','scrub-start','running')}${job('n1','snapshot','running')}
    $released=static fn(string $id)=>btrdDispatchReleased($ctx,$id);
    $flags=['queued'=>$released('b1'),'resume'=>$released('b2'),'scrub'=>$released('s1'),'snapshot'=>$released('n1')];
    $polls=0;$await=btrdDispatchAwait(static function()use(&$polls){++$polls;return true;},null,static fn()=>$released('b2'));
    return $flags+['await'=>$await,'polls'=>$polls];`);
  assert.deepEqual(out,{queued:false,resume:true,scrub:true,snapshot:false,await:false,polls:1});
});

// The real dispatcher never throws for a held lock: its worker exits 1 and btrdDispatchFinish records `deferred`.
// Only the process launch is replaced here.
const dispatcher=`$starts=[];$plan=[];$fake=static function($c,$id)use(&$starts,&$plan){$starts[$id]=($starts[$id]??0)+1;$old=btrdStateReadOptional($c,'dispatches',$id);btrdStateCas($c,'dispatches',$id,$old['revision']??0,['schema'=>1,'state'=>'launched','job_id'=>$id,'pid'=>1]);
  if((isset($plan[$id])?($plan[$id])($c,$starts[$id]):true)===false)return btrdDispatchFinish($c,$id,1,'{"ok":false,"code":"BUSY"}');
  btrdJobMerge($c,$id,static function(array $job){$job['state']='completed';return$job;});return btrdDispatchFinish($c,$id,0,'');};
  $drain=static fn($c)=>btrdDrainQueue($c,$fake,static fn()=>null,static fn()=>null);
  $set=static fn(string $id,string $state)=>btrdJobMerge($ctx,$id,static function(array $job)use($state){$job['state']=$state;return$job;});`;

test('no second maintenance job is started behind a long job; snapshots are',async()=>{
  const out=await run(`${process_}${dispatcher}${job('long','balance-start','running',A,",'process'=>$owned")}${job('same','scrub-start','queued',A)}${job('beside','snapshot','queued',A)}${job('other','snapshot','queued',B)}
    for($minute=0;$minute<3;$minute++)btrdProtectionTick($ctx,$drain);
    $held=$starts;$records=count(btrdStateList($ctx,'dispatches'));
    $set('long','completed');btrdProtectionTick($ctx,$drain);
    return ['held'=>$held,'records'=>$records,'after'=>$starts['same']??0,'same'=>btrdStateRead($ctx,'jobs','same')['state']];`);
  assert.deepEqual(out,{held:{beside:1,other:1},records:2,after:1,same:'completed'});
});

test('balance controls are still started on the filesystem the balance holds',async()=>{
  const out=await run(`${process_}${dispatcher}${job('long','balance-start','running',A,",'process'=>$owned")}${job('pause','balance-pause','queued',A)}
    $drain($ctx);return $starts;`);
  assert.deepEqual(out,{pause:1});
});

test('a job deferred because the lock was taken for a moment is tried again',async()=>{
  const out=await run(`${dispatcher}${job('same','snapshot','queued',A)}
    $plan['same']=static fn($c,$count)=>$count>2;$drain($ctx);
    return [$starts['same'],btrdStateRead($ctx,'jobs','same')['state']];`);
  assert.deepEqual(out,[3,'completed']);
});

test('a job refused by a starting long job runs in the same drain once that job ends',async()=>{
  // a-same meets the lock of a balance that has just started; while the drain serves b-other the balance ends.
  const out=await run(`${process_}${dispatcher}${job('long','balance-start','queued',A)}${job('a-same','snapshot','queued',A)}${job('b-other','snapshot','queued',B)}
    btrdJobMerge($ctx,'long',static function(array $job)use($owned){$job['type']='balance-start';$job['state']='completed';$job['process']=$owned;return$job;});
    $plan['a-same']=static function($c,$count)use($set){if($count>1)return true;$set('long','running');return false;};
    $plan['b-other']=static function()use($set){$set('long','completed');return true;};
    $drain($ctx);
    return ['starts'=>$starts,'same'=>btrdStateRead($ctx,'jobs','a-same')['state']];`);
  assert.deepEqual(out,{starts:{'a-same':2,'b-other':1},same:'completed'});
});

test('a finished long job starts the drain for the jobs that waited for it',async()=>{
  const out=await run(`$started=0;$ctx['drain_start']=static function()use(&$started){$started++;};
    btrdWorkerAfter($ctx,['type'=>'balance-start']);$empty=$started;
    ${job('w1','snapshot','queued')}btrdWorkerAfter($ctx,['type'=>'snapshot']);$short=$started;
    btrdWorkerAfter($ctx,['type'=>'balance-resume']);return [$empty,$short,$started];`);
  assert.deepEqual(out,[0,0,1]);
  assert.match(readFileSync('src/scripts/btrd-worker.php','utf8'),/btrdWorkerAfter\(\$ctx,\$result\)/);
});

test('array stop waits for the workers themselves, which no longer hold the queue',async()=>{
  const out=await run(`${process_}${job('long','balance-start','running',A,",'process'=>$owned")}$running=btrdStateList($ctx,'jobs');
    $alive=btrdRuntimeWorkersQuiet($ctx,$running);$ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};
    return ['alive'=>$alive,'gone'=>btrdRuntimeWorkersQuiet($ctx,$running),'idle'=>btrdRuntimeWorkersQuiet($ctx,[])];`);
  assert.deepEqual(out,{alive:false,gone:true,idle:true});
  assert.match(readFileSync('src/include/BTRDRuntime.php','utf8'),/btrdRuntimeWorkersQuiet\(\$ctx,\$running\)/);
});

// As in ZFS Director: while a run of a definition waits, the schedule queues no second one.
test('the schedule counts a skipped slot on the waiting run instead of queueing another',async()=>{
  const out=await run(`$clock=7200;$ctx['clock']=static function()use(&$clock){return $clock;};
    $scope=['objects'=>[json_decode('${JSON.stringify(ref(A))}',true)],'targets'=>[],'exclusions'=>[]];
    btrdStateWrite($ctx,'definitions','p1',['schema'=>1,'kind'=>'snapshot','enabled'=>true,'created_at'=>0,'scope'=>$scope,'grant'=>['revision'=>1,'scope'=>$scope],'timing'=>['frequency'=>'hourly','minute'=>0,'timezone'=>'UTC']]);
    $tick=static function(int $at)use(&$ctx,&$clock){$clock=$at;return count(btrdScheduleTick($ctx,$at)['jobs']);};
    $queued=[$tick(7200),$tick(10800),$tick(10860),$tick(14400)];
    $jobs=btrdStateList($ctx,'jobs');$waiting=$jobs[0];
    btrdJobMerge($ctx,$waiting['id'],static function(array $job){$job['state']='completed';return$job;});
    $later=$tick(18000);
    return ['queued'=>$queued,'count'=>count($jobs),'skipped'=>$waiting['skipped'],'later'=>$later,'total'=>count(btrdStateList($ctx,'jobs'))];`);
  assert.deepEqual(out,{queued:[1,0,0,0],count:1,skipped:{count:2,first:10800,last:14400},later:1,total:2});
});

const cron=script=>scenario(`$crontab='';$ctx['process']=static function(array $argv,string $input='')use(&$crontab){
    if($argv[0]==='/usr/bin/crontab'){if(end($argv)==='-')$crontab=$input;return['exit'=>0,'stdout'=>$crontab,'stderr'=>''];}
    $crontab=is_file('/fixture/worker.cron')?file_get_contents('/fixture/worker.cron'):'';return['exit'=>0,'stdout'=>'','stderr'=>''];};
  ${script}`,{settings:{auth:cli,paths:{state:'/state',cron_source:'/fixture/worker.cron',cron_sources:[],cron_updater:'/fixture/update_cron'}},files:{'/fixture/update_cron':'#!/bin/bash\n'}});
const launched=`btrdStateWrite($ctx,'dispatches','long',['schema'=>1,'state'=>'launched','job_id'=>'long','pid'=>77]);`;
const gone=`$ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};`;

test('the minute pass closes a long job whose worker died, also while a drain is busy, and then serves the queue',async()=>{
  const out=await run(`${process_}${dispatcher}${job('long','balance-start','running',A,",'process'=>$owned")}${launched}${job('same','snapshot','queued',A)}
    btrdProtectionTick($ctx,$drain);$alive=btrdStateRead($ctx,'jobs','long')['state'];
    $busy=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.worker');flock($busy,LOCK_EX);
    // The same pid with another start time is another process: the recorded identity decides.
    $ctx['process_probe']=static fn(int $pid)=>['start_time'=>'2']+$owned;
    btrdProtectionTick($ctx,$drain);$long=btrdStateRead($ctx,'jobs','long');
    flock($busy,LOCK_UN);fclose($busy);btrdProtectionTick($ctx,$drain);
    return ['alive'=>$alive,'state'=>$long['state'],'error'=>$long['error'],'finished'=>$long['finished_at']??'unknown','dispatch'=>btrdStateRead($ctx,'dispatches','long')['state'],'starts'=>$starts];`);
  assert.deepEqual(out,{alive:'running',state:'recovery_required',error:'WORKER_EXITED_UNVERIFIED',finished:'unknown',dispatch:'finished',starts:{same:1}});
});

test('the cron launcher stays while a long job has a worker, and the minute pass removes it afterwards',async()=>{
  const out=await cron(`${process_}${job('long','balance-start','running',A,",'process'=>$owned")}${launched}
    btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);$needed=[btrdCronNeeded($ctx)];btrdCronSync($ctx);$published=is_file('/fixture/worker.cron');
    $set=static fn(string $state)=>btrdJobMerge($ctx,'long',static function(array $job)use($state){$job['state']=$state;return$job;});
    $set('cancelled');$needed[]=btrdCronNeeded($ctx);
    btrdProtectionTick($ctx,static fn()=>null);$kept=is_file('/fixture/worker.cron');
    ${gone}$needed[]=btrdCronNeeded($ctx);btrdProtectionTick($ctx,static fn()=>null);
    $set('completed');$ctx['process_probe']=static fn(int $pid)=>$owned;$needed[]=btrdCronNeeded($ctx);
    return ['needed'=>$needed,'published'=>$published,'kept'=>$kept,'left'=>is_file('/fixture/worker.cron')];`);
  assert.deepEqual(out,{needed:[true,true,false,false],published:true,kept:true,left:false});
});

// Cancel ends the job before the worker has gone: stop and upgrade ask the process, not the job state.
async function transition(upgrade,probe){
  const php=await runtime();try{
    const source=php.readFileAsText('/app/src/include/BTRDApplication.php');php.writeFile('/app/src/include/BTRDApplication.php',source.replace('function btrdLoadContext(','function fixtureOriginalLoadContext(')+'\nfunction btrdLoadContext(array $auth,string $path): array {return $GLOBALS["ctx"];}\n');
    const fixture={files:{'/fixture/settings.json':JSON.stringify({schema:1,helper_sha256:'a'.repeat(64),capabilities:{}}),'/var/lib/btrfs.director/run/.fixture':'fixture','/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'},settings:{paths:{state:'/state',run:'/var/lib/btrfs.director/run'},helper_sha256:'a'.repeat(64)},script:`chmod('/var/lib/btrfs.director/.owner',0600);chmod('/fixture/settings.json',0600);mkdir('/var/lib/btrfs.director/run/runtime',0700);btrdRuntimeMarkReady($ctx);${process_}${probe}
      ${job('long','balance-start','cancelled',A,",'process'=>$owned")}
      $ctx['stop_seconds']=1;$code=null;try{btrdRuntimeStop('/fixture/settings.json',${upgrade});}catch(BTRDException $e){$code=$e->errorCode;}return $code;`};
    php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture}));const out=await php.run({scriptPath:'/app/php-runner.php'});return JSON.parse(out.text).result;
  }finally{php.exit();}
}

test('array stop and upgrade wait for the worker of an already cancelled balance',async()=>{
  assert.equal(await transition(true,''),'UPGRADE_BUSY');
  assert.equal(await transition(false,''),'STATE_BUSY');
  assert.equal(await transition(true,gone),null);
  assert.equal(await transition(false,gone),null);
});

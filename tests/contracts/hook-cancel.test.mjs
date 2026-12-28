// A cancel, an array stop, a crash or a reboot between the pre and the post hook.
import assert from 'node:assert/strict';
import test from 'node:test';
import {scenario} from '../php-runtime.mjs';

const boot='dddddddd-dddd-dddd-dddd-dddddddddddd';
const files={'/hooks/pre.sh':'echo pre\n','/hooks/post.sh':'echo post\n'};
const settings={paths:{hooks:'/hooks'}};
// Job j1 as its worker (pid 100) left it: $stages were reached, the processes in $alive still run.
const setup=({stages,alive=[100],postExit=0,workerStops=true,bootId=boot,postOnly=false})=>`
 chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0600);
 $GLOBALS['alive']=[${alive}];$GLOBALS['killed']=[];$GLOBALS['ran']=[];
 $ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'t'];
 $who=static fn(int $pid)=>['pid'=>$pid,'pgid'=>$pid,'boot_id'=>'${boot}','start_time'=>(string)($pid*7),'job_id'=>'j1'];
 $ctx['process_probe']=static function(int $pid)use($who){if(!in_array($pid,$GLOBALS['alive'],true))throw new BTRDException('PROCESS_GONE','gone');return $who($pid);};
 $ctx['cancel_process']=static function(array $owned){$GLOBALS['killed'][]=$owned['pid'];if($owned['pid']===100&&!${workerStops})return['ok'=>false];$GLOBALS['alive']=array_values(array_diff($GLOBALS['alive'],[$owned['pid']]));return['ok'=>true];};
 $ctx['process']=static function(array $argv,string $input='',array $limits=[]){$GLOBALS['ran'][]=['argv'=>$argv,'timeout'=>$limits['timeout']??null];return['exit'=>${postExit},'stdout'=>'','stderr'=>''];};
 $ref=['fsid'=>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','uuid'=>'11111111-1111-4111-8111-111111111111','subvol_id'=>'256','path_token'=>'ZGF0YQ','mount_identity'=>'m'];
 $made=['uuid'=>'33333333-3333-4333-8333-333333333333','subvol_id'=>'301','path_token'=>'LmJ0cmZzLWRpcmVjdG9yL3NuYXBzaG90cy9wMS9idHJkX3AxLjE']+$ref;
 $pre=['phase'=>'pre','hook'=>'pre.sh','post'=>'post.sh','directory'=>'/hooks','source'=>'/mnt/pool/app data','timeout'=>600,'boot_id'=>'${bootId}'];
 $known=['pre-intent'=>['hook-pre-intent',$pre],'pre-process'=>['hook-process',['phase'=>'pre','process'=>$who(200)]],'pre'=>['hook-pre',['phase'=>'pre','exit'=>0]],
  'intent'=>['snapshot-intent',['source'=>$ref,'directory'=>'.btrfs-director/snapshots/p1','path'=>'/mnt/pool/.btrfs-director/snapshots/p1']],
  'created'=>['snapshot-created',['verified'=>true,'objects'=>[$made]]],
  'taken'=>['snapshot-taken',[]],'snapshot'=>['snapshot-created',['verified'=>true]],'post-intent'=>['hook-post-intent',${postOnly?"['phase'=>'post','hook'=>'post.sh','post'=>'post.sh','directory'=>'/hooks','source'=>'/mnt/pool/app data']":"['phase'=>'post']"}],'post-process'=>['hook-process',['phase'=>'post','process'=>$who(300)]]];
 $stages=[];foreach(${JSON.stringify(stages).replace(/"/g,"'")}as$name)$stages[]=['name'=>$known[$name][0],'time'=>1,'evidence'=>$known[$name][1],'verified'=>$known[$name][1]['verified']??false,'objects'=>$known[$name][1]['objects']??[]];
 $scope=['objects'=>[],'targets'=>[],'exclusions'=>[]];
 btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>1,'scope'=>$scope,'payload'=>[],'authorization'=>['kind'=>'review'],'process'=>$who(100),'stages'=>$stages,'retained'=>[]]);
`;
const seen=`['killed'=>$GLOBALS['killed'],'ran'=>$GLOBALS['ran'],'job'=>btrdStateRead($ctx,'jobs','j1')]`;
const run=(options,action='btrdCancel($ctx,\'j1\');',extra='')=>scenario(`${setup(options)}${extra}${action}return ${seen};`,{files,settings});
const names=job=>job.stages.map(s=>s.name);
const running={stages:['pre-intent','pre-process'],alive:[100,200]};

test('a cancel during pre ends the hook by its recorded identity and runs post once',async()=>{
 const r=await run(running);
 assert.deepEqual(r.killed,[100,200]);assert.equal(r.ran.length,1);assert.equal(r.job.state,'cancelled');
 assert.deepEqual(r.ran[0].argv.slice(-4),['/hooks/post.sh','post','/mnt/pool/app data','failed']);
 assert.equal(r.ran[0].argv[2],'20s');assert.ok(r.ran[0].timeout<=35,'fits the array stop');
 assert.ok(names(r.job).includes('hook-post-intent')&&names(r.job).includes('hook-post'));
});
// The stages are those of a real run: btrbk succeeded (snapshot-taken), then the read-back journals snapshot-created.
test('once btrbk has taken the snapshot, the post hook of a cancel is told it was created',async()=>{
 for(const stages of [['pre-intent','pre-process','pre','taken'],['pre-intent','pre-process','pre','taken','snapshot']]){
  const r=await run({stages});
  assert.deepEqual(r.killed,[100]);assert.equal(r.ran[0].argv.at(-1),'created',stages.join());assert.equal(r.job.state,'cancelled');
 }
});
test('a post hook that fails on cancel leaves the job in recovery with words about the application',async()=>{
 const r=await run({...running,postExit:1});
 assert.equal(r.job.state,'recovery_required');assert.equal(r.job.error,'HOOK_APP_STOPPED');
 assert.match(r.job.error_message,/may still be stopped/);assert.match(r.job.error_message,/by hand: bash '\/hooks\/post\.sh' post '\/mnt\/pool\/app data' failed/);
});
test('a post hook the worker already started is not started a second time',async()=>{
 const stages=['pre-intent','pre-process','pre','post-intent','post-process'];
 const done=await run({stages},undefined,`file_put_contents(btrdHookFile($ctx,'j1','post','status'),'0');`);
 assert.deepEqual(done.ran,[]);assert.equal(done.job.state,'cancelled');
 const unknown=await run({stages});
 assert.deepEqual(unknown.ran,[]);assert.equal(unknown.job.error,'HOOK_APP_STOPPED');
});
test('a post hook without a pre hook is awaited, ended when it does not finish, and never started by a cancel',async()=>{
 const only={postOnly:true};
 const running=await run({...only,stages:['post-intent','post-process'],alive:[100,300]},undefined,`$ctx['execution_deadline']=($ctx['clock'])()+7;`);
 assert.deepEqual(running.killed,[100,300]);assert.deepEqual(running.ran,[]);
 assert.equal(running.job.error,'HOOK_APP_STOPPED');assert.match(running.job.error_message,/post hook post\.sh was ended before it finished.*by hand: bash '\/hooks\/post\.sh'/);
 const done=await run({...only,stages:['post-intent','post-process']},undefined,`file_put_contents(btrdHookFile($ctx,'j1','post','status'),'0');`);
 assert.equal(done.job.state,'cancelled');
});
test('a post hook process without its intent counts as started too',async()=>{
 const r=await run({stages:['pre-intent','pre-process','pre','post-process']});
 assert.deepEqual(r.ran,[]);assert.equal(r.job.error,'HOOK_APP_STOPPED');
});
// A cancel writes cancel_requested while the worker journals: the step must not be lost to that.
test('a hook step is written again after a concurrent change of the job',async()=>{
 const r=await run({stages:['pre-intent']},`
  $clock=$ctx['clock'];$other=$ctx;$once=false;
  $ctx['clock']=static function()use($clock,$other,&$once){if(!$once){$once=true;btrdJobMerge($other,'j1',static function(array $job){$job['cancel_requested']=true;return$job;});}return$clock();};
  btrdHookRecord($ctx,'j1','hook-post-intent',['phase'=>'post']);`);
 assert.equal(r.job.cancel_requested,true);assert.equal(names(r.job).at(-1),'hook-post-intent');
});
test('a worker that could not be stopped gets no second post hook',async()=>{
 const r=await run({...running,workerStops:false});
 assert.deepEqual(r.ran,[]);assert.equal(r.job.state,'recovery_required');assert.equal(r.job.error,'HOOK_APP_STOPPED');
});
test('a crash or a reboot never runs post by itself and says that the application may be stopped',async()=>{
 for(const [options,killed] of [[{stages:['pre-intent','pre-process'],alive:[200]},[200]],[{stages:['pre-intent'],alive:[],bootId:'other'},[]]]){
  const r=await run(options,'btrdReconcileJobs($ctx);');
  assert.deepEqual(r.ran,[]);assert.deepEqual(r.killed,killed,'an orphaned pre hook is ended');
  assert.equal(r.job.state,'recovery_required');assert.equal(r.job.error,'HOOK_APP_STOPPED');assert.match(r.job.error_message,/post\.sh/);
 }
});
// The dispatcher is alive and sees its worker die (kill -9, out of memory).
const died=(options,extra='')=>run(options,"btrdDispatchFinish($ctx,'j1',137,'');",`btrdStateCas($ctx,'dispatches','j1',0,['schema'=>1,'state'=>'launched','job_id'=>'j1','pid'=>100]);${extra}`);
test('a worker that died under its dispatcher leaves the warning, and its orphaned pre hook is ended',async()=>{
 const r=await died({stages:['pre-intent','pre-process'],alive:[200]});
 assert.deepEqual(r.killed,[200]);assert.deepEqual(r.ran,[]);
 assert.equal(r.job.state,'recovery_required');assert.equal(r.job.error,'HOOK_APP_STOPPED');assert.match(r.job.error_message,/post\.sh/);
});
test('a dispatcher leaves a post hook that still runs to reconcile',async()=>{
 const r=await died({stages:['pre-intent','pre','post-intent','post-process'],alive:[300]});
 assert.deepEqual(r.killed,[]);assert.equal(r.job.state,'running');
});
test('an orphaned post hook is left to finish before the job is judged',async()=>{
 const stages=['pre-intent','pre','post-intent','post-process'];
 const r=await run({stages,alive:[300]},'btrdReconcileJobs($ctx);');
 assert.deepEqual(r.killed,[]);assert.equal(r.job.state,'running');
 const after=await run({stages,alive:[]},'btrdReconcileJobs($ctx);',`file_put_contents(btrdHookFile($ctx,'j1','post','status'),'0');`);
 assert.equal(after.job.error,'INTERRUPTED_EXECUTION');
});
// The array stop has one deadline for everything: long kernel jobs are stopped first, hooks get what is left.
test('an array stop stops other long jobs before it spends time on hooks',async()=>{
 const r=await run({...running,alive:[100,200,900]},'btrdRuntimeStopOwned($ctx);',`
  btrdStateCas($ctx,'jobs','z1',0,['schema'=>1,'type'=>'defrag','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'authorization'=>['kind'=>'review'],'process'=>['job_id'=>'z1']+$who(900),'stages'=>[],'retained'=>[]]);
  $ctx['process_probe']=static function(int $pid)use($who){if(!in_array($pid,$GLOBALS['alive'],true))throw new BTRDException('PROCESS_GONE','gone');return($pid===900?['job_id'=>'z1']:[])+$who($pid);};`);
 assert.deepEqual(r.killed,[900,100,200]);assert.equal(r.ran.length,1);
});
test('the post hook of an array stop gets only what is left of the shared deadline',async()=>{
 const some=await run(running,undefined,`$ctx['execution_deadline']=($ctx['clock'])()+10;`);
 assert.equal(some.ran[0].argv[2],'3s');assert.equal(some.job.state,'cancelled');
 const none=await run(running,undefined,`$ctx['execution_deadline']=($ctx['clock'])()+6;`);
 assert.deepEqual(none.ran,[]);assert.equal(none.job.error,'HOOK_APP_STOPPED');
});
test('the notification says that the application may still be stopped',async()=>{
 const r=await scenario(`${setup({...running,postExit:1})}btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'id'=>'p1','revision'=>1,'name'=>'Apps','kind'=>'policy','enabled'=>true,'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'source'=>$ref,'scope'=>$scope,'retention'=>['daily'=>7]]);btrdCancel($ctx,'j1');
  return array_values(array_filter(btrdOverview($ctx)['issues'],static fn($i)=>$i['key']==='job:j1'));`,{files,settings});
 assert.equal(r[0].code,'HOOK_APP_STOPPED');
 // The application and the command first: the job number is not what a person reads a notification for.
 assert.match(r[0].message,/^The application may still be stopped.*next run may start the application again.*by hand: bash '\/hooks\/post\.sh' post '\/mnt\/pool\/app data' failed \(job j1\)$/);
});

// A run that ends between btrbk and the ownership record must not leave a snapshot without an owner.
const owned=`return['job'=>btrdStateRead($ctx,'jobs','j1'),'owners'=>btrdStateList($ctx,'ownership')];`;
const ends=['btrdCancel($ctx,\'j1\');','btrdReconcileJobs($ctx);',"btrdStateCas($ctx,'dispatches','j1',0,['schema'=>1,'state'=>'launched','job_id'=>'j1','pid'=>100]);btrdDispatchFinish($ctx,'j1',137,'');"];
const end=(stages,action,alive)=>scenario(`${setup({stages,alive})}${action}${owned}`,{files,settings});
test('a cancel or a lost worker records the owner of a snapshot that the journal proves',async()=>{
 for(const [i,action] of ends.entries()){
  const r=await end(['intent','taken','created'],action,i===0?[100]:[]);
  assert.equal(r.owners.length,1,action);assert.equal(r.owners[0].managed,true);assert.equal(r.owners[0].definition_id,'p1');assert.equal(r.owners[0].job_id,'j1');
  assert.equal(r.job.state,i===0?'cancelled':'recovery_required');
 }
});
test('a snapshot that may exist but is not proven keeps the job in recovery and names the folder',async()=>{
 for(const stages of [['intent'],['intent','taken']])for(const [i,action] of ends.entries()){
  const r=await end(stages,action,i===0?[100]:[]);
  assert.deepEqual(r.owners,[]);assert.equal(r.job.state,'recovery_required',action);
  assert.match(r.job.error_message,/may have been taken.*\/mnt\/pool\/\.btrfs-director\/snapshots\/p1/,action);
 }
});

// The bracket itself: what it writes before a hook starts and how it reads the result of one.
const bracket=(status,exit)=>scenario(`
 chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);$events=[];$status=${status===null?'null':`'${status}'`};
 $ctx['process']=static function(array $argv,string $input,array $limits)use(&$events,$status){
  $events[]=['started',$input,isset($limits['on_start'])];($limits['on_start'])(['pid'=>200,'pgid'=>200,'boot_id'=>'b','start_time'=>'1','job_id'=>'j1']);
  if($status!==null)file_put_contents($argv[7],$status);return['exit'=>${exit},'stdout'=>'','stderr'=>''];};
 try{btrdHooksAround($ctx,['pre'=>'pre.sh','timeout'=>30],'/mnt/pool/app',static fn()=>null,static function($name,$evidence)use(&$events){$events[]=[$name,$evidence];});}catch(BTRDException){}
 return$events;`,{files,settings});

test('the intent and the process identity are written before the script may start',async()=>{
 const events=await bracket('0',0);
 assert.deepEqual(events.map(e=>e[0]),['hook-pre-intent','started','hook-process','hook-pre']);
 assert.equal(events[1][1],'go\n','the script waits until its identity is recorded');
 assert.equal(events[0][1].boot_id,boot);assert.equal(events[2][1].process.start_time,'1');
});
test('an exit code 124 or 137 of the script itself is not called a time limit',async()=>{
 for(const code of [124,137]){const events=await bracket(String(code),code);const result=events.at(-1)[1];assert.equal(result.exit,code);assert.equal(result.timed_out,false);}
 const limit=(await bracket(null,124)).at(-1)[1];assert.equal(limit.timed_out,true);
});

// A flash device that is full or read-only: the journal cannot take the post steps. The mark of a started post
// hook is its status file in RAM, so the application is started again and never twice.
const post=`$posts=static fn()=>count(array_filter($GLOBALS['ran'],static fn($r)=>in_array('post',$r['argv'],true)));
 $ctx['process']=static function(array $argv,string $input='',array $limits=[]){$GLOBALS['ran'][]=['argv'=>$argv];if($argv[0]==='/usr/bin/timeout')file_put_contents($argv[7],'0');return['exit'=>0,'stdout'=>'','stderr'=>''];};`;
test('the post hook of a run starts even when the journal cannot be written, and a cancel does not start it again',async()=>{
 const r=await scenario(`${setup({stages:['pre-intent','pre-process','pre']})}${post}
  $ctx['active_job']='j1';$record=static function(string $name,array $evidence){if(str_starts_with($name,'hook-post'))throw new BTRDException('STATE_UNAVAILABLE','full');};
  $bracket=btrdHooksAround($ctx,['pre'=>'pre.sh','post'=>'post.sh','timeout'=>30],'/mnt/pool/app',static fn()=>null,$record);
  $first=$posts();btrdCancel($ctx,'j1');return[$first,$posts(),$bracket['post_failed'],btrdStateRead($ctx,'jobs','j1')['state']];`,{files,settings});
 assert.deepEqual(r,[1,1,null,'cancelled']);
});
test('a cancel starts post when its intent cannot be written, once only',async()=>{
 const r=await scenario(`${setup(running)}${post}
  $clock=$ctx['clock'];$ctx['clock']=static function()use($clock){foreach(debug_backtrace()as$frame)if($frame['function']==='btrdHookRecord'&&str_starts_with((string)($frame['args'][2]??''),'hook-post'))throw new BTRDException('STATE_UNAVAILABLE','full');return$clock();};
  btrdCancel($ctx,'j1');$first=$posts();$left=btrdHookCancel($ctx,'j1');return[$first,$posts(),$left,btrdStateRead($ctx,'jobs','j1')['state']];`,{files,settings});
 assert.deepEqual(r,[1,1,null,'cancelled']);
});
test('an array stop asks the device operation to stop before any hook, and a replication with hooks comes last too',async()=>{
 const r=await scenario(`${setup({...running,alive:[100,200,900]})}
  btrdJobMerge($ctx,'j1',static function(array $job){$job['type']='replication';return$job;});
  $none=['objects'=>[],'targets'=>[],'exclusions'=>[]];
  btrdStateCas($ctx,'jobs','z1',0,['schema'=>1,'type'=>'defrag','state'=>'running','scope'=>$none,'payload'=>[],'authorization'=>['kind'=>'review'],'process'=>['job_id'=>'z1']+$who(900),'stages'=>[],'retained'=>[]]);
  btrdStateCas($ctx,'jobs','d1',0,['schema'=>1,'type'=>'device-remove','state'=>'running','scope'=>['objects'=>[$ref]]+$none,'payload'=>[],'authorization'=>['kind'=>'review'],'stages'=>[],'retained'=>[]]);
  $ctx['process_probe']=static function(int $pid)use($who){if(!in_array($pid,$GLOBALS['alive'],true))throw new BTRDException('PROCESS_GONE','gone');return($pid===900?['job_id'=>'z1']:[])+$who($pid);};
  $real=$ctx['process'];$other=$ctx;$ctx['process']=static function(...$args)use($real,$other){if(in_array('post',(array)$args[0],true))$GLOBALS['asked']=btrdStateRead($other,'jobs','d1')['cancel_requested']??false;return$real(...$args);};
  btrdRuntimeStopOwned($ctx);return['killed'=>$GLOBALS['killed'],'asked'=>$GLOBALS['asked']??null];`,{files:{...files,'/proc/self/mountinfo':''},settings});
 assert.deepEqual(r.killed,[900,100,200]);assert.equal(r.asked,true);
});
test('the words about the schedule appear only when the schedule of the definition is on',async()=>{
 const words=async enabled=>(await run({...running,postExit:1},undefined,`btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'id'=>'p1','revision'=>1,'enabled'=>${enabled}]);`)).job.error_message;
 assert.match(await words(true),/Scheduled snapshots keep running/);
 const off=await words(false);assert.doesNotMatch(off,/Scheduled snapshots/);assert.match(off,/warning stays until you acknowledge it in Jobs\. Run it by hand: bash /);
});
// The worker may die while post still runs, with no schedule and no notifications: the minute pass must stay to judge the job.
test('the cron launcher is needed while a job with a started hook is running',async()=>{
 for(const [stages,needed] of [[['pre-intent'],true],[['post-intent','post-process'],true],[[],false]]){
  const r=await scenario(`${setup({stages,alive:[]})}btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);return btrdCronNeeded($ctx);`,{files,settings});
  assert.equal(r,needed,stages.join());
 }
});

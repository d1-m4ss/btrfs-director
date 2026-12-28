// Director may be installed and not running: the page has to say so, say why and offer a start.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const fixture={files:{'/var/lib/btrfs.director/run/.fixture':'fixture','/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n','/fvar.ini':'fsState="Started"\n'},
 settings:{auth:web,paths:{state:'/state',run:'/var/lib/btrfs.director/run',var_ini:'/fvar.ini'},helper_sha256:'a'.repeat(64)}};
const setup="chmod('/var/lib/btrfs.director/.owner',0600);";
const run=(script,extra={})=>scenario(setup+script,{...fixture,...extra});

test('services: running, stopped array, failed start with its reason',async()=>{
 const out=await run(`$bare=btrdServices($ctx);
  btrdRuntimeStartFailed(new BTRDException('CRON_EXTERNAL_CHANGED','Unrelated cron commands changed'));$failed=btrdServices($ctx);$mode=fileperms('/var/lib/btrfs.director/.start-failed')&0777;
  file_put_contents('/fvar.ini','fsState="Stopped"'."\\n");$array=btrdServices($ctx);file_put_contents('/fvar.ini','fsState="Started"'."\\n");
  btrdRuntimeMarkReady($ctx);$running=btrdServices($ctx);$jobs=btrdHttpRead('jobs',[],$ctx)['services'];btrdRuntimeStartFailed(null);
  return ['bare'=>$bare,'failed'=>$failed,'mode'=>$mode,'array'=>$array,'running'=>$running,'jobs'=>$jobs,'left'=>is_file('/var/lib/btrfs.director/.start-failed')];`);
 assert.deepEqual(out.bare,{state:'failed',code:'START_REQUIRED',reason:'The services did not finish starting.',schedules:0});
 assert.deepEqual(out.failed,{state:'failed',code:'CRON_EXTERNAL_CHANGED',reason:'Unrelated cron commands changed',schedules:0});
 assert.equal(out.mode,0o600);assert.equal(out.array.state,'maintenance');
 assert.equal(out.running.state,'running');assert.deepEqual(out.jobs,out.running);assert.equal(out.left,false);
});

test('Start now starts only what is paused, and tells the new reason or the success',async()=>{
 const out=await run(`$ctx['services_wait']=1;$n=0;
  $ctx['services_start']=static function()use(&$n){$n++;btrdRuntimeStartFailed(new BTRDException('CRON_UPDATE_FAILED','Unraid update_cron failed'));};$failed=btrdHttpMutation('services_start',[],$ctx);
  $ctx['services_start']=static function()use(&$n){$n++;};$slow=btrdHttpMutation('services_start',[],$ctx);
  $ctx['services_start']=static function()use(&$n,&$ctx){$n++;btrdRuntimeMarkReady($ctx);};$started=btrdHttpMutation('services_start',[],$ctx);
  $again=btrdHttpMutation('services_start',[],$ctx);
  return ['failed'=>$failed,'slow'=>$slow,'started'=>$started,'again'=>$again,'n'=>$n];`);
 assert.deepEqual([out.failed.state,out.failed.reason],['failed','Unraid update_cron failed']);
 assert.deepEqual([out.slow.state,out.slow.reason],['starting',null]);
 assert.equal(out.started.state,'running');assert.equal(out.again.state,'running');assert.equal(out.n,3);
});

test('Start now needs a verified request and does nothing while the array is stopped',async()=>{
 await assert.rejects(run(`$ctx['auth']['csrf_valid']=false;$ctx['services_start']=static function(){throw new RuntimeException('started');};return btrdHttpMutation('services_start',[],$ctx);`),error=>/CSRF|AUTH/.test(error.code));
 const out=await run(`file_put_contents('/fvar.ini','fsState="Stopped"'."\\n");$ctx['services_start']=static function(){throw new RuntimeException('started');};return btrdHttpMutation('services_start',[],$ctx);`);
 assert.equal(out.state,'maintenance');
});

test('a failed array start is announced only when schedules wait for it',async()=>{
 const out=await run(`$sent=[];$ctx['process']=static function(array $argv)use(&$sent){$sent[]=$argv;return['exit'=>0,'stdout'=>'','stderr'=>''];};$error=new BTRDException('CRON_UPDATE_FAILED','Unraid update_cron failed');
  btrdServicesNotifyFailed($ctx,$error);$none=count($sent);
  foreach(['a'=>true,'b'=>true,'c'=>false]as$id=>$on)btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'id'=>$id,'kind'=>'policy','name'=>$id,'enabled'=>$on]);
  btrdServicesNotifyFailed($ctx,$error);return ['none'=>$none,'sent'=>$sent];`);
 assert.equal(out.none,0);assert.equal(out.sent.length,1);assert.ok(out.sent[0].includes('2 schedules are not running.'));assert.ok(out.sent[0].some(x=>x.includes('Unraid update_cron failed')));
});

test('Start now does not bring Director up while the array stops: before the start and before it publishes anything',async()=>{
 const out=await run(`$codes=[];foreach(['Started','Stopping','Stopped']as$state){file_put_contents('/fvar.ini','fsState="'.$state.'"'."\\n");foreach([true,false]as$resume)try{btrdRuntimeResumeAllowed($resume,$ctx);$codes[]='go';}catch(BTRDException$e){$codes[]=$e->errorCode;}}
  $source=file_get_contents('/app/src/include/BTRDRuntime.php');return ['codes'=>$codes,'checks'=>substr_count($source,'btrdRuntimeResumeAllowed($resume);')];`);
 assert.deepEqual(out.codes,['go','go','ARRAY_STOPPED','go','ARRAY_STOPPED','go']);assert.equal(out.checks,3);
});

test('a pause that ended meanwhile is not announced',async()=>{
 const out=await run(`$sent=0;$ctx['process']=static function()use(&$sent){$sent++;return['exit'=>0,'stdout'=>'','stderr'=>''];};btrdStateCas($ctx,'definitions','a',0,['schema'=>1,'id'=>'a','kind'=>'policy','name'=>'a','enabled'=>true]);
  btrdRuntimeMarkReady($ctx);btrdServicesNotifyFailed($ctx,new BTRDException('RUNTIME_BUSY','Another lifecycle transition is active'));return $sent;`);
 assert.equal(out,0);
});

test('a stop flag that was left behind is never shown as running, and Start now ends it',async()=>{
 const out=await run(`btrdRuntimeMarkReady($ctx);touch('/var/lib/btrfs.director/.stop-requested');$left=btrdServices($ctx);
  $ctx['services_start']=static function(){btrdStopFlag(false);};$started=btrdServicesStart($ctx);
  return ['left'=>$left,'started'=>$started['state']];`);
 assert.deepEqual(out.left,{state:'failed',code:'START_REQUIRED',reason:'The services did not finish starting.',schedules:0});
 assert.equal(out.started,'running');
});

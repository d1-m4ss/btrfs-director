import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime} from '../php-runtime.mjs';

// flock does not block in php-wasm: a transition that cannot be had is put in by name. tests/native proves the lock itself.
const busy="function btrdRuntimeTransitionEnter(int $wait=30000,bool $stop=false) {$GLOBALS['waited']=$wait;if($stop)btrdStopFlag(true);btrdFail('RUNTIME_BUSY','Another lifecycle transition is active');}";
const flag='/var/lib/btrfs.director/.stop-requested';
const owner="chmod('/var/lib/btrfs.director/.owner',0600);";
const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};

async function run(script,replaced={}){
  const php=await runtime();try{
    const put=(file,name,body)=>{const path='/app/src/include/'+file,source=php.readFileAsText(path);assert.ok(source.includes('function '+name+'('),name);php.writeFile(path,source.replace('function '+name+'(','function fixtureOriginal_'+name+'(')+'\n'+body+'\n');};
    put('BTRDApplication.php','btrdLoadContext','function btrdLoadContext(array $auth,string $path): array {return $GLOBALS["ctx"];}');
    for(const [name,[file,body]]of Object.entries(replaced))put(file,name,body);
    const fixture={files:{'/fixture/settings.json':JSON.stringify({schema:1,helper_sha256:'a'.repeat(64),capabilities:{}}),'/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'},settings:{auth:cli},script:owner+"chmod('/fixture/settings.json',0600);"+script};
    php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture}));
    const out=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(out.text);if(parsed.error)throw new Error(parsed.error.code+' '+parsed.error.message);return parsed.result;
  }finally{php.exit();}
}
const stop=(upgrade=false,removal=false)=>`$code=null;try{btrdRuntimeStop('/fixture/settings.json',${upgrade},${removal});}catch(BTRDException $e){$code=$e->errorCode;}`;
const raised=`clearstatcache();$raised=is_file('${flag}');`;
const job=(id,type,state,extra='')=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'${state}','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'stages'=>[],'retained'=>[]${extra}]);`;
const raise=`touch('${flag}');`;

test('a stop raises the flag, waits 30 s for the admission and new background work is refused until a start',async()=>{
  const out=await run(`${stop()}${raised}
    $refused=null;try{btrdLifecycleSharedEnter($ctx);}catch(BTRDException $e){$refused=$e->errorCode;}
    return ['code'=>$code,'raised'=>$raised,'requested'=>btrdStopRequested($ctx),'refused'=>$refused];`);
  assert.deepEqual(out,{code:null,raised:true,requested:true,refused:'RUNTIME_STOPPED'});
  const source=await run(`${stop()}return $GLOBALS['waited'];`,{btrdRuntimeTransitionEnter:['BTRDRuntime.php',busy]});
  assert.equal(source,30000);
});

test('an unreadable flag means no stop',async()=>{
  assert.equal(await run(`mkdir('${flag}');return btrdStopRequested($ctx);`),false);
});

test('a start lowers the flag, also one that fails',async()=>{
  const out=await run(`${raise}$code=null;try{btrdRuntimeStart('/fixture/settings.json');}catch(BTRDException $e){$code=$e->errorCode;}${raised}return [$code,$raised];`,
    {btrdInstalledRuntime:['BTRDRuntime.php',"function btrdInstalledRuntime(): array {btrdFail('PACKAGE_UNVERIFIED','changed');}"]});
  assert.equal(out[1],false,out[0]);assert.notEqual(out[0],null);
  // The preflight of an array start can fail before the runtime is called.
  assert.equal(await run(`${raise}btrdRuntimeStartFailed(new BTRDException('DEPENDENCY_MISSING','x'));${raised}return $raised;`),false);
});

test('a refused upgrade or removal lowers its flag; a failed array stop leaves it',async()=>{
  const balance=`$ctx['process_probe']=static fn(int $pid)=>['pid'=>77,'pgid'=>77,'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>'long'];${job('long','balance-start','cancelled',",'process'=>['pid'=>77,'pgid'=>77,'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>'long']")}$ctx['stop_seconds']=1;`;
  assert.deepEqual(await run(`${balance}${stop(true)}${raised}return [$code,$raised];`),['UPGRADE_BUSY',false]);
  assert.deepEqual(await run(`${balance}${stop()}${raised}return [$code,$raised];`),['STATE_BUSY',true]);
  for(const args of [[true],[false,true]])assert.deepEqual(await run(`${stop(...args)}${raised}return [$code,$raised];`,{btrdRuntimeTransitionEnter:['BTRDRuntime.php',busy]}),['RUNTIME_BUSY',false]);
});

test('without the admission an array stop still takes away cron and cancels running jobs, and fails',async()=>{
  const out=await run(`
    $owned=['pid'=>77,'pgid'=>77,'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>'j1'];$alive=true;
    $ctx['process_probe']=static function(int $pid)use(&$alive,$owned){if(!$alive)btrdFail('PROCESS_GONE','gone');return$owned;};
    $ctx['cancel_process']=static function()use(&$alive){$alive=false;return['ok'=>true];};
    ${job('j1','snapshot','running',",'process'=>$owned")}
    file_put_contents('/fixture-cron/worker.cron',btrdCronText());$GLOBALS['btrd_test_crontab']=btrdCronText();
    ${stop()}
    return ['code'=>$code,'cron'=>is_file('/fixture-cron/worker.cron'),'job'=>btrdStateRead($ctx,'jobs','j1')['state'],'stopped'=>btrdRuntimeStopped($ctx),'raised'=>btrdStopRequested($ctx)];`,{btrdRuntimeTransitionEnter:['BTRDRuntime.php',busy]});
  assert.deepEqual(out,{code:'RUNTIME_BUSY',cron:false,job:'cancelled',stopped:true,raised:true});
});

test('the wait for the admission is taken out of the time of the stop, so the event stays below a minute',async()=>{
  assert.deepEqual(await run('return [btrdStopSeconds(0),btrdStopSeconds(4.2),btrdStopSeconds(30.1),btrdStopSeconds(45)];'),[45,45,19,10]);
});

test('a minute pass during a stop leaves at once',async()=>{
  const out=await run(`${job('q','snapshot','queued')}${raise}$drains=0;$tick=btrdProtectionTick($ctx,static function()use(&$drains){$drains++;});
    return [$tick,$drains,$GLOBALS['seen']??[]];`,
    {btrdScheduleTick:['BTRDScheduler.php',"function btrdScheduleTick(array $ctx,int $now): array {$GLOBALS['seen'][]='schedule';return[];}"],
     btrdMonitorPass:['BTRDNotifications.php',"function btrdMonitorPass(array $ctx): array {$GLOBALS['seen'][]='monitor';return[];}"]});
  assert.deepEqual(out,[null,0,[]]);
});

test('a drain starts no further job and does no cleanup once a stop is asked',async()=>{
  const out=await run(`${job('a','snapshot','queued')}${job('b','snapshot','queued')}$ran=[];$finished=0;
    btrdDrainQueue($ctx,static function($c,$id)use(&$ran){$ran[]=$id;${raise}$j=btrdStateRead($c,'jobs',$id);$j['state']='completed';btrdJobSave($c,$j);},static function()use(&$finished){$finished++;});
    return [$ran,$finished];`);
  assert.deepEqual(out,[['a'],0]);
});

test('reconciliation leaves between its steps once a stop is asked',async()=>{
  const owned="['pid'=>77,'pgid'=>77,'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>'x']";
  const out=await run(`$ctx['process_probe']=static function(){${raise}btrdFail('PROCESS_GONE','gone');};
    ${job('a','snapshot','running',",'process'=>"+owned)}${job('b','snapshot','running',",'process'=>"+owned)}
    btrdReconcileJobs($ctx);$a=btrdStateRead($ctx,'jobs','a');
    return [$a['state'],isset($a['recovery']),btrdStateRead($ctx,'jobs','b')['state'],$GLOBALS['seen']??[]];`,
    {btrdRetentionReconcile:['BTRDRetention.php',"function btrdRetentionReconcile(array $ctx): void {$GLOBALS['seen'][]='retention';}"]});
  assert.deepEqual(out,['recovery_required',false,'running',[]]);
});

test('scheduled work that cannot be queued does not keep the pass from the monitor and the queue',async()=>{
  const out=await run(`${job('q','snapshot','queued')}$drains=0;$code=null;try{btrdProtectionTick($ctx,static function()use(&$drains){$drains++;});}catch(BTRDException $e){$code=$e->errorCode;}
    return [$code,$drains,$GLOBALS['seen']??[]];`,
    {btrdScheduleTick:['BTRDScheduler.php',"function btrdScheduleTick(array $ctx,int $now): array {btrdFail('STATE_UNAVAILABLE','The flash is read only');}"],
     btrdMonitorPass:['BTRDNotifications.php',"function btrdMonitorPass(array $ctx): array {$GLOBALS['seen'][]='monitor';return[];}"]});
  assert.deepEqual(out,['STATE_UNAVAILABLE',1,['monitor']]);
});

test('cleanup reconciliation asks no further receiver and starts no further run once a stop is asked',async()=>{
  const fsid='99999999-9999-4999-9999-999999999999';
  const ref=n=>`['fsid'=>'${fsid}','uuid'=>'cccccccc-cccc-4ccc-8ccc-00000000000${n}','subvol_id'=>'${500+n}','path_token'=>'YQ','mount_identity'=>'m']`;
  const out=await run(`$receiver=['fsid'=>'${fsid}','uuid'=>'88888888-8888-4888-8888-888888888888','subvol_id'=>'256','path_token'=>'','mount_identity'=>'m'];
    $target=static fn(string $id,string $mount)=>['id'=>$id,'type'=>'ssh','credential_id'=>'c1','ref'=>['mount_identity'=>$mount]+$receiver];
    btrdStateWrite($ctx,'definitions','p1',['schema'=>1,'source'=>${ref(9)},'targets'=>[$target('r1','m1'),$target('r2','m2')]]);
    $entry=static fn(array $ref,string $id,string $mount)=>['ref'=>['mount_identity'=>$mount]+$ref,'mode'=>'target-prune','target_id'=>$id,'transport'=>'ssh'];
    btrdRetentionJournalWrite($ctx,'j1','p1',[$entry(${ref(1)},'r1','m1'),$entry(${ref(2)},'r2','m2')]);
    btrdRetentionJournalWrite($ctx,'j2','p1',[['ref'=>${ref(3)},'mode'=>'snapshot-prune','target_id'=>null,'transport'=>'local']]);
    btrdRetentionReconcile($ctx);
    $during=['asked'=>$GLOBALS['asked']??[],'disks'=>$GLOBALS['disks']??0,'journal'=>count(btrdStateList($ctx,'retention_journal')),'marked'=>count(btrdStateList($ctx,'ownership'))];
    unlink('${flag}');$GLOBALS['calm']=true;btrdRetentionReconcile($ctx);
    return $during+['after'=>count(btrdStateList($ctx,'retention_journal'))];`,
    {btrdRetentionRemoteGone:['BTRDRetention.php',`function btrdRetentionRemoteGone(array $ctx,array $receiver,array $refs): array {$GLOBALS['asked'][]=$receiver['target']['id'];if(empty($GLOBALS['calm']))touch('${flag}');return[$refs,[]];}`],
     btrdCurrentRef:['BTRDInventory.php',"function btrdCurrentRef(array $ctx,array $ref): array {return[];}"],
     btrdObjectRoot:['BTRDInventory.php',"function btrdObjectRoot(array $current): array {return[];}"],
     btrdCredentialFiles:['BTRDCredentials.php',"function btrdCredentialFiles(array $ctx,string $id): array {return[];}"],
     btrdInventory:['BTRDInventory.php',"function btrdInventory(array $ctx): array {$GLOBALS['disks']=($GLOBALS['disks']??0)+1;return['complete'=>true,'filesystems'=>[['fsid'=>'99999999-9999-4999-9999-999999999999','subvolumes'=>[]]]];}"],
     btrdRetentionMarkDeleted:['BTRDRetention.php',"function btrdRetentionMarkDeleted(array $ctx,string $jobId,array $gone): void {}"]});
  assert.deepEqual(out,{asked:['r1'],disks:0,journal:2,marked:0,after:0});
});

test('rebinding reads no further definition once a stop is asked, and puts none on hold',async()=>{
  const out=await run(`foreach(['a','b']as$id)btrdStateWrite($ctx,'definitions',$id,['schema'=>1,'id'=>$id,'enabled'=>true,'source'=>['mount_identity'=>'m'],'scope'=>['objects'=>[],'targets'=>[]]]);
    btrdRebindReturned($ctx);$wait=btrdRunDirectory($ctx,'locks').'/.rebind-wait';
    return [$GLOBALS['disks']??0,is_file($wait),array_column(btrdStateList($ctx,'definitions'),'enabled')];`,
    {btrdMountedPlaces:['BTRDRebind.php',"function btrdMountedPlaces(array $ctx): ?array {return['fsids'=>[],'paths'=>[],'mounts'=>[],'unnamed'=>[],'epochs'=>[]];}"],
     btrdRefPlace:['BTRDRebind.php',"function btrdRefPlace(array $ref,array $places): string {return'replaced';}"],
     btrdInventoryOf:['BTRDInventory.php',`function btrdInventoryOf(array $ctx,array $refs): array {$GLOBALS['disks']=($GLOBALS['disks']??0)+1;touch('${flag}');return['complete'=>false,'filesystems'=>[]];}`]});
  assert.deepEqual(out,[1,false,[true,true]]);
});

// An array stop during a device operation has to ask btrfs to stop it. The kernel's answers are put in by name, and
// `events` is the order in which the stop asked for things.
const device={
  btrdDeviceStopInventory:['BTRDDevices.php',"function btrdDeviceStopInventory(array $ctx): array {return['filesystems'=>[['fsid'=>'f','root_ref'=>$GLOBALS['root']]]];}"],
  btrdDeviceBusy:['BTRDDevices.php',"function btrdDeviceBusy(array $ctx,string $fsid): ?string {return $GLOBALS['busy'];}"],
  btrdDeviceOwnJob:['BTRDDevices.php',"function btrdDeviceOwnJob(array $ctx,string $fsid,string $operation): ?array {return btrdStateRead($ctx,'jobs','d1');}"],
  btrdDeviceCancel:['BTRDDevices.php',"function btrdDeviceCancel(array $ctx,array $filesystem,string $operation): array {$GLOBALS['events'][]='device-'.$operation.'-cancel';$GLOBALS['busy']=null;$GLOBALS['gone'][]='d1';return[];}"],
  btrdHookCancel:['BTRDHooks.php',"function btrdHookCancel(array $ctx,string $jobId): ?string {return null;}"],
};
const process_=(id,pid)=>`'process'=>['pid'=>${pid},'pgid'=>${pid},'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>'${id}']`;
const root=`$GLOBALS['root']=['kind'=>'filesystem','fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','subvol_id'=>'5','mount_identity'=>['root_token'=>'L21udA','mount_id'=>'30']];`;
const resize=`${root}btrdStateWrite($ctx,'jobs','d1',['schema'=>1,'type'=>'device-remove','state'=>'running','scope'=>['objects'=>[$GLOBALS['root']],'targets'=>[],'exclusions'=>[]],'payload'=>[],'stages'=>[],'retained'=>[],${process_('d1',90)}]);
  $GLOBALS['events']=[];$GLOBALS['gone']=[];$onCancel=static function(string $id){};
  $ctx['process_probe']=static function(int $pid){$id=[90=>'d1',91=>'other'][$pid];if(in_array($id,$GLOBALS['gone'],true))btrdFail('PROCESS_GONE','gone');return['pid'=>$pid,'pgid'=>$pid,'boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','start_time'=>'1','job_id'=>$id];};
  $ctx['cancel_process']=static function(array $owned)use(&$onCancel){$GLOBALS['events'][]='cancel '.$owned['job_id'];$GLOBALS['gone'][]=$owned['job_id'];$onCancel($owned['job_id']);return['ok'=>true];};$ctx['stop_seconds']=1;`;
const hooked=id=>`$row=btrdStateRead($ctx,'jobs','${id}');$row['stages']=[['name'=>'hook-pre','time'=>1]];btrdStateCas($ctx,'jobs','${id}',$row['revision'],$row);`;
const done=`return ['code'=>$code,'events'=>$GLOBALS['events']];`;

test('an array stop asks btrfs to stop a device operation before a job with hooks takes its time',async()=>{
  const out=await run(`${resize}$GLOBALS['busy']='device remove';${job('other','snapshot','running',`,${process_('other',91)}`)}${hooked('other')}${stop()}${done}`,device);
  assert.deepEqual(out,{code:null,events:['device-remove-cancel','cancel other']});
});

test('a device operation that reaches btrfs only during the array stop is asked to stop too',async()=>{
  // Its job runs, but btrfs is not busy with it yet; it gets there while a job with hooks, cancelled after the first
  // question, is cancelled.
  const out=await run(`${resize}$GLOBALS['busy']=null;$onCancel=static function(){$GLOBALS['busy']='device remove';};${job('other','snapshot','running',`,${process_('other',91)}`)}${hooked('other')}${stop()}${done}`,device);
  assert.deepEqual(out,{code:null,events:['cancel other','device-remove-cancel']});
});

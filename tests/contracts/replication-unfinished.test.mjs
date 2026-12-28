// R-08: a run removes the unfinished copy that this replication started itself, and sends again. Every other copy stays.
import {test} from 'node:test';import assert from 'node:assert/strict';
import {go,world,fixture} from '../replication-world.mjs';
import {runtime} from '../php-runtime.mjs';

test('the next run removes the unfinished copy this replication started, sends it again and says so',async()=>{
 const out=await go(`
  $path=cut($ctx);$old=copies()[$path];$W['calls']=[];$third=run($ctx,'j3');
  $audit=array_column(array_column(btrdStateRead($ctx,'audit','events')['entries'],'event'),'action');
  return ['third'=>$third,'old'=>$old,'now'=>copies()[$path]??null,'stages'=>stages($ctx,'j3'),'deletes'=>count(array_keys($W['calls'],'delete')),'audit'=>$audit,'name'=>basename($path)];`);
 assert.equal(out.third.ok,true,JSON.stringify(out.third));
 assert.equal(out.third.warning,'UNFINISHED_COPY_REMOVED');
 assert.deepEqual(out.third.children[0].removed_unfinished,[out.name]);
 assert.equal(out.deletes,1);
 assert.notEqual(out.now.uuid,out.old.uuid);assert.equal(out.now.ro,true,'the snapshot was sent again');
 const order=['unfinished-copy-intent','unfinished-copy-removed','target-intent'].map(n=>out.stages.indexOf(n));
 assert.ok(order[0]>=0&&order[0]<order[1]&&order[1]<order[2],out.stages.join());
 assert.ok(out.audit.includes('replication-unfinished-removed'));
});

test('a death between the removal and the new send leaves nothing to repair: the next run sends',async()=>{
 const out=await go(`
  $path=cut($ctx);$W['send']='die';$third=run($ctx,'j3');$W['send']='ok';$gone=!isset(copies()[$path]);$W['calls']=[];$fourth=run($ctx,'j4');
  return ['third'=>$third,'gone'=>$gone,'fourth'=>$fourth,'deletes'=>count(array_keys($W['calls'],'delete')),'now'=>copies()[$path]??null];`);
 assert.equal(out.third.ok,false);assert.equal(out.gone,true);assert.match(out.third.children[0].message,/unfinished copy .* was removed/i);
 assert.equal(out.fourth.ok,true,JSON.stringify(out.fourth));assert.equal(out.deletes,0);assert.equal(out.now.ro,true);
});

const kept={
 'a copy with a received UUID':`$W['fs']['/mnt/backup']['rows'][$path]['received_uuid']='99999999-9999-4999-8999-999999999999';`,
 'a read-only copy':`$W['fs']['/mnt/backup']['rows'][$path]['ro']=true;`,
 'a copy made writable by hand after it was received':`$W['fs']['/mnt/backup']['rows'][$path]['receive_transid']='41';`,
 'a subvolume older than the record':`$W['fs']['/mnt/backup']['rows'][$path]['otime']['sec']-=3600;`,
 'the default subvolume':`$W['default']=$W['fs']['/mnt/backup']['rows'][$path]['subvol_id'];`,
 'a copy in use':`$W['busy']=['Cannot inspect process 7'];`,
 'a copy that holds a subvolume':`add('/mnt/backup',$path.'/inner');`,
 'a protected copy':`$ref=['fsid'=>$W['fs']['/mnt/backup']['fsid'],'uuid'=>$W['fs']['/mnt/backup']['rows'][$path]['uuid']];btrdStateCas($ctx,'ownership',hash('sha256',$ref['fsid'].':'.$ref['uuid']),0,['schema'=>1,'managed'=>false,'kind'=>'external','protected'=>true]);`,
 'a copy another record refers to':`$r=$W['fs']['/mnt/backup']['rows'][$path];btrdStateCas($ctx,'references','other',0,['schema'=>1,'kind'=>'clone','state'=>'active','target'=>['fsid'=>$W['fs']['/mnt/backup']['fsid'],'uuid'=>$r['uuid'],'subvol_id'=>$r['subvol_id'],'path_token'=>t64($path),'mount_identity'=>$receiver['mount_identity']]]);`,
 'a copy whose job still runs':`$job=btrdStateRead($ctx,'jobs','j2');$job['state']='running';btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`,
 'a copy whose job record is gone':`$job=btrdStateRead($ctx,'jobs','j2');btrdStateDelete($ctx,'jobs','j2',$job['revision']);`,
 'a copy recorded for another receive folder':`$job=btrdStateRead($ctx,'jobs','j2');foreach($job['stages']as &$s)if($s['name']==='target-intent')$s['evidence']['private']['root']['uuid']='99999999-9999-4999-8999-999999999999';unset($s);btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`,
 'another object than the one recovery saw':`$job=btrdStateRead($ctx,'jobs','j2');$job['recovery']=['receives'=>[['target_id'=>'local_b','target'=>['uuid'=>'99999999-9999-4999-8999-999999999999','subvol_id'=>'999','path_token'=>t64($path)]]]];btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`,
 'a copy whose source snapshot is gone':`unset($W['fs']['/mnt/pool']['rows']['.btrfs-director/snapshots/job1/'.basename($path)]);`,
 'a subvolume the owner created later under the same name':`unset($W['fs']['/mnt/backup']['rows'][$path]);add('/mnt/backup',$path);$uuid=copies()[$path]['uuid'];`,
 'a copy the owner changed after the interruption':`$W['fs']['/mnt/backup']['rows'][$path]['generation']='8';`,
 'a copy of which nothing was recorded':`$job=btrdStateRead($ctx,'jobs','j2');$job['stages']=array_values(array_filter($job['stages'],static fn($s)=>$s['name']!=='unfinished-copy-recorded'));btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`,
 'a copy that was there before the transfer':`$job=btrdStateRead($ctx,'jobs','j2');foreach($job['stages']as &$s)if($s['name']==='target-intent')$s['evidence']['before_uuids']=[$uuid];unset($s);btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`,
 'a copy while the process of its job lives':`$job=btrdStateRead($ctx,'jobs','j2');$job['process']=['pid'=>4242,'pgid'=>4242,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'start_time'=>'1','job_id'=>'j2'];btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);$ctx['process_probe']=static fn($pid)=>$job['process'];`,
 'a copy beside another unverified copy':`add('/mnt/backup','.btrfs-director/receives/local_b/btrd_job1.000');`,
};
for(const [what,change] of Object.entries(kept))test('the run keeps '+what+' and sends nothing',async()=>{
 const out=await go(`
  $path=cut($ctx);$uuid=copies()[$path]['uuid'];${change}$W['calls']=[];$third=run($ctx,'j3');
  return ['third'=>$third,'kept'=>(copies()[$path]['uuid']??null)===$uuid,'calls'=>$W['calls']];`);
 assert.equal(out.third.ok,false);assert.equal(out.kept,true);
 assert.equal(out.third.children[0].code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out.third));
 assert.equal(out.calls.includes('delete'),false);assert.equal(out.calls.includes('btrbk:send'),false);
});

// A run that failed earlier and meant to send the same snapshot may hold the copy for its recovery, without a record of its own.
test('an earlier interrupted run that holds the copy does not keep it from being removed',async()=>{
 const out=await go(`
  $path=cut($ctx);$job=btrdStateRead($ctx,'jobs','j2');$r=$W['fs']['/mnt/backup']['rows'][$path];unset($job['id'],$job['revision']);
  $job['stages']=array_values(array_filter($job['stages'],static fn($s)=>$s['name']==='target-intent'));$job['retained']=[['reason'=>'recovery-discovery','candidate_only'=>true,'ref'=>['fsid'=>$W['fs']['/mnt/backup']['fsid'],'uuid'=>$r['uuid'],'subvol_id'=>$r['subvol_id'],'path_token'=>t64($path),'mount_identity'=>$receiver['mount_identity']]]];
  btrdStateCas($ctx,'jobs','earlier',0,$job);$third=run($ctx,'j3');return ['third'=>$third,'name'=>basename($path)];`);
 assert.deepEqual(out.third.children[0].removed_unfinished,[out.name],JSON.stringify(out.third));
});

// A killed worker or a reboot: the run records nothing itself, the pass that finds it dead does.
const killed=`$path=cut($ctx);$job=btrdStateRead($ctx,'jobs','j2');$job['state']='running';$job['stages']=array_values(array_filter($job['stages'],static fn($s)=>$s['name']!=='unfinished-copy-recorded'));btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);
  $records=static function()use($ctx){return array_values(array_filter(btrdStateRead($ctx,'jobs','j2')['stages'],static fn($s)=>$s['name']==='unfinished-copy-recorded'));};`;

test('the run that fails records the unfinished copy it left, after a sync',async()=>{
 const out=await go(`
  $path=cut($ctx);$record=null;foreach(btrdStateRead($ctx,'jobs','j2')['stages']as $s)if($s['name']==='unfinished-copy-recorded')$record=$s['evidence'];
  return ['record'=>$record,'row'=>copies()[$path],'name'=>basename($path),'synced'=>in_array('syncfs:/mnt/backup',$W['calls'],true)];`);
 assert.deepEqual(out.record?.copies,{[out.name]:{fsid:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',uuid:out.row.uuid,subvol_id:out.row.subvol_id,generation:'7'}});
 assert.equal(out.synced,true);
});

test('the pass that finds a killed run records the copy once, and the next run removes it',async()=>{
 const out=await go(killed+`
  btrdReconcileJobs($ctx);$first=$records();btrdReconcileJobs($ctx);$again=$records();$third=run($ctx,'j3');
  return ['state'=>btrdStateRead($ctx,'jobs','j2')['state'],'first'=>count($first),'again'=>count($again),'third'=>$third,'name'=>basename($path)];`);
 assert.equal(out.state,'recovery_required');assert.equal(out.first,1);assert.equal(out.again,1);
 assert.deepEqual(out.third.children[0].removed_unfinished,[out.name],JSON.stringify(out.third));
});

test('a later pass never records a copy again: a change in between is noticed',async()=>{
 const out=await go(killed+`
  btrdReconcileJobs($ctx);$W['fs']['/mnt/backup']['rows'][$path]['generation']='8';$job=btrdStateRead($ctx,'jobs','j2');unset($job['recovery']);btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);
  btrdReconcileJobs($ctx);$third=run($ctx,'j3');return ['third'=>$third,'kept'=>isset(copies()[$path]),'records'=>count($records())];`);
 assert.equal(out.records,1);assert.equal(out.kept,true);assert.equal(out.third.children[0].code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out.third));
 assert.match(out.third.children[0].message,/changed/i);
});

// A Cancel kills the worker: `proc` is its identity until then. `writer` is a process of its transfer that is still there.
const running=killed+`
  $job=btrdStateRead($ctx,'jobs','j2');$job['process']=['pid'=>4242,'pgid'=>4242,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'start_time'=>'1','job_id'=>'j2'];btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);
  $alive=true;$ctx['process_probe']=static function($pid)use(&$alive,$job){if(!$alive)btrdFail('PROCESS_GONE','gone');return $job['process'];};
  $ctx['cancel_process']=static function($owned)use(&$alive){$alive=false;return ['ok'=>true];};
  $ctx['execution_limits']['transfer-stop']=0;
  $ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'s1'];
  $writer=static function(){@mkdir('/proc/777',0755,true);file_put_contents('/proc/777/environ',"LC_ALL=C\0BTRD_TRANSFER_JOB=j2\0");};`;
const after=`$third=run($ctx,'j3');$now=btrdStateRead($ctx,'jobs','j2');
  return ['state'=>$now['state'],'error'=>$now['error']??null,'records'=>array_column(array_column($records(),'evidence'),'copies'),'third'=>$third,'kept'=>isset(copies()[$path])&&!copies()[$path]['ro'],'name'=>basename($path)];`;
const removed=out=>{assert.equal(out.records.length,1,JSON.stringify(out));assert.deepEqual(Object.keys(out.records[0]),[out.name]);assert.deepEqual(out.third.children[0].removed_unfinished,[out.name],JSON.stringify(out.third));};
const left=out=>{assert.equal(out.kept,true);assert.equal(out.third.children[0].code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out.third));};
const finish=`btrdStateCas($ctx,'dispatches','j2',0,['schema'=>1,'state'=>'intent','job_id'=>'j2','created'=>1,'attempts'=>1]);$alive=false;btrdDispatchFinish($ctx,'j2',9,'');`;

test('a dispatcher that sees its worker die records the unfinished copy',async()=>{
 const out=await go(running+finish+after);
 assert.equal(out.error,'WORKER_EXITED_UNVERIFIED');removed(out);
});

test('a dispatcher that finishes a Cancel nobody confirmed records the unfinished copy',async()=>{
 const out=await go(running+`$job=btrdStateRead($ctx,'jobs','j2');$job['cancel_requested']=true;btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);`+finish+after);
 assert.equal(out.error,'CANCEL_UNVERIFIED');removed(out);
});

test('a Cancel records the unfinished copy, once, and the next run removes it',async()=>{
 const out=await go(running+`btrdCancel($ctx,'j2');btrdReconcileJobs($ctx);`+after);
 assert.equal(out.state,'cancelled');removed(out);
});

test('nothing is recorded while a process of the transfer may still write',async()=>{
 const cancel=await go(running+`$writer();btrdCancel($ctx,'j2');unlink('/proc/777/environ');btrdReconcileJobs($ctx);`+after);
 assert.equal(cancel.state,'cancelled');assert.deepEqual(cancel.records.flatMap(Object.keys),[]);left(cancel);
 const died=await go(running+`$writer();`+finish+`unlink('/proc/777/environ');`+after);
 assert.deepEqual(died.records.flatMap(Object.keys),[]);left(died);
});

test('a Cancel that could not stop the worker records nothing',async()=>{
 const out=await go(running+`$ctx['cancel_process']=static fn($owned)=>['ok'=>false];btrdCancel($ctx,'j2');$alive=false;`+after);
 assert.equal(out.state,'recovery_required');assert.equal(out.records.length,0);left(out);
});

test('the send tells the helper its job, so that what it starts can be found',async()=>{
 const out=await go(`run($ctx,'j1');$sent=null;foreach($W['payloads']as $p)if($p['mode']==='send')$sent=$p['job_id']??null;return $sent;`);
 assert.equal(out,'j1');
});

// An array stop is the whole of btrdRuntimeStop, and a start the whole of btrdRuntimeStart. Both load their own context:
// here they are given the one of this test. The WASM runtime has no installed manifest or Linux platform for a start.
async function inRuntime(script){
 const php=await runtime();try{
  const replace=(name,fn,body)=>{const file='/app/src/include/'+name;php.writeFile(file,php.readFileAsText(file).replace('function '+fn+'(','function fixtureOriginal_'+fn+'(')+'\n'+body+'\n');};
  replace('BTRDApplication.php','btrdLoadContext','function btrdLoadContext(array $auth,string $path): array {return $GLOBALS["ctx"];}');
  replace('BTRDRuntime.php','btrdInstalledRuntime',"function btrdInstalledRuntime(): array {return['helper_sha256'=>str_repeat('a',64)];}");
  replace('BTRDRuntime.php','btrdPlatformCapabilities','function btrdPlatformCapabilities(array $base): array {return[];}');
  replace('BTRDRebind.php','btrdRefreshRuntimeDefinitions',"function btrdRefreshRuntimeDefinitions(array $ctx,?array $only=null,array &$current=[]): array {$GLOBALS['after_records']=array_values(array_intersect(array_keys($ctx),['record_until','record_in_start','execution_deadline']));return['updated'=>[],'blocked'=>[]];}");
  // A start makes its own state folder and looks for the mount it is on.
  const files={...fixture.files,'/proc/self/mountinfo':fixture.files['/proc/self/mountinfo']+'1 0 0:2 / / rw - rootfs rootfs rw\n25 1 8:1 / /boot rw - vfat /dev/sda1 rw\n','/boot/config/plugins/.fixture':'','/fixture/settings.json':JSON.stringify({schema:1,helper_sha256:'a'.repeat(64),capabilities:{}}),'/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'};
  const runner='/app/php-runner.php';php.writeFile(runner,php.readFileAsText(runner).replace("'message'=>$e->getMessage()]","'message'=>$e->getMessage().' '.basename($e->getFile()).':'.$e->getLine()]"));
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture:{...fixture,files,script:"chmod('/var/lib/btrfs.director/.owner',0600);chmod('/fixture/settings.json',0600);"+world+script}}));
  const parsed=JSON.parse((await php.run({scriptPath:'/app/php-runner.php'})).text);if(parsed.error)throw new Error(JSON.stringify(parsed.error));return parsed.result;
 }finally{php.exit();}
}
// The killed replication with a second job behind it. Its clock runs ten times as fast: the 45 s of a stop are 4.5 s here.
const stopping=running+`
  $other=$job;unset($other['id'],$other['revision']);$other['type']='snapshot';$other['stages']=[];$other['process']=['pid'=>4343,'pgid'=>4343,'job_id'=>'zz']+$job['process'];btrdStateCas($ctx,'jobs','zz',0,$other);
  $events=[];$gone=[];$began=hrtime(true);$base=$GLOBALS['btrd_test_now'];$ctx['clock']=static function()use($base,$began){return $base+(int)((hrtime(true)-$began)/1e8);};
  $ctx['process_probe']=static function($pid)use(&$gone,$ctx){foreach(['j2','zz']as $id){$p=btrdStateRead($ctx,'jobs',$id)['process'];if($p['pid']===$pid&&empty($gone[$id]))return $p;}btrdFail('PROCESS_GONE','gone');};
  $ctx['cancel_process']=static function($owned)use(&$gone,&$events,$ctx){$gone[$owned['job_id']]=true;$events[]=['cancel',$owned['job_id'],($ctx['clock'])()];return ['ok'=>true];};
  $sync=static fn()=>true;$ctx['sync_start']=static function(string $mount)use(&$events,&$sync,$ctx){$events[]=['sync',$mount,($ctx['clock'])()];return $sync;};
  unset($ctx['execution_limits']['transfer-stop']);`;
const stopped=`$GLOBALS['ctx']=$ctx;$code=null;try{btrdRuntimeStop('/fixture/settings.json');}catch(BTRDException $e){$code=$e->errorCode.' '.$e->getMessage();}
  return ['code'=>$code,'events'=>array_map(static fn($e)=>$e[0].' '.$e[1],$events),'seconds'=>($ctx['clock'])()-$base,'copies'=>array_merge([],...array_map(static fn($e)=>array_keys($e['evidence']['copies']),$records())),'other'=>btrdStateRead($ctx,'jobs','zz')['state'],'name'=>basename($path)];`;

test('an array stop cancels every job before it waits for any transfer, and ends in time',async()=>{
 const out=await inRuntime(stopping+`$writer();`+stopped);
 assert.equal(out.code,null,JSON.stringify(out));assert.equal(out.other,'cancelled');assert.ok(out.seconds<45,JSON.stringify(out));
 assert.deepEqual(out.events,['cancel j2','cancel zz']);assert.deepEqual(out.copies,[]);
});

test('an array stop records the unfinished copy after everything is cancelled',async()=>{
 const out=await inRuntime(stopping+stopped);
 assert.equal(out.code,null,JSON.stringify(out));assert.deepEqual(out.events,['cancel j2','cancel zz','sync /mnt/backup']);assert.deepEqual(out.copies,[out.name]);
});

test('an array stop leaves a sync that does not end, and records nothing',async()=>{
 const out=await inRuntime(stopping+`$sync=static fn()=>null;`+stopped);
 assert.equal(out.code,null,JSON.stringify(out));assert.ok(out.seconds<45,JSON.stringify(out));assert.deepEqual(out.copies,[]);
});

test('an array stop with the receiver already gone leaves the marker and runs no sync',async()=>{
 const out=await inRuntime(stopping+`file_put_contents('/proc/self/mountinfo',preg_replace('~^.* /mnt/backup .*\\n~m','',file_get_contents('/proc/self/mountinfo')));`+stopped.replace("return ['code'","return ['marks'=>count(array_keys(array_column(btrdStateRead($ctx,'jobs','j2')['stages'],'name'),'unfinished-copy-waiting')),'code'"));
 assert.equal(out.code,null,JSON.stringify(out));assert.equal(out.marks,1);assert.deepEqual(out.events,['cancel j2','cancel zz']);assert.deepEqual(out.copies,[]);
});

// Outside the stop itself a raised flag ends the record at once: the drain must give up its lock.
const flag=`if(!is_dir(dirname(BTRD_STOP_REQUEST)))mkdir(dirname(BTRD_STOP_REQUEST),0700,true);touch(BTRD_STOP_REQUEST);clearstatcache();`;
test('a raised stop flag: the dispatcher records nothing',async()=>{
 const out=await go(running+flag+finish+`return ['copies'=>array_merge([],...array_map(static fn($e)=>array_keys($e['evidence']['copies']),$records())),'syncs'=>count(preg_grep('/^syncfs/',$W['calls']))];`);
 assert.deepEqual(out,{copies:[],syncs:1});
});

test('a stop flag raised while the reconcile syncs ends the wait, and nothing is recorded',async()=>{
 const out=await go(killed+`$ctx['sync_start']=static function(){${flag}return static fn()=>null;};
  btrdReconcileJobs($ctx);return ['copies'=>array_merge([],...array_map(static fn($e)=>array_keys($e['evidence']['copies']),$records())),'state'=>btrdStateRead($ctx,'jobs','j2')['state']];`);
 assert.deepEqual(out,{copies:[],state:'recovery_required'});
});

// A new boot: the kernel has another identity and says when it started.
const reboot=`file_put_contents('/proc/sys/kernel/random/boot_id',"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee\\n");file_put_contents('/proc/stat',"cpu 1 2 3\\nbtime ".$GLOBALS['btrd_test_now']++."\\n");`;

// N-1: the receiver is not mounted when the interruption becomes known.
const unmounted=`$mounts=file_get_contents('/proc/self/mountinfo');
  $unmount=static function()use($mounts){file_put_contents('/proc/self/mountinfo',preg_replace('~^.* /mnt/backup .*\\n~m','',$mounts));};$mount=static function()use($mounts){file_put_contents('/proc/self/mountinfo',$mounts);};
  $marks=static function()use($ctx){return array_values(array_filter(btrdStateRead($ctx,'jobs','j2')['stages'],static fn($s)=>$s['name']==='unfinished-copy-waiting'));};
  $copiesOf=static fn(array $records)=>array_merge([],...array_map(static fn($e)=>array_keys($e['evidence']['copies']),$records));
  $revision=static fn()=>btrdStateRead($ctx,'jobs','j2')['revision'];`;

test('a receiver that is not mounted gets one marker, nothing more while it stays away, and the record once it is back',async()=>{
 const out=await go(killed+unmounted+`
  $unmount();btrdReconcileJobs($ctx);$before=$revision();$W['calls']=[];btrdReconcileJobs($ctx);btrdReconcileJobs($ctx);
  $away=['marks'=>array_column($marks(),'evidence'),'records'=>count($records()),'written'=>$revision()-$before,'calls'=>$W['calls'],'state'=>btrdStateRead($ctx,'jobs','j2')['state']];
  $mount();btrdReconcileJobs($ctx);$there=$revision();btrdReconcileJobs($ctx);$later=$revision()-$there;$found=$copiesOf($records());$count=count($records());$third=run($ctx,'j3');
  return ['away'=>$away,'later'=>$later,'found'=>$found,'records'=>$count,'marks'=>count($marks()),'third'=>$third,'name'=>basename($path)];`);
 assert.deepEqual(out.away,{marks:[{target_id:'local_b',reason:'RECEIVER_NOT_MOUNTED'}],records:0,written:0,calls:[],state:'recovery_required'});
 assert.equal(out.records,1);assert.deepEqual(out.found,[out.name]);assert.equal(out.marks,1);assert.equal(out.later,0);
 assert.deepEqual(out.third.children[0].removed_unfinished,[out.name],JSON.stringify(out.third));
});

// The journal names the receiver as it was mounted before the power cut.
test('after a reboot the copy on the mounted receiver is recorded',async()=>{
 const out=await go(killed+unmounted+`
  ${reboot}btrdReconcileJobs($ctx);return ['found'=>$copiesOf($records()),'name'=>basename($path)];`);
 assert.deepEqual(out.found,[out.name]);
});

test('a run whose receiver disappears under it leaves the marker, and the record follows',async()=>{
 const out=await go(unmounted+`
  run($ctx,'j1');$W['send']='cut';$process=$ctx['process'];$ctx['process']=static function(array $argv,string $input,array $limits=[])use($process,$unmount){$out=$process($argv,$input,$limits);if((json_decode($input,true)['payload']['mode']??null)==='send')$unmount();return $out;};
  run($ctx,'j2');$ctx['process']=$process;$W['send']='ok';
  // The worker dies before it stores its result: the pass that finds it adds no second marker.
  $job=btrdStateRead($ctx,'jobs','j2');$job['state']='running';btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);btrdReconcileJobs($ctx);
  $away=['marks'=>count($marks()),'records'=>stages($ctx,'j2')];$mount();btrdReconcileJobs($ctx);
  $records=array_values(array_filter(btrdStateRead($ctx,'jobs','j2')['stages'],static fn($s)=>$s['name']==='unfinished-copy-recorded'));return ['away'=>$away,'found'=>$copiesOf($records),'marks'=>count($marks())];`);
 assert.equal(out.away.marks,1,JSON.stringify(out));assert.ok(!out.away.records.includes('unfinished-copy-recorded'));assert.equal(out.found.length,1);assert.equal(out.marks,1);
});

test('a Cancel while the receiver is away leaves the marker; the cancelled job gets its record later',async()=>{
 const out=await go(running+unmounted+`
  $unmount();btrdCancel($ctx,'j2');btrdReconcileJobs($ctx);$away=[count($marks()),count($records())];$mount();btrdReconcileJobs($ctx);
  return ['away'=>$away,'found'=>$copiesOf($records()),'state'=>btrdStateRead($ctx,'jobs','j2')['state'],'name'=>basename($path)];`);
 assert.deepEqual(out.away,[1,0]);assert.deepEqual(out.found,[out.name]);assert.equal(out.state,'cancelled');
});

test('a recovery confirmed while the receiver is away keeps the record owed',async()=>{
 const out=await go(killed+unmounted+`
  $unmount();btrdReconcileJobs($ctx);$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'s1'];
  $review=btrdRecoveryReview($ctx,'j2');$resolved=btrdRecoveryResolve($ctx,'j2',$review['token']);$mount();btrdReconcileJobs($ctx);
  return ['resolved'=>$resolved['state'],'found'=>$copiesOf($records()),'name'=>basename($path)];`);
 assert.equal(out.resolved,'cancelled');assert.deepEqual(out.found,[out.name]);
});

// What appears under that name after the interruption was noticed is not from the interrupted transfer.
test('a subvolume created after the marker is not recorded, and the empty record is final',async()=>{
 const out=await go(killed+unmounted+`
  $unmount();btrdReconcileJobs($ctx);unset($W['fs']['/mnt/backup']['rows'][$path]);$GLOBALS['btrd_test_now']+=100;add('/mnt/backup',$path);$uuid=copies()[$path]['uuid'];
  $mount();btrdReconcileJobs($ctx);$first=$copiesOf($records());$W['fs']['/mnt/backup']['rows'][$path]['otime']['sec']-=100;btrdReconcileJobs($ctx);$third=run($ctx,'j3');
  return ['records'=>count($records()),'found'=>$first,'third'=>$third,'kept'=>copies()[$path]['uuid']===$uuid];`);
 assert.equal(out.records,1);assert.deepEqual(out.found,[]);assert.equal(out.kept,true);assert.equal(out.third.children[0].code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out.third));
});

test('a job with neither record nor marker is never recorded later',async()=>{
 const out=await go(killed+unmounted+`
  $job=btrdStateRead($ctx,'jobs','j2');$job['state']='recovery_required';btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);btrdReconcileJobs($ctx);return [count($records()),count($marks())];`);
 assert.deepEqual(out,[0,0]);
});

// N-7: a start has 60 s in all. Its clock here runs ten times as fast, so the 20 s of the records are 2 s.
const starting=killed+unmounted+`
  $base=$GLOBALS['btrd_test_now'];$began=hrtime(true);$ctx['clock']=static function()use($base,$began){return $base+(int)((hrtime(true)-$began)/1e8);};
  $sync=static fn()=>true;$ctx['sync_start']=static function(string $mountpoint)use(&$sync){return $sync;};
  $timeouts=[];$process=$ctx['process'];$ctx['process']=static function(array $argv,string $input,array $limits=[])use($process,&$timeouts){
    // The launcher that a start publishes: a crontab that simply follows update_cron.
    if($argv[0]!=='/helper'){if($argv[0]==='/bin/bash')$GLOBALS['crontab']=(string)@file_get_contents('/fixture-cron/worker.cron');elseif(end($argv)==='-')$GLOBALS['crontab']=$input;return['exit'=>0,'stdout'=>$GLOBALS['crontab']??''];}
    $q=json_decode($input,true);if($q['operation']==='identity'&&isset($q['payload']['sync']))$timeouts[]=$limits['timeout']??null;return $process($argv,$input,$limits);};
  $writer=static function(){@mkdir('/proc/777',0755,true);file_put_contents('/proc/777/environ',"LC_ALL=C\\0BTRD_TRANSFER_JOB=j2\\0");};
  $GLOBALS['btrd_test_now']+=5;`;
const started=`$GLOBALS['ctx']=$ctx;$t=hrtime(true);$code=btrdRuntimeStart('/boot/config/plugins/btrfs.director/settings.json')['code'];$seconds=(hrtime(true)-$t)/1e8;
  $at=['code'=>$code,'seconds'=>$seconds,'marks'=>count($marks()),'records'=>count($records()),'reasons'=>array_column(array_column($marks(),'evidence'),'reason'),'after'=>$GLOBALS['after_records']];`;
// While a transfer still writes, the next pass neither waits for it nor writes anything.
const slow=`$sync=static function()use($ctx){static $from=null;$from??=($ctx['clock'])();return ($ctx['clock'])()-$from<60?null:true;};`;
const next=`$sync=static fn()=>true;$still=null;if(is_file('/proc/777/environ')){$ctx['execution_limits']['transfer-stop']=2;$before=$revision();$t=hrtime(true);btrdReconcileJobs($ctx);$still=[$revision()-$before,count($records()),(hrtime(true)-$t)<1e9];}
  @unlink('/proc/777/environ');btrdReconcileJobs($ctx);return $at+['still'=>$still,'found'=>$copiesOf($records()),'name'=>basename($path)];`;
const late=out=>{assert.equal(out.code,'READY',JSON.stringify(out));assert.ok(out.seconds>=15&&out.seconds<45,JSON.stringify(out));
 assert.deepEqual([out.marks,out.records,out.reasons,out.after],[1,0,['OUT_OF_TIME'],[]],JSON.stringify(out));assert.deepEqual(out.found,[out.name]);};

test('a start does not wait for a long sync: it marks the record and the next pass makes it',async()=>{
 late(await inRuntime(starting+slow+started+next));
});

test('a start does not wait out a transfer that still writes',async()=>{
 const out=await inRuntime(starting+`$writer();unset($ctx['execution_limits']['transfer-stop']);`+started+next);
 late(out);assert.deepEqual(out.still,[0,0,true]);
});

test('inside a start the identity of a copy has only the time that is left',async()=>{
 const out=await inRuntime(starting+started+`return $at+['timeouts'=>$timeouts];`);
 assert.deepEqual([out.records,out.marks,out.after],[1,0,[]],JSON.stringify(out));assert.equal(out.timeouts.length,1);assert.ok(out.timeouts[0]>0&&out.timeouts[0]<=20,JSON.stringify(out.timeouts));
});

test('a start gives all jobs one deadline',async()=>{
 const out=await inRuntime(starting+slow+`$other=btrdStateRead($ctx,'jobs','j2');unset($other['id'],$other['revision']);btrdStateCas($ctx,'jobs','j9',0,$other);`+started+`
  return $at+['other'=>array_count_values(array_column(btrdStateRead($ctx,'jobs','j9')['stages'],'name'))['unfinished-copy-waiting']??0];`);
 assert.ok(out.seconds<30,JSON.stringify(out));assert.deepEqual([out.marks,out.other],[1,1]);
});

test('a stop asked for during the records of a start ends them; the record stays owed',async()=>{
 const out=await inRuntime(starting+`$ctx['sync_start']=static function(){${flag}return static fn()=>null;};`+started+`
  @unlink(BTRD_STOP_REQUEST);$ctx['sync_start']=static fn()=>static fn()=>true;`+next);
 assert.ok(out.seconds<15,JSON.stringify(out));assert.deepEqual([out.marks,out.records],[1,0]);assert.deepEqual(out.found,[out.name]);
});

test('a run that could not send again keeps the unfinished copy and asks for Run full',async()=>{
 const out=await go(`
  $d=btrdStateRead($ctx,'definitions','job1');$W['send']='cut';$first=run($ctx,'j1');$W['send']='ok';$path=array_key_first(copies());
  $d['enabled']=false;unset($d['grant']);btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);$W['calls']=[];$next=run($ctx,'j2');
  return ['next'=>$next,'kept'=>isset(copies()[$path]),'calls'=>$W['calls']];`);
 assert.equal(out.next.children[0].code,'FULL_REVIEW_REQUIRED');assert.equal(out.kept,true);assert.equal(out.calls.includes('delete'),false);
});

test('Inspect before running names the copy the run will remove and does not block on it; it deletes nothing',async()=>{
 const out=await go(`
  $path=cut($ctx);$W['calls']=[];$preview=btrdReplicationPreview($ctx,'job1');
  return ['preview'=>$preview,'kept'=>isset(copies()[$path]),'calls'=>$W['calls'],'name'=>basename($path)];`);
 assert.equal(out.preview.ready,true,JSON.stringify(out.preview));assert.deepEqual(out.preview.blockers,[]);
 assert.equal(out.preview.targets[0].unfinished.length,1);assert.ok(out.preview.targets[0].unfinished[0].name.endsWith(out.name));
 assert.equal(out.kept,true);assert.equal(out.calls.includes('delete'),false);
});

test('Inspect before running finds the snapshots of a job with its own snapshot folder',async()=>{
 const out=await go(`
  $W['at']='.snapshots/data/btrd_job1';$d=btrdStateRead($ctx,'definitions','job1');$d['snapshot_folder']='.snapshots/data';$d['grant']['revision']=$d['revision']+1;btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);
  $path=cut($ctx);$preview=btrdReplicationPreview($ctx,'job1');return ['preview'=>$preview,'name'=>basename($path)];`);
 assert.equal(out.preview.ready,true,JSON.stringify(out.preview));
 assert.equal(out.preview.targets[0].unfinished.length,1);assert.ok(out.preview.targets[0].unfinished[0].name.endsWith(out.name));
});

test('Inspect before running still blocks on an unfinished copy that is in use',async()=>{
 const out=await go(`cut($ctx);$W['busy']=['Cannot inspect process 7'];return btrdReplicationPreview($ctx,'job1');`);
 assert.equal(out.ready,false);assert.equal(out.blockers[0].code,'RECEIVER_PARENT_UNVERIFIED');assert.equal(out.targets[0].unfinished,undefined);
});

// Over SSH the receiver deletes only finished read-only copies: the unfinished one stays, and the run says why.
test('an unfinished copy on an SSH receiver is named and left there',async()=>{
 const out=await go(`
  $first=run($ctx,'j1');$snapshot=null;foreach($W['fs']['/mnt/pool']['rows']as $p=>$r)if(str_starts_with($p,'.btrfs-director/snapshots/job1/'))$snapshot=$r+['name'=>basename($p)];
  $listing=['rows'=>[['fsid'=>'cccccccc-cccc-4ccc-8ccc-cccccccccccc','uuid'=>'77777777-7777-4777-8777-777777777777','subvol_id'=>'300','ino'=>'256','path_token'=>t64($snapshot['name']),'ro'=>false,'received_uuid'=>null,'receive_transid'=>'0','send_transid'=>'0']]];
  $target=['id'=>'t1','type'=>'ssh','credential_id'=>'c1','credential_revision'=>1,'ref'=>['fsid'=>'cccccccc-cccc-4ccc-8ccc-cccccccccccc','uuid'=>'dddddddd-dddd-4ddd-8ddd-dddddddddddd','subvol_id'=>'256','path_token'=>'','mount_identity'=>['transport'=>'ssh','mount_id'=>'1']]];
  $job=btrdStateCas($ctx,'jobs','old',0,['schema'=>1,'type'=>'replication','state'=>'recovery_required','definition_id'=>'job1','scope'=>$definition['scope'],'retained'=>[],'stages'=>[['name'=>'target-intent','time'=>$GLOBALS['btrd_test_now'],'evidence'=>['target_id'=>'t1','receiver'=>$target,'objects'=>[],'sending'=>[$snapshot['name']=>$snapshot['uuid']],'before_uuids'=>[]]]]]);
  $d=btrdStateRead($ctx,'definitions','job1');$sources=[$snapshot['name']=>['ref'=>['fsid'=>$W['fs']['/mnt/pool']['fsid'],'uuid'=>$snapshot['uuid']],'ro'=>true]];
  $found=btrdReplicationStarted($ctx,$d,$target,$listing['rows'],null,$sources,'now');
  try{btrdReceiverParentsGuard($ctx,$d,$target,$listing['rows'],null,$sources,[],array_fill_keys(array_keys($found),BTRD_UNFINISHED_SSH));return 'passed';}catch(BTRDException $e){return ['code'=>$e->errorCode,'message'=>$e->getMessage(),'found'=>count($found),'name'=>$snapshot['name']];}`);
 assert.equal(out.code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out));assert.equal(out.found,1);assert.ok(out.message.includes(out.name));
 assert.match(out.message,/unfinished copy.*cannot remove it over SSH/s);
});

test('the journal of a transfer names every snapshot it may send, not only the new one',async()=>{
 const out=await go(`
  run($ctx,'j1');$W['send']='die';run($ctx,'j2');run($ctx,'j3');
  foreach(btrdStateRead($ctx,'jobs','j3')['stages']as $s)if($s['name']==='target-intent')return ['sending'=>$s['evidence']['sending'],'objects'=>count($s['evidence']['objects'])];`);
 assert.equal(out.objects,1);assert.equal(Object.keys(out.sending).length,2);
});

// F-1: recorded late, or after a reboot, only what is proven unchanged since the interruption.
const owner=unmounted+`
  $edit=static function()use($path){global $W;$W['fs']['/mnt/backup']['rows'][$path]['generation']='8';$W['fs']['/mnt/backup']['rows'][$path]['ctime']=['sec'=>$GLOBALS['btrd_test_now'],'nsec'=>0];};
  $uuid=copies()[$path]['uuid'];
  // The operator confirms the interrupted run, the start binds the definition to what is mounted now, the job runs again.
  $again=static function()use(&$ctx,$path,&$uuid,$records,$copiesOf){
    $web=['auth'=>['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'s1']]+$ctx;
    if(btrdStateRead($ctx,'jobs','j2')['state']==='recovery_required'){$review=btrdRecoveryReview($web,'j2');btrdRecoveryResolve($web,'j2',$review['token']);}
    btrdRefreshRuntimeDefinitions(['auth'=>['authenticated'=>true,'method'=>'CLI','worker'=>true]]+$ctx);$third=run($ctx,'j3');
    return ['found'=>$copiesOf($records()),'records'=>count($records()),'third'=>$third,'kept'=>(copies()[$path]['uuid']??null)===$uuid,'name'=>basename($path)];};`;
const keptCopy=out=>{assert.deepEqual([out.records,out.found,out.kept],[1,[],true],JSON.stringify(out));assert.equal(out.third.children[0].code,'RECEIVER_PARENT_UNVERIFIED',JSON.stringify(out.third));};
const removedCopy=out=>{assert.deepEqual([out.records,out.found,out.kept],[1,[out.name],false],JSON.stringify(out));assert.equal(out.third.ok,true,JSON.stringify(out.third));assert.deepEqual(out.third.children[0].removed_unfinished,[out.name]);};

test('A, K: a copy changed after its receiver came back is not recorded late, and stays',async()=>{
 const out=await go(killed+owner+`
  $unmount();btrdReconcileJobs($ctx);$mount();$GLOBALS['btrd_test_now']+=5*86400;$edit();
  $preview=btrdReplicationPreview($ctx,'job1');btrdReconcileJobs($ctx);return $again()+['preview'=>$preview];`);
 keptCopy(out);assert.equal(out.preview.ready,false,JSON.stringify(out.preview));assert.equal(out.preview.targets[0].unfinished,undefined);
});

test('an unchanged copy whose receiver was away is recorded late and removed by a run that succeeds',async()=>{
 removedCopy(await go(killed+owner+`$unmount();btrdReconcileJobs($ctx);$mount();$GLOBALS['btrd_test_now']+=5*86400;btrdReconcileJobs($ctx);return $again();`));
});

test('after a reboot an unchanged copy is recorded and removed by a run that succeeds',async()=>{
 removedCopy(await go(killed+owner+`${reboot}$GLOBALS['btrd_test_now']+=5*86400;btrdReconcileJobs($ctx);return $again();`));
});

test('C: a copy changed between a reboot and the start of the plugin stays',async()=>{
 keptCopy(await go(killed+owner+`${reboot}$GLOBALS['btrd_test_now']+=5*86400;$edit();btrdReconcileJobs($ctx);return $again();`));
});

test('C2: another subvolume that the owner put under that name after a reboot stays',async()=>{
 keptCopy(await go(killed+owner+`${reboot}$GLOBALS['btrd_test_now']+=5*86400;unset($W['fs']['/mnt/backup']['rows'][$path]);$uuid=add('/mnt/backup',$path)['uuid'];btrdReconcileJobs($ctx);return $again();`));
});

test('after a reboot without a boot time nothing is recorded',async()=>{
 keptCopy(await go(killed+owner+`${reboot}file_put_contents('/proc/stat',"cpu 1 2 3\\n");btrdReconcileJobs($ctx);return $again();`));
});

test('a late record of a copy whose change time is not answered is not made',async()=>{
 keptCopy(await go(killed+owner+`$unmount();btrdReconcileJobs($ctx);$mount();unset($W['fs']['/mnt/backup']['rows'][$path]['ctime']);btrdReconcileJobs($ctx);return $again();`));
});

// The bound is the earlier of the two.
test('a change after the marker and before the next boot keeps the copy',async()=>{
 keptCopy(await go(killed+owner+`$unmount();btrdReconcileJobs($ctx);$GLOBALS['btrd_test_now']+=100;$edit();$GLOBALS['btrd_test_now']+=100;${reboot}$mount();btrdReconcileJobs($ctx);return $again();`));
});

test('a change after the boot and before the marker keeps the copy',async()=>{
 keptCopy(await go(killed+owner+`${reboot}$GLOBALS['btrd_test_now']+=100;$edit();$GLOBALS['btrd_test_now']+=100;$unmount();btrdReconcileJobs($ctx);$mount();btrdReconcileJobs($ctx);return $again();`));
});

// Without a reboot and without a marker the record is what it was: a receiver mounted anew is not followed.
test('a receiver mounted anew in the same boot before anybody looked: nothing is recorded',async()=>{
 const out=await go(killed+unmounted+`$W['backup_mount_id']='92';file_put_contents('/proc/self/mountinfo',str_replace('32 1 0:32','92 1 0:32',$mounts));btrdReconcileJobs($ctx);return [count($records()),$copiesOf($records()),count($marks())];`);
 assert.deepEqual(out,[1,[],0]);
});

// The change time moves with every write: nothing that is compared or signed may hold it.
test('the change time is in no inventory, record or review: a write between two reviews changes nothing',async()=>{
 const out=await go(killed+`
  btrdReconcileJobs($ctx);$web=['auth'=>['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'s1']]+$ctx;
  $first=btrdRecoveryReview($web,'j2');foreach($W['fs']as &$fs)foreach($fs['rows']as &$row)$row['ctime']=['sec'=>$GLOBALS['btrd_test_now']+999,'nsec'=>5];unset($fs,$row);
  $second=btrdRecoveryReview($web,'j2');$state=btrdRecoveryResolve($web,'j2',$first['token'])['state'];
  $stored=json_encode([btrdInventory($ctx),btrdStateList($ctx,'jobs'),btrdStateList($ctx,'definitions'),btrdStateList($ctx,'ownership'),btrdStateList($ctx,'reviews')]);
  unset($first['token'],$second['token'],$first['expires'],$second['expires']);
  return ['same'=>$first==$second,'state'=>$state,'ctime'=>str_contains($stored,'ctime')];`);
 assert.deepEqual(out,{same:true,state:'cancelled',ctime:false});
});

// F-3: a late attempt that cannot look properly keeps the record owed.
const sysfs=`$ctx['paths']['sys']='/fsys';foreach(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'=>'vda','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'=>'vdb']as$f=>$n){mkdir('/fsys/fs/btrfs/'.$f.'/devices',0755,true);touch('/fsys/fs/btrfs/'.$f.'/devices/'.$n);}`;
const partial=`$whole=$ctx['process'];$broken=static function(array $argv,string $input,array $limits=[])use($whole){$out=$whole($argv,$input,$limits);if(json_decode($input,true)['operation']==='list')$out['data']['complete']=false;return $out;};`;
const elsewhere=`$move=static function()use($mounts){global $W;$W['fs']['/mnt/other']=$W['fs']['/mnt/backup'];file_put_contents('/proc/self/mountinfo',str_replace('/mnt/backup','/mnt/other',$mounts));};`;

test('an incomplete listing on a late attempt keeps the marker, and the complete one records',async()=>{
 const out=await go(killed+unmounted+partial+`
  $unmount();btrdReconcileJobs($ctx);$mount();$ctx['process']=$broken;$before=$revision();btrdReconcileJobs($ctx);$held=[count($records()),$revision()-$before];
  $ctx['process']=$whole;btrdReconcileJobs($ctx);return ['held'=>$held,'found'=>$copiesOf($records()),'name'=>basename($path)];`);
 assert.deepEqual(out.held,[0,0]);assert.deepEqual(out.found,[out.name]);
});

for(const [what,setup] of [['',''],[' that sysfs names',sysfs]])test('a receiver under another path on a late attempt keeps the marker (a filesystem'+(what||' that sysfs does not name')+')',async()=>{
 const out=await go(killed+unmounted+elsewhere+setup+`
  $unmount();btrdReconcileJobs($ctx);$move();$before=$revision();btrdReconcileJobs($ctx);$held=[count($records()),$revision()-$before];
  unset($W['fs']['/mnt/other']);$mount();btrdReconcileJobs($ctx);return ['held'=>$held,'found'=>$copiesOf($records()),'name'=>basename($path)];`);
 assert.deepEqual(out.held,[0,0]);assert.deepEqual(out.found,[out.name]);
});

// F-2: the minute pass starts the queue for an owed record, and only when it can be made.
const ticking=killed+unmounted+sysfs+`
  $d=btrdStateRead($ctx,'definitions','job1');$d['enabled']=false;btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);
  $drains=0;$minute=static function()use(&$ctx,&$drains){$GLOBALS['btrd_test_now']+=60;$c=$ctx;$c['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true];
    btrdProtectionTick($c,static function()use(&$drains,&$ctx){$drains++;btrdReconcileJobs($ctx);});};
  $unmount();btrdReconcileJobs($ctx);`;

test('the minute pass starts the queue for an owed record once its receiver is mounted, and not otherwise',async()=>{
 const out=await go(ticking+elsewhere+`
  $before=$revision();$W['calls']=[];$minute();$minute();$away=[$drains,$W['calls'],$revision()-$before];
  $move();$minute();$other=[$drains,$W['calls']];
  // Mounted at its place as well, but second: an inventory names it by the other path, so nothing is read for it.
  file_put_contents('/proc/self/mountinfo',"30 1 0:32 / /mnt/other rw - btrfs /dev/vdb rw\\n".$mounts);$minute();$second=[$drains,$W['calls']];unset($W['fs']['/mnt/other']);
  $mount();$writer=static function(){@mkdir('/proc/777',0755,true);file_put_contents('/proc/777/environ',"BTRD_TRANSFER_JOB=j2\\0");};$writer();$minute();$writing=$drains;unlink('/proc/777/environ');
  $minute();$there=[$drains,$copiesOf($records())];$minute();$minute();return ['away'=>$away,'other'=>$other,'second'=>$second,'writing'=>$writing,'there'=>$there,'after'=>$drains,'name'=>basename($path)];`);
 assert.deepEqual(out.away,[0,[],0]);assert.deepEqual(out.other,[0,[]]);assert.deepEqual(out.second,[0,[]]);assert.equal(out.writing,0);assert.deepEqual(out.there,[1,[out.name]]);assert.equal(out.after,1);
});

test('the minute pass asks again after 1, 2, 4 minutes for a record that cannot be made, and at once after a mount',async()=>{
 const out=await go(ticking+partial+`
  $mount();$ctx['process']=$broken;$before=$revision();$at=[];for($i=0;$i<12;$i++){$was=$drains;$minute();if($drains>$was)$at[]=$i;}
  $written=$revision()-$before;file_put_contents('/proc/self/mountinfo',str_replace('31 1 0:31','93 1 0:31',$mounts));$ctx['process']=$whole;$was=$drains;$minute();
  return ['at'=>$at,'written'=>$written,'mounted'=>$drains-$was,'found'=>$copiesOf($records()),'name'=>basename($path)];`);
 assert.deepEqual(out.at,[0,1,3,7]);assert.equal(out.written,0);assert.equal(out.mounted,1);assert.deepEqual(out.found,[out.name]);
});

// Both times bound the record: one that says "older" does not outweigh the other.
test('a creation time after the marker keeps the copy, whatever its change time says',async()=>{
 keptCopy(await go(killed+owner+`$unmount();btrdReconcileJobs($ctx);$W['fs']['/mnt/backup']['rows'][$path]['otime']['sec']+=1000;$mount();btrdReconcileJobs($ctx);return $again();`));
});

test('a job whose worker cannot be judged does not keep the minute pass from the queue',async()=>{
 const out=await go(ticking+`
  $mount();$job=btrdStateRead($ctx,'jobs','j2');$job['process']=['pid'=>4242];btrdStateCas($ctx,'jobs','j2',$job['revision'],$job);$ctx['process_probe']=static function($pid){throw new RuntimeException('unreadable');};
  // The failure is logged; the harness takes any output on stderr for a failure of its own.
  ini_set('error_log','/fixture-log');
  $queued=$job;unset($queued['id'],$queued['revision'],$queued['process']);$queued['state']='queued';$queued['stages']=[];btrdStateCas($ctx,'jobs','z1',0,$queued);
  $GLOBALS['btrd_test_now']+=60;$c=$ctx;$c['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true];$n=0;btrdProtectionTick($c,static function()use(&$n){$n++;});return $n;`);
 assert.equal(out,1);
});

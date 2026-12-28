// Replication, file restore and folder conversion run detached: snapshots go on beside them, everything else waits.
// flock does not conflict inside PHP-wasm, so which locks are taken and released is checked natively
// (tests/native/long-jobs.php); here: what is held, what is refused, which lock files a job takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};
const run=(script,settings={})=>scenario(script,{settings:{auth:cli,...settings}});
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const token=path=>Buffer.from(path).toString('base64url');
const ref=(path,uuid=A,fsid=A)=>({fsid,uuid,subvol_id:'256',path_token:token(path),mount_identity:'mount'});
const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
const job=(id,type,state,object,extra='')=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'${state}','scope'=>['objects'=>[${php(object)}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]${extra}]);`;
const process_=`$owned=['pid'=>77,'pgid'=>77,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'start_time'=>'1','job_id'=>'long'];$ctx['process_probe']=static fn(int $pid)=>$owned;`;
const running=type=>`${process_}${job('long',type,'running',ref('data'),",'process'=>$owned")}`;
const all=['snapshot','policy','replication','restore','delete-snapshots','delete','rename','properties','archive','movedirectory','scrub-start','balance-start','defrag','device-add','rollback','quota','convertdirectory','balance-pause','scrub-cancel','replace-cancel'];
const transfers=['replication','restore','convertdirectory','resumeconversion','archive','movedirectory','deletedirectory'];

const held=type=>run(`${running(type)}
  foreach(${php(all)} as $queued)btrdStateWrite($ctx,'jobs','q-'.$queued,['schema'=>1,'type'=>$queued,'state'=>'queued','scope'=>['objects'=>[${php(ref('data'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);
  ${job('q-elsewhere','delete','queued',ref('data',B,B))}
  $ids=array_map(static fn($id)=>substr($id,2),array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs'))));sort($ids);return $ids;`);

test('beside a running transfer only snapshots and the controls start',async()=>{
  const waiting=all.filter(type=>!['snapshot','policy','balance-pause','scrub-cancel','replace-cancel'].includes(type)).sort();
  for(const type of transfers)assert.deepEqual(await held(type),waiting,type);
});

test('a transfer starts beside a running scrub, balance or defragment',async()=>{
  for(const type of ['scrub-start','balance-start','defrag']){
    const out=await held(type);
    for(const free of ['replication','restore','policy','snapshot','delete'])assert.ok(!out.includes(free),type+' '+free);
    for(const waits of ['rollback','convertdirectory','quota','scrub-start','device-add'])assert.ok(out.includes(waits),type+' '+waits);
  }
});

test('a rollback or conversion behind a transfer waits, as before; behind maintenance it is refused',async()=>{
  const scope={objects:[ref('data')],targets:[],exclusions:[]};
  const refused=type=>run(`${running(type)}try{btrdMaintenanceGuard($ctx,'rollback',${php(scope)});return 'waits';}catch(BTRDException $e){return $e->errorCode;}`);
  assert.equal(await refused('replication'),'waits');
  assert.equal(await refused('scrub-start'),'MAINTENANCE_BUSY');
  // Both at once: the maintenance decides, whichever record is listed first.
  assert.equal(await run(`${running('replication')}${job('other','balance-start','running',ref('data'),",'process'=>array_replace($owned,['job_id'=>'other'])")}
    try{btrdMaintenanceGuard($ctx,'rollback',${php(scope)});return 'waits';}catch(BTRDException $e){return $e->errorCode;}`),'MAINTENANCE_BUSY');
});

test('the lock files of each kind of job',async()=>{
  const out=await run(`$out=[];$scope=['objects'=>[${php(ref('data'))}],'targets'=>[],'exclusions'=>[]];
    $directory=btrdRunDirectory($ctx,'locks');
    foreach(['policy','snapshot','delete','replication','restore','convertdirectory','resumeconversion','archive','movedirectory','deletedirectory','cancelconversion','scrub-start','defrag','rollback','device-add'] as $type){
      foreach(glob($directory.'/*.lock') as $file)unlink($file);
      btrdWithLocks($ctx,$scope,static fn()=>[],btrdLockMode($type));
      $taken=[];foreach(['maintenance','transfer','fs'] as $key)if(is_file($directory.'/'.hash('sha256',$key.':${A}').'.lock'))$taken[]=$key;$out[$type]=$taken;
    }return $out;`);
  assert.deepEqual(out,{
    policy:['fs'],snapshot:['fs'],delete:['transfer','fs'],replication:['transfer','fs'],restore:['transfer','fs'],
    convertdirectory:['maintenance','transfer','fs'],resumeconversion:['maintenance','transfer','fs'],
    archive:['transfer','fs'],movedirectory:['transfer','fs'],deletedirectory:['transfer','fs'],cancelconversion:['maintenance','transfer','fs'],
    'scrub-start':['maintenance','transfer','fs'],defrag:['maintenance','transfer','fs'],
    rollback:['maintenance','transfer','fs'],'device-add':['maintenance','transfer','fs']});
});

test('the queue waits for a transfer until its snapshot is made, then leaves it to run alone',async()=>{
  const out=await run(`${running('replication')}
    $before=btrdDispatchReleased($ctx,'long');
    btrdJobCheckpoint($ctx,'long','transfer-started',[]);
    $after=btrdDispatchReleased($ctx,'long');
    ${job('scrub','scrub-start','running',ref('data'))}
    return [$before,$after,btrdDispatchReleased($ctx,'scrub'),
      array_map(static fn($type)=>in_array($type,BTRD_DETACHED_JOBS,true),${php([...transfers,'policy','snapshot','cancelconversion','cleanupmutation'])})];`);
  // Cancel of a conversion removes no files and the cleanup removes one journal: both are short and stay in the queue.
  assert.deepEqual(out,[false,true,true,[...transfers.map(()=>true),false,false,false,false]]);
});

test('a running transfer is not mistaken for maintenance: its own probes stay short',async()=>{
  const definition={source:ref('data'),targets:[{id:'local1',type:'local',ref:ref('received',B,B)}]};
  assert.deepEqual(await run(`${running('replication')}$definition=${php(definition)};btrdReplicationProbeLimits($ctx,$definition);return $ctx['execution_limits'];`),
    {identity:90,list:90,'ssh-query':90},'the content comparison of an interrupted copy keeps its long limit');
});

test('a snapshot policy without a fresh snapshot is reported like a replication',async()=>{
  const out=await run(`$now=($ctx['clock'])();
    $policy=['id'=>'p1','kind'=>'policy','name'=>'Hourly data','enabled'=>true,'timing'=>['frequency'=>'hourly','timezone'=>'UTC'],'source'=>${php(ref('data'))},'targets'=>[]];
    $done=static fn(int $age)=>[['definition_id'=>'p1','type'=>'policy','state'=>'completed','finished_at'=>$now-$age,'updated'=>$now-$age]];
    $codes=static fn(array $issues)=>array_map(static fn($i)=>[$i['code'],str_contains($i['message'],'Hourly data')],$issues);
    return [$codes(btrdReplicationAlertIssues([$policy],$done(600),$now)),$codes(btrdReplicationAlertIssues([$policy],$done(86400),$now)),
      $codes(btrdReplicationAlertIssues([$policy],[['definition_id'=>'p1','type'=>'policy','state'=>'queued','created'=>$now-86400,'updated'=>$now-86400]],$now)),
      $codes(btrdReplicationAlertIssues([array_replace($policy,['enabled'=>false])],$done(86400),$now))];`);
  assert.deepEqual(out,[[],[['POLICY_MISSED',true]],[['POLICY_UNVERIFIED',true]],[]]);
});

// An SSH receiver is not in the job's scope; before transfers ran detached the one queue kept them apart.
test('a second replication to the same SSH receiver waits for the running one',async()=>{
  const C='cccccccc-cccc-cccc-cccc-cccccccccccc';
  const define=(id,uuid)=>`btrdStateWrite($ctx,'definitions','${id}',['schema'=>1,'kind'=>'replication','targets'=>[['id'=>'far','type'=>'ssh','ref'=>${php(ref('backup',uuid,C))}]]]);`;
  const out=await run(`${process_}${define('one',C)}${define('two',C)}${define('three',B)}
    ${job('long','replication','running',ref('data'),",'process'=>$owned,'definition_id'=>'one'")}
    ${job('same','replication','queued',ref('data',B,B),",'definition_id'=>'two'")}
    ${job('other','replication','queued',ref('data',B,B),",'definition_id'=>'three'")}
    return array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs')));`);
  assert.deepEqual(out,['same']);
});

// One ZIP is made at a time (one lock, one budget); the one queue kept them apart before they ran detached.
test('a second ZIP waits, also for another filesystem',async()=>{
  const out=await run(`${running('archive')}${job('zip','archive','queued',ref('data',B,B))}${job('other','delete','queued',ref('data',B,B))}
    return array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs')));`);
  assert.deepEqual(out,['zip']);
});

// Retention asks the reference graph: what a queued or running ZIP reads stays.
test('the snapshot a ZIP reads is referenced until the ZIP ends',async()=>{
  const out=await run(`$out=[];foreach(['queued','running','completed'] as $state){
    btrdStateWrite($ctx,'jobs','zip',['schema'=>1,'type'=>'archive','state'=>$state,'scope'=>['objects'=>[${php(ref('data'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
    $out[$state]=btrdReferences($ctx,${php(ref('data'))})['blocked'];}return $out;`);
  assert.deepEqual(out,{queued:true,running:true,completed:false});
});

// A recursive permission change walks a whole tree, so it runs as the folder deletion does. The single one is short.
const acl=recursive=>",'payload'=>['acl'=>['recursive'=>"+recursive+"]]";

test('a recursive permission change holds the transfer lock only, a single one stays in the queue',async()=>{
  const out=await run(`${process_}${job('tree','acl','running',ref('data'),acl(true)+",'process'=>$owned")}
    $queued=['snapshot'=>'snapshot','delete'=>'delete','replication'=>'replication','tree2'=>'acl'];
    foreach($queued as $id=>$type)btrdStateWrite($ctx,'jobs','q-'.$id,['schema'=>1,'type'=>$type,'state'=>'queued','scope'=>['objects'=>[${php(ref('data'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>['acl'=>['recursive'=>true]]]);
    $waiting=array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs')));sort($waiting);
    $blocks=btrdDispatchReleased($ctx,'tree');btrdJobCheckpoint($ctx,'tree','transfer-started',[]);
    ${job('one','acl','running',ref('data'),acl(false))}
    return [$waiting,$blocks,btrdDispatchReleased($ctx,'tree'),btrdDispatchReleased($ctx,'one'),
      btrdJobSubject(btrdStateRead($ctx,'jobs','tree')),btrdJobSubject(btrdStateRead($ctx,'jobs','one'))];`);
  assert.deepEqual(out.slice(0,4),[['q-delete','q-replication','q-tree2'],false,true,false]);
  assert.match(out[4],/^the recursive permission change/);assert.match(out[5],/^the acl job/);
});

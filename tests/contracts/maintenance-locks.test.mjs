// Long maintenance holds its own lock: what waits behind it and what is refused while a subvolume is rewritten.
// flock does not conflict inside PHP-wasm, so the locks themselves are checked natively (tests/native/long-jobs.php).
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};
const run=script=>scenario(script,{settings:{auth:cli}});
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const token=path=>Buffer.from(path).toString('base64url');
const ref=(path,uuid=A,fsid=A)=>({fsid,uuid,subvol_id:'256',path_token:token(path),mount_identity:'mount'});
const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
const job=(id,type,state,object,extra='')=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'${state}','scope'=>['objects'=>[${php(object)}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]${extra}]);`;
const process_=`$owned=['pid'=>77,'pgid'=>77,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'start_time'=>'1','job_id'=>'long'];$ctx['process_probe']=static fn(int $pid)=>$owned;`;

const held=async(type)=>run(`${process_}${job('long',type,'running',ref('data'),",'process'=>$owned")}
  foreach(['snapshot','policy','replication','delete-snapshots','delete','scrub-start','balance-start','defrag','device-add','rollback','quota','convertdirectory','balance-pause','scrub-cancel','replace-cancel'] as $queued)
   btrdStateWrite($ctx,'jobs','q-'.$queued,['schema'=>1,'type'=>$queued,'state'=>'queued','scope'=>['objects'=>[${php(ref('data'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);
  ${job('q-elsewhere','scrub-start','queued',ref('data',B,B))}
  $ids=array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs')));sort($ids);return $ids;`);

test('a long maintenance job holds back only other maintenance and device jobs',async()=>{
  for(const type of ['scrub-start','balance-start','defrag'])
    assert.deepEqual(await held(type),['q-balance-start','q-convertdirectory','q-defrag','q-device-add','q-quota','q-rollback','q-scrub-start'],type);
});

test('a device operation still holds back everything but the controls',async()=>{
  assert.deepEqual(await held('device-add'),['q-balance-start','q-convertdirectory','q-defrag','q-delete','q-delete-snapshots','q-device-add','q-policy','q-quota','q-replication','q-rollback','q-scrub-start','q-snapshot']);
});

const defrag=`${process_}${job('long','defrag','running',ref('data'),`,'process'=>$owned,'payload'=>['ref'=>${php(ref('data'))}]`)}`;
const guard=(cases)=>run(`${defrag}$out=[];foreach(${php(cases)} as $name=>$case){
  try{btrdDefragGuard($ctx,$case['action'],['objects'=>[$case['ref']],'targets'=>[],'exclusions'=>[]],$case['payload']??[]);$out[$name]='allowed';}
  catch(BTRDException $e){$out[$name]=$e->errorCode;}}return $out;`);
const top={kind:'filesystem',fsid:A,subvol_id:'5',mount_identity:'mount'};
const recursive={acl:{recursive:true}};

test('what moves, removes or freezes the subvolume being rewritten is refused',async()=>{
  const cases={
    delete:{action:'delete',ref:ref('data')},
    deleteOuter:{action:'delete',ref:ref('outer',B)},
    rename:{action:'rename',ref:ref('data')},
    rollback:{action:'rollback',ref:ref('data')},
    readonly:{action:'properties',ref:ref('data'),payload:{property:'ro',value:true}},
    compression:{action:'properties',ref:ref('data'),payload:{property:'compression',value:'zstd'}},
    acl:{action:'acl',ref:ref('data'),payload:recursive},
    convertInside:{action:'convertdirectory',ref:ref('data'),payload:{path_token:token('folder')}},
    resumeInside:{action:'resumeconversion',ref:ref('data'),payload:{path_token:token('folder')}},
    deleteFolderHolding:{action:'deletedirectory',ref:top,payload:{path_token:token('data')}},
    convertFromTop:{action:'convertdirectory',ref:top,payload:{path_token:token('data/folder')}},
  };
  const nested=ref('outer/data',A);
  const out=await run(`${process_}${job('long','defrag','running',nested,`,'process'=>$owned,'payload'=>['ref'=>${php(nested)}]`)}
    try{btrdDefragGuard($ctx,'rename',['objects'=>[${php(ref('outer',B))}],'targets'=>[],'exclusions'=>[]],[]);return 'allowed';}catch(BTRDException $e){return $e->errorCode;}`);
  assert.equal(out,'DEFRAG_RUNNING','a subvolume that holds the rewritten one');
  delete cases.deleteOuter;
  assert.deepEqual(await guard(cases),Object.fromEntries(Object.keys(cases).map(name=>[name,'DEFRAG_RUNNING'])));
});

test('snapshots, reads and unrelated objects stay allowed during a defragment',async()=>{
  const cases={
    snapshot:{action:'snapshot',ref:ref('data')},
    policy:{action:'policy',ref:ref('data')},
    replication:{action:'replication',ref:ref('data')},
    restore:{action:'restore',ref:ref('data')},
    aclFolder:{action:'acl',ref:ref('data'),payload:{acl:{recursive:false}}},
    sibling:{action:'delete',ref:ref('data2',B)},
    elsewhere:{action:'delete',ref:ref('data',B,B)},
    deleteFolderInside:{action:'deletedirectory',ref:ref('data'),payload:{path_token:token('folder')}},
    otherFolder:{action:'convertdirectory',ref:top,payload:{path_token:token('other')}},
  };
  assert.deepEqual(await guard(cases),Object.fromEntries(Object.keys(cases).map(name=>[name,'allowed'])));
});

test('a queued job meets the refusal in the worker, and not after the defragment ended',async()=>{
  const out=await run(`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);${defrag}$ran=[];$ctx['handlers']=['delete'=>static function($c,$job)use(&$ran){$ran[]=$job['id'];return ['ok'=>true,'evidence'=>['verified'=>true]];}];
    ${job('during','delete','queued',ref('data'),",'authorization'=>['kind'=>'review','action'=>'delete']")}
    $during=btrdWork($ctx,'during');
    btrdJobMerge($ctx,'long',static function(array $job){$job['state']='completed';unset($job['process']);return$job;});
    ${job('after','delete','queued',ref('data'),",'authorization'=>['kind'=>'review','action'=>'delete']")}
    $after=btrdWork($ctx,'after');
    return [$during['state'],$during['error']??null,$after['state'],$ran];`);
  assert.deepEqual(out,['failed','DEFRAG_RUNNING','completed',['after']]);
});

test('a schedule slot is not counted as missed because a scrub runs',async()=>{
  const out=await run(`${process_}${job('long','scrub-start','running',ref('data'),",'process'=>$owned")}
    ${job('queued','snapshot','queued',ref('data'))}
    return array_keys(btrdHeldJobs($ctx,btrdStateList($ctx,'jobs')));`);
  assert.deepEqual(out,[]);
});

// A commit under balance load can take long: a slow snapshot or deletion must not end in a recovery.
test('creating and deleting a subvolume get the long limit of heavy operations',async()=>{
  const ops=['delete','snapshot','create','subvolume-create','subvolume-snapshot'];
  const root={alias:'source/0',path_token:token('/mnt/pool'),fsid:A,uuid:B,subvol_id:'256',ino:'256'};
  const out=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
    foreach(${php(ops)} as $op)btrdExecConfined($ctx,$op,['expected_scope'=>['roots'=>[${php(root)}]],'payload'=>['alias'=>'source/0']]);
    return array_map(static fn($call)=>$call[2]['timeout'],$GLOBALS['btrd_test_calls']);`,
    {files:{'/helper':'fixture'},process_results:ops.map(operation=>({schema:1,ok:true,operation,data:{}}))});
  assert.deepEqual(out,ops.map(()=>86400));
});

test('a source or receiver under maintenance is slow, not hung: its identity and list probes are not cut at 90 seconds',async()=>{
  const definition={source:ref('data'),targets:[{id:'local1',type:'local',ref:ref('received',B,B)}]};
  const limits=fsid=>run(`${process_}${job('long','scrub-start','running',ref('data',A,fsid),",'process'=>$owned")}
    $definition=${php(definition)};btrdReplicationProbeLimits($ctx,$definition);return $ctx['execution_limits'];`);
  const other='cccccccc-cccc-cccc-cccc-cccccccccccc';
  assert.deepEqual(await limits(other),{identity:90,list:90,'ssh-query':90},'maintenance elsewhere');
  assert.deepEqual(await limits(A),{'ssh-query':90},'the source');
  assert.deepEqual(await limits(B),{'ssh-query':90},'a local receiver');
});

const at=(path,extra={})=>({fsid:A,uuid:A,subvol_id:'256',path_token:token('data'),mount_identity:{root_token:token(path)},...extra});
const whole={kind:'filesystem',fsid:A,subvol_id:'5',mount_identity:{root_token:token('/mnt/pool')}};
const balance=job('long','balance-start','running',whole,",'process'=>$owned");

test('only rollback and folder conversion are refused beside maintenance, on that filesystem only',async()=>{
  const out=await run(`${process_}${balance}$out=[];foreach(['rollback','convert','convertdirectory','resumeconversion','cancelconversion','quota','snapshot','delete'] as $action)foreach(['same'=>'${A}','other'=>'${B}'] as $where=>$fsid){
    $ref=${php(at('/mnt/pool'))};$ref['fsid']=$fsid;try{btrdMaintenanceGuard($ctx,$action,['objects'=>[$ref],'targets'=>[],'exclusions'=>[]]);}catch(BTRDException$e){$out[]=$action.' '.$where.' '.$e->errorCode;}}return $out;`);
  assert.deepEqual(out,['rollback','convert','convertdirectory','resumeconversion','cancelconversion'].map(action=>action+' same MAINTENANCE_BUSY'));
});

test('a rollback or conversion queued before the maintenance started ends as refused and is not left queued',async()=>{
  const out=await run(`${process_}${balance}
    foreach(['rollback','convertdirectory','quota','snapshot'] as $type)btrdStateWrite($ctx,'jobs','q-'.$type,['schema'=>1,'type'=>$type,'state'=>'queued','scope'=>['objects'=>[${php(at('/mnt/pool'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
    $seen=[];btrdDrainQueue($ctx,static function(array $ctx,string $id)use(&$seen):array{$seen[]=$id;btrdJobMerge($ctx,$id,static function(array $job):array{$job['state']='completed';return $job;});return ['job'=>null];},static fn()=>null,static fn()=>null);
    $out=['dispatched'=>$seen];foreach(['rollback','convertdirectory','quota','snapshot'] as $type){$job=btrdStateRead($ctx,'jobs','q-'.$type);$out[$type]=[$job['state'],$job['error']??null,$job['error_message']??null];}return $out;`);
  assert.deepEqual(out.dispatched,['q-snapshot']);
  for(const type of ['rollback','convertdirectory']){assert.deepEqual(out[type].slice(0,2),['failed','MAINTENANCE_BUSY'],type);assert.match(out[type][2],/balance of \/mnt\/pool/);assert.match(out[type][2],/Nothing was changed/);}
  assert.equal(out.quota[0],'queued','quota waits');
});

test('the job list says what a queued job waits for',async()=>{
  const list=running=>run(`${process_}${running}
    foreach(['quota','snapshot','balance-pause'] as $type)btrdStateWrite($ctx,'jobs','q-'.$type,['schema'=>1,'type'=>$type,'state'=>'queued','scope'=>['objects'=>[${php(at('/mnt/pool'))}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
    $out=[];foreach(btrdHistory($ctx,[])['active'] as $job)if($job['state']==='queued')$out[$job['type']]=$job['waiting_for']??null;ksort($out);return $out;`);
  assert.deepEqual(await list(balance),{'balance-pause':null,quota:'the balance of /mnt/pool',snapshot:null});
  assert.deepEqual(await list(job('other','delete','running',at('/mnt/media',{fsid:B}),",'process'=>$owned")),
    {'balance-pause':null,quota:'the delete job of /mnt/media/data',snapshot:'the delete job of /mnt/media/data'});
  // A replication runs detached: another filesystem does not wait for it, and on its own only a snapshot does not.
  assert.deepEqual(await list(job('other','replication','running',at('/mnt/media',{fsid:B}),",'process'=>$owned")),{'balance-pause':null,quota:null,snapshot:null});
  assert.deepEqual(await list(job('other','replication','running',at('/mnt/pool'),",'process'=>$owned")),{'balance-pause':null,quota:'the replication of /mnt/pool/data',snapshot:null});
});

// S20: a comparison of file contents (adoption of an interrupted copy) takes as long as the data is large.
test('the content manifests have no short limit, on either side',async()=>{
  const root={alias:'source/0',path_token:token('/mnt/pool'),fsid:A,uuid:B,subvol_id:'256',ino:'256'};
  const calls=[['manifest',{alias:'source/0'}],['ssh-query',{command:'manifest'}],['ssh-query',{command:'list'}]];
  const out=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$ctx['execution_limits']=['ssh-query'=>90];
    foreach(${php(calls)} as $call)btrdExecConfined($ctx,$call[0],['expected_scope'=>['roots'=>[${php(root)}]],'payload'=>$call[1]]);
    return array_map(static fn($call)=>$call[2]['timeout'],$GLOBALS['btrd_test_calls']);`,
    {files:{'/helper':'fixture'},process_results:calls.map(([operation])=>({schema:1,ok:true,operation,data:{}}))});
  assert.deepEqual(out,[2592000,2592000,90]);
});

// S20: btrfs send cannot resume, so a first full copy of a large disk must not be cut after a day. A dead SSH
// connection ends through ssh's own ServerAlive (btrd-ssh.c), not through this limit.
const longLimit=async ops=>{
  const root={alias:'source/0',path_token:token('/mnt/pool'),fsid:A,uuid:B,subvol_id:'256',ino:'256'};
  return scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
    foreach(${php(ops)} as $op)btrdExecConfined($ctx,$op,['expected_scope'=>['roots'=>[${php(root)}]],'payload'=>['alias'=>'source/0']]);
    return array_map(static fn($call)=>[$call[2]['timeout'],json_decode($call[1],true)['payload']['timeout_seconds']],$GLOBALS['btrd_test_calls']);`,
    {files:{'/helper':'fixture'},process_results:ops.map(operation=>({schema:1,ok:true,operation,data:{}}))});
};
test('a transfer and a file copy get 30 days, as a balance does',async()=>{
  const ops=['btrbk','directory-copy','file-restore'];
  assert.deepEqual(await longLimit(ops),ops.map(()=>[2592000,2592000]));
});
// The kernel goes on with a scrub for days on a large pool; its uncorrectable errors must reach the plugin.
test('a scrub gets 30 days too',async()=>{
  assert.deepEqual(await longLimit(['scrub-start','scrub-resume']),[[2592000,2592000],[2592000,2592000]]);
});

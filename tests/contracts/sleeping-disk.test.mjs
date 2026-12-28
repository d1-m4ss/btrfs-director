// A sleeping hard disk needs 10-30 s to spin up. What the user asked for waits for it, until one deadline per request;
// what the page reads by itself, a change that began and the scan of a running disk keep their limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const token=value=>Buffer.from(value).toString('base64url');
const mountIdentity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:token('/mnt/pool'),device:'0:31'};
const rootIdentity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',ino:'256',ro:false};
const row={uuid:'00000257-cccc-cccc-cccc-cccccccccccc',subvol_id:'257',path_token:token('home'),ro:false,name:'home'};
const ref={fsid,uuid:row.uuid,subvol_id:row.subvol_id,path_token:row.path_token,mount_identity:mountIdentity};
const fsRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const identity=reply('identity',{identity:rootIdentity});
const list=reply('list',{identity:rootIdentity,complete:true,subvolumes:[row],default_subvol_id:'5'});
const inventory=[identity,list];
const php=value=>`json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString('base64')}'),true)`;

/** A helper whose n-th call takes delays[n] seconds: it is cut at the limit it was given, as the real one is. */
const stub=delays=>`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);
 $ctx['busy_scan']=static fn()=>['devs'=>[],'self'=>'','mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>[]];
 $GLOBALS['delays']=${php(delays)};$GLOBALS['seen']=[];$start=$GLOBALS['btrd_test_now'];
 $ctx['process']=static function($argv,$input,$limits){$in=json_decode($input,true);$delay=array_shift($GLOBALS['delays'])??0;$GLOBALS['seen'][]=[$in['operation'],$limits['timeout']];
  if($delay>$limits['timeout']){$GLOBALS['btrd_test_now']+=$limits['timeout'];btrdFail('PROCESS_LIMIT','Native helper exceeded execution limit');}
  $GLOBALS['btrd_test_now']+=$delay;return array_shift($GLOBALS['btrd_test_responses'])??btrdFail('TEST_END','No more answers');};`;
/** spundown: '1' asleep, '0' spinning, null not reported. */
const fixture=(results,{spundown='1',rotational='1',files}={})=>({
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'s1'},paths:{sys:'/fixsys',disks_ini:'/fixsys/disks.ini'}},
 capabilities:{'balance-status':true,rollback:true},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n',
  ...(files??{[`/fixsys/fs/btrfs/${fsid}/devices/vdb`]:'',['/fixsys/class/block/vdb/queue/rotational']:rotational+'\n',
  '/fixsys/disks.ini':`["disk1"]\ndevice="vdb"\nstatus="DISK_OK"\n${spundown===null?'':`spundown="${spundown}"\n`}`})},
 process_results:results,
});
const run=(entry,delays,results,disk)=>scenario(`${stub(delays)}
 try{$r=${entry};$out=['ok'=>true,'result'=>$r];}catch(BTRDException $e){$out=['ok'=>false,'code'=>$e->errorCode,'message'=>$e->getMessage()];}
 return$out+['seen'=>$GLOBALS['seen'],'spent'=>$GLOBALS['btrd_test_now']-$start];`,fixture(results,disk));
const mutation=(action,payload)=>`btrdHttpMutation('${action}',${php(payload)},$ctx)`;
const read=(action,query)=>`btrdHttpRead('${action}',${php(query)},$ctx)`;
const limits=out=>out.seen.map(call=>call[1]);

test('a delete review waits for a sleeping disk and gets its token',async()=>{
 const out=await run(mutation('review',{action:'delete',ref,explicit_foreign:true}),[25],[...inventory,...inventory]);
 assert.ok(out.ok&&out.result.token,JSON.stringify(out));
 assert.deepEqual(limits(out).slice(0,2),[60,35]);
});

for(const [group,payload,results] of [
 ['create',{action:'create',ref:fsRef,name:'new'},inventory],
 ['snapshot',{action:'snapshot',ref,name:'snap'},inventory],
 ['rename',{action:'rename',ref,name:'other'},[...inventory,...inventory]],
 ['properties',{action:'properties',ref,property:'ro',value:true},[...inventory,...inventory]],
])test(`a ${group} review waits for a sleeping disk`,async()=>{
 const out=await run(mutation('review',payload),[25],results);
 assert.ok(out.ok&&out.result.token,JSON.stringify(out));
 assert.equal(out.seen[0][1],60);assert.equal(out.spent,25);
});

for(const [group,payload] of [
 ['rollback',{action:'rollback',ref,snapshot_uuid:row.uuid}],
 ['compression',{action:'properties',ref,property:'compression',value:'zstd'}],
 ['ACL',{action:'acl',ref,acl:{entries:[{tag:'other',permissions:'r--'}]}}],
 ['quota',{action:'quota',ref:fsRef,quota_action:'rescan'}],
 ['maintenance',{action:'scrub-start',ref:fsRef}],
 ['device',{action:'device-stats-reset',ref:fsRef}],
 ['folder action',{action:'deletedirectory',ref,path_token:token('a'),recursive:true}],
])test(`a ${group} review outlives the first slow call`,async()=>{
 const out=await run(mutation('review',payload),[25],inventory);
 assert.notEqual(out.code,'PROCESS_LIMIT',JSON.stringify(out));
 assert.equal(out.seen[0][1],60,JSON.stringify(out));assert.ok(out.seen.length>1,JSON.stringify(out));
});

for(const [name,entry] of [
 ['count shared data',read('space_du',{ref})],
 ['usage check',read('usage',{ref})],
 ['NOCOW check',read('nocow_probe',{ref})],
 ['compression measure',read('compression_probe',{ref})],
 ['live quota read',read('quota_state',{ref:fsRef,live:true})],
])test(`the ${name} that the user started waits for a sleeping disk`,async()=>{
 const out=await run(entry,[25],inventory);
 assert.equal(out.seen[0][1],60,JSON.stringify(out));assert.ok(out.seen.length>1,JSON.stringify(out));
});

test('one deadline holds for several slow calls of one request',async()=>{
 const out=await run(mutation('review',{action:'delete',ref,explicit_foreign:true}),[25,25,25],[...inventory,...inventory]);
 assert.equal(out.code,'PROCESS_LIMIT',JSON.stringify(out));
 assert.deepEqual(limits(out),[60,35,10]);assert.equal(out.spent,60);
});

test('what the page reads by itself keeps the short limit and does not wait',async()=>{
 for(const entry of [read('directories',{ref}),read('device_options',{ref:fsRef}),read('balance_status',{ref:fsRef}),read('property_read',{ref,property:'ro'}),read('quota_state',{ref:fsRef})]){
  const out=await run(entry,[25],inventory);
  assert.ok(out.seen.every(call=>call[1]<=10),entry+' '+JSON.stringify(out));
 }
 const directories=await run(read('directories',{ref}),[25],inventory);
 assert.equal(directories.code,'PROCESS_LIMIT');assert.equal(directories.spent,10);
});

/** One helper call as a request of the user makes it, with its deadline still whole. */
const exec=(operation,disk,{scoped=true,delay=[0]}={})=>run(`(function()use($ctx){$c=$ctx;$c['request_scoped']=${scoped};$c['wake_until']=($c['clock'])()+60;
 return btrdExecConfined($c,'${operation}',['expected_scope'=>['roots'=>[${php({alias:'source/0',path_token:token('/mnt/pool/home'),fsid,uuid:row.uuid,subvol_id:'257',mount_id:'31',ino:'256'})}]],'payload'=>['alias'=>'source/0']]);})()`,delay,[reply(operation,{})],disk);

test('a scan keeps its bound on a disk that spins and on flash, and waits only for one that may sleep',async()=>{
 for(const operation of ['file-plan','file-manifest','manifest','acl-get','nocow-probe']){
  assert.deepEqual(limits(await exec(operation,{spundown:'0'})),[10],operation+' spinning');
  assert.deepEqual(limits(await exec(operation,{rotational:'0',spundown:null})),[10],operation+' flash');
  assert.deepEqual(limits(await exec(operation,{spundown:'1'})),[60],operation+' asleep');
  assert.deepEqual(limits(await exec(operation,{spundown:null})),[60],operation+' not reported');
 }
 assert.deepEqual(limits(await exec('directory-plan',{spundown:'0'})),[60],'directory-plan is bounded by its own budget');
});

test('a change is given what it was given before, and a worker keeps its long limits',async()=>{
 assert.deepEqual(limits(await exec('delete')),[10]);
 assert.deepEqual(limits(await exec('rollback')),[10]);
 assert.deepEqual(limits(await exec('delete',{},{scoped:false})),[86400]);
 assert.deepEqual(limits(await exec('identity',{},{scoped:false})),[300]);
});

test('only a scan answers that the preview is too large when its limit runs out',async()=>{
 const exit=operation=>run(`(function()use($ctx){$c=$ctx;$c['request_scoped']=true;$c['process']=static fn()=>['exit'=>124,'stdout'=>''];
  return btrdExecConfined($c,'${operation}',['expected_scope'=>['roots'=>[${php({alias:'source/0',path_token:token('/mnt/pool'),fsid})}]],'payload'=>['alias'=>'source/0']]);})()`,[],[]);
 assert.equal((await exit('identity')).message,'Native helper exceeded execution limit');
 assert.match((await exit('file-plan')).message,/^Bounded request preview exceeded/);
});

test('an execute waits for a sleeping disk and queues its job',async()=>{
 const request={action:'delete',ref,explicit_foreign:true};
 const out=await run(`(function()use($ctx){$ctx['drain_start']=static function(){};$r=btrdHttpMutation('review',${php(request)},$ctx);
  $GLOBALS['delays']=[25];$GLOBALS['seen']=[];return btrdHttpMutation('execute',['token'=>$r['token'],'action'=>'delete','payload'=>${php(request)}],$ctx);})()`,[],[...inventory,...inventory,...inventory,...inventory]);
 assert.equal(out.ok&&out.result.job.type,'delete',JSON.stringify(out));assert.equal(out.seen[0][1],60);
});

/** An Unraid array disk: the filesystem sits on md1p1, and only disks.ini names the disk behind it. */
const array=(state)=>({files:{[`/fixsys/fs/btrfs/${fsid}/devices/md1p1`]:'','/fixsys/class/block/sdb/queue/rotational':'1\n',
 '/fixsys/disks.ini':`["parity"]\nidx="0"\nname="parity"\ndevice="sdc"\nstatus="DISK_OK"\nspundown="1"\nrotational="1"\n["disk1"]\nidx="1"\nname="disk1"\ndevice="sdb"\ndeviceSb="md1p1"\nrotational="1"\n${state}\n`}});
test('an array disk is judged by its own entry of disks.ini, and only one that is there counts as spinning',async()=>{
 const scan=async state=>limits(await exec('file-plan',array(state)));
 assert.deepEqual(await scan('status="DISK_OK"\nspundown="0"'),[10]);
 assert.deepEqual(await scan('status="DISK_OK"\nspundown="1"'),[60]);
 assert.deepEqual(await scan('status="DISK_DSBL"\nspundown="0"'),[60],'emulated');
 assert.deepEqual(await scan('status="DISK_NP"\nspundown="0"'),[60],'missing');
});

/** A pool of two disks. */
const pool=(second,rotational='1')=>({files:{[`/fixsys/fs/btrfs/${fsid}/devices/sdd`]:'',[`/fixsys/fs/btrfs/${fsid}/devices/sde`]:'',
 '/fixsys/class/block/sdd/queue/rotational':rotational+'\n','/fixsys/class/block/sde/queue/rotational':rotational+'\n',
 '/fixsys/disks.ini':`["cache"]\ndevice="sdd"\nstatus="DISK_OK"\nspundown="0"\n["cache2"]\ndevice="sde"\nstatus="DISK_OK"\nspundown="${second}"\n`}});
test('a pool may be asleep when one of its disks is',async()=>{
 assert.deepEqual(limits(await exec('file-plan',pool('0'))),[10]);
 assert.deepEqual(limits(await exec('file-plan',pool('1'))),[60]);
 assert.deepEqual(limits(await exec('file-plan',pool('1','0'))),[10],'flash');
});

test('a clock that was set back does not make the wait longer',async()=>{
 const out=await run(`(function()use($ctx){$c=$ctx;$c['request_scoped']=true;$c['wake_until']=($c['clock'])()+3600;
  return btrdExecConfined($c,'identity',['expected_scope'=>['roots'=>[${php({alias:'source/0',path_token:token('/mnt/pool'),fsid})}]],'payload'=>['alias'=>'source/0']]);})()`,[],[reply('identity',{})]);
 assert.deepEqual(limits(out),[60]);
});

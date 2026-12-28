import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';

const token=(p)=>Buffer.from(p).toString('base64url');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const boot='dddddddd-dddd-dddd-dddd-dddddddddddd';
const helper='verified helper';
const mountinfo='31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n32 1 0:32 / /mnt/backup rw - btrfs /dev/vdb rw\n';
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const scan=(fsid,id,rows)=>[reply('identity',{identity:{fsid,uuid:id,subvol_id:'5',mount_id:id===A?'31':'32',ino:'256',ro:false}}),reply('list',{complete:true,subvolumes:rows})];
const sourceRow={fsid:A,uuid:'11111111-1111-4111-8111-111111111111',subvol_id:'256',path_token:token('data'),ro:false,name:'data'};
const namespaceRow={fsid:B,uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'300',path_token:token('.btrfs-director/receives/local_b'),ro:false,name:'.btrfs-director/receives/local_b'};
const badRow={fsid:B,uuid:'33333333-3333-4333-8333-333333333333',subvol_id:'301',path_token:token('.btrfs-director/receives/local_b/btrd_r1.snap'),ro:true,received_uuid:'99999999-9999-4999-8999-999999999999',name:'.btrfs-director/receives/local_b/btrd_r1.snap'};
const baseFixture=(extra={})=>({files:{'/helper':helper,'/proc/self/mountinfo':mountinfo,'/proc/sys/kernel/random/boot_id':boot+'\n'},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')},...extra});

test('outcome distinguishes an entirely unsent replication run from a partially delivered one',async()=>{
 const unsent=await call('btrdReplicationOutcome',[[{id:'a',verified:false,objects:[],code:'RECEIVER_PARENT_UNVERIFIED',unsent:true}]]);
 assert.equal(unsent.ok,false);assert.equal(unsent.code,'RECEIVER_PARENT_UNVERIFIED');assert.equal(unsent.unsent,true);
 const mixed=await call('btrdReplicationOutcome',[[{id:'a',verified:true,objects:[]},{id:'b',verified:false,objects:[],code:'TARGET_UNAVAILABLE',unsent:true}]]);
 assert.equal(mixed.code,'PARTIAL_DELIVERY');assert.equal(Object.hasOwn(mixed,'unsent'),false);
 const named=await call('btrdReplicationOutcome',[[{id:'a',verified:false,objects:[],code:'PROCESS_LIMIT',message:'Replication timed out while checking destination content verification.',unsent:true}]]);
 assert.equal(named.code,'PROCESS_LIMIT');assert.equal(named.message,'Replication timed out while checking destination content verification.');assert.equal(named.unsent,true);
});

test('pre-send replication failures become failed jobs while post-send failures still need inspection',async()=>{
 const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'rep-fail'};
 const start=`$p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>[]];$r=btrdReviewCreate($ctx,'snapshot',$p);$request=['scope'=>$p['scope'],'definition_revision'=>1,'request_id'=>'request-1','payload'=>[],'review'=>$r['token']];`;
 const failed=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);$ctx['handlers']['snapshot']=static fn()=>['ok'=>false,'effect'=>false,'code'=>'PROCESS_LIMIT','message'=>'Replication timed out while checking destination content verification.','unsent'=>true,'evidence'=>['verified'=>false]];return btrdWork($ctx,$j['id']);`,{settings:{auth}});
 assert.equal(failed.state,'failed');assert.equal(failed.error,'PROCESS_LIMIT');assert.equal(failed.error_message,'Replication timed out while checking destination content verification.');
 const recovery=await scenario(`${start}$j=btrdEnqueue($ctx,'snapshot',$request);$ctx['handlers']['snapshot']=static fn()=>['ok'=>false,'effect'=>true,'code'=>'TRANSFER_FAILED','unsent'=>false,'evidence'=>['verified'=>false]];return btrdWork($ctx,$j['id']);`,{settings:{auth}});
 assert.equal(recovery.state,'recovery_required');
});

test('replication plan names a timed-out inventory probe instead of returning the raw helper limit',async()=>{
 const fixture=baseFixture({process_results:[{exit:124,stdout:''}]});
 const definition={id:'r1',kind:'replication',source:{fsid:A,uuid:sourceRow.uuid,subvol_id:'256',path_token:token('data'),mount_identity:{boot_id:boot,mount_id:'31',root_token:token('/mnt/pool'),device:'0:31'}},targets:[],timing:{frequency:'daily',timezone:'UTC'}};
 await assert.rejects(call('btrdReplicationPlan',[{$ctx:true},definition],fixture),error=>{assert.equal(error.code,'PROCESS_LIMIT');assert.match(error.message,/source snapshot inventory/);return true;});
});

test('replication preview lists unverified destination snapshots as blockers without writing',async()=>{
 const scans=[scan(A,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',[sourceRow]),scan(B,'ffffffff-ffff-4fff-8fff-ffffffffffff',[namespaceRow,badRow])];
 const process_results=[];for(let i=0;i<4;i++)process_results.push(...scans[0],...scans[1]);process_results.push(reply('identity',{identity:{fsid:B,uuid:namespaceRow.uuid,subvol_id:'300',mount_id:'32',ino:'256',ro:false}}));
 const out=await scenario(`
  $inventory=btrdInventory($ctx);$source=null;$target=null;
  foreach($inventory['filesystems']as$fs){if($fs['fsid']==='${A}')foreach($fs['subvolumes']as$row)if($row['ref']['uuid']==='${sourceRow.uuid}')$source=$row['ref'];if($fs['fsid']==='${B}')$target=$fs['root_ref'];}
  $definition=['schema'=>1,'id'=>'r1','revision'=>1,'name'=>'Nightly','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$target],'exclusions'=>[]],'targets'=>[['id'=>'local_b','type'=>'local','ref'=>$target]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'enabled'=>true,'missed_alert'=>true];
  btrdStateCas($ctx,'definitions','r1',0,$definition);
  $preview=btrdReplicationPreview($ctx,'r1');$saved=btrdStateRead($ctx,'definitions','r1');
  return ['preview'=>$preview,'unchanged'=>$saved['revision']===1];`,baseFixture({process_results}));
 assert.equal(out.unchanged,true);assert.equal(out.preview.ready,false);
 const blocker=out.preview.blockers[0];assert.equal(blocker.code,'RECEIVER_PARENT_UNVERIFIED');assert.equal(blocker.mountpoint,'/mnt/backup');assert.equal(blocker.snapshots[0].uuid,badRow.uuid);assert.match(blocker.message,/Move them to another folder/);assert.doesNotMatch(blocker.message,/Remove|Delete/i);assert.match(blocker.snapshots[0].name,/btrd_r1\.snap$/);
 assert.equal(out.preview.targets[0].mountpoint,'/mnt/backup');
});

test('replication preview inspects SSH blockers without writing persistent credential files',async()=>{
 const C='cccccccc-cccc-4ccc-8ccc-cccccccccccc';const hreply=(op,data)=>({schema:1,ok:true,operation:op,data});
 const idA=hreply('identity',{identity:{fsid:A,uuid:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',subvol_id:'5',mount_id:'31',ino:'256',ro:false}});
 const listA=hreply('list',{complete:true,subvolumes:[sourceRow]});
 const hostKey=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,1)]).toString('base64');
 const credential={id:'c1',name:'Receiver',host:'backup.example.test',port:22,user:'btrd',known_hosts:'backup.example.test ssh-ed25519 '+hostKey,private_key:'-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n'};
 const listing={alias:'targets/t1',identity:{fsid:C,uuid:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',subvol_id:'256',mount_id:'32',ino:'256',ro:false,path_token:''},complete:true,subvolumes:[{fsid:C,uuid:'99999999-9999-4999-8999-999999999999',subvol_id:'300',ino:'256',path_token:token('btrd_r1.snap'),ro:true,received_uuid:'12345678-1234-4123-8123-123456789abc'}]};
 const ssh=hreply('ssh-query',{exit:0,output_base64:Buffer.from(JSON.stringify({schema:1,ok:true,data:listing})).toString('base64')});
 const fixture=baseFixture({files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n'},process_results:[idA,listA,ssh,idA,listA,ssh]});
 const out=await scenario(`
  $credential=btrdCredentialValidate(json_decode('${JSON.stringify(credential).replaceAll("'","\\'")}',true));
  $credential['revision']=1;btrdStateCas($ctx,'credentials','c1',0,$credential);
  $target=btrdSshTargetAuthority($credential,'t1',json_decode('${JSON.stringify(listing)}',true));
  $source=['fsid'=>'${A}','uuid'=>'${sourceRow.uuid}','subvol_id'=>'256','path_token'=>'${token('data')}','mount_identity'=>['boot_id'=>'${boot}','mount_id'=>'31','root_token'=>'${token('/mnt/pool')}','device'=>'0:31']];
  $definition=['schema'=>1,'id'=>'r1','revision'=>1,'name'=>'Offsite','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$target['ref']],'exclusions'=>[]],'targets'=>[$target],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'enabled'=>true,'missed_alert'=>true];
  btrdStateCas($ctx,'definitions','r1',0,$definition);
  $preview=btrdReplicationPreview($ctx,'r1');$timeouts=[];
  foreach($GLOBALS['btrd_test_calls']as$call){$wire=json_decode($call[1],true);$timeouts[]=[$wire['operation']??null,$call[2]['timeout']??null,$wire['payload']['timeout_seconds']??null];}
  return ['preview'=>$preview,'state_ssh'=>is_dir('/state/ssh'),'credential_files'=>glob('/state/ssh/*')?:[],'ephemeral_left'=>glob('/state/credential-preview/*')?:[],'timeouts'=>$timeouts];`,fixture);
 assert.equal(out.state_ssh,false);assert.equal(out.credential_files.length,0);assert.deepEqual(out.ephemeral_left,[]);
 assert.equal(out.preview.ready,false);assert.equal(out.preview.blockers[0].code,'RECEIVER_PARENT_UNVERIFIED');assert.match(out.preview.blockers[0].snapshots[0].name,/btrd_r1\.snap$/);
 assert.ok(out.timeouts.some(([operation])=>operation==='ssh-query'),'SSH query probe ran');
 for(const [operation,limit,payloadLimit] of out.timeouts){assert.equal(limit,90,operation+' option timeout');assert.equal(payloadLimit,90,operation+' payload timeout');}
});

test('replication preview reports an unreachable destination as a blocker',async()=>{
 const scans=[scan(A,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',[sourceRow])];
 const fixture=baseFixture({files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n'},process_results:[...scans.flat(),...scans.flat(),...scans.flat()]});
 const out=await scenario(`
  $inventory=btrdInventory($ctx);$fs=$inventory['filesystems'][0];$source=$fs['subvolumes'][0]['ref'];
  $target=['kind'=>'filesystem','fsid'=>'${B}','subvol_id'=>'5','mount_identity'=>['boot_id'=>'${boot}','mount_id'=>'99','root_token'=>btrdPathTokenEncode('/mnt/missing'),'device'=>'0:99']];
  $definition=['schema'=>1,'id'=>'r1','name'=>'Nightly','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$target],'exclusions'=>[]],'targets'=>[['id'=>'local_b','type'=>'local','ref'=>$target]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'enabled'=>true];
  btrdStateCas($ctx,'definitions','r1',0,$definition);return btrdReplicationPreview($ctx,'r1');`,fixture);
 assert.equal(out.ready,false);assert.equal(out.blockers[0].code,'IDENTITY_CHANGED');assert.ok(out.blockers[0].target_id);assert.equal(out.blockers[0].target_label,'/mnt/missing');
});


test('one destination timeout is reported per target instead of aborting healthy targets',async()=>{
 const fixture=baseFixture({files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n'},process_results:[
  reply('identity',{identity:{fsid:A,uuid:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',subvol_id:'5',mount_id:'31',ino:'256',ro:false}}),
  reply('list',{complete:true,subvolumes:[sourceRow]}),
  reply('identity',{identity:{fsid:A,uuid:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',subvol_id:'5',mount_id:'31',ino:'256',ro:false}}),
  reply('list',{complete:true,subvolumes:[sourceRow]}),
  {exit:124,stdout:''},
 ]});
 const out=await scenario(`$source=['fsid'=>'${A}','uuid'=>'${sourceRow.uuid}','subvol_id'=>'256','path_token'=>'${token('data')}','mount_identity'=>['boot_id'=>'${boot}','mount_id'=>'31','root_token'=>'${token('/mnt/pool')}','device'=>'0:31']];
  $definition=['id'=>'r1','kind'=>'replication','source'=>$source,'targets'=>[['id'=>'t1','type'=>'local','ref'=>$source],['id'=>'t2','type'=>'local','ref'=>$source]],'timing'=>['frequency'=>'daily','timezone'=>'UTC']];
  return btrdReplicationPlan($ctx,$definition);`,fixture);
 assert.equal(out.targets.length,2);
 assert.equal(out.targets[0].available,undefined);
 assert.equal(out.targets[1].available,false);assert.equal(out.targets[1].code,'PROCESS_LIMIT');
 assert.match(out.targets[1].message,/destination snapshot inventory/);
 assert.equal(out.targets[1].ref.fsid,A);
});

test('replication preview refuses a read-only source before claiming checks passed',async()=>{
 const sourceRowRo={...sourceRow,ro:true};
 const scanA=scan(A,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',[sourceRowRo]);
 const fixture=baseFixture({files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n'},process_results:[...scanA,...scanA]});
 const out=await scenario(`
  $source=['fsid'=>'${A}','uuid'=>'${sourceRow.uuid}','subvol_id'=>'256','path_token'=>'${token('data')}','mount_identity'=>['boot_id'=>'${boot}','mount_id'=>'32','root_token'=>'${token('/mnt/pool')}','device'=>'0:31']];
  $definition=['schema'=>1,'id'=>'r1','revision'=>1,'name'=>'Nightly','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$source],'exclusions'=>[]],'targets'=>[['id'=>'local_a','type'=>'local','ref'=>$source]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'enabled'=>true,'missed_alert'=>true];
  btrdStateCas($ctx,'definitions','r1',0,$definition);return btrdReplicationPreview($ctx,'r1');`,fixture);
 assert.equal(out.ready,false);assert.equal(out.blockers[0].code,'SOURCE_READONLY');assert.equal(out.blockers[0].target_label,'Source');
});

// S20: a complete copy left by an interrupted run is taken over by a run; its removal is never advised.
const origin={fsid:A,uuid:'55555555-5555-4555-8555-555555555555',subvol_id:'257',path_token:token('.btrfs-director/snapshots/r1/btrd_r1.snap'),ro:true,name:'.btrfs-director/snapshots/r1/btrd_r1.snap'};
const copyRow={...badRow,received_uuid:origin.uuid};
const inspect=(owned,then='')=>{
 const scans=[scan(A,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',[sourceRow,origin]),scan(B,'ffffffff-ffff-4fff-8fff-ffffffffffff',[namespaceRow,copyRow])];
 const process_results=[];for(let i=0;i<4;i++)process_results.push(...scans[0],...scans[1]);process_results.push(reply('identity',{identity:{fsid:B,uuid:namespaceRow.uuid,subvol_id:'300',mount_id:'32',ino:'256',ro:false}}));
 return scenario(`
  $inventory=btrdInventory($ctx);$source=null;$target=null;$snapshot=null;
  foreach($inventory['filesystems']as$fs){if($fs['fsid']==='${A}')foreach($fs['subvolumes']as$row){if($row['ref']['uuid']==='${sourceRow.uuid}')$source=$row['ref'];if($row['ref']['uuid']==='${origin.uuid}')$snapshot=$row['ref'];}if($fs['fsid']==='${B}')$target=$fs['root_ref'];}
  $definition=['schema'=>1,'id'=>'r1','revision'=>1,'name'=>'Nightly','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$target],'exclusions'=>[]],'targets'=>[['id'=>'local_b','type'=>'local','ref'=>$target]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'enabled'=>true,'missed_alert'=>true];
  btrdStateCas($ctx,'definitions','r1',0,$definition);
  ${owned?"btrdStateCas($ctx,'ownership',btrdObjectKey($snapshot),0,['schema'=>1,'ref'=>$snapshot,'source'=>$source,'managed'=>true,'kind'=>'snapshot','definition_id'=>'r1','job_id'=>'j0','created'=>100]);":''}
  ${then}
  return btrdReplicationPreview($ctx,'r1');`,baseFixture({process_results}));
};

test('replication preview does not block on a complete copy that the run will compare and take over',async()=>{
 const out=await inspect(true);
 assert.deepEqual(out.blockers,[]);assert.equal(out.ready,true);
});

test('replication preview says a copy that was refused already instead of ready',async()=>{
 const out=await inspect(true,`btrdStateWrite($ctx,'refused',hash('sha256','r1:local_b:${origin.uuid}:${copyRow.uuid}'),['schema'=>1,'definition_id'=>'r1','target_id'=>'local_b','source'=>$snapshot,'received'=>['uuid'=>'${copyRow.uuid}'],'reason'=>'differs']);`);
 assert.equal(out.ready,false);const blocker=out.blockers[0];assert.equal(blocker.code,'RECEIVER_PARENT_UNVERIFIED');
 assert.match(blocker.message,/differ/);assert.match(blocker.message,/Move it/);assert.doesNotMatch(blocker.message,/Remove|Delete/i);
});

test('replication preview never advises to remove a complete copy it cannot take over',async()=>{
 const out=await inspect(false);
 const blocker=out.blockers[0];assert.equal(blocker.code,'RECEIVER_PARENT_UNVERIFIED');
 assert.match(blocker.message,/read-only copy/);assert.match(blocker.message,/Move it/);assert.doesNotMatch(blocker.message,/Remove|Delete/i);
 assert.equal(blocker.snapshots[0].copy,true);
});

test('the guides give one way out of RECEIVER_PARENT_UNVERIFIED and do not say a differing copy is read again',async()=>{
 const doc=async name=>(await readFile(new URL(`../../docs/${name}`,import.meta.url),'utf8')).replace(/\s+/g,' ');
 const install=await doc('INSTALLATION.md');
 const manual=install.slice(install.indexOf('## Copy left by an interrupted replication'),install.indexOf('## Damaged job journal'));
 assert.match(manual,/Move that subvolume to another folder/);assert.doesNotMatch(manual,/Delete|subvolume delete/);
 for(const text of [install,await doc('KNOWN_LIMITATIONS.md')])assert.doesNotMatch(text,/read again on every scheduled run/);
});

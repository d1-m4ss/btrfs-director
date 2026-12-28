import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {call,scenario} from '../php-runtime.mjs';

const fsid='11111111-1111-4111-8111-111111111111';
const groups=[{id:'0/256',referenced:'95',exclusive:'10',max_referenced:'100',max_exclusive:null},{id:'0/257',referenced:'1',exclusive:'85',max_referenced:null,max_exclusive:'100'},{id:'0/258',referenced:'10',exclusive:'10',max_referenced:'100',max_exclusive:null}];
const view=(state)=>scenario("$ref=['kind'=>'filesystem','fsid'=>'"+fsid+"'];return btrdQuotaView($ctx,$ref,static fn()=>json_decode('"+JSON.stringify(state)+"',true));");

test('the quota view reports squota and keeps classic qgroups as before',async()=>{
 const classic=await view({mode:'qgroup',enabled:true,consistent:true,rescan_running:false,groups:[]});
 assert.deepEqual(classic.state,{enabled:true,consistent:true,rescan_running:false});
 assert.equal('alerts' in classic,false);
 const simple=await view({mode:'squota',enabled:true,consistent:true,rescan_running:false,groups:[]});
 assert.equal(simple.state.mode,'squota');
});

test('a running rescan shows its position and no counters',async()=>{
 const out=await view({mode:'qgroup',enabled:true,consistent:false,rescan_running:true,rescan_progress:'13631488',groups:[]});
 assert.equal(out.state.rescan_progress,'13631488');
 assert.equal(out.groups_included,false);
});

test('qgroup limits raise alerts at the space alert thresholds, ported from ZFS Director',async()=>{
 const out=await view({enabled:true,consistent:true,rescan_running:false,groups});
 assert.deepEqual(out.alerts,[{severity:'error',reason:'Qgroup 0/256 uses 95% of its referenced limit.'},{severity:'warning',reason:'Qgroup 0/257 uses 85% of its exclusive limit.'}]);
 assert.deepEqual(await call('btrdQuotaUsageAlerts',[groups,{space_warning_percent:99,space_critical_percent:100}]),[]);
});

test('the native rescan does not wait and simple quotas are never rescanned',async()=>{
 const source=await readFile('src/scripts/btrd-file-ops.pl','utf8');
 assert.ok(!source.includes("'quota','rescan','-w'"));
 assert.match(source,/QUOTA_RESCAN_UNSUPPORTED/);
 assert.match(source,/mode=>\(\$flags&8\)\?'squota':'qgroup'/);
});

// Disabling waits for a rescan, but inconsistent counters are a reason to disable them.
async function plan(action,state){
 const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
 const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
 const reply=(operation,value)=>({schema:1,ok:true,operation,data:value});
 const helper='verified helper',{createHash}=await import('node:crypto');
 const fixture={files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')},process_results:[
  reply('identity',{identity:{fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false}}),
  reply('list',{complete:true,subvolumes:[]}),
  reply('quota-state',{rescan_running:false,consistent:true,enabled:true,groups:[],...state}),
 ]};
 return scenario(`try{$p=btrdQuotaPlan($ctx,'${action}',['ref'=>json_decode('${JSON.stringify(ref)}',true)]);return $p['code'];}catch(BTRDException$e){return $e->errorCode;}`,fixture);
}
test('quotas can be disabled where they are enabled and no rescan runs',async()=>{
 assert.equal(await plan('disable',{}),'QUOTA_PLANNED');
 assert.equal(await plan('disable',{mode:'squota'}),'QUOTA_PLANNED');
 assert.equal(await plan('disable',{enabled:false}),'QUOTA_DISABLED');
 assert.equal(await plan('disable',{rescan_running:true}),'QUOTA_INCONSISTENT');
 assert.equal(await plan('disable',{consistent:false}),'QUOTA_PLANNED');
 assert.equal(await plan('enable',{consistent:false}),'QUOTA_INCONSISTENT');
});

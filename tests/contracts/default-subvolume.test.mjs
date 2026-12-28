import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call, scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const rootIdentity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',ino:'256',ro:false};
const subIdentity={fsid,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'256',mount_id:'31',ino:'256',ro:false};
const subRow={uuid:subIdentity.uuid,subvol_id:'256',path_token:Buffer.from('home').toString('base64url'),ro:false,name:'home'};
const mountIdentity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const helperHash=createHash('sha256').update('verified').digest('hex');
const fixture=(listExtra={},extraResults=[])=>({
 settings:{native_helper:'/helper',helper_sha256:helperHash},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 process_results:[
  reply('identity',{identity:rootIdentity}),
  reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'256',...listExtra}),
  ...extraResults,
 ],
});

test('inventory carries a valid native default subvolume readback',async()=>{
 const out=await call('btrdInventory',[{$ctx:true}],fixture());
 assert.equal(out.complete,true);assert.equal(out.filesystems[0].default_subvol_id,'256');
 assert.equal(await call('btrdDefaultSubvolume',[{default_subvol_id:null}]),null);
 assert.equal(await call('btrdDefaultSubvolume',[{}]),null);
 assert.equal(await call('btrdDefaultSubvolume',[{default_subvol_id:'5'}]),'5');
 await assert.rejects(call('btrdDefaultSubvolume',[{default_subvol_id:256}]),{code:'NATIVE_PROTOCOL'});
 await assert.rejects(call('btrdDefaultSubvolume',[{default_subvol_id:'4'}]),{code:'NATIVE_PROTOCOL'});
 await assert.rejects(call('btrdDefaultSubvolume',[{default_subvol_id:'256\ntrailing'}]),{code:'NATIVE_PROTOCOL'});
 assert.equal(await call('btrdDefaultSubvolume',[{default_subvol_id:'18446744073709551615'}]),'18446744073709551615');
 await assert.rejects(call('btrdDefaultSubvolume',[{default_subvol_id:'18446744073709551616'}]),{code:'NATIVE_PROTOCOL'});
 await assert.rejects(call('btrdDefaultSubvolume',[{default_subvol_id:'99999999999999999999'}]),{code:'NATIVE_PROTOCOL'});
});

test('an incomplete nested listing makes inventory incomplete and immutable',async()=>{
 const out=await call('btrdInventory',[{$ctx:true}],fixture({complete:false}));
 assert.equal(out.complete,false);assert.equal(out.mutable,false);
 assert.ok(out.issues.some(issue=>issue.code==='INVENTORY_INCOMPLETE'&&issue.mountpoint==='/mnt/pool'),JSON.stringify(out.issues));
 assert.equal(out.filesystems[0].complete,false);
});

test('delete and rename refuse the filesystem default subvolume while ID 5 keeps its own guard',async()=>{
 const ref={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
 const job={id:'j1',scope:{objects:[ref],targets:[],exclusions:[]},payload:{ref,name:'renamed'}};
 for(const action of ['delete','rename']){
  await assert.rejects(call('btrdSubvolumeApply',[{$ctx:true},action,job,job.payload],fixture()),{code:'DEFAULT_SUBVOLUME_FORBIDDEN'});
 }
 const fsRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity};
 const fsJob={id:'j2',scope:{objects:[fsRef],targets:[],exclusions:[]},payload:{ref:fsRef}};
 await assert.rejects(call('btrdSubvolumeApply',[{$ctx:true},'delete',fsJob,fsJob.payload],fixture({default_subvol_id:'5'})),{code:'FILESYSTEM_SCOPE_FORBIDDEN'});
 assert.equal(await call('btrdDefaultSubvolumeGuard',[{filesystem:{default_subvol_id:'5'}},{subvol_id:'5'},'deleted']),null,'ID 5 keeps its own TOP_LEVEL guard');
});

test('unknown default subvolume fails closed for guarded operations and non-default reaches normal policy',async()=>{
 for(const extra of [{default_subvol_id:null},{default_subvol_id:undefined}]){
  const data={identity:rootIdentity,complete:true,subvolumes:[subRow]};if(extra.default_subvol_id!==undefined)data.default_subvol_id=extra.default_subvol_id;
  const unknown={...fixture(),process_results:[reply('identity',{identity:rootIdentity}),reply('list',data)]};
  const ref={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
  const job={id:'j3',scope:{objects:[ref],targets:[],exclusions:[]},payload:{ref}};
  let code=null;try{await call('btrdSubvolumeApply',[{$ctx:true},'delete',job,job.payload],unknown);}catch(error){code=error.code;}
  assert.equal(code,'DEFAULT_SUBVOLUME_UNKNOWN');
 }
 const ref={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
 const job={id:'j3',scope:{objects:[ref],targets:[],exclusions:[]},payload:{ref}};
 let code=null;try{await call('btrdSubvolumeApply',[{$ctx:true},'delete',job,job.payload],fixture({default_subvol_id:'5'}));}catch(error){code=error.code;}
 assert.equal(code,'FOREIGN_REVIEW_REQUIRED');
});

test('bulk snapshot deletion refuses the filesystem default subvolume before any native delete',async()=>{
 const ref={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
 const snapRow={...subRow,ro:true};
 const f=fixture({default_subvol_id:'256'});
 f.process_results=[reply('identity',{identity:rootIdentity}),reply('list',{identity:rootIdentity,complete:true,subvolumes:[snapRow],default_subvol_id:'256'})];
 const payload={action:'delete-snapshots',ref:{kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity},explicit_foreign:true};
 const scope={objects:[ref],targets:[],exclusions:[]};
 const out=await scenario(
  `$payload=json_decode(${JSON.stringify(JSON.stringify(payload))},true);$scope=json_decode(${JSON.stringify(JSON.stringify(scope))},true);$ctx['active_job']='j1';btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'delete-snapshots','state'=>'running','definition_revision'=>0,'scope'=>$scope,'payload'=>$payload,'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'delete-snapshots'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);$job=btrdStateRead($ctx,'jobs','j1');try{btrdDeleteSnapshots($ctx,$job);return 'ACCEPTED';}catch(BTRDException $e){return $e->errorCode;}`,
  f,
 );
 assert.equal(out,'DEFAULT_SUBVOLUME_FORBIDDEN');
});

// Destructive Mode is on: the refusals below are about the default subvolume.
const review=(payload,fixture)=>scenario(`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);return btrdHttpMutation('review',json_decode('${JSON.stringify(payload)}',true),$ctx);`,fixture);
test('review refuses delete, rename and bulk delete-snapshots for the default or unknown default subvolume',async()=>{
 const ref={fsid,uuid:subIdentity.uuid,subvol_id:'256',path_token:subRow.path_token,mount_identity:mountIdentity};
 const fsRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity};
 const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'s1'};
 const withAuth=(base)=>({...base,settings:{...base.settings,auth}});
 for(const action of ['delete','rename']){
  const payload=action==='rename'?{action,ref,name:'newname'}:{action,ref};
  await assert.rejects(review(payload,withAuth(fixture({default_subvol_id:'256'}))),{code:'DEFAULT_SUBVOLUME_FORBIDDEN'});
  await assert.rejects(review(payload,withAuth(fixture({default_subvol_id:null}))),{code:'DEFAULT_SUBVOLUME_UNKNOWN'});
 }
 const snapRow={...subRow,ro:true};
 const snapRow2={uuid:'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',subvol_id:'257',path_token:Buffer.from('snap2').toString('base64url'),ro:true,name:'snap2'};
 const bulkFixture=(def)=>withAuth({...fixture(),process_results:[reply('identity',{identity:rootIdentity}),reply('list',{identity:rootIdentity,complete:true,subvolumes:[snapRow,snapRow2],default_subvol_id:def})]});
 await assert.rejects(review({action:'delete-snapshots',ref:fsRef,snapshot_uuids:[snapRow2.uuid,subIdentity.uuid],explicit_foreign:true},bulkFixture('256')),{code:'DEFAULT_SUBVOLUME_FORBIDDEN'});
 await assert.rejects(review({action:'delete-snapshots',ref:fsRef,snapshot_uuids:[snapRow2.uuid,subIdentity.uuid],explicit_foreign:true},bulkFixture(null)),{code:'DEFAULT_SUBVOLUME_UNKNOWN'});
 // Post-review default change: review succeeds with default=5, execute refuses when default changed to 256.
 const postChange=await scenario(
  `$ref=json_decode(${JSON.stringify(JSON.stringify(ref))},true);$ctx['busy_scan']=static fn()=>['devs'=>[],'self'=>'','mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>[]];
   $rev=btrdHttpMutation('review',['action'=>'rename','ref'=>$ref,'name'=>'newname'],$ctx);
   try{btrdHttpMutation('execute',['token'=>$rev['token'],'action'=>'rename','payload'=>['action'=>'rename','ref'=>$ref,'name'=>'newname']],$ctx);return 'ACCEPTED';}
   catch(BTRDException $e){return $e->errorCode;}`,
  withAuth({...fixture(),process_results:[
   // The review reads the inventory twice: for the intent and for the scan of what uses the subvolume.
   reply('identity',{identity:rootIdentity}),
   reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'5'}),
   reply('identity',{identity:rootIdentity}),
   reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'5'}),
   reply('identity',{identity:rootIdentity}),
   reply('list',{identity:rootIdentity,complete:true,subvolumes:[subRow],default_subvol_id:'256'}),
  ]}),
 );
 assert.equal(postChange,'DEFAULT_SUBVOLUME_FORBIDDEN');
});

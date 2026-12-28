import assert from 'node:assert/strict';
import test from 'node:test';
import {call} from '../php-runtime.mjs';
const source={fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',ro:true};
const def={id:'d1',source:{alias:'source/0'},targets:[{id:'t1',alias:'targets/t1'}]};
test('typed config uses stable ASCII aliases and defaults strict incremental',async()=>{
 const cfg=await call('btrdBtrbkConfig',[def,'send']);
 assert.match(cfg,/incremental strict\n/);assert.match(cfg,/volume \/btrd\/source\/0\n/);assert.match(cfg,/subvolume \.\n/);assert.match(cfg,/target send-receive \/btrd\/targets\/t1\n/);
});
test('unreviewed full transfer and newline fields are rejected',async()=>{
 await assert.rejects(call('btrdBtrbkConfig',[{...def,incremental:'no'},'send']),{code:'FULL_REVIEW_REQUIRED'});
 await assert.rejects(call('btrdBtrbkConfig',[{...def,id:'d1\nhook /bin/sh'},'send']),{code:'INVALID_CONFIG'});
});
test('live destructive btrbk modes are forbidden',async()=>{
 for(const mode of ['prune','clean','wipe','run'])await assert.rejects(call('btrdBtrbkConfig',[def,mode]),{code:'OPERATION_FORBIDDEN'});
});
test('same-name foreign or writable receiver is never verified',async()=>{
 for(const target of [{...source,received_uuid:'33333333-3333-3333-3333-333333333333'},{...source,received_uuid:source.uuid,ro:false}]){
  const result=await call('btrdVerifyReceive',[{},source,target,{sender_exit:0,receiver_exit:0}]);assert.equal(result.ok,false);
 }
});
test('receive readback needs successful transfer and independent manifest proof',async()=>{
 const target={...source,uuid:'44444444-4444-4444-4444-444444444444',received_uuid:source.uuid};
 assert.equal((await call('btrdVerifyReceive',[{},source,target,{sender_exit:0,receiver_exit:0,source_manifest:'a'.repeat(64),target_manifest:'a'.repeat(64),target_fresh:true}])).ok,true);
 assert.equal((await call('btrdVerifyReceive',[{},source,target,{sender_exit:0,receiver_exit:1,source_manifest:'a'.repeat(64),target_manifest:'a'.repeat(64),target_fresh:true}])).ok,false);
});
test('completed receive without checkpoint requires reconciliation, partial is retained',async()=>{
 const target={...source,uuid:'44444444-4444-4444-4444-444444444444',received_uuid:source.uuid};
 const proof={sender_exit:0,receiver_exit:0,source_manifest:'a'.repeat(64),target_manifest:'a'.repeat(64),target_fresh:true};
 assert.equal((await call('btrdReconcileReceive',[{},{source,target,evidence:proof}])).state,'verified_uncheckpointed');
 assert.equal((await call('btrdReconcileReceive',[{},{source,target:{...target,ro:false},evidence:proof}])).state,'recovery_required');
});

test('retention dry-run alone uses validated upstream windows',async()=>{
 const policy={...def,retention:{minimum_hours:48,frequent_minutes:15,hourly:24,daily:7,weekly:4,monthly:3,yearly:1}};
 const dry=await call('btrdBtrbkConfig',[policy,'plan-retention']);assert.match(dry,/snapshot_preserve_min 48h\n/);assert.match(dry,/snapshot_preserve 24h 7d 4w 3m 1y\n/);
 const live=await call('btrdBtrbkConfig',[policy,'send']);assert.match(live,/snapshot_preserve_min all\n/);assert.doesNotMatch(live,/snapshot_preserve 24h/);
});
test('raw transactions parse as inert data and expose actual send success',async()=>{
 const raw=`format="transaction" time='1792692982' localtime='2026-10-22T18:16:22+0000' type='send-receive' status='success' duration='1' target_url='/btrd/targets/t1/btrd_d1.20261022T181620+0000' source_url='/btrd/snapshots/d1/btrd_d1.20261022T181620+0000' parent_url='' message=''\n`;
 const rows=await call('btrdParseBtrbkRaw',[raw,'0.32.7']);assert.equal(rows.length,1);assert.equal(rows[0].type,'send-receive');assert.equal(rows[0].status,'success');
 await assert.rejects(call('btrdParseBtrbkRaw',[`format="transaction" type='send-receive' status='success' garbage=$(touch /tmp/never)\n`,'0.32.7']),{code:'BTRBK_PARSE_FAILED'});
});
test('receive proof accepts actual successful btrbk transaction without fabricated pipeline exits',async()=>{
 const target={...source,uuid:'44444444-4444-4444-4444-444444444444',received_uuid:source.uuid};
 const proof={send_record:true,btrbk_exit:0,transaction:{type:'send-receive',status:'success',source_url:'/btrd/snapshots/d1/btrd_d1.20261022T181620+0000',target_url:'/btrd/targets/t1/btrd_d1.20261022T181620+0000'},source_manifest:'a'.repeat(64),target_manifest:'a'.repeat(64),target_fresh:true};
 assert.equal((await call('btrdVerifyReceive',[{},source,target,proof])).ok,true);
 assert.equal((await call('btrdVerifyReceive',[{},source,target,{...proof,transaction:{...proof.transaction,status:'ERROR'}}])).ok,false);
 assert.equal((await call('btrdVerifyReceive',[{},source,target,{...proof,send_record:false}])).code,'TRANSFER_INCOMPLETE');
});
test('SSH targets use pinned credential aliases and endpoint fields',async()=>{
 const target={id:'remote',alias:'targets/remote',type:'ssh',credential:{id:'key1',host:'127.0.0.1',port:22001,user:'root'}};
 const cfg=await call('btrdBtrbkConfig',[{...def,targets:[target]},'send']);assert.match(cfg,/target send-receive ssh:\/\/127\.0\.0\.1:22001\/btrd\/targets\/remote\n/);assert.match(cfg,/ssh_identity \/credentials\/key1\/key\n/);
 await assert.rejects(call('btrdBtrbkConfig',[{...def,targets:[{...target,credential:{...target.credential,host:'host\ninclude evil'}}]},'send']),{code:'INVALID_CONFIG'});
});
test('literal IPv6 SSH endpoint uses a bracketed URL',async()=>{
 const cfg=await call('btrdBtrbkConfig',[{...def,targets:[{id:'r',type:'ssh',credential:{id:'k',host:'::1',port:22000,user:'root'}}]},'send']);assert.match(cfg,/ssh:\/\/\[::1\]:22000\/btrd\/targets\/r/);
});
test('per-target retention overrides apply only to the dry-run target stanza',async()=>{
 const definition={...def,retention:{daily:7},targets:[{id:'t1',retention:{minimum_hours:48,daily:30}}]};const config=await call('btrdBtrbkConfig',[definition,'plan-retention']);assert.match(config,/target send-receive \/btrd\/targets\/t1\n      target_preserve_min 48h\n      target_preserve 30d/);const live=await call('btrdBtrbkConfig',[definition,'send']);assert.doesNotMatch(live,/target_preserve_min 48h/);
});

import {test} from 'node:test';import assert from 'node:assert/strict';import {call} from '../php-runtime.mjs';
test('replication cannot treat exit zero with no matching send transaction as a transfer',async()=>{
 assert.equal(await call('btrdSendTransaction',[[{type:'snapshot',status:'success'}],'/btrd/snapshots/p/s','/btrd/targets/t/s']),null);
 assert.equal(await call('btrdSendTransaction',[[{type:'send-receive',status:'success',source_url:'/btrd/snapshots/p/s',target_url:'/btrd/targets/other/s'}],'/btrd/snapshots/p/s','/btrd/targets/t/s']),null);
 const tx={type:'send-receive',status:'success',source_url:'/btrd/snapshots/p/s',target_url:'/btrd/targets/t/s'};assert.deepEqual(await call('btrdSendTransaction',[[tx],tx.source_url,tx.target_url]),tx);
});
test('target outcome preserves independently verified checkpoints when another target fails',async()=>{
 const r=await call('btrdReplicationOutcome',[[{id:'a',verified:true,objects:[]},{id:'b',verified:false,code:'TARGET_UNAVAILABLE'}]]);assert.equal(r.evidence.verified,false);assert.equal(r.children[0].verified,true);assert.equal(r.children[1].verified,false);assert.equal(r.ok,false);
});
const credential={id:'c1',revision:3,host:'127.0.0.1',port:2222,user:'root',fingerprint:'SHA256:pin'};
const identity={fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',ino:'256',mount_id:'12',ro:false,path_token:''};
test('SSH authority pins credential revision endpoint receiver UUID and alias',async()=>{
 const target=await call('btrdSshTargetAuthority',[credential,'r1',{alias:'targets/r1',identity,complete:true,subvolumes:[]}]);assert.equal(target.ref.uuid,identity.uuid);assert.equal(target.credential_revision,3);
 await assert.rejects(call('btrdSshTargetAuthority',[credential,'r1',{alias:'targets/other',identity,complete:true,subvolumes:[]}]),{code:'REMOTE_SCOPE_CHANGED'});
 const restarted=await call('btrdSshTargetValidate',[credential,target,{alias:'targets/r1',identity:{...identity,mount_id:'9'},complete:true,subvolumes:[]}]);assert.deepEqual(restarted.ref,target.ref,'the receiver was restarted: another mount number, the same receiver');
 await assert.rejects(call('btrdSshTargetValidate',[{...credential,revision:4},target,{alias:'targets/r1',identity,complete:true,subvolumes:[]}]),{code:'CREDENTIAL_CHANGED'});
 await assert.rejects(call('btrdSshTargetValidate',[credential,target,{alias:'targets/r1',identity:{...identity,uuid:'33333333-3333-3333-3333-333333333333'},complete:true,subvolumes:[]}]),{code:'REMOTE_SCOPE_CHANGED'});
});

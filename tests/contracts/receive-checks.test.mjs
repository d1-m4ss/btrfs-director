import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';

const source={fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',ro:true};
const receiver='99999999-9999-9999-9999-999999999999';
const target={fsid:receiver,uuid:'44444444-4444-4444-4444-444444444444',subvol_id:'300',ro:true,received_uuid:source.uuid};
const proof={sender_exit:0,receiver_exit:0,target_fresh:true,source_manifest:'a'.repeat(64),target_manifest:'a'.repeat(64),expected_receiver_fsid:receiver};
const verify=(s,t,e)=>call('btrdVerifyReceive',[{},s,t,e]);
const codes=['IDENTITY_INCOMPLETE','RECEIVE_WRITABLE','RECEIVED_UUID_MISMATCH','TRANSFER_INCOMPLETE','READBACK_REQUIRED','MANIFEST_MISMATCH','TARGET_IDENTITY_CHANGED'];
const states=result=>result.checks.map(row=>row.state);

test('a verified copy lists all seven checks as passed',async()=>{
 const result=await verify(source,target,proof);
 assert.equal(result.ok,true);assert.deepEqual(result.checks.map(row=>row.code),codes);assert.deepEqual(states(result),Array(7).fill('passed'));
});
test('a failed check is named, the ones after it were not made',async()=>{
 const result=await verify(source,{...target,ro:false},proof);
 assert.equal(result.code,'RECEIVE_WRITABLE');assert.deepEqual(states(result),['passed','failed',...Array(5).fill('not-run')]);
});
test('a copy in another filesystem than the reviewed receiver is refused',async()=>{
 const result=await verify(source,{...target,fsid:'88888888-8888-8888-8888-888888888888'},proof);
 assert.equal(result.ok,false);assert.equal(result.code,'TARGET_IDENTITY_CHANGED');assert.deepEqual(states(result),[...Array(6).fill('passed'),'failed']);
});
test('a foreign subvolume with the right name is not this copy',async()=>{
 for(const received_uuid of [null,'33333333-3333-3333-3333-333333333333']){
  const result=await verify(source,{...target,received_uuid},proof);
  assert.equal(result.code,'RECEIVED_UUID_MISMATCH');assert.deepEqual(states(result).slice(0,4),['passed','passed','failed','not-run']);
 }
});
test('without a reviewed receiver to compare with, the last check says so',async()=>{
 const {expected_receiver_fsid,...plain}=proof;
 assert.equal(states(await verify(source,target,plain)).at(-1),'not-run');
});

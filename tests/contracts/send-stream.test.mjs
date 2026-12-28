import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';

const able={kernel:'6.12.54-Unraid',btrfs_progs:'btrfs-progs v6.17'};
const choose=(wanted,sender,receiver)=>call('btrdSendStream',[wanted,sender,receiver]);
const definition={id:'d1',source:{alias:'source/0'},targets:[{id:'t1',alias:'targets/t1'},{id:'t2',alias:'targets/t2'}]};

test('version 1 is the default and is never replaced by itself',async()=>{
 assert.deepEqual(await choose('v1',able,able),{requested:'v1',used:'v1',reason:''});
});
test('version 2 needs kernel and btrfs-progs 6.0 on both sides',async()=>{
 for(const wanted of ['v2','compressed'])assert.equal((await choose(wanted,able,able)).used,wanted);
 for(const [sender,receiver,who] of [
  [{...able,kernel:'5.19.0'},able,/This server: Kernel 6\.0\+ required/],
  [able,{...able,btrfs_progs:'btrfs-progs v5.19.1'},/Receiver: btrfs-progs 6\.0\+ required/],
  [{kernel:null,btrfs_progs:null},able,/This server: Kernel version unavailable/],
  [able,null,/Receiver: it did not report its versions/]]){
  const result=await choose('compressed',sender,receiver);
  assert.equal(result.used,'v1');assert.equal(result.requested,'compressed');assert.match(result.reason,who);
 }
});
test('the btrbk options are written for the capable target only',async()=>{
 const config=await call('btrdBtrbkConfig',[{...definition,targets:[{...definition.targets[0],stream:'compressed'},definition.targets[1]]},'send']);
 assert.match(config,/targets\/t1\n {6}send_protocol 2\n {6}send_compressed_data yes\n {4}target send-receive \/btrd\/targets\/t2\n$/);
 const protocol=await call('btrdBtrbkConfig',[{...definition,targets:[{...definition.targets[0],stream:'v2'}]},'send']);
 assert.match(protocol,/send_protocol 2\n$/);assert.doesNotMatch(protocol,/send_compressed_data/);
 assert.doesNotMatch(await call('btrdBtrbkConfig',[definition,'send']),/send_/);
 await assert.rejects(call('btrdBtrbkConfig',[{...definition,targets:[{...definition.targets[0],stream:'v3'}]},'send']),{code:'INVALID_CONFIG'});
});

const ref={fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',path_token:'ZGF0YQ',mount_identity:'m1'};
const receiverRef={fsid:'99999999-9999-9999-9999-999999999999',uuid:'44444444-4444-4444-4444-444444444444',subvol_id:'5',path_token:'',mount_identity:'m2'};
const input={name:'Copy',kind:'replication',source:ref,scope:{objects:[ref],targets:[receiverRef],exclusions:[]},targets:[{id:'t1',type:'local',ref:receiverRef}],timing:{frequency:'daily',timezone:'UTC'},retention:{daily:7}};

test('a definition keeps the chosen stream and stores nothing for version 1',async()=>{
 assert.equal((await call('btrdDefinitionValidate',[{...input,send_stream:'compressed'}])).send_stream,'compressed');
 assert.ok(!('send_stream' in await call('btrdDefinitionValidate',[input])));
 assert.ok(!('send_stream' in await call('btrdDefinitionValidate',[{...input,send_stream:'v1'}])));
 await assert.rejects(call('btrdDefinitionValidate',[{...input,send_stream:'v9'}]),{code:'INVALID_INPUT'});
 await assert.rejects(call('btrdDefinitionValidate',[{...input,kind:'policy',targets:[],send_stream:'v2'}]),{code:'INVALID_INPUT'});
});

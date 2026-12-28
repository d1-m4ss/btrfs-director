import assert from 'node:assert/strict';
import test from 'node:test';
import {call,scenario} from '../php-runtime.mjs';
const ctx={'$ctx':true};
test('unknown native operations cannot invoke a tool',async()=>{
 await assert.rejects(call('btrdExecConfined',[ctx,'shell',{payload:{argv:['sh','-c','id']}}]),{code:'OPERATION_FORBIDDEN'});
});
test('mutations require pinned filesystem and object identity before process dispatch',async()=>{
 await assert.rejects(call('btrdExecConfined',[ctx,'delete',{expected_scope:{roots:[{alias:'source/0',path_token:'L3RtcA'}]},payload:{alias:'source/0'}}]),{code:'IDENTITY_REQUIRED'});
});
test('native backend missing never falls back to mutable path tools',async()=>{
 await assert.rejects(call('btrdExecConfined',[ctx,'identity',{expected_scope:{roots:[{alias:'source/0',path_token:'L3RtcA'}]},payload:{alias:'source/0'}}]),{code:'CAPABILITY_UNAVAILABLE'});
});
test('invalid PID is rejected before process identity reads',async()=>{
 await assert.rejects(call('btrdProcessIdentity',[ctx,0]),{code:'INVALID_PID'});
});

test('browse dispatch is available only behind a verified helper',async()=>{
 await assert.rejects(call('btrdExecConfined',[ctx,'browse',{expected_scope:{roots:[{alias:'source/0',path_token:'L3RtcA'}]},payload:{alias:'source/0'}}]),{code:'CAPABILITY_UNAVAILABLE'});
});
test('cancellation rejects an unowned process group before signaling',async()=>{
 await assert.rejects(call('btrdCancelOwnedProcess',[{}, {pid:22,pgid:1,boot_id:'11111111-1111-1111-1111-111111111111',start_time:'10',job_id:'j1'}]),{code:'PROCESS_OWNERSHIP_UNPROVEN'});
});
test('directory mutation authority pins filesystem owning tree and inode',async()=>{
 const base={alias:'source/0',path_token:'L3RtcA',fsid:'11111111-1111-1111-1111-111111111111',subvol_id:'5',ino:'256'};
 assert.equal((await call('btrdNativeRoot',[base,true])).subvol_id,'5');
 for(const key of ['fsid','subvol_id','ino']){const incomplete={...base};delete incomplete[key];await assert.rejects(call('btrdNativeRoot',[incomplete,true]),{code:'IDENTITY_REQUIRED'});}
 await assert.rejects(call('btrdNativeRoot',[{...base,subvol_id:'256'},true]),{code:'IDENTITY_REQUIRED'});
});

test('large remote manifests and file plans use trusted long execution limits',async()=>{
 const script=`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$root=['alias'=>'source/0','path_token'=>'L3RtcA'];foreach(['ssh-query','file-plan']as$op)btrdExecConfined($ctx,$op,['expected_scope'=>['roots'=>[$root]],'payload'=>['command'=>'manifest','timeout_seconds'=>1]]);return array_map(static fn($call)=>[$call[2]['timeout'],json_decode($call[1],true)['payload']['timeout_seconds']],$GLOBALS['btrd_test_calls']);`;
 const result=await scenario(script,{files:{'/helper':'fixture'},process_results:['ssh-query','file-plan'].map(operation=>({schema:1,ok:true,operation,data:{}}))});assert.deepEqual(result,[[2592000,2592000],[86400,86400]]);
});

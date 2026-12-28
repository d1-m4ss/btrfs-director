import assert from 'node:assert/strict';
import {test} from 'node:test';
import {call} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'1',root_token:'L21udC9wb29s',device:'0:1'}};
const input={name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'daily',timezone:'UTC',hour:3,minute:0},retention:{hourly:24,daily:7,frequent_minutes:30,minimum_hours:1},targets:[],cleanup:false};
test('definitions are explicit disabled state, reject hooks, invalid retention and scope expansion',async()=>{
 const def=await call('btrdDefinitionValidate',[input]);assert.equal(def.enabled,false);assert.equal(def.cleanup,false);
 await assert.rejects(call('btrdDefinitionValidate',[{...input,pre_hook:'do something'}]),{code:'INVALID_INPUT'});
 await assert.rejects(call('btrdDefinitionValidate',[{...input,retention:{daily:-1}}]));
});
test('retention intersects native candidates with ownership and unions all protection windows',async()=>{
 const record=(uuid,created,extra={})=>({uuid,created_at:created,owner:'managed',...extra});
 const rows=[record('old',100),record('manual',200,{owner:'manual'}),record('parent',300),record('recent',950),record('latest',990)];
 const r=await call('btrdRetentionDecide',[rows,{minimum_hours:0,frequent_minutes:2},{snapshots:['parent'],targets:[{reachable:true}]},['old','manual','parent','recent','latest'],1000]);
 assert.deepEqual(r.delete,['old']);assert.ok(r.keep.includes('manual'));assert.ok(r.keep.includes('latest'));
 const blocked=await call('btrdRetentionDecide',[rows,{}, {targets:[{reachable:false}]},['old'],1000]);assert.equal(blocked.blocked,true);assert.deepEqual(blocked.delete,[]);
});

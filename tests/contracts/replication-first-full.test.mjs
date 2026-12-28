// The first scheduled run of an enabled job sends the full copy, as in ZFS Director; a lost parent never does.
import {test} from 'node:test';import assert from 'node:assert/strict';import {call,scenario} from '../php-runtime.mjs';
const source={fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',path_token:'YQ',mount_identity:{mount_id:'12'}};
const definition={id:'job1',kind:'replication',enabled:true,revision:4,source,grant:{revision:4,first_full:true}};
const plan=(d,candidates=[],sources=['s1'],reference=null)=>call('btrdReplicationTransfer',[d,candidates,sources,reference]);
const copy=received=>[{received_uuid:received,ro:true},{}];
test('an empty receiver of a job enabled with the first full copy gets it',async()=>{
 assert.equal(await plan(definition),'first-full');
});
test('a common parent keeps the run incremental',async()=>{
 assert.equal(await plan(definition,[copy('s1')]),'strict');
});
test('a lost parent, a partial copy or an earlier delivery needs a reviewed full transfer',async()=>{
 await assert.rejects(plan(definition,[copy('gone')]),{code:'FULL_REVIEW_REQUIRED'});
 await assert.rejects(plan(definition,[[{received_uuid:null,ro:false},{}]]),{code:'FULL_REVIEW_REQUIRED'});
 const delivered=await call('btrdReplicationDelivered',[definition]);
 await assert.rejects(plan(definition,[],['s1'],{target:{uuid:'x'},of:delivered}),{code:'FULL_REVIEW_REQUIRED'});
 // A record written before this rule does not say which source it delivered.
 await assert.rejects(plan(definition,[],['s1'],{target:{uuid:'x'}}),{code:'FULL_REVIEW_REQUIRED'});
});
test('a delivery of another source does not count, and a failed attempt records none',async()=>{
 assert.equal(await plan(definition,[],['s1'],{target:{uuid:'x'},of:'another-source'}),'first-full');
 assert.equal(await plan(definition,[],['s1'],{reachable:false}),'first-full');
});
test('a grant given before this rule, a stale grant or a disabled job does not send a full copy',async()=>{
 for(const d of [{...definition,grant:{revision:4}},{...definition,grant:{revision:3,first_full:true}},{...definition,enabled:false},{...definition,grant:undefined}])
  await assert.rejects(plan(d),{code:'FULL_REVIEW_REQUIRED'});
});
test('only a replication grant carries the first full copy',async()=>{
 assert.deepEqual(await call('btrdDefinitionGrant',[{kind:'replication',revision:4,scope:{objects:[]}},100]),{revision:5,scope:{objects:[]},created_at:100,first_full:true});
 assert.equal((await call('btrdDefinitionGrant',[{kind:'policy',revision:4,scope:{objects:[]}},100])).first_full,undefined);
});
test('btrbk may fall back to a full send only with a reviewed intent',async()=>{
 const d={id:'job1',source:{alias:'source/0'},targets:[{id:'t1',type:'local'}],incremental:'yes'};
 await assert.rejects(call('btrdBtrbkConfig',[d,'send']),{code:'FULL_REVIEW_REQUIRED'});
 assert.match(await call('btrdBtrbkConfig',[{...d,full_reviewed:true},'send']),/incremental yes\n/);
});
test('a copy verified before its run failed, or adopted afterwards, counts as delivered without a parent record',async()=>{
 const snapshot={...source,uuid:'33333333-3333-3333-3333-333333333333'},receiver='44444444-4444-4444-4444-444444444444';
 const copy={...source,fsid:receiver,uuid:'55555555-5555-5555-5555-555555555555'};
 const had=(records,d=definition,fsid=receiver,verifiedOn=null)=>scenario(`if(${verifiedOn===null?'false':'true'})btrdStateCas($ctx,'jobs','jobr',0,['schema'=>1,'id'=>'jobr','stages'=>[['name'=>'receive-verified','evidence'=>['target_id'=>'${verifiedOn}'],'objects'=>json_decode('${JSON.stringify([copy])}',true)]]]);
  foreach(json_decode('${JSON.stringify(records)}',true)as$r)btrdStateCas($ctx,'ownership',btrdObjectKey($r['ref']),0,['schema'=>1,'managed'=>true]+$r);
  return btrdReceiverHadCopy($ctx,json_decode('${JSON.stringify(d)}',true),['id'=>'b','ref'=>['fsid'=>'${fsid}']]);`);
 const origin={ref:snapshot,kind:'snapshot',definition_id:'job1',source},received={ref:copy,kind:'received',definition_id:'job1',source:snapshot};
 assert.equal(await had([origin,received]),true);
 // Without the record of the sent snapshot the source cannot be told apart, so a review is asked.
 assert.equal(await had([received]),true);
 assert.equal(await had([origin]),false);
 assert.equal(await had([origin,{...received,definition_id:'job2'}]),false);
 assert.equal(await had([origin,received],definition,'99999999-9999-9999-9999-999999999999'),false);
 assert.equal(await had([origin,received],{...definition,source:{...source,uuid:'66666666-6666-6666-6666-666666666666'}}),false);
 // Two receivers on one filesystem are told apart by the journal of the run that verified the copy.
 const run={...received,job_id:'jobr'};
 assert.equal(await had([origin,run],definition,receiver,'a'),false);
 assert.equal(await had([origin,run],definition,receiver,'b'),true);
 await assert.rejects(call('btrdReplicationTransfer',[definition,[],['s1'],null,true]),{code:'FULL_REVIEW_REQUIRED'});
});

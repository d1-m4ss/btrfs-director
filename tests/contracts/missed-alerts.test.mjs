// The "missed" notification of snapshot policies and replications: its switch, and no alert before the first due run
// after a pause had its chance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const now=1792627200,day=86400;
const token=path=>Buffer.from(path).toString('base64url');
const policy=(extra={})=>({id:'p1',kind:'policy',name:'Hourly data',enabled:true,source:{path_token:token('data')},targets:[],timing:{frequency:'daily',timezone:'UTC'},...extra});
const run=(finished,state='completed',extra={})=>({id:'j1',type:'policy',definition_id:'p1',state,finished_at:finished,created:finished,updated:finished,...extra});
const codes=async(definition,job,resumed=null)=>(await call('btrdReplicationAlertIssues',[[definition],[job],now,resumed])).map(issue=>issue.code);

test('a policy takes the switch as a replication does',async()=>{
 const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:token('data'),mount_identity:{mount_id:'1'}};
 const base={name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'daily',timezone:'UTC'},retention:{daily:7},targets:[],cleanup:false,kind:'policy'};
 assert.equal((await call('btrdDefinitionValidate',[{...base,missed_alert:false}])).missed_alert,false);
 assert.equal(Object.hasOwn(await call('btrdDefinitionValidate',[base]),'missed_alert'),false);
 // Turning it off is a change of the definition; a record without the field means on.
 assert.notEqual(await call('btrdDefinitionContent',[{...base,missed_alert:false}]),await call('btrdDefinitionContent',[base]));
 assert.equal(await call('btrdDefinitionContent',[{...base,missed_alert:true}]),await call('btrdDefinitionContent',[base]));
 assert.deepEqual(await codes(policy({missed_alert:false}),run(now-30*day)),[]);
 assert.deepEqual(await codes(policy(),run(now-30*day)),['POLICY_MISSED']);
});

test('after a pause nothing is missed until the first due run had its chance',async()=>{
 // Server off, or the plugin stopped, for weeks: counted from when it started again.
 assert.deepEqual(await codes(policy(),run(now-30*day),now-3600),[]);
 assert.deepEqual(await codes(policy(),run(now-30*day),now-3*day),['POLICY_MISSED']);
 // A policy turned on again: counted from when it was turned on (its grant).
 assert.deepEqual(await codes(policy({grant:{created_at:now-3600}}),run(now-30*day)),[]);
 assert.deepEqual(await codes(policy({grant:{created_at:now-3*day}}),run(now-30*day)),['POLICY_MISSED']);
 // A run that waited through the pause has not waited long yet.
 const waiting=run(now-30*day,'queued',{finished_at:null});
 assert.deepEqual(await codes(policy(),waiting,now-3600),[]);
 assert.deepEqual(await codes(policy(),waiting,now-3*day),['POLICY_UNVERIFIED']);
 assert.deepEqual(await codes(policy({kind:'replication',id:'p1'}),run(now-30*day,'completed',{type:'replication'}),now-3600),[]);
});

test('the start of the plugin is recorded once and the overview counts from it',async()=>{
 const out=await scenario(`
  $now=($ctx['clock'])();
  btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'kind'=>'policy','name'=>'Hourly data','enabled'=>true,'timing'=>['frequency'=>'hourly','timezone'=>'UTC'],'source'=>[],'targets'=>[]]);
  btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'policy','definition_id'=>'p1','state'=>'completed','finished_at'=>$now-86400,'created'=>$now-86400,'updated'=>$now-86400,'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
  $missed=static fn()=>in_array('POLICY_MISSED',array_column(btrdOverview($ctx)['issues'],'code'),true);
  $before=$missed();
  btrdRuntimeMarkStopped($ctx,true);btrdRuntimeMarkStopped($ctx,false);$first=btrdStateRead($ctx,'runtime','stop');
  $GLOBALS['btrd_test_now']=$now+60;btrdRuntimeMarkStopped($ctx,false);
  return [$before,$missed(),$first['changed']??null,btrdStateRead($ctx,'runtime','stop')['revision']===$first['revision'],$now];`,
  {files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}}});
 assert.deepEqual(out.slice(0,2),[true,false]);
 assert.equal(out[2],out[4]);
 assert.equal(out[3],true,'no further flash write while nothing changes');
});

test('a definition that never ran is counted from when it was turned on',async()=>{
 const none=async(definition,resumed=null)=>(await call('btrdReplicationAlertIssues',[[definition],[],now,resumed])).map(issue=>issue.code);
 assert.deepEqual(await none(policy({grant:{created_at:now-3*day}})),['POLICY_MISSED']);
 assert.deepEqual(await none(policy({kind:'replication',grant:{created_at:now-3*day}})),['REPLICATION_MISSED']);
 assert.deepEqual(await none(policy({grant:{created_at:now-3600}})),[]);
 assert.deepEqual(await none(policy({grant:{created_at:now-3*day}}),now-3600),[]);
 assert.deepEqual(await none(policy()),[]);
 // A run that was cancelled is no run.
 assert.deepEqual(await codes(policy({grant:{created_at:now-3*day}}),run(now-2*day,'cancelled',{finished_at:null})),['POLICY_MISSED']);
});

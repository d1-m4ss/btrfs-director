import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';
const ref={fsid:'11111111-1111-4111-8111-111111111111',uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'256',path_token:'bWFuYWdlZC1uYW1l',mount_identity:'31'};
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'ownership'};
test('matching managed prefix never grants ownership to automatic deletion',async()=>{
 const out=await call('btrdDeleteGuard',[{$ctx:true},ref,{mode:'auto-prune'}]);assert.equal(out.ok,false);assert.equal(out.code,'OWNERSHIP_UNKNOWN');
});
test('protection survives renamed path and remains application protection',async()=>{
 const out=await scenario("$ref=json_decode('"+JSON.stringify(ref)+"',true);btrdProtectionSet($ctx,$ref,true);$ref['path_token']='bmV3LW5hbWU';return btrdDeleteGuard($ctx,$ref,['mode'=>'manual','explicit_foreign'=>true]);",{settings:{auth}});
 assert.equal(out.ok,false);assert.equal(out.code,'PROTECTED');
});
test('unverified creation never enters managed ledger',async()=>{
 await assert.rejects(call('btrdOwnershipRecord',[{$ctx:true},{ref,job_id:'missing-job',kind:'snapshot'}]),{code:'OWNERSHIP_UNPROVEN'});
});
test('active ZIP and unreachable target references block deletion',async()=>{
 for(const record of [{kind:'archive',state:'running'},{kind:'replication-parent',state:'retained',reachable:false}]){
  const out=await scenario("$ref=json_decode('"+JSON.stringify(ref)+"',true);btrdStateWrite($ctx,'references','r1',['schema'=>1,'ref'=>$ref,'kind'=>'"+record.kind+"','state'=>'"+record.state+"','reachable'=>"+(record.reachable===false?'false':'true')+"]);return btrdDeleteGuard($ctx,$ref,['mode'=>'manual','explicit_foreign'=>true]);");assert.equal(out.ok,false);assert.equal(out.code,'OBJECT_REFERENCED');
 }
});
test('verified creation grants management, while inspection cannot adopt a foreign object',async()=>{
 const out=await scenario("$ref=json_decode('"+JSON.stringify(ref)+"',true);$job=['schema'=>1,'type'=>'snapshot','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[['name'=>'inspect','verified'=>true,'objects'=>[$ref]]],'retained'=>[]];btrdStateWrite($ctx,'jobs','j1',$job);$code='ACCEPTED';try{btrdOwnershipRecord($ctx,['job_id'=>'j1','ref'=>$ref,'kind'=>'snapshot']);}catch(BTRDException $e){$code=$e->errorCode;}$job['stages'][0]['name']='creation';btrdStateWrite($ctx,'jobs','j1',$job);$record=btrdOwnershipRecord($ctx,['job_id'=>'j1','ref'=>$ref,'kind'=>'snapshot']);$ref['path_token']='bmV3';return ['inspect'=>$code,'managed'=>$record['managed'],'delete'=>btrdDeleteGuard($ctx,$ref,['mode'=>'auto-prune','job_id'=>'j1'])['ok']];");
 assert.deepEqual(out,{inspect:'OWNERSHIP_UNPROVEN',managed:true,delete:true});
});

// A guest reboot rebuilds the grant of an enabled job; the permission for the first full copy must survive it.
import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {scenario} from '../php-runtime.mjs';
const fsids=['11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222'],source='44444444-4444-4444-4444-444444444444';
const scan=()=>fsids.flatMap((fsid,i)=>[{schema:1,ok:true,operation:'identity',data:{identity:{fsid,uuid:fsid,subvol_id:'5',ino:'256',mount_id:String(i+31),ro:false}}},{schema:1,ok:true,operation:'list',data:{complete:true,subvolumes:i===0?[{fsid,uuid:source,subvol_id:'256',ino:'256',path_token:'aG9tZQ',ro:false}]:[]}}]);
const fixture=()=>({settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'CLI',worker:true,session_id:'boot'}},files:{'/helper':'verified','/proc/self/mountinfo':fsids.map((f,i)=>`${i+31} 1 0:${i+31} / /mnt/pool${i} rw - btrfs /dev/vd${i} rw\n`).join('')},process_results:[...scan(),...scan(),...scan()]});
const form=JSON.stringify({kind:'replication',name:'Offsite',source_uuid:source,target_fsids:fsids.slice(1),credential_ids:[],frequency:'daily',timezone:'UTC',template:'balanced'});
// Enables a job as a review does, ages its mount bindings to the previous boot, then runs the boot refresh.
const reboot=(grant,reference='null',job=null)=>scenario(`
$d=btrdDefinitionFromForm($ctx,json_decode('${form}',true));$d=array_merge($d,['schema'=>1,'id'=>'job1','enabled'=>true,'revision'=>0]);
$d['grant']=btrdDefinitionGrant($d,100);${grant}
$d=json_decode(str_replace('dddddddd-dddd-dddd-dddd-dddddddddddd','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',json_encode($d)),true);unset($d['revision']);
btrdStateCas($ctx,'definitions','job1',0,$d);
${job?`btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'replication','state'=>'recovery_required','error'=>'${job}','definition_id'=>'job1','stages'=>[],'retained'=>[]]);`:''}
$out=btrdRefreshRuntimeDefinitions($ctx);$next=btrdStateRead($ctx,'definitions','job1');
try{$plan=btrdReplicationTransfer($next,[],['s1'],${reference});}catch(BTRDException $e){$plan=$e->errorCode;}
return['out'=>$out,'enabled'=>$next['enabled'],'blocked'=>$next['binding_blocked']??null,'job'=>btrdStateReadOptional($ctx,'jobs','j1')['state']??null,'plan'=>$plan,'grant'=>$next['grant']??null,'revision'=>$next['revision'],'boot'=>$next['source']['mount_identity']['boot_id']];`,fixture());
test('a job enabled but not yet run sends its first full copy after a reboot',async()=>{
 const r=await reboot('');
 assert.deepEqual(r.out,{updated:['job1'],blocked:[]});
 assert.equal(r.boot,'dddddddd-dddd-dddd-dddd-dddddddddddd');
 assert.equal(r.grant.revision,r.revision);
 assert.equal(r.grant.first_full,true);
 assert.equal(r.plan,'first-full');
});
test('a reboot does not give the first full copy to a grant that never had it',async()=>{
 const r=await reboot("unset($d['grant']['first_full']);");
 assert.equal('first_full' in r.grant,false);
 assert.equal(r.plan,'FULL_REVIEW_REQUIRED');
});
test('a copy delivered before the reboot is not sent again in full',async()=>{
 const r=await reboot('',"['target'=>['uuid'=>'x'],'of'=>btrdReplicationDelivered($d)]");
 assert.equal(r.plan,'FULL_REVIEW_REQUIRED');
});
// The warning stays on the job, but what it says does not stop the schedule: nothing about the data is unknown.
test('an open warning about the application or an unrecorded snapshot does not turn the schedule off at a reboot',async()=>{
 for(const code of ['HOOK_APP_STOPPED','SNAPSHOT_UNVERIFIED']){
  const r=await reboot('','null',code);
  assert.deepEqual(r.out,{updated:['job1'],blocked:[]},code);assert.equal(r.enabled,true);assert.equal(r.grant.revision,r.revision);assert.equal(r.job,'recovery_required');
 }
});
test('a job whose outcome is unknown still turns the schedule off at a reboot',async()=>{
 for(const code of ['INTERRUPTED_EXECUTION','RECEIVE_UNVERIFIED']){
  const r=await reboot('','null',code);
  assert.deepEqual(r.out,{updated:[],blocked:[{id:'job1',code:'RECOVERY_PENDING'}]},code);assert.equal(r.enabled,false);assert.equal(r.blocked,'RECOVERY_PENDING');
 }
});

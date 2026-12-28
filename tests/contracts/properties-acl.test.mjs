import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'c25hcA',mount_identity:'31'};
test('property names and values cannot become arbitrary helper arguments',async()=>{
 await assert.rejects(call('btrdProperty',[{$ctx:true},ref,'--override','x']),{code:'PROPERTY_FORBIDDEN'});
 await assert.rejects(call('btrdProperty',[{$ctx:true},ref,'ro','false']),{code:'INVALID_INPUT'});
});
test('application protected snapshot cannot be made writable',async()=>{
 const out=await scenario("$ref=json_decode('"+JSON.stringify(ref)+"',true);btrdProtectionSet($ctx,$ref,true);try{btrdProperty($ctx,$ref,'ro',false);}catch(BTRDException $e){return $e->errorCode;}return 'ACCEPTED';",{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'properties'}}});
 assert.equal(out,'PROTECTED');
});
test('ACL preview validates named entries and an explicit effective mask',async()=>{
 const result=await call('btrdAclNormalize',[[{tag:'user',qualifier:'99',permissions:'rwx'},{tag:'mask',permissions:'r-x'}]]);
 assert.equal(result.entries[0].effective,'r-x');
 await assert.rejects(call('btrdAclNormalize',[[{tag:'user',qualifier:'99\nother::rwx',permissions:'rwx'},{tag:'mask',permissions:'rwx'}]]),{code:'INVALID_ACL'});
 await assert.rejects(call('btrdAclNormalize',[[{tag:'user',qualifier:'99',permissions:'rwx'}]]),{code:'ACL_MASK_REQUIRED'});
});

test('compression property accepts algorithms only and protects application-protected snapshots',async()=>{
 await assert.rejects(call('btrdProperty',[{$ctx:true},ref,'compression','zstd:3']),{code:'INVALID_INPUT'});
 const out=await scenario("$ref=json_decode('"+JSON.stringify(ref)+"',true);btrdProtectionSet($ctx,$ref,true);try{btrdProperty($ctx,$ref,'compression','zstd');}catch(BTRDException $e){return $e->errorCode;}return 'ACCEPTED';",{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'compression'}}});
 assert.equal(out,'PROTECTED');
});

const compressionRef={...ref,mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'}};
const compressionFixture=(ro=false,received=null,extra=[])=>({settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'compression'}},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[{schema:1,operation:'identity',ok:true,data:{identity:{fsid:ref.fsid,uuid:ref.uuid,subvol_id:'5',mount_id:'31',path_token:'',ro:false}}},{schema:1,operation:'list',ok:true,data:{complete:true,subvolumes:[{...ref,path_token:ref.path_token,ro,received_uuid:received}]}},...extra]});
test('compression reads native algorithm and rejects received or readonly mutation before a native write',async()=>{
 const out=await call('btrdProperty',[{$ctx:true},compressionRef,'compression',null],compressionFixture(false,null,[{schema:1,operation:'compression-get',ok:true,data:{compression:'zstd',verified:true,rewrites_extents:false}}]));
 assert.equal(out.evidence.compression,'zstd');
 await assert.rejects(call('btrdProperty',[{$ctx:true},compressionRef,'compression','zstd'],compressionFixture(true,ref.uuid)),{code:'REPLICATION_REFERENCE'});
 await assert.rejects(call('btrdProperty',[{$ctx:true},compressionRef,'compression','zstd'],compressionFixture(true,null)),{code:'READONLY_SOURCE'});
});

test('reviewed compression write completes only after matching native readback',async()=>{
 const script="$ref=json_decode('"+JSON.stringify(compressionRef)+"',true);$scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];$payload=['ref'=>$ref,'property'=>'compression','value'=>'no'];$r=btrdReviewCreate($ctx,'properties',['scope'=>$scope,'definition_revision'=>0,'request'=>$payload]);$j=btrdEnqueue($ctx,'properties',['scope'=>$scope,'definition_revision'=>0,'request_id'=>'compression','payload'=>$payload,'review'=>$r['token']]);$ctx['handlers']['properties']=static function($context,$job){$context['active_job']=$job['id'];return btrdPropertyJob($context,$job);};return btrdWork($ctx,$j['id']);";
 const response={schema:1,operation:'compression-set',ok:true,data:{compression:'none',verified:true,rewrites_extents:false}};
 const job=await scenario(script,compressionFixture(false,null,[response]));assert.equal(job.state,'completed');assert.equal(job.stages.at(-1).evidence.compression,'none');
 const bad=structuredClone(response);bad.data.compression='zstd';const failed=await scenario(script,compressionFixture(false,null,[bad]));assert.equal(failed.state,'recovery_required');assert.equal(failed.error,'READBACK_UNVERIFIED');
});

test('property_read returns compression read-only and rejects non-allowlisted names',async()=>{
 const fixture=compressionFixture(false,null,[{schema:1,operation:'compression-get',ok:true,data:{compression:'zstd',verified:true,rewrites_extents:false}}]);
 const out=await call('btrdHttpRead',['property_read',{ref:compressionRef,property:'compression'},{$ctx:true}],fixture);
 assert.deepEqual(out,{property:'compression',value:'zstd'});
 await assert.rejects(call('btrdHttpRead',['property_read',{ref:compressionRef,property:'value'},{$ctx:true}],compressionFixture()),{code:'PROPERTY_FORBIDDEN'});
 const readOnly=await call('btrdHttpRead',['property_read',{ref:compressionRef,property:'compression'},{$ctx:true}],compressionFixture(true,null,[{schema:1,operation:'compression-get',ok:true,data:{compression:'none',verified:true,rewrites_extents:false}}]));
 assert.deepEqual(readOnly,{property:'compression',value:'none'});
 const roFlag=await call('btrdHttpRead',['property_read',{ref:compressionRef,property:'ro'},{$ctx:true}],compressionFixture(false,null,[{schema:1,operation:'property-get',ok:true,data:{ro:false}}]));
 assert.deepEqual(roFlag,{property:'ro',value:false});
 await assert.rejects(call('btrdHttpRead',['property_read',{ref:'not-an-object',property:'compression'},{$ctx:true}],compressionFixture()),{code:'INVALID_INPUT'});
 await assert.rejects(call('btrdHttpRead',['property_read',{ref:compressionRef,property:'compression'},{$ctx:true}],{}),{code:'AUTH_REQUIRED'});
});

test('a property review accepts only exact values',async()=>{
 const review=(property,value)=>call('btrdHttpMutation',['review',{action:'properties',ref:compressionRef,property,...(value===undefined?{}:{value})},{$ctx:true}],compressionFixture());
 for(const value of ['yes','false',1,undefined])await assert.rejects(review('ro',value),{code:'INVALID_INPUT'});
 for(const value of ['zstd:3',true,undefined])await assert.rejects(review('compression',value),{code:'INVALID_INPUT'});
 await assert.rejects(review('nodatacow',true),{code:'PROPERTY_FORBIDDEN'});
 assert.ok((await review('ro',true)).token);
 assert.ok((await review('compression','zstd')).token);
});

// An enabled policy or replication keeps a subvolume from being removed, not from compressing what it writes next.
const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
const definition=`btrdStateCas($ctx,'definitions','policy',0,['schema'=>1,'enabled'=>true,'source'=>${php(compressionRef)},'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]]]);`;
const otherJob=`btrdStateCas($ctx,'jobs','other',0,['schema'=>1,'id'=>'other','type'=>'snapshot','state'=>'recovery_required','scope'=>['objects'=>[${php(compressionRef)}],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1]);`;
const protect=`btrdProtectionSet($ctx,${php(compressionRef)},true);`;
const review=(setup,fixture)=>scenario(`${setup} try{$r=btrdHttpMutation('review',['action'=>'properties','ref'=>${php(compressionRef)},'property'=>'compression','value'=>'zstd'],$ctx);return isset($r['token'])?'reviewed':'no token';}catch(BTRDException $e){return $e->errorCode;}`,fixture);
const run=(setup,fixture,between='')=>scenario(`${setup}$ref=${php(compressionRef)};$scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];$payload=['ref'=>$ref,'property'=>'compression','value'=>'zstd'];
 $r=btrdReviewCreate($ctx,'properties',['scope'=>$scope,'definition_revision'=>0,'request'=>$payload]);$j=btrdEnqueue($ctx,'properties',['scope'=>$scope,'definition_revision'=>0,'request_id'=>'compression','payload'=>$payload,'review'=>$r['token']]);
 ${between}$ctx['handlers']['properties']=static function($context,$job){$context['active_job']=$job['id'];return btrdPropertyJob($context,$job);};$done=btrdWork($ctx,$j['id']);return [$done['state'],$done['error']??null];`,fixture);
const written={schema:1,operation:'compression-set',ok:true,data:{compression:'zstd',verified:true,rewrites_extents:false}};

test('compression changes on a subvolume with an enabled definition',async()=>{
 assert.equal(await review(definition,compressionFixture()),'reviewed');
 assert.deepEqual(await run(definition,compressionFixture(false,null,[written])),['completed',null]);
});

test('Review and the job refuse compression alike, and nothing is left to recover',async()=>{
 for(const [setup,fixture,code] of [
  [protect,compressionFixture(),'PROTECTED'],
  [definition+otherJob,compressionFixture(),'REPLICATION_REFERENCE'],
  ['',compressionFixture(true),'READONLY_SOURCE'],
  ['',compressionFixture(false,ref.uuid),'REPLICATION_REFERENCE'],
 ]){
  assert.equal(await review(setup,fixture),code);
  assert.deepEqual(await run(setup,fixture),['failed',code]);
 }
});

test('a protection set after the Review fails the job',async()=>{
 assert.deepEqual(await run('',compressionFixture(),protect),['failed','PROTECTED']);
});

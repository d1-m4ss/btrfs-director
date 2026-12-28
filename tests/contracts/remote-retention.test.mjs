import test from 'node:test';import assert from 'node:assert/strict';import {call,scenario} from '../php-runtime.mjs';
const fsid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',rootUuid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',uuid='cccccccc-cccc-4ccc-8ccc-cccccccccccc',received='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const credential={id:'c1',revision:2,host:'127.0.0.1',port:2222,user:'root',fingerprint:'SHA256:fixture',private_key_path:'/key',known_hosts_path:'/known'};
const mount={transport:'ssh',credential_id:'c1',credential_revision:2,host:credential.host,port:2222,user:'root',fingerprint:credential.fingerprint,alias:'targets/r1'};
const target={id:'r1',type:'ssh',credential_id:'c1',credential_revision:2,ref:{fsid,uuid:rootUuid,subvol_id:'256',path_token:'',mount_identity:mount}};
const object={fsid,uuid,subvol_id:'300',path_token:Buffer.from('btrd_p1.20261020T000000+0000').toString('base64url'),ro:true,received_uuid:received,ino:'256',mount_id:'31'};
test('remote retention entries map native dry-run URLs to exact received UUID identities',async()=>{
 const entries=await call('btrdRetentionRemoteEntries',[credential,target,[object]]);assert.equal(entries.length,1);assert.equal(entries[0].url,'ssh://127.0.0.1:2222/btrd/targets/r1/btrd_p1.20261020T000000+0000');assert.equal(entries[0].ref.uuid,uuid);assert.equal(entries[0].received_uuid,received);assert.equal(entries[0].transport,'ssh');
 assert.deepEqual(await call('btrdRetentionResolveCandidates',[[{type:'delete_target',status:'dryrun_success',target_url:entries[0].url}],entries]),[uuid]);
 await assert.rejects(call('btrdRetentionRemoteEntries',[credential,target,[{...object,path_token:Buffer.from('nested/name').toString('base64url')}]]),{code:'RETENTION_INVENTORY_CHANGED'});
});
test('typed remote deletion pins receiver and candidate UUID ID and received UUID before dispatch',async()=>{
 const entry={transport:'ssh',ref:{fsid,uuid,subvol_id:'300',path_token:object.path_token,mount_identity:mount},received_uuid:received,ro:true};
 const remote={schema:1,ok:true,data:{verified:true,deleted_uuid:uuid,deleted_subvol_id:'300',received_uuid:received}};
 const script="$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$values=json_decode('"+JSON.stringify({credential,target,entry})+"',true);$result=btrdSshDeleteRetained($ctx,$values['credential'],[['alias'=>'source/0','path_token'=>'L3RtcA','fsid'=>'"+fsid+"','uuid'=>'"+rootUuid+"','subvol_id'=>'256','ino'=>'256']],$values['target'],$values['entry']);return ['result'=>$result,'wire'=>json_decode($GLOBALS['btrd_test_calls'][0][1],true)];";
 const result=await scenario(script,{files:{'/helper':'fixture'},process_results:[{schema:1,ok:true,operation:'ssh-retention-delete',data:{exit:0,output_base64:Buffer.from(JSON.stringify(remote)).toString('base64')}}]});assert.equal(result.wire.operation,'ssh-retention-delete');assert.equal(result.wire.payload.expected.receiver_uuid,rootUuid);assert.equal(result.wire.payload.expected.uuid,uuid);assert.equal(result.wire.payload.expected.subvol_id,'300');assert.equal(result.wire.payload.expected.received_uuid,received);assert.equal(result.result.verified,true);
 await assert.rejects(call('btrdSshDeleteRetained',[{$ctx:true},credential,[],target,{...entry,ref:{...entry.ref,fsid:rootUuid}}]),{code:'REMOTE_SCOPE_CHANGED'});
});
test('remote ownership requires exact received provenance and preserves protected and foreign objects',async()=>{
 const entry=(await call('btrdRetentionRemoteEntries',[credential,target,[object]]))[0];
 const source={fsid,uuid:received,subvol_id:'280',path_token:'c291cmNl',mount_identity:'source-mount'};
 const origin={fsid,uuid:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',subvol_id:'270',path_token:'b3JpZ2lu',mount_identity:'source-mount'};
 const script="$values=json_decode('"+JSON.stringify({entry,source,origin})+"',true);$origin=$values['origin'];$source=$values['source'];$entry=$values['entry'];btrdStateCas($ctx,'ownership',btrdObjectKey($source),0,['schema'=>1,'ref'=>$source,'managed'=>true,'definition_id'=>'p1','kind'=>'snapshot','source'=>$origin]);btrdStateCas($ctx,'ownership',btrdObjectKey($entry['ref']),0,['schema'=>1,'ref'=>$entry['ref'],'managed'=>true,'definition_id'=>'p1','kind'=>'received','source'=>$source,'created'=>100,'protected'=>true]);$definition=['id'=>'p1','source'=>$origin];$owned=btrdRetentionOwned($ctx,$definition,$entry);$entry['received_uuid']='ffffffff-ffff-4fff-8fff-ffffffffffff';$changed=btrdRetentionOwned($ctx,$definition,$entry);return[$owned,$changed];";
 const result=await scenario(script);assert.equal(result[0].owner,'managed');assert.equal(result[0].protected,true);assert.equal(result[1].owner,'unknown');
 const records=[{uuid,created_at:100,owner:'managed'}, {uuid:'latest',created_at:200,owner:'managed'}, {uuid:'protected',created_at:10,owner:'managed',protected:true}, {uuid:'foreign',created_at:10,owner:'unknown'}];
 const decided=await call('btrdRetentionDecide',[records,{minimum_hours:0,frequent_minutes:0},{targets:[{reachable:true}],snapshots:[]},[uuid,'latest','protected','foreign'],10000]);assert.deepEqual(decided.delete,[uuid]);
 const missingParent=await call('btrdRetentionDecide',[records,{minimum_hours:0,frequent_minutes:0},{unknown:true,targets:[{reachable:true}],snapshots:[]},[uuid],10000]);assert.deepEqual(missingParent.delete,[]);
});

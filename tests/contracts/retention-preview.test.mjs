import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';

const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'retention-preview'};
test('retention preview requires authenticated POST and CSRF before reading definitions',async()=>{
 for(const [value,code] of [[{},'AUTH_REQUIRED'],[{...auth,method:'GET'},'METHOD_NOT_ALLOWED'],[{...auth,csrf_valid:false},'CSRF_INVALID']]){
  await assert.rejects(call('btrdHttpRead',['retention_plan',{id:'p1',revision:1},{$ctx:true}],{settings:{auth:value}}),{code});
 }
});
test('retention preview accepts only bounded exact definition ID and positive integer revision',async()=>{
 const invalid=[{}, {id:'p1'}, {revision:1}, {id:'../p1',revision:1}, {id:'x'.repeat(65),revision:1}, {id:[],revision:1}, {id:'p1',revision:0}, {id:'p1',revision:-1}, {id:'p1',revision:'1'}, {id:'p1',revision:1.5}, {id:'p1',revision:1,cleanup:true}];
 for(const query of invalid)await assert.rejects(call('btrdHttpRead',['retention_plan',query,{$ctx:true}],{settings:{auth}}),{code:'INVALID_INPUT'});
});
test('retention preview rejects stale and missing definitions before native planning',async()=>{
 const result=await scenario("btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'name'=>'Saved definition']);$codes=[];foreach([['id'=>'p1','revision'=>2],['id'=>'missing','revision'=>1]]as$query){try{btrdHttpRead('retention_plan',$query,$ctx);$codes[]='accepted';}catch(BTRDException $error){$codes[]=$error->errorCode;}}return['codes'=>$codes,'calls'=>$GLOBALS['btrd_test_calls']];",{settings:{auth}});
 assert.deepEqual(result.codes,['DEFINITION_CHANGED','STATE_NOT_FOUND']);assert.deepEqual(result.calls,[]);
});
test('HTTP backend routes retention preview through its read allowlist',()=>{
 const api=readFileSync('src/backend/BTRDApi.php','utf8');
 assert.match(api,/\$reads=\[[^;]*'retention_plan'/);
});

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const row=(uuid,id,path)=>({fsid,uuid,subvol_id:String(id),ino:'256',mount_id:'31',ro:true,path_token:Buffer.from(path).toString('base64url'),parent_uuid:null,received_uuid:null});
const source=row('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',256,'home');source.ro=false;
const namespace=row('ffffffff-ffff-ffff-ffff-ffffffffffff',300,'.btrfs-director/snapshots/p1');namespace.ro=false;
const old=row('cccccccc-cccc-cccc-cccc-cccccccccccc',301,'.btrfs-director/snapshots/p1/btrd_p1.20200101T000000+0000');
const latest=row('dddddddd-dddd-dddd-dddd-dddddddddddd',302,'.btrfs-director/snapshots/p1/btrd_p1.20200102T000000+0000');
const foreign=row('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',303,'.btrfs-director/snapshots/p1/foreign');
const ref=value=>({fsid,uuid:value.uuid,subvol_id:value.subvol_id,path_token:value.path_token,mount_identity:mount});
const definition={schema:1,name:'Preview',source:ref(source),scope:{objects:[ref(source)],targets:[],exclusions:[]},timing:{frequency:'daily',timezone:'UTC'},retention:{daily:1},targets:[],cleanup:true,enabled:false};
const identity={fsid,uuid:null,subvol_id:'5',ino:'256',mount_id:'31',ro:false,path_token:''};
const fixture=rows=>({settings:{auth},files:{'/helper':'fixture','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n','/app/src/vendor/btrbk/btrbk':readFileSync('src/vendor/btrbk/btrbk','utf8')},process_results:[{schema:1,ok:true,operation:'identity',data:{identity}},{schema:1,ok:true,operation:'list',data:{identity,subvolumes:rows,complete:true}}]});
const values=Buffer.from(JSON.stringify({definition,old:ref(old),latest:ref(latest)})).toString('base64');
const setup=`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$values=json_decode(base64_decode('${values}'),true);$saved=btrdStateCas($ctx,'definitions','p1',0,$values['definition']);`;
test('retention HTTP preview invokes the real dry-run planner and returns concrete Keep/Delete without mutations',async()=>{
 const f=fixture([source,namespace,old,latest,foreign]);
 const raw=`format="transaction" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/p1/${Buffer.from(old.path_token,'base64url').toString().split('/').at(-1)}'\n`;
 f.process_results.push({schema:1,ok:true,operation:'identity',data:{identity:{...namespace,path_token:''}}},{schema:1,ok:true,operation:'btrbk',data:{exit:0,output_base64:Buffer.from(raw).toString('base64')}});
 const schedule=['old','latest'].map(key=>{const value={old,latest}[key];const url='/btrd/snapshots/p1/'+Buffer.from(value.path_token,'base64url').toString().split('/').at(-1);return 'snapshot  '+(key==='old'?'delete':'-     ')+'  '+url+'  '+(key==='old'?'-':'preserve daily: first of day, 0 days ago');}).join('\n');
 f.process_results.push({schema:1,ok:true,operation:'btrbk',data:{exit:0,output_base64:Buffer.from(schedule).toString('base64')}});
 const result=await scenario(setup+"foreach(['old'=>100,'latest'=>200]as$key=>$created)btrdStateCas($ctx,'ownership',btrdObjectKey($values[$key]),0,['schema'=>1,'ref'=>$values[$key],'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','created'=>$created]);$before=btrdStateList($ctx,'ownership');$plan=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>$saved['revision']],$ctx);return['plan'=>$plan,'wires'=>array_map(static fn($call)=>json_decode($call[1],true),$GLOBALS['btrd_test_calls']),'unchanged'=>btrdStateRead($ctx,'definitions','p1')===$saved&&btrdStateList($ctx,'ownership')===$before,'jobs'=>btrdStateList($ctx,'jobs'),'reviews'=>btrdStateList($ctx,'reviews')];",f);
 assert.deepEqual(result.plan.delete.map(value=>value.ref.uuid),[old.uuid]);assert.deepEqual(new Set(result.plan.keep),new Set([latest.uuid,foreign.uuid]));assert.equal(result.plan.definition_revision,1);assert.equal(result.plan.blocked,false);assert.match(result.plan.plan_hash,/^[a-f0-9]{64}$/);
 assert.deepEqual(result.wires.map(value=>value.operation),['identity','list','identity','btrbk','btrbk']);assert.deepEqual(result.wires.slice(-2).map(value=>value.payload.mode),['plan-retention','plan-schedule']);assert.equal(result.wires.at(-1).payload.config,result.wires.at(-2).payload.config);
 assert.deepEqual(result.plan.decisions['source/0']?.reasons??Object.values(result.plan.decisions)[0].reasons,{[latest.uuid]:'latest',[foreign.uuid]:'foreign'});assert.equal(result.unchanged,true);assert.deepEqual(result.jobs,[]);assert.deepEqual(result.reviews,[]);
});
test('the preview keeps the newest N days of the policy after a gap and says why',async()=>{
 const f=fixture([source,namespace,old,latest]);
 const name=value=>Buffer.from(value.path_token,'base64url').toString().split('/').at(-1);
 f.process_results.push({schema:1,ok:true,operation:'identity',data:{identity:{...namespace,path_token:''}}},{schema:1,ok:true,operation:'btrbk',data:{exit:0,output_base64:Buffer.from(`format="transaction" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/p1/${name(old)}'\n`).toString('base64')}},{schema:1,ok:true,operation:'btrbk',data:{exit:1,output_base64:''}});
 const result=await scenario(setup+"foreach(['old'=>100,'latest'=>200]as$key=>$created)btrdStateCas($ctx,'ownership',btrdObjectKey($values[$key]),0,['schema'=>1,'ref'=>$values[$key],'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','created'=>$created]);return btrdHttpRead('retention_plan',['id'=>'p1','revision'=>$saved['revision'],'retention'=>['daily'=>2]],$ctx);",f);
 assert.deepEqual(result.delete,[]);
 assert.deepEqual(Object.values(result.decisions)[0].reasons,{[old.uuid]:'count',[latest.uuid]:'latest'});
});
test('retention preview of an unused definition returns blocked empty data without creating a namespace',async()=>{
 const result=await scenario(setup+"$plan=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1],$ctx);return['plan'=>$plan,'wires'=>array_map(static fn($call)=>json_decode($call[1],true),$GLOBALS['btrd_test_calls'])];",fixture([source]));
 assert.equal(result.plan.blocked,true);assert.deepEqual(result.plan.delete,[]);assert.deepEqual(result.plan.keep,[]);assert.ok(result.plan.warnings.some(value=>value.code==='RETENTION_NAMESPACE_MISSING'));assert.deepEqual(result.wires.map(value=>value.operation),['identity','list']);
});
test('read-only receiver namespace verification rejects identity replacement',async()=>{
 const receiver=row(namespace.uuid,300,'.btrfs-director/receives/remote');
 const f=fixture([]);f.process_results=[{schema:1,ok:true,operation:'identity',data:{identity:{...receiver,uuid:foreign.uuid}}}];
 const filesystem={fsid,mountpoint:'/mnt/pool',complete:true,root:{},subvolumes:[{...receiver,ref:ref(receiver)}]};
 const encoded=Buffer.from(JSON.stringify(filesystem)).toString('base64');
 await assert.rejects(scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');return btrdPrivateNamespaceRead($ctx,json_decode(base64_decode('${encoded}'),true),'receives','remote');`,f),{code:'IDENTITY_CHANGED'});
});

// A preview runs as often as a dialog asks: the SSH key goes to RAM for that look only, never to the flash.
test('retention preview of an SSH target writes no key to the state folder and leaves none behind',async()=>{
 const blob=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,7)]);
 const credential={schema:1,id:'c1',name:'Backup',fingerprint:'SHA256:'+createHash('sha256').update(blob).digest('base64').replace(/=+$/,''),host:'127.0.0.1',port:22,user:'root',known_hosts:`127.0.0.1 ssh-ed25519 ${blob.toString('base64')}\n`,private_key:'-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n'};
 const remote={id:'r1',type:'ssh',credential_id:'c1',credential_revision:1,ref:{fsid,uuid:old.uuid,subvol_id:'301',path_token:'',mount_identity:{transport:'ssh'}}};
 const f=fixture([source,namespace]);
 f.process_results.push({schema:1,ok:true,operation:'identity',data:{identity:{...namespace,path_token:''}}},{schema:1,ok:true,operation:'ssh-query',data:{exit:255,output_base64:''}});
 const withRemote=Buffer.from(JSON.stringify({...definition,targets:[remote]})).toString('base64');
 const result=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$ctx['paths']['run']='/run/fx';mkdir('/run/fx',0700,true);
  btrdStateCas($ctx,'credentials','c1',0,json_decode('${JSON.stringify(credential)}',true));$saved=btrdStateCas($ctx,'definitions','p1',0,json_decode(base64_decode('${withRemote}'),true));
  $plan=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>$saved['revision']],$ctx);
  $sent=null;foreach($GLOBALS['btrd_test_calls']as$call){$request=json_decode($call[1],true);if($request['operation']==='ssh-query')$sent=$request['payload']['ssh_credentials'][0]['private_key_path'];}
  return ['target'=>$plan['targets'][0]??null,'sent'=>$sent,'flash'=>glob('/state/ssh/*'),'left'=>glob('/run/fx/credential-preview/*')];`,f);
 assert.equal(result.target?.code,'SSH_QUERY_FAILED',JSON.stringify(result));
 assert.match(result.sent,/^\/run\/fx\/credential-preview\//);assert.deepEqual([result.flash,result.left],[[],[]]);
});

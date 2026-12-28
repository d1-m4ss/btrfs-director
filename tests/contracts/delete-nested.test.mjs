import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const token=value=>Buffer.from(value).toString('base64url');
const uuid=n=>`${String(n).padStart(8,'0')}-cccc-cccc-cccc-cccccccccccc`;
const mountIdentity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:token('/mnt/pool'),device:'0:31'};
const rootIdentity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',ino:'256',ro:false};
const row=(n,path,ro=false)=>({uuid:uuid(n),subvol_id:String(n),path_token:token(path),ro,name:path});
const ref=item=>({fsid,uuid:item.uuid,subvol_id:item.subvol_id,path_token:item.path_token,mount_identity:mountIdentity});
const identity=item=>({identity:{fsid,uuid:item.uuid,subvol_id:item.subvol_id,mount_id:'31',ino:'256',ro:item.ro}});
const home=row(256,'home'),sub=row(257,'home/sub'),deep=row(258,'home/sub/deep'),closed=row(259,'home/.btrfs-director/snapshots/manual/s',true),neighbour=row(260,'home2');
const tree=[home,sub,deep,closed,neighbour];
/** Deepest first, then by path: the order of the deletion. */
const order=[closed,deep,sub];

const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const refused={schema:1,ok:false,error:{code:'NATIVE_FAILED',message:'Directory not empty'}};
const inventory=rows=>[reply('identity',{identity:rootIdentity}),reply('list',{identity:rootIdentity,complete:true,subvolumes:rows,default_subvol_id:'5'})];
const deleted=item=>reply('delete',{deleted_subvol_id:item.subvol_id,deleted_uuid:item.uuid});
const fixture=results=>({
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'s1'}},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 process_results:results,
});
const php=value=>`json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString('base64')}'),true)`;
const prelude=`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);// the gated actions of these tests need Destructive Mode
$ctx['busy_scan']=static fn()=>['devs'=>[],'self'=>'','mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>[]];
 $calls=static function(){$out=[];foreach($GLOBALS['btrd_test_calls']as$call){$in=json_decode($call[1],true);if($in['operation']==='delete')$out[]=base64_decode(strtr($in['expected_scope']['roots'][0]['path_token'],'-_','+/'));}return$out;};
 `;
const protect=item=>`btrdStateCas($ctx,'ownership',btrdObjectKey(${php(ref(item))}),0,['schema'=>1,'ref'=>${php(ref(item))},'managed'=>true,'protected'=>true,'kind'=>'subvolume']);`;
const review=(payload,before='')=>`${before}try{$r=btrdHttpMutation('review',${php(payload)},$ctx);return['review'=>$r,'reviews'=>count(btrdStateList($ctx,'reviews'))];}
 catch(BTRDException $e){return['code'=>$e->errorCode,'error'=>btrdHttpError($e),'reviews'=>count(btrdStateList($ctx,'reviews'))];}`;
const paths=rows=>rows.map(item=>'/mnt/pool/'+item.name);

/** One queued delete run through the real btrdWork, with the scope a review of `scope` signed. */
const work=(scope,{type='delete',payload,before=''}={})=>`${before}$scope=['objects'=>${php(scope.map(ref))},'targets'=>[],'exclusions'=>[]];
 $payload=${php(payload??{action:'delete',ref:ref(home),recursive:true,explicit_foreign:true})};
 btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'${type}','state'=>'queued','definition_revision'=>0,'scope'=>$scope,'payload'=>$payload,'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'${type}'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);
 $ctx=btrdRegisterHandlers($ctx);btrdWork($ctx,'j1');$job=btrdStateRead($ctx,'jobs','j1');
 return['state'=>$job['state'],'error'=>$job['error']??null,'message'=>$job['error_message']??'','stages'=>array_column($job['stages'],'name'),'calls'=>$calls()];`;
const run=(script,results)=>scenario(prelude+script,fixture(results));
/** The job reads the inventory for the scan of what uses the subvolume and again for the deletion. */
const before=(rows=tree)=>[...inventory(rows),...inventory(rows)];

test('a delete of a subvolume with others inside is refused without recursive, with all of them listed',async()=>{
 const out=await run(review({action:'delete',ref:ref(home),explicit_foreign:true},
  `btrdStateCas($ctx,'preferences','view',0,['schema'=>1,'subvolume_exclusion'=>'deep']);`),inventory(tree));
 assert.equal(out.code,'NESTED_SUBVOLUMES',JSON.stringify(out));
 assert.deepEqual(out.error.nested.map(item=>item.path),paths(order));
 assert.deepEqual(out.error.nested.map(item=>item.ro),[true,false,false]);
 assert.match(out.error.message,/3 other subvolumes/);assert.match(out.error.message,/Nothing was deleted/);
 assert.equal(out.reviews,0);
});

test('a recursive review lists and signs every nested subvolume, the target first',async()=>{
 const out=await run(review({action:'delete',ref:ref(home),recursive:true,explicit_foreign:true}),[...inventory(tree),...inventory(tree)]);
 assert.ok(out.review?.token,JSON.stringify(out));
 assert.deepEqual(out.review.scope.objects.map(item=>item.uuid),[home,...order].map(item=>item.uuid));
 assert.deepEqual(out.review.summary.nested.map(item=>item.path),paths(order));
 assert.equal(out.review.summary.ok,true);
});

test('one blocked nested item blocks the whole recursive delete and is named',async()=>{
 const payload={action:'delete',ref:ref(home),recursive:true,explicit_foreign:true};
 const out=await run(review(payload,protect(deep)),[...inventory(tree),...inventory(tree)]);
 assert.equal(out.code,'PROTECTED',JSON.stringify(out));assert.match(out.error.message,/home\/sub\/deep \(protected\)/);assert.equal(out.reviews,0);
 const foreign=await run(review({action:'delete',ref:ref(home),recursive:true}),[...inventory(tree),...inventory(tree)]);
 assert.equal(foreign.code,'FOREIGN_REVIEW_REQUIRED',JSON.stringify(foreign));assert.equal(foreign.reviews,0);
});

test('a read-only subvolume that holds others blocks the recursive delete before anything is removed',async()=>{
 const rows=[home,{...sub,ro:true},deep];
 const out=await run(review({action:'delete',ref:ref(home),recursive:true,explicit_foreign:true}),[...inventory(rows),...inventory(rows)]);
 assert.equal(out.code,'PARENT_READONLY',JSON.stringify(out));assert.match(out.error.message,/home\/sub\/deep/);assert.equal(out.reviews,0);
});

test('a token signed for one list is refused when the list has changed',async()=>{
 const payload={action:'delete',ref:ref(home),recursive:true,explicit_foreign:true};
 const out=await run(`$r=btrdHttpMutation('review',${php(payload)},$ctx);
  try{btrdHttpMutation('execute',['token'=>$r['token'],'action'=>'delete','payload'=>${php(payload)}],$ctx);return'ACCEPTED';}catch(BTRDException $e){return[$e->errorCode,count(btrdStateList($ctx,'jobs'))];}`,
  [...inventory([home,sub]),...inventory([home,sub]),...inventory([home,sub,deep])]);
 assert.deepEqual(out,['REVIEW_SCOPE_CHANGED',0]);
});

test('the job deletes deepest first, one by one, and marks each',async()=>{
 const out=await run(work([home,...order]),[...before(),deleted(closed),deleted(deep),deleted(sub),deleted(home),...inventory([neighbour])]);
 assert.equal(out.state,'completed',JSON.stringify(out));
 assert.deepEqual(out.calls,paths([...order,home]));
 assert.equal(out.stages.filter(name=>name==='subvolume-deleted').length,4);
});

test('the job reads the list again and deletes nothing when it differs',async()=>{
 for(const rows of [[home,sub,closed,neighbour],[...tree,row(261,'home/new')]]){
  const out=await run(work([home,...order]),before(rows));
  assert.equal(out.state,'failed',JSON.stringify(out));assert.equal(out.error,'REVIEW_SCOPE_CHANGED');
  assert.match(out.message,/Nothing was deleted/);assert.deepEqual(out.calls,[]);
 }
 const appeared=await run(work([home],{payload:{action:'delete',ref:ref(home),explicit_foreign:true}}),before([home,sub]));
 assert.equal(appeared.state,'failed',JSON.stringify(appeared));assert.deepEqual(appeared.calls,[]);
});

test('the job checks every item before the first deletion',async()=>{
 const out=await run(work([home,...order],{before:protect(sub)}),before());
 assert.equal(out.state,'failed',JSON.stringify(out));assert.equal(out.error,'PROTECTED');
 assert.match(out.message,/home\/sub \(protected\)/);assert.deepEqual(out.calls,[]);
});

test('a kernel refusal that left the subvolume in place ends as failed, nothing changed',async()=>{
 const single=await run(work([home],{payload:{action:'delete',ref:ref(home),explicit_foreign:true}}),
  [...before([home]),refused,reply('identity',identity(home))]);
 assert.equal(single.state,'failed',JSON.stringify(single));assert.equal(single.error,'NATIVE_FAILED');
 assert.match(single.message,/Nothing was deleted/);assert.match(single.message,/Directory not empty/);
 const first=await run(work([home,...order]),[...before(),refused,reply('identity',identity(closed))]);
 assert.equal(first.state,'failed',JSON.stringify(first));assert.match(first.message,/Nothing was deleted/);
});

test('a refusal that cannot be read back as unchanged waits for recovery',async()=>{
 for(const answer of [refused,reply('identity',identity({...home,uuid:uuid(999)}))]){
  const out=await run(work([home],{payload:{action:'delete',ref:ref(home),explicit_foreign:true}}),[...before([home]),refused,answer]);
  assert.equal(out.state,'recovery_required',JSON.stringify(out));assert.equal(out.error,'NATIVE_FAILED');
 }
});

test('a delete that stops half way says what was deleted and what remains',async()=>{
 const out=await run(work([home,...order]),[...before(),deleted(closed),deleted(deep),refused,reply('identity',identity(sub))]);
 assert.equal(out.state,'recovery_required',JSON.stringify(out));assert.equal(out.error,'NATIVE_FAILED');
 assert.match(out.message,/Deleted 2 of 4: home\/\.btrfs-director\/snapshots\/manual\/s, home\/sub\/deep\./);
 assert.match(out.message,/Still there: home\/sub, home\./);
});

test('grouped snapshot delete refuses a snapshot that holds subvolumes, and a first refusal changes nothing',async()=>{
 const fsRef={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mountIdentity};
 const snap=row(270,'snap',true),other=row(271,'other',true),inner=row(272,'snap/inner');
 const rows=[snap,other,inner];
 const held=await run(review({action:'delete-snapshots',ref:fsRef,snapshot_uuids:[snap.uuid,other.uuid],explicit_foreign:true}),inventory(rows));
 assert.equal(held.code,'NESTED_SUBVOLUMES',JSON.stringify(held));assert.match(held.error.message,/snap \(holds other subvolumes/);assert.equal(held.reviews,0);
 const payload={action:'delete-snapshots',ref:fsRef,explicit_foreign:true};
 const late=await run(work([snap,other],{type:'delete-snapshots',payload}),inventory(rows));
 assert.equal(late.state,'failed',JSON.stringify(late));assert.deepEqual(late.calls,[]);
 const kernel=await run(work([snap,other],{type:'delete-snapshots',payload}),[...inventory([snap,other]),refused,reply('identity',identity(snap))]);
 assert.equal(kernel.state,'failed',JSON.stringify(kernel));assert.match(kernel.message,/Nothing was deleted/);
});

test('Stop processes of the delete dialog accepts the recursive choice',async()=>{
 const out=await run(`try{btrdHttpMutation('stop_processes',['action'=>'delete','ref'=>${php(ref(home))},'recursive'=>true,'explicit_foreign'=>true,'processes'=>[['pid'=>999,'start'=>'1']]],$ctx+['process_kill'=>static fn()=>true]);return'OK';}catch(BTRDException $e){return$e->errorCode;}`,inventory(tree));
 assert.equal(out,'OK');
});

// The read-back after the deletion: btrfs answered every call, and the listing has to agree.
const partial=rows=>[reply('identity',{identity:rootIdentity}),reply('list',{identity:rootIdentity,complete:false,subvolumes:rows,default_subvol_id:'5'})];
test('a delete that still lists what it deleted, or cannot list everything, is not taken as done',async()=>{
 const single={payload:{action:'delete',ref:ref(home),explicit_foreign:true}};
 for(const [name,after] of [['the UUID is still there',inventory([home])],['the listing is incomplete',partial([])]]){
  const out=await run(work([home],single),[...before([home]),deleted(home),...after]);
  assert.deepEqual([out.state,out.error,out.calls],['recovery_required','READBACK_UNVERIFIED',paths([home])],name+' '+JSON.stringify(out));
  const snap=row(270,'snap',true);
  const group=await run(work([snap],{type:'delete-snapshots',payload:{action:'delete-snapshots',explicit_foreign:true}}),
   [...inventory([snap]),deleted(snap),...(name==='the listing is incomplete'?partial([]):inventory([snap]))]);
  assert.deepEqual([group.state,group.error],['recovery_required','READBACK_UNVERIFIED'],name+' '+JSON.stringify(group));
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',snap='cccccccc-cccc-cccc-cccc-cccccccccccc';
const root={fsid,uuid,subvol_id:'5',ro:false,mount_id:'31',path_token:''};
const object={...root,uuid:snap,subvol_id:'256',path_token:'c25hcA',name:'snap',ro:true};
const ref={fsid,uuid:snap,subvol_id:'256',path_token:'c25hcA',mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'}};
const reply=(operation,data)=>({schema:1,operation,ok:true,data});
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'archive'};

const fixture=(extra=[])=>({settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'files'}},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[reply('identity',{identity:root}),reply('list',{complete:true,subvolumes:[object]}),...extra]});
test('snapshot browse sorts and paginates exact raw tokens without following symlinks',async()=>{
 const entries=[{path_token:'enp6',type:'file',size:3,mtime:10,name:'zzz'},{path_token:'LW5hbWUK',type:'file',size:7,mtime:11,name:'-name\n'},{path_token:'bGluaw',type:'symlink',size:1,mtime:8,name:'link'}];
 const out=await call('btrdExplore',[{$ctx:true},ref,{sort:'size',direction:'desc',limit:1,offset:0}],fixture([reply('browse',{entries,complete:true})]));
 assert.equal(out.total,3);assert.equal(out.entries[0].path_token,'LW5hbWUK');assert.equal(out.entries[0].name,'-name\n');
});
test('browser rejects traversal before any native dispatch',async()=>{
 await assert.rejects(call('btrdExplore',[{$ctx:true},ref,{path_token:'Li4vZXRj'}]),{code:'PATH_OUTSIDE_ROOT'});
});
test('nested navigation returns its immediate parent and canonical display path',async()=>{
 const out=await call('btrdExplore',[{$ctx:true},ref,{path_token:Buffer.from('folder/deep').toString('base64url')}],fixture([reply('browse',{complete:true,entries:[]})]));assert.equal(out.parent_token,Buffer.from('folder').toString('base64url'));assert.equal(out.display_path,'/folder/deep');
});
test('live subvolume browse is refused by snapshot file manager',async()=>{
 const f=fixture();f.process_results[1].data.subvolumes[0]={...object,ro:false};
 await assert.rejects(call('btrdExplore',[{$ctx:true},ref,{}],f),{code:'SNAPSHOT_READONLY_REQUIRED'});
});
test('verified archive downloads once and releases source only after archive readback',async()=>{
 const out=await scenario("$selection=['ref'=>json_decode('"+JSON.stringify(ref)+"',true),'path_tokens'=>['ZmlsZS50eHQ']];$archive=btrdArchive($ctx,$selection);$download=btrdDownload($ctx,$archive['evidence']['token']);$code=null;try{btrdDownload($ctx,$archive['evidence']['token']);}catch(BTRDException $e){$code=$e->errorCode;}return ['archive'=>$archive['code'],'download'=>$download,'replay'=>$code,'refs'=>btrdReferences($ctx,$selection['ref'])];",fixture([reply('browse',{complete:true,entries:[{path_token:'ZmlsZS50eHQ',type:'file',size:14,mtime:1,ino:'2',boundary:false}]}),reply('readfile',{base64:Buffer.from('original bytes').toString('base64'),bytes:14,offset:0,total_size:14,eof:true,ino:'2',mtime:1,mtime_ns:'1:000000000',ctime_ns:'1:000000000'})]));
 assert.equal(out.archive,'ARCHIVE_VERIFIED');assert.equal(out.replay,'DOWNLOAD_REPLAY');assert.equal(out.download.content_type,'application/zip');assert.equal(out.refs.blocked,false);
 const zip=Buffer.from(out.download.base64,'base64');assert.ok(zip.includes(Buffer.from('original bytes')));assert.ok(!zip.includes(Buffer.from('outside')));
});
test('folder archive planning walks only snapshot directories and records nested boundaries',async()=>{
 const entries=[{path_token:'Zm9sZGVy',type:'directory',size:0,mtime:0,ino:'1',subvol_id:'256',boundary:false}];
 const children=[{path_token:'Zm9sZGVyL2E',type:'file',size:9,mtime:0,ino:'2',subvol_id:'256',boundary:false},{path_token:'Zm9sZGVyL25lc3RlZA',type:'directory',size:0,mtime:0,ino:'3',subvol_id:'257',boundary:true}];
 const out=await call('btrdArchivePlan',[{$ctx:true},{ref,path_tokens:['Zm9sZGVy']}],fixture([reply('browse',{complete:true,entries}),reply('browse',{complete:true,entries:children})]));
 assert.equal(out.files.length,1);assert.equal(out.files[0].path_token,'Zm9sZGVyL2E');assert.equal(out.exclusions[0].code,'NESTED_SUBVOLUME');
});
test('archive streams files larger than one native chunk and downloads without whole-file buffering',async()=>{
 const f=fixture([reply('browse',{complete:true,entries:[{path_token:'bGFyZ2U',type:'file',size:9*1048576,mtime:1,ino:'2',subvol_id:'256',boundary:false}]})]);
 const out=await scenario("$original=$ctx['process'];$GLOBALS['reads']=0;$ctx['process']=static function($argv,$input,$limits)use($original){$r=json_decode($input,true);if($r['operation']!=='readfile')return $original($argv,$input,$limits);++$GLOBALS['reads'];$offset=$r['payload']['offset']??0;$length=min($r['payload']['length']??1048576,9*1048576-$offset);return ['schema'=>1,'ok'=>true,'operation'=>'readfile','data'=>['base64'=>base64_encode(str_repeat('x',$length)),'bytes'=>$length,'offset'=>$offset,'total_size'=>9*1048576,'eof'=>$offset+$length===9*1048576,'ino'=>'2','mtime'=>1,'mtime_ns'=>'1:000000000','ctime_ns'=>'1:000000000']];};$archive=btrdArchive($ctx,['ref'=>json_decode('"+JSON.stringify(ref)+"',true),'path_tokens'=>['bGFyZ2U']]);$GLOBALS['emitted']=0;$result=btrdDownloadStream($ctx,$archive['evidence']['token'],static function($chunk,$metadata){$GLOBALS['emitted']+=strlen($chunk);});return ['reads'=>$GLOBALS['reads'],'bytes'=>$result['bytes'],'emitted'=>$GLOBALS['emitted']];",f);
 assert.ok(out.reads>=9);assert.ok(out.bytes>9*1048576);assert.equal(out.bytes,out.emitted);
});
test('archive artifact token cannot be reissued to another session',async()=>{
 const out=await scenario("btrdStateWrite($ctx,'artifact_records','artifact1',['schema'=>1,'session_hash'=>hash('sha256','other'),'sha256'=>str_repeat('a',64),'bytes'=>1]);try{btrdArchiveDownloadCreate($ctx,'artifact1');}catch(BTRDException $e){return $e->errorCode;}return 'ACCEPTED';",fixture());
 assert.equal(out,'DOWNLOAD_INVALID');
});

test('archive rejects a same-second inode change between chunks',async()=>{
 const chunk=(offset,byte,eof,ctime)=>reply('readfile',{base64:Buffer.from(byte).toString('base64'),bytes:1,offset,total_size:2,eof,ino:'2',mtime:1,mtime_ns:'1:000000000',ctime_ns:ctime});
 const f=fixture([reply('browse',{complete:true,entries:[{path_token:'ZmlsZQ',type:'file',size:2,mtime:1,ino:'2',boundary:false}]}),chunk(0,'a',false,'1:000000000'),chunk(1,'b',true,'1:000000001')]);
 await assert.rejects(call('btrdArchive',[{$ctx:true},{ref,path_tokens:['ZmlsZQ']}],f),{code:'IDENTITY_CHANGED'});
});
test('cancelled archive releases its source reference and unblocks deletion',async()=>{
 const out=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);$owned=['pid'=>123,'pgid'=>123,'boot_id'=>'a','start_time'=>'10','job_id'=>'j1'];btrdStateWrite($ctx,'references','ref1',['schema'=>1,'ref'=>$ref,'kind'=>'archive','state'=>'running','job_id'=>'j1']);btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'archive','state'=>'running','scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'process'=>$owned]);$ctx['process_probe']=static fn()=>$owned;$ctx['cancel_process']=static fn()=>['ok'=>true];$job=btrdCancel($ctx,'j1');return ['state'=>$job['state'],'row'=>btrdStateRead($ctx,'references','ref1')['state'],'blocked'=>btrdReferences($ctx,$ref)['blocked']];`,{settings:{auth}});
 assert.deepEqual(out,{state:'cancelled',row:'released',blocked:false});
});
test('interrupted archive reference is skipped and released once its job is terminal',async()=>{
 const out=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);btrdStateWrite($ctx,'references','ref1',['schema'=>1,'ref'=>$ref,'kind'=>'archive','state'=>'running','job_id'=>'j1']);btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'archive','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);$r=btrdReconcileJobs($ctx);return ['state'=>btrdStateRead($ctx,'jobs','j1')['state'],'row'=>btrdStateRead($ctx,'references','ref1')['state'],'blocked'=>btrdReferences($ctx,$ref)['blocked']];`);
 assert.deepEqual(out,{state:'recovery_required',row:'released',blocked:false});
 const skipped=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);btrdStateWrite($ctx,'references','ref1',['schema'=>1,'ref'=>$ref,'kind'=>'archive','state'=>'running','job_id'=>'gone']);return btrdReferences($ctx,$ref)['blocked'];`);
 assert.equal(skipped,false);
});

test('an explicit browse wake lifts the preview cap for the sleep-time read',async()=>{
 const f=fixture([reply('browse',{entries:[],complete:true}),reply('identity',{identity:root}),reply('list',{complete:true,subvolumes:[object]}),reply('browse',{entries:[],complete:true})]);
 const out=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);$ctx['request_scoped']=true;$btrdExplore=static function($query)use($ref,$ctx){$before=count($GLOBALS['btrd_test_calls']);btrdExplore($ctx,$ref,$query);$calls=array_slice($GLOBALS['btrd_test_calls'],$before);return array_map(static function($args){$envelope=json_decode($args[1],true);return ['operation'=>$envelope['operation'],'limit'=>$args[2]['timeout']??null,'payload_limit'=>$envelope['payload']['timeout_seconds']??null];},$calls);};return ['preview'=>$btrdExplore([]),'wake'=>$btrdExplore(['wake'=>true])];`,f);
 assert.deepEqual(out.preview.map(row=>row.limit),[10,10,10]);
 assert.deepEqual(out.wake.map(row=>row.operation),['identity','list','browse']);
 assert.deepEqual(out.wake.map(row=>row.limit),[60,60,60]);
 assert.deepEqual(out.wake.map(row=>row.payload_limit),[60,60,60]);
});
test('browse wake must be an explicit boolean',async()=>{
 for(const wake of ['yes','true',1,0,null,[],{}])
  await assert.rejects(call('btrdExplore',[{$ctx:true},ref,{wake}],fixture()),{code:'INVALID_INPUT'});
});
test('browse wake never raises a stricter configured execution limit',async()=>{
 const f=fixture([reply('browse',{entries:[],complete:true})]);
 f.settings.execution_limits={identity:5,list:7,browse:9};
 const out=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);$ctx['request_scoped']=true;$before=count($GLOBALS['btrd_test_calls']);btrdExplore($ctx,$ref,['wake'=>true]);return array_map(static function($args){$envelope=json_decode($args[1],true);return ['operation'=>$envelope['operation'],'limit'=>$args[2]['timeout']??null,'payload_limit'=>$envelope['payload']['timeout_seconds']??null];},array_slice($GLOBALS['btrd_test_calls'],$before));`,f);
 assert.deepEqual(out.map(row=>row.operation),['identity','list','browse']);
 assert.deepEqual(out.map(row=>row.limit),[5,7,9]);
 assert.deepEqual(out.map(row=>row.payload_limit),[5,7,9]);
});

test('inventory identity or list timeouts inside browse surface as PROCESS_LIMIT',async()=>{
 const timeout={exit:124,stdout:'',stderr:''};
 for(const results of [[timeout],[reply('identity',{identity:root}),timeout],[reply('identity',{identity:root}),reply('list',{complete:true,subvolumes:[object]}),timeout]]){
  const f=fixture();f.process_results=results;
  const error=await call('btrdExplore',[{$ctx:true},ref,{wake:true}],f).then(()=>({code:'ACCEPTED',message:''}),e=>e);
  assert.equal(error.code,'PROCESS_LIMIT');
  assert.match(error.message,/execution limit/i);
 }
});
test('wake shares one 60-second deadline across identity, list and browse',async()=>{
 const f=fixture();
 const out=await scenario(`$ref=json_decode('${JSON.stringify(ref)}',true);$now=0;$ctx['clock']=static function()use(&$now){return $now;};$original=$ctx['process'];$ctx['process']=static function($argv,$input,$limits)use($original,&$now){$now+=35;return $original($argv,$input,$limits);};$ctx['request_scoped']=true;try{btrdExplore($ctx,$ref,['wake'=>true]);return 'ACCEPTED';}catch(BTRDException $e){return ['code'=>$e->errorCode,'message'=>$e->getMessage(),'calls'=>array_map(static function($args){$envelope=json_decode($args[1],true);return [$envelope['operation'],$args[2]['timeout']??null];},$GLOBALS['btrd_test_calls'])];}`,f);
 assert.equal(out.code,'PROCESS_LIMIT');
 assert.match(out.message,/execution limit/i);
 assert.deepEqual(out.calls,[['identity',60],['list',25]]);
});

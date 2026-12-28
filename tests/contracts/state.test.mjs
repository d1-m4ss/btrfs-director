import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario,call} from '../php-runtime.mjs';
test('state CAS preserves prior record on stale revision and corruption',async()=>{
 const result=await scenario(`
 $first=btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'state'=>'queued']);if(!isset($first['revision']))return ['first'=>$first];
 $code=null;try{btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'state'=>'completed']);}catch(BTRDException $e){$code=$e->errorCode;}
 $read=btrdStateRead($ctx,'jobs','j1');file_put_contents('/state/jobs/j1.json','{"schema":');
 try{btrdStateRead($ctx,'jobs','j1');}catch(BTRDException $e){$corrupt=$e->errorCode;}
 return ['first'=>$first,'read'=>$read,'code'=>$code,'corrupt'=>$corrupt,'bytes'=>file_get_contents('/state/jobs/j1.json')];`);
 assert.equal(result.first.revision,1);assert.equal(result.read.state,'queued');assert.equal(result.code,'STATE_CONFLICT');assert.equal(result.corrupt,'STATE_CORRUPT');assert.equal(result.bytes,'{"schema":');
});
test('missing or replaced persistent root never recreates a store',async()=>{
 const result=await scenario(`rename('/state','/gone');try{btrdStateRead($ctx,'jobs','j1');}catch(BTRDException $e){return ['code'=>$e->errorCode,'exists'=>is_dir('/state')];}`);
 assert.deepEqual(result,{code:'STATE_UNAVAILABLE',exists:false});
 await assert.rejects(call('btrdStateWrite',[{$ctx:true},'jobs','j1',{schema:9}]),{code:'STATE_SCHEMA'});
});
test('state files and directories are private and audit strips secrets',async()=>{
 const result=await scenario(`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'state'=>'queued']);if(!is_file('/state/jobs/j1.json'))return ['file'=>null];btrdAudit($ctx,['action'=>'connect','password'=>'secret','nested'=>['private_key'=>'KEY'],'message'=>'token=leak']);return ['file'=>fileperms('/state/jobs/j1.json')&0777,'directory'=>fileperms('/state/jobs')&0777,'audit'=>btrdStateList($ctx,'audit')];`);
 assert.equal(result.file,0o600);assert.equal(result.directory,0o700);assert.ok(!JSON.stringify(result.audit).includes('secret'));assert.ok(!JSON.stringify(result.audit).includes('KEY'));assert.ok(!JSON.stringify(result.audit).includes('leak'));
});
test('mutable ancestors and unsafe existing gates fail without repairing permissions',async()=>{
 const ancestor=await scenario("chmod('/',0777);try{btrdStateWrite($ctx,'jobs','j1',['schema'=>1]);}catch(BTRDException $e){return $e->errorCode;}return 'ACCEPTED';");
 assert.equal(ancestor,'STATE_UNAVAILABLE');
 const gate=await scenario("mkdir('/state/jobs',0700);file_put_contents('/state/jobs/.gate','sentinel');chmod('/state/jobs/.gate',0644);$code='ACCEPTED';try{btrdStateWrite($ctx,'jobs','j1',['schema'=>1]);}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'mode'=>fileperms('/state/jobs/.gate')&0777,'text'=>file_get_contents('/state/jobs/.gate')];");
 assert.deepEqual(gate,{code:'STATE_UNAVAILABLE',mode:0o644,text:'sentinel'});
});
test('audit bounds retained records across sustained activity',async()=>{
 const out=await scenario("for($i=0;$i<300;$i++)btrdAudit($ctx,['action'=>'inspect','sequence'=>$i]);$records=btrdStateList($ctx,'audit');return ['records'=>count($records),'bytes'=>strlen(btrdCanonical($records))];");
 assert.ok(out.records<=1);assert.ok(out.bytes<1048576);
});
test('a record damaged by a power cut is taken from its copy at start, and one without a copy is set aside',async()=>{
 const out=await scenario(`foreach(['j1','j2','j3']as$id)btrdStateWrite($ctx,'jobs',$id,['schema'=>1,'state'=>'queued','name'=>$id]);btrdStateUpdateMany($ctx,'jobs',['j3'=>['name'=>'later']+btrdStateRead($ctx,'jobs','j3')]);
  $write=static function(string $name,string $bytes){file_put_contents('/state/jobs/'.$name,$bytes);chmod('/state/jobs/'.$name,0600);};
  $write('j1.json','');$write('j2.json','');$write('j2.copy','{"schema":1,');$write('j3.json','');$write('.write-'.str_repeat('a',32),'{');$write('never.copy','{');
  $done=btrdStateRepair($ctx);$names=array_values(array_filter(scandir('/state/jobs'),static fn($name)=>$name[0]!=='.'||str_starts_with($name,'.write')));$again=btrdStateRepair($ctx);
  return ['done'=>$done,'again'=>$again,'names'=>preg_replace('/damaged-\\d+$/','damaged',$names),'jobs'=>array_map(static fn($job)=>[$job['id'],$job['name'],$job['revision']],btrdStateList($ctx,'jobs')),'audit'=>array_column(array_column(btrdStateRead($ctx,'audit','events')['entries'],'event'),'action')];`);
 assert.deepEqual(out.done,{restored:['jobs/j1','jobs/j3'],set_aside:['jobs/j2']});assert.deepEqual(out.again,{restored:[],set_aside:[]});
 assert.deepEqual(out.jobs,[['j1','j1',1],['j3','later',2]]);assert.deepEqual(out.names,['j1.copy','j1.json','j2.copy.damaged','j2.json.damaged','j3.copy','j3.json']);
 assert.deepEqual(out.audit,['state-record-restored','state-record-restored','state-record-set-aside']);
});
test('a deleted record leaves no copy, and records in memory and the audit log are kept once',async()=>{
 const out=await scenario(`btrdStateWrite($ctx,'credentials','c1',['schema'=>1,'private_key'=>'KEY']);$copied=is_file('/state/credentials/c1.copy');btrdStateDelete($ctx,'credentials','c1',1);
  foreach(['a','b']as$id)btrdStateWrite($ctx,'jobs',$id,['schema'=>1]);btrdStateDeleteMany($ctx,'jobs',['a'=>1]);btrdStateWrite($ctx,'reviews','r1',['schema'=>1]);btrdAudit($ctx,['action'=>'x']);
  return ['copied'=>$copied,'left'=>array_map(static fn($path)=>basename(dirname($path)).'/'.basename($path),glob('/state/*/*'))];`);
 assert.deepEqual(out,{copied:true,left:['audit/events.json','jobs/b.copy','jobs/b.json','reviews/r1.json']});
});

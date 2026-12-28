import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scenario} from '../php-runtime.mjs';

const GiB=1024**3;
const setup="$ctx['capabilities']=['defrag'=>true];$ctx['defrag_space']=static fn()=>['free'=>"+500*GiB+",'total'=>"+1000*GiB+"];$ctx['defrag_nocow']=static fn()=>false;$current=['ref'=>['subvol_id'=>'256'],'object'=>['ro'=>false],'filesystem'=>['mountpoint'=>'/mnt/pool']];";
const request=(input,change='')=>scenario(setup+change+"try{return btrdDefragRequest($ctx,$current,json_decode('"+JSON.stringify(input)+"',true));}catch(BTRDException$e){return $e->errorCode;}");

test('the default free space limit follows the critical space alert and is stable',async()=>{
 const first=await request({compression:'zstd'});
 if(typeof first==='string')assert.fail(first);
 assert.deepEqual(first,await request({compression:'zstd'}));
 assert.equal(first.compression,'zstd');
 assert.ok(Number(first.reserve_bytes)>0&&Number(first.reserve_bytes)<=1000*GiB);
 assert.equal((await request({compression:'',reserve_bytes:'1024'})).reserve_bytes,'1024');
});

test('unsafe requests are refused before review',async()=>{
 assert.equal(await request({compression:'gzip'}),'INVALID_INPUT');
 assert.equal(await request({compression:'zstd',level:3}),'INVALID_INPUT');
 assert.equal(await request({compression:'zstd'},"$current['object']['ro']=true;"),'READONLY_SOURCE');
 assert.equal(await request({compression:'zstd'},"$current['ref']['subvol_id']='5';"),'TOP_LEVEL_FORBIDDEN');
 assert.equal(await request({compression:'zstd',reserve_bytes:String(500*GiB)}),'DEFRAG_NO_SPACE');
 assert.equal(await request({compression:'zstd',reserve_bytes:'0'}),'INVALID_INPUT');
 assert.equal(await request({compression:'zstd'},"$ctx['capabilities']=[];"),'CAPABILITY_UNAVAILABLE');
});

test('a long recompression does not hold the queue and is a reviewed job',async()=>{
 const [runtime,worker,application,http]=await Promise.all(['src/include/BTRDRuntime.php','src/include/BTRDWorker.php','src/include/BTRDApplication.php','src/include/BTRDHttp.php'].map((file)=>readFile(file,'utf8')));
 assert.match(runtime,/'compression','defrag','recompress'/);
 assert.match(worker,/BTRD_DETACHED_JOBS=\[[^\]]*'defrag'/);
 assert.match(application,/'defrag'=>'btrdDefrag'/);
 assert.match(http,/btrdDefragRequest\(\$ctx,\$current/);
});

test('NOCOW data is not offered for compression, only for plain defragmenting',async()=>{
 const nocow="$ctx['defrag_nocow']=static fn()=>true;",mount="$current['filesystem']['mount_flags']=['nodatacow'=>false,'nodatasum'=>true];";
 assert.equal(await request({compression:'zstd'},nocow),'DEFRAG_NOCOW');
 assert.equal(await request({compression:'zstd'},mount),'DEFRAG_NOCOW');
 assert.equal((await request({compression:''},nocow+mount)).compression,'');
});

const native="$data=['stopped'=>false,'metadata'=>false,'metadata_unknown'=>false,'exit'=>0,'messages'=>'','skipped'=>['nocow'=>0],'steps'=>1,'free_before'=>'2','free_after'=>'1'];";
const said="$data['messages']=rtrim(strtr(base64_encode('ERROR: defrag failed on a: Input/output error'),'+/','-_'),'=');";
const finished=(change)=>scenario(`$ctx['defrag_measure']=static fn()=>['files'=>1,'data_bytes'=>'10','compressed_bytes'=>'5','truncated'=>false];${native}${change}return btrdDefragResult($ctx,['uuid'=>'x'],'zstd',$data);`);

test('a metadata ioctl that does not answer has its own stop',async()=>{
 const out=await finished("$data['stopped']=true;$data['metadata_unknown']=true;");
 assert.deepEqual([out.code,out.ok,out.effect],['DEFRAG_METADATA_UNKNOWN',false,false]);
 assert.equal((await finished("$data['stopped']=true;$data['metadata']=true;")).code,'DEFRAG_METADATA_LIMIT');
});

test('a stop at a limit does not hide the files that could not be read',async()=>{
 for(const stop of ['stopped','metadata']){
  const out=await finished(`$data['stopped']=true;$data['${stop}']=true;$data['exit']=1;${said}`);
  assert.match(out.message,/Some files were not rewritten: ERROR: defrag failed on a: Input\/output error/);
  assert.equal(out.evidence.exit,1);
  assert.match(out.evidence.messages,/Input\/output error/);
 }
 const clean=await finished("$data['stopped']=true;");
 assert.equal(clean.code,'DEFRAG_SPACE_LIMIT');
 assert.match(clean.message,/A new run starts from the beginning and rewrites the parts that are not compressed with zstd yet\. Parts that hardly compress are rewritten again\./);
 assert.doesNotMatch(clean.message,/Some files were not rewritten/);
 assert.equal(clean.evidence.exit,0);
});

test('a finished run is called verified only after the files were measured again',async()=>{
 const run=(probe)=>scenario(`$ctx['defrag_measure']=${probe};return btrdDefragDone($ctx,[],['steps'=>1]);`);
 const ok=await run("static fn()=>['files'=>1,'data_bytes'=>'10','compressed_bytes'=>'10','truncated'=>false]");
 assert.deepEqual([ok.code,ok.evidence.verified,ok.evidence.measured.compressed_bytes],['DEFRAG_DONE',true,'10']);
 const blind=await run("static function(){btrdFail('NATIVE_FAILED','x');}");
 // Compression was asked for and nothing is compressed: finished, but not proven.
 const plain=(compression)=>scenario(`$ctx['defrag_measure']=static fn()=>['files'=>1,'data_bytes'=>'10','compressed_bytes'=>'0','truncated'=>false];return btrdDefragDone($ctx,[],['compression'=>'${compression}']);`);
 const nothing=await plain('zstd');
 assert.deepEqual([nothing.code,nothing.warning,nothing.evidence.verified??false],['DEFRAG_NOT_COMPRESSED','DEFRAG_NOT_COMPRESSED',false]);
 assert.equal((await plain('')).code,'DEFRAG_DONE');
 const empty=await run("static fn()=>['files'=>0,'data_bytes'=>'0','compressed_bytes'=>'0','truncated'=>true]");
 for(const out of [blind,empty])assert.deepEqual([out.ok,out.code,out.warning,out.evidence.verified??false,out.evidence.steps],[true,'DEFRAG_UNMEASURED','DEFRAG_UNMEASURED',false,1]);
});

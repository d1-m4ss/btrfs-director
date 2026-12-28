// Streaming folder downloads produce a valid ZIP without RAM artifacts or the 512 MiB budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',snap='cccccccc-cccc-cccc-cccc-cccccccccccc';
const root={fsid,uuid,subvol_id:'5',ro:false,mount_id:'31',path_token:''};
const object={...root,uuid:snap,subvol_id:'256',path_token:'c25hcA',name:'snap',ro:true};
const ref={fsid,uuid:snap,subvol_id:'256',path_token:'c25hcA',mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'}};
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'stream'};
const fixture={settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}};
const b64=s=>Buffer.from(s).toString('base64url');
const folder=b64('folder'),a=b64('folder/a.txt'),b=b64('folder/b.txt'),nested=b64('folder/nested'),c=b64('folder/empty.txt'),u=b64('folder/книга.txt');
const php=value=>JSON.stringify(value).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
const streamProcess=`
$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
$root=json_decode('${php(root)}',true);$object=json_decode('${php(object)}',true);$tokens=json_decode('${php({ '': [{path_token:folder,type:'directory',size:0,mtime:0,ino:'2',boundary:false}], [folder]: [{path_token:a,type:'file',size:5,mtime:1,ino:'2',boundary:false},{path_token:nested,type:'directory',size:0,mtime:0,ino:'3',boundary:true},{path_token:b,type:'file',size:6,mtime:1,ino:'2',boundary:false},{path_token:c,type:'file',size:0,mtime:1,ino:'2',boundary:false},{path_token:u,type:'file',size:2,mtime:1,ino:'2',boundary:false}] })}',true);
$files=json_decode('${php({[a]:'alpha',[b]:'bravo!',[c]:'',[u]:'ok'})}',true);
$ctx['process']=static function($argv,$input,$limits)use($root,$object,$tokens,$files){
 $r=json_decode($input,true,512,JSON_THROW_ON_ERROR);$op=$r['operation'];$p=$r['payload']??[];
 if($op==='identity')return ['schema'=>1,'ok'=>true,'operation'=>'identity','data'=>['identity'=>$root]];
 if($op==='list')return ['schema'=>1,'ok'=>true,'operation'=>'list','data'=>['complete'=>true,'subvolumes'=>[$object]]];
 if($op==='browse'){$tok=$p['path_token']??'';if(!isset($tokens[$tok]))throw new RuntimeException('unknown browse');return ['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>$tokens[$tok]]];}
 if($op==='readfile'){$tok=$p['path_token']??'';if(!isset($files[$tok]))throw new RuntimeException('unknown file');$content=$files[$tok];$offset=$p['offset']??0;if(($GLOBALS['broken']??null)===$tok&&$offset>=($GLOBALS['broken_from']??0))return ['schema'=>1,'ok'=>false,'operation'=>'readfile','error'=>['code'=>'NATIVE_FAILED','message'=>'read error']];if(($GLOBALS['changed']??null)===$tok&&$offset>=($GLOBALS['changed_from']??0))$content=$GLOBALS['changed_to'];$chunk=substr($content,$offset,2);$length=strlen($chunk);return ['schema'=>1,'ok'=>true,'operation'=>'readfile','data'=>['base64'=>base64_encode($chunk),'bytes'=>$length,'offset'=>$offset,'total_size'=>strlen($content),'eof'=>$offset+$length===strlen($content),'ino'=>'2','mtime'=>1,'mtime_ns'=>'1:000000000','ctime_ns'=>'1:000000000']];}
 throw new RuntimeException('unexpected '.$op);
};
$ref=json_decode('${php(ref)}',true);
`;
function crc32(buffer){
 let crc=0xffffffff;
 for(const byte of buffer){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
function parseStreamedZip(buf){
 const eocd=buf.length-22;assert.equal(buf.readUInt32LE(eocd),0x06054b50);
 const locator=eocd-20;assert.equal(buf.readUInt32LE(locator),0x07064b50);
 const zip64=Number(buf.readBigUInt64LE(locator+8));assert.equal(buf.readUInt32LE(zip64),0x06064b50);
 const count=Number(buf.readBigUInt64LE(zip64+32)),cdSize=Number(buf.readBigUInt64LE(zip64+40)),cdOffset=Number(buf.readBigUInt64LE(zip64+48));
 let pos=cdOffset;const entries=[];
 for(let i=0;i<count;i++){
  assert.equal(buf.readUInt32LE(pos),0x02014b50);
  const flags=buf.readUInt16LE(pos+8),method=buf.readUInt16LE(pos+10),crc=buf.readUInt32LE(pos+16);
  const nameLen=buf.readUInt16LE(pos+28),extraLen=buf.readUInt16LE(pos+30),commentLen=buf.readUInt16LE(pos+32);
  const name=buf.subarray(pos+46,pos+46+nameLen).toString();
  const extra=pos+46+nameLen;assert.equal(buf.readUInt16LE(extra),1);assert.equal(buf.readUInt16LE(extra+2),24);
  const size=Number(buf.readBigUInt64LE(extra+4)),compressed=Number(buf.readBigUInt64LE(extra+12)),localOffset=Number(buf.readBigUInt64LE(extra+20));
  assert.equal(compressed,size);
  assert.equal(buf.readUInt32LE(localOffset),0x04034b50);
  const lflags=buf.readUInt16LE(localOffset+6),lname=buf.readUInt16LE(localOffset+26),lextra=buf.readUInt16LE(localOffset+28);
  const dataStart=localOffset+30+lname+lextra,data=buf.subarray(dataStart,dataStart+size);
  let descriptor=null;
  if(lflags&8){
   const d=dataStart+size;assert.equal(buf.readUInt32LE(d),0x08074b50);
   descriptor={crc:buf.readUInt32LE(d+4),size:Number(buf.readBigUInt64LE(d+8)),compressed:Number(buf.readBigUInt64LE(d+16))};
  }
  entries.push({name,flags,method,crc,size,data,descriptor});
  pos+=46+nameLen+extraLen+commentLen;
 }
 assert.equal(pos,cdOffset+cdSize);
 return entries;
}

test('archive_stream creates a one-use streamed ZIP grant and rejects another session',async()=>{
 const out=await scenario(`${streamProcess}$created=btrdHttpMutation('archive_stream',['selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);$record=btrdStateRead($ctx,'downloads',$created['token']);$other=$ctx;$other['auth']['session_id']='other';$code=null;try{btrdDownloadConsume($other,$created['token']);}catch(BTRDException$e){$code=$e->errorCode;}$still=btrdStateRead($ctx,'downloads',$created['token'])['consumed'];return ['url'=>$created['url'],'token'=>$created['token'],'expires'=>$created['expires'],'files'=>$created['files'],'directories'=>$created['directories'],'excluded'=>$created['excluded'],'kind'=>$record['kind'],'session'=>$record['session_hash']===hash('sha256','stream'),'replay_session'=>$code,'still_unconsumed'=>$still===false,'artifacts'=>count(btrdStateList($ctx,'artifact_records'))];`,fixture);
 assert.match(out.token,/^[a-f0-9]{48}$/);
 assert.equal(out.url,'/plugins/btrfs.director/backend/BTRDDownload.php?token='+out.token);
 assert.equal(out.kind,'archive-stream');
 assert.equal(out.session,true);
 assert.equal(out.replay_session,'DOWNLOAD_INVALID');
 assert.equal(out.still_unconsumed,true);
 assert.equal(out.files,4);
 assert.equal(out.directories,1);
 assert.equal(out.excluded,1);
 assert.equal(out.artifacts,0);
 assert.ok(out.expires>0);
});

test('Download folder streams a valid ZIP with directories, files, chunks and nested exclusions, without RAM artifacts',async()=>{
 const out=await scenario(`${streamProcess}$created=btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);$metadata=null;$bytes='';$result=btrdDownloadStream($ctx,$created['token'],static function($chunk,$meta)use(&$bytes,&$metadata){if($metadata===null)$metadata=$meta;if($chunk!=='')$bytes.=$chunk;});$consumed=btrdStateRead($ctx,'downloads',$created['token'])['consumed'];$replay=null;try{btrdDownloadStream($ctx,$created['token'],static function(){});}catch(BTRDException$e){$replay=$e->errorCode;}return ['metadata'=>$metadata,'base64'=>base64_encode($bytes),'result'=>$result,'consumed'=>$consumed,'replay'=>$replay,'artifacts'=>count(btrdStateList($ctx,'artifact_records')),'exclusions'=>$result['exclusions']];`,fixture);
 const {total_size,...named}=out.metadata;
 assert.deepEqual(named,{filename:'folder.zip',content_type:'application/zip'});
 assert.equal(total_size,Buffer.from(out.base64,'base64').length);
 assert.equal(out.consumed,true);
 assert.equal(out.replay,'DOWNLOAD_REPLAY');
 assert.equal(out.artifacts,0);
 assert.deepEqual(out.exclusions,[{path_token:nested,code:'NESTED_SUBVOLUME'}]);
 const zip=Buffer.from(out.base64,'base64');
 assert.equal(out.result.bytes,zip.length);
 const entries=parseStreamedZip(zip);
 assert.deepEqual(entries.map(entry=>entry.name).sort(),['folder/','folder/a.txt','folder/b.txt','folder/empty.txt','folder/книга.txt'].sort());
 assert.equal(entries.find(entry=>entry.name==='folder/').size,0);
 for(const entry of entries.filter(item=>item.size>0)) assert.equal(entry.method,0);
 const byName=name=>entries.find(entry=>entry.name===name);
 const aEntry=byName('folder/a.txt'),bEntry=byName('folder/b.txt'),empty=byName('folder/empty.txt'),unicode=byName('folder/книга.txt');
 assert.equal(aEntry.data.toString(),'alpha');
 assert.equal(bEntry.data.toString(),'bravo!');
 assert.equal(empty.data.length,0);
 assert.equal(empty.descriptor.size,0);
 assert.equal(empty.crc,0);
 assert.equal(unicode.data.toString(),'ok');
 assert.ok(unicode.flags&0x800,'UTF-8 name flag');
 for(const entry of [aEntry,bEntry,empty,unicode]){
  assert.equal(entry.crc,crc32(entry.data));
  assert.equal(entry.descriptor.crc,crc32(entry.data));
  assert.equal(entry.descriptor.size,entry.size);
  assert.equal(entry.descriptor.compressed,entry.size);
 }
 assert.equal(bEntry.descriptor.size,6);
 assert.equal(out.result.files,4);
 assert.equal(out.result.directories,1);
});

test('Prepare ZIP review reports the real estimate over the limit without a signed review',async()=>{
 const out=await scenario(`${streamProcess}$ctx['archive_limits']=['max_bytes'=>1049600,'total_bytes'=>2097152,'reserve_bytes'=>0];$review=btrdHttpMutation('review',['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);return ['token'=>$review['token'],'summary'=>$review['summary'],'reviews'=>count(btrdStateList($ctx,'reviews'))];`,fixture);
 assert.equal(out.token,null);
 assert.equal(out.reviews,0);
 assert.equal(out.summary.ok,false);
 assert.equal(out.summary.over_limit,true);
 assert.equal(out.summary.code,'ARCHIVE_LIMIT');
 assert.equal(out.summary.files,4);
 assert.equal(out.summary.directories,1);
 assert.equal(out.summary.max_bytes,1049600);
 assert.ok(out.summary.estimated_bytes>1049600);
 assert.match(out.summary.message,/Download folder/);
});

test('Prepare ZIP review answers a selection beyond the bounded preview with streaming advice',async()=>{
 const out=await scenario(`${streamProcess}$rootEntries=[['path_token'=>'${folder}','type'=>'directory','size'=>0,'mtime'=>0,'ino'=>'2','boundary'=>false]];$many=[];for($i=0;$i<2001;$i++)$many[]=['path_token'=>btrdPathTokenEncode('folder/f'.$i),'type'=>'file','size'=>1,'mtime'=>1,'ino'=>'2','boundary'=>false];$ctx['process']=static function($argv,$input)use($root,$object,$rootEntries,$many){$r=json_decode($input,true,512,JSON_THROW_ON_ERROR);$op=$r['operation'];if($op==='identity')return ['schema'=>1,'ok'=>true,'operation'=>'identity','data'=>['identity'=>$root]];if($op==='list')return ['schema'=>1,'ok'=>true,'operation'=>'list','data'=>['complete'=>true,'subvolumes'=>[$object]]];if($op==='browse')return ['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>($r['payload']['path_token']??'')===''?$rootEntries:$many]];throw new RuntimeException('unexpected');};$review=btrdHttpMutation('review',['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);return ['token'=>$review['token'],'summary'=>$review['summary'],'reviews'=>count(btrdStateList($ctx,'reviews'))];`,fixture);
 assert.equal(out.token,null);
 assert.equal(out.reviews,0);
 assert.equal(out.summary.ok,false);
 assert.equal(out.summary.over_limit,true);
 assert.equal(out.summary.limited_preview,true);
 assert.equal(out.summary.code,'ARCHIVE_LIMIT');
 assert.match(out.summary.message,/bounded preview limit/);
});

test('Prepare ZIP review estimates a single file above 2 GiB and refuses it on the 512 MiB budget, not the preview bound',async()=>{
 const big=3221225472;
 const out=await scenario(`${streamProcess}$rootEntries=[['path_token'=>'${folder}','type'=>'directory','size'=>0,'mtime'=>0,'ino'=>'2','boundary'=>false]];$folderEntries=[['path_token'=>btrdPathTokenEncode('folder/big.bin'),'type'=>'file','size'=>${big},'mtime'=>1,'ino'=>'2','boundary'=>false]];$ctx['process']=static function($argv,$input)use($root,$object,$rootEntries,$folderEntries){$r=json_decode($input,true,512,JSON_THROW_ON_ERROR);$op=$r['operation'];if($op==='identity')return ['schema'=>1,'ok'=>true,'operation'=>'identity','data'=>['identity'=>$root]];if($op==='list')return ['schema'=>1,'ok'=>true,'operation'=>'list','data'=>['complete'=>true,'subvolumes'=>[$object]]];if($op==='browse')return ['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>($r['payload']['path_token']??'')===''?$rootEntries:$folderEntries]];throw new RuntimeException('unexpected');};$review=btrdHttpMutation('review',['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);return ['token'=>$review['token'],'summary'=>$review['summary']];`,fixture);
 assert.equal(out.token,null);
 assert.equal(out.summary.code,'ARCHIVE_LIMIT');
 assert.equal(out.summary.over_limit,true);
 assert.equal(out.summary.limited_preview,undefined);
 assert.equal(out.summary.files,1);
 assert.ok(out.summary.estimated_bytes>big+1048576);
 assert.ok(out.summary.estimated_bytes<big+1048576+10000);
});

test('archive_stream grant expires and refuses a symlink selection before a grant is stored',async()=>{
 const expired=await scenario(`${streamProcess}$created=btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);$GLOBALS['btrd_test_now']+=601;$code=null;try{btrdDownloadStream($ctx,$created['token'],static function(){});}catch(BTRDException$e){$code=$e->errorCode;}return [$code,count(btrdStateList($ctx,'artifact_records'))];`,fixture);
 assert.deepEqual(expired,['DOWNLOAD_EXPIRED',0]);
 const symlink=await scenario(`${streamProcess}$rootEntries=[['path_token'=>'${folder}','type'=>'directory','size'=>0,'mtime'=>0,'ino'=>'2','boundary'=>false]];$folderEntries=[['path_token'=>btrdPathTokenEncode('folder/link'),'type'=>'symlink','size'=>1,'mtime'=>1,'ino'=>'2','boundary'=>false]];$ctx['process']=static function($argv,$input)use($root,$object,$rootEntries,$folderEntries){$r=json_decode($input,true,512,JSON_THROW_ON_ERROR);$op=$r['operation'];if($op==='identity')return ['schema'=>1,'ok'=>true,'operation'=>'identity','data'=>['identity'=>$root]];if($op==='list')return ['schema'=>1,'ok'=>true,'operation'=>'list','data'=>['complete'=>true,'subvolumes'=>[$object]]];if($op==='browse')return ['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>($r['payload']['path_token']??'')===''?$rootEntries:$folderEntries]];throw new RuntimeException('unexpected');};$code=null;try{btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);}catch(BTRDException$e){$code=$e->errorCode;}return [$code,count(btrdStateList($ctx,'downloads'))];`,fixture);
 assert.deepEqual(symlink,['ARCHIVE_UNSUPPORTED_ENTRY',0]);
});

test('unknown download grant kind and storage pressure are refused before streaming',async()=>{
 const unknown=await scenario(`${streamProcess}$id=str_repeat('a',48);btrdStateCas($ctx,'downloads',$id,0,['schema'=>1,'kind'=>'weird','created'=>1,'expires'=>9999999999,'session_hash'=>hash('sha256','stream'),'consumed'=>false]);$code=null;try{btrdDownloadStream($ctx,$id,static function(){});}catch(BTRDException$e){$code=$e->errorCode;}return $code;`,fixture);
 assert.equal(unknown,'DOWNLOAD_INVALID');
 const storage=await scenario(`${streamProcess}file_put_contents('/proc/meminfo',"MemAvailable: 1 kB\\n");$review=btrdHttpMutation('review',['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);return ['token'=>$review['token'],'summary'=>$review['summary'],'reviews'=>count(btrdStateList($ctx,'reviews'))];`,fixture);
 assert.equal(storage.token,null);
 assert.equal(storage.reviews,0);
 assert.equal(storage.summary.code,'ARCHIVE_STORAGE_FULL');
 assert.equal(storage.summary.over_limit,false);
 assert.match(storage.summary.message,/memory|reserved/);
});

test('streaming folder grants refuse live subvolumes and empty path tokens',async()=>{
 const live=structuredClone(object);live.ro=false;
 const out=await scenario(`${streamProcess}$live=json_decode('${php(live)}',true);$selected=json_decode('${php(ref)}',true);$good=$ctx['process'];$ctx['process']=static function($argv,$input)use($root,$live,$good){$r=json_decode($input,true,512,JSON_THROW_ON_ERROR);if($r['operation']==='identity')return ['schema'=>1,'ok'=>true,'operation'=>'identity','data'=>['identity'=>$root]];if($r['operation']==='list')return ['schema'=>1,'ok'=>true,'operation'=>'list','data'=>['complete'=>true,'subvolumes'=>[$live]]];return $good($argv,$input);};$liveCode=null;try{btrdArchiveStreamCreate($ctx,['ref'=>$selected,'path_tokens'=>['${folder}']]);$liveCode='ACCEPTED';}catch(BTRDException$e){$liveCode=$e->errorCode;}$ctx['process']=$good;$emptyCode=null;try{btrdArchiveStreamCreate($ctx,['ref'=>$selected,'path_tokens'=>['']]);$emptyCode='ACCEPTED';}catch(BTRDException$e){$emptyCode=$e->errorCode;}return [$liveCode,$emptyCode,count(btrdStateList($ctx,'downloads'))];`,fixture);
 assert.deepEqual(out,['SNAPSHOT_READONLY_REQUIRED','INVALID_PATH_TOKEN',0]);
});

test('archive execute rechecks the staging budget before enqueueing a job',async()=>{
 const out=await scenario(`${streamProcess}$review=btrdHttpMutation('review',['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]],$ctx);$ctx['archive_limits']=['max_bytes'=>1049600,'total_bytes'=>2097152,'reserve_bytes'=>0];$code=null;try{btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'archive','payload'=>['action'=>'archive','ref'=>$ref,'selection'=>['ref'=>$ref,'path_tokens'=>['${folder}']]]],$ctx);}catch(BTRDException$e){$code=$e->errorCode;}return ['token'=>$review['token'],'code'=>$code,'jobs'=>count(btrdStateList($ctx,'jobs'))];`,fixture);
 assert.ok(out.token);
 assert.equal(out.code,'ARCHIVE_LIMIT');
 assert.equal(out.jobs,0);
});

test('archive_stream request budget allows 256 KiB',async()=>{
 assert.equal(await call('btrdRequestLimit',['archive_stream',[],200000]),null);
 await assert.rejects(call('btrdRequestLimit',['archive_stream',[],262145]),{code:'INVALID_INPUT'});
 await assert.rejects(call('btrdRequestLimit',['inventory',[],65537]),{code:'INVALID_INPUT'});
});

const INTERRUPTED='The file stream ended before all bytes were sent. Request a fresh download.';
// The answer of BTRDDownload.php with its headers, body and client state replaced by collectors.
const send=({create=`btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']])`,aborted='static fn():bool=>false'}={})=>`
ini_set('error_log','/app/php.log');$created=${create};$headers=[];$bytes='';$thrown=null;$writes=0;
try{btrdDownloadSend($ctx,$created['token'],static function(string $line)use(&$headers):void{$headers[]=$line;},static function(string $chunk)use(&$bytes,&$writes):void{$bytes.=$chunk;$writes++;},${aborted});}catch(BTRDException$e){$thrown=$e->errorCode;}
$jobs=btrdStateList($ctx,'jobs');$sent=['headers'=>$headers,'base64'=>base64_encode($bytes),'thrown'=>$thrown,'writes'=>$writes,'jobs'=>$jobs,'issues'=>array_column(btrdJobIssues($jobs,[],$jobs),'message')];
`;
const length=headers=>{const found=headers.filter(line=>line.startsWith('Content-Length: '));assert.equal(found.length,1,'one Content-Length');return Number(found[0].slice(16));};

test('a folder stream announces exactly the bytes it sends: folders, empty files, links, long and non-ASCII names',async()=>{
 const long='folder/'+'ж'.repeat(127),hollow=b64('folder/пустая папка'),link=b64('folder/link');
 const extra=[{path_token:hollow,type:'directory',size:0,mtime:0,ino:'2',boundary:false},{path_token:link,type:'symlink',size:5,mtime:1,ino:'2',link_token:b64('a.txt'),boundary:false},{path_token:b64(long),type:'file',size:3,mtime:1,ino:'2',boundary:false}];
 const out=await scenario(`${streamProcess}$extra=json_decode('${php(extra)}',true);$good=$ctx['process'];$ctx['process']=static function($argv,$input,$limits)use($good,$extra){$r=json_decode($input,true);$p=$r['payload']??[];$tok=$p['path_token']??'';
  if($r['operation']==='browse'&&$tok==='${hollow}')return ['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>[]]];
  if($r['operation']==='readfile'&&$tok==='${b64(long)}')return ['schema'=>1,'ok'=>true,'operation'=>'readfile','data'=>['base64'=>base64_encode('abc'),'bytes'=>3,'offset'=>0,'total_size'=>3,'eof'=>true,'ino'=>'2','mtime'=>1,'mtime_ns'=>'1:000000000','ctime_ns'=>'1:000000000']];
  $reply=$good($argv,$input,$limits);if($r['operation']==='browse'&&$tok==='${folder}')$reply['data']['entries']=array_merge($reply['data']['entries'],$extra);return $reply;};${send()}return $sent;`,fixture);
 const zip=Buffer.from(out.base64,'base64');
 assert.equal(out.thrown,null);
 assert.equal(length(out.headers),zip.length);
 assert.ok(out.headers.includes('Content-Type: application/zip'));
 assert.ok(out.headers.includes('X-Accel-Buffering: no'));
 assert.ok(out.headers.includes("Content-Disposition: attachment; filename=\"snapshot-download\"; filename*=UTF-8''folder.zip"));
 assert.deepEqual(parseStreamedZip(zip).map(entry=>entry.name).sort(),['folder/','folder/a.txt','folder/b.txt','folder/empty.txt','folder/link','folder/книга.txt','folder/пустая папка/',long].sort());
 assert.deepEqual(out.jobs,[]);
});

const assertFailed=(out,code)=>{
 const zip=Buffer.from(out.base64,'base64');
 assert.equal(out.thrown,null,'nothing is appended to an attachment in flight');
 assert.ok(zip.length>0&&zip.length<length(out.headers),`sent ${zip.length} of ${length(out.headers)}`);
 assert.equal(out.jobs.length,1);
 const [job]=out.jobs;
 assert.equal(job.type,'download');assert.equal(job.state,'failed');assert.equal(job.error,'DOWNLOAD_INTERRUPTED');assert.equal(job.error_message,INTERRUPTED);
 assert.equal(job.scope.objects[0].uuid,snap);
 assert.equal(job.stages.at(-1).evidence.code,code);
 assert.equal(job.stages.at(-1).evidence.sent_bytes,zip.length);
 assert.equal(job.stages.at(-1).evidence.total_bytes,length(out.headers));
 assert.equal(out.issues.length,1);assert.ok(out.issues[0].includes(INTERRUPTED.slice(0,-1)),out.issues[0]);
};

test('a read error after the first byte leaves the answer short and lists the failure in Jobs',async()=>{
 const out=await scenario(`$GLOBALS['broken']='${b}';${streamProcess}${send()}$history=btrdHistory($ctx,[]);$removed=btrdHistoryDeleteFinished($ctx,['everything'=>true]);return $sent+['history'=>$history['jobs'],'removed'=>$removed['deleted']];`,fixture);
 assertFailed(out,'NATIVE_FAILED');
 assert.equal(out.history.length,1);assert.equal(out.history[0].error_message,INTERRUPTED);assert.equal(out.removed,1);
});

test('a file that changed between the plan and its read fails the download instead of padding it',async()=>{
 for(const changed of ['br','bravo!!!!']){
  const out=await scenario(`$GLOBALS['changed']='${b}';$GLOBALS['changed_to']='${changed}';${streamProcess}${send()}return $sent;`,fixture);
  assertFailed(out,'IDENTITY_CHANGED');
  assert.equal(Buffer.from(out.base64,'base64').includes(changed==='br'?'bravo':'bravo!!!'),false);
 }
});

test('a single file that changes part way through is listed in Jobs too',async()=>{
 const out=await scenario(`$GLOBALS['changed']='${a}';$GLOBALS['changed_from']=2;$GLOBALS['changed_to']='alphabet';${streamProcess}${send({create:`btrdDownloadCreate($ctx,$ref,'${a}')`})}return $sent;`,fixture);
 assertFailed(out,'IDENTITY_CHANGED');
});

test('a closed browser stops the reading and is recorded as cancelled, without an alert',async()=>{
 const out=await scenario(`${streamProcess}$gone=false;${send({aborted:'static function()use(&$writes):bool{return $writes>=2;}'})}return $sent;`,fixture);
 assert.equal(out.thrown,null);
 assert.equal(out.writes,2);
 assert.equal(out.jobs.length,1);
 assert.equal(out.jobs[0].state,'cancelled');
 assert.equal(out.jobs[0].error_message,'The browser disconnected; the server transfer was interrupted.');
 assert.deepEqual(out.issues,[]);
});

test('a failure before the first byte sends no headers and stays an ordinary refusal',async()=>{
 const out=await scenario(`$GLOBALS['broken']='${a}';${streamProcess}${send()}return $sent;`,fixture);
 assert.equal(out.thrown,'NATIVE_FAILED');
 assert.deepEqual(out.headers,[]);
 assert.equal(out.base64,'');
 assert.deepEqual(out.jobs,[]);
});

test('an empty file still gets its headers',async()=>{
 const out=await scenario(`${streamProcess}${send({create:`btrdDownloadCreate($ctx,$ref,'${c}')`})}return $sent;`,fixture);
 assert.equal(out.thrown,null);
 assert.equal(length(out.headers),0);
 assert.ok(out.headers.includes('Content-Type: application/octet-stream'));
 assert.deepEqual(out.jobs,[]);
});

// The stream is produced for real and only counted: nothing is kept beyond the last bytes.
const counted=`$total=0;$tail='';btrdZipStreamChunks($ctx,$plan,static function(string $chunk)use(&$total,&$tail):void{$total+=strlen($chunk);$tail=substr($tail.$chunk,-98);});`;

test('the announced size holds beyond 65535 entries',async()=>{
 const out=await scenario(`${streamProcess}$directories=[];for($i=0;$i<65537;$i++)$directories[]=['path_token'=>btrdPathTokenEncode('d/'.$i),'type'=>'directory','size'=>0];$plan=['root'=>[],'directories'=>$directories,'files'=>[],'links'=>[],'exclusions'=>[]];$size=btrdZipStreamSize($plan);${counted}return ['size'=>$size,'total'=>$total,'tail'=>base64_encode($tail)];`,fixture);
 assert.equal(out.size,out.total);
 const tail=Buffer.from(out.tail,'base64');
 assert.equal(Number(tail.readBigUInt64LE(32)),65537);
 assert.equal(tail.readUInt16LE(76+10),65535);
});

test('the announced size holds across 4 GiB, for the file and for the offsets after it',{timeout:600000},async()=>{
 const big=4294967297;
 const out=await scenario(`${streamProcess}$mib=base64_encode(str_repeat("\\0",1048576));$sizes=['big'=>${big},'next'=>3];
  $ctx['process']=static function($argv,$input)use($mib,$sizes){$r=json_decode($input,true);$p=$r['payload'];$size=$sizes[base64_decode($p['path_token'])];$o=$p['offset'];$n=min(1048576,$size-$o);return ['schema'=>1,'ok'=>true,'operation'=>'readfile','data'=>['base64'=>$n===1048576?$mib:base64_encode(str_repeat("\\0",$n)),'bytes'=>$n,'offset'=>$o,'total_size'=>$size,'eof'=>$o+$n===$size,'ino'=>'2','mtime'=>1,'mtime_ns'=>'1:000000000','ctime_ns'=>'1:000000000']];};
  $files=[];foreach($sizes as $name=>$bytes)$files[]=['path_token'=>btrdPathTokenEncode($name),'type'=>'file','size'=>$bytes,'ino'=>'2'];
  $plan=['root'=>btrdObjectRoot(btrdSnapshotCurrent(['process'=>static function($argv,$input)use($root,$object){$r=json_decode($input,true);return ['schema'=>1,'ok'=>true,'operation'=>$r['operation'],'data'=>$r['operation']==='identity'?['identity'=>$root]:['complete'=>true,'subvolumes'=>[$object]]];}]+$ctx,$ref)),'directories'=>[],'files'=>$files,'links'=>[],'exclusions'=>[]];
  $size=btrdZipStreamSize($plan);${counted}return ['size'=>$size,'total'=>$total,'tail'=>base64_encode($tail)];`,fixture);
 assert.equal(out.size,out.total);
 const tail=Buffer.from(out.tail,'base64');
 assert.ok(Number(tail.readBigUInt64LE(48))>big,'central directory starts beyond 4 GiB');
 assert.equal(tail.readUInt32LE(76+16),0xffffffff);
});

// ZIP keeps safe symbolic links as links (ZFS Director policy) and refuses links that leave the snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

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
 if($op==='readfile'){$tok=$p['path_token']??'';if(!isset($files[$tok]))throw new RuntimeException('unknown file');$content=$files[$tok];$offset=$p['offset']??0;$chunk=substr($content,$offset,2);$length=strlen($chunk);return ['schema'=>1,'ok'=>true,'operation'=>'readfile','data'=>['base64'=>base64_encode($chunk),'bytes'=>$length,'offset'=>$offset,'total_size'=>strlen($content),'eof'=>$offset+$length===strlen($content),'ino'=>'2','mtime'=>1,'mtime_ns'=>'1:000000000','ctime_ns'=>'1:000000000']];}
 throw new RuntimeException('unexpected '.$op);
};
$ref=json_decode('${php(ref)}',true);
`;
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
  entries.push({name,flags,method,crc,size,data,descriptor,mode:buf.readUInt32LE(pos+38)>>>16});
  pos+=46+nameLen+extraLen+commentLen;
 }
 assert.equal(pos,cdOffset+cdSize);
 return entries;
}

const link=b64('folder/sub/link');
const plan=(target,type='symlink')=>`${streamProcess}
$tree=['${folder}'=>[['path_token'=>'${a}','type'=>'file','size'=>5,'mtime'=>1,'ino'=>'2','boundary'=>false,'mode'=>0100644],['path_token'=>btrdPathTokenEncode('folder/sub'),'type'=>'directory','size'=>0,'mtime'=>0,'ino'=>'3','boundary'=>false]],
 btrdPathTokenEncode('folder/sub')=>[['path_token'=>'${link}','type'=>'${type}','size'=>strlen(base64_decode('${Buffer.from(target).toString('base64')}')),'mtime'=>1,'ino'=>'4','boundary'=>false,'mode'=>0120777,'link_token'=>btrdPathTokenEncode(base64_decode('${Buffer.from(target).toString('base64')}'))]],
 ''=>[['path_token'=>'${folder}','type'=>'directory','size'=>0,'mtime'=>0,'ino'=>'5','boundary'=>false]]];
$inner=$ctx['process'];$ctx['process']=static function($argv,$input,$limits)use($inner,$tree){$r=json_decode($input,true,512,JSON_THROW_ON_ERROR);if($r['operation']==='browse')return['schema'=>1,'ok'=>true,'operation'=>'browse','data'=>['complete'=>true,'entries'=>$tree[$r['payload']['path_token']??'']]];return $inner($argv,$input,$limits);};
`;

test('a safe relative symbolic link is stored in the ZIP as a link, never followed',async()=>{
 const out=await scenario(`${plan('../a.txt')}$created=btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);$bytes='';btrdDownloadStream($ctx,$created['token'],static function($chunk)use(&$bytes){$bytes.=$chunk;});return ['files'=>$created['files'],'links'=>$created['links'],'base64'=>base64_encode($bytes)];`,fixture);
 assert.deepEqual([out.files,out.links],[1,1]);
 const stored=parseStreamedZip(Buffer.from(out.base64,'base64')).find(entry=>entry.name==='folder/sub/link');
 assert.equal(stored.data.toString(),'../a.txt');
 assert.equal(stored.mode&0o170000,0o120000);
 assert.equal(stored.descriptor.crc,stored.crc);
});

test('absolute, escaping and special entries refuse the whole archive before a grant is stored',async()=>{
 for(const [target,type]of[['/etc/passwd','symlink'],['../../../outside','symlink'],['deep/link/../../secret','symlink'],['x','special']]){
  const out=await scenario(`${plan(target,type)}$code=null;try{btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);}catch(BTRDException$e){$code=$e->errorCode;}return [$code,count(btrdStateList($ctx,'downloads'))];`,fixture);
  assert.deepEqual(out,['ARCHIVE_UNSUPPORTED_ENTRY',0],target+' '+type);
 }
});

test('a link that stays inside but goes up from a folder name is refused with that reason',async()=>{
 const out=await scenario(`${plan('b/../s')}$message=null;try{btrdArchiveStreamCreate($ctx,['ref'=>$ref,'path_tokens'=>['${folder}']]);}catch(BTRDException$e){$message=$e->getMessage();}return $message;`,fixture);
 assert.match(out,/has "\.\." after a folder name/);
});

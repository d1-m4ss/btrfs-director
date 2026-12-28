import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {scenario} from '../php-runtime.mjs';

const utc=await readFile('/usr/share/zoneinfo/UTC');
const vendor=await readFile('src/vendor/btrbk/btrbk','utf8');
const files={'/usr/share/zoneinfo/UTC':{base64:utc.toString('base64')}};
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'test'};
const definition={id:'missing-zone',name:'Home',kind:'replication',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'hourly',timezone:'UTC'},retention:{daily:7},targets:[]};
const fixture={files,settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'zone-test'},paths:{external_sources:[]}}};

test('missing native timezone blocks definition save without writing a definition',async()=>{
 const result=await scenario(`unlink('/usr/share/zoneinfo/UTC');$code=null;try{btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'definitions'=>btrdStateList($ctx,'definitions')];`,fixture);
 assert.equal(result.code,'TIMEZONE_UNAVAILABLE');assert.deepEqual(result.definitions,[]);
});

test('timezone disappearing after review blocks enable and run without grants or jobs; disable remains available',async()=>{
 const result=await scenario(`
 $d=btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));$reviews=[];
 foreach(['enable','run','run-full','disable']as$action)$reviews[$action]=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>$action]);
 $count=count(btrdStateList($ctx,'reviews'));unlink('/usr/share/zoneinfo/UTC');$codes=[];
 foreach(['enable','run','run-full']as$action){try{btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>$action]);$codes[]='ACCEPTED';}catch(BTRDException $e){$codes[]=$e->errorCode;}}
 $reviewCount=count(btrdStateList($ctx,'reviews'));
 foreach(['enable','run','run-full']as$action){try{btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>$action,'token'=>$reviews[$action]['token']]);$codes[]='ACCEPTED';}catch(BTRDException $e){$codes[]=$e->errorCode;}}
 $beforeDisable=btrdStateRead($ctx,'definitions',$d['id']);$disabled=null;
 try{$disableReview=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$beforeDisable['revision'],'action'=>'disable']);$disabled=btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$beforeDisable['revision'],'action'=>'disable','token'=>$disableReview['token']]);}catch(BTRDException $e){$disabled=['error'=>$e->errorCode];}
 return ['codes'=>$codes,'reviews_before'=>$count,'reviews_after'=>$reviewCount,'definition'=>$beforeDisable,'jobs'=>btrdStateList($ctx,'jobs'),'disabled'=>$disabled];
 `,fixture);
 assert.deepEqual(result.codes,Array(6).fill('TIMEZONE_UNAVAILABLE'));
 assert.equal(result.reviews_after,result.reviews_before);assert.equal(result.definition.enabled,false);assert.equal(result.definition.grant,undefined);assert.deepEqual(result.jobs,[]);assert.equal(result.disabled.enabled,false);assert.equal(result.disabled.error,undefined);
});

test('btrbk refuses unavailable timezone before the native process can have effects',async()=>{
 const result=await scenario(`
 unlink('/usr/share/zoneinfo/UTC');$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$code=null;
 $root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode('/pool/home'),'fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'256','ino'=>'256'];
 try{btrdBtrbk($ctx,'snapshot',['id'=>'raw','source'=>['alias'=>'source/0'],'targets'=>[],'native_scope'=>['roots'=>[$root]]]);}catch(BTRDException $e){$code=$e->errorCode;}
 return ['code'=>$code,'calls'=>count($GLOBALS['btrd_test_calls'])];
 `,{...fixture,files:{...files,'/helper':'fixture','/app/src/vendor/btrbk/btrbk':vendor},process_results:[{schema:1,ok:true,operation:'btrbk',data:{exit:0,output_base64:''}}]});
 assert.deepEqual(result,{code:'TIMEZONE_UNAVAILABLE',calls:0});
});

test('timezone availability accepts trusted in-tree aliases and refuses unsafe or invalid TZif paths',async()=>{
 const result=await scenario(`
 $path='/usr/share/zoneinfo/UTC';$bytes=file_get_contents($path);$results=[btrdTimezoneRequire('UTC')];
 if(!is_dir('/usr/share/zoneinfo/Etc'))mkdir('/usr/share/zoneinfo/Etc',0755);symlink('../UTC','/usr/share/zoneinfo/Etc/UTC');$results[]=btrdTimezoneAvailable('Etc/UTC');
 chmod($path,0666);$results[]=btrdTimezoneAvailable('UTC');chmod($path,0644);
 file_put_contents($path,'TZif');$results[]=btrdTimezoneAvailable('UTC');file_put_contents($path,str_repeat('x',44));$results[]=btrdTimezoneAvailable('UTC');file_put_contents($path,$bytes);
 unlink($path);file_put_contents('/tmp/foreign-zone',$bytes);symlink('/tmp/foreign-zone',$path);$results[]=btrdTimezoneAvailable('UTC');unlink($path);file_put_contents($path,$bytes);
 chmod('/usr/share/zoneinfo',0777);$results[]=btrdTimezoneAvailable('UTC');chmod('/usr/share/zoneinfo',0755);
 rename('/usr/share/zoneinfo','/usr/share/renamed-zoneinfo');symlink('/usr/share/renamed-zoneinfo','/usr/share/zoneinfo');$results[]=btrdTimezoneAvailable('UTC');
 return $results;
 `,fixture);
 assert.deepEqual(result,['UTC',true,false,false,false,false,false,false]);
});

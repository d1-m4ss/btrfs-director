import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {call,runtime,scenario} from '../php-runtime.mjs';

const vendor=await readFile('src/vendor/btrbk/btrbk','utf8');
const fixture={files:{'/helper':'fixture','/app/src/vendor/btrbk/btrbk':vendor,'/proc/self/mountinfo':'1 0 0:1 / /pool rw - btrfs /dev/fixture rw\n'}};
const setup=`
$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
$ctx['process']=static function($argv,$input,$options){
 $request=json_decode($input,true);$GLOBALS['btrd_test_calls'][]=$request;$op=$request['operation'];
 $identity=['fsid'=>'11111111-1111-1111-1111-111111111111','uuid'=>'33333333-3333-3333-3333-333333333333','subvol_id'=>'5','ino'=>'256','mount_id'=>'1','ro'=>false];
 if($op==='identity')$data=['identity'=>$identity];
 elseif($op==='list')$data=['complete'=>true,'subvolumes'=>[['uuid'=>'22222222-2222-2222-2222-222222222222','subvol_id'=>'256','ino'=>'256','path_token'=>btrdPathTokenEncode('home'),'ro'=>false]]];
 elseif($op==='mkdir-private'){$kind=$request['payload']['kind'];$id=$request['payload']['id'];$identity['ino']='789';$identity['path_token']=btrdPathTokenEncode('/pool/.btrfs-director/'.$kind.'/'.$id);$data=['identity'=>$identity,'alias'=>($kind==='snapshots'?'snapshots/':'targets/').$id];}
 elseif($op==='btrbk')$data=['exit'=>1,'output_base64'=>''];
 else throw new RuntimeException('Unexpected native operation '.$op);
 return ['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
};
$source=btrdInventory($ctx)['filesystems'][0]['subvolumes'][0]['ref'];
$definition=['id'=>'policy','revision'=>1,'enabled'=>true,'grant'=>['revision'=>1,'first_full'=>true],'source'=>$source,'targets'=>[],'retention'=>['daily'=>7],'timing'=>['frequency'=>'daily','timezone'=>'Asia/Kathmandu'],'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]]];
$job=btrdStateWrite($ctx,'jobs','job',['schema'=>1,'type'=>'replication','state'=>'running','definition_revision'=>1,'scope'=>$definition['scope'],'payload'=>[],'stages'=>[],'retained'=>[]]);
`;
const captured=`return array_values(array_filter($GLOBALS['btrd_test_calls'],static fn($r)=>$r['operation']==='btrbk'));`;

test('standalone native btrbk includes load their timezone validation dependency',async()=>{
 const php=await runtime();
 try{
  php.mkdir('/app/src/vendor');php.mkdir('/app/src/vendor/btrbk');php.writeFile('/app/src/vendor/btrbk/btrbk',vendor);php.writeFile('/helper','fixture');
  php.writeFile('/app/standalone.php',`<?php
require_once '/app/src/include/BTRDTypes.php';require_once '/app/src/include/BTRDProcess.php';require_once '/app/src/include/BTRDBtrbk.php';require_once '/app/src/include/BTRDReceive.php';
$wire=null;$ctx=['native_helper'=>'/helper','helper_sha256'=>hash_file('sha256','/helper'),'process'=>static function($argv,$input,$options)use(&$wire){$wire=json_decode($input,true);return ['schema'=>1,'ok'=>true,'operation'=>'btrbk','data'=>['exit'=>0,'output_base64'=>'']];}];
$root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode('/pool/home'),'fsid'=>'11111111-1111-1111-1111-111111111111','uuid'=>'22222222-2222-2222-2222-222222222222','subvol_id'=>'256','ino'=>'256'];
try{btrdBtrbk($ctx,'snapshot',['id'=>'standalone','source'=>['alias'=>'source/0'],'targets'=>[],'native_scope'=>['roots'=>[$root]]]);echo json_encode(['timezone'=>$wire['payload']['timezone']??null]);}catch(Throwable $e){echo json_encode(['error'=>$e->getMessage()]);}
`);
  const result=await php.run({scriptPath:'/app/standalone.php'});assert.equal(result.errors,'');assert.deepEqual(JSON.parse(result.text),{timezone:'UTC'});
 }finally{php.exit();}
});

test('policy snapshot and retention preserve the definition timezone at the real native envelope',async()=>{
 const requests=await scenario(setup+`
 try{btrdPolicySnapshot($ctx,$job,$definition);}catch(BTRDException $e){if($e->errorCode!=='SNAPSHOT_FAILED')throw$e;}
 try{btrdRetentionPlan($ctx,$definition);}catch(BTRDException $e){if($e->errorCode!=='RETENTION_PLAN_FAILED')throw$e;}
 `+captured,fixture);
 assert.deepEqual(requests.map(r=>[r.payload.mode,r.payload.timezone]),[['snapshot','Asia/Kathmandu'],['plan-retention','Asia/Kathmandu']]);
});

test('replication send takes timezone from the reviewed definition rather than a reduced snapshot descriptor',async()=>{
 const requests=await scenario(setup+`
 $snapshot=['definition'=>['id'=>'policy','source'=>['alias'=>'source/0'],'targets'=>[],'native_scope'=>['roots'=>[btrdObjectRoot(btrdCurrentRef($ctx,$source))]]],'private'=>['relative'=>'.btrfs-director/snapshots/policy'],'refs'=>[$source]];
 $result=btrdReplicationDeliver($ctx,$job,$definition,$snapshot,['id'=>'receiver','type'=>'local','ref'=>$source]);
 if(($result['code']??null)!=='TRANSFER_FAILED')throw new RuntimeException('Send did not reach native transfer');
 `+captured,fixture);
 assert.equal(requests.length,1);assert.equal(requests[0].payload.mode,'send');assert.equal(requests[0].payload.timezone,'Asia/Kathmandu');
});

test('legacy raw btrbk definitions explicitly default native timezone to UTC',async()=>{
 const requests=await scenario(setup+`
 $raw=['id'=>'legacy','source'=>['alias'=>'source/0'],'targets'=>[],'native_scope'=>['roots'=>[btrdObjectRoot(btrdCurrentRef($ctx,$source))]]];
 btrdBtrbk($ctx,'snapshot',$raw);
 `+captured,fixture);
 assert.equal(requests[0].payload.timezone,'UTC');
});

test('scheduler and btrbk reject fixed offsets, POSIX TZ strings and malformed timezone values',async()=>{
 const values=['+03:00','UTC+3','EST5EDT',':/etc/localtime','../UTC','Europe/../UTC','Bad/Zone','',null,3];
 for(const timezone of values){
  await assert.rejects(call('btrdTiming',[{frequency:'daily',timezone}]),{code:'INVALID_TIMING'});
 }
 const results=await scenario(setup+`
 $results=[];foreach(json_decode('${JSON.stringify(values)}',true)as$timezone){$raw=['id'=>'bad','source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>['timezone'=>$timezone]];try{btrdBtrbk($ctx,'snapshot',$raw);$results[]='ACCEPTED';}catch(BTRDException $e){$results[]=$e->errorCode;}}
 return ['results'=>$results,'btrbk_calls'=>count(array_filter($GLOBALS['btrd_test_calls'],static fn($r)=>$r['operation']==='btrbk'))];
 `,fixture);
 assert.deepEqual(results.results,values.map(()=>'INVALID_TIMING'));assert.equal(results.btrbk_calls,0);
 for(const timezone of ['UTC','Europe/Athens','Asia/Kathmandu','Etc/GMT+3'])assert.equal((await call('btrdTiming',[{frequency:'daily',timezone}])).timezone,timezone);
});

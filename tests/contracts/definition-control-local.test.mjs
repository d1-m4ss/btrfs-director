import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {scenario} from '../php-runtime.mjs';

// A local receiver is a whole filesystem, so the reviewed scope of the job names that filesystem as a target.
const utc=await readFile('/usr/share/zoneinfo/UTC');
const fixture={files:{'/usr/share/zoneinfo/UTC':{base64:utc.toString('base64')}},settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'control-test'},paths:{external_sources:[]}}};
const source={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'source'};
const receiver={kind:'filesystem',fsid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'5',mount_identity:'receiver'};
const definition={id:'local-job',name:'Home to pool',kind:'replication',source,scope:{objects:[source],targets:[receiver],exclusions:[]},timing:{frequency:'daily',timezone:'UTC'},retention:{daily:7},targets:[{id:'local_c',type:'local',ref:receiver}]};

test('a replication job with a local receiver can be enabled, disabled and deleted through its review',async()=>{
 const result=await scenario(`
 $d=btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));$seen=[];
 foreach(['enable','disable','delete']as$action){
  try{
   $review=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>$action]);
   $done=btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>$action,'token'=>$review['token']]);
  }catch(BTRDException $e){$seen[]=$action.': '.$e->errorCode;break;}
  if($action==='disable')foreach(['local-job'=>'1','other-job'=>'2']as$of=>$key)btrdStateWrite($ctx,'refused',$key,['schema'=>1,'definition_id'=>$of]);
  if($action==='delete'){$seen[]='delete: '.($done['deleted']?'deleted':'kept');break;}
  $seen[]=$action.': '.($done['enabled']?'enabled':'disabled').(isset($done['grant'])?' with grant':'');$d=$done;
 }
 return ['seen'=>$seen,'left'=>count(btrdStateList($ctx,'definitions')),'refused'=>array_column(btrdStateList($ctx,'refused'),'definition_id')];
 `,fixture);
 assert.deepEqual(result.seen,['enable: enabled with grant','disable: disabled','delete: deleted']);
 assert.equal(result.left,0);
 assert.deepEqual(result.refused,['other-job']);
});

test('a filesystem is still refused as the thing a definition control acts on',async()=>{
 const result=await scenario(`
 try{btrdReviewCreate($ctx,'definition-control',['scope'=>['objects'=>[json_decode('${JSON.stringify(receiver)}',true)],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>['action'=>'enable']]);return ['code'=>null];}
 catch(BTRDException $e){return ['code'=>$e->errorCode];}
 `,fixture);
 assert.equal(result.code,'FILESYSTEM_SCOPE_FORBIDDEN');
});

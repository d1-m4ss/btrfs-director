import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// A job switched off by the user while a scheduled run is queued is not a permission problem.
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'test'};
const definition={id:'p1',name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'hourly',timezone:'UTC'},retention:{daily:7},targets:[]};
const fixture={now:100000,settings:{paths:{state:'/state',external_sources:[]},auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}}};
const queued=`
$control=static function(string $action)use($ctx){$d=btrdStateRead($ctx,'definitions','p1');$review=btrdDefinitionReview($ctx,['id'=>'p1','revision'=>$d['revision'],'action'=>$action]);return btrdDefinitionControl($ctx,['id'=>'p1','revision'=>$d['revision'],'action'=>$action,'token'=>$review['token']]);};
btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));$control('enable');
$scheduler=array_replace($ctx,['auth'=>['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler']]);$job=btrdScheduleTick($scheduler,100900)['jobs'][0];
$GLOBALS['effects']=0;$ctx['handlers']['policy']=static function(){++$GLOBALS['effects'];return ['ok'=>true,'evidence'=>['verified'=>true]];};
`;
const run=change=>scenario(`${queued}${change}$done=btrdWork($ctx,$job['id']);
$group=static fn($name)=>array_column(btrdHistory($ctx,['group'=>$name])['jobs'],'id');
return ['state'=>$done['state'],'error'=>$done['error']??null,'effects'=>$GLOBALS['effects'],'attention'=>in_array($done['id'],$group('needs_attention'),true),'completed'=>in_array($done['id'],$group('completed'),true)];`,fixture);

test('a run queued before the job was turned off is cancelled, not failed',async()=>{
 const out=await run(`$control('disable');`);
 assert.deepEqual(out,{state:'cancelled',error:'TURNED_OFF',effects:0,attention:false,completed:true});
});

test('the definitions response tells the page that the last run was turned off',async()=>{
 const last=await scenario(`${queued}$control('disable');btrdWork($ctx,$job['id']);return btrdHttpRead('definitions',[],$ctx)[0]['last_job'];`,fixture);
 assert.equal(last.state,'cancelled');assert.equal(last.error,'TURNED_OFF');
});

test('a changed definition, a blocked binding and a changed grant stay errors',async()=>{
 const again={state:'failed',error:'GRANT_CHANGED',effects:0,attention:true,completed:false};
 assert.deepEqual(await run(`$control('disable');$control('enable');`),again,'turned on again with a new revision');
 assert.deepEqual(await run(`$d=btrdStateRead($ctx,'definitions','p1');$d['enabled']=false;unset($d['grant']);$d['binding_blocked']='IDENTITY_CHANGED';btrdStateCas($ctx,'definitions','p1',$d['revision'],$d);`),again,'disabled by the mount rebind, not by the user');
 // Only the queued scope differs: revision and grant are untouched, so this is the scope branch alone.
 assert.deepEqual(await run(`$j=btrdStateRead($ctx,'jobs',$job['id']);$j['scope']['objects'][0]['subvol_id']='257';btrdStateCas($ctx,'jobs',$job['id'],$j['revision'],$j);
  $d=btrdStateRead($ctx,'definitions','p1');if($d['revision']!==$j['definition_revision']||btrdGrantCheck($ctx,$d,$j['scope'])['code']!=='GRANT_SCOPE_CHANGED')throw new RuntimeException('not the scope branch');`),again,'grant scope no longer matches');
});

test('turning a job off after a blocked binding was reviewed counts as turned off',async()=>{
 const out=await scenario(`
 $control=static function(string $action)use($ctx){$d=btrdStateRead($ctx,'definitions','p1');$review=btrdDefinitionReview($ctx,['id'=>'p1','revision'=>$d['revision'],'action'=>$action]);return btrdDefinitionControl($ctx,['id'=>'p1','revision'=>$d['revision'],'action'=>$action,'token'=>$review['token']]);};
 btrdDefinitionSave($ctx,json_decode('${JSON.stringify(definition)}',true));$d=btrdStateRead($ctx,'definitions','p1');$d['binding_blocked']='IDENTITY_CHANGED';btrdStateCas($ctx,'definitions','p1',$d['revision'],$d);
 $enabled=$control('enable');return ['blocked'=>$enabled['binding_blocked']??null,'disabled'=>$control('disable')['binding_blocked']??null];`,fixture);
 assert.deepEqual(out,{blocked:null,disabled:null});
});

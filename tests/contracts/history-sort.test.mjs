import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const auth={authenticated:true,method:'GET',csrf_valid:true,session_id:'web'};
const jobs=`$object=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'257','path_token'=>'ZGF0YQ','mount_identity'=>'mount'];
 foreach(['a'=>['completed',10,50],'b'=>['failed',20,40],'c'=>['completed',30,30],'d'=>['failed',40,20],'e'=>['completed',50,10]]as$id=>[$state,$created,$updated])
  btrdStateWrite($ctx,'jobs',$id,['schema'=>1,'type'=>'snapshot','state'=>$state,'created'=>$created,'updated'=>$updated,'scope'=>['objects'=>[$object],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
 $page=static function(array $query)use($ctx){try{return array_column(btrdHistory($ctx,$query)['jobs'],'id');}catch(BTRDException$e){return$e->errorCode;}};`;

test('finished jobs are ordered before they are cut into pages',async()=>{
 const out=await scenario(`${jobs}
  $all=static fn(array $query)=>[$page($query+['limit'=>2]),$page($query+['limit'=>2,'offset'=>2]),$page($query+['limit'=>2,'offset'=>4])];
  return [$all([]),$all(['sort'=>'newest']),$all(['sort'=>'oldest']),$all(['sort'=>'attention']),$page(['sort'=>'size'])];`,{settings:{auth}});
 const newest=[['a','b'],['c','d'],['e']];
 assert.deepEqual(out,[newest,newest,[['a','b'],['c','d'],['e']],[['b','d'],['a','c'],['e']],'INVALID_INPUT']);
});

test('oldest first goes by creation, not by the last change',async()=>{
 const out=await scenario(`${jobs}
  btrdStateWrite($ctx,'jobs','f',['schema'=>1,'type'=>'snapshot','state'=>'completed','created'=>5,'updated'=>99,'scope'=>['objects'=>[$object],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
  return $page(['sort'=>'oldest','limit'=>2]);`,{settings:{auth}});
 assert.deepEqual(out,['f','a']);
});

test('the job that runs now is named with its minutes',async()=>{
 const out=await scenario(`${jobs}
  $idle=btrdHistory($ctx,[])['operation'];
  btrdStateWrite($ctx,'jobs','r',['schema'=>1,'type'=>'snapshot','state'=>'running','created'=>1,'updated'=>1,'started_at'=>($ctx['clock'])()-180,'scope'=>['objects'=>[$object],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
  return [$idle,btrdHistory($ctx,['limit'=>1])['operation']];`,{settings:{auth}});
 assert.deepEqual(out,[null,{job:'r',label:'the snapshot job',minutes:3,blocks:true}]);
});

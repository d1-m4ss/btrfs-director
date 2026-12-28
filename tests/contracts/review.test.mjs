import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';
const scope={objects:[],targets:[],exclusions:[]};
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'session-a'};
test('one-use review binds payload and cannot be replayed',async()=>{
 const out=await scenario(`$p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'revision'=>1];$r=btrdReviewCreate($ctx,'delete',$p);if(!isset($r['token']))return ['ok'=>false];$first=btrdReviewConsume($ctx,$r['token'],$p);try{btrdReviewConsume($ctx,$r['token'],$p);}catch(BTRDException $e){return ['ok'=>$first['ok'],'code'=>$e->errorCode];}`,{settings:{auth}});
 assert.deepEqual(out,{ok:true,code:'REVIEW_REPLAY'});
});
test('review expires at TTL, rejects clock rollback and revision changes',async()=>{
 for(const [change,want] of [['$GLOBALS["btrd_test_now"]+=600;','REVIEW_EXPIRED'],['$GLOBALS["btrd_test_now"]-=1;','REVIEW_EXPIRED'],['$p["revision"]=2;','REVIEW_SCOPE_CHANGED']]){
  const out=await scenario(`$p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'revision'=>1];$r=btrdReviewCreate($ctx,'delete',$p);if(!isset($r['token']))return 'MISSING';${change}try{btrdReviewConsume($ctx,$r['token'],$p);}catch(BTRDException $e){return $e->errorCode;}return 'ACCEPTED';`,{settings:{auth}});assert.equal(out,want);
 }
});
test('review requires authenticated POST and verified CSRF',async()=>{
 for(const [bad,code] of [[{...auth,method:'GET'},'METHOD_NOT_ALLOWED'],[{...auth,csrf_valid:false},'CSRF_INVALID'],[{...auth,authenticated:false},'AUTH_REQUIRED']])await assert.rejects(call('btrdReviewCreate',[{$ctx:true},'delete',{scope,revision:1}],{settings:{auth:bad}}),{code});
});
test('delegation does not cover new descendants or targets',async()=>{
 const result=await call('btrdGrantCheck',[{$ctx:true},{revision:2,grant:{revision:1,scope}},scope]);assert.equal(result.ok,false);
});
test('mutation locks forbid nested acquisition and release after operation error',async()=>{
 const out=await scenario("$s=['objects'=>[],'targets'=>[],'exclusions'=>[]];$code=null;try{btrdWithLocks($ctx,$s,static function()use($ctx,$s){return btrdWithLocks($ctx,$s,static fn()=>[]);});}catch(BTRDException $e){$code=$e->errorCode;}$again=btrdWithLocks($ctx,$s,static fn()=>['ok'=>true]);return ['code'=>$code,'again'=>$again['ok']];");
 assert.deepEqual(out,{code:'LOCK_ORDER',again:true});
});
test('filesystem review scope cannot authorize deletion or rollback',async()=>{
 const filesystem={kind:'filesystem',fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',subvol_id:'5',mount_identity:'31'};
 for(const action of ['delete','rollback','properties'])await assert.rejects(call('btrdReviewCreate',[{$ctx:true},action,{scope:{objects:[filesystem],targets:[],exclusions:[]},revision:0}],{settings:{auth}}),{code:'FILESYSTEM_SCOPE_FORBIDDEN'});
});

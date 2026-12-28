// The restore workflow of the master plan, section 9.2, walked end to end through the HTTP review,
// the queued job and the worker. Only the native helper is simulated; tests/native/fileops.php and
// restore-metadata.php prove the same operations on real Btrfs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const snap='cccccccc-cccc-cccc-cccc-cccccccccccc',data='dddddddd-dddd-dddd-dddd-dddddddddddd';
const b64=s=>Buffer.from(s).toString('base64url');
const fixture={settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'restore'}},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}};

const setup=`
btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);// the gated actions of these tests need Destructive Mode
$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');
$GLOBALS['calls']=[];$GLOBALS['restore_fails']=false;$GLOBALS['plan_hash']=str_repeat('1',64);$GLOBALS['readonly']=false;
$ctx['process']=static function($argv,$input,$limits):array{
 $r=json_decode($input,true,512,JSON_THROW_ON_ERROR);$op=$r['operation'];$GLOBALS['calls'][]=$op;$ok=static fn(array$d)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$d];
 $top=['fsid'=>'${fsid}','uuid'=>'${fsid}','subvol_id'=>'5','ro'=>false,'mount_id'=>'31','ino'=>'256','path_token'=>''];
 if($op==='identity')return $ok(['identity'=>$top]);
 if($op==='list')return $ok(['complete'=>true,'default_subvol_id'=>'5','subvolumes'=>[['uuid'=>'${snap}','subvol_id'=>'256','path_token'=>'${b64('snap')}','name'=>'snap','ro'=>true,'parent_uuid'=>'${data}']+$top,['uuid'=>'${data}','subvol_id'=>'257','path_token'=>'${b64('data')}','name'=>'data','ro'=>$GLOBALS['readonly']]+$top]]);
 if($op==='file-plan')return $ok(['plan_hash'=>$GLOBALS['plan_hash'],'mode'=>$r['payload']['mode'],'selection'=>$r['payload']['selection'],'target_token'=>$r['payload']['target_token'],'bytes'=>12,'files'=>1,'conflicts'=>[],'conflict_count'=>0,'exclusions'=>[],'metadata'=>['files'=>1],'links'=>[],'metadata_verified'=>true]);
 if($op==='file-restore')return $GLOBALS['restore_fails']?['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'NO_SPACE','message'=>'The destination filesystem is full','recovery'=>['container_token'=>'${b64('.btrd-restore-x')}','retained'=>true]]]:$ok(['verified'=>true,'manifest_sha256'=>str_repeat('2',64),'files'=>1,'bytes'=>12,'retained'=>[]]);
 throw new RuntimeException('unexpected '.$op);
};
$ctx=btrdRegisterHandlers($ctx);$inventory=btrdInventory($ctx);$refs=[];foreach($inventory['filesystems'][0]['subvolumes']as$row)$refs[$row['ref']['uuid']]=$row['ref'];
$request=['action'=>'restore','ref'=>$refs['${snap}'],'selection'=>['ref'=>$refs['${snap}'],'path_tokens'=>['${b64('file.txt')}']],'destination'=>$refs['${data}'],'mode'=>'new-only','name'=>'restored'];
$code=static function(callable$run):string{try{$run();return'OK';}catch(BTRDException$error){return$error->errorCode;}};
`;
const run=script=>scenario(setup+script,fixture);

test('steps 1-8: a restore is reviewed against a fresh plan and runs only after confirmation',async()=>{
 const out=await run(`
 $live=$request;$live['ref']=$refs['${data}'];$live['selection']['ref']=$refs['${data}'];$live['destination']=$refs['${snap}'];$liveSource=$code(fn()=>btrdHttpMutation('review',$live,$ctx));
 $empty=$request;$empty['selection']['path_tokens']=[];$nothing=$code(fn()=>btrdHttpMutation('review',$empty,$ctx));
 $GLOBALS['readonly']=true;$blocked=$code(fn()=>btrdHttpMutation('review',$request,$ctx));$GLOBALS['readonly']=false;
 $GLOBALS['calls']=[];$review=btrdHttpMutation('review',$request,$ctx);$reviewCalls=$GLOBALS['calls'];$before=count(btrdStateList($ctx,'jobs'));
 $unconfirmed=$code(fn()=>btrdHttpMutation('execute',['token'=>str_repeat('0',96),'action'=>'restore','payload'=>$request],$ctx));
 $GLOBALS['plan_hash']=str_repeat('3',64);$changed=$code(fn()=>btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'restore','payload'=>$request],$ctx));
 return [$liveSource,$nothing,$blocked,$reviewCalls,$review['summary']['bytes'],$review['summary']['conflicts'],$before,$unconfirmed,$changed,count(btrdStateList($ctx,'jobs'))];`);
 const [liveSource,nothing,blocked,reviewCalls,bytes,conflicts,before,unconfirmed,changed,after]=out;
 assert.equal(liveSource,'SNAPSHOT_READONLY_REQUIRED','step 1: the source is a read-only snapshot');
 assert.equal(nothing,'INVALID_INPUT','step 2: files are chosen');
 assert.equal(blocked,'READONLY_DESTINATION','steps 3 and 5: the destination and its permissions are checked');
 assert.ok(reviewCalls.includes('list')&&reviewCalls.includes('file-plan'),'step 4: fresh destination inventory and plan');
 assert.deepEqual([bytes,conflicts,before],[12,[],0],'steps 6 and 7: size and conflicts are reviewed, nothing is queued yet');
 assert.notEqual(unconfirmed,'OK','step 8: no execution without the reviewed confirmation');
 assert.notEqual(changed,'OK','step 8: a changed plan invalidates the confirmation');
 assert.equal(after,0);
});

test('steps 9-10: the confirmed restore is a job that completes only after read-back',async()=>{
 const out=await run(`
 $review=btrdHttpMutation('review',$request,$ctx);$queued=btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'restore','payload'=>$request],$ctx)['job'];
 $done=btrdWork($ctx,$queued['id']);
 return [$queued['state'],$done['state'],$done['progress'],array_column($done['stages'],'name'),$done['retained'],$done['payload']['restore_plan']['metadata']];`);
 assert.deepEqual(out.slice(0,3),['queued','completed',100]);
 assert.ok(out[3].indexOf('restore_intent')<out[3].indexOf('result'),'the intent is journalled before the result');
 assert.deepEqual(out[4],[],'no transaction is left to recover');
 assert.deepEqual(out[5],{files:1},'the job keeps what was promised to be preserved');
});

test('step 11: a failed restore reports the error and keeps its recovery state',async()=>{
 const out=await run(`
 $review=btrdHttpMutation('review',$request,$ctx);$queued=btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'restore','payload'=>$request],$ctx)['job'];
 $GLOBALS['restore_fails']=true;$done=btrdWork($ctx,$queued['id']);
 return [$done['state'],$done['error'],array_column($done['retained'],'reason'),$code(fn()=>btrdCancel($ctx,$done['id']))];`);
 assert.deepEqual(out,['recovery_required','NO_SPACE',['native-restore-transaction','native-recovery'],'RECOVERY_REVIEW_REQUIRED']);
});

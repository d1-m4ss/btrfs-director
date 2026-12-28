// The hooks of a whole policy run, with the real btrdBtrbk: it returns a failed btrbk, it does not throw.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

const token=p=>Buffer.from(p).toString('base64url');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',boot='dddddddd-dddd-dddd-dddd-dddddddddddd',helper='verified helper';
const source={fsid:A,uuid:'11111111-1111-4111-8111-111111111111',subvol_id:'256',path_token:token('data'),ro:false,name:'data'};
const fixture={files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n','/app/src/vendor/btrbk/btrbk':readFileSync('src/vendor/btrbk/btrbk','utf8'),'/hooks/pre.sh':'echo pre\n','/hooks/post.sh':'echo post\n','/fixture/update_cron':'#!/bin/bash\n'},
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex'),paths:{hooks:'/hooks',cron_source:'/fixture/worker.cron',cron_sources:[],cron_updater:'/fixture/update_cron'}}};
// Runs policy p1 as its worker would; $btrbkExit is what btrbk returns, $postExit what the post hook returns.
// What btrbk makes: the list shows it and its identity can be read back.
const made={fsid:A,uuid:'33333333-3333-4333-8333-333333333333',subvol_id:'301',path_token:token('.btrfs-director/snapshots/p1/btrd_p1.20261226T0100'),ro:true,parent_uuid:source.uuid,name:'made'};
const old={fsid:A,uuid:'44444444-4444-4444-8444-444444444444',subvol_id:'299',path_token:token('.btrfs-director/snapshots/p1/btrd_p1.20261225T0100'),ro:true,parent_uuid:source.uuid,name:'old'};
const run=({btrbkExit=0,postExit=0,creates=false,readback=true,foreign=false,stopped=false,stale=false})=>scenario(`
 chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);chmod('/hooks/post.sh',0600);$GLOBALS['hooks']=[];
 $ctx['process']=static function(array $argv,string $input='',array $limits=[])use(&$ctx){
  // The live crontab holds the launcher only once update_cron has run over the file.
  if($argv[0]==='/usr/bin/crontab')return['exit'=>0,'stdout'=>empty($GLOBALS['updated'])?'':btrdCronText(),'stderr'=>''];
  if($argv[0]==='/bin/bash'){$GLOBALS['updated']=true;return['exit'=>0,'stdout'=>'','stderr'=>''];}
  if($argv[0]!=='/usr/bin/timeout'&&json_decode($input,true)['operation']==='btrbk')$GLOBALS['ran']=true;
  if($argv[0]==='/usr/bin/timeout'){if(in_array('pre',$argv,true))$GLOBALS['cron_at_pre']=is_file('/fixture/worker.cron')&&!empty($GLOBALS['updated']);$GLOBALS['hooks'][]=array_slice($argv,3);
   if(in_array('post',$argv,true))$GLOBALS['at_post']=['stages'=>array_column(btrdStateRead($ctx,'jobs','j1')['stages'],'name'),'owned'=>count(btrdStateList($ctx,'ownership'))];return['exit'=>in_array('post',$argv,true)?${postExit}:0,'stdout'=>'','stderr'=>''];}
  $op=json_decode($input,true)['operation'];
  $data=match($op){
   'identity'=>str_contains($input,'${made.uuid}')?['identity'=>['fsid'=>'${A}','uuid'=>'${made.uuid}','subvol_id'=>'301','mount_id'=>'31','ino'=>'256','ro'=>true]]:['identity'=>['fsid'=>'${A}','uuid'=>'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','subvol_id'=>'5','mount_id'=>'31','ino'=>'256','ro'=>false]],
   'list'=>['complete'=>${readback}||empty($GLOBALS['ran']),'subvolumes'=>array_merge([json_decode('${JSON.stringify(source)}',true)],${foreign}?[json_decode('${JSON.stringify(old)}',true)]:[],${creates}&&!empty($GLOBALS['ran'])?[json_decode('${JSON.stringify(made)}',true)]:[])],
   'mkdir-private'=>['alias'=>'snapshots/p1','identity'=>['fsid'=>'${A}','uuid'=>'22222222-2222-4222-8222-222222222222','subvol_id'=>'300','mount_id'=>'31','ino'=>'256','path_token'=>'${token('/mnt/pool/.btrfs-director/snapshots/p1')}']],
   'btrbk'=>['exit'=>${btrbkExit},'output_base64'=>''],
   default=>[]};
  return['exit'=>0,'stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data]),'stderr'=>''];
 };
 $source=null;foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)if($row['ref']['uuid']==='${source.uuid}')$source=$row['ref'];
 $scope=['objects'=>[$source],'targets'=>[],'exclusions'=>[]];
 btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'id'=>'p1','revision'=>1,'name'=>'Apps','kind'=>'${foreign?'replication':'policy'}','source'=>$source,'scope'=>$scope,'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'cleanup'=>false,'hooks'=>['pre'=>'pre.sh','post'=>'post.sh','timeout'=>30]]);
 $job=btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>1,'scope'=>$scope,'payload'=>[],'authorization'=>['kind'=>'review'],'stages'=>[],'retained'=>[]]);
 if(${stopped})btrdRuntimeMarkStopped($ctx,true);
 if(${stale})file_put_contents('/fixture/worker.cron',btrdCronText());
 $ctx['active_job']='j1';$error=null;
 try{${foreign?"btrdPolicySnapshot($ctx,$job,btrdStateRead($ctx,'definitions','p1'));":'btrdPolicyExecute($ctx,$job);'}}catch(BTRDException$e){$error=['code'=>$e->errorCode,'message'=>$e->getMessage(),'details'=>$e->details];}
 return['error'=>$error,'hooks'=>$GLOBALS['hooks'],'at_post'=>$GLOBALS['at_post']??null,'cron_at_pre'=>$GLOBALS['cron_at_pre']??null];
`,fixture);

test('a btrbk run that failed is told to the post hook as failed, not as created',async()=>{
 const r=await run({btrbkExit:10});
 assert.equal(r.error.code,'SNAPSHOT_FAILED');assert.equal(r.hooks[1].at(-1),'failed');
});
test('a failed post hook stays named when a later step fails too',async()=>{
 // btrbk succeeds but no snapshot appears.
 const r=await run({postExit:2});
 assert.equal(r.error.code,'SNAPSHOT_NOT_CREATED');
 assert.match(r.error.message,/The post hook post\.sh failed with exit code 2/);assert.match(r.error.details.post_hook_failed,/post\.sh/);
});
// A cancel or a lost worker during post must find a snapshot that is already in the journal and has its owner.
test('a read-back that fails after btrbk succeeded does not tell the post hook that there is no snapshot',async()=>{
 const r=await run({creates:true,readback:false});
 assert.equal(r.error.code,'READBACK_UNVERIFIED');assert.equal(r.hooks[1].at(-1),'created');
});
test('the snapshot is journalled and owned before the post hook starts',async()=>{
 const r=await run({creates:true});
 assert.equal(r.error,null);assert.equal(r.hooks[1].at(-1),'created');
 assert.equal(r.at_post.owned,1);
 assert.ok(r.at_post.stages.indexOf('snapshot-created')>=0&&r.at_post.stages.indexOf('snapshot-created')<r.at_post.stages.indexOf('hook-post-intent'),r.at_post.stages.join());
});
// The intent says that btrbk is about to run: a run that ends during pre has nothing to look for.
test('the snapshot intent is written after the pre hook, right before btrbk',async()=>{
 const r=await run({creates:true});
 assert.ok(r.at_post.stages.indexOf('hook-pre')<r.at_post.stages.indexOf('snapshot-intent'),r.at_post.stages.join());
});
test('a replication whose snapshot folder holds a foreign snapshot stops before the pre hook',async()=>{
 const r=await run({creates:true,foreign:true});
 assert.equal(r.error.code,'OWNERSHIP_UNKNOWN');assert.match(r.error.message,/\/mnt\/pool\/\.btrfs-director\/snapshots\/p1\/btrd_p1\.20261225T0100/);
 assert.match(r.error.message,/delete it in Subvolumes.*not created by Director/);
 assert.deepEqual(r.hooks,[]);
});
// Without a schedule or notifications there is no minute pass: it is published before pre stops the application.
test('a run with hooks publishes the cron launcher before the pre hook starts',async()=>{
 const r=await run({creates:true});
 assert.equal(r.error,null);assert.equal(r.cron_at_pre,true);
});
test('the job record keeps the words about the failed post hook',async()=>{
 const job=await scenario(`
  $p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>[]];$r=btrdReviewCreate($ctx,'snapshot',$p);
  $job=btrdEnqueue($ctx,'snapshot',['scope'=>$p['scope'],'definition_revision'=>1,'request_id'=>'r1','payload'=>[],'review'=>$r['token']]);
  $ctx['handlers']['snapshot']=static function(){throw new BTRDException('READBACK_UNVERIFIED','Snapshot inventory is incomplete. The post hook post.sh failed with exit code 2.',['post_hook_failed'=>'post.sh']);};
  return btrdWork($ctx,$job['id']);
 `,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'s'}}});
 assert.equal(job.state,'recovery_required');assert.match(job.error_message,/post hook post\.sh failed/);
});
// An error inside a live worker after btrbk: the job keeps its own error, and the snapshot is owned or named.
const failing=journal=>scenario(`
 $p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>[]];$r=btrdReviewCreate($ctx,'snapshot',$p);
 $job=btrdEnqueue($ctx,'snapshot',['scope'=>$p['scope'],'definition_revision'=>1,'request_id'=>'r1','payload'=>[],'review'=>$r['token']]);
 $ctx['handlers']['snapshot']=static function($ctx,$job){
  $ref=['fsid'=>'${A}','uuid'=>'${source.uuid}','subvol_id'=>'256','path_token'=>'${source.path_token}','mount_identity'=>'m'];
  btrdJobCheckpoint($ctx,$job['id'],'snapshot-intent',['source'=>$ref,'directory'=>'.btrfs-director/snapshots/p1','path'=>'/mnt/pool/.btrfs-director/snapshots/p1']);
  ${journal}
  throw new BTRDException('READBACK_UNVERIFIED','Snapshot inventory is incomplete');};
 return['job'=>btrdWork($ctx,$job['id']),'owners'=>count(btrdStateList($ctx,'ownership'))];
`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'s'}}});
test('a failure after btrbk inside a live worker names the folder and the way out beside the error',async()=>{
 const r=await failing('');
 assert.equal(r.job.state,'recovery_required');assert.equal(r.job.error,'READBACK_UNVERIFIED');
 assert.match(r.job.error_message,/^Snapshot inventory is incomplete.*may have been taken.*\/mnt\/pool\/\.btrfs-director\/snapshots\/p1\b.*delete it in Subvolumes/);
});
test('a failed ownership write is completed from the journal',async()=>{
 const r=await failing(`btrdJobCheckpoint($ctx,$job['id'],'snapshot-created',['verified'=>true,'objects'=>[['uuid'=>'${made.uuid}','subvol_id'=>'301']+$ref]]);`);
 assert.equal(r.owners,1);assert.equal(r.job.error,'READBACK_UNVERIFIED');assert.doesNotMatch(r.job.error_message??'',/may have been taken/);
});
// An array stop has just removed the launcher: a hook step of a worker that still runs must not bring it back.
test('a hook step publishes no cron launcher once the runtime is stopped',async()=>{
 const r=await run({creates:true,stopped:true});
 assert.equal(r.error,null);assert.equal(r.cron_at_pre,false);
});
// A worker killed between writing worker.cron and update_cron leaves a file that the live crontab does not have.
test('a cron file that never reached the live crontab is published again',async()=>{
 const r=await run({creates:true,stale:true});
 assert.equal(r.error,null);assert.equal(r.cron_at_pre,true);
});

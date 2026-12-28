import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

// "btrfs device stats -z" behind a review. The helper is replaced; the kernel side is tests/native/device-stats.php.
const helper=createHash('sha256').update('verified').digest('hex');
const fixture={settings:{native_helper:'/helper',helper_sha256:helper,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}};
const prelude=`
$GLOBALS['errors']=['1'=>['3','0','0','1','0'],'3'=>['0','2','0','0','0']];$GLOBALS['readonly']=false;$GLOBALS['reset']=[];$GLOBALS['stuck']=[];$GLOBALS['again']=false;
$ctx['process']=static function(array $argv,string $input){
 $r=json_decode($input,true);$op=$r['operation'];$fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 $identity=['fsid'=>$fsid,'uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'5','ro'=>false,'mount_id'=>'31','path_token'=>'','ino'=>'256'];
 // Device 2 is missing: the filesystem is degraded.
 $device=static fn($id)=>['devid'=>$id,'uuid'=>str_repeat($id,8).'-cccc-cccc-cccc-cccccccccccc','path_token'=>$id==='2'?'':btrdPathTokenEncode('/dev/vd'.chr(96+(int)$id)),'missing'=>$id==='2','total_bytes'=>'4000000000','used_bytes'=>'1000000000','errors'=>$GLOBALS['errors'][$id]??['9','9','9','9','9']];
 if($op==='device-stats-reset'){$GLOBALS['reset'][]=$r['payload']['devids'];$out=[];
  foreach($r['payload']['devids']as$id){if(in_array($id,$GLOBALS['stuck'],true)){$out[]=['devid'=>$id,'before'=>null];continue;}$out[]=['devid'=>$id,'before'=>$GLOBALS['errors'][$id]];$GLOBALS['errors'][$id]=$GLOBALS['again']?['0','0','0','1','0']:['0','0','0','0','0'];}
  return['schema'=>1,'operation'=>$op,'ok'=>true,'data'=>['devices'=>$out]];}
 $data=match($op){'identity'=>['identity'=>$identity],'list'=>['identity'=>$identity,'complete'=>true,'subvolumes'=>[]],
  'diagnostics'=>['schema'=>1,'fsid'=>$fsid,'readonly'=>$GLOBALS['readonly'],'counters_reset'=>false,'complete'=>true,'spaces'=>[['flags'=>'17','total_bytes'=>'1073741824','used_bytes'=>'1']],
   'devices'=>[$device('1'),$device('2'),$device('3')],'maintenance'=>['balance'=>['known'=>true,'active'=>false],'replace'=>['known'=>true,'active'=>false]]]};
 return['schema'=>1,'operation'=>$op,'ok'=>true,'data'=>$data];};
$ctx['drain_start']=static fn()=>[];
$ctx=btrdRegisterHandlers($ctx);
$request=static fn()=>['action'=>'device-stats-reset','ref'=>btrdInventory($ctx)['filesystems'][0]['root_ref']];
$review=static fn(array $request)=>btrdHttpMutation('review',$request,$ctx);
$send=static fn(array $request,array $review)=>btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'device-stats-reset','payload'=>$request],$ctx)['job'];
$code=static function(callable $call){try{$call();return'accepted';}catch(BTRDException$e){return$e->errorCode.' '.$e->getMessage();}};
`;
const php=script=>scenario(prelude+script,fixture);
const old={write:'3',read:'0',flush:'0',corruption:'1',generation:'0'};

test('the review shows the counters of the present devices and needs no Destructive Mode; the old values are kept',async()=>{
 const out=await php(`$r=$request();$seen=$review($r);$job=btrdWork($ctx,$send($r,$seen)['id']);
  $audit=array_values(array_filter(array_column(btrdStateRead($ctx,'audit','events')['entries'],'event'),static fn($e)=>$e['action']==='device-stats-reset'));
  return['summary'=>$seen['summary'],'job'=>$job,'reset'=>$GLOBALS['reset'],'audit'=>$audit];`);
 assert.deepEqual(out.summary.devices.map(d=>[d.devid,d.path,d.stats]),[['1','/dev/vda',old],['3','/dev/vdc',{write:'0',read:'2',flush:'0',corruption:'0',generation:'0'}]]);
 assert.deepEqual(out.summary.missing,['2']);assert.equal(out.summary.mountpoint,'/mnt/pool');
 assert.equal(out.job.state,'completed');assert.equal(out.job.warning,undefined);assert.deepEqual(out.reset,[['1','3']]);
 assert.deepEqual(out.job.stages.find(s=>s.name==='counters-intent').evidence.devices.map(d=>d.stats)[0],old);
 assert.deepEqual(out.job.stages.find(s=>s.name==='result').evidence.devices.map(d=>[d.devid,d.before[0],d.after]),[['1','3',['0','0','0','0','0']],['3','0',['0','0','0','0','0']]]);
 assert.equal(out.audit.length,1);assert.equal(out.audit[0].id,out.job.id);assert.deepEqual(out.audit[0].devices[0].stats,old);
});

test('counters that changed after the review need a new one, before and after the job is queued',async()=>{
 const out=await php(`$r=$request();$seen=$review($r);$GLOBALS['errors']['1'][0]='4';$early=$code(static fn()=>$send($r,$seen));
  $seen=$review($r);$queued=$send($r,$seen);$GLOBALS['errors']['1'][0]='5';$job=btrdWork($ctx,$queued['id']);
  return['early'=>$early,'job'=>$job,'reset'=>$GLOBALS['reset']];`);
 assert.match(out.early,/^REVIEW_SCOPE_CHANGED /);
 assert.equal(out.job.state,'failed');assert.equal(out.job.error,'REVIEW_SCOPE_CHANGED');assert.deepEqual(out.reset,[]);
});

test('a device the kernel did not reset fails the job; errors that came back are a warning',async()=>{
 const out=await php(`$r=$request();$GLOBALS['stuck']=['3'];$partial=btrdWork($ctx,$send($r,$review($r))['id']);
  $GLOBALS['stuck']=[];$GLOBALS['again']=true;$again=btrdWork($ctx,$send($r,$review($r))['id']);return['stuck'=>$partial,'again'=>$again];`);
 assert.equal(out.stuck.state,'failed');assert.equal(out.stuck.error,'COUNTERS_NOT_RESET');assert.match(out.stuck.error_message,/device 3/);
 assert.equal(out.again.state,'completed');assert.equal(out.again.warning,'COUNTERS_ROSE_AGAIN');
});

test('a read-only filesystem and a subvolume are refused',async()=>{
 const out=await php(`$r=$request();$sub=$code(static fn()=>$review(['action'=>'device-stats-reset','ref'=>['kind'=>'object']]));
  $GLOBALS['readonly']=true;return['ro'=>$code(static fn()=>$review($r)),'sub'=>$sub,'reset'=>$GLOBALS['reset']];`);
 assert.match(out.ro,/^FILESYSTEM_READONLY /);assert.notEqual(out.sub,'accepted');assert.deepEqual(out.reset,[]);
});

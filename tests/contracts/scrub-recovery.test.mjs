import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// "btrfs scrub status" prints "Total to scrub", which follows the pool's used space. Review and Resolve
// each read it again, so a person could never close an interrupted scrub on a filesystem in use.
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
const identity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false};
const settings={schema:1,state_path:'/var/lib/btrfs.director/state',state_fsid:fsid,state_source_root:{alias:'source/0',path_token:Buffer.from('/mnt/pool/state').toString('base64url'),fsid,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'300',ino:'256'},helper_sha256:createHash('sha256').update('verified').digest('hex'),capabilities:{}};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const look=(total,exit=0)=>[reply('identity',{identity}),reply('list',{identity,complete:true,subvolumes:[]}),reply('scrub-status',{exit,kernel_active:false,output_base64:Buffer.from(`Total to scrub:   ${total}\nStatus: finished`).toString('base64')})];
const job={schema:1,type:'scrub-start',state:'recovery_required',scope:{objects:[ref],targets:[],exclusions:[]},stages:[],retained:[],payload:{},created:1,updated:1};
const fixture=second=>({files:{'/helper':'verified','/fixture/settings.json':JSON.stringify(settings),'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 settings:{paths:{settings:'/fixture/settings.json'},native_helper:'/helper',helper_sha256:settings.helper_sha256,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 process_results:[...look('97.78MiB'),...second]});
const review=(second)=>scenario(`
 chmod('/fixture/settings.json',0600);btrdStateCas($ctx,'jobs','j1',0,json_decode('${JSON.stringify(job)}',true));
 $r=btrdRecoveryReview($ctx,'j1');$code=null;
 try{btrdRecoveryResolve($ctx,'j1',$r['token']);}catch(BTRDException $e){$code=$e->errorCode;}
 $now=btrdStateRead($ctx,'jobs','j1');
 return ['code'=>$code,'state'=>$now['state']];`,
 fixture(second));

test('a status text that moved between Review and Resolve does not undo the review',async()=>{
 const out=await review(look('1.56MiB'));
 assert.equal(out.code,null,JSON.stringify(out));assert.equal(out.state,'cancelled');
});
test('a second Review shows what the status says now',async()=>{
 const out=await scenario(`
  chmod('/fixture/settings.json',0600);btrdStateCas($ctx,'jobs','j1',0,json_decode('${JSON.stringify(job)}',true));
  $a=btrdRecoveryReview($ctx,'j1');$b=btrdRecoveryReview($ctx,'j1');
  return [$a['summary']['discovery']['scrub']['text'],$b['summary']['discovery']['scrub']['text'],$a['summary']['job_revision']===$b['summary']['job_revision']];`,fixture(look('1.56MiB')));
 assert.match(out[0],/97\.78MiB/);assert.match(out[1],/1\.56MiB/);assert.equal(out[2],true,'the text alone does not rewrite the job');
});
test('a changed finding between Review and Resolve still refuses',async()=>{
 const out=await review(look('97.78MiB',1));
 assert.equal(out.code,'REVIEW_SCOPE_CHANGED',JSON.stringify(out));assert.equal(out.state,'recovery_required');
});

// A pool can be removed for good. Its interrupted job must still be closable: while one waits, no update installs.
const boot='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',other='ffffffff-ffff-ffff-ffff-ffffffffffff';
const gone=({now=boot,...over},listed)=>scenario(`
 $list='/fx/btrfs';foreach(json_decode('${JSON.stringify(listed)}',true)as$name)mkdir($list.'/'.$name,0755,true);$ctx['paths']['btrfs_sys']=$list;
 $ctx['process_probe']=static function(){btrdFail('PROCESS_GONE','gone');};
 btrdStateCas($ctx,'jobs','j1',0,json_decode('${JSON.stringify({...job,process:{pid:123,pgid:123,boot_id:boot,start_time:'10',job_id:'j1'},...over})}',true));
 $r=btrdRecoveryReview($ctx,'j1');$code=null;try{btrdRecoveryResolve($ctx,'j1',$r['token']);}catch(BTRDException $e){$code=$e->errorCode;}
 $now=btrdStateRead($ctx,'jobs','j1');return [$code,$now['state'],$now['error']??null];`,
 {files:{'/helper':'verified','/proc/self/mountinfo':'','/proc/sys/kernel/random/boot_id':now+'\n'},
  settings:{native_helper:'/helper',helper_sha256:settings.helper_sha256,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},process_results:[]});
test('without a list in sysfs only a kernel that has not loaded Btrfs proves that nothing is mounted',async()=>{
 const out=await scenario(`$ctx['paths']['btrfs_sys']='/fx/none';$ctx['paths']['proc']='/fx/proc';mkdir('/fx/proc',0755,true);$seen=[btrdFilesystemGone($ctx,'${fsid}')];
  foreach(["nodev\\tproc\\n\\txfs\\n","nodev\\tproc\\n\\tbtrfs\\n"]as$text){file_put_contents('/fx/proc/filesystems',$text);$seen[]=btrdFilesystemGone($ctx,'${fsid}');}return $seen;`);
 assert.deepEqual(out,[false,true,false]);
});
const deviceJob={type:'device-remove',payload:{device_plan:{devid:'2'}},stages:[{name:'device-intent',time:1}]};
for(const [name,over,listed,expected] of [
 ['a scrub on a pool that is mounted nowhere is closed',{},['features'],[null,'cancelled',null]],
 ['a scrub of an earlier boot is closed, whatever became of the pool',{now:other},[fsid],[null,'cancelled',null]],
 ['a scrub of this boot on a pool that is only unreadable waits',{},[fsid],['SCRUB_STOP_UNVERIFIED','recovery_required',null]],
 ['a balance on a pool that is mounted nowhere is closed',{type:'balance-start'},['features'],[null,'cancelled',null]],
 ['a balance goes on after a restart, so a mounted pool that cannot be read keeps it waiting',{type:'balance-start',now:other},[fsid],['BALANCE_STOP_UNVERIFIED','recovery_required',null]],
 ['a device operation on a pool that is mounted nowhere ends with an unknown result',deviceJob,['features'],[null,'failed','DEVICE_STATE_UNKNOWN']],
 ['a device operation on a pool that is only unreadable waits',deviceJob,[fsid],['DEVICE_STATE_UNKNOWN','recovery_required',null]],
])test(name,async()=>assert.deepEqual(await gone(over,listed),expected));

// The array stop asks the recorded scrubs of this boot again; a pool pulled out since has nothing left to ask.
test('the array stop passes over an interrupted scrub of a pool that is mounted nowhere',async()=>{
 const out=await scenario(`
  mkdir('/fx/btrfs/features',0755,true);$ctx['paths']['btrfs_sys']='/fx/btrfs';
  btrdStateCas($ctx,'scrubs','${fsid}',0,json_decode('${JSON.stringify({schema:1,owner_job_id:'j1',fsid,filesystem:ref})}',true));
  btrdStateCas($ctx,'jobs','j1',0,json_decode('${JSON.stringify({...job,process:{pid:123,pgid:123,boot_id:boot,start_time:'10',job_id:'j1'}})}',true));
  $code=null;$stopped=null;try{$stopped=btrdScrubStopRecoveries($ctx);}catch(BTRDException $e){$code=$e->errorCode;}
  return [$code,$stopped,btrdStateRead($ctx,'jobs','j1')['state']];`,
  {files:{'/helper':'verified','/proc/self/mountinfo':'','/proc/sys/kernel/random/boot_id':boot+'\n'},
   settings:{native_helper:'/helper',helper_sha256:settings.helper_sha256,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},process_results:[]});
 assert.deepEqual(out,[null,[],'recovery_required']);
});

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

// A second Scrub Start, or one beside a scrub of Unraid's schedule, is refused and costs the running one nothing.
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
const scope={objects:[ref],targets:[],exclusions:[]};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const refusal=(operation,code)=>({schema:1,ok:false,operation,error:{code,message:code}});
const found=[reply('identity',{identity:{fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false}}),reply('list',{complete:true,subvolumes:[]})];
const diagnostics=scrub=>reply('diagnostics',{schema:1,fsid,readonly:false,expected_devices:'1',spaces:[],devices:[{devid:'1',path_token:'L2Rldi9sb29wMA',missing:false,total_bytes:'2147483648',used_bytes:'1',errors:['0','0','0','0','0']}],maintenance:{balance:{known:true,active:false},replace:{known:true,active:false},scrub:{known:true,active:scrub}},complete:true,counters_reset:false});
const status=(active,ours)=>reply('scrub-status',{exit:0,kernel_active:active,director_process:ours,output_base64:Buffer.from('Status: running').toString('base64')});
const fixture=(...results)=>({files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 process_results:results});
const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
const job=(id,type,state='running')=>({schema:1,id,type,state,scope,stages:[],retained:[],payload:{},authorization:{kind:'review'},created:1,updated:1});
const earlier={schema:1,owner_job_id:'first',fsid,filesystem:ref,uncorrectable:true};
const operations=`array_map(static fn($call)=>json_decode($call[1],true)['operation'],$GLOBALS['btrd_test_calls'])`;
// The statistics live in RAM with one copy on the flash.
const stats=`$ctx['paths']['run']='/run/fx';mkdir('/run/fx',0700,true);
 foreach(['/state/scrub/${fsid}','/run/fx/scrub/${fsid}']as$d){mkdir($d,0700,true);chmod(dirname($d),0700);chmod($d,0700);foreach(['scrub.status.${fsid}'=>'saved','.director-job'=>'first']as$n=>$t){file_put_contents($d.'/'.$n,$t);chmod($d.'/'.$n,0600);}}`;
const run=(type,record,results)=>scenario(`${stats}
 ${record?`btrdStateCas($ctx,'scrubs','${fsid}',0,${php(record)});`:''}btrdStateCas($ctx,'jobs','second',0,${php(job('second',type))});$ctx['active_job']='second';
 $code=null;$done=null;try{$done=btrdScrub($ctx,btrdStateRead($ctx,'jobs','second'));}catch(BTRDException $e){$code=$e->errorCode;}
 $now=btrdStateReadOptional($ctx,'scrubs','${fsid}');if($now)unset($now['revision'],$now['id']);
 return ['ok'=>$done['ok']??null,'code'=>$code??$done['code'],'effect'=>$done['effect']??null,'message'=>$done['message']??'','record'=>$now,
  'flash'=>@file_get_contents('/state/scrub/${fsid}/scrub.status.${fsid}'),'operations'=>${operations}];`,fixture(...results));

for(const [name,type] of [['Start','scrub-start'],['Resume','scrub-resume']]){
 test(`${name} is refused by the plan while the kernel scrubs`,async()=>{
  const out=await scenario(`return btrdScrubPlan($ctx,'${type.slice(6)}',${php(scope)});`,fixture(...found,diagnostics(true)));
  assert.deepEqual([out.ok,out.code],[false,'MAINTENANCE_BUSY'],JSON.stringify(out));assert.match(out.evidence.reason,/scrub is already running/);
 });
 test(`the Review of ${name} is refused while a scrub runs`,async()=>{
  const out=await scenario(`try{btrdApiIntent($ctx,['action'=>'${type}','ref'=>${php(ref)}]);return 'planned';}catch(BTRDException $e){return $e->errorCode.' '.$e->getMessage();}`,fixture(...found,...found,diagnostics(true)));
  assert.match(out,/^MAINTENANCE_BUSY A scrub is already running/);
 });
 for(const [whose,seen] of [['the own',status(true,true)],['a foreign',status(true,false)],['the own, still ending,',status(false,true)]]){
  test(`${name} beside ${whose} scrub keeps its record and statistics`,async()=>{
   const out=await run(type,earlier,[...found,diagnostics(false),seen]);
   assert.deepEqual([out.ok,out.code,out.effect,out.record,out.flash],[false,'MAINTENANCE_BUSY',false,earlier,'saved'],JSON.stringify(out));
   assert.match(out.message,/scrub is already running/);assert.ok(!out.operations.includes(type));
  });
 }
 test(`${name} refused by the helper gives the record back`,async()=>{
  const out=await run(type,earlier,[...found,diagnostics(false),status(false,false),refusal(type,'MAINTENANCE_BUSY')]);
  assert.deepEqual([out.ok,out.code,out.effect,out.record,out.flash],[false,'MAINTENANCE_BUSY',false,earlier,'saved'],JSON.stringify(out));
 });
}
test('Cancel during a device replace names the replace, not a scrub started elsewhere',async()=>{
 const busy=status(true,false);busy.data.replace=true;
 const out=await scenario(`return btrdScrubPlan($ctx,'cancel',${php(scope)});`,fixture(...found,busy));
 assert.deepEqual([out.ok,out.code],[false,'SCRUB_CANCEL_UNAVAILABLE'],JSON.stringify(out));assert.match(out.evidence.reason,/device replace is running/);
});
test('a first Start refused by the helper leaves no record behind',async()=>{
 const out=await run('scrub-start',null,[...found,diagnostics(false),refusal('scrub-status','SCRUB_STATE_MISSING'),refusal('scrub-start','MAINTENANCE_BUSY')]);
 assert.deepEqual([out.ok,out.code,out.effect,out.record],[false,'MAINTENANCE_BUSY',false,null],JSON.stringify(out));
});

// A record that an interrupted Start left behind names another job than the marker in RAM; the live lock still says
// that the running scrub is the Director's, so the array stop cancels it under the owner the helper knows.
test('the array stop cancels the own scrub whose record and marker disagree',async()=>{
 const out=await scenario(`${stats}
  btrdStateCas($ctx,'scrubs','${fsid}',0,${php({...earlier,owner_job_id:'second'})});
  btrdStateCas($ctx,'jobs','first',0,${php(job('first','scrub-start','recovery_required'))});btrdStateCas($ctx,'jobs','second',0,${php(job('second','scrub-start','recovery_required'))});
  $stopped=btrdScrubStopRecoveries($ctx);
  $sent=[];foreach($GLOBALS['btrd_test_calls']as$call){$request=json_decode($call[1],true);if($request['operation']==='scrub-cancel')$sent[]=$request['payload']['owner_job_id'];}
  return ['stopped'=>$stopped,'sent'=>$sent];`,
  fixture(...found,status(true,true),reply('scrub-cancel',{exit:0,owned:true,cancelled:true,kernel_active:false}),status(false,false)));
 assert.deepEqual(out,{stopped:['second'],sent:['first']});
});

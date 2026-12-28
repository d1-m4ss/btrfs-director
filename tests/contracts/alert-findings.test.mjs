// Review of stage 1, findings 2, 3, 8 and 9: false or lost notifications.
import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const at=(date)=>Date.parse(date+'Z')/1000;
const policy=(timing,enabled)=>({id:'p1',kind:'policy',name:'Rare',enabled:true,timing:{timezone:'UTC',...timing},grant:{created_at:at(enabled)}});
const completed=(date)=>({definition_id:'p1',type:'policy',state:'completed',created:at(date),updated:at(date),finished_at:at(date)});
const codes=async(definition,jobs,now)=>(await call('btrdReplicationAlertIssues',[[definition],jobs,at(now)])).map(issue=>issue.code);

test('a monthly policy for day 31 is not missed before its first slot has passed',async()=>{
 const monthly=policy({frequency:'monthly',day:31},'2026-02-01T00:00:00');
 assert.deepEqual(await codes(monthly,[],'2026-03-20T00:00:00'),[]);
 assert.deepEqual(await codes(monthly,[],'2026-05-15T00:00:00'),['POLICY_MISSED']);
 // The month without a day 31 is no missed run for one that has run.
 assert.deepEqual(await codes(monthly,[completed('2026-01-31T00:00:00')],'2026-03-20T00:00:00'),[]);
 assert.deepEqual(await codes(monthly,[completed('2026-01-31T00:00:00')],'2026-05-15T00:00:00'),['POLICY_MISSED']);
});
test('a yearly policy for 29 February waits for a leap year',async()=>{
 const yearly=policy({frequency:'yearly',month:2,day:29},'2026-01-01T00:00:00');
 assert.deepEqual(await codes(yearly,[],'2028-01-01T00:00:00'),[]);
 assert.deepEqual(await codes(yearly,[],'2029-07-01T00:00:00'),['POLICY_MISSED']);
 assert.deepEqual(await codes(yearly,[completed('2024-02-29T00:00:00')],'2027-06-01T00:00:00'),[]);
});

test('a failed job of a deleted definition is no issue; an interrupted one and a stopped application still are',async()=>{
 const job=(id,definition,state,error)=>({id,definition_id:definition,type:'policy',state,error,error_message:'kept',created:1,stages:[]});
 const out=await call('btrdJobIssues',[[job('a','gone','failed','BTRBK_FAILED'),job('b','gone','recovery_required','WORKER_GONE'),job('c','gone','failed','HOOK_APP_STOPPED'),job('d',null,'failed','NATIVE_FAILED')],[],[]]);
 assert.deepEqual(out.map(issue=>issue.job_id),['b','c','d']);
});

const settings={settings:{paths:{state:'/state'}}};
const notify=`
 ini_set('error_log','/error.log');$sent=[];$ctx['process']=static function(array $argv)use(&$sent){$sent[]=$argv[array_search('-m',$argv)+1];return['exit'=>0];};
 $overview=static fn(string $text)=>['filesystems'=>[['fsid'=>'a','mountpoint'=>'/mnt/pool']],'issues'=>[['key'=>'a:x','message'=>$text,'severity'=>'warning']]];
`;
test('a notification stamped by a clock that was ahead does not silence the next ones, a small step back still does',async()=>{
 const out=await scenario(`${notify}
  btrdMonitorNotifications($ctx,$overview('one'));
  $GLOBALS['btrd_test_now']-=100;btrdMonitorNotifications($ctx,$overview('two'));$small=count($sent);
  $GLOBALS['btrd_test_now']-=86400*30;btrdMonitorNotifications($ctx,$overview('two'));
  return [$small,$sent];`,settings);
 assert.deepEqual(out,[1,['one','two']]);
});

test('a path that is not UTF-8 does not stop the pass',async()=>{
 const out=await scenario(`${notify}
  $first=btrdMonitorNotifications($ctx,$overview("/mnt/pool: \\xff broken"));
  $GLOBALS['btrd_test_now']+=1000;$second=btrdMonitorNotifications($ctx,$overview("/mnt/pool: \\xff broken"));
  return ['first'=>$first['sent'],'second'=>$second['sent'],'sent'=>$sent];`,settings);
 assert.deepEqual(out,{first:['a'],second:[],sent:['/mnt/pool: \uFFFD broken']});
});

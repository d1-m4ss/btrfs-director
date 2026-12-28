import assert from 'node:assert/strict';
import {test} from 'node:test';
import {call,scenario} from '../php-runtime.mjs';
const base={id:'policy1',revision:1,enabled:true,created_at:0,timing:{frequency:'daily',hour:3,minute:0,timezone:'Europe/Athens'}};
test('daily schedule makes one actual-time catch-up and rejects precreation or clock rollback',async()=>{
 const now=Date.parse('2026-10-22T09:00:00Z')/1000;
 const r=await call('btrdScheduleDue',[base,now]);
 assert.equal(r.slots.length,1);assert.equal(r.slots[0].key,'Europe/Athens:2026-10-22:daily');assert.equal(r.slots[0].execute_at,now);
 assert.deepEqual((await call('btrdScheduleDue',[{...base,created_at:now+1},now])).slots,[]);
 assert.deepEqual((await call('btrdScheduleDue',[{...base,last_run:now+100},now])).slots,[]);
});
test('calendar dates are skipped rather than normalized and repeated DST slot has stable key',async()=>{
 const monthly={...base,timing:{frequency:'monthly',day:31,hour:3,minute:0,timezone:'UTC'}};
 assert.deepEqual((await call('btrdScheduleDue',[monthly,Date.parse('2026-04-30T10:00Z')/1000])).slots,[]);
 const hourly={...base,timing:{frequency:'hourly',minute:0,timezone:'Europe/Athens'}};
 const early=await call('btrdScheduleDue',[hourly,Date.parse('2026-10-25T00:15Z')/1000]);
 const later=await call('btrdScheduleDue',[hourly,Date.parse('2026-10-25T01:15Z')/1000]);
 assert.equal(early.slots[0].key,later.slots[0].key);
 assert.deepEqual((await call('btrdScheduleDue',[{...hourly,seen_slots:[early.slots[0].key]},Date.parse('2026-10-25T01:15Z')/1000])).slots,[]);
});
test('bad frequency/interval/timezone are rejected rather than interpreted as cron',async()=>{
 for(const timing of [{frequency:'exec',command:'touch /x'},{frequency:'frequent',interval:0,timezone:'UTC'},{frequency:'daily',timezone:'Bad/Zone'}]) {
   await assert.rejects(call('btrdScheduleDue',[{...base,timing},Date.now()/1000|0]));
 }
});

test('spring DST gap produces one actual-time catch-up and its stable daily slot is never repeated',async()=>{
 const now=Date.parse('2026-03-29T01:15:00Z')/1000;
 const due=await call('btrdScheduleDue',[base,now]);assert.equal(due.slots.length,1);assert.equal(due.slots[0].key,'Europe/Athens:2026-03-29:daily');assert.equal(due.slots[0].scheduled_at,Date.parse('2026-03-29T01:00:00Z')/1000);assert.equal(due.slots[0].execute_at,now);
 assert.deepEqual((await call('btrdScheduleDue',[{...base,seen_slots:[due.slots[0].key]},now+3600])).slots,[]);
});

// Why a scheduled run did not start: kept in memory, shown on the definition and reported when it lasts.
const token=path=>Buffer.from(path).toString('base64url');
const blocked=`
 ini_set('error_log','/error.log');$ref=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'256','path_token'=>'${token('data')}','mount_identity'=>['mount_id'=>'1','root_token'=>'${token('/mnt/pool')}']];
 $scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];$now=($ctx['clock'])();
 $ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler'];
 $define=static function(array $extra=[])use($ctx,$ref,$scope,$now){btrdStateCas($ctx,'definitions','p1',0,$extra+['schema'=>1,'kind'=>'policy','name'=>'Daily data','enabled'=>true,'source'=>$ref,'scope'=>$scope,'targets'=>[],'retention'=>['daily'=>7],'timing'=>['frequency'=>'hourly','timezone'=>'UTC'],'created_at'=>$now-10,'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>$now-10]]);};
 $tick=static function(int $later=0)use(&$ctx){$GLOBALS['btrd_test_now']+=$later;return btrdScheduleTick($ctx,$GLOBALS['btrd_test_now']);};
 $reason=static fn()=>btrdScheduledDefinitions($ctx)[0]['schedule_reason'];
 $sent=[];$ctx['process']=static function($argv)use(&$sent){$sent[]=$argv[array_search('-m',$argv)+1];return['exit'=>0];};
 $pass=static function()use($ctx){btrdMonitorNotifications($ctx,btrdOverview($ctx));};
 $codes=static fn()=>array_column(btrdOverview($ctx)['issues'],'code');
`;
const absent={files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}}};

test('a blocked run names its reason on the definition and is reported once when it outlasts the limit',async()=>{
 const out=await scenario(`${blocked}$define();
  $tick(3600);$first=[$reason(),$codes()];$pass();
  $tick(3600);$pass();$still=$codes();
  $tick(3600);$pass();$pass();
  $row=btrdStateRead($ctx,'definitions','p1');$row['enabled']=false;btrdStateCas($ctx,'definitions','p1',1,$row);$tick(60);
  return [$first,$still,$sent,$reason(),$codes()];`,absent);
 assert.deepEqual(out,[['FILESYSTEM_ABSENT',[]],['FILESYSTEM_ABSENT'],['Snapshot policy "Daily data": scheduled runs do not start (limit: 2 hours). The filesystem is not mounted.'],'DISABLED',[]]);
});

test('a filesystem that is not mounted while the array is not started is no problem',async()=>{
 const out=await scenario(`${blocked}$define(['missed_alert'=>false]);
  $tick(3600);$before=$reason();
  file_put_contents('/var.ini','fsState="Starting"');$ctx['paths']['var_ini']='/var.ini';$tick(36000);
  return [$before,$reason(),$codes()];`,absent);
 assert.deepEqual(out,['FILESYSTEM_ABSENT',null,[]]);
});

test('a permission that no longer matches is named, and cleared once the run starts',async()=>{
 const out=await scenario(`${blocked}$define(['grant'=>['revision'=>7,'scope'=>$scope,'created_at'=>$now-10]]);
  unset($ref['mount_identity']['root_token']);
  $row=btrdStateRead($ctx,'definitions','p1');$row['source']=$ref;$row['scope']['objects']=[$ref];btrdStateCas($ctx,'definitions','p1',1,$row);
  $tick(3600);$first=$reason();
  $row=btrdStateRead($ctx,'definitions','p1');$row['grant']=['revision'=>3,'scope'=>$row['scope'],'created_at'=>$now];btrdStateCas($ctx,'definitions','p1',2,$row);
  $jobs=count($tick(60)['jobs']);
  return [$first,$jobs,$reason()];`,absent);
 assert.deepEqual(out,['GRANT_REVISION_CHANGED',1,null]);
});

test('a run that cannot be saved is one overview issue and one notification, and the other work goes on',async()=>{
 const out=await scenario(`${blocked}mkdir('/run-test',0700);
  unset($ref['mount_identity']['root_token']);$scope['objects']=[$ref];
  foreach(['p1','p2']as$id)btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'kind'=>'policy','name'=>$id,'enabled'=>true,'source'=>$ref,'scope'=>$scope,'targets'=>[],'retention'=>['daily'=>7],'timing'=>['frequency'=>'hourly','timezone'=>'UTC'],'created_at'=>$now-10,'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>$now-10]]);
  mkdir('/run-test/jobs/.gate',0700,true);mkdir('/run-test/monitor/.gate',0700,true);
  $first=$tick(3600);$pass();$tick(60);$pass();
  $during=[array_column($first['blocked'],'code'),$codes(),count($sent),$sent[0]??null];
  rmdir('/run-test/jobs/.gate');$after=$tick(60);
  return [$during,count($after['jobs']),$codes()];`,
  {files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state',run:'/run-test'}}});
 assert.deepEqual(out,[[['STATE_UNAVAILABLE','STATE_UNAVAILABLE'],['STATE_NOT_WRITABLE'],1,'Scheduled runs are not starting: BTRFS Director cannot save its state on the boot device (/boot). It may be full or read-only.'],2,[]]);
});

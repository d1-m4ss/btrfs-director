import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const token=(p)=>Buffer.from(p).toString('base64url');
const source={path_token:token('data/home')};
const rootToken=(p)=>Buffer.from(p).toString('base64url');
const def=(extra={})=>({id:'r1',kind:'replication',name:'Nightly offsite',source,enabled:true,targets:[{type:'local',ref:{fsid:'a',path_token:token('backup/home')}}],timing:{frequency:'daily',timezone:'UTC'},...extra});
const completed=(finished,state='completed',extra={})=>({id:'j1',type:'replication',definition_id:'r1',state,finished_at:finished,updated:finished,...extra});

test('missed-run limit follows the schedule gap plus 25% and rounds up to whole hours',async()=>{
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'hourly',timezone:'UTC'}})]),7200);
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'daily',timezone:'UTC'}})]),108000);
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'weekly',timezone:'UTC'}})]),756000);
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'monthly',timezone:'UTC'}})]),31*86400*1.25/3600*3600);
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'frequent',interval:15,timezone:'UTC'}})]),3600);
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({timing:{frequency:'frequent',interval:50,timezone:'UTC'}})]),7200);
 // Snapshot policies have the same limit: their missed slots are reported too.
 assert.equal(await call('btrdReplicationMissedLimitSeconds',[def({kind:'policy'})]),108000);
});

test('missed issues use the last verified finish, suppress young active work and respect missed_alert',async()=>{
 const now=1792627200;
 const d=def();
 const one=(definitions,jobs)=>call('btrdReplicationAlertIssues',[definitions,jobs,now]);
 const old=(await one([d],[completed(now-31*3600)]))[0];assert.equal(old.code,'REPLICATION_MISSED');assert.match(old.message,/Nightly offsite/);assert.match(old.message,/limit: 30 hours/);
 assert.deepEqual((await one([d],[completed(now-29*3600)])),[]);
 assert.deepEqual((await one([def({missed_alert:false})],[completed(now-31*3600)])),[]);
 const active=await one([d],[completed(now-100*3600),{...completed(now-60,'running'),id:'j2',created:now-60,updated:now-60}]);
 assert.deepEqual(active,[]);
 const stuck=await one([d],[{...completed(now-31*3600,'running'),id:'j2',created:now-31*3600,updated:now-31*3600}]);
 assert.equal(stuck[0].code,'REPLICATION_UNVERIFIED');assert.match(stuck[0].message,/still running longer than expected/);
 const failed=await one([d],[{...completed(now-3600,'failed'),error:'RECEIVER_PARENT_UNVERIFIED'}]);assert.equal(failed[0].code,'REPLICATION_UNVERIFIED');assert.match(failed[0].message,/Receiver parent unverified/);
 const generic=def({name:'Replication job',targets:[{type:'local',ref:{fsid:'a',path_token:token('backup/home')}}]});
 assert.match((await one([generic],[completed(now-31*3600)]))[0].message,/Replication "data\/home → backup\/home"/);
});

test('monitor notifications debounce same severity, send severity changes immediately, recover silently and keep history',async()=>{
 const overview=(issue)=>({filesystems:[{fsid:'a',mountpoint:'/mnt/pool'}],issues:issue?[issue]:[]});
 const warn=(message)=>({key:'a:space:1',code:'SPACE_PRESSURE',message,severity:'warning'});
 const phpJson=(value)=>"json_decode('"+JSON.stringify(value).replaceAll("'","\\'")+"',true)";
 const out=await scenario(`
  $overview=${phpJson(overview(warn('/mnt/pool: warning one')))};
  $second=btrdMonitorNotifications($ctx,$overview);
  $GLOBALS['btrd_test_now']+=60;
  $changed=${phpJson(overview(warn('/mnt/pool: warning two')))};
  $third=btrdMonitorNotifications($ctx,$changed);
  $GLOBALS['btrd_test_now']+=245;
  $fourth=btrdMonitorNotifications($ctx,$changed);
  $GLOBALS['btrd_test_now']+=10;
  $severe=${phpJson(overview({key:'a:space:1',code:'SPACE_PRESSURE',message:'/mnt/pool: error now',severity:'error'}))};
  $fifth=btrdMonitorNotifications($ctx,$severe);
  $GLOBALS['btrd_test_now']+=10;
  $recovered=btrdMonitorNotifications($ctx,${phpJson(overview(null))});
  $state=btrdStateRead($ctx,'monitor','state');
  return ['calls'=>count($GLOBALS['btrd_test_calls']),'second'=>$second,'third'=>$third,'fourth'=>$fourth,'fifth'=>$fifth,'recovered'=>$recovered,'history'=>$state['history'],'fingerprints'=>$state['fingerprints']];`,
  {settings:{paths:{state:'/state'}},process_results:[{exit:0},{exit:0},{exit:0}]});
 assert.equal(out.second.sent[0],'a');assert.deepEqual(out.third.skipped,['a']);assert.ok(out.fourth.sent.includes('a'));assert.ok(out.fifth.sent.includes('a'));assert.deepEqual(out.recovered.sent,[]);
 assert.equal(out.calls,3);
 assert.equal(out.history.length,4);assert.equal(out.history.at(-1).severity,'ok');assert.match(out.history[0].reasons[0],/warning one/);assert.match(out.history[2].reasons[0],/error now/);
 assert.equal(Object.keys(out.fingerprints).length,0);
});

test('monitor pass does nothing while notifications are disabled',async()=>{
 const out=await scenario(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);$r=btrdMonitorPass($ctx);return ['r'=>$r,'calls'=>count($GLOBALS['btrd_test_calls']??[])];`,{files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}}});
 assert.deepEqual(out,{r:{enabled:false,sent:[]},calls:0});
});

test('corrupt monitor state is normalized after the lock and overlapping passes are serialized',async()=>{
 const out=await scenario(`btrdStateCas($ctx,'monitor','state',0,['schema'=>1,'fingerprints'=>'broken','notifications'=>[],'history'=>[null,'bad',['time'=>1,'group'=>'jobs','severity'=>'warning']]]);btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>true,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30]);$r=btrdMonitorPass($ctx);$h=btrdMaintenanceHistory($ctx);return ['r'=>$r,'state'=>btrdStateRead($ctx,'monitor','state'),'history'=>$h];`,{files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}},process_results:[]});
 assert.equal(out.r.enabled,true);assert.deepEqual(out.state.fingerprints,[]);
 assert.deepEqual(out.state.history,[{time:1,group:'jobs',severity:'warning'}],'corrupt history entries are removed and persisted');
 assert.deepEqual(out.history.entries,[{time:1,group:'jobs',severity:'warning'}]);assert.equal(out.history.warning,undefined);
});

test('enabling notifications publishes the owned cron launcher and disabling removes it without definitions',async()=>{
 const own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n';const foreign='5 1 * * * /usr/bin/foreign\n';
 const fixture=(results)=>({files:{'/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign},settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'settings'},paths:{state:'/state',cron_source:'/fixture/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:results});
 const on=await scenario(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);$saved=btrdJobPreferencesSave($ctx,['notifications_enabled'=>true]);return ['enabled'=>$saved['notifications_enabled'],'source'=>is_file('/fixture/worker.cron')?file_get_contents('/fixture/worker.cron'):null,'cron'=>$GLOBALS['btrd_test_crontab']??null];`,fixture([{exit:0,stdout:foreign},{exit:0,stdout:''},{exit:0,stdout:foreign+own}]));
 assert.equal(on.enabled,true);assert.equal(on.source,own);
 const off=await scenario(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>true,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30]);$saved=btrdJobPreferencesSave($ctx,['notifications_enabled'=>false]);return ['enabled'=>$saved['notifications_enabled'],'exists'=>is_file('/fixture/worker.cron')];`,{...fixture([{exit:0,stdout:foreign+own},{exit:0,stdout:''},{exit:0,stdout:foreign}]),files:{'/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign,'/fixture/worker.cron':own}});
 assert.equal(off.enabled,false);assert.equal(off.exists,false);
});

test('replication definitions carry missed_alert through validation and form conversion without changing legacy records',async()=>{
 const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:token('data'),mount_identity:{mount_id:'1'}};
 const base={name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'daily',timezone:'UTC'},retention:{daily:7},targets:[],cleanup:false,kind:'replication'};
 const validated=await call('btrdDefinitionValidate',[base]);
 assert.equal(Object.hasOwn(validated,'missed_alert'),false,'legacy definition without the option stays unchanged');
 const off=await call('btrdDefinitionValidate',[{...base,missed_alert:false}]);
 assert.equal(off.missed_alert,false);
 await assert.rejects(call('btrdDefinitionValidate',[{...base,missed_alert:'off'}]),{code:'INVALID_INPUT'});
});


test('monitor runs before queue draining so an owned drain never blocks alerts',async()=>{
 const out=await scenario(`
  $now=$ctx['clock']();$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler'];
  btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>true,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30]);
  $job=['schema'=>1,'id'=>'j1','type'=>'snapshot','state'=>'failed','error'=>'FAILED','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[],'created'=>$now,'updated'=>$now];
  btrdStateCas($ctx,'jobs','j1',0,$job);
  btrdStateCas($ctx,'jobs','j2',0,['schema'=>1,'id'=>'j2','type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[],'created'=>$now,'updated'=>$now]);
  $drainedAt=null;$tick=btrdProtectionTick($ctx,static function()use(&$drainedAt){$drainedAt=count($GLOBALS['btrd_test_calls']);});
  $state=btrdStateReadOptional($ctx,'monitor','state');
  return ['tick'=>$tick,'drainedAt'=>$drainedAt,'calls'=>count($GLOBALS['btrd_test_calls']),'state'=>$state];`,
  {files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}},process_results:[{exit:0,stdout:''}]});
 assert.ok(out.tick!==null);assert.equal(out.calls,1);
 assert.ok(out.drainedAt>0,'the notification was sent before the drain callback started');
 assert.ok(out.state&&out.state.fingerprints&&Object.keys(out.state.fingerprints).length===1);
});

test('default replication alert names resolve local filesystem root destinations from their root token',async()=>{
 const named=await call('btrdReplicationAlertName',[{
  name:'Replication job',kind:'replication',source:{path_token:token('data/home')},
  targets:[{type:'local',ref:{kind:'filesystem',fsid:'a',subvol_id:'5',mount_identity:{root_token:rootToken('/mnt/backup')}}}],
 }]);
 assert.equal(named,'data/home → /mnt/backup');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'settings'};
const prefix='ticked';
const token=(p)=>Buffer.from(p).toString('base64url');
const source={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:token('data/games'),mount_identity:'m'};

test('snapshot naming preferences change the generated name and preview/validation rejects unsafe patterns',async()=>{
 const out=await scenario(`$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'settings'];$defaults=btrdSnapshotNamingCheck('','Y-m-d-His',1792627200);
  $good=btrdSnapshotNamingCheck('backup-','Ymd-His',1792627200);
  $saved=btrdJobPreferencesSave($ctx,['snap_prefix'=>'backup-','snap_pattern'=>'Ymd-His']);
  $name=btrdSnapshotAutoName($ctx,json_decode('${JSON.stringify({path_token:token('data/games'),subvol_id:'256'})}',true));
  $bad=[];foreach([['snap_prefix'=>'a/b'],['snap_prefix'=>str_repeat('a',129)],['snap_pattern'=>''],['snap_pattern'=>'Y/m/d'],['snap_prefix'=>'a\\b'],['snap_prefix'=>str_repeat('p',100),'snap_pattern'=>str_repeat('-',100)]]as$input){try{$ctx2=$ctx;$ctx2['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'settings'];btrdJobPreferencesSave($ctx2,$input);$bad[]=null;}catch(BTRDException$e){$bad[]=$e->errorCode;}}
  return ['defaults'=>$defaults,'good'=>$good,'saved'=>['snap_prefix'=>$saved['snap_prefix'],'snap_pattern'=>$saved['snap_pattern']],'name'=>$name,'bad'=>$bad];`,{settings:{auth:web}});
 assert.equal(out.defaults.valid,true);assert.match(out.defaults.snapshot_preview,/subvolume-2026-10-22-000000-<id>-xxxx/);
 assert.equal(out.good.valid,true);assert.match(out.good.snapshot_preview,/subvolume-backup-20261022-000000-<id>-xxxx/);
 assert.deepEqual(out.saved,{snap_prefix:'backup-',snap_pattern:'Ymd-His'});
 assert.match(out.name,/^data-games-backup-20261022-000000-256-[a-f0-9]{4}$/);
 assert.deepEqual(out.bad,['INVALID_INPUT','INVALID_INPUT','INVALID_INPUT','INVALID_INPUT','INVALID_INPUT','INVALID_INPUT']);
});

test('alert preferences validate thresholds and snapshot age warning respects the configured days',async()=>{
 const out=await scenario(`$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'settings'];
  $defaults=btrdAlertPreferences($ctx);$saved=btrdJobPreferencesSave($ctx,['notifications_enabled'=>false,'space_warning_percent'=>70,'space_critical_percent'=>95,'snap_max_days_alert'=>0]);
  $bad=[];foreach([['space_warning_percent'=>80,'space_critical_percent'=>80],['space_warning_percent'=>0],['space_critical_percent'=>101],['snap_max_days_alert'=>-1],['notifications_enabled'=>'yes']]as$input){try{btrdJobPreferencesSave($ctx,$input);$bad[]=null;}catch(BTRDException$e){$bad[]=$e->errorCode;}}
  return ['defaults'=>$defaults,'saved'=>$saved,'bad'=>$bad];`,{settings:{auth:web}});
 assert.deepEqual(out.defaults,{notifications_enabled:true,space_warning_percent:80,space_critical_percent:90,snap_max_days_alert:30});
 assert.deepEqual({w:out.saved.space_warning_percent,c:out.saved.space_critical_percent,d:out.saved.snap_max_days_alert},{w:70,c:95,d:0});
 assert.deepEqual(out.bad,['INVALID_INPUT','INVALID_INPUT','INVALID_INPUT','INVALID_INPUT','INVALID_INPUT']);
});

test('diagnostic space thresholds use configured warning and critical values while preserving pressure boolean at critical',async()=>{
 const data=await call('btrdDiagnosticData',[{
  schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,expected_devices:'1',complete:true,counters_reset:false,
  spaces:[{flags:'1',total_bytes:String(2**40),used_bytes:String(Math.round(0.85*2**40))}],
  devices:[{devid:'1',missing:false,total_bytes:String(2**40),used_bytes:String(2**40),errors:['0','0','0','0','0']}],
  maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},
 },{space_warning_percent:80,space_critical_percent:90}]);
 assert.equal(data.spaces[0].space_level,'warning');assert.equal(data.spaces[0].pressure,false);assert.match(data.warnings[0],/at least 80% used/);
 const critical=await call('btrdDiagnosticData',[{
  schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,expected_devices:'1',complete:true,counters_reset:false,
  spaces:[{flags:'1',total_bytes:String(2**40),used_bytes:String(Math.round(0.96*2**40))}],
  devices:[{devid:'1',missing:false,total_bytes:String(2**40),used_bytes:String(2**40),errors:['0','0','0','0','0']}],
  maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},
 },{space_warning_percent:80,space_critical_percent:90}]);
 assert.equal(critical.spaces[0].space_level,'critical');assert.equal(critical.spaces[0].pressure,true);assert.match(critical.warnings[0],/at least 90% used/);
 const warningOnly=await call('btrdDiagnosticData',[{
  schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,expected_devices:'1',complete:true,counters_reset:false,
  spaces:[{flags:'1',total_bytes:String(2**40),used_bytes:String(Math.round(0.92*2**40))}],
  devices:[{devid:'1',missing:false,total_bytes:String(2**40),used_bytes:String(2**40),errors:['0','0','0','0','0']}],
  maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},
 },{space_warning_percent:85,space_critical_percent:95}]);
 assert.equal(warningOnly.spaces[0].space_level,'warning');assert.equal(warningOnly.spaces[0].pressure,false);assert.equal(warningOnly.spaces[0].level_threshold,85);
});

test('snapshot age warning follows the configured days and ignores filesystems without old read-only snapshots',async()=>{
 const now=1792627200,old=now-31*86400,recent=now-29*86400;const fs={
  checked:true,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',mountpoint:'/mnt/pool',subvolumes:[{ro:true,otime:{sec:old,nsec:0}},{ro:false,otime:{sec:old,nsec:0}}],
 };const alerts={snap_max_days_alert:30};
 const issue=await call('btrdSnapshotAgeIssue',[alerts,fs,now]);assert.equal(issue.code,'SNAPSHOT_AGE');assert.match(issue.message,/newest snapshot is older than 30 days/);
 assert.equal(await call('btrdSnapshotAgeIssue',[alerts,{...fs,subvolumes:[{ro:true,otime:{sec:recent,nsec:0}}]},now]),null);
 assert.equal(await call('btrdSnapshotAgeIssue',[{snap_max_days_alert:0},fs,now]),null);
 assert.equal(await call('btrdSnapshotAgeIssue',[alerts,{...fs,checked_at:now-86400*40},now]),null,'an old check does not know the snapshots made since');
 assert.equal((await call('btrdSnapshotAgeIssue',[alerts,{...fs,checked_at:now},now])).code,'SNAPSHOT_AGE');
});

test('naming validation rejects September overflow and Unicode control characters',async()=>{
 const sep=1788220800;
 const check=await call('btrdSnapshotNamingCheck',['', 'F'.repeat(22), 1792627200]);
 assert.equal(check.valid,false);
 assert.equal((await call('btrdSnapshotNamingCheck',['', 'l'.repeat(22), 1792627200])).valid,false,'long weekday names are covered too');
 const ctl=await call('btrdSnapshotNamingCheck',['a\u0085b','Y-m-d', 1792627200]);
 assert.equal(ctl.valid,false);
 assert.equal((await call('btrdSnapshotNamingCheck',['a\u202Eb','Y-m-d',1792627200])).valid,false);
 assert.equal((await call('btrdSnapshotNamingCheck',['','Y-m-d\u2028',1792627200])).valid,false);
 const backslash=await call('btrdSnapshotNamingCheck',['a\\b','Y-m-d-His',1792627200]);
 assert.equal(backslash.valid,false);assert.ok(backslash.errors.snap_prefix);assert.equal(backslash.errors.snap_pattern,undefined);
 assert.equal((await call('btrdSnapshotNamingCheck',['','Y-m-d',sep])).valid,true);
});

test('a concurrent preferences change causes a conflict instead of silently overwriting it',async()=>{
 const out=await scenario(`$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'settings'];
  btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30]);
  $raised=false;$ctx['clock']=static function()use($ctx,&$raised){if(!$raised){$raised=true;btrdStateCas($ctx,'preferences','alerts',1,['schema'=>1,'notifications_enabled'=>false,'space_warning_percent'=>75,'space_critical_percent'=>90,'snap_max_days_alert'=>30]);}return 1792627200;};
  $code=null;try{btrdJobPreferencesSave($ctx,['notifications_enabled'=>true]);}catch(BTRDException$e){$code=$e->errorCode;}
  $row=btrdStateRead($ctx,'preferences','alerts');return ['code'=>$code,'warning'=>$row['space_warning_percent'],'enabled'=>$row['notifications_enabled']];`,{settings:{auth:web}});
 assert.deepEqual(out,{code:'STATE_CONFLICT',warning:75,enabled:false});
});

test('corrupt alert threshold pairs sanitize together and failed notification opt-in rolls back',async()=>{
 const out=await scenario(`$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'settings'];
  btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false,'space_warning_percent'=>95,'space_critical_percent'=>null,'snap_max_days_alert'=>30]);
  $p=btrdAlertPreferences($ctx);$code=null;try{btrdJobPreferencesSave($ctx,['notifications_enabled'=>true]);}catch(BTRDException$e){$code=$e->errorCode;}
  $after=btrdStateRead($ctx,'preferences','alerts');$audit=btrdStateReadOptional($ctx,'audit','events')['entries']??[];
  return ['p'=>$p,'code'=>$code,'after'=>$after,'audit'=>array_column($audit,'event')];`,{files:{'/fixture/update_cron':'#!/bin/bash\n'},settings:{auth:web,paths:{cron_source:'/fixture/worker.cron',cron_updater:'/fixture/update_cron',cron_sources:[]}},process_results:[{exit:0,stdout:''},{exit:1,stdout:'',stderr:'cron failed'},{exit:0,stdout:''}]});
 assert.deepEqual({w:out.p.space_warning_percent,c:out.p.space_critical_percent},{w:80,c:90});
 assert.equal(out.code,'CRON_UPDATE_FAILED');assert.equal(out.after.notifications_enabled,false);
 assert.equal(out.audit.some((row)=>row.action==='preferences-saved'),false,'no success audit for rolled-back preferences');
});

test('preferences preview endpoint is read-only and reports validation errors',async()=>{
 const out=await scenario(`$r=btrdHttpRead('preferences_preview',['snap_prefix'=>'x-','snap_pattern'=>'Ymd-His'],$ctx);$bad=btrdHttpRead('preferences_preview',['snap_prefix'=>'','snap_pattern'=>'Y/m/d'],$ctx);$null=null;try{btrdPreferencesPreview($ctx,['snap_prefix'=>null,'snap_pattern'=>null]);}catch(BTRDException$e){$null=$e->errorCode;}return ['ok'=>$r,'bad'=>$bad,'null'=>$null];`,{settings:{auth:web}});
 assert.equal(out.ok.valid,true);assert.match(out.ok.snapshot_preview,/^subvolume-x-20261022-000000-<id>-xxxx$/);
 assert.equal(out.bad.valid,false);assert.ok(out.bad.errors.snap_pattern);assert.equal(out.null,'INVALID_INPUT');
});

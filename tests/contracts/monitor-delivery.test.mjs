// What reaches Unraid: notifications on by default, growing counters, one per second, a stuck agent, a stop,
// a read-only flash, and failed jobs named in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const mounted='31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n';
const capture=`
 ini_set('error_log','/error.log');$sent=[];$ctx['process']=static function($argv,$input,$limits=[])use(&$sent){$sent[]=['at'=>$GLOBALS['btrd_test_now'],'subject'=>$argv[array_search('-s',$argv)+1],'text'=>$argv[array_search('-m',$argv)+1],'timeout'=>$limits['timeout']??null];return['exit'=>0];};
 $pass=static function(?array $overview=null)use($ctx){$GLOBALS['btrd_test_now']+=1000;return btrdMonitorNotifications($ctx,$overview??btrdOverview($ctx));};
`;
const check=`
 $check=static function(array $devices)use($ctx){$group=btrdCheckGroups()[0];
  $rows=[];foreach($devices as$devid=>$stats)$rows[]=['devid'=>(string)$devid,'path'=>'/dev/vd'.chr(97+$devid),'stats'=>$stats+['write'=>'0','read'=>'0','flush'=>'0','corruption'=>'0','generation'=>'0']];
  btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>['health'=>'warning','warnings'=>['Nonzero device error counters'],'spaces'=>[],'devices'=>$rows],'quota'=>null]));};
`;
const pool={files:{'/proc/self/mountinfo':mounted},settings:{paths:{state:'/state'}}};
const bare={files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state'}}};
const definition=`
 $define=static function(string $id,string $name,string $kind='policy')use($ctx){btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'kind'=>$kind,'name'=>$name,'enabled'=>true,'missed_alert'=>false,'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'source'=>[],'targets'=>[]]);};
 $job=static function(string $id,?string $definition,string $state,int $created,?string $error,array $extra=[])use($ctx){btrdStateCas($ctx,'jobs',$id,0,['schema'=>1,'type'=>$definition===null?'delete':'policy','definition_id'=>$definition,'state'=>$state,'created'=>$created,'updated'=>$created,'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]+($error===null?[]:['error'=>$error])+$extra);};
 $drop=static function(string $id)use($ctx){btrdStateDelete($ctx,'jobs',$id,btrdStateRead($ctx,'jobs',$id)['revision']);};
`;
const fingerprint=(severity,reasons)=>createHash('sha256').update(JSON.stringify([severity,reasons])).digest('hex');

test('notifications are on unless the user turned them off, and the overview says when they are off',async()=>{
 const out=await scenario(`${definition}
  $defaults=btrdAlertPreferences($ctx)['notifications_enabled'];
  $row=['schema'=>1,'notifications_enabled'=>false,'space_warning_percent'=>80,'space_critical_percent'=>90,'snap_max_days_alert'=>30];
  $without=$row;unset($without['notifications_enabled']);
  btrdStateCas($ctx,'preferences','alerts',0,$row);
  $saved=btrdAlertPreferences($ctx)['notifications_enabled'];
  $empty=btrdOverview($ctx)['notifications_off'];
  $define('p1','Daily');
  $off=btrdOverview($ctx)['notifications_off'];
  btrdStateCas($ctx,'preferences','alerts',1,$without);
  return ['defaults'=>$defaults,'saved'=>$saved,'empty'=>$empty,'off'=>$off,'on'=>btrdOverview($ctx)['notifications_off'],'kept'=>btrdAlertPreferences($ctx)['notifications_enabled']];`,bare);
 assert.deepEqual(out,{defaults:true,saved:false,empty:false,off:true,on:false,kept:true});
});

test('a growing error counter notifies again at each step and for a new kind of error, with real numbers',async()=>{
 const out=await scenario(`${check}${capture}
  foreach([['1'=>['read'=>'5']],['1'=>['read'=>'7']],['1'=>['read'=>'12']],['1'=>['read'=>'99']],['1'=>['read'=>'99','corruption'=>'1']],['1'=>['read'=>'99','corruption'=>'1'],'2'=>['write'=>'3']]]as$devices){$check($devices);$pass();}
  return ['texts'=>array_column($sent,'text'),'issue'=>btrdOverview($ctx)['issues'][0]['message']];`,pool);
 assert.deepEqual(out.texts,[
  '/mnt/pool: Nonzero device error counters (/dev/vdb: read 5)',
  '/mnt/pool: Nonzero device error counters (/dev/vdb: read 12)',
  '/mnt/pool: Nonzero device error counters (/dev/vdb: corruption 1, read 99)',
  '/mnt/pool: Nonzero device error counters (/dev/vdb: corruption 1, read 99; /dev/vdc: write 3)',
 ]);
 assert.equal(out.issue,out.texts[3]);
});

test('open problems stored by 2026.12.27.3 are not sent again after the upgrade',async()=>{
 const old={pool:'/mnt/pool: Nonzero device error counters',jobs:'policy requires attention: j1'};
 const out=await scenario(`${check}${capture}${definition}
  $now=($ctx['clock'])();$define('p1','Daily');$job('j1','p1','failed',$now,'BTRBK_FAILED');$check(['1'=>['read'=>'5000']]);
  btrdStateCas($ctx,'monitor','state',0,['schema'=>1,
   'fingerprints'=>['${fsid}'=>'${fingerprint('warning',[old.pool])}','jobs'=>'${fingerprint('warning',[old.jobs])}'],
   'notifications'=>['${fsid}'=>['time'=>$now-86400,'severity'=>'warning'],'jobs'=>['time'=>$now-86400,'severity'=>'warning']],
   'history'=>[['time'=>$now-86400,'group'=>'${fsid}','label'=>'/mnt/pool','severity'=>'warning','reasons'=>['${old.pool}']],['time'=>$now-86400,'group'=>'jobs','label'=>'Jobs','severity'=>'warning','reasons'=>['${old.jobs}','snapshot requires attention: gone']]]]);
  $pass();$pass();$quiet=count($sent);
  $check(['1'=>['read'=>'50000']]);$pass();
  return [$quiet,array_column($sent,'subject')];`,pool);
 assert.deepEqual(out,[0,['BTRFS /mnt/pool: Warning']]);
});

test('notifications of one pass go out in different seconds',async()=>{
 const out=await scenario(`$ctx['wait']=static function(){$GLOBALS['btrd_test_now']++;};${capture}
  $pass(['filesystems'=>[],'issues'=>[['key'=>'job:a','job_id'=>'a','message'=>'one'],['key'=>'replication:r','message'=>'two'],['key'=>'policy:p','message'=>'three']]]);
  return array_column($sent,'at');`,bare);
 assert.equal(out.length,3);assert.equal(new Set(out).size,3,JSON.stringify(out));
});

test('a notification agent that does not finish counts as sent; a failed script does not',async()=>{
 const out=await scenario(`ini_set('error_log','/error.log');$calls=[];
  $ctx['process']=static function($argv,$input,$limits)use(&$calls){$calls[]=$limits['timeout'];btrdFail('PROCESS_LIMIT','Native helper exceeded execution limit');};
  $overview=['filesystems'=>[],'issues'=>[['key'=>'job:a','job_id'=>'a','message'=>'one']]];
  $first=btrdMonitorNotifications($ctx,$overview)['sent'];$GLOBALS['btrd_test_now']+=1000;$second=btrdMonitorNotifications($ctx,$overview)['sent'];
  $ctx['process']=static fn()=>['exit'=>1];$other=['filesystems'=>[],'issues'=>[['key'=>'policy:p','message'=>'two']]];
  $failed=btrdMonitorNotifications($ctx,$other)['skipped'];
  return [$first,$second,$calls,$failed];`,bare);
 assert.deepEqual(out,[['jobs'],[],[8],['policy']]);
});

test('during a stop nothing is sent, read or remembered; what was already sent stays remembered',async()=>{
 const out=await scenario(`
  $stop=static function(){if(!is_dir(dirname(BTRD_STOP_REQUEST)))mkdir(dirname(BTRD_STOP_REQUEST),0700,true);file_put_contents(BTRD_STOP_REQUEST,'');clearstatcache();};
  $overview=['filesystems'=>[],'issues'=>[['key'=>'job:a','job_id'=>'a','message'=>'one'],['key'=>'policy:p','message'=>'two']]];
  $calls=0;$ctx['process']=static function()use(&$calls,$stop){$calls++;$stop();return['exit'=>0];};
  $first=btrdMonitorNotifications($ctx,$overview);
  $stored=array_keys(btrdStateRead($ctx,'monitor','state')['fingerprints']);$revision=btrdStateRead($ctx,'monitor','state')['revision'];
  $second=btrdMonitorNotifications($ctx,$overview);$pass=btrdMonitorPass($ctx);
  return [$calls,$first['sent'],$stored,$second['sent'],btrdStateRead($ctx,'monitor','state')['revision']===$revision,$pass['stopped']??false];`,bare);
 assert.deepEqual(out,[1,['jobs'],['jobs'],[],true,true]);
});

test('a flash that cannot be written keeps the monitor state in memory: one notification, not one a minute',async()=>{
 const out=await scenario(`${capture}
  mkdir('/run-test',0700);$overview=['filesystems'=>[],'issues'=>[['key'=>'policy:p','message'=>'one']]];
  file_put_contents('/state/monitor','');
  $pass($overview);$pass($overview);$pass($overview);
  $history=count(btrdMaintenanceHistory($ctx)['entries']);
  unlink('/state/monitor');$more=['filesystems'=>[],'issues'=>[['key'=>'policy:p','message'=>'one'],['key'=>'policy:q','message'=>'two']]];
  $pass($more);$pass($more);
  return [count($sent),$history,count(btrdStateRead($ctx,'monitor','state')['history']),is_file('/run-test/monitor-ram/state.json')];`,
  {files:{'/proc/self/mountinfo':''},settings:{paths:{state:'/state',run:'/run-test'}}});
 assert.deepEqual(out,[2,1,2,false]);
});

test('damaged monitor state is set aside and alerts go on',async()=>{
 const out=await scenario(`${capture}
  mkdir('/state/monitor',0700);file_put_contents('/state/monitor/state.json','{broken');chmod('/state/monitor/state.json',0600);
  $overview=['filesystems'=>[],'issues'=>[['key'=>'policy:p','message'=>'one']]];$pass($overview);$pass($overview);
  return [count($sent),count(glob('/state/monitor/state.json.corrupt-*')),count(btrdStateRead($ctx,'monitor','state')['history'])];`,bare);
 assert.deepEqual(out,[1,1,1]);
});

test('a failed job names the definition and the reason; an expired record is not news, a new reason is',async()=>{
 const out=await scenario(`${capture}${definition}
  $now=($ctx['clock'])();$define('p1','Daily data');
  $job('j1','p1','failed',$now,'BTRBK_FAILED',['error_message'=>"btrbk failed.\\n"]);$job('j2',null,'failed',$now,'IDENTITY_CHANGED');
  $pass();$drop('j2');$pass();
  $job('j3','p1','failed',$now+10,'BTRBK_FAILED',['error_message'=>'btrbk failed again']);$drop('j1');$pass();$quiet=count($sent);
  $job('j4','p1','failed',$now+20,'RECEIVER_PARENT_UNVERIFIED');$pass();
  return [$quiet,array_column($sent,'text')];`,bare);
 assert.deepEqual(out,[1,[
  'Delete job: Identity changed (job j2).\nSnapshot policy "Daily data": btrbk failed.',
  'Snapshot policy "Daily data": Receiver parent unverified.\nSnapshot policy "Daily data": btrbk failed again.',
 ]]);
});

test('a failure that a later run resolved is closed, and the same failure after it is news',async()=>{
 const out=await scenario(`${capture}${definition}
  $now=($ctx['clock'])();$define('p1','Daily data');
  $job('j1','p1','failed',$now,'BTRBK_FAILED');$pass();
  $job('j2','p1','completed',$now+10,null);$pass();$open=array_column(btrdOverview($ctx)['issues'],'key');
  $job('j3','p1','failed',$now+20,'BTRBK_FAILED');$pass();
  $job('j4','p1','recovery_required',$now-10,'INTERRUPTED_EXECUTION');
  return ['open'=>$open,'sent'=>count($sent),'recovery'=>in_array('job:j4',array_column(btrdOverview($ctx)['issues'],'key'),true)];`,bare);
 assert.deepEqual(out,{open:[],sent:2,recovery:true});
});

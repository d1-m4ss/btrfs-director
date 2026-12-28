import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const helper='verified maintenance helper';
const digest=createHash('sha256').update(helper).digest('hex');
const mountinfo='30 1 0:40 / /mnt/disk1 rw - btrfs /dev/sda1 rw\n31 1 0:41 / /mnt/disk2 rw - btrfs /dev/sdb1 rw\n';
const fixture={files:{'/proc/self/mountinfo':mountinfo,'/helper':helper,['/fsys/fs/btrfs/'+A+'/devices/sda1']:'',['/fsys/fs/btrfs/'+B+'/devices/sdb1']:'',
  ['/fsys/fs/btrfs/'+A+'/exclusive_operation']:'none\n',['/fsys/fs/btrfs/'+B+'/exclusive_operation']:'none\n'}};

const GIB=1073741824;
// A 100 GiB filesystem: allocated and used data as given, the rest of the device unallocated.
const setup=`
 ini_set('error_log','/error.log');
 $GLOBALS['btrd_test_now']=strtotime('2027-01-01 00:00 UTC');
 $ctx['native_helper']='/helper';$ctx['helper_sha256']='${digest}';
 foreach(['diagnostics','scrub-status','scrub-start','scrub-cancel','balance-status','balance-start','balance-cancel']as$c)$ctx['capabilities'][$c]=true;
 $ctx['paths']['sys']='/fsys';$ctx['paths']['var_ini']='/var.ini';$ctx['paths']['disks_ini']='/disks.ini';$ctx['paths']['maintenance_config']='/dynamix.cfg';
 $array=static function(string $extra='mdResync="0"'."\\n".'mdResyncPos="0"'."\\n",string $state='Started'){file_put_contents('/var.ini','fsState="'.$state.'"'."\\n".$extra);};$array();
 $GLOBALS['mounts']=['/mnt/disk1'=>'${A}','/mnt/disk2'=>'${B}'];
 $space=static fn(int $allocated,int $used)=>[['flags'=>'1','total_bytes'=>(string)($allocated*${GIB}),'used_bytes'=>(string)($used*${GIB})]];
 $disk=static fn(int $allocated,int $total=100,bool $missing=false)=>[['devid'=>'1','path'=>'/dev/sda1','total_bytes'=>(string)($total*${GIB}),'used_bytes'=>(string)($allocated*${GIB}),'missing'=>$missing,'errors'=>['0','0','0','0','0']]];
 $GLOBALS['usage']=[$space(99,50),$disk(99)];$GLOBALS['scrub']=[];$GLOBALS['external']=[];$GLOBALS['balance']=null;$GLOBALS['sent']=[];$GLOBALS['notify_exit']=0;$GLOBALS['ops']=[];
 $ctx['process']=static function(array $argv,string $input,array $opts=[]):array{
  if(str_ends_with($argv[0],'/notify')){$row=[];for($i=1;$i<count($argv);$i+=2)$row[$argv[$i]]=$argv[$i+1];$GLOBALS['sent'][]=$row;return['exit'=>$GLOBALS['notify_exit']];}
  if($argv===['/bin/bash','/fixture-cron/update_cron']){$GLOBALS['crontab']=is_file('/fixture-cron/worker.cron')?file_get_contents('/fixture-cron/worker.cron'):'';return['exit'=>0,'stdout'=>''];}
  if($argv[0]==='/usr/bin/crontab'){if(end($argv)==='-')$GLOBALS['crontab']=$input;return['exit'=>0,'stdout'=>$GLOBALS['crontab']??''];}
  $req=json_decode($input,true);$op=$req['operation'];$GLOBALS['ops'][]=$op;$ok=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
  $token=$req['expected_scope']['roots'][0]['path_token']??'';$path=(string)base64_decode(strtr($token,'-_','+/'));$fsid=$GLOBALS['mounts'][$path]??'${A}';
  if($op==='identity')return$ok(['identity'=>['fsid'=>$fsid,'uuid'=>$fsid,'subvol_id'=>'5','mount_id'=>$path==='/mnt/disk2'?'31':'30','ino'=>'256','ro'=>false]]);
  if($op==='list')return$ok(['complete'=>true,'subvolumes'=>[],'default_subvol_id'=>'5']);
  $health=($req['payload']['health_only']??false)===true;if($health)$GLOBALS['ops'][count($GLOBALS['ops'])-1]='health';
  $kernel=$GLOBALS['scrub'][$fsid]??[];$external=$GLOBALS['external'][$fsid]??false;
  if($op==='diagnostics'&&$health)return$ok(['schema'=>1,'fsid'=>$fsid,'scrub'=>$kernel==='broken'||$external==='unknown'?['known'=>false,'active'=>null]:['known'=>true,'active'=>(is_array($kernel)&&($kernel['active']??false))||$external===true]]);
  if($op==='diagnostics')return$ok(['schema'=>1,'complete'=>true,'readonly'=>false,'counters_reset'=>false,'fsid'=>$fsid,'expected_devices'=>'1','platform'=>['kernel'=>'6.12.0','btrfs_progs'=>'btrfs-progs v6.11','known'=>true],'spaces'=>$GLOBALS['usage'][0],'devices'=>$GLOBALS['usage'][1],
    'maintenance'=>['balance'=>['known'=>true,'active'=>false],'scrub'=>($GLOBALS['external'][$fsid]??false)==='unknown'?['known'=>false]:['known'=>true,'active'=>$GLOBALS['external'][$fsid]??false],'replace'=>['known'=>true,'active'=>false]]]);
  if($op==='scrub-status'){$s=$GLOBALS['scrub'][$fsid]??[];if($s==='broken'||$s==='never')return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$s==='never'?'SCRUB_STATE_MISSING':'SCRUB_STATE_UNKNOWN','message'=>'no state']];return$ok(['exit'=>0,'kernel_active'=>$s['active']??false,'output_base64'=>base64_encode($s['text']??"Status: finished\\n")]);}
  if($op==='balance-status')return$ok($GLOBALS['balance']??['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'expected'=>'0','considered'=>'0','completed'=>'0','owner_job_id'=>null,'state'=>'0']);
  if($op==='balance-cancel'){$live=$GLOBALS['balance'];if(($req['payload']['release']??false)===true)return$ok(['exit'=>0]+$live);
   $GLOBALS['balance']=['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'expected'=>'10','considered'=>'4','completed'=>'4','owner_job_id'=>null,'state'=>'0'];return$ok(['exit'=>0]+$GLOBALS['balance']);}
  return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'OP_UNEXPECTED','message'=>$op]];
 };
 $ctx=btrdRegisterHandlers($ctx);
 $web=$ctx;$web['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'web'];
 $cron=$ctx;$cron['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler'];
 btrdRefresh($web);
 $refs=[];foreach(btrdInventory($web)['filesystems']as$row)$refs[$row['mountpoint']]=$row['root_ref'];
 $monthly=['frequency'=>'monthly','day'=>2,'hour'=>3,'minute'=>0,'timezone'=>'UTC'];
 $save=static function(string $type='scrub',string $mount='/mnt/disk1',bool $on=true,?array $timing=null)use($web,&$refs,$monthly){
  $input=['ref'=>$refs[$mount],'type'=>$type,'enabled'=>$on,'timing'=>$timing??$monthly,'revision'=>btrdStateReadOptional($web,'maintenance',btrdPlanId($type,$refs[$mount]['fsid']))['revision']??0];
  return btrdPlanSave($web,$input+['token'=>btrdPlanReview($web,$input)['token']]);};
 $at=static function(string $when){$GLOBALS['btrd_test_now']=strtotime($when.' UTC');};
 $tick=static function(?string $when=null)use($cron,$at){if($when!==null)$at($when);return btrdPlanTick($cron,$GLOBALS['btrd_test_now']);};
 $view=static fn(int $i=0)=>btrdPlanView($web)['schedules'][$i];
 $cursor=static fn(string $type='scrub',string $fsid='${A}')=>btrdStateReadOptional($web,'maintenance-cursor',$type.'-'.$fsid);
 $jobs=static fn()=>btrdStateList($web,'jobs');
 $code=static function(callable $fn):string{try{$fn();return'OK';}catch(BTRDException$e){return$e->errorCode;}};
 $finish=static function(string $id,array $extra,array $result=[],string $status='')use($web){btrdJobMerge($web,$id,static function(array $job)use($extra,$result,$status,$web){
   $stages=$job['stages'];$stages[]=['name'=>str_starts_with($job['type'],'scrub-')?'scrub-intent':'balance-intent','evidence'=>[]];
   if($result||$status!=='')$stages[]=['name'=>'result','evidence'=>$result+($status!==''?['status'=>['text'=>$status]]:[])];
   return array_replace($job,['stages'=>$stages,'started_at'=>($web['clock'])(),'finished_at'=>($web['clock'])()+3723],$extra);});};
`;
const run=script=>scenario(setup+script,fixture);

test('balance advice: low room and enough reclaimable space on both sides of each limit',async()=>{
 const out=await run(`
  $advice=static function(int $allocated,int $used,int $total=100,bool $missing=false)use($space,$disk){$d=['complete'=>true,'spaces'=>$space($allocated,$used),'devices'=>$disk($allocated,$total,$missing)];$d['spaces'][0]+=['kind'=>'Data','profile'=>'single'];return btrdBalanceAdvice($d)['verdict'];};
  return[
   // room below min(5% of 100 GiB, 50 GiB) = 5 GiB is low
   'room4'=>$advice(96,50),'room5'=>$advice(95,50),
   // reclaimable: at least 10% of the allocated and at least min(5 GiB, 5% of the size)
   'reclaim9'=>$advice(99,90),'reclaim10'=>$advice(99,89),
   // 4 TiB: the absolute limits apply (50 GiB room, 5 GiB reclaimable, 10% of allocated)
   'big_room49'=>$advice(4047,3000,4096),'big_room50'=>$advice(4046,3000,4096),'big_full'=>$advice(4047,3900,4096),
   'missing'=>$advice(99,50,100,true),
   'unchecked'=>btrdBalanceAdvice(null)['verdict'],
   'incomplete'=>btrdBalanceAdvice(['complete'=>false,'spaces'=>[],'devices'=>[]])['verdict'],
  ];`);
 assert.deepEqual(out,{room4:'needed',room5:'not-needed',reclaim9:'no-help',reclaim10:'needed',big_room49:'needed',big_room50:'not-needed',big_full:'no-help',missing:'unknown',unchecked:'unknown',incomplete:'unknown'});
});

test('saving needs a review, refuses Unraid\'s own schedule and a daily timing, and turns off',async()=>{
 const out=await run(`
  $input=['ref'=>$refs['/mnt/disk1'],'type'=>'scrub','enabled'=>true,'timing'=>$monthly,'revision'=>0];
  $r=['no_token'=>$code(fn()=>btrdPlanSave($web,$input+['token'=>'x']))];
  $r['daily']=$code(fn()=>btrdPlanReview($web,['timing'=>['frequency'=>'daily','hour'=>1,'minute'=>0,'timezone'=>'UTC']]+$input));
  file_put_contents('/dynamix.cfg',"[scrub_disk1]\\nmode=\\"3\\"\\nhour=\\"3 0\\"\\n");
  $r['unraid']=$code(fn()=>btrdPlanReview($web,$input));
  unlink('/dynamix.cfg');
  $save();$r['on']=$view();$r['cron']=btrdCronDue($web)!==false;
  $save('scrub','/mnt/disk1',false);$r['off']=[$view()['enabled'],$view()['next_run'],btrdStateReadOptional($web,'maintenance','scrub-${A}')['grant']??null];
  $r['stale']=$code(fn()=>btrdPlanReview($web,$input));
  return$r;`);
 assert.equal(out.no_token==='OK',false);
 assert.equal(out.daily,'INVALID_TIMING');
 assert.equal(out.unraid,'UNRAID_SCHEDULE_ACTIVE');
 assert.equal(out.on.enabled,true);
 assert.equal(out.on.next_run.scheduled_at,Date.parse('2027-01-02T03:00:00Z')/1000);
 assert.deepEqual(out.off,[false,null,null]);
 assert.equal(out.stale,'DEFINITION_CHANGED');
});

test('a due slot queues one job, and a pass that died before saving the cursor queues no second one',async()=>{
 const out=await run(`
  $save();$r=['before'=>count($tick('2027-01-02 02:59'))];
  $r['due']=array_column($tick('2027-01-02 03:00'),'type');
  $r['again']=count($tick('2027-01-02 03:01'));
  // The pass died between enqueue and the cursor: the slot still waits in the record.
  $c=$cursor();$c['pending']=['key'=>$c['seen_slots'][0],'scheduled_at'=>$c['last_run'],'since'=>$c['last_run'],'code'=>null,'reason'=>null];$c['job_id']=null;$rev=$c['revision'];unset($c['id'],$c['revision']);
  btrdStateCas($web,'maintenance-cursor','scrub-${A}',$rev,$c);
  $r['recovered']=count($tick('2027-01-02 03:02'));$r['jobs']=count($jobs());$r['pending']=$cursor()['pending'];$r['job']=$cursor()['job_id']===$jobs()[0]['id'];
  $r['auth']=$jobs()[0]['authorization']['kind'];$r['announce']=$jobs()[0]['announce'];
  return$r;`);
 assert.deepEqual(out,{before:0,due:['scrub-start'],again:0,recovered:0,jobs:1,pending:null,job:true,auth:'grant',announce:true});
});

test('a balance slot runs only when needed, with the fixed filters',async()=>{
 const out=await run(`
  $save('balance');$GLOBALS['usage']=[$space(40,30),$disk(40)];
  $r=['idle'=>count($tick('2027-01-02 03:00')),'last'=>$view()['last']['text'],'jobs'=>count($jobs())];
  $GLOBALS['usage']=[$space(99,95),$disk(99)];$tick('2027-02-02 03:00');$r['full']=$view()['last']['text'];
  $GLOBALS['usage']=[$space(99,50),$disk(99)];
  $queued=$tick('2027-03-02 03:00');$r['type']=array_column($queued,'type');$r['filters']=array_intersect_key($queued[0]['payload']['balance'],['dusage'=>1,'limit'=>1,'musage'=>1,'full_balance'=>1]);
  return$r;`);
 assert.deepEqual(out,{idle:0,last:'Skipped: not needed',jobs:0,full:'Skipped: a balance would not help, the space is really used',type:['balance-start'],filters:{dusage:50,musage:null,limit:20,full_balance:false}});
});

test('every reason to wait is named and nothing starts',async()=>{
 const out=await run(`
  $save();$at('2027-01-02 03:00');$r=[];
  $try=static function(string $key)use($tick,$view,$jobs,&$r){$tick();$r[$key]=[$view()['waiting']['reason']??null,count($jobs())];};
  $array('mdResync="100"'."\\n".'mdResyncPos="5"'."\\n".'mdResyncAction="check P"'."\\n");$try('parity');
  $array('mdResync="0"'."\\n".'mdResyncPos="5"'."\\n".'mdResyncAction="recon P"'."\\n");$try('rebuild_paused');
  $array('');$try('unknown_array');
  unlink('/var.ini');mkdir('/var.ini');$try('unreadable_array');rmdir('/var.ini');$array();
  file_put_contents('/fsys/fs/btrfs/${B}/exclusive_operation',"balance\\n");$try('other_operation');
  file_put_contents('/fsys/fs/btrfs/${B}/exclusive_operation',"");$try('unknown_operation');
  file_put_contents('/fsys/fs/btrfs/${B}/exclusive_operation',"none\\n");
  $GLOBALS['scrub']['${B}']=['active'=>true];$try('other_scrub');
  $GLOBALS['scrub']['${B}']='broken';$try('unknown_scrub');
  $GLOBALS['scrub']['${B}']='never';$GLOBALS['external']['${B}']=true;$try('external_scrub');
  $GLOBALS['external']['${B}']='unknown';$try('unprobed_scrub');$GLOBALS['scrub']=[];$GLOBALS['external']=[];
  file_put_contents('/proc/self/mountinfo',str_replace('/mnt/disk1 rw - btrfs /dev/sda1 rw','/mnt/disk1 ro - btrfs /dev/sda1 ro',file_get_contents('/proc/self/mountinfo')));$try('readonly');
  file_put_contents('/proc/self/mountinfo',"31 1 0:41 / /mnt/disk2 rw - btrfs /dev/sdb1 rw\\n");$try('absent');
  file_put_contents('/proc/self/mountinfo',base64_decode('${Buffer.from(mountinfo).toString('base64')}'));
  file_put_contents('/dynamix.cfg',"nonsense [ = \\n\\0");$try('unraid_unknown');unlink('/dynamix.cfg');
  $array(state:'Stopping');$tick();$r['stopping']=[count($jobs()),$cursor()['outcome']];
  $array();btrdRefresh($web,null,0);$GLOBALS['scrub']['${B}']='never';$tick();$r['free']=count($jobs());
  return$r;`);
 const expect={parity:/a parity check is running/,rebuild_paused:/sync or rebuild is paused/,unknown_array:/array state cannot be read/,unreadable_array:null,other_operation:/"balance" is in progress on \/mnt\/disk2/,
  unknown_operation:/state of \/mnt\/disk2 cannot be read/,other_scrub:/a scrub is running on \/mnt\/disk2/,external_scrub:/a scrub is running on \/mnt\/disk2/,unprobed_scrub:/scrub state of \/mnt\/disk2 cannot be read/,unknown_scrub:/scrub state of \/mnt\/disk2 cannot be read/,readonly:/read only/,absent:/not mounted/,unraid_unknown:/own schedules cannot be read/};
 for(const [key,pattern] of Object.entries(expect)){
  assert.equal(out[key][1],0,key+' started a job');
  if(pattern)assert.match(out[key][0],pattern,key);
 }
 assert.deepEqual(out.stopping,[0,null]);
 assert.equal(out.free,1);
});

test('the waiting check asks only the kernel, for unlisted disks too, and nothing of spun down disks',async()=>{
 const out=await run(`
  $save();$save('balance');unlink(btrdCheckPath($web,'/mnt/disk2'));
  $GLOBALS['external']['${B}']=true;$GLOBALS['scrub']['${A}']='never';$GLOBALS['scrub']['${B}']='never';$tick('2027-01-02 03:00');
  $GLOBALS['ops']=[];$tick('2027-01-02 03:01');$r=['ops'=>array_count_values($GLOBALS['ops']),'reason'=>$view()['waiting']['reason']??null,'jobs'=>count($jobs())];
  file_put_contents('/disks.ini',"[disk1]\\ndevice=sda1\\nspundown=1\\n[disk2]\\ndevice=sdb1\\nspundown=1\\n");
  $r['down']=[btrdPlanSpunDown($web,'${A}'),btrdPlanSpunDown($web,'${B}')];
  $GLOBALS['ops']=[];$r['waiting']=btrdPlanWaiting($cron,btrdStateRead($web,'maintenance','scrub-${A}'));$r['asleep']=$GLOBALS['ops'];
  return$r;`);
 assert.deepEqual(Object.keys(out.ops),['health']);
 assert.match(out.reason,/a scrub is running on \/mnt\/disk2/);
 assert.equal(out.jobs,0);
 assert.deepEqual(out.down,[true,true]);
 assert.equal(out.waiting,null);
 assert.deepEqual(out.asleep,[]);
});

test('two schedules due at once run one after the other; a manual job blocks too',async()=>{
 const out=await run(`
  $save('scrub','/mnt/disk1');$save('scrub','/mnt/disk2');
  $r=['first'=>count($tick('2027-01-02 03:00')),'jobs'=>count($jobs())];
  $r['reason']=array_values(array_filter(array_map(fn($p)=>$p['waiting']['reason']??null,btrdPlanView($web)['schedules'])));
  $finish($jobs()[0]['id'],['state'=>'completed']);
  $r['second']=count($tick('2027-01-02 04:00'));
  return$r;`);
 assert.equal(out.first,1);assert.equal(out.jobs,1);assert.equal(out.reason.length,1);assert.match(out.reason[0],/is queued/);assert.equal(out.second,1);
});

test('seven days of waiting make one Missed with one notification that names the reason',async()=>{
 const out=await run(`
  $save();$array('mdResync="100"'."\\n".'mdResyncPos="5"'."\\n".'mdResyncAction="check"'."\\n");
  $tick('2027-01-02 03:00');$tick('2027-01-09 02:59');$r=['still'=>$view()['last'],'waiting'=>$view()['waiting']!==null];
  $tick('2027-01-09 03:00');$r['missed']=$view()['last'];$r['after']=$view()['waiting'];
  $issues=btrdPlanIssues($web);$r['issue']=[count($issues),$issues[0]['code'],$issues[0]['message'],$issues[0]['mark']];
  $pass=static function()use($web){btrdMonitorNotifications($web,['issues'=>btrdPlanIssues($web),'complete'=>true]+btrdOverview($web));};
  $pass();$pass();$r['sent']=array_values(array_filter(array_column($GLOBALS['sent'],'-m'),fn($m)=>str_contains($m,'missed')));
  $array();$r['late']=count($tick('2027-01-09 04:00'));
  return$r;`);
 assert.equal(out.still,null);assert.equal(out.waiting,true);
 assert.equal(out.missed.code,'missed');assert.equal(out.missed.text,'Missed: a parity check is running');assert.equal(out.after,null);
 assert.deepEqual(out.issue.slice(0,3),[1,'MAINTENANCE_MISSED','/mnt/disk1: the scheduled scrub was missed: a parity check is running.']);
 assert.match(out.issue[3],/:missed:UTC:2027-01:monthly$/);
 assert.equal(out.sent.length,1);
 assert.equal(out.late,0);
});

test('Unraid\'s own schedule wins over ours',async()=>{
 const out=await run(`
  $save();file_put_contents('/dynamix.cfg',"[scrub_disk1]\\nmode=\\"3\\"\\nhour=\\"3 0\\"\\n");
  $r=['queued'=>count($tick('2027-01-02 03:00')),'last'=>$view()['last']['text'],'unraid'=>btrdPlanView($web)['unraid']];
  return$r;`);
 assert.deepEqual(out,{queued:0,last:'Skipped: Unraid has its own schedule',unraid:{[A]:['scrub']}});
});

test('a clock set back runs nothing twice and is named; a month without the day is skipped',async()=>{
 const out=await run(`
  $save();$tick('2027-01-02 03:00');$finish($jobs()[0]['id'],['state'=>'completed']);
  $r=['back'=>count($tick('2027-01-01 03:00')),'problem'=>$view()['problem'],'again'=>count($tick('2027-01-02 03:00'))];
  $save('scrub','/mnt/disk1',true,['frequency'=>'monthly','day'=>31,'hour'=>3,'minute'=>0,'timezone'=>'UTC']);
  $at('2027-02-01 00:00');$r['next']=$view()['next_run'];
  return$r;`);
 assert.equal(out.back,0);assert.equal(out.again,0);assert.match(out.problem,/clock was set back/);
 assert.equal(out.next.scheduled_at,Date.parse('2027-03-31T03:00:00Z')/1000);
});

test('another filesystem at the same place turns the schedule off instead of running',async()=>{
 const out=await run(`
  $save();$row=btrdStateRead($web,'maintenance','scrub-${A}');$rev=$row['revision'];unset($row['id'],$row['revision']);$row['root_uuid']='cccccccc-cccc-cccc-cccc-cccccccccccc';
  btrdStateCas($web,'maintenance','scrub-${A}',$rev,$row);
  $r=['queued'=>count($tick('2027-01-02 03:00')),'view'=>$view()];return$r;`);
 assert.equal(out.queued,0);assert.equal(out.view.enabled,false);assert.match(out.view.problem,/not the one this schedule was confirmed for/);assert.equal(out.view.last.text,'Skipped: the disk changed');
});

test('a queued job of a schedule that is turned off or saved anew does not run',async()=>{
 const out=await run(`
  $save();$tick('2027-01-02 03:00');$job=$jobs()[0];
  $r=['ok'=>btrdPlanGrantProblem($web,'scrub-${A}',$job['definition_revision'],$job['scope'])];
  $save();$r['anew']=btrdPlanGrantProblem($web,'scrub-${A}',$job['definition_revision'],$job['scope']);
  $save('scrub','/mnt/disk1',false);$r['off']=btrdPlanGrantProblem($web,'scrub-${A}',$job['definition_revision'],$job['scope']);
  return$r;`);
 assert.deepEqual(out,{ok:null,anew:'GRANT_CHANGED',off:'TURNED_OFF'});
});

test('a failing schedule stops neither the other schedules nor the policies, and a failing policy stops no schedule', async()=>{
 const policy=`
  $ref=['uuid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc','subvol_id'=>'256','path_token'=>btrdPathTokenEncode('data')]+$refs['/mnt/disk2'];unset($ref['kind']);$scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];$at('2027-01-01 00:00');$now=($ctx['clock'])();
  btrdStateCas($web,'definitions','p1',0,['schema'=>1,'kind'=>'policy','name'=>'Hourly','enabled'=>true,'source'=>$ref,'scope'=>$scope,'targets'=>[],'retention'=>['daily'=>7],'timing'=>['frequency'=>'hourly','timezone'=>'UTC'],'created_at'=>$now,'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>$now]]);
  $damage=static function(string $collection,string $id){$path=btrdStatePath($GLOBALS['web'],$collection,$id);if(!is_dir(dirname($path)))mkdir(dirname($path),0700,true);file_put_contents($path,'{');chmod($path,0600);};$GLOBALS['web']=$web;
  $types=static fn()=>array_count_values(array_column($jobs(),'type'));$run=static function()use($cron,$at){$at('2027-01-02 03:00');try{btrdScheduleTick($cron,$GLOBALS['btrd_test_now']);return'OK';}catch(BTRDException$e){return'FAILED';}};
 `;
 const cursor=await run(policy+`$save('scrub','/mnt/disk1');$save('scrub','/mnt/disk2');$damage('maintenance-cursor','scrub-${A}');
  return[$run(),array_map(fn($j)=>$j['scope']['objects'][0]['fsid'],array_values(array_filter($jobs(),fn($j)=>$j['type']==='scrub-start')))];`);
 assert.deepEqual(cursor,['FAILED',[B]]);
 const definitions=await run(policy+`$save();$damage('definitions','damaged');$r=$run();return[$r,$types()['scrub-start']??0];`);
 assert.deepEqual(definitions,['FAILED',1]);
 const schedules=await run(policy+`$save();$damage('maintenance','damaged');$r=$run();return[$r,count($jobs())];`);
 assert.deepEqual(schedules,['FAILED',1]);
});

test('one start and one finish per job: switches, severities, no repeats, a failed send is retried',async()=>{
 const out=await run(`
  $status="UUID: ${A}\\nStatus: finished\\nDuration: 1:02:03\\nTotal to scrub: 10.00GiB\\nRate: 100.00MiB/s\\nError summary: no errors found\\n";
  $enqueue=static function(string $name)use($cron,$save,$tick,$jobs){static $month=0;$month++;$save();$tick(sprintf('2027-%02d-02 03:00',$month));foreach($jobs()as$j)if($j['state']==='queued')return$j['id'];};
  $send=static function()use($web){$n=count($GLOBALS['sent']);btrdMaintenanceAnnounce($web);return array_map(fn($s)=>[$s['-i'],$s['-m']],array_slice($GLOBALS['sent'],$n));};
  $r=[];
  $id=$enqueue('clean');$r['queued']=$send();
  btrdJobMerge($web,$id,fn($j)=>array_replace($j,['state'=>'running','started_at'=>($web['clock'])(),'stages'=>[['name'=>'scrub-intent','evidence'=>[]]]]));
  $GLOBALS['notify_exit']=1;$r['failed_send']=count($send());$GLOBALS['notify_exit']=0;$r['start']=$send();$r['start_again']=$send();
  btrdJobMerge($web,$id,fn($j)=>array_replace($j,['state'=>'completed','finished_at'=>($web['clock'])()+3723,'stages'=>[...$j['stages'],['name'=>'result','evidence'=>['status'=>['text'=>$status]]]]]));
  $r['finish']=$send();$r['finish_again']=$send();
  foreach(['corrected'=>[['state'=>'completed'],str_replace('no errors found',"csum=3\\nCorrected: 3\\nUncorrectable: 0",$status)],
    'uncorrectable'=>[['state'=>'completed','warning'=>'SCRUB_UNCORRECTABLE'],str_replace('no errors found',"csum=3\\nCorrected: 1\\nUncorrectable: 2",$status)],
    'cancelled'=>[['state'=>'cancelled'],''],'array_stop'=>[['state'=>'cancelled','stopped_by'=>'array-stop'],''],'failed'=>[['state'=>'failed','error'=>'NATIVE_FAILED','error_message'=>'the helper failed'],'']]as$name=>[$extra,$text]){
    $id=$enqueue($name);$finish($id,$extra,[],$text);$r[$name]=$send();}
  $alerts=static function(bool $on)use($web){btrdPreferencesSave($web,['maintenance_notices'=>$on]+btrdPreferences($web));};
  $r['pref_default']=btrdPreferences($web)['maintenance_notices']??'absent';
  return$r;`);
 assert.deepEqual(out.queued,[]);
 assert.equal(out.failed_send,1);
 assert.deepEqual(out.start,[['normal','Scrub of /mnt/disk1 started by the schedule.']]);
 assert.deepEqual(out.start_again,[]);
 assert.equal(out.finish.length,1);assert.equal(out.finish[0][0],'normal');
 assert.match(out.finish[0][1],/Completed, no errors\.[\s\S]*Duration: 1:02:03[\s\S]*Data checked: 10\.00GiB[\s\S]*0 found/);
 assert.deepEqual(out.finish_again,[]);
 const last=key=>out[key].at(-1);
 assert.equal(last('corrected')[0],'warning');assert.match(last('corrected')[1],/errors corrected[\s\S]*3 found, 3 corrected, 0 uncorrectable/);
 assert.equal(last('uncorrectable')[0],'alert');assert.match(last('uncorrectable')[1],/Uncorrectable errors found/);
 assert.equal(last('cancelled')[0],'normal');assert.match(last('cancelled')[1],/Cancelled/);
 assert.equal(last('array_stop')[0],'warning');assert.match(last('array_stop')[1],/Stopped by array stop/);
 assert.equal(last('failed')[0],'warning');assert.match(last('failed')[1],/Failed: the helper failed/);
 for(const key of ['corrected','uncorrectable','cancelled','array_stop','failed'])assert.equal(out[key].length,2,key);
 assert.equal(out.pref_default,'absent');
});

test('balance: numbers in the finish, silence while paused, one finish after resume or cancel',async()=>{
 const out=await run(`
  $save('balance');$id=$tick('2027-01-02 03:00')[0]['id'];
  $send=static function()use($web){$n=count($GLOBALS['sent']);btrdMaintenanceAnnounce($web);return array_column(array_slice($GLOBALS['sent'],$n),'-m');};
  $finish($id,['state'=>'completed'],['paused'=>true]);$r=['paused'=>$send(),'paused_again'=>$send()];
  btrdJobMerge($web,$id,fn($j)=>$j+['paused_cancelled'=>true]);$r['cancelled']=$send();
  $save('balance');$id=$tick('2027-02-02 03:00')[0]['id'];
  $finish($id,['state'=>'completed'],['native'=>['moved'=>'7'],'unallocated_before'=>'${GIB}','unallocated_after'=>'${8*GIB}']);$r['done']=$send();
  $save('balance');$id=$tick('2027-03-02 03:00')[0]['id'];$finish($id,['state'=>'failed','error'=>'NO_SPACE']);$r['nospace']=$send();
  return$r;`);
 assert.deepEqual(out.paused,['Balance of /mnt/disk1 started by the schedule.']);
 assert.deepEqual(out.paused_again,[]);
 assert.equal(out.cancelled.length,1);assert.match(out.cancelled[0],/Cancelled/);
 assert.match(out.done.at(-1),/Completed\.[\s\S]*Chunks moved: 7[\s\S]*Unallocated: 1\.0 GiB → 8\.0 GiB/);
 assert.match(out.nospace.at(-1),/Stopped: no space/);
});

test('switches off send nothing and switching on later sends no backlog; a skipped balance is silent',async()=>{
 const out=await run(`
  $save('balance');$GLOBALS['usage']=[$space(40,30),$disk(40)];$tick('2027-01-02 03:00');btrdMaintenanceAnnounce($web);$r=['skipped'=>count($GLOBALS['sent'])];
  btrdStateCas($web,'preferences','notices',0,['schema'=>1,'maintenance_notices'=>false]);
  $r['pref']=btrdPreferences($web)['maintenance_notices'];
  $save();$id=$tick('2027-02-02 03:00')[0]['id'];$finish($id,['state'=>'completed']);btrdMaintenanceAnnounce($web);$r['off']=count($GLOBALS['sent']);
  $row=btrdStateRead($web,'preferences','notices');btrdStateDelete($web,'preferences','notices',$row['revision']);
  btrdMaintenanceAnnounce($web);$r['later']=count($GLOBALS['sent']);
  return$r;`);
 assert.deepEqual(out,{skipped:0,pref:false,off:0,later:0});
});

test('an announced job raises no second job-failure or scrub-error notification',async()=>{
 const out=await run(`
  $save();$id=$tick('2027-01-02 03:00')[0]['id'];$finish($id,['state'=>'failed','error'=>'NATIVE_FAILED']);
  $r=['unsent'=>array_column(btrdJobIssues($jobs(),[],[]),'announced')];btrdMaintenanceAnnounce($web);
  $issues=btrdJobIssues($jobs(),[],[]);$r+=['announced'=>array_column($issues,'announced'),'groups'=>count(btrdMonitorGroups(['issues'=>$issues,'filesystems'=>[],'complete'=>true])),'loud'=>count(btrdMonitorGroups(['issues'=>$issues,'filesystems'=>[],'complete'=>true],false))];
  return$r;`);
 assert.deepEqual(out,{unsent:[],announced:[true],groups:0,loud:1});
});

test('progress of a running scrub and balance from the kernel numbers',async()=>{
 const out=await run(`
  $save();$id=$tick('2027-01-02 03:00')[0]['id'];btrdJobMerge($web,$id,fn($j)=>array_replace($j,['state'=>'running']));
  $live=static function()use($web,$id){foreach(btrdJobsLive($web,['active'=>[btrdStateRead($web,'jobs',$id)]])['active']as$j)return$j['live']??null;};
  $text=static fn(string $done,string $percent)=>"Status: running\\nDuration: 0:10:00\\nTime left: 0:14:00\\nTotal to scrub: 10.00GiB\\nBytes scrubbed: $done  ($percent%)\\nRate: 7.00MiB/s\\nError summary: no errors found\\n";
  $r=[];foreach([['0.00B','0.00'],['4.20GiB','42.00'],['10.00GiB','100.00']]as[$done,$percent]){$GLOBALS['scrub']['${A}']=['active'=>true,'text'=>$text($done,$percent)];$r['p'.(int)$percent]=$live();}
  $GLOBALS['scrub']['${A}']=['active'=>true,'text'=>"Status: running\\nDuration: 0:00:00\\n"];$r['nothing']=$live();
  $GLOBALS['scrub']['${A}']=['active'=>false];$r['idle']=$live();
  $save('balance','/mnt/disk2');$at('2027-01-02 04:00');
  $bid='balance-job';btrdStateCas($web,'jobs',$bid,0,['schema'=>1,'type'=>'balance-start','state'=>'running','scope'=>['objects'=>[$refs['/mnt/disk2']],'targets'=>[],'exclusions'=>[]],'stages'=>[]]);
  $chunksOf=static function()use($web,$bid){return btrdJobsLive($web,['active'=>[btrdStateRead($web,'jobs',$bid)]])['active'][0]['live']??null;};
  $GLOBALS['balance']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'expected'=>'12','considered'=>'6','completed'=>'5','owner_job_id'=>null,'state'=>'1'];$r['chunks']=$chunksOf();
  $GLOBALS['balance']=array_replace($GLOBALS['balance'],['running'=>false,'paused'=>true]);$r['paused']=$chunksOf();
  return$r;`);
 const scrub=(done,percent)=>({done,total:'10.00GiB',percent,rate:'7.00MiB/s',left:'0:14:00',kind:'scrub',paused:false,cancelling:false});
 assert.deepEqual(out.p0,scrub('0.00B',0));assert.deepEqual(out.p42,scrub('4.20GiB',42));assert.deepEqual(out.p100,scrub('10.00GiB',100));
 assert.deepEqual(out.nothing,{done:null,total:null,percent:null,rate:null,left:null,kind:'scrub',paused:false,cancelling:false});
 assert.equal(out.idle,null);
 assert.deepEqual(out.chunks,{kind:'balance',done:5,total:12,percent:41,paused:false,cancelling:false});
 assert.equal(out.paused.paused,true);
});

const long=`
 $long=static function(string $type,string $state='running')use($web,&$refs){$ref=['uuid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc','subvol_id'=>'256','path_token'=>btrdPathTokenEncode('data')]+$refs['/mnt/disk1'];unset($ref['kind']);
  btrdStateCas($web,'jobs','long-'.$type,0,['schema'=>1,'type'=>$type,'state'=>$state,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'definition_revision'=>0,'definition_id'=>null,'payload'=>[],'created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);};
 $drop=static function(string $type)use($web){btrdStateDelete($web,'jobs','long-'.$type,btrdStateRead($web,'jobs','long-'.$type)['revision']);};
 $parity=static function()use($array){$array('mdResync="100"'."\\n".'mdResyncPos="5"'."\\n".'mdResyncAction="check"'."\\n");};
 $GLOBALS['ran']=0;$worker=$cron;$worker['handlers']['scrub-start']=function($c,$j){$GLOBALS['ran']++;return btrdOutcome(true,'X',['verified'=>true,'objects'=>[]]);};unset($worker['identity_probe'],$worker['identity_probe_batch'],$worker['job_check'],$worker['job_verifier']);
`;

test('a slot waits for every long job on its disk, queued or running, and for none on another disk',async()=>{
 const out=await run(long+`
  $save();$at('2027-01-02 03:00');$plan=btrdStateRead($web,'maintenance','scrub-${A}');$r=[];
  foreach(['defrag','movedirectory','deletedirectory','archive','convertdirectory','resumeconversion','replication','restore']as$type)foreach(['running','queued']as$state){
   $long($type,$state);$tick();$r[$type.' '.$state]=[$view()['waiting']['reason']??null,count($jobs())];$r['other'][]=btrdPlanWaiting($cron,['fsid'=>'${B}']+$plan);$drop($type);}
  $r['free']=count($tick());return$r;`);
 assert.equal(out.free,1);
 assert.deepEqual(out.other,Array(16).fill(null));
 for(const [key,[reason,jobs]] of Object.entries(out).filter(([k])=>k.includes(' '))){
  assert.equal(jobs,1,key+' queued a run');
  assert.match(reason,new RegExp(key.endsWith('queued')?'is queued':'is running'),key);
 }
});

test('a queued run whose disk got busy before the start goes back to waiting, without failure or notification',async()=>{
 const out=await run(long+`
  $save();$id=$tick('2027-01-02 03:00')[0]['id'];$r=['card'=>$view()['running']];
  $parity();$job=btrdWork($worker,$id);$r['work']=[$job['state'],$job['error'],$GLOBALS['ran']];
  $r['deferred']=[$view()['running'],btrdMaintenanceOutcome($job)];$r['group']=btrdJobGroup($job);
  $tick('2027-01-02 03:05');$r['back']=[$view()['waiting']['reason']??null,$view()['waiting']['since']??null,count($jobs()),$view()['last']];
  $array();$new=$tick('2027-01-02 04:00');$r['again']=[count($new),$new[0]['id']!==$id];
  $r['run']=[btrdWork($worker,$new[0]['id'])['state'],$GLOBALS['ran']];
  btrdMonitorNotifications($web,btrdOverview($web));$r['sent']=count($GLOBALS['sent']);$r['failed']=count(array_filter($jobs(),fn($j)=>$j['state']==='failed'));
  return$r;`);
 assert.equal(out.card,false);
 assert.deepEqual(out.work,['cancelled','SCHEDULE_WAITING',0]);
 assert.deepEqual(out.deferred,[false,null]);
 assert.equal(out.group,'completed');
 assert.deepEqual(out.back,['a parity check is running',Date.parse('2027-01-02T03:00Z')/1000,1,null]);
 assert.deepEqual(out.again,[1,true]);
 assert.deepEqual(out.run,['completed',1]);
 assert.equal(out.sent,0);assert.equal(out.failed,0);
});

test('a queued run that is held for seven days is taken back and missed',async()=>{
 const out=await run(long+`
  $save();$id=$tick('2027-01-02 03:00')[0]['id'];$long('defrag');$tick('2027-01-02 03:01');
  $r=['job'=>btrdStateRead($web,'jobs',$id)['error']??null,'waiting'=>$view()['waiting']['since']??null];
  $tick('2027-01-09 03:00');$r['last']=$view()['last']['code']??null;return$r;`);
 assert.deepEqual(out,{job:'SCHEDULE_WAITING',waiting:Date.parse('2027-01-02T03:00Z')/1000,last:'missed'});
});

test('a slot is not missed while nothing blocks it: the server or the array was off for eight days',async()=>{
 const off=await run(long+`$save();$parity();$tick('2027-01-02 03:00');$array();return[count($tick('2027-01-10 09:00')),$view()['last']];`);
 assert.deepEqual(off,[1,null]);
 const stopped=await run(long+`$save();$array(state:'Stopped');$tick('2027-01-02 03:00');$array();return[count($tick('2027-01-10 09:00')),$view()['last']];`);
 assert.deepEqual(stopped,[1,null]);
});

const scrubbed=(state,u)=>`Status: ${state}\\nDuration: 1:02:03\\nTotal to scrub: 10.00GiB\\nError summary: csum=5\\nCorrected: 0\\nUncorrectable: ${u}\\n`;
const found=`
 $save();$id=$tick('2027-01-02 03:00')[0]['id'];
 btrdStateCas($web,'scrubs','${A}',0,['schema'=>1,'owner_job_id'=>$id,'fsid'=>'${A}','filesystem'=>$refs['/mnt/disk1'],'uncorrectable'=>true]);
 $pass=static function()use($web){$n=count($GLOBALS['sent']);btrdMaintenanceAnnounce($web);btrdMonitorNotifications($web,btrdOverview($web));return array_map(fn($s)=>[$s['-i'],$s['-m']],array_slice($GLOBALS['sent'],$n));};
 $loud=static fn()=>array_values(array_map(fn($i)=>$i['announced']??false,array_filter(btrdOverview($web)['issues'],fn($i)=>$i['code']==='SCRUB_UNCORRECTABLE')));
`;

test('a cancelled scrub with uncorrectable errors is an alert, and counts as said only once it was sent',async()=>{
 const out=await run(found+`
  $finish($id,['state'=>'cancelled'],[],"${scrubbed('aborted',5)}");$r=['before'=>$loud()];
  $GLOBALS['notify_exit']=1;btrdMaintenanceAnnounce($web);$r['failed_send']=$loud();$GLOBALS['notify_exit']=0;
  $r['sent']=$pass();$r['after']=$loud();$r['again']=$pass();return$r;`);
 assert.deepEqual(out.before,[false]);assert.deepEqual(out.failed_send,[false]);
 assert.deepEqual(out.sent.map(s=>s[0]),['normal','alert']);assert.match(out.sent[1][1],/Uncorrectable errors found/);
 assert.deepEqual(out.after,[true]);assert.deepEqual(out.again,[]);
});

test('uncorrectable errors found while notifications were off are sent when they are on again',async()=>{
 const out=await run(found+`
  btrdStateCas($web,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);
  $finish($id,['state'=>'completed','warning'=>'SCRUB_UNCORRECTABLE'],[],"${scrubbed('finished',5)}");
  btrdMaintenanceAnnounce($web);$r=['off'=>count($GLOBALS['sent'])];
  $row=btrdStateRead($web,'preferences','alerts');btrdStateCas($web,'preferences','alerts',$row['revision'],['schema'=>1,'notifications_enabled'=>true]);
  $r['on']=$pass();return$r;`);
 assert.equal(out.off,0);
 assert.equal(out.on.length,1);assert.equal(out.on[0][0],'alert');assert.match(out.on[0][1],/uncorrectable errors/);
});

test('with the scrub and balance notifications off a failed run is still reported',async()=>{
 const out=await run(`
  btrdStateCas($web,'preferences','notices',0,['schema'=>1,'maintenance_notices'=>false]);
  $save('balance');$id=$tick('2027-01-02 03:00')[0]['id'];$finish($id,['state'=>'failed','error'=>'NO_SPACE']);
  btrdMaintenanceAnnounce($web);btrdMonitorNotifications($web,btrdOverview($web));return array_column($GLOBALS['sent'],'-s');`);
 assert.deepEqual(out,['BTRFS Jobs: Warning']);
});

test('mixed block groups: the advice says why, and nothing is queued',async()=>{
 const out=await run(`
  $GLOBALS['usage']=[[['flags'=>'5','total_bytes'=>(string)(99*${GIB}),'used_bytes'=>(string)(50*${GIB})]],$disk(99)];
  $save('balance');$q=$tick('2027-01-02 03:00');return[count($q),$view()['last']['text']??null];`);
 assert.equal(out[0],0);assert.match(out[1],/share their block groups/);
});

test('a balance that moved nothing is not repeated while the numbers stay, and the advice only says may',async()=>{
 const out=await run(`
  $d=static function(int $used)use($space,$disk){$r=['complete'=>true,'spaces'=>$space(99,$used),'devices'=>$disk(99)];$r['spaces'][0]+=['kind'=>'Data','profile'=>'single'];return explode(':',btrdBalanceAdvice($r)['text'])[0];};
  $r=['texts'=>[$d(40),$d(60)]];
  $GLOBALS['usage']=[$space(99,85),$disk(99)];$save('balance');$id=$tick('2027-01-02 03:00')[0]['id'];$finish($id,['state'=>'completed'],['native'=>['moved'=>'0']]);
  $r['same']=count($tick('2027-02-02 03:00'));$r['text']=$view()['last']['text'];$r['still']=count($tick('2027-03-02 03:00'));
  $GLOBALS['usage']=[$space(99,70),$disk(99)];btrdRefresh($web,null,0);$r['changed']=count($tick('2027-04-02 03:00'));
  return$r;`);
 assert.deepEqual(out.texts,['A balance is needed','A balance may help']);
 assert.equal(out.same,0);assert.match(out.text,/would not help, the last one moved nothing/);assert.equal(out.still,0);assert.equal(out.changed,1);
});

test('a balance that was paused for two days still has its finish, after a cancel or an array stop',async()=>{
 const paused=`
  $save('balance');$id=$tick('2027-01-02 03:00')[0]['id'];$finish($id,['state'=>'completed'],['paused'=>true]);btrdMaintenanceAnnounce($web);
  $ref=$refs['/mnt/disk1'];btrdStateCas($web,'balances','${A}',0,['schema'=>1,'fsid'=>'${A}','owner_job_id'=>$id,'active_job_id'=>$id,'filesystem'=>$ref,'filters'=>btrdBalanceFilters(BTRD_PLAN_BALANCE),'paused'=>true,'status'=>'paused','tag'=>str_repeat('a',32)]);
  $GLOBALS['balance']=['known'=>true,'active'=>true,'running'=>false,'paused'=>true,'expected'=>'10','considered'=>'4','completed'=>'4','owner_job_id'=>$id,'state'=>'0'];
  $at('2027-01-04 12:00');$n=count($GLOBALS['sent']);
 `;
 const stop=await run(paused+`btrdBalanceStop($cron);btrdMaintenanceAnnounce($web);return array_column(array_slice($GLOBALS['sent'],$n),'-m');`);
 assert.equal(stop.length,1);assert.match(stop[0],/Stopped by array stop/);
 const cancel=await run(paused+`
  $in=btrdApiIntent($web,['action'=>'balance-cancel','ref'=>$ref]);$review=btrdHttpMutation('review',['action'=>'balance-cancel','ref'=>$ref],$web);
  $job=btrdEnqueue($web,'balance-cancel',['scope'=>$in['scope'],'definition_revision'=>0,'request_id'=>substr($review['token'],0,48),'payload'=>$in['request'],'review'=>$review['token'],'client_hash'=>hash('sha256',$review['token'])]);
  unset($web['identity_probe'],$web['identity_probe_batch'],$web['job_check'],$web['job_verifier']);btrdWork($web,$job['id']);btrdMaintenanceAnnounce($web);
  return array_column(array_slice($GLOBALS['sent'],$n),'-m');`);
 assert.equal(cancel.length,1);assert.match(cancel[0],/Cancelled/);
});

test('a cancelled or array-stopped balance that moved nothing does not count as an empty run',async()=>{
 for(const extra of [`['state'=>'cancelled']`,`['state'=>'cancelled','stopped_by'=>'array-stop']`]){
  const out=await run(`
   $GLOBALS['usage']=[$space(99,85),$disk(99)];$save('balance');$id=$tick('2027-01-02 03:00')[0]['id'];$finish($id,${extra},['native'=>['moved'=>'0']]);
   return[count($tick('2027-02-02 03:00')),isset($cursor('balance')['idle'])];`);
  assert.deepEqual(out,[1,false],extra);
 }
});

test('the days a server was off do not count: missed after seven days from the last start',async()=>{
 const out=await run(long+`
  $save();$parity();$tick('2027-01-02 03:00');
  btrdStateCas($web,'runtime','stop',0,['schema'=>1,'stopped'=>false,'changed'=>strtotime('2027-01-10 09:00 UTC')]);
  $tick('2027-01-10 09:01');$r=['boot'=>[$view()['waiting']!==null,$view()['last']]];
  $tick('2027-01-17 08:59');$r['before']=$view()['last'];$tick('2027-01-17 09:00');$r['after']=$view()['last']['code']??null;return$r;`);
 assert.deepEqual(out,{boot:[true,null],before:null,after:'missed'});
});

test('a balance slot whose plan is refused writes nothing on the next pass',async()=>{
 const out=await run(`
  $save('balance');$cron['capabilities']['balance-start']=false;
  $tick=static function(string $when)use(&$cron,$at){$at($when);btrdPlanTick($cron,$GLOBALS['btrd_test_now']);};
  $tick('2027-01-02 03:00');$first=$cursor('balance');$GLOBALS['usage']=[$space(99,49),$disk(99)];$tick('2027-01-02 03:01');
  return[$view()['waiting']!==null,isset($first['numbers']),$cursor('balance')['revision']-$first['revision'],count($jobs())];`);
 assert.deepEqual(out,[true,false,0,0]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const helper='verified balance helper';
const digest=createHash('sha256').update(helper).digest('hex');
const mountinfo=`30 1 0:40 / /mnt/disk1 rw - btrfs /dev/sda1 rw\n`;
const baseFixture={
  files:{'/proc/self/mountinfo':mountinfo,'/helper':helper},
  settings:{auth:web},
};

const setup=`
  $ctx['native_helper']='/helper';
  $ctx['helper_sha256']='${digest}';
  $ctx['capabilities']['balance-status']=true;
  $ctx['capabilities']['balance-start']=true;
  $ctx['capabilities']['balance-pause']=true;
  $ctx['capabilities']['balance-resume']=true;
  $ctx['capabilities']['balance-cancel']=true;
  $ctx['capabilities']['scrub-status']=true;
  $ctx['paths']['maintenance_config']='/dynamix.cfg';
  $GLOBALS['sim_bal']=['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'0','considered'=>'0','completed'=>'0','owner_job_id'=>null,'state'=>'0'];
  $GLOBALS['sim_diag']=['schema'=>1,'complete'=>true,'readonly'=>false,'counters_reset'=>false,'fsid'=>'${A}','expected_devices'=>'1','platform'=>['kernel'=>'6.12.0','btrfs_progs'=>'btrfs-progs v6.11','known'=>true],'spaces'=>[],'devices'=>[],'maintenance'=>['balance'=>['known'=>true,'active'=>false],'scrub'=>['known'=>true,'active'=>false],'replace'=>['known'=>true,'active'=>false]]];
  $GLOBALS['sim_scrub']=['exit'=>0,'kernel_active'=>false,'output_base64'=>base64_encode("scrub status for ${A}\\n\\tfinished\\n")];
  $GLOBALS['sim_calls']=[];
  $GLOBALS['sim_exec_override']=null;
  $ctx['process']=static function(array $argv,string $input,array $opts=[]):array{
    $req=json_decode($input,true);$op=$req['operation'];$GLOBALS['sim_calls'][]=['op'=>$op,'payload'=>$req['payload']??[],'timeout'=>$opts['timeout']??null];
    $ok=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
    if(is_callable($GLOBALS['sim_exec_override'])){$over=($GLOBALS['sim_exec_override'])($op,$req,$ok,$opts);if($over!==null)return$over;}
    if($op==='identity')return$ok(['identity'=>['fsid'=>'${A}','uuid'=>'${A}','subvol_id'=>'5','mount_id'=>'30','ino'=>'256','ro'=>false]]);
    if($op==='list')return$ok(['complete'=>true,'subvolumes'=>[],'default_subvol_id'=>'5']);
    if($op==='diagnostics'){
      $d=$GLOBALS['sim_diag'];
      $d['maintenance']['balance']=['known'=>$GLOBALS['sim_bal']['known'],'active'=>$GLOBALS['sim_bal']['active'],'running'=>$GLOBALS['sim_bal']['running'],'paused'=>$GLOBALS['sim_bal']['paused'],'pause_requested'=>$GLOBALS['sim_bal']['pause_requested'],'cancel_requested'=>$GLOBALS['sim_bal']['cancel_requested'],'expected'=>$GLOBALS['sim_bal']['expected'],'considered'=>$GLOBALS['sim_bal']['considered'],'completed'=>$GLOBALS['sim_bal']['completed'],'state'=>$GLOBALS['sim_bal']['state']];
      return$ok($d);
    }
    if($op==='scrub-status')return$ok($GLOBALS['sim_scrub']);
    if($op==='balance-status')return$ok($GLOBALS['sim_bal']);
    if($op==='balance-start'){
      $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'3','completed'=>'3','owner_job_id'=>$req['payload']['job_id'],'state'=>'1'];
      return$ok(['exit'=>0,'outcome'=>'completed','errno'=>0,'state_after_ioctl'=>'0']+$GLOBALS['sim_bal']);
    }
    if($op==='balance-pause'){
      // Real Linux paused state: active=true, state="0", running=false, paused=true
      $GLOBALS['sim_bal']['running']=false;$GLOBALS['sim_bal']['paused']=true;$GLOBALS['sim_bal']['pause_requested']=false;$GLOBALS['sim_bal']['state']='0';
      return$ok(['exit'=>0]+$GLOBALS['sim_bal']);
    }
    if($op==='balance-resume'){
      $GLOBALS['sim_bal']=['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'12','completed'=>'12','owner_job_id'=>null,'state'=>'0'];
      return$ok(['exit'=>0,'outcome'=>'completed','errno'=>0,'state_after_ioctl'=>'0']+$GLOBALS['sim_bal']);
    }
    if($op==='balance-cancel'){
      // release: never touches the balance; reports the owner only while the kernel carries its tag
      if(($req['payload']['release']??false)===true){$owner=$req['payload']['owner_job_id'];return$ok(['exit'=>0]+array_replace($GLOBALS['sim_bal'],['owner_job_id'=>$GLOBALS['sim_bal']['active']&&$GLOBALS['sim_bal']['owner_job_id']===$owner?$owner:null]));}
      $GLOBALS['sim_bal']=['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'4','completed'=>'4','owner_job_id'=>null,'state'=>'0'];
      return$ok(['exit'=>0]+$GLOBALS['sim_bal']);
    }
    return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'OP_UNEXPECTED','message'=>$op]];
  };
  $ctx=btrdRegisterHandlers($ctx);
  $inv=btrdInventory($ctx);
  $fsState=$inv['filesystems'][0];
  $ref=$fsState['root_ref'];
  $fsRoot=$fsState['root'];
`;

const run=(script,extra=baseFixture)=>scenario(setup+script,extra);

test('BTRDApi includes balance_status in read allowlist, enforces auth/method/CSRF, and gates capability',async()=>{
  const api=readFileSync(new URL('../../src/backend/BTRDApi.php',import.meta.url),'utf8');
  assert.match(api,/'balance_status'/);
  const out=await run(`
    $err=static function(callable $fn):string{try{$fn();return'OK';}catch(BTRDException $e){return$e->errorCode;}};
    $noAuth=$ctx;$noAuth['auth']=['authenticated'=>false,'method'=>'POST','csrf_valid'=>true,'session_id'=>'web'];
    $badMethod=$ctx;$badMethod['auth']=['authenticated'=>true,'method'=>'GET','csrf_valid'=>true,'session_id'=>'web'];
    $badCsrf=$ctx;$badCsrf['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>false,'session_id'=>'web'];
    $noCap=$ctx;$noCap['capabilities']['balance-status']=false;
    return[
      'no_auth'=>$err(fn()=>btrdHttpRead('balance_status',['ref'=>$ref],$noAuth)),
      'bad_method'=>$err(fn()=>btrdHttpRead('balance_status',['ref'=>$ref],$badMethod)),
      'bad_csrf'=>$err(fn()=>btrdHttpRead('balance_status',['ref'=>$ref],$badCsrf)),
      'no_cap'=>$err(fn()=>btrdHttpRead('balance_status',['ref'=>$ref],$noCap)),
      'ok'=>btrdHttpRead('balance_status',['ref'=>$ref],$ctx),
    ];
  `);
  assert.equal(out.no_auth,'AUTH_REQUIRED');
  assert.equal(out.bad_method,'METHOD_NOT_ALLOWED');
  assert.equal(out.bad_csrf,'CSRF_INVALID');
  assert.equal(out.no_cap,'CAPABILITY_UNAVAILABLE');
  assert.equal(out.ok.known,true);
  assert.equal(out.ok.active,false);
  assert.equal(out.ok.owned_by_director,false);
});

test('strict balance filter validation and stray balance payload rejection on non-start actions',async()=>{
  const out=await run(`
    $ok=static fn(array $in)=>btrdBalanceFilters($in);
    $bad=static function(array $in):string{try{btrdBalanceFilters($in);return'OK';}catch(BTRDException $e){return$e->errorCode;}};
    $intentErr=static function(string $act,array $extra)use($ctx,$ref):string{try{btrdApiIntent($ctx,['action'=>$act,'ref'=>$ref]+$extra);return'OK';}catch(BTRDException $e){return$e->errorCode;}};
    return[
      'empty_preset'=>$ok(['preset'=>'empty','dusage'=>0,'musage'=>null,'limit'=>null,'full_balance'=>false]),
      'light'=>$ok(['preset'=>'light','dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false]),
      'bounds'=>$ok(['dusage'=>100,'musage'=>0,'limit'=>10000,'full_balance'=>false]),
      'limit_min'=>$ok(['limit'=>1]),
      'full_only'=>$ok(['full_balance'=>true,'dusage'=>null,'musage'=>null,'limit'=>null]),
      'empty_refused'=>$bad([]),
      'null_refused'=>$bad(['dusage'=>null,'musage'=>null,'limit'=>null,'full_balance'=>false]),
      'full_conflict'=>$bad(['full_balance'=>true,'dusage'=>15]),
      'dusage_high'=>$bad(['dusage'=>101]),
      'dusage_neg'=>$bad(['dusage'=>-1]),
      'musage_float'=>$bad(['musage'=>10.5]),
      'dusage_str'=>$bad(['dusage'=>'15']),
      'dusage_bool'=>$bad(['dusage'=>true]),
      'limit_zero'=>$bad(['limit'=>0]),
      'limit_high'=>$bad(['limit'=>10001]),
      'full_str'=>$bad(['full_balance'=>'true']),
      'unknown_convert'=>$bad(['dusage'=>10,'dconvert'=>'raid1']),
      'unknown_mconvert'=>$bad(['musage'=>10,'mconvert'=>'raid1']),
      'unknown_force'=>$bad(['dusage'=>10,'force'=>true]),
      'unknown_flag'=>$bad(['dusage'=>10,'args'=>'-f']),
      'bad_preset'=>$bad(['preset'=>'force','dusage'=>10]),
      'stray_pause'=>$intentErr('balance-pause',['balance'=>['dusage'=>10]]),
      'stray_resume'=>$intentErr('balance-resume',['balance'=>[]]),
      'stray_cancel'=>$intentErr('balance-cancel',['balance'=>['full_balance'=>true]]),
    ];
  `);
  assert.deepEqual(out.empty_preset,{dusage:0,musage:null,limit:null,full_balance:false});
  assert.deepEqual(out.light,{dusage:15,musage:null,limit:10,full_balance:false});
  assert.deepEqual(out.bounds,{dusage:100,musage:0,limit:10000,full_balance:false});
  assert.deepEqual(out.limit_min,{dusage:null,musage:null,limit:1,full_balance:false});
  assert.deepEqual(out.full_only,{dusage:null,musage:null,limit:null,full_balance:true});
  for(const key of ['empty_refused','null_refused','full_conflict','dusage_high','dusage_neg','musage_float','dusage_str','dusage_bool','limit_zero','limit_high','full_str','unknown_convert','unknown_mconvert','unknown_force','unknown_flag','bad_preset','stray_pause','stray_resume','stray_cancel']){
    assert.equal(out[key],'INVALID_INPUT',key);
  }
});

test('balance plan enforces filesystem scope, diagnostics, readonly, external scrub, busy, capability, and Unraid schedule warning',async()=>{
  const out=await run(`
    $subRef=['fsid'=>'${A}','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'257','path_token'=>btrdPathTokenEncode('sub'),'mount_identity'=>$ref['mount_identity']];
    $subScope=['objects'=>[$subRef],'targets'=>[],'exclusions'=>[]];
    $fsScope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
    $filters=['dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false];
    $r=[];
    $r['subvol']=btrdBalancePlan($ctx,'start',$subScope,$filters)['code'];
    $GLOBALS['sim_diag']['complete']=false;
    $r['incomplete']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_diag']['complete']=true;
    $GLOBALS['sim_diag']['readonly']=true;
    $r['readonly']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_diag']['readonly']=false;
    $GLOBALS['sim_scrub']['kernel_active']=true;
    $r['scrub_busy']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_scrub']['kernel_active']=false;
    // External scrub detected solely via diagnostics maintenance.scrub even when scrub-status reports SCRUB_STATE_MISSING
    $GLOBALS['sim_diag']['maintenance']['scrub']=['known'=>true,'active'=>true];
    $GLOBALS['sim_exec_override']=static fn(string $op)=>$op==='scrub-status'?['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'SCRUB_STATE_MISSING','message'=>'missing']]:null;
    $r['ext_scrub_busy']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_exec_override']=null;
    $GLOBALS['sim_diag']['maintenance']['scrub']=['known'=>true,'active'=>false];
    $GLOBALS['sim_diag']['maintenance']['replace']=['known'=>true,'active'=>true];
    $r['replace_busy']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_diag']['maintenance']['replace']=['known'=>true,'active'=>false];
    $GLOBALS['sim_bal']['active']=true;$GLOBALS['sim_bal']['running']=true;$GLOBALS['sim_bal']['owner_job_id']=null;
    $r['bal_busy']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $r['ext_pause']=btrdBalancePlan($ctx,'pause',$fsScope)['code'];
    $r['ext_resume']=btrdBalancePlan($ctx,'resume',$fsScope)['code'];
    $r['ext_cancel']=btrdBalancePlan($ctx,'cancel',$fsScope)['code'];
    $GLOBALS['sim_bal']['active']=false;$GLOBALS['sim_bal']['running']=false;
    $r['idle_pause']=btrdBalancePlan($ctx,'pause',$fsScope)['code'];
    $r['idle_resume']=btrdBalancePlan($ctx,'resume',$fsScope)['code'];
    $r['idle_cancel']=btrdBalancePlan($ctx,'cancel',$fsScope)['code'];
    $oldKernel=$GLOBALS['sim_diag']['platform'];
    $GLOBALS['sim_diag']['platform']=['kernel'=>'3.19.0','btrfs_progs'=>'btrfs-progs v6.11','known'=>true];
    $r['old_kernel']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_diag']['platform']=['kernel'=>null,'btrfs_progs'=>null,'known'=>false];
    $r['unknown_platform']=btrdBalancePlan($ctx,'start',$fsScope,$filters)['code'];
    $GLOBALS['sim_diag']['platform']=$oldKernel;
    $noCap=$ctx;$noCap['capabilities']['balance-start']=false;
    $r['no_cap']=btrdBalancePlan($noCap,'start',$fsScope,$filters)['code'];
    file_put_contents('/dynamix.cfg',"[balance_disk1]\\nmode=\\"2\\"\\nhour=\\"3\\"\\n");
    $planned=btrdBalancePlan($ctx,'start',$fsScope,$filters);
    $r['planned_ok']=$planned['ok'];
    $r['schedule_warning']=$planned['evidence']['schedule_warning'];
    $r['filter_summary']=$planned['evidence']['filter_summary'];
    return$r;
  `);
  assert.equal(out.subvol,'FILESYSTEM_SCOPE_REQUIRED');
  assert.equal(out.incomplete,'DIAGNOSTICS_INCOMPLETE');
  assert.equal(out.readonly,'FILESYSTEM_READONLY');
  assert.equal(out.scrub_busy,'MAINTENANCE_BUSY');
  assert.equal(out.ext_scrub_busy,'MAINTENANCE_BUSY');
  assert.equal(out.replace_busy,'MAINTENANCE_BUSY');
  assert.equal(out.bal_busy,'MAINTENANCE_BUSY');
  assert.equal(out.ext_pause,'PROCESS_OWNERSHIP_UNPROVEN');
  assert.equal(out.ext_resume,'PROCESS_OWNERSHIP_UNPROVEN');
  assert.equal(out.ext_cancel,'PROCESS_OWNERSHIP_UNPROVEN');
  assert.equal(out.idle_pause,'BALANCE_NOT_RUNNING');
  assert.equal(out.idle_resume,'BALANCE_NOT_PAUSED');
  assert.equal(out.idle_cancel,'BALANCE_NOT_RUNNING');
  assert.equal(out.old_kernel,'CAPABILITY_UNAVAILABLE');
  assert.equal(out.unknown_platform,'CAPABILITY_UNAVAILABLE');
  assert.equal(out.no_cap,'CAPABILITY_UNAVAILABLE');
  assert.equal(out.planned_ok,true);
  assert.equal(out.schedule_warning,'Unraid already has an active balance schedule for this pool. Avoid overlapping runs.');
  assert.deepEqual(out.filter_summary,{data:'usage=15,limit=10',metadata:'Not modified'});
});

test('the balances record keeps the tag of a balance, and every look at it takes the mark along',async()=>{
  const out=await run(`
    $filters=['dusage'=>15,'musage'=>null,'limit'=>null,'full_balance'=>false];
    $review=btrdHttpMutation('review',['action'=>'balance-start','ref'=>$ref,'balance'=>$filters],$ctx);
    $GLOBALS['sim_exec_override']=static function(string $op,array $req,callable $ok){
      if($op!=='balance-start')return null;
      $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>false,'paused'=>true,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'3','completed'=>'3','owner_job_id'=>$req['payload']['job_id'],'state'=>'0'];
      return$ok(['exit'=>0,'outcome'=>'paused']+$GLOBALS['sim_bal']);
    };
    $ctx['drain_start']=static fn()=>[];
    $in=btrdApiIntent($ctx,['action'=>'balance-start','ref'=>$ref,'balance'=>$filters]);
    $job=btrdEnqueue($ctx,'balance-start',['scope'=>$in['scope'],'definition_revision'=>0,'request_id'=>substr($review['token'],0,48),'payload'=>$in['request'],'review'=>$review['token'],'client_hash'=>hash('sha256',$review['token'])]);
    btrdWork($ctx,$job['id']);
    $record=btrdStateRead($ctx,'balances','${A}');
    $GLOBALS['sim_calls']=[];
    btrdBalanceStatus($ctx,$fsState);btrdBalanceRelease($ctx,$fsState);
    $started=null;
    return ['job'=>$job['id'],'tag'=>$record['tag']??null,'calls'=>array_map(static fn($call)=>[$call['op'],$call['payload']['mark']??null],$GLOBALS['sim_calls'])];
  `);
  assert.match(out.tag??'',/^[0-9a-f]{32}$/,JSON.stringify(out));
  const mark=out.job+' '+out.tag;
  assert.deepEqual(out.calls,[['balance-status',mark],['balance-cancel',mark]]);
});

test('Director-owned balance lifecycle: exit-0 pause/cancel, filter tampering, wrong-state guards, resume, cancel, recovery',async()=>{
  const out=await run(`
    $fsScope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
    $filters=['dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false];
    $review=btrdHttpMutation('review',['action'=>'balance-start','ref'=>$ref,'balance'=>$filters],$ctx);
    // Tampering filter between review and execute must fail REVIEW_SCOPE_CHANGED
    $tamperedErr='';
    try{
      btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'balance-start','payload'=>['action'=>'balance-start','ref'=>$ref,'balance'=>['dusage'=>50,'musage'=>null,'limit'=>10,'full_balance'=>false]]],$ctx);
      $tamperedErr='OK';
    }catch(BTRDException $e){$tamperedErr=$e->errorCode;}

    // Real Linux kernel: balance-start exits 0 with outcome=paused and state='0'
    $GLOBALS['sim_exec_override']=static function(string $op,array $req,callable $ok){
      if($op==='balance-start'){
        $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>false,'paused'=>true,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'3','completed'=>'3','owner_job_id'=>$req['payload']['job_id'],'state'=>'0'];
        return$ok(['exit'=>0,'outcome'=>'paused','errno'=>125,'state_after_ioctl'=>'2']+$GLOBALS['sim_bal']);
      }
      return null;
    };
    $ctx['drain_start']=static fn()=>[];
    $enq=static function(string $act,array $rev,array $extra=[])use($ctx,$ref){
      $in=btrdApiIntent($ctx,['action'=>$act,'ref'=>$ref]+$extra);
      return btrdEnqueue($ctx,$act,['scope'=>$in['scope'],'definition_revision'=>0,'request_id'=>substr($rev['token'],0,48),'payload'=>$in['request'],'review'=>$rev['token'],'client_hash'=>hash('sha256',$rev['token'])]);
    };
    $startJob=$enq('balance-start',$review,['balance'=>$filters]);
    $startDone=btrdWork($ctx,$startJob['id']);
    $startResultCode=null;foreach($startDone['stages']as$s)if($s['name']==='result')$startResultCode=isset($s['evidence']['paused'])?'BALANCE_PAUSED':null;
    $afterStartStatus=btrdBalanceStatus($ctx,$fsState);
    $afterStartRec=btrdStateReadOptional($ctx,'balances','${A}');

    // Wrong-state: cannot pause already paused
    $pauseWhilePaused=btrdBalancePlan($ctx,'pause',$fsScope)['code'];
    // Resume from paused completes cleanly
    $GLOBALS['sim_exec_override']=null;
    $resumeReview=btrdHttpMutation('review',['action'=>'balance-resume','ref'=>$ref],$ctx);
    $resumeJob=$enq('balance-resume',$resumeReview);
    $resumeDone=btrdWork($ctx,$resumeJob['id']);
    $afterResumeStatus=btrdBalanceStatus($ctx,$fsState);

    // Real Linux kernel: balance-start exits 0 with outcome=cancelled
    $cancelStartRev=btrdHttpMutation('review',['action'=>'balance-start','ref'=>$ref,'balance'=>$filters],$ctx);
    $GLOBALS['sim_exec_override']=static function(string $op,array $req,callable $ok){
      if($op==='balance-start'){
        $GLOBALS['sim_bal']=['known'=>true,'active'=>false,'running'=>false,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'4','completed'=>'4','owner_job_id'=>null,'state'=>'0'];
        return$ok(['exit'=>0,'outcome'=>'cancelled','errno'=>125,'state_after_ioctl'=>'4']+$GLOBALS['sim_bal']);
      }
      return null;
    };
    $cancelStartJob=$enq('balance-start',$cancelStartRev,['balance'=>$filters]);
    $cancelStartDone=btrdWork($ctx,$cancelStartJob['id']);
    $cancelStartRec=btrdStateReadOptional($ctx,'balances','${A}');
    $cancelStartCancelled=false;foreach($cancelStartDone['stages']as$s)if($s['name']==='result'&&($s['evidence']['cancelled']??false)===true)$cancelStartCancelled=true;

    // Now test running -> pause -> cancel (real Linux paused state='0')
    $GLOBALS['sim_exec_override']=null;
    $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'10','considered'=>'2','completed'=>'2','owner_job_id'=>'owner-ctl','state'=>'1'];
    $oldRec=btrdStateReadOptional($ctx,'balances','${A}');
    btrdStateCas($ctx,'balances','${A}',$oldRec['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>'owner-ctl','active_job_id'=>'owner-ctl','filesystem'=>$ref,'filters'=>$filters,'paused'=>false,'status'=>'running']);
    $resumeWhileRunning=btrdBalancePlan($ctx,'resume',$fsScope)['code'];
    $pauseRev=btrdHttpMutation('review',['action'=>'balance-pause','ref'=>$ref],$ctx);
    $pauseJob=$enq('balance-pause',$pauseRev);
    $pauseDone=btrdWork($ctx,$pauseJob['id']);
    $pausedRec=btrdStateReadOptional($ctx,'balances','${A}');
    $cancelRev=btrdHttpMutation('review',['action'=>'balance-cancel','ref'=>$ref],$ctx);
    $cancelJob=$enq('balance-cancel',$cancelRev);
    $cancelDone=btrdWork($ctx,$cancelJob['id']);
    $afterCancelStatus=btrdBalanceStatus($ctx,$fsState);

    // Crash recovery check: running balance blocks acknowledge, paused/idle allows
    $recRevStart=btrdHttpMutation('review',['action'=>'balance-start','ref'=>$ref,'balance'=>$filters],$ctx);
    $recJob=$enq('balance-start',$recRevStart,['balance'=>$filters]);
    $recJob['state']='recovery_required';$recJob['error']='INTERRUPTED_EXECUTION';btrdJobSave($ctx,$recJob);
    // The interrupted start had claimed the record.
    $claimed=btrdStateRead($ctx,'balances','${A}');
    btrdStateCas($ctx,'balances','${A}',$claimed['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>$recJob['id'],'active_job_id'=>$recJob['id'],'filesystem'=>$ref,'filters'=>$filters,'paused'=>false,'status'=>'running']);
    $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'10','considered'=>'5','completed'=>'5','owner_job_id'=>$recJob['id'],'state'=>'1'];
    $recRev=btrdRecoveryReview($ctx,$recJob['id']);
    $ackRunning='';
    try{btrdRecoveryAcknowledge($ctx,$recJob['id'],$recRev['token']);$ackRunning='OK';}catch(BTRDException $e){$ackRunning=$e->errorCode;}
    $GLOBALS['sim_bal']['running']=false;$GLOBALS['sim_bal']['paused']=true;$GLOBALS['sim_bal']['state']='0';
    $recRev2=btrdRecoveryReview($ctx,$recJob['id']);
    $ackPaused=btrdRecoveryAcknowledge($ctx,$recJob['id'],$recRev2['token']);

    return[
      'tampered'=>$tamperedErr,
      'review_summary'=>$review['summary'],
      'start_state'=>$startDone['state'],
      'start_result_code'=>$startResultCode,
      'after_start_owned'=>$afterStartStatus['owned_by_director'],
      'after_start_paused'=>$afterStartStatus['paused'],
      'after_start_rec_paused'=>$afterStartRec['paused']??null,
      'after_start_rec_status'=>$afterStartRec['status']??null,
      'pause_while_paused'=>$pauseWhilePaused,
      'resume_state'=>$resumeDone['state'],
      'after_resume_active'=>$afterResumeStatus['active'],
      'after_resume_owned'=>$afterResumeStatus['owned_by_director'],
      'cancel_start_state'=>$cancelStartDone['state'],
      'cancel_start_cancelled'=>$cancelStartCancelled,
      'cancel_start_rec_status'=>$cancelStartRec['status']??null,
      'resume_while_running'=>$resumeWhileRunning,
      'pause_state'=>$pauseDone['state'],
      'paused_rec_status'=>$pausedRec['status']??null,
      'cancel_state'=>$cancelDone['state'],
      'after_cancel_active'=>$afterCancelStatus['active'],
      'ack_running'=>$ackRunning,
      'ack_paused_state'=>$ackPaused['state'],
    ];
  `);
  assert.equal(out.tampered,'REVIEW_SCOPE_CHANGED');
  assert.equal(out.review_summary.filter_summary.data,'usage=15,limit=10');
  assert.equal(out.start_state,'completed');
  assert.equal(out.start_result_code,'BALANCE_PAUSED');
  assert.equal(out.after_start_owned,true);
  assert.equal(out.after_start_paused,true);
  assert.equal(out.after_start_rec_paused,true);
  assert.equal(out.after_start_rec_status,'paused');
  assert.equal(out.pause_while_paused,'BALANCE_NOT_RUNNING');
  assert.equal(out.resume_state,'completed');
  assert.equal(out.after_resume_active,false);
  assert.equal(out.after_resume_owned,false);
  assert.equal(out.cancel_start_state,'cancelled');
  assert.equal(out.cancel_start_cancelled,true);
  assert.equal(out.cancel_start_rec_status,'cancelled');
  assert.equal(out.resume_while_running,'BALANCE_NOT_PAUSED');
  assert.equal(out.pause_state,'completed');
  assert.equal(out.paused_rec_status,'paused');
  assert.equal(out.cancel_state,'completed');
  assert.equal(out.after_cancel_active,false);
  assert.equal(out.ack_running,'BALANCE_STOP_UNVERIFIED');
  assert.equal(out.ack_paused_state,'cancelled');
});

test('balance error catch clears MAINTENANCE_BUSY claim, restores paused on resume failure, and btrdHistory pins balance jobs',async()=>{
  const out=await run(`
    $filters=['dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false];
    $oldClock=($ctx['clock'])();
    $enq=static function(string $act,array $extra=[])use($ctx,$ref){
      $rev=btrdHttpMutation('review',['action'=>$act,'ref'=>$ref]+$extra,$ctx);
      $in=btrdApiIntent($ctx,['action'=>$act,'ref'=>$ref]+$extra);
      return btrdEnqueue($ctx,$act,['scope'=>$in['scope'],'definition_revision'=>0,'request_id'=>substr($rev['token'],0,48),'payload'=>$in['request'],'review'=>$rev['token'],'client_hash'=>hash('sha256',$rev['token'])]);
    };

    // 1. balance-start fails with EINPROGRESS/MAINTENANCE_BUSY while an external balance is now active
    $busyJob=$enq('balance-start',['balance'=>$filters]);
    $GLOBALS['sim_exec_override']=static function(string $op){
      if($op==='balance-start'){
        $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'9','considered'=>'1','completed'=>'1','owner_job_id'=>null,'state'=>'1'];
        return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'MAINTENANCE_BUSY','message'=>'busy']];
      }
      return null;
    };
    $busyDone=btrdWork($ctx,$busyJob['id']);
    $busyRec=btrdStateReadOptional($ctx,'balances','${A}');

    // 2. balance-resume fails while kernel balance stays paused -> restores balances/<fsid> to paused
    $GLOBALS['sim_exec_override']=null;
    $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>false,'paused'=>true,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'12','considered'=>'3','completed'=>'3','owner_job_id'=>'owner-keep','state'=>'0'];
    btrdStateCas($ctx,'balances','${A}',$busyRec['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>'owner-keep','active_job_id'=>'owner-keep','filesystem'=>$ref,'filters'=>$filters,'paused'=>true,'status'=>'paused']);
    $resFailJob=$enq('balance-resume');
    $GLOBALS['sim_exec_override']=static function(string $op){
      if($op==='balance-resume')return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'BALANCE_FAILED','message'=>'failed']];
      return null;
    };
    $resFailDone=btrdWork($ctx,$resFailJob['id']);
    $resFailRec=btrdStateReadOptional($ctx,'balances','${A}');

    // 3. History delete & expire must pin balances owner_job_id and active_job_id
    $ownerJob=['schema'=>1,'type'=>'balance-start','state'=>'completed','definition_revision'=>0,'definition_id'=>null,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'request_id'=>'req-own','request_hash'=>hash('sha256','own'),'authorization'=>['kind'=>'review','action'=>'balance-start'],'owner'=>'session:abc','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];
    $activeJob=$ownerJob;$activeJob['type']='balance-resume';$activeJob['request_id']='req-act';$activeJob['request_hash']=hash('sha256','act');
    $unpinnedJob=$ownerJob;$unpinnedJob['request_id']='req-old';$unpinnedJob['request_hash']=hash('sha256','old');
    btrdStateCas($ctx,'jobs','j_owner',0,$ownerJob);
    btrdStateCas($ctx,'jobs','j_active',0,$activeJob);
    btrdStateCas($ctx,'jobs','j_old',0,$unpinnedJob);
    btrdStateCas($ctx,'balances','${A}',$resFailRec['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>'j_owner','active_job_id'=>'j_active','filesystem'=>$ref,'filters'=>$filters,'paused'=>true,'status'=>'paused']);
    $del=btrdHistoryDeleteFinished($ctx,['everything'=>true]);
    $schedCtx=$ctx;$schedCtx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true];
    $schedCtx['clock']=static fn()=>$oldClock+30*86400;
    // Recreate j_old to verify expire also pins j_owner/j_active
    btrdStateCas($schedCtx,'jobs','j_old2',0,$unpinnedJob);
    $exp=btrdHistoryExpire($schedCtx);
    $ownerStill=btrdStateReadOptional($ctx,'jobs','j_owner')!==null;
    $activeStill=btrdStateReadOptional($ctx,'jobs','j_active')!==null;
    $oldGone=btrdStateReadOptional($ctx,'jobs','j_old')===null;
    $old2Gone=btrdStateReadOptional($ctx,'jobs','j_old2')===null;

    // 4. btrdBalanceRecordClear tolerates already-cleared record without throwing
    btrdStateCas($ctx,'balances','${A}',btrdStateRead($ctx,'balances','${A}')['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>null,'active_job_id'=>null,'paused'=>false,'status'=>'idle','filesystem'=>$ref,'filters'=>$filters]);
    btrdBalanceRecordClear($ctx,'${A}','cancelled');
    $clearedStatus=btrdStateRead($ctx,'balances','${A}')['status'];

    return[
      'busy_state'=>$busyDone['state'],
      'busy_owner'=>is_array($busyRec)&&array_key_exists('owner_job_id',$busyRec)?$busyRec['owner_job_id']:'MISSING',
      'busy_status'=>$busyRec['status']??null,
      'res_fail_paused'=>$resFailRec['paused']??null,
      'res_fail_status'=>$resFailRec['status']??null,
      'del_msg'=>$del['message'],
      'del_count'=>$del['deleted'],
      'exp_count'=>$exp['deleted'],
      'owner_still'=>$ownerStill,
      'active_still'=>$activeStill,
      'old_gone'=>$oldGone,
      'old2_gone'=>$old2Gone,
      'cleared_status'=>$clearedStatus,
    ];
  `);
  assert.equal(out.busy_state,'failed');
  assert.equal(out.busy_owner,null);
  assert.equal(out.busy_status,'failed');
  assert.equal(out.res_fail_paused,true);
  assert.equal(out.res_fail_status,'paused');
  assert.match(out.del_msg,/needed by scrub or balance control/);
  assert.equal(out.owner_still,true);
  assert.equal(out.active_still,true);
  assert.equal(out.old_gone,true);
  assert.equal(out.old2_gone,true);
  assert.equal(out.cleared_status,'idle');
});

test('btrdCancel and btrdBalanceStop cancel owned balance with non-request-scoped timeout',async()=>{
  const out=await run(`
    $filters=['dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false];
    $fsScope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
    // 2. btrdCancel with request_scoped=true passes >10s timeout (300s) to balance-cancel
    $runJob=['schema'=>1,'type'=>'balance-start','state'=>'running','definition_revision'=>0,'definition_id'=>null,'scope'=>$fsScope,'payload'=>['balance'=>$filters],'request_id'=>'req-c1','request_hash'=>hash('sha256','c1'),'authorization'=>['kind'=>'review','action'=>'balance-start'],'owner'=>'session:web','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[],'process'=>['pid'=>4242,'pgid'=>4242,'boot_id'=>'11111111-1111-1111-1111-111111111111','start_time'=>'100','job_id'=>'j_run']];
    $runJob=btrdStateCas($ctx,'jobs','j_run',0,$runJob);
    btrdStateCas($ctx,'balances','${A}',0,['schema'=>1,'fsid'=>'${A}','owner_job_id'=>'j_run','active_job_id'=>'j_run','filesystem'=>$ref,'filters'=>$filters,'paused'=>false,'status'=>'running']);
    $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>true,'paused'=>false,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'10','considered'=>'2','completed'=>'2','owner_job_id'=>'j_run','state'=>'1'];
    $httpCtx=$ctx;$httpCtx['request_scoped']=true;
    $httpCtx['process_probe']=static fn(int $pid)=>['pid'=>$pid,'pgid'=>$pid,'boot_id'=>'11111111-1111-1111-1111-111111111111','start_time'=>'100','job_id'=>'j_run'];
    $httpCtx['cancel_process']=static fn(array $owned)=>['ok'=>true];
    $GLOBALS['sim_calls']=[];
    $cancelRes=btrdCancel($httpCtx,'j_run');
    $cancelTimeout=null;
    foreach($GLOBALS['sim_calls']as$c)if($c['op']==='balance-cancel')$cancelTimeout=$c['timeout'];

    // 3. btrdBalanceStop cancels recovery_required paused balance and records balance-kernel-idle stage
    $recJob=['schema'=>1,'type'=>'balance-resume','state'=>'recovery_required','error'=>'INTERRUPTED_EXECUTION','definition_revision'=>0,'definition_id'=>null,'scope'=>$fsScope,'payload'=>[],'request_id'=>'req-r1','request_hash'=>hash('sha256','r1'),'authorization'=>['kind'=>'review','action'=>'balance-resume'],'owner'=>'session:web','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];
    btrdStateCas($ctx,'jobs','j_rec',0,$recJob);
    $balRec=btrdStateRead($ctx,'balances','${A}');
    btrdStateCas($ctx,'balances','${A}',$balRec['revision'],['schema'=>1,'fsid'=>'${A}','owner_job_id'=>'j_rec','active_job_id'=>'j_rec','filesystem'=>$ref,'filters'=>$filters,'paused'=>true,'status'=>'paused']);
    $GLOBALS['sim_bal']=['known'=>true,'active'=>true,'running'=>false,'paused'=>true,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'10','considered'=>'4','completed'=>'4','owner_job_id'=>'j_rec','state'=>'0'];
    $stoppedIds=btrdBalanceStop($ctx);
    $recAfter=btrdStateRead($ctx,'jobs','j_rec');
    $hasIdleStage=false;foreach($recAfter['stages']as$s)if(($s['name']??'')==='balance-kernel-idle')$hasIdleStage=true;
    $balAfterStop=btrdStateRead($ctx,'balances','${A}');

    return[
      'cancel_state'=>$cancelRes['state'],
      'cancel_timeout'=>$cancelTimeout,
      'stopped_ids'=>$stoppedIds,
      'has_idle_stage'=>$hasIdleStage,
      'bal_after_stop_owner'=>$balAfterStop['owner_job_id'],
      'bal_after_stop_status'=>$balAfterStop['status'],
    ];
  `);
  assert.equal(out.cancel_state,'cancelled');
  assert.equal(out.cancel_timeout,300);
  assert.deepEqual(out.stopped_ids,['j_rec']);
  assert.equal(out.has_idle_stage,true);
  assert.equal(out.bal_after_stop_owner,null);
  assert.equal(out.bal_after_stop_status,'cancelled');
});

test('source never uses btrfs check --repair, profile conversions, or btrfs-real exec in balance code',()=>{
  const balanceC=readFileSync(new URL('../../src/native/btrd-balance.c',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/.*$/gm,'');
  assert.doesNotMatch(balanceC,/check\s+--repair/);
  assert.doesNotMatch(balanceC,/"-dconvert"|"-mconvert"|"-sconvert"|"--bg"|"-f"|BTRFS_BALANCE_FORCE|BTRFS_BALANCE_ARGS_CONVERT/);
  assert.doesNotMatch(balanceC,/btrfs-real|run_capture/);
  const fsC=readFileSync(new URL('../../src/native/btrd-fs.c',import.meta.url),'utf8');
  assert.doesNotMatch(fsC,/bool tools=.*balance-/);
  const maintPhp=readFileSync(new URL('../../src/include/BTRDMaintenance.php',import.meta.url),'utf8');
  assert.doesNotMatch(maintPhp,/btrfs check --repair/);
});

// Shared by the scenarios below: a queued balance job made from a real review, and a simulated kernel state.
const helpers=`
  $filters=['dusage'=>15,'musage'=>null,'limit'=>10,'full_balance'=>false];
  $fsScope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
  $ctx['drain_start']=static fn()=>[];
  $enq=static function(string $act)use($ctx,$ref,$filters){
    $extra=$act==='balance-start'?['balance'=>$filters]:[];
    $rev=btrdHttpMutation('review',['action'=>$act,'ref'=>$ref]+$extra,$ctx);
    $in=btrdApiIntent($ctx,['action'=>$act,'ref'=>$ref]+$extra);
    return btrdEnqueue($ctx,$act,['scope'=>$in['scope'],'definition_revision'=>0,'request_id'=>substr($rev['token'],0,48),'payload'=>$in['request'],'review'=>$rev['token'],'client_hash'=>hash('sha256',$rev['token'])]);
  };
  $kernel=static function(bool $active,bool $running,?string $owner):void{
    $GLOBALS['sim_bal']=['known'=>true,'active'=>$active,'running'=>$running,'paused'=>$active&&!$running,'pause_requested'=>false,'cancel_requested'=>false,'expected'=>'10','considered'=>'4','completed'=>'4','owner_job_id'=>$owner,'state'=>$running?'1':'0'];
  };
  $record=static function(string $owner,bool $paused)use($ctx,$ref,$filters):void{
    btrdBalanceRecordMerge($ctx,'${A}',static fn()=>['schema'=>1,'fsid'=>'${A}','owner_job_id'=>$owner,'active_job_id'=>$owner,'filesystem'=>$ref,'filters'=>$filters,'paused'=>$paused,'status'=>$paused?'paused':'running']);
  };
  $job=static function(string $id,string $type,string $state)use($ctx,$fsScope):void{
    btrdStateCas($ctx,'jobs',$id,0,['schema'=>1,'type'=>$type,'state'=>$state,'definition_revision'=>0,'definition_id'=>null,'scope'=>$fsScope,'payload'=>[],'request_id'=>'req-'.$id,'request_hash'=>hash('sha256',$id),'authorization'=>['kind'=>'review','action'=>$type],'owner'=>'session:web','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);
  };
  $controls=static function():array{$out=[];foreach($GLOBALS['sim_calls']as$c)if(in_array($c['op'],['balance-pause','balance-resume','balance-start'],true)||($c['op']==='balance-cancel'&&($c['payload']['release']??false)!==true))$out[]=$c['op'];return$out;};
  $err=static function(callable $fn):string{try{$fn();return'OK';}catch(BTRDException $e){return$e->errorCode;}};
`;

test('a stale Director record never applies to an external balance, running or paused, on any path',async()=>{
  const out=await run(helpers+`
    $r=[];
    foreach(['running'=>true,'paused'=>false]as$name=>$running){
      // Director's balance was cancelled in a terminal and somebody else's took its place.
      $job('j_old_'.$name,'balance-start','completed');$record('j_old_'.$name,!$running);$kernel(true,$running,null);$GLOBALS['sim_calls']=[];
      $status=btrdBalanceStatus($ctx,$fsState);
      $untouched=btrdStateRead($ctx,'balances','${A}')['owner_job_id']; // a read forgets nothing
      $r[$name]=[
        'owned'=>$status['owned_by_director'],'read_kept'=>$untouched,
        'pause'=>btrdBalancePlan($ctx,'pause',$fsScope)['code'],'cancel'=>btrdBalancePlan($ctx,'cancel',$fsScope)['code'],'resume'=>btrdBalancePlan($ctx,'resume',$fsScope)['code'],
        'after_review'=>btrdStateRead($ctx,'balances','${A}')['owner_job_id'],
      ];
      $record('j_old_'.$name,!$running);
      $r[$name]['stopped']=btrdBalanceStop($ctx);
      $r[$name]['after_stop']=btrdStateRead($ctx,'balances','${A}')['owner_job_id'];
      $r[$name]['controls']=$controls();
    }
    // A running balance-start job whose balance is not the one in the kernel is stopped without any kernel control.
    $job('j_live','balance-start','running');$record('j_live',false);$kernel(true,true,null);$GLOBALS['sim_calls']=[];
    $cancelled=btrdCancel($ctx,'j_live');
    $r['job_cancel']=['controls'=>$controls(),'state'=>$cancelled['state']];
    // While the owner job is queued or running its record is not released.
    $job('j_queued','balance-resume','queued');$record('j_queued',true);$kernel(false,false,null);
    btrdBalancePlan($ctx,'pause',$fsScope);
    $r['queued_kept']=btrdStateRead($ctx,'balances','${A}')['owner_job_id'];
    return$r;
  `);
  for(const name of ['running','paused']){
    assert.equal(out[name].owned,false);
    assert.equal(out[name].read_kept,'j_old_'+name);
    for(const action of ['pause','cancel','resume'])assert.equal(out[name][action],'PROCESS_OWNERSHIP_UNPROVEN',name+' '+action);
    assert.equal(out[name].after_review,null);
    assert.deepEqual(out[name].stopped,[]);
    assert.equal(out[name].after_stop,null);
    assert.deepEqual(out[name].controls,[]);
  }
  assert.deepEqual(out.job_cancel.controls,[]);
  assert.equal(out.queued_kept,'j_queued');
});

test('balances writes retry a conflict and surface every other error',async()=>{
  const out=await run(helpers+`
    $record('j_a',false);$tries=0;
    btrdBalanceRecordMerge($ctx,'${A}',static function(?array $current)use($ctx,&$tries):array{
      if(++$tries===1){$other=$current;$other['last_control_job_id']='j_other';btrdStateCas($ctx,'balances','${A}',$current['revision'],$other);}
      $current['status']='paused';return$current;
    });
    $merged=btrdStateRead($ctx,'balances','${A}');
    $always=0;$exhausted=$err(static function()use($ctx,&$always):void{
      btrdBalanceRecordMerge($ctx,'${A}',static function(?array $current)use($ctx,&$always):array{++$always;btrdStateCas($ctx,'balances','${A}',$current['revision'],$current);return$current;});
    });
    return['tries'=>$tries,'status'=>$merged['status'],'kept'=>$merged['last_control_job_id'],'exhausted'=>$exhausted,'attempts'=>$always];
  `);
  assert.deepEqual(out,{tries:2,status:'paused',kept:'j_other',exhausted:'STATE_CONFLICT',attempts:8});
});

test('refusals fail without acknowledgement, a finished balance is a normal result, and a completed start is not called cancelled',async()=>{
  const out=await run(helpers+`
    $refusal=static function(string $op,string $code):Closure{return static fn(string $called)=>$called===$op?['schema'=>1,'ok'=>false,'operation'=>$called,'error'=>['code'=>$code,'message'=>'refused']]:null;};
    $r=[];
    // The kernel refused the start (another exclusive device operation).
    $started=$enq('balance-start');$GLOBALS['sim_exec_override']=$refusal('balance-start','MAINTENANCE_BUSY');
    $done=btrdWork($ctx,$started['id']);$r['busy']=['state'=>$done['state'],'error'=>$done['error'],'owner'=>btrdStateRead($ctx,'balances','${A}')['owner_job_id']];
    // Pause and cancel arrive after the balance has ended: before the ioctl, and as its own answer.
    foreach(['review'=>false,'ioctl'=>true]as$when=>$late)foreach(['balance-pause','balance-cancel']as$action){
      $GLOBALS['sim_exec_override']=null;$owner='j_'.$when.substr($action,8);$job($owner,'balance-start','running');$record($owner,false);$kernel(true,true,$owner);
      $control=$enq($action);
      if($late)$GLOBALS['sim_exec_override']=static function(string $called)use($action){if($called!==$action)return null;$GLOBALS['sim_bal']=array_replace($GLOBALS['sim_bal'],['active'=>false,'running'=>false,'owner_job_id'=>null]);return['schema'=>1,'ok'=>false,'operation'=>$called,'error'=>['code'=>'BALANCE_NOT_RUNNING','message'=>'gone']];};
      else$kernel(false,false,null);
      $done=btrdWork($ctx,$control['id']);$code=null;foreach($done['stages']as$s)if($s['name']==='result')$code=$s['evidence']['finished']??false;
      $r[$when.' '.$action]=['state'=>$done['state'],'finished'=>$code];
    }
    // A cancel was requested but the kernel finished every chunk first: the start completed.
    $GLOBALS['sim_exec_override']=null;$kernel(false,false,null);
    $started=$enq('balance-start');
    $GLOBALS['sim_exec_override']=static function(string $called,array $req,callable $ok)use($ctx,$started,$kernel){
      if($called!=='balance-start')return null;
      btrdJobMerge($ctx,$started['id'],static function(array $current):array{$current['cancel_requested']=true;return$current;});$kernel(false,false,null);
      return$ok(['exit'=>0,'outcome'=>'completed','errno'=>0]+$GLOBALS['sim_bal']);
    };
    $r['completed']=btrdWork($ctx,$started['id'])['state'];
    return$r;
  `);
  assert.deepEqual(out.busy,{state:'failed',error:'MAINTENANCE_BUSY',owner:null});
  for(const key of ['review balance-pause','review balance-cancel','ioctl balance-pause','ioctl balance-cancel'])assert.deepEqual(out[key],{state:'completed',finished:true},key);
  assert.equal(out.completed,'completed');
});

test('a balance record of a pool that is mounted nowhere does not hold the stop when another filesystem cannot be read',async()=>{
  const out=await run(helpers+`
    $r=[];foreach(['listed'=>true,'gone'=>false]as$name=>$listed){
      $list='/fx/'.$name;mkdir($list.'/features',0755,true);if($listed)mkdir($list.'/${A}');$ctx['paths']['btrfs_sys']=$list;
      $job('j_'.$name,'balance-start','recovery_required');$record('j_'.$name,true);
      file_put_contents('/proc/self/mountinfo',"77 1 0:77 / /mnt/other rw - btrfs /dev/vdz rw\\n");
      $GLOBALS['sim_exec_override']=static function(string $called,array $req,callable $ok){btrdFail('IO_ERROR','unreadable');};
      $r[$name]=[$err(static fn()=>btrdBalanceStop($ctx)),btrdStateRead($ctx,'balances','${A}')['owner_job_id']];
    }
    return$r;
  `);
  assert.deepEqual(out,{listed:['BALANCE_STOP_UNVERIFIED','j_listed'],gone:['OK',null]});
});

test('runtime stop cancels an owned paused balance even when its job is done and another stop fails',async()=>{
  const out=await run(helpers+`
    $job('j_paused','balance-start','completed');$record('j_paused',true);$kernel(true,false,'j_paused');
    $job('j_scrub','scrub-start','running');$GLOBALS['sim_calls']=[];
    $code=$err(static fn()=>btrdRuntimeStopOwned($ctx));
    return['code'=>$code,'controls'=>$controls(),'active'=>$GLOBALS['sim_bal']['active'],'owner'=>btrdStateRead($ctx,'balances','${A}')['owner_job_id'],'job'=>btrdStateRead($ctx,'jobs','j_paused')['state']];
  `);
  assert.equal(out.code,'SCRUB_STOP_UNVERIFIED');
  assert.deepEqual(out.controls,['balance-cancel']);
  assert.equal(out.active,false);
  assert.equal(out.owner,null);
  assert.equal(out.job,'completed');
});

// No refusal: little unallocated space only makes NO_SPACE likelier, so the review says it beforehand.
test('the review of a balance warns when little space is left for new chunks',async()=>{
  const out=await run(`
    $plan=static function(string $used,string $metadata='36')use(&$ctx,$ref){
      $GLOBALS['sim_diag']['spaces']=[['flags'=>'1','total_bytes'=>'8589934592','used_bytes'=>'1048576'],['flags'=>$metadata,'total_bytes'=>'268435456','used_bytes'=>'1048576']];
      $GLOBALS['sim_diag']['devices']=[['devid'=>'1','total_bytes'=>'21474836480','used_bytes'=>$used,'missing'=>false,'errors'=>['0','0','0','0','0']]];
      return btrdBalancePlan($ctx,'start',['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],['dusage'=>15])['evidence']['space_warning']??null;};
    return ['ample'=>$plan('10737418240'),'tight'=>$plan('20937965568','4'),'dup'=>$plan('19864223744')];
  `);
  assert.equal(out.ample,null);
  assert.match(out.tight,/^Only 0\.5 GiB can still be allocated for new chunks\./);
  assert.match(out.tight,/Snapshots and replication during the balance use space too/);
  assert.match(out.dup,/^Only 0\.8 GiB/,'DUP metadata needs two copies of what is unallocated');
});

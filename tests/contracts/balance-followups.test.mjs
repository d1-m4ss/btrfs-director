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

test('a balance the kernel refused or ran out of space for ends as failed, not as something to recover',async()=>{
  const out=await run(helpers+`
    $r=[];
    foreach(['NO_SPACE','BALANCE_FAILED','FILESYSTEM_READONLY','BALANCE_MIXED_GROUPS']as$code){
      $GLOBALS['sim_exec_override']=null;$kernel(false,false,null);$started=$enq('balance-start');
      $GLOBALS['sim_exec_override']=static fn(string $op)=>$op==='balance-start'?['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$code,'message'=>'text of '.$code]]:null;
      $done=btrdWork($ctx,$started['id']);$r[$code]=[$done['state'],$done['error'],$done['error_message']??null,btrdStateRead($ctx,'balances','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')['owner_job_id']];
    }
    // A resume that failed leaves the paused balance resumable.
    $GLOBALS['sim_exec_override']=null;$record('j_keep',true);$kernel(true,false,'j_keep');$resume=$enq('balance-resume');
    $GLOBALS['sim_exec_override']=static fn(string $op)=>$op==='balance-resume'?['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'NO_SPACE','message'=>'full']]:null;
    $done=btrdWork($ctx,$resume['id']);$kept=btrdStateRead($ctx,'balances','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    $r['resume']=[$done['state'],$done['error'],$kept['owner_job_id'],$kept['paused']];
    return$r;
  `);
  for(const code of ['NO_SPACE','BALANCE_FAILED','FILESYSTEM_READONLY','BALANCE_MIXED_GROUPS'])assert.deepEqual(out[code],['failed',code,'text of '+code,null],code);
  assert.deepEqual(out.resume,['failed','NO_SPACE','j_keep',true]);
});

test('array stop shares one deadline: helper calls and lock waits fit into the 60 s of the event',async()=>{
  const out=await run(helpers+`
    $stop=btrdStopContext($ctx);
    $record('j_live',false);$job('j_live','balance-start','running');$kernel(true,true,'j_live');
    $GLOBALS['sim_calls']=[];btrdBalanceStop($stop);
    return['left'=>$stop['execution_deadline']-($ctx['clock'])(),'max'=>max(array_column($GLOBALS['sim_calls'],'timeout')),'calls'=>count($GLOBALS['sim_calls']),
      'normal_wait'=>btrdLockWait($ctx,30000),'stop_wait'=>btrdLockWait($stop,30000),'no_wait'=>btrdLockWait($stop,0)];
  `);
  assert.ok(out.left>0&&out.left<=45,`deadline ${out.left}`);
  assert.ok(out.calls>0&&out.max<=45,`helper timeout ${out.max}`);
  assert.deepEqual([out.normal_wait,out.stop_wait,out.no_wait],[30000,3000,0]);
  assert.match((await import('node:fs')).readFileSync('src/include/BTRDRuntime.php','utf8'),/\$ctx=btrdLoadContext\(btrdRuntimeAuth\(\),\$settingsPath\);btrdSizeYield\(\$ctx,true\);\s+\$seconds=btrdStopSeconds\([^;]+;\s+\$ctx=btrdStopContext\(\$ctx\)/);
});

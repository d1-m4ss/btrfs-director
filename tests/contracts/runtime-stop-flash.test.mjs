// An array stop on a flash that cannot be written (read only or full): what runs is stopped all the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime} from '../php-runtime.mjs';

const boot='dddddddd-dddd-dddd-dddd-dddddddddddd';
const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};
const owned=(job,pid)=>`['pid'=>${pid},'pgid'=>${pid},'boot_id'=>'${boot}','start_time'=>'1','job_id'=>'${job}']`;
// Every state record write fails, as on a flash that is read only.
const readonly={btrdStateTemp:['BTRDState.php',"function btrdStateTemp(string $directory,string $raw): string {if(!empty($GLOBALS['ro']))btrdFail('STATE_UNAVAILABLE','State write failed');return fixtureOriginal_btrdStateTemp($directory,$raw);}"]};

async function run(script,replaced={},fixture={}){
  const php=await runtime();try{
    const put=(file,name,body)=>{const path='/app/src/include/'+file,source=php.readFileAsText(path);assert.ok(source.includes('function '+name+'('),name);php.writeFile(path,source.replace('function '+name+'(','function fixtureOriginal_'+name+'(')+'\n'+body+'\n');};
    put('BTRDApplication.php','btrdLoadContext','function btrdLoadContext(array $auth,string $path): array {return $GLOBALS["ctx"];}');
    for(const [name,[file,body]]of Object.entries(replaced))put(file,name,body);
    const full={...fixture,files:{'/fixture/settings.json':JSON.stringify({schema:1,helper_sha256:'a'.repeat(64),capabilities:{}}),'/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n',...fixture.files},settings:{auth:cli,...fixture.settings},
      script:"chmod('/var/lib/btrfs.director/.owner',0600);chmod('/fixture/settings.json',0600);"+script};
    php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture:full}));
    const parsed=JSON.parse((await php.run({scriptPath:'/app/php-runner.php'})).text);if(parsed.error)throw new Error(parsed.error.code+' '+parsed.error.message);return parsed.result;
  }finally{php.exit();}
}

const job=(id,type,pid)=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'stages'=>[],'retained'=>[],'process'=>${owned(id,pid)}]);`;
const processes=`$killed=[];$ids=[71=>'snap',72=>'send',73=>'bal'];
  $ctx['process_probe']=static function(int $pid)use(&$killed,$ids){if(in_array($ids[$pid],$killed,true))btrdFail('PROCESS_GONE','gone');return['pid'=>$pid,'pgid'=>$pid,'boot_id'=>'${boot}','start_time'=>'1','job_id'=>$ids[$pid]];};
  $ctx['cancel_process']=static function(array $owned)use(&$killed){$killed[]=$owned['job_id'];return['ok'=>true];};$ctx['stop_seconds']=1;
  file_put_contents('/fixture-cron/worker.cron',btrdCronText());$GLOBALS['btrd_test_crontab']=btrdCronText();`;
const stop=(upgrade=false,removal=false)=>`$code=null;try{btrdRuntimeStop('/fixture/settings.json',${upgrade},${removal});}catch(BTRDException $e){$code=$e->errorCode;}clearstatcache();`;
const answer=`return ['code'=>$code,'killed'=>$killed,'cron'=>is_file('/fixture-cron/worker.cron'),'raised'=>btrdStopRequested($ctx),'hooks'=>$GLOBALS['hooks']??[]];`;
const hooks={btrdHookCancel:['BTRDHooks.php',"function btrdHookCancel(array $ctx,string $jobId): ?string {$GLOBALS['hooks'][]=$jobId;return null;}"]};

test('a flash that cannot be written: the schedule is removed and what runs is stopped, then the stop says why',async()=>{
  // A balance is the kernel's: its worker is not signalled before the kernel was asked (btrdBalanceStop).
  const out=await run(`${job('snap','snapshot',71)}${job('send','replication',72)}${job('bal','balance-start',73)}${processes}$GLOBALS['ro']=true;${stop()}${answer}`,{...readonly,...hooks});
  assert.deepEqual(out,{code:'STATE_UNAVAILABLE',killed:['send','snap'],cron:false,raised:true,hooks:['send','snap']});
});

test('a schedule that cannot be removed does not keep running jobs from being cancelled',async()=>{
  const out=await run(`${job('snap','snapshot',71)}${processes}${stop()}return [$code,$killed,btrdStateRead($ctx,'jobs','snap')['state'],btrdRuntimeStopped($ctx)];`,
    {btrdCronRemove:['BTRDCron.php',"function btrdCronRemove(array $ctx): array {btrdFail('CRON_UNAVAILABLE','Owned cron source could not be removed');}"]});
  assert.deepEqual(out,['CRON_UNAVAILABLE',['snap'],'cancelled',true]);
});

test('a removal on such a flash is refused before anything is cancelled',async()=>{
  const out=await run(`${job('snap','snapshot',71)}${processes}$GLOBALS['ro']=true;${stop(false,true)}${answer}`,readonly);
  assert.deepEqual(out,{code:'STATE_UNAVAILABLE',killed:[],cron:true,raised:false,hooks:[]});
});

test('the own scrub is cancelled in the kernel also when the request cannot be written',async()=>{
  const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:{boot_id:boot,mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'}};
  const identity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false};
  const reply=(operation,data)=>({schema:1,ok:true,operation,data});
  const status=(active,text)=>reply('scrub-status',{exit:0,kernel_active:active,director_process:active,output_base64:Buffer.from('Status: '+text).toString('base64')});
  const php=value=>`json_decode('${JSON.stringify(value)}',true)`;
  const out=await run(`
    btrdStateCas($ctx,'scrubs','${fsid}',0,${php({schema:1,owner_job_id:'scrubber',fsid,filesystem:ref})});
    btrdStateCas($ctx,'jobs','scrubber',0,['schema'=>1,'type'=>'scrub-start','state'=>'running','scope'=>${php({objects:[ref],targets:[],exclusions:[]})},'stages'=>[],'retained'=>[],'payload'=>[],'process'=>${owned('scrubber',123)}]);
    $over=false;$ctx['process_probe']=static function()use(&$over){if($over)btrdFail('PROCESS_GONE','gone');$over=count($GLOBALS['btrd_test_calls'])>=5;return ${owned('scrubber',123)};};
    $ctx['stop_seconds']=1;$GLOBALS['ro']=true;${stop()}
    return ['code'=>$code,'operations'=>array_map(static fn($call)=>json_decode($call[1],true)['operation'],$GLOBALS['btrd_test_calls'])];`,readonly,
    {files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex')},
      process_results:[reply('identity',{identity}),reply('list',{identity,complete:true,subvolumes:[]}),status(true,'running'),reply('scrub-cancel',{exit:0,owned:true,cancelled:true,kernel_active:false}),status(false,'aborted')]});
  assert.deepEqual(out,{code:'STATE_UNAVAILABLE',operations:['identity','list','scrub-status','scrub-cancel','scrub-status']});
});

const pool=letter=>({kind:'filesystem',fsid:`${letter.repeat(8)}-${letter.repeat(4)}-${letter.repeat(4)}-${letter.repeat(4)}-${letter.repeat(12)}`,subvol_id:'5',mount_identity:{boot_id:boot,mount_id:'31',root_token:'L21udA',device:'0:31'}});
const json=value=>`json_decode('${JSON.stringify(value)}',true)`;
const record=(id,type,state,ref)=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'${type}','state'=>'${state}','scope'=>${json({objects:[ref],targets:[],exclusions:[]})},'payload'=>[],'stages'=>[],'retained'=>[],'process'=>${owned(id,90)}]);`;

test('a device operation is cancelled also when the request cannot be written',async()=>{
  const out=await run(`${record('first','device-remove','running',pool('a'))}${record('second','device-resize','running',pool('b'))}
    $GLOBALS['ro']=true;$code=null;try{btrdDeviceStop($ctx,['filesystems'=>[['fsid'=>'${pool('a').fsid}','root_ref'=>${json(pool('a'))}],['fsid'=>'${pool('b').fsid}','root_ref'=>${json(pool('b'))}]]]);}catch(BTRDException $e){$code=$e->errorCode;}
    return ['code'=>$code,'cancelled'=>$GLOBALS['cancelled']??[]];`,{...readonly,
    btrdDeviceBusy:['BTRDDevices.php',`function btrdDeviceBusy(array $ctx,string $fsid): ?string {return $fsid==='${pool('a').fsid}'?'device remove':'resize';}`],
    btrdDeviceOwnJob:['BTRDDevices.php',"function btrdDeviceOwnJob(array $ctx,string $fsid,string $operation): ?array {return btrdStateRead($ctx,'jobs',$operation==='remove'?'first':'second');}"],
    btrdRecoveryProcessQuiet:['BTRDRecovery.php',"function btrdRecoveryProcessQuiet(array $ctx,array $job): bool {return false;}"],
    btrdDeviceCancel:['BTRDDevices.php',"function btrdDeviceCancel(array $ctx,array $filesystem,string $operation): array {$GLOBALS['cancelled'][]=$operation;return [];}"]});
  assert.deepEqual(out,{code:'STATE_UNAVAILABLE',cancelled:['remove','resize']});
});

test('a scrub left to recovery is cancelled also after the record of another cannot be written',async()=>{
  const scrub=(id,letter)=>`btrdStateCas($ctx,'scrubs','${pool(letter).fsid}',0,['schema'=>1,'owner_job_id'=>'${id}','fsid'=>'${pool(letter).fsid}']);${record(id,'scrub-start','recovery_required',pool(letter))}`;
  const out=await run(`${scrub('first','a')}${scrub('second','b')}
    $GLOBALS['ro']=true;$code=null;try{btrdScrubStopRecoveries($ctx);}catch(BTRDException $e){$code=$e->errorCode;}
    return ['code'=>$code,'cancelled'=>$GLOBALS['cancelled']??[]];`,{...readonly,
    btrdFilesystemGone:['BTRDRecovery.php','function btrdFilesystemGone(array $ctx,string $fsid): bool {return false;}'],
    btrdScrubCancelOwned:['BTRDMaintenance.php',"function btrdScrubCancelOwned(array $ctx,array $job,bool $recovery=false): array {$GLOBALS['cancelled'][]=$job['id'];return [];}"]});
  assert.deepEqual(out,{code:'STATE_UNAVAILABLE',cancelled:['first','second']});
});

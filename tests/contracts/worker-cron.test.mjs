import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime,scenario as plain} from '../php-runtime.mjs';
// Notifications, on by default, keep the launcher too: these tests are about what else does.
const quiet="btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);";
const scenario=(script,fixture)=>plain(quiet+script,fixture);

const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const cli={authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'};
const own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n';
const foreign='5 1 * * * /usr/bin/foreign\n';
const paths={state:'/state',cron_source:'/fixture/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'};
const files={'/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign};
const published=[{exit:0,stdout:foreign},{exit:0,stdout:''},{exit:0,stdout:foreign+own}];
const removed=[{exit:0,stdout:foreign+own},{exit:0,stdout:''},{exit:0,stdout:foreign}];
const uuid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const source={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid,subvol_id:'257',path_token:'ZGF0YQ',mount_identity:'mount'};
const definition=(extra='')=>`$def=['schema'=>1,'name'=>'nightly','kind'=>'policy','source'=>json_decode('${JSON.stringify(source)}',true),'scope'=>['objects'=>[json_decode('${JSON.stringify(source)}',true)],'targets'=>[],'exclusions'=>[]],'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC','hour'=>3,'minute'=>0,'interval'=>15,'weekday'=>1,'day'=>1,'month'=>1],'retention'=>['daily'=>7],'cleanup'=>false,'enabled'=>false,'template'=>null,'created_at'=>1,'updated_at'=>1${extra}];`;
const control=(id,action)=>`$d=btrdStateRead($ctx,'definitions','${id}');$review=btrdDefinitionReview($ctx,['id'=>'${id}','revision'=>$d['revision'],'action'=>'${action}']);`;
const enable=id=>`btrdStateWrite($ctx,'definitions','${id}',['id'=>'${id}']+$def);${control(id,'enable')}btrdDefinitionControl($ctx,['id'=>'${id}','revision'=>$d['revision'],'action'=>'enable','token'=>$review['token']]);`;
const disable=(id,action='disable')=>`${control(id,action)}btrdDefinitionControl($ctx,['id'=>'${id}','revision'=>$d['revision'],'action'=>'${action}','token'=>$review['token']]);`;
const fixture=(results,extra={})=>({files:{...files,...extra},settings:{auth,paths},process_results:results});
const source_=()=>"is_file('/fixture/worker.cron')?file_get_contents('/fixture/worker.cron'):null";

test('the cron launcher exists only while a definition is enabled',async()=>{
 const out=await scenario(`${definition()}$seen=[];${enable('a')}$seen[]=${source_()};${enable('b')}$seen[]=${source_()};${disable('a')}$seen[]=${source_()};${disable('b','delete')}$seen[]=${source_()};return ['seen'=>$seen,'left'=>count($GLOBALS['btrd_test_responses'])];`,
  fixture([...published,...published,...removed]));
 assert.deepEqual(out,{seen:[own,own,own,null],left:0});
});

test('disabling the last definition removes the launcher and keeps foreign cron lines',async()=>{
 const out=await scenario(`${definition()}${enable('a')}${disable('a')}return ['source'=>${source_()},'enabled'=>btrdStateRead($ctx,'definitions','a')['enabled']];`,fixture([...published,...removed]));
 assert.deepEqual(out,{source:null,enabled:false});
});

test('a failed publish restores the previous definition and reports the cron error',async()=>{
 const out=await scenario(`${definition()}btrdStateWrite($ctx,'definitions','a',['id'=>'a']+$def);${control('a','enable')}$code=null;try{btrdDefinitionControl($ctx,['id'=>'a','revision'=>$d['revision'],'action'=>'enable','token'=>$review['token']]);}catch(BTRDException $e){$code=$e->errorCode;}$now=btrdStateRead($ctx,'definitions','a');return ['code'=>$code,'enabled'=>$now['enabled'],'grant'=>isset($now['grant']),'source'=>${source_()}];`,
  fixture([{exit:0,stdout:foreign},{exit:1,stdout:''},{exit:0,stdout:''}]));
 assert.deepEqual(out,{code:'CRON_UPDATE_FAILED',enabled:false,grant:false,source:null});
});

test('saving changed settings turns an enabled definition off and drops the launcher',async()=>{
 const out=await scenario(`${definition()}${enable('a')}$d=btrdStateRead($ctx,'definitions','a');$input=array_intersect_key($d,array_flip(['id','revision','name','source','scope','timing','retention','targets','cleanup','template','kind']));$input['name']='renamed';btrdDefinitionSave($ctx,$input);return ['source'=>${source_()},'enabled'=>btrdStateRead($ctx,'definitions','a')['enabled']];`,fixture([...published,...removed]));
 assert.deepEqual(out,{source:null,enabled:false});
});

test('start publishes or removes the launcher from the definitions alone',async()=>{
 const none=await scenario(`btrdCronSync($ctx);return ['calls'=>count($GLOBALS['btrd_test_calls']),'source'=>${source_()}];`,fixture([]));
 assert.deepEqual(none,{calls:0,source:null});
 const stale=await scenario(`btrdCronSync($ctx);return ${source_()};`,fixture(removed,{'/fixture/worker.cron':own}));
 assert.equal(stale,null);
 const enabled=await scenario(`${definition()}btrdStateWrite($ctx,'definitions','a',['id'=>'a','enabled'=>true]+$def);btrdCronSync($ctx);return ${source_()};`,fixture(published));
 assert.equal(enabled,own);
});

test('a job queued by the web starts the drain at once; a failed start leaves it queued with a warning',async()=>{
 const script=starter=>`${definition()}btrdStateWrite($ctx,'definitions','a',['id'=>'a']+$def);${control('a','run')}$started=0;$ctx['drain_start']=static function()use(&$started){${starter}};
  $result=btrdHttpMutation('definition_control',['id'=>'a','revision'=>$d['revision'],'action'=>'run','token'=>$review['token']],$ctx);return ['state'=>$result['state'],'warning'=>$result['warning']??null,'started'=>$started];`;
 assert.deepEqual(await scenario(script('$started++;'),fixture([])),{state:'queued',warning:null,started:1});
 const failed=await scenario(script("throw new RuntimeException('no setsid');"),fixture([]));
 assert.equal(failed.state,'queued');assert.match(failed.warning,/queued.*could not be started/i);
});

test('a retried execute of a queued job starts the drain again',async()=>{
 const out=await scenario(`$token=str_repeat('a',48).'.'.str_repeat('b',64);$payload=['action'=>'create'];$client=hash('sha256',btrdCanonical([$token,$payload]));
  btrdStateWrite($ctx,'jobs',btrdJobId('session:'.hash('sha256','web'),str_repeat('a',48)),['schema'=>1,'type'=>'create','state'=>'queued','client_hash'=>$client,'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);
  $started=0;$ctx['drain_start']=static function()use(&$started){$started++;};$result=btrdHttpMutation('execute',['token'=>$token,'action'=>'create','payload'=>$payload],$ctx);
  return ['keys'=>array_keys($result),'started'=>$started];`,{settings:{auth}});
 assert.deepEqual(out,{keys:['job'],started:1});
});

const queued=id=>`btrdStateWrite($ctx,'jobs','${id}',['schema'=>1,'type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);`;
const done=`$dispatch=static function($c,$id)use(&$ran){$ran[]=$id;$j=btrdStateRead($c,'jobs',$id);$j['state']='completed';btrdJobSave($c,$j);};$ran=[];`;

test('a job queued while the drain is finishing is still executed',async()=>{
 const out=await scenario(`${queued('j1')}${done}$late=false;btrdDrainQueue($ctx,$dispatch,static function($c)use($ctx,&$late){if($late)return;$late=true;${queued('j2')}});return $ran;`,{settings:{auth:cli}});
 assert.deepEqual(out,['j1','j2']);
});

// The one-drain gate itself needs real flock, which the WASM filesystem does not enforce.
test('a job that stays queued is tried once per drain',async()=>{
 const out=await scenario(`${queued('j1')}$tries=0;btrdDrainQueue($ctx,static function()use(&$tries){$tries++;});return $tries;`,{settings:{auth:cli}});
 assert.equal(out,1);
});

test('a job that met a short lock is tried again, for a limited time',async()=>{
 const out=await scenario(`${queued('j1')}${done}$tries=0;$waits=0;$short=static function($c,$id)use(&$tries,$dispatch){if(++$tries<3)btrdFail('BUSY','held');$dispatch($c,$id);};btrdDrainQueue($ctx,$short,static fn()=>null,static function()use(&$waits){$waits++;});
  ${queued('j2')}$long=0;btrdDrainQueue($ctx,static function()use(&$long){$long++;btrdFail('BUSY','held');},static fn()=>null,static fn()=>null);return [$ran,$tries,$waits,$long];`,{settings:{auth:cli}});
 assert.deepEqual(out,[['j1'],3,2,31]);
});

test('a job that cannot be dispatched does not hold up the rest of the queue',async()=>{
 const out=await scenario(`ini_set('error_log','/dev/null');${queued('j1')}${queued('j2')}${done}btrdDrainQueue($ctx,static function($c,$id)use($dispatch){if($id==='j1')throw new RuntimeException('broken');$dispatch($c,$id);},static fn()=>null,static fn()=>null);return $ran;`,{settings:{auth:cli}});
 assert.deepEqual(out,['j2']);
});

test('the drain starts in its own session with no inherited descriptors',async()=>{
 const argv=await scenario("return btrdDrainCommand('/usr/bin/php','/usr/bin/setsid','/plugin/scripts/btrd-protection.php');");
 assert.equal(argv[0],'/bin/bash');assert.match(argv[2],/exec \{n\}>&-/);assert.match(argv[2],/n > 2/);
 assert.deepEqual(argv.slice(4),['/usr/bin/setsid','--fork','--','/usr/bin/php','/plugin/scripts/btrd-protection.php','--drain']);
});

// Everything the flash would have to write: names, sizes, bytes and modification times.
const tree="$tree=static function():array{$out=[];foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator('/state',FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::SELF_FIRST)as$p){clearstatcache(true,$p->getPathname());$out[$p->getPathname()]=$p->isDir()?'dir':[filemtime($p->getPathname()),md5_file($p->getPathname())];}ksort($out);return$out;};";

test('an idle tick makes no native call and writes nothing durable',async()=>{
 const out=await scenario(`${definition()}mkdir('/ram',0700);$ctx['paths']['run']='/ram';
  btrdStateWrite($ctx,'definitions','a',['id'=>'a','enabled'=>true,'created_at'=>$GLOBALS['btrd_test_now']]+$def);
  btrdStateWrite($ctx,'jobs','old',['schema'=>1,'type'=>'snapshot','state'=>'recovery_required','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);
  ${tree}$before=$tree();$drains=0;sleep(1);$tick=btrdProtectionTick($ctx,static function()use(&$drains){$drains++;});
  return ['jobs'=>$tick['jobs'],'drains'=>$drains,'calls'=>count($GLOBALS['btrd_test_calls']),'same'=>$before===$tree()];`,{settings:{auth:cli}});
 assert.deepEqual(out,{jobs:[],drains:0,calls:0,same:true});
});

test('the tick drains queued or orphaned work',async()=>{
 const out=await scenario(`$drains=0;$count=static function()use(&$drains){$drains++;};btrdProtectionTick($ctx,$count);$none=$drains;${queued('j1')}btrdProtectionTick($ctx,$count);return [$none,$drains];`,{settings:{auth:cli}});
 assert.deepEqual(out,[0,1]);
});

// The WASM runtime has no Linux platform or installed manifest; only those two facts are replaced.
async function lifecycle(script,extra={},results=[]){
 const php=await runtime();try{
  const source=php.readFileAsText('/app/src/include/BTRDRuntime.php').replace('function btrdInstalledRuntime(','function fixtureInstalledRuntime(').replace('function btrdPlatformCapabilities(','function fixturePlatform(')
   +"\nfunction btrdInstalledRuntime(): array {return['paths'=>[],'clock'=>static fn()=>time(),'native_helper'=>'/helper','helper_sha256'=>hash('sha256','verified'),'capabilities'=>[],'process'=>$GLOBALS['ctx']['process']];}\nfunction btrdPlatformCapabilities(array $base): array {return['snapshot'=>true];}\n";
  php.writeFile('/app/src/include/BTRDRuntime.php',source);
  // No state exists before the start, so notifications are turned off in the default itself.
  php.writeFile('/app/src/include/BTRDPreferences.php',php.readFileAsText('/app/src/include/BTRDPreferences.php').replace("'notifications_enabled'=>true","'notifications_enabled'=>false"));
  const fixture={files:{'/helper':'verified','/boot/config/plugins/.fixture':'','/proc/self/mountinfo':'1 0 0:2 / / rw - rootfs rootfs rw\n25 1 8:1 / /boot rw - vfat /dev/sda1 rw\n',...extra},process_results:results,script};
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture}));
  const reply=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(reply.text);assert.equal(parsed.error,undefined,reply.text);return parsed.result;
 }finally{php.exit();}
}

test('start creates the durable state and settings without any pool, cron or native call; stop keeps them',async()=>{
 const out=await lifecycle(`$start=btrdRuntimeStart();$settings=json_decode(file_get_contents('/boot/config/plugins/btrfs.director/settings.json'),true);
  $marker=is_file('/boot/config/plugins/btrfs.director/state/.state-owner');$again=btrdRuntimeStart();$revision=btrdStateRead(btrdLoadContext(btrdRuntimeAuth()),'runtime','stop')['revision'];$stop=btrdRuntimeStop();
  return ['start'=>$start['code'],'again'=>$again['code'],'keys'=>array_keys($settings),'marker'=>$marker,'revision'=>$revision,'stop'=>$stop['code'],'cron'=>is_file('/boot/config/plugins/btrfs.director/worker.cron'),'calls'=>count($GLOBALS['btrd_test_calls']),'status'=>btrdRuntimeStatus()['code']];`);
 assert.deepEqual(out,{start:'READY',again:'READY',keys:['capabilities','helper_sha256','schema'],marker:true,revision:4,stop:'STOPPED',cron:false,calls:0,status:'STOPPED'});
});

test('stopping keeps the progress of a scrub that cannot be stopped',async()=>{
 const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 const out=await lifecycle(`btrdRuntimeStart();$ctx=btrdLoadContext(btrdRuntimeAuth());$ref=['kind'=>'filesystem','fsid'=>'${fsid}','uuid'=>null,'subvol_id'=>'5','path_token'=>'','mount_identity'=>'mount'];
  btrdStateWrite($ctx,'jobs','s1',['schema'=>1,'type'=>'scrub-start','state'=>'running','scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1]);
  $run=btrdRunPath($ctx);foreach([$run.'/scrub',$run.'/scrub/${fsid}']as$d)mkdir($d,0700);file_put_contents($run.'/scrub/${fsid}/scrub.status.${fsid}','half');chmod($run.'/scrub/${fsid}/scrub.status.${fsid}',0600);
  $code=null;try{btrdRuntimeStop();}catch(Throwable $e){$code=$e instanceof BTRDException?$e->errorCode:$e->getMessage();}
  return ['failed'=>$code!==null,'saved'=>@file_get_contents($ctx['paths']['state'].'/scrub/${fsid}/scrub.status.${fsid}')];`);
 assert.deepEqual(out,{failed:true,saved:'half'});
});

test('old settings stop the start before anything is created and do not block a stop',async()=>{
 const legacy=JSON.stringify({schema:1,state_path:'/var/lib/btrfs.director/state',state_source_root:{}});
 const out=await lifecycle(`chmod('/boot/config/plugins/btrfs.director/settings.json',0600);$code=null;try{btrdRuntimeStart();}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'state'=>file_exists('/boot/config/plugins/btrfs.director/state'),'stop'=>btrdRuntimeStop()['code'],'kept'=>file_get_contents('/boot/config/plugins/btrfs.director/settings.json')];`,{'/boot/config/plugins/btrfs.director/settings.json':legacy});
 assert.deepEqual(out,{code:'SETTINGS_LEGACY',state:false,stop:'STOPPED',kept:legacy});
});

test('files emptied by a power cut stop neither the start nor the stop',async()=>{
 const out=await lifecycle(`btrdRuntimeStart();$base='/boot/config/plugins/btrfs.director';foreach(['settings.json','state/.state-owner','state/runtime/stop.json','worker.cron']as$name){file_put_contents($base.'/'.$name,'');chmod($base.'/'.$name,0600);}
  $start=btrdRuntimeStart();$ctx=btrdLoadContext(btrdRuntimeAuth());
  return ['start'=>$start['code'],'settings'=>filesize($base.'/settings.json')>0,'stopped'=>btrdStateRead($ctx,'runtime','stop')['stopped'],'cron'=>is_file($base.'/worker.cron'),'stop'=>(static function()use($ctx,$base){btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'completed','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);file_put_contents($base.'/state/jobs/j1.json','');return btrdRuntimeStop()['code'];})()];`,{'/usr/local/sbin/update_cron':'#!/bin/bash\n'},Array.from({length:3},()=>({exit:0,stdout:'',stderr:''})));
 assert.deepEqual(out,{start:'READY',settings:true,stopped:false,cron:false,stop:'STOPPED'});
});

/* One Director state with device jobs, a fake helper that records what it is asked, and the kernel's busy flag. */
const deviceState=`btrdRuntimeStart();$ctx=btrdLoadContext(btrdRuntimeAuth());
  // The liveness check of a worker reads the boot id of the system itself.
  $boot=trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'))?:'boot-1';
  $job=static function(string $id,string $type,string $state,string $fsid,array $input=[])use($ctx,$boot){$ref=['kind'=>'filesystem','fsid'=>$fsid,'subvol_id'=>'5','mount_identity'=>['root_token'=>'x','mount_id'=>'30']];
    btrdStateWrite($ctx,'jobs',$id,($id==='d1'?[]:['process'=>['pid'=>999999,'pgid'=>999999,'boot_id'=>$id==='earlier'?'boot-0':$boot,'start_time'=>'1','job_id'=>$id]])+['schema'=>1,'type'=>$type,'state'=>$state,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>['device'=>$input],'stages'=>[],'retained'=>[],'created_at'=>time(),'revision'=>0]);};
  $busy=static function(string $fsid,string $what){mkdir('/fx/btrfs/'.$fsid,0755,true);file_put_contents('/fx/btrfs/'.$fsid.'/exclusive_operation',$what."\\n");};
  $a='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';$b='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';$c='cccccccc-cccc-cccc-cccc-cccccccccccc';$ctx['paths']['btrfs_sys']='/fx/btrfs';$ctx['paths']['proc']='/fx/proc';mkdir('/fx/proc/sys/kernel/random',0755,true);file_put_contents('/fx/proc/sys/kernel/random/boot_id',$boot."\n");`;

test('removing the plugin is refused while a device operation is active, like an upgrade',async()=>{
 const out=await lifecycle(deviceState+`$job('d1','device-remove','running',$a,['devid'=>'2']);
  $code=null;try{btrdRuntimeStop('/boot/config/plugins/btrfs.director/settings.json',false,true);}catch(BTRDException $e){$code=$e->errorCode;}
  return ['code'=>$code,'status'=>btrdRuntimeStatus()['code'],'action'=>btrdRuntimeOperation('remove')];`);
 assert.deepEqual(out,{code:'UPGRADE_BUSY',status:'READY',action:'remove-stop'});
});

test('an array stop cancels what the Director started and only names what it cannot prove is its own',async()=>{
 const out=await lifecycle(deviceState+`
  $job('rm','device-remove','running',$a,['devid'=>'2']);$job('rp','device-replace','recovery_required',$b,['devid'=>'1','device'=>'sdd']);$job('add','device-add','running',$c,['device'=>'sde']);$job('old','device-resize','completed',$a,['devid'=>'1','size'=>'max']);
  $d='dddddddd-dddd-dddd-dddd-dddddddddddd';$job('earlier','device-remove','recovery_required',$d,['devid'=>'2']);
  $e='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';$job('stale','device-resize','recovery_required',$e,['devid'=>'1','size'=>'max']);
  $busy($a,'device remove');$busy($b,'device replace');$busy($c,'device add');$busy($d,'device remove');$busy($e,'resize');
  // Only the worker of 'rm' is still alive.
  $ctx['process_probe']=static fn()=>['pid'=>999999,'pgid'=>999999,'boot_id'=>$boot,'start_time'=>'1','job_id'=>'rm'];
  $asked=[];$ctx['process']=static function(array $argv,string $input)use(&$asked){$r=json_decode($input,true);$asked[]=$r['operation'];return['schema'=>1,'ok'=>true,'operation'=>$r['operation'],'data'=>$r['operation']==='device-replace-status'?['state'=>'running','target'=>'/dev/nothing']:['exit'=>0,'output'=>'']];};
  $fs=static fn(string $id)=>['fsid'=>$id,'mountpoint'=>'/mnt/disks/'.$id[0],'root'=>['path_token'=>btrdPathTokenEncode('/mnt/disks/'.$id[0]),'fsid'=>$id,'uuid'=>$id,'subvol_id'=>'5','mount_id'=>'30','ino'=>'256'],'root_ref'=>['kind'=>'filesystem','fsid'=>$id,'subvol_id'=>'5','mount_identity'=>['root_token'=>'x','mount_id'=>'30']]];
  $foreign=btrdDeviceStop($ctx,['filesystems'=>[$fs($a),$fs($b),$fs($c),$fs($d),$fs($e)]]);
  $marked=[];foreach(['rm','rp','add']as$id)$marked[$id]=btrdStateRead($ctx,'jobs',$id)['cancel_requested']??false;
  $active=btrdDeviceActive($ctx,false,array_keys($foreign));sort($asked);sort($active);ksort($foreign);
  return ['asked'=>$asked,'marked'=>$marked,'active'=>$active,'foreign'=>$foreign];`);
 assert.deepEqual(out.asked,['device-remove-cancel','device-replace-status']);
 assert.deepEqual(out.foreign,{earlier:'Remove device',rp:'Replace device',stale:'Resize device'});
 assert.deepEqual(out.marked,{rm:true,rp:false,add:true});
 assert.deepEqual(out.active,['Add device','Remove device']);
});

test('a replace whose job was closed while the pool was not mounted is still watched when the kernel goes on with it',async()=>{
 const out=await lifecycle(deviceState+`
  $job('rp','device-replace','failed',$a,['devid'=>'1','device'=>'sdd']);$job('done','device-replace','failed',$b,['devid'=>'1','device'=>'sde']);
  btrdJobMerge($ctx,'rp',static function(array $row){$row['device_outcome']='unreadable';return$row;});
  $before=btrdDeviceActive($ctx);$busy($a,'device replace');$busy($b,'device replace');$after=btrdDeviceActive($ctx);unlink('/fx/btrfs/'.$a.'/exclusive_operation');return ['before'=>$before,'after'=>$after,'blind'=>btrdDeviceActive($ctx)];`);
 // An operation that cannot be read does not hold the array for the sake of a closed job.
 assert.deepEqual(out,{before:[],after:['Replace device'],blind:[]});
});

test('a closed replace job lets go once its replace is cancelled, and only then',async()=>{
 const out=await lifecycle(deviceState+`$fs=['mountpoint'=>'/mnt/disks/a','root'=>['path_token'=>btrdPathTokenEncode('/mnt/disks/a'),'fsid'=>$a,'uuid'=>$a,'subvol_id'=>'5','mount_id'=>'30','ino'=>'256']];
  $states=[];$ctx['process']=static function(array $argv,string $input)use(&$states){$r=json_decode($input,true);return['schema'=>1,'ok'=>true,'operation'=>$r['operation'],'data'=>['state'=>array_shift($states),'target'=>'/dev/sdd']];};
  $r=[];foreach(['cancelled'=>['running','canceled'],'finished'=>['finished'],'stillRunning'=>['running']]as$id=>$list){$job($id,'device-replace','failed',$a,['devid'=>'1','device'=>'sdd']);btrdJobMerge($ctx,$id,static function(array $row){$row['device_outcome']='unreadable';return$row;});
   $states=$list;btrdDeviceReplaceLetGo($ctx,$fs,btrdStateRead($ctx,'jobs',$id),$id==='stillRunning'?0:5);$row=btrdStateRead($ctx,'jobs',$id);$r[$id]=[$row['state'],$row['device_outcome'],btrdDeviceReplaceLeft($row),count($states)];}
  $job('live','device-replace','running',$a,['devid'=>'1','device'=>'sdd']);$states=['canceled'];btrdDeviceReplaceLetGo($ctx,$fs,btrdStateRead($ctx,'jobs','live'),5);$r['live']=[btrdStateRead($ctx,'jobs','live')['state'],count($states)];return $r;`);
 assert.deepEqual(out,{cancelled:['cancelled','cancelled',false,0],finished:['failed','unreadable',true,0],stillRunning:['failed','unreadable',true,0],live:['running',1]});
});

test('an array stop cancels a replace that went on after its job was closed, and the job lets go of it',async()=>{
 const out=await lifecycle(deviceState+`$job('rp','device-replace','failed',$a,['devid'=>'1','device'=>'sdd']);
  btrdJobMerge($ctx,'rp',static function(array $row){$row['device_outcome']='unreadable';$row['error']='DEVICE_STATE_UNKNOWN';$row['payload']['device_plan']=['devid'=>'1','current'=>['uuid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc'],'device'=>['name'=>'sdd','bytes'=>'1048576','serial'=>'S1','by_id'=>null]];return$row;});
  mkdir('/fx/sys/class/block/sdd/device',0755,true);foreach(['dev'=>'8:48','size'=>'2048','device/serial'=>'S1']as$name=>$text)file_put_contents('/fx/sys/class/block/sdd/'.$name,$text."\\n");$ctx['paths']['sys']='/fx/sys';
  $busy($a,'device replace');$asked=[];$state='running';
  $ctx['process']=static function(array $argv,string $input)use(&$asked,&$state,$a,$c){$r=json_decode($input,true);$op=$r['operation'];$asked[]=$op;if($op==='device-replace-cancel')$state='canceled';
   return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>match($op){'device-replace-status'=>['state'=>$state,'target'=>'/dev/sdd'],'device-replace-cancel'=>['exit'=>0,'output'=>''],
    'diagnostics'=>['schema'=>1,'complete'=>true,'readonly'=>false,'counters_reset'=>false,'fsid'=>$a,'spaces'=>[],'maintenance'=>[],'devices'=>[['devid'=>'1','uuid'=>$c,'path'=>'/dev/sdb','missing'=>false,'total_bytes'=>'1048576','used_bytes'=>'0','errors'=>null]]]}];};
  $fs=['fsid'=>$a,'mountpoint'=>'/mnt/disks/a','root'=>['path_token'=>btrdPathTokenEncode('/mnt/disks/a'),'fsid'=>$a,'uuid'=>$a,'subvol_id'=>'5','mount_id'=>'30','ino'=>'256'],'root_ref'=>['kind'=>'filesystem','fsid'=>$a,'subvol_id'=>'5','mount_identity'=>['root_token'=>'x','mount_id'=>'30']]];
  $foreign=btrdDeviceStop($ctx,['filesystems'=>[$fs]]);$row=btrdStateRead($ctx,'jobs','rp');return ['foreign'=>$foreign,'cancels'=>count(array_keys($asked,'device-replace-cancel')),'state'=>$row['state'],'outcome'=>$row['device_outcome'],'error'=>$row['error']??null];`);
 assert.deepEqual(out,{foreign:[],cancels:1,state:'cancelled',outcome:'cancelled',error:null});
});

// A manual job has no next run: after the short retries it says why it waits, and the launcher takes it again.
test('a job still busy after the retries says so and keeps the launcher until it is taken',async()=>{
 const out=await scenario(`${queued('j1')}$tries=0;btrdDrainQueue($ctx,static function()use(&$tries){$tries++;btrdFail('BUSY','held');},static fn()=>null,static fn()=>null);
  $job=btrdStateRead($ctx,'jobs','j1');$seen=['state'=>$job['state'],'waiting'=>$job['waiting']??null,'waits_for'=>btrdHistory($ctx,[])['active'][0]['waiting_for']??null,'needed'=>btrdCronNeeded($ctx),'source'=>${source_()}];
  ${done}btrdDrainQueue($ctx,$dispatch,static fn()=>null,static fn()=>null);return $seen+['then'=>btrdCronNeeded($ctx),'ran'=>$ran];`,fixture(published));
 assert.deepEqual(out,{state:'queued',waiting:'BUSY',waits_for:'another operation that holds the same data',needed:true,source:own,then:false,ran:['j1']});
});

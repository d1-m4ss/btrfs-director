// Unraid installs plugins before the pools are mounted: a filesystem that is not there says nothing about a schedule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const A='11111111-1111-1111-1111-111111111111',B='22222222-2222-2222-2222-222222222222',OTHER='33333333-3333-3333-3333-333333333333';
const fixture={files:{'/helper':'verified'},settings:{paths:{sys:'/fixture-sys'},native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),
 capabilities:{'property-get':true},auth:{authenticated:true,method:'CLI',scheduler:true,worker:true,session_id:'director-scheduler'}}};
// Two pools that can be mounted and unmounted; the helper answers from what is mounted.
const world=`
 $GLOBALS['pools']=['/mnt/pool0'=>['fsid'=>'${A}','uuid'=>'aaaaaaaa-0000-0000-0000-000000000001'],'/mnt/pool1'=>['fsid'=>'${B}','uuid'=>'aaaaaaaa-0000-0000-0000-000000000002']];
 $GLOBALS['mounted']=[];
 $mount=static function(array $paths,int $first=31):void{$text="1 0 0:1 / / rw - rootfs rootfs rw\\n";$GLOBALS['mounted']=[];$id=$first;foreach($paths as$path=>$type){if(is_int($path)){$path=$type;$type='btrfs';}$GLOBALS['mounted'][$path]=(string)$id;$disks='/fixture-sys/fs/btrfs/'.$GLOBALS['pools'][$path]['fsid'].'/devices';if($type==='btrfs'){if(!is_dir($disks))mkdir($disks,0700,true);touch($disks.'/vd'.$id);}$text.="$id 1 0:$id / $path rw - $type /dev/vd$id rw\\n";$id++;}file_put_contents('/proc/self/mountinfo',$text);};
 $ctx['process']=static function(array $argv,string $input):array{
  $request=json_decode($input,true);if(!is_array($request))return['exit'=>0,'stdout'=>'','stderr'=>''];
  $path=base64_decode(strtr($request['expected_scope']['roots'][0]['path_token'],'-_','+/'));$pool=$GLOBALS['pools'][$path];$op=$request['operation'];
  $data=$op==='identity'?['identity'=>['fsid'=>$pool['fsid'],'uuid'=>$pool['fsid'],'subvol_id'=>'5','ino'=>'256','mount_id'=>$GLOBALS['mounted'][$path],'ro'=>false]]
   :['complete'=>true,'default_subvol_id'=>'5','subvolumes'=>[['fsid'=>$pool['fsid'],'uuid'=>$pool['uuid'],'subvol_id'=>'256','ino'=>'256','path_token'=>btrdPathTokenEncode('data'),'ro'=>false]]];
  return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];};
 $source=static function(int $pool)use($ctx):array{foreach(btrdInventory($ctx)['filesystems']as$fs)if($fs['mountpoint']==='/mnt/pool'.$pool)return$fs['subvolumes'][0]['ref'];throw new RuntimeException('not mounted');};
 $reboot=static function(string $boot='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'):void{file_put_contents('/proc/sys/kernel/random/boot_id',$boot."\\n");};
 $enable=static function(string $id,string $kind,int $target=-1)use($ctx,$source):void{$ref=$source(0);$targets=$target<0?[]:[['id'=>'t1','type'=>'local','ref'=>$source($target)]];
  $scope=['objects'=>[$ref],'targets'=>$target<0?[]:[$targets[0]['ref']],'exclusions'=>[]];
  btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'id'=>$id,'kind'=>$kind,'name'=>$id,'enabled'=>true,'source'=>$ref,'scope'=>$scope,'targets'=>$targets,'created_at'=>1,
   'timing'=>['frequency'=>'hourly','timezone'=>'UTC','minute'=>0,'hour'=>0,'interval'=>15,'weekday'=>1,'day'=>1,'month'=>1],'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>1]]);};
 $refresh=static function()use(&$ctx):array{return btrdRefreshRuntimeDefinitions($ctx);};
 $tick=static function()use(&$ctx):array{btrdProtectionTick($ctx,static fn()=>null);$out=[];foreach(btrdStateList($ctx,'jobs')as$job)$out[]=$job['definition_id'];sort($out);return$out;};
 $state=static function(string $id)use($ctx):array{$d=btrdStateRead($ctx,'definitions',$id);return[$d['enabled'],$d['binding_blocked']??null,btrdGrantCheck($ctx,$d,$d['scope'])['code']];};
 // A queued job runs only if every reviewed reference is what the disks hold now.
 $runs=static function(string $id)use($ctx):bool{$d=btrdStateRead($ctx,'definitions',$id);try{foreach(array_merge($d['scope']['objects'],$d['scope']['targets'])as$ref)btrdCurrentRef($ctx,$ref);return true;}catch(BTRDException){return false;}};
 $issues=static function()use($ctx):array{return array_values(array_filter(array_column(btrdOverview($ctx)['issues'],'message','key'),static fn($key)=>str_starts_with((string)$key,'definition:'),ARRAY_FILTER_USE_KEY));};
 $mount(['/mnt/pool0','/mnt/pool1']);
`;
const run=script=>scenario(world+script,fixture);

test('install before the pools are mounted, started with them: the schedule stays on and runs',async()=>{
 const out=await run(`$enable('p','policy');$reboot();$mount([]);$install=$refresh();$between=$state('p');$quiet=$tick();
  $mount(['/mnt/pool0','/mnt/pool1'],41);$started=$refresh();
  return ['install'=>$install,'between'=>$between,'quiet'=>$quiet,'started'=>$started,'state'=>$state('p'),'jobs'=>$tick(),'runs'=>$runs('p')];`);
 assert.deepEqual(out,{install:{updated:[],blocked:[]},between:[true,null,'GRANT_VALID'],quiet:[],started:{updated:['p'],blocked:[]},state:[true,null,'GRANT_VALID'],jobs:['p'],runs:true});
});

test('a pool mounted late, after the started event, is bound by the next minute pass',async()=>{
 const out=await run(`$enable('p','policy');$reboot();$mount([]);$refresh();$refresh();$first=$tick();
  $mount(['/mnt/pool0'],51);return ['first'=>$first,'jobs'=>$tick(),'state'=>$state('p'),'runs'=>$runs('p')];`);
 assert.deepEqual(out,{first:[],jobs:['p'],state:[true,null,'GRANT_VALID'],runs:true});
});

test('a pool absent for a whole boot keeps the schedule, spends no run and says nothing every minute',async()=>{
 const out=await run(`$enable('p','policy');$reboot();$mount([]);$refresh();$jobs=[];for($i=0;$i<5;$i++){$GLOBALS['btrd_test_now']+=3600;$jobs=$tick();}
  return ['jobs'=>$jobs,'state'=>$state('p'),'cursor'=>btrdStateReadOptional($ctx,'schedule','p'),'issues'=>$issues()];`);
 assert.deepEqual(out,{jobs:[],state:[true,null,'GRANT_VALID'],cursor:null,issues:[]});
});

test('another filesystem at the same place turns the schedule off, and Overview says so',async()=>{
 for(const [name,change] of [['another btrfs',"$GLOBALS['pools']['/mnt/pool0']['fsid']='"+OTHER+"';$mount(['/mnt/pool0'],61);"],['another type',"$mount(['/mnt/pool0'=>'xfs'],61);"],['subvolume gone',"$GLOBALS['pools']['/mnt/pool0']['uuid']='aaaaaaaa-0000-0000-0000-00000000000f';$mount(['/mnt/pool0'],61);"]]){
  const out=await run(`$enable('p','policy');$reboot();${change}$answer=$refresh();return ['answer'=>$answer,'state'=>array_slice($state('p'),0,2),'issues'=>$issues()];`);
  assert.deepEqual(out.answer,{updated:[],blocked:[{id:'p',code:'REBIND_REVIEW_REQUIRED'}]},name);
  assert.deepEqual(out.state,[false,'REBIND_REVIEW_REQUIRED'],name);
  assert.equal(out.issues.length,1,name);assert.match(out.issues[0],/"p" was turned off.*Review it/,name);
 }
});

test('a replication whose target alone is absent stays on, fails nothing and is bound when the target returns',async()=>{
 const out=await run(`$enable('r','replication',1);$reboot();$mount(['/mnt/pool0'],71);$first=$refresh();$gone=$state('r');$quiet=$tick();
  $mount(['/mnt/pool0','/mnt/pool1'],81);$GLOBALS['btrd_test_now']+=60;return ['first'=>$first,'gone'=>$gone,'quiet'=>$quiet,'jobs'=>$tick(),'state'=>$state('r'),'runs'=>$runs('r')];`);
 assert.deepEqual(out,{first:{updated:['r'],blocked:[]},gone:[true,null,'GRANT_VALID'],quiet:[],jobs:['r'],state:[true,null,'GRANT_VALID'],runs:true});
});

test('pools mounted again in the same boot, as after an array stop and start, keep their schedules',async()=>{
 const out=await run(`$enable('p','policy');$mount(['/mnt/pool0'],91);$answer=$refresh();return ['answer'=>$answer,'state'=>$state('p'),'runs'=>$runs('p')];`);
 assert.deepEqual(out,{answer:{updated:['p'],blocked:[]},state:[true,null,'GRANT_VALID'],runs:true});
});

// Nothing recorded why an earlier build turned a schedule off, so it cannot be proven that only a pool was missing.
test('a schedule an earlier build turned off is not turned on again, and stays visible',async()=>{
 const out=await run(`$enable('p','policy');$d=btrdStateRead($ctx,'definitions','p');$d['enabled']=false;unset($d['grant']);$d['binding_blocked']='REBIND_REVIEW_REQUIRED';btrdStateCas($ctx,'definitions','p',$d['revision'],$d);
  $reboot();$answer=$refresh();$after=btrdStateRead($ctx,'definitions','p');return ['enabled'=>$after['enabled'],'grant'=>isset($after['grant']),'issues'=>$issues()];`);
 assert.equal(out.enabled,false);assert.equal(out.grant,false);assert.equal(out.issues.length,1);
});

// Every try reads the disk, so a list that stays incomplete must not keep it awake.
test('a subvolume list that cannot be read is asked again after 1, 2, 4 … 60 minutes, not every minute',async()=>{
 const out=await run(`$enable('p','policy');$reboot();$mount(['/mnt/pool0'],95);$GLOBALS['broken']=true;$GLOBALS['lists']=0;$inner=$ctx['process'];
  $ctx['process']=static function(array $argv,string $input,array $options=[])use($inner):array{$reply=$inner($argv,$input);if(($reply['data']['subvolumes']??null)!==null){$GLOBALS['lists']++;if($GLOBALS['broken'])$reply['data']['complete']=false;}return$reply;};
  $per=static function(int $minutes)use($ctx):int{$before=$GLOBALS['lists'];for($i=0;$i<$minutes;$i++){btrdRebindReturned($ctx);$GLOBALS['btrd_test_now']+=60;}return$GLOBALS['lists']-$before;};
  $hour=$per(63);$day=$per(181);$before=$state('p');$again=$per(1);$mount(['/mnt/pool0','/mnt/pool1'],95);$remount=$per(1);$GLOBALS['broken']=false;$per(60);return ['hour'=>$hour,'later'=>$day,'again'=>$again,'remount'=>$remount,'before'=>$before,'after'=>$state('p'),'runs'=>$runs('p'),'file'=>is_file(btrdRunDirectory($ctx,'locks').'/.rebind-wait')];`);
 assert.deepEqual(out,{hour:6,later:4,again:0,remount:1,before:[true,null,'GRANT_VALID'],after:[true,null,'GRANT_VALID'],runs:true,file:false});
});

test('a helper with unique mount IDs: an enabled schedule is read once, then only after a new mounting',async()=>{
 const out=await run(`$plain=$ctx['process'];$GLOBALS['reads']=0;$GLOBALS['unique']=2147483000;
  $ctx['process']=static function(array $argv,string $input)use($plain):array{$request=json_decode($input,true);if(is_array($request))$GLOBALS['reads']++;$answer=$plain($argv,$input);if(isset($answer['data']['identity']))$answer['data']['identity']['mount_id']=(string)($GLOBALS['unique']+(int)$answer['data']['identity']['mount_id']);return$answer;};
  $GLOBALS['ctx']=$ctx;$source=static function(int $pool)use($ctx):array{foreach(btrdInventory($ctx)['filesystems']as$fs)if($fs['mountpoint']==='/mnt/pool'.$pool)return$fs['subvolumes'][0]['ref'];};$ref=$source(0);$scope=['objects'=>[$ref],'targets'=>[],'exclusions'=>[]];
  btrdStateCas($ctx,'definitions','p',0,['schema'=>1,'id'=>'p','kind'=>'policy','name'=>'p','enabled'=>true,'source'=>$ref,'scope'=>$scope,'targets'=>[],'created_at'=>1,'timing'=>['frequency'=>'hourly','timezone'=>'UTC','minute'=>0,'hour'=>0,'interval'=>15,'weekday'=>1,'day'=>1,'month'=>1],'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>1]]);
  $passes=static function()use($ctx):array{$out=[];for($i=0;$i<4;$i++){$GLOBALS['reads']=0;btrdRebindReturned($ctx);$out[]=$GLOBALS['reads']>0;$GLOBALS['btrd_test_now']+=7200;}return$out;};
  $first=$passes();$dir='/fixture-sys/fs/btrfs/${A}';rename($dir,'/fixture-sys/old');mkdir($dir.'/devices',0700,true);touch($dir.'/devices/vd31');$GLOBALS['unique']+=100;$again=$passes();
  $d=btrdStateRead($ctx,'definitions','p');return ['first'=>$first,'again'=>$again,'enabled'=>$d['enabled'],'mount'=>$d['source']['mount_identity']['mount_id']];`);
 assert.deepEqual(out.first,[true,false,false,false]);assert.deepEqual(out.again.slice(-2),[false,false]);assert.equal(out.again[0],true);assert.equal(out.enabled,true);assert.equal(out.mount,'2147483131');
});

test('while a rollback that waits holds the subvolume the minute pass reads no disk, and asks again after it ends',async()=>{
 const out=await run(`$enable('p','policy');$ref=$source(0);$reboot();$mount(['/mnt/pool0'],61);
  $plain=$ctx['process'];$GLOBALS['reads']=0;$ctx['process']=static function(array $argv,string $input)use($plain):array{$GLOBALS['reads']++;return$plain($argv,$input);};
  $job=['schema'=>1,'id'=>'r','type'=>'rollback','state'=>'recovery_required','scope'=>['objects'=>[$ref]],'stages'=>[['name'=>'rollback-intent','evidence'=>['source'=>['fsid'=>$ref['fsid'],'uuid'=>$ref['uuid']]]]],'created_at'=>1,'updated_at'=>1];btrdStateCas($ctx,'jobs','r',0,$job);
  $held=[];for($i=0;$i<3;$i++){$GLOBALS['reads']=0;btrdRebindReturned($ctx);$held[]=$GLOBALS['reads'];$GLOBALS['btrd_test_now']+=7200;}
  $old=btrdStateRead($ctx,'jobs','r');$old['state']='completed';btrdStateCas($ctx,'jobs','r',$old['revision'],$old);$GLOBALS['reads']=0;btrdRebindReturned($ctx);
  return ['held'=>$held,'after'=>$GLOBALS['reads']>0,'mount'=>btrdStateRead($ctx,'definitions','p')['source']['mount_identity']['mount_id']];`);
 assert.deepEqual(out,{held:[0,0,0],after:true,mount:'61'});
});

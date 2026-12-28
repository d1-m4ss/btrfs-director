import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const helper='verified helper';
const line=(id,device,path,source)=>`${id} 1 ${device} / ${path} rw - btrfs ${source} rw\n`;
const mountinfo=(pool=30)=>line(pool,'0:40','/mnt/pool','/dev/sdb1')+line(31,'0:41','/mnt/disk1','/dev/md1p1');
const fixture={files:{'/proc/self/mountinfo':mountinfo(),'/helper':helper},settings:{auth:web}};

// A sysfs with an SSD partition and one Unraid array disk, and a native helper that answers per mountpoint.
const setup=`
 $ctx['size_start']=static function(){}; // no process to start here
 $ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
 $ctx['paths']['sys']='/fsys';$ctx['paths']['disks_ini']='/fdisks.ini';
 $block=static function(string $path,?string $rotational=null,array $slaves=[]){$dir='/fsys/devices/'.$path;if(!is_dir($dir))mkdir($dir,0755,true);if(!is_dir('/fsys/class/block'))mkdir('/fsys/class/block',0755,true);symlink($dir,'/fsys/class/block/'.basename($path));
  if($rotational!==null){mkdir($dir.'/queue');file_put_contents($dir.'/queue/rotational',$rotational."\\n");}else file_put_contents($dir.'/partition',"1\\n");
  if($slaves){mkdir($dir.'/slaves');foreach($slaves as$slave)symlink('/fsys/class/block/'.$slave,$dir.'/slaves/'.$slave);}};
 $members=static function(string $fsid,array $names){mkdir('/fsys/fs/btrfs/'.$fsid.'/devices',0755,true);foreach($names as$name)touch('/fsys/fs/btrfs/'.$fsid.'/devices/'.$name);};
 $block('sdb','0');$block('sdb/sdb1');$block('sda','1');$block('md1p1','0');$members('${A}',['sdb1']);
 file_put_contents('/fdisks.ini',"[\\"disk1\\"]\\nname=\\"disk1\\"\\ndevice=\\"sda\\"\\ndeviceSb=\\"md1p1\\"\\nstatus=\\"DISK_OK\\"\\n");
 $calls=[];$broken=[];
 $ctx['process']=static function(array $argv,string $input)use(&$calls,&$broken):array{$request=json_decode($input,true);$op=$request['operation'];$path=base64_decode(strtr($request['expected_scope']['roots'][0]['path_token'],'-_','+/'));$mount=str_starts_with($path,'/mnt/pool')?'/mnt/pool':'/mnt/disk1';$calls[]=$op.' '.$mount;
  $fsid=$mount==='/mnt/pool'?'${A}':'${B}';$done=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];$fail=static fn(string $code)=>['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$code,'message'=>$code]];
  if(in_array($mount,$broken,true))return$fail('NATIVE_IO');
  if($op==='identity')return$done(['identity'=>['fsid'=>$fsid,'uuid'=>$fsid,'subvol_id'=>'5','mount_id'=>'30','ino'=>'256','ro'=>false]]);
  if($op==='list')return$done(['complete'=>true,'subvolumes'=>[['uuid'=>str_replace('-4','-5',$fsid),'subvol_id'=>'257','path_token'=>btrdPathTokenEncode('data'),'ro'=>false]]]);
  if($op==='diagnostics')return$done(['schema'=>1,'complete'=>true,'readonly'=>false,'counters_reset'=>false,'fsid'=>$fsid,'spaces'=>[],'devices'=>[],'maintenance'=>['balance'=>['known'=>true,'active'=>false],'replace'=>['known'=>true,'active'=>false]]]);
  if($op==='quota-state')return$done(['enabled'=>false,'consistent'=>false,'rescan_running'=>false]);
  if($op==='compression-get')return$done(['compression'=>str_contains($path,'/data')?'zstd':'none','verified'=>true,'rewrites_extents'=>false]);
  return$fail('SCRUB_STATE_MISSING');};
 $read=static fn(string $action,array $query=[])=>btrdHttpRead($action,$query,$GLOBALS['ctx']);
 $rows=static fn(array $inventory)=>array_column($inventory['filesystems'],null,'mountpoint');
`;
const run=(script,extra=fixture)=>scenario(setup+script,extra);

test('before any check every mounted filesystem is listed unchecked, from the mount table and sysfs only',async()=>{
 const out=await run(`$inventory=$read('inventory');$r=$rows($inventory);
  return ['top'=>array_intersect_key($inventory,array_flip(['complete','mutable','checked_at','refresh'])),'pool'=>$r['/mnt/pool'],'disk'=>$r['/mnt/disk1'],'calls'=>$calls,'gone'=>array_values(array_intersect(array_keys($inventory),['setup_required','setup_resume','waiting_for_state']))];`);
 assert.deepEqual(out.calls,[]);assert.deepEqual(out.gone,[]);
 assert.deepEqual(out.top,{complete:true,mutable:true,checked_at:null,refresh:{hdd:0,ssd:30}});
 const row={checked:false,checked_at:null,diagnostics:null,subvolumes:[],complete:false,ro:false,mount_flags:{nodatacow:false,nodatasum:false}};
 assert.deepEqual(out.pool,{...row,fsid:A,mountpoint:'/mnt/pool',aliases:['/mnt/pool'],device:'0:40',media:'ssd'});
 assert.deepEqual(out.disk,{...row,fsid:null,mountpoint:'/mnt/disk1',aliases:['/mnt/disk1'],device:'0:41',media:'unknown'});
});

test('refresh checks the named filesystems, stores the result and later reads use no disk',async()=>{
 const out=await run(`$members('${B}',['md1p1']);$one=$read('refresh',['mountpoints'=>['/mnt/pool']]);$asked=$calls;$calls=[];
  $inventory=$read('inventory');$overview=$read('overview');$ref=$rows($inventory)['/mnt/pool']['root_ref'];$diagnostics=$read('diagnostics',['ref'=>$ref]);$quota=$read('quota_state',['ref'=>$ref]);$stored=$calls;
  $live=$read('quota_state',['ref'=>$ref,'live'=>true]);
  return ['asked'=>$asked,'one'=>$rows($one),'stored'=>$stored,'inventory'=>$inventory,'rows'=>$rows($inventory),'overview'=>$overview,'diagnostics'=>$diagnostics,'quota'=>$quota,'live'=>$live,'after'=>$calls,'now'=>$GLOBALS['btrd_test_now']];`);
 assert.ok(out.asked.length>0&&out.asked.every(call=>call.endsWith(' /mnt/pool')),JSON.stringify(out.asked));
 assert.deepEqual(out.stored,[]);
 const pool=out.rows['/mnt/pool'];
 assert.equal(pool.checked,true);assert.equal(pool.checked_at,out.now);assert.equal(pool.subvolumes.length,1);assert.equal(pool.diagnostics.health,'healthy');assert.equal(pool.diagnostics.scrub.known,false);assert.equal(pool.media,'ssd');assert.equal(pool.subvolumes[0].protection_known,true);
 assert.equal(out.rows['/mnt/disk1'].checked,false);assert.equal(out.rows['/mnt/disk1'].media,'hdd');assert.equal(out.rows['/mnt/disk1'].fsid,B);
 assert.equal(out.inventory.checked_at,out.now);assert.equal(out.inventory.complete,true);assert.equal(out.inventory.mutable,true);assert.ok(out.inventory.capabilities!==undefined&&out.inventory.server_timezone);
 assert.equal(out.overview.timestamp,out.now);assert.equal(out.overview.cached,true);assert.deepEqual(out.overview.filesystems.map(row=>[row.mountpoint,row.health]),[['/mnt/pool','healthy']]);
 assert.equal(out.diagnostics.health,'healthy');assert.equal(out.quota.known,true);assert.equal(out.quota.observed_at,out.now);assert.equal(out.live.known,true);
 assert.ok(out.after.includes('quota-state /mnt/pool')&&out.after.every(call=>call.endsWith(' /mnt/pool')),JSON.stringify(out.after));
});

test('max_age skips a record that is young enough',async()=>{
 const out=await run(`$read('refresh');$calls=[];$GLOBALS['btrd_test_now']+=60;$read('refresh',['max_age'=>300]);$young=$calls;$read('refresh',['max_age'=>30]);$old=count($calls);$calls=[];$read('refresh');return [$young,$old>0,count($calls)>0];`);
 assert.deepEqual(out,[[],true,true]);
});

test('diagnostics and quota state without a record answer NOT_CHECKED without a disk',async()=>{
 const out=await run(`$ref=['kind'=>'filesystem','fsid'=>'${A}','subvol_id'=>'5','mount_identity'=>['mount_id'=>'30']];$code=null;try{$read('diagnostics',['ref'=>$ref]);}catch(BTRDException$e){$code=$e->errorCode;}$quota=$read('quota_state',['ref'=>$ref]);return [$code,$quota['known'],$quota['reason'],$calls];`);
 assert.deepEqual(out,['NOT_CHECKED',false,'NOT_CHECKED',[]]);
});

test('a failed check makes the answer incomplete, not the other filesystems view only, and it stays unchecked',async()=>{
 const out=await run(`$read('refresh',['mountpoints'=>['/mnt/pool']]);$before=$read('inventory');$broken=['/mnt/disk1'];$after=$read('refresh',['mountpoints'=>['/mnt/disk1']]);$r=$rows($after);
  return ['before'=>[$before['complete'],$before['mutable']],'after'=>[$after['complete'],$after['mutable']],'disk'=>[$r['/mnt/disk1']['checked'],$r['/mnt/disk1']['subvolumes']],'pool'=>$r['/mnt/pool']['checked'],'issues'=>array_column($after['issues'],'mountpoint')];`);
 assert.deepEqual(out,{before:[true,true],after:[false,true],disk:[false,[]],pool:true,issues:['/mnt/disk1']});
});

test('only a problem that no filesystem is named for makes everything view only',async()=>{
 const out=await run(`$read('refresh',['mountpoints'=>['/mnt/pool']]);$group=btrdCheckGroups()[0];$record=btrdCheckRead($ctx,$group);$record['issues'][]=['mountpoint'=>null,'code'=>'STATE_UNAVAILABLE','message'=>'x'];btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical($record));
  $stored=$read('inventory');$after=$read('refresh',['mountpoints'=>['/mnt/pool'],'max_age'=>3600]);return [[$stored['complete'],$stored['mutable']],[$after['complete'],$after['mutable']]];`);
 assert.deepEqual(out,[[false,false],[false,false]]);
});

test('one filesystem that cannot be stored or read back does not stop the others',async()=>{
 const out=await run(`$path=btrdCheckPath($ctx,'/mnt/pool');mkdir($path,0700);$failed=$read('refresh');$r=$rows($failed);$later=$read('inventory');
  return ['complete'=>$failed['complete'],'issues'=>array_column($failed['issues'],'mountpoint'),'pool'=>$r['/mnt/pool']['checked'],'disk'=>$r['/mnt/disk1']['checked'],'later'=>count($later['filesystems'])];`);
 assert.deepEqual(out,{complete:false,issues:['/mnt/pool'],pool:false,disk:true,later:2});
});

test('a record of another mount or boot is not shown',async()=>{
 const out=await run(`$read('refresh',['mountpoints'=>['/mnt/pool']]);file_put_contents('/proc/self/mountinfo',${JSON.stringify(mountinfo(99)).replace(/\$/g,'\\$')});$mounted=$rows($read('inventory'))['/mnt/pool']['checked'];
  file_put_contents('/proc/self/mountinfo',${JSON.stringify(mountinfo())});$back=$rows($read('inventory'))['/mnt/pool']['checked'];file_put_contents('/proc/sys/kernel/random/boot_id',"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\\n");return [$mounted,$back,$rows($read('inventory'))['/mnt/pool']['checked']];`);
 assert.deepEqual(out,[false,true,false]);
});

test('media is HDD when any member rotates and unknown when a member cannot be resolved',async()=>{
 const out=await run(`$block('nvme0n1','0');$block('nvme0n1/nvme0n1p1');$block('dm-0','0',['nvme0n1p1']);$block('dm-1','0',['md1p1']);$block('md2p1','0');$block('loop2','0');
  $media=static function(array $names)use($ctx){static $n=0;$fsid=sprintf('cccccccc-cccc-cccc-cccc-%012d',++$n);mkdir('/fsys/fs/btrfs/'.$fsid.'/devices',0755,true);foreach($names as$name)touch('/fsys/fs/btrfs/'.$fsid.'/devices/'.$name);return btrdMedia($ctx,$fsid);};
  return ['partition'=>$media(['nvme0n1p1']),'dm'=>$media(['dm-0']),'array'=>$media(['md1p1']),'luks_array'=>$media(['dm-1']),'mixed'=>$media(['nvme0n1p1','sda']),'mixed_unknown'=>$media(['nvme0n1p1','sdz1']),'unlisted_array'=>$media(['md2p1']),'loop'=>$media(['loop2']),'none'=>btrdMedia($ctx,null)];`);
 assert.deepEqual(out,{partition:'ssd',dm:'ssd',array:'hdd',luks_array:'hdd',mixed:'hdd',mixed_unknown:'unknown',unlisted_array:'unknown',loop:'unknown',none:'unknown'});
});

test('refresh times are preferences and any subset can be saved',async()=>{
 const out=await run(`$defaults=$read('preferences');$saved=btrdHttpMutation('preferences_save',['refresh_hdd'=>900],$ctx);$days=btrdHttpMutation('preferences_save',['job_retention_days'=>3,'refresh_ssd'=>0],$ctx);
  $bad=[];foreach([['refresh_hdd'=>45],['refresh_ssd'=>'30'],['other'=>1]]as$input)try{btrdHttpMutation('preferences_save',$input,$ctx);$bad[]=null;}catch(BTRDException$e){$bad[]=$e->errorCode;}
  return [$defaults,$saved,$days,$read('preferences'),$read('inventory')['refresh'],$bad];`);
 const extra={menu_location:'Main:2',subvolume_exclusion:'',notifications_enabled:true,space_warning_percent:80,space_critical_percent:90,snap_max_days_alert:30,snap_prefix:'',snap_pattern:'Y-m-d-His',snapshot_folder:'',show_subvolume_sizes:true};
 for(const answer of out.slice(0,4)){assert.equal(answer.destructive_mode,false);delete answer.destructive_mode;delete answer.destructive_actions;delete answer.destructive_shrink_actions;}
 assert.deepEqual(out.slice(0,5),[{job_retention_days:7,refresh_hdd:0,refresh_ssd:30,...extra},{job_retention_days:7,refresh_hdd:900,refresh_ssd:30,...extra},{job_retention_days:3,refresh_hdd:900,refresh_ssd:0,...extra},{job_retention_days:3,refresh_hdd:900,refresh_ssd:0,...extra},{hdd:900,ssd:0}]);
 assert.ok(out[5].every(code=>typeof code==='string'),JSON.stringify(out[5]));
});

test('a finished job has its filesystems checked and stored before its final state; a failed check changes nothing in the job and marks the list old',async()=>{
 const out=await run(`$read('refresh');$inventory=$read('inventory');$calls=[];
  $object=$rows($inventory)['/mnt/pool']['subvolumes'][0]['ref'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'director-worker'];
  $queue=static function(string $id)use(&$ctx,$object){btrdStateWrite($ctx,'jobs',$id,['schema'=>1,'type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[$object],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);};
  $ctx['handlers']['snapshot']=static fn()=>['ok'=>true,'evidence'=>['verified'=>true]];
  $seen=null;$ctx['job_check']=static function(array $job)use(&$ctx,&$seen){$seen=btrdStateRead($ctx,'jobs',$job['id'])['state'];btrdCheckAfterJob($ctx,$job);};
  $queue('j1');$GLOBALS['btrd_test_now']+=100;$done=btrdWork($ctx,'j1')['state'];$checked=$calls;$calls=[];$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'web'];$after=$rows(btrdHttpRead('inventory',[],$ctx))['/mnt/pool']['checked_at'];
  $broken=['/mnt/pool'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'director-worker'];$queue('j2');$failed=btrdWork($ctx,'j2')['state'];$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'web'];$old=$rows(btrdHttpRead('inventory',[],$ctx))['/mnt/pool'];$stale=[$old['checked'],$old['stale']['code']??null];
  return ['seen'=>$seen,'done'=>$done,'checked'=>$checked,'after'=>$after===$GLOBALS['btrd_test_now'],'failed_check_job'=>$failed,'stale'=>$stale];`);
 assert.equal(out.seen,'running');assert.equal(out.done,'completed');assert.equal(out.after,true);
 assert.ok(out.checked.length>0&&out.checked.every(call=>call.endsWith(' /mnt/pool')),JSON.stringify(out.checked));
 assert.equal(out.failed_check_job,'completed');assert.deepEqual(out.stale,[true,'NATIVE_IO']);
});

// A Cancel that is asked and refused writes to the journal twice: once the request, once taking it back.
test('a refused Cancel during a run or its last disk check does not spoil the job',async()=>{
 const out=await run(`$read('refresh');$object=$rows($read('inventory'))['/mnt/pool']['subvolumes'][0]['ref'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'director-worker'];
  $queue=static function(string $id)use(&$ctx,$object){btrdStateWrite($ctx,'jobs',$id,['schema'=>1,'type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[$object],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);};
  $clock=$ctx['clock'];$racing=false;$plain=$ctx;$asked=static function(string $id)use($plain){foreach([true,false]as$value)btrdJobMerge($plain,$id,static function(array $row)use($value){$row['cancel_requested']=$value;return$row;});};
  $ctx['clock']=static function()use(&$racing,$clock,$asked){if($racing!==false){$id=$racing;$racing=false;$asked($id);}return $clock();};
  $ctx['job_check']=static fn(array $job)=>$asked($job['id']);
  $ctx['handlers']['snapshot']=static function(array $ctx,array $job)use(&$racing){$racing=$job['id'];btrdJobCheckpoint($ctx,$job['id'],'step',['verified'=>true]);if($job['id']==='j2')btrdFail('NATIVE_FAILED','broken');return ['ok'=>true,'evidence'=>['verified'=>true]];};
  $rowsOut=[];foreach(['j1','j2']as$id){$queue($id);$row=btrdWork($ctx,$id);$rowsOut[]=[$row['state'],$row['error']??null,array_column($row['stages'],'name')];}
  return $rowsOut;`);
 assert.deepEqual(out,[['completed',null,['execution_intent','step','result']],['recovery_required','NATIVE_FAILED',['execution_intent','step','interrupted']]]);
});

test('a live lookup reads only the filesystem of the request',async()=>{
 const out=await run(`$members('${B}',['md1p1']);$read('refresh');$inventory=$read('inventory');$object=$rows($inventory)['/mnt/pool']['subvolumes'][0]['ref'];$calls=[];$broken=['/mnt/disk1'];$found=btrdCurrentRef($ctx,$object)['ref']['uuid']===$object['uuid'];return [$found,$calls];`);
 assert.equal(out[0],true);assert.ok(out[1].every(call=>call.endsWith(' /mnt/pool')),JSON.stringify(out[1]));
});

test('a check stores compression for writable subvolumes and inventory reads use no disk',async()=>{
 const out=await run(`$one=$read('refresh',['mountpoints'=>['/mnt/pool']]);$asked=$calls;$calls=[];$inventory=$read('inventory');$list=$rows($inventory)['/mnt/pool']['subvolumes'];return ['compression'=>$list[0]['compression']??null,'calls'=>$calls,'requested'=>array_values(array_filter($asked,fn($c)=>str_starts_with($c,'compression-get')))];`);
 assert.equal(out.compression,'zstd');assert.deepEqual(out.calls,[]);assert.ok(out.requested.length===1&&out.requested[0].endsWith('/mnt/pool'),JSON.stringify(out.requested));
});


test('a future checked_at after a backward clock change is treated as stale and checked again',async()=>{
 const out=await run(`$now=$ctx['clock']();
  btrdWritePrivateText(btrdCheckPath($ctx,'/mnt/pool'),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>'/mnt/pool','device'=>'0:40','mount_id'=>'30','mount_epoch'=>fileinode('/fsys/fs/btrfs/${A}'),'checked_at'=>$now+1000,'filesystem'=>['fsid'=>'${A}'],'issues'=>[],'diagnostics'=>null,'quota'=>null]));
  $inventory=$read('refresh',['mountpoints'=>['/mnt/pool'],'max_age'=>30]);
  $record=btrdCheckRead($ctx,['path'=>'/mnt/pool','device'=>'0:40','mount_id'=>'30','source'=>'/dev/sdb1']);
  return ['calls'=>count($calls),'checked_at'=>$record['checked_at']??null,'now'=>$now,'complete'=>$inventory['complete']];`);
 assert.ok(out.calls > 0,'future timestamp must not suppress a due check');
 assert.ok(out.checked_at <= out.now,'the new check replaces the impossible future timestamp');
});

test('the array stopped and started again with the same mount ID and device: the old result is not used',async()=>{
 const out=await run(`$members('${B}',['md1p1']);$read('refresh',['mountpoints'=>['/mnt/pool','/mnt/disk1']]);$before=$rows($read('inventory'));
  $dir='/fsys/fs/btrfs/${A}';rename($dir,'/fsys/old-mount');$members('${A}',['sdb1']);$calls=[];$after=$rows($read('inventory'));$again=$rows($read('refresh',['mountpoints'=>['/mnt/pool']]));
  return ['before'=>[$before['/mnt/pool']['checked'],$before['/mnt/disk1']['checked']],'after'=>[$after['/mnt/pool']['checked'],$after['/mnt/disk1']['checked']],'again'=>$again['/mnt/pool']['checked']];`);
 assert.deepEqual(out,{before:[true,true],after:[false,true],again:true});
});
test('the first check after a start reads only unchecked filesystems and nothing once the plugin is stopped',async()=>{
 const out=await run(`file_put_contents('/fvar.ini','fsState="Started"'."\\n");$ctx['paths']['var_ini']='/fvar.ini';
  $before=$read('inventory')['first_check'];btrdStateCas($ctx,'runtime','stop',0,['schema'=>1,'stopped'=>true]);btrdFirstCheck($ctx);$stopped=$calls;btrdStateCas($ctx,'runtime','stop',1,['schema'=>1,'stopped'=>false]);
  $broken=['/mnt/pool'];btrdFirstCheck($ctx);$first=$rows($read('inventory'));$broken=[];$calls=[];btrdFirstCheck($ctx);$again=array_values(array_unique(array_map(static fn($c)=>explode(' ',$c)[1],$calls)));$calls=[];btrdFirstCheck($ctx);
  $after=$read('inventory');file_put_contents('/fvar.ini','fsState="Starting"'."\\n");
  return ['before'=>$before,'stopped'=>$stopped,'pool'=>$first['/mnt/pool']['checked'],'disk'=>$first['/mnt/disk1']['checked'],'again'=>$again,'none'=>$calls,'after'=>$after['first_check'],'checked'=>array_column($after['filesystems'],'checked'),'starting'=>$read('inventory')['first_check']];`);
 assert.equal(out.before,false);assert.deepEqual(out.stopped,[]);
 assert.deepEqual([out.pool,out.disk],[false,true],'one that fails does not stop the others');
 assert.deepEqual(out.again,['/mnt/pool'],'only the one that is still unchecked');assert.deepEqual(out.none,[]);assert.equal(out.after,false);assert.deepEqual(out.checked,[true,true]);
 assert.equal(out.starting,true,'the disks are mounted before the array start is over');
});
// The lock that marks a running check and the detached process need real Linux: flock does nothing in php-wasm.
test('every successful start of the plugin launches the first check apart from the start',()=>{
 const lifecycle=readFileSync('src/include/BTRDLifecycle.php','utf8'),script=readFileSync('src/scripts/btrd-protection.php','utf8'),checks=readFileSync('src/include/BTRDChecks.php','utf8');
 assert.match(lifecycle,/btrdRuntimeStartFailed\(null\);\}catch\(Throwable\)\{\}btrdFirstCheckStart\(\$action\);return\$result;/);
 assert.match(lifecycle,/try\{btrdFirstCheckExpect\(240\);\}catch\(Throwable\)\{\}\s+try\{\$result=btrdLifecycleAct/);assert.match(lifecycle,/catch\(Throwable\$error\)\{\s+try\{btrdFirstCheckExpect\(0\)/);
 assert.match(checks,/btrdDetachedPhp\(realpath\([^;]*btrd-protection\.php'\),\['--first-check'\]\)/);assert.match(script,/'--first-check'=>btrdFirstCheck\(\$ctx\)/);
});
test('a check that was announced counts as running until it ended, was taken back or its time is over',async()=>{
 const out=await run(`if(!is_dir('/var/lib/btrfs.director'))mkdir('/var/lib/btrfs.director',0700,true);file_put_contents('/var/lib/btrfs.director/.owner',"btrfs.director:runtime:1\\n");chmod('/var/lib/btrfs.director/.owner',0600);$file=BTRD_FIRST_CHECK_FILE;$pending=static fn()=>$read('inventory')['first_check'];
  $none=$pending();btrdFirstCheckExpect(60);$announced=$pending();btrdFirstCheckExpect(0);$back=$pending();
  btrdFirstCheckExpect(60);btrdFirstCheck($ctx);$ended=[$pending(),is_file($file)];$checked=array_column($read('inventory')['filesystems'],'checked');
  $old=[];foreach([-1,5000]as$left){file_put_contents($file,json_encode(['until'=>time()+$left,'id'=>'a']));$old[]=$pending();}file_put_contents($file,'damaged');$old[]=$pending();
  // A start that comes while the last disk is read announces its own check.
  unlink($file);btrdFirstCheckExpect(60);foreach(glob(btrdRunDirectory($ctx,'checks').'/*')as$record)unlink($record);$inner=$ctx['process'];$ctx['process']=static function(array $argv,string $input)use($inner){btrdFirstCheckExpect(60);return$inner($argv,$input);};btrdFirstCheck($ctx);
  return ['none'=>$none,'announced'=>$announced,'back'=>$back,'ended'=>$ended,'checked'=>$checked,'old'=>$old,'newer'=>is_file($file)];`);
 assert.deepEqual(out,{none:false,announced:true,back:false,ended:[false,false],checked:[true,true],old:[false,false,false],newer:true});
});
test('a disk that an earlier check read only in part is read again, and a check that ends during the answer is not reported as over',async()=>{
 const out=await run(`$whole=$ctx['process'];$ctx['process']=static function(array $argv,string $input)use($whole):array{$request=json_decode($input,true);return$request['operation']==='diagnostics'?['schema'=>1,'ok'=>false,'operation'=>'diagnostics','error'=>['code'=>'HELPER_ABI','message'=>'changed']]:$whole($argv,$input);};
  btrdFirstCheck($ctx);$partly=$rows($read('inventory'))['/mnt/pool']['diagnostics'];$ctx['process']=$whole;$calls=[];btrdFirstCheck($ctx);$again=$rows($read('inventory'))['/mnt/pool']['diagnostics'];$read2=count($calls);$calls=[];btrdFirstCheck($ctx);
  return ['partly'=>$partly['reason']??null,'again'=>isset($again['reason']),'read'=>$read2>0,'none'=>$calls];`);
 assert.deepEqual(out,{partly:'HELPER_ABI',again:false,read:true,none:[]});
 const http=readFileSync('src/include/BTRDHttp.php','utf8');assert.ok(http.indexOf('btrdFirstCheckPending($ctx)')<http.indexOf('btrdStoredInventory($ctx)'),'asked before the results are read');
});
test('a disk that fails in the first check does not make the others view only, and an array start is awaited',async()=>{
 const out=await run(`if(!is_dir('/var/lib/btrfs.director'))mkdir('/var/lib/btrfs.director',0700,true);file_put_contents('/var/lib/btrfs.director/.owner',"btrfs.director:runtime:1\\n");chmod('/var/lib/btrfs.director/.owner',0600);$ctx['paths']['var_ini']='/fvar.ini';
  $broken=['/mnt/disk1'];btrdFirstCheck($ctx);$i=$read('inventory');$asked=$read('refresh',['mountpoints'=>['/mnt/disk1']]);
  $states=[];btrdFirstCheckExpect(null);foreach(['Stopped','Starting','Started','Stopping']as$state){file_put_contents('/fvar.ini','fsState="'.$state.'"'."\\n");$states[$state]=btrdFirstCheckPending($ctx);}
  return ['mutable'=>$i['mutable'],'checked'=>array_column($i['filesystems'],'checked','mountpoint'),'asked'=>[$asked['mutable'],array_column($asked['issues'],'code')],'states'=>$states];`);
 assert.equal(out.mutable,true);assert.deepEqual(out.checked,{'/mnt/pool':true,'/mnt/disk1':false});assert.deepEqual(out.asked,[true,['NATIVE_IO']],'who asks for the disk is told why it fails');
 assert.deepEqual(out.states,{Stopped:false,Starting:true,Started:true,Stopping:false});
 const lifecycle=readFileSync('src/include/BTRDLifecycle.php','utf8');assert.match(lifecycle,/if\(\$action==='stop'&&\$fixtureRoot===null\)try\{btrdFirstCheckExpect\(null\);\}/);
});

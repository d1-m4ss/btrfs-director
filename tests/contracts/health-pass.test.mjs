// R-03: health and space stay current without reading a disk. R-16: virtual and emulated devices are not SSDs.
// R-17: a failed check after a job keeps the last good list, marked old.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const helper='verified helper';
const line=(id,device,path,source)=>`${id} 1 ${device} / ${path} rw - btrfs ${source} rw\n`;
const mounts=line(30,'0:40','/mnt/pool','/dev/sda1')+line(31,'0:41','/mnt/disk1','/dev/sdb1');
const fixture={files:{'/proc/self/mountinfo':mounts,'/helper':helper},settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'web'}}};

// Two filesystems on rotating disks and a helper whose counters, fill level and failures the test sets.
const setup=`
 ini_set('error_log','/error.log');
 $ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
 $ctx['paths']['sys']='/fsys';$ctx['paths']['disks_ini']='/fdisks.ini';
 mkdir('/fsys/class/block',0755,true);
 foreach(['sda','sdb']as$disk){mkdir('/fsys/devices/'.$disk.'/queue',0755,true);file_put_contents('/fsys/devices/'.$disk.'/queue/rotational',"1\\n");mkdir('/fsys/devices/'.$disk.'/'.$disk.'1');file_put_contents('/fsys/devices/'.$disk.'/'.$disk.'1/partition',"1\\n");
  symlink('/fsys/devices/'.$disk,'/fsys/class/block/'.$disk);symlink('/fsys/devices/'.$disk.'/'.$disk.'1','/fsys/class/block/'.$disk.'1');}
 foreach(['${A}'=>'sda1','${B}'=>'sdb1']as$fsid=>$name){mkdir('/fsys/fs/btrfs/'.$fsid.'/devices',0755,true);touch('/fsys/fs/btrfs/'.$fsid.'/devices/'.$name);}
 $calls=[];$sent=[];$broken=[];$errors=['/mnt/pool'=>'0','/mnt/disk1'=>'0'];$full=['/mnt/pool'=>'10','/mnt/disk1'=>'10'];$subvolumes=1;$during=null;
 $ctx['process']=static function(array $argv,string $input,array $limits=[])use(&$calls,&$sent,&$broken,&$errors,&$full,&$subvolumes,&$during):array{
  if(str_ends_with($argv[0],'/notify')){$sent[]=$argv[array_search('-m',$argv)+1];return['exit'=>0];}
  if($argv[0]!=='/helper')return['exit'=>1,'stdout'=>'','stderr'=>''];
  $request=json_decode($input,true);$op=$request['operation'];$mount=base64_decode(strtr($request['expected_scope']['roots'][0]['path_token'],'-_','+/'));$light=($request['payload']['health_only']??false)===true;
  $calls[]=($light?'health':$op).' '.$mount;$fsid=$mount==='/mnt/pool'?'${A}':'${B}';$done=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];$fail=static fn(string $code)=>['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$code,'message'=>$code]];
  if($light&&$during!==null)$during($mount);
  if(in_array($mount,$broken,true))return$fail('NATIVE_IO');
  if($op==='identity')return$done(['identity'=>['fsid'=>$fsid,'uuid'=>$fsid,'subvol_id'=>'5','mount_id'=>$mount==='/mnt/pool'?'30':'31','ino'=>'256','ro'=>false]]);
  if($op==='list'){$rows=[];for($i=0;$i<$subvolumes;$i++)$rows[]=['uuid'=>substr($fsid,0,-1).$i,'subvol_id'=>(string)(257+$i),'path_token'=>btrdPathTokenEncode('data'.$i),'ro'=>false];return$done(['complete'=>true,'subvolumes'=>$rows]);}
  if($op==='diagnostics'){$data=['schema'=>1,'complete'=>true,'readonly'=>false,'fsid'=>$fsid,'expected_devices'=>'1','spaces'=>[['flags'=>'1','total_bytes'=>'100','used_bytes'=>$full[$mount]]],
     'devices'=>[['devid'=>'1','uuid'=>$fsid,'path_token'=>btrdPathTokenEncode($mount==='/mnt/pool'?'/dev/sda1':'/dev/sdb1'),'missing'=>false,'total_bytes'=>'100','used_bytes'=>'100','errors'=>[$errors[$mount],'0','0','0','0']]]];
   return$done($light?$data:$data+['counters_reset'=>false,'maintenance'=>['balance'=>['known'=>true,'active'=>false],'replace'=>['known'=>true,'active'=>false]]]);}
  if($op==='quota-state')return$done(['enabled'=>false,'consistent'=>false,'rescan_running'=>false]);
  if($op==='compression-get')return$done(['compression'=>'none','verified'=>true,'rewrites_extents'=>false]);
  return$fail('SCRUB_STATE_MISSING');};
 $rows=static fn()=>array_column(btrdStoredInventory($GLOBALS['ctx'])['filesystems'],null,'mountpoint');
 $stored=static fn(string $path)=>json_decode((string)file_get_contents(btrdCheckPath($GLOBALS['ctx'],$path)),true);
 $later=static function(int $seconds){$GLOBALS['btrd_test_now']+=$seconds;};
`;
const run=(script,extra=fixture)=>scenario(setup+script,extra);

test('the minute pass keeps health and space current with "No refresh", and only health and space',async()=>{
 const out=await run(`btrdRefresh($ctx);$before=$stored('/mnt/pool');$calls=[];
  btrdMonitorPass($ctx);$early=$calls;
  $later(300);$errors['/mnt/pool']='3';$full['/mnt/disk1']='99';$subvolumes=5;btrdMonitorPass($ctx);$light=$calls;$after=$stored('/mnt/pool');$r=$rows();
  $calls=[];$later(60);btrdMonitorPass($ctx);
  return ['early'=>$early,'light'=>$light,'again'=>$calls,'sent'=>$sent,'now'=>$GLOBALS['btrd_test_now'],'checked'=>$before['checked_at'],'after'=>$after['checked_at'],'kept'=>$after['filesystem']===$before['filesystem'],
   'row'=>array_intersect_key($r['/mnt/pool'],array_flip(['checked_at','health_checked_at'])),'subvolumes'=>count($r['/mnt/pool']['subvolumes']),'health'=>$r['/mnt/pool']['diagnostics']['health'],
   'used'=>$r['/mnt/disk1']['diagnostics']['spaces'][0]['used_bytes'],'pressure'=>$r['/mnt/disk1']['diagnostics']['spaces'][0]['pressure'],'top'=>array_intersect_key(btrdStoredInventory($ctx),array_flip(['checked_at','mutable','complete']))];`);
 assert.deepEqual(out.early,[]);
 assert.deepEqual(out.light,['health /mnt/pool','health /mnt/disk1']);
 assert.deepEqual(out.again,[]);
 assert.equal(out.after,out.checked);assert.equal(out.kept,true);assert.equal(out.subvolumes,1);
 assert.deepEqual(out.row,{checked_at:out.checked,health_checked_at:out.now-60});
 assert.equal(out.health,'warning');assert.equal(out.used,'99');assert.equal(out.pressure,true);
 assert.deepEqual(out.top,{checked_at:out.checked,complete:true,mutable:true});
 assert.equal(out.sent.length,2);assert.match(out.sent.join('\n'),/Nonzero device error counters \(\/dev\/sda1: write 3\)/);assert.match(out.sent.join('\n'),/\/mnt\/disk1: Data space is at least 90% used/);
});

test('the health pass runs with notifications off and no definitions, and never starts a first check',async()=>{
 const out=await run(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);
  btrdRefresh($ctx,['/mnt/pool']);$calls=[];$later(300);$answer=btrdMonitorPass($ctx);
  return ['calls'=>$calls,'answer'=>$answer,'unchecked'=>$rows()['/mnt/disk1']['checked']];`);
 assert.deepEqual(out.calls,['health /mnt/pool']);assert.deepEqual(out.answer,{enabled:false,sent:[]});assert.equal(out.unchecked,false);
});

test('a stop ends the health pass, and one filesystem that fails does not stop the others',async()=>{
 const out=await run(`btrdRefresh($ctx);$later(300);$broken=['/mnt/pool'];$errors['/mnt/disk1']='1';$calls=[];btrdHealthRefresh($ctx);$r=$rows();$first=$calls;
  $broken=[];$later(300);$calls=[];if(!is_dir(dirname(BTRD_STOP_REQUEST)))mkdir(dirname(BTRD_STOP_REQUEST),0700,true);touch(BTRD_STOP_REQUEST);clearstatcache();btrdHealthRefresh($ctx);
  return ['first'=>$first,'stopped'=>$calls,'failed'=>$r['/mnt/pool']['health_checked_at']===$r['/mnt/pool']['checked_at'],'other'=>$r['/mnt/disk1']['diagnostics']['health']];`);
 assert.deepEqual(out.first,['health /mnt/pool','health /mnt/disk1']);assert.deepEqual(out.stopped,[]);assert.equal(out.failed,true);assert.equal(out.other,'warning');
});

test('a full check that finished while the health was read is not overwritten',async()=>{
 const out=await run(`btrdRefresh($ctx);$later(300);$errors['/mnt/pool']='1';
  $during=static function(string $mount)use(&$during,$later,&$subvolumes,&$errors,$ctx){if($mount!=='/mnt/pool')return;$during=null;$subvolumes=2;$errors['/mnt/pool']='0';btrdRefresh($ctx,['/mnt/pool']);$errors['/mnt/pool']='1';};
  btrdHealthRefresh($ctx);$r=$rows()['/mnt/pool'];return [count($r['subvolumes']),$r['diagnostics']['health'],$r['health_checked_at']===$r['checked_at']];`);
 assert.deepEqual(out,[2,'healthy',true]);
});

test('the launcher is kept while a Btrfs filesystem is mounted, but not once a stop is requested',async()=>{
 const out=await run(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);$needed=[btrdCronNeeded($ctx)];
  if(!is_dir(dirname(BTRD_STOP_REQUEST)))mkdir(dirname(BTRD_STOP_REQUEST),0700,true);touch(BTRD_STOP_REQUEST);clearstatcache();$needed[]=btrdCronNeeded($ctx);return $needed;`);
 assert.deepEqual(out,[true,false]);
});

test('a launcher that only the health pass needs and cannot be published does not fail the caller',async()=>{
 const out=await run(`btrdStateCas($ctx,'preferences','alerts',0,['schema'=>1,'notifications_enabled'=>false]);
  $ctx['paths']['cron_source']='/fixture/worker.cron';$ctx['paths']['cron_updater']='/missing';
  $result=btrdCronSync($ctx);return ['ok'=>$result['ok'],'code'=>$result['code']];`);
 assert.deepEqual(out,{ok:false,code:'CRON_UNAVAILABLE'});
});

test('virtual devices and an emulated array disk are not taken for solid state',async()=>{
 const out=await run(`$block=static function(string $path,string $rotational){mkdir('/fsys/devices/'.$path.'/queue',0755,true);file_put_contents('/fsys/devices/'.$path.'/queue/rotational',$rotational."\\n");symlink('/fsys/devices/'.$path,'/fsys/class/block/'.basename($path));};
  $block('virtual/block/nbd0','0');$block('virtual/block/rbd0','0');$block('ssd','0');foreach(['md1p1','md2p1','md3p1']as$md)$block('virtual/block/'.$md,'0');
  file_put_contents('/fdisks.ini',"[disk1]\\ndevice=ssd\\ndeviceSb=md1p1\\nstatus=DISK_OK\\n[disk2]\\ndevice=ssd\\ndeviceSb=md2p1\\nstatus=DISK_DSBL\\n[disk3]\\ndevice=ssd\\ndeviceSb=md3p1\\n");
  $answer=[];foreach(['nbd0','rbd0','ssd','md1p1','md2p1','md3p1']as$name)$answer[$name]=btrdRotational('/fsys','/fdisks.ini',$name);return $answer;`);
 assert.deepEqual(out,{nbd0:null,rbd0:null,ssd:false,md1p1:false,md2p1:null,md3p1:null});
});

const job=`$job=['scope'=>['objects'=>[['fsid'=>'${A}']]]];`;
test('a failed check after a job keeps the last good list, marked old, and names the filesystem that is',async()=>{
 const out=await run(`btrdRefresh($ctx);$checked=$rows()['/mnt/pool']['checked_at'];${job}
  $later(100);$broken=['/mnt/pool'];btrdCheckAfterJob($ctx,$job);$i=btrdStoredInventory($ctx);$old=array_column($i['filesystems'],null,'mountpoint')['/mnt/pool'];
  $broken=[];btrdRefresh($ctx,['/mnt/pool'],3600);$now=btrdStoredInventory($ctx);$new=array_column($now['filesystems'],null,'mountpoint')['/mnt/pool'];
  return ['checked'=>$checked,'old'=>[$old['checked'],$old['checked_at'],count($old['subvolumes']),$old['complete'],$old['stale']['code']??null,$old['stale']['since']??null],'mutable'=>$i['mutable'],'issue'=>$i['issues'],
   'new'=>[$new['complete'],isset($new['stale']),$now['mutable'],$new['checked_at']]];`);
 assert.deepEqual(out.old,[true,out.checked,1,false,'NATIVE_IO',out.checked+100]);
 assert.equal(out.mutable,true,'the other filesystems stay changeable; the page holds back this one by its issue');
 assert.deepEqual(out.issue,[{mountpoint:'/mnt/pool',code:'NATIVE_IO',message:'/mnt/pool: the last check failed, so the list shown is old. NATIVE_IO'}]);
 assert.deepEqual(out.new,[true,false,true,out.checked+100]);
});

test('a filesystem with no good list stays unchecked after a failed check, and the timer retries an old one by its interval',async()=>{
 const out=await run(`${job}$broken=['/mnt/pool'];btrdCheckAfterJob($ctx,$job);$none=$rows()['/mnt/pool']['checked'];
  $broken=[];btrdRefresh($ctx,['/mnt/pool']);btrdStateCas($ctx,'preferences','refresh',0,['schema'=>1,'refresh_hdd'=>900,'refresh_ssd'=>0]);
  $later(1000);$broken=['/mnt/pool'];btrdCheckAfterJob($ctx,$job);$calls=[];$later(60);btrdMonitorRefreshDue($ctx);$pool=static fn()=>count(preg_grep('~/mnt/pool~',$GLOBALS['calls']));$soon=$pool();$later(900);btrdMonitorRefreshDue($ctx);
  return ['none'=>$none,'soon'=>$soon,'later'=>$pool()>0];`);
 assert.deepEqual(out,{none:false,soon:0,later:true});
});

test('the first check of the disks leaves once a stop is requested',async()=>{
 const out=await run(`if(!is_dir(dirname(BTRD_STOP_REQUEST)))mkdir(dirname(BTRD_STOP_REQUEST),0700,true);touch(BTRD_STOP_REQUEST);clearstatcache();btrdFirstCheck($ctx);return $calls;`);
 assert.deepEqual(out,[]);
});

// The minute passes of a number of minutes; what the owner is told afterwards.
const passes=`$minutes=static function(int $count)use($later){for($i=0;$i<$count;$i++){$later(60);btrdMonitorPass($GLOBALS['ctx']);}};
 $told=static function()use(&$sent){return count(preg_grep('/has not been read since/',$sent));};
 $seen=static function()use($rows){$o=btrdOverview($GLOBALS['ctx']);$i=btrdStoredInventory($GLOBALS['ctx']);$mine=array_values(array_filter($o['issues'],static fn($x)=>$x['code']==='HEALTH_UNREAD'));
  return ['text'=>$mine[0]['message']??null,'count'=>count($mine),'health'=>$rows()['/mnt/disk1']['diagnostics']['health'],'other'=>$rows()['/mnt/pool']['diagnostics']['health'],'mutable'=>$i['mutable'],'complete'=>$i['complete'],'inventory'=>$i['issues']];};
`;

test('health that fails to be read for three intervals is told once, and is gone after a good read',async()=>{
 const out=await run(passes+`btrdRefresh($ctx);$broken=['/mnt/disk1'];$minutes(14);$early=$seen()+['told'=>$told()];
  $minutes(1);$late=$seen()+['told'=>$told()];$minutes(30);$still=$seen()+['told'=>$told()];
  $broken=[];$minutes(1);$good=$seen()+['told'=>$told()];
  return compact('early','late','still','good');`);
 assert.equal(out.early.count,0);assert.equal(out.early.told,0);assert.equal(out.early.health,'healthy');
 assert.match(out.late.text,/^Health of \/mnt\/disk1 has not been read since \d{4}-\d\d-\d\d \d\d:\d\d\.$/);
 assert.deepEqual([out.late.count,out.late.told,out.late.health,out.late.other],[1,1,'unknown','healthy']);
 assert.deepEqual([out.late.mutable,out.late.complete,out.late.inventory],[true,true,[]]);
 assert.deepEqual([out.still.count,out.still.told,out.still.text],[1,1,out.late.text]);
 assert.deepEqual([out.good.count,out.good.told,out.good.health],[0,1,'healthy']);
});

test('a start, a pause and a clock change are not taken for failed reads',async()=>{
 const out=await run(passes+`btrdRefresh($ctx);$broken=['/mnt/disk1'];
  $later(86400);btrdMonitorPass($ctx);$start=$seen()['count'];
  $minutes(8);$later(3600);btrdMonitorPass($ctx);$minutes(8);$pause=$seen()['count'];
  $later(-7200);btrdRefresh($ctx);$minutes(8);$later(-600);$minutes(8);$clock=$seen()['count'];
  return ['start'=>$start,'pause'=>$pause,'clock'=>$clock,'told'=>$told()];`);
 assert.deepEqual(out,{start:0,pause:0,clock:0,told:0});
});

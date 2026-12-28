import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

/* One fake server: disks.ini as Unraid writes it, a cache pool, whole disks, a partition, dm, loop and nvme. */
export const unraid=`
function section($name,$device,$type){return "[\\"$name\\"]\\nname=\\"$name\\"\\ndevice=\\"$device\\"\\nstatus=\\"DISK_OK\\"\\ntype=\\"$type\\"\\ncolor=\\"green-on\\"\\n";}
function disk($name,$rdev){$dir='/fx/sys/class/block/'.$name;mkdir($dir,0755,true);file_put_contents($dir.'/dev',$rdev."\\n");file_put_contents($dir.'/size',"2097152\\n");}
$ini=section('parity','sdp','Parity').section('disk1','sdq','Data').section('cache','sdr','Cache').section('flash','sdf','Flash');
disk('sdd','8:48');disk('nvme0n1','259:0');disk('loop9','7:9');disk('dm-0','253:0');disk('sdq','65:0');
disk('sdg','8:96');mkdir('/fx/sys/class/block/sdg/sdg1',0755,true);mkdir('/fx/sys/class/block/sdg1',0755,true);file_put_contents('/fx/sys/class/block/sdg1/partition',"1\\n");file_put_contents('/fx/sys/class/block/sdg1/dev',"8:97\\n");file_put_contents('/fx/sys/class/block/sdg1/size',"2000\\n");file_put_contents('/fx/sys/class/block/sdg/sdg1/partition',"1\\n");
mkdir('/fx/sys/class/block/loop9/loop',0755,true);file_put_contents('/fx/sys/class/block/loop9/loop/backing_file','/x.img');
mkdir('/fx/pools',0755,true);file_put_contents('/fx/pools/cache.cfg','');
file_put_contents('/fx/disks.ini',$ini);file_put_contents('/fx/mountinfo','');file_put_contents('/fx/swaps',"Filename\\n");
$fx=['paths'=>['sys'=>'/fx/sys','dev'=>'/fx/dev','mountinfo'=>'/fx/mountinfo','swaps'=>'/fx/swaps','disks_ini'=>'/fx/disks.ini','var_ini'=>'/fx/var.ini','pools'=>'/fx/pools','btrfs_sys'=>'/fx/btrfs']];
$fs=static fn(string ...$aliases)=>['mountpoint'=>$aliases[0],'aliases'=>$aliases];
$on=static fn(string ...$names)=>array_map(static fn($n)=>['path'=>'/dev/'.$n,'missing'=>false],$names);
`;

test('3: a missing, truncated or implausible disks.ini refuses instead of switching the protection off',async()=>{
 const out=await scenario(unraid+`
  $ask=static fn()=>btrdUnraidManaged($fx,$fs('/mnt/disks/usb'),$on('sdd'));
  $r=['good'=>$ask()];
  unlink('/fx/disks.ini');$r['missing']=$ask();
  foreach(['empty'=>'','cut'=>substr($ini,0,-20),'halfSection'=>$ini."[\\"disk2\\"]\\nname=\\"disk2\\"\\n",'noFlash'=>section('parity','sdp','Parity').section('disk1','sdq','Data').section('cache','sdr','Cache'),
   'noDisk1'=>section('parity','sdp','Parity').section('cache','sdr','Cache').section('flash','sdf','Flash'),'noPool'=>section('parity','sdp','Parity').section('disk1','sdq','Data').section('flash','sdf','Flash')]as$k=>$text){file_put_contents('/fx/disks.ini',$text);$r[$k]=$ask();}
  $r['rows']=array_values(array_filter(btrdBlockDevices($fx),static fn($d)=>$d['name']==='sdd'))[0]['refusals'];
  return $r;`);
 assert.equal(out.good,null);
 for(const key of ['missing','empty','cut','halfSection','noFlash','noDisk1','noPool'])assert.match(String(out[key]),/cannot be proven/,key);
 assert.match(out.rows.join(';'),/cannot be read/);
});

test('a server without an array has no disk1, and only its own word for that is accepted',async()=>{
 const real=readFileSync(new URL('../fixtures/unraid-7.3.3-no-array-disks.ini',import.meta.url)).toString('base64');
 const out=await scenario(unraid+`
  $real=base64_decode('${real}');file_put_contents('/fx/disks.ini',$real);unlink('/fx/pools/cache.cfg');
  $ask=static fn(string $name='sdd',string $at='/mnt/disks/usb')=>btrdUnraidManaged($fx,$fs($at),$on($name));
  $r=['noVar'=>$ask()];
  foreach(['slots'=>'SYS_ARRAY_SLOTS="1"','unsaid'=>'mdNumDisks="0"','broken'=>'SYS_ARRAY_SLOTS=""']as$k=>$line){file_put_contents('/fx/var.ini',$line."\\n");$r[$k]=$ask();}
  file_put_contents('/fx/var.ini','SYS_ARRAY_SLOTS="0"'."\\n".'SYS_CACHE_SLOTS="0"'."\\n");
  $r['none']=$ask();$r['flash']=$ask('sda');$r['disk1']=$ask('sdd','/mnt/disk1');
  file_put_contents('/fx/pools/cache.cfg','');$r['pool']=$ask();unlink('/fx/pools/cache.cfg');
  file_put_contents('/fx/disks.ini',substr($real,0,(int)strpos($real,'["flash"]')));$r['cut']=$ask();
  return $r;`);
 assert.equal(out.none,null);
 for(const key of ['noVar','slots','unsaid','broken','pool','cut'])assert.match(String(out[key]),/cannot be proven/,key);
 for(const key of ['flash','disk1'])assert.match(String(out[key]),/Unraid/,key);
});

test('2, 10, 11: only a filesystem of whole disks whose every mount point is free is offered',async()=>{
 const out=await scenario(unraid+`
  $ask=static fn(array $aliases,array $devices,array $extra=[])=>btrdUnraidManaged(array_replace_recursive($fx,$extra),$fs(...$aliases),$devices);
  return [
   'whole'=>$ask(['/mnt/disks/usb'],$on('sdd','nvme0n1')),
   'docker'=>$ask(['/var/lib/docker'],$on('sdd')),'below'=>$ask(['/var/lib/docker/btrfs'],$on('sdd')),
   'libvirt'=>$ask(['/etc/libvirt'],$on('sdd')),
   'secondAlias'=>$ask(['/mnt/disks/usb','/mnt/cache/x'],$on('sdd')),
   'array'=>$ask(['/mnt/disks/usb','/mnt/disk2'],$on('sdd')),
   'user'=>$ask(['/mnt/user/x'],$on('sdd')),
   'loopServer'=>$ask(['/mnt/disks/img'],$on('loop9')),
   'loopTest'=>$ask(['/mnt/disks/img'],$on('loop9'),['device_loops'=>true]),
   'dm'=>$ask(['/mnt/disks/luks'],$on('dm-0')),'md'=>$ask(['/mnt/disks/md'],$on('md1p1')),
   'partition'=>$ask(['/mnt/disks/usb'],$on('sdd','sdg1')),
   'assigned'=>$ask(['/mnt/disks/usb'],$on('sdq')),
   'missingMember'=>$ask(['/mnt/disks/usb'],[...$on('sdd'),['path'=>null,'missing'=>true]])];`);
 assert.equal(out.whole,null);assert.equal(out.loopTest,null);assert.equal(out.missingMember,null);
 for(const key of ['docker','below','libvirt','secondAlias','array','user','assigned'])assert.match(String(out[key]),/Unraid/,key);
 for(const key of ['loopServer','dm','md','partition'])assert.match(String(out[key]),/not a whole disk/,key);
});

test('8: only whole disks are eligible targets; loop only in the test environment',async()=>{
 const out=await scenario(unraid+`
  $list=static function(array $ctx){$r=[];foreach(btrdBlockDevices($ctx)as$d)$r[$d['name']]=$d['refusals'];return $r;};
  return ['server'=>$list($fx),'test'=>$list($fx+['device_loops'=>true])];`);
 assert.deepEqual(out.server.sdd,[]);assert.deepEqual(out.server.nvme0n1,[]);
 for(const name of ['loop9','dm-0','sdg1'])assert.match(out.server[name].join(';'),/Not a whole disk/,name);
 assert.deepEqual(out.test.loop9,[]);
});

const users=`
function process($pid,array $links){mkdir("/fx/proc/$pid/fd",0755,true);mkdir("/fx/proc/$pid/ns",0755,true);symlink('mnt:[1]',"/fx/proc/$pid/ns/mnt");file_put_contents("/fx/proc/$pid/mountinfo","1 1 0:1 / / rw - rootfs rootfs rw\\n");file_put_contents("/fx/proc/$pid/stat","$pid (x) S 1 $pid $pid 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0\\n");foreach($links as$n=>$to)symlink($to,"/fx/proc/$pid/fd/$n");}
mkdir('/fx/proc',0755,true);mkdir('/fx/dev/disk/by-id',0755,true);file_put_contents('/fx/dev/sdd','');symlink('/fx/dev/sdd','/fx/dev/disk/by-id/ata-X_1');
$fx['paths']+=['proc'=>'/fx/proc','libvirt'=>'/fx/libvirt/qemu','domain_cfg'=>'/fx/domain.cfg'];
$fx['fd_stat']=static fn(string $link)=>str_starts_with((string)readlink($link),'/dev/')?['mode'=>0060000,'rdev'=>readlink($link)==='/dev/sdd'?(8<<8|48):(8<<8|16)]:['mode'=>0100000,'rdev'=>0];
$ask=static fn()=>btrdDeviceUsers($fx,['sdd'],['8:48']);
`;

test('1: an open descriptor, a loop device on top or a virtual machine keeps a disk from being taken',async()=>{
 const out=await scenario(unraid+users+`
  process(100,[0=>'/dev/null',3=>'/var/log/x']);$r=['free'=>$ask()];
  process(200,[5=>'/dev/sdd']);file_put_contents('/fx/proc/200/comm',"qemu-system-x86\\n");$r['open']=$ask();unlink('/fx/proc/200/fd/5');
  file_put_contents('/fx/sys/class/block/loop9/loop/backing_file','/fx/dev/sdd');$r['loop']=$ask();file_put_contents('/fx/sys/class/block/loop9/loop/backing_file','/x.img');
  mkdir('/fx/libvirt/qemu',0755,true);file_put_contents('/fx/libvirt/qemu/Win.xml',"<domain><devices><disk type='block'><source dev='/dev/disk/by-id/ata-X_1'/></disk></devices></domain>");$r['vm']=$ask();
  file_put_contents('/fx/libvirt/qemu/Win.xml',"<domain/>");$r['otherVm']=$ask();
  file_put_contents('/fx/libvirt.img','');file_put_contents('/fx/domain.cfg',"IMAGE_FILE=\\"/fx/libvirt.img\\"\\n");$r['vmServiceOff']=$ask();
  file_put_contents('/fx/mountinfo',"40 1 7:3 / /etc/libvirt rw - btrfs /dev/loop3 rw\\n");$r['vmServiceOn']=$ask();
  mkdir('/fx/proc/300',0755,true);file_put_contents('/fx/proc/300/stat',"300 (y) S 1\\n");$r['unreadable']=$ask();
  return $r;`);
 assert.equal(out.free,null);assert.equal(out.otherVm,null);assert.equal(out.vmServiceOn,null);
 assert.match(out.open,/qemu-system-x86.*has it open/);
 assert.match(out.loop,/loop9/);
 assert.match(out.vm,/virtual machine Win/);
 assert.match(out.vmServiceOff,/cannot be checked/);
 assert.match(out.unreadable,/cannot be checked/);
});

test('MEDIUM-5: an open SCSI generic node, a SCSI passthrough or the pass through mark of Unassigned Devices keeps a disk',async()=>{
 const out=await scenario(unraid+users+`
  mkdir('/fx/sys/class/block/sdd/device/generic',0755,true);file_put_contents('/fx/sys/class/block/sdd/device/generic/dev',"21:3\\n");
  $fx['fd_stat']=static fn(string $link)=>readlink($link)==='/dev/sg3'?['mode'=>0020000,'rdev'=>(21<<8|3)]:['mode'=>0020000,'rdev'=>(21<<8|4)];
  $fx['paths']+=['ud_cfg'=>'/fx/ud.cfg','ud_flash_cfg'=>'/fx/ud-flash.cfg'];
  $ask=static fn()=>btrdDeviceUsers($fx,['sdd'],['8:48']);
  process(100,[3=>'/dev/sg4']);$r=['otherNode'=>$ask()];process(200,[3=>'/dev/sg3']);$r['generic']=$ask();unlink('/fx/proc/200/fd/3');
  mkdir('/fx/libvirt/qemu',0755,true);
  $vm=static function(string $xml)use($ask){file_put_contents('/fx/libvirt/qemu/Win.xml',"<domain><devices>$xml</devices></domain>");return $ask();};
  $r['scsi']=$vm("<hostdev mode='subsystem' type='scsi' managed='no'><source><adapter name='scsi_host0'/><address bus='0' target='0' unit='0'/></source></hostdev>");
  $r['scsiHost']=$vm('<hostdev mode="subsystem" type="scsi_host"><source protocol="vhost" wwpn="naa.5"/></hostdev>');
  $r['usb']=$vm("<hostdev mode='subsystem' type='usb'><source><vendor id='0x1'/></source></hostdev>");
  file_put_contents('/fx/ud.cfg',"[Config]\\nauto_mount_usb=\\"no\\"\\n[X_1]\\npass_through=\\"no\\"\\n[Y_2]\\npass_through=\\"yes\\"\\n");$r['notMarked']=$ask();
  file_put_contents('/fx/ud.cfg',"[X_1]\\npass_through=\\"yes\\"\\n");$r['marked']=$ask();unlink('/fx/ud.cfg');
  file_put_contents('/fx/ud-flash.cfg',"[X_1]\\npass_through=\\"yes\\"\\n");$r['markedOnFlash']=$ask();
  file_put_contents('/fx/ud-flash.cfg',"[X_1\\n=");$r['broken']=$ask();
  return $r;`);
 assert.equal(out.otherNode,null);assert.equal(out.usb,null);assert.equal(out.notMarked,null);
 assert.match(out.generic,/has it open/);
 assert.match(out.scsi,/Win.*SCSI/);assert.match(out.scsiHost,/Win.*SCSI/);
 assert.match(out.marked,/pass through/i);assert.match(out.markedOnFlash,/pass through/i);
 assert.match(out.broken,/cannot be checked/);
});

test('4, 7: blkid silence with an error on stderr is not "no signature"',async()=>{
 const out=await scenario(`
  $answer=static fn($exit,$stderr)=>['process'=>static fn()=>['exit'=>$exit,'stdout'=>'','stderr'=>$stderr]];
  $broken='';try{btrdDeviceSignature($answer(2,"blkid: error: /dev/sdd: Input/output error\\n"),'/dev/sdd');}catch(BTRDException$e){$broken=$e->errorCode;}
  return ['blank'=>btrdDeviceSignature($answer(2,''),'/dev/sdd'),'broken'=>$broken];`);
 assert.deepEqual(out,{blank:null,broken:'DEVICE_UNREADABLE'});
});

test('4, 9, 13: a disk is told apart by serial and stable name and confirmed by typing them',async()=>{
 const out=await scenario(unraid+`
  mkdir('/fx/sys/class/block/sdd/device',0755,true);file_put_contents('/fx/sys/class/block/sdd/device/vpd_pg80',"\\x00\\x80\\x00\\x0c  WD-ABC1234");
  mkdir('/fx/dev/disk/by-id',0755,true);file_put_contents('/fx/dev/nvme0n1','');symlink('/fx/dev/nvme0n1','/fx/dev/disk/by-id/nvme-Fast_1');
  $rows=[];foreach(btrdBlockDevices($fx)as$d)$rows[$d['name']]=$d;
  $typed=static function(array $row,?string $text){try{btrdDeviceConfirm('device-add',['device'=>$row],$text);return 'accepted';}catch(BTRDException$e){return $e->errorCode;}};
  return ['serial'=>$rows['sdd']['serial'],
   'last4'=>[$typed($rows['sdd'],'1234'),$typed($rows['sdd'],'WD-ABC1234'),$typed($rows['sdd'],null)],
   'byId'=>[$typed($rows['nvme0n1'],'nvme-Fast_1'),$typed($rows['nvme0n1'],'nvme0n1')],
   'nameless'=>btrdDeviceConfirmation($rows['dm-0']),
   'other'=>$typed($rows['sdd'],'1235'),
   'remove'=>(static function(){btrdDeviceConfirm('device-remove',['devid'=>'1'],null);return 'not asked';})()];`);
 assert.equal(out.serial,'WD-ABC1234');
 assert.deepEqual(out.last4,['accepted','CONFIRMATION_MISMATCH','CONFIRMATION_MISMATCH']);
 assert.deepEqual(out.byId,['accepted','CONFIRMATION_MISMATCH']);
 assert.equal(out.nameless,null);assert.equal(out.other,'CONFIRMATION_MISMATCH');assert.equal(out.remove,'not asked');
});

test('16: a Remove that clearly cannot fit is refused at Review',async()=>{
 const out=await scenario(`
  $row=static fn($kind,$profile,$used)=>['kind'=>$kind,'profile'=>$profile,'used_bytes'=>(string)$used];
  $left=static fn(int ...$sizes)=>array_map(static fn($s)=>['total_bytes'=>(string)$s],$sizes);
  return [
   btrdDeviceRoom([$row('Data','single',900),$row('Metadata','DUP',10)],$left(1000)),
   btrdDeviceRoom([$row('Data','single',990),$row('Metadata','DUP',10)],$left(1000)),
   btrdDeviceRoom([$row('Data','RAID1',600)],$left(1000,100)),
   btrdDeviceRoom([$row('Data','RAID1',600)],$left(1000,700)),
   btrdDeviceRoom([$row('Data','RAID5',800)],$left(500,500,500)),
   btrdDeviceRoom([$row('Data','RAID5',1100)],$left(500,500,500)),
   btrdDeviceRoom([$row('GlobalReserve','single',5000)],$left(1000))];`);
 assert.deepEqual(out,[true,false,false,true,true,false,true]);
});

test('6: an interrupted replace of our own is recognised by fsid, source device and target disk',async()=>{
 const out=await scenario(`
  $disk=['name'=>'sdd','bytes'=>'1000','serial'=>'S1','by_id'=>'/dev/disk/by-id/ata-S1','rdev'=>'8:48'];
  $job=['type'=>'device-replace','state'=>'recovery_required','scope'=>['objects'=>[['fsid'=>'f']]],'payload'=>['device_plan'=>['devid'=>'2','current'=>['uuid'=>'u2'],'device'=>$disk]]];
  $members=[['devid'=>'1','uuid'=>'u1'],['devid'=>'2','uuid'=>'u2']];
  $now=['name'=>'sdq','rdev'=>'65:0']+$disk;
  $ask=static fn(array $j=[],$fsid='f',?array $m=null,?array $row=null)=>btrdDeviceOwnsReplace(array_replace($job,$j),$fsid,$m??$members,$row??$now);
  return ['afterReboot'=>$ask(),'running'=>$ask(['state'=>'running']),'finished'=>$ask(['state'=>'failed']),'closedUnmounted'=>$ask(['state'=>'failed','device_outcome'=>'unreadable']),'closedOther'=>$ask(['state'=>'failed','device_outcome'=>'not_finished']),'otherFs'=>$ask([],'g'),
   'otherSource'=>$ask([],'f',[['devid'=>'2','uuid'=>'zz']]),'otherDisk'=>$ask([],'f',null,['serial'=>'S2']+$now),'noTarget'=>btrdDeviceOwnsReplace($job,'f',$members,null),'runningForeignDisk'=>$ask(['state'=>'running'],'f',null,['serial'=>'S2']+$now),'otherType'=>$ask(['type'=>'device-add'])];`);
 assert.deepEqual(out,{afterReboot:true,running:true,finished:false,closedUnmounted:true,closedOther:false,otherFs:false,otherSource:false,otherDisk:false,noTarget:false,runningForeignDisk:false,otherType:false});
});

test('12: btrfs reports a cancelled removal or shrink as an error, which is the cancel succeeding',async()=>{
 const out=await scenario(`return [
   btrdDeviceCancelled('remove',1,"ERROR: error removing device 'cancel': Operation canceled\\nRequest to cancel running device deletion"),
   btrdDeviceCancelled('resize',1,"ERROR: unable to resize '/proc/self/fd/64': Operation canceled"),
   btrdDeviceCancelled('remove',1,"ERROR: error removing device 'cancel': Transport endpoint is not connected"),
   btrdDeviceCancelled('replace',0,''),btrdDeviceCancelled('replace',1,'ERROR: ioctl(DEV_REPLACE_CANCEL) failed: Operation canceled')];`);
 assert.deepEqual(out,[true,true,false,true,false]);
});

test('R2 HIGH-1: write errors are not a success, and Review warns about a source that cannot be copied safely',async()=>{
 const out=await scenario(`
  $dev=static fn(string $id,array $errors=['0','0','0','0','0'],bool $missing=false)=>['devid'=>$id,'errors'=>$errors,'missing'=>$missing];
  $row=static fn(string $kind,string $profile)=>['kind'=>$kind,'profile'=>$profile];
  $warn=static fn(array $profiles,array $devices)=>btrdDeviceReplaceWarnings($profiles,$devices,'1');
  return [
   'clean'=>btrdDeviceReplaceFailed(['write_errors'=>'0']),'bad'=>btrdDeviceReplaceFailed(['write_errors'=>'37']),'unknown'=>btrdDeviceReplaceFailed([]),
   'mirror'=>$warn([$row('Data','RAID1')],[$dev('1'),$dev('2')]),
   'errors'=>$warn([$row('Data','RAID1')],[$dev('1',['0','3','0','0','0']),$dev('2')]),
   'single'=>$warn([$row('Data','single'),$row('Metadata','DUP')],[$dev('1')]),
   'raid0'=>$warn([$row('Data','RAID0')],[$dev('1'),$dev('2')]),
   'degraded'=>$warn([$row('Data','RAID1')],[$dev('1'),$dev('2',['0','0','0','0','0'],true)])];`);
 assert.equal(out.clean,null);assert.match(out.bad,/37 write errors/);assert.match(out.unknown,/cannot be read/);
 assert.deepEqual(out.mirror,[]);
 assert.match(out.errors.join(),/recorded errors/);
 for(const key of ['single','raid0','degraded'])assert.match(out[key].join(),/no second copy/,key);
});

test('R2 HIGH-2: with a device missing only that one is removed or replaced, and it does not count as present',async()=>{
 const out=await scenario(`
  $dev=static fn(string $id,bool $missing=false,string $size='1000')=>['devid'=>$id,'missing'=>$missing,'total_bytes'=>$size];
  $three=['1'=>$dev('1'),'2'=>$dev('2'),'3'=>$dev('3',true)];$raid1=[['kind'=>'Data','profile'=>'RAID1','used_bytes'=>'10']];
  $ask=static fn(string $action,?string $devid)=>btrdDeviceDegraded($action,$devid,$three);
  $remove=static fn(array $devices,string $devid,array $profiles)=>btrdDeviceRemoveRefusal($devices,$devid,$profiles)[0]??null;
  return ['other'=>$ask('device-remove','2'),'gone'=>$ask('device-remove','3'),'replaceGone'=>$ask('device-replace','3'),'replaceOther'=>$ask('device-replace','1'),
   'resize'=>$ask('device-resize','1'),'add'=>$ask('device-add',null),'healthy'=>btrdDeviceDegraded('device-remove','2',['1'=>$dev('1'),'2'=>$dev('2')]),
   'goneOfThree'=>$remove($three,'3',$raid1),
   'goneOfTwo'=>$remove(['1'=>$dev('1'),'2'=>$dev('2',true)],'2',$raid1),
   'room'=>$remove(['1'=>$dev('1'),'2'=>$dev('2'),'3'=>$dev('3',true,'100000')],'2',[['kind'=>'Data','profile'=>'single','used_bytes'=>'1500']])];`);
 for(const key of ['other','replaceOther','resize','add'])assert.match(String(out[key]),/missing/,key);
 for(const key of ['gone','replaceGone','healthy'])assert.equal(out[key],null,key);
 assert.equal(out.goneOfThree,null);assert.equal(out.goneOfTwo,'DEVICE_TOO_FEW');assert.equal(out.room,'NO_SPACE');
});

test('MEDIUM-6: a shrink below the used space is refused at Review',async()=>{
 const out=await scenario(`
  $d=static fn($id,$bytes)=>['devid'=>$id,'total_bytes'=>$bytes,'missing'=>false];$row=static fn($profile,$used)=>['kind'=>'Data','profile'=>$profile,'used_bytes'=>$used];
  $ask=static fn(array $devices,array $profiles,string $size)=>btrdDeviceResizeRefusal($devices,'1',$size,$profiles)[0]??null;
  $one=['1'=>$d('1','1000')];$two=['1'=>$d('1','1000'),'2'=>$d('2','1000')];$uneven=['1'=>$d('1','1000'),'2'=>$d('2','4000')];
  return ['below'=>$ask($one,[$row('single','600')],'500'),'above'=>$ask($one,[$row('single','600')],'700'),'spread'=>$ask($two,[$row('single','600')],'500'),
   'mirror'=>$ask($uneven,[$row('RAID1','600')],'500'),'mirrorFits'=>$ask($uneven,[$row('RAID1','600')],'700'),'dup'=>$ask($one,[$row('DUP','300')],'500'),
   'max'=>$ask($one,[$row('single','1200')],'max'),'grow'=>$ask($one,[$row('single','1200')],'1000')];`);
 assert.deepEqual(out,{below:'NO_SPACE',above:null,spread:null,mirror:'NO_SPACE',mirrorFits:null,dup:'NO_SPACE',max:null,grow:null});
});

test('LOW: an exclusive operation that cannot be read is not "nothing runs"',async()=>{
 const out=await scenario(`
  $fx=['paths'=>['btrfs_sys'=>'/fx/btrfs']];mkdir('/fx/btrfs/idle',0755,true);mkdir('/fx/btrfs/blind',0755,true);mkdir('/fx/btrfs/busy',0755,true);
  file_put_contents('/fx/btrfs/idle/exclusive_operation',"none\\n");file_put_contents('/fx/btrfs/busy/exclusive_operation',"resize\\n");
  return array_map(static fn($id)=>btrdDeviceBusy($fx,$id),['idle','busy','blind','unmounted']);`);
 assert.deepEqual(out,[null,'resize','unknown',null]);
});

const partitions=`
function part($disk,$name,$rdev){mkdir("/fx/sys/class/block/$disk/$name",0755,true);file_put_contents("/fx/sys/class/block/$disk/$name/partition","1\\n");file_put_contents("/fx/sys/class/block/$disk/$name/dev","$rdev\\n");file_put_contents("/fx/sys/class/block/$disk/$name/size","2000\\n");symlink("/fx/sys/class/block/$disk/$name","/fx/sys/class/block/$name");}
part('sdd','sdd1','8:49');part('sdq','sdq1','65:1');part('md1','md1p1','9:1');part('loop9','loop9p1','259:9');
`;

test('partitions: a member may be a partition of a whole disk that Unraid has not assigned',async()=>{
 const out=await scenario(unraid+partitions+`
  $ask=static fn(string $name,array $ctx=null)=>btrdUnraidManaged($ctx??$fx,$fs('/mnt/disks/usb'),$on($name));
  return ['partition'=>$ask('sdd1'),'assigned'=>$ask('sdq1'),'md'=>$ask('md1p1'),'dm'=>$ask('dm-0'),'loop'=>$ask('loop9p1'),'testLoop'=>$ask('loop9p1',$fx+['device_loops'=>true]),'target'=>array_column(btrdBlockDevices($fx),'refusals','name')['sdd1']];`);
 assert.equal(out.partition,null);assert.equal(out.testLoop,null);
 assert.match(out.assigned,/Unraid has assigned sdq1/);
 for(const name of ['md','dm','loop'])assert.match(out[name],/not a whole disk or a partition of one/,name);
 assert.match(out.target.join(';'),/Not a whole disk/);
});

test('partitions: the last member on a partition is neither removed nor replaced',async()=>{
 const out=await scenario(unraid+partitions+`
  $d=static fn($name,$missing=false)=>['path'=>$missing?'':'/dev/'.$name,'missing'=>$missing];
  $ask=static fn(array $devices,string $devid)=>btrdDevicePartitionRefusal($fx,$devices,$devid)[0]??null;
  return ['last'=>$ask([1=>$d('sdd1'),2=>$d('nvme0n1')],'1'),'alone'=>$ask([1=>$d('sdd1')],'1'),'another'=>$ask([1=>$d('sdd1'),2=>$d('sdq1')],'1'),
   'whole'=>$ask([1=>$d('sdd1'),2=>$d('nvme0n1')],'2'),'none'=>$ask([1=>$d('nvme0n1'),2=>$d('sdd')],'1'),'gone'=>$ask([1=>$d('sdd'),2=>$d('',true)],'2')];`);
 assert.deepEqual(out,{last:'DEVICE_LAST_PARTITION',alone:'DEVICE_LAST_PARTITION',another:null,whole:null,none:null,gone:null});
});

test('BLOCKER-1: Review recovery reads what an interrupted device job really did',async()=>{
 const out=await scenario(`
  $d=static fn($id,$name,$missing=false,$bytes='1000')=>['devid'=>$id,'path'=>$missing?'':'/dev/'.$name,'missing'=>$missing,'total_bytes'=>$bytes];
  $st=static fn($state,$errors='0')=>['state'=>$state,'write_errors'=>$errors];
  $replace=static fn(array $devices,array $status)=>btrdDeviceOutcomeCode('device-replace',['devid'=>'1'],$devices,['sdd'],$status);
  return [
   'finished'=>$replace([$d('1','sdd')],$st('finished')),'errors'=>$replace([$d('1','sdd')],$st('finished','3')),
   'cancelled'=>$replace([$d('1','sdb')],$st('canceled')),'never'=>$replace([$d('1','sdb')],$st('never')),
   'elsewhere'=>$replace([$d('1','sdb'),$d('2','sdd')],$st('canceled')),
   'removed'=>btrdDeviceOutcomeCode('device-remove',['devid'=>'2'],[$d('1','sdb')],[],null),'kept'=>btrdDeviceOutcomeCode('device-remove',['devid'=>'2'],[$d('1','sdb'),$d('2','sdc')],[],null),
   'added'=>btrdDeviceOutcomeCode('device-add',[],[$d('1','sdb'),$d('2','sdd')],['sdd'],null),'notAdded'=>btrdDeviceOutcomeCode('device-add',[],[$d('1','sdb')],['sdd'],null),
   'resized'=>btrdDeviceOutcomeCode('device-resize',['devid'=>'1','size'=>'1000'],[$d('1','sdb')],[],null),'notResized'=>btrdDeviceOutcomeCode('device-resize',['devid'=>'1','size'=>'500'],[$d('1','sdb')],[],null)];`);
 assert.deepEqual(out,{finished:'finished',errors:'write_errors',cancelled:'cancelled',never:'not_finished',elsewhere:'not_finished',removed:'finished',kept:'not_finished',added:'finished',notAdded:'not_finished',resized:'finished',notResized:'not_finished'});
});

test('MEDIUM-2: a device job is not closed while the kernel still works on its operation',async()=>{
 const out=await scenario(`
  $fx=['paths'=>['btrfs_sys'=>'/fx/btrfs']];
  foreach(['replace'=>'device replace','remove'=>'device remove','add'=>'device add','resize'=>'resize','other'=>'balance','idle'=>'none']as$id=>$what){mkdir('/fx/btrfs/'.$id,0755,true);file_put_contents('/fx/btrfs/'.$id.'/exclusive_operation',$what."\\n");}
  mkdir('/fx/btrfs/blind',0755,true);
  $ask=static fn($action,$fsid,$status=null)=>btrdDeviceStillRunning($fx,$fsid,$action,$status);
  return [$ask('device-replace','replace'),$ask('device-remove','remove'),$ask('device-add','add'),$ask('device-resize','resize'),$ask('device-remove','blind'),
   $ask('device-replace','idle',['state'=>'suspended']),$ask('device-replace','idle',['state'=>'finished']),$ask('device-remove','idle'),$ask('device-remove','other'),$ask('device-resize','replace')];`);
 assert.deepEqual(out,[true,true,true,true,true,true,false,false,false,false]);
});

test('MEDIUM-3: uneven disks, mixed profiles and no reserve do not pass a remove or a shrink',async()=>{
 const out=await scenario(`
  $T=1099511627776;$fits=static function(array $disks,array $data)use($T):bool{
   $profiles=[];foreach($data as[$profile,$used])$profiles[]=['kind'=>'Data','profile'=>$profile,'used_bytes'=>(string)(int)($used*$T)];
   return btrdDeviceRoom($profiles,array_map(static fn($s)=>['total_bytes'=>(string)($s*$T)],$disks));};
  return ['refused'=>[$fits([1,1,10],[['RAID5',5]]),$fits([4,4,16],[['RAID5',10]]),$fits([1,1,1,10],[['RAID6',4]]),$fits([4,4],[['single',5],['RAID1',0.1]]),
     $fits([4,4,4],[['RAID1',5],['RAID1C3',0.1]]),$fits([4,1,16],[['RAID5',7]]),$fits([8,8],[['RAID1',7.999]])],
   'allowed'=>[$fits([1,1,10],[['RAID5',1.9]]),$fits([4,4,16],[['RAID5',7.9]]),$fits([1,1,1,10],[['RAID6',1.9]]),$fits([4,4],[['single',3],['RAID1',0.5]]),
     $fits([4,4,4],[['RAID1',3],['RAID1C3',0.5]]),$fits([8,8],[['RAID1',7.99]]),$fits([4,1,16],[['RAID5',4.9]]),$fits([8],[['single',7.99]])]];`);
 assert.deepEqual(out,{refused:Array(7).fill(false),allowed:Array(8).fill(true)});
});

test('MEDIUM-6: taking a partition member away warns about the automount of the remaining disk',async()=>{
 const out=await scenario(unraid+partitions+`
  $ask=static fn($action,$name)=>btrdDevicePartitionWarnings($fx,$action,['path'=>'/dev/'.$name,'missing'=>false]);
  return [$ask('device-remove','sdd1'),$ask('device-replace','sdd1'),$ask('device-resize','sdd1'),$ask('device-remove','nvme0n1')];`);
 const warning=['Unassigned Devices binds automount and the mount point to the disk. Check both for the remaining disk, otherwise the path can be missing after a reboot.'];
 assert.deepEqual(out,[warning,warning,[],[]]);
});

test('LOW: RAID5 keeps two devices, as the kernel does',async()=>{
 const out=await scenario(`
  $d=static fn()=>['total_bytes'=>'1000000','missing'=>false];
  return btrdDeviceRemoveRefusal(['1'=>$d(),'2'=>$d()],'2',[['kind'=>'Data','profile'=>'RAID5','used_bytes'=>'10']])[0]??null;`);
 assert.equal(out,'DEVICE_TOO_FEW');
});

test('LOW: a disk named in a qemu argument of a virtual machine is in use',async()=>{
 const out=await scenario(unraid+users+`
  mkdir('/fx/libvirt/qemu',0755,true);
  file_put_contents('/fx/libvirt/qemu/Win.xml',"<domain><qemu:commandline><qemu:arg value='-drive'/><qemu:arg value='file=/dev/disk/by-id/ata-X_1,format=raw'/></qemu:commandline></domain>");
  return $ask();`);
 assert.match(out,/virtual machine Win/);
});

/* Recovery of an interrupted device job through Review and Resolve: what it did is read from the disks as they are. */
const interrupted=({type,plan={},stages="[['name'=>'device-intent','time'=>1]]",members="['1'=>'sdd']",busy='none',serials="['sdd'=>'S1']"})=>unraid+`
  $fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';mkdir('/fx/btrfs/'.$fsid,0755,true);file_put_contents('/fx/btrfs/'.$fsid.'/exclusive_operation',"${busy}\\n");
  foreach(${serials} as$name=>$serial){mkdir('/fx/sys/class/block/'.$name.'/device',0755,true);file_put_contents('/fx/sys/class/block/'.$name.'/device/serial',$serial."\\n");}
  $ctx['paths']=$fx['paths']+$ctx['paths'];
  $asked=[];$ctx['process']=static function(array $argv,string $input)use(&$asked,$fsid){$r=json_decode($input,true);$op=$r['operation'];$asked[]=$op;
   $identity=['fsid'=>$fsid,'uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'5','ro'=>false,'mount_id'=>'31','path_token'=>'','ino'=>'256'];
   $devices=[];foreach(${members} as$devid=>$name)$devices[]=['devid'=>(string)$devid,'uuid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc','path'=>'/dev/'.$name,'missing'=>false,'total_bytes'=>'1073741824','used_bytes'=>'0','errors'=>null];
   $data=match($op){'identity'=>['identity'=>$identity],'list'=>['identity'=>$identity,'complete'=>true,'subvolumes'=>[]],
    'diagnostics'=>['schema'=>1,'complete'=>true,'readonly'=>false,'counters_reset'=>false,'fsid'=>$fsid,'spaces'=>[],'maintenance'=>[],'devices'=>$devices],default=>['exit'=>0,'output'=>'']};
   return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];};
  $ref=['kind'=>'filesystem','fsid'=>$fsid,'subvol_id'=>'5','mount_identity'=>['boot_id'=>'dddddddd-dddd-dddd-dddd-dddddddddddd','mount_id'=>'31','root_token'=>btrdPathTokenEncode('/mnt/pool'),'device'=>'0:31']];
  btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'${type}','state'=>'recovery_required','scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>['device_plan'=>json_decode('${JSON.stringify(plan)}',true)],'stages'=>${stages},'retained'=>[],'created'=>1,'updated'=>1]);
  $code=null;$review=btrdRecoveryReview($ctx,'j1');try{btrdRecoveryResolve($ctx,'j1',$review['token']);}catch(BTRDException$e){$code=$e->errorCode;}
  $job=btrdStateRead($ctx,'jobs','j1');return ['code'=>$code,'state'=>$job['state'],'outcome'=>$job['device_outcome']??null,'error'=>$job['error']??null];`;
const resolved=spec=>scenario(interrupted(spec),{files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
  settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}}});
const closed=(state,outcome,error=null)=>({code:null,state,outcome,error});

test('the outcome of an interrupted device job: not started, still running, finished and not finished',async()=>{
 assert.deepEqual(await resolved({type:'device-remove',plan:{devid:'2'},stages:'[]'}),closed('cancelled','not_started'));
 assert.deepEqual(await resolved({type:'device-remove',plan:{devid:'2'},busy:'device remove'}),{code:'DEVICE_STILL_RUNNING',state:'recovery_required',outcome:null,error:null});
 assert.deepEqual(await resolved({type:'device-remove',plan:{devid:'2'}}),closed('completed','finished'));
 assert.deepEqual(await resolved({type:'device-remove',plan:{devid:'2'},members:"['1'=>'sdd','2'=>'sdg']"}),closed('failed','not_finished','DEVICE_NOT_FINISHED'));
});

test('an added disk is known again by its serial and size when it has another name',async()=>{
 const plan={device:{name:'sdz',bytes:'1073741824',serial:'S1',by_id:null}};
 assert.deepEqual(await resolved({type:'device-add',plan}),closed('completed','finished'));
 assert.deepEqual(await resolved({type:'device-add',plan,serials:"['sdd'=>'S2']"}),closed('failed','not_finished','DEVICE_NOT_FINISHED'));
 assert.deepEqual(await resolved({type:'device-add',plan:{device:{...plan.device,bytes:'2000'}}}),closed('failed','not_finished','DEVICE_NOT_FINISHED'));
});

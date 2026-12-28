import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

/* sysfs and mount tables of one system: a pool member, the boot flash, a disk with a partition, a swap, a blank disk. */
const tree=`
function device($name,$rdev,$sectors,$dir=null){$dir??='/fx/sys/class/block/'.$name;mkdir($dir,0755,true);file_put_contents($dir.'/dev',$rdev."\\n");file_put_contents($dir.'/size',$sectors."\\n");}
device('sda','8:0','2097152');device('sdb','8:16','2097152');device('sdc','8:32','2097152');device('sdd','8:48','4194304');device('sde','8:64','2097152');device('ram0','1:0','8192');device('loop9','7:9','0');
device('sdc1','8:33','2097000','/fx/sys/class/block/sdc/sdc1');file_put_contents('/fx/sys/class/block/sdc/sdc1/partition',"1\\n");
mkdir('/fx/sys/class/block/sda/holders/dm-0',0755,true);
mkdir('/fx/btrfs/x/devices/sde',0755,true);
mkdir('/fx/pools',0755,true);file_put_contents('/fx/pools/cache.cfg','');
file_put_contents('/fx/mountinfo',"30 1 8:16 / /boot rw - vfat /dev/sdb rw\\n");
file_put_contents('/fx/swaps',"Filename Type Size Used Priority\\n/dev/sdc1 partition 1 0 -2\\n");
$ini='';foreach(['parity'=>'sdp','disk1'=>'sde','cache'=>'sdr','flash'=>'sdf']as$n=>$d)$ini.="[\\"$n\\"]\\nname=\\"$n\\"\\ndevice=\\"$d\\"\\nstatus=\\"DISK_OK\\"\\ntype=\\"Data\\"\\n";file_put_contents('/fx/disks.ini',$ini);
$fx=['paths'=>['sys'=>'/fx/sys','dev'=>'/fx/dev','mountinfo'=>'/fx/mountinfo','swaps'=>'/fx/swaps','disks_ini'=>'/fx/disks.ini','pools'=>'/fx/pools','btrfs_sys'=>'/fx/btrfs']];
`;

test('block devices name every reason a device cannot be added',async()=>{
 const out=await scenario(tree+`$out=[];foreach(btrdBlockDevices($fx)as$row)$out[$row['name']]=['bytes'=>$row['bytes'],'refusals'=>$row['refusals']];return $out;`);
 assert.deepEqual(Object.keys(out),['sda','sdb','sdc','sdd','sde'].concat(out.sdc1?['sdc1']:[]).sort());
 assert.deepEqual(out.sdd,{bytes:String(4194304*512),refusals:[]});
 assert.deepEqual(out.sda.refusals,['Held by another block device']);
 assert.deepEqual(out.sdb.refusals,['Unraid boot flash','Mounted at /boot']);
 assert.deepEqual(out.sdc.refusals,['Has partitions']);
 assert.deepEqual(out.sde.refusals,['Assigned by Unraid to the array, a pool or the flash','Part of a mounted Btrfs filesystem']);
});

test('a filesystem whose devices Unraid assigns is left to Unraid',async()=>{
 const out=await scenario(tree+`$d=[['path'=>'/dev/sdd']];return [
   'disk'=>btrdUnraidManaged($fx,['mountpoint'=>'/mnt/disk3'],$d),
   'pool'=>btrdUnraidManaged($fx,['mountpoint'=>'/mnt/cache'],$d),
   'member'=>btrdUnraidManaged($fx,['mountpoint'=>'/mnt/other'],[['path'=>'/dev/sde']]),
   'free'=>btrdUnraidManaged($fx,['mountpoint'=>'/mnt/disks/usb'],$d)];`);
 assert.match(out.disk,/array disk/);assert.match(out.pool,/pool "cache"/);assert.match(out.member,/sde/);assert.equal(out.free,null);
});

test('a target with any signature is refused and an unreadable one is not assumed blank',async()=>{
 const out=await scenario(`
  $answer=static fn($exit,$stdout='')=>['process'=>static fn()=>['exit'=>$exit,'stdout'=>$stdout]];
  $broken='';try{btrdDeviceSignature($answer(1),'/dev/sdd');}catch(BTRDException$e){$broken=$e->errorCode;}
  return ['blank'=>btrdDeviceSignature($answer(2),'/dev/sdd'),'used'=>btrdDeviceSignature($answer(0,"DEVNAME=/dev/sdd\\nLABEL=data\\nTYPE=xfs\\n"),'/dev/sdd'),'broken'=>$broken];`);
 assert.deepEqual(out,{blank:null,used:'xfs data',broken:'DEVICE_UNREADABLE'});
});

test('read-back accepts only the reviewed change',async()=>{
 const out=await scenario(`
  $d=static fn($id,$name,$bytes='1000000000',$missing=false)=>['devid'=>$id,'path'=>'/dev/'.$name,'total_bytes'=>$bytes,'missing'=>$missing];
  $one=[$d('1','sda')];$two=[$d('1','sda'),$d('2','sdd')];$plan=['devid'=>'1','device'=>['name'=>'sdd'],'size'=>'max','device_bytes'=>'1000001000'];
  return [
   btrdDeviceVerify('device-add',$plan,$one,$two),btrdDeviceVerify('device-add',$plan,$one,$one),
   btrdDeviceVerify('device-remove',['devid'=>'2'],$two,$one),btrdDeviceVerify('device-remove',['devid'=>'2'],$two,$two),
   btrdDeviceVerify('device-replace',$plan,$one,[$d('1','sdd')]),btrdDeviceVerify('device-replace',$plan,$one,$one),
   btrdDeviceVerify('device-resize',$plan,$one,[$d('1','sda','1000000000')]),btrdDeviceVerify('device-resize',['devid'=>'1','size'=>'500000000'],$one,$one)];`);
 assert.deepEqual(out,[true,false,true,false,true,false,true,false]);
});

test('btrfs refusals get a code the screen explains',async()=>{
 const out=await scenario(`return array_map('btrdDeviceError',[
  "ERROR: error removing devid 2: unable to go below two devices on raid1",
  "ERROR: error removing devid 2: No space left on device",
  "ERROR: /dev/sdd appears to contain an existing filesystem (xfs)",
  "ERROR: unable to start device remove, another exclusive operation in progress",
  "ERROR: something else"]);`);
 assert.deepEqual(out,['DEVICE_TOO_FEW','NO_SPACE','DEVICE_NOT_BLANK','MAINTENANCE_BUSY','DEVICE_FAILED']);
});

test('a running device job is not cancelled from Jobs and does not hold the queue',async()=>{
 const out=await scenario(`return ['detached'=>array_values(array_intersect(BTRD_DETACHED_JOBS,BTRD_DEVICE_JOBS)),'jobs'=>BTRD_DEVICE_JOBS];`);
 assert.deepEqual(out.detached,out.jobs);
});

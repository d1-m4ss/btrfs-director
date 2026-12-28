// A pulled disk keeps its name in btrfs until the next mount; only sysfs says that it is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const device=(devid,path)=>({devid,path_token:Buffer.from(path).toString('base64url'),missing:false,total_bytes:'4294967296',used_bytes:'1073741824',errors:['0','0','0','0','0']});
const data={schema:1,fsid,readonly:false,counters_reset:false,complete:true,spaces:[{flags:'17',total_bytes:'1073741824',used_bytes:'536870912'}],
 devices:[device('1','/dev/sda1'),device('2','/dev/sdb'),device('3','/dev/mapper/md1p1')],maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}}};

const run=setup=>scenario(`${setup} $r=btrdDiagnosticData(json_decode(${JSON.stringify(JSON.stringify(data))},true),null,['paths'=>['sys'=>'/pulled','disks_ini'=>'/none']]);
 return ['states'=>array_column($r['devices'],'state'),'missing'=>array_column($r['devices'],'missing'),'health'=>$r['health'],'warnings'=>$r['warnings']];`);

test('a disk without a sysfs entry is not online',async()=>{
 const out=await run(`mkdir('/pulled/class/block/sda1',0755,true);`);
 assert.deepEqual(out.states,['online','missing','online']);
 assert.equal(out.health,'error');
 assert.deepEqual(out.warnings,['Missing device']);
 // The raw field stays what the kernel says; planning asks btrdDeviceMissing.
 assert.deepEqual(out.missing,[false,false,false]);
});

test('without a readable sysfs nothing is concluded',async()=>{
 const out=await run('');
 assert.deepEqual(out.states,['online','online','online']);
 assert.equal(out.health,'healthy');
});

// Planning reads "no disk there" the same way for both: the kernel's missing flag and a disk only sysfs knows is gone.
const member=(devid,path,pulled=false,extra={})=>({devid,path,missing:false,state:pulled?'missing':'online',total_bytes:'4294967296',used_bytes:'0',errors:['0','0','0','0','0'],...extra});
const php=value=>`json_decode(${JSON.stringify(JSON.stringify(value))},true)`;
const raid1=[{kind:'Data',profile:'RAID1',used_bytes:'1'}];

test('planning counts a pulled disk as missing',async()=>{
 const out=await scenario(`
  $d=[1=>${php(member('1','/dev/sda1',true))},2=>${php(member('2','/dev/sdb'))}];
  $three=$d+[3=>${php(member('3','/dev/sdc'))}];
  return [
   'add'=>btrdDeviceDegraded('device-add',null,$d)!==null,
   'remove'=>btrdDeviceDegraded('device-remove','1',$d),
   'other'=>btrdDeviceDegraded('device-remove','2',$d)!==null,
   'too_few'=>btrdDeviceRemoveRefusal($three,'2',${php(raid1)})[0]??null,
   'warns'=>count(btrdDeviceReplaceWarnings(${php(raid1)},array_values($d),'1')),
   'room'=>btrdDeviceResizeRefusal($d,'2','1073741824',${php(raid1)})===null,
   'held'=>btrdDeviceOutcomeCode('device-add',[],array_values($d),['sda1'],null),
   'free'=>btrdBalanceSpaceWarning(['devices'=>[${php(member('1','/dev/sdb',false,{used_bytes:'4294967296'}))},${php(member('2','/dev/sdc',true))}],'spaces'=>[['kind'=>'Data','profile'=>'single','total_bytes'=>'1','used_bytes'=>'1']]])!==null];`);
 assert.deepEqual(out,{add:true,remove:null,other:true,too_few:'DEVICE_TOO_FEW',warns:1,room:false,held:'not_finished',free:true});
});

// A pulled partition has left sysfs: it must not stand in the way of removing or replacing itself.
const assigned=`
 mkdir('/fx/sys/class/block/sdc',0755,true);mkdir('/fx/pools',0755,true);
 $ini='';foreach(['parity'=>'sdp','disk1'=>'sde','disk2'=>'nvme1n1','flash'=>'sdf']as$n=>$d)$ini.="[\\"$n\\"]\\nname=\\"$n\\"\\ndevice=\\"$d\\"\\nstatus=\\"DISK_OK\\"\\ntype=\\"Data\\"\\n";file_put_contents('/fx/disks.ini',$ini);
 $fx=['paths'=>['sys'=>'/fx/sys','disks_ini'=>'/fx/disks.ini','pools'=>'/fx/pools']];`;

test('a pulled partition leaves the filesystem to Director, one of a disk Unraid assigned does not',async()=>{
 const out=await scenario(assigned+`$ask=static fn(string $path,bool $pulled=true)=>btrdUnraidManaged($fx,['mountpoint'=>'/mnt/disks/x'],[['path'=>$path,'missing'=>false,'state'=>$pulled?'missing':'online'],['path'=>'/dev/sdc','missing'=>false]]);
  return ['sd'=>$ask('/dev/sdd1'),'nvme'=>$ask('/dev/nvme0n1p1'),'assigned'=>$ask('/dev/sde1'),'assigned_nvme'=>$ask('/dev/nvme1n1p2'),'whole'=>$ask('/dev/sde'),'present'=>$ask('/dev/sdd1',false)];`);
 assert.equal(out.sd,null);assert.equal(out.nvme,null);
 assert.match(out.assigned,/assigned sde1/);assert.match(out.assigned_nvme,/assigned nvme1n1p2/);assert.match(out.whole,/assigned sde/);
 assert.match(out.present,/not a whole disk/);
});

test('Review removes a pulled partition member and records it as missing',async()=>{
 const native={...data,platform:{known:true,kernel:'6.6.30',btrfs_progs:'btrfs-progs v6.14'},devices:[device('1','/dev/sdd1'),device('2','/dev/sdb'),device('3','/dev/sdc')]};
 const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/disks/x').toString('base64url'),device:'0:31'}};
 const reply=(operation,value)=>({schema:1,ok:true,operation,data:value});
 const out=await scenario(assigned+`mkdir('/fx/sys/class/block/sdb',0755,true);mkdir('/fx/btrfs/${fsid}',0755,true);file_put_contents('/fx/btrfs/${fsid}/exclusive_operation',"none\\n");
  $ctx['paths']=array_replace($ctx['paths'],$fx['paths'],['btrfs_sys'=>'/fx/btrfs']);
  $plan=btrdDevicePlan($ctx,'device-remove',['objects'=>[${php(ref)}],'targets'=>[],'exclusions'=>[]],['devid'=>'1']);
  return [$plan['code'],$plan['evidence']['reason']??null,$plan['evidence']['current']['missing']??null];`,
  {files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/disks/x rw - btrfs /dev/sdb rw\n'},
   settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),capabilities:{'device-remove':true}},
   process_results:[reply('identity',{identity:{fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false}}),reply('list',{complete:true,subvolumes:[]}),reply('diagnostics',native)]});
 assert.deepEqual(out,['DEVICE_PLANNED',null,true]);
});

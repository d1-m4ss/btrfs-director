import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const uuid1='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const uuid2='cccccccc-cccc-cccc-cccc-cccccccccccc';
const token=value=>Buffer.from(value).toString('base64url');
const base={
 schema:1,fsid,readonly:false,counters_reset:false,complete:true,
 platform:{kernel:'6.6.30',btrfs_progs:'btrfs-progs v6.14',known:true},
 spaces:[
  {flags:'17',total_bytes:'1073741824',used_bytes:'536870912'},
  {flags:'516',total_bytes:'268435456',used_bytes:'134217728'},
  {flags:'1028',total_bytes:'134217728',used_bytes:'67108864'},
 ],
 devices:[
  {devid:'1',uuid:uuid1,path_token:token('/dev/sda'),missing:false,total_bytes:'4294967296',used_bytes:'1073741824',errors:['0','0','0','0','0']},
 ],
 maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},
};
const data=(overrides={})=>JSON.parse(JSON.stringify({...base,...overrides}));
const caps={compression:true,balance:true,'balance-start':true,'balance-status':true,quota:true,scrub:true,'scrub-start':true,'scrub-status':true,rollback:true,'send-v2':true,squota:true,'device-add':true,'device-remove':true,'device-replace':true,'device-resize':true,defrag:true,recompress:true};

test('diagnostics normalizes device detail, sysfs evidence, labeled counters and profiles',async()=>{
 const out=await scenario(
  `mkdir('/fsys/class/block',0755,true);mkdir('/fsys/class/block/sda/queue',0755,true);mkdir('/fsys/class/block/sda/device',0755,true);file_put_contents('/fsys/class/block/sda/queue/rotational',"1\\n");file_put_contents('/fsys/class/block/sda/device/serial',"SER123\\n");file_put_contents('/fsys/class/block/sda/device/state',"running\\n");
   $data=json_decode(${JSON.stringify(JSON.stringify(data()))},true);$r=btrdDiagnosticData($data,null,['paths'=>['sys'=>'/fsys','disks_ini'=>'/none']]);return ['device'=>$r['devices'][0],'path_token'=>array_key_exists('path_token',$r['devices'][0]),'profiles'=>$r['profiles'],'platform'=>$r['platform'],'has_matrix'=>isset($r['capability_matrix']),'health'=>$r['health'],'warnings'=>$r['warnings']];`,
 );
 assert.equal(out.path_token,false);
 assert.deepEqual(out.device,{
  devid:'1',path:'/dev/sda',missing:false,uuid:uuid1,serial:'SER123',state:'online',kernel_state:'running',health:'ok',rotation:'hdd',rotational:true,
  total_bytes:'4294967296',used_bytes:'1073741824',errors:['0','0','0','0','0'],
  stats:{write:'0',read:'0',flush:'0',corruption:'0',generation:'0'},
  error_labels:['write','read','flush','corruption','generation'],
 });
 assert.deepEqual(out.profiles,[
  {kind:'Data',profile:'RAID1',total_bytes:'1073741824',used_bytes:'536870912',space_level:null,pressure:false,level_threshold:null},
  {kind:'Metadata',profile:'RAID1C3',total_bytes:'268435456',used_bytes:'134217728',space_level:null,pressure:false,level_threshold:null},
  {kind:'Metadata',profile:'RAID1C4',total_bytes:'134217728',used_bytes:'67108864',space_level:null,pressure:false,level_threshold:null},
 ]);
 assert.deepEqual(out.platform,{kernel:'6.6.30',btrfs_progs:'btrfs-progs v6.14',known:true});
 assert.equal(out.has_matrix,true);assert.equal(out.health,'healthy');assert.deepEqual(out.warnings,[]);
});

test('missing devices, unknown counters and nonzero errors stay explicit',async()=>{
 const missing=await call('btrdDiagnosticData',[data({complete:false,devices:[{...base.devices[0],devid:'2',path_token:token('/dev/sdb'),missing:true,errors:null}]}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'}}]);
 assert.equal(missing.complete,false);assert.equal(missing.devices[0].state,'missing');assert.equal(missing.devices[0].health,'missing');
 assert.equal(missing.devices[0].stats,null);assert.equal(missing.devices[0].serial,null);assert.equal(missing.devices[0].rotation,null);
 assert.ok(missing.warnings.includes('Missing device'));
 const bad=await call('btrdDiagnosticData',[data({devices:[{...base.devices[0],errors:['3','0','1','0','0']}]}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'}}]);
 assert.equal(bad.devices[0].state,'error');assert.equal(bad.devices[0].health,'error');assert.equal(bad.devices[0].stats.write,'3');assert.equal(bad.devices[0].stats.flush,'1');
 assert.equal(bad.health,'warning');assert.ok(bad.warnings.includes('Nonzero device error counters'));
 await assert.rejects(call('btrdDiagnosticData',[data({devices:[{...base.devices[0],devid:'01'}]})]),{code:'DIAGNOSTICS_INCOMPLETE'});
 await assert.rejects(call('btrdDiagnosticData',[data({devices:[{...base.devices[0],missing:'no'}]})]),{code:'DIAGNOSTICS_INCOMPLETE'});
 await assert.rejects(call('btrdDiagnosticData',[data({devices:[{...base.devices[0],errors:['0',0,'0','0','0']}]})]),{code:'DIAGNOSTICS_INCOMPLETE'});
 await assert.rejects(call('btrdDiagnosticData',[data({platform:{kernel:null,btrfs_progs:'btrfs-progs v6.14',known:true}})]),{code:'DIAGNOSTICS_INCOMPLETE'});
});

test('RAID5 and RAID6 profiles warn without changing the profile labels',async()=>{
 const out=await call('btrdDiagnosticData',[data({spaces:[
  {flags:'129',total_bytes:'1073741824',used_bytes:'536870912'},
  {flags:'260',total_bytes:'268435456',used_bytes:'134217728'},
 ]}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'}}]);
 assert.deepEqual(out.profiles.map(p=>[p.kind,p.profile]),[['Data','RAID5'],['Metadata','RAID6']]);
 assert.deepEqual(out.profile_warnings,[
  'RAID5 profile is experimental and does not protect against write-hole data loss',
  'RAID6 profile is experimental and does not protect against write-hole data loss',
 ]);
 assert.equal(out.health,'warning');assert.equal(out.mutable,false);
 for(const message of out.profile_warnings)assert.ok(out.warnings.includes(message));
});

test('profile totals sum equal samples without float rounding',async()=>{
 const spaces=[
  {flags:'1',total_bytes:'9007199254740993',used_bytes:'9007199254740993'},
  {flags:'1',total_bytes:'1',used_bytes:'1'},
  {flags:'1',total_bytes:'18446744073709551614',used_bytes:'9007199254740993'},
 ];
 const out=await call('btrdDiagnosticData',[data({spaces}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'}}]);
 assert.deepEqual(out.profiles,[{kind:'Data',profile:'single',total_bytes:'18455751272964292608',used_bytes:'18014398509481987',space_level:null,pressure:false,level_threshold:null}]);
});

test('capability matrix gates features on verified capabilities and kernel/btrfs-progs thresholds',async()=>{
 const plus=await call('btrdCapabilityMatrix',[caps,'6.7.0+','btrfs-progs v6.7+']);assert.equal(plus.squota.available,true);
 const all=await call('btrdCapabilityMatrix',[caps,'6.7.0-Unraid','btrfs-progs v6.14']);
 for(const [name,row] of Object.entries(all))assert.equal(row.available,true,name+' '+JSON.stringify(row));
 const oldKernel=await call('btrdCapabilityMatrix',[caps,'6.6.30-Unraid','btrfs-progs v6.14']);
 assert.equal(oldKernel.squota.available,false);assert.match(oldKernel.squota.reason,/Kernel 6\.7\+ required/);
 assert.equal(oldKernel['send-v2'].available,true);
 const preSendV2=await call('btrdCapabilityMatrix',[caps,'5.19.0','btrfs-progs v5.19']);
 assert.equal(preSendV2['send-v2'].available,false);assert.match(preSendV2['send-v2'].reason,/Kernel 6\.0\+ required/);assert.match(preSendV2['send-v2'].reason,/btrfs-progs 6\.0\+ required/);
 const sendV2Min=await call('btrdCapabilityMatrix',[caps,'6.0.0','btrfs-progs v6.0']);
 assert.equal(sendV2Min['send-v2'].available,true);
 const oldProgs=await call('btrdCapabilityMatrix',[caps,'6.7.0','btrfs-progs v6.6']);
 assert.equal(oldProgs.squota.available,false);assert.match(oldProgs.squota.reason,/btrfs-progs 6\.7\+ required/);
 const noCaps=await call('btrdCapabilityMatrix',[{'send-v2':false},'6.7.0','btrfs-progs v6.14']);
 assert.equal(noCaps['send-v2'].available,false);assert.match(noCaps['send-v2'].reason,/Platform capability not verified: send-v2/);
 const unknown=await call('btrdCapabilityMatrix',[caps,null,null]);
 assert.equal(unknown.balance.available,false);assert.match(unknown.balance.reason,/Kernel version unavailable/);assert.match(unknown.balance.reason,/btrfs-progs version unavailable/);
});

test('diagnostic platform evidence feeds the attached capability matrix',async()=>{
 const out=await call('btrdDiagnosticData',[data(),null,{paths:{sys:'/nonexistent',disks_ini:'/none'},capabilities:caps}]);
 assert.equal(out.platform.known,true);assert.equal(out.capability_matrix['send-v2'].available,true);assert.equal(out.capability_matrix.squota.available,false);
 const missing=await call('btrdDiagnosticData',[data({platform:undefined}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'},capabilities:caps}]);
 assert.equal(missing.platform.known,false);assert.equal(missing.platform.kernel,null);assert.equal(missing.capability_matrix.balance.available,false);assert.match(missing.capability_matrix.balance.reason,/Kernel version unavailable/);
});


test('malformed versions, unsafe device paths and partition parents fail closed',async()=>{
 const caps={squota:true};
 for(const [kernel,progs] of [['unknown-6.7.0','btrfs-progs v6.14'],['6.7.0-rc1','btrfs-progs v6.14'],['6.7.0-rc1+','btrfs-progs v6.14'],['6.7.0-alpha+','btrfs-progs v6.14'],['6.7.0-pre1+','btrfs-progs v6.14'],['6.7.0-rc1+Unraid','btrfs-progs v6.14'],['6.7.0-foo+rc1+','btrfs-progs v6.14'],['6.7.foo','btrfs-progs v6.14'],['6.7.0','btrfs-progs v6.14-rc1'],['6.7.0','unknown-6.14']]){
  const matrix=await call('btrdCapabilityMatrix',[caps,kernel,progs]);
  assert.equal(matrix.squota.available,false,JSON.stringify([kernel,progs,matrix.squota]));
  assert.match(matrix.squota.reason,/required|unavailable/);
 }
 const custom=await call('btrdCapabilityMatrix',[caps,'6.7.0_custom','btrfs-progs v6.14']);assert.equal(custom.squota.available,true);
 const custom2=await call('btrdCapabilityMatrix',[caps,'6.7.0.1.2','btrfs-progs v6.14']);assert.equal(custom2.squota.available,true);
 const parsed=await call('btrdDiagnosticData',[data({platform:{kernel:'6.7.0custom',btrfs_progs:'btrfs-progs v6.14',known:true}}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'},capabilities:caps}]);assert.equal(parsed.platform.known,true);assert.equal(parsed.capability_matrix.squota.available,true);
 const unknownVersion=await call('btrdDiagnosticData',[data({platform:{kernel:'unknown-6.7.0',btrfs_progs:'btrfs-progs v6.14',known:true}}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'},capabilities:caps}]);assert.equal(unknownVersion.platform.known,false);assert.equal(unknownVersion.capability_matrix.squota.available,false);
 const out=await scenario(
  `mkdir('/part/class/block',0755,true);mkdir('/part/devices/sda/device',0755,true);mkdir('/part/devices/sda/queue',0755,true);mkdir('/part/devices/sda/sda1',0755,true);file_put_contents('/part/devices/sda/queue/rotational',"1\n");file_put_contents('/part/devices/sda/device/serial',"PART-SERIAL\n");file_put_contents('/part/devices/sda/device/state',"running\n");touch('/part/devices/sda/sda1/partition');symlink('/part/devices/sda/sda1','/part/class/block/sda1');
   $base=json_decode(${JSON.stringify(JSON.stringify(data()))},true);$base['devices'][0]['path_token']=btrdPathTokenEncode('/dev/sda1');$r1=btrdDiagnosticData($base,null,['paths'=>['sys'=>'/part','disks_ini'=>'/none']]);$bad=[];foreach(['/dev/../etc/passwd','/dev//../etc','/dev/./sda','/tmp/sda','/dev/']as$value){$base2=json_decode(${JSON.stringify(JSON.stringify(data()))},true);$base2['devices'][0]['path_token']=btrdPathTokenEncode($value);$r=btrdDiagnosticData($base2,null,['paths'=>['sys'=>'/nonexistent','disks_ini'=>'/none']]);$bad[$value]=$r['devices'][0]['path'];}$base['platform']=['kernel'=>null,'btrfs_progs'=>'btrfs-progs v6.14','known'=>true];$code=null;try{btrdDiagnosticData($base,null,[]);}catch(BTRDException $e){$code=$e->errorCode;}return ['path'=>$r1['devices'][0]['path'],'serial'=>$r1['devices'][0]['serial'],'state'=>$r1['devices'][0]['state'],'rotation'=>$r1['devices'][0]['rotation'],'bad'=>$bad,'code'=>$code];`,
 );
 assert.deepEqual({path:out.path,serial:out.serial,state:out.state,rotation:out.rotation},{path:'/dev/sda1',serial:'PART-SERIAL',state:'online',rotation:'hdd'});
 assert.deepEqual(out.bad,{'/dev/../etc/passwd':null,'/dev//../etc':null,'/dev/./sda':null,'/tmp/sda':null,'/dev/':null});
 assert.equal(out.code,'DIAGNOSTICS_INCOMPLETE');
});

test('sysfs device states normalize NVMe live, fail-closed degraded states, unknown states and separate GlobalReserve',async()=>{
 const out=await scenario(
  `foreach(['nvme0n1'=>'live','nvme0n2'=>'deleting (no IO)','sdb'=>'transport-offline','sdc'=>'offline','sdd'=>'weird-custom','sde'=>'!bad!','sdf'=>"offline\\nextra",'sdg'=>str_repeat('a',33),'sdh'=>'']as$dev=>$st){
    mkdir('/st/class/block/'.$dev.'/device',0755,true);file_put_contents('/st/class/block/'.$dev.'/device/state',$st."\\n");
   }
   mkdir('/st/class/block/sdi',0755,true);file_put_contents('/st/class/block/sdi/state',"blocked\\n");
   $base=json_decode(${JSON.stringify(JSON.stringify(data()))},true);
   $res=[];
   foreach(['nvme0n1','nvme0n2','sdb','sdc','sdd','sde','sdf','sdg','sdh','sdi']as$dev){
    $d=$base;$d['devices'][0]['path_token']=btrdPathTokenEncode('/dev/'.$dev);
    $r=btrdDiagnosticData($d,null,['paths'=>['sys'=>'/st','disks_ini'=>'/none']]);
    $res[$dev]=['state'=>$r['devices'][0]['state'],'kernel_state'=>$r['devices'][0]['kernel_state'],'health'=>$r['devices'][0]['health'],'fs_health'=>$r['health'],'mutable'=>$r['mutable'],'warnings'=>$r['warnings']];
   }
   $combo1=$base;$combo1['devices'][0]['path_token']=btrdPathTokenEncode('/dev/sdd');$combo1['devices'][0]['errors']=['1','0','0','0','0'];
   $c1=btrdDiagnosticData($combo1,null,['paths'=>['sys'=>'/st','disks_ini'=>'/none']]);
   $combo2=$base;$combo2['devices'][0]['path_token']=btrdPathTokenEncode('/dev/sdc');$combo2['devices'][0]['errors']=null;
   $c2=btrdDiagnosticData($combo2,null,['paths'=>['sys'=>'/st','disks_ini'=>'/none']]);
   $noGr=btrdDiagnosticData($base,null,['paths'=>['sys'=>'/nonexistent','disks_ini'=>'/none']]);
   $withGr=$base;$withGr['spaces'][]=['flags'=>'562949953421312','total_bytes'=>'5767168','used_bytes'=>'16384'];
   $grOut=btrdDiagnosticData($withGr,null,['paths'=>['sys'=>'/nonexistent','disks_ini'=>'/none']]);
   return ['states'=>$res,'c1_warnings'=>$c1['warnings'],'c2_state'=>$c2['devices'][0]['state'],'c2_health'=>$c2['devices'][0]['health'],'no_gr'=>$noGr['global_reserve'],'profile_kinds'=>array_column($grOut['profiles'],'kind'),'global_reserve'=>$grOut['global_reserve']];`,
 );
 assert.deepEqual(out.states.nvme0n1,{state:'online',kernel_state:'live',health:'ok',fs_health:'healthy',mutable:true,warnings:[]});
 assert.deepEqual(out.states.nvme0n2,{state:'error',kernel_state:'deleting (no IO)',health:'error',fs_health:'warning',mutable:false,warnings:['Device kernel state is degraded']});
 assert.deepEqual(out.states.sdb,{state:'error',kernel_state:'transport-offline',health:'error',fs_health:'warning',mutable:false,warnings:['Device kernel state is degraded']});
 assert.deepEqual(out.states.sdc,{state:'error',kernel_state:'offline',health:'error',fs_health:'warning',mutable:false,warnings:['Device kernel state is degraded']});
 assert.deepEqual(out.states.sdi,{state:'error',kernel_state:'blocked',health:'error',fs_health:'warning',mutable:false,warnings:['Device kernel state is degraded']});
 assert.deepEqual(out.states.sdd,{state:'unknown',kernel_state:'weird-custom',health:'unknown',fs_health:'warning',mutable:false,warnings:['Device kernel state is unknown']});
 for(const dev of ['sde','sdf','sdg','sdh']){
  assert.deepEqual(out.states[dev],{state:'unknown',kernel_state:null,health:'unknown',fs_health:'warning',mutable:false,warnings:['Device kernel state is unknown']},dev);
 }
 assert.ok(out.c1_warnings.includes('Nonzero device error counters')&&out.c1_warnings.includes('Device kernel state is unknown'));
 assert.equal(out.c2_state,'error');assert.equal(out.c2_health,'error');
 assert.equal(out.no_gr,null);
 assert.equal(out.profile_kinds.includes('GlobalReserve'),false);
 assert.deepEqual(out.global_reserve,{total_bytes:'5767168',used_bytes:'16384'});
});

test('a running scrub is no health warning; only an unreadable scrub state is',async()=>{
 const diagnose=scrub=>call('btrdDiagnosticData',[data({maintenance:{...base.maintenance,scrub}}),null,{paths:{sys:'/nonexistent',disks_ini:'/none'}}]);
 const running=await diagnose({known:true,active:true});
 assert.equal(running.health,'healthy');assert.deepEqual(running.warnings,[]);assert.equal(running.complete,true);assert.equal(running.mutable,true);
 const unknown=await diagnose({known:false,active:null});
 assert.equal(unknown.complete,false);assert.ok(unknown.warnings.includes('scrub state unknown'));
});

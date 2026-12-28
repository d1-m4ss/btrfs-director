import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {call,scenario} from '../php-runtime.mjs';
const data={schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,expected_devices:'1',spaces:[{flags:'1',total_bytes:'1073741824',used_bytes:'4096'},{flags:'36',total_bytes:'33554432',used_bytes:'8192'}],devices:[{devid:'1',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',path_token:'L2Rldi9sb29wMA',missing:false,total_bytes:'2147483648',used_bytes:'1107296256',errors:['0','0','0','0','0']}],maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},complete:true,counters_reset:false};
test('diagnostics distinguish allocated logical space, profile and unknown counters without resets',async()=>{
 const r=await call('btrdDiagnosticData',[data]);assert.equal(r.health,'healthy');assert.equal(r.spaces[0].kind,'Data');assert.equal(r.spaces[1].profile,'DUP');assert.equal(r.space_release_guaranteed,false);
 const degraded=await call('btrdDiagnosticData',[{...data,devices:[{...data.devices[0],missing:true,errors:null}],complete:false}]);assert.equal(degraded.health,'error');assert.equal(degraded.mutable,false);
});
test('space pressure counts unallocated device space, not only the chunks allocated so far',async()=>{
 const TiB=2**40,GiB=2**30,n=value=>String(Math.round(value));
 const device=(devid,total,used)=>({...data.devices[0],devid:String(devid),total_bytes:n(total),used_bytes:n(used)});
 const pressure=async(spaces,devices)=>{const r=await call('btrdDiagnosticData',[{...data,expected_devices:String(devices.length),spaces:spaces.map(([flags,total,used])=>({flags:String(flags),total_bytes:n(total),used_bytes:n(used)})),devices}]);return{health:r.health,warnings:r.warnings,pressure:r.spaces.map(s=>s.pressure)};};
 // 94% of the allocated chunks are used, but half of the disk is free.
 assert.deepEqual(await pressure([[1,8.80*TiB,8.29*TiB],[36,12*GiB,9.62*GiB]],[device(1,16.37*TiB,8.82*TiB)]),{health:'healthy',warnings:[],pressure:[false,false]});
 // 99% of data chunks and 95% of metadata chunks are used, 87% of the disk — above the default 80% warning threshold.
 assert.deepEqual((await pressure([[1,17.55*TiB,17.43*TiB],[36,19*GiB,18.13*GiB]],[device(1,20.01*TiB,17.59*TiB)])).warnings,['Data space is at least 80% used']);
 // Really full: nothing is left to allocate.
 assert.deepEqual(await pressure([[1,10*TiB,9.5*TiB],[36,10*GiB,5*GiB]],[device(1,10.02*TiB,10.02*TiB)]),{health:'warning',warnings:['Data space is at least 90% used'],pressure:[true,false]});
 // Metadata cannot grow although data chunks have room.
 assert.deepEqual((await pressure([[1,10*TiB,5*TiB],[36,10*GiB,9.8*GiB]],[device(1,10.02*TiB,10.02*TiB)])).warnings,['Metadata space is at least 90% used']);
 // RAID1 cannot use free space that exists on one device only; the single profile can.
 const uneven=[device(1,10*TiB,TiB),device(2,TiB,TiB)];
 assert.deepEqual((await pressure([[17,TiB,0.95*TiB]],uneven)).warnings,['Data space is at least 90% used']);
 assert.deepEqual((await pressure([[1,TiB,0.95*TiB]],uneven)).warnings,[]);
 // Several profiles of one kind after an interrupted balance are one pool of space.
 assert.deepEqual((await pressure([[1,TiB,TiB],[17,9*TiB,TiB]],[device(1,10*TiB,10*TiB),device(2,10*TiB,10*TiB)])).warnings,[]);
 // The global reserve is taken from metadata and is not a kind of its own.
 const reserve=2**49;
 assert.deepEqual((await pressure([[4,GiB,0.45*GiB],[reserve,0.5*GiB,0.49*GiB]],[device(1,TiB,TiB)])).warnings,['Metadata space is at least 90% used']);
 assert.deepEqual((await pressure([[4,GiB,0.35*GiB],[reserve,0.5*GiB,0.49*GiB]],[device(1,TiB,TiB)])).warnings,['Metadata space is at least 80% used']);
 // A missing device offers no space.
 const absent=await pressure([[1,TiB,0.95*TiB]],[device(1,TiB,TiB),{...device(2,10*TiB,0),missing:true}]);assert.ok(absent.warnings.includes('Data space is at least 90% used'));
});
test('each profile counts only the space its copies or parity can really use',async()=>{
 const room=(profile,free)=>call('btrdSpaceRoom',[profile,free]);
 for(const [profile,free,expected] of [
  ['single',[10,0],10],['RAID0',[10,10],20],['DUP',[10],5],
  ['RAID1',[10,10],10],['RAID1',[10,1],1],['RAID1',[10],0],['RAID1',[4,3,3],5],
  ['RAID10',[10,10,10,10],20],['RAID10',[10,1],1],
  ['RAID1C3',[9,9,9],9],['RAID1C3',[100,100,0],0],['RAID1C3',[100,2,2],2],
  ['RAID1C4',[8,8,8,8],8],['RAID1C4',[100,100,100,0],0],
  ['RAID5',[10,10,10],20],['RAID5',[0,0,0,100],0],['RAID5',[100,1],1],['RAID5',[10,20,20],30],
  ['RAID6',[10,10,10,10],20],['RAID6',[0,0,0,0,100],0],['RAID6',[100,100,1],1],
  ['single',[],0],['RAID1',[],0],['RAID5',[],0],
 ])assert.equal(await room(profile,free),expected,profile+' '+JSON.stringify(free));
});
test('subvolume scope cannot authorize filesystem scrub',async()=>{
 const ref={fsid:data.fsid,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'256',path_token:'',mount_identity:'m'};
 assert.equal((await call('btrdScrubPlan',[{},'start',{objects:[ref],targets:[],exclusions:[]}])).code,'FILESYSTEM_SCOPE_REQUIRED');
});


test('scrub resume whose persisted progress vanished returns a failed outcome instead of stranding recovery',async()=>{
 const fsid=data.fsid,helper='verified helper';
 const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
 const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
 const reply=(operation,value)=>({schema:1,ok:true,operation,data:value});
 const fixture={files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')},process_results:[
  reply('identity',{identity:{fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false}}),
  reply('list',{complete:true,subvolumes:[]}),
  reply('diagnostics',data),
  reply('scrub-status',{exit:0,kernel_active:false}),
  {schema:1,ok:false,operation:'scrub-resume',error:{code:'SCRUB_STATE_MISSING',message:'scrub progress is missing'}},
 ]};
 const out=await scenario(`$scope=['objects'=>[json_decode('${JSON.stringify(ref)}',true)],'targets'=>[],'exclusions'=>[]];
  $job=['schema'=>1,'id'=>'j1','type'=>'scrub-resume','state'=>'running','scope'=>$scope,'payload'=>[],'authorization'=>['kind'=>'review'],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1];
  btrdStateCas($ctx,'jobs','j1',0,$job);btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'j0','fsid'=>'${fsid}','filesystem'=>json_decode('${JSON.stringify(ref)}',true)]);
  $ctx['active_job']='j1';$r=btrdScrub($ctx,$job);return ['ok'=>$r['ok']??null,'code'=>$r['code']??null,'effect'=>$r['effect']??null,'reason'=>$r['evidence']['reason']??null];`,fixture);
 assert.deepEqual({ok:out.ok,code:out.code,effect:out.effect},{ok:false,code:'SCRUB_STATE_MISSING',effect:false});
 assert.match(out.reason,/progress of this scrub was lost/);
});

// "btrfs scrub start -B" ends with 3 when it ran to its end and found errors it could not correct.
async function scrubbed(exit,errors=exit===3?1:0,type='scrub-start'){
 const fsid=data.fsid,helper='verified helper';
 const mount={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:Buffer.from('/mnt/pool').toString('base64url'),device:'0:31'};
 const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity:mount};
 const reply=(operation,value)=>({schema:1,ok:true,operation,data:value});
 const status='UUID:             '+fsid+'\nStatus:           finished\nError summary:    csum='+errors+'\n  Corrected:      0\n  Uncorrectable:  '+errors+'\n  Unverified:     0\n';
 const fixture={files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')},process_results:[
  reply('identity',{identity:{fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',ino:'256',mount_id:'31',ro:false}}),
  reply('list',{complete:true,subvolumes:[]}),
  reply('diagnostics',data),
  reply('scrub-status',{exit:0,kernel_active:false}),
  reply(type,{exit,output_base64:Buffer.from('scrub done').toString('base64'),kernel_active:false}),
  reply('scrub-status',{exit:0,output_base64:Buffer.from(status).toString('base64'),kernel_active:false}),
  reply('diagnostics',data),
 ]};
 return scenario(`$scope=['objects'=>[json_decode('${JSON.stringify(ref)}',true)],'targets'=>[],'exclusions'=>[]];
  $job=['schema'=>1,'id'=>'j1','type'=>'${type}','state'=>'running','scope'=>$scope,'payload'=>[],'authorization'=>['kind'=>'review'],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1];
  btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';
  if('${type}'==='scrub-resume')btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'j0','fsid'=>'${fsid}','filesystem'=>$scope['objects'][0],'uncorrectable'=>true]);
  try{$r=btrdScrub($ctx,$job);}catch(BTRDException$e){return ['code'=>$e->errorCode];}
  $issues=[];$row=btrdScrubOverview($ctx,['fsid'=>'${fsid}','mountpoint'=>'/mnt/pool','diagnostics'=>['health'=>'healthy','warnings'=>[]]],$issues);
  return ['code'=>$r['code'],'ok'=>$r['ok'],'warning'=>$r['warning']??null,'verified'=>$r['evidence']['verified']??null,'health'=>$r['evidence']['health']??null,'errors'=>$r['evidence']['errors']??null,'overview'=>$row['diagnostics']['health'],'issues'=>$issues,'groups'=>btrdMonitorGroups(['filesystems'=>[$row],'issues'=>$issues])];`,fixture);
}
test('a scrub that found uncorrectable errors is finished, says so and is never healthy',async()=>{
 const found=await scrubbed(3);
 assert.deepEqual([found.code,found.ok,found.warning,found.verified,found.health],['SCRUB_UNCORRECTABLE',true,'SCRUB_UNCORRECTABLE',true,'error']);
 assert.equal(found.errors,'Error summary: csum=1; Corrected: 0; Uncorrectable: 1; Unverified: 0');
 assert.equal(found.overview,'error');
 assert.deepEqual(found.issues.map((issue)=>[issue.code,issue.severity]),[['SCRUB_UNCORRECTABLE','error']]);
 assert.match(found.issues[0].message,/^\/mnt\/pool: the last scrub started in BTRFS Director found uncorrectable errors.*system log.*clears after a clean scrub here/);
 assert.equal(found.groups[data.fsid].severity,'error');
});
test('a clean scrub is healthy and another exit code still fails',async()=>{
 const clean=await scrubbed(0);
 assert.deepEqual([clean.code,clean.warning,clean.overview,clean.issues],['SCRUB_FINISHED',null,'healthy',[]]);
 assert.equal((await scrubbed(1)).code,'SCRUB_FAILED');
});

// "btrfs scrub resume" ends with the code of its own run; the errors of both runs are in the status.
test('a resumed scrub keeps the uncorrectable errors of the interrupted run',async()=>{
 const found=await scrubbed(0,7,'scrub-resume');
 assert.deepEqual([found.code,found.warning,found.health,found.overview],['SCRUB_UNCORRECTABLE','SCRUB_UNCORRECTABLE','error','error']);
 assert.match(found.errors,/Uncorrectable: 7/);
 assert.equal(found.issues.length,1);
 const clean=await scrubbed(0,0,'scrub-resume');
 assert.deepEqual([clean.code,clean.issues],['SCRUB_FINISHED',[]]);
});
test('the Overview of a filesystem with uncorrectable errors does not say healthy',async()=>{
 const fsid=data.fsid;
 const out=await scenario(`$group=btrdCheckGroups()[0];
  btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>['health'=>'healthy','spaces'=>[],'devices'=>[],'warnings'=>[]],'quota'=>null]));
  btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'j1','fsid'=>'${fsid}','filesystem'=>[],'uncorrectable'=>true]);
  $overview=btrdOverview($ctx);$row=$overview['filesystems'][0];
  return [$row['health'],$row['diagnostics']['health'],in_array('SCRUB_UNCORRECTABLE',array_column($overview['issues'],'code'),true)];`,{files:{'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}});
 assert.deepEqual(out,['error','error',true]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const token=value=>Buffer.from(value).toString('base64url');
const disk={devid:'1',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',path_token:token('/dev/sda'),missing:false,total_bytes:'4294967296',used_bytes:'1073741824',errors:['0','0','0','0','0']};
const lost={...disk,devid:'2',uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',path_token:token('/dev/sdb'),missing:true,errors:null};
const raw=(overrides={})=>({schema:1,fsid,readonly:false,counters_reset:false,complete:true,
 platform:{kernel:'6.6.30',btrfs_progs:'btrfs-progs v6.14',known:true},
 spaces:[{flags:'1',total_bytes:'1073741824',used_bytes:'536870912'}],devices:[disk],
 maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}},...overrides});
const php=value=>`json_decode(${JSON.stringify(JSON.stringify(value)).replace(/\$/g,'\\$')},true)`;
const health=async(overrides)=>scenario(`return btrdDiagnosticData(${php(raw(overrides))},null,['paths'=>['sys'=>'/nonexistent','disks_ini'=>'/none']])['health'];`);

test('a missing device is Error, also when the rest of the answer is incomplete or milder',async()=>{
 assert.equal(await health({devices:[disk,lost]}),'error');
 assert.equal(await health({devices:[lost,disk]}),'error');
 assert.equal(await health({complete:false,devices:[disk,lost]}),'error');
 assert.equal(await health({readonly:true,devices:[lost,{...disk,errors:['3','0','0','0','0']}]}),'error');
});
test('old counters and space thresholds stay Warning',async()=>{
 assert.equal(await health({devices:[{...disk,errors:['3','0','0','0','0']}]}),'warning');
 assert.equal(await health({spaces:[{flags:'1',total_bytes:'1073741824',used_bytes:'1073741824'}],devices:[{...disk,used_bytes:disk.total_bytes}]}),'warning');
 assert.equal(await health({complete:false}),'unknown');
});
test('uncorrectable scrub errors raise every level to Error',async()=>{
 const out=await scenario(`btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'j1','fsid'=>'${fsid}','filesystem'=>[],'uncorrectable'=>true]);
  $out=[];foreach(['healthy','warning','unknown','error']as$level){$issues=[];$row=btrdScrubOverview($ctx,['fsid'=>'${fsid}','mountpoint'=>'/mnt/pool','health'=>$level,'diagnostics'=>['health'=>$level,'warnings'=>[]]],$issues);$out[]=[$row['health'],$row['diagnostics']['health']];}
  return $out;`);
 assert.deepEqual(out,Array(4).fill(['error','error']));
});
test('the monitor gives a missing device severity error and notifies an alert; critical space is an alert as before',async()=>{
 const diagnostics=(warnings,devices,spaces)=>({health:'warning',warnings,devices,spaces});
 const full=[{flags:'1',kind:'Data',space_level:'critical',level_threshold:90,pressure:true}];
 const monitored=async(diag)=>scenario(`$group=btrdCheckGroups()[0];
  btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>${php(diag)},'quota'=>null]));
  $overview=btrdOverview($ctx);$sent=[];$ctx['process']=function($argv)use(&$sent){$sent[]=$argv;return['exit'=>0];};
  foreach(btrdMonitorGroups($overview)as$group)btrdMonitorSendNotification($ctx,$group['label'],$group['severity'],$group['reasons']);
  return ['issues'=>array_map(static fn($i)=>[$i['code'],$i['severity']],$overview['issues']),'subjects'=>array_map(static fn($a)=>[$a[array_search('-s',$a)+1],$a[array_search('-i',$a)+1]],$sent)];`,
  {files:{'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'}});
 const missing=await monitored(diagnostics(['Missing device','Nonzero device error counters'],[],[]));
 assert.deepEqual(missing.issues,[['FILESYSTEM_WARNING','error'],['FILESYSTEM_WARNING','warning']]);
 assert.deepEqual(missing.subjects,[['BTRFS /mnt/pool: Error','alert']]);
 const pressure=await monitored(diagnostics(['Data space is at least 90% used'],[],full));
 // Critical space is one issue, not a warning and a second pressure line.
 assert.deepEqual(pressure.issues,[['SPACE_PRESSURE','error']]);
 assert.deepEqual(pressure.subjects,[['BTRFS /mnt/pool: Error','alert']]);
});

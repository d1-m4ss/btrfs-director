// "Download diagnostic bundle", ported from ZFS Director: allowlisted fields only, no secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {call,scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'PLANT-session',csrf_token:'PLANT-csrf'};
const mounts={files:{'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},settings:{auth}};
// Every planted secret carries the word PLANT, so one search proves that none leaks.
const plant=String.raw`
$key="-----BEGIN OPENSSH PRIVATE KEY-----\nPLANT-private-key\n-----END OPENSSH PRIVATE KEY-----";
btrdStateCas($ctx,'credentials','c1',0,['schema'=>1,'id'=>'c1','private_key'=>$key,'known_hosts'=>'PLANT-host ssh-ed25519 PLANT-hostkey','passphrase'=>'PLANT-passphrase']);
btrdStateCas($ctx,'definitions','d1',0,['schema'=>1,'id'=>'d1','name'=>'PLANT-definition','pre_hook'=>'curl -u admin:PLANT-hookpass https://x','environment'=>['API_TOKEN'=>'PLANT-env']]);
foreach(range(1,60)as$n)btrdStateCas($ctx,'jobs','job'.$n,0,['schema'=>1,'id'=>'job'.$n,'type'=>'hook','state'=>$n===60?'failed':'completed','scope'=>['objects'=>[['path_token'=>'PLANT-path']]],'payload'=>['command'=>'mysqldump -pPLANT-dbpass','env'=>['TOKEN'=>'PLANT-jobenv'],'token'=>'PLANT-token'],'authorization'=>['kind'=>'review','token'=>'PLANT-review'],'stages'=>[['name'=>'hook-pre','time'=>5,'evidence'=>['log'=>'password=PLANT-log']]],'retained'=>[],'created'=>$n,'updated'=>$n]+($n===60?['error'=>'HOOK_FAILED','error_message'=>'Authorization: Bearer PLANT-bearer']:[]));
btrdAudit($ctx,['action'=>'process-stopped','pid'=>7,'command'=>'sshpass -p PLANT-cmd ssh root@host','target'=>'/mnt/PLANT-target','code'=>'BUSY']);
$group=btrdCheckGroups()[0];
btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>9,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[],'label'=>'PLANT-label'],'issues'=>[['mountpoint'=>'/mnt/pool','code'=>'CHECK_FAILED','message'=>'token=PLANT-issue']],
 'diagnostics'=>['health'=>'error','complete'=>true,'readonly'=>false,'warnings'=>['Missing device','token=PLANT-warning at /mnt/user/PLANT-share/file'],'spaces'=>[],'profiles'=>[['kind'=>'Data','profile'=>'RAID1','total_bytes'=>'10','used_bytes'=>'5']],'devices'=>[['devid'=>'1','path'=>'/dev/sda','uuid'=>'PLANT-uuid','serial'=>'PLANT-serial','state'=>'online','missing'=>false,'total_bytes'=>'10','used_bytes'=>'5','errors'=>['0','0','0','0','0']]],'platform'=>['btrfs_progs'=>'btrfs-progs v6.14','kernel'=>'6.12']],'quota'=>['note'=>'PLANT-quota']]));
`;
const files=`$list=function()use($ctx){$out=[];$root=$ctx['paths']['state']??null;if($root===null)return null;foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS))as$file)$out[$file->getPathname()]=md5_file($file->getPathname());ksort($out);return$out;};`;

test('the bundle holds structured summaries and none of the planted secrets',async()=>{
 const bundle=await scenario(`${plant} return btrdHttpRead('diagnostics_bundle',[],$ctx);`,mounts);
 const text=JSON.stringify(bundle);
 assert.doesNotMatch(text,/PLANT/);
 assert.equal(bundle.schema,1);
 assert.match(bundle.generated_at,/^\d{4}-\d\d-\d\dT/);
 assert.deepEqual(Object.keys(bundle.compatibility),['collected_at','plugin','php','architecture','kernel','unraid','btrfs_progs']);
 assert.equal(bundle.compatibility.btrfs_progs,'btrfs-progs v6.14');
 const [fs]=bundle.filesystems;
 assert.deepEqual([fs.name,fs.health,fs.reasons[0],fs.devices[0].path,fs.profiles[0].profile,fs.issues],['pool','error','Missing device','/dev/sda','RAID1',['CHECK_FAILED']]);
 assert.equal(fs.reasons[1],'token=[REDACTED] at [path-redacted]');
 assert.deepEqual(bundle.jobs.counts,{active:0,needs_attention:1,completed:59});
 assert.equal(bundle.jobs.items.length,50);
 assert.deepEqual(bundle.jobs.items[0],{id:'job60',type:'hook',state:'failed',stage:'hook-pre',created:60,updated:60,error_code:'HOOK_FAILED'});
 assert.deepEqual(Object.keys(bundle.audit.entries.at(-1)),['time','action','code']);
});

test('the bundle is read-only, bounded and needs the same authentication as the other reads',async()=>{
 const out=await scenario(`${plant}
  $root=dirname(btrdCheckPath($ctx,'/mnt/pool'),2);$list=static function()use($root){$out=[];foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS))as$file)$out[$file->getPathname()]=md5_file($file->getPathname());ksort($out);return$out;};
  $before=$list();$bytes=strlen(json_encode(btrdDiagnosticBundle($ctx)));return ['same'=>$before===$list(),'files'=>count($before),'bytes'=>$bytes];`,mounts);
 assert.equal(out.same,true);assert.ok(out.files>0);assert.ok(out.bytes<262144,String(out.bytes));
 await assert.rejects(call('btrdHttpRead',['diagnostics_bundle',{},{$ctx:true}]),{code:'AUTH_REQUIRED'});
 const api=await readFile('src/backend/BTRDApi.php','utf8');
 assert.match(api,/\$reads=\[[^\]]*'diagnostics_bundle'/);
});

// As with pool and dataset names in ZFS Director: the pool name stays, a path below it never does.
test('a private name in a mount point stays out of the bundle',async()=>{
 const names=await scenario(`
  foreach(btrdCheckGroups()as$n=>$group)btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>str_repeat((string)($n+1),8).'-aaaa-aaaa-aaaa-aaaaaaaaaaaa','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>['health'=>'warning','spaces'=>[],'devices'=>[],'warnings'=>[$group['path'].': check this']],'quota'=>null]));
  return btrdDiagnosticBundle($ctx)['filesystems'];`,
  {files:{'/proc/self/mountinfo':['/mnt/cache','/mnt/disks/PLANT-tax-2025','/mnt/pool/PLANT-private'].map((path,n)=>`3${n} 1 0:3${n} / ${path} rw - btrfs /dev/vd${'abc'[n]} rw\n`).join('')}});
 assert.doesNotMatch(JSON.stringify(names),/PLANT/);
 assert.deepEqual(names.map((row)=>row.name),['cache','[path-redacted]','[path-redacted]']);
});

// A common statement about several disks is as old as the oldest check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

test('the common check time is the oldest one and no dead stale flag is sent',async()=>{
 const out=await scenario(`
  foreach(btrdCheckGroups()as$n=>$group)btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>[500,200,900][$n],'filesystem'=>['fsid'=>str_repeat((string)($n+1),8).'-aaaa-aaaa-aaaa-aaaaaaaaaaaa','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>['health'=>'healthy','spaces'=>[],'devices'=>[],'warnings'=>[]],'quota'=>null]));
  $inventory=btrdStoredInventory($ctx);$overview=btrdOverview($ctx);
  return ['inventory'=>$inventory['checked_at'],'overview'=>$overview['checked_at'],'timestamp'=>$overview['timestamp'],'stale'=>array_key_exists('stale',$overview),'rows'=>array_column($inventory['filesystems'],'checked_at')];`,
  {files:{'/proc/self/mountinfo':['a','b','c'].map((name,n)=>`3${n} 1 0:3${n} / /mnt/${name} rw - btrfs /dev/vd${name} rw\n`).join('')}});
 assert.deepEqual(out,{inventory:200,overview:200,timestamp:200,stale:false,rows:[500,200,900]});
});

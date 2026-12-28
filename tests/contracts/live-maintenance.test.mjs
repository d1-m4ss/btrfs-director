// The stored check is from before the scrub or balance began; the running job says that it runs, so Cancel and Pause work.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const idle={schema:1,fsid,complete:true,readonly:false,health:'healthy',warnings:[],devices:[],
 spaces:[{kind:'Data',profile:'single',flags:'1',total_bytes:'10',used_bytes:'1'}],
 scrub:{known:true,kernel_active:false,owned:false,finished:true,cancelled:false,text:'Status: finished'},
 balance:{known:true,active:false,running:false,paused:false,owned_by_director:false,completed:'0'}};
const read=(state,collection,type,diagnostics=idle)=>scenario(`
 $group=btrdCheckGroups()[0];$diagnostics=json_decode(${JSON.stringify(JSON.stringify(diagnostics))},true);
 btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>$diagnostics,'quota'=>null]));
 btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'id'=>'j1','type'=>'${type}','state'=>'${state}']);
 btrdStateCas($ctx,'${collection}','${fsid}',0,['schema'=>1,'owner_job_id'=>'j0','active_job_id'=>'j1','fsid'=>'${fsid}']);
 $d=btrdStoredInventory($ctx)['filesystems'][0]['diagnostics'];return ['scrub'=>$d['scrub'],'balance'=>$d['balance']];`,
 {files:{'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[]});

test('a running scrub of this plugin can be cancelled although the disk was checked before it',async()=>{
 const out=await read('running','scrubs','scrub-resume');
 assert.deepEqual([out.scrub.kernel_active,out.scrub.owned,out.scrub.finished],[true,true,false]);
 assert.equal(out.balance.running,false);
});
test('a scrub of ours that began after a replace the check saw can be cancelled',async()=>{
 const out=await read('running','scrubs','scrub-start',{...idle,scrub:{known:true,kernel_active:true,replace:true,owned:false,finished:false,cancelled:false,text:'Status: running'}});
 assert.deepEqual([out.scrub.kernel_active,out.scrub.owned,out.scrub.replace],[true,true,false]);
});
test('a scrub state that was missing at the check is known while the job runs',async()=>{
 const out=await read('running','scrubs','scrub-start',{...idle,scrub:{known:false,reason:'SCRUB_STATE_MISSING'}});
 assert.deepEqual([out.scrub.known,out.scrub.kernel_active,out.scrub.reason],[true,true,undefined]);
});
test('a running balance can be paused, and one resumed after a pause is no longer shown as paused',async()=>{
 const out=await read('running','balances','balance-resume',{...idle,balance:{...idle.balance,active:true,paused:true}});
 assert.deepEqual([out.balance.active,out.balance.running,out.balance.paused,out.balance.owned_by_director],[true,true,false,true]);
 assert.equal(out.scrub.kernel_active,false);
});
test('a job that is over changes nothing',async()=>{
 for(const [collection,type] of [['scrubs','scrub-start'],['balances','balance-start']])assert.deepEqual(await read('completed',collection,type),{scrub:idle.scrub,balance:idle.balance});
});

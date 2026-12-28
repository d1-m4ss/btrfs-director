// New space thresholds act on the stored numbers at once; no disk is read for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const token=value=>Buffer.from(value).toString('base64url');
// 85% of a single disk is data.
const raw={schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,counters_reset:false,complete:true,
 platform:{kernel:'6.6.30',btrfs_progs:'btrfs-progs v6.14',known:true},
 spaces:[{flags:'1',total_bytes:'850',used_bytes:'850'}],
 devices:[{devid:'1',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',path_token:token('/dev/sda'),missing:false,total_bytes:'1000',used_bytes:'850',errors:['0','0','0','0','0']}],
 maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}}};

test('the levels, warnings, health and issues follow the thresholds of now',async()=>{
 const out=await scenario(`
  $group=btrdCheckGroups()[0];
  $diagnostics=btrdDiagnosticData(json_decode('${JSON.stringify(raw)}',true),btrdAlertPreferences($ctx),['paths'=>['sys'=>'/nonexistent','disks_ini'=>'/none']]);
  btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>$diagnostics['fsid'],'mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>$diagnostics,'quota'=>null]));
  $see=static function(int $warning,int $critical)use($ctx){$old=btrdStateReadOptional($ctx,'preferences','alerts');btrdStateCas($ctx,'preferences','alerts',$old['revision']??0,['schema'=>1,'notifications_enabled'=>false,'space_warning_percent'=>$warning,'space_critical_percent'=>$critical,'snap_max_days_alert'=>0]);
   $o=btrdOverview($ctx);$d=$o['filesystems'][0]['diagnostics'];return [$d['health'],$d['warnings'],$d['spaces'][0]['space_level'],$d['profiles'][0]['space_level'],array_column($o['issues'],'code')];};
  return ['default'=>$see(80,90),'loose'=>$see(95,99),'tight'=>$see(50,60)];`,
  {files:{'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[]});
 assert.deepEqual(out.default,['warning',['Data space is at least 80% used'],'warning','warning',['FILESYSTEM_WARNING']]);
 assert.deepEqual(out.loose,['healthy',[],null,null,[]]);
 assert.deepEqual(out.tight,['warning',['Data space is at least 60% used'],'critical','critical',['SPACE_PRESSURE']]);
});

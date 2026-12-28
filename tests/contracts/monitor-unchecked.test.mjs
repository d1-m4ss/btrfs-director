// An open problem survives a boot: a filesystem that is not checked or not mounted says nothing about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const mounted='31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n';
const script=`
 $check=static function(?array $diagnostics)use($ctx){$group=btrdCheckGroups()[0];$path=btrdCheckPath($ctx,$group['path']);
  if($diagnostics===null){@unlink($path);return;}
  btrdWritePrivateText($path,btrdCanonical(['schema'=>1,'boot_id'=>trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>['fsid'=>'${fsid}','mountpoint'=>$group['path'],'subvolumes'=>[]],'issues'=>[],'diagnostics'=>$diagnostics,'quota'=>null]));};
 $missing=['health'=>'error','warnings'=>['Missing device'],'spaces'=>[],'devices'=>[]];
 $sent=[];$ctx['process']=static function($argv)use(&$sent){$sent[]=$argv[array_search('-s',$argv)+1];return['exit'=>0];};
 $pass=static function()use($ctx){$GLOBALS['btrd_test_now']+=1000;btrdMonitorNotifications($ctx,btrdOverview($ctx));return array_map(static fn($row)=>$row['severity'],btrdStateReadOptional($ctx,'monitor','state')['history']??[]);};
`;
const fixture={files:{'/proc/self/mountinfo':mounted},settings:{paths:{state:'/state'}}};

test('unchecked, unmounted and failed checks keep the open problem: no ok row, no second alert',async()=>{
 const out=await scenario(`${script}
  $steps=[];
  $check($missing);$steps['found']=$pass();
  $check(null);$steps['unchecked']=$pass();
  file_put_contents('/proc/self/mountinfo','');$steps['unmounted']=$pass();
  file_put_contents('/proc/self/mountinfo',${JSON.stringify(mounted)});
  $check(['health'=>'unknown','reason'=>'DIAGNOSTICS_UNKNOWN']);$steps['failed']=$pass();
  $check($missing);$steps['again']=$pass();
  $check(['health'=>'healthy','warnings'=>[],'spaces'=>[],'devices'=>[]]);$steps['clean']=$pass();
  return ['steps'=>$steps,'sent'=>$sent];`,fixture);
 assert.deepEqual(out.steps,{found:['error'],unchecked:['error'],unmounted:['error'],failed:['error'],again:['error'],clean:['error','ok']});
 assert.deepEqual(out.sent,['BTRFS /mnt/pool: Error']);
});
test('a check that fails on a filesystem without an open problem is still reported',async()=>{
 const out=await scenario(`${script}
  $check(['health'=>'unknown','reason'=>'DIAGNOSTICS_UNKNOWN']);$history=$pass();return ['history'=>$history,'sent'=>$sent];`,fixture);
 assert.deepEqual(out,{history:['warning'],sent:['BTRFS /mnt/pool: Warning']});
});
test('new trouble on a filesystem that cannot be checked is sent once, with what was open',async()=>{
 const out=await scenario(`$sent=[];$ctx['process']=static function($argv)use(&$sent){$sent[]=[$argv[array_search('-s',$argv)+1],$argv[array_search('-m',$argv)+1]];return['exit'=>0];};
  $pass=static function(bool $checked,array $texts)use($ctx){$GLOBALS['btrd_test_now']+=100000;$fs=['fsid'=>'${fsid}','mountpoint'=>'/mnt/pool']+($checked?[]:['reason'=>'DIAGNOSTICS_UNKNOWN']);
   btrdMonitorNotifications($ctx,['filesystems'=>[$fs],'issues'=>array_map(static fn($text)=>['key'=>'${fsid}:'.$text,'message'=>'/mnt/pool: '.$text,'severity'=>$text==='Missing device'?'error':'warning'],$texts)]);};
  $pass(true,['Missing device']);$pass(false,['native health is unknown']);$pass(false,['native health is unknown','scrub found errors']);$pass(false,['native health is unknown','scrub found errors']);$pass(true,['Missing device','scrub found errors']);
  return $sent;`,fixture);
 assert.deepEqual(out,[['BTRFS /mnt/pool: Error','/mnt/pool: Missing device'],['BTRFS /mnt/pool: Error','/mnt/pool: Missing device\n/mnt/pool: scrub found errors']]);
});
test('a missed policy is reported, closed when it is gone, and reported again',async()=>{
 const out=await scenario(`$sent=[];$ctx['process']=static function($argv)use(&$sent){$sent[]=$argv[array_search('-s',$argv)+1];return['exit'=>0];};
  $pass=static function(?string $id)use($ctx){$GLOBALS['btrd_test_now']+=100000;btrdMonitorNotifications($ctx,['filesystems'=>[],'issues'=>$id===null?[]:[['key'=>'policy:'.$id.':missed','code'=>'POLICY_MISSED','message'=>'Snapshot policy "x": no snapshot','severity'=>'warning','definition_id'=>$id]]]);};
  $pass('a');$pass(null);$pass('a');return ['sent'=>$sent,'history'=>array_map(static fn($row)=>[$row['group'],$row['label'],$row['severity']],btrdStateReadOptional($ctx,'monitor','state')['history'])];`,fixture);
 assert.deepEqual(out.sent,['BTRFS Snapshot policies: Warning','BTRFS Snapshot policies: Warning']);
 assert.deepEqual(out.history,[['policy','Snapshot policies','warning'],['policy','Snapshot policies','ok'],['policy','Snapshot policies','warning']]);
});

// R-09 on the server: a job reads only the disks of its own objects. A third disk that cannot be read holds back
// nothing else, what lies on it is refused, and what was not read is never taken for deleted or absent.
import test from 'node:test';import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';
import {fixture,world} from '../replication-world.mjs';

const three={...fixture,files:{...fixture.files,'/proc/self/mountinfo':fixture.files['/proc/self/mountinfo']+'33 1 0:33 / /mnt/other rw - btrfs /dev/vdc rw\n'}};
// /mnt/other fails every native call once $broken; $read lists the disks the helper was asked about.
const setup=String.raw`
ini_set('error_log','/error.log');
$W0=null;
$ctx['paths']['sys']='/fsys';$ctx['paths']['disks_ini']='/fdisks.ini';
foreach(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'=>'vda','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'=>'vdb','cccccccc-cccc-4ccc-8ccc-cccccccccccc'=>'vdc']as$fsid=>$name){mkdir('/fsys/fs/btrfs/'.$fsid.'/devices',0755,true);touch('/fsys/fs/btrfs/'.$fsid.'/devices/'.$name);}
`+world.replace("// One replication job on the pool",String.raw`
$W['fs']['/mnt/other']=['fsid'=>'cccccccc-cccc-4ccc-8ccc-cccccccccccc','rows'=>[]];add('/mnt/other','stuff');
$broken=false;$read=[];$unmount=false;$inner=$ctx['process'];
$ctx['process']=static function(array $argv,string $input,array $limits=[])use(&$inner,&$broken,&$read,&$unmount){global $W;
 $q=json_decode($input,true);$op=$q['operation'];$root=$q['expected_scope']['roots'][0];$full=base64_decode(strtr($root['path_token'],'-_','+/'));
 $mount=explode('/',$full);$mount='/'.$mount[1].'/'.$mount[2];$read[$mount]=true;
 $fail=static fn(string $code)=>['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$code,'message'=>$code]];
 $ok=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
 if($broken&&$mount===($GLOBALS['which']??'/mnt/other'))return$fail('NATIVE_IO');
 if(in_array($op,['diagnostics','quota-state','compression-get','scrub-status','balance-status'],true))return$fail('NATIVE_IO');
 if($op==='manifest')return$ok(['verified'=>true,'manifest_sha256'=>str_repeat('a',64),'exclusions'=>[]]);
 // Retention of the pool: btrbk names the oldest snapshot once three are there.
 if($op==='btrbk'&&$q['payload']['mode']==='plan-retention'){$rows=array_values(array_filter(array_keys($W['fs']['/mnt/pool']['rows']),static fn($p)=>str_starts_with($p,'.btrfs-director/snapshots/job1/')));sort($rows);
  $line=count($rows)>2?"format=\"transaction\" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/job1/".basename($rows[0])."'\n":'';return$ok(['exit'=>0,'output_base64'=>base64_encode($line)]);}
 $answer=$inner($argv,$input,$limits);
 // The disk of a delete goes away right after it: nothing of it can be read back.
 if($op==='delete'&&$unmount){file_put_contents('/proc/self/mountinfo',str_replace("32 1 0:32 / /mnt/backup rw - btrfs /dev/vdb rw\n",'',file_get_contents('/proc/self/mountinfo')));}
 return$answer;
};
// A reviewed job of one of the object actions, queued and worked.
function job(array &$ctx,string $id,string $type,array $objects,array $payload):array{global $read;
 btrdStateCas($ctx,'jobs',$id,0,['schema'=>1,'type'=>$type,'state'=>'queued','definition_revision'=>0,'scope'=>['objects'=>$objects,'targets'=>[],'exclusions'=>[]],'payload'=>$payload,'request_id'=>$id,'request_hash'=>'h','authorization'=>['kind'=>'review','action'=>$type],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);
 $read=[];btrdWork(btrdRegisterHandlers($ctx),$id);$job=btrdStateRead($ctx,'jobs',$id);return['state'=>$job['state'],'error'=>$job['error']??null];
}
function subvolume(array $ctx,string $mount,string $path):array{foreach(btrdInventory($ctx,static fn($m)=>$m['path']===$mount)['filesystems'][0]['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$path)return$row['ref'];throw new RuntimeException('missing '.$path);}
function disks():array{global $read;$out=array_keys($read);sort($out);return$out;}
// One replication job on the pool`);
const go=body=>scenario(setup+`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);
`+body,three);

test('a delete and a grouped delete on a healthy disk finish while another disk cannot be read; that disk refuses',async()=>{
 const out=await go(String.raw`add('/mnt/backup','one',['ro'=>true]);add('/mnt/backup','two',['ro'=>true]);
  $one=subvolume($ctx,'/mnt/backup','one');$two=subvolume($ctx,'/mnt/backup','two');$stuff=subvolume($ctx,'/mnt/other','stuff');$broken=true;
  $single=job($ctx,'j1','delete',[$one],['action'=>'delete','ref'=>$one,'explicit_foreign'=>true])+['disks'=>disks()];
  $group=job($ctx,'j2','delete-snapshots',[$two],['action'=>'delete-snapshots','explicit_foreign'=>true])+['disks'=>disks()];
  $there=job($ctx,'j3','delete',[$stuff],['action'=>'delete','ref'=>$stuff,'explicit_foreign'=>true]);
  return compact('single','group','there')+['left'=>array_keys($W['fs']['/mnt/backup']['rows']),'kept'=>array_keys($W['fs']['/mnt/other']['rows'])];`);
 assert.deepEqual(out.single,{state:'completed',error:null,disks:['/mnt/backup']});
 assert.deepEqual(out.group,{state:'completed',error:null,disks:['/mnt/backup']});
 assert.equal(out.there.error,'INVENTORY_INCOMPLETE');assert.notEqual(out.there.state,'completed');
 assert.deepEqual(out.left,[]);assert.deepEqual(out.kept,['stuff']);
});

test('a disk that is gone at the read-back proves no deletion',async()=>{
 const out=await go(String.raw`add('/mnt/backup','one');$one=subvolume($ctx,'/mnt/backup','one');$unmount=true;
  return job($ctx,'j1','delete',[$one],['action'=>'delete','ref'=>$one,'explicit_foreign'=>true]);`);
 assert.deepEqual(out,{state:'recovery_required',error:'READBACK_UNVERIFIED'});
});

test('a definition of healthy disks is saved; a source or receiver on the unread disk is not taken for gone',async()=>{
 const out=await go(String.raw`add('/mnt/pool','fresh');btrdRefresh($ctx);$fresh=subvolume($ctx,'/mnt/pool','fresh');
  $data=$source;$stuff=subvolume($ctx,'/mnt/other','stuff');$broken=true;
  $form=static function(array $more)use($ctx):array{global $read;$read=[];try{$d=btrdDefinitionFromForm($ctx,$more+['kind'=>'policy','name'=>'p','frequency'=>'daily','timezone'=>'UTC','daily'=>7]);return['ok',disks()];}catch(BTRDException$e){return[$e->errorCode,disks()];}};
  $healthy=$form(['source_uuid'=>$data['uuid']]);
  $receiver=$form(['source_uuid'=>$data['uuid'],'kind'=>'replication','target_fsids'=>['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']]);
  $onBroken=$form(['source_uuid'=>$stuff['uuid']]);
  $toBroken=$form(['source_uuid'=>$data['uuid'],'kind'=>'replication','target_fsids'=>['cccccccc-cccc-4ccc-8ccc-cccccccccccc']]);
  $unknown=$form(['source_uuid'=>'99999999-9999-4999-8999-999999999999'])[0];
  $broken=false;$gone=$form(['source_uuid'=>'99999999-9999-4999-8999-999999999999'])[0];
  return compact('healthy','receiver','onBroken','toBroken','unknown','gone');`);
 assert.deepEqual(out.healthy,['ok',['/mnt/pool']]);
 assert.deepEqual(out.receiver,['ok',['/mnt/backup','/mnt/pool']]);
 assert.equal(out.onBroken[0],'INVENTORY_INCOMPLETE');assert.equal(out.toBroken[0],'INVENTORY_INCOMPLETE');
 assert.equal(out.unknown,'INVENTORY_INCOMPLETE');assert.equal(out.gone,'IDENTITY_CHANGED');
});

test('snapshot, send, adoption, cleanup and its read-back run without the unread disk',async()=>{
 const out=await go(String.raw`$broken=true;$day=static function(){$GLOBALS['btrd_test_now']+=40*86400;};
  $d=btrdStateRead($ctx,'definitions','job1');$d['cleanup']=true;$d['retention']=['daily'=>1];$d['grant']['revision']=$d['revision']+1;btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);
  $read=[];$first=run($ctx,'j1');
  // The first copy loses its owner, as after a killed run: the next run compares it and takes it over.
  if(!$first['ok'])return['first'=>$first,'disks'=>disks()];
  $copy=btrdStateRead($ctx,'jobs','j1');foreach($copy['stages']as$s)if($s['name']==='receive-verified')$lost=$s['evidence']['objects'][0];
  $row=btrdStateRead($ctx,'ownership',btrdObjectKey($lost));btrdStateDelete($ctx,'ownership',$row['id'],$row['revision']);
  $day();$second=run($ctx,'j2');$adopted=(btrdStateReadOptional($ctx,'ownership',btrdObjectKey($lost))['managed']??false)===true;
  $day();$third=run($ctx,'j3');
  return ['ok'=>[$first['ok'],$second['ok'],$third['ok']],'adopted'=>$adopted,'retention'=>$third['evidence']['retention_result']['evidence']??$third['evidence']['retention']??null,'disks'=>disks(),
   'snapshots'=>count(array_filter(array_keys($W['fs']['/mnt/pool']['rows']),static fn($p)=>str_starts_with($p,'.btrfs-director/snapshots/job1/')))];`);
 assert.deepEqual(out.ok,[true,true,true],JSON.stringify(out));assert.equal(out.adopted,true);
 assert.equal(out.retention.verified,true,JSON.stringify(out.retention));assert.equal(out.retention.deleted.length,1);
 assert.equal(out.snapshots,2);assert.deepEqual(out.disks,['/mnt/backup','/mnt/pool']);
});

test('a policy run, the reconcile of a cut cleanup, recovery and a stop ask only about their own disks',async()=>{
 const out=await go(String.raw`$broken=true;
  $policy=btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'name'=>'Hourly','kind'=>'policy','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'cleanup'=>false,'enabled'=>true]);
  $job=btrdStateCas($ctx,'jobs','jp',0,['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>$policy['revision'],'scope'=>$policy['scope'],'payload'=>['definition_id'=>'p1'],'authorization'=>['kind'=>'grant'],'stages'=>[],'retained'=>[],'created'=>1]);
  // The world's btrbk names its snapshots after job1.
  $W['policy']=true;$read=[];$ran=btrdPolicySnapshot($ctx,$job,['id'=>'job1']+$policy);$made=['count'=>count($ran['refs']),'disks'=>disks()];
  $ref=$ran['refs'][0];unset($W['fs']['/mnt/pool']['rows'][btrdPathTokenDecode($ref['path_token'])]);
  $done=btrdStateRead($ctx,'jobs','jp');$done['state']='completed';btrdStateCas($ctx,'jobs','jp',$done['revision'],$done);
  btrdRetentionJournalWrite($ctx,'jp','p1',[['ref'=>$ref,'mode'=>'auto-prune','target_id'=>null,'transport'=>'local']]);
  $read=[];btrdRetentionReconcile($ctx);$reconcile=['journal'=>count(btrdStateList($ctx,'retention_journal')),'deleted'=>isset(btrdStateRead($ctx,'ownership',btrdObjectKey($ref))['deleted']),'disks'=>disks()];
  $read=[];$found=btrdRecoveryDiscover($ctx,btrdStateRead($ctx,'jobs','jp'));$recovery=['issues'=>$found['issues'],'disks'=>disks()];
  btrdStateCas($ctx,'jobs','jd',0,['schema'=>1,'type'=>'device-resize','state'=>'running','definition_revision'=>0,'scope'=>['objects'=>[['kind'=>'filesystem','fsid'=>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','subvol_id'=>'5','mount_identity'=>$source['mount_identity']]],'targets'=>[],'exclusions'=>[]],'payload'=>[],'request_id'=>'jd','request_hash'=>'h','authorization'=>['kind'=>'review'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);
  $read=[];$stop=btrdDeviceStopInventory($ctx);$stop=['complete'=>$stop['complete'],'disks'=>disks()];
  btrdStateCas($ctx,'balances','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',0,['schema'=>1,'fsid'=>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','filesystem'=>[],'owner_job_id'=>'jb','active_job_id'=>'jb']);
  $read=[];try{btrdBalanceStop($ctx);}catch(Throwable){}$balance=disks();
  return compact('made','reconcile','recovery','stop','balance');`);
 assert.deepEqual(out.made,{count:1,disks:['/mnt/pool']});
 assert.deepEqual(out.reconcile,{journal:0,deleted:true,disks:['/mnt/pool']});
 assert.deepEqual(out.recovery,{issues:[],disks:['/mnt/pool']});
 assert.deepEqual(out.stop,{complete:true,disks:['/mnt/backup']});
 assert.deepEqual(out.balance,['/mnt/backup']);
});

test('nothing is cleaned up while the receiver, which may hold the only parent, cannot be read',async()=>{
 const out=await go(String.raw`$day=static function(){$GLOBALS['btrd_test_now']+=40*86400;};
  foreach(['j1','j2','j3']as$id){run($ctx,$id);$day();}
  $d=['id'=>'job1']+btrdStateRead($ctx,'definitions','job1');$d['cleanup']=true;$d['retention']=['daily'=>1];
  $before=count(btrdRetentionPlan($ctx,$d)['delete']);$which='/mnt/backup';$broken=true;$plan=btrdRetentionPlan($ctx,$d);
  return ['before'=>$before,'delete'=>$plan['delete'],'blocked'=>$plan['blocked'],'code'=>$plan['targets'][0]['code']??null];`);
 assert.ok(out.before>0);assert.deepEqual([out.delete,out.blocked,out.code],[[],true,'INVENTORY_INCOMPLETE']);
});

// Retention reads its own deletions back. `$after` is what goes wrong once the cleanup has deleted.
const cleanup=String.raw`$day=static function(){$GLOBALS['btrd_test_now']+=40*86400;};
  $d=btrdStateRead($ctx,'definitions','job1');$d['cleanup']=true;$d['retention']=['daily'=>1];$d['grant']['revision']=$d['revision']+1;btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);
  $after=null;$deleted=false;$before=$ctx['process'];
  $ctx['process']=static function(array $argv,string $input,array $limits=[])use($before,&$after,&$deleted){
   $q=json_decode($input,true);$op=$q['operation'];
   // btrfs says it deleted, and the subvolume is still there.
   if($op==='delete'&&$after==='stays'){$deleted=true;return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>['deleted_uuid'=>'x','deleted_subvol_id'=>'0']];}
   $out=$before($argv,$input,$limits);
   if($op==='delete'){$deleted=true;if($after==='unmounted')file_put_contents('/proc/self/mountinfo',preg_replace('~^.* /mnt/pool .*\n~m','',file_get_contents('/proc/self/mountinfo')));}
   if($op==='list'&&$deleted&&$after==='partial')$out['data']['complete']=false;
   return$out;
  };
  run($ctx,'j1');$day();run($ctx,'j2');$day();$deleted=false;
  $marked=static fn()=>count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>isset($o['deleted'])));$old=$marked();`;
for(const [name,after] of [['still lists the deleted UUID','stays'],['cannot list everything','partial'],['has lost its filesystem','unmounted']])
 test('a cleanup whose read-back '+name+' records nothing as deleted',async()=>{
  const out=await go(cleanup+`$after='${after}';$third=run($ctx,'j3');
   return ['deletes'=>$deleted,'result'=>$third['evidence']['retention_result']??null,'code'=>$third['evidence']['retention']['code']??null,'marked'=>$marked()-$old];`);
  assert.deepEqual(out,{deletes:true,result:null,code:'READBACK_UNVERIFIED',marked:0});
 });

// A cleanup that was cut short is read back later: a filesystem that is not mounted then proves nothing.
test('an unmounted filesystem is not taken for one that has lost the snapshot',async()=>{
 const out=await go(String.raw`add('/mnt/backup','old',['ro'=>true]);$old=subvolume($ctx,'/mnt/backup','old');
  btrdStateCas($ctx,'ownership',btrdObjectKey($old),0,['schema'=>1,'ref'=>$old,'managed'=>true,'kind'=>'snapshot','job_id'=>'jp','definition_id'=>'p1']);
  btrdStateCas($ctx,'jobs','jp',0,['schema'=>1,'type'=>'policy','state'=>'completed','definition_id'=>'p1','scope'=>['objects'=>[$old],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1]);
  btrdRetentionJournalWrite($ctx,'jp','p1',[['ref'=>$old,'mode'=>'auto-prune','target_id'=>null,'transport'=>'local']]);
  $mounts=file_get_contents('/proc/self/mountinfo');file_put_contents('/proc/self/mountinfo',preg_replace('~^.* /mnt/backup .*\n~m','',$mounts));
  $seen=static fn()=>['deleted'=>isset(btrdStateRead($ctx,'ownership',btrdObjectKey($old))['deleted']),'journal'=>count(btrdStateList($ctx,'retention_journal'))];
  btrdReconcileJobs($ctx);$away=$seen();
  // Mounted again, without the snapshot: now it is known to be gone.
  unset($W['fs']['/mnt/backup']['rows']['old']);file_put_contents('/proc/self/mountinfo',$mounts);$GLOBALS['btrd_test_now']+=3600;btrdReconcileJobs($ctx);
  return ['away'=>$away,'back'=>$seen()];`);
 assert.deepEqual(out,{away:{deleted:false,journal:1},back:{deleted:true,journal:0}});
});

// A mount whose filesystem sysfs does not name may be the one that is asked for: it is read, not skipped.
test('a mounted filesystem that sysfs does not name is still found',async()=>{
 const out=await go(String.raw`add('/mnt/backup','one');$one=subvolume($ctx,'/mnt/backup','one');
  unlink('/fsys/fs/btrfs/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/devices/vdb');
  return job($ctx,'j1','delete',[$one],['action'=>'delete','ref'=>$one,'explicit_foreign'=>true])+['disks'=>disks(),'left'=>isset($W['fs']['/mnt/backup']['rows']['one'])];`);
 assert.deepEqual(out,{state:'completed',error:null,disks:['/mnt/backup'],left:false});
});

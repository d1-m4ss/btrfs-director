import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const helper='verified helper';
const mountinfo='30 1 0:40 / /mnt/disk1 rw - btrfs /dev/md1p1 rw\n';
const fixture={files:{'/proc/self/mountinfo':mountinfo,'/helper':helper},settings:{auth:web}};
const FS='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

// One filesystem in memory and a native helper with the semantics of btrd-file-ops.pl rollback.
const setup=`
btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);// the gated actions of these tests need Destructive Mode
 $ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
 $u=static fn(int $n)=>sprintf('bbbbbbbb-bbbb-bbbb-bbbb-%012d',$n);
 $live='appdata/app';$snapPath='.btrfs-director/snapshots/d1/btrd_d1.20261222T0300';
 $world=[$live=>['uuid'=>$u(1),'id'=>'257','ro'=>false],$snapPath=>['uuid'=>$u(2),'id'=>'258','ro'=>true,'parent'=>$u(1)]];
 $default='5';$next=100;$log=[];$targets=[];$crash=null;$dead=false;$swapFails=false;$moveLimit=null;$taken=[];$intent=false;$abandonFails=false;$settleFails=null;$partial=false;$space=['used'=>'1048576','free'=>'1073741824','readonly'=>false];
 $path=static fn(array $request,string $alias)=>base64_decode(strtr(array_column($request['expected_scope']['roots'],null,'alias')[$alias]['path_token'],'-_','+/'));
 $rel=static fn(string $absolute)=>ltrim(substr($absolute,strlen('/mnt/disk1')),'/');
 $ident=static function(string $relative)use(&$world):array{$row=$relative===''?['uuid'=>'${FS}','id'=>'5','ro'=>false]:($world[$relative]??null);if($row===null)return[];return['fsid'=>'${FS}','uuid'=>$row['uuid'],'subvol_id'=>$row['id'],'mount_id'=>'30','ino'=>'256','ro'=>$row['ro']];};
 $ctx['process']=static function(array $argv,string $input)use(&$world,&$next,&$log,&$crash,&$dead,&$swapFails,&$space,&$targets,&$moveLimit,&$taken,&$intent,&$abandonFails,&$settleFails,&$partial,$path,$rel,$ident,$u,&$default):array{
  if(($argv[0]??'')!=='/helper')return['exit'=>1,'stdout'=>''];
  $request=json_decode($input,true);$op=$request['operation'];$p=$request['payload'];
  $done=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];$fail=static fn(string $code)=>['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$code,'message'=>$code]];
  if($dead)return$fail('NATIVE_FAILED');
  if($op==='identity'){$absolute=$path($request,$p['alias']);if(!str_starts_with($absolute,'/mnt/'))return$done(['identity'=>['fsid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc','uuid'=>'cccccccc-cccc-cccc-cccc-cccccccccccc','subvol_id'=>'5','mount_id'=>'1','ino'=>'9']]);return$done(['identity'=>$ident($rel($absolute))]);}
  if($op==='list'){$rows=[];foreach($world as$relative=>$row)$rows[]=['uuid'=>$row['uuid'],'subvol_id'=>$row['id'],'ro'=>$row['ro'],'parent_uuid'=>$row['parent']??null,'otime'=>['sec'=>1792550000,'nsec'=>0],'path_token'=>btrdPathTokenEncode($relative)];if($partial)return$done(['complete'=>false,'subvolumes'=>array_values(array_filter($rows,static fn($r)=>!str_contains(btrdPathTokenDecode($r['path_token']),'replaced/'))),'default_subvol_id'=>$default]);return$done(['complete'=>true,'subvolumes'=>$rows,'default_subvol_id'=>$default]);}
  if($op==='diagnostics')return$done(['schema'=>1,'complete'=>true,'readonly'=>$space['readonly'],'counters_reset'=>false,'fsid'=>'${FS}','spaces'=>[['flags'=>'4','total_bytes'=>'268435456','used_bytes'=>$space['used']]],'devices'=>[['devid'=>'1','missing'=>false,'total_bytes'=>$space['free'],'used_bytes'=>'0','errors'=>['0','0','0','0','0']]],'maintenance'=>['balance'=>['known'=>true,'active'=>false],'replace'=>['known'=>true,'active'=>false]]]);
  if($op==='mkdir-private'){$relative='.btrfs-director/snapshots/'.$p['id'];$world[$relative]??=['uuid'=>$u(90),'id'=>'290','ro'=>false];return$done(['alias'=>'snapshots/'.$p['id'],'identity'=>['fsid'=>'${FS}','uuid'=>$world[$relative]['uuid'],'subvol_id'=>$world[$relative]['id'],'mount_id'=>'30','ino'=>'256','path_token'=>btrdPathTokenEncode('/mnt/disk1/'.$relative)]]);}
  if($op==='rollback-check'){$states=[];foreach($p['nested']as$token)$states[$token]=$targets[btrdPathTokenDecode($token)]??'free';return$done(['states'=>$states]);}
  if($op!=='rollback')return$fail('OPERATION_FORBIDDEN');
  $step=$p['step'];$log[]=$step;if($crash==="before-$step"){$dead=true;return$fail('NATIVE_FAILED');}
  $source=btrdPathTokenDecode($p['source_token']);$stage='.btrfs-director/snapshots/staging/'.$p['stage_name'];$kept='.btrfs-director/replaced/'.$p['kept_name'];
  $at=static function(string $where)use(&$world){return$world[$where]['uuid']??null;};$old=$p['old_uuid'];$new=$p['new_uuid']??null;$data=null;
  // A renamed subvolume takes everything below it along.
  $rename=static function(string $from,string $to)use(&$world):void{foreach(array_keys($world)as$key)if($key===$from||str_starts_with($key,$from.'/')){$world[$to.substr($key,strlen($from))]=$world[$key];unset($world[$key]);}};
  $move=static function(string $from,string $to)use($rename,&$moveLimit,&$dead):bool{if($moveLimit!==null&&$moveLimit--<=0){$dead=true;return false;}$rename($from,$to);return true;};
  $nested=[];foreach($p['nested']??[]as$row)$nested[]=[btrdPathTokenDecode($row['path']),$row['uuid']];
  // $taken: places a nested subvolume cannot move to, as when an application made a folder there.
  $carry=static function(string $from,string $to)use($nested,$move,$at,&$taken,$source):array{$unmoved=[];foreach($nested as[$inner,$id])if($at($from.'/'.$inner)===$id){if($to===$source&&isset($taken[$inner]))$unmoved[]=['path'=>btrdPathTokenEncode($inner),'reason'=>$taken[$inner]];elseif(!$move($from.'/'.$inner,$to.'/'.$inner))return['dead'];}return$unmoved;};
  $exchange=static function()use($rename,$source,$stage):void{$rename($source,'exchange');$rename($stage,$source);$rename('exchange',$stage);};
  if($step==='stage'){$intent=$crash==='stage-fails';if($at($source)!==$old)return$fail('IDENTITY_CHANGED');if($at($stage)!==null||$at($kept)!==null)return$fail('NAME_OCCUPIED');$id=$next++;$world[$stage]=['uuid'=>$u($id),'id'=>(string)($id+200),'ro'=>false,'parent'=>$u(2)];if($intent)return$fail('NATIVE_FAILED');$data=['uuid'=>$u($id),'subvol_id'=>(string)($id+200)];}
  elseif($step==='swap'){
   if($at($source)!==$old||$at($stage)!==$new)return$fail('IDENTITY_CHANGED');if(is_string($swapFails))return$fail($swapFails);$intent=true;if($swapFails){$intent=false;return$fail('ROLLBACK_SWAP_REFUSED');}$exchange();
   $unmoved=$carry($stage,$source);if($unmoved===['dead'])return$fail('NATIVE_FAILED');
   if($unmoved){$carry($source,$stage);$exchange();if($crash==='exchanged-back'){$dead=true;return$fail('NATIVE_FAILED');}return$fail('ROLLBACK_MOVE_REFUSED');}$data=['verified'=>true];
  }
  elseif($step==='abandon'){
   $name=btrdPathTokenDecode($p['found_token']);$found='.btrfs-director/snapshots/staging/'.$name;$id=$at($found);
   if($at($kept)!==null&&($at($kept)===$old||$at($kept)===$new))$id=$at($kept);
   else{if(str_contains($name,'/')||$id===null||($id!==$old&&$id!==$new))return$fail('ROLLBACK_STATE_UNKNOWN');if($abandonFails||$at($kept)!==null)return$fail('NAME_OCCUPIED');$rename($found,$kept);}
   if($crash==='abandon-renamed'){$crash=null;return$fail('NATIVE_FAILED');}$world[$kept]['ro']=true;$data=['uuid'=>$id];
  }
  elseif($step==='settle'&&$settleFails!==null)return$fail($settleFails);
  elseif($new!==null&&$at($source)===$new){
   if($at($kept)!==$old){if($at($stage)!==$old)return$fail('ROLLBACK_STATE_UNKNOWN');$unmoved=$carry($stage,$source);if($unmoved===['dead'])return$fail('NATIVE_FAILED');if($unmoved){return$done(['state'=>'unfinished','unmoved'=>$unmoved,'verified'=>true]);}$rename($stage,$kept);}foreach($nested as[$inner,$id])if($at($kept.'/'.$inner)===$id)return$fail('ROLLBACK_STATE_UNKNOWN');$world[$kept]['ro']=true;$data=['state'=>'swapped'];
  }
  else{
   if($at($stage)!==null&&($new!==null?$at($stage)===$new:$at($source)===$old)){$unmoved=$carry($stage,$source);if($unmoved===['dead'])return$fail('NATIVE_FAILED');if($unmoved)return$done(['state'=>'unfinished','unmoved'=>$unmoved,'reversed'=>true,'verified'=>true]);if($intent){$world[$stage]['ro']=true;$rename($stage,$kept);}else unset($world[$stage]);}elseif($at($stage)!==null||$at($source)!==$old)return$fail('ROLLBACK_STATE_UNKNOWN');
   $data=['state'=>'not-swapped']+($intent&&$at($kept)!==null&&($new===null||$at($kept)===$new)?['preserved'=>true,'uuid'=>$at($kept)]:[]);
  }
  if($crash==="after-$step"){$dead=true;return$fail('NATIVE_FAILED');}
  return$done($data+['verified'=>true]);
 };
 $mounts="30 1 0:40 / /mnt/disk1 rw - btrfs /dev/md1p1 rw\\n";
 $scan=['devs'=>[77],'self'=>'mnt:[1]','mountinfo'=>['mnt:[1]'=>$mounts],'processes'=>[],'loops'=>[],'warnings'=>[]];
 $ctx['busy_scan']=static function(array $paths)use(&$scan){return$scan;};
 $ctx['drain_start']=static function(){};$ctx['capabilities']['rollback']=true;
 $ctx=btrdRegisterHandlers($ctx);
 $rows=static function()use($ctx):array{$inventory=btrdInventory($ctx);$out=[];foreach($inventory['filesystems'][0]['subvolumes']as$row)$out[btrdPathTokenDecode($row['ref']['path_token'])]=$row['ref'];return$out;};
 $ref=$rows()[$live];
 $definition=static function(array $source,bool $enabled=true)use(&$ctx):array{$scope=['objects'=>[$source],'targets'=>[],'exclusions'=>[]];return btrdStateCas($ctx,'definitions','d1',0,['schema'=>1,'kind'=>'policy','name'=>'Nightly','enabled'=>$enabled,'source'=>$source,'scope'=>$scope,'targets'=>[]]+($enabled?['grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>5]]:[]));};
 $review=static function(array $source,string $snapshotUuid,array $extra=[])use(&$ctx):array{return btrdHttpMutation('review',['action'=>'rollback','ref'=>$source,'snapshot_uuid'=>$snapshotUuid]+$extra,$ctx);};
 $queue=static function(array $source,string $snapshotUuid)use(&$ctx,$review):string{$first=$review($source,$snapshotUuid);if(($first['token']??null)===null)throw new RuntimeException('blocked: '.json_encode($first['summary']['blockers']));$payload=['action'=>'rollback','ref'=>$source,'snapshot_uuid'=>$snapshotUuid,'name'=>$first['summary']['kept_name']];return btrdHttpMutation('execute',['token'=>$first['token'],'action'=>'rollback','payload'=>$payload],$ctx)['job']['id'];};
 $work=static function(string $id)use(&$ctx):array{$web=$ctx['auth'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'director-worker'];$job=btrdWork($ctx,$id);$ctx['auth']=$web;return$job;};
 $names=static function()use(&$world):array{$out=[];foreach($world as$relative=>$row)$out[$relative]=[$row['uuid'],$row['ro']];return$out;};
`;
const run=(script,extra=fixture)=>scenario(setup+script,extra);
const uuid=n=>`bbbbbbbb-bbbb-bbbb-bbbb-${String(n).padStart(12,'0')}`;
const kept=/^app_\d{8}-\d{6}$/;

test('review names the subvolume, the snapshot, the kept version, definitions and viewers',async()=>{
 const out=await run(`$definition($ref);
  $scan['mountinfo']['mnt:[2]']="50 1 0:55 /appdata /data rw - fuse.shfs shfs rw\\n";
  $scan['processes']=[['pid'=>900,'start'=>'5','command'=>'nginx','namespace'=>'mnt:[2]','container'=>str_repeat('a',64),'refs'=>[]]];
  return $review($ref,$u(2));`);
 assert.match(out.token,/^[a-f0-9]{48}\./);
 const s=out.summary;
 assert.equal(s.ok,true);assert.deepEqual(s.blockers,[]);
 assert.equal(s.subvolume.path,'/mnt/disk1/appdata/app');
 assert.deepEqual({...s.snapshot},{uuid:uuid(2),path:'/mnt/disk1/.btrfs-director/snapshots/d1/btrd_d1.20261222T0300',label:'btrd_d1.20261222T0300',time:1792550000});
 assert.match(s.kept_name,kept);assert.equal(s.kept_path,'/mnt/disk1/.btrfs-director/replaced/'+s.kept_name);
 assert.deepEqual(s.definitions,[{id:'d1',name:'Nightly',kind:'policy',enabled:true}]);
 assert.equal(s.viewers.length,1);assert.equal(s.viewers[0].name,'a'.repeat(12));assert.match(s.viewers[0].detail,/\/mnt\/user\/appdata/);
});

test('rollback refuses a default subvolume source or snapshot',async()=>{
 for(const value of ['257','258']){
  const out=await run(`$default='${value}';$r=$review($ref,$u(2));return ['token'=>$r['token']??null,'blockers'=>$r['summary']['blockers']];`);
  assert.equal(out.token,null);
  assert.ok(out.blockers.some(b=>b.kind==='default_subvolume'),JSON.stringify(out.blockers));
 }
 const unknown=await run(`$default=null;$r=$review($ref,$u(2));return ['token'=>$r['token']??null,'blockers'=>$r['summary']['blockers']];`);
 assert.equal(unknown.token,null);
 assert.ok(unknown.blockers.some(b=>b.kind==='default_subvolume'&&/could not be confirmed/.test(b.detail)),JSON.stringify(unknown.blockers));
 for(const code of ['DEFAULT_SUBVOLUME_FORBIDDEN','DEFAULT_SUBVOLUME_UNKNOWN']){
  const toctou=await run(`$id=$queue($ref,$u(2));$swapFails='${code}';$j=$work($id);return ['state'=>$j['state'],'error'=>$j['error']??null,'world'=>array_keys($world),'log'=>$log];`);
  assert.equal(toctou.state,'failed');assert.equal(toctou.error,code);
  assert.deepEqual(toctou.log,['stage','swap','settle']);
  assert.equal(toctou.world.some(k=>k.includes('staging/rollback-')),false,'staged copy cleaned up when swap refused before intent');
 }
});

test('every refusal is a row, without an exception and without a token',async()=>{
 const cases={
  snapshot_writable:`$world[$snapPath]['ro']=false;`,
  source_readonly:`$world[$live]['ro']=true;$ref=$rows()[$live];`,
  protected:`btrdStateCas($ctx,'ownership',btrdObjectKey($ref),0,['schema'=>1,'ref'=>$ref,'protected'=>true]);`,
  job:`btrdStateCas($ctx,'jobs','jother',0,['schema'=>1,'type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);`,
  read_only:`$space['readonly']=true;`,
  metadata_space:`$space['used']='267000000';$space['free']='0';`,
  nested_readonly:`$world[$live.'/cache']=['uuid'=>$u(7),'id'=>'307','ro'=>true];`,
  nested_target:`$world[$live.'/cache']=['uuid'=>$u(7),'id'=>'307','ro'=>false];$targets['cache']='file';`,
  open_file:`$scan['processes']=[['pid'=>12,'start'=>'3','command'=>'vim','namespace'=>'mnt:[1]','container'=>null,'refs'=>[['kind'=>'open_file','dev'=>77,'path'=>'/mnt/disk1/appdata/app/f']]]];`,
  scan_incomplete:`$scan['warnings']=['Process scan limit reached'];`,
 };
 for(const [kind,change] of Object.entries(cases)){
  const out=await run(`${change}$answer=$review($ref,$u(2));return ['answer'=>$answer,'log'=>$log];`);
  assert.equal(out.answer.summary.ok,false,kind);assert.equal(out.answer.token,null,kind);assert.deepEqual(out.log,[],kind);
  assert.ok(out.answer.summary.blockers.length>0&&out.answer.summary.blockers.every(row=>row.kind===kind),kind+' '+JSON.stringify(out.answer.summary.blockers));
  if(kind.startsWith('nested_'))assert.deepEqual(out.answer.summary.blockers.map(row=>row.name),['cache']);
 }
});

test('top level, another filesystem, the same object and a mounted root are refused',async()=>{
 const out=await run(`$snap=$rows()[$snapPath];$kinds=static fn($a,$b)=>array_column(btrdRollbackPlan($ctx,$a,$b)['blockers'],'kind');
  $top=array_replace($ref,['subvol_id'=>'5']);$other=array_replace($snap,['fsid'=>'dddddddd-dddd-dddd-dddd-dddddddddddd']);
  $world['']=['uuid'=>$u(1),'id'=>'257','ro'=>false];$rooted=array_replace($rows()[''],[]);
  return [$kinds($top,$snap),$kinds($ref,$other),$kinds($ref,$ref),$kinds($rooted,$snap)];`);
 assert.deepEqual(out,[['top_level'],['cross_filesystem'],['same_object'],['mount_root']]);
});

test('the busy report finds users by st_dev, bind mounts in any namespace, loop devices and names containers',async()=>{
 const out=await run(`$id=str_repeat('c',64);
  $target=['path'=>'/mnt/disk1/appdata/app','device'=>'0:40','root'=>'/appdata/app','user_path'=>'/appdata/app'];
  $scan=['devs'=>[77],'self'=>'mnt:[1]','mountinfo'=>[
    'mnt:[1]'=>$mounts."41 30 0:50 / /mnt/disk1/appdata/app/ram rw - tmpfs tmpfs rw\\n",
    'mnt:[2]'=>"60 1 0:40 /appdata/app/logs /logs rw - btrfs /dev/md1p1 rw\\n61 1 0:40 /appdata/application /other rw - btrfs /dev/md1p1 rw\\n62 1 0:40 /appdata /parent rw - btrfs /dev/md1p1 rw\\n"],
   'processes'=>[
    ['pid'=>1,'start'=>'1','command'=>'init','namespace'=>'mnt:[1]','container'=>null,'refs'=>[['kind'=>'root','dev'=>2049,'path'=>'/']]],
    ['pid'=>20,'start'=>'2','command'=>'redis','namespace'=>'mnt:[2]','container'=>$id,'refs'=>[['kind'=>'cwd','dev'=>77,'path'=>'/logs'],['kind'=>'map','dev'=>77,'path'=>'/logs/db'],['kind'=>'open_file','dev'=>77,'path'=>'/logs/a'],['kind'=>'open_file','dev'=>77,'path'=>'/logs/b']]]],
   'loops'=>[['name'=>'loop2','dev'=>77,'path'=>'/mnt/disk1/appdata/app/docker.img'],['name'=>'loop3','dev'=>9,'path'=>'/boot/bzmodules']],'warnings'=>[]];
  return btrdBusyReport($target,$scan,[$id=>'redis-1']);`);
 const rows=out.blockers.map(r=>[r.kind,r.name,r.pid??null]);
 assert.deepEqual(rows,[['cwd','redis-1',20],['map','redis-1',20],['open_file','redis-1',20],['nested_mount','host',null],['bind_mount','redis-1',20],['loop_device','loop2',null]]);
 assert.equal(out.blockers[0].container,'redis-1');assert.deepEqual(out.viewers,[]);
});

test('a rollback keeps the old version read only and definitions continue with the new one',async()=>{
 const out=await run(`$definition($ref);$snap=$rows()[$snapPath];
  btrdStateCas($ctx,'ownership',btrdObjectKey($snap),0,['schema'=>1,'ref'=>$snap,'managed'=>true,'protected'=>false,'kind'=>'snapshot','definition_id'=>'d1','source'=>$ref,'created'=>1]);
  btrdStateCas($ctx,'references','r1',0,['schema'=>1,'kind'=>'replication-parent','definition_id'=>'d1','target_id'=>'t','source'=>$snap,'parents'=>[$snap],'state'=>'active','of'=>btrdReplicationDelivered(['source'=>$ref])]);
  $job=$work($queue($ref,$u(2)));$new=$rows()[$live];$d=btrdStateRead($ctx,'definitions','d1');
  $owned=btrdRetentionOwned($ctx,$d,['ref'=>$snap,'mode'=>'auto-prune']);$keptRef=$job['stages'];
  return ['state'=>$job['state'],'error'=>$job['error']??null,'log'=>$log,'world'=>$names(),'new'=>$new,'d'=>$d,'owned'=>$owned['owner'],'of'=>btrdStateRead($ctx,'references','r1')['of']===btrdReplicationDelivered($d),
   'stages'=>array_column($job['stages'],'name'),'refs'=>btrdReferences($ctx,$new)['references']];`);
 assert.equal(out.state,'completed',JSON.stringify(out));assert.deepEqual(out.log,['stage','swap','settle']);
 assert.deepEqual(out.world['appdata/app'],[uuid(100),false]);
 const keptPath=Object.keys(out.world).find(p=>p.startsWith('.btrfs-director/replaced/'));
 assert.deepEqual(out.world[keptPath],[uuid(1),true]);
 assert.ok(!Object.keys(out.world).some(p=>p.includes('/staging/')));
 assert.equal(out.d.source.uuid,uuid(100));assert.equal(out.d.scope.objects[0].uuid,uuid(100));assert.equal(out.d.enabled,true);
 assert.equal(out.d.grant.revision,out.d.revision);assert.deepEqual(out.d.grant.scope,out.d.scope);
 assert.equal(out.owned,'managed');assert.equal(out.of,true);
 for(const name of ['rollback-intent','rollback-staged','rollback-swapped','rollback-kept','rollback-rebound','rollback-completed'])assert.ok(out.stages.includes(name),name);
 assert.deepEqual(out.refs.filter(r=>r.kind!=='enabled-definition'),[]);
});

test('a definition that was off stays off',async()=>{
 const out=await run(`$definition($ref,false);$job=$work($queue($ref,$u(2)));$d=btrdStateRead($ctx,'definitions','d1');return [$job['state'],$d['enabled'],isset($d['grant']),$d['source']['uuid']];`);
 assert.deepEqual(out,['completed',false,false,uuid(100)]);
});

test('use found right before the swap discards the staged snapshot and changes nothing',async()=>{
 const out=await run(`$id=$queue($ref,$u(2));
  $calls=0;$ctx['busy_scan']=static function()use($scan,&$calls){$scan['processes']=[['pid'=>5,'start'=>'1','command'=>'cp','namespace'=>'mnt:[1]','container'=>null,'refs'=>[['kind'=>'open_file','dev'=>77,'path'=>'x']]]];$calls++;if($calls===1){$scan['processes']=[];}return$scan;};
  $before=$names();$job=$work($id);$after=$names();unset($after['.btrfs-director/snapshots/staging']);
  return ['state'=>$job['state'],'error'=>$job['error']??null,'same'=>$before===$after,'log'=>$log,'calls'=>$calls,'blockers'=>end($job['stages'])['evidence']['blockers']??null];`);
 assert.equal(out.state,'failed',JSON.stringify(out));assert.equal(out.error,'ROLLBACK_BLOCKED');assert.equal(out.same,true);assert.deepEqual(out.log,['stage','settle']);
});

test('a refused swap changes nothing and needs no recovery',async()=>{
 const out=await run(`$id=$queue($ref,$u(2));$swapFails=true;$job=$work($id);return [$job['state'],$job['error']??null,$names()[$live],$log];`);
 assert.deepEqual(out,['failed','ROLLBACK_SWAP_REFUSED',[uuid(1),false],['stage','swap','settle']]);
});

// A dead helper stands for kill -9 and power loss: nothing after the crash point runs until recovery.
for(const [point,swapped] of [['before-stage',false],['after-stage',false],['before-swap',false],['after-swap',true],['before-settle',true],['after-settle',true]]){
 test(`recovery after a crash ${point} ${swapped?'finishes the rollback':'removes only the staged snapshot'}`,async()=>{
  const out=await run(`$definition($ref);$id=$queue($ref,$u(2));$crash='${point}';$job=$work($id);$mid=$job['state'];
   $dead=false;$crash=null;$log=[];btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs',$id);$d=btrdStateRead($ctx,'definitions','d1');
   $world2=$names();$log2=$log;btrdReconcileJobs($ctx);
   return ['mid'=>$mid,'state'=>$job['state'],'error'=>$job['error']??null,'log'=>$log2,'again'=>count($log)-count($log2),'world'=>$world2,'source'=>$d['source']['uuid'],'enabled'=>$d['enabled']];`);
  assert.equal(out.mid,'recovery_required',point);assert.equal(out.again,0);
  assert.ok(!out.log.includes('swap')&&!out.log.includes('stage'),JSON.stringify(out.log));
  assert.ok(!Object.keys(out.world).some(p=>p.includes('/staging/')),JSON.stringify(out.world));
  const keptPath=Object.keys(out.world).find(p=>p.startsWith('.btrfs-director/replaced/'));
  if(swapped){assert.equal(out.state,'completed',JSON.stringify(out));assert.deepEqual(out.world[keptPath],[uuid(1),true]);assert.deepEqual(out.world['appdata/app'],[uuid(100),false]);assert.equal(out.source,uuid(100));}
  else{assert.equal(out.state,'failed',JSON.stringify(out));assert.equal(out.error,'ROLLBACK_NOT_APPLIED');assert.deepEqual(out.world['appdata/app'],[uuid(1),false]);assert.equal(keptPath,undefined);assert.equal(out.source,uuid(1));}
  assert.equal(out.enabled,true);
 });
}

test('recovery after a reboot finds the filesystem by its UUID and finishes a half-made rebind',async()=>{
 const out=await run(`$definition($ref);$id=$queue($ref,$u(2));$crash='after-swap';$work($id);$dead=false;$crash=null;
  $job=btrdStateRead($ctx,'jobs',$id);$job['state']='running';unset($job['error'],$job['recovery']);btrdStateCas($ctx,'jobs',$id,$job['revision'],$job);
  file_put_contents('/proc/sys/kernel/random/boot_id',"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\\n");
  btrdReconcileJobs($ctx);return [btrdStateRead($ctx,'jobs',$id)['state'],btrdStateRead($ctx,'definitions','d1')['source']['uuid']];`);
 assert.deepEqual(out,['completed',uuid(100)]);
});

// design notes G: the user's layout, nested subvolumes beside each other and two levels deep.
const layout=`foreach(['photos','movies','music','books','deep/er/shows','photos/raw']as$i=>$inner)$world[$live.'/'.$inner]=['uuid'=>$u(20+$i),'id'=>(string)(320+$i),'ro'=>false];`;
const nestedNow=['books','deep/er/shows','movies','music','photos','photos/raw'];
const places=(world,under)=>Object.keys(world).filter(p=>p.startsWith(under+'/')).map(p=>p.slice(under.length+1)).sort();

test('nested subvolumes are listed, stay at their places with their UUIDs and follow Undo back',async()=>{
 const out=await run(`${layout}$answer=$review($ref,$u(2));$before=$names();$job=$work($queue($ref,$u(2)));$after=$names();$GLOBALS['btrd_test_now']+=5;$undo=$work($queue($rows()[$live],$u(1)));
  return ['nested'=>$answer['summary']['nested'],'state'=>[$job['state'],$undo['state']],'error'=>$job['error']??null,'before'=>$before,'after'=>$after,'undone'=>$names()];`);
 assert.deepEqual(out.nested.map(row=>row.name),nestedNow);assert.equal(out.nested[0].path,'/mnt/disk1/appdata/app/books');
 assert.deepEqual(out.state,['completed','completed'],JSON.stringify(out));
 for(const stage of [out.after,out.undone]){assert.deepEqual(places(stage,'appdata/app'),nestedNow);for(const inner of nestedNow)assert.deepEqual(stage['appdata/app/'+inner],out.before['appdata/app/'+inner],inner);}
 assert.deepEqual(out.undone['appdata/app'][0]===uuid(1),false);
});

test('a crash after any number of moved subvolumes is finished by recovery',async()=>{
 for(let done=0;done<5;done++){
  const out=await run(`${layout}$before=$names();$id=$queue($ref,$u(2));$moveLimit=${done};$job=$work($id);$mid=$job['state'];$dead=false;$moveLimit=null;btrdReconcileJobs($ctx);
   return ['mid'=>$mid,'state'=>btrdStateRead($ctx,'jobs',$id)['state'],'before'=>$before,'after'=>$names()];`);
  assert.equal(out.mid,'recovery_required',done+' '+JSON.stringify(out));assert.equal(out.state,'completed',JSON.stringify(out));
  for(const inner of nestedNow)assert.deepEqual(out.after['appdata/app/'+inner],out.before['appdata/app/'+inner],done+' '+inner);
  assert.equal(out.after['appdata/app'][0],uuid(100));
 }
});

test('a nested subvolume made while the snapshot was staged is carried too',async()=>{
 const out=await run(`$id=$queue($ref,$u(2));$calls=0;$ctx['busy_scan']=static function()use($scan,&$calls,&$world,$live,$u){if(++$calls===1)$world[$live.'/late']=['uuid'=>$u(9),'id'=>'309','ro'=>false];return$scan;};
  $job=$work($id);return [$job['state'],$names()[$live.'/late']??null];`);
 assert.deepEqual(out,['completed',[uuid(9),false]]);
});

// Review finding: recovery must never throw away a version that was at the live path.
const unfinished=`${layout}$definition($ref);$id=$queue($ref,$u(2));$moveLimit=0;$work($id);$dead=false;$moveLimit=null;$taken=['photos'=>'folder that is not empty'];
 $log=[];btrdReconcileJobs($ctx);btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs',$id);$waiting=$names();
 $rowsOf=static fn(string $name)=>array_values(array_filter($job['stages'],static fn($s)=>$s['name']===$name));`;

test('a nested subvolume that cannot move leaves both versions in place and the job waiting',async()=>{
 const out=await run(`${unfinished}$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$again=btrdStateRead($ctx,'jobs',$id);
  return ['state'=>$job['state'],'error'=>$job['error']??null,'log'=>$log,'world'=>$waiting,'after'=>$names(),'stages'=>$rowsOf('rollback-unfinished'),'count'=>count($again['stages'])-count($job['stages']),'review'=>$review,'source'=>btrdStateRead($ctx,'definitions','d1')['source']['uuid']];`);
 assert.equal(out.state,'recovery_required',JSON.stringify(out));assert.equal(out.error,'ROLLBACK_UNFINISHED');
 assert.ok(!out.log.includes('swap'));assert.deepEqual(out.world['appdata/app'],[uuid(100),false]);
 const staged=Object.keys(out.world).find(p=>/staging\/rollback-[^/]+$/.test(p));
 assert.deepEqual(out.world[staged],[uuid(1),false]);assert.deepEqual(out.world[staged+'/photos'],[uuid(20),false]);
 assert.deepEqual(out.world['appdata/app/movies'],[uuid(21),false]);assert.deepEqual(out.after,out.world);
 assert.equal(out.stages.length,1);assert.equal(out.count,0);
 assert.deepEqual(out.stages[0].evidence.unmoved,[{name:'photos',reason:'folder that is not empty',from:`/mnt/disk1/${staged}/photos`,to:'/mnt/disk1/appdata/app/photos'}]);
 assert.equal(out.stages[0].evidence.previous,'/mnt/disk1/'+staged);
 assert.equal(out.review.token,null);assert.equal(out.review.summary.job_state,'recovery_required');assert.equal(out.review.summary.unfinished.unmoved[0].name,'photos');
 assert.equal(out.source,uuid(1));
});

test('once the folder in the way is renamed, Review recovery finishes the rollback',async()=>{
 const out=await run(`${unfinished}$taken=[];$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$job=btrdStateRead($ctx,'jobs',$id);
  return ['state'=>$job['state'],'error'=>$job['error']??null,'review'=>$review,'world'=>$names(),'source'=>btrdStateRead($ctx,'definitions','d1')['source']['uuid']];`);
 assert.equal(out.state,'completed',JSON.stringify(out));assert.equal(out.error,null);assert.equal(out.review.token,null);assert.equal(out.review.summary.job_state,'completed');
 assert.deepEqual(out.world['appdata/app/photos'],[uuid(20),false]);assert.ok(!Object.keys(out.world).some(p=>p.includes('/staging/rollback-')));assert.equal(out.source,uuid(100));
});

// A new version that was at the live path for a moment may hold writes: it is kept, never destroyed.
const preserved=(crash)=>`${layout}$definition($ref);$id=$queue($ref,$u(2));$taken=['photos'=>'folder that is not empty'];$crash=${crash};$job=$work($id);
 if($dead){$dead=false;$crash=null;btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs',$id);}
 $kept=null;foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)if($row['ref']['uuid']===$u(100))$kept=$row;
 $stage=array_values(array_filter($job['stages'],static fn($s)=>$s['name']==='rollback-preserved'));
 return ['state'=>$job['state'],'error'=>$job['error']??null,'world'=>$names(),'kind'=>$kept['managed_kind']??null,'by'=>$kept['replaced_by']??null,'path'=>$stage[0]['evidence']['path']??null,'source'=>btrdStateRead($ctx,'definitions','d1')['source']['uuid']];`;
for(const [label,crash,error] of [['a move refused while the job runs','null','ROLLBACK_MOVE_REFUSED'],['power loss right after the exchange back',"'exchanged-back'",'ROLLBACK_NOT_APPLIED']]){
 test(`${label} keeps the new version read only as a replaced one`,async()=>{
  const out=await run(preserved(crash));
  assert.equal(out.state,'failed',JSON.stringify(out));assert.equal(out.error,error);assert.deepEqual(out.world['appdata/app'],[uuid(1),false]);assert.deepEqual(out.world['appdata/app/photos'],[uuid(20),false]);
  const path=Object.keys(out.world).find(p=>p.startsWith('.btrfs-director/replaced/'));
  assert.deepEqual(out.world[path],[uuid(100),true]);assert.equal(out.kind,'replaced');assert.equal(out.by,uuid(1));assert.equal(out.path,'/mnt/disk1/'+path);
  assert.ok(!Object.keys(out.world).some(p=>p.includes('/staging/rollback-')));assert.equal(out.source,uuid(1));
 });
}

// The worker is killed, the drain lives: nobody clicks and no cron runs.
const died=`${layout}$definition($ref);$id=$queue($ref,$u(2));
 $dispatch=static function($c,$jobId)use($work,&$crash,&$dead,&$moveLimit,&$ctx){$moveLimit=2;$work($jobId);$dead=false;$moveLimit=null;return['job'=>btrdStateRead($ctx,'jobs',$jobId),'launched'=>true];};`;

test('the drain that outlives its worker finishes the rollback at once',async()=>{
 const out=await run(`${died}btrdDrainQueue($ctx,$dispatch,static fn()=>null);return [btrdStateRead($ctx,'jobs',$id)['state'],count(array_filter(array_keys($names()),static fn($p)=>str_contains($p,'/staging/rollback-')))];`);
 assert.deepEqual(out,['completed',0]);
});

test('the minute pass starts a drain for a rollback not yet tried since its worker died or the boot, and only once',async()=>{
 const out=await run(`${died}$dispatch($ctx,$id);$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler'];$drains=0;$drain=static function($c)use(&$drains){$drains++;btrdReconcileJobs($c);};
  $taken=['photos'=>'folder that is not empty'];btrdProtectionTick($ctx,$drain);$first=$drains;$job=btrdStateRead($ctx,'jobs',$id);
  btrdProtectionTick($ctx,$drain);btrdProtectionTick($ctx,$drain);$again=$drains;$quiet=btrdStateRead($ctx,'jobs',$id)['revision']===$job['revision'];
  file_put_contents('/proc/sys/kernel/random/boot_id',"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\\n");$taken=[];btrdProtectionTick($ctx,$drain);
  return ['first'=>$first,'error'=>$job['error'],'again'=>$again,'quiet'=>$quiet,'boot'=>$drains,'state'=>btrdStateRead($ctx,'jobs',$id)['state']];`);
 assert.deepEqual(out,{first:1,error:'ROLLBACK_UNFINISHED',again:1,quiet:true,boot:2,state:'completed'});
});

test('an attempt that was itself killed is tried again by the minute pass',async()=>{
 const out=await run(`${died}$dispatch($ctx,$id);$taken=['photos'=>'folder that is not empty'];btrdReconcileJobs($ctx);$taken=[];
  $real=$ctx['process'];$ctx['process']=static function(...$a)use($real){if((json_decode($a[1],true)['payload']['step']??null)==='settle')throw new Error('killed');return$real(...$a);};try{btrdReconcileJobs($ctx);}catch(Error){}$ctx['process']=$real;$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler'];$drains=0;btrdProtectionTick($ctx,static function()use(&$drains){$drains++;});return $drains;`);
 assert.equal(out,1);
});

test('undo is a rollback to the kept version',async()=>{
 const out=await run(`$work($queue($ref,$u(2)));$new=$rows()[$live];$GLOBALS['btrd_test_now']+=5;$job=$work($queue($new,$u(1)));return [$job['state'],$names()[$live][1],count(array_filter(array_keys($names()),static fn($p)=>str_starts_with($p,'.btrfs-director/replaced/')))];`);
 assert.deepEqual(out,['completed',false,2]);
});

test('a running rollback cannot be cancelled',async()=>{
 const out=await run(`$id=$queue($ref,$u(2));$job=btrdStateRead($ctx,'jobs',$id);$job['state']='running';btrdStateCas($ctx,'jobs',$id,$job['revision'],$job);try{btrdCancel($ctx,$id);return null;}catch(BTRDException$e){return$e->errorCode;}`);
 assert.equal(out,'ROLLBACK_NOT_CANCELLABLE');
});

test('rollback is on for the platform and needs no quiescence stub',()=>{
 const runtime=readFileSync('src/include/BTRDRuntime.php','utf8');assert.match(runtime,/'acl','quota','rollback'\]/);
 for(const file of ['src/include/BTRDProcess.php','src/native/btrd-fs.c','src/scripts/btrd-file-ops.pl'])assert.doesNotMatch(readFileSync(file,'utf8'),/['"]quiescence['"]/,file);
});

// design notes F: Stop processes, as ZFSMDestroyBusy.php.
const holders=`
 $p=static fn(int $pid,string $command,array $kinds,array $extra=[])=>$extra+['pid'=>$pid,'start'=>(string)($pid*10),'command'=>$command,'namespace'=>'mnt:[1]','container'=>null,'refs'=>array_map(static fn($kind)=>['kind'=>$kind,'dev'=>77,'path'=>"/mnt/disk1/appdata/app/$command"],$kinds)];
 $scan['processes']=[$p(12,'vim',['open_file','map']),$p(13,'smbd',['open_file']),$p(14,'redis',['cwd'],['container'=>str_repeat('d',64)]),$p(15,'btrfs',['open_file'],['job'=>true]),$p(16,'rsync',['cwd']),
  $p(getmypid(),'self',['cwd']),$p(17,'chrooted',['root','map']),$p(1,'odd',['cwd']),$p(18,'nostart',['cwd'],['start'=>null]),$p(19,'shfs',['open_file'])];
 $killed=[];$starts=[];$ctx['process_start']=static function(int $pid)use(&$starts){return$starts[$pid]??(string)($pid*10);};$ctx['process_kill']=static function(int $pid)use(&$killed){$killed[]=$pid;return$pid!==16;};
 $stop=static function(mixed $processes,array $extra=[],string $action='rollback')use(&$ctx,$ref,$u){return btrdHttpMutation('stop_processes',['action'=>$action,'ref'=>$ref,'processes'=>$processes]+$extra+($action==='rollback'?['snapshot_uuid'=>$u(2)]:[]),$ctx);};
`;

test('the review offers only host processes that hold the folder and are not protected, ours or the plugin itself',async()=>{
 const out=await run(`$clean=$review($ref,$u(2));${holders}$answer=$review($ref,$u(2));return [$clean['summary']['stoppable'],$answer['token'],$answer['summary']['stoppable'],array_column($answer['summary']['blockers'],'pid')];`);
 assert.deepEqual(out[0],[]);assert.equal(out[1],null);
 assert.deepEqual(out[2],[{pid:12,start:'120',command:'vim'},{pid:16,start:'160',command:'rsync'}]);
 assert.ok([13,14,15,17,19].every(pid=>out[3].includes(pid)),JSON.stringify(out[3]));
});

test('Stop processes signals only a reviewed holder whose start time still matches, after a fresh scan',async()=>{
 const out=await run(`${holders}$ask=static fn(int $pid,?string $start=null)=>['pid'=>$pid,'start'=>$start??(string)($pid*10)];
  $first=$stop([$ask(12),$ask(12),$ask(16),$ask(13),$ask(14),$ask(15),$ask(40),$ask(getmypid()),$ask(17)]);$afterFirst=$killed;$killed=[];
  $wrong=$stop([$ask(12,'99')]);$starts[12]='121';$reused=$stop([$ask(12)]);$starts=[];$scan['processes']=[];$gone=$stop([$ask(12)]);
  return [$first,$afterFirst,$wrong,$reused,$gone,$killed];`);
 const [first,signalled,wrong,reused,gone,later]=out;
 assert.deepEqual(signalled,[12,16]);assert.deepEqual(later,[]);
 assert.deepEqual(first.succeeded,['Sent SIGTERM to vim (PID 12)']);
 assert.equal(first.failed.length,7);assert.ok(first.failed.includes('Unable to signal rsync (PID 16)'));
 for(const answer of [wrong,reused,gone]){assert.deepEqual(answer.succeeded,[]);assert.match(answer.failed[0],/^Not stopped: PID 12 no longer holds \/mnt\/disk1\/appdata\/app or is a different process now\.$/);}
});

test('a Stop processes request with a wrong shape is refused before anything is scanned or signalled',async()=>{
 const out=await run(`${holders}$good=['pid'=>12,'start'=>'120'];$codes=[];
  $bad=[[[],[]],[array_fill(0,65,$good),[]],[['a'=>$good],[]],['12:120',[]],[[['pid'=>'12','start'=>'120']],[]],[[['pid'=>1,'start'=>'120']],[]],[[['pid'=>-12,'start'=>'120']],[]],[[['pid'=>12,'start'=>120]],[]],[[['pid'=>12,'start'=>'12a']],[]],[[$good+['signal'=>9]],[]],[[['pid'=>12]],[]],[[$good],['force'=>true]]];
  foreach($bad as[$processes,$extra]){try{$stop($processes,$extra);$codes[]='accepted';}catch(BTRDException$e){$codes[]=$e->errorCode;}}
  foreach([['convert',[]],['delete',['snapshot_uuid'=>$u(2)]]]as[$action,$extra]){try{btrdHttpMutation('stop_processes',['action'=>$action,'ref'=>$ref,'processes'=>[$good]]+$extra,$ctx);$codes[]='accepted';}catch(BTRDException$e){$codes[]=$e->errorCode;}}
  try{btrdHttpMutation('stop_processes',['action'=>'rollback','ref'=>$ref,'processes'=>[$good]],$ctx);$codes[]='accepted';}catch(BTRDException$e){$codes[]=$e->errorCode;}
  $sent=count($stop(array_fill(0,64,$good))['succeeded']);$killed=[];$ctx['capabilities']['rollback']=false;try{$stop([$good]);$off='accepted';}catch(BTRDException$e){$off=$e->errorCode;}
  return [$codes,$killed,$sent,$off];`);
 assert.equal(out[3],'CAPABILITY_UNAVAILABLE');assert.equal(out[0].length,15);assert.ok(out[0].every(code=>code==='INVALID_INPUT'||code==='ACTION_FORBIDDEN'),JSON.stringify(out[0]));assert.deepEqual(out[1],[]);assert.equal(out[2],1);
});

// Second review of candidate 16: the page sends the whole reviewed request, with the box of the Delete dialog in it.
test('Stop processes of the Delete dialog accepts the box "delete it anyway" and still refuses it elsewhere',async()=>{
 const out=await run(`${holders}$good=[['pid'=>12,'start'=>'120']];$deleted=[$stop($good,['explicit_foreign'=>true],'delete'),$stop($good,['explicit_foreign'=>false],'delete')];
  $codes=[];foreach(['rename','rollback']as$action)try{$stop($good,['explicit_foreign'=>true],$action);$codes[]='accepted';}catch(BTRDException$e){$codes[]=$e->errorCode;}return[$deleted,$codes];`);
 for(const answer of out[0])assert.deepEqual(answer.succeeded,['Sent SIGTERM to vim (PID 12)']);
 assert.deepEqual(out[1],['INVALID_INPUT','INVALID_INPUT']);
});

test('deleting what BTRFS Director did not create is refused at review, not by the job; ticked, it gets its token',async()=>{
 const out=await run(`$ask=static function(array $extra)use(&$ctx,$ref){try{return btrdHttpMutation('review',['action'=>'delete','ref'=>$ref]+$extra,$ctx)['token']!==null;}catch(BTRDException$e){return[$e->errorCode,$e->getMessage()];}};
  $answers=[$ask([]),$ask(['explicit_foreign'=>false]),$ask(['explicit_foreign'=>true])];btrdProtectionSet($ctx,$ref,true);$answers[]=$ask(['explicit_foreign'=>true]);return[$answers,count(btrdStateList($ctx,'jobs'))];`);
 const [[plain,unticked,ticked,guarded],jobs]=out;
 assert.equal(plain[0],'FOREIGN_REVIEW_REQUIRED');assert.match(plain[1],/Nothing was deleted.*appdata\/app \(not created by Director\)/);assert.deepEqual(unticked,plain);
 assert.equal(ticked,true);assert.equal(guarded[0],'PROTECTED');assert.equal(jobs,0);
});

test('a job refused before it changed anything ends as failed; after the helper was asked to change something it waits for recovery',async()=>{
 const out=await run(`$start=static function()use(&$ctx,$ref):string{$payload=['action'=>'delete','ref'=>$ref,'explicit_foreign'=>true];$token=btrdHttpMutation('review',$payload,$ctx)['token'];return btrdHttpMutation('execute',['token'=>$token,'action'=>'delete','payload'=>$payload],$ctx)['job']['id'];};
  $show=static fn(array $job)=>[$job['state'],$job['error']??null,$job['error_message']??null,array_column($job['stages'],'name')];
  $id=$start();btrdProtectionSet($ctx,$ref,true);$refused=$show($work($id));btrdProtectionSet($ctx,$ref,false);
  $asked=$show($work($start()));return[$refused,$asked];`);
 assert.deepEqual(out[0],['failed','PROTECTED','Deletion is blocked by protection or references',['intent','execution_intent','result']]);
 // The helper of this fixture answers the delete with an error: what it did is unknown.
 assert.equal(out[1][0],'recovery_required');assert.equal(out[1][3].at(-1),'interrupted');
});

test('what cannot be deleted is refused before the page offers to stop the processes that use it',async()=>{
 const out=await run(`${holders}$ask=static function(array $extra)use(&$ctx,$ref){try{return btrdHttpMutation('review',['action'=>'delete','ref'=>$ref]+$extra,$ctx)['summary']['stoppable'];}catch(BTRDException$e){return$e->errorCode;}};
  $answers=[$ask([]),count($ask(['explicit_foreign'=>true]))];btrdProtectionSet($ctx,$ref,true);$answers[]=$ask(['explicit_foreign'=>true]);return$answers;`);
 assert.deepEqual(out,['FOREIGN_REVIEW_REQUIRED',2,'PROTECTED']);
});

test('a job that changed records of other jobs before its first step is not called failed',async()=>{
 const out=await run(`$payload=['action'=>'delete','ref'=>$ref,'explicit_foreign'=>true];$token=btrdHttpMutation('review',$payload,$ctx)['token'];$id=btrdHttpMutation('execute',['token'=>$token,'action'=>'delete','payload'=>$payload],$ctx)['job']['id'];
  $ctx['handlers']['delete']=static function(array $ctx,array $job){btrdDirectoryClose($ctx,'old',$job['id'],'conversion-cancelled');btrdFail('STATE_CONFLICT','The second record changed');};$job=$work($id);return[$job['state'],$job['error']];`);
 assert.deepEqual(out,['recovery_required','STATE_CONFLICT']);
 // The same for the records of a scrub and a balance; the mark on the job a device cancel stops comes after the journalled step.
 const maintenance=readFileSync('src/include/BTRDMaintenance.php','utf8');
 assert.match(maintenance,/if\(\$action==='start'\)\{btrdJobTouched\(true\);return btrdStateCas\(\$ctx,'scrubs'/);assert.match(maintenance,/if\(\$action==='resume'\)\{btrdJobTouched\(true\);\$record\['active_job_id'\]/);
 assert.match(maintenance,/if\(\$action==='start'\)\{btrdJobTouched\(true\);return\['schema'=>1,'owner_job_id'/);assert.match(maintenance,/btrdJobTouched\(true\);\s+return array_replace\(\$record,\['active_job_id'/);
 const devices=readFileSync('src/include/BTRDDevices.php','utf8');
 assert.ok(devices.indexOf("'device-intent'")<devices.indexOf("$current['cancel_requested']=true"));
});

test('a recursive ACL with a thousand skipped paths is reviewed with all of them and starts; the job keeps their number',async()=>{
 const out=await run(`$native=$ctx['process'];$skipped=[];for($i=0;$i<1000;$i++)$skipped[]=['path_token'=>btrdPathTokenEncode('a rather long folder name/nested subvolume '.$i),'reason'=>'nested-subvolume'];
  $ctx['process']=static function(array $argv,string $input)use($native,$skipped){$request=json_decode($input,true);if($request['operation']!=='acl-get')return$native($argv,$input);return['schema'=>1,'ok'=>true,'operation'=>'acl-get','data'=>['plan_hash'=>str_repeat('a',64),'entries'=>5000,'exclusions'=>$skipped]];};
  $payload=['action'=>'acl','ref'=>$ref,'acl'=>['entries'=>[['tag'=>'user','permissions'=>'rwx'],['tag'=>'group','permissions'=>'r-x'],['tag'=>'other','permissions'=>'---']],'recursive'=>true]];
  $review=btrdHttpMutation('review',$payload,$ctx);$job=btrdHttpMutation('execute',['token'=>$review['token'],'action'=>'acl','payload'=>$payload],$ctx)['job'];$stored=btrdStateRead($ctx,'jobs',$job['id']);
  return[count($review['summary']['exclusions']),$review['summary']['entries'],$stored['state'],$stored['payload']['acl_plan'],strlen(btrdCanonical($stored['payload']))];`);
 assert.deepEqual(out.slice(0,3),[1000,5000,'queued']);assert.deepEqual(out[3],{plan_hash:'a'.repeat(64),entries:5000,exclusion_count:1000});assert.ok(out[4]<4096,String(out[4]));
});

test('delete is refused with blockers while the subvolume is in use, and unchanged when it is free',async()=>{
 const out=await run(`$review_delete=static fn()=>btrdHttpMutation('review',['action'=>'delete','ref'=>$ref,'explicit_foreign'=>true],$ctx);$free=$review_delete();${holders}$busy=$review_delete();$stopped=$stop([['pid'=>12,'start'=>'120']],[],'delete');
  $payload=['action'=>'delete','ref'=>$ref,'explicit_foreign'=>true];$id=btrdHttpMutation('execute',['token'=>$free['token'],'action'=>'delete','payload'=>$payload],$ctx)['job']['id'];$before=$names();$job=$work($id);
  return [isset($free['summary']),$free['token']!==null,$busy,$stopped,$job['state'],$job['error']??null,$before===$names()];`);
 const [hasSummary,hasToken,busy,stopped,state,error,unchanged]=out;
 assert.equal(hasSummary,false);assert.equal(hasToken,true);
 assert.equal(busy.action,'delete');assert.equal(busy.token,null);assert.equal(busy.summary.ok,false);assert.ok(busy.summary.blockers.length>0);assert.equal(busy.summary.stoppable.length,2);assert.equal(busy.summary.subvolume.path,'/mnt/disk1/appdata/app');
 assert.deepEqual(stopped.succeeded,['Sent SIGTERM to vim (PID 12)']);
 assert.equal(state,'failed');assert.equal(error,'SUBVOLUME_IN_USE');assert.equal(unchanged,true);
});

test('files opened through /mnt/user are reported under their real holder, only when they are on this subvolume',async()=>{
 const out=await run(`mkdir('/mnt/disk1/appdata/app/data',0755,true);file_put_contents('/mnt/disk1/appdata/app/data/db','x');file_put_contents('/mnt/disk1/appdata/app/img','x');
  $target=['path'=>'/mnt/disk1/appdata/app','device'=>'0:40','root'=>'/appdata/app','user_path'=>'/appdata/app'];
  $c=str_repeat('e',64);$via=static fn(string $kind,string $path)=>['kind'=>$kind,'shfs'=>true,'path'=>$path];
  $p=static fn(int $pid,string $command,array $refs,string $ns='mnt:[1]',?string $container=null)=>['pid'=>$pid,'start'=>(string)$pid,'command'=>$command,'namespace'=>$ns,'container'=>$container,'refs'=>$refs];
  $shfs=$p(5,'shfs',[['kind'=>'open_file','dev'=>77,'path'=>'/mnt/disk1/appdata/app/data/db']]);
  $host=$mounts."70 1 0:55 / /mnt/user rw - fuse.shfs shfs rw\\n";
  $scan=['devs'=>[77],'self'=>'mnt:[1]','mountinfo'=>['mnt:[1]'=>$host,'mnt:[3]'=>"80 1 0:55 /appdata /media rw - fuse.shfs shfs rw\\n"],'loops'=>[],'warnings'=>[],
   'processes'=>[$shfs,$p(6,'bash',[$via('cwd','/mnt/user/appdata/app/data')]),$p(7,'plex',[$via('open_file','/media/app/data/db')],'mnt:[3]',$c),$p(8,'other',[$via('open_file','/mnt/user/appdata/other/x')]),$p(9,'ghost',[$via('open_file','/mnt/user/appdata/app/on-another-disk')])]];
  $all=btrdBusyReport($target,$scan,[$c=>'plex-1']);
  $scan['processes']=[$shfs,$p(9,'ghost',[$via('open_file','/mnt/user/appdata/app/on-another-disk')])];$none=btrdBusyReport($target,$scan);
  $scan['loops']=[['kind'=>'loop_device','name'=>'loop2','shfs'=>true,'path'=>'/mnt/user/appdata/app/img']];$loop=btrdBusyReport($target,$scan);
  return [$all['blockers'],$all['viewers'],$none['blockers'],$loop['blockers'],btrdStoppable($all['blockers'])];`);
 const [all,viewers,none,loop,stoppable]=out;
 assert.deepEqual(all.map(r=>[r.kind,r.name,r.detail]),[['cwd','bash','/mnt/user/appdata/app/data'],['open_file','plex-1','/media/app/data/db']]);
 assert.equal(all[1].container,'plex-1');assert.deepEqual(viewers,[]);
 assert.deepEqual(none.map(r=>r.name),['shfs']);
 assert.deepEqual(loop.map(r=>[r.kind,r.name]),[['loop_device','loop2']]);
 assert.deepEqual(stoppable,[{pid:6,start:'6',command:'bash'}]);
});

test('a link on a FUSE mount is classified from mountinfo alone, without touching the file',async()=>{
 const out=await run(`$mounts=btrdBusyMounts($mounts."70 1 0:55 / /mnt/user rw - fuse.shfs shfs rw\\n71 1 0:56 / /mnt/remote rw - fuse.sshfs x rw\\n");$touched=[];
  $stat=static function(string $path)use(&$touched){$touched[]=$path;return['dev'=>77];};$out=[];
  foreach(['/mnt/user/appdata/app/f','/mnt/remote/f','/mnt/disk1/appdata/app/f','socket:[12]','/mnt/username/f']as$i=>$path)$out[]=btrdBusyRef($mounts,[77=>true],'open_file','link'.$i,$path,$stat);
  return [$out,$touched];`);
 assert.deepEqual(out[0][0],{kind:'open_file',shfs:true,path:'/mnt/user/appdata/app/f'});assert.equal(out[0][1],null);assert.equal(out[0][3],null);
 assert.deepEqual(out[0][2],{kind:'open_file',dev:77,path:'/mnt/disk1/appdata/app/f'});assert.deepEqual(out[1],['link2','link4']);
});

test('each kept version names its direct successor, also after recovery and Undo',async()=>{
 const out=await run(`$work($queue($ref,$u(2)));$new1=$rows()[$live];$GLOBALS['btrd_test_now']+=5;$id=$queue($new1,$u(1));$crash='after-swap';$work($id);$dead=false;$crash=null;btrdReconcileJobs($ctx);
  $kept=[];foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row){if(($row['managed_kind']??null)==='replaced')$kept[$row['uuid']]=$row['replaced_by'];elseif(btrdPathTokenDecode($row['ref']['path_token'])===$live){$kept['live']=$row['uuid'];$kept['liveReplacedBy']=$row['replaced_by'];}}
  return $kept;`);
 assert.equal(out.liveReplacedBy,null);assert.equal(out[uuid(1)],uuid(100));assert.equal(out[uuid(100)],out.live);assert.notEqual(out.live,uuid(1));
});

test('Samba client and domain helper processes are not offered for stopping',async()=>{
 const out=await run(`$row=static fn(int $pid,string $command)=>['kind'=>'open_file','name'=>'host','pid'=>$pid,'start'=>'5','command'=>$command,'detail'=>'/mnt/disk1/appdata/app/x'];
  return array_column(btrdStoppable([$row(21,'smbd[192.0.2.10'),$row(22,'smbd[::1]'),$row(23,'smbd-notifyd'),$row(24,'smbdump'),$row(25,'smbclient'),$row(26,'wb[WORKGROUP]'),$row(27,'wb-idmap'),$row(28,'wb: check cache'),$row(29,'worker')]),'command');`);
 assert.deepEqual(out,['smbdump','smbclient','worker']);
});

// Second review, item 1: what the user renamed or deleted while the job waited is found by UUID.
const ren=`$ren=static function(string $from,string $to)use(&$world):void{foreach(array_keys($world)as$key)if($key===$from||str_starts_with($key,$from.'/')){$world[$to.substr($key,strlen($from))]=$world[$key];unset($world[$key]);}};$staged='.btrfs-director/snapshots/staging/rollback-'.$id;`;
const evidence=`$of=static fn(array $job,string $name)=>array_values(array_filter($job['stages'],static fn($s)=>$s['name']===$name))[0]['evidence']??null;`;
for(const [name,change,at] of [
 ['renamed out of the staged version',"$ren($staged.'/photos','appdata/photos_saved');",'/mnt/disk1/appdata/photos_saved'],
 ['renamed inside the staged version',"$ren($staged.'/photos',$staged.'/photos_saved');",null],
 ['deleted',"unset($world[$staged.'/photos']);",undefined],
]){
 test(`an unmoved nested subvolume ${name} is recorded and the rollback finishes`,async()=>{
  const out=await run(`${unfinished}${ren}${evidence}${change}$taken=[];btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs',$id);
   return ['state'=>$job['state'],'error'=>$job['error']??null,'changed'=>$of($job,'rollback-nested-changed'),'world'=>$names()];`);
  assert.equal(out.state,'completed',JSON.stringify(out));assert.equal(out.error,null);assert.deepEqual(out.world['appdata/app'],[uuid(100),false]);
  const [row,...rest]=out.changed.nested;assert.deepEqual(rest,[]);assert.equal(row.name,'photos');
  if(at===undefined)assert.equal(row.path,null);else if(at)assert.equal(row.path,at);else assert.match(row.path,/\/\.btrfs-director\/replaced\/app_[0-9-]+\/photos_saved$/);
 });
}

const acknowledge=`$first=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$before=$names();$resolve=$first['token']===null?null:btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$first['token']],$ctx);
 $job=btrdStateRead($ctx,'jobs',$id);$after=$names();$old=null;foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)if($row['ref']['uuid']===$u(1))$old=$row;`;
for(const [name,change] of [
 ['the live subvolume renamed',"$ren($live,'appdata/app_new');"],
 ['the staged previous version renamed',"$ren($staged,$staged.'x');$ren($live,'appdata/app_new');"],
]){
 test(`${name}: an unknown state is named, reviewed and acknowledged; the previous version becomes a replaced one`,async()=>{
  const out=await run(`${unfinished}${ren}${evidence}${change}$taken=[];btrdReconcileJobs($ctx);$unknown=btrdStateRead($ctx,'jobs',$id);${acknowledge}
   $ctx['capabilities']['rollback']=true;$delete=btrdDeleteGuard($ctx,$old['ref'],['mode'=>'manual']);
   return ['unknown'=>$unknown['error']??null,'summary'=>$first['summary']['rollback']??null,'token'=>$first['token']!==null,'state'=>$job['state'],'error'=>$job['error']??null,'stage'=>$of($job,'rollback-abandoned'),'before'=>$before,'after'=>$after,'kind'=>$old['managed_kind']??null,'by'=>$old['replaced_by']??null,'delete'=>$delete['code'],'policy'=>[btrdStateRead($ctx,'definitions','d1')['enabled'],btrdStateRead($ctx,'definitions','d1')['binding_blocked']??null]];`);
  assert.equal(out.unknown,'ROLLBACK_STATE_UNKNOWN',JSON.stringify(out));assert.equal(out.token,true);
  assert.match(out.summary.previous,/\/staging\/rollback-/);assert.match(out.summary.destination,/\/\.btrfs-director\/replaced\/app_/);
  assert.equal(out.state,'cancelled');assert.equal(out.error,null);
  const kept=Object.keys(out.after).find(p=>p.startsWith('.btrfs-director/replaced/'));
  assert.deepEqual(out.after[kept],[uuid(1),true]);assert.equal(out.stage.kept,'/mnt/disk1/'+kept);assert.equal(out.kind,'replaced');assert.equal(out.by,uuid(100));
  assert.equal(Object.keys(out.after).length,Object.keys(out.before).length,'nothing is deleted');assert.deepEqual(out.after['appdata/app_new'],[uuid(100),false]);
  assert.equal(out.delete,'DELETE_ALLOWED');assert.deepEqual(out.policy,[false,'REBIND_REVIEW_REQUIRED']);assert.deepEqual(out.stage.turned_off,['Nightly']);
  assert.ok(out.stage.nested.some(row=>row.name==='photos'&&row.path===out.stage.kept+'/photos'),JSON.stringify(out.stage));
 });
}

test('a previous version that cannot be moved is named at its exact path and the job still ends',async()=>{
 const out=await run(`${unfinished}${ren}${evidence}$ren($live,'appdata/app_new');$abandonFails=true;btrdReconcileJobs($ctx);${acknowledge}
  return ['state'=>$job['state'],'stage'=>$of($job,'rollback-abandoned'),'before'=>$before===$after];`);
 assert.equal(out.state,'cancelled',JSON.stringify(out));assert.equal(out.before,true);
 assert.match(out.stage.left,/^\/mnt\/disk1\/\.btrfs-director\/snapshots\/staging\/rollback-j[a-f0-9]+$/);assert.equal(out.stage.reason,'NAME_OCCUPIED');
});

// Only the helper, on a mounted and fully listed disk, may say that a rollback cannot go on. Everything else may pass.
const swappedThenDied=`${layout}${evidence}$definition($ref);$id=$queue($ref,$u(2));$moveLimit=0;$work($id);$dead=false;$moveLimit=null;`;
const attempt=`$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);if($review['token']!==null)btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);$job=btrdStateRead($ctx,'jobs',$id);
 $seen=[$review['token']!==null,$job['state'],$job['error']??null,$review['summary']['error']??null];`;
const passed=`btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$d=btrdStateRead($ctx,'definitions','d1');return ['seen'=>$seen,'then'=>btrdStateRead($ctx,'jobs',$id)['state'],'d'=>[$d['enabled'],$d['source']['uuid']]];`;
for(const [name,prepare,broken,repair,code] of [
 ['a passing failure of settle','',"$settleFails='NATIVE_FAILED';",'$settleFails=null;','NATIVE_FAILED'],
 ['a disk that is not mounted','',"$mi=file_get_contents('/proc/self/mountinfo');file_put_contents('/proc/self/mountinfo','');","file_put_contents('/proc/self/mountinfo',$mi);",'FILESYSTEM_UNAVAILABLE'],
 ['an incomplete inventory','','$partial=true;','$partial=false;','INVENTORY_INCOMPLETE'],
]){
 test(`${name} gives no token; the job waits, names it and finishes later`,async()=>{
  const out=await run(`${swappedThenDied}${prepare}${broken}btrdReconcileJobs($ctx);${attempt}${repair}${passed}`);
  assert.deepEqual(out,{seen:[false,'recovery_required',code,code],then:'completed',d:[true,uuid(100)]});
 });
}

test('a disk that is gone when the reviewed acknowledgement arrives refuses it before anything changes',async()=>{
 for(const [broken,code] of [["file_put_contents('/proc/self/mountinfo','');",'FILESYSTEM_UNAVAILABLE'],['$partial=true;','INVENTORY_INCOMPLETE']]){
  const out=await run(`${unfinished}${ren}$ren($live,'appdata/app_new');$taken=[];btrdReconcileJobs($ctx);$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$before=$names();$log=[];
   ${broken}try{btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);$refused=null;}catch(BTRDException$e){$refused=$e->errorCode;}$job=btrdStateRead($ctx,'jobs',$id);
   return ['refused'=>$refused,'state'=>$job['state'],'error'=>$job['error'],'log'=>$log,'same'=>$before===$names(),'enabled'=>btrdStateRead($ctx,'definitions','d1')['enabled']];`);
  assert.deepEqual(out,{refused:code,state:'recovery_required',error:code,log:[],same:true,enabled:true});
 }
});

test('an acknowledgement interrupted after the move is finished by the next one',async()=>{
 const out=await run(`${unfinished}${ren}${evidence}$ren($live,'appdata/app_new');$taken=[];btrdReconcileJobs($ctx);$crash='abandon-renamed';
  try{${attempt}}catch(BTRDException$e){}$job=btrdStateRead($ctx,'jobs',$id);$first=[$job['state'],$job['error']??null];${attempt}
  $old=null;foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)if($row['ref']['uuid']===$u(1))$old=$row;
  return ['first'=>$first,'summary'=>$review['summary']['rollback'],'state'=>$job['state'],'stage'=>$of($job,'rollback-abandoned'),'old'=>[btrdPathTokenDecode($old['ref']['path_token']),$old['ro'],$old['managed_kind']]];`);
 assert.deepEqual(out.first,['recovery_required','NATIVE_FAILED'],JSON.stringify(out));
 assert.equal(out.summary.previous,out.summary.destination);assert.equal(out.state,'cancelled');
 assert.match(out.old[0],/^\.btrfs-director\/replaced\/app_/);assert.deepEqual(out.old.slice(1),[true,'replaced']);
 assert.equal(out.stage.kept,'/mnt/disk1/'+out.old[0]);assert.equal(out.stage.left,null);assert.deepEqual(out.stage.turned_off,['Nightly']);
});

// The whole tree below a nested subvolume moves with it: its definitions are held and rebound too.
test('a definition two levels down survives a reboot while the rollback waits, also for a record without the tree',async()=>{
 for(const older of [false,true]){
  const out=await run(`${layout}$all=$rows();$scope=['objects'=>[$all[$live.'/photos/raw']],'targets'=>[],'exclusions'=>[]];btrdStateCas($ctx,'definitions','d9',0,['schema'=>1,'kind'=>'policy','name'=>'raw','enabled'=>true,'source'=>$all[$live.'/photos/raw'],'scope'=>$scope,'targets'=>[],'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>5]]);
   $id=$queue($ref,$u(2));$moveLimit=0;$work($id);$dead=false;$moveLimit=null;$taken=['photos'=>'folder that is not empty'];btrdReconcileJobs($ctx);
   $job=btrdStateRead($ctx,'jobs',$id);$had=false;foreach($job['stages']as&$stage)if($stage['name']==='rollback-swap-intent'){$had=isset($stage['evidence']['tree']);${older?"unset($stage['evidence']['tree']);":''}}unset($stage);btrdJobSave($ctx,$job);
   ${rebooted}$refresh=$boot();$taken=[];btrdReconcileJobs($ctx);$d=btrdStateRead($ctx,'definitions','d9');try{btrdCurrentRef($ctx,$d['source']);$current=true;}catch(BTRDException$e){$current=$e->errorCode;}
   return ['had'=>$had,'enabled'=>$d['enabled'],'blocked'=>$d['binding_blocked']??null,'current'=>$current,'job'=>btrdStateRead($ctx,'jobs',$id)['state']];`);
  assert.equal(out.job,'completed',JSON.stringify(out));assert.equal(out.had,true);
  if(!older)assert.deepEqual([out.enabled,out.blocked,out.current],[true,null,true]);
 }
});

test('a staged snapshot whose UUID was never recorded is known by its name, shown and kept',async()=>{
 for(const crash of ['','abandon-renamed']){
  const out=await run(`${evidence}$definition($ref);$id=$queue($ref,$u(2));${ren}$crash='after-stage';$work($id);$dead=false;$crash=null;$ren($live,'appdata/app_new');btrdReconcileJobs($ctx);$crash='${crash}';
   try{${attempt}}catch(BTRDException$e){}$first=$review['summary']['rollback'];if(btrdStateRead($ctx,'jobs',$id)['state']!=='cancelled'){${attempt}}
   return ['summary'=>$first,'state'=>$job['state'],'stage'=>$of($job,'rollback-abandoned'),'world'=>$names()];`);
  assert.match(out.summary.new,/\/snapshots\/staging\/rollback-/,JSON.stringify(out));assert.equal(out.state,'cancelled');
  assert.deepEqual(out.world[out.stage.kept.slice('/mnt/disk1/'.length)],[uuid(100),true]);assert.equal(out.stage.new,out.stage.kept);
  assert.deepEqual(Object.keys(out.world).filter(p=>p.includes('/staging/rollback-')),[]);
 }
});

test('a failure that may pass keeps the unfinished rollback without a token and names it',async()=>{
 const out=await run(`${unfinished}$settleFails='NATIVE_FAILED';btrdReconcileJobs($ctx);$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);return [btrdStateRead($ctx,'jobs',$id)['error'],$review['token'],isset($review['summary']['unfinished'])];`);
 assert.deepEqual(out,['NATIVE_FAILED',null,false]);
});

// Item 2: the new version and the nested subvolumes are held while the rollback waits.
test('while a rollback waits, the new version and the nested subvolumes refuse a second rollback, delete and rename',async()=>{
 const out=await run(`${unfinished}$all=$rows();$new=$all[$live];$second=$review($new,$u(2));$movies=$all[$live.'/movies'];
  $delete=btrdHttpMutation('review',['action'=>'delete','ref'=>$new],$ctx);$deleteNested=btrdHttpMutation('review',['action'=>'delete','ref'=>$movies],$ctx);
  try{btrdHttpMutation('review',['action'=>'rename','ref'=>$new,'name'=>'x'],$ctx);$rename='accepted';}catch(BTRDException$e){$rename=[$e->errorCode,$e->getMessage()];}
  return ['id'=>$id,'second'=>$second,'delete'=>$delete,'nested'=>$deleteNested,'rename'=>$rename,'guard'=>btrdDeleteGuard($ctx,$movies,['mode'=>'manual'])['code']];`);
 for(const answer of [out.second,out.delete,out.nested]){assert.equal(answer.token,null,JSON.stringify(answer));assert.deepEqual(answer.summary.blockers.map(row=>[row.kind,row.name]),[['unfinished_rollback',out.id]]);}
 assert.equal(out.rename[0],'ROLLBACK_HOLDS');assert.match(out.rename[1],new RegExp(out.id));assert.equal(out.guard,'OBJECT_REFERENCED');
});

// Item 3: a reboot while a rollback waits.
const rebooted=`file_put_contents('/proc/sys/kernel/random/boot_id',"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\\n");btrdReconcileJobs($ctx);
 $boot=static function()use(&$ctx){$web=$ctx['auth'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','worker'=>true,'session_id'=>'boot'];$out=btrdRefreshRuntimeDefinitions($ctx);$ctx['auth']=$web;return$out;};`;
test('a reboot while a rollback waits leaves its definitions on; they continue once it is finished',async()=>{
 const out=await run(`${layout}$all=$rows();
  $make=static function(string $id,array $source,array $objects)use(&$ctx):void{$scope=['objects'=>$objects,'targets'=>[],'exclusions'=>[]];btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'kind'=>'policy','name'=>$id,'enabled'=>true,'source'=>$source,'scope'=>$scope,'targets'=>[],'grant'=>['revision'=>1,'scope'=>$scope,'created_at'=>5]]);};
  $make('d1',$all[$live],[$all[$live]]);$make('d2',$all[$live.'/photos'],[$all[$live.'/photos']]);$make('d3',$all[$live],[$all[$live],$all[$live.'/photos'],$all[$live.'/movies']]);
  $id=$queue($ref,$u(2));$moveLimit=0;$work($id);$dead=false;$moveLimit=null;$taken=['photos'=>'folder that is not empty'];btrdReconcileJobs($ctx);
  ${rebooted}$refresh=$boot();$state=static function()use($ctx){$out=[];foreach(btrdStateList($ctx,'definitions')as$d)$out[$d['id']]=[$d['enabled'],$d['binding_blocked']??null,btrdGrantCheck($ctx,$d,$d['scope'])['code']??'OK'];return$out;};
  $mid=$state();$refused=[];foreach(['d1','d2']as$d){$def=btrdStateRead($ctx,'definitions',$d);try{btrdCurrentRef($ctx,$def['source']);$refused[]=null;}catch(BTRDException$e){$refused[]=$e->errorCode;}}
  $taken=[];btrdReconcileJobs($ctx);$current=[];foreach(['d1','d2','d3']as$d){$def=btrdStateRead($ctx,'definitions',$d);foreach($def['scope']['objects']as$object){try{btrdCurrentRef($ctx,$object);$current[$d][]=true;}catch(BTRDException$e){$current[$d][]=$e->errorCode;}}}
  return ['refresh'=>$refresh,'mid'=>$mid,'refused'=>$refused,'job'=>btrdStateRead($ctx,'jobs',$id)['state'],'after'=>$state(),'current'=>$current,'again'=>$boot(),'source'=>btrdStateRead($ctx,'definitions','d1')['source']['uuid']];`);
 assert.deepEqual(out.refresh.blocked,[],JSON.stringify(out));for(const id of ['d1','d2','d3']){assert.deepEqual(out.mid[id].slice(0,2),[true,null],id);assert.deepEqual(out.after[id].slice(0,2),[true,null],id);}
 assert.ok(out.refused.every(code=>code!==null),JSON.stringify(out.refused));
 assert.equal(out.job,'completed');assert.deepEqual(out.current,{d1:[true],d2:[true],d3:[true,true,true]},JSON.stringify(out));
 assert.deepEqual(out.again,{updated:[],blocked:[]});assert.equal(out.source,uuid(100));
});

// Item 6: Review recovery from the web takes the locks of a worker.
// The WASM runtime does not enforce flock: BUSY itself is in tests/native/rollback.php. A nested mutation lock is refused.
test('Review recovery takes the locks and the lifecycle admission of a worker',async()=>{
 const out=await run(`${unfinished}$log=[];$taken=[];
  try{btrdWithLocks($ctx,$job['scope'],static fn():array=>btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx));$code=null;}catch(BTRDException$e){$code=$e->errorCode;}$held=$log;
  btrdStateWrite($ctx,'runtime','stop',['schema'=>1,'stopped'=>true]);try{btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$stopped=null;}catch(BTRDException$e){$stopped=$e->errorCode;}
  return [$code,$held,$stopped,$log];`);
 assert.deepEqual(out,['LOCK_ORDER',[],'RUNTIME_STOPPED',[]]);
});

test('an interrupted acknowledgement whose subvolume is renamed back can still be closed',async()=>{
 const out=await run(`${swappedThenDied}${ren}$ren($live,'appdata/app_new');btrdReconcileJobs($ctx);$crash='abandon-renamed';
  $review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);try{btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);}catch(BTRDException$e){}
  $ren('appdata/app_new',$live);btrdReconcileJobs($ctx);$waits=btrdStateRead($ctx,'jobs',$id);
  $review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);if($review['token']!==null)btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);$job=btrdStateRead($ctx,'jobs',$id);
  $inside=array_filter(array_keys($world),static fn($key)=>str_starts_with($key,'.btrfs-director/replaced/'));
  return ['waits'=>[$waits['state'],$waits['error']],'token'=>$review['token']!==null,'state'=>$job['state'],'nested'=>array_column($review['summary']['rollback']['nested']??[],'path'),'kept'=>count($inside)>1];`);
 assert.deepEqual([out.waits,out.token,out.state,out.kept],[['recovery_required','ROLLBACK_STATE_UNKNOWN'],true,'cancelled',true],JSON.stringify(out));
 assert.ok(out.nested.length&&out.nested.every(path=>path?.includes('/.btrfs-director/replaced/')),JSON.stringify(out));
});

test('a step that fails after making the copy, with a damaged journal, ends the job and names the kept copy',async()=>{
 const out=await run(`${evidence}$id=$queue($ref,$u(2));$crash='stage-fails';$work($id);$job=btrdStateRead($ctx,'jobs',$id);
  return ['state'=>$job['state'],'error'=>$job['error']??null,'path'=>$of($job,'rollback-preserved')['path']??null,'owned'=>array_column(btrdStateList($ctx,'ownership'),'kind')];`);
 assert.equal(out.state,'failed',JSON.stringify(out));assert.match(out.path??'',/\/\.btrfs-director\/replaced\//);assert.ok(out.owned.includes('replaced'),JSON.stringify(out));
});

// A rollback that waited for a scrub or balance would run hours later with nobody watching: it is refused instead.
test('a running balance refuses a rollback at review and at confirmation, and names itself',async()=>{
  const out=await run(`$first=$review($ref,$u(2));
  btrdStateWrite($ctx,'jobs','long',['schema'=>1,'type'=>'balance-start','state'=>'running','scope'=>['objects'=>[['kind'=>'filesystem','fsid'=>$ref['fsid'],'subvol_id'=>'5','mount_identity'=>$ref['mount_identity']]],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>[]]);
  $refused=static function(callable $call):array{try{$call();return ['accepted',''];}catch(BTRDException$e){return [$e->errorCode,$e->getMessage()];}};
  $payload=['action'=>'rollback','ref'=>$ref,'snapshot_uuid'=>$u(2),'name'=>$first['summary']['kept_name']];
  return ['review'=>$refused(static fn()=>$review($ref,$u(2))),'execute'=>$refused(static fn()=>btrdHttpMutation('execute',['token'=>$first['token'],'action'=>'rollback','payload'=>$payload],$ctx)),'jobs'=>count(btrdStateList($ctx,'jobs'))];`);
  for(const step of ['review','execute']){assert.equal(out[step][0],'MAINTENANCE_BUSY',step);assert.match(out[step][1],/balance of \//,step);assert.match(out[step][1],/cancel/,step);}
  assert.equal(out.jobs,1,'nothing was queued');
});

test('rename is refused with blockers while the subvolume is in use, like delete',async()=>{
 const out=await run(`$payload=['action'=>'rename','ref'=>$ref,'name'=>'app2'];$free=btrdHttpMutation('review',$payload,$ctx);${holders}$busy=btrdHttpMutation('review',$payload,$ctx);$stopped=$stop([['pid'=>12,'start'=>'120']],['name'=>'app2'],'rename');
  $id=btrdHttpMutation('execute',['token'=>$free['token'],'action'=>'rename','payload'=>$payload],$ctx)['job']['id'];$before=$names();$job=$work($id);
  return [$free['token']!==null,$busy,$stopped,$job['state'],$job['error']??null,$before===$names()];`);
 const [hasToken,busy,stopped,state,error,unchanged]=out;
 assert.equal(hasToken,true);
 assert.equal(busy.action,'rename');assert.equal(busy.token,null);assert.equal(busy.summary.ok,false);assert.ok(busy.summary.blockers.length>0);assert.equal(busy.summary.stoppable.length,2);
 assert.deepEqual(stopped.succeeded,['Sent SIGTERM to vim (PID 12)']);
 assert.equal(state,'failed');assert.equal(error,'SUBVOLUME_IN_USE');assert.equal(unchanged,true);
});

test('a helper refusal that changed nothing ends a rename or delete as failed, anything else waits for recovery',async()=>{
 const out=await run(`$inner=$ctx['process'];$refuse=null;
  $ctx['process']=static function(array $argv,string $input)use($inner,&$refuse,$path,$rel):array{$request=json_decode($input,true);$op=$request['operation']??'';
   if($op==='identity'&&$rel($path($request,$request['payload']['alias']))==='appdata')return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>['identity'=>['fsid'=>'${FS}','uuid'=>'${FS}','subvol_id'=>'5','mount_id'=>'30','ino'=>'300','ro'=>false]]];
   if($op===($refuse[0]??null))return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>$refuse[1],'message'=>$refuse[1]]];return $inner($argv,$input);};
  $results=[];foreach([['rename','NAME_OCCUPIED'],['rename','IDENTITY_CHANGED'],['rename','RENAME_NOT_REVERTED'],['delete','IDENTITY_CHANGED'],['delete','NATIVE_FAILED']]as[$action,$code]){
   $payload=['action'=>$action,'ref'=>$ref]+($action==='rename'?['name'=>'app2']:['explicit_foreign'=>true]);$review=btrdHttpMutation('review',$payload,$ctx);$refuse=[$action,$code];$job=$work(btrdHttpMutation('execute',['token'=>$review['token'],'action'=>$action,'payload'=>$payload],$ctx)['job']['id']);$refuse=null;$results[]=[$job['state'],$job['error']??null];
   if($job['state']==='recovery_required'){$job['state']='failed';btrdJobSave($ctx,$job);}
  }return $results;`);
 assert.deepEqual(out,[['failed','NAME_OCCUPIED'],['failed','IDENTITY_CHANGED'],['recovery_required','RENAME_NOT_REVERTED'],['failed','IDENTITY_CHANGED'],['failed','NATIVE_FAILED']]);
});

test('the page shows the blockers of a rename like those of a delete and has texts for its refusals',()=>{
 const page=readFileSync('src/frontend/BTRDWorkspace.js','utf8');
 assert.match(page,/\(action === "delete" \|\| action === "rename"\) &&\s*\(summary\.blockers\?\.length \|\| summary\.ok === false\)/);
 assert.match(page,/RENAME_NOT_REVERTED:/);
 assert.doesNotMatch(page,/SUBVOLUME_IN_USE: "[^"]*not deleted/);
});

// A review of a recovery while the disk sleeps: nothing is locked before it was read, a write is not cut, and a stop
// asked for meanwhile prevents it.
const watched=`$seen=[];$onCall=null;$inner=$ctx['process'];
 $ctx['process']=static function(array $argv,string $input,array $limits=[])use($inner,&$seen,&$onCall){
  if(($argv[0]??'')==='/helper'){$request=json_decode($input,true);$name=$request['operation']==='rollback'?'rollback:'.$request['payload']['step']:$request['operation'];$seen[]=[$name,$limits['timeout']];if($onCall!==null)$onCall($name,count($seen));}
  return$inner($argv,$input);};`;
const writes=seen=>seen.filter(([name])=>name==='mkdir-private'||name.startsWith('rollback:'));

test('a review of a recovery reads the disk before the locks and gives its writes the time of the worker',async()=>{
 const out=await run(`${unfinished}$taken=[];${watched}$held=[];
  $onCall=static function(string $name)use(&$held,&$ctx,$job){try{btrdWithLocks($ctx,$job['scope'],static fn():array=>[]);$locked=false;}catch(BTRDException$e){$locked=$e->errorCode==='LOCK_ORDER';}$held[]=[$name,$locked];};
  btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);return['seen'=>$seen,'held'=>$held,'state'=>btrdStateRead($ctx,'jobs',$id)['state']];`);
 assert.deepEqual(writes(out.seen),[['mkdir-private',300],['rollback:settle',86400]],JSON.stringify(out));
 assert.deepEqual(out.held.slice(0,2),[['identity',false],['list',false]]);
 assert.equal(out.held.find(([name])=>name==='rollback:settle')[1],true);assert.notEqual(out.state,'recovery_required');
});

for(const [when,at] of [['the first read under the locks','$n===3'],['the folder is made','$name===\'mkdir-private\'']]){
 test(`a stop asked for while ${when} prevents the settle`,async()=>{
  const out=await run(`${unfinished}$taken=[];${watched}$onCall=static function(string $name,int $n){if(${at})btrdStopFlag(true);};
   try{btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);$code=null;}catch(BTRDException$e){$code=$e->errorCode;}finally{btrdStopFlag(false);}
   $job=btrdStateRead($ctx,'jobs',$id);return['code'=>$code,'seen'=>$seen,'state'=>$job['state'],'attempt'=>$job['recovery_attempt']??null];`);
  assert.equal(out.code,'RUNTIME_STOPPED',JSON.stringify(out));
  assert.equal(writes(out.seen).some(([name])=>name==='rollback:settle'),false);
  if(at==='$n===3')assert.deepEqual(writes(out.seen),[]);
  assert.deepEqual([out.state,out.attempt],['recovery_required',null],'the attempt counts as none');
 });
}

const unknownState=`${unfinished}${ren}$ren($live,'appdata/app_new');$taken=[];btrdReconcileJobs($ctx);$review=btrdHttpMutation('recovery_review',['job_id'=>$id],$ctx);${watched}`;
test('an acknowledgement gives the move of the previous version the time of the worker',async()=>{
 const out=await run(`${unknownState}btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);return['seen'=>$seen,'state'=>btrdStateRead($ctx,'jobs',$id)['state']];`);
 assert.deepEqual(writes(out.seen).slice(-2),[['mkdir-private',300],['rollback:abandon',86400]],JSON.stringify(out));
 assert.equal(out.state,'cancelled');
});
test('a stop asked for while an acknowledgement waits prevents the move',async()=>{
 const out=await run(`${unknownState}$made=0;$onCall=static function(string $name)use(&$made){if($name==='mkdir-private'&&++$made===2)btrdStopFlag(true);};
  try{btrdHttpMutation('recovery_resolve',['job_id'=>$id,'token'=>$review['token']],$ctx);$code=null;}catch(BTRDException$e){$code=$e->errorCode;}finally{btrdStopFlag(false);}
  return['code'=>$code,'seen'=>$seen,'state'=>btrdStateRead($ctx,'jobs',$id)['state']];`);
 assert.equal(out.code,'RUNTIME_STOPPED',JSON.stringify(out));assert.equal(writes(out.seen).some(([name])=>name==='rollback:abandon'),false);
 assert.equal(out.state,'recovery_required');
});

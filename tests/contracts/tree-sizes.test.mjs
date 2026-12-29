// Sizes without quotas: counted while the disks are awake by a run the minute pass starts, and nothing of the plugin
// waits for a count. php-wasm locks no files and starts no processes: the native lock and the kill of a
// helper are for tests/native.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime,scenario} from '../php-runtime.mjs';

const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const helper='verified helper';
const fixture={files:{'/proc/self/mountinfo':`30 1 0:40 / /mnt/disk1 rw - btrfs /dev/sda1 rw\n`,'/helper':helper},settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'web'}}};
const uuid=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;

/** One rotating disk; $tree rows are [name, generation, extra]; $du answers a count by the subvolume name. */
const setup=`
 ini_set('error_log','/error.log');
 $ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
 $ctx['paths']['sys']='/fsys';$ctx['paths']['disks_ini']='/fdisks.ini';
 mkdir('/fsys/class/block',0755,true);mkdir('/fsys/devices/sda/queue',0755,true);file_put_contents('/fsys/devices/sda/queue/rotational',"1\\n");mkdir('/fsys/devices/sda/sda1');file_put_contents('/fsys/devices/sda/sda1/partition',"1\\n");
 symlink('/fsys/devices/sda','/fsys/class/block/sda');symlink('/fsys/devices/sda/sda1','/fsys/class/block/sda1');mkdir('/fsys/fs/btrfs/${A}/devices',0755,true);touch('/fsys/fs/btrfs/${A}/devices/sda1');
 $spin=static function(string $down){file_put_contents('/fdisks.ini',"[\\"disk1\\"]\\ndevice=\\"sda\\"\\nstatus=\\"DISK_OK\\"\\nspundown=\\"$down\\"\\n");};$spin('0');
 $tree=[['media','10'],['media/books','11'],['media/movies','12']];$counts=[];$limits=[];$du=static fn(string $name)=>['bytes'=>'1000'];$groups=null;
 $ctx['process']=static function(array $argv,string $input,array $given=[])use(&$tree,&$counts,&$limits,&$du,&$groups):array{
  if($argv[0]!=='/helper')return['exit'=>1,'stdout'=>'','stderr'=>''];
  $request=json_decode($input,true);$op=$request['operation'];$path=base64_decode(strtr($request['expected_scope']['roots'][0]['path_token'],'-_','+/'));
  $done=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
  if($op==='identity')return$done(['identity'=>['fsid'=>'${A}','uuid'=>'${A}','subvol_id'=>'5','mount_id'=>'30','ino'=>'256','ro'=>false]]);
  if($op==='list'){$rows=[];foreach($tree as$i=>$item){$extra=$item[2]??[];$rows[]=$extra+['uuid'=>sprintf('00000000-0000-0000-0000-%012d',$extra['n']??$i+1),'subvol_id'=>(string)(257+($extra['n']??$i+1)),'path_token'=>btrdPathTokenEncode($item[0]),'name'=>$item[0],'generation'=>$item[1],'ro'=>false,'parent_uuid'=>null];}return$done(['complete'=>true,'subvolumes'=>$rows]);}
  if($op==='space-du'){return$done(['exit'=>0,'output'=>"Total   Exclusive  Set shared  Filename\\n 1000  5  0  /btrd/source/0\\n",'messages'=>'']);}
  if($op==='subvolume-size'){$name=substr($path,strlen('/mnt/disk1/'));$counts[]=$name;$limits[]=$given['timeout'];$answer=$du($name,$given);
   if(isset($answer['fail']))btrdFail($answer['fail'],'Native helper exceeded execution limit');
   return$done(['bytes'=>$answer['bytes'],'inodes'=>1]);}
  if($op==='quota-state')return$done($groups===null?['enabled'=>false,'consistent'=>false,'rescan_running'=>false]:['enabled'=>true,'consistent'=>true,'rescan_running'=>false,'groups'=>$groups]);
  return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'SCRUB_STATE_MISSING','message'=>'x']];};
 $check=static function(){btrdRefresh($GLOBALS['ctx']);};
 $later=static function(int $seconds){$GLOBALS['btrd_test_now']+=$seconds;};
 $record=static fn()=>btrdStateReadOptional($GLOBALS['ctx'],'sizes','${A}');
 $off=static function(bool $show=false){btrdJobPreferencesSave($GLOBALS['ctx'],['show_subvolume_sizes'=>$show]);};
 $sizes=static fn()=>btrdStoredInventory($GLOBALS['ctx'])['filesystems'][0]['sizes']??null;
 $pass=static function()use(&$counts){$before=count($counts);btrdSizeRun($GLOBALS['ctx']);return array_slice($counts,$before);};
 $starts=0;$ctx['size_start']=static function()use(&$starts){$starts++;};
`;
const run=script=>scenario(setup+script,fixture);

test('a run counts the own files of every subvolume once, and the tree gets the sum with those inside', async()=>{
 const out=await run(`$du=static fn(string $name)=>['bytes'=>['media'=>'5','media/books'=>'10','media/movies'=>'17100000000000'][$name]];
  $check();$first=$pass();$view=$sizes();$second=$pass();return ['first'=>$first,'second'=>$second,'view'=>$view,'record'=>$record(),'now'=>$GLOBALS['btrd_test_now'],'limit'=>$limits[0]];`);
 assert.deepEqual(out.first,['media','media/books','media/movies']);
 assert.deepEqual(out.second,[]);
 assert.deepEqual(out.view[uuid(1)],{total:'17100000000015',partial:false,counted_at:out.now});
 assert.deepEqual(out.view[uuid(2)],{total:'10',partial:false,counted_at:out.now});
 assert.deepEqual(out.record.own[uuid(1)],{generation:'10',counted_at:out.now,bytes:'5'});
 assert.equal(out.record.items,undefined,'2026.12.28.2 reads "items" only and must count anew');
 assert.equal(out.record.revision,1);
 assert.equal(out.limit,120);
});

test('a sum without one of those inside is a lower bound; snapshots are never part of it',async()=>{
 const out=await run(`$tree=[['media','10'],['media/books','11'],['media/.snapshots/1/snapshot','12',['ro'=>true]]];
  $du=static fn(string $name)=>$name==='media'?['bytes'=>'5']:['fail'=>'PROCESS_LIMIT'];$check();$pass();return $sizes();`);
 assert.equal(out[uuid(1)].total,'5');
 assert.equal(out[uuid(1)].partial,true);
 assert.equal(out[uuid(2)].total,undefined);
});

test('the record of 2026.12.28.2, with totals that held what is inside, is not read',async()=>{
 const out=await run(`$check();btrdStateCas($ctx,'sizes','${A}',0,['schema'=>1,'items'=>['${uuid(1)}'=>['generation'=>'12','counted_at'=>$GLOBALS['btrd_test_now'],'total'=>'999','partial'=>false]]]);
  $before=$sizes();$counted=$pass();return ['before'=>$before,'counted'=>$counted,'record'=>$record()];`);
 assert.equal(out.before,null);
 assert.equal(out.counted.length,3);
 assert.equal(out.record.items,undefined);
});

test('a run ends within 10 minutes and starts no count it could not give 2',async()=>{
 const out=await run(`$tree=[];for($i=1;$i<=6;$i++)$tree[]=['v'.$i,'1'];$du=static function()use($later){$later(100);return['bytes'=>'1'];};$check();return [$pass(),$pass()];`);
 assert.deepEqual(out,[['v1','v2','v3','v4','v5'],['v6']]);
});

test('before each subvolume the run looks again: stop, sleeping disk, a waiting job, work that asks it to end, the switch',async()=>{
 for(const [name,between] of [['stop',`mkdir('/var/lib/btrfs.director',0700,true);touch(BTRD_STOP_REQUEST);`],['asleep',`$spin('1');`],
   ['job',`btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'snapshot','state'=>'queued','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'stages'=>[]]);`],
   ['yield',`touch(btrdSizeFlag($ctx));`]]){
  const out=await run(`$check();$du=static function()use($spin){$ctx=$GLOBALS['ctx'];${between}return['bytes'=>'1'];};return ['counted'=>$pass(),'kept'=>count($record()['own']??[])];`);
  assert.deepEqual(out,{counted:['media'],kept:1},name);
 }
});

test('the minute pass never counts itself: it starts a separate run, and only when something is due',async()=>{
 const out=await run(`$r=['unchecked'=>btrdSizeStart($ctx)];$check();$r['due']=btrdSizeStart($ctx);$r['inside']=count($counts);$r['starts']=$starts;$pass();$r['after']=btrdSizeStart($ctx);return $r;`);
 assert.deepEqual(out,{unchecked:false,due:true,inside:0,starts:1,after:false});
});

test('a sleeping disk is not counted and nothing is read from it',async()=>{
 const out=await run(`$check();$spin('1');$calls=0;$process=$ctx['process'];$ctx['process']=static function(...$a)use(&$calls,$process){if($a[0][0]==='/helper')$calls++;return$process(...$a);};
  $asleep=$pass();$read=$calls;$spin('0');return ['asleep'=>$asleep,'read'=>$read,'awake'=>$pass()];`);
 assert.deepEqual(out,{asleep:[],read:0,awake:['media','media/books','media/movies']});
});

test('only a subvolume whose own generation changed is read again, at most once a day',async()=>{
 const out=await run(`$check();$pass();$r=[];
  $later(90000);$check();$r['unchanged']=$pass();
  $tree[1][1]='50';$later(10);$check();$r['inner']=$pass();
  $tree[1][1]='60';$later(3600);$check();$r['within']=$pass();
  $later(90000);$check();$r['after']=$pass();return $r;`);
 assert.deepEqual(out,{unchanged:[],inner:['media/books'],within:[],after:['media/books']});
});

test('after Refresh what changed is counted at once, and the run is started for it',async()=>{
 const out=await run(`$check();$pass();$later(60);$tree[1][1]='50';$check();$r=['cron'=>$pass()];$starts=0;
  btrdHttpRead('refresh',['max_age'=>0],$ctx);$r['timer']=$starts;btrdHttpRead('refresh',[],$ctx);$r['starts']=$starts;$r['refreshed']=$pass();$r['again']=$pass();return $r;`);
 assert.deepEqual(out,{cron:[],timer:0,starts:1,refreshed:['media/books'],again:[]},'a check by the timer counts nothing early');
});

test('the plugin folders, snapshot containers and quota counted subvolumes are not counted; hidden ones and the own snapshot folder are',async()=>{
 const out=await run(`$tree=[['.snapshots','1'],['.snapshots/1/snapshot','2',['ro'=>true]],['.btrfs-director/receives/r1/work','3'],['.btrfs-director/receives/manual/copy','4'],
   ['.btrd-restore-j1','5'],['pool-snaps','6'],['quota','7'],['secret','8'],['plain','9']];
  btrdStateWrite($ctx,'preferences','folder',['schema'=>1,'snapshot_folder'=>'pool-snaps']);btrdStateWrite($ctx,'preferences','view',['schema'=>1,'subvolume_exclusion'=>'secret']);
  $groups=[['id'=>'0/264','referenced'=>'1','exclusive'=>'1','max_referenced'=>null,'max_exclusive'=>null]];$check();return $pass();`);
 assert.deepEqual(out,['.btrfs-director/receives/manual/copy','pool-snaps','secret','plain']);
});

test('nothing is counted while a job waits or runs, while the plugin stops, or from an old or unchecked list',async()=>{
 const out=await run(`$r=[];$r['unchecked']=$pass();$check();
  $job=btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'type'=>'scrub-start','state'=>'running','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'stages'=>[]]);$r['running']=$pass();
  $job['state']='queued';$job=btrdStateWrite($ctx,'jobs','j1',$job);$r['queued']=$pass();$job['state']='completed';btrdStateWrite($ctx,'jobs','j1',$job);
  mkdir('/var/lib/btrfs.director',0700,true);touch(BTRD_STOP_REQUEST);$r['stopping']=$pass();unlink(BTRD_STOP_REQUEST);
  btrdCheckStale($ctx,btrdCheckGroups()[0],'CHECK_FAILED','x');$r['stale']=$pass();$check();$r['free']=$pass();return $r;`);
 assert.deepEqual(out,{unchecked:[],running:[],queued:[],stopping:[],stale:[],free:['media','media/books','media/movies']});
});

test('a count over 2 minutes is remembered and tried again after a day, also after Refresh',async()=>{
 const out=await run(`$tree=[['media','10']];$du=static fn()=>['fail'=>'PROCESS_LIMIT'];$check();$r=['first'=>$pass(),'entry'=>$sizes()['${uuid(1)}'],'now'=>$GLOBALS['btrd_test_now']];
  $later(3600);$tree[0][1]='20';$check();btrdHttpRead('refresh',[],$ctx);$r['soon']=$pass();$later(86400);$check();$du=static fn()=>['bytes'=>'7'];$r['day']=$pass();$r['then']=$sizes()['${uuid(1)}'];return $r;`);
 assert.deepEqual(out.entry,{failed:{at:out.now,reason:'The count did not finish in 2 minutes.',limit:true}});
 assert.deepEqual([out.first,out.soon,out.day],[['media'],[],['media']]);
 assert.equal(out.then.total,'7');assert.equal(out.then.failed,undefined);
});

test('a stop or another operation ends the run; what was counted is kept and the ended one waits an hour',async()=>{
 const out=await run(`$check();$seen=[];
  $du=static function(string $name,array $given)use(&$seen){if($name==='media')return['bytes'=>'1'];$seen[]=($given['abort'])();mkdir('/var/lib/btrfs.director',0700,true);touch(BTRD_STOP_REQUEST);$seen[]=($given['abort'])();unlink(BTRD_STOP_REQUEST);
   touch(btrdSizeFlag($GLOBALS['ctx']));$seen[]=($given['abort'])();touch(btrdSizeFlag($GLOBALS['ctx']),time()-60);$seen[]=($given['abort'])();unlink(btrdSizeFlag($GLOBALS['ctx']));return['fail'=>'PROCESS_ABORTED'];};
  $first=$pass();$kept=array_keys($record()['own']);$du=static fn()=>['bytes'=>'1'];$next=$pass();$later(3599);$check();$soon=$pass();$later(2);$check();return ['first'=>$first,'kept'=>$kept,'seen'=>$seen,'next'=>$next,'soon'=>$soon,'hour'=>$pass()];`);
 assert.deepEqual(out,{first:['media','media/books'],kept:[uuid(1)],seen:[false,true,true,false],next:['media/movies'],soon:[],hour:['media/books']});
});

test('a one-off error is not stored as "Not counted", the others are counted, and it is tried again in an hour',async()=>{
 const out=await run(`$tree=[['media','10'],['other','5']];$check();$du=static fn(string $name)=>$name==='media'?['fail'=>'IDENTITY_CHANGED']:['bytes'=>'1'];
   $first=$pass();$kept=array_keys($record()['own']);$later(1800);$check();$soon=$pass();$later(1801);$check();return [$first,$kept,$soon,$pass()];`);
 assert.deepEqual(out,[['media','other'],[uuid(2)],[],['media']]);
});

test('a result that cannot be saved does not count the same subvolume every minute',async()=>{
 const out=await run(`$tree=[['media','10']];$check();mkdir('/state/sizes',0700);mkdir('/state/sizes/${A}.copy');$first=$pass();$later(60);return [$first,$pass()];`);
 assert.deepEqual(out,[['media'],[]]);
});

test('entries of subvolumes that are gone are dropped with the next count',async()=>{
 const out=await run(`$tree=[['media','10'],['old','5']];$check();$pass();$tree=[['media','20']];$later(90000);$check();$pass();return array_keys($record()['own']);`);
 assert.deepEqual(out,[uuid(1)]);
});

test('the switch is on by default; off ends the count, removes what was stored, and nothing is counted or shown',async()=>{
 const out=await run(`$yields=0;$ctx['size_yield']=static function()use(&$yields){$yields++;};
  $r=['default'=>btrdPreferences($ctx)['show_subvolume_sizes']];$check();$pass();$off();
  $r['yields']=$yields;$r['saved']=btrdPreferences($ctx)['show_subvolume_sizes'];$r['stored']=btrdStateList($ctx,'sizes');
  $tree[0][1]='99';$later(90000);$check();$r['run']=$pass();$r['start']=btrdSizeStart($ctx);$fs=btrdStoredInventory($ctx)['filesystems'][0];$r['view']=[$fs['sizes']??null,$fs['sizes_off']??false];
  btrdHttpRead('refresh',[],$ctx);$r['refreshStarts']=$starts;$off(true);$r['on']=$pass();return $r;`);
 assert.deepEqual(out,{default:true,yields:1,saved:false,stored:[],run:[],start:false,view:[null,true],refreshStarts:0,on:['media','media/books','media/movies']});
});

test('a run that was busy while the switch went off stores nothing',async()=>{
 const out=await run(`$check();$du=static function()use($off){$off();return['bytes'=>'1'];};$counted=$pass();return ['counted'=>$counted,'stored'=>count(btrdStateList($ctx,'sizes'))];`);
 assert.deepEqual(out,{counted:['media'],stored:0});
});

test('off and on again counts at once',async()=>{
 const out=await run(`$check();$pass();$off();$off(true);$counted=$pass();return ['counted'=>$counted,'shown'=>count($sizes())];`);
 assert.deepEqual(out,{counted:['media','media/books','media/movies'],shown:3});
});

test('Refresh during a run does not count again what this run has counted or gave up on',async()=>{
 const out=await run(`$tree=[['a','1'],['b','1'],['c','1'],['d','1']];$check();$du=static function(string $name)use($later){if($name==='a'){$later(120);return['fail'=>'PROCESS_LIMIT'];}$later(30);btrdHttpRead('refresh',[],$GLOBALS['ctx']);return['bytes'=>'1'];};return $pass();`);
 assert.deepEqual(out,['a','b','c','d']);
});

test('what changed during a count is counted once more after a Refresh pressed in the middle',async()=>{
 const out=await run(`$tree=[['a','1']];$check();$pass();$later(90000);$tree[0][1]='2';$check();$once=false;
  $du=static function()use(&$once,&$tree,$later){$later(5);if(!$once){$once=true;$tree[0][1]='3';btrdHttpRead('refresh',[],$GLOBALS['ctx']);}$later(5);return['bytes'=>'1'];};
  $first=$pass();return ['first'=>$first,'next'=>$pass(),'generation'=>$record()['own']['${uuid(1)}']['generation']];`);
 assert.deepEqual(out,{first:['a','a'],next:[],generation:'3'});
});

test('the date of a sum is the one of its oldest part, and a part that could not be counted is told',async()=>{
 const out=await run(`$tree=[['media','1'],['media/books','1']];$check();$pass();$then=$GLOBALS['btrd_test_now'];$later(30*86400);$tree=[['media','2'],['media/books','2']];$check();
  $du=static fn(string $name)=>$name==='media/books'?['fail'=>'PROCESS_LIMIT']:['bytes'=>'1000'];$pass();return ['then'=>$then,'view'=>$sizes()];`);
 assert.deepEqual(out.view[uuid(1)],{total:'2000',partial:false,counted_at:out.then,nested_failed:true});
 assert.equal(out.view[uuid(2)].nested_failed,undefined);
});

test('Refresh of one disk lifts the daily limit of that disk only',async()=>{
 const B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 const two={...fixture,files:{...fixture.files,'/proc/self/mountinfo':fixture.files['/proc/self/mountinfo']+`31 1 0:41 / /mnt/disk2 rw - btrfs /dev/sdb1 rw\n`}};
 const out=await scenario(setup+`
  mkdir('/fsys/devices/sdb/queue',0755,true);file_put_contents('/fsys/devices/sdb/queue/rotational',"0\\n");mkdir('/fsys/devices/sdb/sdb1');file_put_contents('/fsys/devices/sdb/sdb1/partition',"1\\n");
  symlink('/fsys/devices/sdb','/fsys/class/block/sdb');symlink('/fsys/devices/sdb/sdb1','/fsys/class/block/sdb1');mkdir('/fsys/fs/btrfs/${B}/devices',0755,true);touch('/fsys/fs/btrfs/${B}/devices/sdb1');
  $other='1';$first=$ctx['process'];$ctx['process']=static function(array $argv,string $input,array $given=[])use($first,&$other):array{
   if($argv[0]==='/helper'){$request=json_decode($input,true);$op=$request['operation'];$path=base64_decode(strtr($request['expected_scope']['roots'][0]['path_token'],'-_','+/'));
    if(str_starts_with($path,'/mnt/disk2')){if($op==='identity')return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>['identity'=>['fsid'=>'${B}','uuid'=>'${B}','subvol_id'=>'5','mount_id'=>'31','ino'=>'256','ro'=>false]]];
     if($op==='list')return['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>['complete'=>true,'subvolumes'=>[['uuid'=>'00000000-0000-0000-0000-000000000009','subvol_id'=>'270','path_token'=>btrdPathTokenEncode('other'),'name'=>'other','generation'=>$other,'ro'=>false,'parent_uuid'=>null]]]];}}
   return$first($argv,$input,$given);};
  $check();$r=['all'=>count($pass())];$later(60);$tree[1][1]='50';$other='2';$check();
  btrdHttpRead('refresh',['mountpoints'=>['/mnt/disk2']],$ctx);$r['one']=$pass();btrdHttpRead('refresh',[],$ctx);$r['rest']=$pass();return $r;`,two);
 assert.deepEqual(out,{all:4,one:['other'],rest:['media/books']});
});

const ref=`btrdStoredInventory($ctx)['filesystems'][0]['subvolumes'][0]['ref']`;
test('"Count shared data" answers and stores nothing for the tree',async()=>{
 const out=await run(`$check();$answer=btrdHttpRead('space_du',['ref'=>${ref}],$ctx);return ['answer'=>$answer,'stored'=>count(btrdStateList($ctx,'sizes'))];`);
 assert.equal(out.answer.total,'1000');
 assert.equal(out.answer.counted_at,undefined);
 assert.equal(out.stored,0);
});

test('what a count would block ends it first: deleting, renaming, a rollback, folder changes and the scan for users',async()=>{
 const out=await run(`$yields=0;$ctx['size_yield']=static function()use(&$yields){$yields++;};$ctx['process']=static fn()=>['schema'=>1,'ok'=>false,'error'=>['code'=>'X','message'=>'x']];$r=[];
  $root=['alias'=>'source/0','path_token'=>btrdPathTokenEncode('/mnt/disk1/a'),'fsid'=>'${A}','uuid'=>'${uuid(1)}','subvol_id'=>'257','mount_id'=>'30','ino'=>'256'];
  foreach(['delete','rename','rollback','directory-move','directory-delete','directory-publish','snapshot','list','space-du','subvolume-size']as$op){$before=$yields;try{btrdExecConfined($ctx,$op,['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);}catch(BTRDException){}$r[$op]=$yields-$before;}
  $ctx['busy_scan']=static fn()=>['devs'=>[],'self'=>'','mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>[]];$before=$yields;btrdBusyScan($ctx,[]);$r['busy']=$yields-$before;return $r;`);
 assert.deepEqual(out,{delete:1,rename:1,rollback:1,'directory-move':1,'directory-delete':1,'directory-publish':1,snapshot:0,list:0,'space-du':0,'subvolume-size':0,busy:1});
});

/** The real scripts and stop, with the context of the test and the process start recorded. */
async function replaced(script){
 const php=await runtime();try{
  const put=(path,old,next)=>{const source=php.readFileAsText(path);assert.ok(source.includes(old),old);php.writeFile(path,source.replace(old,next));};
  put('/app/src/include/BTRDApplication.php','function btrdLoadContext(','function fixtureUnused(');put('/app/src/include/BTRDApplication.php','declare(strict_types=1);','declare(strict_types=1);\nfunction btrdLoadContext(array $auth,string $path=""): array {return $GLOBALS["ctx"];}');
  put('/app/src/include/BTRDWorker.php','function btrdDetachedPhp(','function fixtureDetached(');put('/app/src/include/BTRDWorker.php','declare(strict_types=1);','declare(strict_types=1);\nfunction btrdDetachedPhp(string|false $script,array $arguments): void {$GLOBALS["started"][]=[basename((string)$script),$arguments];}');
  put('/app/src/include/BTRDRuntime.php','function btrdStopSeconds(float $waited): int {','function btrdStopSeconds(float $waited): int {$GLOBALS["waited"]=$waited;');
  put('/app/src/scripts/btrd-protection.php',"if(PHP_SAPI!=='cli')exit(1);",'');put('/app/src/scripts/btrd-protection.php','#!/usr/bin/php\n','');
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture:{...fixture,script:setup+script}}));
  const out=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(out.text);if(parsed.error)throw new Error(parsed.error.code+' '+parsed.error.message);return parsed.result;
 }finally{php.exit();}
}

test('the cron pass starts the count as its own process and ends without it',async()=>{
 const out=await replaced(`unset($ctx['size_start']);$check();$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler'];$GLOBALS['ctx']=$ctx;ob_start();require '/app/src/scripts/btrd-protection.php';ob_end_clean();return ['started'=>$GLOBALS['started']??[],'counted'=>$counts];`);
 assert.deepEqual(out,{started:[['btrd-protection.php',['--sizes']]],counted:[]});
});

// The limit below is 1.5 s: a sleep of exactly 1.5 s had no margin and failed once on GitHub, so the wait is 1.7 s by the clock.
test('a stop of the plugin waits for a running count, and counts that wait as its own time',async()=>{
 const out=await replaced(`$yields=0;$every=false;$ctx['size_yield']=static function(bool $all=false)use(&$yields,&$every){$yields++;$every=$all;for($until=hrtime(true)+17e8;hrtime(true)<$until;)usleep(50000);};$GLOBALS['ctx']=$ctx;$GLOBALS['waited']=null;
  file_put_contents('/s.json',json_encode(['schema'=>1,'helper_sha256'=>str_repeat('a',64),'capabilities'=>new stdClass]));chmod('/s.json',0600);mkdir('/var/lib/btrfs.director',0700,true);file_put_contents('/var/lib/btrfs.director/.owner',"btrfs.director:runtime:1\n");chmod('/var/lib/btrfs.director/.owner',0600);
  try{btrdRuntimeStop('/s.json');}catch(BTRDException $e){}return [$yields,$GLOBALS['waited']>=1.5,$every];`);
 assert.deepEqual(out,[1,true,true],'the stop waits for a count by hand too');
});

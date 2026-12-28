import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';

const vfat='1 0 0:2 / / rw - rootfs rootfs rw\n25 1 8:1 / /boot rw - vfat /dev/sda1 rw\n';
const durable='/boot/config/plugins/btrfs.director/state';

test('the durable state is accepted only on the mounted boot device',async()=>{
 const found=await call('btrdStateMount',[durable,vfat]);assert.equal(found.mount,'/boot');assert.equal(found.fstype,'vfat');assert.equal(found.mount_id,'25');
 // Unraid 7.3 and later can boot from an internal ZFS pool.
 assert.equal((await call('btrdStateMount',[durable,'1 0 0:2 / / rw - rootfs rootfs rw\n25 1 0:31 / /boot rw - zfs flash/boot rw\n'])).fstype,'zfs');
 for(const [name,mounts]of Object.entries({
  'flash not mounted, the RAM root would take the writes':'1 0 0:2 / / rw - rootfs rootfs rw\n',
  'boot is neither vfat nor ZFS':'1 0 0:2 / / rw - rootfs rootfs rw\n25 1 8:1 / /boot rw - ext4 /dev/sda1 rw\n',
  'another filesystem covers the folder':vfat+`30 25 0:40 / ${durable} rw - tmpfs tmpfs rw\n`,
  'a vfat other than the flash':'1 0 0:2 / / rw - vfat /dev/sdz1 rw\n',
  'a ZFS pool outside /boot':'1 0 0:2 / / rw - zfs tank rw\n',
  'no mount table':''
 }))await assert.rejects(call('btrdStateMount',[durable,mounts]),{code:'STATE_UNAVAILABLE'},name);
});

test('the RAM state must be in memory',async()=>{
 const run='/var/lib/btrfs.director/run';
 assert.equal((await call('btrdRunMount',[run,vfat])).fstype,'rootfs');
 await assert.rejects(call('btrdRunMount',[run,vfat+'40 1 8:2 / /var/lib rw - ext4 /dev/sdb rw\n']),{code:'STATE_UNAVAILABLE'});
});

test('creating the durable state marks it, repeats safely and refuses an unknown folder',async()=>{
 const out=await scenario(`
  mkdir('/boot/config/plugins/btrfs.director',0700,true);
  btrdStateRootPrepare('${durable}');btrdStateRootPrepare('${durable}');
  $marker=file_get_contents('${durable}/.state-owner');$mode=fileperms('${durable}')&0777;
  // A crash before the marker was renamed into place leaves only the temporary file.
  unlink('${durable}/.state-owner');file_put_contents('${durable}/.btrd-0123456789abcdef01234567','x');btrdStateRootPrepare('${durable}');
  unlink('${durable}/.state-owner');file_put_contents('${durable}/someone','x');$code=null;try{btrdStateRootPrepare('${durable}');}catch(BTRDException $e){$code=$e->errorCode;}
  return ['marker'=>$marker,'mode'=>$mode,'code'=>$code,'kept'=>file_get_contents('${durable}/someone'),'marked'=>is_file('${durable}/.state-owner')];`,{files:{'/proc/self/mountinfo':vfat}});
 assert.deepEqual(out,{marker:'btrfs.director:state:1\n',mode:0o700,code:'STATE_NAMESPACE_FOREIGN',kept:'x',marked:false});
});

test('nothing is created on the RAM root when the flash is not mounted',async()=>{
 const out=await scenario(`
  mkdir('/boot/config/plugins/btrfs.director',0700,true);$code=null;try{btrdStateRootPrepare('${durable}');}catch(BTRDException $e){$code=$e->errorCode;}
  return ['code'=>$code,'exists'=>file_exists('${durable}')];`,{files:{'/proc/self/mountinfo':'1 0 0:2 / / rw - rootfs rootfs rw\n'}});
 assert.deepEqual(out,{code:'STATE_UNAVAILABLE',exists:false});
});

test('the state is pinned by mount identity, not by the directory inode',async()=>{
 const out=await scenario(`
  btrdStateWrite($ctx,'jobs','j1',['schema'=>1,'note'=>'kept']);
  // vfat may give an evicted directory a new inode number; the mount is what counts.
  rename('/state','/old');mkdir('/state',0700);rename('/old/jobs','/state/jobs');
  return btrdStateRead($ctx,'jobs','j1')['note'];`);
 assert.equal(out,'kept');
});

test('settings no longer name a state filesystem, and old settings are refused with what to remove',async()=>{
 const settings={schema:1,helper_sha256:'a'.repeat(64),capabilities:{snapshot:true}};
 const read=value=>scenario("chmod('/fixture/settings.json',0600);return btrdSettingsRead('/fixture/settings.json');",{files:{'/fixture/settings.json':JSON.stringify(value)}});
 assert.deepEqual(await read(settings),settings);
 await assert.rejects(read({...settings,state_path:'/var/lib/btrfs.director/state',state_fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',state_source_root:{}}),error=>error.code==='SETTINGS_LEGACY'&&error.message.includes('/fixture/settings.json')&&error.message.includes('.btrfs-director')&&error.message.startsWith('These settings')&&error.message.includes('Remove the BTRFS Director plugin'));
 for(const change of [{helper_sha256:'bad'},{capabilities:'yes'},{capabilities:{snapshot:'yes'}}])await assert.rejects(read({...settings,...change}),{code:'SETTINGS_SCHEMA'});
});

test('gates, reviews, downloads, the review secret and artifacts stay in RAM; records stay on the flash',async()=>{
 const out=await scenario(`
  mkdir('/ram',0700);$ctx['paths']['run']='/ram';
  foreach(['reviews','downloads','secrets','locks','artifacts','retention_previews']as$c)btrdStateWrite($ctx,$c,'r1',['schema'=>1]);
  foreach(['definitions','jobs','dispatches','ownership','references','credentials','preferences','schedule','audit','scrubs','artifact_records','runtime','released_holds','retention_journal']as$c)btrdStateWrite($ctx,$c,'r1',['schema'=>1]);
  btrdStateDirectory($ctx,'ssh');
  btrdWithLocks($ctx,['objects'=>[],'targets'=>[],'exclusions'=>[]],static fn()=>[]);
  $gate=btrdJobTransitionGate($ctx,'r1');fclose($gate);
  $list=static function(string $root):array{$out=[];foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS))as$file)$out[]=substr($file->getPathname(),strlen($root)+1);sort($out);return$out;};
  return ['durable'=>$list('/state'),'ram'=>$list('/ram')];`);
 assert.deepEqual(out.durable.filter(f=>/(\.gate|\.lock|^\.|\/\.)/.test(f)),[],'no gate or lock is written to the flash');
 for(const c of ['reviews','downloads','secrets','locks','artifacts','retention_previews'])assert.ok(!out.durable.some(f=>f.startsWith(c+'/')),c);
 for(const c of ['definitions','jobs','artifact_records','runtime','audit'])assert.ok(out.durable.includes(c+'/r1.json'),c);
 assert.ok(out.ram.includes('reviews/r1.json')&&out.ram.includes('jobs/.gate')&&out.ram.some(f=>f.startsWith('runtime/.transition-')));
});

test('two IDs that differ only by case never both exist: the flash is case-insensitive',async()=>{
 const out=await scenario(`btrdStateWrite($ctx,'definitions','Nightly',['schema'=>1,'name'=>'first']);$code=null;try{btrdStateWrite($ctx,'definitions','nightly',['schema'=>1,'name'=>'second']);}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'count'=>count(btrdStateList($ctx,'definitions'))];`);
 assert.deepEqual(out,{code:'INVALID_INPUT',count:1});
});

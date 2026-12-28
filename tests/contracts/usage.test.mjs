// Ported service-usage discovery of ZFS Director: synthetic mounts and service output only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const fsid='11111111-1111-4111-8111-111111111111';
const mountinfo=[
 '1 0 0:1 / / rw - rootfs rootfs rw',
 '31 1 0:31 / /mnt/pool rw - btrfs /dev/sdb1 rw',
 '32 1 0:32 /appdata /mnt/appdata-bind rw - btrfs /dev/sdb1 rw',
 '33 1 0:33 / /mnt/other rw - btrfs /dev/sdc1 rw',
 '34 1 0:34 / /mnt/fuse rw - fuse.sshfs remote rw',
].join('\n')+'\n';
const container=(name,source)=>JSON.stringify({name:'/'+name,state:'running',mounts:[{source,destination:'/data',type:'bind',rw:false}]});
const id=(c)=>c.repeat(64);
const run=(subvolume,{smb='',exports='',containers=[]}={})=>scenario(`
$mounts=btrdUsageParseMounts(base64_decode('${Buffer.from(mountinfo).toString('base64')}'));
$containers=json_decode(base64_decode('${Buffer.from(JSON.stringify(containers)).toString('base64')}'),true);
$overrides=['mounts'=>static fn()=>$mounts,'safe'=>static fn($p)=>true,'member'=>static fn($s,$f)=>$s==='/dev/sdb1',
 'read'=>static fn($p)=>['status'=>'known','content'=>base64_decode($p==='/etc/exports'?'${Buffer.from(exports).toString('base64')}':'${Buffer.from(smb).toString('base64')}')],
 'tool'=>static fn($n)=>$n==='docker'?'/usr/bin/docker':null,
 'process'=>static function($tool,$args)use($containers){if(($args[1]??'')==='ls')return['code'=>0,'output'=>implode("\\n",array_keys($containers))];return['code'=>0,'output'=>implode("\\n",array_values($containers))];}];
return btrdUsageServices('${fsid}','${subvolume}',$overrides);`);

test('a subvolume is referenced by paths inside it, by binds of it and by folders above it',async()=>{
 const out=await run('/mnt/pool/appdata',{
  smb:'[appdata]\npath = /mnt/pool/appdata\n[pool]\npath = /mnt/pool\n[media]\npath = /mnt/pool/media\n[far]\npath = /mnt/other/appdata\n',
  exports:'"/mnt/pool/appdata/db" -ro *\n',
  containers:{[id('a')]:container('web','/mnt/appdata-bind/web'),[id('b')]:container('other','/mnt/pool/appdata-old')},
 });
 assert.equal(out.smb.status,'known');
 assert.deepEqual(out.smb.entries.map((e)=>[e.name,e.evidence??null]),[['appdata',null],['pool','parent_folder']]);
 assert.deepEqual(out.nfs.entries.map((e)=>e.path),['/mnt/pool/appdata/db']);
 assert.deepEqual(out.docker.entries.map((e)=>[e.name,e.path,e.read_only]),[['web','/mnt/appdata-bind/web',true]]);
 assert.equal(out.vm.status,'unavailable');
});

test('an unprovable path is unknown, never no use',async()=>{
 const out=await run('/mnt/pool/appdata',{smb:'[remote]\npath = /mnt/fuse/share\n',exports:'broken\n'});
 assert.equal(out.smb.status,'unknown');
 assert.deepEqual(out.smb.entries,[]);
 assert.equal(out.nfs.status,'unknown');
 assert.equal(out.docker.status,'known');
});

test('a subvolume whose path is not on this filesystem answers nothing',async()=>{
 const out=await run('/mnt/other/appdata');
 assert.deepEqual(Object.values(out).map((v)=>v.status),['unknown','unknown','unknown','unknown']);
});

// A share folder can lie on several disks: system.LOCATION names one of them, system.LOCATIONS all.
const userShare=(xattr)=>scenario(`
$mounts=btrdUsageParseMounts("1 0 0:1 / / rw - rootfs rootfs rw\n31 1 0:31 / /mnt/pool rw - btrfs /dev/sdb1 rw\n35 1 0:35 / /mnt/disk1 rw - xfs /dev/md1 rw\n36 1 0:36 / /mnt/user rw - fuse.shfs shfs rw\n");
$overrides=['mounts'=>static fn()=>$mounts,'safe'=>static fn($p)=>true,'member'=>static fn($s,$f)=>$s==='/dev/sdb1','stat'=>static fn($p)=>['dev'=>1,'ino'=>2,'mode'=>040755],
 'read'=>static fn($p)=>['status'=>'known','content'=>$p==='/etc/exports'?'':"[data]\npath = /mnt/user/appdata\n"],
 'tool'=>static fn($n)=>$n==='getfattr'?'/usr/bin/getfattr':null,
 'process'=>static fn($tool,$args)=>${xattr}];
return btrdUsageServices('${fsid}','/mnt/pool/appdata',$overrides);`);

test('a user share is matched on every disk that holds it',async()=>{
 const out=await userShare(`['code'=>0,'output'=>in_array('system.LOCATIONS',$args,true)?'disk1,pool':'disk1']`);
 assert.equal(out.smb.status,'known');
 assert.deepEqual(out.smb.entries.map((e)=>[e.name,e.path,e.configured_path]),[['data','/mnt/pool/appdata','/mnt/user/appdata']]);
});

test('a user share whose disks cannot be read stays unknown',async()=>{
 for(const answer of [`['code'=>1,'output'=>'']`,`['code'=>0,'output'=>'']`,`['code'=>0,'output'=>'pool,user']`,`['code'=>0,'output'=>'pool,../x']`]){
  const out=await userShare(answer);
  assert.equal(out.smb.status,'unknown',answer);
  assert.deepEqual(out.smb.entries,[],answer);
 }
});

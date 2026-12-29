// The subvolume list names what it could not read, and leaves out what lies behind a nested mount point.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const token=value=>Buffer.from(value).toString('base64url');
const rootIdentity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',ino:'256',ro:false};
const home={uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'256',path_token:token('home'),ro:false,name:'home'};
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const fixture=list=>({
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex')},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
 process_results:[reply('identity',{identity:rootIdentity}),reply('list',{identity:rootIdentity,complete:true,subvolumes:[home],default_subvol_id:'5',...list})],
});
const inventory=list=>call('btrdInventory',[{$ctx:true}],fixture(list));
const message=async missed=>(await inventory({complete:false,missed})).issues.find(issue=>issue.code==='INVENTORY_INCOMPLETE').message;
const missed=(reason,errno,path,more={})=>({count:1,reason,errno,subvol_id:'300',path_token:token(path),...more});

test('an incomplete list says which subvolume could not be read and why',async()=>{
 for(const [given,text] of [
  [missed('OPEN',40,'a/b'),'Subvolume "/mnt/pool/a/b" could not be read: its path goes through a symbolic link.'],
  [missed('OPEN',2,'a/b'),'Subvolume "/mnt/pool/a/b" could not be read: it was removed or renamed while the list was read; refresh again.'],
  [missed('OPEN',13,'a/b'),'Subvolume "/mnt/pool/a/b" could not be read: access was denied.'],
  [missed('OPEN',5,'a/b'),'Subvolume "/mnt/pool/a/b" could not be read: the disk returned a read error.'],
  [missed('OPEN',18,'a/b'),'Subvolume "/mnt/pool/a/b" could not be read: another filesystem is mounted on its path.'],
  [missed('OPEN',77,'a/b',{count:4}),'Subvolume "/mnt/pool/a/b" could not be read: system error 77. 3 more could not be read.'],
  [missed('CHANGED',0,'a/b'),'Subvolume "/mnt/pool/a/b" changed while the list was read. Refresh again.'],
  [missed('LOOKUP',13,'a'),'A subvolume ID 300 under "/mnt/pool/a" could not be found: access was denied.'],
  [missed('PATH_TOO_LONG',0,''),'A subvolume ID 300 under "/mnt/pool" has a name or path that is too long to read.'],
  [missed('LIMIT',0,'a',{subvol_id:null}),'Too many subvolumes to list: more than 20000, or nested deeper than 64 levels. Reading stopped at "/mnt/pool/a".'],
  [missed('ROOTREF',25,'a',{subvol_id:null}),'The subvolumes under "/mnt/pool/a" could not be listed: system error 25.'],
  [missed('ROOTREF',0,'a',{subvol_id:null}),'The subvolumes under "/mnt/pool/a" could not be listed: the kernel gave no reason.'],
 ])assert.equal(await message(given),text);
});

test('a helper that gives no reason, or a broken one, keeps the plain sentence',async()=>{
 const plain='Nested subvolume discovery was incomplete';
 for(const given of [undefined,null,'OPEN',{count:1},{count:1,reason:'OPEN',errno:18,path_token:'not a token!'},{count:1,reason:5,path_token:''}])
  assert.equal(await message(given),plain,JSON.stringify(given));
});

test('a path with control or broken bytes cannot break the answer, and a long one keeps its end',async()=>{
 assert.equal(await message(missed('CHANGED',0,'a\n\tb')),'Subvolume "/mnt/pool/a??b" changed while the list was read. Refresh again.');
 assert.equal(await message(missed('CHANGED',0,'данные')),'Subvolume "/mnt/pool/данные" changed while the list was read. Refresh again.');
 const raw={count:1,reason:'CHANGED',errno:0,subvol_id:'300',path_token:Buffer.from([0x61,0xff,0x62]).toString('base64url')};
 assert.equal(await message(raw),'Subvolume "/mnt/pool/a?b" changed while the list was read. Refresh again.');
 const long=await message(missed('CHANGED',0,'x'.repeat(400)+'/end'));
 assert.ok(long.startsWith('Subvolume "...xxx')&&long.includes('/end" changed')&&long.length<400,long);
 const cyrillic=await message(missed('CHANGED',0,'я'.repeat(200)+'/en'));
 assert.ok(cyrillic.startsWith('Subvolume "...я')&&cyrillic.includes('я/en" changed')&&!cyrillic.includes('?'),cyrillic);
});

test('subvolumes behind a nested mount point are counted by their place and the list stays complete',async()=>{
 const out=await inventory({missed:null,skipped:{count:303,places:[{count:303,path_token:token('system/docker/btrfs')}]}});
 assert.deepEqual([out.complete,out.mutable,out.issues],[true,true,[]]);
 assert.deepEqual(out.filesystems[0].skipped,[{path:'/mnt/pool/system/docker/btrfs',count:303}]);
 assert.deepEqual(out.filesystems[0].subvolumes.map(row=>row.name),['home']);
 const more=await inventory({skipped:{count:12,places:[{count:2,path_token:token('a')},{count:3,path_token:'bad token!'},{count:0,path_token:token('b')}]}});
 assert.deepEqual(more.filesystems[0].skipped,[{path:'/mnt/pool/a',count:2},{path:null,count:10}]);
});

test('nothing skipped leaves the filesystem as it was',async()=>{
 for(const skipped of [undefined,null,{count:0,places:[]},{count:-1,places:[]},{count:'3',places:[]},{count:2}])
  assert.equal('skipped' in (await inventory({skipped})).filesystems[0],false,JSON.stringify(skipped));
});

test('what lies behind a nested mount point was not listed, so it is unknown and never recorded as gone',async()=>{
 const rows=[['home','256'],['system/docker/btrfs/snaps/a','301'],['system/docker/btrfsx','302'],['deleted','303']].map(([path,id])=>({fsid,uuid:'dddddddd-dddd-dddd-dddd-0000000000'+id.slice(1),subvol_id:id,path_token:token(path),mount_identity:{mount_id:'31'}}));
 const at=async (places,listed=false)=>{
  const disk={fsid,mountpoint:'/mnt/pool',subvolumes:[{ref:rows[0]}],...(places?{skipped:places}:{})};
  const [gone,present,unknown]=await call('btrdRetentionLocalGone',[{filesystems:[disk]},rows,listed]);
  return [gone,present,unknown].map(list=>list.map(ref=>Buffer.from(ref.path_token,'base64url').toString()));
 };
 assert.deepEqual(await at(null),[['system/docker/btrfs/snaps/a','system/docker/btrfsx','deleted'],['home'],[]]);
 assert.deepEqual(await at([{path:'/mnt/pool/system/docker/btrfs',count:3}]),[['system/docker/btrfsx','deleted'],['home'],['system/docker/btrfs/snaps/a']]);
 // More places than the helper names: any of the missing ones may be there.
 assert.deepEqual(await at([{path:'/mnt/pool/other',count:1},{path:null,count:2}]),[[],['home'],['system/docker/btrfs/snaps/a','system/docker/btrfsx','deleted']]);
 // The readback of a deletion: these were listed right before it, so what is missing is gone.
 assert.deepEqual(await at([{path:'/mnt/pool/other',count:1},{path:null,count:2}],true),[['system/docker/btrfs/snaps/a','system/docker/btrfsx','deleted'],['home'],[]]);
});

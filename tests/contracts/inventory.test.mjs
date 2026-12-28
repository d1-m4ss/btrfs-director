import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {call} from '../php-runtime.mjs';
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const identity={fsid,uuid,subvol_id:'5',ro:false,parent_uuid:null,received_uuid:null,mount_id:'31',path_token:''};
const reply=(op,data)=>({schema:1,operation:op,ok:true,data});
const fixture={settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex')},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n32 1 0:32 / /mnt/user rw - fuse.shfs shfs rw\n'},process_results:[reply('identity',{identity}),reply('list',{identity,complete:true,subvolumes:[{...identity,subvol_id:'256',uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',path_token:'aG9tZQ',name:'home'}]})]};
test('inventory uses real Btrfs mounts, excludes user share overlay and returns reference identities',async()=>{
 const r=await call('btrdInventory',[{$ctx:true}],fixture);
 assert.equal(r.complete,true);assert.equal(r.filesystems.length,1);assert.equal(r.filesystems[0].fsid,fsid);assert.equal(r.filesystems[0].subvolumes[0].ref.subvol_id,'256');
});
test('native discovery failure is view-only with visible issue rather than healthy empty inventory',async()=>{
 const r=await call('btrdInventory',[{$ctx:true}],{...fixture,process_results:[{schema:1,operation:'identity',ok:false,error:{code:'DEVICE_GONE',message:'gone'}}]});
 assert.equal(r.complete,false);assert.equal(r.mutable,false);assert.equal(r.issues[0].code,'DEVICE_GONE');
});

test('a filesystem exposed by two mounts is one inventory entry and duplicated FSID on another device is refused',async()=>{
 const mounts='/proc/self/mountinfo';const text=fixture.files[mounts]+'33 1 0:31 / /mnt/alias rw - btrfs /dev/vdb rw\n';
 const aliased=await call('btrdInventory',[{$ctx:true}],{...fixture,files:{...fixture.files,[mounts]:text},process_results:[...fixture.process_results,reply('identity',{identity:{...identity,mount_id:'33'}})]});assert.equal(aliased.complete,true);assert.equal(aliased.filesystems.length,1);assert.deepEqual(aliased.filesystems[0].aliases,['/mnt/pool','/mnt/alias']);
 const duplicate=await call('btrdInventory',[{$ctx:true}],{...fixture,files:{...fixture.files,[mounts]:text.replace('33 1 0:31','33 1 0:33')},process_results:[...fixture.process_results,reply('identity',{identity:{...identity,mount_id:'33'}})]});assert.equal(duplicate.complete,false);assert.equal(duplicate.mutable,false);assert.equal(duplicate.issues[0].code,'AMBIGUOUS_IDENTITY');
});

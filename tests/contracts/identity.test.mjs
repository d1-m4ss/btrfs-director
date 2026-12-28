import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
const ref={fsid:'11111111-1111-4111-8111-111111111111',uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'256',path_token:'c25hcHNob3Q',mount_identity:'31:0:22:/'};
test('replacement mount and cloned device identity never match',async()=>{
 assert.equal(await call('btrdIdentityMatches',[ref,ref]),true);
 assert.equal(await call('btrdIdentityMatches',[{...ref,mount_identity:'32:0:23:/'},ref]),false);
 assert.equal(await call('btrdIdentityMatches',[{...ref,ambiguous:true},ref]),false);
 assert.equal(await call('btrdIdentityMatches',[{...ref,uuid:'33333333-3333-4333-8333-333333333333'},ref]),false);
});
test('subvolume parser requires identity and preserves multiline display name',async()=>{
 const out=await call('btrdParseIdentity',['subvolume-show','/mnt/test/a\nname\n\tName: a\nname\n\tUUID: 22222222-2222-4222-8222-222222222222\n\tParent UUID: -\n\tReceived UUID: -\n\tSubvolume ID: 256\n\tGeneration: 10\n\tFlags: readonly\n','6.17']);
 assert.equal(out.uuid,ref.uuid); assert.equal(out.subvol_id,'256'); assert.equal(out.ro,true);
 await assert.rejects(call('btrdParseIdentity',['subvolume-show','\tSubvolume ID: 256\n','6.17']),{code:'IDENTITY_INCOMPLETE'});
});
test('path tokens reject traversal and preserve unusual path bytes',async()=>{
 assert.equal(await call('btrdPathTokenDecode',['LW5hbWUK']),'-name\n');
 await assert.rejects(call('btrdPathTokenDecode',['Li4vZXNjYXBl']),{code:'PATH_OUTSIDE_ROOT'});
});
test('filesystem authority is explicit and never becomes subvolume ownership',async()=>{
 const filesystem={kind:'filesystem',fsid:ref.fsid,subvol_id:'5',mount_identity:ref.mount_identity};
 assert.deepEqual(await call('btrdFilesystemRef',[filesystem]),filesystem);
 assert.equal(await call('btrdIdentityMatches',[filesystem,filesystem]),true);
 assert.equal(await call('btrdIdentityMatches',[{...filesystem,mount_identity:'replacement'},filesystem]),false);
 await assert.rejects(call('btrdObjectRef',[filesystem]),{code:'INVALID_INPUT'});
 const scope=await call('btrdScope',[{objects:[filesystem],targets:[],exclusions:[]}]);assert.equal(scope.objects[0].kind,'filesystem');
});

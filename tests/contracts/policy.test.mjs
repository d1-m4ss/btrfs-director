import assert from 'node:assert/strict';import {test} from 'node:test';import {call} from '../php-runtime.mjs';
const source='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';const old={subvol_id:'256',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',ro:true,parent_uuid:source,path_token:Buffer.from('.btrfs-director/snapshots/p1/btrd_p1.20261022T000000+0000').toString('base64url')};
test('policy creation proof requires fresh read-only UUID with matching source and owned prefix',async()=>{
 const fresh={...old,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc'};
 const out=await call('btrdPolicyNewSnapshots',[[old],[old,fresh],source,'.btrfs-director/snapshots/p1','p1']);assert.equal(out.length,1);assert.equal(out[0].uuid,fresh.uuid);
 await assert.rejects(call('btrdPolicyNewSnapshots',[[old],[old],source,'.btrfs-director/snapshots/p1','p1']),{code:'SNAPSHOT_NOT_CREATED'});
 await assert.rejects(call('btrdPolicyNewSnapshots',[[],[{...fresh,ro:false}],source,'.btrfs-director/snapshots/p1','p1']),{code:'SNAPSHOT_UNVERIFIED'});
});

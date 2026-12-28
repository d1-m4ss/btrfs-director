import {test} from 'node:test';import assert from 'node:assert/strict';import {call} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'b2xk',mount_identity:'m1'};
test('retention dry-run URLs resolve only exact fresh identity entries',async()=>{
 const url='/btrd/snapshots/p1/btrd_p1.20261022T000000+0000';const row={type:'delete_snapshot',status:'dryrun_success',target_url:url};
 const result=await call('btrdRetentionResolveCandidates',[[row],[{url,ref,mode:'auto-prune'}]]);assert.deepEqual(result,[ref.uuid]);
 await assert.rejects(call('btrdRetentionResolveCandidates',[[{...row,target_url:url+'-unknown'}],[{url,ref,mode:'auto-prune'}]]),{code:'RETENTION_INVENTORY_CHANGED'});
 assert.deepEqual(await call('btrdRetentionResolveCandidates',[[{...row,status:'success'}],[{url,ref,mode:'auto-prune'}]]),[]);
});
test('retention does not assume a recorded parent still exists at the receiver',async()=>{
 const received={...ref,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',path_token:'cmVjZWl2ZWQ'};const reference={source:ref,target:received,reachable:true};const sourceRows=[{ref,ro:true}];const targetRows=[{ref:received,ro:true,received_uuid:ref.uuid}];
 assert.equal(await call('btrdRetentionParentPresent',[reference,sourceRows,targetRows,{type:'local'}]),true);
 const restarted=rows=>rows.map(row=>({...row,ref:{...row.ref,mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'99',root_token:'L21udA',device:'0:99'}}}));
 assert.equal(await call('btrdRetentionParentPresent',[reference,restarted(sourceRows),restarted(targetRows),{type:'local'}]),true,'a restart changes the mount numbers, not the pair');
 assert.equal(await call('btrdRetentionParentPresent',[reference,restarted(sourceRows).map(row=>({...row,ref:{...row.ref,subvol_id:'999'}})),restarted(targetRows),{type:'local'}]),false);
 assert.equal(await call('btrdRetentionParentPresent',[reference,sourceRows,[],{type:'local'}]),false);
 assert.equal(await call('btrdRetentionParentPresent',[reference,[],targetRows,{type:'local'}]),false);
 assert.equal(await call('btrdRetentionParentPresent',[reference,sourceRows,[{...targetRows[0],received_uuid:received.uuid}],{type:'local'}]),false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'31'};
test('directory mutation selection cannot traverse or replace its enclosing subvolume',async()=>{
 await assert.rejects(call('btrdDirectoryPlan',[{$ctx:true},'convert',{ref,path_token:'Li4vZXNjYXBl'}]),{code:'PATH_OUTSIDE_ROOT'});
 const out=await call('btrdDirectoryPlan',[{$ctx:true},'convert',{ref,path_token:''}]);assert.equal(out.ok,false);assert.equal(out.code,'DIRECTORY_ROOT_FORBIDDEN');
});

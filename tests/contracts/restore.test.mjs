import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'c25hcA',mount_identity:'31'};
test('restore rejects unknown overwrite policy and escaping file selections before native dispatch',async()=>{
 await assert.rejects(call('btrdRestorePlan',[{$ctx:true},{ref,path_tokens:['ZmlsZQ']},ref,'replace-everything']),{code:'INVALID_INPUT'});
 await assert.rejects(call('btrdRestorePlan',[{$ctx:true},{ref,path_tokens:['Li4vZXNjYXBl']},ref,'new-only']),{code:'PATH_OUTSIDE_ROOT'});
});

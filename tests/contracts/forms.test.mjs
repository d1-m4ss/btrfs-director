import {test} from 'node:test';import assert from 'node:assert/strict';import {call} from '../php-runtime.mjs';
test('ACL form parses typed entries with numeric qualifiers and default masks; rejects shell/name syntax',async()=>{
 const r=await call('btrdAclForm',['u::rwx,g::r-x,u:99:rwx,m::r-x,o::---,d:u::rwx,d:g::r-x,d:m::r-x,d:o::---']);assert.equal(r.entries[2].qualifier,'99');assert.equal(r.entries[5].default,true);
 for(const value of ['u:root:rwx','u::rwx; touch /x','garbage','u::rwx,g::xx-,o::---'])await assert.rejects(call('btrdAclForm',[value]));
});

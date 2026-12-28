import {test} from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
test('all browser reads require authenticated validated CSRF context and an allowlisted action',async()=>{
 await assert.rejects(call('btrdHttpRead',['inventory',{},{$ctx:true}]),{code:'AUTH_REQUIRED'});
 const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'test-session'};
 await assert.rejects(call('btrdHttpRead',['exec',{command:'touch /x'},{$ctx:true}],{settings:{auth}}),{code:'ACTION_FORBIDDEN'});
});
test('authorized response preserves the one-use review token needed for confirmation',async()=>{
 const response=await call('btrdHttpResponse',[{token:'one-use-review',scope:{objects:[]}}]);
 assert.equal(response.result.token,'one-use-review');assert.equal(response.ok,true);
});
test('a server-side CSRF variable cannot replace an explicitly submitted browser token',async()=>{
 await assert.rejects(call('btrdHttpAuth',[{REQUEST_METHOD:'POST'},{},{unraid_session:'session'},'expected']),{code:'AUTH_REQUIRED'});
 const auth=await call('btrdHttpAuth',[{REQUEST_METHOD:'POST',HTTP_X_CSRF_TOKEN:'expected'},{},{unraid_session:'session'},'expected']);assert.equal(auth.authenticated,true);
 const other=await call('btrdHttpAuth',[{REQUEST_METHOD:'POST',HTTP_X_CSRF_TOKEN:'expected'},{},{unraid_session:'other'},'expected']);assert.notEqual(auth.session_id,other.session_id);
});
test('actual Unraid cookie format binds authenticated reviews',async()=>{const token='csrf';const cookie='unraid_'+ 'a'.repeat(32);const a=await call('btrdHttpAuth',[{REQUEST_METHOD:'POST'},{csrf_token:token},{[cookie]:'session-one'},token]);const b=await call('btrdHttpAuth',[{REQUEST_METHOD:'POST'},{csrf_token:token},{[cookie]:'session-two'},token]);assert.notEqual(a.session_id,b.session_id);});
test('explicit Director header survives Unraid local_prepend consuming standard CSRF fields',async()=>{
 const sanitized={REQUEST_METHOD:'POST',HTTP_X_BTRD_CSRF_TOKEN:'expected'};
 const auth=await call('btrdHttpAuth',[sanitized,{action:'inventory'},{unraid_session:'session'},'expected']);assert.equal(auth.csrf_valid,true);
 await assert.rejects(call('btrdHttpAuth',[{...sanitized,HTTP_X_BTRD_CSRF_TOKEN:'wrong'},{},{unraid_session:'session'},'expected']),{code:'AUTH_REQUIRED'});
 await assert.rejects(call('btrdHttpAuth',[{REQUEST_METHOD:'POST'},{},{unraid_session:'session'},'expected']),{code:'AUTH_REQUIRED'});
});
test('unproven conversion and rollback are rejected before a misleading confirmation is issued',async()=>{for(const [action,code] of [['convert','QUIESCENCE_UNPROVEN'],['rollback','CAPABILITY_UNAVAILABLE']])await assert.rejects(call('btrdApiIntent',[{capabilities:{[action]:false}},{action,ref:{}}]),{code});});

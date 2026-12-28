import {test} from 'node:test';import assert from 'node:assert/strict';import {call} from '../php-runtime.mjs';
test('state containment blocks file and object workflows including ancestor sources',async()=>{
 for(const object of ['/mnt/pool/data','/mnt/pool/data/director','/mnt/pool/data/director/jobs'])await assert.rejects(call('btrdStateScopeGuard',[{paths:{state:'/mnt/pool/data/director'}},object]),{code:'STATE_SCOPE_FORBIDDEN'});
 assert.equal(await call('btrdStateScopeGuard',[{paths:{state:'/mnt/pool/.btrfs-director-state'}},'/mnt/pool/data']),true);
});

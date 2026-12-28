import {test} from 'node:test';import assert from 'node:assert/strict';import {call} from '../php-runtime.mjs';
test('native maintenance schedules are parsed as data without executing configuration',async()=>{
 const out=await call('btrdMaintenanceSchedulesParse',['[scrub_cache]\nmode="2"\nhour="3"\nmin="15"\n[balance_cache]\nmode="0"\n']);
 assert.equal(out.complete,true);assert.equal(out.schedules[0].owner,'Unraid');assert.equal(out.schedules[0].active,true);assert.equal(out.schedules[1].active,false);
 const unknown=await call('btrdMaintenanceSchedulesParse',['[scrub_cache]\nmode="execute()"\n']);assert.equal(unknown.complete,false);assert.equal(unknown.schedules[0].active,null);
});

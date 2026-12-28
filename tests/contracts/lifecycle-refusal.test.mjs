import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

// An array stop that gives up on a foreign scrub names the device in the runtime's message; the stop's output must too.
test('a refused lifecycle action keeps the reason the runtime gave',async()=>{
 const why='Owned kernel scrub could not be stopped. A scrub that BTRFS Director did not start runs on device 1 of this filesystem.';
 const out=await scenario(`return [btrdLifecycleRefusal(['exit'=>1,'stdout'=>'','stderr'=>json_encode(['schema'=>1,'ok'=>false,'code'=>'SCRUB_STOP_UNVERIFIED','message'=>'${why}'])."\\n"]),
  btrdLifecycleRefusal(['exit'=>1,'stdout'=>'{"ok":false,"code":"UPGRADE_BUSY"}','stderr'=>'']),btrdLifecycleRefusal(['exit'=>255,'stdout'=>'','stderr'=>'PHP Fatal error'])];`);
 assert.deepEqual(out,[['SCRUB_STOP_UNVERIFIED',why],['UPGRADE_BUSY','Lifecycle action was refused: UPGRADE_BUSY'],['LIFECYCLE_FAILED','Lifecycle action was refused: LIFECYCLE_FAILED']]);
});

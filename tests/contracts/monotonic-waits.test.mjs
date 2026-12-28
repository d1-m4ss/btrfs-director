import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

// A jump of the system time (NTP, a corrected RTC) must not end or stretch a wait. PHP-wasm runs no native process,
// so both rules are guarded in the source; tests/native/faults.php covers the timeout itself on Linux.
test('waits and timeouts are measured on the monotonic clock',()=>{
 for(const name of ['BTRDProcess','BTRDRuntime','BTRDWorker','BTRDHooks','BTRDBusy','BTRDDevices','BTRDUsage']){
  const source=readFileSync(`src/include/${name}.php`,'utf8');
  assert.ok(!source.includes('microtime('),name);assert.ok(source.includes('hrtime(true)'),name);
 }
});
test('the request of a native process is written completely or the process is ended',()=>{
 const source=readFileSync('src/include/BTRDProcess.php','utf8');
 const write=source.slice(source.indexOf('function btrdNativeProcess('),source.indexOf('function btrdProcessIdentity('));
 assert.match(write,/\$offset<strlen\(\$input\);\$offset\+=\$written\)/);
 // Ended before its input closes: a command must not act on half of it.
 assert.match(write,/\$written===false\|\|\$written===0\)\{btrdNativeTerminate\(\$process\);fclose\(\$pipes\[0\]\)/);
});

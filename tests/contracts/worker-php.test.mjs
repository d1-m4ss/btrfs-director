import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

// On Unraid a Cancel from the page started its worker with PHP_BINARY, which in a web request is php-fpm: it exits
// with 64, the job waits for review and the scrub or balance goes on.
test('a worker is started with the PHP CLI, also from a web request',async()=>{
 const out=await scenario(`return ['web'=>btrdCliPhp('fpm-fcgi','/usr/sbin/php-fpm'),'cli'=>btrdCliPhp('cli','/opt/php/bin/php')];`);
 assert.deepEqual(out,{web:'/usr/bin/php',cli:'/opt/php/bin/php'});
 const source=readFileSync('src/include/BTRDWorker.php','utf8');
 assert.match(source,/proc_open\(btrdClosedCommand\(\[btrdCliPhp\(\),\$worker,\$jobId\]\)/);
});

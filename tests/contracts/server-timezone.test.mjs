import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';
test('authenticated inventory returns the server timezone for protection forms',async()=>{
 const actual=await scenario(`date_default_timezone_set('Asia/Katmandu');$inventory=btrdHttpRead('inventory',[],$ctx);return $inventory['server_timezone']??null;`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'timezone-fixture'}}});
 assert.equal(actual,'Asia/Katmandu');
});

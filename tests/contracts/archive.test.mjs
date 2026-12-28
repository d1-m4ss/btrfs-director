import test from 'node:test';
import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
test('ZIP stores only selected exact bytes with safe entry names',async()=>{
 const result=await call('btrdZipStore',[[{name:'-odd\n.txt',base64:Buffer.from('selected bytes').toString('base64')}]]);
 const bytes=Buffer.from(result.base64,'base64');
 assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.equal(bytes.readUInt16LE(8),0);
 const length=bytes.readUInt16LE(26);assert.equal(bytes.subarray(30,30+length).toString(),'-odd\n.txt');
 assert.equal(bytes.subarray(30+length,30+length+14).toString(),'selected bytes');
 assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);
 await assert.rejects(call('btrdZipStore',[[{name:'../outside',base64:'eA=='}]]),{code:'PATH_OUTSIDE_ROOT'});
});

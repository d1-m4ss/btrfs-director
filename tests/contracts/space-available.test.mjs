// Available is what the present disks can still take, not the unallocated bytes divided by the copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

const GiB=2**30;
const device=(devid,total,used,missing=false)=>({devid:String(devid),path_token:Buffer.from('/dev/sd'+devid).toString('base64url'),missing,total_bytes:String(total*GiB),used_bytes:String(used*GiB),errors:['0','0','0','0','0']});
const space=(flags,total,used)=>({flags:String(flags),total_bytes:String(total*GiB),used_bytes:String(used*GiB)});
const RAID1=16,DATA=1,META=4,RESERVE=562949953421312;
const run=async(spaces,devices)=>{
 const data={schema:1,fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',readonly:false,counters_reset:false,complete:true,spaces,devices,maintenance:{balance:{known:true,active:false},replace:{known:true,active:false}}};
 const out=await scenario(`$first=btrdDiagnosticData(json_decode(${JSON.stringify(JSON.stringify(data))},true),null,['paths'=>['sys'=>'/none','disks_ini'=>'/none']]);
  $stored=$first;unset($stored['available_bytes']);$read=btrdDiagnosticsRelevel($stored,['space_warning_percent'=>80,'space_critical_percent'=>90]);return [$first['available_bytes'],$read['available_bytes']];`);
 assert.equal(out[0],out[1],'a stored check is read the same way');
 return out[0]===null?null:Number(out[0])/GiB;
};
const spaces=[space(DATA|RAID1,100,60),space(META|RAID1,1,1)];

test('equal RAID1 disks: unused chunks and half of the unallocated space',async()=>{
 assert.equal(await run(spaces,[device(1,1101,101),device(2,1101,101)]),1040);
});
test('unequal RAID1 disks: the larger one cannot mirror itself',async()=>{
 assert.equal(await run(spaces,[device(1,4101,101),device(2,1101,101)]),1040);
});
test('a missing RAID1 disk leaves only the unused part of the chunks',async()=>{
 assert.equal(await run(spaces,[device(1,1101,101),device(2,1101,101,true)]),40);
});
test('metadata is not space for files, and without data chunks the number is unknown',async()=>{
 assert.equal(await run([space(DATA,10,4),space(META|32,5,1)],[device(1,100,20)]),86);
 assert.equal(await run([space(META,5,1)],[device(1,100,5)]),null);
});
test('mixed chunks share with metadata: the global reserve is taken off',async()=>{
 assert.equal(await run([space(DATA|META,10,4),space(RESERVE,1,0)],[device(1,100,10)]),95);
});
test('RAID10 takes an even number of disks, so of three unequal ones a part stays unused',async()=>{
 const raid10=[space(DATA|64,10,10)];
 assert.equal(await run(raid10,[device(1,110,10),device(2,110,10),device(3,110,10),device(4,110,10)]),200);
 // Two large disks and a small one: at every moment the two with the most space are used, 150 in all and no more.
 const three=await run(raid10,[device(1,110,10),device(2,110,10),device(3,110,10)]);assert.ok(three>148&&three<=150,String(three));
 // Five disks 100, 100, 100, 100, 20: four at a time.
 const five=await run(raid10,[1,2,3,4].map(id=>device(id,110,10)).concat(device(5,30,10)));assert.ok(five>207&&five<=210,String(five));
});

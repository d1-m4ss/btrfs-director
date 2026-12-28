import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {call} from '../php-runtime.mjs';

const flags=(options)=>call('btrdMountFlags',[options,'']);
const mounted=(options)=>call('btrdMountCompression',[options.split(',')]);
const effective=async(property,options)=>call('btrdCompressionEffective',[property,await flags(options),await mounted(options)]);

test('the mount option is read with level and force, the last one wins',async()=>{
 assert.deepEqual(await mounted('rw,compress-force=zstd:5,space_cache=v2'),{algorithm:'zstd',level:'5',force:true});
 assert.deepEqual(await mounted('rw,compress=lzo'),{algorithm:'lzo',level:null,force:false});
 assert.deepEqual(await mounted('rw,compress'),{algorithm:'zlib',level:null,force:false});
 assert.equal(await mounted('rw,compress=lzo,compress=no'),null);
 assert.equal(await mounted('rw'),null);
});

test('the effective compression of new data follows the property, then the mount',async()=>{
 const zstd='rw,compress=zstd:3',forced='rw,compress-force=zstd:3';
 const pick=async(property,options)=>{const out=await effective(property,options);return [out.algorithm,out.source,out.forced];};
 assert.deepEqual(await pick('','rw'),['none','default',false]);
 assert.deepEqual(await pick('',zstd),['zstd','mount',false]);
 assert.deepEqual(await pick('',forced),['zstd','mount',true]);
 assert.deepEqual(await pick('lzo',zstd),['lzo','property',false]);
 assert.deepEqual(await pick('lzo',forced),['lzo','property',true]);
 assert.deepEqual(await pick('none',zstd),['none','property',false]);
 assert.deepEqual(await pick('no',forced),['zstd','mount',true]);
 assert.deepEqual(await pick('zstd','rw,nodatacow'),['none','nocow',false]);
 assert.equal((await effective('',zstd)).level,'3');
 assert.equal((await effective('zstd',zstd)).level,'3');
 assert.equal((await effective('lzo',zstd)).level,null);
});

test('the view adds the effective result only where the property was read',async()=>{
 const view=await call('btrdCompressionView',[{mount_flags:await flags('rw'),subvolumes:[{compression_property:''},{compression:null}]},'rw,compress=zstd:3']);
 assert.equal(view.compression_mount.algorithm,'zstd');
 assert.equal(view.subvolumes[0].compression_effective.source,'mount');
 assert.equal('compression_effective' in view.subvolumes[1],false);
});

test('the measurement is a read action over the bounded walker',async()=>{
 const api=await readFile('src/backend/BTRDApi.php','utf8'),probe=await readFile('src/include/BTRDCompression.php','utf8');
 assert.match(api,/'compression_probe'/);
 assert.match(probe,/'max_entries'=>2000,'max_depth'=>16,'extents'=>true/);
});

test('the inode flags of the folder decide before the property and the mount option',async()=>{
 const pick=async(property,options,nocow,nocompress)=>{const out=await call('btrdCompressionEffective',[property,await flags(options),await mounted(options),nocow,nocompress]);return [out.algorithm,out.source,out.forced];};
 assert.deepEqual(await pick('','rw,compress=zstd:3',true,false),['none','nocow-flag',false]);
 assert.deepEqual(await pick('','rw,compress-force=zstd:3',true,false),['none','nocow-flag',false]);
 assert.deepEqual(await pick('','rw,compress=zstd:3',false,true),['none','nocompress',false]);
 assert.deepEqual(await pick('','rw,compress-force=zstd:3',false,true),['zstd','mount',true]);
 assert.deepEqual(await pick('none','rw,compress=zstd:3',false,true),['none','property',false]);
});

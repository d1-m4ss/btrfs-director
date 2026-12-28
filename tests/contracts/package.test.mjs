import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const run=(file,args=[])=>spawnSync('python3',[file,...args],{encoding:'utf8'});
test('package build requires an explicitly supplied Linux x86_64 ELF helper',()=>{
 const dir=mkdtempSync(join(tmpdir(),'btrd-package-'));
 try{const missing=run('tools/build-installer.py',['--output',join(dir,'out')]);assert.notEqual(missing.status,0);assert.match(missing.stderr,/HELPER_REQUIRED/);const helper=join(dir,'wrong-helper');writeFileSync(helper,'#!/bin/sh\nexit 0\n');const wrong=run('tools/build-installer.py',['--output',join(dir,'out'),'--helper',helper]);assert.notEqual(wrong.status,0);assert.match(wrong.stderr,/HELPER_ABI/);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('package checker rejects an absent or unsupported installed manifest',()=>{
 const dir=mkdtempSync(join(tmpdir(),'btrd-package-'));
 try{writeFileSync(join(dir,'manifest.json'),JSON.stringify({schema:2}));const r=run('tools/check-package.py',[dir]);assert.notEqual(r.status,0);assert.match(r.stderr,/PACKAGE_SCHEMA/);}finally{rmSync(dir,{recursive:true,force:true});}
});

function structuralElfFixture(){
 const b=Buffer.alloc(129);Buffer.from([0x7f,69,76,70,2,1,1,3]).copy(b);b.writeUInt16LE(2,16);b.writeUInt16LE(62,18);b.writeUInt32LE(1,20);b.writeBigUInt64LE(0x400078n,24);b.writeBigUInt64LE(64n,32);b.writeUInt16LE(64,52);b.writeUInt16LE(56,54);b.writeUInt16LE(1,56);b.writeUInt32LE(1,64);b.writeUInt32LE(5,68);b.writeBigUInt64LE(0x400000n,80);b.writeBigUInt64LE(0x400000n,88);b.writeBigUInt64LE(129n,96);b.writeBigUInt64LE(129n,104);b.writeBigUInt64LE(4096n,112);Buffer.from([0xb8,60,0,0,0,0x31,0xff,0x0f,0x05]).copy(b,120);return b;
}
test('offline package format is reproducible and detects tampering; ELF fixture is structural evidence only',()=>{
 const dir=mkdtempSync(join(tmpdir(),'btrd-package-'));
 try{const helper=join(dir,'format-only-fixture');writeFileSync(helper,structuralElfFixture());for(const name of ['a','b']){const r=run('tools/build-installer.py',['--output',join(dir,name),'--helper',helper]);assert.equal(r.status,0,r.stderr);const checked=run('tools/check-package.py',[join(dir,name)]);assert.equal(checked.status,0,checked.stderr);assert.equal(JSON.parse(checked.stdout).automation_default,false);}
 const a=readFileSync(join(dir,'a','manifest.json'));assert.deepEqual(a,readFileSync(join(dir,'b','manifest.json')));const m=JSON.parse(a);for(const name of ['BTRFSDirector.page','BTRFSDirectorSettings.page','images/btrfs.director.png','icons/btrfs.director.png','images/btrfs-director.svg'])assert.ok(m.files[name],name);assert.deepEqual(readFileSync(join(dir,'a',m.plg)),readFileSync(join(dir,'b',m.plg)));assert.deepEqual(readFileSync(join(dir,'a',m.archive)),readFileSync(join(dir,'b',m.archive)));writeFileSync(join(dir,'a',m.archive),'tampered');const bad=run('tools/check-package.py',[join(dir,'a')]);assert.notEqual(bad.status,0);assert.match(bad.stderr,/PACKAGE_HASH/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

// The licences the distributed code asks for: ours, btrbk's, the ZFS Director origin and the C library in the helper.
const licences=['COPYING','vendor/btrbk/COPYING','vendor/licenses/GPL-2.0.txt','vendor/licenses/LGPL-2.1.txt'];
test('the package carries every licence text, and the builder refuses a tree without one',()=>{
 const dir=mkdtempSync(join(tmpdir(),'btrd-package-'));
 try{const helper=join(dir,'format-only-fixture');writeFileSync(helper,structuralElfFixture());
  const built=run('tools/build-installer.py',['--output',join(dir,'out'),'--helper',helper]);assert.equal(built.status,0,built.stderr);const m=JSON.parse(readFileSync(join(dir,'out','manifest.json')));
  for(const name of [...licences,'NOTICE.md','native/btrd-fs.c']){assert.ok(m.files[name],name);assert.ok(m.source_files['src/'+name],'source archive: '+name);}
  for(const [i,name] of licences.entries()){const tree=join(dir,'tree'+i);for(const part of ['src','tools','packaging','docs'])cpSync(part,join(tree,part),{recursive:true});rmSync(join(tree,'src',name));
   const refused=spawnSync('python3',[join(tree,'tools/build-installer.py'),'--output',join(dir,'refused'+i),'--helper',helper],{encoding:'utf8'});assert.notEqual(refused.status,0,name);assert.match(refused.stderr,/SOURCE_INCOMPLETE/,name);}
 }finally{rmSync(dir,{recursive:true,force:true});}
});

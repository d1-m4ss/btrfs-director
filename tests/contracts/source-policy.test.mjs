import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
test('offline installer has only its own lifecycle entry points and no remote payload source',()=>{
 const text=readFileSync('packaging/btrfs.director.plg.in','utf8');const doc=new JSDOM(text,{contentType:'text/xml'}).window.document;
 assert.equal(doc.documentElement.getAttribute('name'),'btrfs.director');assert.equal(doc.querySelectorAll('URL,LOCAL').length,0);const files=[...doc.querySelectorAll('FILE')];assert.equal(files.length,2);assert.deepEqual(files.map(f=>f.getAttribute('Run')),['/bin/bash','/bin/bash']);assert.equal(files[1].getAttribute('Method'),'remove');
 for(const file of files){const code=file.textContent;assert.ok(code.includes('/usr/local/emhttp/plugins'));assert.ok(code.includes('btrd-plugin-hook'));assert.ok(!/\b(?:curl|wget|mkfs|wipefs|blkdiscard)\b/.test(code));assert.ok(!/zfs\.master\.ui|zfs\.director/.test(code));}
});
test('upstream btrbk is separately licensed and package acceptance remains explicit',()=>{
 const provenance=JSON.parse(readFileSync('src/vendor/btrbk/PROVENANCE.json','utf8'));assert.equal(provenance.modified,false);assert.equal(provenance.license,'GPL-3.0-or-later');const notice=readFileSync('src/NOTICE.md','utf8');assert.match(notice,/576b9f4a059554bce8f005a5246519c313886281/);assert.match(notice,/Carlos Rodriguez/);const metadata=JSON.parse(readFileSync('src/plugin.json','utf8'));assert.equal(metadata.automation_default,false);assert.equal(metadata.acceptance,'separate-native-evidence-required');
});
test('no function of the workspace is declared twice: the later one would silently replace the earlier',()=>{
 const source=readFileSync(new URL('../../src/frontend/BTRDWorkspace.js',import.meta.url),'utf8');
 const names=[...source.matchAll(/^    (?:async )?function ([A-Za-z0-9_$]+)\(/gm)].map(match=>match[1]);
 assert.ok(names.length>200);assert.deepEqual(names.filter((name,index)=>names.indexOf(name)!==index),[]);
});

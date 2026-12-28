import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');

test('tree rows keep their data-icon marker without the glyph Unraid draws for [data-icon]',()=>{
 assert.match(read('src/frontend/BTRDWorkspace.js'),/node\.dataset\.icon = /);
 assert.match(read('src/frontend/BTRDWorkspace.css'),/#btrfs-director \[data-icon\]::before \{content:none\}/);
});

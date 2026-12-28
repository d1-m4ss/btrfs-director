import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Unraid registers a .page only through its ini header closed by "---"; without it /Main/BTRFSDirector renders empty.
test('BTRFSDirector.page keeps the Unraid menu header',()=>{
 const source=readFileSync(new URL('../../src/BTRFSDirector.page',import.meta.url),'utf8');
 const parts=source.split('\n---\n');
 assert.ok(parts.length>=2,'header separator is present');
 assert.deepEqual(parts[0].split('\n'),['Menu="/boot/config/plugins/btrfs.director/btrfs.director.cfg menu_location=Main:2"','Title="BTRFS Director"','Icon="btrfs.director.png"','Tag="btrfs.director.png"']);
});

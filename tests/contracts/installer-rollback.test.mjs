import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

// The activation and rollback of the install script, run against stand-in plugin hooks in a temporary folder.
const install=readFileSync('packaging/btrfs.director.plg.in','utf8').match(/<!\[CDATA\[\n([\s\S]*?)\]\]>/)[1];
const activation=install.slice(install.indexOf('activated=0'),install.indexOf('base64 -d'))+install.slice(install.indexOf('if [[ -e "$live" ]]; then'));
// "settings.json" of a stand-in is the helper it names: a code whose helper differs cannot load it, as in btrdLoadContext.
const hook=`#!/bin/sh
here=$(dirname -- "$0")/..
echo "$(cat "$here/version") $1" >> "$LOG"
case $1 in
 stop) [ -z "$BUSY" ] && cmp -s "$here/native/btrd-fs" "$SETTINGS";;
 install) [ "$FAIL" = before ] && exit 1; cat "$here/native/btrd-fs" > "$SETTINGS"; [ "$FAIL" != after ];;
esac
`;
function code(folder,version,helper){
 mkdirSync(join(folder,'scripts'),{recursive:true});mkdirSync(join(folder,'native'));
 writeFileSync(join(folder,'version'),version);writeFileSync(join(folder,'native/btrd-fs'),helper);
 writeFileSync(join(folder,'scripts/btrd-plugin-hook'),hook);chmodSync(join(folder,'scripts/btrd-plugin-hook'),0o755);
}
function run({fail='',busy='',helper='helper-new',previous=true,known=true}={}){
 const root=mkdtempSync(join(tmpdir(),'btrd installer-'));
 try{
  const plugins=join(root,'plugins'),stage=join(plugins,'.btrd-stage-test'),settings=join(root,'settings'),log=join(root,'log');
  mkdirSync(settings);if(known)writeFileSync(join(settings,'settings.json'),'helper-old');writeFileSync(log,'');
  mkdirSync(plugins,{recursive:true});if(previous)code(join(plugins,'btrfs.director'),'old','helper-old');code(join(stage,'btrfs.director'),'new',helper);
  const done=spawnSync('bash',['-c',`set -euo pipefail\nplugins=$1 stage=$2 settings=$3\nlive=$plugins/btrfs.director\nold=$plugins/.btrd-previous-$$\n${activation}`,'install',plugins,stage,settings],
   {encoding:'utf8',env:{PATH:'/usr/bin:/bin',LOG:log,SETTINGS:join(settings,'settings.json'),FAIL:fail,BUSY:busy}});
  const text=path=>existsSync(path)?readFileSync(path,'utf8'):null;
  return{status:done.status,live:text(join(plugins,'btrfs.director/version')),settings:text(join(settings,'settings.json')),
   calls:readFileSync(log,'utf8').trim().split('\n'),retained:readdirSync(plugins).some(name=>name.startsWith('.btrd-previous-')),stage:existsSync(stage)};
 }finally{rmSync(root,{recursive:true,force:true});}
}

test('a successful install removes the previous code',()=>{
 const out=run();
 assert.deepEqual([out.status,out.live,out.retained,out.stage],[0,'new',false,false]);
});
test('an install that fails before the settings are written brings the previous code back',()=>{
 const out=run({fail:'before'});
 assert.deepEqual([out.status,out.live,out.settings,out.retained,out.stage],[1,'old','helper-old',false,false],out.calls.join());
 assert.equal(out.calls.at(-1),'old start');
});
test('an install that fails after the settings are written stops the new code first',()=>{
 const out=run({fail:'after'});
 assert.deepEqual([out.status,out.live,out.retained],[1,'old',false],out.calls.join());
 assert.deepEqual(out.calls.slice(-3),['new install','new stop','old start']);
});
test('new code that has run and cannot be stopped stays, with the previous code beside it',()=>{
 for(const helper of ['helper-new','helper-old']){
  const out=run({fail:'after',busy:'1',helper});
  assert.deepEqual([out.status,out.live,out.retained],[1,'new',true],helper);
  assert.ok(!out.calls.includes('old start'));
 }
});
test('at boot a plugin that ran before stays installed and paused when it cannot start; a first install does not',()=>{
 const boot=run({fail:'before',previous:false});
 assert.deepEqual([boot.status,boot.live,boot.settings],[0,'new','helper-old'],boot.calls.join());
 const first=run({fail:'before',previous:false,known:false});
 assert.equal(first.status,1);
});

// The removal text, run against a stand-in plugin and state folder.
const removal=readFileSync('packaging/btrfs.director.plg.in','utf8').match(/Method="remove"><INLINE><!\[CDATA\[\n([\s\S]*?)\]\]>/)[1];
function remove({keys=[],refuse=false}={}){
 const root=mkdtempSync(join(tmpdir(),'btrd remove-'));
 try{
  const live=join(root,'plugins/btrfs.director'),state=join(root,'boot/state');
  mkdirSync(join(live,'scripts'),{recursive:true});writeFileSync(join(live,'scripts/btrd-plugin-hook'),`#!/bin/sh\nexit ${refuse?1:0}\n`);chmodSync(join(live,'scripts/btrd-plugin-hook'),0o755);
  for(const name of keys){mkdirSync(join(state,name,'..'),{recursive:true});writeFileSync(join(state,name),'key');}
  const body=removal.slice(removal.indexOf('live=')).replace(/^live=.*$/m,'live=$1').replace(/^state=.*$/m,'state=$2');
  const done=spawnSync('bash',['-c',`set -euo pipefail\n${body}`,'remove',live,state],{encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
  return{status:done.status,out:done.stdout+done.stderr,state,code:existsSync(live),kept:keys.every(name=>existsSync(join(state,name)))};
 }finally{rmSync(root,{recursive:true,force:true});}
}
test('removal keeps the SSH keys and says where they are and how to delete them',()=>{
 const out=remove({keys:['credentials/backup.json','credentials/backup.copy','ssh/backup.key']});
 assert.deepEqual([out.status,out.code,out.kept],[0,false,true],out.out);
 assert.ok(out.out.includes(`SSH private keys remain on the flash drive, in: ${out.state}/credentials ${out.state}/ssh\n`),out.out);
 assert.match(out.out,/Flash backups contain them/);
 assert.ok(out.out.includes(`To delete them for good, run: rm -r -- ${out.state}/credentials ${out.state}/ssh\n`),out.out);
 const unused=remove({keys:['credentials/backup.json']});
 assert.ok(unused.out.includes(`run: rm -r -- ${unused.state}/credentials\n`),unused.out);
});
test('removal without SSH keys, or one that is refused, says nothing about them',()=>{
 const none=remove({keys:['jobs/j1.json']});
 assert.deepEqual([none.status,none.code],[0,false]);assert.doesNotMatch(none.out,/SSH/);
 const refused=remove({keys:['ssh/backup.key'],refuse:true});
 assert.deepEqual([refused.status,refused.code],[1,true]);assert.doesNotMatch(refused.out,/SSH/);
});

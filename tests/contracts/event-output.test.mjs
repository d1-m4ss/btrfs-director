// emhttpd shows what an event script prints in the footer of every page, and it stays there: the events print nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const HOOK='/usr/local/emhttp/plugins/btrfs.director/scripts/btrd-plugin-hook',LOGGER='/usr/bin/logger';
const reply='{"ok":true,"code":"LIFECYCLE_START","text":"100% \\\\n %s"}',refusal='{"ok":false,"code":"RUNTIME_BUSY"}';
// The paths in the scripts are absolute, so a copy of the script gets those of the stand-ins.
function run(event,{hookExit=0,extra='',logger='exec cat >> "$OUT/log"'}={}){
 const root=mkdtempSync(join(tmpdir(),'btrd event-'));
 const put=(name,text)=>{writeFileSync(join(root,name),text);chmodSync(join(root,name),0o755);};
 try{
  put('hook',`#!/bin/sh\nprintf '%s\\n' "$*" >> "$OUT/action"\n${extra}\n${hookExit?`printf '%s\\n' '${refusal}' >&2`:`printf '%s\\n' '${reply}'`}\nsleep 0.2\necho done >> "$OUT/action"\nexit ${hookExit}\n`);
  if(logger!==null)put('logger',`#!/bin/sh\nprintf '%s\\n' "$*" >> "$OUT/arguments"\n${logger}\n`);
  const source=readFileSync('src/event/'+event,'utf8');assert.ok(source.includes(HOOK),'the event calls the plugin hook');
  put('event',source.replaceAll(HOOK,'"$OUT/hook"').replaceAll(LOGGER,'"$OUT/logger"'));
  const done=spawnSync(join(root,'event'),[event],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',OUT:root}});
  const text=name=>existsSync(join(root,name))?readFileSync(join(root,name),'utf8'):'';
  return{status:done.status,stdout:done.stdout,stderr:done.stderr,action:text('action'),log:text('log'),arguments:text('arguments')};
 }finally{rmSync(root,{recursive:true,force:true});}
}
for(const [event,action] of [['started','start'],['stopping_svcs','stop']]){
 test(event+': success prints nothing, ends after the hook and the reply goes to syslog',()=>{
  const out=run(event);
  assert.deepEqual([out.stdout,out.stderr,out.status],['','',0]);
  assert.equal(out.action,action+'\ndone\n','the right action, waited for');
  assert.equal(out.log,reply+'\n');assert.match(out.arguments,/(^| )-t btrfs\.director( |$)/m);
 });
 test(event+': a refusal prints nothing, keeps the exit code of the hook and goes to syslog',()=>{
  const out=run(event,{hookExit:7});
  assert.deepEqual([out.stdout,out.stderr,out.status],['','',7]);
  assert.equal(out.action,action+'\ndone\n');assert.equal(out.log,refusal+'\n');
 });
 test(event+': bytes that no reply should have print nothing either',()=>{
  const out=run(event,{extra:"printf 'a\\000b\\377 %s\\n'"});assert.deepEqual([out.stdout,out.stderr,out.status],['','',0]);assert.ok(out.log.includes(reply));
 });
 test(event+': a logger that fails, does not read or is missing changes nothing',()=>{
  for(const logger of ['cat >/dev/null; echo broken; echo broken >&2; exit 3','exit 1',null])for(const hookExit of [0,7]){
   const out=run(event,{hookExit,logger});
   assert.deepEqual([out.stdout,out.stderr,out.status],['','',hookExit],String(logger));assert.equal(out.action,action+'\ndone\n');
  }
 });
}

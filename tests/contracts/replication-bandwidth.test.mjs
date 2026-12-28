// R-12: the bandwidth limit of a replication, as in ZFS Director: empty is none, else bytes per second with k, m or g.
import {test} from 'node:test';import assert from 'node:assert/strict';
import {call} from '../php-runtime.mjs';
import {go} from '../replication-world.mjs';

const base={name:'Offsite',kind:'replication',source:{fsid:'11111111-1111-1111-1111-111111111111',uuid:'22222222-2222-2222-2222-222222222222',subvol_id:'256',path_token:'YQ',mount_identity:{mount_id:'12'}},timing:{frequency:'daily',timezone:'UTC'},retention:{daily:7},targets:[]};
const definition={...base,scope:{objects:[base.source],targets:[],exclusions:[]}};

test('a limit is kept on a replication; an empty one is no limit',async()=>{
 for(const value of ['5m','1','900k','2g','1048576'])assert.equal((await call('btrdDefinitionValidate',[{...definition,bandwidth:value}])).bandwidth,value);
 assert.equal('bandwidth'in await call('btrdDefinitionValidate',[{...definition,bandwidth:''}]),false);
 assert.equal('bandwidth'in await call('btrdDefinitionValidate',[definition]),false);
});
test('anything else, or a limit on a snapshot policy, is refused',async()=>{
 for(const value of ['0','05m','5M','5mb','1.5m','no','1m;id','12345678901','5m\n',5])
  await assert.rejects(call('btrdDefinitionValidate',[{...definition,bandwidth:value}]),{code:'INVALID_INPUT'},JSON.stringify(value));
 await assert.rejects(call('btrdDefinitionValidate',[{...definition,kind:'policy',bandwidth:'5m'}]),{code:'INVALID_INPUT'});
});
test('the form keeps a saved limit it does not send and clears it with an empty value',async()=>{
 const out=await go(`
  $d=btrdStateRead($ctx,'definitions','job1');$d['bandwidth']='5m';btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);
  $form=['id'=>'job1','revision'=>2,'kind'=>'replication','name'=>'Nightly','source_uuid'=>$source['uuid'],'target_fsids'=>[$receiver['fsid']],'frequency'=>'daily','timezone'=>'UTC','daily'=>'7'];
  $read=static fn(array $f)=>btrdDefinitionFromForm($ctx,$f)['bandwidth']??null;
  return [$read($form),$read($form+['bandwidth'=>'']),$read($form+['bandwidth'=>'2m'])];`);
 assert.deepEqual(out,['5m',null,'2m']);
});
test('btrbk gets rate_limit for a send, before the volume, and no line without a limit',async()=>{
 const config={id:'job1',source:{alias:'source/0'},targets:[{id:'t1',type:'local'}],bandwidth:'5m'};
 const lines=(await call('btrdBtrbkConfig',[config,'send'])).split('\n');
 assert.ok(lines.indexOf('rate_limit 5m')>=0&&lines.indexOf('rate_limit 5m')<lines.indexOf('volume /btrd/source/0'),lines.join('\n'));
 assert.doesNotMatch(await call('btrdBtrbkConfig',[{...config,bandwidth:''},'send']),/rate_limit/);
 assert.doesNotMatch(await call('btrdBtrbkConfig',[config,'snapshot']),/rate_limit/);
 await assert.rejects(call('btrdBtrbkConfig',[{...config,bandwidth:'5m\nssh_identity /etc/x'},'send']),{code:'INVALID_CONFIG'});
});
const limited=`$d=btrdStateRead($ctx,'definitions','job1');$d['bandwidth']='5m';btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);$d=btrdStateRead($ctx,'definitions','job1');$d['grant']['revision']=$d['revision']+1;btrdStateCas($ctx,'definitions','job1',$d['revision'],$d);`;
const mbuffer=`mkdir('/usr/bin',0755,true);file_put_contents('/usr/bin/mbuffer','x');chmod('/usr/bin/mbuffer',0755);`;
test('a run hands the limit to the send',async()=>{
 const out=await go(mbuffer+limited+`$first=run($ctx,'j1');return ['ok'=>$first['ok'],'out'=>$first,'config'=>end($W['config'])];`);
 assert.equal(out.ok,true,JSON.stringify(out.out));assert.match(out.config,/\nrate_limit 5m\n/);
});
test('without mbuffer a limited run takes no snapshot and sends nothing',async()=>{
 const out=await go(limited+`$W['calls']=[];return ['out'=>run($ctx,'j1'),'calls'=>$W['calls']];`);
 assert.equal(out.out.code,'RATE_LIMIT_UNAVAILABLE',JSON.stringify(out.out));assert.equal(out.out.unsent,true);assert.match(out.out.message,/mbuffer/);
 assert.equal(out.calls.some(c=>c.startsWith('btrbk')||c==='mkdir-private'),false,out.calls.join());
});
// The jail of btrbk holds /usr, /bin, /sbin, /lib and /lib64 only: a link that leads elsewhere does not exist in it.
test('an mbuffer that is a link out of the folders of the jail counts as missing',async()=>{
 const out=await go(`mkdir('/usr/bin',0755,true);mkdir('/opt',0755,true);file_put_contents('/opt/mbuffer','x');chmod('/opt/mbuffer',0755);symlink('/opt/mbuffer','/usr/bin/mbuffer');`+limited+`$first=run($ctx,'j1');return ['out'=>$first];`);
 assert.equal(out.out.code,'RATE_LIMIT_UNAVAILABLE',JSON.stringify(out.out));
});

test('without mbuffer Inspect before running and the run review say so',async()=>{
 const preview=await go(limited+`return btrdReplicationPreview($ctx,'job1');`);
 assert.equal(preview.ready,false);assert.equal(preview.blockers[0].code,'RATE_LIMIT_UNAVAILABLE');
 await assert.rejects(go(limited+`$d=btrdStateRead($ctx,'definitions','job1');return btrdDefinitionReview($ctx,['id'=>'job1','revision'=>$d['revision'],'action'=>'run']);`),{code:'RATE_LIMIT_UNAVAILABLE'});
});
test('the send itself refuses to run without mbuffer: btrbk would only warn and ignore the limit',async()=>{
 await assert.rejects(call('btrdBtrbk',[{},'send',{id:'job1',source:{alias:'source/0'},targets:[{id:'t1',type:'local'}],bandwidth:'5m'}]),{code:'RATE_LIMIT_UNAVAILABLE'});
});

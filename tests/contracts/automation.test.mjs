import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenario,call} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'aG9tZQ',mount_identity:'test'};
const d={id:'p1',name:'Home',source:ref,scope:{objects:[ref],targets:[],exclusions:[]},timing:{frequency:'hourly',timezone:'UTC'},retention:{daily:7},targets:[]};
const fixture={now:100000,settings:{paths:{state:'/state',external_sources:[]},auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}}};
test('Save stays disabled; reviewed enable binds next revision; duplicate scheduler tick creates one job',async()=>{
 const r=await scenario(`$d=btrdDefinitionSave($ctx,json_decode('${JSON.stringify(d)}',true));$r=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'enable']);$enabled=btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'enable','token'=>$r['token']]);$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler'];$first=btrdScheduleTick($ctx,100900);$again=btrdScheduleTick($ctx,100900);return ['saved'=>$d,'enabled'=>$enabled,'first'=>$first,'again'=>$again,'jobs'=>btrdStateList($ctx,'jobs')];`,fixture);
 assert.equal(r.saved.enabled,false);assert.equal(r.enabled.enabled,true);assert.equal(r.enabled.grant.revision,r.enabled.revision);assert.equal(r.first.jobs.length,1);assert.equal(r.again.jobs.length,0);assert.equal(r.jobs.length,1);
});
test('legacy unsupported and missing timezones block only their enabled definition while disabled entries are skipped',async()=>{
 const r=await scenario(`
 $saved=btrdDefinitionSave($ctx,json_decode('${JSON.stringify(d)}',true));$review=btrdDefinitionReview($ctx,['id'=>$saved['id'],'revision'=>$saved['revision'],'action'=>'enable']);$enabled=btrdDefinitionControl($ctx,['id'=>$saved['id'],'revision'=>$saved['revision'],'action'=>'enable','token'=>$review['token']]);
 foreach(['a-disabled'=>'GMT','b-legacy'=>'GMT','c-missing'=>'Europe/Athens']as$id=>$zone){$old=$enabled;$old['id']=$id;$old['timing']['timezone']=$zone;$old['enabled']=$id!=='a-disabled';btrdStateCas($ctx,'definitions',$id,0,$old);}unlink('/usr/share/zoneinfo/Europe/Athens');
 $ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler'];$result=btrdScheduleTick($ctx,100900);return ['result'=>$result,'jobs'=>btrdStateList($ctx,'jobs'),'legacy'=>btrdStateRead($ctx,'definitions','a-disabled')];`,fixture);
 assert.equal(r.result.jobs.length,1);assert.equal(r.result.jobs[0].definition_id,'p1');assert.equal(r.jobs.length,1);
 assert.deepEqual(r.result.blocked,[{id:'b-legacy',code:'INVALID_TIMING'},{id:'c-missing',code:'TIMEZONE_UNAVAILABLE'}]);assert.equal(r.legacy.enabled,false);assert.equal(r.legacy.timing.timezone,'GMT');
});
test('definition editing preserves creation time and revokes grant; target outside reviewed scope rejected',async()=>{
 const r=await scenario(`$d=btrdDefinitionSave($ctx,json_decode('${JSON.stringify(d)}',true));$ctx['clock']=static fn()=>100100;$next=json_decode('${JSON.stringify(d)}',true);$next['revision']=$d['revision'];return [$d,btrdDefinitionSave($ctx,$next)];`,fixture);
 assert.equal(r[0].created_at,r[1].created_at);assert.equal(r[1].enabled,false);assert.equal(r[1].grant,undefined);
 await assert.rejects(call('btrdDefinitionValidate',[{...d,targets:[{id:'t',type:'local',ref:{...ref,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc'}}]}]),{code:'INVALID_SCOPE'});
});
test('external shell storage work blocks ownership and dynamic configuration is unknown',async()=>{
 const r=await call('btrdExternalParse',['/etc/btrbk.conf','include /tmp/generated/*.conf\nvolume /mnt/data\n subvolume home\n']);assert.equal(r.status,'unknown');
 const x=await call('btrdExternalParse',['/boot/config/plugins/user.scripts/scripts/backup/script','#!/bin/bash\nbtrfs subvolume snapshot -r /mnt/cache/home /mnt/cache/old\n']);assert.equal(x.status,'active');
});

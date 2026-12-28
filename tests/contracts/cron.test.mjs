import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenario,call} from '../php-runtime.mjs';
test('cron compatibility retains exact external commands and fails unregistered command before publication',async()=>{
 assert.equal((await call('btrdCronCompatible',['# header\n5 1 * * * /usr/bin/foreign\n',['5 1 * * * /usr/bin/foreign\n']])).ok,true);
 await assert.rejects(call('btrdCronCompatible',['5 1 * * * /usr/bin/unknown\n',['5 1 * * * /usr/bin/foreign\n']]),{code:'CRON_EXTERNAL_UNREGISTERED'});
});
test('failed update_cron restores previous managed source and live crontab',async()=>{
 const old='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n';
 const r=await scenario(`try{btrdCronPublish($ctx,[]);return ['unexpected'=>true];}catch(BTRDException $e){return ['code'=>$e->errorCode,'source'=>file_get_contents('/fixture/director/worker.cron'),'calls'=>count($GLOBALS['btrd_test_calls']??[])];}`,{files:{'/fixture/director/worker.cron':old,'/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':'5 1 * * * /usr/bin/foreign\n'},settings:{paths:{state:'/state',cron_source:'/fixture/director/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:[{exit:0,stdout:'5 1 * * * /usr/bin/foreign\n',stderr:''},{exit:1,stdout:'',stderr:'fixture failure'},{exit:0,stdout:'',stderr:''}]});assert.equal(r.code,'CRON_UPDATE_FAILED');assert.equal(r.source,old);
});
test('configured install publishes only its owned launcher before Unraid registers the PLG',async()=>{
 const own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n',foreign='5 1 * * * /usr/bin/foreign\n';
 const fixture={files:{'/boot/config/plugins/btrfs.director/.fixture':'fixture','/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign},settings:{paths:{cron_source:'/boot/config/plugins/btrfs.director/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:[{exit:0,stdout:foreign},{exit:0,stdout:''},{exit:0,stdout:foreign},{exit:0,stdout:''},{exit:0,stdout:foreign+own}]};
 const result=await scenario("$r=btrdCronPublish($ctx,[],true);return ['result'=>$r,'calls'=>$GLOBALS['btrd_test_calls']];",fixture);
 assert.equal(result.result.code,'CRON_PUBLISHED');assert.equal(result.calls.length,5);assert.equal(result.calls[3][1],foreign+own);
 for(const mode of ['ordinary-start','registered','foreign-change']){
  const files={...fixture.files};if(mode==='registered')files['/var/log/plugins/btrfs.director.plg']='fixture';
  const r=await scenario("try{btrdCronPublish($ctx,[],"+(mode==='ordinary-start'?'false':'true')+");return ['unexpected'=>true];}catch(BTRDException $e){return ['code'=>$e->errorCode,'calls'=>$GLOBALS['btrd_test_calls'],'owned_exists'=>is_file('/boot/config/plugins/btrfs.director/worker.cron')];}",{...fixture,files,process_results:[{exit:0,stdout:foreign},{exit:0,stdout:''},{exit:0,stdout:foreign+(mode==='foreign-change'?'2 2 * * * /bin/other\n':'')},{exit:0,stdout:''}]});
  assert.equal(r.code,mode==='foreign-change'?'CRON_EXTERNAL_CHANGED':'CRON_READBACK_FAILED');assert.equal(r.calls.length,4);assert.equal(r.calls[3][1],foreign);assert.equal(r.owned_exists,false);
 }

});
test('at boot the table is empty: the rebuild brings in the saved lines of other plugins, and only those are accepted',async()=>{
 const own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n',foreign='5 1 * * * /usr/bin/foreign\n',other='7 7 * * * /usr/bin/not-saved\n';
 const fixture=results=>({files:{'/boot/config/plugins/btrfs.director/.fixture':'fixture','/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign},settings:{paths:{cron_source:'/boot/config/plugins/btrfs.director/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:results.map(stdout=>({exit:0,stdout,stderr:''}))});
 const publish="try{$r=btrdCronPublish($ctx,[],true)['code'];}catch(BTRDException $e){$r=$e->errorCode;}return ['code'=>$r,'calls'=>$GLOBALS['btrd_test_calls']];";
 const boot=await scenario(publish,fixture(['','',foreign,'',foreign+own]));
 assert.equal(boot.code,'CRON_PUBLISHED');assert.equal(boot.calls[3][1],foreign+own);
 const unknown=await scenario(publish,fixture(['','',foreign+other,'']));
 assert.equal(unknown.code,'CRON_EXTERNAL_CHANGED');assert.equal(unknown.calls.at(-1)[1],foreign,'the saved line of the other plugin stays');
 const lost=await scenario(publish,fixture([foreign,'','','']));
 assert.equal(lost.code,'CRON_EXTERNAL_CHANGED');assert.equal(lost.calls.at(-1)[1],foreign);
});
test('a rebuild that failed or cannot be read back never leaves the lines of other plugins out',async()=>{
 const foreign='5 1 * * * /usr/bin/foreign\n',own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n';
 const file='/boot/config/plugins/btrfs.director/worker.cron',ok={exit:0,stdout:'',stderr:''},bad={exit:1,stdout:'',stderr:'fixture'};
 const run=(call,results,present)=>scenario("try{"+call+";$r='unexpected';}catch(BTRDException $e){$r=$e->errorCode;}return ['code'=>$r,'calls'=>$GLOBALS['btrd_test_calls']];",{files:{[present?file:'/boot/config/plugins/btrfs.director/.fixture']:present?own:'fixture','/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign},settings:{paths:{cron_source:file,cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:results});
 for(const [call,present,results,code] of [
  ['btrdCronPublish($ctx,[],true)',false,[ok,ok,bad,ok],'CRON_READBACK_FAILED'],
  ['btrdCronPublish($ctx,[],true)',false,[ok,bad,ok],'CRON_UPDATE_FAILED'],
  ['btrdCronRemove($ctx)',true,[ok,ok,bad,ok],'CRON_EXTERNAL_CHANGED'],
 ]){const out=await run(call,results,present);assert.equal(out.code,code);assert.equal(out.calls.at(-1)[1],foreign,call);}
});

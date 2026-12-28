import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario,call} from '../php-runtime.mjs';
const own='# BTRFS Director owned queue launcher; definitions remain disabled until reviewed\n* * * * * /usr/bin/php /usr/local/emhttp/plugins/btrfs.director/scripts/btrd-protection.php >/dev/null 2>&1\n';
const foreign='5 1 * * * /usr/bin/foreign\n';
const fixture=responses=>({files:{'/fixture/director/worker.cron':own,'/fixture/update_cron':'#!/bin/bash\n','/fixture/external.cron':foreign},settings:{paths:{cron_source:'/fixture/director/worker.cron',cron_sources:['/fixture/external.cron'],cron_updater:'/fixture/update_cron'}},process_results:responses});
test('lifecycle removes only its verified cron launcher and preserves external live entries',async()=>{
 const r=await scenario("$r=btrdCronRemove($ctx);return ['result'=>$r,'owned_exists'=>is_file('/fixture/director/worker.cron'),'external'=>file_get_contents('/fixture/external.cron')];",fixture([{exit:0,stdout:foreign+own},{exit:0,stdout:''},{exit:0,stdout:foreign}]));assert.equal(r.result.ok,true);assert.equal(r.owned_exists,false);assert.equal(r.external,foreign);
});
test('lifecycle refuses foreign cron source and rolls back failed removal publication',async()=>{
 const f=fixture([]);f.files['/fixture/director/worker.cron']='* * * * * /bin/foreign\n';await assert.rejects(call('btrdCronRemove',[{$ctx:true}],f),{code:'CRON_OWNERSHIP_UNKNOWN'});
 const r=await scenario("try{btrdCronRemove($ctx);}catch(BTRDException $e){return ['code'=>$e->errorCode,'source'=>file_get_contents('/fixture/director/worker.cron')];}return [];",fixture([{exit:0,stdout:foreign+own},{exit:1,stdout:''},{exit:0,stdout:''}]));assert.equal(r.code,'CRON_UPDATE_FAILED');assert.equal(r.source,own);
});
test('fixed system-tool resolution accepts protected canonical symlinks and rejects mutable ancestors',async()=>{
 const ok=await scenario("chmod('/usr/lib/perl/perl5',0755);symlink('/usr/lib/perl/perl5','/usr/bin/perl');return btrdTrustedRuntimeBinary('/usr/bin/perl');",{files:{'/usr/lib/perl/perl5':'fixture','/usr/bin/.fixture':'fixture'}});assert.equal(ok,'/usr/lib/perl/perl5');
 await assert.rejects(scenario("chmod('/usr/lib/perl',0777);chmod('/usr/lib/perl/perl5',0755);symlink('/usr/lib/perl/perl5','/usr/bin/perl');return btrdTrustedRuntimeBinary('/usr/bin/perl');",{files:{'/usr/lib/perl/perl5':'fixture','/usr/bin/.fixture':'fixture'}}),{code:'STATE_UNAVAILABLE'});
});

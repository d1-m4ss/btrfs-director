import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';
const settings={schema:1,helper_sha256:'a'.repeat(64),capabilities:{snapshot:true}};
test('settings with malformed helper digest or capability types are refused',async()=>{
 for(const change of [{helper_sha256:'bad'},{capabilities:'yes'},{capabilities:{snapshot:'yes'}}])await assert.rejects(scenario("chmod('/fixture/settings.json',0600);return btrdSettingsRead('/fixture/settings.json');",{files:{'/fixture/settings.json':JSON.stringify({...settings,...change})}}),{code:'SETTINGS_SCHEMA'});
});
test('production job admission requires a protected current-boot readiness proof after completed startup',async()=>{
 const fixture={files:{'/var/lib/btrfs.director/run/.fixture':'fixture','/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'},settings:{paths:{state:'/state',run:'/var/lib/btrfs.director/run'},helper_sha256:'a'.repeat(64)}};
 const result=await scenario("chmod('/var/lib/btrfs.director/.owner',0600);$before=null;try{$g=btrdLifecycleSharedEnter($ctx);btrdLifecycleSharedLeave($g);}catch(BTRDException $e){$before=$e->errorCode;}btrdRuntimeMarkReady($ctx);$ready=btrdRuntimeReady($ctx);$g=btrdLifecycleSharedEnter($ctx);btrdLifecycleSharedLeave($g);$mode=fileperms('/var/lib/btrfs.director/.ready')&0777;file_put_contents('/proc/sys/kernel/random/boot_id','cccccccc-cccc-cccc-cccc-cccccccccccc');$changed=btrdRuntimeReady($ctx);btrdRuntimeInvalidate();return ['before'=>$before,'ready'=>$ready,'mode'=>$mode,'changed_boot_ready'=>$changed,'invalidated'=>btrdRuntimeReady($ctx)];",fixture);
 assert.deepEqual(result,{before:'RUNTIME_NOT_READY',ready:true,mode:0o600,changed_boot_ready:false,invalidated:false});
});

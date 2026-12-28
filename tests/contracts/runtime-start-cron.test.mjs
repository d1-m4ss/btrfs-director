import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime} from '../php-runtime.mjs';

// The WASM runtime has no Linux platform, installed manifest or update_cron: the last one makes every publication fail.
async function start(script){
  const php=await runtime();try{
    const path='/app/src/include/BTRDRuntime.php';
    php.writeFile(path,php.readFileAsText(path).replace('function btrdInstalledRuntime(','function fixtureInstalledRuntime(').replace('function btrdPlatformCapabilities(','function fixturePlatform(')
      +"\nfunction btrdInstalledRuntime(): array {return['paths'=>[],'clock'=>static fn()=>time(),'native_helper'=>'/helper','helper_sha256'=>hash('sha256','verified'),'capabilities'=>[],'process'=>$GLOBALS['ctx']['process']];}\nfunction btrdPlatformCapabilities(array $base): array {return['snapshot'=>true];}\n");
    const rebind='/app/src/include/BTRDRebind.php';
    php.writeFile(rebind,php.readFileAsText(rebind).replace('function btrdRefreshRuntimeDefinitions(','function fixtureRefresh(')+"\nfunction btrdRefreshRuntimeDefinitions(array $ctx,?array $only=null,array &$current=[]): array {return['updated'=>[],'blocked'=>[]];}\n");
    const fixture={files:{'/helper':'verified','/boot/config/plugins/.fixture':'','/proc/self/mountinfo':'1 0 0:2 / / rw - rootfs rootfs rw\n25 1 8:1 / /boot rw - vfat /dev/sda1 rw\n'},process_results:[{exit:0,stdout:''}],script};
    php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture}));
    const reply=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(reply.text);assert.equal(parsed.error,undefined,reply.text);return parsed.result;
  }finally{php.exit();}
}

test('a launcher that only notifications need and cannot be published is reported; Director still starts',async()=>{
  const out=await start(`$start=btrdRuntimeStart();return ['code'=>$start['code'],'warning'=>$start['warning']??null,'calls'=>array_map(static fn($call)=>[$call[0][0],$call[0][4]],$GLOBALS['btrd_test_calls'])];`);
  assert.equal(out.code,'READY');
  assert.match(out.warning,/Notifications are not running\. .*cron updater is unavailable/);
  assert.deepEqual(out.calls,[['/usr/local/emhttp/webGui/scripts/notify','BTRFS Director notifications are not running']]);
});

test('with an enabled schedule the same failure still fails the start and leaves Director paused',async()=>{
  const out=await start(`btrdRuntimeStart();$ctx=btrdLoadContext(btrdRuntimeAuth());btrdStateWrite($ctx,'definitions','a',['id'=>'a','schema'=>1,'enabled'=>true]);
    $code=null;try{btrdRuntimeStart();}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'status'=>btrdRuntimeStatus()['code']];`);
  assert.deepEqual(out,{code:'CRON_UNAVAILABLE',status:'STOPPED'});
});

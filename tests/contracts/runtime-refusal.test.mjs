import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime} from '../php-runtime.mjs';
test('upgrade refused for queued jobs preserves the valid per-boot readiness proof and queued state',async()=>{
 const php=await runtime();try{
  let source;
  source=php.readFileAsText('/app/src/include/BTRDApplication.php');php.writeFile('/app/src/include/BTRDApplication.php',source.replace('function btrdLoadContext(','function fixtureOriginalLoadContext(')+'\nfunction btrdLoadContext(array $auth,string $path): array {return $GLOBALS["ctx"];}\n');
  const fixture={files:{'/fixture/settings.json':JSON.stringify({schema:1,helper_sha256:'a'.repeat(64),capabilities:{}}),'/var/lib/btrfs.director/run/.fixture':'fixture','/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'},settings:{paths:{state:'/state',run:'/var/lib/btrfs.director/run'},helper_sha256:'a'.repeat(64)},script:`chmod('/var/lib/btrfs.director/.owner',0600);chmod('/fixture/settings.json',0600);mkdir('/var/lib/btrfs.director/run/runtime',0700);btrdRuntimeMarkReady($ctx);$before=btrdRuntimeReady($ctx);btrdStateWrite($ctx,'jobs','queued',['schema'=>1,'state'=>'queued']);$code=null;try{btrdRuntimeStop('/fixture/settings.json',true);}catch(BTRDException $e){$code=$e->errorCode;}return ['before'=>$before,'code'=>$code,'after'=>btrdRuntimeReady($ctx),'stop'=>btrdStateReadOptional($ctx,'runtime','stop'),'queued'=>btrdStateRead($ctx,'jobs','queued')['state']];`};
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture}));const out=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(out.text);assert.deepEqual(parsed.result,{before:true,code:'UPGRADE_BUSY',after:true,stop:null,queued:'queued'},out.text+out.errors);
 }finally{php.exit();}
});

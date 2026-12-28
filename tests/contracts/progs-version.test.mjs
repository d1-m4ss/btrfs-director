import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runtime,scenario} from '../php-runtime.mjs';
const tested=JSON.parse(readFileSync('packaging/dependencies.json','utf8')).supported_btrfs_progs;
const record='/var/lib/btrfs.director/.btrfs-progs';
const entry=(files={})=>scenario(`return btrdCapabilities($ctx)['btrfs-progs']??null;`,{files:{'/var/lib/btrfs.director/.fixture':'',...files}});

test('the tested btrfs-progs versions of the package and of the runtime are the same list',async()=>{
 assert.deepEqual(await scenario('return BTRD_TESTED_PROGS;'),tested);
});
test('a tested version gives no notice, any patch of it included',async()=>{
 for(const version of ['btrfs-progs v7.1','btrfs-progs v7.1.1','btrfs-progs v6.14','btrfs-progs v7.3'])assert.equal(await entry({[record]:version}),null,version);
});
test('an untested or unreadable version is a notice in the capability list, and no feature is switched off',async()=>{
 const why='Nothing is switched off; if a result looks wrong, check it with the btrfs command.';
 assert.deepEqual(await entry({[record]:'btrfs-progs v6.6.3'}),{available:false,reason:'btrfs-progs 6.6.3 has not been tested with BTRFS Director (tested: 6.14, 7.1, 7.3). '+why});
 assert.deepEqual(await entry({[record]:'garbage'}),{available:false,reason:'The version of btrfs-progs could not be read (tested: 6.14, 7.1, 7.3). '+why});
 const features=files=>scenario(`$all=btrdCapabilities($ctx);unset($all['btrfs-progs']);return $all;`,{files:{'/var/lib/btrfs.director/.fixture':'',...files},capabilities:{scrub:true}});
 assert.deepEqual(await features({[record]:'btrfs-progs v6.6.3'}),await features({}));
});
test('before a start has read the version nothing is claimed',async()=>{
 assert.equal(await entry(),null);
});

// The WASM runtime is no CLI and has no installed package: the lifecycle runs with those parts replaced.
async function lifecycle(action,fixtureRoot=null){
 const php=await runtime();try{
  const path='/app/src/include/BTRDLifecycle.php';
  php.writeFile(path,php.readFileAsText(path).replace("PHP_SAPI!=='cli'||!function_exists('posix_geteuid')||posix_geteuid()!==0",'false')
   .replace('function btrdInstalledManifest(','function fixtureManifest(').replace('function btrdLifecyclePaths(','function fixturePaths(').replace('function btrdLifecyclePreflight(','function fixturePreflight(').replace('function btrdLifecycleRun(','function fixtureRun(')
   +`\nfunction btrdInstalledManifest(string $base): array {return['version'=>'1'];}\nfunction btrdLifecyclePaths(?string $root=null): array {return['base'=>'/base','settings'=>'/none'];}\nfunction btrdLifecyclePreflight(string $base): array {return btrdOutcome(true,'PREFLIGHT_VERIFIED',['runtime_versions'=>['btrfs'=>"btrfs-progs v6.6.3\\n-EXPERIMENTAL\\n"]]);}\nfunction btrdLifecycleRun(array $argv,int $seconds=60): array {return['exit'=>0,'stdout'=>'{"ok":true}'];}\n`);
  php.writeFile('/app/request.json',JSON.stringify({name:'test-script',args:[],fixture:{files:{'/var/lib/btrfs.director/.owner':'btrfs.director:runtime:1\n'},
   script:`chmod('/var/lib/btrfs.director',0700);chmod('/var/lib/btrfs.director/.owner',0600);btrdLifecycleAct('${action}',${fixtureRoot===null?'null':`'${fixtureRoot}'`});return is_file('${record}')?file_get_contents('${record}'):null;`}}));
  const reply=await php.run({scriptPath:'/app/php-runner.php'});const parsed=JSON.parse(reply.text);assert.equal(parsed.error,undefined,reply.text);return parsed.result;
 }finally{php.exit();}
}
test('install, start and resume note the version; other actions and a disposable fixture do not',async()=>{
 for(const action of ['install','start','resume'])assert.equal(await lifecycle(action),'btrfs-progs v6.6.3',action);
 for(const action of ['preflight','stop','status','upgrade','remove'])assert.equal(await lifecycle(action),null,action);
 assert.equal(await lifecycle('start','/fixture-root'),null);
});

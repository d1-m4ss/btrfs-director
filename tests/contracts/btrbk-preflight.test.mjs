import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {call,scenario} from '../php-runtime.mjs';

const token=p=>Buffer.from(p).toString('base64url');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',boot='dddddddd-dddd-dddd-dddd-dddddddddddd',helper='verified helper';
const reply=(operation,data)=>({schema:1,ok:true,operation,data});
const sourceRow={fsid:A,uuid:'11111111-1111-4111-8111-111111111111',subvol_id:'256',path_token:token('data'),ro:false,name:'data'};
const namespaceRow={fsid:A,uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'300',path_token:token('.btrfs-director/snapshots/p1'),ro:false,name:'.btrfs-director/snapshots/p1'};
const identity=(uuid,id)=>reply('identity',{identity:{fsid:A,uuid,subvol_id:id,mount_id:'31',ino:'256',ro:false}});
const scan=rows=>[identity('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','5'),reply('list',{complete:true,subvolumes:rows})];
const output=(exit,text)=>reply('btrbk',{exit,output_base64:Buffer.from(text).toString('base64')});
const fixture=process_results=>({files:{'/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n','/app/src/vendor/btrbk/btrbk':readFileSync('src/vendor/btrbk/btrbk','utf8')},settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')},process_results});
const run=(rows,results,{extra='[]',setup='',files={}}={})=>scenario(`
 ${setup}
 $inventory=btrdInventory($ctx);$source=null;foreach($inventory['filesystems'][0]['subvolumes']as$row)if($row['ref']['uuid']==='${sourceRow.uuid}')$source=$row['ref'];
 btrdStateCas($ctx,'definitions','p1',0,${extra}+['schema'=>1,'id'=>'p1','revision'=>1,'name'=>'Apps','kind'=>'policy','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7]]);
 $before=btrdStateRead($ctx,'definitions','p1');$GLOBALS['btrd_test_calls']=[];
 $result=btrdBtrbkPreflight($ctx,'p1');
 $requests=array_map(static fn($call)=>json_decode($call[1],true),$GLOBALS['btrd_test_calls']);
 return['result'=>$result,'operations'=>array_column($requests,'operation'),'modes'=>array_values(array_filter(array_map(static fn($r)=>$r['payload']['mode']??null,$requests))),'unchanged'=>btrdStateRead($ctx,'definitions','p1')===$before];
`,{...fixture(results),files:{...fixture(results).files,...files},settings:{...fixture(results).settings,paths:{hooks:'/hooks'}}});

test('the two read-only modes build the same configuration as a run',async()=>{
 const definition={id:'d1',source:{alias:'source/0'},targets:[]};
 const snapshot=await call('btrdBtrbkConfig',[definition,'snapshot']);
 for(const mode of ['check-config','dry-run'])assert.equal(await call('btrdBtrbkConfig',[definition,mode]),snapshot);
});
test('before the first run btrbk checks the configuration only and nothing is created',async()=>{
 const r=await run([sourceRow],[...scan([sourceRow]),...scan([sourceRow]),output(0,'volume /btrd/source/0\n')]);
 assert.deepEqual(r.modes,['check-config']);assert.ok(!r.operations.includes('mkdir-private'));assert.equal(r.unchanged,true);
 assert.equal(r.result.config_check.ok,true);assert.equal(r.result.dry_run,null);
 assert.match(r.result.not_run,/snapshot folder does not exist yet/);assert.match(r.result.config,/subvolume \.\n/);
});
test('a rejected configuration is reported with the words of btrbk and no dry run',async()=>{
 const r=await run([sourceRow],[...scan([sourceRow]),...scan([sourceRow]),output(2,'ERROR: Parse error in "/tmp/btrbk.conf" line 3\n')]);
 assert.equal(r.result.config_check.ok,false);assert.match(r.result.config_check.output,/Parse error/);assert.equal(r.result.dry_run,null);
});
test('with the snapshot folder present btrbk reports what a run would do',async()=>{
 const raw=`format="transaction" time='1' localtime='x' type='snapshot' status='dryrun_success' duration='' target_url='/btrd/snapshots/p1/btrd_p1.20261226T0100+0000' source_url='/btrd/source/0' parent_url='' message=''\n`;
 const rows=[sourceRow,namespaceRow];
 const r=await run(rows,[...scan(rows),...scan(rows),identity(namespaceRow.uuid,'300'),output(0,'volume /btrd/source/0\n'),output(0,raw)]);
 assert.deepEqual(r.modes,['check-config','dry-run']);assert.equal(r.result.dry_run.ok,true);
 assert.deepEqual(r.result.dry_run.actions,[{type:'snapshot',status:'dryrun_success',target:'/btrd/snapshots/p1/btrd_p1.20261226T0100+0000',source:'/btrd/source/0',message:''}]);
 assert.equal(r.result.not_run,null);assert.ok(!r.operations.includes('mkdir-private'));
});
test('what btrbk does not run is listed: the cleanup by Director and the hooks with what would stop a run',async()=>{
 const extra="['cleanup'=>true,'hooks'=>['pre'=>'pre.sh','post'=>'post.sh','timeout'=>30]]";
 const r=await run([{...sourceRow,ro:true}],[...scan([{...sourceRow,ro:true}]),...scan([{...sourceRow,ro:true}]),output(0,'volume /btrd/source/0\n')],{extra,files:{'/hooks/pre.sh':'echo\n'},setup:"chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);"});
 assert.equal(r.result.cleanup,true);
 assert.deepEqual(r.result.hooks,[{phase:'pre',name:'pre.sh'},{phase:'post',name:'post.sh'}]);
 assert.equal(r.result.problems.length,2);
 assert.match(r.result.problems[0],/source subvolume is read-only/);assert.match(r.result.problems[1],/post\.sh is not in/);
});
// An SSH receiver that is off: the helper is ended at the web request limit, before ssh itself gives up.
test('a receiver that does not answer leaves the result of the configuration check',async()=>{
 const key='-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n';
 const blob=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,7)]).toString('base64');
 const setup=`btrdStateCas($ctx,'credentials','c1',0,btrdCredentialValidate(['id'=>'c1','name'=>'Backup','host'=>'backup.example.test','port'=>22,'user'=>'btrd','known_hosts'=>'backup.example.test ssh-ed25519 ${blob}','private_key'=>${JSON.stringify(key)}]));
  $real=$ctx['process'];$ctx['process']=static function(...$args)use($real){$request=json_decode($args[1],true);
  if(($request['operation']??null)==='diagnostics')return['exit'=>0,'stderr'=>'','stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>'diagnostics','data'=>['schema'=>1,'complete'=>true,'readonly'=>false,'spaces'=>[],'devices'=>[],'maintenance'=>[],'counters_reset'=>false,'fsid'=>'${A}','platform'=>['known'=>true,'kernel'=>'6.12.54-Unraid','btrfs_progs'=>'btrfs-progs v6.14']]])];if(($request['operation']??null)==='ssh-query'||($request['payload']['mode']??null)==='dry-run')throw new BTRDException('PROCESS_LIMIT','Native helper exceeded execution limit');return$real(...$args);};`;
 const rows=[sourceRow,namespaceRow];
 for(const stream of ['v1','v2']){
  const r=await run(rows,[...scan(rows),...scan(rows),identity(namespaceRow.uuid,'300'),output(0,'volume /btrd/source/0\n')],{setup,extra:`['targets'=>[['id'=>'remote','type'=>'ssh','credential_id'=>'c1']],'send_stream'=>'${stream}']`});
  assert.equal(r.result.config_check.ok,true,stream);assert.equal(r.result.dry_run,null,stream);assert.match(r.result.not_run,/receiver remote did not answer|btrbk did not finish the dry run/,stream);
  if(stream==='v2')assert.equal(r.result.streams[0].reason,'Receiver: it did not answer.');
 }
});
// What a replication run refuses before or after btrbk: the check names it, btrbk's own dry run does not know it.
const extraRow=(n,path,more={})=>({fsid:A,uuid:`${n}`.repeat(8)+'-'+`${n}`.repeat(4)+'-4'+`${n}`.repeat(3)+'-8'+`${n}`.repeat(3)+'-'+`${n}`.repeat(12),subvol_id:String(300+n),path_token:token(path),ro:true,name:path,...more});
test('a foreign snapshot in the folder and an unverified copy on the receiver are named',async()=>{
 const foreign=extraRow(4,'.btrfs-director/snapshots/p1/btrd_p1.20261225T0100',{parent_uuid:sourceRow.uuid});
 const backup=extraRow(5,'backup',{ro:false}),receives=extraRow(6,'.btrfs-director/receives/r1',{ro:false}),copy=extraRow(7,'.btrfs-director/receives/r1/btrd_p1.20261224T0100');
 const rows=[sourceRow,namespaceRow,foreign,backup,receives,copy],ids=Object.fromEntries([namespaceRow,receives].map(row=>[row.uuid,{fsid:A,uuid:row.uuid,subvol_id:row.subvol_id,mount_id:'31',ino:'256',ro:false}]));
 const r=await scenario(`
  $ids=json_decode('${JSON.stringify(ids)}',true);
  $ctx['process']=static function(array $argv,string $input='')use($ids){$request=json_decode($input,true);$op=$request['operation'];
   $identity=['fsid'=>'${A}','uuid'=>'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','subvol_id'=>'5','mount_id'=>'31','ino'=>'256','ro'=>false];foreach($ids as$uuid=>$row)if(str_contains($input,$uuid))$identity=$row;
   $data=match($op){'identity'=>['identity'=>$identity],'list'=>['complete'=>true,'subvolumes'=>json_decode('${JSON.stringify(rows)}',true)],'btrbk'=>['exit'=>0,'output_base64'=>''],default=>[]};
   return['exit'=>0,'stderr'=>'','stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data])];};
  $refs=[];foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)$refs[$row['ref']['uuid']]=$row['ref'];$source=$refs['${sourceRow.uuid}'];
  btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'id'=>'p1','revision'=>1,'name'=>'Apps','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'targets'=>[['id'=>'r1','type'=>'local','ref'=>$refs['${backup.uuid}']]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7]]);
  return btrdBtrbkPreflight($ctx,'p1')['problems'];`,fixture([]));
 assert.equal(r.length,2,JSON.stringify(r));
 assert.match(r[0],/snapshot folder holds .*btrd_p1\.20261225T0100.*does not own/);
 assert.match(r[1],/receiver r1.*unverified copy, .*btrd_p1\.20261224T0100/);
});
test('a read-only SSH receiver is named',async()=>{
 const listing={alias:'targets/remote',complete:true,subvolumes:[],identity:{fsid:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',uuid:'99999999-9999-4999-8999-999999999999',subvol_id:'400',mount_id:'40',ino:'256',ro:false}};
 const key='-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n';
 const blob=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,7)]).toString('base64');
 const setup=`$saved=btrdStateCas($ctx,'credentials','c1',0,btrdCredentialValidate(['id'=>'c1','name'=>'Backup','host'=>'backup.example.test','port'=>22,'user'=>'btrd','known_hosts'=>'backup.example.test ssh-ed25519 ${blob}','private_key'=>${JSON.stringify(key)}]));
  $listing=json_decode('${JSON.stringify(listing)}',true);$target=btrdSshTargetAuthority(btrdCredentialFiles($ctx,'c1'),'remote',$listing);$listing['identity']['ro']=true;
  $real=$ctx['process'];$ctx['process']=static function(...$args)use($real,$listing){$request=json_decode($args[1],true);
  if(($request['operation']??null)==='ssh-query')return['exit'=>0,'stderr'=>'','stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>'ssh-query','data'=>['exit'=>0,'output_base64'=>base64_encode(json_encode(['schema'=>1,'ok'=>true,'data'=>$listing]))]])];return$real(...$args);};`;
 const rows=[sourceRow,namespaceRow];
 const r=await run(rows,[...scan(rows),...scan(rows),identity(namespaceRow.uuid,'300'),output(0,'volume /btrd/source/0\n'),output(0,'')],{setup,extra:"['kind'=>'replication','targets'=>[$target]]"});
 assert.equal(r.result.problems.length,1,JSON.stringify(r.result.problems));assert.match(r.result.problems[0],/receiver remote.*writable private subvolume/);
});
// The helper keeps what ssh says apart from the answer and hands it over only when the query fails.
const failed=async(exit,text)=>{
 const key='-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n';
 const blob=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,7)]).toString('base64');
 const said=Buffer.from(text).toString('base64');
 return scenario(`
  btrdStateCas($ctx,'credentials','c1',0,btrdCredentialValidate(['id'=>'c1','name'=>'Backup','host'=>'backup.example.test','port'=>22,'user'=>'btrd','known_hosts'=>'backup.example.test ssh-ed25519 ${blob}','private_key'=>${JSON.stringify(key)}]));
  $inventory=btrdInventory($ctx);$root=btrdObjectRoot(btrdCurrentRef($ctx,$inventory['filesystems'][0]['subvolumes'][0]['ref']));
  $real=$ctx['process'];$ctx['process']=static function(...$args)use($real){$request=json_decode($args[1],true);
  if(($request['operation']??null)==='ssh-query')return['exit'=>0,'stderr'=>'','stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>'ssh-query','data'=>['exit'=>${exit},'output_base64'=>'','messages_base64'=>'${said}']])];return$real(...$args);};
  try{btrdSshQuery($ctx,btrdCredentialFiles($ctx,'c1'),[$root],'list');return'ran';}catch(BTRDException$error){return[$error->errorCode,$error->getMessage()];}
 `,{...fixture([...scan([sourceRow]),...scan([sourceRow])]),settings:fixture([]).settings});
};
test('a failed receiver query says what ssh said',async()=>{
 const r=await failed(255,'ssh: connect to host backup.example.test port 22: No route to host\r\n');
 assert.equal(r[0],'SSH_QUERY_FAILED');assert.match(r[1],/Pinned receiver query failed: .*No route to host/);
});
// At LogLevel ERROR ssh says nothing about a connection that is closed, reset or times out.
test('a failed receiver query without a word from ssh says so, with the exit code',async()=>{
 assert.equal((await failed(255,''))[1],'Pinned receiver query failed: the connection was closed without an explanation (exit code 255)');
 assert.equal((await failed(1,''))[1],'Pinned receiver query failed: the receiver command ended without an explanation (exit code 1)');
});
test('the check is an authenticated read with an exact definition ID',async()=>{
 const auth={authenticated:true,method:'POST',csrf_valid:true,session_id:'preflight'};
 for(const query of [{},{id:'../p1'},{id:'p1',revision:1}])await assert.rejects(call('btrdHttpRead',['btrbk_preflight',query,{$ctx:true}],{settings:{auth}}),{code:'INVALID_INPUT'});
 assert.match(readFileSync('src/backend/BTRDApi.php','utf8'),/\$reads=\[[^;]*'btrbk_preflight'/);
});

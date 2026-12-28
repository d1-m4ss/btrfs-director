// The log of a hook never decides about the snapshot, and it does not keep the passwords a script printed.
import assert from 'node:assert/strict';
import test from 'node:test';
import {call,scenario} from '../php-runtime.mjs';

const settings={paths:{hooks:'/hooks'}};
const fixture={files:{'/hooks/pre.sh':'echo pre\n'},settings};
// $output is PHP that builds what the hook printed; the run is recorded the way a job checkpoint records it.
const printed=output=>`
chmod('/hooks',0700);chmod('/hooks/pre.sh',0600);$out=[];
foreach(${output} as$text){$ctx['process']=static fn()=>['exit'=>0,'stdout'=>$text,'stderr'=>''];$kept=null;
 $made=btrdHooksAround($ctx,['pre'=>'pre.sh','timeout'=>30],'/mnt/pool/app',static fn()=>'made',function($name,$run)use(&$kept){if($name==='hook-pre')$kept=btrdJournalEvidence($run);});
 json_encode($kept,JSON_THROW_ON_ERROR);$out[]=['result'=>$made['result'],'bytes'=>strlen($kept['log']),'tail'=>substr($kept['log'],-12),'head'=>substr($kept['log'],0,12)];}
return$out;`;
const run=output=>scenario(printed(output),fixture);

test('Russian output cut at any byte stays valid text and the snapshot is taken',async()=>{
 const runs=await run(`array_map(static fn($n)=>str_repeat('я',5000).str_repeat('x',$n),range(0,3))`);
 assert.equal(runs.length,4);
 for(const [n,r] of runs.entries()){assert.equal(r.result,'made');assert.ok(r.bytes<=4096,String(r.bytes));assert.ok(r.tail.endsWith('я'+'x'.repeat(n)));assert.ok(r.head.startsWith('я'),r.head);}
});
test('four-byte characters and binary output do not stop the run either',async()=>{
 const runs=await run(`[str_repeat("\\u{1F600}",3000).'ab',str_repeat("\\xff\\x00\\x80\\xc3",4000),"\\x80\\x81 ok"]`);
 for(const r of runs){assert.equal(r.result,'made');assert.ok(r.bytes<=4096,String(r.bytes));}
 assert.ok(runs[2].tail.endsWith(' ok'));
});
test('a long journal string is cut between characters',async()=>{
 const kept=await scenario(`return[json_encode(btrdJournalEvidence(['log'=>'a'.str_repeat('я',4000)]),JSON_THROW_ON_ERROR)!==false,strlen(btrdRedact('a'.str_repeat('я',4000)))];`,fixture);
 assert.equal(kept[0],true);assert.ok(kept[1]<=4096);
});

const secrets=['PGPASSWORD=S3cret','export MYSQL_ROOT_PASSWORD="S3cret two"','MYSQL_PWD=S3cret','API_TOKEN: S3cret','AWS_SECRET_ACCESS_KEY=S3cret','mysql -uroot -pS3cret db','postgres://u:S3cret@h:5432/db','redis://:S3cret@h','rsync u:S3cret@host:/x','pg_dump --password S3cret db','{"password": "S3cret"}'];
test('passwords printed by a hook are not stored',async()=>{
 const logs=await call('btrdHookMask',[secrets.join('\n')]);
 assert.doesNotMatch(logs,/S3cret/,logs);
 assert.match(logs,/postgres:\/\/u:\[REDACTED\]@h:5432\/db/);assert.match(logs,/mysql -uroot -p\[REDACTED\] db/);
 const plain='Stopped 3 containers in 4s\nmkdir -p /mnt/pool/app\ncp -a --parents x y\nhttps://host:8080/path ready';
 assert.equal(await call('btrdHookMask',[plain]),plain);
 const runs=await run(`[implode("\\n",['PGPASSWORD=S3cret','mysql -pS3cret'])]`);
 assert.doesNotMatch(runs[0].head+runs[0].tail,/S3cret/);
});

test('the forms of curl, headers and odd passwords are masked too, the whole password',async()=>{
 for(const line of ['curl -u admin:S3cret https://h/x','curl --user admin:S3cret h','curl --user=admin:S3cret h',"curl -u 'admin:S3cret two' h",'curl -uadmin:S3cret h',
  'Authorization: Bearer S3cretS3cretS3cret','Authorization: Basic S3cret==','-H "authorization: S3cret"','got Bearer S3cretS3cretS3cret back',
  'password=abc,S3cret','u:p@S3cret@host.example','postgres://u:pa/S3cret@h:5432/db','https://u:p@S3cret@h/x'])
  assert.doesNotMatch(await call('btrdHookMask',[line]),/S3cret/,line);
 const plain='id -u\nsort -u names\nuseradd -u 99 nobody\nBasic configuration loaded\nhttps://host:8080/a@b ready\ngit@github.com:owner/repo.git';
 assert.equal(await call('btrdHookMask',[plain]),plain);
});
test('a password after -p of a login and the value of a cookie are masked',async()=>{
 for(const line of ['docker login -u admin -p S3cret registry.example','+ sshpass -p S3cret ssh root@host','sshpass -p \'two S3cret\' ssh h','podman login -p "S3cret" h',
  'Cookie: session=S3cret; other=S3cret','< Set-Cookie: id=S3cret; Path=/',"curl -H 'Cookie: sid=S3cret' https://h/x"])
  assert.doesNotMatch(await call('btrdHookMask',[line]),/S3cret/,line);
 const plain='mkdir -p /mnt/pool/app\ncp -p source target\nlogin failed, retry\ndocker compose -p project up';
 assert.equal(await call('btrdHookMask',[plain]),plain);
});

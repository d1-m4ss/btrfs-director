import {test} from 'node:test';import assert from 'node:assert/strict';import {call,scenario} from '../php-runtime.mjs';
const key=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,1)]).toString('base64');
const input={id:'backup',name:'Backup',host:'backup.example.test',port:22,user:'btrd',known_hosts:'backup.example.test ssh-ed25519 '+key,private_key:'-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n'};
test('credentials reject SSH option/host injection and mismatched host key before writes',async()=>{
 for(const bad of [{host:'-oProxyCommand=evil'},{user:'root;evil'},{known_hosts:'other.example.test ssh-ed25519 '+key},{known_hosts:'@cert-authority *.test ssh-ed25519 '+key}])await assert.rejects(call('btrdCredentialValidate',[{...input,...bad}]),{code:'INVALID_CREDENTIAL'});
 const valid=await call('btrdCredentialValidate',[input]);assert.match(valid.fingerprint,/^SHA256:/);
});
test('credential save returns public fingerprint only and key remains in private state',async()=>{
 const r=await scenario(`$saved=btrdCredentialWrite($ctx,json_decode('${JSON.stringify(input).replaceAll("'","\\'")}',true));return ['public'=>$saved,'mode'=>fileperms('/state/credentials/backup.json')&0777,'stored'=>btrdStateRead($ctx,'credentials','backup')['private_key']];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'test'}}});assert.equal(r.mode,0o600);assert.equal(r.public.private_key,undefined);assert.equal(r.stored,input.private_key);
});
test('credential preview materializes only ephemeral RAM files and never creates persistent ssh state',async()=>{
 const r=await scenario(`$saved=btrdCredentialWrite($ctx,json_decode('${JSON.stringify(input).replaceAll("'","\\'")}',true));$cleanup=[];$files=btrdCredentialFilesPreview($ctx,'backup',$cleanup);$state_ssh=is_dir('/state/ssh');$temp_key=is_file($files['private_key_path']);$temp_dir=dirname($files['private_key_path']);foreach($cleanup as$d){@unlink($d.'/key');@unlink($d.'/known_hosts');@rmdir($d);}return ['state_ssh'=>$state_ssh,'temp_key'=>$temp_key,'removed'=>!is_dir($temp_dir),'path'=>$files['private_key_path']];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'test'}}});
 assert.equal(r.state_ssh,false);assert.equal(r.temp_key,true);assert.equal(r.removed,true);assert.match(r.path,/\/credential-preview\/p[0-9a-f]+\/key$/);
});

test('credential confirmation binds generated ID exact secrets and one-use review',async()=>{
 const original={...input};delete original.id;const r=await scenario(`$input=json_decode('${JSON.stringify(original)}',true);$r=btrdCredentialReview($ctx,$input);$input['id']=$r['summary']['id'];$saved=btrdCredentialConfirm($ctx,$input,$r['token']);try{btrdCredentialConfirm($ctx,$input,$r['token']);}catch(BTRDException $e){return ['saved'=>$saved,'code'=>$e->errorCode,'summary'=>$r['summary']];}return [];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'test'}}});assert.equal(r.code,'REVIEW_REPLAY');assert.equal(r.summary.private_key,undefined);assert.equal(r.saved.id,r.summary.id);
});

test('SSH key files on the flash drive are written once and again only after the key changed or the file was damaged',async()=>{
 const out=await scenario(`$saved=btrdCredentialWrite($ctx,json_decode('${JSON.stringify(input).replaceAll("'","\\'")}',true));$first=btrdCredentialFiles($ctx,'backup');$paths=[$first['private_key_path'],$first['known_hosts_path']];
  $ino=static function()use($paths){clearstatcache();return array_map('fileinode',$paths);};$text=array_map('file_get_contents',$paths);$before=$ino();btrdCredentialFiles($ctx,'backup');$same=$ino()===$before;
  file_put_contents($paths[0],'');btrdCredentialFiles($ctx,'backup');$after=$ino();$open=static function()use($ctx,$paths){foreach($paths as$path)chmod($path,0644);btrdCredentialFiles($ctx,'backup');clearstatcache();return array_map(static fn($path)=>fileperms($path)&0777,$paths);};return[$same,$after[0]!==$before[0],$after[1]===$before[1],array_map('file_get_contents',$paths)===$text,$open()];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'test'}}});
 // The same text with other rights would make the helper refuse every SSH action: such a file is written anew.
 assert.deepEqual(out,[true,true,true,true,[0o600,0o600]]);
});

test('every credential answer says that the private key lies on the flash drive and is in its backups',async()=>{
 const folder='/boot/config/plugins/btrfs.director/state';
 const out=await scenario(`$input=json_decode('${JSON.stringify(input).replaceAll("'","\\'")}',true);$review=btrdCredentialReview($ctx,$input);$saved=btrdCredentialWrite($ctx,$input);$listed=btrdHttpRead('credentials',[],$ctx)[0];$remove=btrdCredentialRemoveReview($ctx,['id'=>'backup']);return [$review,$saved,$listed,$remove];`,{settings:{auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'test'}}});
 const [review,saved,listed,remove]=out;
 for(const answer of [review,saved,listed,remove]){assert.equal(answer.key_folder,folder);assert.match(answer.key_notice,/unencrypted on the flash drive.*Flash backups contain it.*Removing the plugin does not delete it/);}
 // The dialogs list every summary field as a row: the notice is beside the summary, not in it.
 for(const {summary} of [review,remove])assert.deepEqual(Object.keys(summary).sort(),['fingerprint','host','id','name','port','revision','user']);
 assert.doesNotMatch(JSON.stringify(out),/BEGIN OPENSSH/);
});

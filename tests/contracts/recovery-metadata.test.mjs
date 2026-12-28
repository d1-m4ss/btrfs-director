// Recovery looks at metadata only. It runs every minute from the scheduler (no request limit) and from
// the web review (10 s limit): reading file contents there would read a whole snapshot again and again,
// and make the review depend on how fast the disks answered.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {scenario} from '../php-runtime.mjs';

const token=value=>Buffer.from(value).toString('base64url');
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',remoteFsid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const sourceUuid='11111111-1111-1111-1111-111111111111',receivedUuid='22222222-2222-2222-2222-222222222222';
const name='btrd_p.20261022T000000';
const identity={fsid,uuid:'33333333-3333-3333-3333-333333333333',subvol_id:'5',ino:'256',mount_id:'31',ro:false};
const source={fsid,uuid:sourceUuid,subvol_id:'257',path_token:token('.btrfs-director/snapshots/p/'+name),ro:true};
const directory={fsid,uuid:'44444444-4444-4444-4444-444444444444',subvol_id:'256',path_token:token('.btrfs-director/receives/t'),ro:false};
const copy={fsid,uuid:receivedUuid,subvol_id:'258',path_token:token('.btrfs-director/receives/t/'+name),received_uuid:sourceUuid,ro:true};
const sourceRef={fsid,uuid:sourceUuid,subvol_id:'257',path_token:source.path_token,mount_identity:'previous-boot'};
const remoteRoot={fsid:remoteFsid,uuid:'55555555-5555-5555-5555-555555555555',subvol_id:'256',ino:'256',mount_id:'12',ro:false,path_token:''};
const remoteCopy={fsid:remoteFsid,uuid:receivedUuid,subvol_id:'258',ino:'256',path_token:token(name),received_uuid:sourceUuid,ro:true};
const hostKey=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,1)]).toString('base64');
const credential={id:'backup',name:'Backup',host:'backup.example.test',port:22,user:'btrd',known_hosts:'backup.example.test ssh-ed25519 '+hostKey,private_key:'-----BEGIN OPENSSH PRIVATE KEY-----\n'+Buffer.alloc(120,1).toString('base64')+'\n-----END OPENSSH PRIVATE KEY-----\n'};
const fixture={files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},
  settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'metadata'}}};
const data=value=>`json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString('base64')}'),true)`;

/** One interrupted transfer, seen by the scheduler pass and then reviewed and acknowledged in the page. */
async function recover({received,later=received,ssh}){
  return scenario(`
    $v=${data({identity,source,directory,received,sourceRef,remoteRoot,remoteCopy:received,credential,ssh})};$calls=[];
    $later=${data(later)};
    $ctx['process']=static function(array $argv,string $input)use(&$calls,&$v):array{
      $q=json_decode($input,true);$op=$q['operation'];$command=$q['payload']['command']??null;$calls[]=$op.($command!==null?':'.$command:'');
      $done=static fn(array $value)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$value];
      if($op==='identity')return $done(['identity'=>$v['identity']]);
      if($op==='list')return $done(['identity'=>$v['identity'],'complete'=>true,'subvolumes'=>$v['ssh']?[$v['source']]:[$v['source'],$v['directory'],$v['received']]]);
      if($op==='manifest')return $done(['verified'=>true,'manifest_sha256'=>str_repeat('a',64),'exclusions'=>[]]);
      if($op==='ssh-query'){$reply=$command==='list'?['alias'=>'targets/remote','identity'=>$v['remoteRoot'],'complete'=>true,'subvolumes'=>[$v['remoteCopy']]]:['identity'=>$v['remoteCopy'],'manifest'=>['verified'=>true,'manifest_sha256'=>str_repeat('a',64)]];
        return $done(['exit'=>0,'output_base64'=>base64_encode(json_encode(['schema'=>1,'ok'=>true,'data'=>$reply]))]);}
      return['schema'=>1,'ok'=>false,'error'=>['code'=>'UNEXPECTED_OPERATION','message'=>$op]];
    };
    $url='/btrd/snapshots/p/'.basename(btrdPathTokenDecode($v['sourceRef']['path_token']));
    if($v['ssh']){$saved=btrdStateCas($ctx,'credentials','backup',0,btrdCredentialValidate($v['credential']));
      $listing=['alias'=>'targets/remote','identity'=>$v['remoteRoot'],'complete'=>true,'subvolumes'=>[]];
      $target=btrdSshTargetAuthority($saved,'remote',$listing);$prefix=btrdSshTargetUrl($saved,'targets/remote');$private=null;}
    else{$target=['type'=>'local','id'=>'t','ref'=>['kind'=>'filesystem','fsid'=>$v['identity']['fsid'],'subvol_id'=>'5','mount_identity'=>'previous-boot']];$prefix='/btrd/targets/t';
      $private=['relative'=>'.btrfs-director/receives/t','root'=>['fsid'=>$v['identity']['fsid'],'uuid'=>$v['directory']['uuid'],'subvol_id'=>'256']];}
    $stages=[['name'=>'target-intent','objects'=>[$v['sourceRef']],'evidence'=>['target_id'=>$target['id'],'receiver'=>$target,'private'=>$private,'objects'=>[$v['sourceRef']],'before_uuids'=>[],'target_prefix'=>$prefix]],
      ['name'=>'transfer-proof','evidence'=>['target_id'=>$target['id'],'exit'=>0,'sent'=>[$url],'transactions'=>[['type'=>'send-receive','status'=>'success','source_url'=>$url,'target_url'=>$prefix.'/'.basename($url)]]]]];
    btrdStateWrite($ctx,'jobs','crashed',['schema'=>1,'type'=>'replication','definition_id'=>'p','state'=>'recovery_required','scope'=>['objects'=>[$v['sourceRef']],'targets'=>[$target['ref']],'exclusions'=>[]],'stages'=>$stages,'retained'=>[]]);
    $seen=static function()use(&$calls):array{$out=$calls;$calls=[];return$out;};
    // Everything a scheduler pass with a queue drain does: reconciliation belongs to the drain.
    $web=$ctx['auth'];$ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler'];
    $pass=static function()use(&$ctx,$seen):array{btrdDispatchScrubControls($ctx);$before=$seen();btrdReconcileJobs($ctx);$reconcile=$seen();
      btrdScheduleTick($ctx,($ctx['clock'])());btrdHistoryExpire($ctx);return['all'=>[...$before,...$reconcile,...$seen()],'reconcile'=>$reconcile];};
    $first=$pass();$v['received']=$v['remoteCopy']=$later;$second=$pass();
    $kept=btrdStateRead($ctx,'jobs','crashed')['recovery']['receives'][0]['verification']??null;$ctx['auth']=$web;
    $review=btrdHttpMutation('recovery_review',['job_id'=>'crashed'],$ctx);$reviewed=$seen();
    $done=btrdHttpMutation('recovery_resolve',['job_id'=>'crashed','token'=>$review['token']],$ctx);$resolved=$seen();
    return ['minute'=>$first['all'],'again'=>$second['all'],'reconcile'=>[$first['reconcile'],$second['reconcile']],'kept'=>$kept,'review'=>$reviewed,'resolve'=>$resolved,'receive'=>$review['summary']['discovery']['receives'][0]??null,
      'issues'=>$review['summary']['discovery']['issues'],'state'=>$done['state']??$done['job']['state']??null,'owned'=>count(btrdStateList($ctx,'ownership'))];`,fixture);
}
const codeOf=verification=>(verification.verification??verification).code;
const contentReads=calls=>calls.filter(call=>call==='manifest'||call==='file-manifest'||call==='ssh-query:manifest');

for(const ssh of [false,true])for(const [label,row,code] of [
  ['a complete read only copy',ssh?remoteCopy:copy,'CONTENT_NOT_VERIFIED'],
  ['a partial writable copy',{...(ssh?remoteCopy:copy),ro:false,received_uuid:null},'RECEIVE_WRITABLE'],
]){
  test(`recovery of ${label} ${ssh?'over SSH':'on this server'} reads no file contents and can be acknowledged`,async()=>{
    const out=await recover({received:row,ssh});
    for(const pass of ['minute','again'])assert.deepEqual(out[pass].filter(call=>!['identity','list','diagnostics','ssh-query:list'].includes(call)),[],pass);
    assert.deepEqual(out.again,[],'an interrupted job is looked at once');
    for(const pass of ['minute','review','resolve']){
      assert.ok(out[pass].length>0,pass+' looked at nothing: '+JSON.stringify(out));
      assert.deepEqual(contentReads(out[pass]),[],pass);
    }
    assert.equal(out.receive?.target.uuid,receivedUuid,JSON.stringify(out.issues));
    assert.equal(codeOf(out.receive.verification),code);
    assert.equal(out.receive.verification.state,'recovery_required');
    assert.equal(out.receive.verification.retain_partial,true);
    assert.equal(out.state,'cancelled');
    assert.equal(out.owned,0);
  });
}

// The minute pass runs under the worker lock: it looks at an interrupted job once. An unreachable
// receiver or a long list of such jobs must not delay the schedule every minute.
for(const ssh of [false,true]){
  test(`the minute pass looks at an interrupted transfer ${ssh?'over SSH':'on this server'} once and Review looks again`,async()=>{
    const complete=ssh?remoteCopy:copy;
    const out=await recover({received:{...complete,ro:false,received_uuid:null},later:complete,ssh});
    assert.ok(out.reconcile[0].includes(ssh?'ssh-query:list':'list'),JSON.stringify(out.reconcile));
    assert.deepEqual(out.reconcile[1],[]);
    assert.equal(out.again.filter(call=>call.startsWith('ssh-query')).length,0,JSON.stringify(out.again));
    assert.equal(codeOf(out.kept),'RECEIVE_WRITABLE');
    assert.equal(codeOf(out.receive.verification),'CONTENT_NOT_VERIFIED');
    assert.equal(out.state,'cancelled');
  });
}

// The state folder is on the flash. A write there every minute wears it out.
test('an idle minute pass with one interrupted job changes no file of the persistent state',async()=>{
  const out=await scenario(`
    $v=${data({identity,source,sourceRef})};
    $ctx['process']=static function(array $argv,string $input)use($v):array{$op=json_decode($input,true)['operation'];
      $done=static fn(array $value)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$value];
      if($op==='identity')return $done(['identity'=>$v['identity']]);
      if($op==='list')return $done(['identity'=>$v['identity'],'complete'=>true,'subvolumes'=>[$v['source']]]);
      return['schema'=>1,'ok'=>false,'error'=>['code'=>'UNEXPECTED_OPERATION','message'=>$op]];};
    btrdStateWrite($ctx,'jobs','crashed',['schema'=>1,'type'=>'snapshot','state'=>'recovery_required','scope'=>['objects'=>[$v['sourceRef']],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[]]);
    // Gates and the cleanup stamp live in RAM, apart from the state on the flash.
    mkdir('/ram',0700);$ctx['paths']['run']='/ram';
    $ctx['auth']=['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler'];
    $now=1800000000;$ctx['clock']=static function()use(&$now){return$now;};
    $pass=static function()use(&$ctx):void{btrdDispatchScrubControls($ctx);btrdReconcileJobs($ctx);btrdScheduleTick($ctx,($ctx['clock'])());btrdHistoryExpire($ctx);};
    $files=static function()use(&$ctx):array{$root=$ctx['paths']['state'];$out=[];
      foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS))as$file){clearstatcache(true,$file->getPathname());$stat=lstat($file->getPathname());$out[substr($file->getPathname(),strlen($root))]=$stat['ino'].':'.$stat['mtime'].':'.hash_file('sha256',$file->getPathname());}
      ksort($out);return$out;};
    $pass();$before=$files();$now+=7200;$pass();$after=$files();
    $seen=btrdOverview($ctx);
    return ['before'=>$before,'after'=>$after,'cached'=>$seen['cached'],'job_listed'=>in_array('crashed',array_column($seen['alerts'],'job_id'),true)];`,fixture);
  assert.ok(Object.keys(out.before).some(path=>path.startsWith('/jobs/')),JSON.stringify(out.before));
  assert.deepEqual(out.after,out.before);
  assert.equal(out.cached,true);
  assert.equal(out.job_listed,true);
});

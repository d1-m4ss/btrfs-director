import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

// The native helper is replaced by replies per operation; every refusal and step below is the PHP side.
const token=text=>Buffer.from(text).toString('base64url');
const helper=createHash('sha256').update('verified').digest('hex');
const fixture=(mounts='')=>({settings:{native_helper:'/helper',helper_sha256:helper,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'one'}},
 files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'+mounts}});
const prelude=`
btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);// the gated actions of these tests need Destructive Mode
$GLOBALS['seen']=[];$GLOBALS['fail']=[];$GLOBALS['busy']=[];$GLOBALS['subvolumes']=[];$GLOBALS['ro']=false;
$GLOBALS['dir']=['identity'=>['ino'=>'900','subvol_id'=>'5'],'entries'=>3,'bytes'=>12,'empty'=>false,'hardlinks_outside'=>0,'fifos'=>0,'sockets'=>0];
$GLOBALS['state']=[['state'=>'original','staged'=>true]];
$GLOBALS['tidy']=['journal_sha256'=>str_repeat('d',64),'journal_base64'=>base64_encode("{}\\n")];$GLOBALS['saved']=[];
$ctx['process']=static function(array $argv,string $input)use(&$ctx){
 if($argv[0]==='/usr/bin/docker')return['exit'=>0,'stdout'=>str_repeat('a',64)." jellyfin\\n"];$r=json_decode($input,true);$op=$r['operation'];
 if(!in_array($op,['identity','list'],true))$GLOBALS['seen'][]=[$op,$r['payload']];
 $err=$GLOBALS['fail'][$op==='directory-plan'&&($r['payload']['action']??null)==='cleanup'?'tidy-plan':$op]??null;if($err!==null){if(is_array($err)&&$err[0]===0){$err=$err[1];unset($GLOBALS['fail'][$op]);}return['schema'=>1,'operation'=>$op,'ok'=>false,'error'=>['code'=>$err,'message'=>$op.' refused']];}
 $identity=['fsid'=>'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','uuid'=>'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','subvol_id'=>'5','ro'=>$GLOBALS['ro'],'mount_id'=>'31','path_token'=>'','ino'=>'256'];
 if($op==='directory-cleanup')$GLOBALS['saved'][]=array_column(btrdStateList($ctx,'mutation-cleanup'),'path');
 $data=match($op){'identity'=>['identity'=>$identity],'list'=>['identity'=>$identity,'complete'=>true,'subvolumes'=>$GLOBALS['subvolumes']],
  'directory-plan'=>($r['payload']['action']??null)==='cleanup'?$GLOBALS['dir']+$GLOBALS['tidy']:$GLOBALS['dir'],'directory-state'=>$GLOBALS['state'][0],
  'directory-copy'=>['verified'=>true,'manifest_sha256'=>str_repeat('a',64),'entries'=>3],
  'directory-publish'=>['verified'=>true,'archived_token'=>btrdPathTokenEncode('share/data_archived_20261223-000000')],
  'browse'=>['complete'=>true,'entries'=>array_map(static fn($n)=>['type'=>'directory','boundary'=>false,'path_token'=>btrdPathTokenEncode($n)],$GLOBALS['entries']??[])],
  'directory-cleanup'=>['verified'=>true],'acl-get'=>['plan_hash'=>str_repeat('e',64),'entries'=>3],default=>['verified'=>true]};
 return['schema'=>1,'operation'=>$op,'ok'=>true,'data'=>$data];};
// Only the /proc scan is replaced; the busy report of rollback judges it. $GLOBALS['busy'] are the references of one host process.
$GLOBALS['scan']=[];$user=static fn(string $path,string $kind='cwd')=>['kind'=>$kind,'dev'=>1,'path'=>$path];
$process=static fn(int $pid,array $refs,string $namespace='mnt:[1]',?string $container=null)=>['pid'=>$pid,'start'=>'5','command'=>'smbd','namespace'=>$namespace,'container'=>$container,'refs'=>$refs];
$ctx['busy_scan']=static function(array $paths)use($process){
 $GLOBALS['scanned']=$paths;$refs=$GLOBALS['busy'] instanceof Closure?$GLOBALS['busy']():$GLOBALS['busy'];
 return array_replace(['devs'=>[1],'self'=>'mnt:[1]','mountinfo'=>['mnt:[1]'=>(string)file_get_contents('/proc/self/mountinfo')],'processes'=>[$process(7,$refs)],'loops'=>[],'warnings'=>[]],$GLOBALS['scan']);
};
$ctx['drain_start']=static fn()=>[];
$ctx=btrdRegisterHandlers($ctx);
$root=static fn()=>btrdInventory($ctx)['filesystems'][0]['root_ref'];
$t=static fn(string $path)=>btrdPathTokenEncode($path);
$request=static function(string $action,array $more=[])use($ctx,$root,$t){return['action'=>$action,'ref'=>$root(),'path_token'=>$t('share/data')]+$more;};
$review=static fn(array $request)=>btrdHttpMutation('review',$request,$ctx);
$refusal=static function(array $request)use($review){$r=$review($request);return$r['token']===null?$r['summary']['blockers']:null;};
$submit=static function(array $request)use($ctx,$review){$r=$review($request);return btrdHttpMutation('execute',['token'=>$r['token'],'action'=>$request['action'],'payload'=>$request],$ctx)['job'];};
$run=static function(array $request)use($ctx,$submit){return btrdWork($ctx,$submit($request)['id']);};
$code=static function(callable $call){try{$call();return'accepted';}catch(BTRDException$e){return$e->errorCode.' '.$e->getMessage();}};
$ops=static fn()=>array_values(array_filter(array_column($GLOBALS['seen'],0),static fn($op)=>$op!=='directory-plan'));
$load=static fn(string $id)=>btrdStateRead($ctx,'jobs',$id);
`;
const php=(script,mounts)=>scenario(prelude+script,fixture(mounts));
const mutation=job=>'.btrd-mutation-'+createHash('sha256').update(job).digest('hex').slice(0,48);

test('move renames through one native call and completes',async()=>{
 const out=await php(`$job=$run($request('movedirectory',['destination_token'=>$t('share/новое имя')]));
  $call=array_values(array_filter($GLOBALS['seen'],static fn($o)=>$o[0]==='directory-move'))[0][1];
  return['state'=>$job['state'],'ops'=>$ops(),'call'=>$call,'job'=>$job['id']];`);
 assert.equal(out.state,'completed');assert.deepEqual(out.ops,['directory-move','directory-cleanup']);
 assert.equal(out.call.job_id,out.job);assert.deepEqual(out.call.expected,{ino:'900',subvol_id:'5'});
 assert.equal(out.call.destination_token,token('share/новое имя'));
});

test('a move and a delete let the queue go before they walk the folder',async()=>{
 for(const [action,more] of [['movedirectory',"['destination_token'=>$t('share/новое имя')]"],['deletedirectory',"['recursive'=>true]"]]){
  const names=await php(`return array_column($run($request('${action}',${more}))['stages'],'name');`);
  assert.equal(names.indexOf('transfer-started'),names.indexOf('execution_intent')+1,action+' '+names);
 }
});

test('a recursive permission change lets the queue go before it walks the tree, a single one does not',async()=>{
 const stages=recursive=>php(`$GLOBALS['subvolumes']=[['uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000001','subvol_id'=>'300','path_token'=>btrdPathTokenEncode('vol'),'ro'=>false,'ino'=>'256']];
  $ref=null;foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes'] as $row)if($row['ref']['subvol_id']==='300')$ref=$row['ref'];
  $job=$run(['action'=>'acl','ref'=>$ref,'acl'=>'u::rwx,g::r-x,o::---','acl_recursive'=>${recursive}]);
  return ['state'=>$job['state'],'error'=>$job['error']??null,'names'=>array_column($job['stages'],'name')];`);
 const tree=await stages(true),one=await stages(false);
 assert.equal(tree.state,'completed',tree.error);assert.equal(one.state,'completed',one.error);
 assert.equal(tree.names.indexOf('transfer-started'),tree.names.indexOf('execution_intent')+1,String(tree.names));
 assert.ok(!one.names.includes('transfer-started'),String(one.names));
});

test('the review names what it will change',async()=>{
 const out=await php(`$GLOBALS['dir']['hardlinks_outside']=2;return $review($request('convertdirectory',['offline_confirmed'=>true]))['summary'];`);
 assert.equal(out.path,'share/data');assert.equal(out.entries,3);assert.equal(out.bytes,12);assert.equal(out.hardlinks_outside,2);
});

test('every unsafe selection is refused at preview and nothing is changed',async()=>{
 const out=await php(`
  $sub=static fn(string $p)=>['uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000001','subvol_id'=>'300','path_token'=>btrdPathTokenEncode($p),'ro'=>false,'ino'=>'256'];
  $out=[];$move=static fn(string $from,string $to)=>['action'=>'movedirectory','ref'=>$root(),'path_token'=>$t($from),'destination_token'=>$t($to)];
  $del=static fn(string $path,array $more=['recursive'=>true])=>['action'=>'deletedirectory','ref'=>$root(),'path_token'=>$t($path)]+$more;
  $out['root']=$code(fn()=>$review($del('')));
  $out['traversal']=$code(fn()=>$review($del('share/../x')));
  $out['service']=$code(fn()=>$review($del('.btrfs-director/snapshots')));
  $out['transaction']=$code(fn()=>$review($del('share/.btrd-create-j1')));
  $out['into-service']=$code(fn()=>$review($move('share/data','.btrfs-director/x')));
  $out['into-itself']=$code(fn()=>$review($move('share/data','share/data/inner')));
  $out['onto-itself']=$code(fn()=>$review($move('share/data','share/data')));
  $out['offline']=$code(fn()=>$review($request('convertdirectory')));
  $GLOBALS['subvolumes']=[$sub('share/data')];$out['is-subvolume']=$code(fn()=>$review($request('convertdirectory',['offline_confirmed'=>true])));
  $GLOBALS['subvolumes']=[$sub("share/data/in ner\\nне")];$out['nested-delete']=$code(fn()=>$review($del('share/data')));
  $out['nested-move']=$code(fn()=>$review($move('share/data','share/other')));$out['nested-convert']=$code(fn()=>$review($request('convertdirectory',['offline_confirmed'=>true])));
  $GLOBALS['subvolumes']=[];$GLOBALS['ro']=true;$out['readonly']=$code(fn()=>$review($del('share/data')));$GLOBALS['ro']=false;
  $GLOBALS['busy']=[$user('/mnt/pool/share/data/a','open_file')];$rows=$refusal($del('share/data'));$out['busy']=$rows===null?'accepted':'DIRECTORY_IN_USE '.$rows[0]['name'];$GLOBALS['busy']=[];
  $out['not-empty']=$code(fn()=>$review($del('share/data',[])));
  $GLOBALS['fail']['directory-plan']='DIRECTORY_SYMLINK';$out['native']=$code(fn()=>$review($del('share/data')));
  $out['unknown-field']=$code(fn()=>$review($del('share/data',['recursive'=>true,'maintenance'=>[]])));
  return['codes'=>$out,'ops'=>$ops()];`);
 const expected={root:'DIRECTORY_ROOT_FORBIDDEN',traversal:'PATH_OUTSIDE_ROOT',service:'SERVICE_DIRECTORY',transaction:'SERVICE_DIRECTORY','into-service':'SERVICE_DIRECTORY','into-itself':'DESTINATION_INSIDE_SOURCE','onto-itself':'DESTINATION_EXISTS',offline:'OFFLINE_CONFIRMATION_REQUIRED','is-subvolume':'DIRECTORY_IS_SUBVOLUME','nested-delete':'NESTED_SUBVOLUME','nested-move':'NESTED_SUBVOLUME','nested-convert':'NESTED_SUBVOLUME',readonly:'READONLY_OBJECT',busy:'DIRECTORY_IN_USE','not-empty':'DIRECTORY_NOT_EMPTY',native:'DIRECTORY_SYMLINK','unknown-field':'INVALID_INPUT'};
 for(const [name,code] of Object.entries(expected))assert.equal(out.codes[name].split(' ')[0],code,name+': '+out.codes[name]);
 assert.match(out.codes['nested-delete'],/share\/data\/in ner\nне/,'the nested subvolume is named');
 assert.match(out.codes.busy,/smbd/);assert.deepEqual(out.ops,[]);
});

test('a preview under the request limit walks the tree with a time budget, the worker walks all of it',async()=>{
 const out=await php(`$run($request('deletedirectory',['recursive'=>true]));return array_map(static fn($o)=>$o[1]['budget']??null,array_values(array_filter($GLOBALS['seen'],static fn($o)=>$o[0]==='directory-plan')));`);
 // The last one is the worker removing its own folder afterwards.
 assert.deepEqual(out,[4,4,null,null]);
});

test('a mount inside the directory is named and refused; a mounted directory too',async()=>{
 const out=await php(`return[$code(fn()=>$review($request('deletedirectory',['recursive'=>true]))),$code(fn()=>$review(['action'=>'deletedirectory','ref'=>$root(),'path_token'=>$t('media'),'recursive'=>true]))];`,
  '44 31 0:44 / /mnt/pool/share/data/remote\\040share rw - cifs //nas/x rw\n45 31 0:45 / /mnt/pool/media rw - tmpfs tmpfs rw\n');
 assert.match(out[0],/^NESTED_MOUNT .*share\/data\/remote share/s);assert.match(out[1],/^NESTED_MOUNT /);
});

test('a replaced directory and a late blocker stop the job before any change',async()=>{
 const out=await php(`$q=$request('deletedirectory',['recursive'=>true]);$r=$review($q);$GLOBALS['dir']['identity']['ino']='901';
  $changed=$code(fn()=>btrdHttpMutation('execute',['token'=>$r['token'],'action'=>'deletedirectory','payload'=>$q],$ctx));
  $job=$submit($q);$GLOBALS['dir']['identity']['ino']='902';$swapped=btrdWork($ctx,$job['id']);
  $job=$submit($q);$GLOBALS['busy']=[$user('/mnt/pool/share/data')];$busy=btrdWork($ctx,$job['id']);$rows=$busy['stages'][count($busy['stages'])-1]['evidence']['blockers']??null;
  return['execute'=>$changed,'swapped'=>[$swapped['state'],$swapped['error']],'busy'=>[$busy['state'],$busy['error']],'rows'=>[$rows[0]['kind']??null,$rows[0]['pid']??null],'ops'=>$ops()];`);
 assert.match(out.execute,/^REVIEW_SCOPE_CHANGED /);
 assert.deepEqual(out.swapped,['failed','REVIEW_SCOPE_CHANGED']);assert.deepEqual(out.busy,['failed','DIRECTORY_IN_USE']);assert.deepEqual(out.rows,['cwd',7]);assert.deepEqual(out.ops,[]);
});

test('a pending job and an unfinished conversion block the same folder and its parents',async()=>{
 const out=await php(`$q=$request('deletedirectory',['recursive'=>true]);$first=$submit($q);
  $pending=[$code(fn()=>$review($q)),$code(fn()=>$review(['path_token'=>$t('share')]+$q)),$code(fn()=>$review(['path_token'=>$t('share/database')]+$q))];
  btrdCancel($ctx,$first['id']);$GLOBALS['fail']['directory-copy']='NO_SPACE';
  $job=$run($request('convertdirectory',['offline_confirmed'=>true]));
  return['pending'=>$pending,'job'=>[$job['state'],$job['error']],'after'=>$code(fn()=>$review($q)),'ops'=>$ops()];`);
 assert.match(out.pending[0],/^DIRECTORY_JOB_PENDING /);assert.match(out.pending[1],/^DIRECTORY_JOB_PENDING /);assert.equal(out.pending[2],'accepted');
 assert.deepEqual(out.job,['recovery_required','NO_SPACE']);assert.match(out.after,/^CONVERSION_UNFINISHED /);assert.deepEqual(out.ops,['directory-copy']);
});

test('conversion copies, checks for users again, then publishes and records the retained original',async()=>{
 const out=await php(`$job=$run($request('convertdirectory',['offline_confirmed'=>true]));
  $GLOBALS['seen']=[];$GLOBALS['busy']=static function()use($user){static $checks=0;return ++$checks>3?[$user('/mnt/pool/other/x','open_file')]:[];};
  $GLOBALS['saved']=[];$second=$run(['path_token'=>$t('other')]+$request('convertdirectory',['offline_confirmed'=>true]));
  return['done'=>[$job['state'],$job['retained']],'second'=>[$second['state'],$second['error']],'rows'=>$second['stages'][count($second['stages'])-1]['evidence']['blockers'][0]['detail']??null,'ops'=>$ops()];`);
 assert.equal(out.done[0],'completed');assert.equal(out.done[1][0].reason,'conversion-original');assert.equal(out.done[1][0].path_token,token('share/data_archived_20261223-000000'));
 assert.deepEqual(out.second,['recovery_required','DIRECTORY_IN_USE']);assert.equal(out.rows,'/mnt/pool/other/x');assert.deepEqual(out.ops,['directory-copy']);
});

const interrupted=`$GLOBALS['fail']['directory-copy']=[0,'NO_SPACE'];$old=$run($request('convertdirectory',['offline_confirmed'=>true]));$GLOBALS['seen']=[];
$resume=static fn()=>['action'=>'resumeconversion','job_id'=>$old['id']];$cancel=static fn()=>['action'=>'cancelconversion','job_id'=>$old['id']];`;

test('resume finishes exactly the steps that are missing',async()=>{
 for(const [state,expected] of [[{state:'original',staged:true},['directory-state','directory-discard','directory-copy','directory-publish','directory-cleanup']],[{state:'original',staged:false},['directory-state','directory-copy','directory-publish','directory-cleanup']],[{state:'swapped',staged:false},['directory-state','directory-publish','directory-cleanup']],[{state:'published',staged:false},['directory-state','directory-publish','directory-cleanup']]]){
  const out=await php(`${interrupted}$GLOBALS['state']=[json_decode('${JSON.stringify(state)}',true)];$job=$run($resume());$old=$load($old['id']);
   return['job'=>[$job['state'],$job['error']??null],'old'=>[$old['state'],$old['resolution']??null],'ops'=>array_values(array_unique($ops()))];`);
  assert.deepEqual(out.job,['completed',null],state.state);assert.deepEqual(out.old,['cancelled','conversion-resumed']);assert.deepEqual(out.ops,expected,state.state);
 }
});

test('a copy an interrupted run set aside is named by the next Resume or Cancel',async()=>{
 for(const action of ['resume','cancel']){
  const out=await php(`${interrupted}$GLOBALS['state']=[['state'=>'original','staged'=>false,'kept_copy_tokens'=>[$t('share/data_copy_20261223-000000')]]];$job=$run($${action}());
   return[$job['state'],array_column(array_column(array_filter($job['stages'],static fn($s)=>$s['name']==='conversion-copy-kept'),'evidence'),'path')];`);
  assert.deepEqual(out,['completed',['share/data_copy_20261223-000000']],action);
 }
});

test('a failed resume can be resumed again and both records close together',async()=>{
 const out=await php(`${interrupted}$GLOBALS['fail']['directory-copy']=[0,'NO_SPACE'];$first=$run($resume());$second=$run($resume());
  return[$first['state'],$second['state'],$load($first['id'])['state'],$load($old['id'])['state']];`);
 assert.deepEqual(out,['recovery_required','completed','cancelled','cancelled']);
});

test('cancel keeps the original and the partial copy; a published conversion cannot be cancelled',async()=>{
 const out=await php(`${interrupted}$GLOBALS['state']=[['state'=>'swapped','staged'=>false]];$late=$code(fn()=>$review($cancel()));
  $GLOBALS['state']=[['state'=>'unknown','staged'=>false]];$unknown=$code(fn()=>$review($resume()));
  $GLOBALS['state']=[['state'=>'original','staged'=>true]];$job=$run($cancel());$old=$load($old['id']);
  return['late'=>$late,'unknown'=>$unknown,'job'=>$job['state'],'old'=>[$old['state'],$old['resolution']],'again'=>$code(fn()=>$review($resume())),'ops'=>array_values(array_unique($ops()))];`);
 assert.match(out.late,/^CONVERSION_ALREADY_PUBLISHED /);assert.match(out.unknown,/^CONVERSION_STATE_UNKNOWN /);
 assert.equal(out.job,'completed');assert.deepEqual(out.old,['cancelled','conversion-cancelled']);assert.match(out.again,/^CONVERSION_NOT_UNFINISHED /);assert.deepEqual(out.ops,['directory-state']);
});

test('a cancelled recursive ACL change is left for recovery, a single one is not',async()=>{
 const out=await php(`$out=[];foreach(['tree'=>true,'one'=>false]as$id=>$recursive){
   $stored=['schema'=>1,'id'=>$id,'type'=>'acl','state'=>'running','scope'=>['objects'=>[$root()],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'payload'=>['acl'=>['recursive'=>$recursive]],'process'=>['pid'=>5,'pgid'=>5,'boot_id'=>'b','start_time'=>'1','job_id'=>$id]];btrdStateCas($ctx,'jobs',$id,0,$stored);
   $ctx['process_probe']=static fn()=>$stored['process'];$ctx['cancel_process']=static fn()=>['ok'=>true];$done=btrdCancel($ctx,$id);$out[]=[$done['state'],$done['error']??null];}
  return$out;`);
 assert.deepEqual(out,[['recovery_required','OPERATION_CANCELLED'],['cancelled',null]]);
});

test('cancelling a running directory job leaves it for recovery',async()=>{
 const out=await php(`$out=[];foreach(['convertdirectory'=>['offline_confirmed'=>true],'deletedirectory'=>['recursive'=>true,'path_token'=>$t('other')]]as$action=>$more){
   $job=$submit($more+$request($action));$stored=$load($job['id']);$stored['state']='running';$stored['process']=['pid'=>5,'pgid'=>5,'boot_id'=>'b','start_time'=>'1','job_id'=>$job['id']];btrdStateCas($ctx,'jobs',$job['id'],$stored['revision'],$stored);
   $ctx['process_probe']=static fn()=>$stored['process'];$ctx['cancel_process']=static fn()=>['ok'=>true];$done=btrdCancel($ctx,$job['id']);$out[]=[$done['state'],$done['error']];}
  return$out;`);
 assert.deepEqual(out,[['recovery_required','CONVERSION_CANCELLED'],['recovery_required','OPERATION_CANCELLED']]);
});

const container='.btrd-mutation-'+'a'.repeat(48);
test('completed recovery is cleaned only after its journal is archived',async()=>{
 const out=await php(`$q=static fn($path)=>['action'=>'cleanupmutation','ref'=>$root(),'path_token'=>$t($path)];
  $GLOBALS['dir']+=['journal_sha256'=>str_repeat('c',64),'journal_base64'=>base64_encode("{}\\n")];
  $bad=[$code(fn()=>$review($q('share/data'))),$code(fn()=>$review($q('share/${container}')))];
  $job=$run($q('${container}'));$archive=btrdStateRead($ctx,'mutation-cleanup',$job['id']);
  $call=array_values(array_filter($GLOBALS['seen'],static fn($o)=>$o[0]==='directory-cleanup'))[0][1];
  return['bad'=>$bad,'state'=>$job['state'],'archive'=>[$archive['journal_base64'],$archive['path']],'sha'=>$call['expected_journal_sha256']];`);
 assert.match(out.bad[0],/^CLEANUP_NOT_ELIGIBLE /);assert.match(out.bad[1],/^CLEANUP_NOT_ELIGIBLE /);
 assert.equal(out.state,'completed');assert.deepEqual(out.archive,[Buffer.from('{}\n').toString('base64'),container]);assert.equal(out.sha,'c'.repeat(64));
});

test('retained files are deleted only when the transaction that owns them is finished',async()=>{
 const out=await php(`${interrupted}
  $mine='.btrd-mutation-'.substr(hash('sha256',$old['id']),0,48);$q=static fn($path,$more=['recursive'=>true])=>['action'=>'deletedirectory','ref'=>$root(),'path_token'=>$t($path)]+$more;
  $unfinished=$code(fn()=>$review($q($mine)));
  $GLOBALS['state']=[['state'=>'original','staged'=>true]];$run($cancel());$GLOBALS['seen']=[];
  $recursive=$code(fn()=>$review($q($mine,[])));$job=$run($q($mine));
  $call=array_values(array_filter($GLOBALS['seen'],static fn($o)=>$o[0]==='directory-delete'))[0][1];
  $restore='j'.str_repeat('a',40);btrdStateCas($ctx,'jobs',$restore,0,['schema'=>1,'type'=>'restore','state'=>'recovery_required','scope'=>$old['scope'],'payload'=>[],'stages'=>[],'retained'=>[],'created'=>1,'updated'=>1]);
  return['unfinished'=>$unfinished,'recursive'=>$recursive,'state'=>$job['state'],'retained'=>$call['retained'],'restore'=>$code(fn()=>$review($q('.btrd-restore-'.$restore))),'deeper'=>$code(fn()=>$review($q('share/'.$mine)))];`);
 assert.match(out.unfinished,/^CONVERSION_UNFINISHED /);assert.match(out.recursive,/^DIRECTORY_NOT_EMPTY /);
 assert.equal(out.state,'completed');assert.equal(out.retained,true);assert.match(out.restore,/^RESTORE_UNFINISHED /);assert.match(out.deeper,/^SERVICE_DIRECTORY /);
});

test('a completed job removes its own private folder and keeps the journal on the boot device',async()=>{
 const out=await php(`$out=[];foreach([['movedirectory',['destination_token'=>$t('share/to')]],['deletedirectory',['recursive'=>true]],['convertdirectory',['offline_confirmed'=>true]]]as[$action,$more]){
   $GLOBALS['seen']=[];$GLOBALS['saved']=[];$job=$run($request($action,$more));$calls=array_column($GLOBALS['seen'],1,0);$record=btrdStateRead($ctx,'mutation-cleanup',$job['id']);
   $out[]=['id'=>$job['id'],'state'=>$job['state'],'call'=>$calls['directory-cleanup'],'record'=>[$record['path'],$record['journal_base64']],'saved'=>$GLOBALS['saved']];}
  return$out;`);
 for(const run of out){const folder=mutation(run.id);
  assert.equal(run.state,'completed');assert.equal(run.call.path_token,token(folder));assert.equal(run.call.job_id,run.id);assert.equal(run.call.expected_journal_sha256,'d'.repeat(64));
  assert.deepEqual(run.record,[folder,Buffer.from('{}\n').toString('base64')]);assert.ok(run.saved[0].includes(folder),'saved before the folder is removed');}
});

test('a failure to remove the private folder does not fail the finished job',async()=>{
 const out=await php(`$out=[];$n=0;foreach(['tidy-plan','directory-cleanup']as$broken){
   $GLOBALS['seen']=[];$GLOBALS['fail']=[$broken=>'CLEANUP_NOT_ELIGIBLE'];
   $job=$run(['path_token'=>$t('dir'.++$n)]+$request('deletedirectory',['recursive'=>true]));$out[]=[$job['state'],$job['error']??null,$ops()];}
  return$out;`);
 assert.deepEqual(out,[['completed',null,['directory-delete']],['completed',null,['directory-delete','directory-cleanup']]]);
});

test('an unfinished job keeps its private folder',async()=>{
 const out=await php(`$GLOBALS['fail']['directory-delete']='DELETE_INCOMPLETE';$job=$run($request('deletedirectory',['recursive'=>true]));return[$job['state'],$ops()];`);
 assert.deepEqual(out,['recovery_required',['directory-delete']]);
});

test('resume removes the folder of the conversion it finished',async()=>{
 const out=await php(`${interrupted}$job=$run($resume());return['old'=>$old['id'],'call'=>array_column($GLOBALS['seen'],1,0)['directory-cleanup']];`);
 assert.equal(out.call.path_token,token(mutation(out.old)));
});

test('cancel keeps a partial copy and says so; a folder with only the journal is closed and removed',async()=>{
 const out=await php(`${interrupted}$job=$run($cancel());$result=$job['stages'][array_key_last($job['stages'])]['evidence']['native']??null;return['old'=>$old['id'],'result'=>$result,'ops'=>array_values(array_unique($ops()))];`);
 assert.equal(out.result.partial_copy,'kept');assert.equal(out.result.retained_folder,mutation(out.old));assert.deepEqual(out.ops,['directory-state']);
 const empty=await php(`${interrupted}$GLOBALS['state']=[['state'=>'original','staged'=>false]];$job=$run($cancel());$calls=array_column($GLOBALS['seen'],1,0);
  return['old'=>$old['id'],'state'=>$job['state'],'result'=>$job['stages'][array_key_last($job['stages'])]['evidence']['native']??null,'discard'=>$calls['directory-discard'],'cleanup'=>$calls['directory-cleanup'],'ops'=>array_values(array_unique($ops()))];`);
 assert.equal(empty.state,'completed');assert.equal(empty.result.partial_copy,undefined);assert.equal(empty.discard.close,true);assert.equal(empty.cleanup.path_token,token(mutation(empty.old)));
 assert.deepEqual(empty.ops,['directory-state','directory-discard','directory-cleanup']);
});

test('the saved journal goes with the job history record',async()=>{
 const out=await php(`$job=$run($request('movedirectory',['destination_token'=>$t('share/to')]));$before=count(btrdStateList($ctx,'mutation-cleanup'));
  btrdHistoryDeleteFinished($ctx,['everything'=>true]);return[$before,count(btrdStateList($ctx,'jobs')),count(btrdStateList($ctx,'mutation-cleanup'))];`);
 assert.deepEqual(out,[1,0,0]);
});

test('the conversion preview names the policies and replications of the owning subvolume',async()=>{
 const out=await php(`$mine=$root();$other=['uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000009','subvol_id'=>'300']+$mine;
  foreach(['p1'=>['policy','Hourly',$mine,[$mine],false],'r1'=>['replication','To backup',$other,[$other,$mine],true],'p2'=>['policy','Elsewhere',$other,[$other],true]]as$id=>[$kind,$name,$source,$objects,$enabled])
   btrdStateCas($ctx,'definitions',$id,0,['schema'=>1,'kind'=>$kind,'name'=>$name,'source'=>$source,'scope'=>['objects'=>$objects,'targets'=>[],'exclusions'=>[]],'targets'=>[],'enabled'=>$enabled]);
  return[$review($request('convertdirectory',['offline_confirmed'=>true]))['summary']['snapshots_note'],array_key_exists('snapshots_note',$review($request('deletedirectory',['recursive'=>true]))['summary'])];`);
 assert.deepEqual(out,[{policies:[{id:'p1',name:'Hourly'}],replications:[{id:'r1',name:'To backup'}]},false]);
});

test('a refusal at review is a summary with the rows of rollback and no token',async()=>{
 const out=await php(`$GLOBALS['busy']=[$user('/mnt/pool/share/data/a','open_file')];return$review($request('deletedirectory',['recursive'=>true]));`);
 assert.deepEqual(out,{action:'deletedirectory',token:null,summary:{ok:false,action:'deletedirectory',path:'share/data',
  blockers:[{kind:'open_file',name:'smbd',pid:7,start:'5',command:'smbd',detail:'/mnt/pool/share/data/a'}],stoppable:[]}});
});

test('a folder is busy only when a process is inside it, not elsewhere in the subvolume',async()=>{
 const out=await php(`$q=$request('movedirectory',['destination_token'=>$t('share/to')]);$out=[];
  foreach(['/mnt/pool/share/data'=>'cwd','/mnt/pool/share/data/deep/lib.so'=>'map','/mnt/pool/share/data/gone (deleted)'=>'open_file','/mnt/pool/share/data (deleted)'=>'root',
   '/mnt/pool/share'=>'cwd','/mnt/pool'=>'root','/mnt/pool/share/database/x'=>'open_file','/mnt/pool/share/beside (deleted)'=>'open_file','/mnt/pool/other/share/data'=>'cwd']as$path=>$kind){
   $GLOBALS['busy']=[$user($path,$kind)];$out[$path]=$refusal($q)!==null;}
  $GLOBALS['busy']=[$user('/mnt/pool/share/old (deleted)')];$out['named deleted']=$refusal(['path_token'=>$t('share/old (deleted)')]+$q)!==null;
  return$out;`);
 assert.deepEqual(Object.values(out),[true,true,true,true,false,false,false,false,false,true]);
});

test('a path is read through the mounts of the process that reports it',async()=>{
 const out=await php(`$container=str_repeat('a',64);$inner="50 40 0:31 /share /data rw - btrfs /dev/vdb rw\\n51 40 0:31 /other /mnt/pool rw - btrfs /dev/vdb rw\\n";
  $host=(string)file_get_contents('/proc/self/mountinfo');$q=$request('deletedirectory',['recursive'=>true]);$out=[];
  foreach(['seen as /data'=>'/data/data/film','host path means another folder there'=>'/mnt/pool/share/data/film','no mount holds the path'=>'/elsewhere/film']as$case=>$path){
   $GLOBALS['scan']=['mountinfo'=>['mnt:[1]'=>$host,'mnt:[2]'=>$inner],'processes'=>[$process(9,[$user($path,'open_file')],'mnt:[2]',$container)]];$rows=$refusal($q);$out[$case]=$rows===null?null:[$rows[0]['kind'],$rows[0]['name']];}
  return$out;`);
 assert.deepEqual(out,{'seen as /data':['open_file','jellyfin'],'host path means another folder there':null,'no mount holds the path':['open_file','jellyfin']});
});

test('bind mounts, loop files and swap files block only when they are in the folder; an incomplete scan blocks',async()=>{
 const out=await php(`$host=(string)file_get_contents('/proc/self/mountinfo');$q=$request('deletedirectory',['recursive'=>true]);
  $kinds=static function(array $scan)use($refusal,$q){$GLOBALS['scan']=$scan;return array_map(static fn($r)=>$r['kind'].' '.$r['detail'],$refusal($q)??[]);};
  $mounted=static fn(string $root)=>['mountinfo'=>['mnt:[1]'=>$host,'mnt:[2]'=>"50 40 0:31 $root /in rw - btrfs /dev/vdb rw\\n"],'processes'=>[$process(9,[],'mnt:[2]')]];
  return[$kinds($mounted('/share/data')),$kinds($mounted('/share/data/sub')),$kinds($mounted('/share')),$kinds($mounted('/share/database')),
   $kinds(['loops'=>[['kind'=>'loop_device','name'=>'loop3','dev'=>1,'path'=>'/mnt/pool/share/data/vm.img'],['kind'=>'swap_file','name'=>'swap','dev'=>1,'path'=>'/mnt/pool/share/swapfile']]]),
   $kinds(['warnings'=>['Cannot inspect process 12']])];`);
 assert.deepEqual(out,[['bind_mount /in'],['bind_mount /in'],[],[],['loop_device /mnt/pool/share/data/vm.img'],['scan_incomplete Cannot inspect process 12']]);
});

test('inside a subvolume the folder is found below the subvolume root; a resume is refused the same way',async()=>{
 const out=await php(`$GLOBALS['subvolumes']=[['uuid'=>'cccccccc-cccc-4ccc-8ccc-000000000001','subvol_id'=>'300','path_token'=>$t('share'),'ro'=>false,'ino'=>'256']];
  $mine=btrdInventory($ctx)['filesystems'][0]['subvolumes'][0]['ref'];$q=['ref'=>$mine,'path_token'=>$t('data')]+$request('deletedirectory',['recursive'=>true]);
  $GLOBALS['busy']=[$user('/mnt/pool/share/data/x')];$inside=$refusal($q)!==null;$scanned=$GLOBALS['scanned'];
  $GLOBALS['busy']=[$user('/mnt/pool/share/x')];$beside=$refusal($q)!==null;return[$inside,$beside,$scanned];`);
 assert.deepEqual(out,[true,false,['/mnt/pool/share/data']]);
 const resume=await php(`${interrupted}$GLOBALS['busy']=[$user('/mnt/pool/share/data/x')];return$review($resume());`);
 assert.equal(resume.token,null);assert.equal(resume.action,'resumeconversion');assert.equal(resume.summary.blockers[0].kind,'cwd');assert.equal(resume.summary.path,'share/data');
});

const bash=`$bash=static fn(int $pid,array $refs,array $more=[])=>$more+['command'=>'bash']+$process($pid,$refs);`;

test('a folder refusal offers the processes that can be stopped; a resume offers none',async()=>{
 const out=await php(`${bash}$in=[$user('/mnt/pool/share/data/x')];
  $GLOBALS['scan']=['processes'=>[$bash(12,$in),$process(13,$in),$bash(14,$in,['job'=>true]),$bash(15,[$user('/mnt/pool/share/beside')])]];
  $summary=$review($request('deletedirectory',['recursive'=>true]))['summary'];return[$summary['stoppable'],array_column($summary['blockers'],'pid'),$summary['blockers'][2]['job']??null];`);
 assert.deepEqual(out,[[{pid:12,start:'5',command:'bash'}],[12,13,14],true]);
 const resume=await php(`${interrupted}${bash}$GLOBALS['scan']=['processes'=>[$bash(12,[$user('/mnt/pool/share/data/x')])]];return$review($resume())['summary'];`);
 assert.equal(resume.blockers.length,1);assert.deepEqual(resume.stoppable,[]);
});

test('a folder that became busy after the preview is refused at execute with the same rows and Stop list',async()=>{
 const out=await php(`${bash}$q=$request('deletedirectory',['recursive'=>true]);$r=$review($q);$GLOBALS['scan']=['processes'=>[$bash(12,[$user('/mnt/pool/share/data/x','open_file')])]];
  try{btrdHttpMutation('execute',['token'=>$r['token'],'action'=>'deletedirectory','payload'=>$q],$ctx);}catch(Throwable$e){$busy=btrdHttpError($e);}
  try{btrdFail('INVALID_INPUT','No',['secret'=>'x']);}catch(Throwable$e){$plain=btrdHttpError($e);}
  return[$busy,$plain,btrdHttpError(new RuntimeException('internal')),$ops(),count(btrdStateList($ctx,'jobs'))];`);
 const [busy,plain,other,ops,jobs]=out;
 assert.equal(busy.code,'DIRECTORY_IN_USE');assert.deepEqual(busy.blockers.map(row=>[row.kind,row.pid]),[['open_file',12]]);assert.deepEqual(busy.stoppable,[{pid:12,start:'5',command:'bash'}]);
 assert.deepEqual(plain,{code:'INVALID_INPUT',message:'No'});assert.equal(other.code,'REQUEST_FAILED');assert.doesNotMatch(other.message,/internal/);assert.deepEqual(ops,[]);assert.equal(jobs,0);
});

test('Stop processes of the three folder actions signals only holders inside the folder',async()=>{
 const out=await php(`${bash}$killed=[];$ctx['process_start']=static fn()=>'5';$ctx['process_kill']=static function(int $pid)use(&$killed){$killed[]=$pid;return true;};
  $GLOBALS['scan']=['processes'=>[$bash(12,[$user('/mnt/pool/share/data/x')]),$bash(15,[$user('/mnt/pool/share/beside')])]];
  $stop=static fn(array $payload)=>btrdHttpMutation('stop_processes',$payload+['processes'=>[['pid'=>12,'start'=>'5'],['pid'=>15,'start'=>'5']]],$ctx);
  $answers=[$stop($request('movedirectory',['destination_token'=>$t('share/to')])),$stop($request('deletedirectory',['recursive'=>true])),$stop($request('convertdirectory',['offline_confirmed'=>true]))];
  $refused=[];foreach([$request('movedirectory',['recursive'=>true]),$request('cleanupmutation'),['action'=>'resumeconversion','job_id'=>'j'.str_repeat('a',40)],
   ['path_token'=>$t('')]+$request('deletedirectory'),['action'=>'deletedirectory','ref'=>$root()]]as$payload)$refused[]=explode(' ',$code(fn()=>$stop($payload)))[0];
  return[$answers,$refused,$killed];`);
 const answer={succeeded:['Sent SIGTERM to bash (PID 12)'],failed:['Not stopped: PID 15 no longer holds /mnt/pool/share/data or is a different process now.']};
 assert.deepEqual(out,[[answer,answer,answer],['INVALID_INPUT','ACTION_FORBIDDEN','ACTION_FORBIDDEN','DIRECTORY_ROOT_FORBIDDEN','INVALID_INPUT'],[12,12,12]]);
});

test('a file opened through /mnt/user counts when this folder has it',async()=>{
 const out=await php(`${bash}mkdir('/mnt/pool/share/data',0700,true);file_put_contents('/mnt/pool/share/data/a','x');file_put_contents('/mnt/pool/share/elsewhere','x');
  $mounts=(string)file_get_contents('/proc/self/mountinfo')."60 31 0:60 / /mnt/user rw - fuse.shfs shfs rw\\n";
  $via=static fn(string $path)=>[['kind'=>'open_file','shfs'=>true,'path'=>$path]];
  $holder=$bash(20,[$user('/mnt/pool/share/data/a','open_file')],['command'=>'shfs']);$q=$request('deletedirectory',['recursive'=>true]);$out=[];
  foreach(['named'=>[$holder,$bash(12,$via('/mnt/user/share/data/a'))],'elsewhere'=>[$holder,$bash(13,$via('/mnt/user/share/elsewhere')),$bash(14,$via('/mnt/user/share/data/on-another-disk'))]]as$case=>$processes){
   $GLOBALS['scan']=['mountinfo'=>['mnt:[1]'=>$mounts],'processes'=>$processes];$summary=$review($q)['summary'];$out[$case]=[array_column($summary['blockers'],'pid'),array_column($summary['stoppable'],'pid')];}
  return$out;`);
 assert.deepEqual(out,{named:[[12],[12]],elsewhere:[[20],[]]});
});

test('the folder list shows retained restore files like finished recovery folders',async()=>{
 const restore='.btrd-restore-j'+'a'.repeat(40),mine='.btrd-mutation-'+'b'.repeat(48);
 const out=await php(`$GLOBALS['entries']=['data','.btrfs-director','.btrd-create-j${'c'.repeat(40)}','.btrd-restore-other','${restore}','${mine}'];return btrdDirectoryNames($ctx,$root())['directories'];`);
 assert.deepEqual([...out].sort(),[mine,restore,'data']);
});

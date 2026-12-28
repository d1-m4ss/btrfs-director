// A small Btrfs behind the helper, with one replication job: used by the replication contract tests.
import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {scenario} from './php-runtime.mjs';

const helper='verified helper';
export const fixture={
 files:{'/helper':helper,
  '/app/src/vendor/btrbk/btrbk':{base64:(await readFile('src/vendor/btrbk/btrbk')).toString('base64')},
  '/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n32 1 0:32 / /mnt/backup rw - btrfs /dev/vdb rw\n'},
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex')}};

// A small Btrfs behind the helper: two mounted filesystems, their subvolumes, btrbk snapshot and send, delete by identity.
export const world=String.raw`
$W=['seq'=>100,'send'=>'ok','calls'=>[],'config'=>[],'payloads'=>[],
 'fs'=>['/mnt/pool'=>['fsid'=>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','rows'=>[]],'/mnt/backup'=>['fsid'=>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','rows'=>[]]]];
function t64(string $p):string{return rtrim(strtr(base64_encode($p),'+/','-_'),'=');}
function add(string $mount,string $path,array $more=[]):array{global $W;$n=++$W['seq'];
 return $W['fs'][$mount]['rows'][$path]=$more+['uuid'=>sprintf('%08d-1111-4111-8111-111111111111',$n),'subvol_id'=>(string)(200+$n),'ro'=>false,'received_uuid'=>null,'parent_uuid'=>null,'receive_transid'=>'0','send_transid'=>'0','generation'=>'7','otime'=>['sec'=>$GLOBALS['btrd_test_now'],'nsec'=>0],'ctime'=>['sec'=>$GLOBALS['btrd_test_now'],'nsec'=>0]];}
function mid(string $mount):string{global $W;return $mount==='/mnt/pool'?'31':($W['backup_mount_id']??'32');}
// The change time is not part of an identity or a listing: the helper answers it only beside an identity.
function row(string $mount,string $path):array{global $W;$r=$W['fs'][$mount]['rows'][$path];unset($r['ctime']);return ['fsid'=>$W['fs'][$mount]['fsid'],'path_token'=>t64($path),'ino'=>'256','mount_id'=>mid($mount)]+$r;}
function at(string $token):array{global $W;$full=base64_decode(strtr($token,'-_','+/'));foreach($W['fs']as $mount=>$fs){if($full===$mount)return[$mount,''];if(str_starts_with($full,$mount.'/'))return[$mount,substr($full,strlen($mount)+1)];}throw new RuntimeException('Unknown path '.$full);}
add('/mnt/pool','data');
$ctx['sync_start']=static function(string $path){global $W;$W['calls'][]='syncfs:'.$path;return static fn()=>true;};
$ctx['busy_scan']=static function(array $paths){global $W;return ['devs'=>[],'self'=>'x','mountinfo'=>[],'processes'=>[],'loops'=>[],'warnings'=>$W['busy']??[]];};
$ctx['process']=static function(array $argv,string $input,array $limits=[]){global $W;
 $q=json_decode($input,true);$op=$q['operation'];$p=$q['payload'];$roots=[];foreach($q['expected_scope']['roots']as $r)$roots[$r['alias']]=$r;
 $W['calls'][]=$op.($op==='btrbk'?':'.$p['mode']:'');$ok=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
 if($op==='identity'){[$mount,$path]=at($roots[$p['alias']]['path_token']);
  if($path==='')return $ok(['identity'=>['fsid'=>$W['fs'][$mount]['fsid'],'uuid'=>null,'subvol_id'=>'5','ino'=>'256','mount_id'=>mid($mount),'ro'=>false]]);
  if($p['sync']??false)$W['calls'][]='sync';
  $changed=$W['fs'][$mount]['rows'][$path]['ctime']??null;return $ok(['identity'=>row($mount,$path)]+($changed===null?[]:['ctime'=>$changed]));}
 if($op==='list'){[$mount]=at($roots[$p['alias']]['path_token']);$rows=[];foreach(array_keys($W['fs'][$mount]['rows'])as $path)$rows[]=row($mount,$path);return $ok(['complete'=>true,'subvolumes'=>$rows,'default_subvol_id'=>$W['default']??'5']);}
 if($op==='mkdir-private'){[$mount]=at($roots[$p['alias']]['path_token']);$relative=isset($p['folder_token'])?($W['at']??''):'.btrfs-director/'.$p['kind'].'/'.$p['id'];if(!isset($W['fs'][$mount]['rows'][$relative]))add($mount,$relative);
  return $ok(['alias'=>($p['kind']==='snapshots'?'snapshots/':'targets/').$p['id'],'identity'=>['path_token'=>t64($mount.'/'.$relative)]+row($mount,$relative)]);}
 if($op==='delete'){$root=$roots[$p['alias']];[$mount,$path]=at($root['path_token']);$r=$W['fs'][$mount]['rows'][$path]??null;if($r===null||$r['uuid']!==$root['uuid']||$r['subvol_id']!==$root['subvol_id'])return ['schema'=>1,'ok'=>false,'error'=>['code'=>'IDENTITY_CHANGED','message'=>'changed']];
  unset($W['fs'][$mount]['rows'][$path]);return $ok(['deleted_uuid'=>$r['uuid'],'deleted_subvol_id'=>$r['subvol_id']]);}
 if($op==='btrbk'){$W['config'][]=$p['config'];$W['payloads'][]=$p;$lines='';$sent=[];$exit=0;
  if($p['mode']==='snapshot'){$name='btrd_job1.'.sprintf('%03d',++$W['seq']);add('/mnt/pool',($W['at']??'.btrfs-director/snapshots/job1').'/'.$name,['ro'=>true,'parent_uuid'=>$W['fs']['/mnt/pool']['rows']['data']['uuid']]);}
  else{if($W['send']==='die')throw new RuntimeException('the worker died');
   $inbox='.btrfs-director/receives/local_b';
   foreach($W['fs']['/mnt/pool']['rows']as $path=>$source){if(!str_starts_with($path,($W['at']??'.btrfs-director/snapshots/job1').'/'))continue;$name=basename($path);if(isset($W['fs']['/mnt/backup']['rows'][$inbox.'/'.$name]))continue;
    if($W['send']==='cut'){add('/mnt/backup',$inbox.'/'.$name);$exit=10;break;}
    add('/mnt/backup',$inbox.'/'.$name,['ro'=>true,'received_uuid'=>$source['uuid'],'receive_transid'=>'9','send_transid'=>'8']);
    $from='/btrd/snapshots/job1/'.$name;$sent[]=$from;$lines.="format=\"transaction\" type='send-receive' status='success' source_url='".$from."' target_url='/btrd/targets/local_b/".$name."'\n";}}
  return $ok(['exit'=>$exit,'output_base64'=>base64_encode($lines),'sent'=>$sent]);}
 throw new RuntimeException('Unexpected operation '.$op);
};
// One replication job on the pool, enabled with the first full copy.
$inventory=btrdInventory($ctx);$source=null;$receiver=null;
foreach($inventory['filesystems']as $fs){if($fs['mountpoint']==='/mnt/pool')foreach($fs['subvolumes']as $item)if(btrdPathTokenDecode($item['ref']['path_token'])==='data')$source=$item['ref'];if($fs['mountpoint']==='/mnt/backup')$receiver=$fs['root_ref'];}
$definition=['schema'=>1,'name'=>'Nightly','kind'=>'replication','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[$receiver],'exclusions'=>[]],'targets'=>[['id'=>'local_b','type'=>'local','ref'=>$receiver]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'cleanup'=>false,'enabled'=>true,'grant'=>['revision'=>1,'first_full'=>true]];
btrdStateCas($ctx,'definitions','job1',0,$definition);
// One run as the worker does it: the job ends completed, failed or waiting for recovery.
function run(array &$ctx,string $id):array{
 $d=btrdStateRead($ctx,'definitions','job1');$job=['schema'=>1,'type'=>'replication','state'=>'running','definition_id'=>'job1','definition_revision'=>$d['revision'],'scope'=>$d['scope'],'payload'=>['definition_id'=>'job1'],'authorization'=>['kind'=>'grant'],'stages'=>[],'retained'=>[],'created'=>$GLOBALS['btrd_test_now']];
 $job=btrdStateCas($ctx,'jobs',$id,0,$job);$ctx['active_job']=$id;$out=btrdReplicate($ctx,$job);
 $job=btrdStateRead($ctx,'jobs',$id);$job['state']=$out['ok']?'completed':((($out['effect']??true)===false||($out['unsent']??false))?'failed':'recovery_required');btrdStateCas($ctx,'jobs',$id,$job['revision'],$job);unset($ctx['active_job']);$GLOBALS['btrd_test_now']+=60;return $out;
}
function copies():array{global $W;$out=[];foreach($W['fs']['/mnt/backup']['rows']as $path=>$r)if(str_starts_with($path,'.btrfs-director/receives/local_b/'))$out[$path]=$r;return $out;}
function stages(array $ctx,string $id):array{return array_column(btrdStateRead($ctx,'jobs',$id)['stages'],'name');}
// The first copy is delivered, the second run is cut in the middle of its transfer.
function cut(array &$ctx):string{global $W;$first=run($ctx,'j1');if(!$first['ok'])throw new RuntimeException('first: '.json_encode($first));$W['send']='cut';$second=run($ctx,'j2');$W['send']='ok';
 if($second['ok'])throw new RuntimeException('the cut run succeeded');foreach(copies()as $path=>$r)if(!$r['ro'])return $path;throw new RuntimeException('no unfinished copy');}
`;
export const go=body=>scenario(world+body,fixture);


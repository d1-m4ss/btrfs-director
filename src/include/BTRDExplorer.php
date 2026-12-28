<?php
declare(strict_types=1);
function btrdReadAuth(array $ctx): void {if(($ctx['auth']['authenticated']??false)!==true)btrdFail('AUTH_REQUIRED','Authentication required');}
function btrdSnapshotCurrent(array $ctx,array $ref): array {
 $current=btrdCurrentRef($ctx,btrdObjectRef($ref));if(($current['object']['ro']??false)!==true)btrdFail('SNAPSHOT_READONLY_REQUIRED','File recovery requires a read-only snapshot');return$current;
}
function btrdExplore(array $ctx,array $ref,array $query): array {
 btrdFields($query,['path_token','search','sort','direction','offset','limit','type','hidden','wake']);$path=$query['path_token']??'';if(!is_string($path))btrdFail('INVALID_PATH_TOKEN','Expected opaque path token');btrdPathTokenDecode($path);btrdReadAuth($ctx);
 if(array_key_exists('wake',$query)&&!is_bool($query['wake']))btrdFail('INVALID_INPUT','Wake choice must be boolean');
 // An explicit wake lets a sleeping hard disk spin up: the read stays bounded, but longer than a preview.
 if(($query['wake']??false)===true){$ctx['request_scoped']=false;$ctx['execution_deadline']=($ctx['clock'])()+60;foreach(['identity','list','browse']as$operation)$ctx['execution_limits'][$operation]=min($ctx['execution_limits'][$operation]??60,60);}
 $sort=$query['sort']??'name';$direction=$query['direction']??'asc';$offset=$query['offset']??0;$limit=$query['limit']??100;$search=$query['search']??'';$kind=$query['type']??'all';$hidden=$query['hidden']??false;
 if(!in_array($sort,['name','size','mtime'],true)||!in_array($direction,['asc','desc'],true)||!in_array($kind,['all','file','directory'],true)||!is_bool($hidden)||!is_int($offset)||$offset<0||!is_int($limit)||$limit<1||$limit>500||!is_string($search)||strlen($search)>256)btrdFail('INVALID_INPUT','Invalid browse query');
 $current=btrdSnapshotCurrent($ctx,$ref);$root=btrdObjectRoot($current);$response=btrdExecConfined($ctx,'browse',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0','path_token'=>$path]]);$data=$response['data'];
 if(($data['complete']??false)!==true||!is_array($data['entries']??null))btrdFail('BROWSE_INCOMPLETE','Native listing is incomplete');$entries=[];
 foreach($data['entries']as$entry){if(!is_string($entry['path_token']??null)||!in_array($entry['type']??null,['file','directory','symlink','other','special'],true))btrdFail('NATIVE_PROTOCOL','Malformed browser entry');$bytes=btrdPathTokenDecode($entry['path_token']);$entry['name']=basename($bytes);if($search!==''&&stripos($entry['name'],$search)===false)continue;if(!$hidden&&str_starts_with($entry['name'],'.'))continue;if($kind!=='all'&&($entry['type']??null)!==$kind)continue;$entries[]=$entry;}
 usort($entries,static function($a,$b)use($sort,$direction){$result=$sort==='name'?strcmp($a['name'],$b['name']):(($a[$sort]??0)<=>($b[$sort]??0));if($result===0)$result=strcmp($a['path_token'],$b['path_token']);return$direction==='desc'?-$result:$result;});
 $decoded=btrdPathTokenDecode($path);$parent=$decoded===''?'':dirname($decoded);if($parent==='.')$parent='';return['ref'=>$ref,'path_token'=>$path,'parent_token'=>btrdPathTokenEncode($parent),'display_path'=>'/'.$decoded,'entries'=>array_slice($entries,$offset,$limit),'total'=>count($entries),'offset'=>$offset,'limit'=>$limit,'complete'=>true];
}
function btrdDownloadCreate(array $ctx,array $ref,string $pathToken): array {
 btrdReadAuth($ctx);btrdPathTokenDecode($pathToken);$ref=btrdObjectRef($ref);btrdSnapshotCurrent($ctx,$ref);$id=bin2hex(random_bytes(24));$now=($ctx['clock'])();btrdStateCas($ctx,'downloads',$id,0,['schema'=>1,'kind'=>'file','ref'=>$ref,'path_token'=>$pathToken,'created'=>$now,'expires'=>$now+600,'session_hash'=>hash('sha256',$ctx['auth']['session_id']??''),'consumed'=>false]);return['token'=>$id,'expires'=>$now+600];
}
function btrdArchiveDownloadCreate(array $ctx,string $artifactId): array {
 btrdReadAuth($ctx);btrdArchiveExpire($ctx);$artifact=btrdStateReadOptional($ctx,'artifact_records',$artifactId);if($artifact===null||($artifact['state']??'complete')!=='complete'||($artifact['expires']??PHP_INT_MAX)<=($ctx['clock'])()||!hash_equals($artifact['session_hash'],hash('sha256',$ctx['auth']['session_id']??'')))btrdFail('DOWNLOAD_INVALID','Artifact does not belong to this session');$id=bin2hex(random_bytes(24));$now=($ctx['clock'])();btrdStateCas($ctx,'downloads',$id,0,['schema'=>1,'kind'=>'archive','artifact_id'=>$artifactId,'sha256'=>$artifact['sha256'],'created'=>$now,'expires'=>$now+600,'session_hash'=>$artifact['session_hash'],'consumed'=>false]);return['token'=>$id,'expires'=>$now+600];
}
function btrdDownload(array $ctx,string $token): array {
 $buffer='';$metadata=[];$result=btrdDownloadStream($ctx,$token,static function(string $chunk,array $info)use(&$buffer,&$metadata):void{if(strlen($buffer)+strlen($chunk)>16777216)btrdFail('DOWNLOAD_LIMIT','Use the streaming download endpoint for large files');$metadata=$info;$buffer.=$chunk;});return ['base64'=>base64_encode($buffer),'bytes'=>$result['bytes'],'sha256'=>$result['sha256'],'filename'=>$metadata['filename'],'content_type'=>$metadata['content_type']];
}
function btrdReadChunk(array $ctx,array $root,string $token,int $offset,?string $ino=null,int $length=1048576): array {
 if($offset<0||$length<1||$length>8388608)btrdFail('INVALID_INPUT','Invalid native chunk range');btrdPathTokenDecode($token);$payload=['alias'=>'source/0','path_token'=>$token,'offset'=>$offset,'length'=>$length];if($ino!==null)$payload['ino']=$ino;
 $reply=btrdExecConfined($ctx,'readfile',['expected_scope'=>['roots'=>[$root]],'payload'=>$payload]);$data=$reply['data'];$bytes=base64_decode($data['base64']??'',true);if($bytes===false||!is_int($data['bytes']??null)||strlen($bytes)!==$data['bytes']||$data['bytes']>$length||($data['offset']??null)!==$offset||!is_int($data['total_size']??null)||$data['total_size']<0||$offset+$data['bytes']>$data['total_size']||!is_bool($data['eof']??null)||$data['eof']!==($offset+$data['bytes']===$data['total_size'])||!is_string($data['mtime_ns']??null)||!preg_match('/^-?[0-9]+:[0-9]{9}$/D',$data['mtime_ns'])||!is_string($data['ctime_ns']??null)||!preg_match('/^-?[0-9]+:[0-9]{9}$/D',$data['ctime_ns'])||!is_int($data['mtime']??null)||!is_string($data['ino']??null)||($ino!==null&&$ino!==$data['ino'])||(!$data['eof']&&$data['bytes']===0))btrdFail('NATIVE_PROTOCOL','Native file chunk did not match pinned range');$data['raw']=$bytes;return$data;
}
function btrdDownloadConsume(array $ctx,string $token): array {
 btrdReadAuth($ctx);if(!preg_match('/^[a-f0-9]{48}$/D',$token))btrdFail('DOWNLOAD_INVALID','Invalid download token');$record=btrdStateReadOptional($ctx,'downloads',$token);if($record===null)btrdFail('DOWNLOAD_INVALID','Unknown download token');if($record['consumed'])btrdFail('DOWNLOAD_REPLAY','Download token already used');$now=($ctx['clock'])();if($now<$record['created']||$now>=$record['expires'])btrdFail('DOWNLOAD_EXPIRED','Download token expired');if(!hash_equals($record['session_hash'],hash('sha256',$ctx['auth']['session_id']??'')))btrdFail('DOWNLOAD_INVALID','Download belongs to another session');$record['consumed']=true;return btrdStateCas($ctx,'downloads',$token,$record['revision'],$record);
}
function btrdDownloadStream(array $ctx,string $token,callable $emit): array {
 $record=btrdDownloadConsume($ctx,$token);$hash=hash_init('sha256');$offset=0;
 if($record['kind']==='archive-stream'){
  if(!is_array($record['path_tokens']??null)||!array_is_list($record['path_tokens'])||count($record['path_tokens'])<1||count($record['path_tokens'])>1000)btrdFail('DOWNLOAD_INVALID','Invalid download grant');
  $plan=btrdArchivePlan($ctx,['ref'=>$record['ref'],'path_tokens'=>$record['path_tokens']]);
  if($plan['files']){$first=$plan['files'][0];$probe=btrdReadChunk($ctx,$plan['root'],$first['path_token'],0,$first['ino']??null);if($probe['total_size']!==$first['size']||(isset($first['mtime'])&&$probe['mtime']!==$first['mtime']))btrdFail('IDENTITY_CHANGED','Selected file changed after archive preview');}
  $name='snapshot.zip';
  if(count($record['path_tokens'])===1){$base=basename(btrdPathTokenDecode($record['path_tokens'][0]));if($base!==''&&$base!=='.'&&$base!=='..')$name=$base.'.zip';}
  $metadata=['filename'=>$name,'content_type'=>'application/zip','total_size'=>btrdZipStreamSize($plan)];$emit('',$metadata);$total=0;
  // Never past the announced length, and never silently short of it: either would pass for a whole file.
  $result=btrdZipStreamChunks($ctx,$plan,static function(string $chunk)use($emit,$metadata,&$hash,&$total):void{if($chunk==='')return;if(strlen($chunk)>$metadata['total_size']-$total)btrdFail('READBACK_UNVERIFIED','Archive stream exceeds its announced size');hash_update($hash,$chunk);$emit($chunk,$metadata);$total+=strlen($chunk);});
  if($total!==$metadata['total_size'])btrdFail('READBACK_UNVERIFIED','Archive stream ended short of its announced size');
  return['bytes'=>$total,'sha256'=>hash_final($hash),'files'=>$result['files'],'directories'=>$result['directories'],'exclusions'=>$result['exclusions']]+$metadata;
 }
 if($record['kind']==='archive'){$path=btrdRunPath($ctx).'/artifacts/'.$record['artifact_id'].'.zip';btrdStateAvailable($ctx);btrdPrivateDirectory(dirname($path));btrdPrivateFile($path);if(!hash_equals($record['sha256'],hash_file('sha256',$path)))btrdFail('ARTIFACT_CHANGED','Archive preflight readback failed');$fd=btrdOpenPrivate($path);try{$metadata=['filename'=>'snapshot.zip','content_type'=>'application/zip','total_size'=>fstat($fd)['size']];$emit('',$metadata);while(!feof($fd)){$bytes=fread($fd,1048576);if($bytes===false)btrdFail('ARTIFACT_CHANGED','Archive read failed');if($bytes==='')break;hash_update($hash,$bytes);$emit($bytes,$metadata);$offset+=strlen($bytes);}}finally{fclose($fd);}$digest=hash_final($hash);if($offset!==$metadata['total_size']||!hash_equals($record['sha256'],$digest))btrdFail('ARTIFACT_CHANGED','Archive streaming readback failed');return['bytes'=>$offset,'sha256'=>$digest]+$metadata;}
 if(($record['kind']??null)!=='file')btrdFail('DOWNLOAD_INVALID','Unknown download kind');
 $current=btrdSnapshotCurrent($ctx,$record['ref']);$root=btrdObjectRoot($current);$chunk=btrdReadChunk($ctx,$root,$record['path_token'],0);$metadata=['filename'=>basename(btrdPathTokenDecode($record['path_token'])),'content_type'=>'application/octet-stream','total_size'=>$chunk['total_size']];$ino=$chunk['ino'];$mtime=$chunk['mtime'];$mtimeNs=$chunk['mtime_ns'];$ctimeNs=$chunk['ctime_ns'];$emit('',$metadata);
 do{if($chunk['total_size']!==$metadata['total_size']||$chunk['ino']!==$ino||$chunk['mtime']!==$mtime||$chunk['mtime_ns']!==$mtimeNs||$chunk['ctime_ns']!==$ctimeNs)btrdFail('IDENTITY_CHANGED','File changed during download');hash_update($hash,$chunk['raw']);$emit($chunk['raw'],$metadata);$offset+=$chunk['bytes'];if($chunk['eof'])break;$chunk=btrdReadChunk($ctx,$root,$record['path_token'],$offset,$ino);}while(true);return['bytes'=>$offset,'sha256'=>hash_final($hash)]+$metadata;
}
/**
 * The answer of BTRDDownload.php, as zfsmStreamDownload in ZFS Director: headers wait for the first file bytes, so a failure
 * before them is still an ordinary refusal. A later one leaves the answer short of its Content-Length, which the browser
 * sees as a broken download, and is listed in Jobs. A prepared ZIP is not listed.
 */
function btrdDownloadSend(array $ctx,string $token,callable $header,callable $write,callable $aborted): void {
 $started=false;$sent=0;$total=0;$now=($ctx['clock'])();$previous=ignore_user_abort(true);
 $begin=static function(array $metadata)use(&$started,&$total,$header):void{$started=true;$total=$metadata['total_size'];
  $header('Content-Type: '.$metadata['content_type']);$header('Content-Length: '.$total);
  $header('X-Accel-Buffering: no');// Otherwise nginx spools gigabytes into a temporary file.
  $header("Content-Disposition: attachment; filename=\"snapshot-download\"; filename*=UTF-8''".rawurlencode($metadata['filename']));};
 try{
  $result=btrdDownloadStream($ctx,$token,static function(string $chunk,array $metadata)use(&$started,&$sent,$begin,$write,$aborted):void{if($chunk==='')return;if(!$started)$begin($metadata);$write($chunk);$sent+=strlen($chunk);if($aborted())btrdFail('DOWNLOAD_ABORTED','The browser disconnected');});
  if(!$started)$begin($result);// an empty file
 }catch(Throwable$error){
  if(!$started)throw$error;
  // Nothing may be appended to an attachment already in flight.
  try{btrdDownloadInterrupted($ctx,$token,$aborted()?'cancelled':'failed',$now,['code'=>$error instanceof BTRDException?$error->errorCode:'DOWNLOAD_FAILED','sent_bytes'=>$sent,'total_bytes'=>$total]);}catch(Throwable){error_log('DOWNLOAD_JOURNAL_FAILED');}
  error_log('BTRFS Director: snapshot download was interrupted');
 }finally{ignore_user_abort((bool)$previous);}
}
/** A record of what happened, never work: a finished job that nothing runs or replays. */
function btrdDownloadInterrupted(array $ctx,string $token,string $state,int $started,array $evidence): void {
 $grant=btrdStateRead($ctx,'downloads',$token);if($grant['kind']==='archive')return;$now=($ctx['clock'])();$cancelled=$state==='cancelled';
 btrdStateCas($ctx,'jobs','j'.substr(hash('sha256','download:'.$token),0,40),0,['schema'=>1,'type'=>'download','state'=>$state,'definition_revision'=>0,'definition_id'=>null,'scope'=>btrdScope(['objects'=>[$grant['ref']],'targets'=>[],'exclusions'=>[]]),'payload'=>[],'owner'=>'session:'.$grant['session_hash'],'created'=>$started,'updated'=>$now,'started_at'=>$started,'finished_at'=>$now,'stages'=>[['name'=>'transfer','time'=>$now,'evidence'=>$evidence]],'retained'=>[],
  'error'=>$cancelled?'DOWNLOAD_CANCELLED':'DOWNLOAD_INTERRUPTED','error_message'=>$cancelled?'The browser disconnected; the server transfer was interrupted.':'The file stream ended before all bytes were sent. Request a fresh download.']);
}
/** What holds a name directly inside a subvolume: 'folder', 'file' or 'subvolume'. Null when it is free, and when the listing could not be read: the create looks at the name again. */
function btrdNameTaken(array $ctx,array $current,string $name): ?string {
 try{$response=btrdExecConfined($ctx,'browse',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','path_token'=>'']]);}catch(Throwable){return null;}
 $entries=$response['data']['entries']??null;if(!is_array($entries))return null;
 foreach($entries as$entry){if(!is_array($entry)||!is_string($entry['path_token']??null)||basename(btrdPathTokenDecode($entry['path_token']))!==$name)continue;return(($entry['boundary']??false)===true)?'subvolume':((($entry['type']??null)==='directory')?'folder':'file');}
 return null;
}
/** Ordinary folders directly inside a subvolume, for the tree. Nested subvolumes come from the inventory. */
function btrdDirectoryNames(array $ctx,array $ref): array {
 btrdReadAuth($ctx);$current=btrdCurrentRef($ctx,btrdScopeRef($ref));$response=btrdExecConfined($ctx,'browse',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','path_token'=>'']]);$data=$response['data'];
 if(($data['complete']??false)!==true||!is_array($data['entries']??null))btrdFail('BROWSE_INCOMPLETE','Native listing is incomplete');$names=[];
 foreach($data['entries']as$entry){if(($entry['type']??null)!=='directory'||($entry['boundary']??true)!==false||!is_string($entry['path_token']??null))continue;$name=basename(btrdPathTokenDecode($entry['path_token']));// Retained restore files are listed, as ZFS Director lists them, so that they can be deleted.
  if($name==='.btrfs-director'||(preg_match('/^\.btrd-(restore|create)-/',$name)&&!preg_match(BTRD_RESTORE_NAME,$name)))continue;$names[]=preg_match('//u',$name)?$name:'non-UTF-8 name '.bin2hex(substr($name,0,16));}
 sort($names,SORT_NATURAL|SORT_FLAG_CASE);return['ref'=>$ref,'directories'=>$names,'complete'=>true];
}

<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDTypes.php';
require_once __DIR__.'/BTRDScheduler.php';
/** As the bandwidth limit of ZFS Director: bytes per second, with an optional k, m or g. */
const BTRD_BANDWIDTH='/^[1-9][0-9]{0,9}[kmg]?$/D';
/** btrbk ignores rate_limit with only a warning when mbuffer is missing, and would send without any limit. */
function btrdRateLimitProblem(array $definition): ?string {
 if(($definition['bandwidth']??'')===''||($real=realpath('/usr/bin/mbuffer'))!==false&&preg_match('~^/(usr|bin|sbin|lib|lib64)/~',$real)&&is_file($real)&&is_executable($real))return null;
 return'The bandwidth limit needs mbuffer (/usr/bin/mbuffer), which is not available on this server. Install mbuffer or clear the bandwidth limit. Nothing was sent.';
}
function btrdBtrbkConfig(array $definition,string $mode): string {
 if(!in_array($mode,['snapshot','send','plan-retention','plan-schedule','check-config','dry-run'],true))btrdFail('OPERATION_FORBIDDEN','Unsafe btrbk mode');
 $id=$definition['id']??'';if(!is_string($id)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$id))btrdFail('INVALID_CONFIG','Invalid definition ID');
 $incremental=$definition['incremental']??'strict';if(!in_array($incremental,['strict','yes','no'],true))btrdFail('INVALID_CONFIG','Invalid incremental mode');
 if($incremental!=='strict'&&($definition['full_reviewed']??false)!==true)btrdFail('FULL_REVIEW_REQUIRED','Full transfer requires explicit reviewed intent');
 $alias=$definition['source']['alias']??'source/0';if(!is_string($alias)||!preg_match('~^source/[0-9]+$~D',$alias))btrdFail('INVALID_CONFIG','Invalid source alias');
 $lines=['timestamp_format long-iso','snapshot_preserve_min all','target_preserve_min all','incremental '.$incremental,'incremental_clones no','snapshot_dir /btrd/snapshots/'.$id,'volume /btrd/'.$alias,'  subvolume .','    snapshot_name btrd_'.$id];
 foreach(($definition['targets']??[])as$target){
  $tid=$target['id']??'';$ta=$target['alias']??'targets/'.$tid;if(!is_string($tid)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$tid)||$ta!=='targets/'.$tid)btrdFail('INVALID_CONFIG','Invalid target alias');
  if(($target['type']??'local')==='local')$lines[]='    target send-receive /btrd/'.$ta;
  elseif($target['type']==='ssh'){$credential=$target['credential']??[];$cid=$credential['id']??'';$host=$credential['host']??'';$port=$credential['port']??0;$user=$credential['user']??'';if(!is_string($cid)||!preg_match('/^[A-Za-z0-9_-]{1,80}$/D',$cid)||!is_string($host)||(!preg_match('/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/D',$host)&&filter_var($host,FILTER_VALIDATE_IP,FILTER_FLAG_IPV6)===false)||!is_int($port)||$port<1||$port>65535||!is_string($user)||!preg_match('/^[a-z_][a-z0-9_-]{0,31}$/D',$user))btrdFail('INVALID_CONFIG','Invalid pinned SSH endpoint');$lines[]='    target send-receive ssh://'.(str_contains($host,':')?'['.$host.']':$host).':'.$port.'/btrd/'.$ta;$lines[]='      ssh_identity /credentials/'.$cid.'/key';$lines[]='      ssh_user '.$user;}
  else btrdFail('INVALID_CONFIG','Unknown target transport');
  // S13: only btrdSendStream sets this, after it saw that both sides can receive it.
  if(isset($target['stream'])){if(!in_array($target['stream'],['v2','compressed'],true))btrdFail('INVALID_CONFIG','Unknown send stream');$lines[]='      send_protocol 2';if($target['stream']==='compressed')$lines[]='      send_compressed_data yes';}
  if(in_array($mode,['plan-retention','plan-schedule'],true)&&isset($target['retention'])){$retention=$target['retention'];if(!is_array($retention))btrdFail('INVALID_CONFIG','Invalid target retention');$minimum=$retention['minimum_hours']??0;if(!is_int($minimum)||$minimum<0||$minimum>876000)btrdFail('INVALID_CONFIG','Invalid target retention minimum');$windows=[];foreach(['hourly'=>'h','daily'=>'d','weekly'=>'w','monthly'=>'m','yearly'=>'y']as$key=>$unit){$n=$retention[$key]??0;if(!is_int($n)||$n<0||$n>100000)btrdFail('INVALID_CONFIG','Invalid target retention window');if($n)$windows[]=$n.$unit;}$lines[]='      target_preserve_min '.($minimum?$minimum.'h':'latest');$lines[]='      target_preserve '.($windows?implode(' ',$windows):'no');}
 }
 if($mode==='plan-retention'||$mode==='plan-schedule'){
  $retention=$definition['retention']??[];$minimum=$retention['minimum_hours']??0;
  if(!is_int($minimum)||$minimum<0||$minimum>876000)btrdFail('INVALID_CONFIG','Invalid retention minimum');
  $windows=[];foreach(['hourly'=>'h','daily'=>'d','weekly'=>'w','monthly'=>'m','yearly'=>'y']as$key=>$unit){$n=$retention[$key]??0;if(!is_int($n)||$n<0||$n>100000)btrdFail('INVALID_CONFIG','Invalid retention window');if($n)$windows[]=$n.$unit;}
  $lines[1]='snapshot_preserve_min '.($minimum?$minimum.'h':'latest');$lines[2]='target_preserve_min '.($minimum?$minimum.'h':'latest');
  if($windows)array_splice($lines,6,0,['snapshot_preserve '.implode(' ',$windows),'target_preserve '.implode(' ',$windows)]);
 }
 $limit=$definition['bandwidth']??'';
 // For a local and for an SSH receiver alike btrbk runs mbuffer here, behind `btrfs send`.
 if($limit!==''&&in_array($mode,['send','check-config','dry-run'],true)){if(!is_string($limit)||!preg_match(BTRD_BANDWIDTH,$limit))btrdFail('INVALID_CONFIG','Invalid bandwidth limit');array_splice($lines,array_search('volume /btrd/'.$alias,$lines,true),0,['rate_limit '.$limit]);}
 return implode("\n",$lines)."\n";
}
function btrdBtrbk(array $ctx,string $mode,array $definition): array {
 $timing=$definition['timing']??[];if(!is_array($timing))btrdFail('INVALID_TIMING','Definition timing must be an object');$timezone=btrdTimezoneRequire(btrdTimezone(array_key_exists('timezone',$timing)?$timing['timezone']:'UTC'));
 $ssh=[];foreach(($definition['targets']??[])as$i=>$target)if(($target['type']??'local')==='ssh'){if(isset($target['credential_id'])&&function_exists('btrdCredentialFiles'))$definition['targets'][$i]['credential']=btrdCredentialFiles($ctx,$target['credential_id']);$credential=$definition['targets'][$i]['credential']??[];foreach(['id','host','port','user','private_key_path','known_hosts_path']as$key)if(!isset($credential[$key]))btrdFail('INVALID_CREDENTIAL','SSH credential files must come from protected server state');$ssh[]=$credential;}
 $config=btrdBtrbkConfig($definition,$mode);if(($mode==='send'||$mode==='dry-run')&&($problem=btrdRateLimitProblem($definition))!==null)btrdFail('RATE_LIMIT_UNAVAILABLE',$problem);$path=__DIR__.'/../vendor/btrbk/btrbk';$sha='f727fe0c46fa7bd835fa4f1bf13eee66e2685d0c505c7e5f41ed930fde3a9358';
 if(!is_file($path)||!hash_equals($sha,hash_file('sha256',$path)))btrdFail('DEPENDENCY_CHANGED','Pinned btrbk source is missing or changed');
 $result=btrdExecConfined($ctx,'btrbk',['expected_scope'=>$definition['native_scope']??$ctx['native_scope']??[], 'payload'=>['mode'=>$mode,'timezone'=>$timezone,'config'=>$config,'btrbk_path'=>$path,'btrbk_sha256'=>$sha,'ssh_credentials'=>$ssh]+($mode==='send'&&isset($ctx['active_job'])?['job_id'=>$ctx['active_job']]:[])]);
 $raw=base64_decode($result['data']['output_base64']??'',true);if($raw===false||!is_int($result['data']['exit']??null))btrdFail('NATIVE_PROTOCOL','Malformed btrbk process result');
 // The schedule is a table of btrbk's decisions, read by btrdRetentionRules.
 if($mode==='plan-schedule'){$result['data']['schedule']=$raw;return$result;}
 // The configuration check prints configuration lines, not transactions.
 try{$records=$mode==='check-config'?[]:btrdParseBtrbkRaw($raw,'0.32.7');}catch(BTRDException $error){if($result['data']['exit']===0)throw$error;$records=[];$result['data']['parse_error']=$error->errorCode;}
 $result['data']['transactions']=$records;$result['data']['successful_sends']=array_values(array_filter($records,static fn($r)=>$r['type']==='send-receive'&&$r['status']==='success'));return$result;
}
function btrdParseBtrbkRaw(string $text,string $version): array {
 if($version!=='0.32.7')btrdFail('BTRBK_VERSION_UNSUPPORTED','Unknown btrbk parser version');
 if(strlen($text)>16777216)btrdFail('BTRBK_PARSE_FAILED','Oversized btrbk output');$rows=[];
 foreach(explode("\n",$text)as$line){if($line==='')continue;if(!str_starts_with($line,'format=')){if(preg_match('/^(WARNING|WARN|ERROR|DEBUG|TRACE|INFO|NOTE|BTRD_TOOL_[A-Z_]+):/D',$line))continue;btrdFail('BTRBK_PARSE_FAILED','Unexpected btrbk output line');}
  $row=[];$length=strlen($line);$offset=0;
  while($offset<$length){if(!preg_match('/\G([a-z][a-z0-9_]*)=/A',$line,$match,0,$offset))btrdFail('BTRBK_PARSE_FAILED','Malformed btrbk field');$key=$match[1];$offset+=strlen($match[0]);if(array_key_exists($key,$row))btrdFail('BTRBK_PARSE_FAILED','Duplicate btrbk field');$value='';
   if(($line[$offset]??'')==='"'){$end=strpos($line,'"',$offset+1);if($end===false)btrdFail('BTRBK_PARSE_FAILED','Unterminated btrbk format');$value=substr($line,$offset+1,$end-$offset-1);$offset=$end+1;}
   else{do{if(($line[$offset]??'')!=="'")btrdFail('BTRBK_PARSE_FAILED','Unquoted btrbk value');$end=strpos($line,"'",$offset+1);if($end===false)btrdFail('BTRBK_PARSE_FAILED','Unterminated btrbk value');$value.=substr($line,$offset+1,$end-$offset-1);$offset=$end+1;if(substr($line,$offset,2)==="\\'"){$value.="'";$offset+=2;$again=true;}else$again=false;}while($again);}
   $row[$key]=$value;if($offset===$length)break;if($line[$offset]!==' ')btrdFail('BTRBK_PARSE_FAILED','Unexpected btrbk expression');$offset++;if($offset===$length)btrdFail('BTRBK_PARSE_FAILED','Trailing btrbk field separator');
  }
  if(($row['format']??null)!=='transaction'||!isset($row['type'],$row['status'])||!preg_match('/^[a-z][a-z0-9_-]*$/D',$row['type']))btrdFail('BTRBK_PARSE_FAILED','Unknown btrbk record schema');$rows[]=$row;
 }
 return$rows;
}
/** The end of what ssh wrote to standard error; the helper hands it over only for a failed command. */
function btrdSshSaid(array $data): string {
 $text=trim((string)base64_decode((string)($data['messages_base64']??''),true));
 if($text!=='')return': '.(string)json_decode((string)json_encode(substr($text,-300),JSON_INVALID_UTF8_SUBSTITUTE));
 // ssh keeps quiet about a closed connection at LogLevel ERROR; 255 is its own exit code, others are the command's.
 $exit=$data['exit']??null;return': '.($exit===255?'the connection was closed':'the receiver command ended').' without an explanation (exit code '.(is_int($exit)?$exit:'unknown').')';
}
function btrdSshQuery(array $ctx,array $credential,array $roots,string $command,?string $name=null,?string $uuid=null): array {
 if(!in_array($command,['list','identity','manifest'],true))btrdFail('OPERATION_FORBIDDEN','Unknown SSH receiver query');
 btrdBtrbkConfig(['id'=>'probe','source'=>['alias'=>'source/0'],'targets'=>[['id'=>'probe','type'=>'ssh','credential'=>$credential]]],'send');
 $payload=['credential_id'=>$credential['id'],'ssh_credentials'=>[$credential],'command'=>$command];
 if($command!=='list'){if(!is_string($name)||!preg_match('/^[A-Za-z0-9_.+-]{1,255}$/D',$name)||$name==='.'||$name==='..')btrdFail('INVALID_INPUT','Invalid service snapshot name');$payload['name']=$name;$payload['uuid']=btrdUuid($uuid);}
 $native=btrdExecConfined($ctx,'ssh-query',['expected_scope'=>['roots'=>$roots],'payload'=>$payload]);
 if(($native['data']['exit']??1)!==0)btrdFail('SSH_QUERY_FAILED','Pinned receiver query failed'.btrdSshSaid($native['data']??[]),['exit'=>$native['data']['exit']??null]);
 $raw=base64_decode($native['data']['output_base64']??'',true);if($raw===false)btrdFail('NATIVE_PROTOCOL','Malformed SSH receiver output');try{$result=json_decode($raw,true,512,JSON_THROW_ON_ERROR);}catch(JsonException){btrdFail('NATIVE_PROTOCOL','Receiver returned malformed JSON');}
 if(!is_array($result)||($result['schema']??null)!==1||($result['ok']??false)!==true||!is_array($result['data']??null))btrdFail($result['error']['code']??'RECEIVE_UNVERIFIED',$result['error']['message']??'Receiver readback failed');
 return$result['data'];
}

function btrdSshDeleteRetained(array $ctx,array $credential,array $roots,array $target,array $entry): array {
 btrdSshTargetValidate($target);$ref=btrdObjectRef($entry['ref']??[]);$receiver=btrdObjectRef($target['ref']);if(($entry['transport']??null)!=='ssh'||($entry['ro']??false)!==true||$ref['fsid']!==$receiver['fsid']||btrdCanonical($ref['mount_identity'])!==btrdCanonical($receiver['mount_identity'])||($credential['id']??null)!==$target['credential_id']||($credential['revision']??null)!==$target['credential_revision'])btrdFail('REMOTE_SCOPE_CHANGED','Remote retention identity or credential changed');
 foreach(['host','port','user','fingerprint']as$field)if(($credential[$field]??null)!==($receiver['mount_identity'][$field]??null))btrdFail('CREDENTIAL_CHANGED','Retention endpoint or host pin changed');
 $name=btrdPathTokenDecode($ref['path_token']);if(!preg_match('/^[A-Za-z0-9_.+-]{1,255}$/D',$name)||$name==='.'||$name==='..')btrdFail('INVALID_INPUT','Retention requires one exact service snapshot name');
 $expected=['fsid'=>$receiver['fsid'],'receiver_uuid'=>$receiver['uuid'],'receiver_subvol_id'=>$receiver['subvol_id'],'uuid'=>$ref['uuid'],'subvol_id'=>$ref['subvol_id'],'received_uuid'=>btrdUuid($entry['received_uuid']??null)];
 $native=btrdExecConfined($ctx,'ssh-retention-delete',['expected_scope'=>['roots'=>$roots],'payload'=>['credential_id'=>$credential['id'],'ssh_credentials'=>[$credential],'command'=>'delete-retained','name'=>$name,'expected'=>$expected]]);
 if(($native['data']['exit']??1)!==0)btrdFail('REMOTE_DELETE_UNVERIFIED','Typed receiver deletion failed'.btrdSshSaid($native['data']??[]),['exit'=>$native['data']['exit']??null]);$raw=base64_decode($native['data']['output_base64']??'',true);try{$reply=is_string($raw)?json_decode($raw,true,512,JSON_THROW_ON_ERROR):null;}catch(JsonException){$reply=null;}
 $data=$reply['data']??[];if(($reply['schema']??null)!==1||($reply['ok']??false)!==true||($data['verified']??false)!==true||($data['deleted_uuid']??null)!==$ref['uuid']||($data['deleted_subvol_id']??null)!==$ref['subvol_id']||($data['received_uuid']??null)!==$expected['received_uuid'])btrdFail('REMOTE_DELETE_UNVERIFIED','Receiver did not prove the exact deletion');return$data;
}

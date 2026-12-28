<?php
declare(strict_types=1);
/** A protected journal outside a public destination keeps UUID proofs across crashes/renames. */
function btrdJobNativeStateRoot(array $ctx): array {
 btrdStateAvailable($ctx);
 // The helper's Perl step cannot create folders on the flash, so the journal folder exists before it starts.
 btrdSubdirectory($ctx['paths']['state'],'native_journals');$root=['alias'=>'snapshots/jobstate','path_token'=>btrdPathTokenEncode($ctx['paths']['state'])];$reply=btrdExecConfined($ctx,'identity',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>$root['alias']]]);$identity=$reply['data']['identity']??[];btrdStateAvailable($ctx);return btrdNativeRoot($root+array_intersect_key($identity,array_flip(['fsid','uuid','subvol_id','mount_id','ino'])),true);
}
/** One journal identity bound to a mount the job was reviewed for; null when that cannot be proven. */
function btrdNativeJournalBind(array $job,array $identity): ?array {
 $absolute=base64_decode(strtr(is_string($identity['path_token']??null)?$identity['path_token']:'','-_','+/'),true);if($absolute===false||($identity['ino']??null)!=='256')return null;
 foreach(array_merge($job['scope']['objects'],$job['scope']['targets'])as$authority){$mount=$authority['mount_identity']??null;if($authority['fsid']!==($identity['fsid']??null)||!is_array($mount)||!isset($mount['root_token']))continue;$prefix=base64_decode(strtr($mount['root_token'],'-_','+/'),true);if($prefix===false||!str_starts_with($absolute,rtrim($prefix,'/').'/'))continue;
  try{$ref=btrdObjectRef(['fsid'=>$identity['fsid'],'uuid'=>$identity['uuid']??null,'subvol_id'=>(string)($identity['subvol_id']??''),'path_token'=>btrdPathTokenEncode(substr($absolute,strlen(rtrim($prefix,'/'))+1)),'mount_identity'=>$mount]);}catch(BTRDException){return null;}
  return(int)$ref['subvol_id']<256?null:$ref;
 }
 return null;
}
/** Everything a journal still says. Unreadable lines are counted and their UUIDs listed, never guessed at. */
function btrdNativeJournalRead(array $ctx,array $job,bool $proved=false): array {
 $result=['path'=>null,'sha256'=>null,'refs'=>[],'mentioned'=>[],'bad'=>0,'oversized'=>false,'intended'=>[]];
 if(!preg_match('/^j[a-f0-9]{40}$/D',$job['id']))return$result;$directory=$ctx['paths']['state'].'/native_journals';if(!file_exists($directory))return$result;$path=$directory.'/'.$job['id'].'.jsonl';if(!file_exists($path)&&!is_link($path))return$result;if(!$proved)btrdStateAvailable($ctx);btrdPrivateDirectory($directory);btrdPrivateFile($path);
 $result['path']=$path;$result['sha256']=hash_file('sha256',$path);if(filesize($path)>4194304){$result['bad']=1;$result['oversized']=true;return$result;}
 $refs=[];$mentioned=[];$intended=[];$made=[];foreach(file($path,FILE_IGNORE_NEW_LINES)as$line){
  $record=json_decode($line,true,64);$valid=is_array($record)&&($record['job_id']??null)===$job['id'];
  if($valid)foreach(['original_snapshot','created_snapshot']as$kind){$identity=$record['recovery'][$kind]??null;if(!is_array($identity))continue;$ref=btrdNativeJournalBind($job,$identity);if($ref===null){$valid=false;continue;}$refs[btrdObjectKey($ref)]=['ref'=>$ref,'reason'=>'native-'.$kind,'job_id'=>$job['id']];}
  // A snapshot into an own folder is announced by its path alone, before it is taken.
  if($valid){$made[]=$record['recovery']['created_snapshot']['path_token']??null;if(is_string($token=$record['recovery']['intended_path_token']??null)&&!isset($record['recovery']['created_snapshot']))$intended[$token]=true;continue;}
  ++$result['bad'];preg_match_all('/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i',$line,$found);foreach($found[0]as$uuid)$mentioned[strtolower($uuid)]=true;
 }
 foreach(array_merge($job['scope']['objects'],$job['scope']['targets'])as$object)unset($mentioned[$object['fsid']]);foreach($refs as$item)unset($mentioned[$item['ref']['uuid']]);
 $result['intended']=array_values(array_diff(array_map('strval',array_keys($intended)),array_filter($made)));
 $result['refs']=array_values($refs);$result['mentioned']=array_keys($mentioned);return$result;
}
function btrdNativeJournalDamagedMessage(string $jobId): string {return 'The saved journal of job '.$jobId.' is damaged. Open Jobs and use Review damaged journal.';}
function btrdNativeJournalRefs(array $ctx,array $job,bool $proved=false): array {
 $journal=btrdNativeJournalRead($ctx,$job,$proved);if($journal['bad'])btrdFail('STATE_CORRUPT',btrdNativeJournalDamagedMessage($job['id']));return$journal['refs'];
}

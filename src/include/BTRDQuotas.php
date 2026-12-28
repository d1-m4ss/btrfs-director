<?php
declare(strict_types=1);
function btrdParseQgroups(string $text): array {
 $lines=preg_split('/\r?\n/',trim($text));if(count($lines)<2||!preg_match('/^qgroupid\s+rfer\s+excl(?:\s+max_rfer\s+max_excl)?$/D',trim(array_shift($lines))))btrdFail('QGROUPS_INCOMPLETE','Unsupported qgroup output header');$groups=[];foreach($lines as$line){$line=trim($line);if($line===''||preg_match('/^[\s-]+$/D',$line))continue;if(!preg_match('/^([0-9]+\/[0-9]+)\s+([0-9]+)\s+([0-9]+)(?:\s+(none|[0-9]+)\s+(none|[0-9]+))?$/D',$line,$m))btrdFail('QGROUPS_INCOMPLETE','Partial or inconsistent qgroup row');$groups[]=['id'=>$m[1],'referenced'=>$m[2],'exclusive'=>$m[3],'max_referenced'=>($m[4]??'none')==='none'?null:$m[4],'max_exclusive'=>($m[5]??'none')==='none'?null:$m[5]];}return['groups'=>$groups,'complete'=>true];
}
function btrdQuotaState(array $ctx,array $filesystem,bool $statusOnly=false): array {
 return btrdQuotaRead($ctx,btrdCurrentRef($ctx,btrdFilesystemRef($filesystem)),$statusOnly);
}
/** $statusOnly asks without the qgroup list, which turning quotas off does not need. */
function btrdQuotaRead(array $ctx,array $current,bool $statusOnly=false): array {
 $root=btrdObjectRoot($current);$reply=btrdExecConfined($ctx,'quota-state',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']+($statusOnly?['status_only'=>true]:[])]);$state=$reply['data'];if(!is_bool($state['enabled']??null)||!is_bool($state['consistent']??null)||!is_bool($state['rescan_running']??null))btrdFail('QGROUPS_INCOMPLETE','Quota state lacks consistency evidence');return$state;
}
function btrdQuotaPlan(array $ctx,string $action,array $request): array {
 if(!in_array($action,['limit','enable','disable','rescan'],true))btrdFail('INVALID_INPUT','Unknown qgroup action');btrdFields($request,['ref','qgroup','bytes'],['ref']);$ref=btrdFilesystemRef($request['ref']);if($action==='limit'&&(!is_string($request['qgroup']??null)||!preg_match('/^[0-9]+\/[0-9]+$/D',$request['qgroup'])||!is_string($request['bytes']??null)||(!preg_match('/^(0|[1-9][0-9]{0,19}|none)$/D',$request['bytes'])||($request['bytes']!=='none'&&strlen($request['bytes'])===20&&strcmp($request['bytes'],'18446744073709551615')>0))))btrdFail('INVALID_INPUT','Qgroup and exact byte limit required');$state=btrdQuotaState($ctx,$ref,$action==='disable');if(($state['rescan_running']??true)===true||(!in_array($action,['rescan','disable'],true)&&($state['consistent']??false)!==true))return btrdOutcome(false,'QUOTA_INCONSISTENT');if(($action==='rescan'||$action==='disable')&&($state['enabled']??false)!==true)return btrdOutcome(false,'QUOTA_DISABLED');if($action==='rescan'&&($state['mode']??null)==='squota')return btrdOutcome(false,'QUOTA_RESCAN_UNSUPPORTED');return btrdOutcome(true,'QUOTA_PLANNED',['action'=>$action,'state'=>$state]);
}
function btrdQuota(array $ctx,array $job): array {
 $job=btrdRunningOperation($ctx,$job,['quota']);$p=$job['payload'];$action=$p['quota_action']??'limit';$request=['ref'=>$p['ref'],'qgroup'=>$p['qgroup']??'','bytes'=>$p['limit']??''];if($request['bytes']==='0')$request['bytes']='none';$plan=btrdQuotaPlan($ctx,$action,$request);if(!$plan['ok'])return$plan+['effect'=>false];$current=btrdCurrentRef($ctx,$p['ref']);$reply=btrdExecConfined($ctx,'quota',['expected_scope'=>['roots'=>[btrdObjectRoot($current)]],'payload'=>['alias'=>'source/0','action'=>$action,'qgroup'=>$request['qgroup'],'bytes'=>$request['bytes']]]);return btrdOutcome(($reply['data']['verified']??false)===true,'QUOTA_RESULT',['verified'=>($reply['data']['verified']??false)===true,'native'=>$reply['data']]);
}
/** The answer of quota_state: what the page shows, without internal qgroup evidence. */
function btrdQuotaView(array $ctx,array $ref,callable $read): array {
 $result=['ref'=>$ref,'fsid'=>$ref['fsid'],'known'=>true,'observed_at'=>($ctx['clock'])()];
 try{$state=$read();}catch(BTRDException$e){$result['known']=false;$result['reason']=$e->errorCode;return$result;}
 $enabled=($state['enabled']??false)===true;$consistent=($state['consistent']??false)===true;$rescan=($state['rescan_running']??false)===true;$result['state']=['enabled'=>$enabled,'consistent'=>$consistent,'rescan_running'=>$rescan];
 // Classic qgroups and simple quotas count differently; the page never compares or mixes them.
 if($enabled&&($state['mode']??null)==='squota')$result['state']['mode']='squota';
 if($rescan&&is_string($state['rescan_progress']??null)&&preg_match('/^[0-9]{1,20}$/D',$state['rescan_progress']))$result['state']['rescan_progress']=$state['rescan_progress'];
 if($enabled&&$consistent&&!$rescan&&is_array($state['groups']??null)){$groups=[];$valid=true;foreach($state['groups']as$group){if(!is_array($group)||!is_string($group['id']??null)||!preg_match('/^[0-9]+\/[0-9]+$/D',$group['id'])||!is_string($group['referenced']??null)||!preg_match('/^[0-9]+$/D',$group['referenced'])||!is_string($group['exclusive']??null)||!preg_match('/^[0-9]+$/D',$group['exclusive'])){$valid=false;break;}foreach(['max_referenced','max_exclusive']as$key)if(isset($group[$key])&&(!is_string($group[$key])||!preg_match('/^[0-9]+$/D',$group[$key]))){$valid=false;break 2;}$groups[]=['id'=>$group['id'],'referenced'=>$group['referenced'],'exclusive'=>$group['exclusive'],'max_referenced'=>$group['max_referenced']??null,'max_exclusive'=>$group['max_exclusive']??null];if(count($groups)>100000){$valid=false;break;}}
  if($valid){$result['groups_included']=true;$result['groups']=$groups;$alerts=btrdQuotaUsageAlerts($groups,btrdAlertPreferences($ctx));if($alerts)$result['alerts']=$alerts;}else{$result['known']=false;$result['reason']='QGROUPS_INCOMPLETE';unset($result['state']);}
 }elseif($enabled&&$consistent&&!$rescan){$result['known']=false;$result['reason']='QGROUPS_INCOMPLETE';unset($result['state']);}else{$result['groups_included']=false;}
 return$result;
}
/** Ported from zfsmQuotaUsageAlerts of ZFS Director: limits against the space alert thresholds. */
function btrdQuotaUsageAlerts(array $groups,array $config): array {
 $alerts=[];foreach($groups as$row)foreach([['referenced','max_referenced'],['exclusive','max_exclusive']]as[$used,$limit]){
  if((float)($row[$limit]??0)<=0)continue;$percent=(float)$row[$used]/(float)$row[$limit]*100;
  if($percent<(int)($config['space_warning_percent']??80))continue;
  $alerts[]=['severity'=>$percent>=(int)($config['space_critical_percent']??90)?'error':'warning','reason'=>'Qgroup '.$row['id'].' uses '.round($percent,1).'% of its '.$used.' limit.'];
  if(count($alerts)>=100)return$alerts;
 }return$alerts;
}

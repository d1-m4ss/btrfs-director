<?php
declare(strict_types=1);
/** How a scrub or balance ended, its notifications ("started" and "finished") and its live progress. */
const BTRD_ANNOUNCED_JOBS=['scrub-start','scrub-resume','balance-start','balance-resume'];
/** A finish this old is no news any more: notifications that were off are not sent in a flood later. */
const BTRD_ANNOUNCE_SECONDS=86400;
function btrdMaintenanceNotices(array $ctx): bool {return(btrdStateReadOptional($ctx,'preferences','notices')['maintenance_notices']??true)!==false;}
/** The numbers of "btrfs scrub status"; a line that btrfs does not print stays null. */
function btrdScrubNumbers(string $text): array {
 $line=static fn(string $label): ?string=>preg_match('/^[ \t]*'.$label.':[ \t]*(.*?)[ \t]*$/m',$text,$m)===1?$m[1]:null;
 $numbers=['duration'=>$line('Duration'),'total'=>$line('Total to scrub'),'done'=>null,'percent'=>null,'rate'=>$line('Rate'),'left'=>$line('Time left'),
  'found'=>null,'corrected'=>(int)($line('Corrected')??0),'uncorrectable'=>(int)($line('Uncorrectable')??0)];
 if(preg_match('/^(\S+)[ \t]+\(([0-9.]+)%\)$/D',(string)$line('Bytes scrubbed'),$m)===1){$numbers['done']=$m[1];$numbers['percent']=min(100.0,(float)$m[2]);}
 $summary=$line('Error summary');
 if($summary==='no errors found')$numbers['found']=0;elseif($summary!==null&&preg_match_all('/=(\d+)/',$summary,$m))$numbers['found']=array_sum(array_map('intval',$m[1]));
 return$numbers;
}
function btrdDurationWords(int $seconds): string {return sprintf('%d:%02d:%02d',intdiv($seconds,3600),intdiv($seconds,60)%60,$seconds%60);}
/**
 * How this scrub or balance job ended: code, words, severity (normal, warning, alert) and detail lines. Null while it
 * runs, waits or is paused, and for a job that never reached the disk.
 */
function btrdMaintenanceOutcome(array $job): ?array {
 if(in_array($job['state'],['queued','running'],true)||in_array($job['error']??null,['TURNED_OFF','SCHEDULE_WAITING'],true))return null;
 $scrub=str_starts_with($job['type'],'scrub-');$evidence=[];$status=null;
 foreach($job['stages']as$stage){if(($stage['name']??null)==='result')$evidence=($stage['evidence']??[])+$evidence;if(isset($stage['evidence']['status']['text']))$status=$stage['evidence']['status']['text'];}
 $paused=!$scrub&&$job['state']==='completed'&&($evidence['paused']??false)===true;
 // A paused balance has not ended, until it is cancelled or an array stop ends it.
 if($paused&&!isset($job['paused_cancelled'])&&!isset($job['stopped_by']))return null;
 $at=(int)($job['ended_at']??$job['finished_at']??$job['updated']??0);$lines=[];$severity='normal';
 $took=isset($job['started_at'],$job['finished_at'])?btrdDurationWords(max(0,$job['finished_at']-$job['started_at'])):null;
 if($scrub){
  $numbers=$status===null?null:btrdScrubNumbers($status);if($numbers!==null)$took=$numbers['duration']??$took;
  if($took!==null)$lines[]='Duration: '.$took;
  if($numbers!==null){if(($checked=$numbers['done']??$numbers['total'])!==null)$lines[]='Data checked: '.$checked;
   if($numbers['found']!==null)$lines[]='Errors: '.$numbers['found'].' found, '.$numbers['corrected'].' corrected, '.$numbers['uncorrectable'].' uncorrectable';}
 }else{
  if($took!==null)$lines[]='Duration: '.$took;
  if(isset($evidence['native']['moved']))$lines[]='Chunks moved: '.$evidence['native']['moved'];
  if(isset($evidence['unallocated_before'],$evidence['unallocated_after']))$lines[]='Unallocated: '.btrdSizeWords((float)$evidence['unallocated_before']).' → '.btrdSizeWords((float)$evidence['unallocated_after']);
 }
 $moved=$evidence['native']['moved']??null;
 $end=static fn(string $code,string $text,string $severity)=>['code'=>$code,'text'=>$text,'severity'=>$severity,'lines'=>$lines,'at'=>$at,'moved'=>$moved];
 // A cancelled or stopped scrub has no warning of its own; what it found counts all the same.
 $uncorrectable=($job['warning']??null)==='SCRUB_UNCORRECTABLE'||$scrub&&($numbers['uncorrectable']??0)>0;
 if($uncorrectable)return$end('failed','Uncorrectable errors found','alert');
 if($paused||$job['state']==='cancelled'||isset($job['stopped_by'])&&$job['state']!=='completed')return isset($job['stopped_by'])?$end('stopped','Stopped by array stop','warning'):$end('cancelled','Cancelled','normal');
 if($job['state']==='completed'){
  if($scrub&&($numbers['corrected']??0)>0)return$end('completed','Completed, errors corrected','warning');
  return$end('completed',$scrub&&($numbers['found']??null)===0?'Completed, no errors':'Completed','normal');
 }
 if(($job['error']??null)==='NO_SPACE')return$end('failed','Stopped: no space','warning');
 return$end('failed','Failed: '.lcfirst(rtrim(btrdReasonWords((string)($job['error']??'FAILED'),$job['error_message']??null),'.')),'warning');
}
/** Whether this job reached the disk: only then it has a "started" and a "finished". */
function btrdAnnounceable(array $job): bool {
 return($job['announce']??false)===true&&in_array($job['type'],BTRD_ANNOUNCED_JOBS,true)&&array_intersect(['scrub-intent','balance-intent'],array_column($job['stages'],'name'))!==[];
}
/**
 * Exactly one start and one finish per job. The mark is written on the job before the script runs, so a runner that
 * dies cannot send it twice; a send that fails takes the mark back and is tried by the next pass. A mark is false for
 * an event that was not sent; a finish that was sent keeps its severity, and only then the problem counts as said.
 */
function btrdMaintenanceAnnounce(array $ctx,int $wait=0): array {
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'locks').'/.announce');
 // $wait seconds for another sender to finish: what it marks is then seen by the caller.
 for($tries=$wait*10;!flock($gate,LOCK_EX|LOCK_NB);$tries--){if($tries<=0){fclose($gate);return[];}($ctx['wait']??static fn()=>usleep(100000))();}
 try{
  $sent=[];$on=null;$now=($ctx['clock'])();$jobs=btrdStateList($ctx,'jobs');usort($jobs,static fn($a,$b)=>[$a['created']??0,$a['id']]<=>[$b['created']??0,$b['id']]);
  foreach($jobs as$job){
   if(!btrdAnnounceable($job))continue;$ended=btrdMaintenanceOutcome($job);$events=[];
   if(str_ends_with($job['type'],'-start')&&!isset($job['notified']['start']))$events['start']=$ended['at']??null;
   if($ended!==null&&!isset($job['notified']['finish']))$events['finish']=$ended['at'];
   foreach($events as$event=>$at){
    $on??=btrdAlertPreferences($ctx)['notifications_enabled']&&btrdMaintenanceNotices($ctx);
    $type=str_starts_with($job['type'],'scrub-')?'Scrub':'Balance';$ref=$job['scope']['objects'][0]??[];$mount=btrdShownMount($ref)?:'the filesystem';
    $mark=static fn(bool|string|null $value)=>btrdJobMerge($ctx,$job['id'],static function(array $current)use($event,$value): array{if($value===null)unset($current['notified'][$event]);else$current['notified'][$event]=$value;return$current;});
    $mark(false);
    if(!$on||$at!==null&&$now-$at>BTRD_ANNOUNCE_SECONDS)continue;
    $how=($job['authorization']['kind']??null)==='grant'?'by the schedule':'by hand';
    $text=$event==='start'?[$type.' of '.$mount.' started '.$how.'.']:[$type.' of '.$mount.': '.$ended['text'].'.',...$ended['lines']];
    if(btrdNotify($ctx,'BTRFS '.$mount.': '.$type.($event==='start'?' started':' finished'),$text[0],implode("\n",$text),$severity=$event==='start'?'normal':$ended['severity'])){$sent[]=$job['id'].':'.$event;$mark($event==='start'?true:$severity);
     if($severity==='alert'&&$type==='Scrub'&&is_string($ref['fsid']??null))btrdScrubErrorsSaid($ctx,$ref['fsid']);}
    else{$mark(null);break;}
   }
  }
  return$sent;
 }finally{flock($gate,LOCK_UN);fclose($gate);}
}
/** From a worker, around its job: a notification that fails never fails the job. */
function btrdAnnounceQuietly(array $ctx,int $wait=0): void {
 try{btrdMaintenanceAnnounce($ctx,$wait);}catch(Throwable$error){error_log('BTRD_ANNOUNCE_FAILED '.($error instanceof BTRDException?$error->errorCode:'ERROR'));}
}
/** Progress of the running scrubs and balances in a job list, from the kernel's numbers. Only they are asked. */
function btrdJobsLive(array $ctx,array $history): array {
 if(!is_array($history['active']??null))return$history;
 foreach($history['active']as&$job){
  if(($job['state']??null)!=='running'||!in_array($job['type']??null,BTRD_ANNOUNCED_JOBS,true))continue;
  try{
   $filesystem=btrdStoredRecord($ctx,(string)($job['scope']['objects'][0]['fsid']??''))['filesystem']??null;if($filesystem===null)continue;$cancelling=($job['cancel_requested']??false)===true;
   if(str_starts_with($job['type'],'scrub-')){
    $status=btrdScrubStatus($ctx,$filesystem);if(($status['kernel_active']??null)!==true)continue;
    $job['live']=array_intersect_key(btrdScrubNumbers($status['text']),['done'=>1,'total'=>1,'percent'=>1,'rate'=>1,'left'=>1])+['kind'=>'scrub','paused'=>false,'cancelling'=>$cancelling];
   }else{
    $status=btrdBalanceStatus($ctx,$filesystem);if(($status['active']??false)!==true)continue;$done=(int)$status['completed'];$total=(int)$status['expected'];
    $job['live']=['kind'=>'balance','done'=>$done,'total'=>$total,'percent'=>$total>0?min(100,intdiv($done*100,$total)):null,'paused'=>$status['paused'],'cancelling'=>$cancelling||$status['cancel_requested']];
   }
  }catch(BTRDException$error){error_log('BTRD_PROGRESS_FAILED '.$error->errorCode);}
 }
 unset($job);return$history;
}

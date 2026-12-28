<?php
declare(strict_types=1);
/** Whether Director runs its schedules and jobs, and why not. Reads the flash state and RAM only, no disk. */
function btrdScheduleCount(array $ctx): int {return count(array_filter(btrdStateList($ctx,'definitions'),static fn($definition)=>($definition['enabled']??false)===true))+count(btrdPlanEnabled($ctx));}
/** A start or a stop holds the transition gate alone; anything else shares it. */
function btrdTransitionActive(): bool {
 $gate=btrdOpenPrivate(btrdRuntimeOwner().'/.lifecycle');$free=flock($gate,LOCK_SH|LOCK_NB);if($free)flock($gate,LOCK_UN);fclose($gate);return!$free;
}
/** false only when emhttp says that the array is not started; unknown counts as started. */
function btrdArrayStarted(array $ctx=[]): bool {
 return in_array(btrdArrayState($ctx),['','Started'],true);
}
/** Started, Stopped, Starting, Stopping … as emhttp says; '' when unknown. */
function btrdArrayState(array $ctx): string {
 $var=@parse_ini_file($ctx['paths']['var_ini']??'/var/local/emhttp/var.ini');$state=is_array($var)?($var['fsState']??null):null;return is_string($state)?$state:'';
}
function btrdStartFailure(): ?array {
 $file=btrdRuntimeOwner().'/.start-failed';clearstatcache(true,$file);if(!is_file($file)||is_link($file)||filesize($file)>8192)return null;
 $note=json_decode((string)file_get_contents($file),true);return is_array($note)&&is_string($note['code']??null)&&is_string($note['reason']??null)?$note:null;
}
function btrdServices(array $ctx): array {
 $answer=['state'=>'running','code'=>null,'reason'=>null,'schedules'=>btrdScheduleCount($ctx)];
 // A flag left by a stop that was killed refuses all work, and only a start lowers it.
 if(!btrdRuntimeStopped($ctx)&&!btrdStopRequested($ctx)&&btrdRuntimeReady($ctx))return$answer;
 // The array stop pauses Director on purpose, and the array start ends that.
 if(!btrdArrayStarted($ctx))return['state'=>'maintenance','reason'=>'The array is not started. Director starts together with it.']+$answer;
 if(btrdTransitionActive())return['state'=>'starting']+$answer;
 $failure=btrdStartFailure();
 return['state'=>'failed','code'=>$failure['code']??'START_REQUIRED','reason'=>$failure['reason']??'The services did not finish starting.']+$answer;
}
/** Start now: a detached start, because it may have to wait for a sleeping disk. The answer waits a few seconds for its result. */
function btrdServicesStart(array $ctx): array {
 btrdRequireMutationAuth($ctx);$now=btrdServices($ctx);if($now['state']!=='failed')return$now;
 $before=btrdStartFailure();btrdAudit($ctx,['action'=>'services-start']);
 if(isset($ctx['services_start']))($ctx['services_start'])();else btrdDetachedPhp(realpath(__DIR__.'/../scripts/btrd-lifecycle.php'),['resume']);
 $until=hrtime(true)+($ctx['services_wait']??8)*1e9;
 do{$now=btrdServices($ctx);if(in_array($now['state'],['running','maintenance'],true)||$now['state']==='failed'&&btrdStartFailure()!==$before)return$now;usleep(200000);}while(hrtime(true)<$until);
 return['state'=>'starting','code'=>null,'reason'=>null]+$now;
}
/** Nobody watches the array start: a pause that keeps schedules from running is told once per start. */
function btrdServicesNotifyFailed(array $ctx,Throwable $error): void {
 $count=btrdScheduleCount($ctx);if($count===0||in_array(btrdServices($ctx)['state'],['running','starting'],true))return;
 ($ctx['process'])(['/usr/local/emhttp/webGui/scripts/notify','-e','BTRFS Director','-s','BTRFS Director is paused','-d',$count===1?'1 schedule is not running.':$count.' schedules are not running.','-m','Reason: '.rtrim($error instanceof BTRDException?btrdRedact($error->getMessage()):'BTRFS Director could not start','.').'. Open BTRFS Director and press Start now.','-i','warning','-l','/Main/BTRFSDirector'],'',['timeout'=>30,'max_output'=>65536]);
}

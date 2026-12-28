<?php
declare(strict_types=1);
require_once __DIR__.'/BTRDTypes.php';
/**
 * Opt-in pre/post snapshot hooks of a policy (S11). A hook is a bash script the administrator put into one folder
 * of the boot device; a definition stores only its file name. The boot device cannot mark a file executable,
 * so bash runs it, and coreutils timeout ends its whole process group when it takes too long.
 */
const BTRD_HOOK_DIRECTORY='/boot/config/plugins/btrfs.director/hooks';
const BTRD_HOOK_LOG_BYTES=4096;
/** A cancel or an array stop gives the post hook this long: with the other waits it fits the 60 s of a plugin event. */
const BTRD_HOOK_CANCEL_SECONDS=20;
/**
 * Runs around one hook script. It waits for a line on its input, so the identity of this process is recorded before
 * the script starts. The newest output and the exit code go to files: they survive a cancelled worker, a large
 * output is no time limit, and an exit code 124 of the script differs from a time limit. $1 status, $2 output.
 * It first closes every descriptor above 2: a program that the script leaves running must not hold the locks of the job.
 */
const BTRD_HOOK_WRAPPER=<<<'BASH'
s=$1; l=$2; shift 2
for f in /proc/self/fd/*; do n=${f##*/}; if ((n > 2)); then exec {n}>&-; fi; done
IFS= read -r _ || exit 125
t=; trap 't=1' TERM
exec > >(trap "" TERM HUP; exec /usr/bin/perl -e 'my $b=""; while(sysread(STDIN,my $c,65536)){$b.=$c; $b=substr($b,-8192) if length($b)>8192; open(my $h,"+<",$ARGV[0]) or next; binmode $h; truncate $h,0; print $h $b; close $h}' "$l" >/dev/null 2>&1) 2>&1
p=$!
/bin/bash "$@" </dev/null
r=$?
[ -n "$t" ] || printf %s "$r" >"$s"
exec >/dev/null 2>&1
n=0; while [ "$n" -lt 20 ] && kill -0 "$p"; do sleep 0.05; n=$((n+1)); done
exit "$r"
BASH;
function btrdHookDirectory(array $ctx): string {return$ctx['paths']['hooks']??BTRD_HOOK_DIRECTORY;}
function btrdHookName(mixed $name): string {
 if(!is_string($name)||!preg_match('/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/D',$name))btrdFail('INVALID_HOOK','A hook is the plain name of a file in the hook folder');return$name;
}
/** Settings of one definition, or null when it has no hook. */
function btrdHookSettings(mixed $input): ?array {
 if($input===null||$input===[])return null;if(!is_array($input))btrdFail('INVALID_HOOK','Invalid snapshot hooks');btrdFields($input,['pre','post','timeout']);$hooks=[];
 foreach(['pre','post']as$phase)if(($input[$phase]??'')!=='')$hooks[$phase]=btrdHookName($input[$phase]);
 if(!$hooks)return null;$timeout=$input['timeout']??60;if(!is_int($timeout)||$timeout<1||$timeout>600)btrdFail('INVALID_HOOK','The hook time limit is 1 to 600 seconds');
 return$hooks+['timeout'=>$timeout];
}
/** A form without the hook fields keeps what was saved. */
function btrdHookFromForm(array $input,?array $previous): ?array {
 if(!array_key_exists('pre_hook',$input)&&!array_key_exists('post_hook',$input))return$previous['hooks']??null;
 $timeout=$input['hook_timeout']??$previous['hooks']['timeout']??60;if(is_string($timeout)&&preg_match('/^[0-9]{1,4}$/D',$timeout))$timeout=(int)$timeout;
 return btrdHookSettings(['pre'=>$input['pre_hook']??'','post'=>$input['post_hook']??'','timeout'=>$timeout]);
}
/** Why this file may not be run, or null. Only root may be able to change the folder and the script. */
function btrdHookProblem(string $directory,string $name): ?array {
 $path=$directory.'/'.$name;clearstatcache();$folder=@lstat($directory);$file=@lstat($path);
 if($folder===false||$file===false)return['HOOK_MISSING','The hook '.$name.' is not in '.$directory];
 try{btrdStateAncestors($directory);}catch(BTRDException){return['HOOK_UNSAFE','The hook folder '.$directory.' and the folders above it must belong to root and not be writable by others'];}
 if(($file['mode']&0170000)!==0100000)return['HOOK_UNSAFE','The hook '.$name.' must be a regular file, not a link or folder'];
 if($file['uid']!==0||($file['mode']&0022)!==0)return['HOOK_UNSAFE','The hook '.$name.' must belong to root and not be writable by others'];
 return null;
}
function btrdHookPath(array $ctx,string $name): string {
 $directory=btrdHookDirectory($ctx);$problem=btrdHookProblem($directory,btrdHookName($name));if($problem!==null)btrdFail($problem[0],$problem[1]);return$directory.'/'.$name;
}
/** What the policy form may offer. */
function btrdHookList(array $ctx): array {
 $directory=btrdHookDirectory($ctx);$hooks=[];
 foreach(is_dir($directory)?scandir($directory):[]as$name){
  if($name==='.'||$name==='..'||!preg_match('/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/D',$name))continue;$problem=btrdHookProblem($directory,$name);
  $hooks[]=['name'=>$name,'usable'=>$problem===null]+($problem===null?[]:['problem'=>$problem[1]]);if(count($hooks)>=200)break;
 }
 return['directory'=>$directory,'hooks'=>$hooks];
}
/**
 * Passwords a script printed, in the forms tools usually show them: a named value, -p<value>, a long option and
 * user:password@host. It cannot find every secret, so the form says that the output is stored.
 */
function btrdHookMask(string $text): string {
 return preg_replace([
  // A password may hold @ and /: everything up to the last @ of the word goes. host:8080/ is a port, not one.
  '~([a-z][a-z0-9+.-]*://[^\s/:@]*:)(?!\d{1,5}/)\S+@~i',
  '~(?<![\w./-])([\w.-]+:)[^\s/:=]+@(?=[\w\[])~',
  '~((?<![\w-])(?:-u|--user)[ =]?)("[^"\n:]*:[^"\n]*"|\'[^\'\n:]*:[^\'\n]*\'|[^\s:"\'=]+:\S+)~',
  '~(authorization["\']?\s*[:=]\s*(?:(?:bearer|basic|token|digest)\s+)?)(?!bearer\b|basic\b)[^\s"\']+~i',
  '~(\bbearer\s+)[a-z0-9._\~+/=-]{16,}~i',
  '~([a-z0-9_]*(?:pass|pwd|secret|token|key)[a-z0-9_]*["\']?\s*[:=]\s*)("[^"\n]*"|\'[^\'\n]*\'|[^\s;]+)~i',
  '~(--?[a-z-]*(?:pass|pwd|secret|token)[a-z-]*[ =])(?!\[)\S+~i',
  '~(?<![\w-])(-p)[^\s-]\S*~',
  // With a space only where -p is a password: elsewhere it is mkdir -p or cp -p.
  '~((?:sshpass|(?<![\w-])login(?![\w-]))[^\n]*?(?<![\w-])-p +)("[^"\n]*"|\'[^\'\n]*\'|\S+)~i',
  '~((?<![\w-])(?:set-)?cookie\s*:\s*)[^\n"\']+~i',
 ],['$1[REDACTED]@','$1[REDACTED]@','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]','$1[REDACTED]'],$text);
}
/** The newest bytes as valid text: broken bytes are replaced first, then each cut falls between characters. */
function btrdHookLog(string $raw): string {
 $whole=static fn(string $text): string=>preg_replace('/^[\x80-\xBF]+/','',$text);
 $log=(string)json_decode((string)json_encode($whole(str_replace("\0",'',substr($raw,-2*BTRD_HOOK_LOG_BYTES))),JSON_INVALID_UTF8_SUBSTITUTE));
 return$whole(substr(btrdHookMask($log),-BTRD_HOOK_LOG_BYTES));
}
function btrdHookFile(array $ctx,string $jobId,string $phase,string $kind): string {return btrdRunDirectory($ctx,'runtime').'/.hook-'.hash('sha256',$jobId).'-'.$phase.'.'.$kind;}
function btrdHookRead(string $file): string {clearstatcache(true,$file);return is_file($file)?(string)file_get_contents($file):'';}
function btrdHookForget(array $ctx): void {foreach(['pre','post']as$phase)foreach(['status','output']as$kind)@unlink(btrdHookFile($ctx,$ctx['active_job']??'review',$phase,$kind));}
function btrdHookBoot(): string {return trim((string)@file_get_contents('/proc/sys/kernel/random/boot_id'));}
/** One bounded run: an argument list, a time limit, the exit code and the newest bytes of its output. */
function btrdHookRun(array $ctx,string $phase,string $path,array $arguments,int $timeout,?callable $started=null): array {
 $evidence=['phase'=>$phase,'hook'=>basename($path),'sha256'=>hash_file('sha256',$path),'timeout'=>$timeout];$began=($ctx['clock'])();
 $status=btrdHookFile($ctx,$ctx['active_job']??'review',$phase,'status');$output=btrdHookFile($ctx,$ctx['active_job']??'review',$phase,'output');
 foreach([$status,$output]as$file){@unlink($file);fclose(btrdOpenPrivate($file));}
 $options=['timeout'=>$timeout+15,'cancel'=>false]+(isset($ctx['active_job'])?['job_id'=>$ctx['active_job']]:[])+($started===null?[]:['on_start'=>$started]);
 try{$result=($ctx['process'])(array_merge(['/usr/bin/timeout','--kill-after=5',$timeout.'s','/bin/bash','-c',BTRD_HOOK_WRAPPER,'btrd-hook',$status,$output,$path,$phase],$arguments),"go\n",$options);}
 catch(BTRDException$error){$result=['exit'=>$error->errorCode==='PROCESS_LIMIT'?124:127,'stdout'=>'','stderr'=>$error->getMessage()];}
 $said=btrdHookRead($status);$own=preg_match('/^[0-9]{1,3}$/D',$said)===1;$exit=$own?(int)$said:(int)($result['exit']??127);
 $log=btrdHookLog(btrdHookRead($output).($result['stdout']??'').($result['stderr']??''));
 return$evidence+['exit'=>$exit,'timed_out'=>!$own&&($exit===124||$exit===137),'seconds'=>($ctx['clock'])()-$began,'log'=>$log,'verified'=>$exit===0];
}
function btrdHookFailure(array $run): string {
 return'The '.$run['phase'].' hook '.$run['hook'].($run['timed_out']?' did not finish within '.$run['timeout'].' s.':' failed with exit code '.$run['exit'].'.');
}
/** A failed post hook means an application may still be stopped: every later error says so too. */
function btrdHookAlso(BTRDException $error,?string $post): BTRDException {
 return$post===null?$error:new BTRDException($error->errorCode,$error->getMessage().' '.$post,$error->details+['post_hook_failed'=>$post]);
}
/**
 * Runs $snapshot between the hooks. A failed pre hook means no snapshot; the post hook runs after every pre hook
 * that was started (a cancelled run: btrdHookCancel), so that what pre stopped is started again. Both scripts are checked before pre stops anything.
 */
function btrdHooksAround(array $ctx,?array $hooks,string $sourcePath,callable $snapshot,callable $record): array {
 $paths=[];foreach(['pre','post']as$phase)if(isset($hooks[$phase]))$paths[$phase]=btrdHookPath($ctx,$hooks[$phase]);
 $consistency='filesystem-consistent';$result=null;$failure=null;$exists=false;$prepared=!isset($paths['pre']);
 // Written before a hook starts: after a cancel, crash or reboot this tells that an application may be stopped.
 $intent=static fn(string $phase)=>$record('hook-'.$phase.'-intent',['phase'=>$phase,'hook'=>basename($paths[$phase]),'post'=>isset($paths['post'])?basename($paths['post']):null,'directory'=>dirname($paths[$phase]),'source'=>$sourcePath,'timeout'=>$hooks['timeout'],'boot_id'=>btrdHookBoot()]);
 $started=static fn(string $phase)=>static fn(array $owned)=>$record('hook-process',['phase'=>$phase,'process'=>$owned]);
 try{
  if(isset($paths['pre'])){$intent('pre');$prepared=true;$run=btrdHookRun($ctx,'pre',$paths['pre'],[$sourcePath],$hooks['timeout'],$started('pre'));$record('hook-pre',$run);if($run['exit']!==0)btrdFail('HOOK_PRE_FAILED',btrdHookFailure($run).' No snapshot was taken.');$consistency='application-consistent';}
  $result=$snapshot($consistency,static function()use(&$exists):void{$exists=true;});
 }catch(Throwable$error){$failure=$error;}
 $post=null;
 // Without the intent of pre it never ran, so nothing was stopped that post would have to start.
 if(isset($paths['post'])&&$prepared){
  // What pre stopped is started again even when the journal cannot be written.
  $lenient=static fn(callable $write)=>static function(mixed ...$values)use($write):void{try{$write(...$values);}catch(Throwable){}};
  // The mark of a started post hook is its status file in RAM, made before the script starts: a journal that cannot
  // be written neither keeps the application stopped nor lets a cancel start post a second time.
  try{$intent('post');$stored=true;}catch(Throwable){$stored=false;}
  try{
   $run=btrdHookRun($ctx,'post',$paths['post'],[$sourcePath,$exists||$failure===null?'created':'failed'],$hooks['timeout'],$lenient($started('post')));if($run['exit']!==0)$post=btrdHookFailure($run);
   try{$record('hook-post',$run);}catch(Throwable){$stored=false;}
  }catch(Throwable){
   $post='The post hook '.basename($paths['post']).($stored?' could not be run or recorded.':' was not started: the job journal could not be written. Run it by hand: bash '.escapeshellarg($paths['post']).' post '.escapeshellarg($sourcePath).' '.($exists||$failure===null?'created':'failed'));
  }
 }
 // A journal without the post steps keeps the files: they are all that says post has run.
 if($paths&&($stored??true))btrdHookForget($ctx);
 if($failure!==null){
  if($post===null)throw$failure;
  throw btrdHookAlso($failure instanceof BTRDException?$failure:new BTRDException('WORKER_ERROR',$failure->getMessage()),$post);
 }
 return['result'=>$result,'consistency'=>$consistency,'post_failed'=>$post];
}

/** The hook steps of a job journal by name; the process of each phase separately. */
function btrdHookStages(array $job): array {
 $seen=[];foreach($job['stages']??[]as$stage){$name=$stage['name'];if($name==='hook-process')$name.='-'.($stage['evidence']['phase']??'');if(str_starts_with($name,'hook-')||str_starts_with($name,'snapshot-'))$seen[$name]=$stage['evidence']??[];}return$seen;
}
/** A step of a running job, written again when a cancel changed the record in between. */
function btrdHookRecord(array $ctx,string $jobId,string $name,array $evidence): void {
 btrdJobMerge($ctx,$jobId,static function(array $current)use($ctx,$name,$evidence): array{if($current['state']!=='running')btrdFail('JOB_STATE','Only running jobs may checkpoint');$current['stages'][]=['name'=>$name,'time'=>($ctx['clock'])(),'evidence'=>btrdJournalEvidence($evidence),'verified'=>($evidence['verified']??false)===true,'objects'=>$evidence['objects']??[]];return$current;});
}
/** Seconds a cancel may still give the post hook: an array stop shares one deadline with everything else. */
function btrdHookBudget(array $ctx): int {
 return isset($ctx['execution_deadline'])?max(0,min(BTRD_HOOK_CANCEL_SECONDS,$ctx['execution_deadline']-($ctx['clock'])()-7)):BTRD_HOOK_CANCEL_SECONDS;
}
/** The pid alone never names a hook: boot, start time, group and job marker have to match too. */
function btrdHookAlive(array $ctx,?array $owned): bool {return$owned!==null&&!btrdRecoveryProcessQuiet($ctx,['process'=>$owned]);}
/** Ends the process group of a recorded hook. True when nothing of that identity runs any more. */
function btrdHookEnd(array $ctx,?array $owned): bool {
 if(!btrdHookAlive($ctx,$owned))return true;
 try{($ctx['cancel_process'])($owned);}catch(Throwable$error){error_log('HOOK_STOP_FAILED '.($error instanceof BTRDException?$error->errorCode:'WORKER_ERROR'));}
 // timeout forwards the signal to its group and kills it 5 s later.
 for($until=hrtime(true)+2e9;btrdHookAlive($ctx,$owned);usleep(100000))if(hrtime(true)>=$until)return false;return true;
}
/** An open warning does not stop the schedule (a decision): snapshots go on and the person is told so. */
const BTRD_HOOK_OPEN=' Scheduled snapshots keep running, and the next run may start the application again; this warning stays until you acknowledge it in Jobs.';
function btrdHookOpen(array $ctx,array $job): string {
 $definition=isset($job['definition_id'])?btrdStateReadOptional($ctx,'definitions',$job['definition_id']):null;
 return($definition['enabled']??false)===true?BTRD_HOOK_OPEN:' This warning stays until you acknowledge it in Jobs.';
}
/** Words about an application that the pre hook may have stopped and no post hook started again, or null. */
function btrdHookStopped(array $ctx,array $job): ?string {
 $seen=btrdHookStages($job);$pre=$seen['hook-pre-intent']??null;$intent=$pre??$seen['hook-post-intent']??null;if($intent===null)return null;
 $post=$seen['hook-post']['exit']??null;if($post===null&&btrdHookRead(btrdHookFile($ctx,$job['id'],'post','status'))==='0')$post=0;
 if($post===0)return null;$open=btrdHookOpen($ctx,$job);
 if($pre===null)return'The post hook '.$intent['post'].' was ended before it finished, or failed. Check the application.'.$open.' To run it by hand: bash '.escapeshellarg($intent['directory'].'/'.$intent['post']).' post '.escapeshellarg($intent['source']).' failed';
 if($pre['post']===null)return isset($seen['hook-pre'])?null:'The pre hook '.$pre['hook'].' was interrupted. The application may still be stopped: check it.'.$open;
 return'The application may still be stopped: the post hook '.$pre['post'].' did not finish.'.$open.' Run it by hand: bash '.escapeshellarg($pre['directory'].'/'.$pre['post']).' post '.escapeshellarg($pre['source']).' failed';
}
/**
 * A cancelled or stopped run: the running hook is ended, and the post hook still runs once when the pre hook was
 * started, in a time that fits the array stop. Never for a worker that still runs or that died before a reboot.
 * Returns the words of a state that was not repaired, or null.
 */
function btrdHookCancel(array $ctx,string $jobId): ?string {
 $job=btrdStateRead($ctx,'jobs',$jobId);$seen=btrdHookStages($job);$pre=$seen['hook-pre-intent']??null;$started=isset($seen['hook-post-intent'])||isset($seen['hook-process-post'])||is_file(btrdHookFile($ctx,$jobId,'post','status'));if($pre===null&&!$started)return null;
 try{
  if(!btrdRecoveryProcessQuiet($ctx,$job))return btrdHookStopped($ctx,$job);
  $ended=$pre===null||isset($seen['hook-pre'])||btrdHookEnd($ctx,$seen['hook-process-pre']['process']??null);
  if($started){
   // The worker started the post hook: it is not run twice, only awaited.
   $owned=$seen['hook-process-post']['process']??null;
   for($until=hrtime(true)+1e9*btrdHookBudget($ctx);btrdHookAlive($ctx,$owned);usleep(100000))if(hrtime(true)>=$until){btrdHookEnd($ctx,$owned);break;}
  }elseif($ended&&$pre['post']!==null&&$pre['boot_id']===btrdHookBoot()&&($budget=btrdHookBudget($ctx))>0){
   $path=btrdHookPath($ctx,$pre['post']);$ctx['active_job']=$jobId;
   // As in the run: an unwritable journal does not keep the application stopped.
   $write=static function(string $name,array $evidence)use($ctx,$jobId):void{try{btrdHookRecord($ctx,$jobId,$name,$evidence);}catch(Throwable){}};
   $write('hook-post-intent',['phase'=>'post','hook'=>$pre['post']]);
   $run=btrdHookRun($ctx,'post',$path,[$pre['source'],isset($seen['snapshot-taken'])||isset($seen['snapshot-created'])?'created':'failed'],min($pre['timeout'],$budget),static fn(array $owned)=>$write('hook-process',['phase'=>'post','process'=>$owned]));
   $write('hook-post',$run);
  }
 }catch(Throwable$error){error_log('HOOK_CANCEL_FAILED '.($error instanceof BTRDException?$error->errorCode:'WORKER_ERROR'));}
 $fresh=btrdStateRead($ctx,'jobs',$jobId);$left=btrdHookStopped($ctx,$fresh);if($left===null&&(isset(btrdHookStages($fresh)['hook-post'])||!is_file(btrdHookFile($ctx,$jobId,'post','status')))){$ctx['active_job']=$jobId;btrdHookForget($ctx);}return$left;
}
/** The worker is gone: its orphaned pre hook is ended. False while its post hook still runs, which is left to finish. */
function btrdHookOrphan(array $ctx,array $job): bool {
 $seen=btrdHookStages($job);if(!isset($seen['hook-post'])&&btrdHookAlive($ctx,$seen['hook-process-post']['process']??null))return false;
 if(!isset($seen['hook-pre']))btrdHookEnd($ctx,$seen['hook-process-pre']['process']??null);return true;
}
/** A cancel works on this job, or its post hook still runs: judge it later. */
function btrdHookBusy(array $ctx,array $job): bool {
 $seen=btrdHookStages($job);if(!isset($seen['hook-pre-intent'])&&!isset($seen['hook-post-intent']))return false;
 $gate=btrdOpenPrivate(btrdRunDirectory($ctx,'runtime').'/.transition-'.hash('sha256',$job['id']));$free=flock($gate,LOCK_EX|LOCK_NB);if($free)flock($gate,LOCK_UN);fclose($gate);
 return!$free||!btrdHookOrphan($ctx,$job);
}

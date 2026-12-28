#!/usr/bin/php
<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once dirname(__DIR__).'/include/BTRDTypes.php';foreach(glob(dirname(__DIR__).'/include/*.php')as$file)require_once$file;
try{
 $admission=btrdLifecycleAdmissionEnter();try{
  $ctx=btrdRegisterHandlers(btrdLoadContext(['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'worker'=>true,'session_id'=>'director-scheduler']));btrdLifecycleContextCheck($ctx);
 }finally{btrdLifecycleSharedLeave($admission);}
 // --drain: started for queued work right away. --first-check: after a start of the plugin. --sizes: the count of sizes, started by
 // the minute pass. Without them: the minute cron while a schedule is enabled.
 match($argv[1]??null){'--drain'=>btrdDrainQueue($ctx),'--first-check'=>btrdFirstCheck($ctx),'--sizes'=>btrdSizeRun($ctx),default=>[btrdProtectionTick($ctx),btrdSizeStart($ctx)]};
}catch(Throwable$e){$code=$e instanceof BTRDException?$e->errorCode:'SCHEDULER_FAILED';if(($argv[1]??null)==='--first-check')btrdFirstCheckLog($code);if(in_array($code,['RUNTIME_NOT_READY','RUNTIME_STOPPED','RUNTIME_BUSY'],true))exit(0);fwrite(STDERR,$code."\n");exit(1);}

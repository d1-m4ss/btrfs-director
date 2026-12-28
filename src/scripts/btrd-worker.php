#!/usr/bin/php
<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(403);exit(1);}
// A web dispatcher may close the output pipes before the job ends.
ignore_user_abort(true);
require_once dirname(__DIR__).'/include/BTRDTypes.php';
foreach(glob(dirname(__DIR__).'/include/*.php')as$file)require_once$file;
try{
 if(!function_exists('btrdLoadContext')||!function_exists('btrdRegisterHandlers'))btrdFail('BOOTSTRAP_UNAVAILABLE','Runtime bootstrap is unavailable');
 $argument=$argv[1]??'--reconcile';
 if(count($argv)>2)btrdFail('INVALID_INPUT','Expected one job ID or --reconcile');
 if($argument!=='--reconcile'&&!preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/D',$argument))btrdFail('INVALID_INPUT','Invalid job ID');
 $settings=getenv('BTRD_SETTINGS_PATH')?:'/boot/config/plugins/btrfs.director/settings.json';
 $ctx=btrdRegisterHandlers(btrdLoadContext(['authenticated'=>true,'method'=>'CLI','worker'=>true],$settings));
 if($argument!=='--reconcile')$ctx['worker_process']=btrdWorkerIdentity($ctx,$argument);
 $result=$argument==='--reconcile'?btrdReconcileJobs($ctx):btrdWork($ctx,$argument);
 if($argument!=='--reconcile')btrdWorkerAfter($ctx,$result);
 echo json_encode(btrdRedact($result),JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE)."\n";
 exit(($result['state']??null)==='recovery_required'?2:0);
}catch(Throwable $error){
 fwrite(STDERR,json_encode(['ok'=>false,'code'=>$error instanceof BTRDException?$error->errorCode:'WORKER_FAILED','message'=>'Worker could not complete; inspect the private journal'],JSON_THROW_ON_ERROR)."\n");exit(1);
}

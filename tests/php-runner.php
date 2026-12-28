<?php
error_reporting(E_ALL);
set_error_handler(static function($level,$message,$file,$line){if(error_reporting()&$level)throw new ErrorException($message,0,$level,$file,$line);return false;});
$request=json_decode(file_get_contents('/app/request.json'),true,512,JSON_THROW_ON_ERROR);
$fixture=$request['fixture']??[];
// A deterministic boot identity belongs to this isolated WASM filesystem only.
if(!is_dir('/proc/sys/kernel/random'))mkdir('/proc/sys/kernel/random',0700,true);
file_put_contents('/proc/sys/kernel/random/boot_id',"dddddddd-dddd-dddd-dddd-dddddddddddd\n");
foreach(($fixture['files']??[])as$path=>$contents){if(!is_dir(dirname($path)))mkdir(dirname($path),0700,true);file_put_contents($path,is_array($contents)?base64_decode($contents['base64'],true):$contents);}
if(!file_exists('/proc/meminfo'))file_put_contents('/proc/meminfo',"MemAvailable:   8388608 kB\n");
if(!is_dir('/state'))mkdir('/state',0700,true);
// The lifecycle gate is outside the state alias, as on the native Linux runtime.
if(!is_dir('/var/lib'))mkdir('/var/lib',0755,true);
chmod('/',0755);
chmod('/state',0700);
if(is_file('/app/src/include/BTRDTypes.php'))require_once '/app/src/include/BTRDTypes.php';
foreach(glob('/app/src/include/*.php')as$file)require_once$file;
$GLOBALS['btrd_test_now']=$fixture['now']??1792627200;
$GLOBALS['btrd_test_responses']=$fixture['process_results']??[];
$GLOBALS['btrd_test_calls']=[];
$settings=['paths'=>['state'=>'/state'],'clock'=>static fn()=>$GLOBALS['btrd_test_now'],
 'state_probe'=>static fn()=>['fsid'=>'test-private-wasm','mount_id'=>'1','device'=>'0:1'],
 'process'=>static function(...$args)use($fixture){$argv=$args[0];
  // Fixtures without their own cron paths get a crontab that simply follows update_cron.
  if(!isset($fixture['settings']['paths']['cron_updater'])){if($argv===['/bin/bash','/fixture-cron/update_cron']){$GLOBALS['btrd_test_crontab']=is_file('/fixture-cron/worker.cron')?file_get_contents('/fixture-cron/worker.cron'):'';return['exit'=>0,'stdout'=>''];}if(($argv[0]??null)==='/usr/bin/crontab'){if(end($argv)==='-')$GLOBALS['btrd_test_crontab']=$args[1];return['exit'=>0,'stdout'=>$GLOBALS['btrd_test_crontab']??''];}}
  $GLOBALS['btrd_test_calls'][]=$args;if(!$GLOBALS['btrd_test_responses'])throw new RuntimeException('Unexpected process request');return array_shift($GLOBALS['btrd_test_responses']);},'capabilities'=>$fixture['capabilities']??[]];
if(!isset($fixture['settings']['paths']['cron_updater'])){if(!is_dir('/fixture-cron'))mkdir('/fixture-cron',0700);file_put_contents('/fixture-cron/update_cron',"#!/bin/bash\n");$settings['paths']+=['cron_source'=>'/fixture-cron/worker.cron','cron_updater'=>'/fixture-cron/update_cron','cron_sources'=>[]];}
$settings=array_replace_recursive($settings,$fixture['settings']??[]);
$ctx=null;$results=[];
function btrdTestResolve($value){global$ctx,$settings,$results;if(!is_array($value))return$value;if(($value['$ctx']??false)===true){if($ctx===null)$ctx=btrdContext($settings);return$ctx;}if(array_key_exists('$result',$value)){$v=$results[$value['$result']];foreach(explode('.',$value['path']??'')as$key)if($key!=='')$v=$v[$key];return$v;}foreach($value as$key=>$v)$value[$key]=btrdTestResolve($v);return$value;}
try{
 if($request['name']==='test-script'){
   $ctx=function_exists('btrdContext')?btrdContext($settings):$settings;
   file_put_contents('/app/scenario.php',"<?php\n".$fixture['script']);
   $result=require '/app/scenario.php';
 }elseif($request['name']==='scenario'){
   foreach($request['args'][0]as$operation){if(isset($operation['now']))$GLOBALS['btrd_test_now']=$operation['now'];$results[]=$operation['name'](...btrdTestResolve($operation['args']??[]));}$result=$results;
 }else{$result=$request['name'](...btrdTestResolve($request['args']??[]));}
 echo json_encode(['result'=>$result],JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE);
}catch(Throwable$e){echo json_encode(['error'=>['code'=>$e->errorCode??($e instanceof DomainException?$e->getMessage():'PHP_ERROR'),'message'=>$e->getMessage()]],JSON_THROW_ON_ERROR);}

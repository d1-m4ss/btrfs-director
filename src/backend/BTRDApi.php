<?php
declare(strict_types=1);
require_once dirname(__DIR__).'/include/BTRDTypes.php';
foreach(glob(dirname(__DIR__).'/include/*.php')as$file)require_once$file;
header('Content-Type: application/json; charset=utf-8');header('Cache-Control: no-store');
try{
 $vars=@parse_ini_file('/var/local/emhttp/var.ini');$expected=$vars['csrf_token']??'';$auth=btrdHttpAuth($_SERVER,$_POST,$_COOKIE,is_string($expected)?$expected:'');
 $action=$_POST['action']??null;if(!is_string($action))btrdFail('INVALID_INPUT','Missing action');$encoded=$_POST['payload']??'{}';if(!is_string($encoded)||strlen($encoded)>262144)btrdFail('INVALID_INPUT','Request exceeds supported size');$payload=json_decode($encoded,true,64,JSON_THROW_ON_ERROR);if(!is_array($payload))btrdFail('INVALID_INPUT','Object payload required');btrdRequestLimit($action,$payload,strlen($encoded));
 if(!file_exists('/boot/config/plugins/btrfs.director/settings.json'))btrdFail('RUNTIME_NOT_READY','BTRFS Director has not started yet; reinstall the plugin or restart the array');
 $ctx=btrdRegisterHandlers(btrdLoadContext($auth));
 $reads=['overview','diagnostics_bundle','maintenance_schedules','maintenance_plans','inventory','refresh','jobs','definitions','definition_inspect','retention_plan','external','files','diff_info','diff_page','property_read','nocow_probe','compression_probe','space_du','balance_status','device_options','diagnostics','credentials','quota_state','usage','directories','preferences','preferences_preview','replication_preview','hooks','btrbk_preflight'];$result=in_array($action,$reads,true)?btrdHttpRead($action,$payload,$ctx):btrdHttpMutation($action,$payload,$ctx);
 echo json_encode(btrdHttpResponse($result),JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE);
}catch(Throwable$e){http_response_code(($e->errorCode??'')==='AUTH_REQUIRED'?403:400);echo json_encode(['ok'=>false,'error'=>function_exists('btrdHttpError')?btrdHttpError($e):['code'=>'REQUEST_FAILED','message'=>'Request could not be processed; inspect Jobs']],JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE);}

<?php
declare(strict_types=1);
require_once dirname(__DIR__).'/include/BTRDTypes.php';foreach(glob(dirname(__DIR__).'/include/*.php')as$file)require_once$file;
header('Cache-Control: no-store');header('Referrer-Policy: no-referrer');header('X-Content-Type-Options: nosniff');@set_time_limit(0);
try{
 if(($_SERVER['REQUEST_METHOD']??'')!=='GET'||!is_string($_GET['token']??null))btrdFail('DOWNLOAD_INVALID','One-use download grant required');
 $vars=@parse_ini_file('/var/local/emhttp/var.ini');$expected=$vars['csrf_token']??'';if(!is_string($expected)||$expected==='')btrdFail('AUTH_REQUIRED','Authenticated Unraid runtime required');
 // The grant was created by authenticated POST; it is bound to this session.
 // Merely reaching this endpoint cannot mint a grant or choose a host path.
 $auth=['authenticated'=>true,'method'=>'GET','session_id'=>btrdHttpSession($_COOKIE,$expected)];$ctx=btrdLoadContext($auth);
 // An output buffer would hold the file in memory and could change its length.
 btrdDownloadSend($ctx,$_GET['token'],static function(string $line):void{while(ob_get_level())ob_end_clean();header($line);},static function(string $chunk):void{echo$chunk;flush();},static fn():bool=>(bool)connection_aborted());
}catch(Throwable$e){http_response_code(403);header('Content-Type: text/plain; charset=utf-8');echo'Download unavailable; request a new grant from File Manager.';}

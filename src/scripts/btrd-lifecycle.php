#!/usr/bin/php
<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
require_once dirname(__DIR__).'/include/BTRDTypes.php';foreach(glob(dirname(__DIR__).'/include/*.php')as$file)require_once$file;
try{if($argc<2||$argc>4||($argc>2&&($argc!==4||$argv[2]!=='--fixture-root')))btrdFail('INVALID_INPUT','Usage: btrd-plugin-hook ACTION [--fixture-root EXPLICIT_DISPOSABLE_PREFIX]');$result=btrdLifecycle($argv[1],$argc===4?$argv[3]:null);echo json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES)."\n";}catch(Throwable$error){echo json_encode(['ok'=>false,'code'=>$error instanceof BTRDException?$error->errorCode:'LIFECYCLE_FAILED','message'=>$error->getMessage()],JSON_THROW_ON_ERROR)."\n";exit(1);}

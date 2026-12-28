import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ram="mkdir('/ram',0700);$ctx['paths']['run']='/ram';$ctx['auth']=['authenticated'=>true,'method'=>'POST','csrf_valid'=>true,'session_id'=>'web'];";
const id='ab'.repeat(24);
const artifact=(expires,zip=true)=>`btrdStateWrite($ctx,'artifact_records','${id}',['schema'=>1,'state'=>'complete','created'=>10,'expires'=>${expires},'session_hash'=>hash('sha256','web'),'sha256'=>hash('sha256','zip'),'bytes'=>3]);
 btrdStateWrite($ctx,'jobs','zipped',['schema'=>1,'type'=>'archive','state'=>'completed','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[['name'=>'archive-staging','evidence'=>['artifact_id'=>'${id}']]],'retained'=>[],'updated'=>10]);
 ${zip?`file_put_contents(btrdStateDirectory($ctx,'artifacts').'/${id}.zip','zip');chmod('/ram/artifacts/${id}.zip',0600);`:''}`;

test('a ZIP lives in RAM: the job says it expired once a restart removed it',async()=>{
 const out=await scenario(`${ram}${artifact(9999999999)}$before=btrdHistory($ctx,[])['jobs'][0]['artifact']['state'];$path=is_file('/ram/artifacts/${id}.zip');unlink('/ram/artifacts/${id}.zip');return [$path,$before,btrdHistory($ctx,[])['jobs'][0]['artifact']['state']];`);
 assert.deepEqual(out,[true,'complete','expired']);
});

test('an expired ZIP is removed when jobs are read, without cron',async()=>{
 const out=await scenario(`${ram}${artifact(100)}$state=btrdHistory($ctx,[])['jobs'][0]['artifact']['state'];return [$state,is_file('/ram/artifacts/${id}.zip'),btrdStateRead($ctx,'artifact_records','${id}')['state']];`);
 assert.deepEqual(out,['removed',false,'removed']);
});

test('a ZIP download is read from RAM',async()=>{
 const out=await scenario(`${ram}${artifact(9999999999)}$token=btrdArchiveDownloadCreate($ctx,'${id}')['token'];$bytes='';btrdDownloadStream($ctx,$token,static function($part)use(&$bytes){$bytes.=$part;});return $bytes;`);
 assert.equal(out,'zip');
});

test('a ZIP must leave a quarter of the available memory free',async()=>{
 const out=await scenario(`${ram}$ctx['paths']['meminfo']='/meminfo';$plan=['files'=>[['size'=>3000000]],'directories'=>[]];$codes=[];
  foreach(["MemAvailable:    8000 kB\\n","MemAvailable:    4100 kB\\n",'MemTotal: 1 kB']as$text){file_put_contents('/meminfo',$text);try{btrdArchiveBudget($ctx,$plan);$codes[]='ok';}catch(BTRDException$e){$codes[]=$e->errorCode;}}return $codes;`);
 assert.deepEqual(out,['ok','ARCHIVE_STORAGE_FULL','ARCHIVE_STORAGE_FULL']);
});

// The native helper owns the statistics folder; here its two files are written as it leaves them.
const statistics=(text)=>`foreach(['/ram/scrub','/ram/scrub/${fsid}']as$d)if(!is_dir($d))mkdir($d,0700);file_put_contents('/ram/scrub/${fsid}/scrub.status.${fsid}','${text}');file_put_contents('/ram/scrub/${fsid}/.director-job','jowner');`;
const durable=`'/state/scrub/${fsid}/scrub.status.${fsid}'`;
const forget=`unlink('/ram/scrub/${fsid}/scrub.status.${fsid}');unlink('/ram/scrub/${fsid}/.director-job');`;
const helper='verified helper';
const status=`$ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
 $active=false;$ctx['process']=static function()use(&$active){return['schema'=>1,'ok'=>true,'operation'=>'scrub-status','data'=>['exit'=>0,'kernel_active'=>$active,'output_base64'=>base64_encode('aborted')]];};
 $fs=['fsid'=>'${fsid}','root'=>['path_token'=>btrdPathTokenEncode('/mnt/pool'),'fsid'=>'${fsid}','subvol_id'=>'5','ino'=>'256']];`;
const fixture={files:{'/helper':helper}};

test('scrub progress stays in RAM while running and gets one copy on the flash when it is over',async()=>{
 const out=await scenario(`${ram}${status}${statistics('half')}$active=true;btrdScrubStatus($ctx,$fs);$running=is_file(${durable});$active=false;btrdScrubStatus($ctx,$fs);$over=file_get_contents(${durable});
  clearstatcache();$written=filemtime(${durable});sleep(1);btrdScrubStatus($ctx,$fs);clearstatcache();
  return [$running,$over,$written===filemtime(${durable})];`,fixture);
 assert.deepEqual(out,[false,'half',true]);
});

test('after a restart the copy brings the progress back, so Resume works',async()=>{
 const out=await scenario(`${ram}${status}${statistics('half')}btrdScrubPersist($ctx,'${fsid}');${forget}btrdScrubStatus($ctx,$fs);return [file_get_contents('/ram/scrub/${fsid}/scrub.status.${fsid}'),file_get_contents('/ram/scrub/${fsid}/.director-job')];`,fixture);
 assert.deepEqual(out,['half','jowner']);
});

test('a starting scrub drops the old copy; stopping the array saves the progress',async()=>{
 const out=await scenario(`${ram}${statistics('old')}btrdScrubPersist($ctx,'${fsid}');btrdScrubDiscard($ctx,'${fsid}');$dropped=!is_file(${durable});${statistics('new')}btrdScrubPersistAll($ctx);return [$dropped,file_get_contents(${durable})];`);
 assert.deepEqual(out,[true,'new']);
});

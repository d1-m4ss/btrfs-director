// The own snapshot folder of Settings: what may be chosen, where new snapshots go, which definitions keep the hidden
// folder, and that automatic deletion in a shared folder removes only what the ownership records name.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

const token=value=>Buffer.from(value).toString('base64url');
const fsid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',boot='dddddddd-dddd-dddd-dddd-dddddddddddd',helper='verified helper';
const uuid=n=>`${String(n).padStart(8,'0')}-cccc-4ccc-8ccc-cccccccccccc`;
const row=(n,path,extra={})=>({uuid:uuid(n),subvol_id:String(256+n),path_token:token(path),name:path,ro:false,parent_uuid:null,...extra});
const id='9f2c4b7e1a6d4c0e8b3f5a2d7c9e1b40';
const job=`.snapshots/media.music/btrd_${id}`;
// The owner's pool: .snapshots is a subvolume, media/music a source, and the shared folders hold other snapshots.
const rows=[row(1,'media'),row(2,'media/music'),row(3,'.snapshots'),row(4,'a.b'),row(5,'a'),row(6,'a/b'),row(7,job),
 // Owned and old, owned and newest; a look-alike that nothing owns in the job folder; two in the shared folders.
 row(8,'x%2Eb'),row(9,'deep/'+'n'.repeat(250)),row(10,'deep/'+'n'.repeat(249)+'m'),
 row(11,`${job}/btrd_${id}.20261201T0100+0000`,{ro:true,parent_uuid:uuid(2)}),
 row(12,`${job}/btrd_${id}.20261202T0100+0000`,{ro:true,parent_uuid:uuid(2)}),
 row(13,`${job}/btrd_${id}.20261220T0100+0000`,{ro:true,parent_uuid:uuid(2)}),
 row(14,`${job}/btrd_${id}.20261130T0100+0000`,{ro:true,parent_uuid:uuid(2)}),
 row(15,`.snapshots/media.music/btrd_${id}.20261129T0100+0000`,{ro:true,parent_uuid:uuid(2)}),
 row(16,`.snapshots/btrd_${id}.20261128T0100+0000`,{ro:true,parent_uuid:uuid(2)})];
const fixture={files:{'/mnt/pool/filed':'x','/mnt/pool/.snapshots/a':'x','/helper':helper,'/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vda rw\n','/proc/sys/kernel/random/boot_id':boot+'\n',
 '/app/src/vendor/btrbk/btrbk':readFileSync('src/vendor/btrbk/btrbk','utf8')},
 settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update(helper).digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'s1'}}};

// A helper that lists these rows, records what it is asked to do and answers as the real one.
const world=`
 $GLOBALS['rows']=json_decode(base64_decode('${Buffer.from(JSON.stringify(rows)).toString('base64')}'),true);$GLOBALS['asked']=[];
 $ctx['process']=static function(array $argv,string $input='',array $limits=[]){
  if(($argv[0]??'')==='/usr/bin/crontab'||($argv[0]??'')==='/bin/bash')return['exit'=>0,'stdout'=>''];
  $in=json_decode($input,true);$op=$in['operation'];$payload=$in['payload'];$roots=$in['expected_scope']['roots']??[];
  $path=static fn(string $token): string=>base64_decode(strtr($token,'-_','+/'));
  if(($GLOBALS['refuse']??null)===$op)return['exit'=>1,'stdout'=>json_encode(['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'SNAPSHOT_FOLDER_UNUSABLE','message'=>'a link or a file']])];
  $asked=['op'=>$op,'payload'=>$payload,'aliases'=>array_column($roots,'alias'),'paths'=>array_map(static fn($r)=>$path($r['path_token']),$roots)];$GLOBALS['asked'][]=$asked;
  $self=static function(array $root)use($path){$relative=ltrim(substr($path($root['path_token']),strlen('/mnt/pool')),'/');
   foreach($GLOBALS['rows']as$row)if($path($row['path_token'])===$relative)return['fsid'=>'${fsid}','uuid'=>$row['uuid'],'subvol_id'=>$row['subvol_id'],'mount_id'=>'31','ino'=>'256','ro'=>$row['ro']];
   return['fsid'=>'${fsid}','uuid'=>'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','subvol_id'=>'5','mount_id'=>'31','ino'=>'256','ro'=>false,'path_token'=>$root['path_token']];};
  if($op==='subvolume-snapshot')$GLOBALS['made']=($GLOBALS['made']??0)+1;
  $new=sprintf('%08d-cccc-4ccc-8ccc-cccccccccccc',900+($GLOBALS['made']??0));
  $made=['fsid'=>'${fsid}','uuid'=>$new,'subvol_id'=>'990','mount_id'=>'31','ino'=>'256','ro'=>true];
  if($op==='delete')$GLOBALS['rows']=array_values(array_filter($GLOBALS['rows'],static fn($r)=>'/mnt/pool/'.$path($r['path_token'])!==$path($roots[0]['path_token'])));
  $data=match($op){
   'identity'=>['identity'=>str_contains($input,$new)?$made:$self($roots[0])],
   'list'=>['complete'=>true,'default_subvol_id'=>'5','subvolumes'=>$GLOBALS['rows']],
   'subvolume-snapshot'=>['identity'=>$made],
   'mkdir-private'=>['alias'=>($payload['kind']==='snapshots'?'snapshots/':'targets/').$payload['id'],'identity'=>['fsid'=>'${fsid}','uuid'=>'${uuid(7)}','subvol_id'=>'263','mount_id'=>'31','ino'=>'256','path_token'=>btrdPathTokenEncode('/mnt/pool/'.(isset($payload['folder_token'])?$path($payload['folder_token']).'/btrd_'.$payload['id']:'.btrfs-director/'.$payload['kind'].'/'.$payload['id']))]],
   // btrbk would delete every snapshot it was shown a path for, also ones outside the job folder.
   'btrbk'=>['exit'=>0,'output_base64'=>base64_encode(implode('',array_map(static fn($r)=>"format=\\"transaction\\" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/${id}/".basename($path($r['path_token']))."'\\n",array_filter($GLOBALS['rows'],static fn($r)=>str_starts_with($path($r['path_token']),'${job}/')))))],
   default=>[]};
  return['exit'=>0,'stdout'=>json_encode(['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data])];
 };
 $find=static function(string $relative)use(&$ctx){foreach(btrdInventory($ctx)['filesystems'][0]['subvolumes']as$row)if(btrdPathTokenDecode($row['ref']['path_token'])===$relative)return$row['ref'];throw new RuntimeException('No row '.$relative);};
 $save=static function(array $input)use(&$ctx){try{return['ok'=>true,'folder'=>btrdHttpMutation('preferences_save',$input,$ctx)['snapshot_folder']];}catch(BTRDException$e){return['ok'=>false,'code'=>$e->errorCode,'message'=>$e->getMessage()];}};
 $record=static function()use(&$ctx){return btrdStateReadOptional($ctx,'preferences','folder');};
 $job=static function(string $type,string $jobId,array $ref,array $payload=[],?string $definition=null)use(&$ctx){$saved=btrdStateCas($ctx,'jobs',$jobId,0,['schema'=>1,'type'=>$type,'state'=>'running','definition_id'=>$definition,'definition_revision'=>$definition===null?null:1,'scope'=>['objects'=>isset($ref['uuid'])?[$ref]:$ref,'targets'=>[],'exclusions'=>[]],'payload'=>$payload,'request_id'=>$jobId,'request_hash'=>'h','authorization'=>['kind'=>'review','action'=>$type,'binding'=>'b'],'progress'=>0,'stages'=>[],'retained'=>[],'owner'=>'review:test','created'=>1,'updated'=>1]);$ctx['active_job']=$jobId;return$saved;};
 $define=static function(string $folder,array $extra=[])use(&$ctx,$find){$source=$find('media/music');return btrdStateCas($ctx,'definitions','${id}',0,$extra+['schema'=>1,'id'=>'${id}','revision'=>1,'name'=>'Music','kind'=>'policy','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['daily'=>7],'cleanup'=>false,'enabled'=>false,'snapshot_folder'=>$folder]);};
`;
const run=script=>scenario(world+script,fixture);

test('the folder setting is validated and written only when it differs from the default',async()=>{
 const out=await run(`
  btrdHttpRead('refresh',[],$ctx);
  $start=btrdPreferences($ctx)['snapshot_folder'];$save(['snapshot_folder'=>'']);$save(['job_retention_days'=>3]);$untouched=$record();
  $bad=[];foreach(['..','a/../b','a//b','/mnt/x','one/two/three/four','a\\\\b',"a\\nb",'.btrfs-director','x/.btrd-restore-1','btrd_x','media','a','a.b','media/.snapshots','media/music/snaps',str_repeat('x',129),'.']as$value){$r=$save(['snapshot_folder'=>$value]);$bad[$value]=$r['ok']?'accepted':$r['code'];}
  $rejected=$record();
  $good=[];foreach(['.snapshots','snapshots','.snapshots/plugin','media-snaps','one/two/three']as$value)$good[$value]=$save(['snapshot_folder'=>$value])['ok'];
  return['start'=>$start,'untouched'=>$untouched,'bad'=>$bad,'rejected'=>$rejected,'good'=>$good,'read'=>btrdHttpRead('preferences',[],$ctx)['snapshot_folder']];`);
 assert.equal(out.start,'');assert.equal(out.untouched,null);assert.equal(out.rejected,null);
 for(const [value,code] of Object.entries(out.bad))assert.equal(code,'INVALID_INPUT',value);
 assert.deepEqual(Object.values(out.good),[true,true,true,true,true]);assert.equal(out.read,'one/two/three');
});

test('a manual snapshot goes to the own folder of its source, read only from the start',async()=>{
 const out=await run(`
  $take=static function(string $source,string $jobId)use(&$ctx,$find){$ref=$find($source);$GLOBALS['asked']=[];
   $saved=btrdStateCas($ctx,'jobs',$jobId,0,['schema'=>1,'type'=>'snapshot','state'=>'running','definition_id'=>null,'definition_revision'=>null,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>['name'=>'by-hand'],'request_id'=>$jobId,'request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'snapshot','binding'=>'b'],'progress'=>0,'stages'=>[],'retained'=>[],'owner'=>'review:test','created'=>1,'updated'=>1]);$ctx['active_job']=$jobId;
   $result=btrdSubvolume($ctx,'snapshot',$saved);if(!$result['ok'])return['code'=>$result['code'],'effect'=>$result['effect']??null,'ops'=>array_column($GLOBALS['asked'],'op')];
   $native=array_values(array_filter($GLOBALS['asked'],static fn($a)=>$a['op']==='subvolume-snapshot'))[0];$ref=$result['evidence']['objects'][0];
   return['path'=>btrdPathTokenDecode($ref['path_token']),'folder'=>isset($native['payload']['folder_token'])?btrdPathTokenDecode($native['payload']['folder_token']):null,'writable'=>$native['payload']['writable'],'staging'=>isset($native['payload']['staging_alias']),'aliases'=>$native['aliases'],'ops'=>array_column($GLOBALS['asked'],'op'),'owned'=>btrdStateRead($ctx,'ownership',btrdObjectKey($ref))['kind']];};
  $save(['snapshot_folder'=>'.snapshots']);
  $encoded=$take('x%2Eb','j5');$long=$take('deep/'.str_repeat('n',250),'j6');$other=$take('deep/'.str_repeat('n',249).'m','j7');
  $music=$take('media/music','j1');$dot=$take('a.b','j2');$slash=$take('a/b','j3');
  btrdStateCas($ctx,'preferences','folder',btrdStateRead($ctx,'preferences','folder')['revision'],['schema'=>1,'snapshot_folder'=>'media/snaps']);$inside=$take('a','j4');
  return['music'=>$music,'dot'=>$dot['folder']??$dot,'slash'=>$slash['folder']??$slash,'inside'=>$inside,'encoded'=>$encoded['folder']??$encoded,'long'=>$long['folder']??$long,'other'=>$other['folder']??$other];`);
 assert.equal(out.music.path,'.snapshots/media.music/by-hand');assert.equal(out.music.folder,'.snapshots/media.music');
 assert.equal(out.music.writable,false);assert.equal(out.music.staging,false);assert.equal(out.music.owned,'snapshot');
 assert.ok(!out.music.ops.includes('mkdir-private'),out.music.ops.join());
 assert.deepEqual(out.music.aliases,['source/0','targets/create-fs','snapshots/jobstate']);
 assert.equal(out.dot,'.snapshots/a%2Eb');assert.equal(out.slash,'.snapshots/a.b');
 // Checked again in the job: the folder became one inside a data subvolume.
 assert.equal(out.encoded,'.snapshots/x%252Eb');
 assert.ok(out.long.length<=('.snapshots/'.length+200)&&out.long!==out.other,out.long);assert.match(out.long,/%~[0-9a-f]{16}$/);
 assert.equal(out.inside.code,'SNAPSHOT_FOLDER_UNUSABLE');assert.equal(out.inside.effect,false);assert.ok(!out.inside.ops.includes('subvolume-snapshot'));
});

test('a definition keeps the folder it was created with',async()=>{
 const out=await run(`
  $form=static function(array $extra)use(&$ctx,$find){return btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,$extra+['kind'=>'policy','name'=>'Music','source_uuid'=>$find('media/music')['uuid'],'frequency'=>'daily','timezone'=>'UTC','daily'=>'7']));};
  $plain=$form([]);$save(['snapshot_folder'=>'.snapshots']);
  $edited=$form(['id'=>$plain['id'],'revision'=>$plain['revision'],'name'=>'Music 2']);$own=$form(['name'=>'Own']);
  $save(['snapshot_folder'=>'']);$kept=$form(['id'=>$own['id'],'revision'=>$own['revision'],'name'=>'Own 2']);
  $moved=$form(['id'=>$own['id'],'revision'=>$kept['revision'],'name'=>'Own 3','source_uuid'=>$find('a.b')['uuid']]);
  $refused=null;try{btrdDefinitionValidate(['snapshot_folder'=>'media/../x']+array_diff_key($own,['enabled'=>1,'created_at'=>1,'updated_at'=>1,'schema'=>1]));}catch(BTRDException$e){$refused=$e->errorCode;}
  $shapes=[];foreach(['.snapshots','.snapshots/..','.snapshots/.','.snapshots/x/']as$folder)try{btrdDefinitionValidate(['snapshot_folder'=>$folder]+array_diff_key($own,['enabled'=>1,'created_at'=>1,'updated_at'=>1,'schema'=>1]));$shapes[]='accepted';}catch(BTRDException$e){$shapes[]=$e->errorCode;}
  return['shapes'=>$shapes,'plain'=>array_key_exists('snapshot_folder',$plain),'edited'=>array_key_exists('snapshot_folder',$edited),'own'=>$own['snapshot_folder']??null,'kept'=>$kept['snapshot_folder']??null,'moved'=>$moved['snapshot_folder']??null,'refused'=>$refused];`);
 assert.deepEqual(out,{shapes:Array(4).fill('INVALID_INPUT'),plain:false,edited:false,own:'.snapshots/media.music',kept:'.snapshots/media.music',moved:'.snapshots/a%2Eb',refused:'INVALID_INPUT'});
});

test('automatic deletion in an own folder removes only what the ownership records name',async()=>{
 const out=await run(`
  $source=$find('media/music');$scope=['objects'=>[$source],'targets'=>[],'exclusions'=>[]];
  $definition=btrdStateCas($ctx,'definitions','${id}',0,['schema'=>1,'id'=>'${id}','revision'=>1,'name'=>'Music','kind'=>'policy','source'=>$source,'scope'=>$scope,'targets'=>[],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>['hourly'=>0,'daily'=>1,'weekly'=>0,'monthly'=>0,'yearly'=>0,'minimum_hours'=>0,'frequent_minutes'=>0],'cleanup'=>true,'enabled'=>false,'snapshot_folder'=>'.snapshots/media.music']);
  // Owned by this job: 11, 12, 13. Also recorded for it, but moved to the shared folder: 15.
  foreach(['${job}/btrd_${id}.20261201T0100+0000'=>40,'${job}/btrd_${id}.20261202T0100+0000'=>39,'${job}/btrd_${id}.20261220T0100+0000'=>1,'.snapshots/media.music/btrd_${id}.20261129T0100+0000'=>42]as$path=>$days){$ref=$find($path);
   btrdStateCas($ctx,'ownership',btrdObjectKey($ref),0,['schema'=>1,'ref'=>$ref,'managed'=>true,'protected'=>false,'job_id'=>'made','definition_id'=>'${id}','kind'=>'snapshot','source'=>$source,'created'=>$GLOBALS['btrd_test_now']-$days*86400]);}
  $GLOBALS['asked']=[];$preview=btrdRetentionPlan($ctx,$definition,true);$previewOps=array_column($GLOBALS['asked'],'op');
  $running=btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'${id}','definition_revision'=>1,'scope'=>$scope,'payload'=>[],'request_id'=>'j1','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'policy','binding'=>'b'],'progress'=>0,'stages'=>[],'retained'=>[],'owner'=>'review:test','created'=>1,'updated'=>1]);$ctx['active_job']='j1';
  $GLOBALS['asked']=[];$plan=btrdRetentionPlan($ctx,$definition);$folder=array_values(array_filter($GLOBALS['asked'],static fn($a)=>$a['op']==='mkdir-private'))[0]['payload']['folder_token'];
  btrdRetentionApply($ctx,$running,$plan);
  $deleted=[];foreach($GLOBALS['asked']as$a)if($a['op']==='delete')$deleted[]=$a['paths'][0];sort($deleted);
  $names=static fn(array $entries)=>array_map(static fn($e)=>btrdPathTokenDecode($e['ref']['path_token']),$entries);
  return['preview'=>$names($preview['delete']),'previewOps'=>$previewOps,'folder'=>btrdPathTokenDecode($folder),'deleted'=>$deleted,'entries'=>count($plan['keep'])+count($plan['delete'])];`);
 const own=[`${job}/btrd_${id}.20261201T0100+0000`,`${job}/btrd_${id}.20261202T0100+0000`];
 assert.deepEqual(out.preview.sort(),own);assert.ok(!out.previewOps.includes('mkdir-private'));
 assert.equal(out.folder,'.snapshots/media.music');
 assert.deepEqual(out.deleted,own.map(path=>'/mnt/pool/'+path));
 // Four of the job folder; the two in the shared folders are not even listed.
 assert.equal(out.entries,4);
});

test('the job folder in an own folder is not an object of user actions; a snapshot in it is',async()=>{
 const out=await run(`
  $try=static function(string $path)use(&$ctx,$find){try{btrdCurrentRef($ctx,$find($path));return'ok';}catch(BTRDException$e){return$e->errorCode;}};
  return[$try('${job}'),$try('${job}/btrd_${id}.20261201T0100+0000'),$try('.snapshots')];`);
 assert.deepEqual(out,['INTERNAL_NAMESPACE','ok','ok']);
});

test('a link or a file where the folder is needed is refused before anything is changed',async()=>{
 const out=await run(`
  btrdHttpRead('refresh',[],$ctx);$saved=$save(['snapshot_folder'=>'filed/inner']);
  btrdStateCas($ctx,'preferences','folder',1,['schema'=>1,'snapshot_folder'=>'filed']);$ref=$find('media/music');$GLOBALS['asked']=[];
  $run1=$job('snapshot','j1',$ref,['name'=>'n']);$before=btrdSubvolume($ctx,'snapshot',$run1);$ops=array_column($GLOBALS['asked'],'op');
  btrdStateCas($ctx,'preferences','folder',2,['schema'=>1,'snapshot_folder'=>'.snapshots']);$GLOBALS['refuse']='subvolume-snapshot';
  $run2=$job('snapshot','j2',$ref,['name'=>'n']);$helper=btrdSubvolume($ctx,'snapshot',$run2);
  $define('.snapshots/media.music');$GLOBALS['refuse']='mkdir-private';$run3=$job('policy','j3',$ref,[],'${id}');$policy=btrdPolicyExecute($ctx,$run3);
  return['saved'=>$saved['code']??'accepted','before'=>$before,'ops'=>$ops,'helper'=>$helper,'policy'=>$policy];`);
 // Saving reads no disk: the file is met by the action.
 assert.equal(out.saved,'accepted');assert.ok(!out.ops.includes('subvolume-snapshot'),out.ops.join());
 for(const result of [out.before,out.helper,out.policy]){assert.equal(result.ok,false);assert.equal(result.code,'SNAPSHOT_FOLDER_UNUSABLE');assert.equal(result.effect,false);}
});

test('a job whose folder cannot be used says to edit it, and takes the folder of Settings when saved',async()=>{
 const out=await run(`
  $definition=$define('media/media.music');$ref=$find('media/music');$GLOBALS['asked']=[];
  $run1=$job('policy','j1',$ref,[],'${id}');$run=btrdPolicyExecute($ctx,$run1);$ops=array_column($GLOBALS['asked'],'op');
  $form=static function()use(&$ctx,$ref){return btrdDefinitionFromForm($ctx,['id'=>'${id}','revision'=>1,'kind'=>'policy','name'=>'Music','source_uuid'=>$ref['uuid'],'frequency'=>'daily','timezone'=>'UTC','daily'=>'7'])['snapshot_folder']??'hidden';};
  $hidden=$form();$save(['snapshot_folder'=>'.snapshots']);$own=$form();
  btrdStateCas($ctx,'preferences','folder',btrdStateRead($ctx,'preferences','folder')['revision'],['schema'=>1,'snapshot_folder'=>'a']);
  $new=null;try{btrdDefinitionFromForm($ctx,['kind'=>'policy','name'=>'New','source_uuid'=>$ref['uuid'],'frequency'=>'daily','timezone'=>'UTC','daily'=>'7']);}catch(BTRDException$e){$new=$e->errorCode;}
  return['run'=>$run,'ops'=>$ops,'hidden'=>$hidden,'own'=>$own,'new'=>$new];`);
 assert.equal(out.run.code,'SNAPSHOT_FOLDER_UNUSABLE');assert.equal(out.run.effect,false);assert.match(out.run.message,/edit and save the job/);
 assert.ok(!out.ops.includes('mkdir-private'),out.ops.join());
 assert.equal(out.hidden,'hidden');assert.equal(out.own,'.snapshots/media.music');assert.equal(out.new,'SNAPSHOT_FOLDER_UNUSABLE');
});

test('the configuration check of a job looks in its own folder',async()=>{
 const out=await run(`
  $define('.snapshots/media.music');$GLOBALS['asked']=[];btrdBtrbkPreflight($ctx,'${id}');
  return array_merge([],...array_column(array_filter($GLOBALS['asked'],static fn($a)=>$a['op']==='btrbk'),'paths'));`);
 assert.ok(out.includes('/mnt/pool/'+job),out.join());
});

test('the review of a snapshot by hand says where it will go',async()=>{
 const out=await run(`
  $at=static function(string $source,array $extra=[])use(&$ctx,$find){$r=btrdHttpMutation('review',['action'=>'snapshot','ref'=>$find($source)]+$extra,$ctx);return[$r['stored_in']??null,$r['stored_each']??false];};
  $hidden=$at('media/music');$save(['snapshot_folder'=>'.snapshots']);$own=$at('media/music');$group=$at('media',['children'=>true]);
  return['hidden'=>$hidden,'own'=>$own,'group'=>$group];`);
 assert.deepEqual(out,{hidden:['/mnt/pool/.btrfs-director/snapshots/manual/',false],own:['/mnt/pool/.snapshots/media.music/',false],group:['/mnt/pool/.snapshots/',true]});
});

test('a subvolume that holds the folder of an existing job cannot be renamed',async()=>{
 const out=await run(`
  $try=static function()use(&$ctx,$find){try{btrdApiIntent($ctx,['action'=>'rename','ref'=>$find('.snapshots'),'name'=>'old']);return'ok';}catch(BTRDException$e){return$e->errorCode;}};
  $free=$try();$define('.snapshots/media.music');$held=$try();$ref=$find('.snapshots');$GLOBALS['asked']=[];
  $renaming=$job('snapshot','j1',$ref);try{btrdRenameObject($ctx,btrdCurrentRef($ctx,$ref),$renaming,'old');$ran='ok';}catch(BTRDException$e){$ran=$e->errorCode;}
  return[$free,$held,$ran,in_array('rename',array_column($GLOBALS['asked'],'op'),true)];`);
 assert.deepEqual(out,['ok','OBJECT_REFERENCED','OBJECT_REFERENCED',false]);
});

test('the recovery of an interrupted manual snapshot names the path it was meant for',async()=>{
 const out=await run(`
  $ref=$find('media/music');$jobId='j'.str_repeat('a',40);$saved=$job('snapshot',$jobId,$ref,['name'=>'by-hand']);
  $dir=btrdSubdirectory($ctx['paths']['state'],'native_journals');$file=$dir.'/'.$jobId.'.jsonl';
  file_put_contents($file,json_encode(['event'=>'creation-intent','job_id'=>$jobId,'recovery'=>['intended_path_token'=>btrdPathTokenEncode('/mnt/pool/.snapshots/media.music/by-hand')]])."\\n");chmod($file,0600);
  $issues=btrdRecoveryDiscover($ctx,$saved)['issues'];
  $identity=['fsid'=>'${fsid}','uuid'=>'${uuid(99)}','subvol_id'=>'999','ino'=>'256','path_token'=>btrdPathTokenEncode('/mnt/pool/.snapshots/media.music/by-hand')];
  file_put_contents($file,json_encode(['event'=>'completed','job_id'=>$jobId,'recovery'=>['intended_path_token'=>$identity['path_token'],'created_snapshot'=>$identity]])."\\n",FILE_APPEND);
  return['cut'=>$issues,'done'=>btrdRecoveryDiscover($ctx,$saved)['issues']];`);
 assert.deepEqual(out.cut.filter(i=>i.code==='SNAPSHOT_UNVERIFIED').map(i=>i.path),['/mnt/pool/.snapshots/media.music/by-hand']);
 assert.deepEqual(out.done.filter(i=>i.code==='SNAPSHOT_UNVERIFIED'),[]);
});

test('something in the place of the folder of a source is named, and saving the job can leave it',async()=>{
 const out=await run(`
  $save(['snapshot_folder'=>'.snapshots']);$ref=$find('a');
  $form=static function(array $extra=[])use(&$ctx,$ref){try{return btrdDefinitionFromForm($ctx,$extra+['kind'=>'policy','name'=>'A','source_uuid'=>$ref['uuid'],'frequency'=>'daily','timezone'=>'UTC','daily'=>'7'])['snapshot_folder']??'hidden';}catch(BTRDException$e){return[$e->errorCode,$e->getMessage()];}};
  $new=$form();
  $definition=$define('.snapshots/a',['source'=>$ref,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]]]);
  $same=$form(['id'=>'${id}','revision'=>1]);
  $run1=$job('policy','j1',$ref,[],'${id}');$GLOBALS['asked']=[];$run=btrdPolicyExecute($ctx,$run1);$ops=array_column($GLOBALS['asked'],'op');
  $run2=$job('snapshot','j2',$ref,['name'=>'n']);$manual=btrdSubvolume($ctx,'snapshot',$run2);
  $save(['snapshot_folder'=>'other']);$moved=$form(['id'=>'${id}','revision'=>1]);
  return['new'=>$new,'same'=>$same,'run'=>$run,'ops'=>$ops,'manual'=>$manual,'moved'=>$moved];`);
 for(const message of [out.new[1],out.same[1],out.run.message,out.manual.message]){assert.match(message,/link or a file at \/mnt\/pool\/\.snapshots\/a,/);assert.match(message,/Remove what lies there/);}
 assert.equal(out.run.effect,false);assert.equal(out.manual.effect,false);assert.ok(!out.ops.includes('mkdir-private'),out.ops.join());
 assert.equal(out.moved,'other/a');
});

test('a grouped snapshot whose refused parts changed nothing fails with their list',async()=>{
 const out=await run(`
  $save(['snapshot_folder'=>'.snapshots']);$refs=[$find('a'),$find('a/b')];
  $run1=$job('snapshot','j1',$refs,['name'=>'n','children'=>true]);$part=btrdSnapshotGroup($ctx,$run1);
  $run2=$job('snapshot','j2',[$refs[1]],['name'=>'m','children'=>true]);$whole=btrdSnapshotGroup($ctx,$run2);
  return['part'=>$part,'whole'=>$whole];`);
 assert.equal(out.part.ok,false);assert.equal(out.part.effect,false);assert.match(out.part.message,/^Taken 1 of 2\. Not taken: a: .*\/mnt\/pool\/\.snapshots\/a,/);
 assert.equal(out.part.evidence.objects.length,1);assert.deepEqual(out.part.children.map(c=>c.verified),[false,true]);
 assert.equal(out.whole.ok,true);assert.equal(out.whole.evidence.verified,true);
});

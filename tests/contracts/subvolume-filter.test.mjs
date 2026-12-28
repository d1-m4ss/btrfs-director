import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scenario} from '../php-runtime.mjs';

const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'web'};
const settings={settings:{auth:web}};

test('the subvolume filter is stored with the pattern rules of ZFS Director',async()=>{
 const out=await scenario(`$try=static function($value)use($ctx){try{return['saved'=>btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>$value])['subvolume_exclusion']];}catch(BTRDException$e){return['error'=>$e->getMessage()];}};
  return ['default'=>btrdPreferences($ctx)['subvolume_exclusion'],'good'=>$try('^pool/temp(?:/|$)'),'hash'=>$try('a#b'),'bad'=>$try('('),'long'=>$try(str_repeat('a',1025)),'line'=>$try("a\\nb"),'type'=>$try(5),
   'kept'=>btrdPreferences($ctx)['subvolume_exclusion'],'cleared'=>$try('')];`,settings);
 assert.equal(out.default,'');
 assert.deepEqual(out.good,{saved:'^pool/temp(?:/|$)'});
 assert.deepEqual(out.hash,{saved:'a#b'});
 assert.deepEqual(out.bad,{error:'Invalid PCRE pattern. Example: ^cache/temp(?:/|$)'});
 for(const key of ['long','line','type'])assert.equal(out[key].error,'Use at most 1024 bytes without unsupported control characters.',key);
 assert.equal(out.kept,'a#b');
 assert.deepEqual(out.cleared,{saved:''});
});

test('matching subvolumes, what lies under them and their snapshots are marked hidden, nothing else',async()=>{
 const out=await scenario(`$row=static fn(string $name,string $uuid,bool $ro=false,?string $parent=null)=>['name'=>$name,'uuid'=>$uuid,'ro'=>$ro,'parent_uuid'=>$parent];
  $inventory=['filesystems'=>[['mountpoint'=>'/mnt/cache','subvolumes'=>[$row('Temp','t'),$row('Temp/inner','i'),$row('snaps/t1','s',true,'t'),$row('clone-of-temp','c',false,'t'),$row('temporary','y'),$row('plain/temp','p'),$row('data','d'),$row('snaps/d1','e',true,'d'),$row('dir/kept','k')]]]];
  $marked=static fn(array $result)=>array_values(array_map(static fn($r)=>$r['name'],array_filter($result['filesystems'][0]['subvolumes'],static fn($r)=>$r['hidden_by_filter']??false)));
  $none=btrdHideFiltered($ctx,$inventory)===$inventory;
  btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>'^cache/temp$']);$anchored=$marked(btrdHideFiltered($ctx,$inventory));
  btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>'^cache/dir$']);$directory=$marked(btrdHideFiltered($ctx,$inventory));
  return ['none'=>$none,'anchored'=>$anchored,'directory'=>$directory];`,settings);
 assert.equal(out.none,true);
 assert.deepEqual(out.anchored,['Temp','Temp/inner','snaps/t1']);
 // A plain folder is not a subvolume: a pattern for the folder itself hides nothing.
 assert.deepEqual(out.directory,[]);
});

test('the page gets the mark from refresh and the stored inventory; lookups for reviews do not have it',async()=>{
 const helper='verified helper',A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 const out=await scenario(`$ctx['native_helper']='/helper';$ctx['helper_sha256']='${createHash('sha256').update(helper).digest('hex')}';
  $ctx['process']=static function(array $argv,string $input):array{$request=json_decode($input,true);$op=$request['operation'];$done=static fn(array $data)=>['schema'=>1,'ok'=>true,'operation'=>$op,'data'=>$data];
   if($op==='identity')return$done(['identity'=>['fsid'=>'${A}','uuid'=>'${A}','subvol_id'=>'5','mount_id'=>'30','ino'=>'256','ro'=>false]]);
   if($op==='list')return$done(['complete'=>true,'subvolumes'=>[['uuid'=>str_replace('-a','-b','${A}'),'subvol_id'=>'257','path_token'=>btrdPathTokenEncode('temp'),'ro'=>false]]]);
   return['schema'=>1,'ok'=>false,'operation'=>$op,'error'=>['code'=>'SCRUB_STATE_MISSING','message'=>'none']];};
  btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>'temp']);
  $hidden=static fn(array $inventory)=>$inventory['filesystems'][0]['subvolumes'][0]['hidden_by_filter']??false;
  return ['refresh'=>$hidden(btrdHttpRead('refresh',[],$ctx)),'stored'=>$hidden(btrdHttpRead('inventory',[],$ctx)),'review'=>$hidden(btrdStoredInventory($ctx))];`,
  {files:{'/proc/self/mountinfo':'30 1 0:40 / /mnt/pool rw - btrfs /dev/sdb1 rw\n','/helper':helper},...settings});
 assert.deepEqual(out,{refresh:true,stored:true,review:false});
});

test('the filter reads names as Unicode and accepts an escaped delimiter',async()=>{
 const out=await scenario(`$row=static fn(string $name)=>['name'=>$name,'uuid'=>$name,'ro'=>false,'parent_uuid'=>null];
  $inventory=['filesystems'=>[['mountpoint'=>'/mnt/cache','subvolumes'=>[$row('Фото'),$row('ф'),$row('a#b'),$row("bad\\xff"),$row('data')]]]];
  $run=static function(string $pattern)use($ctx,$inventory){try{btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>$pattern]);}catch(BTRDException$e){return$e->getMessage();}
   $result=btrdHideFiltered($ctx,$inventory);return[array_values(array_map(static fn($r)=>$r['name']==="bad\\xff"?'bad':$r['name'],array_filter($result['filesystems'][0]['subvolumes'],static fn($r)=>$r['hidden_by_filter']??false))),$result['filter_error']??null];};
  return [$run('^cache/фото$'),$run('^cache/[а-я]$'),$run('^cache/a\\\\#b$'),$run('^cache/a#b$'),$run('data')];`,settings);
 assert.deepEqual(out,[[['Фото'],null],[['ф'],null],[['a#b'],null],[['a#b'],null],[['data'],null]]);
});

test('a pattern that costs too much hides nothing and says so',async()=>{
 const started=Date.now();
 const out=await scenario(`$row=static fn(string $name)=>['name'=>$name,'uuid'=>$name,'ro'=>false,'parent_uuid'=>null];
  $inventory=['filesystems'=>[['mountpoint'=>'/mnt/cache','subvolumes'=>[$row('aaa'),$row(str_repeat('a',60).'!'),$row(str_repeat('a',61).'!')]]]];
  btrdJobPreferencesSave($ctx,['subvolume_exclusion'=>'(a|a?)+$']);$before=ini_get('pcre.backtrack_limit');
  $result=btrdHideFiltered($ctx,$inventory);
  return [$result['filter_error']??null,array_filter($result['filesystems'][0]['subvolumes'],static fn($r)=>isset($r['hidden_by_filter'])),ini_get('pcre.backtrack_limit')===$before];`,settings);
 assert.match(String(out[0]),/filter.*nothing is hidden/i);
 assert.equal(out[1].length,0);
 assert.equal(out[2],true);
 assert.ok(Date.now()-started<20000);
});

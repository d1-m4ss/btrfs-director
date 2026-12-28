import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

// The Unraid menu the page is listed in lives only in the plugin .cfg: Unraid reads it from an INI file.
const CFG='/boot/config/plugins/btrfs.director/btrfs.director.cfg';
const web={authenticated:true,method:'POST',csrf_valid:true,session_id:'settings'};
const run=(script,cfg='/cfg/btrfs.director.cfg')=>scenario(`
 $cfg=$ctx['paths']['menu_cfg'];if(!is_dir('/cfg'))mkdir('/cfg',0700);
 $attempt=function($input)use($ctx){try{btrdJobPreferencesSave($ctx,$input);return null;}catch(BTRDException$e){return[$e->errorCode,$e->getMessage()];}};
 $file=function()use($cfg){clearstatcache();return is_file($cfg)?file_get_contents($cfg):null;};
 ${script}`,{settings:{auth:web,paths:{menu_cfg:cfg}}});

test('a missing file, a missing key and any unknown or unreadable value read as the Main tab',async()=>{
 const out=await run(`
  $out=['absent'=>btrdPreferences($ctx)['menu_location']];
  foreach(['empty'=>"",'no_key'=>"other=\\"1\\"\\n",'main'=>"menu_location=\\"Main:2\\"\\n",'utilities'=>"menu_location=\\"Utilities\\"\\n",
   'bare'=>"menu_location=Utilities\\n",'tools'=>"menu_location=\\"UNRAID-OS\\"\\n",'bogus'=>"menu_location=\\"Dashboard\\"\\n",
   'array'=>"menu_location[]=\\"Utilities\\"\\n",'broken'=>"menu_location=\\"Utilities\\"\\n[[[=\\n\\"\\n"]as$name=>$text){file_put_contents($cfg,$text);$out[$name]=btrdPreferences($ctx)['menu_location'];}
  unlink($cfg);mkdir($cfg);$out['directory']=btrdPreferences($ctx)['menu_location'];rmdir($cfg);
  file_put_contents('/cfg/target',"menu_location=\\"Utilities\\"\\n");symlink('/cfg/target',$cfg);$out['symlink']=btrdPreferences($ctx)['menu_location'];
  $out['http']=btrdHttpRead('preferences',[],$ctx)['menu_location'];
  return $out;`);
 assert.deepEqual(out,{absent:'Main:2',empty:'Main:2',no_key:'Main:2',main:'Main:2',utilities:'Utilities',bare:'Utilities',
  tools:'Main:2',bogus:'Main:2',array:'Main:2',broken:'Main:2',directory:'Main:2',symlink:'Main:2',http:'Main:2'});
});

test('the default path is the file the .page headers read',async()=>{
 const out=await scenario(`return [btrdMenuPath([]),btrdMenuPath(['paths'=>['menu_cfg'=>'/x']])];`);
 assert.deepEqual(out,[CFG,'/x']);
});

test('only the two offered menu locations are saved, and a refused one changes nothing else',async()=>{
 const out=await run(`
  $out=['errors'=>[]];
  foreach(['UNRAID-OS','Tools','main:2','',null,1,['Utilities']]as$value)$out['errors'][]=$attempt(['job_retention_days'=>3,'menu_location'=>$value]);
  $out['days']=btrdPreferences($ctx)['job_retention_days'];$out['file']=$file();
  return $out;`);
 assert.deepEqual(out.errors,Array(7).fill(['INVALID_INPUT','Choose Main tab or Settings only.']));
 assert.deepEqual([out.days,out.file],[7,null]);
});

test('saving keeps the value when omitted, keeps other settings and unknown keys, and is audited',async()=>{
 const out=await run(`
  $saved=btrdHttpMutation('preferences_save',['menu_location'=>'Utilities'],$ctx);$out=['first'=>[$saved['menu_location'],$file(),fileperms($cfg)&0777]];
  file_put_contents($cfg,"# kept\\nother=\\"a b\\"\\nmenu_location = \\"Utilities\\"\\r\\nlast=\\"1\\"");
  btrdJobPreferencesSave($ctx,['job_retention_days'=>3,'refresh_hdd'=>0,'space_warning_percent'=>70,'snap_prefix'=>'n-']);
  $out['omitted']=[btrdPreferences($ctx)['menu_location'],$file()];
  $saved=btrdJobPreferencesSave($ctx,['menu_location'=>'Main:2']);
  $out['back']=[$saved['menu_location'],$saved['job_retention_days'],$saved['space_warning_percent'],$saved['snap_prefix'],$file()];
  file_put_contents($cfg,"other=\\"2\\"");btrdJobPreferencesSave($ctx,['menu_location'=>'Utilities']);$out['appended']=$file();
  file_put_contents($cfg,"menu_location=\\"UNRAID-OS\\"\\n");btrdJobPreferencesSave($ctx,['menu_location'=>'Main:2']);$out['replaces_old']=$file();
  $out['audit']=array_values(array_filter(array_column(btrdStateRead($ctx,'audit','events')['entries'],'event'),static fn($e)=>($e['id']??null)==='menu'));
  $out['stored']=array_map(static fn($row)=>$row['id'],btrdStateList($ctx,'preferences'));
  return $out;`);
 assert.deepEqual(out.first,['Utilities','menu_location="Utilities"\n',0o600]);
 const kept='# kept\nother="a b"\nmenu_location = "Utilities"\r\nlast="1"';
 assert.deepEqual(out.omitted,['Utilities',kept]);
 assert.deepEqual(out.back,['Main:2',3,70,'n-','# kept\nother="a b"\nmenu_location="Main:2"\r\nlast="1"']);
 assert.equal(out.appended,'other="2"\nmenu_location="Utilities"\n');
 assert.equal(out.replaces_old,'menu_location="Main:2"\n');
 assert.deepEqual(out.audit.map(e=>[e.action,e.menu_location]),[['preferences-saved','Utilities'],['preferences-saved','Main:2'],['preferences-saved','Utilities'],['preferences-saved','Main:2']]);
 assert.ok(!out.stored.includes('menu'),'the .cfg is the only copy');
});

test('a failure after the .cfg was written puts its old bytes back, or removes it, together with the other settings',async()=>{
 const out=await run(`
  btrdJobPreferencesSave($ctx,['job_retention_days'=>9]);$audit=file_get_contents('/state/audit/events.json');file_put_contents('/state/audit/events.json','{');
  $out=['absent'=>[$attempt(['menu_location'=>'Utilities','job_retention_days'=>3])[0]??null,$file()]];
  $old="x=\\"1\\"\\nmenu_location=\\"Main:2\\"\\n";file_put_contents($cfg,$old);chmod($cfg,0600);
  $out['present']=[$attempt(['menu_location'=>'Utilities','job_retention_days'=>3])[0]??null,$file()===$old];
  $out['days']=btrdJobPreferences($ctx)['days'];
  return $out;`);
 assert.deepEqual(out,{absent:['STATE_CORRUPT',null],present:['STATE_CORRUPT',true],days:9});
});

test('a .cfg that cannot be written leaves the other settings as they were',async()=>{
 const out=await run(`
  btrdJobPreferencesSave($ctx,['job_retention_days'=>9]);
  file_put_contents($cfg,"menu_location=\\"Main:2\\"\\n");chmod('/cfg',0777);
  $error=$attempt(['menu_location'=>'Utilities','job_retention_days'=>3,'refresh_ssd'=>60]);
  return [$error[0]??null,btrdJobPreferences($ctx)['days'],btrdRefreshPreferences($ctx)['refresh_ssd'],$file()];`);
 assert.deepEqual(out,['STATE_UNAVAILABLE',9,30,'menu_location="Main:2"\n']);
});

test('a symlink or an unreadable .cfg is refused before anything is written',async()=>{
 const out=await run(`
  file_put_contents('/cfg/target',"menu_location=\\"Main:2\\"\\n");symlink('/cfg/target',$cfg);
  $out=['link'=>$attempt(['menu_location'=>'Utilities','job_retention_days'=>3])[0]??null,'still_link'=>is_link($cfg),'target'=>file_get_contents('/cfg/target')];
  unlink($cfg);file_put_contents($cfg,"[[[=\\n\\"\\n");$out['broken']=$attempt(['menu_location'=>'Utilities','job_retention_days'=>3]);$out['bytes']=$file();
  $out['days']=btrdJobPreferences($ctx)['days'];
  return $out;`);
 assert.deepEqual(out,{link:'STATE_UNAVAILABLE',still_link:true,target:'menu_location="Main:2"\n',
  broken:['STATE_CORRUPT','The menu settings file could not be read. It was not changed.'],bytes:'[[[=\n"\n',days:7});
});

// ---------- .page headers ----------
const page=name=>{const [head,...body]=readFileSync(`src/${name}.page`,'utf8').split('\n---\n');return{head,body:body.join('\n---\n')};};
const b64=text=>Buffer.from(text).toString('base64');

test('simulated PageBuilder: every menu location gives exactly one tile or tab set, without warnings',async()=>{
 const main=page('BTRFSDirector'),settings=page('BTRFSDirectorSettings');
 const out=await scenario(`
  $seen=[];set_error_handler(function($level,$message)use(&$seen){if(error_reporting()&$level)$seen[]=$message;return true;});
  $main=base64_decode('${b64(main.head)}');$settings=base64_decode('${b64(settings.head)}');
  $out=['modes'=>[],'headers'=>[]];
  foreach([INI_SCANNER_NORMAL,INI_SCANNER_RAW]as$mode)$out['headers'][]=[parse_ini_string($main,false,$mode),parse_ini_string($settings,false,$mode)];
  $page=parse_ini_string($main);$shortcut=parse_ini_string($settings);
  // PageBuilder: get_file_key() for Menu="file key=default", page_enabled() evaluates Cond.
  $menu=function(string $spec){[$file,$default]=explode(' ',$spec,2);[$key,$value]=explode('=',$default,2);$config=@parse_ini_file($file);return $config[$key]??$value;};
  @mkdir(dirname('${CFG}'),0700,true);
  foreach(['no_file'=>null,'no_key'=>"other=\\"1\\"\\n",'main'=>"menu_location=\\"Main:2\\"\\n",'utilities'=>"menu_location=\\"Utilities\\"\\n",'tools'=>"menu_location=\\"UNRAID-OS\\"\\n"]as$name=>$text){
   @unlink('${CFG}');if($text!==null)file_put_contents('${CFG}',$text);
   eval('$shown=(bool)('.$shortcut['Cond'].');');
   $out['modes'][$name]=['main'=>$menu($page['Menu']),'shortcut'=>$shown?$shortcut['Menu']:null];
  }
  restore_error_handler();$out['errors']=$seen;return $out;`);
 assert.deepEqual(out.errors,[]);
 assert.deepEqual(out.headers[0],out.headers[1],'both INI scanners read the same header');
 assert.deepEqual(out.headers[0][0],{Menu:`${CFG} menu_location=Main:2`,Title:'BTRFS Director',Icon:'btrfs.director.png',Tag:'btrfs.director.png'});
 assert.deepEqual(out.headers[0][1],{Menu:'Utilities',Cond:`(@parse_ini_file('${CFG}')['menu_location']??'Main:2')!='Utilities'`,Title:'BTRFS Director',Icon:'btrfs.director.png',Tag:'btrfs.director.png'});
 assert.deepEqual(out.modes,{
  no_file:{main:'Main:2',shortcut:'Utilities'},no_key:{main:'Main:2',shortcut:'Utilities'},main:{main:'Main:2',shortcut:'Utilities'},
  // One Utilities tile in each case: the page itself, or the shortcut to it.
  utilities:{main:'Utilities',shortcut:null},
  // A damaged value may move the page out of sight: the shortcut stays.
  tools:{main:'UNRAID-OS',shortcut:'Utilities'},
 });
});

test('a damaged .cfg never leaves the plugin without a tile, and saving either option repairs it',async()=>{
 const damaged={empty:'',blank:'menu_location=""\n',foreign:'menu_location="Dashboard"\n',tools:'menu_location="UNRAID-OS"\n',
  crlf:'other="1"\r\nmenu_location="Dashboard"\r\n',nul:'\0\0\0\0',nul_inside:'other="1"\n\0\0menu_location="Utilities"\n',nul_value:'menu_location="Util\0ities"\n'};
 const settings=page('BTRFSDirectorSettings');
 const out=await run(`
  $head=parse_ini_string(base64_decode('${b64(settings.head)}'));
  $shown=function()use($head){return (bool)eval('return '.$head['Cond'].';');};
  $listed=function(){$c=@parse_ini_file('${CFG}');return $c['menu_location']??'Main:2';};
  @mkdir(dirname('${CFG}'),0700,true);$out=[];
  foreach(json_decode(base64_decode('${b64(JSON.stringify(damaged))}'),true)as$name=>$text){
   file_put_contents('${CFG}',$text);$row=['read'=>btrdPreferences($ctx)['menu_location'],'reachable'=>$shown()||$listed()==='Utilities'];
   foreach(['Main:2','Utilities']as$value){
    file_put_contents('${CFG}',$text);$error=$attempt(['menu_location'=>$value]);clearstatcache();
    $row[$value]=[$error,btrdPreferences($ctx)['menu_location'],$listed(),$shown()];
   }
   $out[$name]=$row;
  }
  return $out;`,CFG);
 assert.equal(Object.keys(out).length,8);
 for(const [name,row] of Object.entries(out)){
  assert.equal(row.reachable,true,name);
  assert.deepEqual(row['Main:2'],[null,'Main:2','Main:2',true],name);
  assert.deepEqual(row.Utilities,[null,'Utilities','Utilities',false],name);
 }
 for(const name of ['empty','blank','foreign','tools','crlf','nul'])assert.equal(out[name].read,'Main:2',name);
});

test('the Settings shortcut opens the Settings section of the page',()=>{
 const {body}=page('BTRFSDirectorSettings');
 assert.match(body,/<a href="\/Main\/BTRFSDirector\?section=settings">Open integrated BTRFS Director settings<\/a>/);
 assert.match(body,/window\.location\.replace\('\/Main\/BTRFSDirector\?section=settings'\)/);
});

test('the block is collapsible only in the Non-tabbed Main overview',async()=>{
 const {body}=page('BTRFSDirector');
 const cases=[
  // [name, tabs, cfg, REQUEST_URI, $myPage name, $name, expected]
  ['overview','1',null,'/Main',null,null,true],
  ['overview with query and slash','1','Main:2','/Main/?x=1',null,null,true],
  ['unknown value reads as Main','1','bogus','/Main',null,null,true],
  ['name overwritten by a neighbour, myPage says Main','1',null,'/Main','Main','SomethingElse',true],
  ['name overwritten','1',null,'/Main',null,'SomethingElse',false],
  ['another page on /Main','1',null,'/Main','Other',null,false],
  ['tabbed view','0',null,'/Main',null,null,false],
  ['Utilities','1','Utilities','/Main',null,null,false],
  ['own route','1',null,'/Main/BTRFSDirector',null,null,false],
  ['own route with section','1',null,'/Main/BTRFSDirector?section=settings',null,null,false],
  ['Tools','1',null,'/Tools/BTRFSDirector',null,null,false],
  ['no request, page name Main','1',null,'',null,'Main',true],
  ['no request, other page','1',null,'',null,'BTRFSDirector',false],
  ['no request, no name','1',null,'',null,null,false],
 ];
 const out=await scenario(`
  $body=base64_decode('${b64(body)}');$cases=json_decode(base64_decode('${b64(JSON.stringify(cases))}'),true);
  @mkdir(dirname('${CFG}'),0700,true);$out=[];
  foreach($cases as[$label,$tabs,$value,$uri,$mine,$other,$expected]){
   @unlink('${CFG}');if($value!==null)file_put_contents('${CFG}','menu_location="'.$value.'"');
   $render=function()use($body,$tabs,$uri,$mine,$other){
    $_SERVER['REQUEST_URI']=$uri;$display=['tabs'=>$tabs];$myPage=$mine===null?null:['name'=>$mine];if($other!==null)$name=$other;
    $seen=[];set_error_handler(function($level,$message)use(&$seen){if(error_reporting()&$level)$seen[]=$message;return true;});
    ob_start();eval('?>'.$body);$html=ob_get_clean();restore_error_handler();
    preg_match('/collapsible:(true|false)/',$html,$m);return[$m[1]??null,$seen];
   };
   $out[$label]=$render();
  }
  return $out;`);
 for(const [label,,,,,,expected] of cases)assert.deepEqual(out[label],[String(expected),[]],label);
});

// Unraid looks a tab or button Tag up in icons/, a tile Icon and the Plugins page icon in images/.
test('every Icon=, Tag= and installer icon lies where Unraid looks for it',()=>{
 for(const name of ['BTRFSDirector','BTRFSDirectorSettings'])
  for(const [key,folder] of [['Icon','images'],['Tag','icons']]){
   const found=page(name).head.match(new RegExp(`^${key}="([^"]+)"$`,'m'));
   assert.ok(found,`${name}: ${key}`);
   assert.ok(existsSync(`src/${folder}/${found[1]}`),`${name}: src/${folder}/${found[1]}`);
  }
 const installer=readFileSync('packaging/btrfs.director.plg.in','utf8').match(/<PLUGIN [^>]*\bicon="([^"]+)"/)[1];
 assert.equal(installer,'btrfs.director.png');
 const png=readFileSync('src/images/btrfs.director.png');
 assert.deepEqual(readFileSync('src/icons/btrfs.director.png'),png);
 assert.deepEqual([png.subarray(1,4).toString(),png.readUInt32BE(16),png.readUInt32BE(20)],['PNG',128,128]);
 assert.match(readFileSync('src/images/btrfs-director.svg','utf8'),/original local artwork.*GPL-3\.0-or-later/is);
});

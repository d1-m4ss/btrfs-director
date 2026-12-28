import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scenario} from '../php-runtime.mjs';

// A click on the heart in Settings, and every boot after it, writes " MyFavorites" into the Menu line of the page.
test('a page changed by Unraid Favorites is not damage, changed code still is',async()=>{
 const out=await scenario(`$base='/usr/local/plugin';foreach(['/usr/local',$base,$base.'/native',$base.'/include']as$dir)mkdir($dir,0755);
  $files=['A.page'=>'Menu="Utilities"'."\\n---\\n",'include/A.php'=>'<?php','include/B.page'=>'text','native/btrd-fs'=>'helper'];$sums=[];
  foreach($files as$name=>$text){file_put_contents("$base/$name",$text);chmod("$base/$name",0644);$sums[$name]=hash('sha256',$text);}
  file_put_contents("$base/liveplugin.json",json_encode(['schema'=>1,'plugin_id'=>'btrfs.director','state_schema'=>1,'automation_default'=>false,'architecture'=>'x86_64','helper_sha256'=>$sums['native/btrd-fs'],'files'=>$sums]));chmod("$base/liveplugin.json",0644);
  $check=static function()use($base){try{btrdInstalledManifest($base);return'OK';}catch(BTRDException$e){return$e->errorCode;}};
  $out=[$check()];file_put_contents("$base/A.page",'Menu="Utilities MyFavorites"'."\\n---\\n");$out[]=$check();
  foreach(['include/A.php','include/B.page','native/btrd-fs']as$name){file_put_contents("$base/$name",'changed');$out[]=$check();file_put_contents("$base/$name",$files[$name]);}
  $out[]=$check();file_put_contents("$base/A.page",'');$out[]=$check();unlink("$base/A.page");$out[]=$check();return$out;`);
 assert.deepEqual(out,['OK','OK','PACKAGE_HASH','PACKAGE_HASH','PACKAGE_HASH','OK','PACKAGE_HASH','PACKAGE_PERMISSIONS']);
});

test('the runtime and the lifecycle compare packaged files in the same way',async()=>{
 for(const name of ['BTRDRuntime.php','BTRDLifecycle.php']){
  const source=await readFile('src/include/'+name,'utf8');
  assert.match(source,/!btrdPackagedFile\(/);
 }
});

// Versions up to 2026.12.27.3 refuse their own upgrade while the mark is there.
test('the installer takes the Favorites mark out before it asks the old version to stop',async()=>{
 const plg=await readFile('packaging/btrfs.director.plg.in','utf8');
 const strip=plg.indexOf(`sed -i '1s/ MyFavorites"$/"/'`),upgrade=plg.indexOf('btrd-plugin-hook" upgrade'),restore=plg.indexOf('"$favorites" || true');
 assert.ok(strip>0&&strip<upgrade&&upgrade<restore);
});

// Unraid's script only puts back what its own list names, so it is run whether or not a mark was taken out just now.
test('every successful install, also a paused one, lets Unraid put the Favorites marks back',async()=>{
 const plg=await readFile('packaging/btrfs.director.plg.in','utf8');
 const restore=`if [[ -x "$favorites" ]]; then "$favorites" || true; fi`;
 assert.equal(plg.split(restore).length-1,2);assert.doesNotMatch(plg,/favorite=[01]/);
 const paused=plg.indexOf('installed but paused');
 assert.ok(plg.indexOf(restore)<plg.indexOf('exit 0',paused)&&plg.indexOf(restore)>plg.indexOf('"$known" = 0'));
 assert.ok(plg.lastIndexOf(restore)>plg.indexOf('rm -rf -- "$old"'));
});

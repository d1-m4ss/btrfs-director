import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {scenario} from '../php-runtime.mjs';

// A plugin upgrade must reach a browser that already cached the old files: every packaged file has the same
// fixed modification time, so only the content can tell two candidates apart in the link.
const body=readFileSync(new URL('../../src/BTRFSDirector.page',import.meta.url),'utf8').split('\n---\n').slice(1).join('\n---\n');
const names=['tokens.css','components.css','BTRDWorkspace.css','BTRDWorkspace.js'];
const base='/plugins/btrfs.director/frontend/';
const short=text=>createHash('sha256').update(text).digest('hex').slice(0,12);
// Unraid runs a page with eval(); $docroot is the web root it was served from.
const render=steps=>scenario(`
 $dir='/app/site${base}';mkdir($dir,0755,true);
 foreach(json_decode('${JSON.stringify(names)}',true)as$n){file_put_contents($dir.$n,'first '.$n);touch($dir.$n,1000000);}
 $page=base64_decode('${Buffer.from(body).toString('base64')}');
 $render=function()use($page){
  $docroot='/app/site';$seen=[];
  set_error_handler(function($level,$message)use(&$seen){if(error_reporting()&$level)$seen[]=$message;return true;});
  ob_start();eval('?>'.$page);$html=ob_get_clean();restore_error_handler();
  preg_match_all('~(?:href|src)="([^"]*)"~',$html,$links);
  return ['links'=>$links[1],'errors'=>$seen];
 };
 $out=[$render()];${steps}
 return $out;`);

test('the page links each stylesheet and script by its content',async()=>{
 const [first,again,changed]=await render(`
  $out[]=$render();
  file_put_contents($dir.'BTRDWorkspace.css','other BTRDWorkspace.css');touch($dir.'BTRDWorkspace.css',1000000);clearstatcache();
  $out[]=$render();`);
 assert.equal('first BTRDWorkspace.css'.length,'other BTRDWorkspace.css'.length,'same size');
 assert.deepEqual(first.links,names.map(n=>base+n+'?v='+short('first '+n)));
 assert.deepEqual(again.links,first.links,'unchanged files keep their links');
 assert.deepEqual(changed.links,names.map(n=>base+n+'?v='+short((n==='BTRDWorkspace.css'?'other ':'first ')+n)));
 assert.deepEqual([first.errors,changed.errors],[[],[]]);
});

test('an asset that cannot be read is linked without a version and prints nothing',async()=>{
 const [,broken]=await render(`
  unlink($dir.'tokens.css');unlink($dir.'BTRDWorkspace.js');mkdir($dir.'BTRDWorkspace.js');clearstatcache();
  $out[]=$render();`);
 assert.deepEqual(broken.links,[base+'tokens.css',base+'components.css?v='+short('first components.css'),
  base+'BTRDWorkspace.css?v='+short('first BTRDWorkspace.css'),base+'BTRDWorkspace.js']);
 assert.deepEqual(broken.errors,[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {scenario} from '../php-runtime.mjs';

// Unraid 7.3.3 has blkid only in /sbin: asking for /usr/sbin/blkid made every device add and replace fail.
test('the signature check asks the blkid that is there',async()=>{
 const out=await scenario(`
  mkdir('/fx/sbin',0755,true);file_put_contents('/fx/sbin/blkid','');
  $asked=null;$ctx=['paths'=>['blkid'=>['/fx/usr/sbin/blkid','/fx/sbin/blkid']],'process'=>static function(array $argv)use(&$asked){$asked=$argv[0];return['exit'=>2,'stdout'=>'','stderr'=>''];}];
  return ['signature'=>btrdDeviceSignature($ctx,'/dev/sdd'),'asked'=>$asked];`);
 assert.deepEqual(out,{signature:null,asked:'/fx/sbin/blkid'});
});

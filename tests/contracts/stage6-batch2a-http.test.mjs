import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {call,scenario} from '../php-runtime.mjs';
const helper=createHash('sha256').update('fixture').digest('hex');
const root={alias:'source/0',path_token:'L3RtcA',fsid:'11111111-1111-4111-8111-111111111111',uuid:'22222222-2222-4222-8222-222222222222',subvol_id:'256',ino:'256'};
test('HTTP request scope caps native execution timeout and payload budget',async()=>{
 const script=`$ctx['native_helper']='/helper';$ctx['helper_sha256']=hash_file('sha256','/helper');$ctx['request_scoped']=true;$root=json_decode('${JSON.stringify(root)}',true);btrdExecConfined($ctx,'file-plan',['expected_scope'=>['roots'=>[$root]],'payload'=>['alias'=>'source/0']]);$wire=json_decode($GLOBALS['btrd_test_calls'][0][1],true);return [$GLOBALS['btrd_test_calls'][0][2]['timeout'],$wire['payload']['timeout_seconds']];`;
 const result=await scenario(script,{files:{'/helper':'fixture'},process_results:[{schema:1,ok:true,operation:'file-plan',data:{}}]});
 assert.deepEqual(result,[10,10]);
});
const fsid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',snap='cccccccc-cccc-cccc-cccc-cccccccccccc';
const rootId={fsid,uuid:null,subvol_id:'5',ino:'256',mount_id:'31',ro:false,path_token:''};
const object={...rootId,uuid:snap,subvol_id:'256',path_token:'c25hcA',name:'snap',ro:true};
const ref={fsid,uuid:snap,subvol_id:'256',path_token:'c25hcA',mount_identity:{boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'}};
const reply=(operation,data)=>({schema:1,operation,ok:true,data});
test('bounded archive preview rejects a traversal above the preview entry limit',async()=>{
 const entries=Array.from({length:2001},(_,i)=>({path_token:Buffer.from('f'+i).toString('base64url'),type:'file',size:1,mtime:0,ino:String(i+2),boundary:false}));
 const fixture={settings:{native_helper:'/helper',helper_sha256:helper,auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'archive'}},files:{'/helper':'fixture','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[reply('identity',{identity:rootId}),reply('list',{complete:true,subvolumes:[object]}),reply('browse',{complete:true,entries})]};
 await assert.rejects(call('btrdArchivePlan',[{$ctx:true},{ref,path_tokens:['']},true],fixture),{code:'ARCHIVE_LIMIT'});
});

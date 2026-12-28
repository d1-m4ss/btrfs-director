import test from 'node:test';
import assert from 'node:assert/strict';
import {call,scenario} from '../php-runtime.mjs';
test('qgroup parser keeps exact byte counters and rejects incomplete native output',async()=>{
 const out=await call('btrdParseQgroups',['qgroupid rfer excl max_rfer max_excl\n-------- ---- ---- -------- --------\n0/256 18446744073709551615 4096 none none\n']);
 assert.equal(out.groups[0].referenced,'18446744073709551615');
 await assert.rejects(call('btrdParseQgroups',['qgroupid rfer excl\n0/256 12\n']),{code:'QGROUPS_INCOMPLETE'});
});

test('quota limit rejects values above the native uint64 byte range before dispatch',async()=>{
 const ref={kind:'filesystem',fsid:'11111111-1111-4111-8111-111111111111',subvol_id:'5',mount_identity:{mount_id:'31'}};
 await assert.rejects(call('btrdQuotaPlan',[{$ctx:true},'limit',{ref,qgroup:'0/256',bytes:'18446744073709551616'}]),{code:'INVALID_INPUT'});
});

test('a limit of 0 means no limit, never a limit of zero bytes',async()=>{
 const {createHash}=await import('node:crypto');
 const fsid='11111111-1111-4111-8111-111111111111';
 const mount_identity={boot_id:'dddddddd-dddd-dddd-dddd-dddddddddddd',mount_id:'31',root_token:'L21udC9wb29s',device:'0:31'};
 const identity={fsid,uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'5',mount_id:'31',path_token:'',ro:false};
 const reply=[{schema:1,ok:true,operation:'identity',data:{identity}},{schema:1,ok:true,operation:'list',data:{complete:true,subvolumes:[{fsid,uuid:'cccccccc-cccc-cccc-cccc-cccccccccccc',subvol_id:'256',path_token:'c25hcA',mount_identity:'31',ro:false,received_uuid:null}]}},{schema:1,ok:true,operation:'quota-state',data:{enabled:true,consistent:true,rescan_running:false}}];
 const ref={kind:'filesystem',fsid,subvol_id:'5',mount_identity};
 const hash=async limit=>(await scenario(`$r=btrdHttpMutation('review',['action'=>'quota','ref'=>json_decode('${JSON.stringify(ref)}',true),'qgroup'=>'0/256','limit'=>'${limit}'],$ctx);return array_values(btrdStateList($ctx,'reviews'));`,{settings:{native_helper:'/helper',helper_sha256:createHash('sha256').update('verified').digest('hex'),auth:{authenticated:true,method:'POST',csrf_valid:true,session_id:'quota'}},files:{'/helper':'verified','/proc/self/mountinfo':'31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n'},process_results:[reply[0],reply[1],...reply]}))[0].payload_hash;
 assert.equal(await hash('0'),await hash('none'));
 assert.notEqual(await hash('0'),await hash('1'));
});

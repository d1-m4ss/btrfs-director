import {test} from 'node:test';import assert from 'node:assert/strict';import {scenario} from '../php-runtime.mjs';
const ref={fsid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',uuid:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',subvol_id:'256',path_token:'c25hcA',mount_identity:'m1'};
const log="$log=static fn()=>btrdStateReadOptional($ctx,'audit','events');";

// The log is one record on the flash drive: every entry rewrites all of it.
test('a cleanup that cannot be reconciled is written to the audit log once, not on every minute pass',async()=>{
 const out=await scenario(`${log}btrdRetentionJournalWrite($ctx,'run1','p1',[['ref'=>json_decode('${JSON.stringify(ref)}',true),'mode'=>'auto-prune','target_id'=>null,'transport'=>'local']]);
  // A damaged ownership record stops the run before it can note a retry, so every pass meets it again.
  mkdir('/state/ownership',0700);$broken='/state/ownership/'.btrdObjectKey(json_decode('${JSON.stringify(ref)}',true)).'.json';file_put_contents($broken,'{');chmod($broken,0600);
  $seen=[];foreach([0,60,120]as$later){$GLOBALS['btrd_test_now']=1792627200+$later;btrdRetentionReconcile($ctx);$seen[]=$log()['revision'];}
  return ['revisions'=>$seen,'events'=>array_column($log()['entries'],'event')];`);
 assert.deepEqual(out,{revisions:[1,1,1],events:[{action:'retention-reconcile-deferred',id:'run1',code:'STATE_CORRUPT'}]});
});

test('a repeated postponement is written again after a day, a new reason at once, other events always',async()=>{
 const out=await scenario(`${log}$deferred=static fn(string $id,string $code)=>btrdAudit($ctx,['action'=>'retention-reconcile-deferred','id'=>$id,'code'=>$code]);$start=$GLOBALS['btrd_test_now'];
  $deferred('a','INVENTORY');$deferred('b','INVENTORY');$deferred('a','INVENTORY');$deferred('b','INVENTORY');$two=count($log()['entries']);
  $deferred('a','BUSY');$deferred('a','BUSY');$changed=count($log()['entries']);$deferred('a','INVENTORY');$back=count($log()['entries']);
  $GLOBALS['btrd_test_now']=$start+86399;$deferred('b','INVENTORY');$early=count($log()['entries']);$GLOBALS['btrd_test_now']=$start+86400;$deferred('b','INVENTORY');$day=count($log()['entries']);
  $GLOBALS['btrd_test_now']=$start;$deferred('b','INVENTORY');$clockBack=count($log()['entries']);
  btrdAudit($ctx,['action'=>'services-start']);$returned=btrdAudit($ctx,['action'=>'services-start']);
  return [$two,$changed,$back,$early,$day,$clockBack,count($returned['entries']),array_keys($returned['entries'][0])];`);
 // Also a clock that was set back writes: the older entry says nothing about today.
 assert.deepEqual(out,[2,3,3,3,4,5,7,['event','time']]);
});

test('two reasons that take turns are written once each a day; anything else about the id makes them news again',async()=>{
 const out=await scenario(`${log}$deferred=static fn(string $code)=>btrdAudit($ctx,['action'=>'receive-adoption-deferred','id'=>'d1','code'=>$code]);
  foreach(range(1,20)as$pass){$deferred('BUSY');$deferred('INVENTORY');}$turns=count($log()['entries']);
  btrdAudit($ctx,['action'=>'replication-unfinished-removed','id'=>'d1']);$deferred('BUSY');$deferred('INVENTORY');$deferred('BUSY');$after=count($log()['entries']);
  return [$turns,$after];`);
 assert.deepEqual(out,[2,5]);
});

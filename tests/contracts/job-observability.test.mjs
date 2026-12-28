import test from "node:test";
import assert from "node:assert/strict";
import { scenario } from "../php-runtime.mjs";

// S15: job times as in ZFS Director, and the duplicate, stale lock, partial,
// cancel, crash and deletion cases.
const auth = {
  authenticated: true,
  method: "POST",
  csrf_valid: true,
  session_id: "observe",
};
const run = (script) => scenario(`${setup}${script}`, { settings: { auth } });
const setup = `$clock=1000;$ctx['clock']=static function()use(&$clock){return $clock;};
$p=['scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'definition_revision'=>1,'request'=>[]];
$enqueue=static function(string $id)use(&$ctx,$p){$r=btrdReviewCreate($ctx,'snapshot',$p);return btrdEnqueue($ctx,'snapshot',['scope'=>$p['scope'],'definition_revision'=>1,'request_id'=>$id,'payload'=>[],'review'=>$r['token']]);};
$times=static fn(array $job)=>['state'=>$job['state'],'started'=>array_key_exists('started_at',$job)?$job['started_at']:'absent','finished'=>array_key_exists('finished_at',$job)?$job['finished_at']:'absent'];
$row=static fn(string $state,array $extra=[])=>$extra+['schema'=>1,'type'=>'snapshot','state'=>$state,'scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'stages'=>[],'retained'=>[],'created'=>500,'updated'=>500];
$read=static fn(string $id)=>btrdStateRead($ctx,'jobs',$id);
`;

test("a run records when it started and finished, and a duplicate submission changes neither", async () => {
  const out = await run(`$j=$enqueue('r1');$queued=$times($j);
    $ctx['handlers']['snapshot']=static function()use(&$clock){$clock=1070;return ['ok'=>true,'effect'=>true,'evidence'=>[]];};$ctx['job_verifier']=static fn()=>['ok'=>true,'verified'=>true];
    $clock=1010;$done=btrdWork($ctx,$j['id']);
    $clock=2000;$again=$enqueue('r1');
    return ['queued'=>$queued,'done'=>$times($done),'again'=>$times($again),'same'=>$again['id']===$j['id'],'count'=>count(btrdStateList($ctx,'jobs'))];`);
  assert.deepEqual(out.queued, { state: "queued", started: null, finished: "absent" });
  assert.deepEqual(out.done, { state: "completed", started: 1010, finished: 1070 });
  assert.deepEqual(out.again, out.done);
  assert.equal(out.same, true);
  assert.equal(out.count, 1);
});

test("a partial result and a handler crash keep the retained data and record the end", async () => {
  const out = await run(`$ctx['handlers']['snapshot']=static function()use(&$clock){$clock+=5;return ['ok'=>false,'effect'=>true,'code'=>'PARTIAL_COPY','message'=>'2 of 5 objects','progress'=>40,'retained'=>[['reason'=>'partial-copy']]];};
    $partial=btrdWork($ctx,$enqueue('r1')['id']);
    $ctx['handlers']['snapshot']=static function()use(&$clock){$clock+=5;throw new RuntimeException('boom');};
    $crash=btrdWork($ctx,$enqueue('r2')['id']);
    return ['partial'=>$times($partial)+['error'=>$partial['error'],'message'=>$partial['error_message'],'progress'=>$partial['progress'],'retained'=>$partial['retained']],'crash'=>$times($crash)+['error'=>$crash['error']]];`);
  assert.deepEqual(out.partial, {
    state: "recovery_required",
    started: 1000,
    finished: 1005,
    error: "PARTIAL_COPY",
    message: "2 of 5 objects",
    progress: 40,
    retained: [{ reason: "partial-copy" }],
  });
  assert.deepEqual(out.crash, {
    state: "recovery_required",
    started: 1005,
    finished: 1010,
    error: "WORKER_ERROR",
  });
});

test("cancelling a waiting run records its end without a start", async () => {
  const out = await run(`$j=$enqueue('r1');$clock=1020;return $times(btrdCancel($ctx,$j['id']));`);
  assert.deepEqual(out, { state: "cancelled", started: null, finished: 1020 });
});

test("an end that nobody saw stays unknown, also after later saves", async () => {
  const out = await run(`btrdStateWrite($ctx,'jobs','lost',$row('running',['started_at'=>600]));
    btrdStateWrite($ctx,'jobs','unowned',$row('running',['started_at'=>600]));
    btrdCancel($ctx,'unowned');
    btrdReconcileJobs($ctx);
    $clock=3000;btrdJobSave($ctx,$read('lost'));btrdJobSave($ctx,$read('unowned'));
    return ['lost'=>$times($read('lost')),'unowned'=>$times($read('unowned'))];`);
  const unknown = { state: "recovery_required", started: 600, finished: null };
  assert.deepEqual(out.lost, unknown);
  assert.deepEqual(out.unowned, unknown);
});

test("a record from before these fields is not dated by a later save", async () => {
  const out = await run(`btrdStateWrite($ctx,'jobs','old',$row('failed'));
    return $times(btrdJobSave($ctx,$read('old')));`);
  assert.deepEqual(out, { state: "failed", started: "absent", finished: "absent" });
});

test("a lock file left by a dead process does not block the next run", async () => {
  const out = await run(`$j=$enqueue('r1');
    file_put_contents(btrdRunDirectory($ctx,'runtime').'/.transition-'.hash('sha256',$j['id']),'left');chmod(btrdRunDirectory($ctx,'runtime').'/.transition-'.hash('sha256',$j['id']),0600);
    $ctx['handlers']['snapshot']=static fn()=>['ok'=>true,'effect'=>true,'evidence'=>[]];$ctx['job_verifier']=static fn()=>['ok'=>true,'verified'=>true];
    return btrdWork($ctx,$j['id'])['state'];`);
  assert.equal(out, "completed");
});

test("deleting finished jobs keeps recovery records and never touches data", async () => {
  const out = await run(`@mkdir('/tmp/observe');file_put_contents('/tmp/observe/original','data');
    $kept=[['reason'=>'retained-original','path'=>'/tmp/observe/original']];
    btrdStateWrite($ctx,'jobs','recovery',$row('recovery_required',['retained'=>$kept]));
    btrdStateWrite($ctx,'jobs','done',$row('completed',['retained'=>[['reason'=>'native-create-stage','path'=>'/tmp/observe/original']]]));
    btrdHistoryDeleteFinished($ctx,['everything'=>true]);
    return ['left'=>array_column(btrdStateList($ctx,'jobs'),'id'),'data'=>file_get_contents('/tmp/observe/original')];`);
  assert.deepEqual(out, { left: ["recovery"], data: "data" });
});

test("the last result of a definition outlives its deleted job records", async () => {
  const out = await run(`btrdStateWrite($ctx,'definitions','p1',['schema'=>1,'kind'=>'replication','name'=>'Copy','enabled'=>true,'source'=>['path_token'=>'ZGF0YQ'],'targets'=>[],'timing'=>['frequency'=>'daily','hour'=>1,'minute'=>0,'timezone'=>'UTC']]);
    btrdStateWrite($ctx,'jobs','good',$row('completed',['definition_id'=>'p1','type'=>'replication','updated'=>700]));
    btrdStateWrite($ctx,'jobs','bad',$row('failed',['definition_id'=>'p1','type'=>'replication','updated'=>800,'error'=>'RECEIVE_FAILED']));
    $rows=static function()use(&$ctx){$d=btrdScheduledDefinitions($ctx)[0];return ['last'=>$d['last_job'],'completed'=>$d['last_completed']];};
    $before=$rows();
    btrdHistoryDeleteFinished($ctx,['everything'=>true]);
    $after=$rows();$left=count(btrdStateList($ctx,'jobs'));
    btrdStateWrite($ctx,'jobs','new',$row('completed',['definition_id'=>'p1','type'=>'replication','updated'=>900]));
    $newer=$rows();
    return ['before'=>$before,'after'=>$after,'left'=>$left,'newer'=>$newer['last']['id']];`);
  assert.equal(out.left, 0);
  assert.deepEqual(out.after, out.before);
  assert.equal(out.after.last.id, "bad");
  assert.equal(out.after.last.error, "RECEIVE_FAILED");
  assert.equal(out.after.completed, 700);
  assert.equal(out.newer, "new");
});

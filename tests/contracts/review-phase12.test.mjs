// Findings of the review of phase 10.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scenario } from "../php-runtime.mjs";

const fsid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherFsid = "abababab-abab-4bab-8bab-abababababab";
const remoteFsid = "99999999-9999-4999-9999-999999999999";
const otherRemoteFsid = "77777777-7777-4777-8777-777777777777";
const receiverUuid = "88888888-8888-4888-8888-888888888888";
const otherReceiverUuid = "66666666-6666-4666-8666-666666666666";
const uuid = (n) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, "0")}`;
const token = (text) => Buffer.from(text).toString("base64url");
const auth = { authenticated: true, method: "POST", csrf_valid: true, session_id: "phase12" };
const boot = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const mountIdentity = { boot_id: boot, mount_id: "31", root_token: token("/mnt/pool"), device: "0:31" };
const rootIdentity = { fsid, uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", subvol_id: "5", ro: false, mount_id: "31", path_token: "", ino: "256" };
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const listing = (subvolumes) => [reply("identity", { identity: rootIdentity }), reply("list", { identity: rootIdentity, complete: true, subvolumes })];
const row = (n, path, extra = {}) => ({ fsid, uuid: uuid(n), subvol_id: String(1000 + n), path_token: token(path), ro: true, parent_uuid: null, received_uuid: null, generation: "10", mount_id: "31", ino: "256", ...extra });
const homeRow = row(1, "home", { ro: false });
const refOf = (r) => ({ fsid, uuid: r.uuid, subvol_id: r.subvol_id, path_token: r.path_token, mount_identity: mountIdentity });
const endpoint = { host: "127.0.0.1", port: 2222, user: "root" };
const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]);
const credential = { id: "c1", name: "Receiver", ...endpoint, known_hosts: `[127.0.0.1]:2222 ssh-ed25519 ${blob.toString("base64")}\n`, private_key: "-----BEGIN OPENSSH PRIVATE KEY-----\nQUJD\n-----END OPENSSH PRIVATE KEY-----\n" };
const fingerprint = `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
const mount = { transport: "ssh", credential_id: "c1", credential_revision: 1, ...endpoint, fingerprint, alias: "targets/r1" };
const receiver = (remote = remoteFsid, id = receiverUuid) => ({ id: "r1", type: "ssh", credential_id: "c1", credential_revision: 1, ref: { fsid: remote, uuid: id, subvol_id: "256", path_token: "", mount_identity: mount } });
const remoteIdentity = (target) => ({ fsid: target.ref.fsid, uuid: target.ref.uuid, subvol_id: "256", ro: false, ino: "256", mount_id: "31", path_token: "" });
const native = (operation, data) => reply(operation, { exit: 0, output_base64: Buffer.from(data).toString("base64") });
const remoteList = (target, subvolumes) => native("ssh-query", JSON.stringify({ schema: 1, ok: true, data: { alias: "targets/r1", complete: true, identity: remoteIdentity(target), subvolumes } }));
const unreachable = () => reply("ssh-query", { exit: 255, output_base64: "" });
const btrbkSource = readFileSync("src/vendor/btrbk/btrbk", "utf8");
const fixture = (responses = [], settings = {}) => ({
  settings: { native_helper: "/helper", helper_sha256: createHash("sha256").update("verified").digest("hex"), auth, ...settings },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
    "/proc/sys/kernel/random/boot_id": `${boot}\n`,
    "/app/src/vendor/btrbk/btrbk": btrbkSource,
  },
  process_results: responses,
});
const load = (value) => `json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString("base64")}'),true)`;
const operations = `array_map(static fn($c)=>json_decode($c[1],true),$GLOBALS['btrd_test_calls'])`;

// ---- 1: a journal is read back only against the receiver it was written for ----

const remoteRef = (n, remote = remoteFsid) => ({ fsid: remote, uuid: uuid(100 + n), subvol_id: String(500 + n), path_token: token(`btrd_p1.${n}`), mount_identity: mount });
const definitionWith = (targets) => ({ schema: 1, name: "Replica", kind: "replication", source: refOf(homeRow), scope: { objects: [refOf(homeRow)], targets: targets.map((t) => t.ref), exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: {}, targets, cleanup: true, enabled: false });
const finishedJob = { schema: 1, type: "replication", state: "completed", definition_id: "p1", definition_revision: 1, scope: { objects: [refOf(homeRow)], targets: [], exclusions: [] }, payload: [], created: 1, updated: 1, stages: [], retained: [] };
const journalSeed = ({ definition, refs, target = receiver() }) =>
  `$v=${load({ credential: { ...credential, fingerprint }, definition, refs, job: finishedJob, receiver: target.ref })};
  btrdStateCas($ctx,'credentials','c1',0,['schema'=>1]+$v['credential']);
  if($v['definition']!==null)btrdStateCas($ctx,'definitions','p1',0,$v['definition']);
  btrdStateCas($ctx,'jobs','j1',0,$v['job']);
  foreach($v['refs']as$r)btrdStateCas($ctx,'ownership',btrdObjectKey($r),0,['schema'=>1,'ref'=>$r,'managed'=>true,'kind'=>'received','definition_id'=>'p1','created'=>100]);
  btrdRetentionJournalWrite($ctx,'j1','p1',array_map(static fn($r)=>['ref'=>$r,'mode'=>'target-prune','target_id'=>'r1','transport'=>'ssh','receiver'=>$v['receiver']],$v['refs']));`;
const journalResult = `$job=btrdStateRead($ctx,'jobs','j1');$marked=count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>isset($o['deleted'])));
  $stage=end($job['stages'])?:[];
  return ['marked'=>$marked,'journal'=>count(btrdStateList($ctx,'retention_journal')),'stage'=>$stage['name']??null,'verified'=>$stage['verified']??null,'code'=>$stage['evidence']['code']??null,'unverified'=>array_column($stage['evidence']['unverified']??[],'uuid'),'queries'=>count(array_filter(${operations},static fn($c)=>$c['operation']==='ssh-query'))];`;

test("a retention journal is never read back against another receiver with the same id", async () => {
  for (const [name, target] of [
    ["another filesystem", receiver(otherRemoteFsid, otherReceiverUuid)],
    ["another subvolume of one filesystem", receiver(remoteFsid, otherReceiverUuid)],
  ]) {
    const refs = [remoteRef(1), remoteRef(2)];
    const out = await scenario(
      `${journalSeed({ definition: definitionWith([target]), refs })}btrdRetentionReconcile($ctx);${journalResult}`,
      fixture([...listing([homeRow]), remoteList(target, [])]),
    );
    assert.deepEqual(out, { marked: 0, journal: 0, stage: "retention-unverified", verified: false, code: "RECEIVER_CHANGED", unverified: [uuid(101), uuid(102)], queries: 0 }, name);
  }
});

test("a removed receiver or definition closes the journal with a record that nothing was verified", async () => {
  for (const [name, definition] of [
    ["receiver removed", definitionWith([])],
    ["definition removed", null],
  ]) {
    const out = await scenario(`${journalSeed({ definition, refs: [remoteRef(1)] })}btrdRetentionReconcile($ctx);${journalResult}`, fixture([]));
    assert.deepEqual(out, { marked: 0, journal: 0, stage: "retention-unverified", verified: false, code: "RECEIVER_REMOVED", unverified: [uuid(101)], queries: 0 }, name);
  }
});

// ---- 5: an unreachable receiver is not queried by every tick ----

test("an unreachable receiver is queried with a short limit and backed off", async () => {
  const target = receiver();
  const out = await scenario(
    `${journalSeed({ definition: definitionWith([target]), refs: [remoteRef(1)] })}
    $count=static fn()=>count(array_filter(${operations},static fn($c)=>$c['operation']==='ssh-query'));
    btrdRetentionReconcile($ctx);$first=$count();$limits=array_values(array_map(static fn($c)=>$c['payload']['timeout_seconds'],array_filter(${operations},static fn($c)=>$c['operation']==='ssh-query')));
    $GLOBALS['btrd_test_now']+=60;btrdRetentionReconcile($ctx);$soon=$count();
    $GLOBALS['btrd_test_now']+=900;btrdRetentionReconcile($ctx);$later=$count();
    $GLOBALS['btrd_test_now']+=8*86400;btrdRetentionReconcile($ctx);
    $job=btrdStateRead($ctx,'jobs','j1');$stage=end($job['stages']);
    return ['first'=>$first,'limit'=>max($limits),'soon'=>$soon,'later'=>$later,'journal'=>count(btrdStateList($ctx,'retention_journal')),'stage'=>$stage['name'],'code'=>$stage['evidence']['code']];`,
    fixture([...listing([homeRow]), unreachable(), ...listing([homeRow]), unreachable(), ...listing([homeRow]), unreachable()]),
  );
  assert.ok(out.limit <= 30, `limit ${out.limit}`);
  assert.deepEqual({ first: out.first, soon: out.soon, later: out.later }, { first: 1, soon: 1, later: 2 });
  assert.deepEqual({ journal: out.journal, stage: out.stage, code: out.code }, { journal: 0, stage: "retention-unverified", code: "SSH_QUERY_FAILED" });
});

test("one unreachable receiver is queried once however many runs wait for it", async () => {
  const target = receiver();
  const out = await scenario(
    `${journalSeed({ definition: definitionWith([target]), refs: [remoteRef(1)] })}
    btrdStateCas($ctx,'jobs','j2',0,${load(finishedJob)});
    btrdRetentionJournalWrite($ctx,'j2','p1',[['ref'=>${load(remoteRef(2))},'mode'=>'target-prune','target_id'=>'r1','transport'=>'ssh','receiver'=>${load(target.ref)}]]);
    btrdRetentionReconcile($ctx);
    return ['queries'=>count(array_filter(${operations},static fn($c)=>$c['operation']==='ssh-query')),'journal'=>count(btrdStateList($ctx,'retention_journal'))];`,
    fixture([...listing([homeRow]), unreachable(), ...listing([homeRow]), unreachable()]),
  );
  assert.deepEqual(out, { queries: 1, journal: 2 });
});

// ---- 7: one damaged journal record ----

test("a damaged retention journal record is set aside with an audit entry and blocks nothing", async () => {
  const target = receiver();
  const out = await scenario(
    `${journalSeed({ definition: definitionWith([target]), refs: [remoteRef(1)] })}
    btrdStateDirectory($ctx,'retention_journal');$bad=$ctx['paths']['state'].'/retention_journal/jbroken-0.json';file_put_contents($bad,'{"schema":1,');chmod($bad,0600);
    btrdStateCas($ctx,'retention_journal','jpartial-0',0,['schema'=>1]);
    btrdReconcileJobs($ctx);btrdReconcileJobs($ctx);
    $scheduler=array_replace($ctx,['auth'=>['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'director-scheduler']]);
    try{btrdHistoryExpire($scheduler);$expiry='ran';}catch(BTRDException$e){$expiry=$e->errorCode;}
    btrdStateRepair($ctx);// The next start: it removes the copy of a record that was set aside.
    $names=array_map('basename',glob($ctx['paths']['state'].'/retention_journal/*'));sort($names);
    $audit=array_values(array_filter(btrdStateRead($ctx,'audit','events')['entries'],static fn($e)=>($e['event']['action']??null)==='retention-journal-damaged'));
    return ['names'=>array_values(array_filter($names,static fn($n)=>$n!=='.gate')),'audit'=>array_column(array_column($audit,'event'),'id'),'expiry'=>$expiry,'marked'=>count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>isset($o['deleted'])))];`,
    fixture([...listing([homeRow]), remoteList(target, [])]),
  );
  assert.deepEqual(out, { names: ["jbroken-0.json.damaged", "jpartial-0.json.damaged"], audit: ["jbroken-0", "jpartial-0"], expiry: "ran", marked: 1 });
});

// ---- 4: why an original is held ----

const jobId = "j" + "a".repeat(40);
const localRef = (n, path) => ({ fsid, uuid: uuid(n), subvol_id: String(300 + n), path_token: token(path), mount_identity: mountIdentity });
const originalPath = `data/.btrd-restore-${jobId}/original`;
const nativeIdentity = (ref) => ({ fsid: ref.fsid, uuid: ref.uuid, subvol_id: ref.subvol_id, ino: "256", path_token: token("/mnt/pool/" + Buffer.from(ref.path_token, "base64url").toString()), ro: true });
const restoreJob = (state, retained = []) => ({ schema: 1, type: "restore", state, definition_revision: 0, definition_id: null, scope: { objects: [localRef(1, "snapshots/data-1")], targets: [localRef(2, "data")], exclusions: [] }, payload: [], request_id: "r", request_hash: "h", authorization: { kind: "review", action: "restore" }, owner: "session:x", created: 1, updated: 1, stages: [], retained });
const writeJournal = (lines, id = jobId) => `btrdStateDirectory($ctx,'native_journals');$path=$ctx['paths']['state'].'/native_journals/${id}.jsonl';file_put_contents($path,${load(lines)});chmod($path,0600);`;
const journalLine = (kind, ref) => JSON.stringify({ job_id: jobId, recovery: { [kind]: nativeIdentity(ref) } }) + "\n";

test("a successful overwrite restore names its original as kept by the restore, not by an interruption", async () => {
  const original = localRef(3, originalPath);
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("completed", [{ ref: original, reason: "retained-original", job_id: jobId }]))});${writeJournal(journalLine("original_snapshot", original))}
    return btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx)['summary']['holds'];`,
    fixture([]),
  );
  assert.deepEqual(out, [{ path: originalPath, reason: "Original snapshot kept by an overwrite restore" }]);
});

// ---- 2: a damaged native journal has a reviewed way out ----

const created = localRef(4, "data/.btrd-create-x/object");
const originalUuidOnly = uuid(3);
// The intent, one complete identity and a line cut off while the original was being recorded.
const damaged = journalLine("created_snapshot", created) + `{"job_id":"${jobId}","event":"original-retained","recovery":{"original_snapshot":{"uuid":"${originalUuidOnly}","fsid":"${fsid}","sub`;
const owned = (ref, job) => `btrdStateCas($ctx,'ownership',btrdObjectKey(${load(ref)}),0,['schema'=>1,'ref'=>${load(ref)},'managed'=>true,'kind'=>'snapshot','job_id'=>'${job}','definition_id'=>'p1','created'=>1]);`;
const guard = (ref) => `btrdDeleteGuard($ctx,${load(ref)},['mode'=>'manual','explicit_foreign'=>true])['code']`;
const managedElsewhere = localRef(5, "snapshots/policy-5");
const unrelated = localRef(6, "other-data");
const elsewhere = { ...localRef(7, "far"), fsid: otherFsid };

test("a damaged journal blocks only what it could name, and says which job", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("recovery_required"))});${writeJournal(damaged)}${owned(managedElsewhere, "j-policy")}
    $many=btrdDeleteGuardMany($ctx,[${load(managedElsewhere)},${load(unrelated)},${load(elsewhere)}],['mode'=>'manual','explicit_foreign'=>true],true);
    $single=btrdDeleteGuard($ctx,${load(unrelated)},['mode'=>'manual','explicit_foreign'=>true]);
    try{btrdDeleteBatchRefuse([$many[1]],['other-data']);$message='';}catch(BTRDException$e){$message=$e->getMessage();}
    return ['codes'=>array_column($many,'code'),'single'=>$single['code'],'jobs'=>array_column($single['evidence']['references'],'job_id'),'message'=>$message];`,
    fixture([]),
  );
  assert.deepEqual(out.codes, ["DELETE_ALLOWED", "NATIVE_JOURNAL_DAMAGED", "DELETE_ALLOWED"]);
  assert.equal(out.single, "NATIVE_JOURNAL_DAMAGED");
  assert.deepEqual(out.jobs, [jobId]);
  assert.match(out.message, new RegExp(`damaged journal of job ${jobId}`));
});

test("setting a damaged journal aside is reviewed, keeps the file and keeps what it still names", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("recovery_required"))});${writeJournal(damaged)}
    $ctx['identity_probe']=static fn($ref)=>$ref;$ctx['identity_probe_batch']=static fn($refs)=>$refs;
    try{$r=btrdHttpMutation('recovery_review',['job_id'=>'${jobId}'],$ctx);btrdHttpMutation('recovery_resolve',['job_id'=>'${jobId}','token'=>$r['token']],$ctx);$early='ACCEPTED';}catch(BTRDException$e){$early=$e->errorCode;$earlyMessage=$e->getMessage();}
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);$untouched=is_file($path);
    btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);
    $kept=glob($ctx['paths']['state'].'/native_journals/*');
    $ack=btrdHttpMutation('recovery_review',['job_id'=>'${jobId}'],$ctx);$done=btrdHttpMutation('recovery_resolve',['job_id'=>'${jobId}','token'=>$ack['token']],$ctx);
    return ['early'=>$early,'earlyMessage'=>$earlyMessage,'untouched'=>$untouched,'summary'=>$review['summary'],'kept'=>array_map('basename',$kept),'content'=>base64_encode(file_get_contents($kept[0])),'state'=>$done['state'],'created'=>${guard(created)},'mentioned'=>${guard(localRef(3, originalPath))},'free'=>btrdDeleteGuardMany($ctx,[${load(unrelated)}],['mode'=>'manual','explicit_foreign'=>true],true)[0]['code']];`,
    fixture([]),
  );
  assert.equal(out.early, "STATE_CORRUPT");
  assert.match(out.earlyMessage, /Review damaged journal/);
  assert.equal(out.untouched, true);
  assert.equal(out.summary.unreadable_lines, 1);
  assert.deepEqual(out.summary.identified.map((item) => item.path), [Buffer.from(created.path_token, "base64url").toString()]);
  assert.match(out.summary.unknown, /1 journal line cannot be read/);
  assert.match(out.summary.unknown, /can no longer be protected/);
  assert.equal(out.kept.length, 1);
  assert.match(out.kept[0], new RegExp(`^${jobId}\\.jsonl\\.damaged-`));
  assert.equal(Buffer.from(out.content, "base64").toString(), damaged);
  assert.equal(out.state, "cancelled");
  assert.deepEqual({ created: out.created, mentioned: out.mentioned, free: out.free }, { created: "OBJECT_REFERENCED", mentioned: "OBJECT_REFERENCED", free: "DELETE_ALLOWED" });
});

test("a finished job with a damaged journal can set it aside too; a review of other content is refused", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("completed"))});${writeJournal(damaged)}
    $row=btrdHttpRead('jobs',['offset'=>0,'limit'=>50],$ctx)['jobs'][0];
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);file_put_contents($path,"more\\n",FILE_APPEND);
    try{btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);$stale='ACCEPTED';}catch(BTRDException$e){$stale=$e->errorCode;}
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);
    $after=btrdHttpRead('jobs',['offset'=>0,'limit'=>50],$ctx)['jobs'][0];
    try{btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);$again='ACCEPTED';}catch(BTRDException$e){$again=$e->errorCode;}
    return ['problem'=>$row['problem']??null,'stale'=>$stale,'after'=>$after['problem']??null,'holds'=>$after['holds'],'again'=>$again];`,
    fixture([]),
  );
  assert.deepEqual(out, { problem: "invalid_journal", stale: "REVIEW_SCOPE_CHANGED", after: null, holds: 2, again: "JOURNAL_NOT_DAMAGED" });
});

test("a recovery job with a damaged journal is marked in the job list", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("recovery_required"))});${writeJournal(damaged)}
    return btrdHttpRead('jobs',['offset'=>0,'limit'=>50],$ctx)['active'][0]['problem']??null;`,
    fixture([]),
  );
  assert.equal(out, "invalid_journal");
});

// ---- 3: an interrupted delivery ----

const namespaceRow = row(2, ".btrfs-director/snapshots/p1", { ro: false });
const backupRow = row(3, "backup", { ro: false });
const privateRow = row(4, ".btrfs-director/receives/r1", { ro: false });
const sourceRows = [1, 2, 3].map((n) => row(10 + n, `.btrfs-director/snapshots/p1/btrd_p1.00000${n}`));
const receivedRow = (n, extra = {}) => row(20 + n, `.btrfs-director/receives/r1/btrd_p1.00000${n}`, { received_uuid: sourceRows[n - 1].uuid, ...extra });
const leaf = (r) => Buffer.from(r.path_token, "base64url").toString().split("/").at(-1);
const manifest = (hash = "a") => reply("manifest", { verified: true, manifest_sha256: hash.repeat(64), exclusions: [] });
const transaction = (r) => `format="transaction" type='send-receive' status='success' source_url='/btrd/snapshots/p1/${leaf(r)}' target_url='/btrd/targets/r1/${leaf(r)}'\n`;
// The helper's own record of a `btrfs send` that ended with 0: only that proves a whole stream.
const sentNative = (data, rows) => reply("btrbk", { exit: 0, output_base64: Buffer.from(data).toString("base64"), sent: rows.map((r) => `/btrd/snapshots/p1/${leaf(r)}`) });
const localTarget = { id: "r1", type: "local", ref: refOf(backupRow) };
const ownedSources = `foreach($v['refs']as$r)btrdStateCas($ctx,'ownership',btrdObjectKey($r),0,['schema'=>1,'ref'=>$r,'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','job_id'=>'j0','created'=>100]);`;
const delivery = (target, refs) =>
  `$v=${load({ definition: { ...definitionWith([target]), cleanup: false }, target, refs: sourceRows.map(refOf), sent: refs.map(refOf), namespace: refOf(namespaceRow), credential: { ...credential, fingerprint } })};
  if($v['target']['type']==='ssh')btrdStateCas($ctx,'credentials','c1',0,['schema'=>1]+$v['credential']);
  $saved=btrdStateCas($ctx,'definitions','p1',0,$v['definition']);
  btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'replication','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);$ctx['active_job']='j1';
  ${ownedSources}
  $sourceRoot=btrdObjectRoot(btrdCurrentRef($ctx,$saved['source']));$private=$sourceRoot;$private['alias']='snapshots/p1';$private['path_token']='${token("/mnt/pool/.btrfs-director/snapshots/p1")}';$private['uuid']=$v['namespace']['uuid'];$private['subvol_id']=$v['namespace']['subvol_id'];
  $snapshot=['definition'=>['id'=>'p1','source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>[],'native_scope'=>['roots'=>[$sourceRoot,$private]]],'private'=>['root'=>$private,'relative'=>'.btrfs-director/snapshots/p1'],'refs'=>$v['sent']];
  $result=btrdReplicationDeliver($ctx,btrdStateRead($ctx,'jobs','j1'),$saved,$snapshot,$v['target']);
  $received=array_values(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>$o['kind']==='received'));$uuids=array_column(array_column($received,'ref'),'uuid');sort($uuids);
  return ['verified'=>$result['verified'],'code'=>$result['code']??null,'owned'=>$uuids,'sends'=>count(array_filter(${operations},static fn($c)=>$c['operation']==='btrbk'))];`;
const localPrefix = (before) => [
  ...listing([homeRow, namespaceRow, backupRow, privateRow, ...sourceRows]), // source root of the fixture
  ...listing([homeRow, namespaceRow, backupRow, privateRow, ...sourceRows]),
  ...listing(before),
  reply("mkdir-private", { alias: "targets/r1", identity: { ...privateRow, fsid, path_token: token("/mnt/pool/.btrfs-director/receives/r1") } }),
  ...listing(before),
];

test("the next run adopts the snapshots an interrupted local delivery completed, then sends the rest", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1), receivedRow(2)];
  const after = [...before, receivedRow(3)];
  const out = await scenario(
    delivery(localTarget, [sourceRows[2]]),
    fixture([
      ...localPrefix(before),
      // one proof per adopted snapshot: the current objects, then both manifests
      ...listing(before), manifest(), manifest(), manifest(), manifest(),
      sentNative(transaction(sourceRows[2]), [sourceRows[2]]),
      ...listing(after), // S20: a delivery reads no file contents
    ]),
  );
  assert.deepEqual(out, { verified: true, code: null, owned: [uuid(21), uuid(22), uuid(23)], sends: 1 });
});

test("an incomplete, foreign or altered snapshot on the receiver is never adopted", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  for (const [name, candidate, manifests] of [
    ["interrupted receive", receivedRow(1, { ro: false, received_uuid: null }), []],
    ["writable copy", receivedRow(1, { ro: false }), []],
    ["another origin", receivedRow(1, { received_uuid: uuid(999) }), []],
    ["different content", receivedRow(1), [...listing([...base, receivedRow(1)]), manifest("a"), manifest("b")]],
  ]) {
    const before = [...base, candidate];
    const out = await scenario(delivery(localTarget, [sourceRows[2]]), fixture([...localPrefix(before), ...manifests]));
    assert.deepEqual(out, { verified: false, code: "RECEIVER_PARENT_UNVERIFIED", owned: [], sends: 0 }, name);
  }
});

// S20: the specification (design, "ReceiveVerified") checks metadata after a send; content equality is proven in acceptance.
test("an ordinary delivery checks metadata only and says that the contents were not compared", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1), receivedRow(2)];
  const out = await scenario(
    delivery(localTarget, [sourceRows[2]]).replace(
      "return [",
      "$stages=btrdStateRead($ctx,'jobs','j1')['stages'];$sent=array_values(array_filter($stages,static fn($s)=>$s['name']==='receive-verified'&&!($s['evidence']['adopted']??false)))[0]['evidence']??[];return ['names'=>array_column($stages,'name'),'checks'=>array_column($sent['proof']['checks']??[],'state','code'),'evidence'=>array_keys($sent['receive_verification']['evidence']??[]),'reads'=>count(array_filter(" + operations + ",static fn($c)=>$c['operation']==='manifest')),",
    ),
    fixture([
      ...localPrefix(before),
      ...listing(before), manifest(), manifest(), manifest(), manifest(),
      sentNative(transaction(sourceRows[2]), [sourceRows[2]]),
      ...listing([...before, receivedRow(3)]),
    ]),
  );
  assert.deepEqual([out.verified, out.code, out.owned], [true, null, [uuid(21), uuid(22), uuid(23)]]);
  assert.equal(out.reads, 4, "only the two adopted copies were compared");
  assert.equal(out.checks.MANIFEST_MISMATCH, "not-run");
  assert.equal(out.checks.TARGET_IDENTITY_CHANGED, "passed");
  assert.ok(!out.evidence.includes("source_manifest") && !out.evidence.includes("target_manifest"), out.evidence.join());
  assert.equal(out.names.indexOf("receive-compare") >= 0 && out.names.indexOf("receive-compare") < out.names.indexOf("receive-verified"), true, "the comparison shows before it ends");
});

test("a complete copy whose contents differ is named as such and its deletion is not advised", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1)];
  const out = await scenario(
    delivery(localTarget, [sourceRows[2]]).replace("return [", "return ['message'=>$result['message']??'',"),
    fixture([...localPrefix(before), ...listing(before), manifest("a"), manifest("b")]),
  );
  assert.equal(out.code, "RECEIVER_PARENT_UNVERIFIED");
  assert.match(out.message, /btrd_p1\.000001/);
  assert.match(out.message, /read-only copy/);
  assert.match(out.message, /differ/);
  assert.match(out.message, /Move it/);
  assert.doesNotMatch(out.message, /Delete/i);
});

test("a refused copy is not read again until it or its source is gone", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1)];
  const script = delivery(localTarget, [sourceRows[2]]).replace(
    /return \['verified'[^\n]*$/,
    `$again=btrdReplicationDeliver($ctx,btrdStateRead($ctx,'jobs','j1'),$saved,$snapshot,$v['target']);$held=count(btrdStateList($ctx,'refused'));
  btrdReceiverAdopt($ctx,btrdStateRead($ctx,'jobs','j1'),$saved,$v['target'],[],'.btrfs-director/receives/r1',[],null);
  return ['first'=>$result['message'],'again'=>$again['message'],'held'=>$held,'left'=>count(btrdStateList($ctx,'refused')),
   'compared'=>count(array_filter(${operations},static fn($c)=>$c['operation']==='manifest'))];`,
  );
  const second = localPrefix(before).slice(listing(before).length);
  const out = await scenario(script, fixture([...localPrefix(before), ...listing(before), manifest("a"), manifest("b"), ...second, ...listing(before)]));
  assert.match(out.again, /differ/);
  assert.equal(out.again, out.first);
  assert.deepEqual([out.held, out.compared, out.left], [1, 2, 0]);
});

test("the next run adopts the snapshots an interrupted SSH delivery completed", async () => {
  const target = receiver();
  const remoteRow = (n) => ({ fsid: remoteFsid, uuid: uuid(20 + n), subvol_id: String(700 + n), path_token: token(`btrd_p1.00000${n}`), ro: true, received_uuid: sourceRows[n - 1].uuid, ino: "256", mount_id: "31" });
  const probe = (n) => native("ssh-query", JSON.stringify({ schema: 1, ok: true, data: { identity: remoteRow(n), manifest: { verified: true, manifest_sha256: "a".repeat(64) } } }));
  const base = [homeRow, namespaceRow, ...sourceRows];
  const out = await scenario(
    delivery(target, [sourceRows[2]]),
    fixture([
      ...listing(base), // source root of the fixture
      ...listing(base), remoteList(target, [remoteRow(1), remoteRow(2)]),
      ...listing(base), probe(1), manifest(), probe(2), manifest(),
      sentNative(`format="transaction" type='send-receive' status='success' source_url='/btrd/snapshots/p1/${leaf(sourceRows[2])}' target_url='ssh://127.0.0.1:2222/btrd/targets/r1/${leaf(sourceRows[2])}'\n`, [sourceRows[2]]),
      ...listing(base), remoteList(target, [remoteRow(1), remoteRow(2), remoteRow(3)]),
    ]),
  );
  assert.deepEqual(out, { verified: true, code: null, owned: [uuid(21), uuid(22), uuid(23)], sends: 1 });
});

test("a send the kernel refuses for a running balance fails with that reason and leaves nothing to recover", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1), receivedRow(2)];
  const send = (text) => reply("btrbk", { exit: 10, output_base64: Buffer.from(text).toString("base64") });
  for (const [text, code, unsent] of [
    ["ERROR: send ioctl failed with -11: Resource temporarily unavailable\n", "SEND_KERNEL_BUSY", true],
    ["ERROR: send ioctl failed with -5: Input/output error\n", "TRANSFER_FAILED", false],
    [`${transaction(sourceRows[2])}ERROR: send ioctl failed with -11: Resource temporarily unavailable\n`, "TRANSFER_FAILED", false],
  ]) {
    const out = await scenario(
      delivery(localTarget, [sourceRows[2]]).replace("return [", "return ['unsent'=>$result['unsent']??null,"),
      fixture([...localPrefix(before), ...listing(before), manifest(), manifest(), manifest(), manifest(), send(text)]),
    );
    assert.deepEqual([out.verified, out.code, out.unsent === true], [false, code, unsent], text);
  }
  // The send of a current kernel does not look at a balance; it answers EAGAIN while the data is deduplicated.
  for (const file of ["src/include/BTRDReplication.php", "src/frontend/BTRDWorkspace.js"])
    assert.match(readFileSync(file, "utf8"), /Btrfs refused to send while a balance or deduplication is in progress/, file);
});

// ---- a copy is accepted only with the record of its own send ----

test("a received copy without the helper's record of a successful send is refused", async () => {
  const base = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows];
  const before = [...base, receivedRow(1), receivedRow(2)];
  const after = [...before, receivedRow(3)];
  // A send killed on a command boundary: btrbk reports success, the copy is read only with its received UUID.
  // No record at all (old helper), no record of this run, and the record of another snapshot.
  // The journal keeps the records of this run's snapshots only: it is cut at 100 entries.
  const logged = await scenario(
    delivery(localTarget, [sourceRows[2]]).replace(/return \['verified'[^\n]*$/, `return array_values(array_filter(btrdStateRead($ctx,'jobs','j1')['stages'],static fn($s)=>$s['name']==='transfer-proof'))[0]['evidence']['sent'];`),
    fixture([...localPrefix(before), ...listing(before), manifest(), manifest(), manifest(), manifest(), sentNative(transaction(sourceRows[2]), [sourceRows[1], sourceRows[2]]), ...listing(after)]),
  );
  assert.deepEqual(logged, [`/btrd/snapshots/p1/${leaf(sourceRows[2])}`]);
  for (const answer of [native("btrbk", transaction(sourceRows[2])), sentNative(transaction(sourceRows[2]), []), sentNative(transaction(sourceRows[2]), [sourceRows[1]])]) {
    const out = await scenario(
      delivery(localTarget, [sourceRows[2]]),
      fixture([...localPrefix(before), ...listing(before), manifest(), manifest(), manifest(), manifest(), answer, ...listing(after)]),
    );
    assert.deepEqual(out, { verified: false, code: "TRANSFER_INCOMPLETE", owned: [uuid(21), uuid(22)], sends: 1 });
  }
});

// ---- 6: a web request does not wait for a worker without a limit ----

test("waiting for a dedicated worker from a web request is bounded", async () => {
  const out = await scenario(
    `$start=microtime(true);$polls=0;$stuck=btrdDispatchAwait(static function()use(&$polls){++$polls;return true;},1);$waited=microtime(true)-$start;
    $left=3;$finished=btrdDispatchAwait(static function()use(&$left){return --$left>0;},null);
    return ['stuck'=>$stuck,'waited'=>$waited,'polled'=>$polls>1,'finished'=>$finished];`,
  );
  assert.equal(out.stuck, false);
  assert.equal(out.finished, true);
  assert.equal(out.polled, true);
  assert.ok(out.waited >= 1 && out.waited < 5, `waited ${out.waited}`);
});

test("only a web request limits the wait for its worker", async () => {
  const source = readFileSync("src/include/BTRDHttp.php", "utf8");
  assert.match(source, /btrdDispatchWorker\(\$ctx,\$job\['id'\],BTRD_WEB_WORKER_WAIT\)/);
  assert.equal(await scenario("return BTRD_WEB_WORKER_WAIT;"), 15);
});

// ---- S13: the checklist of a copy that is refused before the other checks ----

const refused = (before, after, extra = []) =>
  scenario(
    delivery(localTarget, [sourceRows[2]]).replace("'sends'=>", "'checks'=>array_column($result['receive_checks']['checks']??[],'state'),'sends'=>"),
    // the two older copies are adopted first (one proof each), so that the transfer is incremental
    fixture([...localPrefix(before), ...listing(before), manifest(), manifest(), manifest(), manifest(), sentNative(transaction(sourceRows[2]), [sourceRows[2]]), ...listing(after), ...extra]),
  );
const receiverBase = [homeRow, namespaceRow, backupRow, privateRow, ...sourceRows, receivedRow(1), receivedRow(2)];

test("a copy under a receiver UUID that existed before the transfer fails the read-back check of the list", async () => {
  const old = row(23, "backup/other", { received_uuid: sourceRows[2].uuid });
  const out = await refused([...receiverBase, old], [...receiverBase, receivedRow(3)]);
  assert.equal(out.code, "RECEIVE_NOT_FRESH");
  assert.deepEqual(out.checks, ["passed", "passed", "passed", "passed", "failed", "not-run", "not-run"]);
});

test("a copy that cannot be found fails the identity check of the list", async () => {
  const out = await refused(receiverBase, receiverBase);
  assert.equal(out.code, "RECEIVE_UNVERIFIED");
  assert.deepEqual(out.checks, ["failed", "not-run", "not-run", "not-run", "not-run", "not-run", "not-run"]);
});

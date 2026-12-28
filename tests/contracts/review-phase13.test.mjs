// Findings of the review of phase 12: journals, kept receivers, damaged records.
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

const remoteRef = (n, remote = remoteFsid) => ({ fsid: remote, uuid: uuid(100 + n), subvol_id: String(500 + n), path_token: token(`btrd_p1.${n}`), mount_identity: mount });
const definitionWith = (targets) => ({ schema: 1, name: "Replica", kind: "replication", source: refOf(homeRow), scope: { objects: [refOf(homeRow)], targets: targets.map((t) => t.ref), exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: {}, targets, cleanup: true, enabled: false });
const finishedJob = { schema: 1, type: "replication", state: "completed", definition_id: "p1", definition_revision: 1, scope: { objects: [refOf(homeRow)], targets: [], exclusions: [] }, payload: [], created: 1, updated: 1, stages: [], retained: [] };
// ---- 4: why an original is held ----

const jobId = "j" + "a".repeat(40);
const localRef = (n, path) => ({ fsid, uuid: uuid(n), subvol_id: String(300 + n), path_token: token(path), mount_identity: mountIdentity });
const originalPath = `data/.btrd-restore-${jobId}/original`;
const nativeIdentity = (ref) => ({ fsid: ref.fsid, uuid: ref.uuid, subvol_id: ref.subvol_id, ino: "256", path_token: token("/mnt/pool/" + Buffer.from(ref.path_token, "base64url").toString()), ro: true });
const restoreJob = (state, retained = []) => ({ schema: 1, type: "restore", state, definition_revision: 0, definition_id: null, scope: { objects: [localRef(1, "snapshots/data-1")], targets: [localRef(2, "data")], exclusions: [] }, payload: [], request_id: "r", request_hash: "h", authorization: { kind: "review", action: "restore" }, owner: "session:x", created: 1, updated: 1, stages: [], retained });
const writeJournal = (lines, id = jobId) => `btrdStateDirectory($ctx,'native_journals');$path=$ctx['paths']['state'].'/native_journals/${id}.jsonl';file_put_contents($path,${load(lines)});chmod($path,0600);`;
const journalLine = (kind, ref) => JSON.stringify({ job_id: jobId, recovery: { [kind]: nativeIdentity(ref) } }) + "\n";

const created = localRef(4, "data/.btrd-create-x/object");
const damaged = journalLine("created_snapshot", created) + `{"job_id":"${jobId}","event":"original-retained","recovery":{"original_snapshot":{"uuid":"${uuid(3)}","fsid":"${fsid}","sub`;
const stored = row(4, "data/.btrd-create-x/object", { ro: false });
const attempt = (expression) => `try{${expression};$code='ACCEPTED';$message='';}catch(BTRDException$e){$code=$e->errorCode;$message=$e->getMessage();}`;

// ---- 3: a journal too large to read ----

test("a journal too large to read promises nothing and is not set aside", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("recovery_required"))});${writeJournal("x\n")}file_put_contents($path,str_repeat(str_repeat('y',1023)."\n",4097));
    ${attempt(`$r=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx)`)}
    return ['code'=>$code,'message'=>$message,'kept'=>array_map('basename',glob($ctx['paths']['state'].'/native_journals/*')),'retained'=>btrdStateRead($ctx,'jobs','${jobId}')['retained'],'guard'=>btrdDeleteGuard($ctx,${load(localRef(6, "other-data"))},['mode'=>'manual','explicit_foreign'=>true])['code']];`,
    fixture([]),
  );
  assert.equal(out.code, "JOURNAL_TOO_LARGE");
  assert.match(out.message, /larger than 4 MiB/);
  assert.match(out.message, /native_journals\/j/);
  assert.doesNotMatch(out.message, /stay held/);
  assert.deepEqual(out.kept, [`${jobId}.jsonl`]);
  assert.deepEqual(out.retained, []);
  assert.equal(out.guard, "NATIVE_JOURNAL_DAMAGED");
});

// ---- 4: what the review listed is what is set aside ----

test("an object that appears after the review of a damaged journal refuses the confirmation", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob("completed"))});${writeJournal(damaged)}
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);
    ${attempt(`btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx)`)}
    return ['identified'=>$review['summary']['identified'],'unchecked'=>$review['summary']['unchecked'],'code'=>$code,'kept'=>count(glob($ctx['paths']['state'].'/native_journals/*.jsonl'))];`,
    fixture([...listing([homeRow]), ...listing([homeRow, row(9, `data/.btrd-create-${jobId}/object`, { ro: false })])]),
  );
  // The one object a readable line names was listed; the second appeared only after the review.
  assert.deepEqual({ ...out, identified: out.identified.map((item) => item.path) }, { identified: ["data/.btrd-create-x/object"], unchecked: [], code: "REVIEW_SCOPE_CHANGED", kept: 1 });
});

test("a pool that is not mounted is named instead of being searched in silence", async () => {
  const far = { fsid: otherFsid, uuid: uuid(8), subvol_id: "300", path_token: token("data"), mount_identity: { boot_id: boot, mount_id: "32", root_token: token("/mnt/backup"), device: "0:32" } };
  const job = { ...restoreJob("completed"), scope: { objects: [localRef(1, "snapshots/data-1")], targets: [far], exclusions: [] } };
  const out = await scenario(
    `btrdStateCas($ctx,'jobs','${jobId}',0,${load(job)});${writeJournal("{broken\n")}
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);
    btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);
    $stages=btrdStateRead($ctx,'jobs','${jobId}')['stages'];
    return ['unchecked'=>$review['summary']['unchecked'],'recorded'=>end($stages)['evidence']['unchecked']??null];`,
    fixture([...listing([homeRow]), ...listing([homeRow])]),
  );
  assert.deepEqual(out, { unchecked: ["/mnt/backup"], recorded: ["/mnt/backup"] });
});

// ---- 2: receivers that cannot be offered stay as they are ----

const absent = { id: "local_absent", type: "local", ref: { fsid: otherFsid, subvol_id: "5", kind: "filesystem", mount_identity: { boot_id: boot, mount_id: "32", root_token: token("/mnt/backup"), device: "0:32" } }, retention: { hourly: 0, daily: 30, weekly: 0, monthly: 0, yearly: 0, minimum_hours: 0, frequent_minutes: 0 } };
const remote = receiver();
const form = (extra) => ({ id: "p1", revision: 1, kind: "replication", name: "Replica", source_uuid: homeRow.uuid, frequency: "daily", daily: "7", timezone: "UTC", target_fsids: [], credential_ids: [], ...extra });
const seeded = `btrdStateCas($ctx,'credentials','c1',0,['schema'=>1]+${load({ ...credential, fingerprint })});
  $d=${load({ ...definitionWith([absent, remote]), retention: { daily: 7 } })};
  foreach($d['scope']['targets']as$i=>$r)if($r['fsid']!=='${otherFsid}')unset($d['scope']['targets'][$i]);$d['scope']['targets']=array_values($d['scope']['targets']);
  btrdStateCas($ctx,'definitions','p1',0,$d);`;

test("kept receivers are saved verbatim even when they cannot be reached or listed", async () => {
  const out = await scenario(
    `${seeded}$saved=btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,${load(form({ name: "Renamed", keep_target_ids: ["local_absent", "r1"] }))}));
    return ['targets'=>$saved['targets'],'scope'=>array_column($saved['scope']['targets'],'fsid'),'queries'=>count(array_filter(${operations},static fn($c)=>str_starts_with($c['operation'],'ssh')))];`,
    fixture([...listing([homeRow]), ...listing([homeRow])]),
  );
  assert.deepEqual(out.targets.map((t) => t.id), ["local_absent", "r1"]);
  assert.equal(out.targets[0].retention.daily, 30);
  assert.equal(out.targets[1].ref.fsid, remoteFsid);
  assert.ok(out.scope.includes(otherFsid));
  assert.equal(out.queries, 0);
});

test("only a receiver the definition already has can be kept", async () => {
  const out = await scenario(
    `${seeded}${attempt(`btrdDefinitionFromForm($ctx,${load(form({ keep_target_ids: ["someone_else"] }))})`)}return $code;`,
    fixture([...listing([homeRow]), ...listing([homeRow])]),
  );
  assert.equal(out, "IDENTITY_CHANGED");
});

// ---- 7: a damaged retention journal shows on its run and definition ----

test("a damaged retention journal marks the run and the definition it belongs to", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'definitions','p1',0,${load(definitionWith([]))});
    btrdStateCas($ctx,'jobs','jrun',0,${load({ ...finishedJob, state: "failed" })});
    btrdStateDirectory($ctx,'retention_journal');$bad=$ctx['paths']['state'].'/retention_journal/jrun-0.json';file_put_contents($bad,'{');chmod($bad,0600);
    btrdRetentionJournalRead($ctx);btrdRetentionJournalRead($ctx);
    $job=btrdStateRead($ctx,'jobs','jrun');$before=btrdScheduledDefinitions($ctx)[0]['retention_journal_damaged']??null;
    btrdStateCas($ctx,'jobs','jlater',0,${load({ ...finishedJob, created: 5, updated: 5 })});
    return ['codes'=>array_map(static fn($s)=>[$s['name'],$s['evidence']['code']],$job['stages']),'before'=>$before,'after'=>btrdScheduledDefinitions($ctx)[0]['retention_journal_damaged']??null];`,
    fixture([]),
  );
  assert.deepEqual(out, { codes: [["retention-unverified", "JOURNAL_DAMAGED"]], before: "jrun", after: null });
});

// ---- 5: what a damaged journal cannot name is looked for on disk ----

test("the private folders of a job with a damaged journal are searched by name, and an incomplete listing is named", async () => {
  const staged = { ...restoreJob("completed"), stages: [{ name: "creation-staged", time: 1, evidence: { stage_id: "st1" } }] };
  const found = [
    row(11, `data/.btrd-restore-${jobId}/original`, { ro: false }),
    row(12, "data/.btrd-create-st1/object", { ro: false }),
    row(13, "data/.btrd-create-other/object", { ro: false }),
  ];
  const script = `btrdStateCas($ctx,'jobs','${jobId}',0,${load(staged)});${writeJournal("{broken\n")}
    $review=btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx);
    btrdHttpMutation('journal_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);
    return ['identified'=>$review['summary']['identified'],'unchecked'=>$review['summary']['unchecked'],'held'=>array_column(array_column(btrdStateRead($ctx,'jobs','${jobId}')['retained'],'ref'),'uuid')];`;
  const out = await scenario(script, fixture([...listing(found), ...listing(found)]));
  assert.deepEqual(out.identified.map((item) => [item.path, item.kind]).sort(), [[`data/.btrd-create-st1/object`, "created"], [`data/.btrd-restore-${jobId}/original`, "original"]]);
  assert.deepEqual(out.held.sort(), [uuid(11), uuid(12)]);
  assert.deepEqual(out.unchecked, []);
  const cut = () => [reply("identity", { identity: rootIdentity }), reply("list", { identity: rootIdentity, complete: false, subvolumes: found })];
  const partial = await scenario(script, fixture([...cut(), ...cut()]));
  assert.deepEqual(partial.unchecked, ["/mnt/pool"]);
});

test("the journal of a job that still waits or runs is not set aside", async () => {
  for (const state of ["queued", "running"]) {
    const out = await scenario(
      `btrdStateCas($ctx,'jobs','${jobId}',0,${load(restoreJob(state))});${writeJournal(damaged)}
      ${attempt(`btrdHttpMutation('journal_review',['job_id'=>'${jobId}'],$ctx)`)}
      return ['code'=>$code,'kept'=>count(glob($ctx['paths']['state'].'/native_journals/*.jsonl'))];`,
      fixture([...listing([homeRow])]),
    );
    assert.deepEqual(out, { code: "JOB_STATE", kept: 1 }, state);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scenario as raw } from "../php-runtime.mjs";
// The gated actions reviewed and run here need Destructive Mode.
const scenario = (script, fixture) => raw(`btrdStateWrite($ctx,'preferences','safety',['schema'=>1,'destructive_mode'=>true]);${script}`, fixture);

const helper = createHash("sha256").update("verified").digest("hex");
const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const rootUuid = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const uuid = (n) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, "0")}`;
const token = (text) => Buffer.from(text).toString("base64url");
const auth = { authenticated: true, method: "POST", csrf_valid: true, session_id: "phase5" };
const rootIdentity = { fsid, uuid: rootUuid, subvol_id: "5", ro: false, mount_id: "31", path_token: "", ino: "256" };
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const rows = (count) =>
  Array.from({ length: count }, (_, n) => ({
    uuid: uuid(n + 1),
    subvol_id: String(256 + n),
    path_token: token(`snapshots/data-2026-12-21-${String(n).padStart(5, "0")}`),
    ro: true,
    parent_uuid: null,
    received_uuid: null,
    generation: "10",
    mount_id: "31",
    ino: "256",
  }));
const listing = (subvolumes) => [
  reply("identity", { identity: rootIdentity }),
  reply("list", { identity: rootIdentity, complete: true, subvolumes, default_subvol_id: "5" }),
];
const fixture = (responses) => ({
  settings: { native_helper: "/helper", helper_sha256: helper, auth },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
  },
  process_results: responses,
});
// Counts native state proofs: in production every one of them is a helper process.
const counting = `$probes=0;$probe=$ctx['state_probe'];$ctx['state_probe']=static function()use(&$probes,$probe){++$probes;return $probe();};`;
const own = (count, protectedIndex = -1) =>
  `$inventory=btrdInventory($ctx);foreach($inventory['filesystems'][0]['subvolumes']as$i=>$row)if($i<${count})btrdStateCas($ctx,'ownership',btrdObjectKey($row['ref']),0,['schema'=>1,'ref'=>$row['ref'],'managed'=>true,'protected'=>$i===${protectedIndex},'kind'=>'snapshot']);`;
const fsRef = `$rootRef=$inventory['filesystems'][0]['root_ref'];`;

test("2000 snapshots cost a fixed number of native processes and state proofs", async () => {
  const subvolumes = rows(2000);
  const out = await scenario(
    `${own(2000, 7)}${counting}$GLOBALS['btrd_test_calls']=[];$start=microtime(true);$result=btrdInventory($ctx);$ms=(microtime(true)-$start)*1000;$list=$result['filesystems'][0]['subvolumes'];return ['ms'=>$ms,'processes'=>count($GLOBALS['btrd_test_calls']),'probes'=>$probes,'count'=>count($list),'protected'=>count(array_filter($list,static fn($r)=>$r['protected']===true)),'known'=>count(array_filter($list,static fn($r)=>$r['protection_known']))];`,
    fixture([...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.equal(out.count, 2000);
  assert.equal(out.known, 2000);
  assert.equal(out.protected, 1);
  assert.equal(out.processes, 2, "one identity and one list per filesystem");
  assert.ok(out.probes <= 2, `state proofs must not grow with the inventory: ${out.probes}`);
  console.log(`# inventory 2000 snapshots + 2000 ledger records (php-wasm): ${Math.round(out.ms)} ms, processes ${out.processes}, state proofs ${out.probes}`);
});

test("unreadable protection state is unknown, never unprotected", async () => {
  const subvolumes = rows(2);
  const corrupt = await scenario(
    `${own(2)}file_put_contents('/state/ownership/'.btrdObjectKey($inventory['filesystems'][0]['subvolumes'][0]['ref']).'.json','{broken');$result=btrdInventory($ctx);$list=$result['filesystems'][0]['subvolumes'];return ['first'=>[$list[0]['protection_known'],$list[0]['protected'],$list[0]['managed']],'second'=>$list[1]['protection_known'],'codes'=>array_column($result['issues'],'code')];`,
    fixture([...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.deepEqual(corrupt, { first: [false, null, null], second: true, codes: ["STATE_CORRUPT"] });
  const lost = await scenario(
    `${own(2)}$ctx['state_probe']=static fn()=>['fsid'=>'other','mount_id'=>'9','device'=>'0:9'];$result=btrdInventory($ctx);return ['mutable'=>$result['mutable'],'protected'=>array_column($result['filesystems'][0]['subvolumes'],'protected'),'codes'=>array_column($result['issues'],'code')];`,
    fixture([...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.deepEqual(lost, { mutable: false, protected: [null, null], codes: ["STATE_UNAVAILABLE"] });
});

test("batch delete review refuses the whole selection when one member is blocked", async () => {
  const subvolumes = rows(3);
  const out = await scenario(
    `${own(3, 1)}${fsRef}$uuids=array_column($inventory['filesystems'][0]['subvolumes'],'uuid');try{btrdHttpMutation('review',['action'=>'delete-snapshots','ref'=>$rootRef,'snapshot_uuids'=>$uuids],$ctx);return 'ACCEPTED';}catch(BTRDException $e){return [$e->errorCode,$e->getMessage(),count(btrdStateList($ctx,'reviews'))];}`,
    fixture([...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.equal(out[0], "PROTECTED");
  assert.match(out[1], /^Nothing was deleted\. 1 of 3 selected snapshots cannot be deleted: snapshots\/data-2026-12-21-00001 \(protected\)$/);
  assert.equal(out[2], 0, "no review token for a blocked selection");
});

test("a guard that changed after review stops the job before the first removal", async () => {
  const subvolumes = rows(3);
  const out = await scenario(
    `${own(3)}${fsRef}$list=$inventory['filesystems'][0]['subvolumes'];$intent=btrdApiIntent($ctx,['action'=>'delete-snapshots','ref'=>$rootRef,'snapshot_uuids'=>array_column($list,'uuid')]);$job=['schema'=>1,'type'=>'delete-snapshots','state'=>'running','definition_revision'=>0,'scope'=>$intent['scope'],'payload'=>$intent['request'],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'delete-snapshots'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$last=$list[2]['ref'];$key=btrdObjectKey($last);$row=btrdStateRead($ctx,'ownership',$key);$row['protected']=true;btrdStateCas($ctx,'ownership',$key,$row['revision'],$row);$ctx['active_job']='j1';$GLOBALS['btrd_test_calls']=[];$result=btrdDeleteSnapshots($ctx,btrdStateRead($ctx,'jobs','j1'));return ['code'=>$result['code'],'ok'=>$result['ok'],'effect'=>$result['effect'],'processes'=>count($GLOBALS['btrd_test_calls'])];`,
    fixture([...listing(subvolumes), ...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.deepEqual(out, { code: "PROTECTED", ok: false, effect: false, processes: 2 });
});

test("1000 snapshots fit the request, review, job and worker limits", async () => {
  const subvolumes = rows(1000);
  const deletes = subvolumes.map((row) => reply("delete", { deleted_uuid: row.uuid }));
  const out = await scenario(
    `${own(1000)}${fsRef}$uuids=array_column($inventory['filesystems'][0]['subvolumes'],'uuid');$request=['action'=>'delete-snapshots','ref'=>$rootRef,'snapshot_uuids'=>$uuids,'explicit_foreign'=>false];$review=btrdHttpMutation('review',$request,$ctx);$execute=['token'=>$review['token'],'action'=>'delete-snapshots','payload'=>$request];$bytes=strlen(json_encode($execute));$job=btrdHttpMutation('execute',$execute,$ctx)['job'];$running=btrdStateRead($ctx,'jobs',$job['id']);$running['state']='running';btrdStateCas($ctx,'jobs',$job['id'],$running['revision'],$running);$ctx['active_job']=$job['id'];${counting}$result=btrdDeleteSnapshots($ctx,btrdStateRead($ctx,'jobs',$job['id']));$done=btrdStateRead($ctx,'jobs',$job['id']);return ['bytes'=>$bytes,'objects'=>count($done['scope']['objects']),'count'=>$result['evidence']['count'],'progress'=>$done['progress'],'stages'=>count($done['stages']),'record'=>filesize('/state/jobs/'.$job['id'].'.json'),'probes'=>$probes];`,
    fixture([
      ...listing(subvolumes), // ledger seeding
      ...listing(subvolumes), // review intent
      ...listing(subvolumes), // execute intent
      ...listing(subvolumes), // worker preflight
      ...deletes,
      ...listing([]), // readback
    ]),
  );
  assert.ok(out.bytes <= 65536, `execute request ${out.bytes} bytes`);
  assert.equal(out.objects, 1000);
  assert.equal(out.count, 1000);
  assert.equal(out.progress, 99);
  assert.equal(out.stages, 51, "the newest deletion stages and the intent");
  assert.ok(out.record < 4194304, `job record ${out.record} bytes`);
  console.log(`# batch 1000: execute request ${out.bytes} B, job record ${out.record} B, worker state proofs ${out.probes}`);
});

test("removing a definition releases its replication parents", async () => {
  const source = { fsid, uuid: uuid(1), subvol_id: "256", path_token: token("data"), mount_identity: { boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd", mount_id: "31" } };
  const out = await scenario(
    `$source=json_decode('${JSON.stringify(source)}',true);$d=btrdDefinitionValidate(['name'=>'Send','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'timing'=>['timezone'=>'UTC','frequency'=>'daily','hour'=>3,'minute'=>0],'retention'=>['daily'=>7],'targets'=>[],'cleanup'=>false,'kind'=>'replication']);$d=btrdStateCas($ctx,'definitions',$d['id'],0,array_diff_key($d,['id'=>1,'revision'=>1]));btrdReplicationReference($ctx,$d,'local',$source,null,true);$before=btrdReferences($ctx,$source)['blocked'];$review=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete']);btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete','token'=>$review['token']]);return ['before'=>$before,'after'=>btrdReferences($ctx,$source)['blocked']];`,
    fixture([]),
  );
  assert.deepEqual(out, { before: true, after: false });
});

test("job filters apply to every page on the server", async () => {
  const out = await scenario(
    `$ref=['fsid'=>'${fsid}','uuid'=>'${uuid(1)}','subvol_id'=>'256','path_token'=>'${token("data")}','mount_identity'=>'m'];for($i=0;$i<60;$i++)btrdStateCas($ctx,'jobs','job'.$i,0,['schema'=>1,'type'=>$i===0?'delete':'snapshot','state'=>'completed','definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'updated'=>$i,'stages'=>[],'retained'=>[]]);$page=btrdHistory($ctx,['offset'=>0,'limit'=>50,'type'=>'delete']);return ['total'=>$page['total'],'ids'=>array_column($page['jobs'],'id')];`,
  );
  assert.deepEqual(out, { total: 1, ids: ["job0"] });
});

test("Delete finished jobs removes records only, keeping running and recovery evidence", async () => {
  const out = await scenario(
    `$ref=['fsid'=>'${fsid}','uuid'=>'${uuid(1)}','subvol_id'=>'256','path_token'=>'${token("data")}','mount_identity'=>'m'];$job=static fn($state,$extra=[])=>$extra+['schema'=>1,'type'=>'snapshot','state'=>$state,'definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'updated'=>1,'stages'=>[],'retained'=>[]];
    foreach(['done'=>$job('completed'),'failed'=>$job('failed'),'retained'=>$job('completed',['retained'=>[['reason'=>'retained-original','ref'=>$ref]]]),'queued'=>$job('queued'),'recovery'=>$job('recovery_required'),'scrub'=>$job('completed',['type'=>'scrub-start']),'other'=>$job('completed',['type'=>'delete'])]as$id=>$row)btrdStateCas($ctx,'jobs',$id,0,$row);btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'scrub']);
    $left=static fn()=>array_column(btrdStateList($ctx,'jobs'),'id');
    $filtered=btrdHttpMutation('jobs_delete_finished',['group'=>'all','type'=>'delete','everything'=>false],$ctx);$afterFiltered=$left();$plain=btrdHttpMutation('jobs_delete_finished',['group'=>'all','type'=>'all','everything'=>false],$ctx);$afterPlain=$left();$all=btrdHttpMutation('jobs_delete_finished',['type'=>'delete','everything'=>true],$ctx);$groups=btrdHistory($ctx,['group'=>'needs_attention']);return ['filtered'=>$filtered['deleted'],'afterFiltered'=>$afterFiltered,'plain'=>$plain,'afterPlain'=>$afterPlain,'all'=>$all['deleted'],'final'=>$left(),'attention'=>array_column($groups['active'],'id')];`,
    fixture([]),
  );
  assert.equal(out.filtered, 1, "the job type filter limits the deletion");
  assert.deepEqual(out.afterFiltered.sort(), ["done", "failed", "queued", "recovery", "retained", "scrub"]);
  assert.equal(out.plain.deleted, 2);
  assert.match(out.plain.message, /Kept 2 that hold recovery data or retained originals; use Review recovery or Release retained\./);
  assert.deepEqual(out.afterPlain.sort(), ["queued", "recovery", "retained", "scrub"]);
  assert.equal(out.all, 0, "Everything does not touch recovery or retained records");
  assert.deepEqual(out.final.sort(), ["queued", "recovery", "retained", "scrub"]);
  assert.deepEqual(out.attention, ["recovery"]);
});

test("restore of 1000 selected paths fits the request, job and helper limits", async () => {
  // ZFS Director sends the selected paths directly, up to 1000; 1000 such tokens exceed 64 KiB.
  const snapshot = { ...rows(1)[0], path_token: token("snapshots/data") };
  const target = { ...rows(2)[1], path_token: token("data"), ro: false };
  const paths = Array.from({ length: 1000 }, (_, n) => token(`documents/archive/2026/${"report-".repeat(6)}${String(n).padStart(4, "0")}.txt`));
  const planned = reply("file-plan", { plan_hash: "a".repeat(64), mode: "new-only", conflicts: [], bytes: 1000, files: 1000 });
  const listed = listing([snapshot, target]);
  const out = await scenario(
    `${fsRef.replace("$rootRef", "$inventory=btrdInventory($ctx);$rootRef")}$list=$inventory['filesystems'][0]['subvolumes'];$paths=json_decode('${JSON.stringify(paths)}',true);$request=['action'=>'restore','ref'=>$list[0]['ref'],'selection'=>['ref'=>$list[0]['ref'],'path_tokens'=>$paths],'destination'=>$list[1]['ref'],'mode'=>'new-only','name'=>'restored'];btrdRequestLimit('review',$request,$bytes=strlen(json_encode($request)));$review=btrdHttpMutation('review',$request,$ctx);$execute=['token'=>$review['token'],'action'=>'restore','payload'=>$request];btrdRequestLimit('execute',$execute,strlen(json_encode($execute)));$job=btrdHttpMutation('execute',$execute,$ctx)['job'];return ['bytes'=>$bytes,'state'=>$job['state'],'paths'=>count($job['payload']['selection']['path_tokens'])];`,
    fixture([
      ...listed, // test inventory
      ...listed, ...listed, ...listed, planned, // review: intent, source, destination, plan
      ...listed, ...listed, ...listed, planned, // execute
    ]),
  );
  assert.ok(out.bytes > 65536, `request ${out.bytes} bytes`);
  assert.deepEqual({ state: out.state, paths: out.paths }, { state: "queued", paths: 1000 });
});

test("the larger request limit applies only to file selections", async () => {
  const out = await scenario(
    `$codes=[];foreach([['review',['action'=>'rename'],70000],['jobs',['action'=>'restore'],70000],['execute',['action'=>'rename','payload'=>['action'=>'restore']],70000],['review',['action'=>'restore'],262145],['execute',['action'=>'archive'],262144],['inventory',[],65536]]as[$action,$payload,$bytes]){try{btrdRequestLimit($action,$payload,$bytes);$codes[]='OK';}catch(BTRDException$e){$codes[]=$e->errorCode;}}return $codes;`,
  );
  assert.deepEqual(out, ["INVALID_INPUT", "INVALID_INPUT", "INVALID_INPUT", "INVALID_INPUT", "OK", "OK"]);
});

// ---- phase 7: findings of the review of phase 5 ----

const mountIdentity = { boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd", mount_id: "31", root_token: token("/mnt/pool"), device: "0:31" };
const homeRow = { ...rows(1)[0], uuid: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", subvol_id: "200000", path_token: token("home"), ro: false };
const namespaceRow = { ...homeRow, uuid: "ffffffff-ffff-4fff-8fff-ffffffffffff", subvol_id: "200001", path_token: token(".btrfs-director/snapshots/p1") };
const policyRows = (count) =>
  Array.from({ length: count }, (_, n) => ({ ...rows(1)[0], uuid: uuid(n + 1), subvol_id: String(1000 + n), path_token: token(`.btrfs-director/snapshots/p1/btrd_p1.${String(n).padStart(6, "0")}`) }));
const objectRefOf = (row) => ({ fsid, uuid: row.uuid, subvol_id: row.subvol_id, path_token: row.path_token, mount_identity: mountIdentity });
const leaf = (row) => Buffer.from(row.path_token, "base64url").toString().split("/").at(-1);
const btrbkSource = readFileSync("src/vendor/btrbk/btrbk", "utf8");
const bootFiles = (responses) => {
  const f = fixture(responses);
  f.files["/app/src/vendor/btrbk/btrbk"] = btrbkSource;
  f.files["/proc/sys/kernel/random/boot_id"] = `${mountIdentity.boot_id}\n`;
  return f;
};
function retentionFixture(count, extra = []) {
  const snapshots = policyRows(count);
  const listed = () => listing([homeRow, namespaceRow, ...snapshots]);
  // Every snapshot but the newest is a native deletion candidate.
  const raw = snapshots.slice(0, -1).map((row) => `format="transaction" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/p1/${leaf(row)}'\n`).join("");
  const btrbk = () => reply("btrbk", { exit: 0, output_base64: Buffer.from(raw).toString("base64") });
  // The preview also asks what keeps each snapshot.
  const kept = snapshots.map((row, n) => `snapshot  ${n < count - 1 ? "delete" : "-     "}  /btrd/snapshots/p1/${leaf(row)}  ${n < count - 1 ? "-" : "preserve daily: first of day, 0 days ago"}`).join("\n");
  const schedule = () => reply("btrbk", { exit: 0, output_base64: Buffer.from(kept).toString("base64") });
  const plan = () => [...listed(), reply("identity", { identity: { ...namespaceRow, fsid, path_token: "" } }), btrbk(), schedule()];
  // A worker opens the private namespace for writing instead of only verifying it.
  const workerPlan = () => [...listed(), reply("mkdir-private", { alias: "snapshots/p1", identity: { ...namespaceRow, fsid, path_token: token("/mnt/pool/.btrfs-director/snapshots/p1") } }), btrbk()];
  const definition = { schema: 1, name: "Policy", kind: "policy", source: objectRefOf(homeRow), scope: { objects: [objectRefOf(homeRow)], targets: [], exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: { daily: 1 }, targets: [], cleanup: true, enabled: false };
  const values = Buffer.from(JSON.stringify({ definition, refs: snapshots.map(objectRefOf) })).toString("base64");
  const seed = `$values=json_decode(base64_decode('${values}'),true);$saved=btrdStateCas($ctx,'definitions','p1',0,$values['definition']);foreach($values['refs']as$i=>$r)btrdStateCas($ctx,'ownership',btrdObjectKey($r),0,['schema'=>1,'ref'=>$r,'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','created'=>100+$i]);`;
  return { snapshots, listed, plan, workerPlan, seed, fixture: (...parts) => bootFiles([...parts.flat(), ...extra]) };
}

test("retention preview of 2000 snapshots reads the ledger and the reference graph once", async () => {
  const r = retentionFixture(2000);
  const out = await scenario(
    `${r.seed}${counting}$GLOBALS['btrd_test_calls']=[];$start=microtime(true);$plan=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>$saved['revision']],$ctx);return ['ms'=>(microtime(true)-$start)*1000,'probes'=>$probes,'processes'=>count($GLOBALS['btrd_test_calls']),'delete'=>count($plan['delete']),'keep'=>count($plan['keep'])];`,
    r.fixture(r.plan()),
  );
  assert.deepEqual({ delete: out.delete, keep: out.keep, processes: out.processes }, { delete: 1999, keep: 1, processes: 5 });
  assert.ok(out.probes <= 30, `state proofs must not grow with the snapshots: ${out.probes}`);
  console.log(`# retention preview 2000 snapshots (php-wasm): ${Math.round(out.ms)} ms, processes ${out.processes}, state proofs ${out.probes}`);
});

test("retention apply checks the selection once and reads the inventory back once", async () => {
  const count = 60;
  const r = retentionFixture(count);
  const after = listing([homeRow, namespaceRow, r.snapshots.at(-1)]);
  const deletes = r.snapshots.slice(0, -1).map((row) => reply("delete", { deleted_uuid: row.uuid }));
  const out = await scenario(
    `${r.seed}$job=['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';$plan=btrdRetentionPlan($ctx,$saved);${counting}$GLOBALS['btrd_test_calls']=[];$result=btrdRetentionApply($ctx,btrdStateRead($ctx,'jobs','j1'),$plan);return ['deleted'=>count($result['evidence']['deleted']),'skipped'=>$result['evidence']['skipped'],'operations'=>array_map(static fn($c)=>json_decode($c[1],true)['operation'],$GLOBALS['btrd_test_calls']),'probes'=>$probes];`,
    r.fixture(r.workerPlan(), r.workerPlan(), r.listed(), deletes, after),
  );
  assert.equal(out.deleted, count - 1);
  assert.deepEqual(out.skipped, []);
  assert.deepEqual(out.operations, ["identity", "list", "mkdir-private", "btrbk", "identity", "list", ...Array(count - 1).fill("delete"), "identity", "list"]);
  assert.ok(out.probes <= 100 + 30 * count, `state proofs per deletion must stay constant: ${out.probes}`);
  console.log(`# retention apply ${count - 1} deletions (php-wasm): state proofs ${out.probes}`);
});

const finished = (type, state, extra = {}) => `['schema'=>1,'type'=>'${type}','state'=>'${state}','definition_revision'=>0,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>[],'updated'=>1,'stages'=>[],'retained'=>[]${extra.retained ? `,'retained'=>[['ref'=>$ref,'reason'=>'${extra.retained}']]` : ""}]`;
const someRef = `$ref=['fsid'=>'${fsid}','uuid'=>'${uuid(1)}','subvol_id'=>'256','path_token'=>'${token("data")}','mount_identity'=>'m'];`;

test("Delete finished jobs never removes recovery records or the records protecting a retained original", async () => {
  const out = await scenario(
    `${someRef}btrdStateCas($ctx,'jobs','done',0,${finished("delete", "completed")});btrdStateCas($ctx,'jobs','restore',0,${finished("restore", "completed", { retained: "retained-original" })});btrdStateCas($ctx,'jobs','broken',0,${finished("restore", "recovery_required")});$result=btrdHistoryDeleteFinished($ctx,['everything'=>true]);return ['deleted'=>$result['deleted'],'message'=>$result['message'],'left'=>array_column(btrdStateList($ctx,'jobs'),'id'),'blocked'=>btrdReferences($ctx,$ref)['blocked']];`,
    fixture([]),
  );
  assert.equal(out.deleted, 1);
  assert.deepEqual(out.left.sort(), ["broken", "restore"]);
  assert.equal(out.blocked, true);
  assert.match(out.message, /Kept 2 that hold recovery data or retained originals/);
});

test("running jobs are counted whatever the job filter shows", async () => {
  const out = await scenario(
    `${someRef}btrdStateCas($ctx,'jobs','done',0,${finished("delete", "completed")});btrdStateCas($ctx,'jobs','busy',0,${finished("restore", "running")});$page=btrdHistory($ctx,['group'=>'completed']);return ['running'=>$page['running'],'active'=>count($page['active'])];`,
    fixture([]),
  );
  assert.deepEqual(out, { running: 1, active: 0 });
});

test("repeating a batch delete execute after a lost reply returns the original job", async () => {
  const subvolumes = rows(3);
  const out = await scenario(
    `${own(3)}${fsRef}$request=['action'=>'delete-snapshots','ref'=>$rootRef,'snapshot_uuids'=>array_column($inventory['filesystems'][0]['subvolumes'],'uuid'),'explicit_foreign'=>false];$review=btrdHttpMutation('review',$request,$ctx);$execute=['token'=>$review['token'],'action'=>'delete-snapshots','payload'=>$request];$first=btrdHttpMutation('execute',$execute,$ctx)['job'];$second=btrdHttpMutation('execute',$execute,$ctx)['job'];$changed=$execute;$changed['payload']['snapshot_uuids']=array_slice($request['snapshot_uuids'],0,2);try{btrdHttpMutation('execute',$changed,$ctx);$code='ACCEPTED';}catch(BTRDException$e){$code=$e->errorCode;}return ['same'=>$first['id']===$second['id'],'jobs'=>count(btrdStateList($ctx,'jobs')),'changed'=>$code];`,
    fixture([...listing(subvolumes), ...listing(subvolumes), ...listing(subvolumes), ...listing(subvolumes)]),
  );
  assert.deepEqual(out, { same: true, jobs: 1, changed: "OBJECT_REFERENCED" });
});

test("batch delete refuses a snapshot of another filesystem", async () => {
  const other = "11111111-1111-4111-8111-111111111111";
  const otherIdentity = { ...rootIdentity, fsid: other, uuid: "22222222-2222-4222-8222-222222222222", mount_id: "32" };
  const foreignRow = { ...rows(2)[1], mount_id: "32" };
  const f = bootFiles([...listing(rows(1)), reply("identity", { identity: otherIdentity }), reply("list", { identity: otherIdentity, complete: true, subvolumes: [foreignRow] })]);
  f.files["/proc/self/mountinfo"] += "32 1 0:32 / /mnt/other rw - btrfs /dev/vdc rw\n";
  const out = await scenario(
    `$mounts=btrdInventory($ctx);$rootRef=$mounts['filesystems'][0]['root_ref'];$uuid=$mounts['filesystems'][1]['subvolumes'][0]['uuid'];
     // The page chose from a stored check; the hint about the other filesystem comes from it.
     foreach(btrdCheckGroups()as$index=>$group)btrdWritePrivateText(btrdCheckPath($ctx,$group['path']),btrdCanonical(['schema'=>1,'boot_id'=>trim(file_get_contents('/proc/sys/kernel/random/boot_id')),'mountpoint'=>$group['path'],'device'=>$group['device'],'mount_id'=>$group['mount_id'],'mount_epoch'=>btrdMountEpoch($ctx,btrdMountFsid($ctx,$group)),'checked_at'=>1,'filesystem'=>$mounts['filesystems'][$index],'issues'=>[],'diagnostics'=>null,'quota'=>null]));
     try{btrdApiIntent($ctx,['action'=>'delete-snapshots','ref'=>$rootRef,'snapshot_uuids'=>[$uuid]]);return 'ACCEPTED';}catch(BTRDException$e){return $e->errorCode;}`,
    { ...f, process_results: [...f.process_results, ...f.process_results] },
  );
  assert.equal(out, "CROSS_FILESYSTEM");
});

// ---- phase 9: findings of the review of phases 6 and 7 ----

const jobId = "j" + "a".repeat(40);
const rootToken = token("/mnt/pool");
const refPhp = (n, path) => `['fsid'=>'${fsid}','uuid'=>'${uuid(n)}','subvol_id'=>'${300 + n}','path_token'=>'${token(path)}','mount_identity'=>['mount_id'=>'31','root_token'=>'${rootToken}']]`;
const originalPath = `data/.btrd-restore-${jobId}/original`;
// A queued restore with its live source and destination; the handler decides how it ends.
const held = `$source=${refPhp(1, "snapshots/data-1")};$dest=${refPhp(2, "data")};$original=${refPhp(3, originalPath)};$ctx['identity_probe']=static fn($ref)=>$ref;$ctx['identity_probe_batch']=static fn($refs)=>$refs;
btrdStateCas($ctx,'jobs','${jobId}',0,['schema'=>1,'type'=>'restore','state'=>'queued','definition_revision'=>0,'definition_id'=>null,'scope'=>['objects'=>[$source],'targets'=>[$dest],'exclusions'=>[]],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'restore'],'owner'=>'session:x','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);
$codes=static fn()=>array_column(btrdDeleteGuardMany($ctx,[$source,$dest,$original],['mode'=>'manual','explicit_foreign'=>true],true),'code');
$intent=static fn($c,$job)=>btrdJobCheckpoint($c,$job['id'],'restore_intent',['verified'=>false],[['ref'=>$job['scope']['targets'][0],'reason'=>'native-restore-transaction','job_id'=>$job['id']]]);
$acknowledge=static function()use($ctx){$review=btrdHttpMutation('recovery_review',['job_id'=>'${jobId}'],$ctx);return btrdHttpMutation('recovery_resolve',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);};
$holds=static fn()=>btrdHttpRead('jobs',['offset'=>0,'limit'=>50],$ctx)['jobs'][0]['holds']??null;
`;
const settings = { settings: { auth } };
const FREE = "DELETE_ALLOWED";
const REF = "OBJECT_REFERENCED";

test("acknowledging a failed restore frees the live destination and source", async () => {
  const out = await scenario(
    `${held}$ctx['handlers']['restore']=static function($c,$job)use($intent){$intent($c,$job);btrdFail('NATIVE_FAILED','helper failed');};$done=btrdWork($ctx,'${jobId}');$before=$codes();try{btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx);$early='ACCEPTED';}catch(BTRDException$e){$early=$e->errorCode;}$acknowledge();return ['state'=>$done['state'],'before'=>$before,'early'=>$early,'after'=>$codes(),'holds'=>$holds()];`,
    settings,
  );
  assert.deepEqual(out, { state: "recovery_required", before: [REF, REF, FREE], early: "JOB_STATE", after: [FREE, FREE, FREE], holds: 0 });
});

test("a retained original stays held after acknowledge until Release retained is reviewed", async () => {
  const out = await scenario(
    `${held}$ctx['handlers']['restore']=static function($c,$job)use($intent,$original){$intent($c,$job);btrdJobCheckpoint($c,$job['id'],'native',['verified'=>false],[['ref'=>$original,'reason'=>'retained-original','job_id'=>$job['id']]]);btrdFail('NATIVE_FAILED','helper failed');};btrdWork($ctx,'${jobId}');$acknowledge();$acknowledged=$codes();
    $inventory=['complete'=>true,'filesystems'=>[['fsid'=>'${fsid}','mountpoint'=>'/mnt/pool','root_ref'=>['kind'=>'filesystem','fsid'=>'${fsid}','subvol_id'=>'5','mount_identity'=>'m'],'subvolumes'=>[['ref'=>$original,'ro'=>true]]]]];
    $resolve=static function()use($ctx,$inventory,$original){try{btrdRefResolver($ctx,$inventory)($original);return 'RESOLVED';}catch(BTRDException$e){return $e->errorCode;}};$guarded=$resolve();
    $review=btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx);$untouched=$codes();btrdHttpMutation('release_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);try{btrdHttpMutation('release_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);$again='ACCEPTED';}catch(BTRDException$e){$again=$e->errorCode;}
    return ['acknowledged'=>$acknowledged,'guarded'=>$guarded,'held'=>$review['summary']['holds'],'untouched'=>$untouched,'released'=>$codes(),'resolved'=>$resolve(),'again'=>$again];`,
    settings,
  );
  assert.deepEqual(out, {
    acknowledged: [FREE, FREE, REF],
    guarded: "INTERNAL_NAMESPACE",
    held: [{ path: originalPath, reason: "Original snapshot kept by an overwrite restore" }],
    untouched: [FREE, FREE, REF],
    released: [FREE, FREE, FREE],
    resolved: "RESOLVED",
    again: "NOTHING_RETAINED",
  });
});

test("an overwrite restore holds its original until release, then Delete finished can drop the record", async () => {
  const out = await scenario(
    `${held}$ctx['handlers']['restore']=static function($c,$job)use($original){btrdJobCheckpoint($c,$job['id'],'native',['verified'=>true],[['ref'=>$original,'reason'=>'retained-original','job_id'=>$job['id']]]);return ['ok'=>true,'evidence'=>['verified'=>true,'objects'=>[$job['scope']['targets'][0]]]];};$done=btrdWork($ctx,'${jobId}');$before=$codes();$offered=$holds();$kept=btrdHttpMutation('jobs_delete_finished',['everything'=>true],$ctx)['deleted'];$review=btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx);btrdHttpMutation('release_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);$after=$codes();$left=$holds();$deleted=btrdHttpMutation('jobs_delete_finished',['everything'=>true],$ctx)['deleted'];return ['state'=>$done['state'],'before'=>$before,'offered'=>$offered,'kept'=>$kept,'after'=>$after,'left'=>$left,'deleted'=>$deleted];`,
    settings,
  );
  assert.deepEqual(out, { state: "completed", before: [FREE, FREE, REF], offered: 1, kept: 0, after: [FREE, FREE, FREE], left: 0, deleted: 1 });
});

test("Everything ignores the filters and removes newest results and closed replaces", async () => {
  const out = await scenario(
    `${someRef}btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'enabled'=>false,'source'=>$ref]);foreach(['newest'=>${finished("replication", "completed")}+['definition_id'=>'p1'],'replace'=>['type'=>'device-replace','device_outcome'=>'unreadable']+${finished("device-replace", "failed")},'queued'=>${finished("delete", "queued")}]as$id=>$row)btrdStateCas($ctx,'jobs',$id,0,$row);$filters=['group'=>'active','type'=>'delete'];$plain=btrdHttpMutation('jobs_delete_finished',['group'=>'all','type'=>'all','everything'=>false],$ctx)['deleted'];$all=btrdHttpMutation('jobs_delete_finished',$filters+['everything'=>true],$ctx)['deleted'];return ['plain'=>$plain,'all'=>$all,'left'=>array_column(btrdStateList($ctx,'jobs'),'id')];`,
    settings,
  );
  assert.deepEqual(out, { plain: 0, all: 2, left: ["queued"] });
});

test("Delete finished jobs without Everything deletes finished create, convert and cancelled records that hold nothing", async () => {
  const out = await scenario(
    `${someRef}btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'enabled'=>false,'source'=>$ref]);
    btrdStateCas($ctx,'jobs','created',0,['retained'=>[['reason'=>'native-create-stage']]]+${finished("create", "completed")});
    btrdStateCas($ctx,'jobs','converted',0,['retained'=>[['reason'=>'conversion-original','path_token'=>'']]]+${finished("convertdirectory", "completed")});
    btrdStateCas($ctx,'jobs','cancelled_stage',0,['retained'=>[['reason'=>'native-create-stage']]]+${finished("create", "cancelled")});
    btrdStateCas($ctx,'jobs','newest',0,${finished("policy", "completed")}+['definition_id'=>'p1']);
    $res=btrdHttpMutation('jobs_delete_finished',['group'=>'all','type'=>'all','everything'=>false],$ctx);
    return ['deleted'=>$res['deleted'],'left'=>array_column(btrdStateList($ctx,'jobs'),'id')];`,
    settings,
  );
  assert.equal(out.deleted, 3);
  assert.deepEqual(out.left.sort(), ["newest"]);
});

test("jobs_delete_one removes only the chosen finished job, remembers policy last result, and refuses protected jobs", async () => {
  const out = await scenario(
    `${someRef}btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'enabled'=>false,'source'=>$ref]);
    btrdStateCas($ctx,'jobs','pol',0,${finished("policy", "completed")}+['definition_id'=>'p1','updated'=>500]);
    btrdStateCas($ctx,'jobs','other',0,${finished("create", "completed")});
    btrdStateCas($ctx,'jobs','running',0,${finished("snapshot", "running")});
    btrdStateCas($ctx,'jobs','rec',0,${finished("restore", "recovery_required")});
    btrdStateCas($ctx,'jobs','held',0,${finished("restore", "completed", { retained: "retained-original" })});
    btrdStateCas($ctx,'jobs','scrub',0,${finished("scrub-start", "completed")});
    btrdStateCas($ctx,'scrubs','${fsid}',0,['schema'=>1,'owner_job_id'=>'scrub']);
    $try=static function($id)use($ctx){try{return btrdHttpMutation('jobs_delete_one',['job_id'=>$id],$ctx);}catch(BTRDException$e){return $e->errorCode;}};
    $del=$try('pol');
    return ['del'=>$del,'running'=>$try('running'),'rec'=>$try('rec'),'held'=>$try('held'),'scrub'=>$try('scrub'),'left'=>array_column(btrdStateList($ctx,'jobs'),'id'),'remembered'=>count(btrdLastResults($ctx))];`,
    settings,
  );
  assert.equal(out.del.deleted, 1);
  assert.equal(out.running, "JOB_ACTIVE");
  assert.equal(out.rec, "RECOVERY_REQUIRED");
  assert.equal(out.held, "RECOVERY_REQUIRED");
  assert.equal(out.scrub, "JOB_PINNED");
  assert.deepEqual(out.left.sort(), ["held", "other", "rec", "running", "scrub"]);
  assert.equal(out.remembered, 2);
});

test("Delete finished jobs over 2000 records proves the state a fixed number of times", async () => {
  const out = await scenario(
    `${someRef}for($i=0;$i<2000;$i++){btrdStateCas($ctx,'jobs','job'.$i,0,${finished("snapshot", "completed")});btrdStateCas($ctx,'dispatches','job'.$i,0,['schema'=>1]);}${counting}$start=microtime(true);$result=btrdHttpMutation('jobs_delete_finished',['everything'=>true],$ctx);return ['ms'=>(microtime(true)-$start)*1000,'probes'=>$probes,'deleted'=>$result['deleted'],'jobs'=>count(btrdStateList($ctx,'jobs')),'dispatches'=>count(btrdStateList($ctx,'dispatches'))];`,
    settings,
  );
  assert.deepEqual({ deleted: out.deleted, jobs: out.jobs, dispatches: out.dispatches }, { deleted: 2000, jobs: 0, dispatches: 0 });
  assert.ok(out.probes <= 120, `state proofs must not grow with the records: ${out.probes}`);
  console.log(`# Delete finished 2000 records (php-wasm): ${Math.round(out.ms)} ms, state proofs ${out.probes}`);
});

test("a restore queued during a retention run keeps its snapshot", async () => {
  const count = 6;
  const r = retentionFixture(count);
  const gone = r.snapshots.slice(0, -1).filter((_, n) => n !== 3);
  const after = listing([homeRow, namespaceRow, r.snapshots[3], r.snapshots.at(-1)]);
  const out = await scenario(
    `${r.seed}$job=['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';$plan=btrdRetentionPlan($ctx,$saved);
    $inner=$ctx['process'];$late=['schema'=>1,'type'=>'restore','state'=>'queued','scope'=>['objects'=>[$values['refs'][3]],'targets'=>[],'exclusions'=>[]]]+$job;$ctx['process']=static function(...$args)use($inner,&$ctx,$late){static $queued=false;if(!$queued&&json_decode($args[1],true)['operation']==='delete'){$queued=true;btrdStateCas($ctx,'jobs','late',0,$late);}return $inner(...$args);};
    $result=btrdRetentionApply($ctx,btrdStateRead($ctx,'jobs','j1'),$plan);$stages=btrdStateRead($ctx,'jobs','j1')['stages'];return ['deleted'=>count($result['evidence']['deleted']),'skipped'=>array_map(static fn($s)=>[$s['ref']['uuid'],$s['code']],$result['evidence']['skipped']),'stages'=>array_column($stages,'name')];`,
    r.fixture(r.workerPlan(), r.workerPlan(), r.listed(), gone.map((row) => reply("delete", { deleted_uuid: row.uuid })), after),
  );
  assert.deepEqual(out, { deleted: 4, skipped: [[uuid(4), REF]], stages: ["retention-delete-intent", "retention-deleted"] });
});

test("a failed removal records only what the readback shows as gone", async () => {
  const r = retentionFixture(4);
  const after = listing([homeRow, namespaceRow, ...r.snapshots.slice(1)]);
  const out = await scenario(
    `${r.seed}$job=['schema'=>1,'type'=>'policy','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';$plan=btrdRetentionPlan($ctx,$saved);try{btrdRetentionApply($ctx,btrdStateRead($ctx,'jobs','j1'),$plan);$code='COMPLETED';}catch(BTRDException$e){$code=$e->errorCode;}$stages=btrdStateRead($ctx,'jobs','j1')['stages'];$marked=array_map(static fn($ref)=>isset(btrdStateRead($ctx,'ownership',btrdObjectKey($ref))['deleted']),array_slice($values['refs'],0,3));return ['code'=>$code,'recorded'=>array_column(end($stages)['evidence']['deleted'],'uuid'),'marked'=>$marked];`,
    r.fixture(r.workerPlan(), r.workerPlan(), r.listed(), reply("delete", { deleted_uuid: r.snapshots[0].uuid }), { ...reply("delete", {}), ok: false, error: { code: "DELETE_FAILED", message: "busy" } }, after),
  );
  assert.deepEqual(out, { code: "DELETE_FAILED", recorded: [uuid(1)], marked: [true, false, false] });
});

test("retention apply of 2000 received snapshots reads the receiver a constant number of times", async () => {
  const count = 2000;
  const remoteFsid = "99999999-9999-4999-9999-999999999999";
  const receiverUuid = "88888888-8888-4888-8888-888888888888";
  const sourceUuid = (n) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;
  const endpoint = { host: "127.0.0.1", port: 2222, user: "root" };
  const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]);
  const credential = { id: "c1", name: "Receiver", ...endpoint, known_hosts: `[127.0.0.1]:2222 ssh-ed25519 ${blob.toString("base64")}\n`, private_key: "-----BEGIN OPENSSH PRIVATE KEY-----\nQUJD\n-----END OPENSSH PRIVATE KEY-----\n" };
  const fingerprint = `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
  const mount = { transport: "ssh", credential_id: "c1", credential_revision: 1, ...endpoint, fingerprint, alias: "targets/r1" };
  const identity = { fsid: remoteFsid, uuid: receiverUuid, subvol_id: "256", ro: false, ino: "256", mount_id: "31", path_token: "" };
  const target = { id: "r1", type: "ssh", credential_id: "c1", credential_revision: 1, ref: { fsid: remoteFsid, uuid: receiverUuid, subvol_id: "256", path_token: "", mount_identity: mount } };
  const name = (n) => `btrd_p1.${String(n).padStart(6, "0")}`;
  const local = policyRows(count).at(-1);
  const received = Array.from({ length: count }, (_, n) => ({ fsid: remoteFsid, uuid: uuid(100000 + n), subvol_id: String(5000 + n), path_token: token(name(n)), ro: true, received_uuid: n === count - 1 ? local.uuid : sourceUuid(n), ino: "256", mount_id: "31" }));
  const native = (operation, data) => reply(operation, { exit: 0, output_base64: Buffer.from(data).toString("base64") });
  const query = (rowsNow) => native("ssh-query", JSON.stringify({ schema: 1, ok: true, data: { alias: "targets/r1", complete: true, identity, subvolumes: rowsNow } }));
  const raw = received.slice(0, -1).map((row, n) => `format="transaction" type='delete_target' status='dryrun_success' target_url='ssh://127.0.0.1:2222/btrd/targets/r1/${name(n)}'\n`).join("");
  const listed = listing([homeRow, namespaceRow, local]);
  const plan = [...listed, reply("mkdir-private", { alias: "snapshots/p1", identity: { ...namespaceRow, fsid, path_token: token("/mnt/pool/.btrfs-director/snapshots/p1") } }), query(received), native("btrbk", raw)];
  const deletes = received.slice(0, -1).map((row) => native("ssh-retention-delete", JSON.stringify({ schema: 1, ok: true, data: { verified: true, deleted_uuid: row.uuid, deleted_subvol_id: row.subvol_id, received_uuid: row.received_uuid } })));
  const definition = { schema: 1, name: "Replica", kind: "replication", source: objectRefOf(homeRow), scope: { objects: [objectRefOf(homeRow)], targets: [target.ref], exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: { daily: 1 }, targets: [target], cleanup: true, enabled: false };
  const values = Buffer.from(JSON.stringify({ definition, credential, target, mount, local: objectRefOf(local), sources: received.map((row, n) => ({ fsid, uuid: row.received_uuid, subvol_id: String(1000 + n), path_token: n === count - 1 ? local.path_token : token(`.btrfs-director/snapshots/p1/${name(n)}`), mount_identity: mountIdentity })), received: received.map((row) => ({ fsid: remoteFsid, uuid: row.uuid, subvol_id: row.subvol_id, path_token: row.path_token, mount_identity: mount })) })).toString("base64");
  const seed = `$v=json_decode(base64_decode('${values}'),true);btrdStateCas($ctx,'credentials','c1',0,['schema'=>1,'fingerprint'=>$v['mount']['fingerprint']]+$v['credential']);$saved=btrdStateCas($ctx,'definitions','p1',0,$v['definition']);foreach($v['sources']as$i=>$s){btrdStateCas($ctx,'ownership',btrdObjectKey($s),0,['schema'=>1,'ref'=>$s,'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','created'=>100+$i]);$r=$v['received'][$i];btrdStateCas($ctx,'ownership',btrdObjectKey($r),0,['schema'=>1,'ref'=>$r,'source'=>$s,'managed'=>true,'kind'=>'received','definition_id'=>'p1','created'=>100+$i]);}btrdStateCas($ctx,'references',hash('sha256','p1:r1'),0,['schema'=>1,'kind'=>'replication-parent','definition_id'=>'p1','target_id'=>'r1','source'=>$v['local'],'parents'=>[$v['local']],'target'=>$v['received'][count($v['received'])-1],'state'=>'active','reachable'=>true,'updated'=>1]);`;
  const out = await scenario(
    `${seed}$job=['schema'=>1,'type'=>'replication','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';$plan=btrdRetentionPlan($ctx,$saved);$GLOBALS['btrd_test_calls']=[];$start=microtime(true);$result=btrdRetentionApply($ctx,btrdStateRead($ctx,'jobs','j1'),$plan);$operations=array_count_values(array_map(static fn($c)=>json_decode($c[1],true)['operation'],$GLOBALS['btrd_test_calls']));return ['ms'=>(microtime(true)-$start)*1000,'planned'=>count($plan['delete']),'deleted'=>count($result['evidence']['deleted']),'skipped'=>count($result['evidence']['skipped']),'operations'=>$operations];`,
    bootFiles([...plan, ...plan, ...listed, query(received), ...deletes, query(received.slice(-1))]),
  );
  assert.equal(out.planned, count - 1);
  assert.equal(out.deleted, count - 1);
  assert.equal(out.skipped, 0);
  assert.equal(out.operations["ssh-retention-delete"], count - 1);
  assert.equal(out.operations["ssh-query"], 3, "plan, one listing before the removals, one readback");
  assert.ok(out.operations.list <= 3, `local inventory reads must not grow with the deletions: ${out.operations.list}`);
  console.log(`# SSH retention apply ${count - 1} deletions (php-wasm): ${Math.round(out.ms)} ms, ${JSON.stringify(out.operations)}`);
});

test("delivery of 20 snapshots over a 2000 snapshot inventory reads the inventory a constant number of times", async () => {
  const count = 2000, sends = 20;
  const sources = policyRows(count).map((row) => ({ fsid, ...row }));
  const receiverRow = { ...homeRow, uuid: "abababab-abab-4bab-8bab-abababababab", subvol_id: "200002", path_token: token("backup") };
  const privateRow = { ...homeRow, uuid: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd", subvol_id: "200003", path_token: token(".btrfs-director/receives/r1") };
  const sent = sources.slice(-sends);
  const received = sent.map((row, n) => ({ ...rows(1)[0], fsid, uuid: uuid(500000 + n), subvol_id: String(9000 + n), path_token: token(`.btrfs-director/receives/r1/${leaf(row)}`), received_uuid: row.uuid }));
  const before = listing([homeRow, namespaceRow, receiverRow, privateRow, ...sources]);
  const after = listing([homeRow, namespaceRow, receiverRow, privateRow, ...sources, ...received]);
  const transactions = sent.map((row) => `format="transaction" type='send-receive' status='success' source_url='/btrd/snapshots/p1/${leaf(row)}' target_url='/btrd/targets/r1/${leaf(row)}'\n`).join("");
  const target = { id: "r1", type: "local", ref: objectRefOf(receiverRow) };
  const definition = { schema: 1, name: "Replica", kind: "replication", source: objectRefOf(homeRow), scope: { objects: [objectRefOf(homeRow)], targets: [target.ref], exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: { daily: 1 }, targets: [target], cleanup: false, enabled: true, grant: { revision: 1, first_full: true } };
  const values = Buffer.from(JSON.stringify({ definition, target, refs: sent.map(objectRefOf), namespace: objectRefOf(namespaceRow) })).toString("base64");
  const out = await scenario(
    `$v=json_decode(base64_decode('${values}'),true);$saved=btrdStateCas($ctx,'definitions','p1',0,$v['definition']);$job=['schema'=>1,'type'=>'replication','state'=>'running','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'grant','definition_id'=>'p1'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]];btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';$sourceRoot=btrdObjectRoot(btrdCurrentRef($ctx,$saved['source']));$private=$sourceRoot;$private['alias']='snapshots/p1';$private['path_token']='${token("/mnt/pool/.btrfs-director/snapshots/p1")}';$private['uuid']=$v['namespace']['uuid'];$private['subvol_id']=$v['namespace']['subvol_id'];$snapshot=['definition'=>['id'=>'p1','source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>[],'native_scope'=>['roots'=>[$sourceRoot,$private]]],'private'=>['root'=>$private,'relative'=>'.btrfs-director/snapshots/p1'],'refs'=>$v['refs']];$GLOBALS['btrd_test_calls']=[];$start=microtime(true);$result=btrdReplicationDeliver($ctx,btrdStateRead($ctx,'jobs','j1'),$saved,$snapshot,$v['target']);$operations=array_count_values(array_map(static fn($c)=>json_decode($c[1],true)['operation'],$GLOBALS['btrd_test_calls']));return ['ms'=>(microtime(true)-$start)*1000,'verified'=>$result['verified'],'code'=>$result['code']??null,'objects'=>count($result['objects']),'operations'=>$operations];`,
    bootFiles([
      ...before, // fixture source root
      ...before, ...before,
      reply("mkdir-private", { alias: "targets/r1", identity: { ...privateRow, fsid, path_token: token("/mnt/pool/.btrfs-director/receives/r1") } }),
      ...before,
      reply("btrbk", { exit: 0, output_base64: Buffer.from(transactions).toString("base64"), sent: [...transactions.matchAll(/source_url='([^']+)'/g)].map((found) => found[1]) }),
      ...after,
    ]),
  );
  assert.deepEqual({ verified: out.verified, code: out.code, objects: out.objects }, { verified: true, code: null, objects: sends });
  assert.equal(out.operations.list, 4, "source, receiver before and after its namespace, one read after the send");
  assert.equal(out.operations.manifest, undefined, "a delivery reads no file contents");
  console.log(`# replication delivery ${sends} sends over ${count} snapshots (php-wasm): ${Math.round(out.ms)} ms, ${JSON.stringify(out.operations)}`);
});

// ---- phase 10: findings of the review of phase 9 ----

const running = (type) => `['schema'=>1,'type'=>'${type}','state'=>'queued','definition_id'=>'p1','definition_revision'=>$saved['revision'],'scope'=>$saved['scope'],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'${type}'],'owner'=>'definition:p1','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]`;
const recordBytes = `$size=static function()use($ctx){clearstatcache();return filesize($ctx['paths']['state'].'/jobs/j1.json');};`;

test("a catch-up delivery of 5000 snapshots keeps the job record bounded through recovery", async () => {
  const count = 5000;
  const sources = policyRows(count).map((row) => ({ fsid, ...row }));
  const receiverRow = { ...homeRow, uuid: "abababab-abab-4bab-8bab-abababababab", subvol_id: "300002", path_token: token("backup") };
  const privateRow = { ...homeRow, uuid: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd", subvol_id: "300003", path_token: token(".btrfs-director/receives/r1") };
  const received = sources.map((row, n) => ({ ...rows(1)[0], fsid, uuid: uuid(500000 + n), subvol_id: String(400000 + n), path_token: token(`.btrfs-director/receives/r1/${leaf(row)}`), received_uuid: row.uuid }));
  const before = listing([homeRow, namespaceRow, receiverRow, privateRow, ...sources]);
  const after = listing([homeRow, namespaceRow, receiverRow, privateRow, ...sources, ...received]);
  const transactions = sources.map((row) => `format="transaction" type='send-receive' status='success' source_url='/btrd/snapshots/p1/${leaf(row)}' target_url='/btrd/targets/r1/${leaf(row)}'\n`).join("");
  const target = { id: "r1", type: "local", ref: objectRefOf(receiverRow) };
  const definition = { schema: 1, name: "Replica", kind: "replication", source: objectRefOf(homeRow), scope: { objects: [objectRefOf(homeRow)], targets: [target.ref], exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: { daily: 1 }, targets: [target], cleanup: false, enabled: true, grant: { revision: 1, first_full: true } };
  const values = Buffer.from(JSON.stringify({ definition, target, refs: [objectRefOf(sources.at(-1))], namespace: objectRefOf(namespaceRow) })).toString("base64");
  const out = await scenario(
    `$v=json_decode(base64_decode('${values}'),true);$saved=btrdStateCas($ctx,'definitions','p1',0,$v['definition']);btrdStateCas($ctx,'jobs','j1',0,${running("replication")});$ctx['active_job']='j1';${recordBytes}
    $sourceRoot=btrdObjectRoot(btrdCurrentRef($ctx,$saved['source']));$private=$sourceRoot;$private['alias']='snapshots/p1';$private['path_token']='${token("/mnt/pool/.btrfs-director/snapshots/p1")}';$private['uuid']=$v['namespace']['uuid'];$private['subvol_id']=$v['namespace']['subvol_id'];$snapshot=['definition'=>['id'=>'p1','source'=>['alias'=>'source/0'],'targets'=>[],'timing'=>[],'native_scope'=>['roots'=>[$sourceRoot,$private]]],'private'=>['root'=>$private,'relative'=>'.btrfs-director/snapshots/p1'],'refs'=>$v['refs']];
    $peak=0;$delivered=null;$ctx['handlers']['replication']=static function($c,$job)use($saved,$snapshot,$v,&$delivered){$delivered=btrdReplicationDeliver($c,$job,$saved,$snapshot,$v['target']);return btrdReplicationOutcome([$delivered]);};
    $start=microtime(true);$done=btrdWork($ctx,'j1');$ms=(microtime(true)-$start)*1000;$finished=$size();
    $owned=count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>$o['kind']==='received'));
    // The same record, interrupted: tick and runtime start both run this reconciliation.
    $job=btrdStateRead($ctx,'jobs','j1');$job['state']='running';btrdJobSave($ctx,$job);$reconciled=btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs','j1');$again=btrdReconcileJobs($ctx);$names=array_count_values(array_column($job['stages'],'name'));
    return ['ms'=>$ms,'verified'=>$delivered['verified'],'code'=>$delivered['code']??null,'state'=>$done['state'],'owned'=>$owned,'finished'=>$finished,'recovered'=>$size(),'after'=>$job['state'],'kept'=>$names['receive-verified'],'omitted'=>$job['omitted_stages']['receive-verified'],'issues'=>$job['recovery']['issues']];`,
    bootFiles([
      ...before, ...before, ...before,
      reply("mkdir-private", { alias: "targets/r1", identity: { ...privateRow, fsid, path_token: token("/mnt/pool/.btrfs-director/receives/r1") } }),
      ...before,
      reply("btrbk", { exit: 0, output_base64: Buffer.from(transactions).toString("base64"), sent: [...transactions.matchAll(/source_url='([^']+)'/g)].map((found) => found[1]) }),
      ...after,
      ...after,
      ...after,
    ]),
  );
  console.log(`# delivery ${count} sends (php-wasm): ${Math.round(out.ms)} ms, record ${out.finished} B, after recovery ${out.recovered} B`);
  assert.deepEqual({ verified: out.verified, code: out.code, state: out.state, owned: out.owned }, { verified: true, code: null, state: "completed", owned: count });
  assert.deepEqual({ after: out.after, kept: out.kept, omitted: out.omitted }, { after: "recovery_required", kept: 50, omitted: count - 50 });
  assert.deepEqual(out.issues, []);
  assert.ok(out.finished < 1048576 && out.recovered < 1048576, `job record ${out.finished} / ${out.recovered} B`);
});

test("retention of 5000 snapshots stays bounded and a killed run is finished from its journal", async () => {
  const count = 5001, survive = 3000;
  const r = retentionFixture(count);
  const left = listing([homeRow, namespaceRow, ...r.snapshots.slice(survive)]);
  const deletes = r.snapshots.slice(0, survive).map((row) => reply("delete", { deleted_uuid: row.uuid }));
  const out = await scenario(
    `${r.seed}btrdStateCas($ctx,'jobs','j1',0,array_replace(${running("policy")},['state'=>'running']));$ctx['active_job']='j1';${recordBytes}$plan=btrdRetentionPlan($ctx,$saved);
    // The worker dies after ${survive} removals: nothing later runs, not even the readback.
    $inner=$ctx['process'];$dead=false;$removed=0;$ctx['process']=static function(...$args)use($inner,&$dead,&$removed){if($dead)btrdFail('WORKER_KILLED','gone');$reply=$inner(...$args);if(json_decode($args[1],true)['operation']==='delete'&&++$removed===${survive})$dead=true;return $reply;};
    try{btrdRetentionApply($ctx,btrdStateRead($ctx,'jobs','j1'),$plan);$code='COMPLETED';}catch(BTRDException$e){$code=$e->errorCode;}$dead=false;
    $marked=static fn()=>count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>isset($o['deleted'])));$before=$marked();$chunks=count(btrdStateList($ctx,'retention_journal'));$killed=$size();
    btrdReconcileJobs($ctx);$job=btrdStateRead($ctx,'jobs','j1');$names=array_column($job['stages'],'name');
    return ['code'=>$code,'before'=>$before,'chunks'=>$chunks,'after'=>$marked(),'left'=>count(btrdStateList($ctx,'retention_journal')),'state'=>$job['state'],'reconciled'=>in_array('retention-reconciled',$names,true),'killed'=>$killed,'recovered'=>$size()];`,
    r.fixture(r.workerPlan(), r.workerPlan(), r.listed(), deletes, left, left),
  );
  console.log(`# retention ${count - 1} deletions killed at ${survive} (php-wasm): record ${out.killed} B, after recovery ${out.recovered} B`);
  assert.deepEqual({ before: out.before, chunks: out.chunks, after: out.after, left: out.left }, { before: 0, chunks: 10, after: survive, left: 0 });
  assert.deepEqual({ state: out.state, reconciled: out.reconciled }, { state: "recovery_required", reconciled: true });
  assert.ok(out.killed < 1048576 && out.recovered < 1048576, `job record ${out.killed} / ${out.recovered} B`);
});

test("a completed retention of 5000 snapshots records a bounded window and drops its journal", async () => {
  const count = 5001;
  const r = retentionFixture(count);
  const after = listing([homeRow, namespaceRow, r.snapshots.at(-1)]);
  const deletes = r.snapshots.slice(0, -1).map((row) => reply("delete", { deleted_uuid: row.uuid }));
  const out = await scenario(
    `${r.seed}btrdStateCas($ctx,'jobs','j1',0,${running("policy")});$ctx['active_job']='j1';${recordBytes}$ctx['handlers']['policy']=static function($c,$job)use($saved){return btrdRetentionApply($c,$job,btrdRetentionPlan($c,$saved));};$done=btrdWork($ctx,'j1');
    $deleted=array_values(array_filter($done['stages'],static fn($s)=>$s['name']==='retention-deleted'))[0]['evidence'];
    return ['state'=>$done['state'],'shown'=>count($deleted['deleted']),'total'=>$deleted['deleted_total'],'journal'=>count(btrdStateList($ctx,'retention_journal')),'marked'=>count(array_filter(btrdStateList($ctx,'ownership'),static fn($o)=>isset($o['deleted']))),'bytes'=>$size()];`,
    r.fixture(r.workerPlan(), r.workerPlan(), r.listed(), deletes, after),
  );
  console.log(`# retention ${count - 1} deletions completed (php-wasm): record ${out.bytes} B`);
  assert.deepEqual({ state: out.state, shown: out.shown, total: out.total, journal: out.journal, marked: out.marked }, { state: "completed", shown: 100, total: count - 1, journal: 0, marked: count - 1 });
  assert.ok(out.bytes < 1048576, `job record ${out.bytes} B`);
});

const inventoryOf = `$inventory=['complete'=>true,'filesystems'=>[['fsid'=>'${fsid}','mountpoint'=>'/mnt/pool','root_ref'=>['kind'=>'filesystem','fsid'=>'${fsid}','subvol_id'=>'5','mount_identity'=>'m'],'subvolumes'=>[['ref'=>$original,'ro'=>true]]]]];$resolve=static function()use($ctx,$inventory,$original){try{btrdRefResolver($ctx,$inventory)($original);return 'RESOLVED';}catch(BTRDException $e){return $e->errorCode;}};`;
const overwrite = `$ctx['handlers']['restore']=static function($c,$job)use($original){btrdJobCheckpoint($c,$job['id'],'native',['verified'=>true],[['ref'=>$original,'reason'=>'retained-original','job_id'=>$job['id']]]);return ['ok'=>true,'evidence'=>['verified'=>true,'objects'=>[$job['scope']['targets'][0]]]];};btrdWork($ctx,'${jobId}');`;
const release = `$review=btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx);btrdHttpMutation('release_confirm',['job_id'=>'${jobId}','token'=>$review['token']],$ctx);`;

test("a lost job record keeps the original guarded; a recorded release outlives the record", async () => {
  const lost = await scenario(`${held}${inventoryOf}${overwrite}btrdStateDelete($ctx,'jobs','${jobId}',btrdStateRead($ctx,'jobs','${jobId}')['revision']);return $resolve();`, settings);
  assert.equal(lost, "INTERNAL_NAMESPACE");
  const released = await scenario(`${held}${inventoryOf}${overwrite}${release}$deleted=btrdHttpMutation('jobs_delete_finished',['everything'=>true],$ctx)['deleted'];return ['deleted'=>$deleted,'resolved'=>$resolve(),'warning'=>$review['summary']['warning']??null];`, settings);
  assert.deepEqual(released, { deleted: 1, resolved: "RESOLVED", warning: null });
});

test("releasing the original of a restore that did not finish warns that it is the only copy", async () => {
  const warning = await scenario(
    `${held}${overwrite}$job=btrdStateRead($ctx,'jobs','${jobId}');$job['state']='cancelled';btrdJobSave($ctx,$job);return btrdHttpMutation('release_review',['job_id'=>'${jobId}'],$ctx)['summary']['warning']??null;`,
    settings,
  );
  assert.equal(warning, "This restore did not finish. The retained original is the only copy of the replaced files.");
});

test("one damaged native journal marks its job and leaves the list, tick and Delete finished working", async () => {
  const out = await scenario(
    `${someRef}foreach(['${jobId}','j${"b".repeat(40)}']as$id)btrdStateCas($ctx,'jobs',$id,0,${finished("snapshot", "completed")});btrdStateDirectory($ctx,'native_journals');$path=$ctx['paths']['state'].'/native_journals/${jobId}.jsonl';file_put_contents($path,"{broken\\n");chmod($path,0600);
    $list=btrdHttpRead('jobs',['offset'=>0,'limit'=>50],$ctx)['jobs'];$problems=[];foreach($list as$job)$problems[$job['id']]=$job['problem']??null;$result=btrdHttpMutation('jobs_delete_finished',['everything'=>false],$ctx);
    // The same journal on a job awaiting recovery must not stop the tick.
    $job=btrdStateRead($ctx,'jobs','${jobId}');$job['state']='recovery_required';btrdJobSave($ctx,$job);btrdReconcileJobs($ctx);return ['problems'=>$problems,'deleted'=>$result['deleted'],'message'=>$result['message'],'issues'=>array_column(btrdStateRead($ctx,'jobs','${jobId}')['recovery']['issues'],'code')];`,
    settings,
  );
  assert.deepEqual(out.problems, { [jobId]: "invalid_journal", ["j" + "b".repeat(40)]: null });
  assert.equal(out.deleted, 1);
  assert.match(out.message, /1 with a damaged journal/);
  assert.deepEqual(out.issues, ["NATIVE_JOURNAL_INVALID"]);
});

// Findings of the review of phase 11: what the server keeps, refuses and deletes.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scenario } from "../php-runtime.mjs";
import { setup, nav, click, flush, inventoryWith, subvolume } from "../gui/support.mjs";

const fsid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherFsid = "abababab-abab-4bab-8bab-abababababab";
const uuid = (n) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, "0")}`;
const token = (text) => Buffer.from(text).toString("base64url");
const auth = { authenticated: true, method: "POST", csrf_valid: true, session_id: "phase11" };
const boot = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const identity = (id, mountId) => ({ fsid: id, uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", subvol_id: "5", ro: false, mount_id: mountId, path_token: "", ino: "256" });
const row = (id, n, path, extra = {}) => ({ fsid: id, uuid: uuid(n), subvol_id: String(1000 + n), path_token: token(path), ro: false, parent_uuid: null, received_uuid: null, generation: "10", mount_id: id === fsid ? "31" : "32", ino: "256", ...extra });
const home = row(fsid, 1, "home");
const listings = (two) => [
  reply("identity", { identity: identity(fsid, "31") }),
  reply("list", { identity: identity(fsid, "31"), complete: true, subvolumes: [home] }),
  ...(two
    ? [
        reply("identity", { identity: identity(otherFsid, "32") }),
        reply("list", { identity: identity(otherFsid, "32"), complete: true, subvolumes: [] }),
      ]
    : []),
];
const fixture = ({ inventories = 0, two = false, responses = [] } = {}) => ({
  settings: { native_helper: "/helper", helper_sha256: createHash("sha256").update("verified").digest("hex"), auth },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n" + (two ? "32 1 0:32 / /mnt/backup rw - btrfs /dev/vdc rw\n" : ""),
    "/proc/sys/kernel/random/boot_id": `${boot}\n`,
    "/app/src/vendor/btrbk/btrbk": readFileSync("src/vendor/btrbk/btrbk", "utf8"),
  },
  process_results: [...Array.from({ length: inventories }, () => listings(two)).flat(), ...responses],
});
const load = (value) => `json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString("base64")}'),true)`;

const zero = { hourly: 0, daily: 0, weekly: 0, monthly: 0, yearly: 0, minimum_hours: 0, frequent_minutes: 0 };
const timing = { frequency: "daily", timezone: "UTC", interval: 15, minute: 5, hour: 2, weekday: 1, day: 1, month: 1 };

/** The payload the real form sends when a saved definition is opened and saved as it is. */
async function savedAsIs(record, two) {
  const inventory = inventoryWith([subvolume("home", "h", { ref: { ...subvolume("home", "h").ref, uuid: home.uuid } })]);
  if (two) inventory.filesystems.push({ fsid: otherFsid, mountpoint: "/mnt/backup", ro: false, root_ref: { fsid: otherFsid, subvol_id: "5", kind: "filesystem", mount_identity: { mount_id: "32" } }, subvolumes: [] });
  const shown = { ...record, id: "p1", revision: 1, source: { ...subvolume("home", "h").ref, uuid: home.uuid }, targets: record.targets.map((target) => ({ ...target, ref: { fsid: otherFsid } })) };
  const view = setup(inventory, (action) =>
    action === "definitions" ? [shown] : action === "definition_save" ? { ...shown } : action === "definition_review" ? { token: "t" } : undefined,
  );
  try {
    await view.app.refresh();
    await nav(view.doc, record.kind === "replication" ? "Replication" : "Snapshot Policies");
    const press = async (text) => click([...view.doc.querySelectorAll("button")].find((node) => node.textContent === text));
    await press("Edit");
    if (record.kind === "replication") {
      await press("Next");
      await press("Next");
      await press("Review definition");
    } else await press("Review changes");
    await press("Save changes");
    await flush(30);
    const saves = view.calls.filter((c) => c.action === "definition_save");
    assert.equal(saves.length, 1, view.doc.querySelector('[role="alert"]')?.textContent || "one save");
    // Nothing changed, so the job stays as it is: no new enable or disable review.
    assert.deepEqual(view.calls.filter((c) => c.action === "definition_control"), []);
    return JSON.parse(JSON.stringify(saves[0].payload));
  } finally {
    view.close();
  }
}

const cases = {
  "daily with a 720-hour hourly window": { retention: { hourly: 720, daily: 7 } },
  "daily kept longer than weekly": { retention: { daily: 90, weekly: 4 } },
  "weekly schedule with finer windows": { timing: { frequency: "weekly", weekday: 3, hour: 1 }, retention: { hourly: 24, daily: 14, weekly: 8, minimum_hours: 48 } },
  "hourly schedule with a frequent window": { timing: { frequency: "hourly", minute: 20, hour: 0 }, retention: { frequent_minutes: 120, hourly: 24, daily: 7 } },
  "monthly on day 31": { timing: { frequency: "monthly", day: 31, hour: 4 }, retention: { monthly: 12, daily: 30, yearly: 5 } },
  "a saved template": { template: "balanced", retention: { hourly: 24, daily: 7, weekly: 4, monthly: 12 } },
  "the scheduled period keeps no count": { retention: { hourly: 24, daily: 0 } },
  "a frequent schedule": { timing: { frequency: "frequent", interval: 10, minute: 7, hour: 0 }, retention: { frequent_minutes: 60, daily: 3 } },
  "timing fields the schedule does not use": { timing: { weekday: 4, day: 12, month: 6, interval: 45 }, retention: { daily: 7 } },
  "no deletion and nothing set": { cleanup: false, retention: {} },
  "replication with its own receiver retention": { kind: "replication", two: true, retention: { daily: 7 }, targetRetention: { daily: 30, monthly: 6 } },
};

for (const [name, spec] of Object.entries(cases))
  test(`saving unchanged keeps every field: ${name}`, async () => {
    const two = Boolean(spec.two);
    const record = {
      schema: 1,
      name: "Home",
      timing: { ...timing, ...spec.timing },
      retention: { ...zero, ...spec.retention },
      targets: two ? [{ id: "backup", type: "local", retention: { ...zero, ...spec.targetRetention } }] : [],
      cleanup: spec.cleanup ?? true,
      enabled: true,
      kind: spec.kind || "policy",
      template: spec.template ?? null,
      created_at: 100,
      updated_at: 100,
    };
    const payload = await savedAsIs(record, two);
    const out = await scenario(
      `$r=${load(record)};$inventory=btrdInventory($ctx);$fs=$inventory['filesystems'];
      foreach($fs[0]['subvolumes']as$o)$source=$o['ref'];
      $r['source']=$source;$targets=[];
      foreach($r['targets']as$i=>$t){$r['targets'][$i]['ref']=$fs[1]['root_ref'];$targets[]=$fs[1]['root_ref'];}
      $r['scope']=['objects'=>[$source],'targets'=>$targets,'exclusions'=>[]];
      $r['grant']=['revision'=>1,'scope'=>$r['scope'],'created_at'=>100];
      $before=btrdStateCas($ctx,'definitions','p1',0,$r);
      $returned=btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,${load(payload)}));
      return ['before'=>$before,'after'=>btrdStateRead($ctx,'definitions','p1'),'returned'=>$returned];`,
      fixture({ inventories: 3, two }),
    );
    assert.deepEqual(out.after, out.before);
    assert.deepEqual(out.returned, out.before);
  });

test("a repeated create with the same id and settings is one definition", async () => {
  const input = { kind: "policy", id: "0123456789abcdef0123456789abcdef", revision: 0, name: "Home", source_uuid: home.uuid, frequency: "daily", daily: "7", timezone: "UTC" };
  const out = await scenario(
    `$first=btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,${load(input)}));
    $again=btrdDefinitionSave($ctx,btrdDefinitionFromForm($ctx,${load(input)}));
    return ['first'=>$first,'again'=>$again,'count'=>count(btrdStateList($ctx,'definitions'))];`,
    fixture({ inventories: 4 }),
  );
  assert.equal(out.count, 1);
  assert.deepEqual(out.again, out.first);
});

test("automatic deletion with every Retain for at zero is refused", async () => {
  const out = await scenario(
    `$ref=['fsid'=>'${fsid}','uuid'=>'${uuid(1)}','subvol_id'=>'256','path_token'=>'aG9tZQ','mount_identity'=>['mount_id'=>'31']];
    $input=['name'=>'Home','source'=>$ref,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>[],'targets'=>[],'cleanup'=>true];
    $codes=[];
    $try=static function(array $value)use(&$codes){try{btrdDefinitionValidate($value);$codes[]='accepted';}catch(BTRDException$e){$codes[]=$e->errorCode;}};
    $try($input);
    $try(array_replace($input,['retention'=>['minimum_hours'=>48]]));
    $try(array_replace($input,['retention'=>['daily'=>7],'targets'=>[['id'=>'t','type'=>'local','ref'=>array_replace($ref,['uuid'=>'${uuid(2)}']),'retention'=>[]]],'scope'=>['objects'=>[$ref],'targets'=>[array_replace($ref,['uuid'=>'${uuid(2)}'])],'exclusions'=>[]]]));
    $try(array_replace($input,['cleanup'=>false]));
    $try(array_replace($input,['retention'=>['frequent_minutes'=>60]]));
    return $codes;`,
    fixture(),
  );
  assert.deepEqual(out, ["RETENTION_REQUIRED", "RETENTION_REQUIRED", "RETENTION_REQUIRED", "accepted", "accepted"]);
});

// ---- the saved retention of a definition against the snapshots it owns ----

const mountIdentity = { boot_id: boot, mount_id: "31", root_token: token("/mnt/pool"), device: "0:31" };
const namespace = row(fsid, 100, ".btrfs-director/snapshots/p1");
const old = row(fsid, 101, ".btrfs-director/snapshots/p1/btrd_p1.20261020T000000+0000", { ro: true });
const latest = row(fsid, 102, ".btrfs-director/snapshots/p1/btrd_p1.20261021T000000+0000", { ro: true });
const refOf = (r) => ({ fsid, uuid: r.uuid, subvol_id: r.subvol_id, path_token: r.path_token, mount_identity: mountIdentity });
const dryRun = `format="transaction" type='delete_snapshot' status='dryrun_success' target_url='/btrd/snapshots/p1/btrd_p1.20261020T000000+0000'\n`;
const schedule = [
  "snapshot  delete  /btrd/snapshots/p1/btrd_p1.20261020T000000+0000  -",
  "snapshot  -       /btrd/snapshots/p1/btrd_p1.20261021T000000+0000  preserve daily: first of day, 0 days ago",
].join("\n");
const planning = () =>
  fixture({
    responses: [
      reply("identity", { identity: identity(fsid, "31") }),
      reply("list", { identity: identity(fsid, "31"), complete: true, subvolumes: [home, namespace, old, latest] }),
      reply("identity", { identity: { ...namespace, path_token: "" } }),
      reply("btrbk", { exit: 0, output_base64: Buffer.from(dryRun).toString("base64") }),
      reply("btrbk", { exit: 0, output_base64: Buffer.from(schedule).toString("base64") }),
    ],
  });
const planned = (retention) => `$d=['schema'=>1,'name'=>'Home','source'=>${load(refOf(home))},'scope'=>['objects'=>[${load(refOf(home))}],'targets'=>[],'exclusions'=>[]],'timing'=>['frequency'=>'daily','timezone'=>'UTC'],'retention'=>${load(retention)},'targets'=>[],'cleanup'=>true,'enabled'=>false];
  $saved=btrdStateCas($ctx,'definitions','p1',0,$d);
  foreach([[${load(refOf(old))},$GLOBALS['btrd_test_now']-7200],[${load(refOf(latest))},$GLOBALS['btrd_test_now']-3600]]as[$ref,$created])btrdStateCas($ctx,'ownership',btrdObjectKey($ref),0,['schema'=>1,'ref'=>$ref,'source'=>$saved['source'],'managed'=>true,'kind'=>'snapshot','definition_id'=>'p1','created'=>$created]);`;

test("a saved definition with every Retain for at zero deletes nothing and says why", async () => {
  const plan = await scenario(planned(zero) + "return btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1],$ctx);", planning());
  assert.deepEqual(plan.delete, []);
  assert.ok(plan.warnings.some((warning) => warning.code === "RETENTION_REQUIRED"), JSON.stringify(plan.warnings));
});

test("the retention preview counts what a proposed retention would delete, without saving it", async () => {
  const proposed = { ...zero, daily: 1 };
  const out = await scenario(
    planned({ ...zero, daily: 7, minimum_hours: 24 }) +
      `$plan=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1,'retention'=>${load(proposed)}],$ctx);
      return ['delete'=>$plan['delete'],'stored'=>btrdStateRead($ctx,'definitions','p1')['retention']];`,
    planning(),
  );
  assert.deepEqual(out.delete.map((entry) => entry.ref.uuid), [old.uuid]);
  assert.equal(out.stored.minimum_hours, 24);
});

test("the retention preview counts with a proposed schedule, not with the cached look at the saved one", async () => {
  // One hour holds two of the newest snapshots every 30 minutes and none on the saved daily schedule.
  const twice = planning();
  twice.process_results.push(...twice.process_results);
  const out = await scenario(
    planned({ ...zero, daily: 1, frequent_minutes: 60 }) +
      `$now=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1],$ctx);
      $proposed=btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1,'timing'=>['frequency'=>'frequent','interval'=>30,'timezone'=>'UTC']],$ctx);
      try{btrdHttpRead('retention_plan',['id'=>'p1','revision'=>1,'timing'=>['frequency'=>'never','timezone'=>'UTC']],$ctx);$bad=null;}catch(BTRDException$e){$bad=$e->errorCode;}
      return ['saved'=>$now['delete'],'proposed'=>$proposed['delete'],'bad'=>$bad,'stored'=>btrdStateRead($ctx,'definitions','p1')['timing']['frequency']];`,
    twice,
  );
  assert.deepEqual(out.saved.map((entry) => entry.ref.uuid), [old.uuid]);
  assert.deepEqual(out.proposed, []);
  assert.deepEqual([out.bad, out.stored], ["INVALID_TIMING", "daily"]);
});

// ---- job history and SSH keys ----

test("expiry keeps jobs with recorded results that the manual button keeps", async () => {
  const out = await scenario(
    `$clock=$GLOBALS['btrd_test_now'];
    $job=static fn(array $retained)=>['schema'=>1,'type'=>'archive','state'=>'completed','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'created'=>$clock-90*86400,'updated'=>$clock-90*86400,'stages'=>[],'retained'=>$retained];
    btrdStateCas($ctx,'jobs','kept',0,$job([['path'=>'zip/a.zip','reason'=>'generated archive']]));
    btrdStateCas($ctx,'jobs','plain',0,$job([]));
    $scheduler=array_replace($ctx,['auth'=>['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'director-scheduler']]);
    btrdHttpMutation('preferences_save',['job_retention_days'=>7],$ctx);
    btrdHistoryExpire($scheduler);
    return array_column(btrdStateList($ctx,'jobs'),'id');`,
    fixture(),
  );
  assert.deepEqual(out, ["kept"]);
});

const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]);
const credential = { id: "c1", name: "Receiver", host: "127.0.0.1", port: 2222, user: "root", known_hosts: `[127.0.0.1]:2222 ssh-ed25519 ${blob.toString("base64")}\n`, private_key: "-----BEGIN OPENSSH PRIVATE KEY-----\nQUJD\n-----END OPENSSH PRIVATE KEY-----\n" };
const removal = `$saved=btrdCredentialWrite($ctx,${load(credential)});btrdCredentialFiles($ctx,'c1');
  $key=btrdStateDirectory($ctx,'ssh').'/c1.key';
  $remove=static function()use($ctx){try{$review=btrdCredentialRemoveReview($ctx,['id'=>'c1']);btrdCredentialRemove($ctx,['id'=>'c1','token'=>$review['token']]);return'removed';}catch(BTRDException$e){return$e->errorCode;}};`;

test("a failed key removal keeps the record, so removing again finishes the job", async () => {
  const out = await scenario(
    removal +
      `chmod($key,0644);$first=$remove();$record=btrdStateReadOptional($ctx,'credentials','c1')!==null;
      chmod($key,0600);$second=$remove();
      return ['first'=>$first,'record'=>$record,'second'=>$second,'key'=>file_exists($key)];`,
    fixture(),
  );
  assert.notEqual(out.first, "removed");
  assert.equal(out.record, true);
  assert.equal(out.second, "removed");
  assert.equal(out.key, false);
});

// The mutual exclusion itself needs real flock; the native ssh suite covers it.
test("a definition cannot start to use a key that was removed", async () => {
  const mount = { transport: "ssh", credential_id: "c1", credential_revision: 1, host: "127.0.0.1", port: 2222, user: "root", fingerprint: "SHA256:x", alias: "targets/r1" };
  const ref = { fsid, uuid: uuid(1), subvol_id: "256", path_token: "aG9tZQ", mount_identity: { mount_id: "31" } };
  const input = { name: "Offsite", kind: "replication", source: ref, scope: { objects: [ref], targets: [], exclusions: [] }, timing: { frequency: "daily", timezone: "UTC" }, retention: {}, targets: [{ id: "r1", type: "ssh", credential_id: "c1", credential_revision: 1, ref: { fsid: otherFsid, uuid: uuid(9), subvol_id: "256", path_token: "", mount_identity: mount } }], cleanup: false };
  const out = await scenario(
    removal +
      `$save=static function()use($ctx){try{btrdDefinitionSave($ctx,${load(input)});return'saved';}catch(BTRDException$e){return$e->errorCode;}};
      $removed=$remove();$orphan=$save();
      return ['removed'=>$removed,'orphan'=>$orphan,'definitions'=>count(btrdStateList($ctx,'definitions'))];`,
    fixture(),
  );
  assert.deepEqual(out, { removed: "removed", orphan: "CREDENTIAL_CHANGED", definitions: 0 });
});

test("a completed run with blocked old snapshot deletion carries a warning", async () => {
  const out = await scenario(
    `$job=static fn($id,$retention)=>btrdStateCas($ctx,'jobs',$id,0,['schema'=>1,'type'=>'replication','state'=>'completed','definition_id'=>'p1','scope'=>['objects'=>[],'targets'=>[],'exclusions'=>[]],'payload'=>[],'created'=>1,'updated'=>$id==='a'?3:2,'stages'=>[['name'=>'result','time'=>2,'verified'=>true,'objects'=>[],'evidence'=>['retention'=>$retention]]],'retained'=>[]]);
    $job('a',['blocked'=>true,'targets'=>[['id'=>'t','reachable'=>false,'code'=>'SSH_QUERY_FAILED']]]);
    $job('b',['blocked'=>false,'warnings'=>[],'targets'=>[]]);
    btrdStateCas($ctx,'definitions','p1',0,['schema'=>1,'name'=>'P','timing'=>['frequency'=>'daily','timezone'=>'UTC'],'targets'=>[]]);
    $rows=array_column(btrdHistory($ctx,[])['jobs'],null,'id');
    return ['a'=>$rows['a']['cleanup_warning']??null,'b'=>$rows['b']['cleanup_warning']??null,'last'=>btrdScheduledDefinitions($ctx)[0]['last_job']['warning']??null];`,
    fixture(),
  );
  assert.deepEqual(out, { a: "SSH_QUERY_FAILED", b: null, last: "SSH_QUERY_FAILED" });
});

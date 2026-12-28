import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { call, scenario } from "../php-runtime.mjs";
const helper = createHash("sha256").update("verified").digest("hex");
const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const rootUuid = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const snapUuid1 = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const snapUuid2 = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const mountIdentity = {
  boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  mount_id: "31",
  root_token: "L21udC9wb29s",
  device: "0:31",
};
const rootIdentity = {
  fsid,
  uuid: rootUuid,
  subvol_id: "5",
  ro: false,
  parent_uuid: null,
  received_uuid: null,
  mount_id: "31",
  path_token: "",
  ino: "256",
};
const fsRef = {
  kind: "filesystem",
  fsid,
  subvol_id: "5",
  mount_identity: mountIdentity,
};
const s1 = {
  fsid,
  uuid: snapUuid1,
  subvol_id: "256",
  path_token: "c25hcDE",
  mount_identity: mountIdentity,
};
const s2 = {
  fsid,
  uuid: snapUuid2,
  subvol_id: "257",
  path_token: "c25hcDI",
  mount_identity: mountIdentity,
};
const data = {
  fsid,
  uuid: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
  subvol_id: "300",
  path_token: "ZGF0YQ",
  mount_identity: mountIdentity,
};
const objectRow = (ref, ro, name) => ({
  uuid: ref.uuid,
  subvol_id: ref.subvol_id,
  path_token: ref.path_token,
  ro,
  name,
  parent_uuid: null,
  received_uuid: null,
  generation: "10",
  mount_id: "31",
  ino: "256",
});
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const auth = {
  authenticated: true,
  method: "POST",
  csrf_valid: true,
  session_id: "phase2-step2",
};
const fixture = (
  extra = [],
  subvolumes = [objectRow(s1, true, "snap1"), objectRow(s2, true, "snap2")],
) => ({
  settings: { native_helper: "/helper", helper_sha256: helper, auth },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
  },
  process_results: [
    reply("identity", { identity: rootIdentity }),
    reply("list", { identity: rootIdentity, complete: true, subvolumes, default_subvol_id: "5" }),
    ...extra,
  ],
});

test("delete-snapshots intent validates exact read-only snapshots of the selected filesystem", async () => {
  const ok = await call(
    "btrdApiIntent",
    [
      { $ctx: true },
      { action: "delete-snapshots", ref: fsRef, snapshot_uuids: [snapUuid1, snapUuid2, snapUuid1], explicit_foreign: true },
    ],
    fixture([
      reply("identity", { identity: rootIdentity }),
      reply("list", {
        identity: rootIdentity,
        complete: true,
        subvolumes: [
          objectRow(s1, true, "snap1"),
          objectRow(s2, true, "snap2"),
        ],
      }),
    ]),
  );
  assert.equal(ok.scope.objects.length, 2);
  assert.deepEqual(
    ok.scope.objects.map((ref) => ref.uuid),
    [snapUuid1, snapUuid2],
  );
  assert.equal(ok.request.ref.kind, "filesystem");
  assert.equal(ok.request.snapshots, undefined, "exact refs live in the scope, not in the bounded payload");
  assert.equal(ok.request.explicit_foreign, true);
  const notSnapshot = fixture(
    [
      reply("identity", { identity: rootIdentity }),
      reply("list", {
        identity: rootIdentity,
        complete: true,
        subvolumes: [
          objectRow(s1, true, "snap1"),
          objectRow(data, false, "data"),
        ],
      }),
    ],
    [objectRow(s1, true, "snap1"), objectRow(data, false, "data")],
  );
  await assert.rejects(
    call(
      "btrdApiIntent",
      [
        { $ctx: true },
        { action: "delete-snapshots", ref: fsRef, snapshot_uuids: [data.uuid] },
      ],
      notSnapshot,
    ),
    { code: "IDENTITY_CHANGED" },
  );
  const single = fixture(
    [
      reply("identity", { identity: rootIdentity }),
      reply("list", {
        identity: rootIdentity,
        complete: true,
        subvolumes: [objectRow(s1, true, "snap1")],
      }),
    ],
    [objectRow(s1, true, "snap1")],
  );
  await assert.rejects(
    call(
      "btrdApiIntent",
      [
        { $ctx: true },
        { action: "delete-snapshots", ref: fsRef, snapshot_uuids: [] },
      ],
      single,
    ),
    { code: "INVALID_SCOPE" },
  );
  const cross = fixture(
    [
      reply("identity", { identity: rootIdentity }),
      reply("list", {
        identity: rootIdentity,
        complete: true,
        subvolumes: [objectRow(s1, true, "snap1")],
      }),
    ],
    [objectRow(s1, true, "snap1")],
  );
  await assert.rejects(
    call(
      "btrdApiIntent",
      [
        { $ctx: true },
        {
          action: "delete-snapshots",
          ref: fsRef,
          snapshot_uuids: ["ffffffff-ffff-4fff-8fff-ffffffffffff"],
        },
      ],
      cross,
    ),
    { code: "IDENTITY_CHANGED" },
  );
});

test("delete-snapshots worker deletes every reviewed snapshot and verifies absence", async () => {
  const payload = {
    action: "delete-snapshots",
    ref: fsRef,
    explicit_foreign: false,
  };
  const scope = { objects: [s1, s2], targets: [], exclusions: [] };
  const f = fixture([
    reply("delete", { deleted_subvol_id: "256", deleted_uuid: snapUuid1 }),
    reply("delete", { deleted_subvol_id: "257", deleted_uuid: snapUuid2 }),
    reply("identity", { identity: rootIdentity }),
    reply("list", { identity: rootIdentity, complete: true, subvolumes: [] }),
  ]);
  const out = await scenario(
    `$payload=json_decode(${JSON.stringify(JSON.stringify(payload))},true);$scope=json_decode(${JSON.stringify(JSON.stringify(scope))},true);foreach($scope['objects']as$owned)btrdStateCas($ctx,'ownership',btrdObjectKey($owned),0,['schema'=>1,'ref'=>$owned,'managed'=>true,'protected'=>false,'kind'=>'snapshot']);$ctx['active_job']='j1';btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'delete-snapshots','state'=>'running','definition_revision'=>0,'scope'=>$scope,'payload'=>$payload,'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'delete-snapshots'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);$job=btrdStateRead($ctx,'jobs','j1');$result=btrdDeleteSnapshots($ctx,$job);return ['result'=>$result,'deleted'=>array_map(static fn($ref)=>$ref['uuid'],$result['evidence']['deleted'])];`,
    f,
  );
  assert.equal(out.result.ok, true);
  assert.equal(out.result.evidence.verified, true);
  assert.equal(out.result.evidence.count, 2);
  assert.deepEqual(out.deleted, [snapUuid1, snapUuid2]);
});

test("delete-snapshots still needs an explicit foreign review for unmanaged snapshots", async () => {
  const payload = {
    action: "delete-snapshots",
    ref: fsRef,
    explicit_foreign: false,
  };
  const scope = { objects: [s1], targets: [], exclusions: [] };
  const f = fixture([
    reply("identity", { identity: rootIdentity }),
    reply("list", {
      identity: rootIdentity,
      complete: true,
      subvolumes: [objectRow(s1, true, "snap1")],
    }),
  ]);
  const out = await scenario(
    `$payload=json_decode(${JSON.stringify(JSON.stringify(payload))},true);$scope=json_decode(${JSON.stringify(JSON.stringify(scope))},true);$ctx['active_job']='j1';btrdStateCas($ctx,'jobs','j1',0,['schema'=>1,'type'=>'delete-snapshots','state'=>'running','definition_revision'=>0,'scope'=>$scope,'payload'=>$payload,'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'delete-snapshots'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);$job=btrdStateRead($ctx,'jobs','j1');$result=btrdDeleteSnapshots($ctx,$job);return $result['ok']?'ACCEPTED':$result['code'];`,
    f,
  );
  assert.equal(out, "FOREIGN_REVIEW_REQUIRED");
});

test("definition_inspect returns scheduled evidence and refuses unknown IDs", async () => {
  const f = { settings: { auth } };
  const out = await scenario(
    `$source=json_decode('${JSON.stringify(s1)}',true);$definition=btrdDefinitionValidate(['name'=>'Nightly','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'timing'=>['timezone'=>'UTC','frequency'=>'daily','hour'=>3,'minute'=>0],'retention'=>['daily'=>7],'targets'=>[],'cleanup'=>true,'kind'=>'policy']);btrdStateCas($ctx,'definitions',$definition['id'],0,array_diff_key($definition,['id'=>1,'revision'=>1]));$row=btrdHttpRead('definition_inspect',['id'=>$definition['id']],$ctx);$missing=null;try{btrdHttpRead('definition_inspect',['id'=>'missing'],$ctx);}catch(BTRDException $e){$missing=$e->errorCode;}return ['id'=>$row['definition']['id'],'name'=>$row['definition']['name'],'cleanup'=>$row['definition']['cleanup'],'missing'=>$missing];`,
    f,
  );
  assert.equal(out.name, "Nightly");
  assert.equal(out.cleanup, true);
  assert.equal(out.missing, "DEFINITION_NOT_FOUND");
  await assert.rejects(
    call(
      "btrdHttpRead",
      ["definition_inspect", { id: "bad id" }, { $ctx: true }],
      f,
    ),
    { code: "INVALID_INPUT" },
  );
});

test("definition delete requires a reviewed exact revision and removes only the definition record", async () => {
  const f = { settings: { auth } };
  const out = await scenario(
    `$source=json_decode('${JSON.stringify(s1)}',true);$d=btrdDefinitionValidate(['name'=>'Nightly','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'timing'=>['timezone'=>'UTC','frequency'=>'daily','hour'=>3,'minute'=>0],'retention'=>['daily'=>7],'targets'=>[],'cleanup'=>false,'kind'=>'policy']);$d=btrdStateCas($ctx,'definitions',$d['id'],0,array_diff_key($d,['id'=>1,'revision'=>1]));$review=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete']);$first=btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete','token'=>$review['token']]);$remaining=btrdStateList($ctx,'definitions');$missing=null;try{btrdStateRead($ctx,'definitions',$d['id']);}catch(BTRDException $e){$missing=$e->errorCode;}$replay=null;try{btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete','token'=>$review['token']]);}catch(BTRDException $e){$replay=$e->errorCode;}return ['first'=>$first,'remaining'=>count($remaining),'missing'=>$missing,'replay'=>$replay];`,
    f,
  );
  assert.equal(out.first.deleted, true);
  assert.equal(out.remaining, 0);
  assert.equal(out.missing, "STATE_NOT_FOUND");
  assert.notEqual(out.replay, null);
  const busy = await scenario(
    `$source=json_decode('${JSON.stringify(s1)}',true);$d=btrdDefinitionValidate(['name'=>'Nightly','source'=>$source,'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'timing'=>['timezone'=>'UTC','frequency'=>'daily','hour'=>3,'minute'=>0],'retention'=>['daily'=>7],'targets'=>[],'cleanup'=>false,'kind'=>'policy']);$d=btrdStateCas($ctx,'definitions',$d['id'],0,array_diff_key($d,['id'=>1,'revision'=>1]));btrdStateCas($ctx,'jobs','busy',0,['schema'=>1,'type'=>'snapshot','state'=>'queued','definition_revision'=>0,'definition_id'=>$d['id'],'scope'=>['objects'=>[$source],'targets'=>[],'exclusions'=>[]],'payload'=>[],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'snapshot'],'owner'=>'session:test','created'=>1,'updated'=>1,'stages'=>[],'retained'=>[]]);$review=btrdDefinitionReview($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete']);$code=null;try{btrdDefinitionControl($ctx,['id'=>$d['id'],'revision'=>$d['revision'],'action'=>'delete','token'=>$review['token']]);}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'remaining'=>count(btrdStateList($ctx,'definitions'))];`,
    f,
  );
  assert.deepEqual(busy, { code: "DEFINITION_BUSY", remaining: 1 });
});

test("state delete refuses a stale revision and keeps the record", async () => {
  const out = await scenario(
    `btrdStateCas($ctx,'definitions','record',0,['schema'=>1,'name'=>'Keep']);$code=null;try{btrdStateDelete($ctx,'definitions','record',9);}catch(BTRDException $e){$code=$e->errorCode;}return ['code'=>$code,'exists'=>btrdStateReadOptional($ctx,'definitions','record')!==null];`,
  );
  assert.deepEqual(out, { code: "STATE_CONFLICT", exists: true });
});

test("snapshot browse hides dot files by default and includes them only when asked", async () => {
  const root = {
    fsid,
    uuid: rootUuid,
    subvol_id: "5",
    ro: false,
    parent_uuid: null,
    received_uuid: null,
    mount_id: "31",
    path_token: "",
    ino: "256",
  };
  const object = {
    fsid,
    uuid: snapUuid1,
    subvol_id: "256",
    path_token: "c25hcDE",
    name: "snap1",
    ro: true,
    parent_uuid: rootUuid,
    received_uuid: null,
    generation: "12",
    send_transid: "0",
    receive_transid: "0",
  };
  const ref = { ...s1 };
  const entries = [
    {
      path_token: "LmhpZGRlbg",
      type: "file",
      size: 1,
      mtime: 1,
      name: ".hidden",
    },
    {
      path_token: "dmlzaWJsZQ",
      type: "file",
      size: 2,
      mtime: 2,
      name: "visible",
    },
  ];
  const f = {
    settings: { native_helper: "/helper", helper_sha256: helper, auth },
    files: {
      "/helper": "verified",
      "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
    },
    process_results: [
      reply("identity", { identity: root }),
      reply("list", { identity: root, complete: true, subvolumes: [object] }),
      reply("browse", { complete: true, entries }),
      reply("identity", { identity: root }),
      reply("list", { identity: root, complete: true, subvolumes: [object] }),
      reply("browse", { complete: true, entries }),
    ],
  };
  const hidden = await call(
    "btrdHttpRead",
    ["files", { ref, path_token: "", offset: 0, limit: 10 }, { $ctx: true }],
    f,
  );
  assert.deepEqual(
    hidden.entries.map((entry) => entry.name),
    ["visible"],
  );
  assert.equal(hidden.total, 1);
  const all = await call(
    "btrdHttpRead",
    [
      "files",
      { ref, path_token: "", offset: 0, limit: 10, hidden: true },
      { $ctx: true },
    ],
    {
      ...f,
      process_results: f.process_results.map((entry) =>
        entry.operation === "browse"
          ? { ...entry, data: { complete: true, entries } }
          : entry,
      ),
    },
  );
  assert.deepEqual(
    all.entries.map((entry) => entry.name),
    [".hidden", "visible"],
  );
  await assert.rejects(
    call("btrdExplore", [{ $ctx: true }, ref, { hidden: "yes" }], {
      ...f,
      process_results: [
        reply("identity", { identity: root }),
        reply("list", { identity: root, complete: true, subvolumes: [object] }),
      ],
    }),
    { code: "INVALID_INPUT" },
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { call, scenario } from "../php-runtime.mjs";
const helper = createHash("sha256").update("verified").digest("hex");
const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  uuid = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  snap = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const mountIdentity = {
  boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  mount_id: "31",
  root_token: "L21udC9wb29s",
  device: "0:31",
};
const root = {
  fsid,
  uuid,
  subvol_id: "5",
  ro: false,
  parent_uuid: null,
  received_uuid: null,
  mount_id: "31",
  path_token: "",
  ino: "256",
};
const object = {
  ...root,
  uuid: snap,
  subvol_id: "256",
  path_token: "c25hcA",
  name: "snap",
  ro: true,
  parent_uuid: uuid,
  received_uuid: null,
  generation: "12",
  send_transid: "0",
  receive_transid: "0",
};
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const failReply = (operation, code) => ({
  schema: 1,
  operation,
  ok: false,
  error: { code, message: "fixture refusal" },
});
const fsRef = {
  kind: "filesystem",
  fsid,
  subvol_id: "5",
  mount_identity: mountIdentity,
};
const objectRef = {
  fsid,
  uuid: snap,
  subvol_id: "256",
  path_token: "c25hcA",
  mount_identity: mountIdentity,
};
const auth = {
  authenticated: true,
  method: "POST",
  csrf_valid: true,
  session_id: "phase2-ui",
};
const fixture = (extra = [], list = [object]) => ({
  settings: { native_helper: "/helper", helper_sha256: helper, auth },
  files: {
    "/helper": "verified",
    "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
  },
  process_results: [
    reply("identity", { identity: root }),
    reply("list", { identity: root, complete: true, subvolumes: list }),
    ...extra,
  ],
});

test("quota_state exposes validated state and qgroups only when accounting is consistent", async () => {
  const groups = [
    {
      id: "0/256",
      referenced: "18446744073709551615",
      exclusive: "4096",
      max_referenced: null,
      max_exclusive: "1073741824",
    },
  ];
  const consistent = await call(
    "btrdHttpRead",
    ["quota_state", { ref: fsRef, live: true }, { $ctx: true }],
    fixture([
      reply("quota-state", {
        enabled: true,
        consistent: true,
        rescan_running: false,
        groups,
      }),
    ]),
  );
  assert.equal(consistent.known, true);
  assert.equal(consistent.fsid, fsid);
  assert.deepEqual(consistent.state, {
    enabled: true,
    consistent: true,
    rescan_running: false,
  });
  assert.equal(consistent.groups_included, true);
  assert.deepEqual(consistent.groups, groups);
  assert.equal(typeof consistent.observed_at, "number");
  const inconsistent = await call(
    "btrdHttpRead",
    ["quota_state", { ref: fsRef, live: true }, { $ctx: true }],
    fixture([
      reply("quota-state", {
        enabled: true,
        consistent: false,
        rescan_running: false,
        groups: [],
      }),
    ]),
  );
  assert.equal(inconsistent.known, true);
  assert.equal(inconsistent.groups_included, false);
  assert.equal("groups" in inconsistent, false);
  assert.deepEqual(inconsistent.state, {
    enabled: true,
    consistent: false,
    rescan_running: false,
  });
  const disabled = await call(
    "btrdHttpRead",
    ["quota_state", { ref: fsRef, live: true }, { $ctx: true }],
    fixture([
      reply("quota-state", {
        enabled: false,
        consistent: true,
        rescan_running: false,
        groups: [],
      }),
    ]),
  );
  assert.equal(disabled.groups_included, false);
  assert.deepEqual(disabled.state, {
    enabled: false,
    consistent: true,
    rescan_running: false,
  });
});
test("quota_state keeps unknown states honest and rejects malformed qgroup rows", async () => {
  const unknown = await call(
    "btrdHttpRead",
    ["quota_state", { ref: fsRef, live: true }, { $ctx: true }],
    fixture([failReply("quota-state", "QUOTA_STATE_UNKNOWN")]),
  );
  assert.deepEqual(
    { known: unknown.known, reason: unknown.reason },
    { known: false, reason: "QUOTA_STATE_UNKNOWN" },
  );
  assert.equal("state" in unknown, false);
  assert.equal("groups" in unknown, false);
  const malformed = await call(
    "btrdHttpRead",
    ["quota_state", { ref: fsRef, live: true }, { $ctx: true }],
    fixture([
      reply("quota-state", {
        enabled: true,
        consistent: true,
        rescan_running: false,
        groups: [
          {
            id: "0/256",
            referenced: "12x",
            exclusive: "1",
            max_referenced: null,
            max_exclusive: null,
          },
        ],
      }),
    ]),
  );
  assert.equal(malformed.known, false);
  assert.equal(malformed.reason, "QGROUPS_INCOMPLETE");
  assert.equal("state" in malformed, false);
  await assert.rejects(
    call(
      "btrdHttpRead",
      ["quota_state", { ref: fsRef, extra: 1 }, { $ctx: true }],
      fixture(),
    ),
    { code: "INVALID_INPUT" },
  );
});
test("files read passes search, sort, direction, offset, limit and type without a page remap", async () => {
  const entries = [
    { path_token: "YQ", type: "file", size: 1, mtime: 1, name: "a" },
    { path_token: "Yg", type: "directory", size: 0, mtime: 2, name: "b" },
    { path_token: "Yw", type: "file", size: 3, mtime: 3, name: "c" },
  ];
  const page = await call(
    "btrdHttpRead",
    [
      "files",
      {
        ref: objectRef,
        path_token: "",
        search: "",
        sort: "size",
        direction: "desc",
        offset: 1,
        limit: 1,
        type: "file",
      },
      { $ctx: true },
    ],
    fixture([reply("browse", { complete: true, entries })]),
  );
  assert.equal(page.total, 2);
  assert.equal(page.offset, 1);
  assert.equal(page.limit, 1);
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].name, "a");
  const dirs = await call(
    "btrdHttpRead",
    [
      "files",
      {
        ref: objectRef,
        path_token: "",
        offset: 0,
        limit: 10,
        type: "directory",
      },
      { $ctx: true },
    ],
    fixture([reply("browse", { complete: true, entries })]),
  );
  assert.deepEqual(
    dirs.entries.map((e) => e.name),
    ["b"],
  );
  assert.equal(dirs.total, 1);
  const legacy = await call(
    "btrdHttpRead",
    ["files", { ref: objectRef, path_token: "", page: 0 }, { $ctx: true }],
    fixture([reply("browse", { complete: true, entries })]),
  );
  assert.equal(legacy.limit, 100);
  assert.equal(legacy.total, 3);
});
test("inventory carries subvolume otime and Director protection without changing legacy payloads", async () => {
  const withOtime = { ...object, otime: { sec: 1766232000, nsec: 500 } };
  const legacy = await call(
    "btrdInventory",
    [{ $ctx: true }],
    fixture([], [object]),
  );
  assert.equal(legacy.complete, true);
  assert.equal(legacy.filesystems[0].subvolumes[0].otime, null);
  assert.equal(legacy.filesystems[0].subvolumes[0].protected, false);
  assert.equal(legacy.filesystems[0].subvolumes[0].managed, false);
  const fresh = await scenario(
    `$inventory=btrdInventory($ctx);return $inventory['filesystems'][0]['subvolumes'][0];`,
    fixture([], [withOtime]),
  );
  assert.deepEqual(fresh.otime, { sec: 1766232000, nsec: 500 });
  assert.equal(fresh.protected, false);
  const owned = await scenario(
    `$row=btrdInventory($ctx)['filesystems'][0]['subvolumes'][0];btrdStateCas($ctx,'ownership',btrdObjectKey($row['ref']),0,['schema'=>1,'ref'=>$row['ref'],'managed'=>true,'protected'=>true,'kind'=>'snapshot','definition_id'=>'p1']);$out=btrdInventory($ctx)['filesystems'][0]['subvolumes'][0];return['protected'=>$out['protected'],'managed'=>$out['managed'],'kind'=>$out['managed_kind'],'definition'=>$out['definition_id']];`,
    fixture([
      reply("identity", { identity: root }),
      reply("list", {
        identity: root,
        complete: true,
        subvolumes: [withOtime],
      }),
      reply("identity", { identity: root }),
      reply("list", {
        identity: root,
        complete: true,
        subvolumes: [withOtime],
      }),
    ]),
  );
  assert.deepEqual(owned, {
    protected: true,
    managed: true,
    kind: "snapshot",
    definition: "p1",
  });
});

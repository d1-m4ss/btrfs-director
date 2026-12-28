import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scenario } from "../php-runtime.mjs";

// The tree rule in BTRDWorkspace.js depends on this: a clone is a writable subvolume outside
// the snapshot namespace, so it must stay visible there.
const helper = createHash("sha256").update("verified").digest("hex");
const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const sourceUuid = "cccccccc-cccc-4ccc-8ccc-000000000001";
const cloneUuid = "cccccccc-cccc-4ccc-8ccc-000000000002";
const token = (text) => Buffer.from(text).toString("base64url");
const rootIdentity = { fsid, uuid: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", subvol_id: "5", ro: false, mount_id: "31", path_token: "", ino: "256" };
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const snapshot = { uuid: sourceUuid, subvol_id: "300", path_token: token(".btrfs-director/snapshots/manual/apps-before"), ro: true, parent_uuid: null, received_uuid: null, generation: "10", mount_id: "31", ino: "256" };
const listing = [reply("identity", { identity: rootIdentity }), reply("list", { identity: rootIdentity, complete: true, subvolumes: [snapshot] })];
const directory = (alias, relative, subvolId) =>
  reply("mkdir-private", { alias, identity: { fsid, uuid: rootIdentity.uuid, subvol_id: subvolId, mount_id: "31", ino: "700", path_token: token(`/mnt/pool/${relative}`) } });
const created = { uuid: cloneUuid, subvol_id: "301", ro: false };

test("a clone is created writable in the receives namespace, outside the snapshot namespace", async () => {
  const out = await scenario(
    `$inventory=btrdInventory($ctx);$ref=$inventory['filesystems'][0]['subvolumes'][0]['ref'];
    $job=['schema'=>1,'type'=>'clone','state'=>'running','definition_id'=>null,'definition_revision'=>null,'scope'=>['objects'=>[$ref],'targets'=>[],'exclusions'=>[]],'payload'=>['name'=>'apps-copy'],'request_id'=>'r','request_hash'=>'h','authorization'=>['kind'=>'review','action'=>'clone','binding'=>'b'],'progress'=>0,'stages'=>[],'retained'=>[],'owner'=>'review:test','created'=>1,'updated'=>1];
    $saved=btrdStateCas($ctx,'jobs','j1',0,$job);$ctx['active_job']='j1';
    $result=btrdSubvolumeApply($ctx,'clone',$saved,$job['payload']);$clone=$result['evidence']['objects'][0];
    return ['verified'=>$result['evidence']['verified'],'path'=>btrdPathTokenDecode($clone['path_token']),'kind'=>btrdStateRead($ctx,'ownership',btrdObjectKey($clone))['kind'],'calls'=>array_map(static fn($call)=>json_encode($call),$GLOBALS['btrd_test_calls'])];`,
    {
      settings: { native_helper: "/helper", helper_sha256: helper },
      files: { "/helper": "verified", "/proc/self/mountinfo": "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n" },
      process_results: [
        ...listing,
        ...listing,
        directory("targets/manual", ".btrfs-director/receives/manual", "400"),
        directory("snapshots/staging", ".btrfs-director/snapshots/staging", "401"),
        reply("identity", { identity: { fsid, uuid: rootIdentity.uuid, subvol_id: "5", mount_id: "31", ino: "900", path_token: token("/state") } }),
        reply("subvolume-snapshot", { identity: created }),
        reply("identity", { identity: { fsid, ...created } }),
      ],
    },
  );
  assert.equal(out.verified, true);
  assert.equal(out.path, ".btrfs-director/receives/manual/apps-copy");
  assert.equal(out.kind, "clone");
  const native = out.calls.filter((call) => call.includes("subvolume-snapshot"));
  assert.equal(native.length, 1);
  assert.match(native[0], /\\"writable\\":true/);
});

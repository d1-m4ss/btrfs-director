// Read models behind the ZFS Director parity screens, and removing an unused SSH key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { call, scenario } from "../php-runtime.mjs";

const key = Buffer.concat([
  Buffer.from([0, 0, 0, 11]),
  Buffer.from("ssh-ed25519"),
  Buffer.from([0, 0, 0, 32]),
  Buffer.alloc(32, 1),
]).toString("base64");
const credential = {
  id: "backup",
  name: "Backup",
  host: "backup.example.test",
  port: 22,
  user: "btrd",
  known_hosts: "backup.example.test ssh-ed25519 " + key,
  private_key:
    "-----BEGIN OPENSSH PRIVATE KEY-----\n" +
    Buffer.alloc(120, 1).toString("base64") +
    "\n-----END OPENSSH PRIVATE KEY-----\n",
};
const auth = {
  authenticated: true,
  method: "POST",
  csrf_valid: true,
  session_id: "parity",
};
const php = (value) => `json_decode('${JSON.stringify(value)}',true)`;
const saved = `btrdCredentialWrite($ctx,${php(credential)});`;
const definition = (id, name) =>
  `btrdStateCas($ctx,'definitions','${id}',0,['schema'=>1,'kind'=>'replication','name'=>'${name}','enabled'=>false,'timing'=>['frequency'=>'daily','interval'=>1,'minute'=>0,'hour'=>3,'weekday'=>1,'day'=>1,'month'=>1,'timezone'=>'UTC'],'targets'=>[['id'=>'t1','type'=>'ssh','credential_id'=>'backup']]]);`;

test("the SSH key list says which replication uses each key", async () => {
  const out = await scenario(
    saved +
      definition("r1", "Offsite documents") +
      `return btrdHttpRead('credentials',[],$ctx);`,
    { settings: { auth } },
  );
  assert.deepEqual(out[0].used_by, ["Offsite documents"]);
  assert.equal(out[0].private_key, undefined);
});

test("an unused SSH key is removed only through its own one-use review", async () => {
  const out = await scenario(
    saved +
      `btrdCredentialFiles($ctx,'backup');
      $review=btrdHttpMutation('credential_remove_review',['id'=>'backup'],$ctx);
      btrdHttpMutation('credential_remove',['id'=>'backup','token'=>$review['token']],$ctx);
      $again=null;try{btrdHttpMutation('credential_remove',['id'=>'backup','token'=>$review['token']],$ctx);}catch(BTRDException $e){$again=$e->errorCode;}
      $dir=btrdStateDirectory($ctx,'ssh');
      return ['summary'=>$review['summary'],'left'=>btrdStateList($ctx,'credentials'),'key'=>file_exists($dir.'/backup.key'),'known'=>file_exists($dir.'/backup.known_hosts'),'again'=>$again];`,
    { settings: { auth } },
  );
  assert.equal(out.summary.name, "Backup");
  assert.equal(out.summary.private_key, undefined);
  assert.deepEqual(out.left, []);
  assert.equal(out.key, false);
  assert.equal(out.known, false);
  assert.ok(out.again);
});

test("a used SSH key is refused at review and at confirm", async () => {
  const out = await scenario(
    saved +
      `$review=btrdCredentialRemoveReview($ctx,['id'=>'backup']);` +
      definition("r1", "Offsite documents") +
      `$codes=[];foreach([fn()=>btrdCredentialRemove($ctx,['id'=>'backup','token'=>$review['token']]),fn()=>btrdCredentialRemoveReview($ctx,['id'=>'backup'])]as$try){try{$try();$codes[]='removed';}catch(BTRDException $e){$codes[]=$e->errorCode;}}
      return ['codes'=>$codes,'left'=>count(btrdStateList($ctx,'credentials'))];`,
    { settings: { auth } },
  );
  assert.deepEqual(out.codes, ["CREDENTIAL_IN_USE", "CREDENTIAL_IN_USE"]);
  assert.equal(out.left, 1);
});

test("a key save review cannot remove a key", async () => {
  await assert.rejects(
    scenario(
      saved +
        `$review=btrdCredentialReview($ctx,${php(credential)});return btrdCredentialRemove($ctx,['id'=>'backup','token'=>$review['token']]);`,
      { settings: { auth } },
    ),
    /Review|review|confirmation/,
  );
});

test("definitions carry their last run and last completed run", async () => {
  const job = (id, state, updated) =>
    `btrdStateCas($ctx,'jobs','${id}',0,['schema'=>1,'type'=>'replication','state'=>'${state}','definition_id'=>'r1','created'=>${updated - 5},'updated'=>${updated}]);`;
  const out = await scenario(
    definition("r1", "Offsite") +
      definition("r2", "Never ran") +
      job("old", "completed", 1000) +
      job("new", "failed", 2000) +
      `return btrdHttpRead('definitions',[],$ctx);`,
    { settings: { auth } },
  );
  const byId = Object.fromEntries(out.map((row) => [row.id, row]));
  assert.deepEqual(byId.r1.last_job, {
    id: "new",
    state: "failed",
    created: 1995,
    updated: 2000,
  });
  assert.equal(byId.r1.last_completed, 1000);
  assert.equal(byId.r2.last_job, null);
  assert.equal(byId.r2.last_completed, null);
});

const fsid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const uuid = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const child = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const root = {
  fsid,
  uuid,
  subvol_id: "5",
  ro: false,
  mount_id: "31",
  path_token: "",
};
const object = {
  ...root,
  uuid: child,
  subvol_id: "256",
  path_token: Buffer.from("data").toString("base64url"),
  name: "data",
};
const ref = {
  fsid,
  uuid: child,
  subvol_id: "256",
  path_token: object.path_token,
  mount_identity: {
    boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
    mount_id: "31",
    root_token: "L21udC9wb29s",
    device: "0:31",
  },
};
const reply = (operation, data) => ({ schema: 1, operation, ok: true, data });
const entry = (name, type, boundary = false) => ({
  path_token: Buffer.from(name).toString("base64url"),
  type,
  boundary,
});

test("the folder list holds ordinary directories only", async () => {
  const out = await call(
    "btrdHttpRead",
    ["directories", { ref }, { $ctx: true }],
    {
      settings: {
        native_helper: "/helper",
        helper_sha256: createHash("sha256").update("verified").digest("hex"),
        auth,
      },
      files: {
        "/helper": "verified",
        "/proc/self/mountinfo":
          "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
      },
      process_results: [
        reply("identity", { identity: root }),
        reply("list", { complete: true, subvolumes: [object] }),
        reply("browse", {
          complete: true,
          entries: [
            entry("media", "directory"),
            entry("Documents", "directory"),
            entry("nested-subvolume", "directory", true),
            entry(".btrd-create-x", "directory"),
            entry(".btrfs-director", "directory"),
            entry("notes.txt", "file"),
            entry("link", "symlink"),
          ],
        }),
      ],
    },
  );
  assert.deepEqual(out.directories, ["Documents", "media"]);
  assert.equal(out.complete, true);
});

test("the pool root has a folder list too", async () => {
  const ref = {
    kind: "filesystem",
    fsid: root.fsid,
    subvol_id: root.subvol_id,
    mount_identity: {
      boot_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      mount_id: root.mount_id,
      root_token: Buffer.from("/mnt/pool").toString("base64url"),
      device: "0:31",
    },
  };
  const out = await call(
    "btrdHttpRead",
    ["directories", { ref }, { $ctx: true }],
    {
      settings: {
        native_helper: "/helper",
        helper_sha256: createHash("sha256").update("verified").digest("hex"),
        auth,
      },
      files: {
        "/helper": "verified",
        "/proc/self/mountinfo":
          "31 1 0:31 / /mnt/pool rw - btrfs /dev/vdb rw\n",
      },
      process_results: [
        reply("identity", { identity: root }),
        reply("list", { complete: true, subvolumes: [object] }),
        reply("browse", {
          complete: true,
          entries: [entry("appdata", "directory")],
        }),
      ],
    },
  );
  assert.deepEqual(out.directories, ["appdata"]);
});

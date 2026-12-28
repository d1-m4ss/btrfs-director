// S13: the replication form offers the send stream, Jobs show which one was used and the destination checks.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const credential = { id: "cred-1", name: "Backup box", host: "192.0.2.9", fingerprint: "SHA256:x" };
const job = {
  id: "r1",
  revision: 4,
  kind: "replication",
  name: "Offsite",
  source,
  enabled: false,
  cleanup: false,
  targets: [{ id: "remote", type: "ssh", credential_id: "cred-1", ref: { fsid: "b", mount_identity: { host: "192.0.2.9" } } }],
  timing: { frequency: "daily", hour: 2, minute: 5, timezone: "UTC" },
  retention: { daily: 30 },
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const rows = (doc) =>
  Object.fromEntries([...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
async function page(t, section, handler) {
  const view = setup(inventory, handler);
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, section);
  return view;
}
const saved = (calls) => calls.filter((call) => call.action === "definition_save").at(-1).payload;

test("the form offers the stream, reviews it and saves it; the saved one is shown", async (t) => {
  const stored = { ...job, send_stream: "compressed" };
  const { doc, calls } = await page(t, "Replication", (action) => {
    if (action === "definitions") return [stored];
    if (action === "credentials") return [credential];
    if (action === "definition_save") return { ...stored, revision: 5 };
  });
  assert.match(doc.querySelector(".btrd-protection-inspector").textContent, /Send streamVersion 2 with compressed data/);
  await click(button(doc, "Edit"));
  await flush(20);
  const select = input(doc, "send_stream");
  assert.deepEqual([...select.options].map((o) => o.textContent), ["Version 1", "Version 2", "Version 2 with compressed data"]);
  assert.equal(select.value, "compressed");
  assert.match(dialog(doc).textContent, /Version 2 needs kernel and btrfs-progs 6\.0 or later on this server and on the receiver\. Otherwise version 1 is sent and the job says why\./);
  select.value = "v1";
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  await click(button(doc, "Review definition"));
  await flush(30);
  assert.equal(rows(doc)["Send stream"], "Version 1");
  await click(button(doc, "Save changes"));
  await flush(20);
  assert.equal(saved(calls).send_stream, "v1");
});

const checks = (states) =>
  ["IDENTITY_INCOMPLETE", "RECEIVE_WRITABLE", "RECEIVED_UUID_MISMATCH", "TRANSFER_INCOMPLETE", "READBACK_REQUIRED", "MANIFEST_MISMATCH", "TARGET_IDENTITY_CHANGED"].map((code, i) => ({ code, state: states[i] }));
const done = {
  id: "j1",
  type: "replication",
  definition_id: "r1",
  state: "completed",
  created: 1766000000,
  updated: 1766000100,
  scope: { objects: [source], targets: [], exclusions: [] },
  stages: [
    { name: "target-intent", time: 1766000010, evidence: { target_id: "remote", send_stream: { requested: "compressed", used: "v1", reason: "Receiver: btrfs-progs 6.0+ required" } } },
    {
      name: "receive-verified",
      time: 1766000050,
      verified: true,
      evidence: {
        target_id: "remote",
        proof: { checks: checks(Array(7).fill("passed")) },
        receive_verification: { evidence: { transaction: { source_url: "/btrd/snapshots/r1/btrd_r1.20261226T0100+0000" } } },
      },
    },
  ],
};
const refused = {
  ...done,
  id: "j2",
  state: "failed",
  stages: [],
  children: [
    {
      id: "remote",
      verified: false,
      code: "TARGET_IDENTITY_CHANGED",
      send_stream: { requested: "v2", used: "v2", reason: "" },
      receive_checks: { snapshot: "btrd_r1.20261226T0200+0000", checks: checks([...Array(6).fill("passed"), "failed"]) },
    },
  ],
};

test("a job lists the destination checks of each copy and the stream it used", async (t) => {
  const { doc } = await page(t, "Jobs", (action) => {
    if (action === "definitions") return [job];
    if (action === "credentials") return [credential];
    if (action === "jobs") return { active: [], jobs: [done, refused], running: 0, total: 2 };
  });
  const body = (id) => doc.querySelector('.btrd-job[data-job-id="' + id + '"] .btrd-job-body');
  assert.match(body("j1").textContent, /Send stream to SSH [^:]*: version 1 — Receiver: btrfs-progs 6\.0\+ required/);
  const ok = body("j1").querySelector(".btrd-receive-checks");
  assert.match(ok.querySelector("summary").textContent, /^Destination checks · btrd_r1\.20261226T0100\+0000 → .+: 7 of 7 passed$/);
  assert.equal(ok.open, false);
  assert.deepEqual([...ok.querySelectorAll("li")].map((li) => li.textContent), [
    "✓ Source and copy are identified",
    "✓ Source and copy are read-only",
    "✓ The copy records this source as its origin",
    "✓ This snapshot was sent completely",
    "✓ The copy is new and was read back after the transfer",
    "✓ File contents compared with the source",
    "✓ The copy is in the reviewed receiver",
  ]);
  const bad = body("j2").querySelector(".btrd-receive-checks");
  assert.match(bad.querySelector("summary").textContent, /: 6 of 7 passed, 1 failed$/);
  assert.equal(bad.open, true);
  assert.equal([...bad.querySelectorAll("li")].at(-1).textContent, "✗ Failed: The copy is in the reviewed receiver");
  assert.match(body("j2").textContent, /Send stream to SSH [^:]*: version 2(?! with)/);
});

test("a run of more than 20 copies says how many are not listed", async (t) => {
  const many = { ...done, id: "j3", stages: Array(23).fill(done.stages.find((stage) => stage.name === "receive-verified")) };
  const { doc } = await page(t, "Jobs", (action) => {
    if (action === "definitions") return [job];
    if (action === "credentials") return [credential];
    if (action === "jobs") return { active: [], jobs: [many, done], running: 0, total: 2 };
  });
  const body = (id) => doc.querySelector('.btrd-job[data-job-id="' + id + '"] .btrd-job-body');
  assert.equal(body("j3").querySelectorAll(".btrd-receive-checks").length, 20);
  assert.match(body("j3").textContent, /3 more copies are not listed here\./);
  assert.doesNotMatch(body("j1").textContent, /not listed/);
});

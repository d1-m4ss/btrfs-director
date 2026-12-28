// R-12: the bandwidth limit of a replication, and what the preview says about R-08.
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
  bandwidth: "5m",
  targets: [{ id: "remote", type: "ssh", credential_id: "cred-1", ref: { fsid: "b", mount_identity: { host: "192.0.2.9" } } }],
  timing: { frequency: "daily", hour: 2, minute: 5, timezone: "UTC" },
  retention: { daily: 30 },
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const rows = (doc) =>
  Object.fromEntries([...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
async function page(t, handler) {
  const view = setup(inventory, (action, payload) => {
    if (action === "definitions") return [job];
    if (action === "credentials") return [credential];
    return handler?.(action, payload);
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Replication");
  return view;
}
async function review(doc) {
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  await click(button(doc, "Review definition"));
  await flush(30);
}

test("the form shows the saved limit, refuses a wrong one and saves a cleared one", async (t) => {
  const { doc, calls } = await page(t, (action) => (action === "definition_save" ? { ...job, revision: 5 } : undefined));
  assert.match(doc.querySelector(".btrd-protection-inspector").textContent, /Bandwidth limit5m/);
  await click(button(doc, "Edit"));
  await flush(20);
  const limit = input(doc, "bandwidth");
  assert.equal(limit.closest(".btrd-field").querySelector("label, span").textContent, "Bandwidth limit (native units, e.g. 5m)");
  assert.equal(limit.value, "5m");
  limit.value = "5 MB/s";
  await review(doc);
  assert.equal(dialog(doc).querySelector('[role="alert"]').textContent, "Choose a supported bandwidth limit.");
  assert.equal(button(doc, "Save changes"), undefined);
  limit.value = "";
  await click(button(doc, "Review definition"));
  await flush(30);
  assert.equal(rows(doc)["Bandwidth limit"], "No limit");
  await click(button(doc, "Save changes"));
  await flush(20);
  assert.equal(calls.filter((call) => call.action === "definition_save").at(-1).payload.bandwidth, "");
});

test("the preview names the unfinished copy a run removes", async (t) => {
  const { doc } = await page(t, (action) =>
    action === "replication_preview"
      ? { ok: true, blockers: [], targets: [{ id: "remote", label: "Backup box", unfinished: [{ uuid: "u1", name: "/mnt/b/.btrd/btrd_r1.20261226T0100+0000" }] }] }
      : undefined,
  );
  await click(button(doc, "Run now"));
  await flush(30);
  assert.match(dialog(doc).textContent, /An unfinished copy left by an interrupted run will be removed and sent again: \/mnt\/b\/\.btrd\/btrd_r1\.20261226T0100\+0000/);
});

test("a blocking snapshot says why it blocks", async (t) => {
  const { doc } = await page(t, (action) =>
    action === "replication_preview"
      ? { ok: false, targets: [], blockers: [{ target_label: "Backup box", code: "RECEIVER_PARENT_UNVERIFIED", message: "Blocked.", snapshots: [{ uuid: "u1", name: "btrd_r1.20261226", reason: "Director cannot remove it over SSH." }] }] }
      : undefined,
  );
  await click(button(doc, "Run now"));
  await flush(30);
  assert.equal(dialog(doc).querySelector(".btrd-warning-list li").textContent, "btrd_r1.20261226 — Director cannot remove it over SSH.");
});

test("a run that removed an unfinished copy says so, and its stages have words", async (t) => {
  const done = {
    id: "j1",
    type: "replication",
    definition_id: "r1",
    state: "completed",
    warning: "UNFINISHED_COPY_REMOVED",
    created: 1766000000,
    updated: 1766000100,
    scope: { objects: [source], targets: [], exclusions: [] },
    stages: [
      { name: "unfinished-copy-intent", time: 1766000010, evidence: { target_id: "remote" } },
      { name: "unfinished-copy-removed", time: 1766000020, verified: true, evidence: { target_id: "remote" } },
    ],
  };
  const view = setup(inventory, (action) => (action === "jobs" ? [done] : action === "job_status" ? done : undefined));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  const card = view.doc.querySelector('.btrd-job[data-job-id="j1"]');
  card.open = true;
  card.dispatchEvent(new view.doc.defaultView.Event("toggle"));
  await flush(20);
  for (const node of card.querySelectorAll("details")) node.open = true;
  await flush(20);
  const text = card.textContent;
  assert.match(text, /An unfinished copy left by an interrupted run was removed and sent again\./);
  assert.match(text, /Removing an unfinished copy/);
  assert.match(text, /Unfinished copy removed/);
  assert.doesNotMatch(text, /unfinished-copy-/);
});

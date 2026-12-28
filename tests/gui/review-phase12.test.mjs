// Findings of the review of phase 10, in the interface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const credential = { id: "cred-0123456789abcdef", name: "Backup box", host: "192.0.2.9" };
const definition = {
  id: "p1",
  revision: 2,
  kind: "replication",
  name: "Apps offsite",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, timezone: "UTC" },
  retention: {},
  targets: [
    { id: "r1", type: "ssh", credential_id: credential.id, ref: { fsid: "r", uuid: "u", subvol_id: "256", path_token: "", mount_identity: { transport: "ssh", host: "192.0.2.9" } } },
  ],
  enabled: true,
  last_job: null,
  last_completed: null,
};
const buttonNamed = (doc, name) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === name);

test("an SSH receiver is shown by name and host, not by the credential id", async () => {
  const view = setup(inventory, (action) =>
    action === "definitions" ? [definition] : action === "credentials" ? [credential] : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Replication");
  const row = view.doc.querySelector('tr[data-definition-id="p1"]');
  assert.match(row.textContent, /Backup box \(192\.0\.2\.9\)/);
  assert.doesNotMatch(row.textContent, /cred-0123/);
  const inspector = view.doc.querySelector(".btrd-protection-inspector");
  assert.match(inspector.textContent, /Backup box \(192\.0\.2\.9\)/);
  assert.doesNotMatch(inspector.textContent, /cred-0123/);
  view.close();
});

test("a damaged journal is set aside through its own review", async () => {
  const job = {
    id: "j1",
    type: "restore",
    state: "recovery_required",
    problem: "invalid_journal",
    scope: { objects: [source], targets: [], exclusions: [] },
    payload: [],
    created: 1766000000,
    updated: 1766000100,
    stages: [],
    retained: [],
  };
  const summary = {
    job_id: "j1",
    unreadable_lines: 1,
    identified: [{ path: "data/.btrd-create-x/object", kind: "created" }],
    mentioned: ["cccccccc-cccc-4ccc-8ccc-000000000003"],
    unknown: "1 journal line cannot be read.",
  };
  const view = setup(inventory, (action) =>
    action === "jobs"
      ? { active: [job], jobs: [], total: 0, running: 0 }
      : action === "journal_review"
        ? { token: "journal-token", summary }
        : undefined,
  );
  await view.app.refresh();
  const { doc, calls } = view;
  await nav(doc, "Jobs");
  assert.match(doc.querySelector('.btrd-job[data-job-id="j1"]').textContent, /Review damaged journal/);
  assert.equal(buttonNamed(doc, "Review recovery"), undefined);
  await click(buttonNamed(doc, "Review damaged journal"));
  const dialog = doc.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /1 journal line cannot be read\./);
  assert.match(dialog.textContent, /data\/\.btrd-create-x\/object — created by the job/);
  assert.match(dialog.textContent, /1 UUID from the unreadable part stays held\./);
  await click(buttonNamed(doc, "Set journal aside"));
  await flush(30);
  assert.deepEqual(
    calls.filter((c) => c.action === "journal_confirm").map((c) => ({ ...c.payload })),
    [{ job_id: "j1", token: "journal-token" }],
  );
  view.close();
});

test("a finished job says when old snapshot deletion on the receiver could not be checked", async () => {
  const job = {
    id: "j2",
    type: "replication",
    state: "completed",
    scope: { objects: [source], targets: [], exclusions: [] },
    payload: [],
    created: 1766000000,
    updated: 1766000100,
    stages: [{ name: "retention-unverified", time: 1766000100, verified: false }],
    retained: [],
  };
  const view = setup(inventory, (action) =>
    action === "jobs" ? { active: [], jobs: [job], total: 1, running: 0 } : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  assert.match(
    view.doc.querySelector('.btrd-job[data-job-id="j2"]').textContent,
    /Old snapshot deletion on the receiver could not be checked\. Nothing was marked as deleted\./,
  );
  view.close();
});

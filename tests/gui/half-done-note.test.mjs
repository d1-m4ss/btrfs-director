// A snapshot taken while a restore, a folder conversion, a folder deletion or a recursive permission change runs holds it half done: the job says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flush, inventory, nav, setup } from "./support.mjs";

const row = (id, type, state, started_at, payload = {}) => ({ id, type, state, created: 1766000000, updated: 1766000100, started_at, scope: { objects: [] }, payload, stages: [] });
const jobs = [
  row("restore-running", "restore", "running", 1766000000),
  row("convert-done", "convertdirectory", "completed", 1766000000),
  row("resume-failed", "resumeconversion", "recovery_required", 1766000000),
  row("delete-running", "deletedirectory", "running", 1766000000),
  row("restore-queued", "restore", "queued", null),
  row("move-done", "movedirectory", "completed", 1766000000),
  row("replication-running", "replication", "running", 1766000000),
  row("acl-tree", "acl", "completed", 1766000000, { acl: { recursive: true } }),
  row("acl-one", "acl", "completed", 1766000000, { acl: { recursive: false } }),
];

test("the job says that a snapshot taken during it may show it half done", async (t) => {
  const view = setup(inventory, (action) =>
    action === "jobs" ? { active: [], jobs, running: 0, total: jobs.length, offset: 0, limit: 100, policy: { days: 30 } } : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  await flush(40);
  const noted = jobs.filter((job) =>
    /A snapshot taken while this job ran may show it half done\./.test(view.doc.querySelector(`[data-job-id="${job.id}"]`).textContent),
  );
  assert.deepEqual(noted.map((job) => job.id), ["restore-running", "convert-done", "resume-failed", "delete-running", "acl-tree"]);
});

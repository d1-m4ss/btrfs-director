// S15: what a job card says about time, phase and the next step, as in ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, nav, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const job = (id, state, extra = {}) => ({
  id,
  type: "snapshot",
  state,
  authorization: { kind: "review" },
  scope: { objects: [source] },
  payload: {},
  created: 1766000000,
  updated: 1766009000,
  stages: [
    { name: "intent", time: 1766000000 },
    { name: "execution_intent", time: 1766000010 },
  ],
  ...extra,
});
async function jobsPage(jobs, definitions) {
  const view = setup(
    inventoryWith([subvolume("apps", "s")]),
    (action) =>
      action === "jobs"
        ? { active: [], jobs, running: 0, total: jobs.length }
        : action === "definitions"
          ? definitions
          : undefined,
    {
      dateTime: { timeZone: "Asia/Tokyo", dateFormat: "%d-%m-%Y", timeFormat: "%T" },
      jobsPoll: 100000,
    },
  );
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  return view;
}
const card = (doc, id) =>
  doc.querySelector('.btrd-job[data-job-id="' + id + '"]');
const times = (doc, id) =>
  card(doc, id).querySelector(".btrd-job-times").textContent;
const next = (doc, id) =>
  card(doc, id).querySelector("summary .btrd-job-next")?.textContent ?? "";

test("a finished run shows its end and a duration that later saves do not change", async () => {
  const { doc, close } = await jobsPage([
    job("done", "completed", { started_at: 1766000010, finished_at: 1766000070 }),
  ]);
  // 1766000070 is 04:34:30 on 18-12-2025 in Tokyo.
  assert.match(times(doc, "done"), /Started: 18-12-2025, 04:33:30/);
  assert.match(times(doc, "done"), /Finished: 18-12-2025, 04:34:30/);
  assert.match(times(doc, "done"), /Elapsed: 1 min( ·|$)/);
  close();
});

test("an unseen end is shown as unknown, without a guessed duration", async () => {
  const { doc, close } = await jobsPage([
    job("lost", "recovery_required", { started_at: 1766000010, finished_at: null, error: "INTERRUPTED_EXECUTION" }),
    job("old", "completed"),
  ]);
  for (const id of ["lost", "old"]) {
    assert.match(times(doc, id), /Finished: Unknown/, id);
    assert.doesNotMatch(times(doc, id), /Elapsed/, id);
  }
  close();
});

test("a run that did not finish normally says where it stopped and what to do", async () => {
  const stopped = [
    { name: "execution_intent", time: 1766000010 },
    { name: "target-intent", time: 1766000020 },
    { name: "result", time: 1766000030 },
  ];
  const { doc, close } = await jobsPage([
    job("failed", "failed", { error: "IDENTITY_CHANGED", stages: stopped }),
    job("scheduled", "failed", { error: "GRANT_CHANGED", definition_id: "p1", stages: [] }),
    job("recovery", "recovery_required", { error: "WORKER_ERROR", stages: stopped }),
    job("cancelled", "cancelled", { stages: [] }),
    job("off", "cancelled", { error: "TURNED_OFF", stages: [] }),
    job("postponed", "cancelled", { error: "SCHEDULE_WAITING", stages: [] }),
    job("done", "completed"),
  ]);
  assert.equal(
    next(doc, "failed"),
    "Stopped while: sending data. Next step: correct the cause above, refresh, then review and start the action again.",
  );
  assert.equal(
    next(doc, "scheduled"),
    "Next step: correct the cause above, then use Run now on its screen or wait for the next scheduled run.",
  );
  assert.equal(
    next(doc, "recovery"),
    "Stopped while: sending data. Next step: open this job, check what is on disk, then use Review recovery. Nothing is repeated or removed automatically.",
  );
  assert.equal(next(doc, "cancelled"), "Next step: start the action again if you still need it.");
  assert.equal(next(doc, "off"), "");
  assert.equal(next(doc, "postponed"), "");
  assert.equal(next(doc, "done"), "");
  close();
});

test("a switched-off definition is not said to run again by itself", async () => {
  const { doc, close } = await jobsPage(
    [job("off", "failed", { error: "WORKER_ERROR", definition_id: "p1", stages: [] })],
    [{ id: "p1", name: "Nightly", kind: "policy", enabled: false, source }],
  );
  assert.equal(
    next(doc, "off"),
    "Next step: correct the cause above, then use Run now on its screen. Its schedule is off, so it will not run by itself.",
  );
  close();
});

// As "Refused again N times" in ZFS Director: a slot the schedule skipped does not vanish.
test("a run that scheduled slots waited behind says how many were skipped", async () => {
  const { doc, close } = await jobsPage([
    job("waited", "queued", { definition_id: "p1", stages: [], skipped: { count: 2, first: 1766000010, last: 1766000070 } }),
    job("plain", "queued", { stages: [] }),
  ]);
  assert.match(
    card(doc, "waited").querySelector("summary").textContent,
    /2 scheduled runs were skipped while this one waited, last at 18-12-2025, 04:34:30\. Nothing ran for them\./,
  );
  assert.doesNotMatch(card(doc, "plain").textContent, /skipped/);
  close();
});

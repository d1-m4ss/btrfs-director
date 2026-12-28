// The Jobs page: one download per archive while it exists, one time zone and format everywhere, and a
// menu count that never goes back to an older answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  click,
  flush,
  deferred,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const source = subvolume("apps", "s").ref;
const artifact = "ab".repeat(24);
const archive = (id, state, expires, extra = {}) => ({
  id,
  type: "archive",
  state,
  authorization: { kind: "review" },
  scope: { objects: [source] },
  payload: {},
  created: 1766000000,
  updated: 1766000100,
  stages: [
    { name: "archive-staging", time: 1766000000, evidence: { artifact_id: artifact } },
    { name: "result", time: 1766000100, evidence: { artifact_id: artifact } },
  ],
  artifact: { id: artifact, state: "complete", expires },
  ...extra,
});
const reply = (jobs, running = 0) => ({
  active: [],
  jobs,
  running,
  total: jobs.length,
});
const tokyo = {
  dateTime: { timeZone: "Asia/Tokyo", dateFormat: "%d-%m-%Y", timeFormat: "%T" },
  jobsPoll: 100000,
};
async function jobsPage(jobs) {
  const view = setup(
    inventoryWith([subvolume("apps", "s")]),
    (action) => (action === "jobs" ? reply(jobs) : undefined),
    tokyo,
  );
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  return view;
}
const card = (doc, id) =>
  doc.querySelector('.btrd-job[data-job-id="' + id + '"]');
const downloads = (doc, id) =>
  [...card(doc, id).querySelectorAll("button")].filter(
    (node) => node.textContent === "Download ZIP",
  );

test("one download per archive, only while the completed archive exists", async () => {
  const later = Math.floor(Date.now() / 1000) + 3600;
  const { doc, close } = await jobsPage([
    archive("ready", "completed", later),
    archive("expired", "completed", 1766000200),
    archive("removed", "completed", later, {
      artifact: { id: artifact, state: "removed", expires: later },
    }),
    archive("failed", "failed", later),
  ]);
  assert.equal(downloads(doc, "ready").length, 1);
  assert.match(card(doc, "ready").textContent, /ZIP expires: \d\d-\d\d-\d{4}, \d\d:\d\d:\d\d/);
  for (const id of ["expired", "removed"]) {
    assert.equal(downloads(doc, id).length, 0, id);
    assert.match(card(doc, id).textContent, /ZIP expired\. Prepare a new archive\./, id);
  }
  assert.equal(downloads(doc, "failed").length, 0);
  assert.doesNotMatch(card(doc, "failed").textContent, /ZIP expire/);
  close();
});

test("every time is shown in the server's zone and format", async () => {
  // 1766000000 is 17-12-2025 19:33:20 UTC, 18-12-2025 04:33:20 in Tokyo.
  const { doc, close } = await jobsPage([archive("ready", "completed", 1766000200)]);
  assert.match(card(doc, "ready").textContent, /Queued: 18-12-2025, 04:33:20/);
  await nav(doc, "Subvolumes");
  const updated = doc.querySelector(".btrd-refresh-status");
  // The check time 1766232000 is 21:00:00 in Tokyo.
  // The age goes by the server's clock of the same answer, not by this browser's.
  assert.match(updated?.textContent, /^Last checked just now · 21:00$/);
  assert.equal(updated?.title, "20-12-2025, 21:00:00");
  close();
});

test("an older summary answer does not bring a finished job back into the menu", async () => {
  const held = [];
  let hold = false;
  const view = setup(
    inventoryWith([subvolume("apps", "s")]),
    (action, payload) => {
      if (action !== "jobs") return;
      if (hold && payload.limit === 1) {
        const answer = deferred();
        held.push(answer);
        return answer.promise;
      }
      return reply([]);
    },
    { jobsPoll: 100000 },
  );
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  hold = true;
  const refreshing = view.app.refresh();
  await flush(30);
  assert.equal(held.length, 1, "the summary read is still open");
  held[0].resolve(reply([], 1));
  await refreshing;
  await flush(30);
  assert.match(view.doc.querySelector("#btrfs-director").textContent, /No jobs queued or running\./);
  assert.equal(
    view.doc.querySelector('[data-section="Jobs"] .btrd-nav-label').textContent,
    "Jobs",
  );
  view.close();
});

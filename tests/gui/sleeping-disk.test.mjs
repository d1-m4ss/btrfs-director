// A review that waits for a sleeping hard disk says so, and one that still runs out of time says what happened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { click, deferred, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const WAIT = "A sleeping hard disk needs up to a minute to spin up.";
const inventory = inventoryWith([subvolume("data", "b")]);

/** The five seconds are not waited for: the test fires the page's own timer of that length. */
function fiveSeconds(page) {
  const later = page.dom.window.setTimeout.bind(page.dom.window);
  const waits = [];
  page.dom.window.setTimeout = (run, ms) => (ms === 5000 ? waits.push(run) : later(run, ms));
  return waits;
}
async function openDelete(handler) {
  const page = setup(inventory, handler);
  const waits = fiveSeconds(page);
  page.dom.window.document.body.append(page.root);
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  await click(page.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(page.doc, "actions");
  await click(page.doc.querySelector('.btrd-detail-body [data-action="delete"]'));
  const dialog = () => page.doc.querySelector(".btrd-action-dialog");
  const press = (label) => click([...dialog().querySelectorAll("button")].find((node) => node.textContent === label));
  return { ...page, dialog, press, waits };
}
const limit = (message) => Object.assign(new Error(message), { code: "PROCESS_LIMIT" });
const notes = (page) => [...page.doc.querySelectorAll(".btrd-dialog-wait")].map((node) => [node.getAttribute("role"), node.textContent]);
const reviewed = { action: "delete", token: "t", scope: {} };

test("a waiting review says that the disk may spin up, and the line leaves with the answer", async () => {
  const review = deferred();
  const page = await openDelete((action) => (action === "review" ? review.promise : undefined));
  try {
    await page.press("Review");
    assert.deepEqual(notes(page), [], "not before five seconds");
    for (const run of page.waits) run();
    assert.deepEqual(notes(page), [["status", WAIT]]);
    review.resolve(reviewed);
    await flush();
    assert.deepEqual(notes(page), []);
  } finally {
    page.close();
  }
});

test("a review that ran out of time says in plain words that nothing was changed", async () => {
  const page = await openDelete((action) => (action === "review" ? Promise.reject(limit("Native helper exceeded execution limit")) : undefined));
  try {
    await page.press("Review");
    const text = page.dialog().textContent;
    assert.ok(text.includes("The disk did not answer in time. It may have been asleep. Nothing was changed. Try again in a minute."), text);
    assert.equal(text.includes("Native helper"), false);
  } finally {
    page.close();
  }
});

test("other refusals keep their words", async () => {
  const tooLarge = "Bounded request preview exceeded its execution limit; submit the operation as a job or narrow the selection";
  const page = await openDelete((action) => (action === "review" ? Promise.reject(limit(tooLarge)) : undefined));
  try {
    await page.press("Review");
    assert.ok(page.dialog().textContent.includes(tooLarge), page.dialog().textContent);
  } finally {
    page.close();
  }
});

test("a confirmed action does not claim that nothing was changed", async () => {
  const page = await openDelete((action) =>
    action === "review" ? reviewed : action === "execute" ? Promise.reject(limit("Native helper exceeded execution limit")) : undefined,
  );
  try {
    await page.press("Review");
    await page.press("Confirm");
    assert.ok(page.calls.some((call) => call.action === "execute"), "executed");
    const text = page.doc.body.textContent;
    assert.ok(text.includes("The disk did not answer in time. It may have been asleep. Try again in a minute."), text);
    assert.equal(text.includes("Nothing was changed"), false);
  } finally {
    page.close();
  }
});

test("two reads of one dialog share one line, which stays until the last has answered", async () => {
  const policy = { id: "p1", revision: 4, kind: "policy", name: "Apps", source: subvolume("data", "b").ref, enabled: true, cleanup: true, targets: [],
    timing: { frequency: "daily", interval: 15, minute: 0, hour: 3, weekday: 1, day: 1, month: 1, timezone: "UTC" }, retention: { hourly: 24, daily: 7 } };
  const plans = [];
  const page = setup(inventory, (action) => {
    if (action === "definitions") return [policy];
    if (action !== "retention_plan") return;
    plans.push(deferred());
    return plans.at(-1).promise;
  });
  const waits = fiveSeconds(page);
  try {
    await page.app.refresh();
    await nav(page.doc, "Snapshot Policies");
    const press = (label) => click([...page.doc.querySelectorAll("button")].find((node) => node.textContent === label));
    await press("Edit");
    const hourly = page.doc.querySelector('.btrd-action-dialog [name="period_hourly"]');
    hourly.checked = true;
    for (const type of ["input", "change"]) hourly.dispatchEvent(new page.dom.window.Event(type, { bubbles: true }));
    await press("Review changes");
    assert.equal(plans.length, 2);
    for (const run of waits) run();
    assert.equal(notes(page).length, 1);
    plans[0].resolve({ blocked: false, delete: [] });
    await flush();
    assert.equal(notes(page).length, 1, "the second read is still waiting");
    plans[1].resolve({ blocked: false, delete: [] });
    await flush();
    assert.deepEqual(notes(page), []);
  } finally {
    page.close();
  }
});

test("a dialog that was closed gets no line, nor does the one opened after it", async () => {
  const review = deferred();
  const page = await openDelete((action) => (action === "review" ? review.promise : undefined));
  try {
    await page.press("Review");
    await click(page.doc.querySelector(".btrd-dialog-close"));
    await click(page.doc.querySelector('.btrd-detail-body [data-action="delete"]'));
    assert.ok(page.dialog(), "a new dialog is open");
    for (const run of page.waits) run();
    assert.deepEqual(notes(page), []);
  } finally {
    page.close();
  }
});

test("a review of the File Manager waits in the status area of that window", async () => {
  const token = (path) => Buffer.from(path).toString("base64url");
  const volumes = [subvolume("photos", "b"), subvolume("photos-snap", "c", { ro: true, parent_uuid: "b" })];
  const review = deferred();
  const page = setup(inventoryWith(volumes), (action) => {
    if (action === "files") return { entries: [{ name: "a.conf", type: "file", path_token: token("a.conf"), size: 1, mtime: 1766232000, mode: 33188, uid: 0, gid: 0 }], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    if (action === "review") return review.promise;
    if (action === "jobs") return { active: [], jobs: [], total: 0, offset: 0, limit: 100 };
  });
  const waits = fiveSeconds(page);
  try {
    page.dom.window.document.body.append(page.root);
    await page.app.refresh();
    await nav(page.doc, "Subvolumes");
    await click(page.doc.querySelector('[data-ref-uuid="b"]'));
    await tab(page.doc, "snapshots");
    await click([...page.doc.querySelectorAll('tr[data-snapshot-uuid="c"] button')].find((node) => node.textContent === "File Manager / Diff"));
    await flush();
    const manager = page.doc.querySelector('[aria-label="Snapshot File Manager"]');
    const press = (label) => click([...manager.querySelectorAll("button")].find((node) => node.textContent === label));
    await click(manager.querySelector('input[aria-label="Select a.conf"]'));
    await press("Restore files");
    await press("Review restore");
    for (const run of waits) run();
    assert.deepEqual(notes(page), [["status", WAIT]]);
    assert.equal(manager.querySelector("[data-explorer-status]").nextElementSibling?.textContent, WAIT);
    review.resolve({ token: "t", summary: { files: 1, bytes: 1, selection: [], conflicts: [], links: [] } });
    await flush();
    assert.deepEqual(notes(page), []);
  } finally {
    page.close();
  }
});

test("a job that ended on the time limit is named in plain words", async () => {
  const page = setup(inventory);
  try {
    assert.equal(page.dom.window.btrdDescribeCode("PROCESS_LIMIT"), "The disk did not answer in time. It may have been asleep. Try again in a minute.");
  } finally {
    page.close();
  }
});

test("a redraw of the page does not take the line of a request that still waits", async () => {
  const review = deferred();
  const job = { id: "j1", type: "snapshot", state: "recovery_required", error: "INTERRUPTED_EXECUTION", created: 1, scope: { objects: [inventory.filesystems[0].subvolumes[0].ref], targets: [] }, stages: [] };
  const page = setup(inventory, (action) => (action === "jobs" ? [job] : action === "recovery_review" ? review.promise : undefined));
  const waits = fiveSeconds(page);
  try {
    await page.app.refresh();
    await nav(page.doc, "Jobs");
    await flush(20);
    await click([...page.doc.querySelectorAll("button")].find((node) => node.textContent === "Review recovery"));
    for (const run of waits) run();
    assert.equal(notes(page).length, 1);
    await nav(page.doc, "Settings");
    await flush(20);
    assert.equal(notes(page).length, 1, "the request is still waiting");
    review.resolve({ token: null, summary: { job_state: "completed" } });
    await flush(20);
    assert.deepEqual(notes(page), []);
  } finally {
    page.close();
  }
});

// A paused Director says so on Overview and Jobs, with the reason and Start now, as in ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, deferred, flush, inventory, nav, setup } from "./support.mjs";

const jobs = (services) => ({ active: [], jobs: [], total: 0, running: 0, services });
const failed = { state: "failed", code: "CRON_EXTERNAL_CHANGED", reason: "Unrelated cron commands changed", schedules: 2 };
async function open(answer, start) {
  const view = setup(inventory, (action) =>
    action === "jobs" ? answer() : action === "services_start" ? start() : undefined,
  );
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Overview");
  await flush(20);
  return view;
}
const words = (node) => node.textContent.replace(/\s+/g, " ").trim();

test("Overview names the pause, its reason and the waiting schedules; Start now ends it", async () => {
  let services = failed;
  const gate = deferred();
  const view = await open(() => jobs(services), () => gate.promise);
  try {
    const item = view.doc.querySelector('[data-services="failed"]');
    assert.ok(item);
    assert.match(words(item), /BTRFS Director is paused\. 2 scheduled snapshot policies and replications are not running\./);
    assert.match(words(item), /Reason: Unrelated cron commands changed/);
    assert.equal(words(view.doc.querySelector(".btrd-metric-wide strong")), "Paused");
    assert.doesNotMatch(words(view.root), /no job needs attention/);
    const start = item.querySelector("[data-service-start]");
    start.focus();
    await click(start);
    const busy = view.doc.querySelector("[data-service-start]");
    assert.equal(busy.textContent, "Starting…");
    assert.equal(busy.getAttribute("aria-disabled"), "true");
    assert.equal(view.doc.activeElement, busy);
    await click(busy);
    assert.equal(view.calls.filter((call) => call.action === "services_start").length, 1);
    services = { state: "running", code: null, reason: null, schedules: 2 };
    gate.resolve(services);
    await flush(30);
    assert.equal(view.doc.querySelector("[data-services]"), null);
    assert.equal(words(view.doc.querySelector(".btrd-metric-wide strong")), "No active jobs");
  } finally {
    view.close();
  }
});

test("a start that fails says so and keeps the button", async () => {
  const next = { ...failed, reason: "Unraid update_cron failed" };
  let services = failed;
  const view = await open(() => jobs(services), async () => (services = next));
  try {
    await nav(view.doc, "Jobs");
    const box = view.doc.querySelector(".btrd-service-notice");
    assert.ok(box);
    assert.doesNotMatch(words(view.root), /No jobs queued or running/);
    await click(box.querySelector("[data-service-start]"));
    await flush(20);
    const after = view.doc.querySelector(".btrd-service-notice");
    assert.match(words(after), /Reason: Unraid update_cron failed/);
    assert.match(words(after), /Start failed\./);
    assert.equal(after.querySelector("[data-service-start]").textContent, "Start now");
  } finally {
    view.close();
  }
});

test("a stopped array and a running start have no button; an older answer shows nothing", async () => {
  for (const [services, text] of [
    [{ state: "maintenance", reason: "The array is not started. Director starts together with it.", schedules: 0 }, /paused\. Background tasks are not running/],
    [{ state: "starting", reason: null, schedules: 1 }, /BTRFS Director is starting/],
  ]) {
    const view = await open(() => jobs(services));
    try {
      const item = view.doc.querySelector('[data-services="' + services.state + '"]');
      assert.match(words(item), text);
      assert.equal(view.doc.querySelector("[data-service-start]"), null);
    } finally {
      view.close();
    }
  }
  const view = await open(() => jobs(undefined));
  try {
    assert.equal(view.doc.querySelector("[data-services]"), null);
  } finally {
    view.close();
  }
});

// R-02: what the page says about the newest of each period, and the count for a changed schedule.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const inventory = inventoryWith([subvolume("apps", "s")]);
const policy = {
  id: "p1",
  revision: 4,
  kind: "policy",
  name: "Apps",
  source: subvolume("apps", "s").ref,
  enabled: true,
  cleanup: true,
  targets: [],
  timing: { frequency: "daily", interval: 15, minute: 0, hour: 3, weekday: 1, day: 1, month: 1, timezone: "UTC" },
  retention: { hourly: 24, daily: 7 },
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const rows = (doc) =>
  Object.fromEntries([...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
function type(doc, name, value) {
  const node = input(doc, name);
  if (node.type === "checkbox") node.checked = value;
  else node.value = value;
  node.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  node.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}
async function open(t, extra) {
  const view = setup(inventory, (action, payload) => {
    if (action === "definitions") return [policy];
    return extra?.(action, payload);
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  return view;
}
const entry = (n) => ({ ref: { fsid: "a", uuid: "u" + n }, target_id: null });

test("the preview and the review say that the newest of each period stay", async (t) => {
  const { doc } = await open(t, (action) =>
    action === "retention_plan"
      ? { blocked: false, keep: ["a"], delete: [], targets: [], warnings: [], decisions: { "source/0": { keep: ["a"], delete: [], reasons: { a: "count" } } } }
      : undefined,
  );
  await click(button(doc, "Preview retention"));
  await flush();
  assert.equal(dialog(doc).querySelector("tbody tr").lastElementChild.textContent, "Among the newest of a retention period");
  await click(button(doc, "Close"));
  await click(button(doc, "Edit"));
  await flush();
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.match(
    rows(doc)["Old snapshot deletion"],
    /The newest of each period are kept however old they are; periods shorter than the schedule do not count while a longer one is set\./,
  );
});

test("a changed schedule is counted with the new timing, though the numbers are the same", async (t) => {
  const { doc, calls } = await open(t, (action, payload) =>
    action === "retention_plan" ? { blocked: false, delete: payload.timing ? [entry(1), entry(2)] : [] } : undefined,
  );
  await click(button(doc, "Edit"));
  await flush();
  // The hourly window becomes the schedule; every Retain for stays as it was.
  type(doc, "period_hourly", true);
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.equal(rows(doc)["Becomes deletable"], "2 existing snapshots that are kept now.");
  const planned = calls.filter((call) => call.action === "retention_plan");
  assert.equal(planned.length, 2);
  assert.equal(planned[0].payload.timing, undefined);
  const timing = planned[1].payload.timing;
  assert.equal(timing.frequency, "hourly");
  assert.equal(timing.timezone, "UTC");
  // The server refuses a timing with other keys or with numbers as text.
  for (const [key, value] of Object.entries(timing)) {
    assert.ok(["frequency", "interval", "minute", "hour", "weekday", "day", "month", "timezone"].includes(key), key);
    if (key !== "frequency" && key !== "timezone") assert.ok(Number.isInteger(value), key);
  }
});

test("the same schedule and numbers ask for no count", async (t) => {
  const { doc, calls } = await open(t);
  await click(button(doc, "Edit"));
  await flush();
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.equal(rows(doc)["Becomes deletable"], undefined);
  assert.equal(calls.filter((call) => call.action === "retention_plan").length, 0);
});

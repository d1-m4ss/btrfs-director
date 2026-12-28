import assert from "node:assert/strict";
import { test } from "node:test";
import { click, flush, nav, setup } from "./support.mjs";

const at = 1798858800; // 2027-01-02 03:00 UTC
const ref = (fsid) => ({ kind: "filesystem", fsid, subvol_id: "5", mount_identity: { mount_id: "1" } });
const advice = (verdict, text) => ({
  verdict,
  allocated: verdict === "unknown" ? null : 99 * 2 ** 30,
  used: verdict === "unknown" ? null : 50 * 2 ** 30,
  reclaimable: verdict === "unknown" ? null : 49 * 2 ** 30,
  room: verdict === "unknown" ? null : 2 ** 30,
  size: verdict === "unknown" ? null : 100 * 2 ** 30,
  text,
});
const filesystem = (fsid, mountpoint, verdict = "not-needed", extra = {}) => ({
  fsid,
  mountpoint,
  ro: false,
  checked: true,
  checked_at: 1766232000,
  root_ref: ref(fsid),
  subvolumes: [],
  diagnostics: {
    complete: true,
    health: "healthy",
    warnings: [],
    spaces: [],
    devices: [],
    maintenance: { balance: { known: true, active: false }, scrub: { known: true, active: false }, replace: { known: true, active: false } },
    balance: { known: true, active: false, running: false, paused: false, expected: "0", considered: "0", completed: "0" },
    balance_advice: advice(verdict, "advice " + verdict),
    ...extra,
  },
});
const inventoryOf = (...filesystems) => ({
  complete: true,
  mutable: true,
  timestamp: 1766232000,
  checked_at: 1766232000,
  server_timezone: "UTC",
  filesystems,
  capabilities: Object.fromEntries(
    ["scrub-start", "scrub-status", "balance-start", "balance-status"].map((key) => [key, { available: true }]),
  ),
});
const monthly = { frequency: "monthly", day: 2, hour: 3, minute: 0, month: 1, weekday: 1, interval: 15, timezone: "UTC" };
const plan = (fsid, type, extra = {}) => ({
  id: type + "-" + fsid,
  fsid,
  ref: ref(fsid),
  mountpoint: "/mnt/" + fsid,
  type,
  enabled: true,
  revision: 3,
  timing: monthly,
  next_run: { scheduled_at: at, timezone: "UTC", key: "k" },
  running: false,
  waiting: null,
  last: null,
  problem: null,
  ...extra,
});
const plansOf = (extra = {}) => ({ schedules: [], unraid: {}, runs: {}, server_timezone: "UTC", ...extra });

async function open(inventory, plans, more = {}, options = {}) {
  const page = setup(
    inventory,
    (action, payload) => {
      if (more[action]) return more[action](payload);
      if (action === "maintenance_plans") return plans;
      if (action === "overview") return { schema: 1, filesystems: [], issues: [], maintenance_history: [], maintenance_schedules: { complete: true, schedules: [] } };
      if (action === "jobs") return { active: [], running: 0, jobs: [], total: 0 };
      if (action === "balance_status") return inventory.filesystems.find((fs) => fs.fsid === payload.ref.fsid).diagnostics.balance;
    },
    options,
  );
  await page.app.refresh();
  await flush(20);
  await nav(page.doc, "Subvolumes");
  const button = [...page.doc.querySelectorAll("button")].find((node) => node.textContent.includes("Filesystem & scrub"));
  await click(button);
  await flush(40);
  const card = (mountpoint) => [...page.doc.querySelectorAll("section.btrd-card")].find((node) => node.querySelector("h3")?.textContent === mountpoint);
  const line = (mountpoint, type) => card(mountpoint).querySelector('[data-schedule="' + type + '"]');
  const run = (mountpoint, type) => card(mountpoint).querySelector('[data-run="' + type + '"]');
  return { ...page, card, line, run };
}

test("the schedule line shows off, monthly, waiting, skipped, missed, Unraid's own and a problem", async () => {
  const fs = ["off", "monthly", "waiting", "skipped", "missed", "unraid", "broken"].map((id) => filesystem(id, "/mnt/" + id));
  const page = await open(
    inventoryOf(...fs),
    plansOf({
      schedules: [
        plan("monthly", "scrub"),
        plan("waiting", "scrub", { waiting: { reason: "a parity check is running", since: at } }),
        plan("skipped", "balance", { last: { code: "skipped", text: "Skipped: not needed", at } }),
        plan("missed", "scrub", { last: { code: "missed", text: "Missed: a parity check is running", at } }),
        plan("unraid", "scrub"),
        plan("broken", "scrub", { enabled: false, next_run: null, problem: "The disk at /mnt/broken is not the one this schedule was confirmed for." }),
      ],
      unraid: { unraid: ["scrub"], off: ["balance"] },
    }),
  );
  try {
    const text = (mountpoint, type = "scrub") => page.line(mountpoint, type).querySelector(".btrd-schedule-text");
    assert.equal(text("/mnt/off").textContent, "Schedule: Off");
    assert.match(text("/mnt/monthly").textContent, /^Schedule: Monthly.*03:00 · next /);
    assert.equal(text("/mnt/monthly").dataset.severity, undefined);
    assert.match(text("/mnt/waiting").textContent, /Waiting: a parity check is running/);
    assert.equal(text("/mnt/waiting").dataset.severity, "warning");
    assert.match(text("/mnt/skipped", "balance").textContent, /last: Skipped: not needed · /);
    assert.equal(text("/mnt/skipped", "balance").dataset.severity, undefined);
    assert.match(text("/mnt/missed").textContent, /last: Missed: a parity check is running/);
    assert.equal(text("/mnt/missed").dataset.severity, "warning");
    assert.match(text("/mnt/unraid").textContent, /Not run: Unraid has its own schedule/);
    assert.doesNotMatch(text("/mnt/unraid").textContent, /next/);
    // Unraid's own schedule: ours cannot be turned on, one that is on can be turned off.
    assert.equal(page.line("/mnt/off", "balance").querySelector("button").disabled, true);
    assert.equal(page.line("/mnt/unraid", "scrub").querySelector("button").disabled, false);
    assert.match(page.line("/mnt/broken", "scrub").textContent, /not the one this schedule was confirmed for/);
  } finally {
    page.close();
  }
});

test("the balance advice is in the card, with numbers unless it is unknown", async () => {
  const verdicts = ["not-needed", "needed", "no-help", "unknown"];
  const page = await open(inventoryOf(...verdicts.map((v) => filesystem(v, "/mnt/" + v, v))), plansOf());
  try {
    for (const verdict of verdicts) {
      const node = page.card("/mnt/" + verdict).querySelector(".btrd-advice");
      assert.equal(node.dataset.verdict, verdict);
      assert.match(node.textContent, new RegExp("advice " + verdict));
      assert.equal(/Data chunks: .*allocated/.test(node.textContent), verdict !== "unknown", verdict);
    }
  } finally {
    page.close();
  }
});

test("the dialog reviews and then saves exactly what was chosen", async () => {
  const saved = [];
  const page = await open(inventoryOf(filesystem("a", "/mnt/a")), plansOf(), {
    maintenance_review: (input) => (saved.push(["review", input]), { token: "t1" }),
    maintenance_save: (input) => (saved.push(["save", input]), { revision: 1 }),
  });
  try {
    await click(page.line("/mnt/a", "balance").querySelector("button"));
    const dialog = page.doc.querySelector('[role="dialog"]');
    const value = (name) => dialog.querySelector('[name="' + name + '"]');
    assert.match(dialog.textContent, /Runs only when a balance is needed/);
    assert.equal(value("frequency").value, "monthly");
    assert.equal(value("time").value, "03:00");
    assert.equal(value("weekday").parentNode.hidden, true);
    value("frequency").value = "weekly";
    value("frequency").dispatchEvent(new page.dom.window.Event("change"));
    assert.equal(value("weekday").parentNode.hidden, false);
    assert.equal(value("day").parentNode.hidden, true);
    value("weekday").value = "3";
    await click([...dialog.querySelectorAll("button")].find((node) => node.textContent === "Review"));
    assert.match(dialog.querySelector("[data-schedule-confirm]").textContent, /Balance of \/mnt\/a will run by itself: Weekly/);
    await click([...dialog.querySelectorAll("button")].find((node) => node.textContent === "Confirm schedule"));
    const input = { ref: ref("a"), type: "balance", enabled: true, timing: { frequency: "weekly", hour: 3, minute: 0, timezone: "UTC", weekday: 3 }, revision: 0 };
    assert.deepEqual(JSON.parse(JSON.stringify(saved)), [["review", input], ["save", { ...input, token: "t1" }]]);
    assert.equal(page.doc.querySelector('[role="dialog"]'), null);
  } finally {
    page.close();
  }
});

test("the last run is said in words with its severity", async () => {
  const ids = ["good", "corrected", "bad"];
  const page = await open(
    inventoryOf(...ids.map((id) => filesystem(id, "/mnt/" + id))),
    plansOf({
      schedules: [plan("good", "scrub", { last: { code: "completed", text: "Completed, no errors", at } })],
      runs: {
        good: { scrub: { text: "Completed, no errors", at, severity: "normal" } },
        corrected: { scrub: { text: "Completed, errors corrected", at, severity: "warning" } },
        bad: { scrub: { text: "Uncorrectable errors found", at, severity: "alert" } },
      },
    }),
  );
  try {
    for (const [id, words, severity] of [["good", "Completed, no errors", "normal"], ["corrected", "Completed, errors corrected", "warning"], ["bad", "Uncorrectable errors found", "alert"]]) {
      const node = page.run("/mnt/" + id, "scrub").querySelector(".btrd-run-last");
      assert.match(node.textContent, new RegExp("^Last scrub: " + words + " · .*2027"));
      assert.equal(node.dataset.severity, severity);
    }
    assert.equal(page.run("/mnt/good", "balance").hidden, true);
    // A run that the schedule queued is told once, not again in the schedule line.
    assert.doesNotMatch(page.line("/mnt/good", "scrub").textContent, /last:/);
  } finally {
    page.close();
  }
});

test("running scrub and balance move by themselves, stop being asked when hidden, and end in words", async () => {
  const fs = filesystem("a", "/mnt/a");
  const scrub = (percent, done) => ({ kind: "scrub", done, total: "10.00GiB", percent, rate: "7.00MiB/s", left: "0:14:00", paused: false, cancelling: false });
  let live = scrub(0, "0.00B");
  let balance = { kind: "balance", done: 5, total: 12, percent: 41, paused: false, cancelling: false };
  let running = true;
  const plans = plansOf();
  const active = () =>
    running
      ? [
          { id: "s", type: "scrub-start", state: "running", scope: { objects: [fs.root_ref] }, ...(live ? { live } : {}) },
          { id: "b", type: "balance-start", state: "running", scope: { objects: [fs.root_ref] }, live: balance },
        ]
      : [];
  const page = await open(inventoryOf(fs), plans, { jobs: () => ({ active: active(), running: active().length, jobs: [], total: 0 }) }, { jobsPoll: 20 });
  let visibility = "visible";
  Object.defineProperty(page.doc, "visibilityState", { get: () => visibility, configurable: true });
  const count = () => page.calls.filter((call) => call.action === "jobs").length;
  const bar = (type) => page.run("/mnt/a", type).querySelector("progress");
  try {
    await flush(100);
    assert.equal(bar("scrub").value, 0);
    live = scrub(42, "4.20GiB");
    await flush(100);
    assert.equal(bar("scrub").value, 42);
    assert.match(page.run("/mnt/a", "scrub").textContent, /42% · 4\.20GiB of 10\.00GiB · 7\.00MiB\/s · 0:14:00 left/);
    live = scrub(100, "10.00GiB");
    balance = { ...balance, paused: true };
    await flush(100);
    assert.equal(bar("scrub").value, 100);
    live = null;
    await flush(100);
    assert.equal(bar("scrub").hasAttribute("value"), false);
    assert.match(page.run("/mnt/a", "scrub").textContent, /percentage unavailable/);
    visibility = "hidden";
    page.doc.dispatchEvent(new page.dom.window.Event("visibilitychange"));
    await flush(60);
    const hidden = count();
    await flush(120);
    assert.equal(count(), hidden, "nothing is read while the page is hidden");
    visibility = "visible";
    running = false;
    plans.runs = { a: { scrub: { text: "Completed, no errors", at, severity: "normal" } } };
    page.doc.dispatchEvent(new page.dom.window.Event("visibilitychange"));
    await flush(250);
    assert.equal(bar("scrub"), null);
    assert.match(page.run("/mnt/a", "scrub").textContent, /Last scrub: Completed, no errors/);
    const ended = count();
    await flush(120);
    assert.equal(count(), ended, "polling stops when nothing runs");
  } finally {
    page.close();
  }
});

test("the jobs page shows the progress of a running scrub and balance", async () => {
  const fs = filesystem("a", "/mnt/a");
  const active = [
    { id: "s", type: "scrub-start", state: "running", created: at, updated: at, scope: { objects: [fs.root_ref] }, stages: [], live: { kind: "scrub", done: "4.20GiB", total: "10.00GiB", percent: 42, rate: null, left: null, paused: false, cancelling: true } },
    { id: "b", type: "balance-start", state: "running", created: at, updated: at, scope: { objects: [fs.root_ref] }, stages: [], live: { kind: "balance", done: 5, total: 12, percent: 41, paused: true, cancelling: false } },
  ];
  const page = setup(inventoryOf(fs), (action) => (action === "jobs" ? { active, running: 2, jobs: active, total: 2 } : undefined));
  try {
    await page.app.refresh();
    await flush(20);
    await nav(page.doc, "Jobs");
    await flush(40);
    assert.deepEqual([...new Set([...page.doc.querySelectorAll("progress")].map((node) => node.value))].sort(), [41, 42]);
    assert.match(page.doc.body.textContent, /Cancelling · 42% · 4\.20GiB of 10\.00GiB/);
    assert.match(page.doc.body.textContent, /Paused · 41% · 5 of 12 chunks/);
  } finally {
    page.close();
  }
});

test("Settings has one checkbox for the scrub and balance notifications, on unless saved off", async () => {
  for (const [stored, checked] of [[undefined, true], [false, false]]) {
    const saved = [];
    const page = setup(inventoryOf(filesystem("a", "/mnt/a")), (action, payload) => {
      if (action === "preferences") return { notifications_enabled: true, space_warning_percent: 80, space_critical_percent: 90, snap_max_days_alert: 30, ...(stored === undefined ? {} : { maintenance_notices: stored }) };
      if (action === "preferences_save") return (saved.push(payload), {});
    });
    try {
      await page.app.refresh();
      await flush(20);
      await nav(page.doc, "Settings");
      await flush(40);
      const box = page.doc.querySelector('[name="maintenance_notices"]');
      assert.equal(box.checked, checked);
      assert.match(box.closest("label")?.textContent || box.parentNode.textContent, /Scrub and balance: started and finished/);
      box.checked = !checked;
      await click([...page.doc.querySelectorAll("button")].find((node) => node.textContent.trim() === "Save alerts & thresholds"));
      await flush(40);
      assert.equal(saved.at(-1).maintenance_notices, !checked);
    } finally {
      page.close();
    }
  }
});

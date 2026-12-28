// Findings of the review of phase 11, in the policy and replication forms.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, deferred, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const credential = { id: "cred-1", name: "Backup box", host: "192.0.2.9", fingerprint: "SHA256:x" };
const policy = {
  id: "p1",
  revision: 4,
  kind: "policy",
  name: "Apps",
  source,
  enabled: true,
  cleanup: true,
  targets: [],
  timing: { frequency: "daily", hour: 2, minute: 5, timezone: "UTC" },
  retention: { hourly: 720, daily: 7 },
};
const job = {
  ...policy,
  id: "r1",
  kind: "replication",
  name: "Apps offsite",
  targets: [{ id: "x", type: "ssh", credential_id: "cred-1" }],
  retention: { daily: 7 },
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const period = (doc, key) => dialog(doc).querySelector('[data-period="' + key + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const alert = (doc) => dialog(doc).querySelector('[role="alert"]');
const sent = (calls, action) => calls.filter((call) => call.action === action);
const rows = (doc) =>
  Object.fromEntries([...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
function type(doc, name, value) {
  const node = input(doc, name);
  if (node.type === "checkbox") node.checked = value;
  else node.value = value;
  node.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  node.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}
async function open(t, handler, label = "New policy", section = "Snapshot Policies") {
  const view = setup(inventory, handler);
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, section);
  await click(button(view.doc, label));
  await flush();
  return view;
}
const listed = (definition, extra = () => undefined) => (action, payload) => {
  if (action === "definitions") return [definition];
  if (action === "credentials") return [credential];
  const own = extra(action, payload);
  if (own !== undefined) return own;
  if (action === "definition_save") return { ...definition, revision: definition.revision + 1, enabled: false };
  if (action === "definition_review") return { token: "token" };
};

test("finer periods stay visible as retention windows", async (t) => {
  const { doc } = await open(t, listed(policy), "Edit");
  assert.equal(input(doc, "hourly").value, "720");
  assert.equal(period(doc, "hourly").dataset.periodOff, "false");
  assert.match(period(doc, "hourly").textContent, /Retention window only: snapshots are created daily\. Set 0 to stop keeping this window\./);
  assert.doesNotMatch(dialog(doc).textContent, /has no effect/);
  await click(button(doc, "Review changes"));
  assert.match(rows(doc)["Retention"], /720 hours \(hourly\), 7 days \(daily\)/);
});

test("narrowing retention with automatic deletion shows before, after and what becomes deletable", async (t) => {
  const entry = (n, target) => ({ ref: { fsid: "a", uuid: "u" + n }, target_id: target ?? null });
  const { doc, calls } = await open(
    t,
    listed(policy, (action, payload) =>
      action === "retention_plan"
        ? { blocked: false, delete: payload.retention ? [entry(1), entry(2), entry(3)] : [entry(1)] }
        : undefined,
    ),
    "Edit",
  );
  type(doc, "daily", "3");
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.match(rows(doc)["Retention before"], /720 hours \(hourly\), 7 days \(daily\)/);
  assert.match(rows(doc)["Retention after"], /720 hours \(hourly\), 3 days \(daily\)/);
  assert.equal(rows(doc)["Becomes deletable"], "2 existing snapshots that are kept now.");
  const planned = sent(calls, "retention_plan");
  assert.equal(planned.length, 2);
  assert.equal(planned[1].payload.retention.daily, 3);
  assert.equal(planned[1].payload.retention.hourly, 720);
});

test("wider retention asks for no count", async (t) => {
  const { doc, calls } = await open(t, listed(policy), "Edit");
  type(doc, "daily", "30");
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.equal(rows(doc)["Retention before"], undefined);
  assert.equal(sent(calls, "retention_plan").length, 0);
});

test("automatic deletion is refused while every Retain for is zero", async (t) => {
  const { doc, calls } = await open(t, listed(policy));
  type(doc, "cleanup", true);
  type(doc, "daily", "0");
  await click(button(doc, "Review & create policy"));
  assert.equal(alert(doc).hidden, false);
  assert.equal(alert(doc).textContent, "Automatic deletion needs at least one Retain for value above 0. Set one, or turn off automatic deletion.");
  assert.equal(dialog(doc).querySelector("[data-confirm]"), null);
  assert.doesNotMatch(dialog(doc).textContent, /no limits set/);
  assert.equal(sent(calls, "definition_save").length, 0);
});

test("Retain for can be emptied and typed again", async (t) => {
  const { doc } = await open(t, listed(policy));
  type(doc, "daily", "");
  assert.equal(input(doc, "daily").value, "");
  type(doc, "daily", "30");
  assert.equal(input(doc, "daily").value, "30");
  type(doc, "period_weekly", true);
  assert.equal(input(doc, "weekly").value, "4");
});

test("while saving nothing can leave or repeat the dialog, and a retry reuses the id", async (t) => {
  const first = deferred();
  let attempts = 0;
  const { doc, calls } = await open(t, (action, payload) => {
    if (action === "definition_save") return ++attempts === 1 ? first.promise : { id: payload.id, revision: 1, enabled: false };
    if (action === "definition_review") return { token: "token" };
  });
  await click(button(doc, "Review & create policy"));
  await click(button(doc, "Create policy"));
  assert.equal(button(doc, "Back to settings").disabled, true);
  assert.equal(button(doc, "Close").disabled, true);
  assert.equal(button(doc, "Create policy").disabled, true);
  doc.dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  dialog(doc).dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await flush();
  assert.ok(dialog(doc), "Escape does not close a save in flight");
  first.reject(new Error("NETWORK"));
  await flush(30);
  assert.equal(button(doc, "Close").disabled, false);
  await click(button(doc, "Create policy"));
  await flush(30);
  const saves = sent(calls, "definition_save");
  assert.equal(saves.length, 2);
  assert.match(saves[0].payload.id, /^[0-9a-f]{32}$/);
  assert.equal(saves[1].payload.id, saves[0].payload.id);
});

test("a lost Enable response is answered with the state the server has", async (t) => {
  let saved = null;
  const { doc } = await open(t, (action, payload) => {
    if (action === "definition_save") return (saved = { ...policy, id: payload.id, revision: 1, enabled: false });
    if (action === "definition_review") return { token: "token" };
    if (action === "definition_control") return Promise.reject(new Error("NETWORK"));
    if (action === "definitions") return saved ? [{ ...saved, enabled: true, revision: 2 }] : [];
  });
  await click(button(doc, "Review & create policy"));
  await click(button(doc, "Create policy"));
  await flush(60);
  assert.equal(dialog(doc), null);
  assert.doesNotMatch(doc.body.textContent, /saved but not enabled/);
  assert.match(doc.querySelector('[role="status"]').textContent, /Policy saved and enabled/);
});

test("a replication review says that receiver copies are deleted too", async (t) => {
  const view = await open(t, listed({ ...job, enabled: false }), "Edit", "Replication");
  const { doc } = view;
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  type(doc, "enabled", true);
  await click(button(doc, "Review definition"));
  await flush(30);
  assert.match(rows(doc)["Old snapshot deletion"], /their copies on Backup box/);
});

test("the Enable review shows retention and automatic deletion", async (t) => {
  const view = setup(inventory, listed({ ...job, enabled: false }));
  t.after(() => view.close());
  await view.app.refresh();
  const { doc } = view;
  await nav(doc, "Replication");
  await click(button(doc, "Enable"));
  const shown = Object.fromEntries([...dialog(doc).querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
  assert.match(shown["Retention"], /7 days \(daily\)/);
  assert.match(shown["Old snapshot deletion"], /^On — delete snapshots outside 7 days \(daily\).*their copies on Backup box/);
});

const finished = (extra = {}) => ({
  id: "j9",
  type: "replication",
  state: "completed",
  definition_id: "r1",
  scope: { objects: [source], targets: [], exclusions: [] },
  payload: [],
  created: 1766000000,
  updated: 1766000100,
  stages: [],
  retained: [],
  ...extra,
});

test("a replication with blocked deletion is completed with warnings, not plainly completed", async (t) => {
  const row = { ...job, last_job: { id: "j9", state: "completed", updated: 1766000100, warning: "COMMON_PARENT_UNVERIFIED" } };
  const view = setup(inventory, (action) =>
    action === "definitions" ? [row] : action === "jobs" ? { active: [], jobs: [finished({ cleanup_warning: "COMMON_PARENT_UNVERIFIED" })], total: 1, running: 0 } : action === "credentials" ? [credential] : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Replication");
  assert.match(view.doc.querySelector('tr[data-definition-id="r1"]').textContent, /Completed with warnings/);
  await nav(view.doc, "Jobs");
  const card = view.doc.querySelector('.btrd-job[data-job-id="j9"]').textContent;
  assert.match(card, /Completed with warnings/);
  assert.match(card, /Old snapshot deletion was blocked: .+ Nothing was deleted\./);
});

test("polling Jobs keeps the focus inside a job card and leaves a focused select alone", async (t) => {
  let updated = 1766000100;
  const view = setup(inventory, (action) =>
    action === "jobs" ? { active: [finished({ state: "running", updated: ++updated, progress: updated % 90 })], jobs: [], total: 0, running: 1 } : undefined,
  { jobsPoll: 15 });
  t.after(() => view.close());
  await view.app.refresh();
  const { doc } = view;
  await nav(doc, "Jobs");
  const inCard = () => doc.querySelector('.btrd-job[data-job-id="j9"] button, .btrd-job[data-job-id="j9"] summary');
  inCard().focus();
  const tag = doc.activeElement.tagName, label = "";
  const before = doc.querySelector('.btrd-job[data-job-id="j9"]');
  await flush(120);
  assert.notEqual(doc.querySelector('.btrd-job[data-job-id="j9"]'), before, "the card was redrawn");
  assert.equal(doc.activeElement.tagName + label, tag + label);
  assert.ok(doc.activeElement.closest('.btrd-job[data-job-id="j9"]'));
  const select = doc.querySelector('select[aria-label="Job type"]');
  select.focus();
  await flush(120);
  assert.equal(doc.querySelector('select[aria-label="Job type"]'), select, "an open select is not replaced");
  select.blur();
  await flush(120);
  assert.notEqual(doc.querySelector('select[aria-label="Job type"]'), select);
});

test("choosing a policy row with Enter keeps the focus on it", async (t) => {
  const view = setup(inventory, listed(policy));
  t.after(() => view.close());
  await view.app.refresh();
  const { doc } = view;
  await nav(doc, "Snapshot Policies");
  const row = doc.querySelector('tr[data-definition-id="p1"]');
  row.focus();
  row.dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await flush(30);
  assert.equal(doc.activeElement.getAttribute("data-definition-id"), "p1");
});

test("Data Protection shows the age and status of the latest snapshot, and the header opens subvolume actions", async (t) => {
  const day = 86400;
  const snapshot = subvolume("apps/snap", "t", { ro: true, parent_uuid: "s", otime: { sec: Math.floor(Date.now() / 1000) - 3 * day - 60, nsec: 0 } });
  // The server's clock and the time of the snapshot are one clock.
  const view = setup({ ...inventoryWith([subvolume("apps", "s"), snapshot]), timestamp: Math.floor(Date.now() / 1000) });
  t.after(() => view.close());
  await view.app.refresh();
  const { doc } = view;
  await nav(doc, "Subvolumes");
  await click(doc.querySelector('[data-ref-uuid="s"]'));
  await flush(30);
  const values = () =>
    Object.fromEntries([...doc.querySelectorAll(".btrd-overview-card dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
  assert.equal(values()["Snapshot status"], "Latest direct snapshot");
  assert.equal(values()["Snapshot age"], "3 days");
  await click([...doc.querySelectorAll(".btrd-dataset-hero button")].find((node) => node.textContent === "Subvolume actions"));
  assert.equal(doc.querySelector('[data-tab="actions"]').getAttribute("aria-pressed"), "true");
});

test("Run now promises a first full copy only to a job whose grant carries it", async (t) => {
  const text = async (grant) => {
    const { doc } = await open(t, listed({ ...job, grant }, (action) =>
      action === "replication_preview"
        ? { ready: true, source_label: "apps", targets: [{ label: "/mnt/pool" }], blockers: [] }
        : undefined,
    ), "Run now", "Replication");
    await click(button(doc, "Continue to review"));
    assert.ok(dialog(doc).textContent.includes("Apps offsite"), "the run review is open");
    return dialog(doc).textContent;
  };
  assert.match(await text({ revision: 4, first_full: true }), /First copy/);
  assert.doesNotMatch(await text({ revision: 4 }), /First copy/);
});

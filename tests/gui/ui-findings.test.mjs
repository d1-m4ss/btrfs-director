// Findings of a walk through the page as a user: questions before Cancel and Delete, an empty name,
// a word after Create, readable durations, the menu and the small texts.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (scope, text) => [...scope.querySelectorAll("button")].find((node) => node.textContent === text);
const sent = (calls, action) => calls.filter((call) => call.action === action);
const said = (doc) => [...dialog(doc).querySelectorAll(".btrd-action-body p")].map((node) => node.textContent);
function set(doc, name, value) {
  const node = input(doc, name);
  if (node.type === "checkbox") node.checked = value;
  else node.value = value;
  node.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  node.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}
async function open(t, data = inventory, handler = null, options = {}) {
  const view = setup(data, handler, options);
  t.after(() => view.close());
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  return view;
}
const job = (id, state, extra = {}) => ({
  id,
  type: "snapshot",
  state,
  authorization: { kind: "review" },
  scope: { objects: [source], targets: [], exclusions: [] },
  payload: {},
  created: 1766000000,
  updated: 1766000100,
  stages: [],
  retained: [],
  ...extra,
});
const jobsReply = (...rows) => {
  const active = rows.filter((row) => ["queued", "running"].includes(row.state));
  const done = rows.filter((row) => !active.includes(row));
  return { active, jobs: done, running: active.length, total: done.length };
};
const card = (doc, id) => doc.querySelector('.btrd-job[data-job-id="' + id + '"]');

test("Cancel owned job asks first and names the job; only Confirm cancel sends it", async (t) => {
  const definition = { id: "p1", revision: 1, kind: "policy", name: "Nightly", source, enabled: true, targets: [], timing: {}, retention: {} };
  const rows = jobsReply(job("waiting", "queued", { definition_id: "p1" }), job("working", "running"));
  const { doc, calls } = await open(t, inventory, (action) =>
    action === "jobs" ? rows : action === "definitions" ? [definition] : undefined,
    { jobsPoll: 100000 },
  );
  await nav(doc, "Jobs");
  await click(button(card(doc, "waiting"), "Cancel owned job"));
  assert.equal(sent(calls, "cancel").length, 0, "one click sends nothing");
  assert.equal(dialog(doc).getAttribute("aria-label"), "Cancel job");
  assert.deepEqual(said(doc), [
    "Cancel this job: Snapshot · apps · Nightly · manual run.",
    "It is waiting and is removed from the queue. If it has started by then, it is asked to stop; what it has already done is not undone.",
  ]);
  await click(button(dialog(doc), "Close"));
  assert.equal(dialog(doc), null);
  assert.equal(sent(calls, "cancel").length, 0, "Close sends nothing");

  await click(button(card(doc, "working"), "Cancel owned job"));
  assert.deepEqual(said(doc), [
    "Cancel this job: Snapshot · apps · manual run.",
    "It is running and is asked to stop. What it has already done is not undone.",
  ]);
  await click(button(dialog(doc), "Confirm cancel"));
  assert.deepEqual(sent(calls, "cancel").map((call) => ({ ...call.payload })), [{ job_id: "working" }]);
  assert.equal(dialog(doc), null);
});

test("Cancel of a running device job says where it is cancelled and offers no Confirm", async (t) => {
  const rows = jobsReply(...["device-add", "device-remove", "device-replace", "device-resize"].map((type) => job(type, "running", { type })), job("later", "queued", { type: "device-remove" }));
  const { doc } = await open(t, inventory, (action) => (action === "jobs" ? rows : undefined), { jobsPoll: 100000 });
  await nav(doc, "Jobs");
  for (const [id, reason] of [
    ["device-add", "Adding a device cannot be cancelled."],
    ["device-remove", "This device operation is cancelled in Devices & Health, not here."],
    ["device-replace", "This device operation is cancelled in Devices & Health, not here."],
    ["device-resize", "This device operation is cancelled in Devices & Health, not here."],
  ]) {
    await click(button(card(doc, id), "Cancel owned job"));
    assert.match(said(doc)[0], /^Job: /);
    assert.equal(said(doc)[1], reason);
    assert.equal(dialog(doc).querySelector("[data-confirm]"), null, id);
    await click(button(dialog(doc), "Close"));
  }
  await click(button(card(doc, "later"), "Cancel owned job"));
  assert.equal(said(doc)[1], "It is waiting and is removed from the queue. If it has already started by then, it cannot be cancelled here.");
  assert.equal(dialog(doc).querySelector("[data-confirm]").textContent, "Confirm cancel");
});

test("Close gives the focus back to the button although the page was drawn again under the dialog", async (t) => {
  let reads = 0;
  const { doc } = await open(t, inventory, (action) =>
    action === "jobs" ? jobsReply(job("working", "running", { updated: 1766000100 + ++reads }), job("old", "completed")) : undefined,
    { jobsPoll: 40 },
  );
  await nav(doc, "Jobs");
  for (const find of [() => button(card(doc, "working"), "Cancel owned job"), () => button(doc, "Delete finished jobs")]) {
    const pressed = find();
    pressed.focus();
    await click(pressed);
    for (let i = 0; i < 50 && find() === pressed; i++) await flush(20);
    assert.notEqual(find(), pressed, "the page was drawn again");
    await click(button(dialog(doc), "Close"));
    await flush();
    assert.equal(doc.activeElement.textContent, pressed.textContent);
  }
});

test("Delete finished jobs asks first and names which and how many; only Confirm delete sends it", async (t) => {
  const rows = jobsReply(job("a", "completed"), job("b", "failed"));
  const { doc, calls } = await open(t, inventory, (action) =>
    action === "jobs" ? rows : action === "jobs_delete_finished" ? { deleted: 2, message: "Deleted 2 finished job record(s)." } : undefined,
    { jobsPoll: 100000 },
  );
  await nav(doc, "Jobs");
  const press = () => click(button(doc, "Delete finished jobs"));
  await press();
  assert.equal(sent(calls, "jobs_delete_finished").length, 0, "one click sends nothing");
  assert.equal(dialog(doc).getAttribute("aria-label"), "Delete finished jobs");
  assert.deepEqual(said(doc), [
    "Delete the records of finished jobs matched by these filters: Job status “All”, Job type “All types”.",
    "2 finished job records match now.",
    "Only job records are removed, never data. Queued or running work, recovery data, retained originals, damaged journals and records that control a scrub or balance are kept. The newest result of each policy or replication and a device replace that may go on are kept too.",
  ]);
  await click(button(dialog(doc), "Close"));
  assert.equal(dialog(doc), null);
  assert.equal(sent(calls, "jobs_delete_finished").length, 0, "Close sends nothing");

  const box = doc.querySelector('input[aria-label="Everything, ignore the filters"]');
  box.checked = true;
  box.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  await press();
  assert.deepEqual(said(doc), [
    "Delete the records of all finished jobs. The filters are ignored.",
    "2 finished job records match now.",
    "Only job records are removed, never data. Queued or running work, recovery data, retained originals, damaged journals and records that control a scrub or balance are kept.",
  ]);
  await click(button(dialog(doc), "Confirm delete"));
  assert.deepEqual(sent(calls, "jobs_delete_finished").map((call) => ({ ...call.payload })), [{ group: "all", type: "all", everything: true }]);
  assert.equal(dialog(doc), null);
  assert.match(doc.querySelector(".btrd-section").textContent, /Deleted 2 finished job record\(s\)\./);

  // With a filter and Everything, the number on the page does not count what is deleted.
  const type = doc.querySelector('select[aria-label="Job type"]');
  type.value = "snapshot";
  type.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  await flush();
  await press();
  assert.deepEqual(said(doc), [
    "Delete the records of all finished jobs. The filters are ignored.",
    "Only job records are removed, never data. Queued or running work, recovery data, retained originals, damaged journals and records that control a scrub or balance are kept.",
  ]);
});

test("Delete record removes one chosen finished job after confirmation and is hidden on active or held jobs", async (t) => {
  const rows = jobsReply(
    job("done1", "completed"),
    job("held1", "completed", { holds: 1 }),
    job("run1", "running"),
  );
  const { doc, calls } = await open(t, inventory, (action) =>
    action === "jobs" ? rows : action === "jobs_delete_one" ? { deleted: 1, job_id: "done1", message: "Deleted 1 finished job record." } : undefined,
    { jobsPoll: 100000 },
  );
  await nav(doc, "Jobs");
  assert.equal(card(doc, "run1").querySelector('[data-delete-job]'), null, "running job has no Delete record");
  assert.equal(card(doc, "held1").querySelector('[data-delete-job]'), null, "held job has no Delete record");
  const headerDelete = card(doc, "done1").querySelector('.btrd-job-summary [data-delete-job="done1"]');
  assert.ok(headerDelete, "delete icon button is visible on the collapsed job card header");
  await click(headerDelete);
  assert.equal(card(doc, "done1").querySelector("details").open, false, "clicking the header delete icon does not expand the card");
  assert.equal(sent(calls, "jobs_delete_one").length, 0, "one click sends nothing");
  assert.equal(dialog(doc).getAttribute("aria-label"), "Delete job record");
  assert.deepEqual(said(doc), [
    "Delete this job record: Snapshot · apps · manual run.",
    "Only the job record is removed, never data.",
  ]);
  await click(button(dialog(doc), "Close"));
  assert.equal(sent(calls, "jobs_delete_one").length, 0);
  await click(card(doc, "done1").querySelector('[data-delete-job="done1"]'));
  await click(button(dialog(doc), "Confirm delete"));
  assert.deepEqual(sent(calls, "jobs_delete_one").map((call) => ({ ...call.payload })), [{ job_id: "done1" }]);
  assert.equal(dialog(doc), null);
  assert.match(doc.querySelector(".btrd-section").textContent, /Deleted 1 finished job record\./);
});

for (const [action, title] of [["create", "Create subvolume"], ["clone", "Clone"], ["rename", "Rename"]])
  test(title + " stays on the form until a name is given", async (t) => {
    const { doc, calls } = await open(t, inventoryWith([subvolume("apps", "s", { ro: action === "clone" })]));
    await nav(doc, "Subvolumes");
    if (action === "create") await click(button(doc, "Create subvolume"));
    else {
      await click(doc.querySelector('[data-ref-uuid="s"]'));
      await click(doc.querySelector('[data-tab="actions"]'));
      await click(doc.querySelector('[data-action="' + action + '"]'));
    }
    const name = input(doc, "name");
    const review = dialog(doc).querySelector("[data-review-submit]");
    for (const value of ["", "   "]) {
      name.value = value;
      await click(review);
      assert.equal(sent(calls, "review").length, 0, JSON.stringify(value));
      assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]').textContent, "Enter a subvolume name.");
      assert.equal(dialog(doc).querySelector("form").hidden, false);
      assert.equal(dialog(doc).querySelector("[data-confirm]"), null);
      assert.equal(review.disabled, false);
      assert.equal(doc.activeElement, name);
    }
    name.value = "media";
    await click(review);
    assert.deepEqual(sent(calls, "review").map((call) => call.payload.name), ["media"]);
    assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]'), null);
  });

test("Clone is not offered for a writable subvolume, and says where it is", async (t) => {
  const { doc, calls } = await open(t);
  await nav(doc, "Subvolumes");
  await click(doc.querySelector('[data-ref-uuid="s"]'));
  await click(doc.querySelector('[data-tab="actions"]'));
  const clone = doc.querySelector('[data-action="clone"]');
  assert.equal(clone.disabled, true);
  assert.equal(clone.getAttribute("aria-description"), "Clone works on a snapshot: take one, then use Snapshots, Operations, Clone.");
  await click(clone);
  assert.equal(dialog(doc), null);
  assert.equal(sent(calls, "review").length, 0);
});

const saving = (call, payload) => {
  if (call === "definition_save") return { id: payload.id, revision: 1, enabled: false };
  if (call === "definition_review") return { token: "t" };
};
for (const [section, start, confirm, active, message] of [
  ["Snapshot Policies", "New policy", "Create policy", true, "Policy “apps” created and enabled."],
  ["Snapshot Policies", "New policy", "Create policy", false, "Policy “apps” created. It is not enabled."],
  ["Replication", "New replication", "Create job", true, "Replication job “apps” created and enabled."],
  ["Replication", "New replication", "Create job", false, "Replication job “apps” created. It is not enabled."],
])
  test(confirm + " says what was made: " + message, async (t) => {
    const { doc } = await open(t, inventory, saving);
    await nav(doc, section);
    await click(button(doc, start));
    if (confirm === "Create job") {
      await click(button(doc, "Next"));
      await click(button(doc, "Next"));
    }
    if (!active) input(doc, "enabled").click();
    await click(dialog(doc).querySelector("[data-review-submit]"));
    await click(button(doc, confirm));
    await flush(30);
    assert.equal(dialog(doc), null);
    assert.equal(doc.querySelector('[role="status"]').textContent, message);
  });

test("a list that could not be read after Create is still said beside the success", async (t) => {
  let saved = false;
  const { doc } = await open(t, inventory, (action, payload) => {
    if (action === "definition_save") saved = true;
    if (action === "inventory" && saved) throw Object.assign(new Error("The server is busy."), { code: "X" });
    return saving(action, payload);
  });
  await nav(doc, "Snapshot Policies");
  await click(button(doc, "New policy"));
  await click(dialog(doc).querySelector("[data-review-submit]"));
  await click(button(doc, "Create policy"));
  await flush(30);
  const status = doc.querySelector('[role="status"]');
  assert.equal(status.textContent, "Policy “apps” created and enabled. The list could not be read again: The server is busy.");
  assert.equal(status.dataset.error, "true");
});

test("a list that was read, but is incomplete, is not called unread after Create", async (t) => {
  const partial = { ...inventoryWith([subvolume("apps", "s")]), complete: false, issues: [{ code: "MOUNT_CHANGED", mountpoint: "/mnt/other" }] };
  const { doc } = await open(t, partial, saving);
  await nav(doc, "Snapshot Policies");
  const warning = doc.querySelector('[role="status"]').textContent;
  assert.equal(doc.querySelector('[role="status"]').dataset.error, "true", "the page itself marks an incomplete list");
  await click(button(doc, "New policy"));
  await click(dialog(doc).querySelector("[data-review-submit]"));
  await click(button(doc, "Create policy"));
  await flush(30);
  // The warning is a standing one: it stays separated from the creation success.
  assert.equal(doc.querySelector('[role="status"]').textContent, "Policy “apps” created and enabled. Current list warning: " + warning);
  assert.equal(doc.querySelector('[role="status"]').dataset.error, "true");
});

test("creating a policy again with a standing warning keeps the warning prefix single", async (t) => {
  const partial = { ...inventoryWith([subvolume("apps", "s")]), complete: false, issues: [{ code: "MOUNT_CHANGED", mountpoint: "/mnt/other" }] };
  const { doc } = await open(t, partial, saving);
  await nav(doc, "Snapshot Policies");
  const warning = doc.querySelector('[role="status"]').textContent;
  for (let i = 0; i < 2; i += 1) {
    await click(button(doc, "New policy"));
    await click(dialog(doc).querySelector("[data-review-submit]"));
    await click(button(doc, "Create policy"));
    await flush(30);
    const status = doc.querySelector('[role="status"]');
    assert.equal(status.textContent, "Policy “apps” created and enabled. Current list warning: " + warning);
    assert.equal(status.textContent.split("Current list warning:").length, 2);
    assert.equal(status.dataset.error, "true");
  }
});

test("a job card says how long it ran in days, hours, minutes and seconds", async (t) => {
  const spans = [
    [0, "0 s"], [42, "42 s"], [59, "59 s"], [60, "1 min"], [393, "6 min 33 s"], [3599, "59 min 59 s"],
    [3600, "1 h"], [3993, "1 h 6 min"], [86399, "23 h 59 min"], [86400, "1 d"], [183600, "2 d 3 h"],
  ];
  const rows = jobsReply(...spans.map(([seconds]) => job("j" + seconds, "completed", { started_at: 1766000000, finished_at: 1766000000 + seconds })));
  const { doc } = await open(t, inventory, (action) => (action === "jobs" ? rows : undefined), { jobsPoll: 100000 });
  await nav(doc, "Jobs");
  for (const [seconds, text] of spans)
    assert.equal(
      card(doc, "j" + seconds).querySelector(".btrd-job-times").textContent.split(" · ").find((part) => part.startsWith("Elapsed:")),
      "Elapsed: " + text,
    );
});

test("the Jobs page does not offer to open itself", async (t) => {
  const operation = { job: "j1", label: "the scrub of /mnt/pool", minutes: 3, blocks: true };
  const { doc } = await open(t, inventory, (action) =>
    action === "jobs" ? { ...jobsReply(job("j1", "running", { type: "scrub-start" })), operation } : undefined,
  );
  await flush(2700);
  const strip = () => doc.querySelector(".btrd-operation-bar:not([hidden])");
  const link = () => button(strip(), "Open in Jobs");
  assert.equal(link().hidden, false);
  await click(link());
  assert.equal(doc.querySelector('[data-section="Jobs"]').getAttribute("aria-current"), "page");
  assert.equal(link().hidden, true, "on Jobs");
  assert.match(strip().textContent, /^Running now:Scrub of \/mnt\/pool · 3 minOther changes wait until it finishes\./);
  await nav(doc, "Settings");
  assert.equal(link().hidden, false, "back on another page");
});

test("the strip of running work says hours after the first hour", async (t) => {
  for (const [minutes, text] of [[0, "under 1 min"], [59, "59 min"], [75, "1 h 15 min"], [1500, "1 d 1 h"]]) {
    const { doc } = await open(t, inventory, (action) =>
      action === "jobs" ? { ...jobsReply(job("j1", "running", { type: "scrub-start" })), operation: { job: "j1", label: "the scrub of /mnt/pool", minutes, blocks: false } } : undefined,
      { jobsPoll: 50 },
    );
    await flush(300);
    assert.equal(doc.querySelector(".btrd-operation-text").textContent, "Scrub of /mnt/pool · " + text);
  }
});

test("one object and one search match are counted in the singular", async (t) => {
  for (const [volumes, text] of [[[], "1 visible object"], [[subvolume("apps", "s")], "2 visible objects"]]) {
    const { doc } = await open(t, inventoryWith(volumes));
    await nav(doc, "Subvolumes");
    const line = [...doc.querySelectorAll("p.btrd-muted")].find((node) => node.textContent.includes("visible object"));
    assert.equal(line.textContent, text);
  }
  const { doc } = await open(t, inventoryWith([subvolume("apps", "s"), subvolume("media", "m")]));
  await nav(doc, "Subvolumes");
  const search = doc.querySelector('input[placeholder="Search subvolumes..."]');
  search.value = "apps";
  search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await flush();
  const line = [...doc.querySelectorAll("p.btrd-muted")].find((node) => node.textContent.includes("visible object"));
  assert.match(line.textContent, /^1 match · /);
});

test("a long subvolume name is cut between words in the default policy name", async (t) => {
  const cases = [
    ["a", "Очень длинное имя подтома с пробелами, кириллицей и ещё одним словом", "Очень длинное имя подтома с пробелами, кириллицей и"],
    ["b", "a".repeat(90) + " bb, " + "c".repeat(20), "a".repeat(90) + " bb"],
    ["c", "a".repeat(92) + " — " + "c".repeat(20), "a".repeat(92)],
    ["d", "a".repeat(95) + " bbbb tail", "a".repeat(95) + " bbbb"],
    ["e", "w".repeat(150), "w".repeat(100)],
    ["g", "vm-" + "w".repeat(150), "vm-" + "w".repeat(97)],
    ["f", "short-name_", "short-name_"],
  ];
  const { doc } = await open(t, inventoryWith(cases.map(([uuid, name]) => subvolume(name, uuid))));
  await nav(doc, "Snapshot Policies");
  await click(button(doc, "New policy"));
  for (const [uuid, , expected] of cases) {
    set(doc, "source_uuid", uuid);
    assert.equal(input(doc, "name").value, expected, uuid);
  }
});

test("the refusal of an empty policy name takes the user to the name field", async (t) => {
  const view = await open(t);
  const { doc } = view;
  const scrolled = [];
  view.dom.window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  await nav(doc, "Snapshot Policies");
  await click(button(doc, "New policy"));
  set(doc, "name", "  ");
  scrolled.length = 0;
  await click(button(doc, "Review & create policy"));
  assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]').textContent, "Enter a policy name.");
  assert.deepEqual(scrolled.map((node) => node.name || node.className), ["name"]);
  assert.equal(doc.activeElement, input(doc, "name"));
  // Outside the part that scrolls, right above the buttons: seen together with the name field.
  assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]').nextElementSibling, dialog(doc).querySelector(".btrd-action-footer"));
  await click(button(dialog(doc), "Close"));

  await nav(doc, "Replication");
  await click(button(doc, "New replication"));
  set(doc, "name", "");
  await click(button(doc, "Next"));
  assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]').textContent, "Enter a job name.");
  assert.equal(doc.activeElement, input(doc, "name"));
});

test("Devices & Health stays marked in the menu on Filesystem & scrub", async (t) => {
  const { doc } = await open(t);
  const marked = () =>
    [...doc.querySelectorAll('nav[aria-label="Plugin sections"] button')]
      .filter((node) => node.getAttribute("aria-current") === "page" || node.getAttribute("aria-pressed") === "true")
      .map((node) => [node.dataset.section, node.getAttribute("aria-current"), node.getAttribute("aria-pressed")]);
  await nav(doc, "Subvolumes");
  await click(button(doc, "Filesystem & scrub"));
  assert.equal(doc.querySelector(".btrd-breadcrumb strong").textContent, "Filesystem & scrub");
  assert.deepEqual(marked(), [["Devices", "page", "true"]]);
  await nav(doc, "Devices & Health");
  assert.equal(doc.querySelector(".btrd-breadcrumb strong").textContent, "Devices & Health");
  assert.deepEqual(marked(), [["Devices", "page", "true"]]);
});

// Findings of the review of phase 12, in the interface.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, deferred, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const credential = { id: "cred-1", name: "Backup box", host: "192.0.2.9", fingerprint: "SHA256:x" };
const second = { id: "cred-2", name: "Second box", host: "192.0.2.10", fingerprint: "SHA256:y" };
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
  retention: { daily: 30 },
};
const job = {
  ...policy,
  id: "r1",
  kind: "replication",
  name: "Apps offsite",
  targets: [{ id: "x", type: "ssh", credential_id: "cred-1" }],
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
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
async function open(t, handler, label = "Edit", section = "Snapshot Policies", inv = inventory) {
  const view = setup(inv, handler);
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, section);
  await click(button(view.doc, label));
  await flush();
  return view;
}
const listed =
  (definition, extra = () => undefined, credentials = [credential, second]) =>
  (action, payload) => {
    if (action === "definitions") return [definition];
    const own = extra(action, payload);
    if (own !== undefined) return own;
    if (action === "credentials") return credentials;
    if (action === "definition_save") return { ...definition, revision: definition.revision + 1, enabled: false };
    if (action === "definition_review") return { token: "token" };
  };
const toReview = async (doc) => {
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  await click(button(doc, "Review definition"));
  await flush(30);
};

test("a field edited while deletions are counted changes neither the review nor what is saved", async (t) => {
  const counting = deferred();
  const { doc, calls } = await open(t, listed(policy, (action) => (action === "retention_plan" ? counting.promise : undefined)));
  type(doc, "daily", "7");
  await click(button(doc, "Review changes"));
  assert.equal(input(doc, "daily").matches(":disabled"), true, "the form is locked while counting");
  type(doc, "daily", "30");
  type(doc, "name", "Other");
  type(doc, "cleanup", false);
  counting.resolve({ blocked: false, delete: [] });
  await flush(30);
  assert.equal(rows(doc)["Policy name"], "Apps");
  assert.equal(rows(doc)["Retention"], "7 days (daily)");
  assert.match(rows(doc)["Old snapshot deletion"], /^On — delete snapshots outside 7 days/);
  await click(button(doc, "Save changes"));
  const payload = sent(calls, "definition_save")[0].payload;
  assert.deepEqual([payload.name, payload.daily, payload.cleanup], ["Apps", "7", true]);
});

test("destinations changed while deletions are counted do not reach the review, and Back waits", async (t) => {
  const counting = deferred();
  const { doc, calls } = await open(
    t,
    listed(job, (action) => (action === "retention_plan" ? counting.promise : undefined)),
    "Edit",
    "Replication",
  );
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  type(doc, "daily", "7");
  await click(button(doc, "Review definition"));
  assert.equal(button(doc, "Back").disabled, true);
  for (const option of input(doc, "credential_ids").options) option.selected = option.value === "cred-2";
  counting.resolve({ blocked: false, delete: [] });
  await flush(30);
  assert.match(rows(doc)["Destinations"], /^Backup box/);
  assert.doesNotMatch(rows(doc)["Destinations"], /Second box/);
  assert.equal(button(doc, "Back").disabled, false);
  await click(button(doc, "Save changes"));
  assert.deepEqual(Array.from(sent(calls, "definition_save")[0].payload.credential_ids), ["cred-1"]);
});

const unmounted = {
  ...job,
  cleanup: false,
  targets: [
    { id: "local_far", type: "local", ref: { fsid: "far", mount_identity: { root_token: Buffer.from("/mnt/backup").toString("base64url") } }, retention: { daily: 30 } },
    { id: "s9", type: "ssh", credential_id: "cred-9", ref: { mount_identity: { host: "192.0.2.99" } } },
    { id: "x", type: "ssh", credential_id: "cred-1" },
  ],
};

test("receivers that cannot be offered are shown as unavailable and kept", async (t) => {
  const { doc, calls } = await open(t, listed(unmounted), "Edit", "Replication");
  await click(button(doc, "Next"));
  const kept = () => [...dialog(doc).querySelectorAll("[data-kept-receiver]")].map((node) => node.textContent);
  assert.equal(kept().length, 2);
  assert.match(kept()[0], /\/mnt\/backup — unavailable, kept as saved/);
  assert.match(kept()[1], /SSH 192\.0\.2\.99 — unavailable, kept as saved/);
  await click(button(doc, "Next"));
  await click(button(doc, "Review definition"));
  await flush(30);
  assert.match(rows(doc)["Destinations"], /\/mnt\/backup \(unavailable\)/);
  assert.match(rows(doc)["Destinations"], /SSH 192\.0\.2\.99 \(unavailable\)/);
  await click(button(doc, "Save changes"));
  assert.deepEqual(Array.from(sent(calls, "definition_save")[0].payload.keep_target_ids), ["local_far", "s9"]);
});

test("an unavailable receiver leaves the job only by Remove", async (t) => {
  const { doc, calls } = await open(t, listed(unmounted), "Edit", "Replication");
  await click(button(doc, "Next"));
  await click(dialog(doc).querySelector("[data-kept-receiver] button"));
  await click(button(doc, "Next"));
  await click(button(doc, "Review definition"));
  await flush(30);
  assert.doesNotMatch(rows(doc)["Destinations"], /backup/);
  await click(button(doc, "Save changes"));
  assert.deepEqual(Array.from(sent(calls, "definition_save")[0].payload.keep_target_ids), ["s9"]);
});

test("SSH receivers stay when the saved keys cannot be read", async (t) => {
  const { doc, calls } = await open(
    t,
    listed(job, (action) => (action === "credentials" ? Promise.reject(new Error("STATE_UNAVAILABLE")) : undefined)),
    "Edit",
    "Replication",
  );
  await toReview(doc);
  await click(button(doc, "Save changes"));
  assert.deepEqual(Array.from(sent(calls, "definition_save")[0].payload.keep_target_ids), ["x"]);
});

test("the review of a replication job says what each receiver keeps", async (t) => {
  const own = { ...job, targets: [{ id: "x", type: "ssh", credential_id: "cred-1", retention: { daily: 90 } }, { id: "y", type: "ssh", credential_id: "cred-2" }] };
  const { doc } = await open(t, listed(own), "Edit", "Replication");
  await toReview(doc);
  assert.equal(
    rows(doc)["Retention on receivers"],
    "Backup box (192.0.2.9): 90 days (daily), its own; Second box (192.0.2.10): 30 days (daily), same as the source",
  );
});

const interrupted = {
  id: "j1",
  type: "replication",
  state: "recovery_required",
  definition_id: "r1",
  scope: { objects: [source], targets: [], exclusions: [] },
  payload: [],
  created: 1766000000,
  updated: 1766000100,
  stages: [],
  retained: [],
  holds: 2,
};
const jobsView = async (t, record) => {
  const view = setup(inventory, (action) =>
    action === "jobs" ? { active: record.state === "recovery_required" ? [record] : [], jobs: record.state === "recovery_required" ? [] : [record] } : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  return view.doc;
};

test("an interrupted run says its copies and snapshots stay held until Release", async (t) => {
  const text = (await jobsView(t, interrupted)).body.textContent;
  assert.match(text, /Snapshots and copies made by this run stay held: automatic deletion skips them until you use Review recovery and then Release retained\./);
});

test("an acknowledged run still says so while it holds them", async (t) => {
  const text = (await jobsView(t, { ...interrupted, state: "cancelled", stages: [{ name: "recovery-acknowledged", time: 1766000200 }] })).body.textContent;
  assert.match(text, /Snapshots and copies made by this run stay held: automatic deletion skips them until you use Release retained\./);
});

test("a damaged retention journal marks the job and its definition", async (t) => {
  const record = { ...interrupted, state: "failed", holds: 0, stages: [{ name: "retention-unverified", time: 1766000200, evidence: { code: "JOURNAL_DAMAGED" } }] };
  const text = (await jobsView(t, record)).body.textContent;
  assert.match(text, /The record of old snapshot deletion for this run is damaged/);
  assert.doesNotMatch(text, /deletions of this run could not be checked/);
  const view = setup(inventory, (action) => (action === "definitions" ? [{ ...policy, retention_journal_damaged: "j1" }] : undefined));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  assert.match(view.doc.querySelector(".btrd-protection-inspector").textContent, /The record of old snapshot deletion for one run is damaged/);
});

test("a damaged journal review names the pool that was not searched", async (t) => {
  const record = { ...interrupted, type: "restore", problem: "invalid_journal", holds: 0 };
  const view = setup(inventory, (action) =>
    action === "jobs"
      ? { active: [record], jobs: [] }
      : action === "journal_review"
        ? { token: "t", summary: { unknown: "1 journal line cannot be read.", identified: [], mentioned: [], unchecked: ["/mnt/backup"] } }
        : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  await click(button(view.doc, "Review damaged journal"));
  await flush();
  const text = dialog(view.doc).textContent;
  assert.match(text, /Not searched: \/mnt\/backup is not mounted or could not be listed\. Objects this job saved there cannot be listed\./);
  assert.doesNotMatch(text, /No object could be identified/);
  assert.match(text, /No object was identified on the pools that were searched\./);
});

// ---- a saved value the form cannot offer is never swapped for another ----

const token = (text) => Buffer.from(text).toString("base64url");
const goneSource = { fsid: "far", uuid: "gone", subvol_id: "300", path_token: token("data"), mount_identity: { mount_id: "9", root_token: token("/mnt/tank") } };
const orphan = { ...policy, source: goneSource };
const sourceSelect = (doc) => input(doc, "source_uuid");
const shownOption = (select) => select.options[select.selectedIndex]?.textContent;

test("a source that is not found stays selected as unavailable and blocks the review", async (t) => {
  const { doc, calls } = await open(t, listed(orphan));
  assert.equal(sourceSelect(doc).value, "gone");
  assert.equal(shownOption(sourceSelect(doc)), "/mnt/tank/data — unavailable");
  await click(button(doc, "Review changes"));
  const alert = dialog(doc).querySelector('[role="alert"]');
  assert.equal(alert.hidden, false);
  assert.equal(alert.textContent, "The source /mnt/tank/data is not available. Mount its pool, or choose another source.");
  assert.equal(dialog(doc).querySelector("[data-confirm]"), null);
  assert.equal(sent(calls, "definition_save").length, 0);
});

test("the reason a review is refused is scrolled into view", async (t) => {
  const { doc } = await open(t, listed(orphan));
  const seen = [];
  doc.defaultView.HTMLElement.prototype.scrollIntoView = function () {
    seen.push(this.getAttribute("role"));
  };
  await click(button(doc, "Review changes"));
  assert.deepEqual(seen, ["alert"]);
});

test("choosing another source is shown in the review as before and after", async (t) => {
  const { doc, calls } = await open(t, listed(orphan));
  type(doc, "source_uuid", "s");
  await click(button(doc, "Review changes"));
  await flush(30);
  assert.equal(rows(doc)["Subvolume"], "/mnt/tank/data (unavailable) → /mnt/pool/apps");
  await click(button(doc, "Save changes"));
  assert.equal(sent(calls, "definition_save")[0].payload.source_uuid, "s");
});

test("an unchanged source is shown once", async (t) => {
  const { doc } = await open(t, listed(policy));
  await click(button(doc, "Review changes"));
  assert.equal(rows(doc)["Subvolume"], "/mnt/pool/apps");
});

test("a saved value outside a list is kept, not replaced", async (t) => {
  const odd = { ...policy, cleanup: false, template: "from-later-version", timing: { frequency: "monthly", day: 31, hour: 1, minute: 0, timezone: "Mars/Olympus" } };
  const { doc, calls } = await open(t, listed(odd));
  assert.equal(input(doc, "template").value, "from-later-version");
  assert.equal(input(doc, "monthly_day").value, "31");
  await click(button(doc, "Review changes"));
  await flush(30);
  await click(button(doc, "Save changes"));
  const payload = sent(calls, "definition_save")[0].payload;
  assert.deepEqual([payload.template, payload.timezone, payload.day], ["from-later-version", "Mars/Olympus", "31"]);
});

// ---- narrow widths: actions stay reachable ----

async function narrow(t, definition, section = "Snapshot Policies") {
  const view = setup(inventory, listed(definition));
  t.after(() => view.close());
  const style = view.doc.createElement("style");
  style.textContent = ".btrd-protection-inspector{display:none}";
  view.doc.head.append(style);
  await view.app.refresh();
  await nav(view.doc, section);
  return view;
}

for (const key of ["click", "Enter"])
  test(`where the inspector is hidden, ${key} on a row opens its details and actions`, async (t) => {
    const { doc } = await narrow(t, policy);
    assert.equal(dialog(doc), null);
    const row = doc.querySelector('tr[data-definition-id="p1"]');
    if (key === "click") await click(row);
    else {
      row.dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key, bubbles: true }));
      await flush();
    }
    const opened = dialog(doc);
    assert.ok(opened, "details dialog");
    assert.match(opened.textContent, /Old snapshot deletion/);
    const labels = [...opened.querySelectorAll("button")].map((node) => node.textContent);
    for (const label of ["Inspect", "Edit", "Preview retention", "Run now", "Disable", "Remove policy"])
      assert.ok(labels.includes(label), label);
    assert.equal(opened.querySelector(".btrd-action-footer").textContent, "Close");
    await click([...opened.querySelectorAll("button")].find((node) => node.textContent === "Edit"));
    await flush();
    assert.equal(doc.querySelectorAll(".btrd-action-dialog").length, 1);
    assert.ok(input(doc, "daily"), "the edit form is open");
  });

test("where the inspector is visible, a row only selects", async (t) => {
  const { doc } = await open(t, listed(policy), "Edit");
  await click(button(doc, "Close"));
  await click(doc.querySelector('tr[data-definition-id="p1"]'));
  assert.equal(dialog(doc), null);
});

test("the damaged-record warning is at the top of the inspector", async (t) => {
  const view = setup(inventory, listed({ ...policy, retention_journal_damaged: "j1" }));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  const first = view.doc.querySelector(".btrd-protection-inspector-body").firstElementChild;
  assert.match(first.textContent, /The record of old snapshot deletion for one run is damaged/);
});

test("an unmounted local receiver is named by its last known path", async (t) => {
  const view = setup(inventory, listed(unmounted));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Replication");
  const text = view.doc.querySelector('tr[data-definition-id="r1"]').textContent;
  assert.match(text, /\/mnt\/backup \(unavailable\)/);
  assert.doesNotMatch(text, /Local receiver/);
});

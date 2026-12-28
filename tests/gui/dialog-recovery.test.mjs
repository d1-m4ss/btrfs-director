// Confirm dialogs: a changed finding waits for a new review, one click sends one request, and what the
// File Manager asked for is refused inside its window.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, deferred, inventory } from "./support.mjs";

const source = inventory.filesystems[0].subvolumes[0].ref;
const changed = "What was found changed since the review. Review it again.";
const job = (extra) => ({
  id: "j1",
  type: "scrub-start",
  state: "recovery_required",
  scope: { objects: [source], targets: [], exclusions: [] },
  payload: [],
  created: 1766000000,
  updated: 1766000100,
  stages: [],
  retained: [],
  ...extra,
});
const jobsView = async (t, record, handler) => {
  const view = setup(inventory, (action, payload) => {
    if (action === "jobs")
      return record.state === "recovery_required" ? { active: [record], jobs: [] } : { active: [], jobs: [record] };
    return handler(action, payload);
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  return view;
};
const pressed = (doc, name) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent.trim() === name);
const count = (calls, action) => calls.filter((call) => call.action === action).length;

test("the recovery review names a running device replace, not the last scrub", async (t) => {
  const scrub = { known: true, kernel_active: true, replace: true, owned: false, text: "UUID: x\nStatus: running\n" };
  const { doc } = await jobsView(t, job(), (action) => {
    if (action === "recovery_review") return { token: "t", summary: { job_id: "j1", discovery: { scrub } } };
  });
  await click(pressed(doc, "Review recovery"));
  const text = doc.querySelector('[role=dialog][aria-label="Review retained recovery evidence"]').textContent;
  assert.match(text, /A device replace is running\./);
  assert.doesNotMatch(text, /Statusrunning/);
});

test("a finding that changed before Confirm is reviewed again and read fresh", async (t) => {
  let reviews = 0;
  const { doc, calls } = await jobsView(t, job(), (action) => {
    if (action === "recovery_review") {
      reviews += 1;
      return { token: "t" + reviews, summary: { job_id: "j1", discovery: { scrub: { text: "Total to scrub: " + reviews + ".00MiB" } } } };
    }
    if (action === "recovery_resolve" && reviews === 1) throw new Error("Review scope or revision changed");
  });
  await click(pressed(doc, "Review recovery"));
  const dialog = doc.querySelector('[role=dialog][aria-label="Review retained recovery evidence"]');
  assert.match(dialog.textContent, /1\.00MiB/);
  const confirm = pressed(doc, "Confirm retained recovery");
  await click(confirm);
  assert.equal(dialog.querySelector("[role=alert]").textContent, changed);
  assert.equal(confirm.disabled, true, "Confirm waits for a new review");
  await click(confirm);
  assert.equal(count(calls, "recovery_resolve"), 1, "nothing is confirmed by itself");
  const again = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Review");
  assert.equal(again.hidden, false);
  await click(again);
  assert.match(dialog.textContent, /2\.00MiB/);
  assert.doesNotMatch(dialog.textContent, /1\.00MiB/);
  assert.equal(dialog.querySelector("[role=alert]"), null);
  assert.equal(confirm.disabled, false);
  await click(confirm);
  assert.equal(calls.filter((call) => call.action === "recovery_resolve").at(-1).payload.token, "t2");
  assert.equal(doc.querySelector('[aria-label="Review retained recovery evidence"]'), null);
});

for (const [open, confirmName, action, record, review] of [
  ["Review recovery", "Confirm retained recovery", "recovery_resolve", job(), "recovery_review"],
  ["Release retained", "Release retained", "release_confirm", job({ state: "cancelled", holds: 1 }), "release_review"],
  ["Review damaged journal", "Set journal aside", "journal_confirm", job({ problem: "invalid_journal" }), "journal_review"],
])
  test("a double click on " + confirmName + " sends one request", async (t) => {
    const wait = deferred();
    const { doc, calls } = await jobsView(t, record, (name) => {
      if (name === review) return { token: "t", summary: {} };
      if (name === action) return wait.promise;
    });
    await click(pressed(doc, open));
    const confirm = [...doc.querySelectorAll('[role=dialog] [data-confirm]')].find((node) => node.textContent === confirmName);
    confirm.click();
    confirm.click();
    await flush();
    assert.equal(count(calls, action), 1);
    assert.equal(confirm.disabled, true);
    wait.resolve({});
    await flush();
  });

test("a double click on Confirm ZIP cleanup sends one request", async (t) => {
  const wait = deferred();
  const { doc, calls } = await jobsView(t, job(), (name) => (name === "artifact_cleanup" ? wait.promise : undefined));
  await click(pressed(doc, "Remove my generated ZIPs"));
  const confirm = pressed(doc, "Confirm ZIP cleanup");
  confirm.click();
  confirm.click();
  await flush();
  assert.equal(count(calls, "artifact_cleanup"), 1);
  wait.resolve({});
  await flush();
});

test("a refused download is shown inside the File Manager", async (t) => {
  const { dom, doc, app, close } = setup(inventory, (action) => {
    if (action === "files")
      return { entries: [{ path_token: "ZmlsZQ", name: "hello.txt", type: "file", size: 15, mtime: 1766232000, mode: 33188, uid: 0, gid: 0, boundary: false }], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    if (action === "download") throw new Error("The file changed while it was being read");
  });
  t.after(close);
  await app.refresh();
  await nav(doc, "Subvolumes");
  const filter = doc.querySelector('select[aria-label="Filter subvolumes"]');
  filter.value = "snapshots";
  filter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await flush();
  await click(doc.querySelector('[data-ref-uuid="c"]'));
  await click(doc.querySelector('[data-action="files"]'));
  const manager = doc.querySelector('[role=dialog][aria-label="Snapshot File Manager"]');
  const download = [...manager.querySelectorAll("tbody button")].find((node) => /download/i.test(node.getAttribute("aria-label") || node.textContent));
  await click(download);
  assert.match(manager.querySelector("[role=alert]")?.textContent ?? "", /The file changed while it was being read/);
});

const unfinished = {
  live: "/mnt/pool/photos",
  previous: "/mnt/pool/.btrfs-director/snapshots/staging/rollback-j1",
  reversed: false,
  unmoved: [
    {
      name: "music",
      reason: "folder that is not empty",
      from: "/mnt/pool/.btrfs-director/snapshots/staging/rollback-j1/music",
      to: "/mnt/pool/photos/music",
    },
  ],
};
const rollback = (extra) =>
  job({ type: "rollback", error: "ROLLBACK_UNFINISHED", stages: [{ name: "rollback-unfinished", evidence: unfinished }], ...extra });
const explains = (text) => {
  assert.match(text, /music: folder that is not empty/);
  assert.match(text, /\/mnt\/pool\/\.btrfs-director\/snapshots\/staging\/rollback-j1\/music/);
  assert.match(text, /rename what is in the way at \/mnt\/pool\/photos\/music/);
  assert.match(text, /Review recovery/);
};

test("the review of a job on a pool that is not mounted says what may still go on", async (t) => {
  for (const [type, discovery, words, not = /No balance is running/] of [
    ["balance-start", { balance: { known: true, active: false, running: false, paused: null, code: "FILESYSTEM_NOT_MOUNTED" } }, /not mounted\..*an unfinished balance goes on by itself/],
    ["device-replace", { device: { code: "FILESYSTEM_NOT_MOUNTED" } }, /the result cannot be read\..*an unfinished replace goes on by itself/],
    ["device-add", { device: { code: "FILESYSTEM_NOT_MOUNTED" } }, /the result cannot be read\./, /goes on by itself/],
  ]) {
    const { doc } = await jobsView(t, job({ type }), (action) => {
      if (action === "recovery_review") return { token: "t", summary: { job_id: "j1", job_type: type, discovery } };
    });
    await click(pressed(doc, "Review recovery"));
    const dialog = [...doc.querySelectorAll("[role=dialog]")].at(-1);
    assert.match(dialog.textContent, words);
    assert.doesNotMatch(dialog.textContent, not);
  }
});

test("an unfinished rollback says what did not move, where it is and what to do", async (t) => {
  const { doc, calls } = await jobsView(t, rollback(), (action) => {
    if (action === "recovery_review") return { token: null, summary: { job_id: "j1", job_state: "recovery_required", unfinished } };
  });
  const card = doc.querySelector('.btrd-job[data-job-id="j1"]');
  explains(card.textContent);
  assert.match(card.textContent, /The new version is in place/);
  assert.match(card.textContent, /Nothing was deleted/);
  await click(pressed(doc, "Review recovery"));
  const dialog = doc.querySelector('[role=dialog][aria-label="Rollback not finished yet"]');
  explains(dialog.textContent);
  assert.equal(pressed(doc, "Confirm retained recovery"), undefined, "an unfinished rollback cannot be acknowledged away");
  assert.equal(count(calls, "recovery_resolve"), 0);
});

test("Review recovery that finishes the rollback only reads the list again", async (t) => {
  const { doc, calls } = await jobsView(t, rollback(), (action) => {
    if (action === "recovery_review") return { token: null, summary: { job_id: "j1", job_state: "completed" } };
  });
  const before = count(calls, "jobs");
  await click(pressed(doc, "Review recovery"));
  assert.equal(doc.querySelector("[role=dialog]"), null);
  assert.ok(count(calls, "jobs") > before);
});

test("a reversed rollback names the new version it kept", async (t) => {
  const path = "/mnt/pool/.btrfs-director/replaced/photos_20261223-190500";
  const record = job({
    type: "rollback",
    state: "failed",
    error: "ROLLBACK_MOVE_REFUSED",
    stages: [{ name: "rollback-preserved", evidence: { path } }],
  });
  const { doc } = await jobsView(t, record, () => undefined);
  const text = doc.querySelector('.btrd-job[data-job-id="j1"]').textContent;
  assert.match(text, new RegExp("kept read-only as " + path));
  assert.doesNotMatch(text, /Nothing was changed/);
});

test("the advice for what did not move follows its reason", async (t) => {
  const stage = (reason) => [{ name: "rollback-unfinished", evidence: { ...unfinished, unmoved: [{ ...unfinished.unmoved[0], reason }] } }];
  for (const [reason, advice] of [
    ["subvolume", /rename what is in the way at \/mnt\/pool\/photos\/music/],
    ["file on the way", /rename what is in the way/],
    ["no space", /free some space on this filesystem/],
    ["Rename refused: Read-only file system", /resolve that error/],
  ]) {
    const { doc } = await jobsView(t, rollback({ stages: stage(reason) }), () => undefined);
    const text = doc.querySelector('.btrd-job[data-job-id="j1"]').textContent;
    assert.match(text, advice, reason);
    if (!/in the way|on the way|subvolume/.test(reason)) assert.doesNotMatch(text, /rename what is in the way/, reason);
  }
});

const staged = unfinished.previous;
const replaced = "/mnt/pool/.btrfs-director/replaced/photos_20261223-190500";

test("an unknown rollback state says where everything is and can be acknowledged", async (t) => {
  const where = { previous: staged, new: "/mnt/pool/photos_new", destination: replaced, nested: [{ name: "music", path: staged + "/music" }, { name: "films", path: null }] };
  const record = rollback({ error: "ROLLBACK_STATE_UNKNOWN" });
  const { doc, calls } = await jobsView(t, record, (action) => {
    if (action === "recovery_review") return { token: "t1", summary: { job_id: "j1", rollback: where } };
  });
  const card = doc.querySelector('.btrd-job[data-job-id="j1"]').textContent;
  assert.match(card, /not where it was left/);
  assert.doesNotMatch(card, /rename what is in the way/);
  await click(pressed(doc, "Review recovery"));
  const dialog = doc.querySelector('[role=dialog][aria-label="Review retained recovery evidence"]');
  const text = dialog.textContent;
  assert.match(text, new RegExp("moves the version in " + staged + " to " + replaced));
  assert.match(text, /\/mnt\/pool\/photos_new/);
  assert.match(text, new RegExp("music: " + staged + "/music"));
  assert.match(text, /films: no longer exists/);
  assert.match(text, /Nothing is deleted/);
  await click(pressed(doc, "Confirm retained recovery"));
  assert.equal(count(calls, "recovery_resolve"), 1);
});

test("an ended rollback names what it kept, what it could not move and what it turned off", async (t) => {
  const record = job({
    type: "rollback",
    state: "cancelled",
    stages: [
      { name: "rollback-nested-changed", evidence: { nested: [{ name: "docs", path: "/mnt/pool/docs_saved" }] } },
      { name: "rollback-abandoned", evidence: { kept: replaced, left: null, reason: null, turned_off: ["Nightly"], nested: [{ name: "music", path: replaced + "/music" }] } },
    ],
  });
  const left = job({ id: "j2", type: "rollback", state: "cancelled", stages: [{ name: "rollback-abandoned", evidence: { kept: null, left: staged, reason: "NAME_OCCUPIED", turned_off: [], nested: [] } }] });
  const view = setup(inventory, (action) => (action === "jobs" ? { active: [], jobs: [record, left] } : undefined));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  const text = view.doc.querySelector('.btrd-job[data-job-id="j1"]').textContent;
  assert.match(text, new RegExp("kept read-only as " + replaced));
  assert.match(text, /Turned off, because their subvolume is not at its path: Nightly/);
  assert.match(text, /music: .*photos_20261223-190500\/music/);
  assert.match(text, /docs is now at \/mnt\/pool\/docs_saved/);
  assert.match(view.doc.querySelector('.btrd-job[data-job-id="j2"]').textContent, new RegExp("could not be moved and stays at " + staged));
});

test("a rollback that cannot be tried now says why, without anything to confirm", async (t) => {
  for (const [error, text] of [
    ["FILESYSTEM_UNAVAILABLE", /filesystem of this subvolume is not mounted/],
    ["INVENTORY_INCOMPLETE", /subvolume list could not be read completely/],
  ]) {
    const { doc, calls } = await jobsView(t, rollback({ error, stages: [] }), (action) => {
      if (action === "recovery_review") return { token: null, summary: { job_id: "j1", job_state: "recovery_required", error } };
    });
    assert.match(doc.querySelector('.btrd-job[data-job-id="j1"]').textContent, text);
    await click(pressed(doc, "Review recovery"));
    const dialog = doc.querySelector('[role=dialog][aria-label="Rollback not finished yet"]');
    assert.match(dialog.textContent, text);
    assert.match(dialog.textContent, /Nothing was deleted.*Review recovery tries it now/);
    assert.equal(pressed(doc, "Confirm retained recovery"), undefined);
    assert.equal(count(calls, "recovery_resolve"), 0);
  }
});

test("a refused Confirm is reviewed again; a disk that is gone leaves nothing to confirm", async (t) => {
  let reviews = 0;
  const { doc, calls } = await jobsView(t, rollback({ error: "ROLLBACK_STATE_UNKNOWN" }), (action) => {
    if (action === "recovery_review")
      return ++reviews === 1
        ? { token: "t1", summary: { job_id: "j1", rollback: { previous: replaced, new: "/mnt/pool/photos_new", destination: replaced, nested: [] } } }
        : { token: null, summary: { job_id: "j1", job_state: "recovery_required", error: "FILESYSTEM_UNAVAILABLE" } };
    if (action === "recovery_resolve") throw new Error("FILESYSTEM_UNAVAILABLE");
  });
  await click(pressed(doc, "Review recovery"));
  const first = doc.querySelector('[role=dialog][aria-label="Review retained recovery evidence"]');
  assert.match(first.textContent, new RegExp("is already at " + replaced + ". Confirm makes it read-only"));
  assert.doesNotMatch(first.textContent, /no version is left/);
  await click(pressed(doc, "Confirm retained recovery"));
  assert.match(first.textContent, /filesystem of this subvolume is not mounted/);
  await click([...first.querySelectorAll("button")].find((node) => node.textContent === "Review"));
  assert.equal(doc.querySelector('[aria-label="Review retained recovery evidence"]'), null);
  assert.match(doc.querySelector('[role=dialog][aria-label="Rollback not finished yet"]').textContent, /not mounted/);
  assert.equal(count(calls, "recovery_resolve"), 1);
});

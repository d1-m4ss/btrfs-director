// R-09, R-17 and R-03: a filesystem that could not be read holds back only itself; health and the list have their own ages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, fsRef, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const STALE = "Showing the last check. Refresh this filesystem before making changes.";
const WHOLE = "View only — the filesystems could not be read completely";
const FAILED = { mountpoint: "/mnt/disk", code: "NATIVE_IO", message: "/mnt/disk: the last check failed, so the list shown is old. Input/output error" };

function two({ issues = [FAILED], mutable = true, stale = true } = {}) {
  const inventory = inventoryWith([subvolume("data", "b"), subvolume("data-snap", "s", { ro: true, parent_uuid: "b" })]);
  const other = subvolume("other", "q");
  other.ref.fsid = "z";
  inventory.filesystems.push({
    fsid: "z",
    mountpoint: "/mnt/disk",
    ro: false,
    root_ref: { ...fsRef, fsid: "z" },
    subvolumes: [other],
    complete: !stale,
    checked: true,
    checked_at: 1766200000,
    health_checked_at: 1766231000,
    ...(stale ? { stale: { code: "NATIVE_IO", message: "Input/output error", since: 1766232000 } } : {}),
  });
  inventory.issues = issues;
  inventory.complete = !issues.length;
  inventory.mutable = mutable;
  return inventory;
}
async function open(inventory = two()) {
  const view = setup(inventory, (action) => {
    if (action === "files") return { entries: [{ name: "a", type: "file", path_token: "YQ", size: 1, mtime: 1, mode: 33188, uid: 0, gid: 0 }], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    if (action === "jobs") return { active: [], jobs: [], running: 0, total: 0 };
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await flush();
  return view;
}
async function pick(view, fsid, uuid, name = "actions") {
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-fs-chip="' + fsid + '"]'));
  await click(view.doc.querySelector('[data-ref-uuid="' + uuid + '"]'));
  await tab(view.doc, name);
}
const action = (view, name) => view.doc.querySelector('.btrd-detail-body [data-action="' + name + '"]');
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);

for (const [title, mutable] of [["a server that keeps the rest changeable", true], ["an answer with the general flag down", false]])
  test("only the filesystem that failed is held back: " + title, async () => {
    const view = await open(two({ mutable }));
    await pick(view, "a", "b");
    for (const name of ["snapshot", "rename", "delete"]) assert.equal(action(view, name).disabled, false, name);
    assert.equal(view.doc.querySelector('[data-section="create"]').disabled, false);
    assert.doesNotMatch(view.doc.querySelector(".btrd-detail-body").textContent, /View only|Showing the last check/);
    await pick(view, "z", "q");
    for (const name of ["snapshot", "rename", "delete"]) {
      assert.equal(action(view, name).disabled, true, name);
      assert.equal(action(view, name).getAttribute("aria-description"), STALE, name);
    }
    assert.equal(view.doc.querySelector('[data-section="create"]').disabled, true);
    assert.equal(view.doc.querySelector('[data-section="create"]').title, STALE);
    assert.match(view.doc.querySelector(".btrd-global-status").textContent, /Showing the last check of \/mnt\/disk\. Refresh this filesystem before making changes\./);
    view.close();
  });

test("a problem that names no filesystem still makes everything view only", async () => {
  const view = await open(two({ stale: false, mutable: false, issues: [{ mountpoint: null, code: "STATE_UNAVAILABLE", message: "Protection state is unavailable" }] }));
  await pick(view, "a", "b");
  assert.equal(action(view, "rename").disabled, true);
  assert.equal(action(view, "rename").getAttribute("aria-description"), WHOLE);
  view.close();
});

test("an old list says why it is old and offers Refresh of that filesystem alone", async () => {
  const view = await open();
  await pick(view, "z", "q", "overview");
  const notice = view.doc.querySelector("[data-stale]");
  assert.match(notice.textContent, /The last check failed, so the list shown is old\. Input\/output error/);
  await click(button(notice, "Refresh"));
  const asked = view.calls.filter((c) => c.action === "refresh").map((c) => [...c.payload.mountpoints]);
  assert.deepEqual(asked, [["/mnt/disk"]]);
  // Said once: the notice stands for the line of the issue.
  assert.equal(view.doc.body.textContent.split("Input/output error").length - 1, 1);
  view.close();
});

test("health and space have their own time, the list keeps the time it was read", async () => {
  const view = await open();
  const words = (sec) => new view.dom.window.Date(sec * 1000).getTime();
  assert.ok(words(1766231000));
  await pick(view, "z", "q", "overview");
  assert.match(view.doc.querySelector("[data-health-time]").textContent, /^Health and space as of /);
  assert.equal(view.doc.querySelector(".btrd-refresh-status").dataset.checkedAt, "1766200000");
  view.close();
});

test("nothing is restored into a filesystem that could not be read", async () => {
  const view = await open();
  await pick(view, "a", "b", "snapshots");
  await click(button(view.doc.querySelector('tr[data-snapshot-uuid="s"]'), "File Manager / Diff"));
  await flush();
  const manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  await click(manager.querySelector('input[aria-label="Select a"]'));
  await click(button(manager, "Restore files"));
  const options = [...manager.querySelectorAll('select[aria-label="Destination"] option')];
  const held = options.find((o) => o.textContent.startsWith("/mnt/disk/"));
  assert.equal(held.disabled, true);
  assert.equal(options.find((o) => o.value === "b").disabled, false);
  view.close();
});

test("a policy of the failed filesystem says why its actions are off, for that filesystem", async () => {
  const policy = { id: "onz", revision: 1, kind: "policy", name: "onz", enabled: true, source: { fsid: "z", uuid: "q" }, targets: [], timing: { frequency: "daily", timezone: "UTC" }, retention: { daily: 7 }, cleanup: true };
  const view = setup(two(), (name) => (name === "definitions" ? [policy] : undefined));
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  await flush(20);
  const panel = view.doc.querySelector(".btrd-protection-inspector");
  for (const label of ["Edit", "Run now", "Remove policy"]) {
    assert.equal(button(panel, label).disabled, true, label);
    assert.equal(button(panel, label).title, STALE, label);
  }
  view.close();
});

test("files of a filesystem that shows the last check can be looked at, not restored", async () => {
  const view = await open();
  await pick(view, "a", "b", "snapshots");
  // The source is the failed one; the other filesystem stays a fine destination.
  const inventory = two({ issues: [{ ...FAILED, mountpoint: "/mnt/pool" }], stale: false });
  inventory.filesystems[1].complete = true;
  const source = setup(inventory, (name) => {
    if (name === "files") return { entries: [{ name: "a", type: "file", path_token: "YQ", size: 1, mtime: 1, mode: 33188, uid: 0, gid: 0 }], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
  });
  source.dom.window.document.body.append(source.root);
  await source.app.refresh();
  await pick(source, "a", "b", "snapshots");
  await click([...source.doc.querySelectorAll('tr[data-snapshot-uuid="s"] button')].find((node) => node.textContent === "File Manager / Diff"));
  await flush();
  const manager = source.doc.querySelector('[aria-label="Snapshot File Manager"]');
  await click(button(manager, "Select page"));
  const restore = button(manager, "Restore files");
  assert.equal(restore.disabled, true);
  assert.equal(restore.title, STALE);
  assert.equal(button(manager, "Prepare ZIP").disabled, false);
  source.close();
  view.close();
});

// Rollback (design notes) and the snapshot Operations menu, which takes the
// items, symbols, order and keyboard of ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { click, deferred, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const kept = ".btrfs-director/replaced/";
const at = (iso) => ({ sec: Date.parse(iso) / 1000, nsec: 0 });
function inventoryOf(subvolumes) {
  const inventory = inventoryWith(subvolumes);
  inventory.capabilities.rollback = { available: true };
  return inventory;
}
const plain = () =>
  inventoryOf([
    subvolume("photos", "s"),
    subvolume("snaps/photos-daily", "d", { ro: true, parent_uuid: "s", otime: at("2026-12-23T14:05:00Z") }),
    subvolume("snaps/photos-old", "o", { ro: true, parent_uuid: "s", otime: at("2026-12-01T09:00:00Z") }),
  ]);
// As the server holds it after a rollback to photos-daily: "n" is the new subvolume at the path.
const rolledBack = () =>
  inventoryOf([
    subvolume("photos", "n", { parent_uuid: "d" }),
    subvolume(kept + "photos_20261223-203000", "s", { ro: true, managed: true, managed_kind: "replaced" }),
    subvolume("snaps/photos-daily", "d", { ro: true, parent_uuid: "s" }),
    subvolume("snaps/photos-old", "o", { ro: true, parent_uuid: "s" }),
  ]);
const summary = (extra = {}) => ({
  action: "rollback",
  token: "token-1",
  expires: 1766500000,
  summary: {
    ok: true,
    subvolume: { path: "/mnt/pool/photos" },
    snapshot: { uuid: "d", path: "/mnt/pool/snaps/photos-daily", label: "photos-daily", time: 1798034700 },
    kept_name: "photos_20261223-190500",
    kept_path: "/mnt/pool/.btrfs-director/replaced/photos_20261223-190500",
    nested: [],
    definitions: [],
    viewers: [],
    blockers: [],
    ...extra,
  },
});
const blocked = (blockers, extra = {}) => ({
  action: "rollback",
  token: null,
  summary: { ...summary().summary, ok: false, blockers, ...extra },
});

async function open(inventory, handler, options) {
  const view = setup(inventory, handler, { jobsPoll: 5, ...options });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  return view;
}
const pick = async (view, uuid) => click(view.doc.querySelector('[data-ref-uuid="' + uuid + '"]'));
const row = (view, uuid) => view.doc.querySelector('tr[data-snapshot-uuid="' + uuid + '"]');
const items = (view, uuid) => [...row(view, uuid).querySelectorAll(".btrd-operation-list button")];
const item = (view, uuid, action) =>
  row(view, uuid).querySelector('[data-snapshot-action="' + action + '"]');
const dialog = (view) => view.doc.querySelector('.btrd-action-dialog');
const foot = (view) => [...dialog(view).querySelectorAll(".btrd-action-footer button")];
const footer = (view, text) => foot(view).find((node) => node.textContent === text);
const facts = (view) =>
  Object.fromEntries(
    [...dialog(view).querySelectorAll("dl dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
  );
const requests = (view, action) => view.calls.filter((call) => call.action === action);
const sent = (value) => JSON.parse(JSON.stringify(value));
const key = (view, node, name) => {
  const event = new view.dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  node.dispatchEvent(event);
  return event;
};

async function snapshots(inventory, handler, uuid = "s", options) {
  const view = await open(inventory, handler, options);
  await pick(view, uuid);
  await tab(view.doc, "snapshots");
  return view;
}

test("every snapshot operation has its symbol, in the order and with the help of ZFS Director", async () => {
  const view = await snapshots(plain());
  assert.deepEqual(
    items(view, "d").map((b) => [b.firstChild.textContent, b.lastChild.textContent]),
    [
      ["▱", "Restore files / Browse"],
      ["✎", "Rename"],
      ["▣", "Protect"],
      ["⧉", "Clone"],
      ["↶", "Rollback"],
      ["×", "Delete"],
    ],
  );
  for (const button of items(view, "d")) {
    const icon = button.firstChild;
    assert.equal(icon.className, "btrd-operation-icon", button.textContent);
    assert.equal(icon.getAttribute("aria-hidden"), "true");
    assert.ok(button.getAttribute("aria-description"), button.textContent);
    assert.equal(button.title, button.getAttribute("aria-description") + "\nTarget: snaps/photos-daily");
    assert.equal(button.classList.contains("btrd-danger"), ["↶", "×"].includes(icon.textContent));
  }
  const trigger = row(view, "d").querySelector("summary");
  assert.equal(trigger.getAttribute("role"), "button");
  assert.equal(trigger.getAttribute("aria-haspopup"), "true");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(trigger.getAttribute("aria-description"), "Snapshot operations for snaps/photos-daily");
  const list = row(view, "d").querySelector(".btrd-operation-list");
  assert.equal(list.getAttribute("aria-label"), "Operations for snaps/photos-daily");
  const help = [...view.doc.querySelectorAll(".btrd-snapshot-help dt")].map((n) => n.textContent);
  assert.deepEqual(help, ["Take snapshot", "Rename", "Protect", "Unprotect", "Clone", "Rollback", "Delete", "Referenced", "Exclusive"]);
  assert.equal(row(view, "d").querySelector("[data-file-manager]").textContent, "File Manager / Diff");
  view.close();

  const held = plain();
  held.filesystems[0].subvolumes[1].protected = true;
  const other = await snapshots(held);
  const unprotect = item(other, "d", "unprotect");
  assert.equal(unprotect.textContent, "□Unprotect");
  assert.equal(item(other, "d", "protect"), null);
  other.close();
});

test("the menu is driven by the keyboard and returns the focus", async () => {
  const view = await snapshots(plain());
  const operations = () => row(view, "d").querySelector(".btrd-operations");
  const trigger = () => operations().querySelector("summary");
  const focused = () => view.doc.activeElement.dataset.snapshotAction;
  trigger().focus();
  key(view, trigger(), "ArrowDown");
  assert.equal(operations().open, true);
  assert.equal(trigger().getAttribute("aria-expanded"), "true");
  assert.equal(focused(), "files");
  key(view, view.doc.activeElement, "ArrowUp");
  assert.equal(focused(), "delete", "wraps to the last");
  key(view, view.doc.activeElement, "ArrowDown");
  assert.equal(focused(), "files");
  key(view, view.doc.activeElement, "End");
  assert.equal(focused(), "delete");
  key(view, view.doc.activeElement, "Home");
  assert.equal(focused(), "files");

  // Escape closes the menu only, not the large window behind it.
  view.root.dataset.overlay = "true";
  assert.equal(key(view, view.doc.activeElement, "Escape").defaultPrevented, true);
  assert.equal(operations().open, false);
  assert.equal(view.doc.activeElement, trigger());
  assert.equal(view.root.dataset.overlay, "true");

  // One menu at a time; a click outside closes it.
  await click(trigger());
  await click(row(view, "o").querySelector("summary"));
  assert.equal(operations().open, false);
  assert.equal(row(view, "o").querySelector(".btrd-operations").open, true);
  view.doc.body.dispatchEvent(new view.dom.window.Event("pointerdown", { bubbles: true }));
  assert.equal(row(view, "o").querySelector(".btrd-operations").open, false);

  // Tab away closes it.
  await click(trigger());
  trigger().focus();
  key(view, trigger(), "Tab");
  view.doc.querySelector('[data-tab="overview"]').focus();
  await flush();
  assert.equal(operations().open, false);

  // A redraw keeps the menu and the focused item.
  await click(trigger());
  item(view, "d", "clone").focus();
  await view.app.refresh();
  await flush();
  assert.equal(operations().open, true);
  assert.equal(focused(), "clone");

  // The dialog of an item gives the focus back to Operations.
  await click(item(view, "d", "clone"));
  assert.equal(operations().open, false);
  await click(dialog(view).querySelector(".btrd-dialog-close"));
  assert.equal(view.doc.activeElement, trigger());
  view.close();
});

test("the Actions tab offers the snapshots by name and date, never a typed UUID", async () => {
  const view = await open(plain(), (action) => (action === "review" ? summary() : undefined));
  await pick(view, "s");
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('[data-action="rollback"]'));
  assert.equal(dialog(view).getAttribute("aria-label"), "Rollback photos");
  assert.equal(dialog(view).querySelector("input"), null);
  const select = dialog(view).querySelector('select[name="snapshot_uuid"]');
  const labels = [...select.options].map((o) => o.textContent);
  assert.equal(labels[0], "Choose snapshot");
  assert.match(labels[1], /^photos-daily · \d\d-\d\d-2026, \d\d:\d\d:\d\d$/);
  assert.match(labels[2], /^photos-old · /);
  assert.equal(footer(view, "Review").disabled, true);
  assert.equal(requests(view, "review").length, 0);
  select.value = "d";
  select.dispatchEvent(new view.dom.window.Event("change"));
  await click(footer(view, "Review"));
  const { ref, ...payload } = requests(view, "review")[0].payload;
  assert.equal(ref.uuid, "s");
  assert.deepEqual(sent(payload), { action: "rollback", snapshot_uuid: "d" });
  await click(footer(view, "Back"));
  assert.equal(dialog(view).querySelector("select").value, "d");
  view.close();

  const none = await open(inventoryOf([subvolume("empty", "e")]));
  await pick(none, "e");
  await tab(none.doc, "actions");
  await click(none.doc.querySelector('[data-action="rollback"]'));
  assert.match(dialog(none).textContent, /no snapshots of this subvolume/i);
  assert.equal(footer(none, "Review").disabled, true);
  none.close();
});

test("free: the review rows, the advice, and the run until it is done", async () => {
  const answer = summary({
    definitions: [
      { id: "1", name: "Photos daily", kind: "policy", enabled: true },
      { id: "2", name: "To backup", kind: "replication", enabled: false },
    ],
    viewers: [
      { kind: "viewer", name: "immich", container: "immich", pid: 1, start: "1", detail: "x" },
      { kind: "viewer", name: "immich", container: "immich", pid: 2, start: "2", detail: "x" },
    ],
    nested: Array.from({ length: 30 }, (_, i) => ({ name: "n" + i, path: "/mnt/pool/photos/n" + i })),
  });
  const reviewed = deferred();
  let state = "running";
  const view = await snapshots(plain(), (action) => {
    if (action === "review") return reviewed.promise;
    if (action === "execute") return { job: { id: "j1", type: "rollback", state: "queued" } };
    if (action === "jobs") return { active: [], jobs: [{ id: "j1", type: "rollback", state, stages: [] }] };
  });
  await click(row(view, "d").querySelector("summary"));
  await click(item(view, "d", "rollback"));
  assert.equal(dialog(view).dataset.rollback, "loading");
  assert.match(dialog(view).textContent, /Checking what uses this subvolume/);
  assert.equal(footer(view, "Roll back").disabled, true);
  reviewed.resolve(answer);
  await flush();
  assert.equal(dialog(view).dataset.rollback, "free");
  const shown = facts(view);
  assert.equal(shown.Subvolume, "/mnt/pool/photos");
  assert.match(shown["Back to"], /^photos-daily · /);
  assert.equal(shown["Current version"], "kept as photos · before rollback");
  assert.equal(shown["Newer snapshots"], "stay");
  assert.equal(shown.Schedules, "Photos daily continues; To backup continues, still disabled");
  assert.match(dialog(view).textContent, /Files changed after this snapshot go back to their old state\. Stop applications that write here first\. These containers can see this folder: immich\./);
  assert.match(dialog(view).textContent, /These nested subvolumes are not rolled back and stay as they are/);
  assert.equal(dialog(view).querySelectorAll(".btrd-rollback-list li").length, 30);
  assert.equal(footer(view, "Check again"), undefined);
  assert.equal(footer(view, "Stop 1 process"), undefined);
  assert.ok(footer(view, "Back"));
  const confirm = footer(view, "Roll back");
  assert.equal(confirm.classList.contains("btrd-danger"), true);
  confirm.click();
  confirm.click();
  await flush();
  const executed = requests(view, "execute");
  assert.equal(executed.length, 1);
  assert.equal(executed[0].payload.token, "token-1");
  assert.equal(executed[0].payload.payload.name, "photos_20261223-190500");
  assert.equal(executed[0].payload.payload.snapshot_uuid, "d");
  assert.equal(dialog(view).dataset.rollback, "running");
  assert.match(dialog(view).textContent, /Rolling back…/);
  state = "completed";
  await flush(40);
  assert.equal(dialog(view).dataset.rollback, "done");
  assert.match(dialog(view).textContent, /Rolled back\. The previous version is kept as photos · before rollback/);
  view.close();
});

test("blocked: each blocker is a line with what to do, and nothing can be rolled back", async () => {
  const rows = [
    { kind: "cwd", name: "bash", pid: 10, start: "1", command: "bash", detail: "/mnt/pool/photos" },
    { kind: "root", name: "chroot", pid: 11, start: "1", command: "chroot", detail: "/" },
    { kind: "open_file", name: "smbd", pid: 4121, start: "1", command: "smbd", detail: "/mnt/pool/photos/a" },
    { kind: "open_file", name: "smbd", pid: 4121, start: "1", command: "smbd", detail: "/mnt/pool/photos/b" },
    { kind: "map", name: "plex", container: "plex", pid: 12, start: "1", command: "Plex", detail: "/media/x" },
    { kind: "bind_mount", name: "plex", container: "plex", pid: 12, start: "1", command: "Plex", detail: "/media" },
    { kind: "bind_mount", name: "host", detail: "/mnt/other" },
    { kind: "nested_mount", name: "host", detail: "/mnt/pool/photos/m" },
    { kind: "loop_device", name: "/dev/loop0", detail: "/mnt/pool/photos/vm.img" },
    { kind: "swap_file", name: "/dev/swap", detail: "/mnt/pool/photos/swap" },
    { kind: "scan_incomplete", name: "host", detail: "/proc/9/fd" },
    { kind: "nested_readonly", name: "received", detail: "read-only subvolume" },
    { kind: "nested_target", name: "cache", detail: "a file is in the way" },
    { kind: "job", name: "j123", detail: "job" },
    { kind: "reference", name: "r1", detail: "restore" },
    ...["top_level", "cross_filesystem", "same_object", "mount_root", "snapshot_writable", "source_readonly", "protected"]
      .map((kind) => ({ kind, name: "photos", detail: "x" })),
    { kind: "read_only", name: "/mnt/pool", detail: "ro" },
    { kind: "metadata_space", name: "/mnt/pool", detail: "full" },
  ];
  let reviews = 0;
  const view = await snapshots(plain(), (action) => {
    if (action === "review") return ++reviews === 1 ? blocked(rows) : summary();
  });
  await click(item(view, "d", "rollback"));
  assert.equal(dialog(view).dataset.rollback, "blocked");
  const lines = [...dialog(view).querySelectorAll(".btrd-rollback-list li")].map((li) => li.textContent);
  assert.equal(lines.length, rows.length - 1, "two files of one process are one line");
  for (const line of lines) {
    assert.match(line, / — .{4,}/, "says what to do");
    assert.doesNotMatch(line, /_[a-z]+:|cross_filesystem|top_level|same_object|resolve this/);
  }
  assert.ok(lines.includes("smbd, PID 4121 (open file: /mnt/pool/photos/a and 1 more) — close this network folder on the computers that use it."));
  assert.ok(lines.includes("Container plex (Plex, PID 12) has it mounted at /media — stop the container."));
  assert.equal(footer(view, "Roll back").disabled, true);
  assert.deepEqual(Object.keys(facts(view)), ["Subvolume", "Back to"]);
  assert.equal(foot(view).some((b) => /^Stop /.test(b.textContent)), false, "nothing to stop was listed");
  await click(footer(view, "Check again"));
  assert.equal(requests(view, "review").length, 2);
  assert.equal(dialog(view).dataset.rollback, "free");
  view.close();
});

test("blocked: for Samba and NFS the advice is to close the network folder", async () => {
  const rows = [
    { kind: "cwd", name: "smbd", pid: 1, start: "1", command: "smbd", detail: "/s" },
    { kind: "open_file", name: "nfsd", pid: 2, start: "1", command: "nfsd", detail: "/n" },
    { kind: "bind_mount", name: "smbd", pid: 3, start: "1", command: "smbd", detail: "/b" },
    { kind: "open_file", name: "bash", pid: 4, start: "1", command: "bash", detail: "/p" },
    { kind: "open_file", name: "samba", container: "samba", pid: 5, start: "1", command: "smbd", detail: "/c" },
    // Samba renames its children; a client session carries the client's address.
    { kind: "cwd", name: "smbd[192.0.2.9]", pid: 6, start: "1", command: "smbd[192.0.2.9]", detail: "/d" },
    { kind: "open_file", name: "smbd-notifyd", pid: 7, start: "1", command: "smbd-notifyd", detail: "/e" },
  ];
  const view = await snapshots(plain(), (action) => {
    if (action === "review") return blocked(rows);
  });
  await click(item(view, "d", "rollback"));
  const advice = [...dialog(view).querySelectorAll(".btrd-rollback-list li")].map((li) => li.textContent.split(" — ")[1]);
  const close = "close this network folder on the computers that use it.";
  assert.deepEqual(advice, [close, close, close, "stop the program.", "stop the container.", close, close]);
  view.close();
});

test("Stop processes asks as ZFS Director does and sends what was listed", async () => {
  const stoppable = [
    { pid: 4121, start: "55", command: "bash" },
    { pid: 5000, start: "77", command: "php" },
  ];
  let reviews = 0, attempts = 0;
  const answered = deferred();
  const view = await snapshots(plain(), (action) => {
    if (action === "review")
      return ++reviews === 1
        ? blocked([{ kind: "cwd", name: "bash", pid: 4121, start: "55", detail: "/a" }], { stoppable })
        : blocked([{ kind: "open_file", name: "smbd", pid: 900, start: "1", detail: "/b" }], { stoppable: [] });
    if (action === "stop_processes")
      return ++attempts === 1 ? Promise.reject(new Error("IDENTITY_CHANGED")) : answered.promise;
  });
  await click(item(view, "d", "rollback"));
  const stop = footer(view, "Stop 2 processes");
  await click(stop);
  const panel = dialog(view).querySelector(".btrd-rollback-stop");
  assert.match(panel.textContent, /Stop processes\?These will be closed \(SIGTERM\)\. Unsaved work in them is lost\.bash · PID 4121php · PID 5000/);
  assert.equal(stop.hidden, true);
  await click([...panel.querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
  assert.equal(stop.hidden, false);
  assert.equal(requests(view, "stop_processes").length, 0);
  await click(stop);
  const confirm = dialog(view).querySelector("[data-confirm-stop]");
  await click(confirm);
  const current = () => dialog(view).querySelector(".btrd-rollback-stop");
  assert.match(current().textContent, /Stopping processes failed: An item was replaced since the last check/);
  assert.equal(confirm.disabled, false);
  await click(confirm);
  assert.match(current().textContent, /Stopping…/);
  assert.doesNotMatch(current().textContent, /failed/);
  answered.resolve({ succeeded: ["php stopped."], failed: ["bash did not stop."] });
  await flush();
  assert.match(current().textContent, /Stopping…/, "still said while the processes get their second");
  await flush(1100);
  const { ref, ...payload } = requests(view, "stop_processes")[0].payload;
  assert.equal(ref.uuid, "s");
  assert.deepEqual(sent(payload), {
    action: "rollback",
    snapshot_uuid: "d",
    processes: [{ pid: 4121, start: "55" }, { pid: 5000, start: "77" }],
  });
  assert.equal(requests(view, "review").length, 2);
  assert.match(dialog(view).textContent, /bash did not stop\./);
  assert.equal(foot(view).some((b) => /^Stop /.test(b.textContent)), false, "nothing left to stop");
  view.close();
});

test("failed and unfinished jobs say what happened", async () => {
  const cases = [
    ["failed", "ROLLBACK_BLOCKED", /Something started using the subvolume.*Nothing was changed/],
    ["failed", "ROLLBACK_MOVE_REFUSED", /nested subvolume could not be moved/],
    ["failed", "ROLLBACK_NOT_APPLIED", /interrupted and not applied.*previous version is at its path/],
    ["cancelled", undefined, /This rollback was cancelled/],
    ["recovery_required", "ROLLBACK_X", /The rollback is not finished.*array start/],
    ["recovery_required", "FILESYSTEM_UNAVAILABLE", /is not mounted\. The rollback is not finished/],
  ];
  for (const [state, error, text] of cases) {
    const stages = error === "ROLLBACK_BLOCKED"
      ? [{ name: "result", evidence: { blockers: [{ kind: "cwd", name: "bash", pid: 3, start: "1", detail: "/p" }] } }]
      : [];
    const view = await snapshots(plain(), (action) => {
      if (action === "review") return summary();
      if (action === "execute") return { job: { id: "j1", type: "rollback", state: "queued" } };
      if (action === "jobs") return { active: [{ id: "j1", type: "rollback", state, error, stages }], jobs: [] };
    });
    await click(item(view, "d", "rollback"));
    await click(footer(view, "Roll back"));
    await flush(40);
    // A cancelled job is over: the dialog says so and offers a new check, as after a failure.
    const shown = state === "cancelled" ? "failed" : state;
    assert.equal(dialog(view).dataset.rollback, shown, error);
    assert.match(dialog(view).textContent, text);
    assert.equal(Boolean(footer(view, "Check again")), shown === "failed");
    assert.equal(Boolean(dialog(view).querySelector("li")), error === "ROLLBACK_BLOCKED");
    view.close();
  }
});

test("a refused review or execute is explained and can be checked again", async () => {
  for (const code of ["IDENTITY_CHANGED", "CAPABILITY_UNAVAILABLE"]) {
    let reviews = 0;
    const view = await snapshots(plain(), (action) => {
      if (action === "review") return ++reviews === 1 ? Promise.reject(new Error(code)) : summary();
    });
    await click(item(view, "d", "rollback"));
    assert.equal(dialog(view).dataset.rollback, "error");
    assert.ok(dialog(view).textContent.includes(view.dom.window.btrdDescribeCode(code)));
    assert.doesNotMatch(dialog(view).textContent, new RegExp(code));
    assert.equal(footer(view, "Roll back").disabled, true);
    await click(footer(view, "Check again"));
    assert.equal(dialog(view).dataset.rollback, "free");
    view.close();
  }
  const view = setup(plain());
  for (const code of ["CAPABILITY_UNAVAILABLE", "IDENTITY_CHANGED", "ROLLBACK_BLOCKED", "ROLLBACK_MOVE_REFUSED", "ROLLBACK_NOT_APPLIED", "ROLLBACK_NOT_CANCELLABLE"])
    assert.doesNotMatch(view.dom.window.btrdDescribeCode(code), /error code is in Details/, code);
  view.close();
});

test("after a rollback the kept version is listed and Undo is the same item", async () => {
  const view = await snapshots(rolledBack(), (action) => (action === "review" ? summary() : undefined), "n");
  const names = [...view.doc.querySelectorAll("tr[data-snapshot-uuid]")].map((tr) => tr.dataset.snapshotUuid).sort();
  assert.deepEqual(names, ["d", "o", "s"], "earlier snapshots and the kept version stay with the path");
  const keptRow = row(view, "s");
  assert.match(keptRow.textContent, /photos · before rollback/);
  assert.match(keptRow.textContent, /23-12-2026,20:30:00/);
  assert.match(keptRow.textContent, /Kept until you delete it/);
  assert.match(row(view, "d").textContent, /Current version was restored from it/);
  for (const action of ["files", "rollback", "delete"])
    assert.equal(item(view, "s", action).disabled, false, action);
  await click(item(view, "s", "rollback"));
  const request = requests(view, "review")[0].payload;
  assert.deepEqual([request.ref.uuid, request.snapshot_uuid], ["n", "s"]);
  assert.equal(facts(view)["Back to"], "photos · before rollback · 23-12-2026, 20:30:00");
  view.close();
});

test("a kept version's time is the server's clock, in the server's format, and sorts by it", async () => {
  const inventory = rolledBack();
  // 17:00 UTC is 19:00 in Athens: before the version kept there at 20:30.
  inventory.filesystems[0].subvolumes[2].otime = at("2026-12-23T17:00:00Z");
  inventory.filesystems[0].subvolumes[3].otime = at("2026-12-23T19:00:00Z");
  const view = await snapshots(inventory, null, "n", {
    dateTime: { timeZone: "Europe/Athens", dateFormat: "%e.%m.%Y", timeFormat: "%R" },
  });
  assert.match(row(view, "s").textContent, /23\.12\.2026,20:30/);
  const sort = view.doc.querySelector('[aria-label="Sort snapshots"]');
  sort.value = "creation";
  sort.dispatchEvent(new view.dom.window.Event("change"));
  await flush();
  assert.deepEqual(
    [...view.doc.querySelectorAll("tr[data-snapshot-uuid]")].map((tr) => tr.dataset.snapshotUuid),
    ["d", "s", "o"],
  );
  view.close();
});

test("a job that is not found is left to Jobs instead of waiting for ever", async () => {
  const view = await snapshots(plain(), (action) => {
    if (action === "review") return summary();
    if (action === "execute") return { job: { id: "gone", type: "rollback", state: "queued" } };
    if (action === "jobs") return { active: [], jobs: [] };
  });
  await click(item(view, "d", "rollback"));
  await click(footer(view, "Roll back"));
  await flush(150);
  assert.equal(dialog(view).dataset.rollback, "unknown");
  assert.match(dialog(view).textContent, /result of this rollback is not known here\. See Jobs\./);
  assert.ok(footer(view, "Open Jobs"));
  view.close();
});

test("the selection follows the path to the new subvolume", async () => {
  let inventory = plain();
  const view = await snapshots(inventory, (action) =>
    action === "inventory" ? inventory : undefined,
  );
  inventory = rolledBack();
  await view.app.refresh();
  await flush();
  assert.equal(view.doc.querySelector(".btrd-detail-heading h2").textContent, "photos");
  assert.ok(row(view, "s"), "still on the Snapshots tab of the path");
  view.close();
});

test("another subvolume of the same name, or a clone, does not take the history", async () => {
  const inventory = rolledBack();
  inventory.filesystems[0].subvolumes.push(
    subvolume("other/photos", "p"),
    subvolume("copy", "c", { parent_uuid: "o" }),
  );
  const unrelated = await snapshots(inventory, null, "p");
  assert.equal(unrelated.doc.querySelectorAll("tr[data-snapshot-uuid]").length, 0);
  unrelated.close();
  const clone = await snapshots(inventory, null, "c");
  assert.equal(clone.doc.querySelectorAll("tr[data-snapshot-uuid]").length, 0);
  clone.close();
  const owner = await snapshots(inventory, null, "n");
  assert.equal(owner.doc.querySelectorAll("tr[data-snapshot-uuid]").length, 3);
  owner.close();
});

test("a snapshot without its subvolume cannot be rolled back to, and says why", async () => {
  const view = await snapshots(
    inventoryOf([subvolume("photos", "s"), subvolume("snaps/orphan", "x", { ro: true, received_uuid: "r" })]),
  );
  const scope = view.doc.querySelector('[aria-label="Snapshot scope"]');
  scope.value = "fs";
  scope.dispatchEvent(new view.dom.window.Event("change"));
  await flush();
  const rollback = item(view, "x", "rollback");
  assert.equal(rollback.disabled, true);
  assert.match(rollback.title, /subvolume of this snapshot was not found/);
  view.close();
});

test("actions and folder buttons all carry an icon", async () => {
  const view = await open(plain());
  await pick(view, "s");
  await tab(view.doc, "actions");
  const buttons = [...view.doc.querySelectorAll(".btrd-actions button")];
  assert.ok(buttons.length > 5);
  for (const button of buttons) {
    assert.ok(button.querySelector("svg"), button.textContent);
    assert.ok(button.title.length > button.textContent.length + 3, "help in the title: " + button.title);
  }
  const folders = view.doc.querySelector('.btrd-actions svg[data-icon="showfolders"]').closest("button");
  assert.equal(folders.dataset.description, folders.getAttribute("aria-description"));
  for (const button of buttons) assert.ok(button.dataset.description, button.textContent);
  view.close();
});

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test(
  "in Chrome: the menu floats over the page and a long review fits the dialog",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    const styles = await Promise.all(
      ["tests/gui/unraid-stock.css", "src/frontend/tokens.css", "src/frontend/components.css", "src/frontend/BTRDWorkspace.css"]
        .map((file) => readFile(file, "utf8")),
    );
    const long = "/mnt/pool/photos/" + "a-very-long-folder-name-without-spaces-".repeat(5);
    const answer = summary({
      nested: Array.from({ length: 30 }, (_, i) => ({ name: "n" + i, path: long + i })),
      definitions: [{ id: "1", name: "Photos daily ".repeat(10), kind: "policy", enabled: true }],
    });
    const refused = blocked(
      Array.from({ length: 30 }, (_, i) => ({ kind: "open_file", name: "worker", pid: i + 1, start: "1", detail: long + i })),
      { stoppable: [{ pid: 1, start: "1", command: "worker" }] },
    );
    for (const [width, height] of [[1440, 900], [390, 844]])
      for (const review of [answer, refused]) {
        const page = await browser.newPage({ viewport: { width, height } });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route("https://fixture.invalid/**", (route) =>
          route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: '<!doctype html><meta charset="utf-8"><style>' + styles.join("\n") + '</style><body style="margin:0"><main id="btrfs-director"></main>',
          }),
        );
        await page.goto("https://fixture.invalid/");
        await page.addScriptTag({ content: await readFile("src/frontend/BTRDWorkspace.js", "utf8") });
        await page.evaluate(
          async ([inventory, review]) => {
            const api = async (action) =>
              action === "inventory" ? inventory
                : action === "review" ? review
                  : ["definitions", "credentials", "jobs"].includes(action) ? [] : {};
            await window.btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: "black" }).refresh();
          },
          [plain(), review],
        );
        const root = page.locator("#btrfs-director");
        await root.locator('nav[aria-label="Plugin sections"] button').filter({ hasText: "Subvolumes" }).click();
        await root.locator('[data-ref-uuid="s"]').click();
        await root.locator('[data-tab="snapshots"]').click();
        const line = root.locator('tr[data-snapshot-uuid="d"]');
        const trigger = line.locator(".btrd-operations>summary");
        const before = (await line.boundingBox()).height;
        await trigger.focus();
        await page.keyboard.press("ArrowDown");
        const list = line.locator(".btrd-operation-list");
        const colours = () =>
          line.locator(".btrd-operation-list button").evaluateAll((all) => all.map((b) => getComputedStyle(b).color));
        assert.equal(await list.evaluate((node) => node.matches(":popover-open")), true);
        assert.equal(await page.evaluate(() => document.activeElement.dataset.snapshotAction), "files");
        const [files, , , , rollback, remove] = await colours();
        assert.equal(rollback, remove);
        assert.notEqual(rollback, files, "Rollback and Delete are in the danger colour");
        const box = await list.boundingBox();
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, "menu inside the window");
        assert.equal((await line.boundingBox()).height, before, "the row does not grow");
        await page.keyboard.press("Escape");
        assert.equal(await list.isVisible(), false);
        await trigger.click();
        await line.locator('[data-snapshot-action="rollback"]').click();
        const dialogBox = root.locator(".btrd-action-dialog");
        await root.locator(".btrd-rollback-list").waitFor();
        const fits = await dialogBox.evaluate((node) => {
          const inside = (child) => {
            const r = child.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5;
          };
          const body = node.querySelector(".btrd-action-body");
          return {
            dialog: inside(node),
            buttons: [...node.querySelectorAll(".btrd-action-footer button")].every(inside),
            sideways: body.scrollWidth - body.clientWidth,
            list: node.querySelector(".btrd-rollback-list").clientHeight,
          };
        });
        assert.deepEqual([fits.dialog, fits.buttons, fits.sideways <= 0, fits.list <= 200], [true, true, true, true], width + " " + JSON.stringify(fits));
        assert.deepEqual(errors, []);
        await page.close();
      }
  },
);

test("the dialog of an unfinished or reversed rollback says where things are", async () => {
  const to = "/mnt/pool/photos/music";
  const from = "/mnt/pool/.btrfs-director/snapshots/staging/rollback-j1/music";
  const kept = "/mnt/pool/.btrfs-director/replaced/photos_20261223-190500";
  for (const [state, error, stage, expected] of [
    [
      "recovery_required",
      "ROLLBACK_UNFINISHED",
      {
        name: "rollback-unfinished",
        evidence: { previous: "/mnt/pool/x", reversed: false, unmoved: [{ name: "music", reason: "folder that is not empty", from, to }] },
      },
      [/music: folder that is not empty/, new RegExp(from), new RegExp("rename what is in the way at " + to), /Review recovery/],
    ],
    ["failed", "ROLLBACK_MOVE_REFUSED", { name: "rollback-preserved", evidence: { path: kept } }, [new RegExp("kept read-only as " + kept)]],
  ]) {
    const view = await snapshots(plain(), (action) => {
      if (action === "review") return summary();
      if (action === "execute") return { job: { id: "j1", type: "rollback", state: "queued" } };
      if (action === "jobs") return { active: [{ id: "j1", type: "rollback", state, error, stages: [stage] }], jobs: [] };
    });
    await click(item(view, "d", "rollback"));
    await click(footer(view, "Roll back"));
    await flush(40);
    const text = dialog(view).textContent;
    view.close();
    for (const pattern of expected) assert.match(text, pattern);
    assert.doesNotMatch(text, /Do not change this subvolume/);
  }
});

test("blocked by an unfinished rollback: the job is named with what finishes it", async () => {
  const view = await snapshots(plain(), (action) => {
    if (action === "review") return blocked([{ kind: "unfinished_rollback", name: "j42", detail: "The rollback of this subvolume is not finished" }]);
  });
  await click(item(view, "d", "rollback"));
  await flush();
  assert.match(dialog(view).textContent, /not finished \(job j42\) — finish it first with Review recovery in Jobs/);
  view.close();
});

// ZFS Director's Destructive Mode: what the server lists as gated is off until it is turned on in Settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const token = (name) => Buffer.from(name).toString("base64url");
const sent = (value) => JSON.parse(JSON.stringify(value));
const ACTIONS = ["delete", "delete-snapshots", "rollback", "movedirectory", "deletedirectory", "cleanupmutation", "convertdirectory", "resumeconversion", "convert", "restore", "device-add", "device-remove", "device-replace", "stop_processes"];
const preferences = (extra = {}) => ({ destructive_mode: false, destructive_actions: ACTIONS, destructive_shrink_actions: ["device-resize"], refresh_hdd: 0, refresh_ssd: 30, ...extra });
const volumes = () => [subvolume("data", "b"), subvolume("data/snap", "c", { ro: true, parent_uuid: "b", managed: true })];
const NEEDS = "Needs Destructive Mode";

async function open(answers = {}, options = {}) {
  const state = { preferences: preferences(answers.preferences) };
  const inventory = inventoryWith(volumes());
  inventory.capabilities.rollback = { available: true };
  const view = setup(
    inventory,
    (action, payload, request, calls) => {
      const custom = answers.handler?.(action, payload, request, calls);
      if (custom !== undefined) return custom;
      if (action === "preferences") return { ...state.preferences };
      if (action === "preferences_save") {
        Object.assign(state.preferences, payload);
        return { ...state.preferences };
      }
      if (action === "jobs") return { running: 0, active: [], jobs: [] };
    },
    options,
  );
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await flush();
  return view;
}
async function pick(view, uuid, name) {
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="' + uuid + '"]'));
  if (name) await tab(view.doc, name);
}
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
const action = (view, name) => view.doc.querySelector('.btrd-detail-body [data-action="' + name + '"]');
const reason = (node) => node.closest(".btrd-action-item").querySelector(".btrd-action-reason")?.textContent || "";

test("off: the gated actions of a subvolume are disabled, say why and lead to Settings", async () => {
  const view = await open();
  await pick(view, "b", "actions");
  for (const name of ["delete", "rollback"]) {
    assert.equal(action(view, name).disabled, true, name);
    assert.equal(reason(action(view, name)), NEEDS + " — Open Settings", name);
  }
  assert.equal(action(view, "snapshot").disabled, false);
  assert.equal(action(view, "rename").disabled, false);
  await click(button(action(view, "delete").closest(".btrd-action-item"), "Open Settings"));
  const select = view.doc.querySelector('[name="destructive_mode"]');
  assert.ok(select, "Destructive Mode setting");
  assert.equal(select.closest("details").open, true);
  assert.equal(view.doc.activeElement, select);
  view.close();
});

test("off: the snapshot menu and the grouped delete are off and the tab says so", async () => {
  const view = await open();
  await pick(view, "b", "snapshots");
  const item = (name) => view.doc.querySelector('[data-snapshot-action="' + name + '"]');
  assert.equal(item("delete").disabled, true);
  assert.match(item("delete").title, /Needs Destructive Mode/);
  assert.equal(item("rollback").disabled, true);
  assert.equal(item("clone").disabled, false);
  await click(view.doc.querySelector('input[aria-label="Select visible page"]'));
  assert.equal(button(view.doc, "Delete selected snapshots").disabled, true);
  const note = view.doc.querySelector("[data-destructive-note]");
  assert.match(note.textContent, /Destructive Mode is disabled\. Enable it in Settings to delete snapshots or roll back\./);
  assert.ok(button(note, "Open Settings"));
  view.close();
});

test("the server's list decides what is gated", async () => {
  const view = await open({ preferences: { destructive_actions: ["rename"] } });
  await pick(view, "b", "actions");
  assert.equal(action(view, "rename").disabled, true);
  assert.equal(action(view, "delete").disabled, false);
  view.close();
});

test("on: nothing is gated", async () => {
  const view = await open({ preferences: { destructive_mode: true } });
  await pick(view, "b", "actions");
  assert.equal(action(view, "delete").disabled, false);
  assert.equal(action(view, "rollback").disabled, false);
  await tab(view.doc, "snapshots");
  assert.equal(view.doc.querySelector("[data-destructive-note]"), null);
  view.close();
});

test("Settings offers No and Yes, sends a boolean and the page follows without a reload", async () => {
  const view = await open();
  await nav(view.doc, "Settings");
  const select = view.doc.querySelector('[name="destructive_mode"]');
  assert.deepEqual([...select.options].map((o) => o.textContent), ["No", "Yes"]);
  assert.equal(select.value, "0");
  const field = select.closest(".btrd-settings-body");
  assert.match(field.textContent, /Scheduled retention works without it\./);
  select.value = "1";
  await click(button(view.doc, "Save Destructive Mode"));
  const saved = view.calls.filter((c) => c.action === "preferences_save").map((c) => sent(c.payload));
  assert.deepEqual(saved, [{ destructive_mode: true }]);
  await pick(view, "b", "actions");
  assert.equal(action(view, "delete").disabled, false);
  view.close();
});

test("off: folder actions are off; a conversion can still be cancelled but not resumed", async () => {
  const job = { id: "j1", type: "convertdirectory", state: "recovery_required", stages: [], payload: { path_token: token("media") }, scope: { objects: [subvolume("data", "b").ref] } };
  const view = await open({
    handler: (name) => {
      if (name === "directories") return { complete: true, directories: ["media"] };
      if (name === "jobs") return { running: 0, active: [], jobs: [job], total: 1 };
    },
  });
  await pick(view, "b", "actions");
  await click(button(view.doc, "Show folders in tree"));
  await flush();
  await click(view.doc.querySelector('[data-folder="a:b/media"]'));
  await tab(view.doc, "actions");
  await flush();
  for (const name of ["convertdirectory", "movedirectory", "deletedirectory"]) {
    assert.equal(action(view, name).disabled, true, name);
    assert.equal(reason(action(view, name)), NEEDS + " — Open Settings", name);
  }
  const folder = view.doc.querySelector("[data-unfinished]");
  assert.equal(folder.querySelector('[data-job-action="resumeconversion"]').disabled, true);
  assert.equal(folder.querySelector('[data-job-action="cancelconversion"]').disabled, false);
  await nav(view.doc, "Jobs");
  await flush();
  assert.equal(view.doc.querySelector('.btrd-job [data-job-action="resumeconversion"]').disabled, true);
  assert.equal(view.doc.querySelector('.btrd-job [data-job-action="cancelconversion"]').disabled, false);
  view.close();
});

test("off: File Manager cannot restore but can still prepare a ZIP", async () => {
  const entry = { name: "a.conf", type: "file", path_token: token("a.conf"), size: 1, mtime: 1766232000, mode: 33188, uid: 0, gid: 0 };
  const view = await open({
    handler: (name) => {
      if (name === "files") return { entries: [entry], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    },
  });
  await pick(view, "b", "snapshots");
  await click(button(view.doc.querySelector('tr[data-snapshot-uuid="c"]'), "File Manager / Diff"));
  await flush();
  const manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  await click(manager.querySelector('input[aria-label="Select a.conf"]'));
  const restore = button(manager, "Restore files");
  assert.equal(restore.disabled, true);
  assert.match(restore.title, /Destructive Mode is disabled/);
  assert.equal(button(manager, "Prepare ZIP").disabled, false);
  assert.match(manager.querySelector("[data-destructive-note]").textContent, /Destructive Mode is disabled\. Enable it in Settings to restore files\./);
  view.close();
});

test("off: processes cannot be stopped from a blocked rename, and Open Settings leaves the dialog", async () => {
  const blockers = [{ kind: "cwd", name: "bash", pid: 7, start: "3", detail: "/a" }];
  const view = await open({
    handler: (name) => {
      if (name === "review") return { token: null, summary: { ok: false, blockers, stoppable: [{ pid: 7, start: "3", command: "bash" }] } };
    },
  });
  await pick(view, "b", "actions");
  await click(action(view, "rename"));
  const dialog = () => view.doc.querySelector(".btrd-action-dialog");
  dialog().querySelector('[name="name"]').value = "apps2";
  await click(button(dialog(), "Review"));
  assert.equal(dialog().querySelector("[data-stop-processes]").disabled, true);
  await click(button(dialog(), "Open Settings"));
  assert.equal(dialog(), null);
  assert.ok(view.doc.querySelector('[name="destructive_mode"]'));
  view.close();
});

test("a refusal by the server is said in words and the page reads the setting again", async () => {
  let mode = true;
  const view = await open({
    handler: (name) => {
      if (name === "preferences") return preferences({ destructive_mode: mode });
      if (name === "review") {
        mode = false;
        return Promise.reject(Object.assign(new Error("DESTRUCTIVE_MODE_OFF"), { code: "DESTRUCTIVE_MODE_OFF" }));
      }
    },
  });
  await pick(view, "b", "actions");
  await click(action(view, "delete"));
  await click(button(view.doc.querySelector(".btrd-action-dialog"), "Review"));
  await flush();
  assert.match(view.doc.querySelector(".btrd-dialog-error").textContent, /Destructive Mode is disabled\. Enable it in Settings before this operation\./);
  await click(button(view.doc.querySelector(".btrd-action-dialog"), "Close"));
  await pick(view, "b", "actions");
  assert.equal(action(view, "delete").disabled, true);
  view.close();
});

test("slow settings do not hold the page back, and gate it once they arrive", async () => {
  let answer;
  const late = new Promise((resolve) => (answer = resolve));
  const view = await open({ handler: (name) => (name === "preferences" ? late : undefined) });
  await pick(view, "b", "actions");
  assert.ok(action(view, "delete"), "drawn without the settings");
  answer(preferences());
  await flush(20);
  assert.equal(action(view, "delete").disabled, true);
  view.close();
});

async function back(view) {
  view.doc.dispatchEvent(new view.dom.window.Event("visibilitychange"));
  await flush(60);
}
for (const slow of [false, true])
  test("a mode changed in another tab is drawn on return, list " + (slow ? "after" : "before") + " the settings", async () => {
    let mode = true;
    const data = () => {
      const inventory = inventoryWith(volumes());
      inventory.capabilities.rollback = { available: true };
      return inventory;
    };
    const view = await open({
      handler: (name) => {
        if (name === "preferences") return preferences({ destructive_mode: mode });
        if (name === "inventory" && slow) return flush(15).then(data);
      },
    });
    await flush(40);
    await pick(view, "b", "actions");
    assert.equal(action(view, "delete").disabled, false);
    mode = false;
    await back(view);
    assert.equal(action(view, "delete").disabled, true);
    view.close();
  });

for (const chosen of [false, true])
  test("Settings left open follows a mode changed in another tab, " + (chosen ? "keeping an unsaved choice" : "with the mode as read"), async () => {
    let mode = true;
    const view = await open({
      handler: (name) => {
        if (name === "preferences") return preferences({ destructive_mode: mode });
      },
    });
    await nav(view.doc, "Settings");
    await flush(40);
    const select = view.doc.querySelector('[name="destructive_mode"]');
    assert.equal(select.value, "1");
    const typed = view.doc.querySelector('[name="refresh_ssd"]');
    typed.value = [...typed.options].find((option) => option.value !== typed.value).value;
    const unsaved = typed.value;
    if (chosen) select.value = "0";
    mode = false;
    await back(view);
    assert.equal(view.doc.querySelector('[name="destructive_mode"]').value, "0");
    assert.equal(view.doc.querySelector('[name="refresh_ssd"]').value, unsaved);
    if (chosen) {
      mode = true;
      await back(view);
      assert.equal(view.doc.querySelector('[name="destructive_mode"]').value, "0");
    }
    view.close();
  });

for (const failed of [false, true])
  test("an answer sent before a " + (failed ? "failed " : "") + "save does not undo what the page holds after it", async () => {
    let mode = false,
      hold = false,
      answer;
    const view = await open({
      handler: (name, payload) => {
        if (name === "preferences") {
          if (!hold) return preferences({ destructive_mode: mode });
          hold = false;
          return new Promise((resolve) => (answer = resolve));
        }
        if (name === "preferences_save") {
          // The save reaches the server; when it fails, only its answer is lost.
          mode = payload.destructive_mode;
          return failed ? Promise.reject(new Error("NETWORK")) : preferences({ destructive_mode: mode });
        }
      },
    });
    await nav(view.doc, "Settings");
    await flush(20);
    hold = true;
    await view.app.refresh();
    await flush();
    view.doc.querySelector('[name="destructive_mode"]').value = "1";
    await click(button(view.doc, "Save Destructive Mode"));
    await flush(20);
    answer(preferences({ destructive_mode: false }));
    await flush(20);
    await pick(view, "b", "actions");
    assert.equal(action(view, "delete").disabled, false);
    view.close();
  });

test("a grouped delete refused because the mode was turned off draws the page again", async () => {
  let mode = true;
  const view = await open({
    handler: (name) => {
      if (name === "preferences") return preferences({ destructive_mode: mode });
      if (name === "review") return Promise.reject(Object.assign(new Error("Destructive Mode is disabled."), { code: "DESTRUCTIVE_MODE_OFF" }));
    },
  });
  await pick(view, "b", "snapshots");
  await click(view.doc.querySelector('input[aria-label="Select visible page"]'));
  await click(button(view.doc, "Delete selected snapshots"));
  mode = false;
  await click(view.doc.querySelector(".btrd-action-dialog [data-review-submit]"));
  await flush(40);
  assert.equal(button(view.doc.querySelector(".btrd-main"), "Delete selected snapshots").disabled, true);
  view.close();
});

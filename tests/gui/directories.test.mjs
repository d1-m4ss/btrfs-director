// Actions on ordinary folders (docs/API-directories.md), with the items and steps of ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const mutation = ".btrd-mutation-" + "a".repeat(48);
const restore = ".btrd-restore-j" + "b".repeat(40);
const FOLDERS = [mutation, restore, ".btrd-other", "Фото 2026", "media"];
const token = (name) => Buffer.from(name).toString("base64url");
const sent = (value) => JSON.parse(JSON.stringify(value));
const inventoryOf = (extra = {}) => inventoryWith([subvolume("data", "b", extra)]);

async function open(name, handler = () => undefined, inventory = inventoryOf()) {
  const view = setup(
    inventory,
    (action, payload, request, calls) => {
      const custom = handler(action, payload, request, calls);
      if (custom !== undefined) return custom;
      if (action === "directories") return { complete: true, directories: FOLDERS };
      if (action === "jobs") return { running: 0, active: [], jobs: [] };
    },
    { jobsPoll: 5 },
  );
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "actions");
  await click(button(view.doc, "Show folders in tree"));
  await flush();
  if (name) {
    await click(view.doc.querySelector('[data-folder="a:b/' + name + '"]'));
    await tab(view.doc, "actions");
  }
  return view;
}
const button = (scope, label) => [...scope.querySelectorAll("button")].find((b) => b.textContent === label);
const items = (view) => [...view.doc.querySelectorAll(".btrd-detail-body [data-action]")];
const dialog = (view) => view.doc.querySelector(".btrd-action-dialog");
const foot = (view) => [...dialog(view).querySelectorAll(".btrd-action-footer button")].map((b) => b.textContent);
const footer = (view, label) => button(dialog(view).querySelector(".btrd-action-footer"), label);
const facts = (view) =>
  Object.fromEntries(
    [...dialog(view).querySelectorAll("dl dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
  );
const requests = (view, action) => view.calls.filter((c) => c.action === action).map((c) => sent(c.payload));
const start = (view, action) => click(view.doc.querySelector('.btrd-detail-body [data-action="' + action + '"]'));
async function agree(view, node) {
  node.checked = true;
  node.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await flush();
}
const box = (view, name) => dialog(view).querySelector('[name="' + name + '"]');
const counts = { entries: 12, bytes: 2048, empty: false, hardlinks_outside: 0, fifos: 0, sockets: 0, complete: true };
const reviewed = (action, extra = {}) => ({
  token: "t",
  action,
  summary: { action, path: "media", ...counts, ...extra },
});

test("a folder has the items of ZFS Director, each with its symbol and help, Delete in the Danger zone", async () => {
  const view = await open("media");
  assert.deepEqual(
    items(view).map((b) => [b.textContent, b.querySelector("svg").dataset.icon, b.dataset.description, b.disabled]),
    [
      ["Convert to subvolume", "convert", "Use when you need to turn a directory into a separate Btrfs subvolume. Stop its writers first.", false],
      ["Move / Rename", "movefolder", "Use when you need to move or rename this ordinary directory.", false],
      ["Delete directory", "delete", "Use when you no longer need this directory and its contents.", false],
    ],
  );
  for (const node of items(view)) assert.equal(node.title, node.textContent + " — " + node.dataset.description);
  const danger = view.doc.querySelector(".btrd-action-danger-section");
  assert.deepEqual([...danger.querySelectorAll("[data-action]")].map((b) => b.dataset.action), ["deletedirectory"]);
  assert.match(danger.textContent, /Danger zone.*Destructive operations\. Review the exact preview before confirming\./s);
  view.close();
});

test("what a folder offers follows its name", async () => {
  const expected = [
    [mutation, ["Clean completed recovery", "Delete retained files"]],
    [restore, ["Delete retained files"]],
    [".btrd-other", []],
  ];
  for (const [name, labels] of expected) {
    const view = await open(name);
    assert.deepEqual(items(view).map((b) => b.textContent), labels, name);
    const text = view.doc.querySelector(".btrd-detail-body").textContent;
    if (name === restore) assert.match(text, /Files replaced by a restore\. Delete them when you no longer need them\./);
    if (!labels.length) assert.match(text, /Protected service directory\. Retained data requires recovery review\./);
    view.close();
  }
});

test("a read-only subvolume and a view-only inventory say why nothing can be done", async () => {
  const view = await open("media", undefined, inventoryOf({ ro: true }));
  for (const node of items(view)) assert.equal(node.disabled, true);
  assert.match(view.doc.querySelector(".btrd-action-reason").textContent, /read-only — make it writable in Properties first/);
  view.close();
});

test("convert: writers confirmation, counts, what changes, and the exact request", async () => {
  const view = await open("Фото 2026", (action) => {
    if (action === "review")
      return reviewed("convertdirectory", {
        complete: false,
        hardlinks_outside: 2,
        sockets: 1,
        snapshots_note: { policies: [{ id: "p", name: "Daily" }], replications: [{ id: "r", name: "Backup" }] },
      });
    if (action === "execute") return { job: { id: "j1", type: "convertdirectory", state: "queued" } };
  });
  await start(view, "convertdirectory");
  assert.equal(dialog(view).getAttribute("aria-label"), "Convert directory to subvolume");
  assert.match(dialog(view).textContent, /Stop Docker containers, VMs, SMB\/NFS clients and every other writer/);
  assert.match(dialog(view).textContent, /_archived_/);
  assert.equal(footer(view, "Review").disabled, true);
  await agree(view, box(view, "offline_confirmed"));
  await click(footer(view, "Review"));
  assert.deepEqual(requests(view, "review")[0], {
    action: "convertdirectory",
    ref: sent(subvolume("data", "b").ref),
    path_token: token("Фото 2026"),
    offline_confirmed: true,
  });
  assert.deepEqual(facts(view), {
    Folder: "/mnt/pool/data/Фото 2026",
    Contents: "at least 12 entries · at least 2 KiB",
    Original: "kept beside it as Фото 2026_archived_<date>-<time>",
  });
  const text = dialog(view).textContent;
  assert.match(text, /At least 2 files are also linked from outside this folder \(hard links\)\. The subvolume gets its own copy/);
  assert.match(text, /At least 0 named pipes and 1 socket are inside\. The copy holds new, unconnected ones/);
  assert.match(text, /will no longer be in new snapshots of data\. This affects policy Daily, replication Backup\./);
  await click(footer(view, "Confirm convert directory to subvolume"));
  assert.deepEqual(requests(view, "execute")[0], { token: "t", action: "convertdirectory", payload: requests(view, "review")[0] });
  assert.equal(dialog(view).dataset.directory, "queued");
  assert.match(dialog(view).textContent, /Conversion queued.*The operation has not finished/s);
  await click(footer(view, "View conversion progress"));
  assert.equal(dialog(view), null);
  assert.equal(view.doc.querySelector('[data-section="Jobs"]').getAttribute("aria-current"), "page");
  view.close();
});

test("convert without snapshots_note names the policies the page knows", async () => {
  const view = await open("media", (action) => {
    if (action === "definitions")
      return [{ id: "p", name: "Nightly", kind: "policy", source: { uuid: "b" }, targets: [], retention: {} }];
    if (action === "review") return reviewed("convertdirectory");
  });
  await start(view, "convertdirectory");
  await agree(view, box(view, "offline_confirmed"));
  await click(footer(view, "Review"));
  assert.match(dialog(view).textContent, /new snapshots of data\. This affects policy Nightly\./);
  view.close();
});

test("move: the new path and its confirmation", async () => {
  const view = await open("media", (action) => {
    if (action === "review") return reviewed("movedirectory", { destination: "old/media", fifos: 1 });
  });
  await start(view, "movedirectory");
  const input = box(view, "destination");
  assert.equal(input.value, "media");
  await agree(view, box(view, "confirmed"));
  assert.equal(footer(view, "Review").disabled, true, "the same path is not a move");
  input.value = "old/media";
  input.dispatchEvent(new view.dom.window.Event("input", { bubbles: true }));
  await click(footer(view, "Review"));
  assert.equal(requests(view, "review")[0].destination_token, token("old/media"));
  assert.equal(facts(view)["Move to"], "/mnt/pool/data/old/media");
  assert.equal(facts(view).Contents, "12 entries · 2 KiB");
  assert.match(dialog(view).textContent, /1 named pipe and 0 sockets are inside\. Programs that open them by the old path/);
  await click(footer(view, "Back"));
  assert.equal(box(view, "destination").value, "old/media");
  view.close();
});

test("delete: the recursive choice, the acknowledgment and a refusal", async () => {
  let attempts = 0;
  const view = await open("media", (action, payload) => {
    if (action === "review")
      return ++attempts === 1
        ? Promise.reject(Object.assign(new Error("Directory is not empty"), { code: "DIRECTORY_NOT_EMPTY" }))
        : reviewed("deletedirectory", { entries: 0, empty: true, bytes: 0 });
    if (action === "execute") return { job: { id: "j2", type: "deletedirectory", state: "queued" } };
  });
  await start(view, "deletedirectory");
  assert.match(dialog(view).textContent, /Recursively delete all files and subdirectories \(otherwise only an empty directory is removed\)/);
  await click(footer(view, "Load fresh preview"));
  assert.equal(requests(view, "review")[0].recursive, false);
  assert.match(dialog(view).textContent, /Directory is not empty/);
  assert.ok(footer(view, "Check again"));
  await click(footer(view, "Back"));
  await agree(view, box(view, "recursive"));
  await click(footer(view, "Load fresh preview"));
  assert.equal(requests(view, "review")[1].recursive, true);
  assert.equal(facts(view).Contents, "Empty folder");
  assert.equal(facts(view).Mode, "Recursive: all files and subdirectories");
  assert.match(dialog(view).textContent, /Deletion is permanent/);
  const confirm = footer(view, "Confirm delete directory");
  assert.equal(confirm.disabled, true);
  await agree(view, box(view, "acknowledge"));
  await click(confirm);
  assert.match(dialog(view).textContent, /Deletion queued/);
  view.close();
});

test("a refusal names the nested subvolumes and mounts, and nothing can be confirmed", async () => {
  for (const [code, message] of [
    ["NESTED_SUBVOLUME", "Contains nested subvolumes: media/raw, media/cache"],
    ["NESTED_MOUNT", "Mount inside the directory: media/share"],
  ]) {
    const view = await open("media", (action) => {
      if (action === "review") throw Object.assign(new Error(message), { code });
    });
    await start(view, "movedirectory");
    box(view, "destination").value = "archive/media";
    await agree(view, box(view, "destination"));
    await agree(view, box(view, "confirmed"));
    await click(footer(view, "Review"));
    assert.equal(dialog(view).querySelector('[role="alert"]').textContent, message);
    assert.equal(dialog(view).querySelector("[data-confirm]"), null);
    view.close();
  }
});

test("retained files are deleted with everything in them; a recovery folder is cleaned", async () => {
  const view = await open(mutation, (action, payload) => {
    if (action === "review")
      return payload.action === "cleanupmutation"
        ? { token: "c", summary: { action: "cleanupmutation", path: mutation, entries: 1 } }
        : { token: "d", summary: { action: "deletedirectory", path: mutation, empty: false, retained: true } };
  });
  await start(view, "deletedirectory");
  assert.equal(box(view, "recursive"), null);
  await click(footer(view, "Load fresh preview"));
  assert.equal(requests(view, "review")[0].recursive, true);
  assert.equal(facts(view).Contents, "Retained files");
  await click(footer(view, "Back"));
  await click(footer(view, "Close"));
  await start(view, "cleanupmutation");
  await click(footer(view, "Load fresh preview"));
  assert.deepEqual(Object.keys(requests(view, "review")[1]).sort(), ["action", "path_token", "ref"]);
  assert.equal(footer(view, "Confirm clean completed recovery").disabled, true);
  view.close();
});

const inUse = () => ({
  blockers: [{ kind: "open_file", name: "bash", pid: 7, start: "3", path: "/mnt/pool/data/media/a" }],
  stoppable: [{ pid: 7, start: "3", command: "bash" }],
});

test("a folder in use lists who uses it and offers Stop, from a blocked preview or a DIRECTORY_IN_USE error", async () => {
  for (const answer of [
    () => ({ token: null, summary: { ok: false, ...inUse() } }),
    () => Promise.reject(Object.assign(new Error("In use: open_file bash"), { code: "DIRECTORY_IN_USE", ...inUse() })),
  ]) {
    let reviews = 0;
    const view = await open("media", (action) => {
      if (action === "review") return ++reviews === 1 ? answer() : reviewed("deletedirectory");
      if (action === "stop_processes") return { succeeded: ["bash stopped."], failed: [] };
    });
    await start(view, "deletedirectory");
    await click(footer(view, "Load fresh preview"));
    assert.equal(dialog(view).dataset.directory, "blocked");
    assert.match(dialog(view).textContent, /This folder is in use\. Stop these first, then check again:/);
    assert.match(dialog(view).textContent, /bash, PID 7 \(open file: \/mnt\/pool\/data\/media\/a\) — stop the program\./);
    assert.deepEqual(foot(view), ["Back", "Stop 1 process", "Check again"]);
    await click(footer(view, "Stop 1 process"));
    await click(dialog(view).querySelector("[data-confirm-stop]"));
    assert.match(dialog(view).textContent, /Stopping…/);
    await flush(1100);
    assert.deepEqual(requests(view, "stop_processes")[0], {
      action: "deletedirectory",
      ref: sent(subvolume("data", "b").ref),
      path_token: token("media"),
      recursive: false,
      processes: [{ pid: 7, start: "3" }],
    });
    assert.equal(dialog(view).dataset.directory, "preview");
    view.close();
  }
});

test("deleting a subvolume that something uses shows the same list and Stop, and no Confirm", async () => {
  let reviews = 0;
  const view = await open("", (action, payload) => {
    if (action === "review")
      return ++reviews === 1
        ? { token: null, summary: { ok: false, ...inUse() } }
        : { token: "t", scope: payload };
    if (action === "stop_processes") return { succeeded: [], failed: ["bash did not stop."] };
  });
  await click(view.doc.querySelector('.btrd-actions [data-action="delete"]'));
  await click(footer(view, "Review"));
  assert.match(dialog(view).textContent, /This subvolume is in use/);
  assert.equal(footer(view, "Confirm"), undefined);
  assert.ok(footer(view, "Check again"));
  await click(footer(view, "Stop 1 process"));
  await click(dialog(view).querySelector("[data-confirm-stop]"));
  await flush(1100);
  assert.equal(requests(view, "stop_processes")[0].action, "delete");
  assert.match(dialog(view).textContent, /bash did not stop\./);
  assert.ok(footer(view, "Confirm"));
  assert.equal(footer(view, "Check again"), undefined);
  view.close();
});

const interrupted = (extra = {}) => ({
  id: "j9",
  type: "convertdirectory",
  state: "recovery_required",
  scope: { objects: [subvolume("data", "b").ref] },
  payload: { action: "convertdirectory", path_token: token("media") },
  stages: [],
  created: 1798034700,
  ...extra,
});

test("an unfinished conversion is resumed or cancelled from the folder", async () => {
  const view = await open("media", (action, payload) => {
    if (action === "jobs") return { active: [interrupted()], jobs: [] };
    if (action === "review")
      return { token: "t", summary: { action: payload.action, job_id: "j9", path: "media", state: "swapped" } };
    if (action === "execute") return { job: { id: "j10", type: payload.action, state: "queued" } };
  });
  await flush();
  const notice = view.doc.querySelector("[data-unfinished]");
  assert.match(notice.textContent, /A conversion of this folder is unfinished\. Resume or cancel it first\./);
  for (const node of items(view)) assert.equal(node.disabled, true);
  await click(button(notice, "Cancel"));
  assert.equal(dialog(view).getAttribute("aria-label"), "Cancel conversion");
  await agree(view, box(view, "confirmed"));
  await click(footer(view, "Review"));
  assert.deepEqual(requests(view, "review")[0], { action: "cancelconversion", job_id: "j9" });
  assert.match(facts(view).Now, /new subvolume is in place/);
  await click(footer(view, "Confirm cancel conversion"));
  assert.match(dialog(view).textContent, /Cancellation requested/);
  view.close();
});

test("Jobs names the folder, offers Resume and Cancel, and says what was kept", async () => {
  const done = interrupted({
    id: "j8",
    state: "completed",
    retained: [{ reason: "conversion-original", path_token: token("media_archived_20261223-120000") }],
  });
  const resumed = interrupted({ id: "j11", type: "resumeconversion", payload: { action: "resumeconversion", job_id: "j9" } });
  const view = await open("", (action) => {
    if (action === "jobs") return { running: 0, active: [interrupted(), resumed], jobs: [done] };
    if (action === "review") return { token: "t", summary: { action: "resumeconversion", state: "original" } };
  });
  await nav(view.doc, "Jobs");
  await flush();
  const card = (id) => view.doc.querySelector('.btrd-job[data-job-id="' + id + '"]');
  assert.match(card("j9").querySelector("strong").textContent, /^Convert directory · .*data\/media$/);
  assert.match(card("j8").textContent, /original is kept beside the subvolume as media_archived_20261223-120000/);
  assert.equal(card("j8").querySelector("[data-job-action]"), null);
  assert.deepEqual([...card("j11").querySelectorAll("[data-job-action]")].map((b) => b.textContent), ["Resume", "Cancel"]);
  await click(button(card("j11"), "Resume"));
  await agree(view, box(view, "offline_confirmed"));
  await click(footer(view, "Review"));
  assert.deepEqual(requests(view, "review")[0], { action: "resumeconversion", job_id: "j9" });
  view.close();
});

test("Jobs warns about changes that only the archived original or a set-aside copy has", async () => {
  const resumed = interrupted({
    id: "j12",
    type: "resumeconversion",
    state: "completed",
    stages: [
      { name: "conversion-copy-kept", evidence: { path: "media_copy_20261223-120000" } },
      {
        name: "result",
        evidence: { native: { original_changed: true, archived_path: "media_archived_20261223-120100" } },
      },
    ],
  });
  const view = await open("", (action) => (action === "jobs" ? { running: 0, active: [], jobs: [resumed] } : undefined));
  await nav(view.doc, "Jobs");
  await flush();
  const text = view.doc.querySelector('.btrd-job[data-job-id="j12"]').textContent;
  assert.match(text, /media_archived_20261223-120100 has changes that the new folder does not have/);
  assert.match(text, /Do not delete it before you have compared/);
  assert.match(text, /kept as media_copy_20261223-120000/);
  view.close();
});

test("the folder list is read again when the job ends, and a folder that is gone is not kept selected", async () => {
  let listed = FOLDERS;
  const view = await open("media", (action, payload) => {
    if (action === "directories") return { complete: true, directories: listed };
    if (action === "review") return reviewed("deletedirectory");
    if (action === "execute") return { job: { id: "j3", type: "deletedirectory", state: "queued" } };
    if (action === "jobs" && payload.type === "deletedirectory") {
      listed = FOLDERS.filter((name) => name !== "media");
      return { active: [], jobs: [{ id: "j3", type: "deletedirectory", state: "completed", stages: [] }] };
    }
  });
  await start(view, "deletedirectory");
  await click(footer(view, "Load fresh preview"));
  await agree(view, box(view, "acknowledge"));
  await click(footer(view, "Confirm delete directory"));
  await flush(150);
  assert.equal(view.doc.querySelector('[data-folder="a:b/media"]'), null);
  assert.equal(view.doc.querySelector(".btrd-detail-heading h2").textContent, "data");
  view.close();
});

test("the plugin page keeps the code and the blockers of a refusal", async () => {
  const page = await readFile("src/BTRFSDirector.page", "utf8");
  const line = page.split("\n").find((text) => text.startsWith("const api="));
  const fetch = async () => ({
    ok: false,
    json: async () => ({ ok: false, error: { code: "DIRECTORY_IN_USE", message: "In use", blockers: [1] } }),
  });
  const api = new Function("csrf", "fetch", "URLSearchParams", line + "return api;")("t", fetch, URLSearchParams);
  await assert.rejects(api("review", {}), (error) => {
    assert.deepEqual([error.message, error.code, error.blockers], ["In use", "DIRECTORY_IN_USE", [1]]);
    return true;
  });
});

// A folder that holds snapshots is not a row of the Subvolumes tree, nothing in it becomes unreachable, and Settings
// and the Take Snapshot dialog say where new snapshots go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const id = "9f2c4b7e1a6d4c0e8b3f5a2d7c9e1b40";
const inventory = inventoryWith([
  subvolume("media.old/music", "m"),
  subvolume(".snapshots", "s"),
  // The owner's own subvolume inside the container, the folder of a job, and a snapshot without its source.
  subvolume(".snapshots/keep", "k"),
  subvolume(".snapshots/media.old%2Emusic/btrd_" + id, "j"),
  subvolume(".snapshots/media.old%2Emusic/btrd_" + id + "/btrd_" + id + ".20261201T0100+0000", "o", { ro: true, parent_uuid: "m" }),
  subvolume(".snapshots/gone/orphan", "r", { ro: true, parent_uuid: "nothing" }),
  subvolume("apps/.snapshots", "n"),
  // A read-only snapshot of that name is a snapshot, not a container.
  subvolume("old/.snapshots", "q", { ro: true, parent_uuid: "m" }),
  subvolume("snaps", "c"),
  // A folder of the same name as the setting that has snapshots of its own is the user's data.
  subvolume("data", "d"),
  subvolume("data-before", "b", { ro: true, parent_uuid: "d" }),
]);

const button = (doc, label) => [...doc.querySelectorAll("button")].find((node) => node.textContent === label);

async function open(folder, shown = inventory, answer = null) {
  const view = setup(shown, (action, payload) => {
    const custom = answer?.(action, payload);
    if (custom !== undefined) return custom;
    return action === "preferences"
      ? { snapshot_folder: folder, snap_prefix: "", snap_pattern: "Y-m-d-His" }
      : undefined;
  });
  await view.app.refresh();
  await flush(30);
  await nav(view.doc, "Subvolumes");
  return view;
}
const tree = (doc) =>
  [...doc.querySelectorAll("[data-ref-uuid]")]
    .filter((node) => node.closest(".btrd-tree, .btrd-tree-node, [role=tree]") || node.classList.contains("btrd-tree-node"))
    .map((node) => node.dataset.refUuid)
    .sort();
const choose = async (doc, value) => {
  const select = [...doc.querySelectorAll("select")].find((node) => [...node.options].some((o) => o.value === "no-direct"));
  select.value = value;
  select.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  await flush();
};

test("snapshot containers and job folders are not rows of the tree; another subvolume is, whatever the setting", async () => {
  // "snaps" is the configured folder, but a subvolume of that name cannot be one: it stays the user's.
  const { doc, close } = await open("snaps");
  assert.deepEqual(tree(doc), ["c", "d", "k", "m"]);
  await choose(doc, "no-direct");
  assert.deepEqual(tree(doc), ["c", "k"]);
  await choose(doc, "snapshots");
  assert.deepEqual(tree(doc), ["b", "o", "q", "r"]);
  await choose(doc, "all");
  const search = doc.querySelector('input[type="search"]');
  search.value = "snap";
  search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await flush(400);
  assert.deepEqual(tree(doc), ["c", "k", "o", "q", "r"]);
  close();
});

test("Show recovery files shows the containers, never the job folders", async () => {
  const { doc, close } = await open("");
  await nav(doc, "Jobs");
  await click(button(doc, "Show recovery files"));
  assert.deepEqual(tree(doc), ["c", "d", "k", "m", "n", "s"]);
  close();
});

test("the filter note counts neither a container nor a job folder", async () => {
  const hidden = { hidden_by_filter: true };
  const { doc, close } = await open("", inventoryWith([
    subvolume("media", "m"),
    subvolume("docker", "d", hidden),
    subvolume(".snapshots", "s", hidden),
    subvolume(".snapshots/media/btrd_" + id, "j", hidden),
  ]));
  assert.match(doc.querySelector("[data-filtered-objects]").textContent, /\b1\b/);
  assert.doesNotMatch(doc.querySelector("[data-filtered-objects]").textContent, /\b[23]\b/);
  close();
});

test("a job folder is offered neither as a child to snapshot nor as the source of a job", async () => {
  const withJob = inventoryWith([
    subvolume("p", "p"),
    subvolume("p/child", "c"),
    subvolume("p/btrd_" + id, "j"),
  ]);
  const { doc, close } = await open("", withJob);
  await click(doc.querySelector('[data-ref-uuid="p"]'));
  await click(doc.querySelector('[data-action="snapshot"]:not([disabled])'));
  const excluded = doc.querySelector('[role="dialog"] select[multiple]');
  assert.deepEqual([...excluded.options].map((o) => o.value), ["c"]);
  close();
  const jobs = await open("", withJob);
  await nav(jobs.doc, "Snapshot Policies");
  await click(button(jobs.doc, "New policy"));
  await flush();
  assert.deepEqual([...jobs.doc.querySelector('[name="source_uuid"]').options].map((o) => o.value).filter(Boolean).sort(), ["c", "p"]);
  jobs.close();
});

test("the hidden folder setting hides nothing more, and Overview counts what the tree shows", async () => {
  const { doc, close } = await open("");
  assert.deepEqual(tree(doc), ["c", "d", "k", "m"]);
  await nav(doc, "Overview");
  const metric = [...doc.querySelectorAll(".btrd-dashboard-metrics > *")].find((node) => node.textContent.includes("Subvolumes"));
  assert.equal(metric.textContent, "Subvolumes4");
  close();
});

test("every snapshot, also one without its source, is in the Snapshots tab of the filesystem", async () => {
  const { doc, close } = await open("snaps");
  await click(doc.querySelector('[data-fs-chip="a"]'));
  await tab(doc, "snapshots");
  await flush();
  const text = doc.querySelector(".btrd-snapshot-table").textContent;
  for (const name of ["gone/orphan", "data-before", "btrd_" + id + ".20261201T0100+0000"]) assert.ok(text.includes(name), name);
  close();
});

test("Take Snapshot names the folder the review answers with, and nothing before it", async () => {
  for (const [answer, expected] of [
    [{ stored_in: "/mnt/pool/.snapshots/media%2Eold.music/", stored_each: false }, "The snapshot will be stored in /mnt/pool/.snapshots/media%2Eold.music/"],
    [{ stored_in: "/mnt/pool/.snapshots/", stored_each: true }, "The snapshots will be stored in /mnt/pool/.snapshots/, each in the folder of its own source."],
  ]) {
    const { doc, close } = await open(".snapshots", inventory, (action, payload) => (action === "review" ? { token: "t", scope: payload, ...answer } : undefined));
    await click(doc.querySelector('[data-ref-uuid="m"]'));
    await click(doc.querySelector('[data-action="snapshot"]:not([disabled])'));
    const dialog = doc.querySelector('[role="dialog"]');
    assert.doesNotMatch(dialog.textContent, /stored in/);
    await click(dialog.querySelector("[data-review-submit]"));
    await flush();
    assert.ok(dialog.textContent.includes(expected), dialog.textContent);
    close();
  }
});

test("Settings saves the folder choice", async () => {
  const { doc, calls, close } = await open("");
  await nav(doc, "Settings");
  await flush(30);
  const place = doc.querySelector('[name="snapshot_place"]');
  const folder = doc.querySelector('[name="snapshot_folder"]');
  const preview = () => doc.querySelector("[data-folder-preview]").textContent;
  assert.equal(folder.disabled, true);
  assert.ok(preview().endsWith("/mnt/pool/.btrfs-director/snapshots/manual/<name>"), preview());
  place.value = "own";
  place.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  assert.equal(folder.value, ".snapshots");
  assert.ok(preview().endsWith("/mnt/pool/.snapshots/media.music/<name>"), preview());
  const save = [...doc.querySelectorAll("button")].find((node) => node.textContent === "Save snapshot folder");
  assert.ok(doc.querySelector("#btrfs-director").textContent.includes("<source>/btrd_<job id>/"));
  await click(save);
  assert.equal(calls.filter((call) => call.action === "preferences_save").at(-1).payload.snapshot_folder, ".snapshots");
  close();
});

test("the folder cannot be saved while the settings were not read", async () => {
  const { doc, close } = await open("", inventory, (action) => {
    if (action === "preferences") throw new Error("REQUEST_FAILED");
  });
  await nav(doc, "Settings");
  await flush(30);
  assert.equal([...doc.querySelectorAll("button")].find((node) => node.textContent === "Save snapshot folder").disabled, true);
  close();
});

// Take Snapshot offers "children" only for what the backend takes: subvolumes below the chosen one that
// are writable and not Director's own, plus a released restore original.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const job = "j" + "a1".repeat(20);
const inventory = inventoryWith([
  subvolume("home", "h"),
  subvolume("home/nested", "n"),
  subvolume("home/nested/deep", "d"),
  subvolume("home2", "w"),
  // Below "home" the backend skips read-only snapshots and the folders of a restore or create job.
  subvolume("home/.snapshots/1/snapshot", "r", { ro: true }),
  subvolume("home/.btrd-restore-" + job + "/stage", "s"),
  subvolume("home/.btrd-create-" + job + "/new", "c"),
  subvolume("home/.btrd-restore-" + job + "/original", "g"),
  // Only read-only or only Director's own below: nothing to choose.
  subvolume("appdata", "p"),
  subvolume("appdata/.snapshots/1/snapshot", "q", { ro: true }),
  subvolume("media", "m"),
  subvolume("media/.btrd-create-" + job + "/new", "e"),
]);
const other = [subvolume("home/other", "o"), subvolume("home2/inner", "i")];
for (const item of other) item.ref.fsid = "b";
inventory.filesystems.push({
  ...inventory.filesystems[0],
  fsid: "b",
  mountpoint: "/mnt/backup",
  root_ref: { ...inventory.filesystems[0].root_ref, fsid: "b" },
  subvolumes: other,
});

async function takeSnapshot(uuid, choose) {
  const view = setup(inventory);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="' + uuid + '"]'));
  await click(view.doc.querySelector('[data-action="snapshot"]:not([disabled])'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  const checkbox = dialog.querySelector('[name="children"]');
  const list = dialog.querySelector("select[multiple]");
  const offered = list && [...list.options].map((option) => option.value);
  if (choose) choose(checkbox, list);
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  const { ref, ...payload } = view.calls.find((call) => call.action === "review").payload;
  assert.equal(ref.uuid, uuid);
  view.close();
  return { checkbox: Boolean(checkbox), offered, payload: JSON.parse(JSON.stringify(payload)) };
}

const plain = { action: "snapshot", children: false, exclude_uuids: [] };

test("only subvolumes nested in the chosen one are offered, at any depth", async () => {
  const home = await takeSnapshot("h");
  assert.deepEqual(
    [home.checkbox, home.offered],
    [true, ["n", "d", "g"]],
    "not home2, not another filesystem, not read-only, not Director's own",
  );
  assert.deepEqual(home.payload, plain);
  assert.deepEqual((await takeSnapshot("n")).offered, ["d"]);
});

test("the grouped request carries the choice", async () => {
  const chosen = await takeSnapshot("h", (checkbox, list) => {
    checkbox.checked = true;
    list.options[1].selected = true;
  });
  assert.deepEqual(chosen.payload, { ...plain, children: true, exclude_uuids: ["d"] });
});

test("with nothing nested there is nothing to choose and the request is unchanged", async () => {
  for (const uuid of ["d", "w", "p", "m"]) {
    const none = await takeSnapshot(uuid);
    assert.deepEqual([none.checkbox, none.offered], [false, null], uuid);
    assert.deepEqual(none.payload, plain);
  }
});

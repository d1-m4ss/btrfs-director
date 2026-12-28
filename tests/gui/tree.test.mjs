import test from "node:test";
import assert from "node:assert/strict";
import { setup, flush, nav, subvolume, inventoryWith } from "./support.mjs";

const inv = () =>
  inventoryWith([
    subvolume("data", "b"),
    subvolume("data/nested", "d"),
    subvolume("media", "e"),
    subvolume("data-snap", "c", { ro: true, parent_uuid: "b" }),
    subvolume(".btrfs-director/receives/r1/work", "f"),
  ]);
async function open() {
  const view = setup(inv());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  return view;
}
const labels = (doc) =>
  [...doc.querySelectorAll(".btrd-tree-node .btrd-node-label")].map(
    (node) => node.textContent,
  );
async function filter(doc, value) {
  const select = doc.querySelector('[aria-label="Filter subvolumes"]');
  select.value = value;
  select.dispatchEvent(new doc.defaultView.Event("change"));
  await flush();
}
async function press(doc, key) {
  doc.activeElement.dispatchEvent(
    new doc.defaultView.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    }),
  );
  await flush();
}
const focused = (doc) =>
  doc.activeElement.querySelector(".btrd-node-label")?.textContent;

test("the arrow keys walk, collapse and expand the tree", async () => {
  const { doc, close } = await open();
  doc.querySelector(".btrd-tree-node").focus();
  await press(doc, "ArrowDown");
  assert.equal(focused(doc), "data");
  await press(doc, "End");
  assert.equal(focused(doc), "media");
  await press(doc, "Home");
  assert.equal(focused(doc), "/mnt/pool");
  await press(doc, "ArrowDown");
  await press(doc, "ArrowLeft");
  assert.equal(focused(doc), "data");
  assert.equal(labels(doc).includes("nested"), false);
  await press(doc, "ArrowRight");
  assert.equal(focused(doc), "data");
  assert.equal(labels(doc).includes("nested"), true);
  close();
});

test("No direct snapshots lists user subvolumes without a snapshot", async () => {
  const { doc, close } = await open();
  await filter(doc, "no-direct");
  assert.deepEqual(labels(doc), ["data", "nested", "media"]);
  assert.match(
    doc.querySelector(".btrd-browser").textContent,
    /2 matches/,
  );
  close();
});

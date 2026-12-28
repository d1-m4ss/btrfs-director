// S20: a check of the disks must not leave selected what is gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const volumes = () => [
  subvolume("photos", "b"),
  subvolume("snap-1", "c", { ro: true, parent_uuid: "b" }),
  subvolume("snap-2", "d", { ro: true, parent_uuid: "b" }),
];
async function open(t) {
  const state = { inventory: inventoryWith(volumes()) };
  const view = setup(state.inventory, (action) => {
    if (action === "inventory" || action === "refresh") return structuredClone(state.inventory);
  });
  t.after(view.close);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  // Hidden and shown again: the page reads the results without touching what is typed or picked.
  view.check = async (inventory) => {
    state.inventory = inventory;
    for (const value of ["hidden", "visible"]) {
      Object.defineProperty(view.doc, "visibilityState", { configurable: true, get: () => value });
      view.doc.dispatchEvent(new view.dom.window.Event("visibilitychange"));
      await flush(20);
    }
  };
  return view;
}
const heading = (view) => view.doc.querySelector(".btrd-detail-heading").textContent;

test("a selected snapshot that is gone is no longer counted", async (t) => {
  const view = await open(t);
  await tab(view.doc, "snapshots");
  for (const uuid of ["c", "d"]) await click(view.doc.querySelector('tr[data-snapshot-uuid="' + uuid + '"] input[type="checkbox"]'));
  assert.match(view.doc.querySelector(".btrd-snapshot-count").textContent, /2 selected/);
  await view.check(inventoryWith(volumes().filter((o) => o.ref.uuid !== "c")));
  assert.equal(view.doc.querySelector('tr[data-snapshot-uuid="c"]'), null);
  assert.match(view.doc.querySelector(".btrd-snapshot-count").textContent, /1 selected/);
});

test("a subvolume deleted from outside does not stay open with live actions", async (t) => {
  const view = await open(t);
  assert.match(heading(view), /photos/);
  await view.check(inventoryWith(volumes().slice(1)));
  assert.doesNotMatch(heading(view), /photos/);
  assert.match(heading(view), /\/mnt\/pool/);
  assert.match(view.root.textContent, /photos no longer exists/);
});

test("a subvolume deleted from this page leaves without an error", async (t) => {
  const view = await open(t);
  await tab(view.doc, "actions");
  await click([...view.doc.querySelectorAll("button")].find((b) => /^Delete/.test(b.textContent.trim())));
  const layer = () => [...view.doc.querySelectorAll('[role="dialog"]')].at(-1);
  const press = (name) => click([...layer().querySelectorAll("button")].find((b) => b.textContent.trim() === name && !b.hidden));
  if ([...layer().querySelectorAll("button")].some((b) => b.textContent.trim() === "Review" && !b.hidden)) await press("Review");
  await press("Confirm");
  await view.check(inventoryWith(volumes().slice(1)));
  assert.match(heading(view), /\/mnt\/pool/);
  assert.doesNotMatch(view.root.textContent, /photos no longer exists/);
});

test("a filesystem that could not be read keeps the selection", async (t) => {
  const view = await open(t);
  const unread = inventoryWith([]);
  unread.filesystems[0].complete = false;
  unread.complete = unread.mutable = false;
  await view.check(unread);
  assert.match(heading(view), /photos/);
});

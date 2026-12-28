// The tree without quotas: the size the plugin counted, and a small mark with the number of snapshots of each subvolume.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setup, flush, nav, tab, click, fsRef, subvolume, inventoryWith } from "./support.mjs";

const TiB = 1024 ** 4;
const counted = 1766232000;
const snap = (name, uuid, parent) => subvolume(name, uuid, { ro: true, parent_uuid: parent });
function layout() {
  const inv = inventoryWith([
    subvolume("media", "m"),
    subvolume("media/books", "b"),
    subvolume("media/movies", "v"),
    subvolume("media/music", "u"),
    snap(".snapshots/1", "1", "b"),
    snap("own/place/2", "2", "b"),
    snap(".btrfs-director/snapshots/x/3", "3", "b"),
    snap("elsewhere", "4", "v"),
    snap("media/music/.snapshots/1/snapshot", "5", "u"),
  ]);
  inv.filesystems[0].sizes = {
    b: { total: String(Math.round(17.1 * TiB)), partial: false, counted_at: counted, generation: "10" },
    v: { total: "4096", partial: true, counted_at: counted, generation: "10", failed: { at: counted, reason: "The count did not finish in 2 minutes." } },
    u: { failed: { at: counted, reason: "The subvolume could not be read." } },
  };
  return inv;
}
const group = (object, referenced) => ({ id: "0/" + object.ref.subvol_id, referenced, exclusive: referenced, max_referenced: null, max_exclusive: null });
async function open(inv = layout(), handler = null) {
  const view = setup(inv, handler);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  return view;
}
const row = (doc, uuid) => doc.querySelector('.btrd-tree-node[data-ref-uuid="' + uuid + '"]');
const size = (doc, uuid) => row(doc, uuid).querySelector("small");
const mark = (doc, uuid) => row(doc, uuid).querySelector(".btrd-snap-mark");

test("without quotas a row shows the size the plugin counted, and says what it is", async () => {
  const view = await open();
  assert.equal(size(view.doc, "b").textContent, "17.1 TiB");
  assert.match(size(view.doc, "b").title, /^Files in this subvolume and the writable subvolumes inside it: \d+ bytes\. Counted .+2025.+\.$/);
  view.close();
});

test("a lower bound and a later failure are named", async () => {
  const view = await open();
  assert.equal(size(view.doc, "v").textContent, "≥4 KiB");
  assert.match(size(view.doc, "v").title, /Some subvolumes inside it are not counted yet, so the real size is larger\./);
  assert.match(size(view.doc, "v").title, /Not counted again: The count did not finish in 2 minutes\./);
  assert.equal(size(view.doc, "u").textContent, "—");
  assert.equal(size(view.doc, "u").title, "Not counted: The subvolume could not be read.");
  assert.equal(view.doc.querySelector(".btrd-size-note"), null, "snapshots are never part of a size");
  view.close();
});

test("a part that could not be counted is told in the hint of the sum", async () => {
  const inv = layout();
  inv.filesystems[0].sizes.b.nested_failed = true;
  inv.filesystems[0].sizes.v.nested_failed = true;
  const view = await open(inv);
  assert.match(size(view.doc, "b").title, /A subvolume inside it could not be counted again, so its part is old\./);
  assert.match(size(view.doc, "v").title, /A subvolume inside it could not be counted, so the real size is larger\./);
  assert.doesNotMatch(size(view.doc, "v").title, /not counted yet/);
  view.close();
});

test("with the switch off a row without quotas is empty, without a dash or a hint", async () => {
  const inv = layout();
  delete inv.filesystems[0].sizes;
  inv.filesystems[0].sizes_off = true;
  const view = await open(inv);
  for (const uuid of ["m", "b"]) {
    assert.equal(size(view.doc, uuid).textContent, "");
    assert.equal(size(view.doc, uuid).title, "");
  }
  view.close();
});

test("a row of the plugin's own shows no size and no hint", async () => {
  const inv = layout();
  inv.filesystems[0].subvolumes.push(subvolume(".btrfs-director/replaced/books", "k", { ro: true }));
  const view = await open(inv);
  await nav(view.doc, "Jobs");
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent === "Show recovery files"));
  assert.equal(size(view.doc, "k").textContent, "");
  assert.equal(size(view.doc, "k").title, "");
  view.close();
});

test("a subvolume not counted yet shows a dash and why", async () => {
  const view = await open();
  assert.equal(size(view.doc, "m").textContent, "—");
  assert.equal(size(view.doc, "m").title, "Size not counted yet. It is counted in the background while the disk is awake.");
  view.close();
});

test("a qgroup size stands as before", async () => {
  const inv = layout();
  inv.capabilities.quota = { available: true };
  const books = inv.filesystems[0].subvolumes[1];
  const view = await open(inv, (action) =>
    action === "quota_state"
      ? { known: true, ref: fsRef, fsid: "a", state: { enabled: true, consistent: true, rescan_running: false }, groups_included: true, groups: [group(books, "2048")] }
      : undefined,
  );
  await flush();
  assert.equal(size(view.doc, "b").textContent, "2 KiB");
  assert.equal(size(view.doc, "b").title, "Referenced 2048 bytes");
  view.close();
});

test("a subvolume with snapshots carries their number, wherever they lie", async () => {
  const view = await open();
  assert.equal(mark(view.doc, "b").textContent, "3");
  assert.equal(mark(view.doc, "b").title, "3 snapshots");
  assert.equal(mark(view.doc, "b").getAttribute("aria-label"), "3 snapshots");
  assert.equal(mark(view.doc, "b").getAttribute("role"), "img");
  assert.ok(mark(view.doc, "b").querySelector("svg"));
  assert.equal(mark(view.doc, "v").title, "1 snapshot");
  assert.equal(mark(view.doc, "m"), null);
  // Between the name and the size.
  const parts = (node) => [...node.children].map((child) => child.className || child.tagName);
  assert.deepEqual(parts(row(view.doc, "b")), ["btrd-node-name", "SMALL"]);
  const [icon, ...name] = row(view.doc, "b").querySelector(".btrd-node-name").children;
  assert.ok(icon.classList.contains("btrd-object-icon"));
  assert.deepEqual(name.map((child) => child.className), ["btrd-node-label", "btrd-snap-mark"]);
  view.close();
});

test("the number is the one of the Snapshots tab", async () => {
  const inv = layout();
  // Rolled back: the kept version and its snapshot belong to the history of the new one.
  inv.filesystems[0].subvolumes.push(
    subvolume(".btrfs-director/replaced/books", "k", { ro: true, replaced_by: "b" }),
    snap("older", "6", "k"),
  );
  const view = await open(inv);
  await click(row(view.doc, "b"));
  await tab(view.doc, "snapshots");
  const listed = view.doc.querySelectorAll(".btrd-snapshot-table tbody tr").length;
  assert.equal(mark(view.doc, "b").textContent, String(listed));
  assert.equal(listed, 5);
  view.close();
});

test("a snapshot row carries no mark, also with snapshots of its own", async () => {
  const inv = layout();
  inv.filesystems[0].subvolumes.push(subvolume("kept", "r", { ro: true }), snap("of-kept", "7", "r"));
  const view = await open(inv);
  assert.ok(row(view.doc, "r"), "a read-only row without a parent is listed");
  assert.equal(mark(view.doc, "r"), null);
  assert.equal(size(view.doc, "r").title, "Read-only snapshots are not counted by themselves.");
  view.close();
});

test('"Count shared data" leaves the tree as it is', async () => {
  const view = await open(layout(), (action) =>
    action === "space_du" ? { ok: true, total: "3072", exclusive: "0", set_shared: "0", partial: false } : undefined,
  );
  await click(row(view.doc, "m"));
  await click(view.doc.querySelector("[data-space-du]"));
  assert.equal(size(view.doc, "m").textContent, "—");
  view.close();
});

test("Settings has the switch, on by default, and saves it", async () => {
  const saved = [];
  const view = await open(layout(), (action, payload) => {
    if (action === "preferences") return { show_subvolume_sizes: true };
    if (action === "preferences_save") return void saved.push(payload) || {};
    return undefined;
  });
  await nav(view.doc, "Settings");
  await flush();
  const box = view.doc.querySelector('input[name="show_subvolume_sizes"]');
  assert.equal(box.checked, true);
  assert.equal(box.closest("label").textContent, "Show subvolume sizes");
  assert.match(view.doc.getElementById(box.getAttribute("aria-describedby")).textContent, /^Counted in the background from the disk's own records, only while the disk is awake\. When off, nothing is read, and sizes appear only with quotas\.$/);
  box.checked = false;
  box.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await flush();
  assert.equal(JSON.stringify(saved), "[{\"show_subvolume_sizes\":false}]");
  view.close();
});

test("a name keeps a readable width: the size goes under it and deep rows indent less", async () => {
  const css = await readFile("src/frontend/BTRDWorkspace.css", "utf8");
  assert.match(css, /\.btrd-tree-node \{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.btrd-node-name \{[^}]*flex:1 1 calc\(6ch \+ 20px\);min-width:calc\(6ch \+ 20px\)/);
  assert.match(css, /\.btrd-has-mark \.btrd-node-name \{[^}]*flex-basis:calc\(6ch \+ 60px\);min-width:calc\(6ch \+ 60px\)/);
  assert.match(css, /\.btrd-node-name \.btrd-node-label \{[^}]*flex:0 1 auto/);
  assert.match(css, /\.btrd-snap-mark \{[^}]*flex:0 0 auto/);
  const path = "d1/d2/d3/d4/d5/d6/d7/d8/d9".split("/");
  const inv = inventoryWith(path.map((_, i) => subvolume(path.slice(0, i + 1).join("/"), "n" + (i + 1), i ? { parent_uuid: null } : {})));
  const view = await open(inv);
  const indent = (uuid) => row(view.doc, uuid).parentElement.style.paddingLeft;
  assert.equal(indent("n3"), "54px");
  assert.equal(indent("n9"), "min(144px, max(54px, 40%))");
  view.close();
});

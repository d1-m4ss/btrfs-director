import test from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  click,
  flush,
  tab,
  nav,
  subvolume,
  inventoryWith,
} from "./support.mjs";

const inv = () => inventoryWith([subvolume("data", "b")]);
const folders = (action, payload) => {
  if (action === "directories")
    return {
      directories: payload.ref.kind ? ["appdata"] : ["media", "Documents"],
      complete: true,
    };
};
const row = (doc, name) =>
  [...doc.querySelectorAll(".btrd-tree-node")].find(
    (node) => node.querySelector(".btrd-node-label").textContent === name,
  );
const action = (doc, label) =>
  [...doc.querySelectorAll(".btrd-action-label-button")].find(
    (node) => node.textContent.trim() === label,
  );
async function open(handler = folders) {
  const view = setup(inv(), handler);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  return view;
}
async function select(doc, name) {
  await click(row(doc, name));
  await tab(doc, "actions");
}

test("folders are listed in the tree only after they are asked for", async () => {
  const { doc, calls, close } = await open();
  assert.equal(calls.filter((c) => c.action === "directories").length, 0);
  await select(doc, "data");
  await click(action(doc, "Show folders in tree"));
  const node = row(doc, "media");
  assert.ok(node, "folder row");
  assert.equal(node.querySelector("small").textContent, "Directory");
  assert.equal(node.dataset.icon, "folder");
  assert.ok(row(doc, "Documents"));
  await click(action(doc, "Hide folders in tree"));
  assert.equal(row(doc, "media"), undefined);
  assert.ok(action(doc, "Show folders in tree"));
  close();
});

test("the filesystem root lists folders, and nothing is kept for the next visit", async () => {
  const { doc, dom, calls, close } = await open();
  await tab(doc, "actions");
  await click(action(doc, "Show folders in tree"));
  assert.ok(row(doc, "appdata"));
  // A stored list would make a later visit read directories, waking disks, on page open.
  assert.equal(dom.window.localStorage.getItem("btrd.folders"), null);
  await click(row(doc, "data"));
  await flush();
  assert.equal(calls.filter((c) => c.action === "directories").length, 1);
  close();
});

test("a folder opens its own tabs with its actions", async () => {
  const { doc, calls, close } = await open();
  await select(doc, "data");
  assert.equal(action(doc, "Convert directory"), undefined);
  await click(action(doc, "Show folders in tree"));
  await click(row(doc, "media"));
  assert.equal(row(doc, "media").getAttribute("aria-pressed"), "true");
  assert.equal(row(doc, "data").getAttribute("aria-pressed"), "false");
  assert.equal(doc.querySelector(".btrd-detail-heading h2").textContent, "media");
  assert.match(
    doc.querySelector(".btrd-detail-heading").textContent,
    /Directory · \/mnt\/pool\/data\/media/,
  );
  assert.deepEqual(
    [...doc.querySelectorAll(".btrd-tabs [data-tab]")].map(
      (node) => node.dataset.tab,
    ),
    ["overview", "actions"],
  );
  await tab(doc, "actions");
  for (const label of [
    "Convert to subvolume",
    "Move / Rename",
    "Delete directory",
  ])
    assert.equal(action(doc, label).disabled, false, label);
  assert.equal(calls.filter((c) => c.action === "review").length, 0);
  await click(row(doc, "data"));
  assert.equal(doc.querySelector(".btrd-detail-heading h2").textContent, "data");
  close();
});

test("search finds a listed folder", async () => {
  const { doc, close } = await open();
  await select(doc, "data");
  await click(action(doc, "Show folders in tree"));
  const search = doc.querySelector('[aria-label="Search subvolumes"]');
  search.value = "medi";
  search.dispatchEvent(new doc.defaultView.Event("input"));
  await flush();
  assert.ok(row(doc, "media"), "matching folder");
  assert.equal(row(doc, "Documents"), undefined);
  close();
});

test("a failed folder listing is reported in the tree", async () => {
  const { doc, close } = await open((name) =>
    name === "directories"
      ? Promise.reject(new Error("Native listing is incomplete"))
      : undefined,
  );
  await select(doc, "data");
  await click(action(doc, "Show folders in tree"));
  assert.match(
    doc.querySelector(".btrd-browser").textContent,
    /Folders could not be read\./,
  );
  close();
});

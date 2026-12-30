// Modal dialogs keep the keyboard focus, and stop() takes its window listeners with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { click, flush, inventory, nav, setup, tab } from "./support.mjs";

async function snapshots() {
  const view = setup(inventory);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  return view;
}
const row = (doc, label) => [...doc.querySelectorAll('tr[data-snapshot-uuid="c"] button')].find((node) => node.textContent.trim() === label);
const press = (view, shiftKey = false) => {
  const event = new view.dom.window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
  view.doc.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
};

async function openDelete(view) {
  const check = view.doc.querySelector('tr[data-snapshot-uuid="c"] input[type=checkbox]');
  check.checked = true;
  check.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent === "Delete selected snapshots"));
}

for (const [name, open] of [["action dialog", openDelete], ["File Manager", (view) => click(row(view.doc, "File Manager / Diff"))]])
  test("the " + name + " takes the focus and Tab stays inside it", async (t) => {
    const view = await snapshots();
    t.after(() => view.close());
    await open(view);
    await flush(20);
    const dialog = view.doc.querySelector('[role="dialog"]');
    assert.ok(dialog.contains(view.doc.activeElement), "focus moved into the dialog");
    // Shift+Tab from the title and Tab from outside both stay in the dialog.
    assert.equal(press(view, true), true);
    const last = view.doc.activeElement;
    assert.ok(dialog.contains(last));
    assert.equal(press(view), true);
    const first = view.doc.activeElement;
    assert.ok(dialog.contains(first) && first !== last);
    assert.equal(press(view, true), true);
    assert.equal(view.doc.activeElement, last);
    view.doc.activeElement.blur();
    assert.equal(press(view), true);
    assert.equal(view.doc.activeElement, first);
  });

test("stop() removes every window and media listener it added", async () => {
  const dom = new JSDOM('<main id="btrfs-director"></main>', { url: "https://fixture.invalid", runScripts: "outside-only" });
  const win = dom.window;
  win.eval(await readFile("src/frontend/BTRDWorkspace.js", "utf8"));
  const live = new Set();
  const watched = (type) => ["keydown", "load", "resize"].includes(type);
  const add = win.addEventListener, remove = win.removeEventListener;
  win.addEventListener = function (type, fn, options) { if (watched(type)) live.add(type); return add.call(this, type, fn, options); };
  win.removeEventListener = function (type, fn, options) { live.delete(type); return remove.call(this, type, fn, options); };
  win.matchMedia = () => ({ matches: false, addEventListener: (type) => live.add("media " + type), removeEventListener: (type) => live.delete("media " + type) });
  const app = win.btrdCreateWorkspace({ root: win.document.querySelector("#btrfs-director"), api: async () => inventory, theme: "black" });
  assert.deepEqual([...live].sort(), ["keydown", "load", "media change", "resize"]);
  app.stop();
  assert.deepEqual([...live], []);
  win.close();
});

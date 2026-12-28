// S20 parity with ZFS Director: the "Running now" strip, and what is kept over a reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const volumes = () => [subvolume("data", "b"), subvolume("photos", "c")];
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
const strip = (view) => view.doc.querySelector(".btrd-operation-bar:not([hidden])");

test("what runs now is named on every section and leads to Jobs", async (t) => {
  let operation = { job: "j1", label: "the scrub of /mnt/pool", minutes: 3, blocks: true };
  const view = setup(inventoryWith(volumes()), (action) =>
    action === "jobs" ? { active: operation ? [{ id: "j1", type: "scrub-start", state: "running", stages: [] }] : [], running: operation ? 1 : 0, operation, jobs: [], total: 0, offset: 0, limit: 10 } : undefined,
  );
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  assert.equal(strip(view), null, "one sighting does not flash the strip");
  await flush(2700);
  assert.match(strip(view).textContent, /Running now:Scrub of \/mnt\/pool · 3 minOther changes wait until it finishes\./);
  await nav(view.doc, "Settings");
  assert.ok(strip(view));
  await click(button(strip(view), "Open in Jobs"));
  assert.equal(view.doc.querySelector('[data-section="Jobs"]').getAttribute("aria-current"), "page");
  operation = null;
  await flush(2700);
  assert.equal(strip(view), null);
});

test("the selected object and the Jobs page size are kept over a reload", async (t) => {
  const view = setup(inventoryWith(volumes()), (action) =>
    action === "jobs" ? { active: [], jobs: [], total: 0, offset: 0, limit: 10 } : undefined,
  );
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="c"]'));
  await nav(view.doc, "Jobs");
  const size = () => [...view.doc.querySelectorAll("select")].find((node) => node.querySelector('option[value="25"]'));
  size().value = "25";
  size().dispatchEvent(new view.dom.window.Event("change"));
  await flush();
  view.app.stop();

  // The same browser storage, a new page.
  const root = view.doc.createElement("main");
  view.doc.body.replaceChildren(root);
  const calls = [];
  const app = view.dom.window.btrdCreateWorkspace({
    root,
    theme: "black",
    api: async (action, payload) => {
      calls.push({ action, payload });
      if (action === "inventory" || action === "refresh") return inventoryWith(volumes());
      if (action === "jobs") return { active: [], jobs: [], total: 0, offset: 0, limit: 25 };
      return action === "definitions" ? [] : {};
    },
  });
  t.after(() => app.stop());
  await app.refresh();
  await nav(view.doc, "Subvolumes");
  assert.match(view.doc.querySelector(".btrd-detail-heading").textContent, /photos/);
  await nav(view.doc, "Jobs");
  assert.equal(size().value, "25");
  assert.equal(calls.filter((call) => call.action === "jobs" && call.payload.limit > 1).at(-1).payload.limit, 25);
});

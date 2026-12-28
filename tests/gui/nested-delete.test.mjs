// R-23: a subvolume that holds others is deleted only with an explicit recursive choice, and every one is named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const sent = (value) => JSON.parse(JSON.stringify(value));
const volumes = () => [subvolume("data", "b"), subvolume("data/app", "d"), subvolume("data/app/snap", "c", { ro: true, parent_uuid: "d" })];
const nested = [
  { path: "/mnt/pool/data/app", uuid: "d", ro: false },
  { path: "/mnt/pool/data/app/snap", uuid: "c", ro: true },
];
const refusal = () =>
  Object.assign(new Error("This subvolume holds 2 other subvolumes, so it cannot be deleted alone: data/app, data/app/snap. Nothing was deleted."), { code: "NESTED_SUBVOLUMES", nested });

async function open() {
  const view = setup(inventoryWith(volumes()), (action, payload) => {
    if (action === "review") {
      if (payload.recursive !== true) return Promise.reject(refusal());
      return { action: "delete", token: "t", scope: {}, summary: { ok: true, path: "/mnt/pool/data", nested } };
    }
    if (action === "execute") return { job: { id: "j1", type: "delete", state: "queued" } };
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('.btrd-detail-body [data-action="delete"]'));
  return view;
}
const dialog = (view) => view.doc.querySelector(".btrd-action-dialog");
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
const rows = (view) => [...dialog(view).querySelectorAll(".btrd-nested-list li")].map((li) => li.textContent);
const requests = (view, action) => view.calls.filter((c) => c.action === action).map((c) => sent(c.payload));

test("the refusal lists what is inside, and nothing can be confirmed", async () => {
  const view = await open();
  const box = dialog(view).querySelector('[name="recursive"]');
  assert.equal(box.checked, false);
  assert.equal(box.closest("label").textContent, "Recursive: also delete the subvolumes and snapshots inside it");
  await click(button(dialog(view), "Review"));
  assert.match(dialog(view).textContent, /Inside it \(2\)/);
  assert.deepEqual(rows(view), ["/mnt/pool/data/app", "/mnt/pool/data/app/snap read-only"]);
  assert.match(dialog(view).querySelector(".btrd-dialog-error").textContent, /Nothing was deleted\./);
  assert.equal(button(dialog(view), "Confirm"), undefined);
  assert.equal("recursive" in requests(view, "review")[0], false);
  view.close();
});

test("with Recursive the review names everything and execute sends the same choice", async () => {
  const view = await open();
  await click(button(dialog(view), "Review"));
  dialog(view).querySelector('[name="recursive"]').checked = true;
  await click(button(dialog(view), "Review"));
  assert.match(dialog(view).textContent, /Also deleted \(2\)/);
  assert.deepEqual(rows(view), ["/mnt/pool/data/app", "/mnt/pool/data/app/snap read-only"]);
  assert.match(dialog(view).textContent, /Deleting can't be undone\./);
  // One list only: the one of the refusal is gone.
  assert.equal(dialog(view).querySelectorAll(".btrd-nested-list").length, 1);
  await click(button(dialog(view), "Confirm"));
  assert.equal(requests(view, "review")[1].recursive, true);
  assert.equal(requests(view, "execute")[0].payload.recursive, true);
  view.close();
});

test("the codes of a nested or read-only parent delete have words", async () => {
  const view = await open();
  const words = view.dom.window.btrdDescribeCode;
  assert.match(words("PARENT_READONLY"), /read-only subvolume/);
  assert.match(words("NESTED_SUBVOLUMES"), /holds other subvolumes/);
  view.close();
});

// The stored list may not know yet what was put inside before the subvolume became read only.
test("a refusal for a read-only subvolume with nothing listed inside brings the Recursive choice", async () => {
  const view = setup(inventoryWith([subvolume("data", "b", { ro: true })]), (action) => {
    if (action === "review") return Promise.reject(refusal());
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('.btrd-detail-body [data-action="delete"]'));
  assert.equal(dialog(view).querySelector('[name="recursive"]'), null);
  await click(button(dialog(view), "Review"));
  const box = dialog(view).querySelector('[name="recursive"]');
  assert.ok(box, "Recursive");
  assert.equal(box.checked, false);
  box.checked = true;
  await click(button(dialog(view), "Review"));
  assert.equal(requests(view, "review").at(-1).recursive, true);
  assert.equal(dialog(view).querySelectorAll('[name="recursive"]').length, 1);
  view.close();
});

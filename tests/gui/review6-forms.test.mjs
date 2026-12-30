// S20: refused restore is shown in the form, "Read only" is a list, "Check again" gives one Confirm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, deferred, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const token = (path) => Buffer.from(path).toString("base64url");
const volumes = () => [subvolume("photos", "b"), subvolume("photos-snap", "c", { ro: true, parent_uuid: "b" })];
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
// Nothing on the way up may hide the element.
function shown(node) {
  for (let at = node; at; at = at.parentElement) if (at.hidden) return false;
  return Boolean(node);
}

async function openSubvolume(t, handler) {
  const view = setup(inventoryWith(volumes()), handler);
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  return view;
}

async function openRestore(t, refuse) {
  const view = await openSubvolume(t, (action) => {
    if (action === "files")
      return { entries: [{ name: "a.conf", type: "file", path_token: token("app/a.conf"), size: 1, mtime: 1766232000, mode: 33188, uid: 0, gid: 0 }], total: 1, offset: 0, limit: 100, display_path: "/app", parent_token: "" };
    if (action === "jobs") return { active: [], jobs: [], total: 0, offset: 0, limit: 100 };
    if (action === refuse) return Promise.reject(new Error("IDENTITY_CHANGED"));
    if (action === "review") return { token: "t", summary: { files: 1, bytes: 1, selection: [token("app/a.conf")], conflicts: [], links: [] } };
  });
  await tab(view.doc, "snapshots");
  await click([...view.doc.querySelectorAll('tr[data-snapshot-uuid="c"] button')].find((n) => n.textContent === "File Manager / Diff"));
  await flush();
  view.manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  await click(view.manager.querySelector('input[aria-label="Select a.conf"]'));
  await click(button(view.manager, "Restore files"));
  await click(button(view.manager, "Review restore"));
  return view;
}
const refusal = (view) => [...view.manager.querySelectorAll('[role="alert"]')].find((node) => shown(node) && node.textContent);

test("a refused Review restore is shown inside the restore form", async (t) => {
  const view = await openRestore(t, "review");
  const error = refusal(view);
  assert.ok(error, "visible error");
  assert.doesNotMatch(error.textContent, /IDENTITY_CHANGED/);
  assert.match(error.textContent, /Review it again\./);
  assert.doesNotMatch(error.textContent, /Review again before retrying/);
  const name = view.manager.querySelector('select[aria-label="Destination"]');
  name.dispatchEvent(new view.dom.window.Event("change"));
  assert.equal(refusal(view), undefined, "a change in the form clears it");
});

test("a refused Start restore is shown inside the restore form", async (t) => {
  const view = await openRestore(t, "execute");
  const agree = view.manager.querySelector('.btrd-restore-review input[type="checkbox"]');
  await click(agree);
  await click(button(view.manager, "Start restore"));
  const error = refusal(view);
  assert.ok(error, "visible error");
  assert.doesNotMatch(error.textContent, /IDENTITY_CHANGED/);
});

for (const ro of [false, true])
  test("Read only is a list of two values starting at the present one (ro=" + ro + ")", async (t) => {
    const view = setup(inventoryWith([subvolume("photos", "b", { ro })]));
    t.after(view.close);
    await view.app.refresh();
    await nav(view.doc, "Subvolumes");
    await click(view.doc.querySelector('[data-ref-uuid="b"]'));
    await tab(view.doc, "properties");
    await click([...view.doc.querySelectorAll("button")].find((node) => /^Change property/.test(node.textContent.trim())));
    const dialog = view.doc.querySelector('[role="dialog"]');
    const property = dialog.querySelector('[name="property"]');
    property.value = "ro";
    property.dispatchEvent(new view.dom.window.Event("change"));
    const value = [...dialog.querySelectorAll('select, input')].filter((n) => n.name !== "property" && shown(n));
    assert.equal(value.length, 1);
    assert.equal(value[0].tagName, "SELECT");
    assert.equal([...value[0].options].map((o) => o.value).join(), "true,false");
    assert.equal(value[0].value, String(ro));
    value[0].value = "false";
    await click(button(dialog, "Review"));
    const sent = view.calls.find((c) => c.action === "review").payload;
    assert.equal(sent.value, false);
    assert.equal("ro_value" in sent, false);
    });

test("a double click on Check again leaves one Confirm", async (t) => {
  let reviews = 0;
  const later = deferred();
  const view = await openSubvolume(t, (action) => {
    if (action !== "review") return;
    reviews++;
    if (reviews === 1) return { token: null, summary: { ok: false, blockers: [] } };
    return later.promise;
  });
  await click([...view.doc.querySelectorAll("button")].find((n) => n.textContent === "Subvolume actions"));
  await click(view.doc.querySelector('[data-action="delete"]'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  await click(button(dialog, "Review"));
  const again = button(dialog, "Check again");
  again.click();
  again.click();
  later.resolve({ token: "t", summary: {} });
  await flush();
  assert.equal(reviews, 2);
  assert.equal([...dialog.querySelectorAll("button")].filter((n) => n.textContent === "Confirm").length, 1);
});

test("a filter that could not be applied says so on Subvolumes", async (t) => {
  const inv = inventoryWith(volumes());
  inv.filter_error = "The subvolume filter in Settings could not be applied (Backtrack limit exhausted), so nothing is hidden.";
  const view = setup(inv);
  t.after(view.close);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  const note = view.doc.querySelector("[data-filter-error]");
  assert.ok(shown(note));
  assert.match(note.textContent, /nothing is hidden/);
});

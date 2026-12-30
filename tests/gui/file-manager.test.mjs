// The File Manager's selection review and job controls, as in ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, nav, setup, tab } from "./support.mjs";

const token = (path) => Buffer.from(path).toString("base64url");
const entry = (name, type) => ({
  name,
  type,
  path_token: token("photos/" + name),
  size: 1,
  mtime: 1766232000,
  mode: 33188,
  uid: 0,
  gid: 0,
});
const entries = [entry("a.jpg", "file"), entry("b.jpg", "file"), entry("raw", "directory")];

async function open(state = "completed") {
  const view = setup(inventory, (action) => {
    if (action === "files")
      return { entries, total: 3, offset: 0, limit: 100, display_path: "/photos", parent_token: "" };
    if (action === "review") return { token: "t", summary: { files: 1 } };
    if (action === "execute")
      return { job: { id: "j1", type: "archive", state, error: state === "failed" ? "NO_SPACE" : null, stages: [] } };
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  await click(button(view.doc, "File Manager / Diff", 'tr[data-snapshot-uuid="c"] '));
  view.manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  assert.ok(view.manager);
  return view;
}
const button = (scope, label, within = "") =>
  [...scope.querySelectorAll(within + "button")].find((node) => node.textContent === label);
const counter = (view) => view.manager.querySelector('[aria-label="Review selected files"]');
const review = (view) => view.manager.querySelector('[aria-label="Selected paths"]');
const list = (view) => view.manager.querySelector(".btrd-explorer-list");

test("the selection is reviewed, trimmed and left with Back to files", async () => {
  const view = await open();
  assert.equal(counter(view).textContent, "Selected: 0");
  assert.equal(counter(view).disabled, true);
  assert.ok(counter(view).querySelector('svg[data-icon="details"]'));
  await click(button(view.manager, "Select page"));
  assert.equal(counter(view).textContent, "Selected: 3 items");
  assert.equal(
    view.manager.querySelector(".btrd-explorer-selection-context").textContent,
    "Across all folders and pages · 2 files · 1 folder",
  );
  await click(counter(view));
  assert.equal(review(view).hidden, false);
  assert.equal(list(view).hidden, true);
  assert.match(review(view).textContent, /Selected across all folders and pages/);
  assert.deepEqual(
    [...review(view).querySelectorAll("li > span")].map((node) => node.textContent),
    ["photos/a.jpg", "photos/b.jpg", "photos/raw"],
  );
  const remove = review(view).querySelector('[aria-label="Remove selected photos/raw"]');
  assert.equal(remove.textContent, "Remove");
  await click(remove);
  assert.equal(counter(view).textContent, "Selected: 2 files");
  assert.equal(review(view).querySelectorAll("li").length, 2);
  await click(button(review(view), "Back to files"));
  assert.equal(review(view).hidden, true);
  assert.equal(list(view).hidden, false);
  assert.equal(view.doc.activeElement, counter(view));
  await click(counter(view));
  await click(button(review(view), "Remove"));
  await click(button(review(view), "Remove"));
  assert.match(review(view).textContent, /Nothing selected\./);
  view.close();
});

test("a job card opens the job in Jobs", async () => {
  const view = await open();
  await click(view.manager.querySelector('input[aria-label="Select a.jpg"]'));
  await click(button(view.manager, "Prepare ZIP"));
  await click(view.doc.querySelector(".btrd-action-dialog [data-review-submit]"));
  await click(view.doc.querySelector(".btrd-action-dialog [data-confirm]"));
  await flush();
  assert.equal(view.manager.querySelector('[aria-label="Operation errors"]').hidden, true);
  await click(button(view.manager, "View job"));
  assert.equal(view.doc.querySelector('[aria-label="Snapshot File Manager"]'), null);
  assert.equal(view.doc.querySelector('[data-section="Jobs"]').getAttribute("aria-current"), "page");
  view.close();
});

test("Operation errors is a button that opens the details once", async () => {
  const view = await open("failed");
  await click(view.manager.querySelector('input[aria-label="Select a.jpg"]'));
  await click(button(view.manager, "Prepare ZIP"));
  await click(view.doc.querySelector(".btrd-action-dialog [data-review-submit]"));
  await click(view.doc.querySelector(".btrd-action-dialog [data-confirm]"));
  await flush();
  const errors = view.manager.querySelector('[aria-label="Operation errors"]');
  assert.equal(errors.tagName, "BUTTON");
  assert.equal(errors.hidden, false);
  assert.equal(errors.textContent, "1 operation needs attention");
  await click(errors);
  assert.equal(view.manager.querySelector("details.btrd-explorer-jobs-details").open, true);
  assert.equal(errors.hidden, true);
  assert.match(view.manager.querySelector(".btrd-explorer-job").textContent, /There is not enough free space\./);
  view.close();
});

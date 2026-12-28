import test from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const rows = () => [
  subvolume("data", "b"),
  subvolume("temp", "t", { hidden_by_filter: true }),
  subvolume("snaps/temp-1", "c", { ro: true, parent_uuid: "t", hidden_by_filter: true }),
];
const node = (doc, uuid) => doc.querySelector('.btrd-browser [data-ref-uuid="' + uuid + '"]');
const button = (doc, label) => [...doc.querySelectorAll("button")].find((b) => b.textContent === label);
const type = async (page, control, value) => {
  control.value = value;
  control.dispatchEvent(new page.dom.window.Event("input"));
  await flush();
};

test("hidden subvolumes leave the list and search, with a note that shows them again", async () => {
  const page = setup(inventoryWith(rows()));
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  const note = () => page.doc.querySelector("[data-filtered-objects]");
  assert.ok(node(page.doc, "b"));
  assert.equal(node(page.doc, "t"), null);
  assert.match(note().textContent, /The name filter in Settings hides 2 objects\./);
  await type(page, page.doc.querySelector('[aria-label="Search subvolumes"]'), "temp");
  assert.equal(node(page.doc, "t"), null);
  assert.equal(node(page.doc, "c"), null);
  await click(button(page.doc, "Show them"));
  assert.ok(node(page.doc, "t"));
  assert.ok(node(page.doc, "c"));
  assert.match(note().textContent, /Showing 2 objects that the name filter in Settings hides\./);
  await click(button(page.doc, "Hide them"));
  assert.equal(node(page.doc, "t"), null);
  page.close();
});

test("without hidden subvolumes there is no note", async () => {
  const page = setup(inventoryWith([subvolume("data", "b")]));
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  assert.equal(page.doc.querySelector("[data-filtered-objects]"), null);
  page.close();
});

test("Settings saves the filter and reads the stored inventory again; a refusal stays by the field", async () => {
  let refuse = false;
  const page = setup(inventoryWith([subvolume("data", "b")]), (action) => {
    if (action === "preferences") return { menu_location: "Main:2", subvolume_exclusion: "^pool/temp$" };
    if (action === "preferences_save" && refuse)
      return Promise.reject(new Error("Invalid PCRE pattern. Example: ^cache/temp(?:/|$)"));
  });
  await page.app.refresh();
  await nav(page.doc, "Settings");
  await flush();
  const field = page.doc.querySelector('[name="subvolume_exclusion"]');
  assert.equal(field.value, "^pool/temp$");
  assert.match(field.closest("label").textContent, /Hide subvolumes whose name matches \(regular expression\)/);
  assert.equal(field.closest("details.btrd-settings-advanced").open, false);
  const reads = () => page.calls.filter((call) => call.action === "inventory").length;
  const before = reads();
  field.value = "^pool/data$";
  await click(button(page.doc, "Save subvolume filter"));
  await flush();
  assert.equal(page.calls.find((call) => call.action === "preferences_save").payload.subvolume_exclusion, "^pool/data$");
  assert.equal(reads(), before + 1);
  refuse = true;
  field.value = "(";
  await click(button(page.doc, "Save subvolume filter"));
  assert.match(page.doc.querySelector("#btrd-exclusion-error").textContent, /Invalid PCRE pattern/);
  assert.equal(field.value, "(");
  page.close();
});

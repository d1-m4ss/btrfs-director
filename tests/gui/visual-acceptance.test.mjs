// S17: what the visual acceptance found and fixed (plan S17).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "./gallery.mjs";
import { click, flush, inventory, nav, setup, tab } from "./support.mjs";

const chrome = existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const layout = /sideways|cut without|squeezed|script error|not reached/;
// Renders the named screens at both desktop sizes and returns the layout problems.
async function problems(...only) {
  const out = mkdtempSync(join(tmpdir(), "btrd-visual-"));
  try {
    const report = await render({ out, themes: ["black"], sizes: ["1440x900", "1280x800"], only });
    return report.flatMap((row) => row.problems.filter((text) => layout.test(text)).map((text) => row.name + " " + row.size + ": " + text));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test("the device actions stay in view on a desktop", { skip: !chrome }, async () => {
  assert.deepEqual(await problems("devices-profiles", "devices-problem", "devices-replace-running"), []);
});

test("the paths of a bulk deletion wrap inside the dialog", { skip: !chrome }, async () => {
  assert.deepEqual(await problems("snapshots-delete-selected", "subvolume-delete"), []);
});

const unread = () => {
  const inv = structuredClone(inventory);
  Object.assign(inv.filesystems[0], { checked: false, subvolumes: [] });
  return inv;
};
test("a disk that was not checked is not shown as zero or unknown", async (t) => {
  const view = setup(unread());
  t.after(() => view.close());
  await view.app.refresh();
  await flush();
  const metric = [...view.doc.querySelectorAll(".btrd-dashboard-metric")].find((node) => /^Subvolumes/.test(node.textContent));
  assert.equal(metric.querySelector("strong").textContent, "Not checked yet");
  assert.equal(metric.querySelector("small").textContent, "/mnt/pool not checked yet");
  assert.match(view.doc.querySelector(".btrd-pool-health").textContent, /Not checked/);
  await nav(view.doc, "Subvolumes");
  assert.match(view.doc.querySelector("[data-fs-chip]").textContent, /Not checked/);
});

test("an empty inventory does not ask to change a filter", async (t) => {
  const view = setup({ ...structuredClone(inventory), filesystems: [] });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  assert.doesNotMatch(view.root.textContent, /No matching subvolumes/);
  assert.match(view.root.textContent, /No filesystems in current inventory/);
});

for (const [screen, words] of [
  ["Snapshot Policies", "Snapshot policies"],
  ["Replication", "Replication jobs"],
])
  test(words + " that could not be read are unknown, not zero", async (t) => {
    const view = setup(inventory, (action) => {
      if (action === "definitions") throw new Error("NATIVE_FAILED");
    });
    t.after(() => view.close());
    await view.app.refresh();
    await nav(view.doc, screen);
    await flush();
    const values = [...view.doc.querySelectorAll(".btrd-protection-card strong")].map((node) => node.textContent);
    assert.deepEqual(values, ["Unknown", "Unknown", "Unknown"]);
    const list = view.doc.querySelector(".btrd-protection-list").textContent;
    assert.match(list, new RegExp(words + " could not be read"));
    assert.doesNotMatch(list, /0 displayed/);
  });

test("the SSH form names its fields in words", async (t) => {
  const view = setup();
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent.trim() === "SSH credentials"));
  const labels = [...view.doc.querySelectorAll('[role="dialog"] .btrd-field > span')].map((node) => node.textContent);
  assert.deepEqual(labels, ["Name", "Remote host", "SSH user", "Port", "Known hosts line of the receiver", "Private key"]);
});

test("the property form says which values it takes", async (t) => {
  const view = setup();
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "properties");
  await click([...view.doc.querySelectorAll("button")].find((node) => /^Change property/.test(node.textContent.trim())));
  const value = view.doc.querySelector('[role="dialog"] [name="value"]');
  assert.equal(value.placeholder, "zstd, lzo, zlib or none");
  const property = view.doc.querySelector('[role="dialog"] [name="property"]');
  property.value = "ro";
  property.dispatchEvent(new view.dom.window.Event("change"));
  assert.equal(value.closest("label").hidden, true);
  const list = view.doc.querySelector('[role="dialog"] [name="ro_value"]');
  assert.deepEqual([...list.options].map((option) => option.value).join(), "true,false");
});

test("a disabled scrub button says why, and a scrub says what it reads", async (t) => {
  const inv = structuredClone(inventory);
  Object.assign(inv.capabilities, {
    "scrub-start": { available: true },
    "scrub-resume": { available: true },
    "scrub-cancel": { available: true },
  });
  // A scrub that Unraid or a console started.
  inv.filesystems[0].diagnostics = { health: "healthy", warnings: [], scrub: { known: true, kernel_active: true, owned: false } };
  const view = setup(inv);
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent.trim() === "Filesystem & scrub"));
  await flush();
  const reasons = [...view.doc.querySelectorAll(".btrd-card > .btrd-muted")].filter((node) => node.textContent === "Scrub cancel: Cannot control a scrub started outside BTRFS Director");
  assert.equal(reasons.length, 1);
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent.trim() === "Scrub start"));
  assert.match(view.doc.querySelector('[role="dialog"]').textContent, /verifies the whole filesystem/);
});

test("the end states of a transfer or a stopped job have their own words", () => {
  const view = setup();
  for (const code of ["PARTIAL_DELIVERY", "SOURCE_FAILED", "TARGET_FAILED", "WORKER_EXITED_UNVERIFIED", "CANCEL_UNVERIFIED", "CANCEL_FAILED"])
    assert.doesNotMatch(view.dom.window.btrdDescribeCode(code), /Reload the page/, code);
  view.close();
});

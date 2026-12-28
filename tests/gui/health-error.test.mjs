// Health "Error" as in ZFS Director: missing device or uncorrectable scrub errors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, nav, setup } from "./support.mjs";

const openFilesystem = (doc) => click([...doc.querySelectorAll(".btrd-summary-item button")].find((node) => node.textContent === "Open filesystem"));

const fs = inventory.filesystems[0];
const diagnostics = (health, warnings) => ({ schema: 1, fsid: fs.fsid, complete: true, readonly: false, health, warnings, devices: [], spaces: [], profiles: [] });

// The stored check and the overview row can differ: the scrub result is added by the overview only.
async function open(t, stored, row, alerts = []) {
  const inv = structuredClone(inventory);
  inv.filesystems[0].diagnostics = stored;
  const view = setup(inv, (action) =>
    action === "overview"
      ? { schema: 1, timestamp: 1766000100, complete: true, filesystems: [{ fsid: fs.fsid, mountpoint: fs.mountpoint, ...row }], issues: alerts, alerts, protection: [] }
      : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await flush(40);
  return view;
}
const summary = (doc) => [...doc.querySelectorAll(".btrd-summary-item")].map((li) => [li.dataset.severity, li.querySelector(".btrd-health-icon").textContent, li.textContent]);
const badge = (node) => [node.dataset.severity, node.textContent];

test("a missing device is shown red, with the word Error", async (t) => {
  const missing = diagnostics("error", ["Missing device"]);
  const { doc } = await open(t, missing, { health: "error", diagnostics: missing });
  assert.deepEqual(badge(doc.querySelector(".btrd-dashboard-pool .btrd-overview-health")), ["error", "✕Error"]);
  const line = summary(doc).find(([, , text]) => text.includes("Missing device"));
  assert.deepEqual(line.slice(0, 2), ["error", "✕"]);
  await openFilesystem(doc);
  await flush(40);
  assert.deepEqual(badge(doc.querySelector(".btrd-maint-head .btrd-overview-health")), ["error", "✕Error"]);
});

test("uncorrectable scrub errors are Error everywhere, also over a healthy stored check", async (t) => {
  const alert = { key: fs.fsid + ":scrub-uncorrectable", code: "SCRUB_UNCORRECTABLE", severity: "error", message: fs.mountpoint + ": uncorrectable errors" };
  const { doc } = await open(t, diagnostics("healthy", []), { health: "error", diagnostics: diagnostics("error", []) }, [alert]);
  assert.deepEqual(badge(doc.querySelector(".btrd-dashboard-pool .btrd-overview-health")), ["error", "✕Error"]);
  for (const [severity, , text] of summary(doc).filter(([, , text]) => text.includes(fs.mountpoint))) assert.equal(severity, "error", text);
  assert.ok(summary(doc).some(([, , text]) => text.startsWith("✕Filesystem " + fs.mountpoint + ": Error")));
  for (const screen of ["Maintenance", "Devices & Health"]) {
    if (screen === "Maintenance") await openFilesystem(doc);
    else await nav(doc, screen);
    await flush(40);
    const marks = [...doc.querySelectorAll(".btrd-overview-health, .btrd-pool-health")].map((node) => node.textContent);
    assert.ok(marks.length, screen);
    for (const mark of marks) assert.match(mark, /Error$/, screen);
  }
});

test("old counters stay Warning", async (t) => {
  const counters = diagnostics("warning", ["Nonzero device error counters"]);
  const { doc } = await open(t, counters, { health: "warning", diagnostics: counters });
  assert.deepEqual(badge(doc.querySelector(".btrd-dashboard-pool .btrd-overview-health")), ["warning", "⚠Warning"]);
});

test("critical space is listed once", async (t) => {
  const reason = "Data space is at least 90% used";
  const full = diagnostics("warning", [reason]);
  const alert = { key: fs.fsid + ":space:1", code: "SPACE_PRESSURE", severity: "error", message: fs.mountpoint + ": " + reason };
  const { doc } = await open(t, full, { health: "warning", diagnostics: full }, [alert]);
  const lines = summary(doc).filter(([, , text]) => text.includes(reason));
  assert.deepEqual(lines.map(([severity]) => severity), ["error"]);
});

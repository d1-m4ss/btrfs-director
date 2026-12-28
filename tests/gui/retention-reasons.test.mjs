import test from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const inventory = inventoryWith([subvolume("apps", "s")]);
const definition = {
  id: "p1",
  kind: "policy",
  revision: 2,
  name: "nightly",
  source: inventory.filesystems[0].subvolumes[0].ref,
  timing: { frequency: "daily", hour: 3, minute: 0, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [],
  cleanup: true,
  enabled: false,
};
const reasons = { a: "daily", b: "latest", c: "protected", d: "replication", e: "foreign", f: "weekly" };
const plan = {
  blocked: false,
  keep: Object.keys(reasons),
  delete: [],
  decisions: { "source/0": { keep: Object.keys(reasons), delete: [], reasons } },
  targets: [],
  warnings: [],
};

test("the retention preview names for each kept snapshot what keeps it", async () => {
  const page = setup(inventory, (action) => {
    if (action === "definitions") return [definition];
    if (action === "retention_plan") return plan;
  });
  await page.app.refresh();
  await nav(page.doc, "Snapshot Policies");
  await flush();
  const preview = [...page.doc.querySelectorAll("button")].find((b) => b.textContent === "Preview retention");
  await click(preview);
  await flush();
  const rows = [...page.doc.querySelectorAll(".btrd-retention-table tbody tr")].map((tr) => tr.lastElementChild.textContent);
  assert.deepEqual(rows, [
    "Kept by the daily rule",
    "Latest snapshot of this definition",
    "Protected",
    "Used by replication",
    "Not created by this definition",
    "Kept by the weekly rule",
  ]);
  page.close();
});

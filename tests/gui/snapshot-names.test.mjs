// Jobs' snapshot names are long ids: rows show who made them and when; the full path stays on screen,
// in the title, in the search and in the deletion review.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  tab,
  click,
  flush,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const id = "9f2c4b7e1a6d4c0e8b3f5a2d7c9e1b40";
const long = (stamp) =>
  ".btrfs-director/snapshots/" + id + "/btrd_" + id + "." + stamp + "+0000";
const inventory = inventoryWith([
  subvolume("apps", "s"),
  subvolume(long("20260102T030000"), "o", {
    ro: true,
    parent_uuid: "s",
    managed: true,
    definition_id: id,
  }),
  subvolume("manual/apps-before-upgrade", "p", { ro: true, parent_uuid: "s" }),
  // Two runs within one minute, and a name of the same form that no known job claims.
  subvolume(long("20260102T030030"), "q", { ro: true, parent_uuid: "s" }),
  subvolume("copies/btrd_gone.20260102T030000+0000", "r", { ro: true, parent_uuid: "s" }),
]);

test("snapshot rows show a short name and keep the full path", async () => {
  const { doc, app, close } = setup(inventory, (action) =>
    action === "definitions"
      ? [{ id, kind: "policy", name: "Apps daily", revision: 1 }]
      : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await click(
    [...doc.querySelectorAll(".btrd-tree-node")].find((node) =>
      node.textContent.startsWith("apps"),
    ),
  );
  await tab(doc, "snapshots");
  await flush();
  const rows = () =>
    [...doc.querySelectorAll(".btrd-snapshot-table tbody tr")].map((row) => ({
      name: row.querySelector("td:nth-child(2) span[title]").textContent,
      cell: row.querySelector("td:nth-child(2)").textContent,
      title: row.querySelector("td:nth-child(2) span[title]").title,
    }));
  const shown = rows().sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(
    shown.map((row) => row.name),
    [
      "Apps daily · 2026-01-02 03:00:00",
      "Apps daily · 2026-01-02 03:00:30",
      "apps-before-upgrade",
      "btrd_gone.20260102T030000+0000",
    ],
  );
  assert.ok(shown[0].cell.includes(long("20260102T030000")));
  assert.ok(shown[0].title.includes(long("20260102T030000")));
  const search = doc.querySelector('input[placeholder^="Snapshot or path"]');
  search.value = "snapshots/" + id;
  search.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await flush(400);
  assert.deepEqual(
    rows().map((row) => row.name).sort(),
    ["Apps daily · 2026-01-02 03:00:00", "Apps daily · 2026-01-02 03:00:30"],
  );
  close();
});

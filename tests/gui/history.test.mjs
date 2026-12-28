// After a rollback, Overview, the "No direct snapshots" filter, Data Protection and the Snapshots tab
// count the same history. replaced_by on a kept version names what took its place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const kept = ".btrfs-director/replaced/";
const at = (iso) => ({ sec: Date.parse(iso) / 1000, nsec: 0 });
const inventoryOf = (subvolumes) => {
  const inventory = inventoryWith(subvolumes);
  inventory.capabilities.rollback = { available: true };
  return inventory;
};
const details = (doc) =>
  Object.fromEntries(
    [...doc.querySelectorAll(".btrd-overview-values dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling.textContent,
    ]),
  );
const version = (name, uuid, extra = {}) =>
  subvolume(kept + name, uuid, { ro: true, managed: true, managed_kind: "replaced", ...extra });
const snapshot = (name, uuid, parent, iso) =>
  subvolume("snaps/" + name, uuid, { ro: true, parent_uuid: parent, otime: at(iso) });
// Rolled back twice and undone once, then renamed: s (kept1) -> n (kept2) -> m (kept3) -> z.
const chain = () => [
  subvolume("renamed", "z", { parent_uuid: "n" }),
  version("photos_20261223-190000", "s", { replaced_by: "n" }),
  version("photos_20261223-200000", "n", { parent_uuid: "d", replaced_by: "m" }),
  version("photos_20261223-210000", "m", { parent_uuid: "s", replaced_by: "z" }),
  snapshot("first", "d", "s", "2026-12-20T09:00:00Z"),
  snapshot("second", "e", "n", "2026-12-21T09:00:00Z"),
  snapshot("third", "f", "m", "2026-12-22T09:00:00Z"),
];

async function open(inventory, options) {
  const view = setup(inventory, null, options);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  return view;
}
const pick = (view, uuid) => click(view.doc.querySelector('[data-ref-uuid="' + uuid + '"]'));
const listed = (view) =>
  [...view.doc.querySelectorAll("tr[data-snapshot-uuid]")].map((tr) => tr.dataset.snapshotUuid).sort();
async function history(inventory, uuid, options) {
  const view = await open(inventory, options);
  await pick(view, uuid);
  const overview = details(view.doc);
  await tab(view.doc, "snapshots");
  return { view, overview, rows: listed(view) };
}
async function noDirect(view) {
  const select = view.doc.querySelector('[aria-label="Filter subvolumes"]');
  select.value = "no-direct";
  select.dispatchEvent(new view.dom.window.Event("change"));
  await flush();
  return [...view.doc.querySelectorAll("[data-ref-uuid]")].map((node) => node.dataset.refUuid);
}

test("a renamed subvolume keeps its snapshots over several rollbacks and Undo", async () => {
  const { view, overview, rows } = await history(inventoryOf(chain()), "z");
  assert.deepEqual(rows, ["d", "e", "f", "m", "n", "s"]);
  assert.equal(overview["Direct snapshots"], "6");
  assert.equal(overview["Including descendants"], "6");
  assert.equal(overview["Latest snapshot"], "photos · before rollback");
  assert.match(overview["Latest snapshot created"], /23-12-2026, 21:00:00/);
  const rollback = view.doc.querySelector('tr[data-snapshot-uuid="d"] [data-snapshot-action="rollback"]');
  assert.equal(rollback.disabled, false, "a snapshot of the oldest version leads to the path's subvolume");
  view.close();
});

test("a linked version does not go to another subvolume that took its name", async () => {
  const inventory = inventoryOf([...chain(), subvolume("photos", "p")]);
  const other = await history(inventory, "p");
  assert.deepEqual(other.rows, []);
  assert.equal(other.overview["Direct snapshots"], "0");
  assert.equal(other.overview["Latest snapshot"], "—");
  assert.deepEqual(await noDirect(other.view), ["p"]);
  other.view.close();
});

test("\"No direct snapshots\" leaves out a subvolume whose snapshots are older than its rollback", async () => {
  const view = await open(inventoryOf([...chain(), subvolume("empty", "q")]));
  assert.deepEqual(await noDirect(view), ["q"]);
  view.close();
});

test("without replaced_by the name rule applies", async () => {
  const { view, overview, rows } = await history(
    inventoryOf([
      subvolume("photos", "z"),
      version("photos_20261223-190000", "s"),
      snapshot("first", "d", "s", "2026-12-20T09:00:00Z"),
    ]),
    "z",
  );
  assert.deepEqual(rows, ["d", "s"]);
  assert.equal(overview["Direct snapshots"], "2");
  assert.deepEqual(await noDirect(view), []);
  view.close();
});

// a/photos was rolled back and then deleted; only b/photos is left. Nothing of a/photos is offered to it.
test("a version whose successor is gone does not go to a subvolume by its name", async () => {
  const { view, overview, rows } = await history(
    inventoryOf([
      subvolume("b/photos", "p"),
      version("photos_20261223-190000", "s", { replaced_by: "gone" }),
      snapshot("first", "d", "s", "2026-12-20T09:00:00Z"),
    ]),
    "p",
  );
  assert.deepEqual(rows, []);
  assert.equal(overview["Direct snapshots"], "0");
  assert.deepEqual(await noDirect(view), ["p"]);
  view.close();
});

test("replication lag counts the snapshots taken before a rollback of the source", async () => {
  const inventory = inventoryOf(
    chain().map((o) => (o.parent_uuid && o.name.startsWith("snaps/") ? { ...o, definition_id: "r" } : o)),
  );
  const definition = {
    id: "r",
    name: "Copy",
    kind: "replication",
    enabled: false,
    source: inventory.filesystems[0].subvolumes[0].ref,
    scope: { objects: [] },
    targets: [{ type: "local", ref: inventory.filesystems[0].root_ref }],
    timing: { frequency: "daily", timezone: "UTC" },
    verified_sources: [{ uuid: "d" }],
  };
  const view = setup(inventory, (action) => (action === "definitions" ? [definition] : undefined));
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Replication");
  assert.match(view.doc.body.textContent, /Lag: 2 days/);
  view.close();
});

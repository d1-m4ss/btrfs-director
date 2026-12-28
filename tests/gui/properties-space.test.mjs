// Compression and useful properties, per-subvolume Space Management, automatic snapshot
// names, and snapshots contained inside a read-only snapshot.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  click,
  flush,
  inventory,
  inventoryWith,
  nav,
  setup,
  subvolume,
  tab,
} from "./support.mjs";

const diagnostics = {
  schema: 1,
  complete: true,
  mutable: true,
  readonly: false,
  fsid: "a",
  health: "healthy",
  warnings: [],
  usage: { overall: { free_estimated: "3221225472" } },
  spaces: [
    {
      kind: "Data",
      profile: "single",
      flags: "1",
      total_bytes: "8589934592",
      used_bytes: "4294967296",
      pressure: false,
    },
    {
      kind: "Metadata",
      profile: "DUP",
      flags: "36",
      total_bytes: "1073741824",
      used_bytes: "268435456",
      pressure: false,
    },
  ],
  devices: [
    {
      devid: "1",
      missing: false,
      total_bytes: "8589934592",
      used_bytes: "4294967296",
      errors: ["0", "0", "0", "0", "0"],
    },
  ],
  space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes.",
};
const disabledQuota = {
  known: true,
  state: { enabled: false, consistent: true, rescan_running: false },
  groups_included: false,
};
const enabledQuota = (groups) => ({
  known: true,
  state: { enabled: true, consistent: true, rescan_running: false },
  groups_included: true,
  groups,
});

function withCompression(value = "zstd") {
  const inv = structuredClone(inventory);
  inv.filesystems[0].subvolumes.find((row) => row.ref.uuid === "b").compression = value;
  return inv;
}

async function openSubvolume(inv = withCompression(), handler = null, uuid = "b") {
  const view = setup(inv, (action, payload, request, calls) => {
    const custom = handler
      ? handler(action, payload, request, calls)
      : undefined;
    if (custom !== undefined) return custom;
    if (action === "diagnostics") return diagnostics;
    if (action === "quota_state") return disabledQuota;
  });
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector(`[data-ref-uuid="${uuid}"]`));
  await flush();
  return view;
}

const card = (doc, title) =>
  [...doc.querySelectorAll(".btrd-overview-card")].find((node) =>
    node.querySelector("h3")?.textContent.includes(title),
  );
const value = (scope, label) =>
  [...scope.querySelectorAll("dt")].find((node) => node.textContent === label)
    ?.nextElementSibling?.textContent.trim();

test("subvolume Details and Properties show stored compression and creation date without a disk read", async (t) => {
  const view = await openSubvolume();
  t.after(() => view.close());
  const details = card(view.doc, "Details");
  assert.equal(value(details, "Compression"), "zstd");
  assert.notEqual(value(details, "Created"), "—");
  await tab(view.doc, "properties");
  const properties = view.doc.querySelector(".btrd-properties");
  assert.equal(value(properties, "Compression"), "zstd");
  assert.notEqual(value(properties, "Created"), "—");
  assert.equal(
    view.calls.filter((call) => call.action === "property_read").length,
    0,
    "selection reads stored check results, not the disk",
  );
});

test("unavailable and not-yet-checked compression are shown honestly", async (t) => {
  const unavailable = await openSubvolume(withCompression(null));
  t.after(() => unavailable.close());
  assert.equal(value(card(unavailable.doc, "Details"), "Compression"), "Unavailable");
  const unchecked = withCompression();
  delete unchecked.filesystems[0].subvolumes.find((row) => row.ref.uuid === "b").compression;
  const view = await openSubvolume(unchecked);
  t.after(() => view.close());
  assert.equal(value(card(view.doc, "Details"), "Compression"), "Refresh to read");
});

test("subvolume Space Management shows filesystem usage when quota accounting is disabled", async (t) => {
  const view = await openSubvolume();
  t.after(() => view.close());
  const space = card(view.doc, "Space Management");
  assert.ok(space);
  assert.ok(space.querySelector(".btrd-space-ring"));
  assert.match(space.textContent, /Used/);
  assert.match(space.textContent, /4 GiB/);
  assert.equal(value(space, "Quota"), "Disabled");
  assert.equal(value(space, "Accounting"), "Disabled");
  assert.equal(value(space, "Referenced"), "—");
  assert.match(space.textContent, /Quota accounting is disabled/);
  assert.equal(space.querySelector(".btrd-space-table"), null);
});

test("subvolume Space Management shows qgroup usage when accounting is consistent", async (t) => {
  const view = await openSubvolume(inventory, (action) => {
    if (action === "quota_state")
      return enabledQuota([
        {
          id: "0/354",
          referenced: "1073741824",
          exclusive: "536870912",
          max_referenced: null,
          max_exclusive: null,
        },
      ]);
  });
  t.after(() => view.close());
  const space = card(view.doc, "Space Management");
  // Its own share of the filesystem, not the same filesystem numbers on every subvolume.
  const own = space.querySelector("[data-own-space]");
  assert.ok(own);
  assert.match(own.querySelector(".btrd-space-ring").getAttribute("aria-label"), /^This subvolume takes 14% of the filesystem$/);
  assert.match(own.textContent, /14%of filesystemThis subvolume1 GiBOther data3\.25 GiBAvailable3 GiB/);
  assert.doesNotMatch(space.textContent, /Filesystem space \(the whole filesystem\)|Data · single/);
  assert.equal(value(space, "Referenced"), "1 GiB");
  assert.equal(value(space, "Exclusive"), "512 MiB");
  assert.equal(value(space, "Quota"), "Enabled · consistent");
});

test("subvolume Space Management follows the selected subvolume when sizes are counted without quotas", async (t) => {
  const inv = inventoryWith([subvolume("data", "b"), subvolume("media", "c")]);
  inv.filesystems[0].sizes = {
    b: { total: "2147483648", counted_at: 1798000000 },
    c: { total: "536870912", counted_at: 1798000000, partial: true },
  };
  const view = await openSubvolume(inv);
  t.after(() => view.close());
  const shown = () => card(view.doc, "Space Management").querySelector("[data-own-space]").textContent;
  assert.match(shown(), /28%of filesystemThis subvolume2 GiBOther data2\.25 GiBAvailable3 GiB/);
  await click(view.doc.querySelector('[data-ref-uuid="c"]'));
  await flush();
  assert.match(shown(), /≥7%of filesystemThis subvolume≥512 MiBOther data3\.75 GiBAvailable3 GiB/);
  assert.match(card(view.doc, "Space Management").textContent, /counted from its files, before compression, so the share is approximate/);
  assert.equal(value(card(view.doc, "Space Management"), "Referenced"), "—");
});

test("a counted size larger than the filesystem holds is shown as a size, not as a share", async (t) => {
  const inv = inventoryWith([subvolume("data", "b")]);
  inv.filesystems[0].sizes = { b: { total: "6442450944", counted_at: 1798000000 } };
  const view = await openSubvolume(inv);
  t.after(() => view.close());
  const space = card(view.doc, "Space Management");
  assert.equal(space.querySelector("[data-own-space]"), null);
  assert.match(space.textContent, /Filesystem space \(the whole filesystem\)\./);
  assert.equal(space.querySelector("[data-own-size]").textContent, "Files of this subvolume: 6 GiB, before compression.");
});

test("Take Snapshot dialog generates its name on review and sends it on confirm", async (t) => {
  const generated = "data-2026-12-24-210000";
  const view = await openSubvolume(inventory, (action, payload) => {
    if (action === "review") return { token: "review-token", scope: payload, name: generated };
    if (action === "execute") return { job: { id: "j-snap", type: "snapshot", state: "queued" } };
  });
  t.after(() => view.close());
  await click(view.doc.querySelector('.btrd-dataset-hero [data-action="snapshot"]'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.querySelector('[name="name"]'), null);
  assert.match(dialog.textContent, /generated automatically/);
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /data-2026-12-24-210000/);
  const review = view.calls.filter((call) => call.action === "review").at(-1);
  assert.equal("name" in review.payload, false);
  await click(dialog.querySelector("[data-confirm]"));
  await flush();
  const execute = view.calls.filter((call) => call.action === "execute").at(-1);
  assert.equal(execute.payload.action, "snapshot");
  assert.equal(execute.payload.payload.name, generated);
});

test("a read-only snapshot has no snapshot/create actions and lists snapshots inside it", async (t) => {
  const inv = inventoryWith([
    subvolume("data", "b"),
    subvolume("data/snap1", "c", {
      ro: true,
      parent_uuid: "b",
      managed: true,
      managed_kind: "snapshot",
    }),
    subvolume("data/snap1/inner", "d", { ro: true, parent_uuid: "other" }),
    subvolume("data/other-snap", "e", { ro: true, parent_uuid: "b" }),
  ]);
  // Snapshots are hidden in the default tree filter; switch it to snapshots to select one.
  const found = setup(inv, (action) => {
    if (action === "property_read") return { property: "compression", value: "none" };
    if (action === "diagnostics") return diagnostics;
    if (action === "quota_state") return disabledQuota;
  });
  t.after(() => found.close());
  await found.app.refresh();
  await nav(found.doc, "Subvolumes");
  const filter = found.doc.querySelector('select[aria-label="Filter subvolumes"]');
  filter.value = "snapshots";
  filter.dispatchEvent(new found.dom.window.Event("change", { bubbles: true }));
  await flush();
  await click(found.doc.querySelector('[data-ref-uuid="c"]'));
  await flush();
  assert.equal(found.doc.querySelector('.btrd-dataset-hero [data-action="snapshot"]'), null);
  await tab(found.doc, "actions");
  assert.equal(found.doc.querySelector('[data-action="snapshot"]'), null);
  assert.equal(found.doc.querySelector('[data-action="create"]'), null);
  await tab(found.doc, "snapshots");
  assert.equal(
    [...found.doc.querySelectorAll("button")].some(
      (node) => node.textContent.trim() === "Take snapshot",
    ),
    false,
  );
  assert.ok(found.doc.querySelector('tr[data-snapshot-uuid="d"]'));
  assert.equal(found.doc.querySelector('tr[data-snapshot-uuid="e"]'), null);
  assert.match(found.doc.querySelector(".btrd-snapshot-scope").textContent, /Snapshots inside this snapshot/);
  assert.equal(
    found.doc.querySelector('select[aria-label="Snapshot scope"] option').textContent,
    "Inside this snapshot",
  );
});

test("filesystem Snapshots tab explains the disabled Take snapshot and writable subvolumes keep it", async (t) => {
  const view = await openSubvolume(inventory);
  t.after(() => view.close());
  await click(view.doc.querySelector('[data-ref-fsid="a"]'));
  await tab(view.doc, "snapshots");
  await flush();
  const take = [...view.doc.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === "Take snapshot",
  );
  assert.ok(take);
  assert.equal(take.disabled, true);
  const wrap = take.closest(".btrd-tip-wrap");
  assert.ok(wrap);
  assert.equal(wrap.dataset.tip, "Select a subvolume to take a snapshot.");
  assert.equal(wrap.tabIndex, 0);
  assert.equal(wrap.getAttribute("aria-label"), "Take snapshot");
  const tip = view.doc.getElementById(wrap.getAttribute("aria-describedby"));
  assert.ok(tip);
  assert.equal(tip.getAttribute("role"), "tooltip");
  assert.equal(tip.textContent, "Select a subvolume to take a snapshot.");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  await flush();
  const enabled = [...view.doc.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === "Take snapshot",
  );
  assert.ok(enabled);
  assert.equal(enabled.disabled, false);
  assert.equal(enabled.closest(".btrd-tip-wrap"), null);
});

test("a subvolume containing nested snapshots lists all of them in its Snapshots tab", async (t) => {
  const inv = inventoryWith([
    subvolume(".snapshots", "g"),
    subvolume(".snapshots/data/restore-20250101", "h", {
      ro: true,
      parent_uuid: "external",
    }),
  ]);
  const view = setup(inv);
  t.after(() => view.close());
  await view.app.refresh();
  // The container is not a row of the tree until recovery files are shown.
  await nav(view.doc, "Subvolumes");
  assert.equal(view.doc.querySelector('[data-ref-uuid="g"]'), null);
  await nav(view.doc, "Jobs");
  await click([...view.doc.querySelectorAll("button")].find((node) => node.textContent === "Show recovery files"));
  await click(view.doc.querySelector('[data-ref-uuid="g"]'));
  await tab(view.doc, "snapshots");
  await flush();
  assert.ok(view.doc.querySelector('tr[data-snapshot-uuid="h"]'));
  assert.equal(view.doc.querySelector(".btrd-notice:not([data-recovery-files])"), null);
  assert.match(view.doc.querySelector(".btrd-snapshot-scope").textContent, /Direct snapshots only/);
  assert.equal(
    view.doc.querySelector('select[aria-label="Snapshot scope"]').value,
    "direct",
  );
});

test("nested child snapshots stay out of a parent subvolume's ownership counts and rollback list", async (t) => {
  const inv = inventoryWith([
    subvolume("data", "b"),
    subvolume("data/child", "c"),
    subvolume("data/child/snap", "s", { ro: true, parent_uuid: "c" }),
  ]);
  const view = await openSubvolume(inv, null, "b");
  t.after(() => view.close());
  const protection = card(view.doc, "Data Protection");
  assert.equal(value(protection, "Direct snapshots"), "0");
  assert.equal(value(protection, "Including descendants"), "0");
  assert.equal(value(protection, "Latest snapshot"), "—");
  await tab(view.doc, "snapshots");
  assert.equal(view.doc.querySelector('tr[data-snapshot-uuid="s"]'), null);
});

test("enabling quota from the dialog refreshes the Overview quota state after confirm", async (t) => {
  let quota = disabledQuota;
  const inv = withCompression();
  const view = setup(inv, (action, payload) => {
    if (action === "property_read") return { property: "compression", value: "zstd" };
    if (action === "diagnostics") return diagnostics;
    if (action === "quota_state") return quota;
    if (action === "review") return { token: "quota-token", scope: payload };
    if (action === "execute") {
      quota = enabledQuota([]);
      return { job: { id: "job-quota", type: "quota", state: "completed", stages: [] } };
    }
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await flush();
  assert.match(card(view.doc, "Space Management").textContent, /QuotaDisabled/);
  await click(view.doc.querySelector("button.btrd-link-button"));
  const dialog = view.doc.querySelector('[role="dialog"]');
  const select = dialog.querySelector('[name="quota_action"]');
  select.value = "enable";
  select.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await click(dialog.querySelector("[data-review-submit]"));
  await click(dialog.querySelector("[data-confirm]"));
  await flush(30);
  assert.equal(view.doc.querySelector('[role="dialog"]'), null);
  const space = card(view.doc, "Space Management");
  assert.match(value(space, "Quota"), /^Enabled/);
  assert.equal(value(space, "Accounting"), "Enabled");
});

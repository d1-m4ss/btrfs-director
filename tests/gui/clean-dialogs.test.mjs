// Maintenance shows only Director's health and scrub, review dialogs show human names and sizes,
// and no raw JSON or internal identifiers are rendered in them.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  click,
  flush,
  inventoryWith,
  nav,
  setup,
  subvolume,
  tab,
} from "./support.mjs";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const button = (scope, label) =>
  [...scope.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === label,
  );

async function maintenance(view) {
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
}

function diagnostic(extra = {}) {
  return {
    schema: 1,
    complete: true,
    counters_reset: false,
    mutable: true,
    readonly: false,
    fsid: "a",
    health: "healthy",
    warnings: [],
    usage: { overall: { free_estimated: "2000000000000" } },
    spaces: [
      {
        kind: "Data",
        profile: "single",
        flags: "1",
        total_bytes: "19293001482240",
        used_bytes: "19169498845184",
        pressure: false,
      },
      {
        kind: "Metadata",
        profile: "DUP",
        flags: "36",
        total_bytes: "20401094656",
        used_bytes: "19468353536",
        pressure: false,
      },
    ],
    devices: [
      {
        devid: "1",
        missing: false,
        path_token: "L2Rldi9tZDFwMQ",
        uuid: "9f81baf5-39a9-4b05-a7ab-4753c9b40ba3",
        total_bytes: "22000969920512",
        used_bytes: "19333820448768",
        errors: ["0", "0", "0", "0", "0"],
      },
    ],
    maintenance: {
      balance: { known: true, active: false },
      replace: { known: true, active: false },
    },
    space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes.",
    checksum_note: "NOCOW or nodatasum file data may lack checksums.",
    space_release_guaranteed: false,
    ...extra,
  };
}

test("Maintenance shows only Director filesystem health and scrub, without Unraid schedules", async (t) => {
  const inv = inventoryWith([]);
  const first = {
    ...inv.filesystems[0],
    mountpoint: "/mnt/disk1",
    checked: true,
    diagnostics: diagnostic({
      scrub: { known: false, reason: "SCRUB_STATE_MISSING" },
    }),
    subvolumes: [],
  };
  const second = {
    ...first,
    fsid: "b",
    mountpoint: "/mnt/disk2",
    diagnostics: diagnostic({
      scrub: {
        known: true,
        exit: 0,
        kernel_active: false,
        finished: true,
        cancelled: false,
        text: "UUID: 12345678-1234-1234-1234-123456789abc\nScrub started: Thu Dec 24 12:00:00 2026\nStatus: finished\nDuration: 0:12:34\nTotal to scrub: 18.00TiB\nRate: 450.00MiB/s\nError summary: no errors found\n",
      },
    }),
    root_ref: { ...inv.filesystems[0].root_ref, fsid: "b" },
  };
  const third = {
    ...first,
    fsid: "c",
    mountpoint: "/mnt/disk3",
    checked: false,
    diagnostics: null,
    root_ref: { ...inv.filesystems[0].root_ref, fsid: "c" },
  };
  inv.filesystems = [first, second, third];
  inv.capabilities["scrub-start"] = { available: true };
  inv.capabilities["scrub-resume"] = { available: true };
  inv.capabilities["scrub-cancel"] = {
    available: false,
    reason: "Kernel cancellation is filesystem-wide",
  };
  const view = setup(inv, (action, payload) => {
    if (action === "diagnostics") {
      return payload.ref.fsid === "b"
        ? second.diagnostics
        : first.diagnostics;
    }
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await maintenance(view);
  assert.doesNotMatch(view.root.textContent, /Native Unraid schedules/);
  assert.equal(
    view.calls.filter((call) => call.action === "maintenance_schedules").length,
    0,
  );
  assert.match(
    view.root.textContent,
    /Health and scrub of existing Btrfs filesystems\./,
  );
  const cards = [...view.doc.querySelectorAll(".btrd-card")];
  const disk1 = cards.find(
    (card) => card.querySelector("h3")?.textContent === "/mnt/disk1",
  );
  const disk2 = cards.find(
    (card) => card.querySelector("h3")?.textContent === "/mnt/disk2",
  );
  const disk3 = cards.find(
    (card) => card.querySelector("h3")?.textContent === "/mnt/disk3",
  );
  assert.match(disk1.textContent, /Healthy/);
  assert.equal(
    disk1.querySelector(".btrd-maint-capacity").title,
    "19188967198720 bytes used of 21188967198720 bytes",
  );
  assert.match(disk1.textContent, /TiB \/ .* TiB/);
  assert.match(disk2.textContent, /Healthy/);
  assert.match(
    disk3.textContent,
    /This disk has not been checked since the server started\./,
  );
  assert.match(disk3.textContent, /Unknown/);
  assert.equal(button(disk3, "Scrub status").disabled, true);

  await click(button(disk1, "Scrub status"));
  const dialog = view.doc.querySelector(
    '[role="dialog"][aria-label="Scrub status — /mnt/disk1"]',
  );
  assert.ok(dialog);
  assert.match(dialog.textContent, /Healthy/);
  assert.match(dialog.textContent, /Mounted writable/);
  assert.match(
    dialog.textContent,
    /No scrub progress is saved for this filesystem\./,
  );
  assert.match(
    dialog.textContent,
    /Start a new scrub in BTRFS Director to see its status here\./,
  );
  assert.match(dialog.textContent, /Space/);
  assert.match(dialog.textContent, /Metadata/);
  assert.match(dialog.textContent, /Device 1/);
  assert.match(dialog.textContent, /no errors/);
  assert.equal(dialog.querySelector("pre"), null);
  assert.doesNotMatch(
    dialog.textContent,
    /SCRUB_STATE_MISSING|counters_reset|path_token|space_note|checksum_note|space_release_guaranteed|"schema"/,
  );
  await click(button(dialog, "Close"));

  await click(button(disk2, "Scrub status"));
  const known = view.doc.querySelector(
    '[role="dialog"][aria-label="Scrub status — /mnt/disk2"]',
  );
  assert.ok(known);
  assert.match(known.textContent, /Status/);
  assert.match(known.textContent, /finished/);
  assert.match(known.textContent, /Total to scrub/);
  assert.match(known.textContent, /18\.00TiB/);
  assert.match(known.textContent, /Error summary/);
  assert.match(known.textContent, /no errors found/);
  assert.doesNotMatch(known.textContent, /UUID|12345678-1234-1234-1234-123456789abc/);
  assert.equal(known.querySelector("pre"), null);

  await nav(view.doc, "Settings");
  assert.doesNotMatch(
    view.doc.querySelector(".btrd-section").textContent,
    /Native Unraid schedules|Schedules/,
  );
});

async function snapshotReview(t, inv, scope, selectUuid) {
  const view = setup(inv, (action) => {
    if (action === "review") return { token: "review-token", scope };
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector(`[data-ref-uuid="${selectUuid}"]`));
  await click(view.doc.querySelector('[data-action="snapshot"]:not([disabled])'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  return { view, dialog };
}

test("Take Snapshot review shows readable paths and excluded names, without raw JSON or UUIDs", async (t) => {
  const ids = [
    "db0aec81-f2e3-b549-a8ed-680f7b12e05f",
    "7c8bd7f6-8a2e-4f1f-9e95-3d7e8a2f6b10",
    "17c154bb-4e3c-4a44-a5e5-7f6b3f0e12a4",
    "fa582884-a755-e743-9391-b1cda4365805",
  ];
  const inv = inventoryWith([
    subvolume("data", ids[0]),
    subvolume("data/games", ids[1]),
    subvolume("data/data", ids[2]),
    subvolume("data/tmp", ids[3]),
  ]);
  const refs = inv.filesystems[0].subvolumes.map((item) => item.ref);
  const { dialog } = await snapshotReview(
    t,
    inv,
    {
      objects: [refs[0], refs[1], refs[2]],
      targets: [],
      exclusions: [refs[3].uuid],
    },
    ids[0],
  );
  assert.match(dialog.textContent, /Review Take Snapshot/);
  assert.match(dialog.textContent, /Name/);
  assert.match(dialog.textContent, /Subvolumes/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data\b/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data\/games/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data\/data/);
  assert.match(dialog.textContent, /Excluded/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data\/tmp/);
  assert.doesNotMatch(
    dialog.textContent,
    /Details|"objects"|"targets"|"exclusions"|path_token|mount_identity|boot_id|ZGF0YQ/,
  );
  for (const id of ids)
    assert.equal(dialog.textContent.includes(id), false, id);
  assert.equal(dialog.querySelector("pre"), null);
  assert.equal(dialog.querySelector(".btrd-form-target").textContent, "/mnt/pool/data");
});

test("Take Snapshot review names an excluded subvolume missing from inventory", async (t) => {
  const inv = inventoryWith([subvolume("data", "db0aec81-f2e3-b549-a8ed-680f7b12e05f")]);
  const ref = inv.filesystems[0].subvolumes[0].ref;
  const missing = "ffffffff-ffff-ffff-ffff-ffffffffffff";
  const { dialog } = await snapshotReview(
    t,
    inv,
    {
      objects: [ref],
      targets: [],
      exclusions: [missing],
    },
    ref.uuid,
  );
  assert.match(dialog.textContent, /Subvolume/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data/);
  assert.match(
    dialog.textContent,
    /1 excluded subvolume \(not found in current inventory\)/,
  );
  assert.equal(dialog.textContent.includes(missing), false);
  assert.doesNotMatch(dialog.textContent, UUID_RE);
});

test("ACL review shows the subvolume path from the review scope, not a dash", async (t) => {
  const id = "db0aec81-f2e3-b549-a8ed-680f7b12e05f";
  const inv = inventoryWith([subvolume("data", id)]);
  const ref = inv.filesystems[0].subvolumes[0].ref;
  const view = setup(inv, (action, payload) => {
    if (action === "review")
      return {
        token: "acl-token",
        scope: { objects: [ref], targets: [], exclusions: [] },
        summary: { plan_hash: "a".repeat(64), entries: 2 },
      };
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector(`[data-ref-uuid="${id}"]`));
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('[data-action="acl"]'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  dialog.querySelector('[name="acl"]').value = "u::rwx,g::r-x,m::r-x,o::---";
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /Review POSIX ACL/);
  assert.match(dialog.textContent, /Subvolume/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data/);
  assert.match(dialog.textContent, /ACL entries/);
  assert.match(dialog.textContent, /u::rwx,g::r-x,m::r-x,o::---/);
  assert.match(dialog.textContent, /Recursive/);
  assert.match(dialog.textContent, /No/);
  assert.equal(dialog.textContent.includes(id), false);
  assert.doesNotMatch(dialog.textContent, UUID_RE);
  assert.equal(dialog.querySelector("pre"), null);
});

test("Delete review shows the path and never a UUID", async (t) => {
  const id = "db0aec81-f2e3-b549-a8ed-680f7b12e05f";
  const inv = inventoryWith([subvolume("data", id)]);
  const ref = inv.filesystems[0].subvolumes[0].ref;
  const view = setup(inv, (action) => {
    if (action === "review")
      return { token: "delete-token", scope: { objects: [ref], targets: [], exclusions: [] } };
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector(`[data-ref-uuid="${id}"]`));
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('[data-action="delete"]'));
  const dialog = view.doc.querySelector('[role="dialog"]');
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /Are you sure you want to delete this subvolume\?/);
  assert.match(dialog.textContent, /Path/);
  assert.match(dialog.textContent, /\/mnt\/pool\/data/);
  assert.doesNotMatch(dialog.textContent, /UUID/);
  assert.equal(dialog.textContent.includes(id), false);
  assert.equal(dialog.querySelector("pre"), null);
});

test("Prepare ZIP review formats sizes and shows excluded paths, without raw JSON", async (t) => {
  const inv = inventoryWith([
    subvolume("data", "db0aec81-f2e3-b549-a8ed-680f7b12e05f"),
    subvolume("data/snap", "6099f060-8506-7147-9371-428b4229553b", {
      ro: true,
      parent_uuid: "db0aec81-f2e3-b549-a8ed-680f7b12e05f",
    }),
  ]);
  const entries = [
    {
      path_token: "ZmlsZS50eHQ",
      name: "file.txt",
      type: "file",
      size: 6144,
      mtime: 1766232000,
      mode: 33188,
      uid: 0,
      gid: 0,
      boundary: false,
    },
  ];
  const view = setup(inv, (action, payload) => {
    if (action === "files")
      return {
        entries,
        total: entries.length,
        offset: 0,
        limit: 100,
        display_path: "/",
        parent_token: "",
      };
    if (action === "review" && payload.action === "archive")
      return {
        token: "archive-token",
        scope: { objects: [payload.ref], targets: [], exclusions: [] },
        summary: {
          files: 27,
          directories: 3,
          estimated_bytes: 10313917,
          exclusions: [
            { path_token: Buffer.from("nested").toString("base64url"), code: "NESTED_SUBVOLUME" },
          ],
          max_bytes: 536870912,
        },
      };
    return undefined;
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  const filter = view.doc.querySelector(
    'select[aria-label="Filter subvolumes"]',
  );
  filter.value = "snapshots";
  filter.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await flush();
  await click(view.doc.querySelector('[data-ref-uuid="6099f060-8506-7147-9371-428b4229553b"]'));
  await click(view.doc.querySelector('[data-action="files"]'));
  const manager = view.doc.querySelector(
    '[role="dialog"][aria-label="Snapshot File Manager"]',
  );
  const check = manager.querySelector(
    'input[type="checkbox"][aria-label="Select file.txt"]',
  );
  check.checked = true;
  check.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await click(button(manager, "Prepare ZIP"));
  const dialog = view.doc.querySelector(
    '[role="dialog"][aria-label="Prepare ZIP"]',
  );
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /Review Prepare ZIP/);
  assert.match(dialog.textContent, /Files/);
  assert.match(dialog.textContent, /27/);
  assert.match(dialog.textContent, /Directories/);
  assert.match(dialog.textContent, /Estimated size/);
  assert.match(dialog.textContent, /9\.84 MiB/);
  assert.match(dialog.textContent, /Excluded/);
  assert.match(dialog.textContent, /nested/);
  assert.match(dialog.textContent, /Size limit/);
  assert.match(dialog.textContent, /512 MiB/);
  assert.doesNotMatch(
    dialog.textContent,
    /Details|estimated_bytes|max_bytes|10313917|536870912/,
  );
  assert.doesNotMatch(dialog.textContent, UUID_RE);
  assert.equal(dialog.querySelector("pre"), null);
});

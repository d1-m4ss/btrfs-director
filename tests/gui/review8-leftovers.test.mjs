// S20: what the final screenshots still showed after the first pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";
import { openQuota, quotaState } from "./space-quota.fixture.mjs";

const volumes = () => [subvolume("photos", "b"), subvolume("photos-snap", "c", { ro: true, parent_uuid: "b" })];
const buttons = (scope) => [...scope.querySelectorAll("button")];
const button = (scope, label) => buttons(scope).find((node) => node.textContent.trim() === label);
const count = (text, part) => text.split(part).length - 1;

async function page(t, inventory, handler, options) {
  const view = setup(inventory, handler, options);
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  return view;
}

async function cancelButton(t, scrub) {
  const inventory = inventoryWith(volumes());
  inventory.capabilities = { ...inventory.capabilities, "scrub-cancel": { available: true } };
  inventory.filesystems[0].diagnostics = { health: "healthy", warnings: [], scrub };
  const view = await page(t, inventory);
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
  await flush();
  const node = button(view.doc, "Scrub cancel");
  return { disabled: node.disabled, reason: node.disabled ? node.title : "" };
}

test("Scrub cancel is offered only for a running scrub of BTRFS Director", async (t) => {
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: true, owned: true }), { disabled: false, reason: "" });
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: false, owned: false }), { disabled: true, reason: "No scrub is running." });
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: true, owned: false }), { disabled: true, reason: "Cannot control a scrub started outside BTRFS Director" });
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: true, replace: true, owned: false }), { disabled: true, reason: "A device replace is running." });
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: true, replace: true, owned: true }), { disabled: false, reason: "" });
  assert.deepEqual(await cancelButton(t, { known: true, kernel_active: null }), { disabled: true, reason: "Scrub state is unknown." });
  assert.deepEqual(await cancelButton(t, { known: false, reason: "SCRUB_STATE_MISSING" }), { disabled: true, reason: "No scrub progress is saved for this filesystem." });
});

test("the bulk delete names each snapshot once, in the form and in the review", async (t) => {
  const view = await page(t, inventoryWith(volumes()));
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  await click(view.doc.querySelector('tr[data-snapshot-uuid="c"] input[type=checkbox]'));
  await click(button(view.doc, "Delete selected snapshots"));
  const dialog = () => view.doc.querySelector('[role="dialog"]');
  assert.equal(count(dialog().textContent, "photos-snap"), 1);
  assert.match(dialog().textContent, /\/mnt\/pool\/photos-snap/);
  await click(dialog().querySelector("[data-review-submit]"));
  assert.match(dialog().textContent, /Reviewed 1 deletion/);
  const review = [...dialog().querySelectorAll(".btrd-confirmation")].at(-1);
  assert.equal(count(review.textContent, "photos-snap"), 1);
});

test("the quota table names the subvolume of a qgroup it knows", async (t) => {
  const state = quotaState();
  state.groups = [
    { id: "0/5", referenced: "1", exclusive: "1", max_referenced: null, max_exclusive: null },
    { id: "0/256", referenced: "1", exclusive: "1", max_referenced: null, max_exclusive: null },
    { id: "0/999", referenced: "1", exclusive: "1", max_referenced: null, max_exclusive: null },
  ];
  const view = await openQuota(state);
  t.after(() => view.close());
  const dialog = view.doc.querySelector('[role="dialog"]');
  const cells = [...dialog.querySelectorAll(".btrd-quota-table tbody tr td:first-child")].map((node) => node.textContent);
  assert.deepEqual(cells, ["0/5 · /mnt/pool", "0/256 · /mnt/pool/data", "0/999"]);
  const options = [...dialog.querySelectorAll('[name="qgroup"] option')];
  assert.equal(options.find((o) => o.value === "0/256").textContent, "0/256 · /mnt/pool/data");
});

test("Settings names a key by its name, or counts it, never by its internal id", async (t) => {
  const view = await page(t, inventoryWith(volumes()), (action) =>
    action === "credentials"
      ? [
          { id: "cred-1", name: "Office NAS", host: "nas.example", port: 22, fingerprint: "SHA256:a", used_by: [] },
          { id: "cred-2", name: "", host: "192.0.2.9", port: 22, fingerprint: "SHA256:b", used_by: [] },
        ]
      : undefined,
  );
  await nav(view.doc, "Settings");
  await flush(40);
  const keys = [...view.doc.querySelectorAll(".btrd-ssh-key")].map((node) => node.textContent).join(" ");
  assert.match(keys, /Office NAS/);
  assert.match(keys, /SSH key 2/);
  assert.doesNotMatch(keys, /cred-[12]/);
});

test("a refused restore is said once, inside the File Manager", async (t) => {
  const token = (path) => Buffer.from(path).toString("base64url");
  const view = await page(t, inventoryWith(volumes()), (action) => {
    if (action === "files")
      return { entries: [{ name: "a.conf", type: "file", path_token: token("a.conf"), size: 1, mtime: 1766232000, mode: 33188, uid: 0, gid: 0 }], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    if (action === "review") throw Object.assign(new Error("IDENTITY_CHANGED"), { code: "IDENTITY_CHANGED" });
  });
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  await click(button(view.doc.querySelector('tr[data-snapshot-uuid="c"]'), "File Manager / Diff"));
  await flush();
  const manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  await click(manager.querySelector('input[aria-label="Select a.conf"]'));
  await click(button(manager, "Restore files"));
  await click(button(manager, "Review restore"));
  await flush(40);
  assert.equal(count(view.root.textContent, "replaced since the last check"), 1);
  assert.equal(count(manager.textContent, "replaced since the last check"), 1);
});

test("the next run and a scrub report use the date format of the server", async (t) => {
  const inventory = inventoryWith(volumes());
  inventory.filesystems[0].diagnostics = {
    health: "healthy",
    warnings: [],
    scrub: { known: true, kernel_active: false, text: "Scrub started:    Sun Dec 20 02:00:04 2026\nStatus:           finished\n" },
  };
  const view = await page(
    t,
    inventory,
    (action) => {
      if (action === "definitions")
        return [{ id: "p1", kind: "policy", name: "daily", enabled: true, revision: 1, source: volumes()[0].ref, targets: [], schedule: { type: "daily", time: "04:00" }, retention: {}, next_run: { scheduled_at: Date.UTC(2026, 11, 27, 2, 0) / 1000, timezone: "Europe/Athens" } }];
      if (action === "diagnostics") return inventory.filesystems[0].diagnostics;
    },
    { dateTime: { timeZone: "Asia/Tokyo", dateFormat: "%d-%m-%Y", timeFormat: "%T" } },
  );
  await nav(view.doc, "Snapshot Policies");
  await flush(40);
  assert.match(view.root.textContent, /Next run: 27-12-2026, 04:00:00 · Europe\/Athens/);
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
  await click(button(view.doc, "Scrub status"));
  await flush();
  // The server's own wall clock: not shifted to another zone.
  assert.match(view.doc.querySelector('[role="dialog"]').textContent, /Scrub started20-12-2026, 02:00:04/);
});

test("Scrub cancel becomes available by itself once the scrub that was started runs", async (t) => {
  const inventory = inventoryWith(volumes());
  inventory.capabilities = { ...inventory.capabilities, "scrub-cancel": { available: true } };
  let running = false;
  const reads = { inventory: 0 };
  const view = await page(t, inventory, (action) => {
    if (action === "inventory") {
      reads.inventory++;
      const now = structuredClone(inventory);
      now.filesystems[0].diagnostics = {
        health: "healthy", warnings: [], spaces: [],
        scrub: running ? { known: true, kernel_active: true, owned: true } : { known: false, reason: "SCRUB_STATE_MISSING" },
      };
      return now;
    }
    if (action === "jobs")
      return { active: running ? [{ id: "s1", type: "scrub-start", state: "running", stages: [] }] : [], history: [], running: running ? 1 : 0, total: 0 };
    return undefined;
  });
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
  await flush();
  assert.equal(button(view.doc, "Scrub cancel").disabled, true);
  running = true;
  // The next read of the jobs, as the page makes it while work runs.
  await click(view.doc.querySelector('[data-section="Jobs"]'));
  await flush(40);
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
  await flush(3200);
  assert.equal(button(view.doc, "Scrub cancel").disabled, false);
  const settled = reads.inventory;
  await flush(2800);
  assert.equal(reads.inventory, settled, "the same scrub is not a reason to read again");
});

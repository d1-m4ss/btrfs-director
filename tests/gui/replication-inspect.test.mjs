import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const src = "11111111-1111-4111-8111-111111111111";
const token = (text) => Buffer.from(text).toString("base64url");
const replication = {
  id: "r1",
  revision: 1,
  kind: "replication",
  name: "Nightly offsite",
  enabled: true,
  source: { uuid: src, fsid: "a", subvol_id: "256", path_token: token("apps") },
  targets: [{ id: "local_b", type: "local", ref: { fsid: "a" } }],
  timing: { frequency: "daily", timezone: "UTC", hour: 3, minute: 0 },
  retention: { daily: 7 },
  missed_alert: true,
  missed_alert_limit_seconds: 108000,
};
const inventory = inventoryWith([
  subvolume("apps", src),
  subvolume(".btrfs-director/receives/local_b/btrd_r1.snap", "bad", { ro: true }),
]);
const button = (doc, text) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");

test("Run now inspects blockers, lists destination snapshots and highlights them in Snapshots", async () => {
  const calls = [];
  const view = setup(inventory, (action, payload) => {
    calls.push({ action, payload });
    if (action === "definitions") return [replication];
    if (action === "credentials") return [];
    if (action === "replication_preview")
      return {
        schema: 1,
        ready: false,
        definition_id: "r1",
        source_label: "apps",
        targets: [{ id: "local_b", type: "local", label: "/mnt/pool", available: true, fsid: "a", mountpoint: "/mnt/pool" }],
        blockers: [
          {
            code: "RECEIVER_PARENT_UNVERIFIED",
            message: "The destination holds snapshot copies that could not be verified.",
            target_id: "local_b",
            target_label: "/mnt/pool",
            fsid: "a",
            mountpoint: "/mnt/pool",
            snapshots: [{ uuid: "bad", name: ".btrfs-director/receives/local_b/btrd_r1.snap" }],
          },
        ],
      };
  });
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(button(view.doc, "Run now"));
  await flush();
  assert.equal(calls.filter((call) => call.action === "replication_preview").length, 1);
  assert.match(dialog(view.doc).textContent, /Inspect before running/);
  assert.match(dialog(view.doc).textContent, /could not be verified/);
  assert.match(dialog(view.doc).textContent, /btrd_r1\.snap/);
  assert.equal(button(dialog(view.doc), "Continue to review"), undefined);
  await click(button(dialog(view.doc), "Open destination Snapshots"));
  await flush();
  assert.equal(dialog(view.doc), null);
  const row = view.doc.querySelector('[data-snapshot-uuid="bad"]');
  assert.ok(row, "destination snapshot row is visible");
  assert.equal(row.dataset.highlight, "true");
  assert.match(row.textContent, /Blocks replication/);
  assert.equal(view.doc.activeElement, row, "focus lands on the highlighted blocker row");
  assert.equal(calls.some((call) => call.action === "definition_control" || call.action === "definition_review"), false);
  view.close();
});

test("Run now continues to the ordinary reviewed start only when no blockers exist", async () => {
  const calls = [];
  const view = setup(inventory, (action, payload) => {
    calls.push({ action, payload });
    if (action === "definitions") return [replication];
    if (action === "credentials") return [];
    if (action === "replication_preview")
      return {
        schema: 1,
        ready: true,
        definition_id: "r1",
        source_label: "apps",
        targets: [{ id: "local_b", type: "local", label: "/mnt/pool", available: true, fsid: "a", mountpoint: "/mnt/pool" }],
        blockers: [],
      };
  });
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(button(view.doc, "Run now"));
  await flush();
  assert.match(dialog(view.doc).textContent, /checks passed/);
  assert.ok(button(dialog(view.doc), "Continue to review"));
  await click(button(dialog(view.doc), "Continue to review"));
  await flush();
  assert.equal(dialog(view.doc).getAttribute("aria-label"), "Review run");
  assert.match(dialog(view.doc).textContent, /Review/);
  assert.equal(view.doc.activeElement?.hasAttribute("data-review-submit"), true, "focus moves to the review action inside the next dialog");
  assert.equal(calls.some((call) => call.action === "definition_review" || call.action === "definition_control"), false);
  view.close();
});


test("a writable blocker is explained instead of offering a dead Snapshots highlight", async () => {
  const writableInventory = inventoryWith([
    subvolume("apps", src),
    subvolume(".btrfs-director/receives/local_b/btrd_r1.snap", "bad-writable", { ro: false }),
  ]);
  const view = setup(writableInventory, (action) => {
    if (action === "definitions") return [replication];
    if (action === "credentials") return [];
    if (action === "replication_preview")
      return {
        schema: 1,
        ready: false,
        definition_id: "r1",
        source_label: "apps",
        targets: [{ id: "local_b", type: "local", label: "/mnt/pool", available: true, fsid: "a", mountpoint: "/mnt/pool" }],
        blockers: [
          {
            code: "RECEIVER_PARENT_UNVERIFIED",
            message: "The destination holds snapshot copies that could not be verified.",
            target_id: "local_b",
            target_label: "/mnt/pool",
            fsid: "a",
            mountpoint: "/mnt/pool",
            snapshots: [{ uuid: "bad-writable", name: ".btrfs-director/receives/local_b/btrd_r1.snap" }],
          },
        ],
      };
  });
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(button(view.doc, "Run now"));
  await flush();
  const card = dialog(view.doc);
  assert.match(card.textContent, /writable blocker cannot be removed from Snapshots/i);
  assert.equal(button(card, "Open destination Snapshots"), undefined);
  view.close();
});


test("Open destination Snapshots finds and focuses a blocker beyond the first page", async () => {
  const many = Array.from({ length: 60 }, (_, index) =>
    subvolume("snapshot-" + String(index).padStart(2, "0"), "s" + index, { ro: true }),
  );
  many.push(subvolume("zz-btrd_r1.snap", "blocker", { ro: true }));
  const big = inventoryWith([subvolume("apps", src), ...many]);
  const view = setup(big, (action) => {
    if (action === "definitions") return [replication];
    if (action === "credentials") return [];
    if (action === "replication_preview")
      return {
        schema: 1, ready: false, definition_id: "r1", source_label: "apps",
        targets: [{ id: "local_b", type: "local", label: "/mnt/pool", available: true, fsid: "a", mountpoint: "/mnt/pool" }],
        blockers: [{
          code: "RECEIVER_PARENT_UNVERIFIED",
          message: "The destination holds snapshot copies that could not be verified.",
          target_id: "local_b", target_label: "/mnt/pool", fsid: "a", mountpoint: "/mnt/pool",
          snapshots: [{ uuid: "blocker", name: "zz-btrd_r1.snap" }],
        }],
      };
  });
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(button(view.doc, "Run now"));
  await flush();
  await click(button(dialog(view.doc), "Open destination Snapshots"));
  await flush();
  const row = view.doc.querySelector('[data-snapshot-uuid="blocker"]');
  assert.ok(row, "blocker is shown on the page containing it");
  assert.equal(view.doc.activeElement, row, "highlighted row receives focus");
  assert.match(view.doc.querySelector(".btrd-snapshot-page")?.textContent || view.doc.body.textContent, /Page 2 of 2/);
  view.close();
});

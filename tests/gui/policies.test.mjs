// Snapshot Policies and Replication say what ZFS Director says about each definition.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  flush,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([
  subvolume("apps", "s"),
  subvolume("apps-old", "o", {
    ro: true,
    parent_uuid: "s",
    definition_id: "p1",
    managed: true,
  }),
]);
const timing = {
  frequency: "daily",
  hour: 3,
  minute: 0,
  interval: 15,
  weekday: 1,
  day: 1,
  month: 1,
  timezone: "UTC",
};
const policy = (id, extra = {}) => ({
  id,
  revision: 2,
  kind: "policy",
  name: "Apps daily",
  source,
  timing,
  retention: { daily: 7, weekly: 4, minimum_hours: 24 },
  cleanup: true,
  enabled: true,
  last_job: null,
  last_completed: null,
  ...extra,
});
async function page(label, rows, extra = () => undefined) {
  const context = setup(inventory, (action) =>
    action === "definitions" ? rows : extra(action),
  );
  await context.app.refresh();
  await nav(context.doc, label);
  return context;
}
const headings = (doc) =>
  [...doc.querySelectorAll(".btrd-protection-table th")].map(
    (node) => node.textContent,
  );
const cells = (doc, id) =>
  [...doc.querySelectorAll('tr[data-definition-id="' + id + '"] td')].map(
    (node) => node.textContent,
  );
const details = (doc) => {
  const list = doc.querySelector(".btrd-protection-inspector dl");
  return Object.fromEntries(
    [...list.querySelectorAll("dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling.textContent,
    ]),
  );
};

test("a policy row shows the schedule in words, the last run and its outcome", async () => {
  const { doc, close } = await page("Snapshot Policies", [
    policy("p1", {
      last_job: { id: "j", state: "failed", updated: 1766232000 },
    }),
    policy("p2", {
      name: "Hourly",
      cleanup: false,
      enabled: false,
      timing: { ...timing, frequency: "hourly", minute: 5 },
    }),
  ]);
  assert.deepEqual(headings(doc), [
    "Subvolume / policy",
    "Creation, retention & deletion",
    "Last execution",
    "Status",
  ]);
  const first = cells(doc, "p1");
  assert.match(first[0], /\/mnt\/pool\/apps/);
  assert.match(first[0], /Apps daily/);
  assert.match(first[1], /Daily at 03:00/);
  assert.match(first[1], /Retention: 7 days \(daily\), 4 weeks \(weekly\), at least 24 h/);
  assert.match(first[1], /Auto-delete: On/);
  assert.match(first[2], /2025|2026/);
  assert.match(first[3], /Failed/);
  assert.match(first[3], /Schedule: on/);
  const second = cells(doc, "p2");
  assert.match(second[1], /Hourly at :05/);
  assert.match(second[1], /Auto-delete: Off/);
  assert.equal(second[2], "No runs yet");
  assert.match(second[3], /Not run yet/);
  assert.match(second[3], /Schedule: paused/);
  const metric = [...doc.querySelectorAll(".btrd-protection-card")].find(
    (node) => node.textContent.startsWith("Needs attention"),
  );
  assert.equal(metric.querySelector("strong").textContent, "1");
  close();
});

test("policy details explain old snapshot deletion and name the last snapshot", async () => {
  const { doc, close } = await page("Snapshot Policies", [policy("p1")]);
  const shown = details(doc);
  assert.equal(shown["Snapshot creation"], "Daily at 03:00 · UTC");
  assert.match(
    shown["Old snapshot deletion"],
    /^On — delete snapshots outside 7 days \(daily\), 4 weeks \(weekly\), at least 24 h\./,
  );
  assert.equal(shown["Last run"], "No runs yet");
  assert.equal(shown["Last snapshot"], "apps-old");
  close();
});

test("deletion that is off or paused says so", async () => {
  const off = await page("Snapshot Policies", [
    policy("p1", { cleanup: false }),
  ]);
  assert.equal(
    details(off.doc)["Old snapshot deletion"],
    "Off — snapshots remain until you delete them.",
  );
  off.close();
  const paused = await page("Snapshot Policies", [
    policy("p1", { enabled: false }),
  ]);
  assert.equal(
    details(paused.doc)["Old snapshot deletion"],
    "Paused — no scheduled creation or deletion.",
  );
  paused.close();
});

test("external sources are listed read only", async () => {
  const { doc, close } = await page(
    "Snapshot Policies",
    [policy("p1")],
    (action) =>
      action === "external"
        ? {
            complete: true,
            records: [
              { path: "/etc/cron.d/snap", status: "active", reason: "cron" },
            ],
            blockers: [],
          }
        : undefined,
  );
  const block = doc.querySelector(".btrd-external");
  assert.equal(
    block.querySelector("summary").textContent,
    "External sources & ownership (1)",
  );
  assert.match(block.textContent, /\/etc\/cron\.d\/snap/);
  assert.equal(block.querySelector("button"), null);
  close();
});

test("replication shows destination, last verified copy and unknown lag", async () => {
  const replication = policy("r1", {
    kind: "replication",
    name: "Apps offsite",
    targets: [{ type: "local", ref: { fsid: "a" } }],
    last_job: { id: "j", state: "completed", updated: 1766232000 },
    last_completed: 1766232000,
  });
  const never = policy("r2", {
    kind: "replication",
    name: "Never",
    targets: [{ type: "ssh", credential_id: "nas" }],
  });
  const { doc, close } = await page("Replication", [replication, never], (action) =>
    action === "credentials" ? [{ id: "nas", name: "NAS", host: "192.0.2.7" }] : undefined,
  );
  assert.deepEqual(headings(doc), [
    "Job / source",
    "Destination",
    "Last verified",
    "Status",
  ]);
  const first = cells(doc, "r1");
  assert.match(first[0], /Apps offsite.*\/mnt\/pool\/apps · Daily at 03:00/);
  assert.match(first[1], /\/mnt\/pool.*Local/);
  assert.match(first[2], /20(25|26).*Lag: Unknown/);
  assert.match(cells(doc, "r2")[1], /NAS \(192\.0\.2\.7\).*Remote SSH/);
  assert.match(cells(doc, "r2")[2], /^UnknownLag: Unknown$/);
  const metric = [...doc.querySelectorAll(".btrd-protection-card")].find(
    (node) => node.textContent.startsWith("Verified complete"),
  );
  assert.equal(metric.querySelector("strong").textContent, "1");
  const shown = details(doc);
  assert.equal(shown["Checkpoint lag"], "Unknown");
  assert.ok(shown["Destination"] && shown["Last verified"] && shown["Status"]);
  assert.match(
    doc.querySelector(".btrd-protection-inspector").textContent,
    /Director never rolls back or overwrites the destination\./,
  );
  assert.match(
    doc.querySelector(".btrd-section").textContent,
    /A run is marked completed only after Director checks/,
  );
  const filter = doc.querySelector('select[aria-label="Filter definitions"]');
  assert.ok([...filter.options].some((o) => o.value === "attention"));
  close();
});

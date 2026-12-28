// Second UI review against ZFS Director: retention of finished jobs, readable
// outcomes, schedule wording, replication lag and Settings/Overview cleanup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  setup,
  nav,
  flush,
  click,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const source = subvolume("apps", "s").ref;
const at = (name, uuid, sec) =>
  subvolume(name, uuid, {
    ro: true,
    parent_uuid: "s",
    definition_id: "r1",
    managed: true,
    otime: { sec, nsec: 0 },
  });
const inventory = inventoryWith([
  subvolume("apps", "s"),
  at("apps-1", "v", 1766000000),
  at("apps-2", "w", 1766007200),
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
const definition = (id, extra = {}) => ({
  id,
  revision: 2,
  kind: "policy",
  name: "Apps daily",
  source,
  timing,
  retention: { daily: 7 },
  cleanup: true,
  enabled: true,
  last_job: null,
  last_completed: null,
  ...extra,
});
async function page(label, handler, inv = inventory) {
  const context = setup(inv, handler);
  await context.app.refresh();
  await nav(context.doc, label);
  return context;
}
const details = (doc) =>
  Object.fromEntries(
    [...doc.querySelectorAll(".btrd-protection-inspector dl dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling.textContent,
    ]),
  );
const jobsAnswer = (days) => ({
  total: 0,
  active: [],
  jobs: [],
  policy: { days },
});

test("the Jobs page states the configured retention of finished jobs", async () => {
  for (const [days, text] of [
    [7, "Finished jobs are deleted after 7 days. Change it in Settings."],
    [1, "Finished jobs are deleted after 1 day. Change it in Settings."],
    [0, "Finished jobs are kept until you delete them. Change it in Settings."],
  ]) {
    const { doc, close } = await page("Jobs", (action) =>
      action === "jobs" ? jobsAnswer(days) : undefined,
    );
    assert.ok(doc.querySelector(".btrd-section").textContent.includes(text));
    close();
  }
});

test("Settings reads and saves how long finished jobs are kept", async () => {
  const { doc, calls, close } = await page("Settings", (action, payload) => {
    if (action === "preferences") return { job_retention_days: 7 };
    if (action === "preferences_save") return payload;
  });
  const input = doc.querySelector('input[name="job_retention_days"]');
  assert.equal(input.value, "7");
  assert.match(
    input.closest(".btrd-general-settings").textContent,
    /Keep finished jobs \(days\).*0 keeps them until you delete them\./,
  );
  input.value = "30";
  await click(
    [...doc.querySelectorAll("button")].find(
      (node) => node.textContent === "Save job retention",
    ),
  );
  const sent = calls.find((call) => call.action === "preferences_save");
  assert.equal(sent.payload.job_retention_days, 30);
  assert.match(doc.body.textContent, /Job retention saved\./);
  close();
});

test("schedule rows use plain words for disabled and unavailable schedules", async () => {
  const next = { scheduled_at: 1766232000, timezone: "UTC" };
  const rows = [
    definition("p1", { enabled: false, schedule_reason: "DISABLED" }),
    definition("p2", {
      enabled: false,
      schedule_reason: "DISABLED",
      next_run: next,
    }),
    definition("p3", { next_run: next }),
    definition("p4", { schedule_reason: "TIMEZONE_UNAVAILABLE" }),
  ];
  const { doc, close } = await page("Snapshot Policies", (action) =>
    action === "definitions" ? rows : undefined,
  );
  const row = (id) => doc.querySelector('tr[data-definition-id="' + id + '"]');
  const select = async (id) => {
    await click(row(id));
    return details(doc)["Next run"];
  };
  assert.equal(await select("p1"), "Schedule is off");
  assert.equal(await select("p2"), "Schedule is off");
  assert.match(await select("p3"), /^20-12-2025, 12:00:00 · UTC$/);
  assert.equal(
    await select("p4"),
    "Unavailable: The time zone of this schedule is not available.",
  );
  assert.match(row("p1").textContent, /Schedule is off/);
  assert.match(row("p3").textContent, /Next run: 20-12-2025, 12:00:00 · UTC/);
  assert.doesNotMatch(
    doc.querySelector(".btrd-section").textContent,
    /Preview while disabled|DISABLED|TIMEZONE_UNAVAILABLE/,
  );
  close();
});

const replication = (verified) =>
  definition("r1", {
    kind: "replication",
    name: "Apps offsite",
    targets: [{ type: "local", ref: { fsid: "b" } }],
    last_completed: 1766000100,
    verified_sources: verified,
  });
async function lag(verified) {
  const context = await page("Replication", (action) =>
    action === "definitions" ? [replication(verified)] : undefined,
  );
  const shown = details(context.doc)["Checkpoint lag"];
  assert.ok(
    context.doc
      .querySelector('tr[data-definition-id="r1"]')
      .textContent.includes("Lag: " + shown),
  );
  context.close();
  return shown;
}

test("replication lag is the age gap between the newest and the verified snapshot", async () => {
  assert.equal(await lag([{ target_id: "t", uuid: "v" }]), "2 hours");
  assert.equal(await lag([{ target_id: "t", uuid: "w" }]), "0 seconds");
  assert.equal(
    await lag([
      { target_id: "t", uuid: "w" },
      { target_id: "u", uuid: "v" },
    ]),
    "2 hours",
  );
});

test("replication lag stays unknown without proof for every destination", async () => {
  assert.equal(await lag(undefined), "Unknown");
  assert.equal(await lag([]), "Unknown");
  assert.equal(
    await lag([
      { target_id: "t", uuid: "w" },
      { target_id: "u", uuid: null },
    ]),
    "Unknown",
  );
  assert.equal(await lag([{ target_id: "t", uuid: "gone" }]), "Unknown");
});

test("the details panel tags a Director definition as Managed", async () => {
  const { doc, close } = await page("Snapshot Policies", (action) =>
    action === "definitions" ? [definition("p1")] : undefined,
  );
  assert.equal(
    doc.querySelector(".btrd-protection-inspector-head .btrd-protection-badge").textContent,
    "Managed",
  );
  close();
});

test("Settings shows one card for SSH keys with Remove in the key row", async () => {
  const { doc, close } = await page("Settings", (action) =>
    action === "credentials"
      ? [{ id: "c1", name: "nas", host: "nas", port: 22, fingerprint: "F" }]
      : undefined,
  );
  const titles = [...doc.querySelectorAll(".btrd-card h3")].map(
    (node) => node.textContent,
  );
  assert.deepEqual(titles, [
    "SSH keys for remote replication",
    "Safety & diagnostics",
    "Compatibility & diagnostics",
  ]);
  const add = [...doc.querySelectorAll("button")].filter((node) =>
    /SSH credential/.test(node.textContent),
  );
  assert.deepEqual(
    add.map((node) => node.textContent),
    ["Add SSH credential"],
  );
  assert.ok(doc.querySelector(".btrd-ssh-key-head button"));
  close();
});

test("the filesystem chip capitalises its health", async () => {
  const { doc, app, close } = setup(inventory, (action) =>
    action === "overview"
      ? {
          timestamp: 1,
          filesystems: [
            { fsid: "a", mountpoint: "/mnt/pool", health: "healthy" },
          ],
          alerts: [],
          protection: [],
        }
      : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await flush(30);
  assert.equal(doc.querySelector(".btrd-pool-health").textContent, "Healthy");
  close();
});

test("Overview Status lists only problems and active work", async () => {
  const overview = {
    timestamp: 1766232000,
    filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "healthy" }],
    alerts: [],
    protection: [
      {
        id: "p1",
        name: "Good",
        kind: "policy",
        enabled: true,
        last_job: { id: "1", state: "completed", updated: 1766232000 },
      },
      {
        id: "p2",
        name: "Idle",
        kind: "policy",
        enabled: false,
        last_job: null,
      },
      {
        id: "p3",
        name: "Busy",
        kind: "replication",
        enabled: true,
        last_job: { id: "3", state: "running", updated: 1766232000 },
      },
      {
        id: "p4",
        name: "Broken",
        kind: "policy",
        enabled: true,
        last_job: { id: "4", state: "failed", updated: 1766232000 },
      },
    ],
  };
  const { doc, app, close } = setup(inventory, (action) =>
    action === "overview" ? overview : undefined,
  );
  await app.refresh();
  await flush(30);
  const status = doc.querySelector(".btrd-dashboard-summary").textContent;
  assert.match(status, /Replication Busy/);
  assert.match(status, /Snapshot policy Broken/);
  assert.doesNotMatch(status, /Snapshot policy (Good|Idle)/);
  close();
});

test("alerts and job errors are sentences; the code stays in details", async () => {
  const overview = {
    timestamp: 1766232000,
    filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "healthy" }],
    alerts: [
      {
        key: "r",
        code: "RECEIVER_UNAVAILABLE",
        message: "RECEIVER_UNAVAILABLE",
      },
    ],
    protection: [],
  };
  const first = setup(inventory, (action) =>
    action === "overview" ? overview : undefined,
  );
  await first.app.refresh();
  await flush(30);
  const status = first.doc.querySelector(
    ".btrd-dashboard-summary",
  ).textContent;
  assert.match(status, /The replication destination cannot be reached\./);
  assert.doesNotMatch(status, /RECEIVER_UNAVAILABLE/);
  first.close();

  const job = {
    id: "j1",
    type: "replication",
    state: "failed",
    definition_id: null,
    scope: { objects: [source], targets: [], exclusions: [] },
    payload: {},
    stages: [],
    created: 1766232000,
    updated: 1766232060,
    error: "READBACK_UNVERIFIED",
  };
  const second = await page("Jobs", (action) =>
    action === "jobs"
      ? { total: 1, active: [], jobs: [job], policy: { days: 7 } }
      : undefined,
  );
  const card = second.doc.querySelector(".btrd-job-details");
  assert.equal(
    card.querySelector("summary .btrd-error").textContent,
    "The result could not be verified after the operation. Check it before you retry.",
  );
  assert.doesNotMatch(
    card.querySelector("summary").textContent,
    /READBACK_UNVERIFIED/,
  );
  assert.match(
    card.querySelector(".btrd-job-body").textContent,
    /Error code: READBACK_UNVERIFIED/,
  );
  second.close();
});

test("every code the backend can report has its own sentence", async () => {
  const codes = new Set();
  const pattern =
    /(?:btrdFail\(|btrdOutcome\(false, ?|\['error'\] ?= ?|'code' ?=> ?|'reason' ?=> ?)'([A-Z][A-Z0-9_]+)'/g;
  for (const folder of ["src/include", "src/backend", "src/scripts"])
    for (const name of await readdir(folder))
      if (name.endsWith(".php"))
        for (const match of (
          await readFile(folder + "/" + name, "utf8")
        ).matchAll(pattern))
          codes.add(match[1]);
  assert.ok(codes.size > 150, String(codes.size));
  const { dom, close } = setup();
  const describe = dom.window.btrdDescribeCode;
  const unknown = [...codes]
    .filter((code) => !["VERIFIED", "SNAPSHOT_GROUP"].includes(code))
    .filter((code) => {
      const text = describe(code);
      return text === describe("SOMETHING_NEVER_DEFINED") || text === code;
    });
  assert.deepEqual(unknown, []);
  assert.equal(describe("Plain message."), "Plain message.");
  close();
});

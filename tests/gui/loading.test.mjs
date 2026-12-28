// Pages are drawn before their data arrives; late data never lands on another page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  setup,
  nav,
  click,
  flush,
  deferred,
  inventory,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const heading = (doc) => doc.querySelector(".btrd-section h2")?.textContent;
const holding = (name, gate) => (action) =>
  action === name ? gate.promise : undefined;

test("the shell is drawn before the inventory arrives", async () => {
  const gate = deferred();
  const { doc, app, close } = setup(inventory, holding("inventory", gate));
  const done = app.refresh();
  await flush();
  assert.ok(doc.querySelector('nav[aria-label="Plugin sections"]'));
  assert.equal(heading(doc), "Overview");
  assert.ok(doc.querySelector(".btrd-loading"));
  gate.resolve(inventory);
  await done;
  assert.equal(doc.querySelector(".btrd-section .btrd-loading"), null);
  close();
});

test("a failed first inventory replaces the loading state with an error", async () => {
  const { doc, app, close } = setup(inventory, (action) =>
    action === "inventory" ? Promise.reject(new Error("boom")) : undefined,
  );
  await app.refresh();
  assert.equal(doc.querySelector(".btrd-loading"), null);
  assert.match(doc.body.textContent, /Inventory could not be read/);
  close();
});

test("Overview draws Status and Storage filesystems before health arrives", async () => {
  const gate = deferred();
  const { doc, app, close } = setup(inventory, holding("overview", gate));
  const done = app.refresh();
  await flush();
  const status = doc.querySelector(".btrd-dashboard-summary");
  assert.match(status.textContent, /Loading filesystem health…/);
  const pools = doc.querySelector(".btrd-dashboard-pools");
  assert.match(pools.textContent, /\/mnt\/pool/);
  assert.match(pools.textContent, /Loading…/);
  gate.resolve({
    filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "healthy" }],
  });
  await done;
  assert.equal(doc.querySelectorAll(".btrd-dashboard-summary").length, 1);
  assert.doesNotMatch(doc.body.textContent, /Loading filesystem health…/);
  assert.match(
    doc.querySelector(".btrd-dashboard-pools").textContent,
    /Healthy/,
  );
  close();
});

test("health that arrives after leaving Overview does not draw into the next page", async () => {
  const gate = deferred();
  const { doc, app, close } = setup(inventory, holding("overview", gate));
  const done = app.refresh();
  await flush();
  await nav(doc, "Settings");
  gate.resolve({ filesystems: [] });
  await done;
  await flush();
  assert.equal(heading(doc), "Settings");
  assert.equal(doc.querySelector(".btrd-dashboard-summary"), null);
  close();
});

for (const [section, action, present] of [
  ["Jobs", "jobs", 'select[aria-label="Job status"]'],
  ["Snapshot Policies", "definitions", 'input[aria-label="Search definitions"]'],
  ["Replication", "definitions", 'input[aria-label="Search definitions"]'],
  ["Settings", "credentials", ".btrd-settings-integration"],
]) {
  test(section + " is drawn while its data loads and stays out of other pages", async () => {
    const gate = deferred();
    let holdNow = false;
    const { doc, app, close } = setup(inventory, (name) =>
      name === action && holdNow ? gate.promise : undefined,
    );
    await app.refresh();
    holdNow = true;
    await nav(doc, section);
    assert.ok(doc.querySelector(present), present);
    assert.ok(doc.querySelector(".btrd-section .btrd-loading"));
    await nav(doc, "Overview");
    const before = doc.querySelector(".btrd-section").innerHTML;
    gate.resolve(action === "jobs" ? { active: [], jobs: [], total: 0 } : []);
    await flush();
    assert.equal(heading(doc), "Overview");
    assert.equal(doc.querySelector(present), null);
    assert.equal(doc.querySelector(".btrd-section").innerHTML, before);
    close();
  });
}

test("the subvolume tree is drawn before health and quota arrive", async () => {
  const health = deferred();
  const quota = deferred();
  const { doc, app, close } = setup(inventory, (action) =>
    action === "overview"
      ? health.promise
      : action === "quota_state"
        ? quota.promise
        : undefined,
  );
  const done = app.refresh();
  await flush();
  await nav(doc, "Subvolumes");
  const node = doc.querySelector('[data-ref-uuid="b"]');
  assert.ok(node, "tree row");
  node.focus();
  health.resolve({
    filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "healthy" }],
  });
  quota.resolve({
    known: true,
    state: {
      enabled: true,
      consistent: true,
      rescan_running: false,
    },
    groups_included: true,
    groups: [{ id: "0/354", referenced: "4096", exclusive: "4096" }],
  });
  await done;
  await flush();
  assert.match(
    doc.querySelector('[data-ref-uuid="b"] small').textContent,
    /4 KiB/,
  );
  assert.match(
    doc.querySelector('[data-fs-chip="a"]').textContent,
    /Healthy/,
  );
  assert.equal(doc.activeElement.dataset.refUuid, "b", "focus kept");
  close();
});

test("Overview counts the subvolumes the tree shows", async () => {
  const counted = inventoryWith([
    subvolume("data", "b"),
    subvolume("data/snap1", "c", { ro: true, parent_uuid: "b" }),
    subvolume(".btrfs-director/state/abc", "d"),
    subvolume(".btrfs-director/receives/manual/copy", "e", {
      received_uuid: "b",
    }),
    subvolume(".btrfs-director/snapshots/p/s", "f", {
      ro: true,
      parent_uuid: "b",
    }),
  ]);
  const { doc, app, close } = setup(counted);
  await app.refresh();
  const card = [...doc.querySelectorAll(".btrd-dashboard-metric")].find(
    (node) => node.querySelector("span").textContent === "Subvolumes",
  );
  const overview = Number(card.querySelector("strong").textContent);
  await nav(doc, "Subvolumes");
  assert.equal(overview, doc.querySelectorAll("[data-ref-uuid]").length);
  assert.equal(overview, 2);
  close();
});

const jobsReply = (running) => ({ active: [], jobs: [], total: 0, running });
const jobsMetric = (doc) =>
  doc.querySelector(".btrd-metric-wide strong").textContent;

test("a hung jobs poll is aborted and retried without an error", async () => {
  let attempt = 0;
  const { doc, app, calls, close } = setup(
    inventory,
    (action) => {
      if (action !== "jobs") return undefined;
      attempt++;
      return attempt === 1 ? new Promise(() => {}) : jobsReply(2);
    },
    { jobsTimeout: 20 },
  );
  await app.refresh();
  const jobs = calls.filter((call) => call.action === "jobs");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].request.signal.aborted, true);
  assert.equal(jobs[1].request.signal.aborted, false);
  assert.equal(jobsMetric(doc), "2 jobs queued or running");
  close();
});

test("two hung jobs polls report the status as unavailable", async () => {
  const { doc, app, calls, close } = setup(
    inventory,
    (action) => (action === "jobs" ? new Promise(() => {}) : undefined),
    { jobsTimeout: 15 },
  );
  await app.refresh();
  assert.equal(calls.filter((call) => call.action === "jobs").length, 2);
  assert.equal(jobsMetric(doc), "Status unavailable");
  close();
});

test("a slow jobs poll does not hold back the page or overlap itself", async () => {
  const gate = deferred();
  const { doc, app, calls, close } = setup(inventory, holding("jobs", gate), {
    jobsTimeout: 5000,
  });
  const done = app.refresh();
  await flush();
  assert.match(
    doc.querySelector(".btrd-dashboard-pools").textContent,
    /\/mnt\/pool/,
  );
  assert.equal(jobsMetric(doc), "Loading…");
  const again = app.refresh();
  await flush();
  assert.equal(calls.filter((call) => call.action === "jobs").length, 1);
  gate.resolve(jobsReply(0));
  await Promise.all([done, again]);
  assert.equal(jobsMetric(doc), "No active jobs");
  close();
});

test("the jobs timeout does not cut off the inventory read", async () => {
  const { doc, app, close } = setup(
    inventory,
    (action) =>
      action === "inventory" ? flush(60).then(() => inventory) : undefined,
    { jobsTimeout: 10 },
  );
  await app.refresh();
  assert.match(
    doc.querySelector(".btrd-dashboard-pools").textContent,
    /\/mnt\/pool/,
  );
  close();
});

async function actionsOf(object) {
  const context = setup(inventoryWith([object]));
  await context.app.refresh();
  await nav(context.doc, "Subvolumes");
  await click(context.doc.querySelector('[data-ref-uuid="b"]'));
  await click(context.doc.querySelector('[data-tab="actions"]'));
  const list = [
    ...context.doc.querySelectorAll(".btrd-actions [data-action]"),
  ].map((node) => node.dataset.action);
  return { ...context, list };
}

test("Actions offers only the protection change that applies", async () => {
  const open = await actionsOf(subvolume("data", "b"));
  assert.ok(open.list.includes("protect"));
  assert.ok(!open.list.includes("unprotect"));
  open.close();
  const guarded = await actionsOf(
    subvolume("data", "b", { protected: true }),
  );
  assert.ok(guarded.list.includes("unprotect"));
  assert.ok(!guarded.list.includes("protect"));
  guarded.close();
});

test("Actions does not repeat the File Manager tab and names the editor", async () => {
  const context = await actionsOf(subvolume("data", "b"));
  assert.ok(!context.list.includes("files"));
  assert.equal(
    context.doc.querySelector(
      '.btrd-actions [data-action="properties"] .btrd-action-name',
    ).textContent,
    "Edit subvolume",
  );
  context.close();
});

test("the plugin page passes the abort signal to fetch", async () => {
  const page = await readFile("src/BTRFSDirector.page", "utf8");
  const line = page.split("\n").find((text) => text.startsWith("const api="));
  const seen = [];
  const fetch = async (url, init) => {
    seen.push(init.signal);
    return { ok: true, json: async () => ({ ok: true, result: {} }) };
  };
  const api = new Function(
    "csrf",
    "fetch",
    "URLSearchParams",
    line + "return api;",
  )("token", fetch, URLSearchParams);
  const abort = new AbortController();
  await api("jobs", {}, { signal: abort.signal });
  await api("inventory", {});
  assert.equal(seen[0], abort.signal);
  assert.equal(seen[1], undefined);
});

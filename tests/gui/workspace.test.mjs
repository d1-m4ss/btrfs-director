import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
const source = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
const flush = (ms = 8) => new Promise((resolve) => setTimeout(resolve, ms));
const rootRef = {
  kind: "filesystem",
  fsid: "a",
  subvol_id: "5",
  mount_identity: { mount_id: "1" },
};
const ref = {
  fsid: "a",
  uuid: "b",
  subvol_id: "256",
  path_token: "aG9tZQ",
  mount_identity: { mount_id: "1" },
};
const snapshotRef = {
  fsid: "a",
  uuid: "c",
  subvol_id: "257",
  path_token: "c25hcDE",
  mount_identity: { mount_id: "1" },
};
const inventory = {
  complete: true,
  mutable: true,
  timestamp: 1766232000,
  filesystems: [
    {
      fsid: "a",
      mountpoint: "/mnt/pool",
      ro: false,
      root_ref: rootRef,
      subvolumes: [
        {
          name: "data",
          ro: false,
          ref,
          generation: "10",
          otime: { sec: 1766000000, nsec: 0 },
          parent_uuid: null,
          received_uuid: null,
          protected: false,
          managed: false,
        },
        {
          name: "data/snap1",
          ro: true,
          ref: snapshotRef,
          generation: "11",
          otime: { sec: 1766232000, nsec: 500 },
          parent_uuid: "b",
          received_uuid: null,
          protected: true,
          managed: true,
          managed_kind: "snapshot",
          definition_id: "p1",
        },
      ],
    },
  ],
  capabilities: {
    snapshot: { available: true },
    delete: {
      available: false,
      reason: "Pinned platform verification required",
    },
    create: { available: true },
    quota: { available: true },
    readfile: { available: true },
    "property-set": { available: true },
    archive: { available: true },
    restore: { available: true },
    acl: { available: true },
    clone: { available: true },
    rename: { available: true },
    "scrub-cancel": {
      available: false,
      reason:
        "Kernel cancellation is filesystem-wide; Director cannot prove ownership against an external scrub",
    },
  },
};
function setup(inv = inventory, handler = null) {
  const dom = new JSDOM('<main id="btrfs-director"></main>', {
    url: "https://fixture.invalid",
    runScripts: "outside-only",
  });
  dom.window.eval(source);
  const calls = [];
  const api = async (action, payload) => {
    calls.push({ action, payload });
    if (handler) {
      const custom = await handler(action, payload, calls);
      if (custom !== undefined) return custom;
    }
    if (action === "inventory") return inv;
    if (action === "review") return { token: "review-token", scope: payload };
    if (action === "quota_state")
      return { known: false, reason: "QUOTA_STATE_UNKNOWN" };
    if (action === "definitions") return [];
    if (action === "credentials") return [];
    return {};
  };
  const root = dom.window.document.querySelector("#btrfs-director");
  const app = dom.window.btrdCreateWorkspace({ root, api, theme: "black" });
  return { dom, doc: dom.window.document, root, calls, app };
}
async function nav(doc, label) {
  const button = [
    ...doc.querySelectorAll('nav[aria-label="Plugin sections"] button'),
  ].find((node) => node.textContent.trim().replace(/ · \d+$/, "") === label);
  assert.ok(button, "nav " + label);
  button.click();
  await flush();
}
async function tab(doc, key) {
  const button = doc.querySelector('[data-tab="' + key + '"]');
  assert.ok(button, "tab " + key);
  assert.equal(button.disabled, false, "tab " + key + " disabled");
  button.click();
  await flush();
}
async function click(dom, node) {
  node.click();
  await flush();
}
async function showSnapshots(dom, doc) {
  const filter = doc.querySelector('select[aria-label="Filter subvolumes"]');
  filter.value = "snapshots";
  filter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await flush();
}
const allowed = {
  ...inventory,
  capabilities: { ...inventory.capabilities, delete: { available: true } },
};
test("policy rows show the next server-timezone slot, disabled preview and blocked schedule reason", async () => {
  const next = {
    scheduled_at: Date.parse("2026-10-23T03:15Z") / 1000,
    timezone: "Europe/Athens",
    key: "Europe/Athens:2026-10-23:daily",
  };
  const definitions = [
    {
      id: "p",
      name: "Enabled policy",
      kind: "policy",
      enabled: true,
      next_run: next,
      schedule_reason: null,
      timing: { timezone: "Europe/Athens" },
      retention: { daily: 7 },
    },
    {
      id: "d",
      name: "Disabled policy",
      kind: "policy",
      enabled: false,
      next_run: next,
      schedule_reason: "DISABLED",
    },
    {
      id: "b",
      name: "Blocked policy",
      kind: "policy",
      enabled: true,
      next_run: null,
      schedule_reason: "TIMEZONE_UNAVAILABLE",
    },
  ];
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "definitions" ? definitions : undefined,
  );
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  const rows = [...doc.querySelectorAll("tr[data-definition-id]")];
  assert.equal(rows.length, 3);
  assert.match(
    rows[0].textContent,
    /Next run: 23-10-2026, 06:15:00 · Europe\/Athens/,
  );
  assert.match(
    rows[1].textContent,
    /Schedule is off/,
  );
  assert.match(
    rows[2].textContent,
    /Next run: Unavailable: The time zone of this schedule is not available\./,
  );
  app.stop();
  dom.window.close();
});
test("new protection definitions use the server timezone returned by inventory", async () => {
  const { dom, doc, app } = setup({
    ...inventory,
    server_timezone: "Asia/Katmandu",
  });
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  const button = [...doc.querySelectorAll("button")].find(
    (node) => node.textContent === "New policy",
  );
  assert.ok(button);
  await click(dom, button);
  assert.equal(doc.querySelector("[name=timezone]").value, "Asia/Katmandu");
  app.stop();
  dom.window.close();
});
test("retention preview shows concrete Keep/Delete identities and blockers without a mutation control", async () => {
  const definition = {
    id: "policy",
    revision: 7,
    name: "Home retention",
    kind: "policy",
    enabled: false,
    timing: { timezone: "UTC" },
  };
  const plan = {
    keep: ["keep-uuid"],
    delete: [
      {
        ref: { uuid: "delete-uuid" },
        target_id: "backup",
        url: "/btrd/targets/backup/old-snapshot",
      },
    ],
    blocked: true,
    warnings: [],
    targets: [
      { id: "backup", reachable: false, code: "RECEIVER_UNAVAILABLE" },
      { id: "other", reachable: true, parent_known: false },
    ],
    decisions: {
      "snapshots/policy": {
        keep: ["keep-uuid"],
        reason:
          "Native candidates filtered by Director ownership and protections",
      },
    },
  };
  const { dom, doc, calls, app } = setup(inventory, (action) =>
    action === "definitions"
      ? [definition]
      : action === "retention_plan"
        ? plan
        : undefined,
  );
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  const preview = [...doc.querySelectorAll("button")].find(
    (node) => node.textContent === "Preview retention",
  );
  assert.ok(preview);
  await click(dom, preview);
  const dialog = doc.querySelector("[role=dialog]");
  assert.match(dialog.textContent, /Keep/);
  assert.match(dialog.textContent, /Delete/);
  assert.match(dialog.textContent, /keep-uuid/);
  assert.match(dialog.textContent, /delete-uuid/);
  assert.match(
    dialog.textContent,
    /Receiver backup: The replication destination cannot be reached\./,
  );
  assert.match(
    dialog.textContent,
    /Receiver other: No common parent snapshot is verified on this receiver\./,
  );
  assert.match(dialog.textContent, /blocked/i);
  assert.equal(
    calls.find((call) => call.action === "retention_plan").payload.id,
    "policy",
  );
  assert.equal(
    calls.find((call) => call.action === "retention_plan").payload.revision,
    7,
  );
  assert.equal(
    [...dialog.querySelectorAll("button")].some((node) =>
      /Confirm|Delete|Apply/.test(node.textContent),
    ),
    false,
  );
  assert.equal(
    calls.some((call) => call.action === "execute"),
    false,
  );
  app.stop();
  dom.window.close();
});
test("workspace renders Btrfs objects safely with disabled capability reasons and no ZFS actions", async () => {
  const { dom, doc, app } = setup();
  await app.refresh();
  assert.match(doc.body.textContent, /BTRFS Director/);
  assert.equal(doc.querySelector("img"), null);
  assert.equal(
    doc.querySelector('[data-ref-uuid="b"]'),
    null,
    "Overview stays a dashboard; the tree lives on Subvolumes",
  );
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-uuid="b"]'));
  await tab(doc, "actions");
  assert.match(
    doc.querySelector('[data-action="delete"]').title,
    /verification/,
  );
  assert.equal(doc.querySelector('[data-action="delete"]').disabled, true);
  assert.equal(doc.querySelector('[data-action="promote"]'), null);
  app.stop();
  dom.window.close();
});
test("snapshot request obtains review before confirm and never executes merely by opening form", async () => {
  const { dom, doc, calls, app } = setup();
  await app.refresh();
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-uuid="b"]'));
  await click(dom, doc.querySelector('[data-action="snapshot"]'));
  assert.equal(calls.filter((call) => call.action === "execute").length, 0);
  await click(dom, doc.querySelector("[data-review-submit]"));
  assert.equal(calls.filter((call) => call.action === "review").length, 1);
  assert.equal(calls.filter((call) => call.action === "execute").length, 0);
  await click(dom, doc.querySelector("[data-confirm]"));
  assert.equal(calls.filter((call) => call.action === "execute").length, 1);
  app.stop();
  dom.window.close();
});
test("empty filesystem is selectable for first subvolume and hides object-only actions", async () => {
  const fsref = {
    kind: "filesystem",
    fsid: "f",
    subvol_id: "5",
    mount_identity: { mount_id: "1" },
  };
  const { dom, doc, app } = setup({
    complete: true,
    mutable: true,
    timestamp: 1766232000,
    filesystems: [
      { fsid: "f", mountpoint: "/mnt/empty", subvolumes: [], root_ref: fsref },
    ],
    capabilities: { create: { available: true }, quota: { available: false } },
  });
  await app.refresh();
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-fsid="f"]'));
  await tab(doc, "actions");
  assert.equal(doc.querySelector('[data-action="create"]').disabled, false);
  assert.equal(doc.querySelector('[data-action="delete"]'), null);
  assert.match(doc.body.textContent, /ID 5/);
  app.stop();
  dom.window.close();
});
test("jobs renders old recovery separately from paginated completed history and reviews before acknowledging", async () => {
  const jobs = {
    active: [
      {
        id: "old-recovery",
        type: "restore",
        state: "recovery_required",
        stages: [],
      },
    ],
    jobs: [
      { id: "new-completed", type: "snapshot", state: "completed", stages: [] },
    ],
    total: 501,
  };
  const { dom, doc, calls, app } = setup(inventory, (action) =>
    action === "jobs"
      ? jobs
      : action === "recovery_review"
        ? { token: "once", summary: { resolution: "acknowledge-retained" } }
        : undefined,
  );
  await app.refresh();
  await nav(doc, "Jobs");
  assert.match(doc.body.textContent, /old-recovery/);
  assert.match(doc.body.textContent, /Page 1 \/ 51 · 501 total/);
  const review = [...doc.querySelectorAll("button")].find(
    (node) => node.textContent === "Review recovery",
  );
  assert.ok(review);
  await click(dom, review);
  assert.equal(
    calls.filter((call) => call.action === "recovery_resolve").length,
    0,
  );
  const confirm = [...doc.querySelectorAll("button")].find(
    (node) => node.textContent === "Confirm retained recovery",
  );
  assert.ok(confirm);
  await click(dom, confirm);
  assert.equal(
    calls.find((call) => call.action === "recovery_resolve").payload.token,
    "once",
  );
  app.stop();
  dom.window.close();
});
test("overview shows storage health and moves detailed capacity diagnostics into the filesystem detail", async () => {
  const overview = {
    timestamp: 1,
    filesystems: [
      {
        fsid: "a",
        mountpoint: "/mnt/pool",
        health: "warning",
        diagnostics: {
          spaces: [
            {
              kind: "Metadata",
              profile: "RAID1",
              total_bytes: "1000",
              used_bytes: "999",
            },
          ],
          devices: [
            {
              devid: "1",
              missing: true,
              errors: ["0", "1"],
              total_bytes: "1000",
              used_bytes: "999",
            },
          ],
          readonly: true,
          space_note:
            "Allocated logical space is not a sum of reclaimable snapshot sizes.",
        },
      },
    ],
    alerts: [],
    protection: [],
  };
  const { dom, doc, calls, app } = setup(inventory, (action) =>
    action === "overview" ? overview : undefined,
  );
  await app.refresh();
  assert.match(doc.body.textContent, /Health and space as of /);
  assert.equal(
    calls.some((call) => call.action === "quota_state"),
    false,
    "Overview does not add a quota row",
  );
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-fsid="a"]'));
  const body = doc.querySelector(".btrd-detail-body");
  assert.match(body.textContent, /Metadata/);
  assert.match(body.textContent, /RAID1/);
  assert.match(body.textContent, /MISSING/);
  assert.match(body.textContent, /Mounted read only/);
  assert.ok(
    body.querySelector('[title^="Allocated 1000 bytes"]'),
    "allocated bytes keep the raw value in a tooltip",
  );
  assert.ok(
    body.querySelector('[title="999 bytes"]'),
    "used bytes keep the raw value in a tooltip",
  );
  app.stop();
  dom.window.close();
});
test("a delayed inventory refresh preserves an open form, its input and focus", async () => {
  let finish,
    requests = 0;
  const { dom, doc, app } = setup(inventory, async (action) => {
    if (action === "inventory") {
      requests++;
      if (requests > 1)
        return new Promise((resolve) => {
          finish = resolve;
        });
    }
    return undefined;
  });
  await app.refresh();
  const pending = app.refresh();
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-uuid="b"]'));
  await tab(doc, "actions");
  await click(dom, doc.querySelector('[data-action="create"]'));
  const modal = doc.querySelector("[role=dialog]"),
    input = modal.querySelector("[name=name]");
  input.value = "unfinished subvolume";
  input.focus();
  finish(inventory);
  await pending;
  await flush();
  assert.equal(doc.querySelector("[role=dialog]"), modal);
  assert.equal(input.value, "unfinished subvolume");
  assert.equal(doc.activeElement, input);
  assert.ok(modal.querySelector("[data-review-submit]"));
  app.stop();
  dom.window.close();
});
test("a running scrub is cancelled from Jobs like any other job", async () => {
  const current = {
    ...inventory,
    capabilities: {
      ...inventory.capabilities,
      "scrub-cancel": { available: true, reason: "" },
    },
  };
  const jobs = {
    active: [
      { id: "active-scrub", type: "scrub-start", state: "running" },
      { id: "queued-scrub", type: "scrub-start", state: "queued", waiting_for: "the balance of /mnt/pool" },
      { id: "ordinary", type: "snapshot", state: "running" },
    ],
    jobs: [],
    total: 0,
  };
  const { dom, doc, app } = setup(current, (action) =>
    action === "jobs" ? jobs : undefined,
  );
  await app.refresh();
  await nav(doc, "Jobs");
  const cards = [...doc.querySelectorAll(".btrd-job")];
  const cancel = (id) =>
    [
      ...cards
        .find((card) => card.textContent.includes(id))
        .querySelectorAll("button"),
    ].find((node) => node.textContent === "Cancel owned job");
  assert.equal(cancel("active-scrub").disabled, false);
  assert.equal(cancel("queued-scrub").disabled, false);
  assert.equal(cancel("ordinary").disabled, false);
  assert.ok(
    cards.find((card) => card.textContent.includes("queued-scrub")).textContent
      .includes("Waiting for the balance of /mnt/pool. Cancel owned job removes it from the queue."),
    "a queued job says what it waits for and how to get out",
  );
  app.stop();
  dom.window.close();
});
test("theme selection updates root theme and palette and survives a reload preference", async () => {
  const { dom, doc, root, app } = setup();
  await app.refresh();
  assert.equal(root.dataset.theme, "black");
  assert.equal(root.dataset.palette, "black");
  const select = doc.querySelector('select[aria-label="Workspace theme"]');
  assert.ok(select);
  const labels = [...select.options].map((option) => option.textContent);
  assert.deepEqual(labels, [
    "Unraid (auto)",
    "Black",
    "Gray",
    "White",
    "Azure",
  ]);
  assert.deepEqual(
    [...select.options].map((option) => option.value),
    ["auto", "black", "gray", "white", "azure"],
  );
  select.value = "white";
  select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(root.dataset.theme, "white");
  assert.equal(root.dataset.palette, "white");
  assert.equal(dom.window.localStorage.getItem("btrd.theme"), "white");
  select.value = "auto";
  select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(root.dataset.theme, "auto");
  assert.ok(["black", "white"].includes(root.dataset.palette));
  app.stop();
  dom.window.close();
});
test("snapshots tab is a table with otime creation dates, qgroup sizes only when consistent and bulk delete review", async () => {
  const definitions = [
    {
      id: "p1",
      name: "Nightly",
      kind: "policy",
      enabled: true,
      revision: 2,
      timing: { timezone: "UTC" },
    },
  ];
  const quota = {
    known: true,
    state: { enabled: true, consistent: true, rescan_running: false },
    groups_included: true,
    groups: [
      {
        id: "0/257",
        referenced: "1073741824",
        exclusive: "536870912",
        max_referenced: null,
        max_exclusive: null,
      },
    ],
  };
  const { dom, doc, calls, app } = setup(allowed, (action) =>
    action === "definitions"
      ? definitions
      : action === "quota_state"
        ? quota
        : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "snapshots");
  const table = doc.querySelector(".btrd-snapshot-table");
  assert.ok(table);
  assert.match(table.textContent, /Snapshots for \/mnt\/pool/);
  const row = table.querySelector('tr[data-snapshot-uuid="c"]');
  assert.ok(row);
  assert.match(row.textContent, /data\/snap1/);
  assert.match(row.textContent, /1 GiB/);
  assert.ok(row.querySelector('[title="1073741824 bytes"]'));
  assert.match(row.textContent, /Managed/);
  assert.match(row.textContent, /Retention: Nightly/);
  assert.match(row.textContent, /Parent: b/);
  const created = row.children[7].textContent;
  assert.match(created, /\d{2}-\d{2}-\d{4},.*\d{2}:\d{2}:\d{2}/s);
  assert.notEqual(created, "—");
  assert.equal(
    calls.filter((call) => call.action === "quota_state").length,
    1,
    "one quota_state call per filesystem, not per snapshot",
  );
  const check = row.querySelector("input[type=checkbox]");
  check.checked = true;
  check.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  const destroy = [...doc.querySelectorAll("button")].find(
    (node) => node.textContent === "Delete selected snapshots",
  );
  assert.equal(destroy.disabled, false);
  await click(dom, destroy);
  await click(dom, doc.querySelector("[data-review-submit]"));
  const confirm = doc.querySelector("[data-confirm]");
  assert.ok(confirm);
  assert.ok(confirm.classList.contains("btrd-danger"));
  await click(dom, confirm);
  const reviewCall = calls.find(
    (call) => call.action === "review" && call.payload.action === "delete-snapshots",
  );
  assert.ok(reviewCall);
  assert.deepEqual([...reviewCall.payload.snapshot_uuids], ["c"]);
  assert.equal(reviewCall.payload.explicit_foreign, false);
  const executeCall = calls.find(
    (call) => call.action === "execute" && call.payload.action === "delete-snapshots",
  );
  assert.ok(executeCall);
  assert.equal(executeCall.payload.payload.action, "delete-snapshots");
  app.stop();
  dom.window.close();
});
test("snapshot sizes stay unknown with one explanatory line when quota accounting is unavailable", async () => {
  const quota = {
    known: true,
    state: { enabled: false, consistent: true, rescan_running: false },
    groups_included: false,
  };
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "quota_state" ? quota : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "snapshots");
  const row = doc.querySelector('tr[data-snapshot-uuid="c"]');
  assert.ok(row);
  assert.equal(row.children[2].textContent.trim(), "—");
  assert.equal(row.children[3].textContent.trim(), "—");
  assert.match(
    doc.querySelector(".btrd-snapshot-size-note").textContent,
    /Quota accounting is disabled/,
  );
  app.stop();
  dom.window.close();
});
test("file manager shows ZFS-style controls, keeps selection across folders/pages and excludes nested subvolumes", async () => {
  const entries = [
    {
      path_token: "ZGly",
      name: "docs",
      type: "directory",
      size: 4096,
      mtime: 1766232000,
      mode: 16877,
      uid: 0,
      gid: 0,
      boundary: false,
    },
    {
      path_token: "ZmlsZQ",
      name: "hello.txt",
      type: "file",
      size: 15,
      mtime: 1766232000,
      mode: 33188,
      uid: 0,
      gid: 0,
      boundary: false,
    },
    {
      path_token: "bmVzdA",
      name: "nested",
      type: "directory",
      size: 0,
      mtime: 1766232000,
      mode: 16877,
      uid: 0,
      gid: 0,
      boundary: true,
    },
  ];
  const { dom, doc, calls, app } = setup(inventory, (action, payload) => {
    if (action === "files") {
      const path = payload.path_token || "";
      return {
        entries,
        total: 3,
        offset: 0,
        limit: 100,
        display_path: path === "ZGly" ? "/docs" : "/",
        parent_token: "",
      };
    }
    if (action === "execute")
      return {
        job: {
          id: "j1",
          type: "archive",
          state: "completed",
          stages: [{ name: "result", evidence: { artifact_id: "artifact-1" } }],
        },
      };
    return undefined;
  });
  await app.refresh();
  await nav(doc, "Subvolumes");
  await showSnapshots(dom, doc);
  await click(dom, doc.querySelector('[data-ref-uuid="c"]'));
  await click(dom, doc.querySelector('[data-action="files"]'));
  const dialog = doc.querySelector(
    '[role=dialog][aria-label="Snapshot File Manager"]',
  );
  assert.ok(dialog);
  assert.match(
    dialog.textContent,
    /Read-only snapshot · Select files to download or restore\./,
  );
  assert.match(dialog.textContent, /Nested subvolume — excluded/);
  assert.equal(
    dialog
      .querySelector('input[placeholder="Filter names..."]')
      .getAttribute("aria-label"),
    "Filter names",
  );
  assert.deepEqual(
    [...dialog.querySelectorAll('select[aria-label="Sort files"] option')].map(
      (option) => option.textContent,
    ),
    [
      "Name A–Z",
      "Name Z–A",
      "Largest first",
      "Smallest first",
      "Newest first",
      "Oldest first",
    ],
  );
  assert.deepEqual(
    [...dialog.querySelectorAll('select[aria-label="File types"] option')].map(
      (option) => option.textContent,
    ),
    ["All types", "Files only", "Folders only"],
  );
  assert.match(
    dialog.querySelector(".btrd-explorer-footer").textContent,
    /Selection persists across folders and pages · Restores require a separate preview and confirmation\./,
  );
  const first = entries[0];
  const fileCall = calls.filter((call) => call.action === "files").at(-1);
  assert.deepEqual(
    {
      offset: fileCall.payload.offset,
      limit: fileCall.payload.limit,
      type: fileCall.payload.type,
      sort: fileCall.payload.sort,
      direction: fileCall.payload.direction,
      hidden: fileCall.payload.hidden,
    },
    { offset: 0, limit: 100, type: "all", sort: "name", direction: "asc", hidden: false },
  );
  assert.equal(
    dialog.querySelector('select[aria-label="File types"]').value,
    "all",
  );
  assert.ok(!dialog.querySelector('button[aria-label="Select nested"]'));
  const selectButton = [...dialog.querySelectorAll("button")].find(
    (node) => node.textContent === "Select page",
  );
  await click(dom, selectButton);
  assert.equal(
    dialog.querySelector(".btrd-selected-counter").textContent,
    "Selected: 2 items",
  );
  const nameButton = [...dialog.querySelectorAll("button")].find(
    (node) => node.textContent === "hello.txt",
  );
  await click(dom, nameButton);
  assert.equal(
    calls.some(
      (call) =>
        call.action === "download" && call.payload.path_token === "ZmlsZQ",
    ),
    true,
  );
  const dirButton = [...dialog.querySelectorAll("button")].find(
    (node) => node.textContent === "docs",
  );
  await click(dom, dirButton);
  await flush(20);
  assert.equal(
    calls.filter((call) => call.action === "files").at(-1).payload.path_token,
    "ZGly",
  );
  assert.equal(
    dialog.querySelector(".btrd-selected-counter").textContent,
    "Selected: 2 items",
  );
  const sortSelect = dialog.querySelector('select[aria-label="Sort files"]');
  sortSelect.value = "size:desc";
  sortSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await flush(20);
  assert.equal(
    calls.filter((call) => call.action === "files").at(-1).payload.sort,
    "size",
  );
  assert.equal(
    calls.filter((call) => call.action === "files").at(-1).payload.direction,
    "desc",
  );
  const filterInput = dialog.querySelector('input[aria-label="Filter names"]');
  filterInput.value = "hel";
  filterInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  await flush(220);
  assert.equal(
    calls.filter((call) => call.action === "files").at(-1).payload.search,
    "hel",
  );
  const zip = [...dialog.querySelectorAll("button")].find(
    (node) => node.textContent === "Prepare ZIP",
  );
  await click(dom, zip);
  await click(dom, doc.querySelector("[data-review-submit]"));
  await click(dom, doc.querySelector("[data-confirm]"));
  const archiveReview = calls.find(
    (call) => call.action === "review" && call.payload.action === "archive",
  );
  assert.deepEqual([...archiveReview.payload.selection.path_tokens], [
    "ZGly",
    "ZmlsZQ",
  ]);
  assert.match(
    dialog.querySelector(".btrd-explorer-jobs").textContent,
    /ZIP · Completed/,
  );
  assert.equal(
    [...dialog.querySelectorAll("button")].find(
      (node) => node.textContent === "Download",
    ).hidden,
    false,
  );
  app.stop();
  dom.window.close();
});
test("quota modal shows statuses, blocks unavailable actions and reviews the selected action", async () => {
  const disabled = {
    known: true,
    state: { enabled: false, consistent: true, rescan_running: false },
    groups_included: false,
  };
  const { dom, doc, calls, app } = setup(inventory, (action) =>
    action === "quota_state" ? disabled : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "actions");
  await click(dom, doc.querySelector('[data-action="quota"]'));
  await flush(20);
  const dialog = doc.querySelector("[role=dialog]");
  assert.ok(dialog);
  assert.match(
    dialog.textContent,
    /Quota accounting is disabled for this filesystem\./,
  );
  const actionSelect = dialog.querySelector("[name=quota_action]");
  const options = [...actionSelect.options];
  assert.equal(
    options.find((option) => option.value === "enable").disabled,
    false,
  );
  assert.equal(
    options.find((option) => option.value === "rescan").disabled,
    true,
  );
  assert.equal(
    options.find((option) => option.value === "limit").disabled,
    true,
  );
  actionSelect.value = "enable";
  actionSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await click(dom, dialog.querySelector("[data-review-submit]"));
  assert.match(dialog.textContent, /Enable accounting for entire filesystem/);
  await click(dom, dialog.querySelector("[data-confirm]"));
  const execute = calls.find((call) => call.action === "execute");
  assert.equal(execute.payload.action, "quota");
  assert.equal(execute.payload.payload.quota_action, "enable");
  app.stop();
  dom.window.close();
});
test("quota modal lists qgroups only when accounting is enabled and consistent", async () => {
  const consistent = {
    known: true,
    state: { enabled: true, consistent: true, rescan_running: false },
    groups_included: true,
    groups: [
      {
        id: "0/257",
        referenced: "123456",
        exclusive: "4096",
        max_referenced: null,
        max_exclusive: "1073741824",
      },
    ],
  };
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "quota_state" ? consistent : undefined,
  );
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "actions");
  await click(dom, doc.querySelector('[data-action="quota"]'));
  await flush(20);
  const dialog = doc.querySelector("[role=dialog]");
  assert.match(
    dialog.textContent,
    /Quota accounting is enabled and consistent\./,
  );
  assert.match(dialog.textContent, /0\/257/);
  assert.equal(dialog.querySelector('td[title="1073741824 bytes"]').textContent, "1 GiB");
  assert.match(dialog.textContent, /none/);
  assert.match(dialog.textContent, /Qgroup counters are not additive/);
  app.stop();
  dom.window.close();
});
test("settings screen lists pinned SSH credentials and has no compact layout switch", async () => {
  const credentials = [
    {
      id: "cred1",
      name: "backup",
      host: "192.0.2.9",
      port: 22,
      fingerprint: "SHA256:abc",
    },
  ];
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "credentials" ? credentials : undefined,
  );
  await app.refresh();
  await nav(doc, "Settings");
  const body = doc.querySelector(".btrd-section");
  assert.match(body.textContent, /SSH keys for remote replication/);
  assert.match(body.textContent, /backup/);
  assert.match(body.textContent, /192\.0\.2\.9/);
  assert.match(body.textContent, /SHA256:abc/);
  assert.doesNotMatch(body.textContent, /Compact/);
  const add = [...body.querySelectorAll("button")].find(
    (node) => node.textContent === "Add SSH credential",
  );
  assert.ok(add);
  await click(dom, add);
  assert.ok(
    doc.querySelector('[role=dialog][aria-label="Pinned SSH credentials"]'),
  );
  app.stop();
  dom.window.close();
});

test("auto theme follows the Unraid host palette when present and explicit themes never follow", async () => {
  const dom = new JSDOM('<main id="btrfs-director"></main>', { url: "https://fixture.invalid", runScripts: "outside-only" });
  dom.window.eval(source);
  const api = async (action) => action === "inventory" ? inventory : {};
  const root = dom.window.document.querySelector("#btrfs-director");
  const app = dom.window.btrdCreateWorkspace({ root, api, theme: "auto", hostTheme: "white" });
  await app.refresh();
  assert.equal(root.dataset.theme, "auto");
  assert.equal(root.dataset.palette, "white");
  assert.equal(root.dataset.followHost, "true");
  const select = root.querySelector('select[aria-label="Workspace theme"]');
  select.value = "black";
  select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(root.dataset.palette, "black");
  assert.equal(root.dataset.followHost, "false");
  app.stop();
  dom.window.close();
});

test("snapshots table separates Protection and Retention columns and marks the creation date", async () => {
  const definitions = [{ id: "p1", name: "Nightly", kind: "policy", enabled: true, revision: 2, timing: { timezone: "UTC" } }];
  const quota = { known: true, state: { enabled: true, consistent: true, rescan_running: false }, groups_included: true, groups: [{ id: "0/257", referenced: "1073741824", exclusive: "536870912", max_referenced: null, max_exclusive: null }] };
  const { dom, doc, app } = setup(inventory, (action) => action === "definitions" ? definitions : action === "quota_state" ? quota : undefined);
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "snapshots");
  const row = doc.querySelector('tr[data-snapshot-uuid="c"]');
  assert.ok(row);
  assert.equal(row.children[5].dataset.label, "Protection");
  assert.match(row.children[5].textContent, /Protected/);
  assert.match(row.children[5].textContent, /Managed/);
  assert.equal(row.children[6].dataset.label, "Retention");
  assert.match(row.children[6].textContent, /Retention: Nightly/);
  assert.equal(row.children[7].dataset.label, "Creation Date");
  assert.equal(row.children.length, 9);
  app.stop();
  dom.window.close();
});

test("policy inspector supports Inspect and a reviewed Remove policy", async () => {
  const definition = { id: "p1", revision: 3, kind: "policy", name: "Nightly", enabled: false, source: ref, timing: { timezone: "UTC" }, retention: { daily: 7 }, template: "custom", cleanup: false };
  const { dom, doc, calls, app } = setup(inventory, (action, payload) => {
    if (action === "definitions") return [definition];
    if (action === "definition_inspect") return { definition: { ...definition, next_run: null, schedule_reason: "DISABLED" } };
    if (action === "definition_review") return { token: "review-token" };
    if (action === "definition_control") return { id: payload.id, deleted: true };
    return undefined;
  });
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  await click(dom, [...doc.querySelectorAll("button")].find((node) => node.textContent === "Inspect"));
  let dialog = doc.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.match(dialog.textContent, /Snapshot policy details/);
  assert.match(dialog.textContent, /Source/);
  assert.match(dialog.textContent, /Targets/);
  assert.doesNotMatch(dialog.textContent, /Configuration & ownership/);
  assert.equal(dialog.querySelector("pre"), null);
  assert.equal(calls.find((call) => call.action === "definition_inspect").payload.id, "p1");
  await click(dom, [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Close"));
  await click(dom, [...doc.querySelectorAll("button")].find((node) => node.textContent === "Remove policy"));
  dialog = doc.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.match(dialog.textContent, /Are you sure you want to remove this policy\?/);
  await click(dom, dialog.querySelector("[data-review-submit]"));
  const confirm = dialog.querySelector("[data-confirm]");
  assert.ok(confirm.classList.contains("btrd-danger"));
  assert.ok(confirm.hasAttribute("data-confirm-operation"));
  await click(dom, confirm);
  const control = calls.find((call) => call.action === "definition_control");
  assert.equal(control.payload.action, "delete");
  assert.equal(control.payload.id, "p1");
  app.stop();
  dom.window.close();
});

test("file manager toggles hidden files, shows a Details (+N) job list and restores inline with confirm", async () => {
  const entries = [
    { path_token: "ZmlsZQ", name: "release-notes.txt", type: "file", size: 6144, mtime: 1766232000, mode: 33188, uid: 0, gid: 0, boundary: false },
    { path_token: "LmhpZGRlbg", name: ".hidden", type: "file", size: 1, mtime: 1766232000, mode: 33188, uid: 0, gid: 0, boundary: false },
  ];
  let jobSeq = 0;
  const { dom, doc, calls, app } = setup(inventory, (action, payload) => {
    if (action === "files") return { entries, total: entries.length, offset: 0, limit: 100, display_path: "/", parent_token: "" };
    if (action === "review") {
      if (payload.action === "restore") return { token: "restore-token", summary: { schema: 1, selection: ["release-notes.txt"], bytes: 6144, conflicts: [], entries: [] } };
      return { token: "archive-token", summary: { files: 1, directories: 0, estimated_bytes: 6144, exclusions: [], max_bytes: 536870912 } };
    }
    if (action === "execute") {
      jobSeq++;
      const actionName = payload.action;
      return { job: { id: "j-" + actionName + "-" + jobSeq, type: actionName, state: "completed", stages: actionName === "archive" ? [{ name: "result", evidence: { artifact_id: "artifact-" + jobSeq } }] : [] } };
    }
    return undefined;
  });
  await app.refresh();
  await nav(doc, "Subvolumes");
  await showSnapshots(dom, doc);
  await click(dom, doc.querySelector('[data-ref-uuid="c"]'));
  await click(dom, doc.querySelector('[data-action="files"]'));
  const dialog = doc.querySelector('[role="dialog"][aria-label="Snapshot File Manager"]');
  assert.ok(dialog);
  assert.equal(dialog.querySelector("button.btrd-explorer-hidden").getAttribute("aria-pressed"), "false");
  await click(dom, dialog.querySelector("button.btrd-explorer-hidden"));
  assert.equal(dialog.querySelector("button.btrd-explorer-hidden").getAttribute("aria-pressed"), "true");
  assert.equal(calls.filter((call) => call.action === "files").at(-1).payload.hidden, true);
  const check = dialog.querySelector('input[type="checkbox"][aria-label="Select release-notes.txt"]');
  check.checked = true;
  check.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await click(dom, [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Prepare ZIP"));
  await click(dom, doc.querySelector("[data-review-submit]"));
  await click(dom, doc.querySelector("[data-confirm]"));
  await click(dom, [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Prepare ZIP"));
  await click(dom, doc.querySelector("[data-review-submit]"));
  await click(dom, doc.querySelector("[data-confirm]"));
  assert.match(dialog.querySelector(".btrd-explorer-jobs-details > summary").textContent, /Details \(\+1\)/);
  assert.equal(dialog.querySelectorAll(".btrd-explorer-job").length, 2);
  await click(dom, [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Restore files"));
  assert.ok(dialog.textContent.includes("Restore selected files"));
  assert.equal(doc.querySelectorAll('[role="dialog"]').length, 1);
  assert.deepEqual([...dialog.querySelectorAll(".btrd-explorer-restore-fields select")[0].options].map((option) => option.textContent), ["/mnt/pool/data"]);
  await click(dom, [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Review restore"));
  const panel = dialog.querySelector(".btrd-restore-review");
  assert.ok(panel);
  assert.match(panel.textContent, /Review restore/);
  assert.match(panel.textContent, /Destination: \/mnt\/pool\/data/);
  assert.match(panel.textContent, /release-notes\.txt/);
  assert.match(panel.textContent, /No current files will be replaced\./);
  const start = panel.querySelector("[data-start-restore]");
  assert.equal(start.disabled, true);
  const confirmBox = panel.querySelector('input[type="checkbox"]');
  confirmBox.checked = true;
  confirmBox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(start.disabled, false);
  await click(dom, start);
  const restoreReview = calls.find((call) => call.action === "review" && call.payload.action === "restore");
  assert.equal(restoreReview.payload.mode, "new-only");
  assert.equal(restoreReview.payload.destination.uuid, "b");
  assert.match(restoreReview.payload.name, /^restored-\d{4}-\d{2}-\d{2}$/);
  assert.equal(calls.find((call) => call.action === "execute" && call.payload.action === "restore").payload.token, "restore-token");
  assert.match(dialog.querySelector(".btrd-explorer-jobs").textContent, /Restore · Completed/);
  app.stop();
  dom.window.close();
});

// The text of a button, without the symbol a snapshot operation carries before it.
const button = (scope, text) =>
  [...scope.querySelectorAll("button")].find(
    (node) =>
      node.textContent.slice(node.querySelector(".btrd-operation-icon")?.textContent.length || 0) === text,
  );
const b64 = (text) => Buffer.from(text).toString("base64url");
const mount = { mount_id: "1", root_token: b64("/mnt/pool") };
const row = (uuid, name, extra = {}) => ({
  name,
  ro: false,
  ref: { fsid: "a", uuid, subvol_id: String(300 + uuid.charCodeAt(0)), path_token: b64(name), mount_identity: mount },
  generation: "1",
  parent_uuid: null,
  received_uuid: null,
  protected: false,
  managed: false,
  protection_known: true,
  ...extra,
});
const nested = {
  ...allowed,
  filesystems: [
    {
      ...inventory.filesystems[0],
      subvolumes: [
        row("p", "apps"),
        row("q", "apps/db"),
        row("r", "apps/db/wal"),
        row("s", "media"),
        row("t", "apps/db-snap", { ro: true, parent_uuid: "q" }),
        row("u", "apps/frozen", { ro: true }),
      ],
    },
  ],
};

test("subvolume tree nests children under their parent and collapses like ZFS Director", async () => {
  const { dom, doc, app } = setup(nested);
  await app.refresh();
  await nav(doc, "Subvolumes");
  const names = () => [...doc.querySelectorAll("[data-ref-uuid] .btrd-node-label")].map((node) => node.textContent);
  const indent = (uuid) => doc.querySelector('[data-ref-uuid="' + uuid + '"]').parentElement.style.paddingLeft;
  assert.deepEqual(names(), ["apps", "db", "wal", "frozen", "media"], "All objects holds user read-only subvolumes, never snapshots");
  assert.deepEqual([indent("p"), indent("q"), indent("r")], ["18px", "36px", "54px"]);
  await click(dom, doc.querySelector('[data-tree-toggle="p"]'));
  assert.deepEqual(names(), ["apps", "media"]);
  assert.equal(doc.querySelector('[data-tree-toggle="p"]').getAttribute("aria-expanded"), "false");
  const search = doc.querySelector('input[aria-label="Search subvolumes"]');
  search.value = "wal";
  search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  await flush();
  assert.deepEqual(names(), ["apps", "db", "wal"], "search shows the ancestors of a match");
  search.value = "";
  search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  await flush();
  await click(dom, doc.querySelector("[data-ref-fsid]").parentElement.querySelector("[data-tree-toggle]"));
  assert.deepEqual(names(), [], "the filesystem row collapses its tree like a ZFS pool");
  app.stop();
  dom.window.close();
});

test("nine days of hourly snapshots leave the user subvolumes on the first tree page", async () => {
  const hourly = Array.from({ length: 216 }, (_, n) =>
    row("h" + n, ".btrfs-director/snapshots/p1/apps-" + String(n).padStart(3, "0"), { ro: true, parent_uuid: "p", managed: true, managed_kind: "snapshot" }),
  );
  // A replica received into the Director namespace and a manual snapshot beside its source are snapshots too.
  const others = [
    row("v", ".btrfs-director/receives/replica", { ro: true, received_uuid: "x" }),
    row("w", "apps-before-update", { ro: true, parent_uuid: "p" }),
    row("p", "apps"),
    row("s", "media"),
  ];
  const { dom, doc, app } = setup({ ...nested, filesystems: [{ ...inventory.filesystems[0], subvolumes: [...hourly, ...others] }] });
  await app.refresh();
  await nav(doc, "Subvolumes");
  const names = () => [...doc.querySelectorAll("[data-ref-uuid] .btrd-node-label")].map((node) => node.textContent);
  assert.deepEqual(names(), ["apps", "media"]);
  await showSnapshots(dom, doc);
  // The tree is paged, so only the first snapshots by name are on screen.
  assert.ok(names().some((name) => name.includes("apps-000")), "the Snapshots filter still brings snapshots into the tree");
  app.stop();
  dom.window.close();
});

test("the tree lists clones and writable subvolumes and hides the plugin's own subvolumes", async () => {
  const rows = [
    row("n", ".btrfs-director/receives/manual"),
    row("r", ".btrfs-director/receives/r1"),
    row("t", ".btrfs-director/state/main"),
    row("d", ".btrfs-director/receives/r1/in-progress"),
    row("k", ".btrfs-director/receives/manual/apps-copy", { parent_uuid: "h" }),
    row("h", ".btrfs-director/snapshots/manual/apps-before", { ro: true, parent_uuid: "p" }),
    row("v", ".btrfs-director/receives/r1/replica", { ro: true, received_uuid: "x" }),
    row("w", "apps-work", { parent_uuid: "p" }),
    row("p", "apps"),
  ];
  const { dom, doc, app } = setup({ ...nested, filesystems: [{ ...inventory.filesystems[0], subvolumes: rows }] });
  await app.refresh();
  await nav(doc, "Subvolumes");
  const uuids = () => [...doc.querySelectorAll("[data-ref-uuid]")].map((node) => node.dataset.refUuid);
  assert.deepEqual(uuids(), ["k", "p", "w"]);
  await click(dom, doc.querySelector('[data-ref-uuid="k"]'));
  assert.equal(doc.querySelector('[data-ref-uuid="k"]').getAttribute("aria-pressed"), "true", "the clone can be selected");
  const search = doc.querySelector('input[aria-label="Search subvolumes"]');
  search.value = "btrfs-director";
  search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  await flush();
  assert.deepEqual(uuids(), ["k", "d", "v", "h"], "search reaches snapshots, never the namespaces");
  app.stop();
  dom.window.close();
});

test("snapshot row operations and bulk delete are blocked with a reason", async () => {
  const cases = [
    [{ ...inventory, mutable: false }, /View only/],
    [{ ...allowed, capabilities: { ...allowed.capabilities, clone: { available: false, reason: "No clone here" }, delete: { available: false, reason: "No delete here" } } }, /No (clone|delete) here/],
  ];
  for (const [inv, reason] of cases) {
    const { dom, doc, app } = setup(inv);
    await app.refresh();
    await nav(doc, "Subvolumes");
    await tab(doc, "snapshots");
    const line = doc.querySelector('tr[data-snapshot-uuid="c"]');
    for (const label of ["Clone", "Delete"]) {
      const control = button(line.querySelector(".btrd-operation-list"), label);
      assert.equal(control.disabled, true, label);
      assert.match(control.title, reason, label);
    }
    const destroy = button(doc, "Delete selected snapshots");
    assert.equal(destroy.disabled, true);
    assert.match(destroy.title, /View only|No delete here/);
    app.stop();
    dom.window.close();
  }
  const unknown = setup({ ...allowed, filesystems: [{ ...inventory.filesystems[0], subvolumes: inventory.filesystems[0].subvolumes.map((o) => (o.ro ? { ...o, protection_known: false, protected: null } : o)) }] });
  await unknown.app.refresh();
  await nav(unknown.doc, "Subvolumes");
  await tab(unknown.doc, "snapshots");
  const line = unknown.doc.querySelector('tr[data-snapshot-uuid="c"]');
  assert.match(line.textContent, /Protection unknown/);
  assert.doesNotMatch(line.textContent, /Unprotected/);
  assert.equal(button(line, "Delete").disabled, true);
  unknown.app.stop();
  unknown.dom.window.close();
});

test("a refused batch delete explains itself inside the dialog and nothing is executed", async () => {
  const { dom, doc, calls, app } = setup(allowed, (action) => {
    if (action === "review") throw new Error("Nothing was deleted. 1 of 1 selected snapshots cannot be deleted: data/snap1 (protected)");
  });
  await app.refresh();
  await nav(doc, "Subvolumes");
  await tab(doc, "snapshots");
  const check = doc.querySelector('tr[data-snapshot-uuid="c"] input[type=checkbox]');
  check.checked = true;
  check.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await click(dom, button(doc, "Delete selected snapshots"));
  await click(dom, doc.querySelector("[data-review-submit]"));
  assert.match(doc.querySelector('.btrd-action-dialog [role="alert"]').textContent, /data\/snap1 \(protected\)/);
  assert.equal(calls.some((call) => call.action === "execute"), false);
  app.stop();
  dom.window.close();
});

test("overview Status lists alert texts, protection entries and their last job", async () => {
  const overview = {
    timestamp: 1766232000,
    filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "warning", diagnostics: { warnings: ["Device errors recorded"], devices: [] } }],
    alerts: [
      { key: "a:space", code: "SPACE_PRESSURE", message: "/mnt/pool: data allocation is at least 90% used" },
      { key: "inventory:/mnt/other", code: "INVENTORY_INCOMPLETE", message: "Subvolume inventory reached a native boundary or limit" },
      { key: "job:j1", code: "FAILED", message: "policy requires attention", job_id: "j1" },
    ],
    protection: [
      { id: "p1", name: "Nightly", kind: "policy", enabled: true, last_job: { id: "j1", state: "failed", updated: 1766232000 } },
      { id: "r1", name: "Offsite", kind: "replication", enabled: false, last_job: null },
    ],
  };
  const { dom, doc, app } = setup(inventory, (action) => (action === "overview" ? overview : undefined));
  await app.refresh();
  await flush();
  const status = doc.querySelector(".btrd-dashboard-summary");
  assert.match(status.textContent, /Filesystem \/mnt\/pool: Device errors recorded/);
  assert.match(status.textContent, /\/mnt\/pool: data allocation is at least 90% used/);
  assert.match(status.textContent, /Subvolume inventory reached a native boundary or limit/);
  assert.match(status.textContent, /1 job needs attention/);
  assert.match(status.textContent, /Snapshot policy Nightly: Enabled · last job failed/);
  assert.doesNotMatch(status.textContent, /Replication Offsite/);
  app.stop();
  dom.window.close();
});

test("jobs name their object, show real progress and keep finished stage evidence", async () => {
  const scopeRef = row("p", "apps").ref;
  const base = { definition_id: null, scope: { objects: [scopeRef], targets: [], exclusions: [] }, payload: {}, created: 1766232000, updated: 1766232060 };
  const jobs = {
    total: 1,
    active: [
      { ...base, id: "j-run", type: "delete-snapshots", state: "running", progress: 50, scope: { objects: [scopeRef, row("s", "media").ref], targets: [], exclusions: [] }, stages: [{ name: "execution_intent", time: 1766232001 }, { name: "snapshot-deleted", time: 1766232002, verified: true }] },
      { ...base, id: "j-wait", type: "replication", state: "running", stages: [{ name: "snapshot-intent", time: 1766232001 }] },
    ],
    jobs: [{ ...base, definition_id: "r1", id: "j-done", type: "replication", state: "completed", stages: [{ name: "result", time: 1766232050, verified: true, evidence: { manifest_exclusions: ["nested-cache"] } }] }],
  };
  const definition = { id: "r1", revision: 1, kind: "replication", name: "Apps offsite", source: scopeRef, targets: [{ type: "local", ref: row("t", "backup").ref }], enabled: true };
  const { dom, doc, calls, app } = setup(nested, (action) =>
    action === "definitions" ? [definition] : action === "jobs" ? jobs : action === "jobs_delete_finished" ? { deleted: 1, message: "Deleted 1 finished job record(s)." } : undefined,
  );
  await app.refresh();
  await nav(doc, "Jobs");
  const card = (id) => doc.querySelector('.btrd-job[data-job-id="' + id + '"]');
  assert.match(card("j-run").textContent, /Delete 2 snapshots · \/mnt\/pool/);
  assert.match(card("j-run").textContent, /50% · 1 \/ 2 snapshots deleted/);
  assert.equal(card("j-run").querySelector("progress").value, 50);
  assert.match(card("j-wait").textContent, /Replication · \/mnt\/pool\/apps/);
  assert.match(card("j-wait").textContent, /Working · creating snapshot · percentage unavailable/);
  assert.equal(card("j-wait").querySelector("progress").hasAttribute("value"), false);
  assert.match(card("j-done").textContent, /Replication · \/mnt\/pool\/apps → \/mnt\/pool\/backup/);
  assert.match(card("j-done").querySelector(".btrd-job-subtitle").textContent, /^Apps offsite/);
  assert.match(card("j-done").querySelector(".btrd-job-details").textContent, /Job ID: j-done/);
  assert.match(card("j-done").querySelector(".btrd-job-details").textContent, /nested-cache/);
  assert.ok(button(card("j-done"), "Inspect"));
  const type = doc.querySelector('select[aria-label="Job type"]');
  type.value = "replication";
  type.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await flush();
  assert.equal(calls.filter((call) => call.action === "jobs").at(-1).payload.type, "replication");
  const everything = doc.querySelector('input[aria-label="Everything, ignore the filters"]');
  everything.checked = true;
  everything.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await click(dom, button(doc, "Delete finished jobs"));
  await click(dom, button(doc, "Confirm delete"));
  assert.deepEqual({ ...calls.find((call) => call.action === "jobs_delete_finished").payload }, { group: "all", type: "replication", everything: true });
  assert.match(doc.querySelector(".btrd-section").textContent, /Deleted 1 finished job record/);
  app.stop();
  dom.window.close();
});

test("disabled definitions keep Run now and the SSH fingerprint is visible before confirming", async () => {
  const definitions = [{ id: "p1", name: "Nightly", kind: "policy", enabled: false, revision: 1, source: ref, timing: { timezone: "UTC", frequency: "daily" }, retention: {}, targets: [] }];
  const { dom, doc, app } = setup(inventory, (action) => {
    if (action === "definitions") return definitions;
    if (action === "credential_review") return { token: "t", summary: { id: "c1", host: "192.0.2.9", fingerprint: "SHA256:visible" } };
  });
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  assert.ok(button(doc, "Run now"));
  await nav(doc, "Settings");
  await click(dom, button(doc, "Add SSH credential"));
  const dialog = doc.querySelector('[role=dialog][aria-label="Pinned SSH credentials"]');
  await click(dom, dialog.querySelector("[data-review-submit]"));
  const value = [...dialog.querySelectorAll("dd")].find((node) => node.textContent.includes("SHA256:visible"));
  assert.ok(value, "fingerprint in the open summary");
  assert.equal(value.closest("details"), null);
  assert.ok(button(dialog, "Confirm pinned key"));
  app.stop();
  dom.window.close();
});

test("unknown protection is never shown as unprotected, external or zero", async () => {
  const unknown = { protection_known: false, protected: null, managed: null };
  const inv = { ...allowed, filesystems: [{ ...inventory.filesystems[0], subvolumes: inventory.filesystems[0].subvolumes.map((o) => ({ ...o, ...unknown })) }] };
  const { dom, doc, app } = setup(inv);
  await app.refresh();
  await nav(doc, "Subvolumes");
  await click(dom, doc.querySelector('[data-ref-uuid="b"]'));
  await tab(doc, "overview");
  const values = (label) => [...doc.querySelectorAll(".btrd-overview-values dt")].find((node) => node.textContent === label)?.nextElementSibling.textContent;
  assert.equal(values("Director protection"), "Unknown");
  assert.equal(values("Ownership"), "Unknown");
  await click(dom, doc.querySelector("[data-ref-fsid]"));
  await tab(doc, "overview");
  assert.equal(values("Protected snapshots"), "—");
  app.stop();
  dom.window.close();
});

test("overview Status lists every filesystem warning", async () => {
  const overview = { timestamp: 1766232000, filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "warning", diagnostics: { warnings: ["Device errors recorded", "Mixed profiles"], devices: [] } }], alerts: [], protection: [] };
  const { dom, doc, app } = setup(inventory, (action) => (action === "overview" ? overview : undefined));
  await app.refresh();
  await flush();
  const status = doc.querySelector(".btrd-dashboard-summary");
  assert.match(status.textContent, /Filesystem \/mnt\/pool: Device errors recorded/);
  assert.match(status.textContent, /Filesystem \/mnt\/pool: Mixed profiles/);
  app.stop();
  dom.window.close();
});

test("the Jobs banner counts running work even when the filter hides it", async () => {
  const { dom, doc, app } = setup(inventory, (action) => (action === "jobs" ? { active: [], running: 1, jobs: [], total: 0 } : undefined));
  await app.refresh();
  await nav(doc, "Jobs");
  assert.match(doc.querySelector("#btrfs-director").textContent, /1 job queued or running\./);
  app.stop();
  dom.window.close();
});

test("retained holds are released only through a review that lists what is held and why", async () => {
  const jobs = {
    active: [],
    jobs: [{ id: "old-restore", type: "restore", state: "completed", stages: [], holds: 1 }],
    total: 1,
    running: 0,
  };
  const { dom, doc, calls, app } = setup(inventory, (action) =>
    action === "jobs"
      ? jobs
      : action === "release_review"
        ? { token: "once", summary: { action: "retained-release", holds: [{ path: "data/.btrd-restore-j1/original", reason: "Original data kept by an overwrite restore" }] } }
        : undefined,
  );
  await app.refresh();
  await nav(doc, "Jobs");
  const find = (label) => [...doc.querySelectorAll("button")].find((node) => node.textContent === label);
  await click(dom, find("Release retained"));
  assert.match(doc.body.textContent, /Release retained objects/);
  assert.match(doc.body.textContent, /data\/\.btrd-restore-j1\/original — Original data kept by an overwrite restore/);
  assert.match(doc.body.textContent, /Releasing deletes nothing/);
  assert.equal(calls.filter((call) => call.action === "release_confirm").length, 0);
  const confirm = [...doc.querySelectorAll("button")].filter((node) => node.textContent === "Release retained").at(-1);
  await click(dom, confirm);
  const sent = calls.find((call) => call.action === "release_confirm").payload;
  assert.deepEqual({ job_id: sent.job_id, token: sent.token }, { job_id: "old-restore", token: "once" });
  app.stop();
  dom.window.close();
});

test("the menu counts running work, not jobs waiting for recovery review", async () => {
  const recovery = { id: "old-recovery", type: "restore", state: "recovery_required", stages: [] };
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "jobs" ? { active: [recovery], jobs: [], total: 0, running: 0 } : undefined,
  );
  await app.refresh();
  const item = [...doc.querySelectorAll('nav[aria-label="Plugin sections"] button')].find((node) => node.textContent.trim().startsWith("Jobs"));
  assert.equal(item.textContent.trim(), "Jobs");
  app.stop();
  dom.window.close();
});

test("job cards warn about an unfinished restore original, mark a damaged journal and count dropped stages", async () => {
  const jobs = {
    active: [{ id: "batch", type: "delete-snapshots", state: "running", progress: 60, scope: { objects: Array(100).fill({}) }, stages: [{ name: "snapshot-deleted" }], omitted_stages: { "snapshot-deleted": 59 } }],
    jobs: [
      { id: "old-restore", type: "restore", state: "cancelled", stages: [], holds: 1 },
      { id: "bad", type: "snapshot", state: "completed", stages: [], holds: 0, problem: "invalid_journal" },
    ],
    total: 2,
    running: 1,
  };
  const { dom, doc, app } = setup(inventory, (action) =>
    action === "jobs"
      ? jobs
      : action === "release_review"
        ? { token: "once", summary: { warning: "This restore did not finish. The retained original is the only copy of the replaced files.", holds: [{ path: "data/original", reason: "Original snapshot kept by an overwrite restore" }] } }
        : undefined,
  );
  await app.refresh();
  await nav(doc, "Jobs");
  assert.match(doc.body.textContent, /60 \/ 100 snapshots deleted/);
  assert.match(doc.body.textContent, /59 older repeated stage events are not kept in the job record\./);
  assert.match(doc.body.textContent, /Saved job journal requires inspection\. Its retained data is kept\./);
  await click(dom, [...doc.querySelectorAll("button")].find((node) => node.textContent === "Release retained"));
  assert.match(doc.body.textContent, /the only copy of the replaced files/);
  app.stop();
  dom.window.close();
});

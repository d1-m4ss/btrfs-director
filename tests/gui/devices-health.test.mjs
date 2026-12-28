import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { setup, nav, click, flush, inventoryWith } from "./support.mjs";

const FSID_1 = "11111111-1111-1111-1111-111111111111";
const FSID_2 = "22222222-2222-2222-2222-222222222222";
const FSID_3 = "33333333-3333-3333-3333-333333333333";
const DEV_UUID_1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const RAW_TOKEN = "L2Rldi9zZGI";

function sampleDiag(overrides = {}) {
  return {
    schema: 1,
    fsid: FSID_1,
    complete: true,
    readonly: false,
    counters_reset: false,
    health: "warning",
    mutable: false,
    warnings: [
      "Nonzero device error counters",
      "RAID5 profile is experimental and does not protect against write-hole data loss",
    ],
    profile_warnings: [
      "RAID5 profile is experimental and does not protect against write-hole data loss",
    ],
    platform: {
      kernel: "6.6.78-Unraid",
      btrfs_progs: "btrfs-progs v6.14",
      known: true,
    },
    capability_matrix: {
      compression: { available: true, requires: { capabilities: ["compression"], kernel: "4.14", btrfs_progs: "5.0" }, reason: "" },
      quota: { available: true, requires: { capabilities: ["quota"], kernel: "4.0", btrfs_progs: "4.0" }, reason: "" },
      balance: { available: false, requires: { capabilities: ["balance"], kernel: "4.0", btrfs_progs: "4.0" }, reason: "Platform capability not verified: balance" },
      "send-v2": { available: false, requires: { capabilities: ["send-v2"], kernel: "6.0", btrfs_progs: "6.0" }, reason: "Platform capability not verified: send-v2; Kernel 6.0+ required; btrfs-progs 6.0+ required" },
      squota: { available: false, requires: { capabilities: ["squota"], kernel: "6.7", btrfs_progs: "6.7" }, reason: "Platform capability not verified: squota; Kernel 6.7+ required" },
    },
    devices: [
      {
        devid: "1",
        uuid: DEV_UUID_1,
        path: "/dev/sdb",
        missing: false,
        total_bytes: "8796093022208",
        used_bytes: "5607509301657",
        errors: ["0", "0", "0", "0", "0"],
        stats: { write: "0", read: "0", flush: "0", corruption: "0", generation: "0" },
        serial: "WD-123456",
        state: "online",
        kernel_state: "running",
        health: "ok",
        rotation: "hdd",
      },
      {
        devid: "2",
        path: "/dev/sdc",
        missing: false,
        total_bytes: "1099511627776",
        used_bytes: "644245094400",
        errors: ["3", "0", "1", "0", "0"],
        stats: { write: "3", read: "0", flush: "1", corruption: "0", generation: "0" },
        serial: null,
        state: "error",
        kernel_state: "transport-offline",
        health: "error",
        rotation: "ssd",
      },
      {
        devid: "3",
        path: null,
        missing: true,
        total_bytes: "4398046511104",
        used_bytes: "0",
        errors: null,
        stats: null,
        serial: null,
        state: "missing",
        kernel_state: null,
        health: "missing",
        rotation: null,
      },
      {
        devid: "4",
        path: "/dev/sdd",
        missing: false,
        total_bytes: "4398046511104",
        used_bytes: "1099511627776",
        errors: null,
        stats: null,
        serial: null,
        state: "unknown",
        kernel_state: "weird-state",
        health: "unknown",
        rotation: null,
      },
    ],
    profiles: [
      { kind: "Data", profile: "RAID5", total_bytes: "1319413953331", used_bytes: "923417968640", space_level: null, pressure: false },
      { kind: "Metadata", profile: "RAID1C3", total_bytes: "103079215104", used_bytes: "76235669504", space_level: "warning", pressure: false },
      { kind: "System", profile: "RAID1", total_bytes: "33554432", used_bytes: "1048576", space_level: null, pressure: false },
      { kind: "GlobalReserve", profile: "single", total_bytes: "5767168", used_bytes: "16384", space_level: null, pressure: false },
    ],
    global_reserve: { total_bytes: "5767168", used_bytes: "16384" },
    spaces: [],
    maintenance: { balance: { known: true, active: false }, replace: { known: true, active: false } },
    space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes; shared extents, profiles and delayed references affect physical use.",
    checksum_note: "NOCOW or nodatasum file data may lack checksums; scrub cannot verify bytes without a checksum.",
    ...overrides,
  };
}

function multiInventory(diag1 = sampleDiag(), diag2 = null) {
  const base = inventoryWith([]);
  const makeFs = (fsid, mountpoint, checked, diag) => ({
    fsid,
    mountpoint,
    aliases: [mountpoint],
    device: "0:31",
    media: "hdd",
    checked,
    checked_at: checked ? 1766672400 : null,
    complete: checked,
    ro: false,
    root_ref: {
      kind: "filesystem",
      fsid,
      subvol_id: "5",
      mount_identity: { boot_id: "b", mount_id: "1", root_token: RAW_TOKEN, device: "0:31" },
    },
    subvolumes: [],
    diagnostics: diag,
  });
  return {
    ...base,
    filesystems: [
      makeFs(FSID_1, "/mnt/disk1", true, diag1),
      makeFs(FSID_2, "/mnt/disk2", true, diag2),
      makeFs(FSID_3, "/mnt/disk3", false, null),
    ],
  };
}

test("Devices & Health renders health, platform, capability matrix, RAID5/6 warning, devices, profiles, Global reserve and never leaks raw identifiers", async () => {
  const calls = [];
  const inv = multiInventory(sampleDiag(), sampleDiag({
    fsid: FSID_2,
    health: "healthy",
    mutable: true,
    warnings: [],
    profile_warnings: [],
    devices: [sampleDiag().devices[0]],
    profiles: [{ kind: "Data", profile: "RAID1", total_bytes: "1073741824", used_bytes: "536870912", space_level: null }],
    global_reserve: null,
  }));
  const { doc, app, close } = setup(inv, (action, payload) => {
    calls.push({ action, payload });
  });
  await app.refresh();
  await nav(doc, "Devices & Health");
  await flush();

  assert.equal(calls.some((c) => c.action === "refresh"), false, "opening Devices & Health must not trigger a live refresh");
  const panel = doc.querySelector('[data-devices-panel="health"]');
  assert.ok(panel);
  assert.match(panel.textContent, /\/mnt\/disk1/);
  assert.match(panel.textContent, /\/mnt\/disk2/);
  assert.match(panel.textContent, /\/mnt\/disk3/);
  assert.match(panel.textContent, /This disk has not been checked since the server started\./);
  assert.match(panel.textContent, /6\.6\.78-Unraid/);
  assert.match(panel.textContent, /btrfs-progs v6\.14/);
  assert.match(panel.textContent, /RAID5 profile is experimental and does not protect against write-hole data loss/);
  assert.match(panel.textContent, /Nonzero device error counters/);
  assert.match(panel.textContent, /Compression/);
  assert.match(panel.textContent, /Available/);
  assert.match(panel.textContent, /Send v2/);
  assert.match(panel.textContent, /Kernel 6\.0\+ required/);
  assert.match(panel.textContent, /Simple quotas/);
  assert.match(panel.textContent, /Kernel 6\.7\+ required/);
  assert.ok(panel.querySelector('[role="alert"]'), "RAID5/6 callout uses alert role");
  // Warnings card must not duplicate RAID5 warning already shown in the callout
  const warnCard = panel.querySelector(".btrd-devices-warnings-card");
  assert.match(warnCard.textContent, /Nonzero device error counters/);
  assert.equal(warnCard.textContent.includes("RAID5 profile is experimental"), false, "RAID warning not duplicated in Warnings card");
  // Full #btrfs-director HTML/attributes must never leak raw fsid, device uuid or path_token
  const rootHtml = doc.getElementById("btrfs-director").innerHTML;
  assert.equal(rootHtml.includes(FSID_1), false, "no raw fsid leaked in HTML/attributes");
  assert.equal(rootHtml.includes(DEV_UUID_1), false, "no raw device uuid leaked in HTML/attributes");
  assert.equal(rootHtml.includes(RAW_TOKEN), false, "no raw path_token leaked in HTML/attributes");
  // Strictly read-only: no mutation forms or execute/review inputs inside Devices & Health
  assert.equal(doc.querySelectorAll(".btrd-devices-panel form, .btrd-devices-panel input, .btrd-devices-panel select").length, 0);

  // Keyboard focus is preserved across tab and chip switches
  const devTabBtn = doc.querySelector('[data-devices-tab="devices"]');
  devTabBtn.focus();
  await click(devTabBtn);
  await flush();
  assert.equal(doc.activeElement?.getAttribute("data-devices-tab"), "devices", "focus stays on active Devices tab");
  assert.equal(doc.querySelector('[data-devices-tab="devices"]').getAttribute("aria-pressed"), "true");
  assert.equal(doc.querySelector('[data-devices-tab="health"]').getAttribute("aria-pressed"), "false");

  const devPanel = doc.querySelector('[data-devices-panel="devices"]');
  assert.ok(devPanel);
  const devRows = [...devPanel.querySelectorAll(".btrd-devices-table tbody tr")];
  assert.equal(devRows.length, 4);
  assert.match(devRows[0].textContent, /\/dev\/sdb/);
  assert.match(devRows[0].textContent, /online/);
  assert.match(devRows[0].textContent, /HDD/);
  assert.match(devRows[0].textContent, /No errors/);
  assert.match(devRows[0].textContent, /WD-123456/);
  assert.ok(devRows[0].querySelector(".btrd-tip-wrap[tabindex='0'][data-tip='Kernel state: running']"), "kernel_state is keyboard-accessible via tooltipWrap");
  assert.match(devRows[1].textContent, /\/dev\/sdc/);
  assert.match(devRows[1].textContent, /error/);
  assert.match(devRows[1].textContent, /SSD/);
  assert.match(devRows[1].textContent, /write 3 · flush 1/);
  assert.match(devRows[1].textContent, /Not reported/);
  assert.match(devRows[2].textContent, /missing/);
  assert.match(devRows[2].textContent, /Unknown/);
  assert.match(devRows[2].textContent, /Errors unavailable/);
  assert.match(devRows[3].textContent, /\/dev\/sdd/);
  assert.match(devRows[3].textContent, /unknown/);

  // Profiles exclude GlobalReserve and display it separately
  const profRows = [...devPanel.querySelectorAll(".btrd-profiles-table tbody tr")];
  assert.equal(profRows.length, 3, "GlobalReserve excluded from profiles table");
  assert.equal(devPanel.querySelector(".btrd-profiles-table").textContent.includes("GlobalReserve"), false);
  assert.match(devPanel.querySelector(".btrd-global-reserve").textContent, /Global reserve \(metadata reservation\):/);
  assert.match(profRows[0].textContent, /Data.*RAID5.*OK/);
  assert.match(profRows[1].textContent, /Metadata.*RAID1C3.*Warning/);
  assert.match(profRows[2].textContent, /System.*RAID1.*OK/);
  assert.equal(doc.getElementById("btrfs-director").innerHTML.includes(FSID_1), false);
  assert.equal(calls.some((c) => c.action === "refresh"), false, "switching tabs must never trigger live refresh");
  assert.equal(calls.some((c) => c.action === "nocow_probe"), false, "opening Devices & Health must never run nocow_probe automatically");

  // Open Scrub & Space navigates to Maintenance
  await click(doc.querySelector('[data-devices-tab="health"]'));
  await flush();
  await click(doc.querySelector(".btrd-devices-scrub-link"));
  await flush();
  assert.match(doc.querySelector("h2")?.textContent || "", /Filesystem health and scrub/);
  close();
});

test("Devices & Health isolates duplicate mountpoints, resists malformed payloads, and prevents stale in-flight cache poisoning", async () => {
  // 1. Duplicate mountpoints + malformed device/profile entries + RAID6 + critical space level
  {
    const badDiag = sampleDiag({
      fsid: FSID_2,
      health: "warning",
      profile_warnings: ["RAID6 profile is experimental and does not protect against write-hole data loss"],
      warnings: ["RAID6 profile is experimental and does not protect against write-hole data loss"],
      devices: [
        null,
        "bad",
        { devid: "", path: "/dev/", missing: true, total_bytes: "-100", used_bytes: "bad", stats: { write: "-5", read: "0", flush: "0", corruption: "0", generation: "0" } },
        { devid: "9", path: "/dev/sde", missing: false, total_bytes: "1024", used_bytes: "NaN", stats: [], errors: ["0", "0", "0", "0", "0"] },
      ],
      profiles: [
        { kind: "Data", profile: null, total_bytes: "-1", used_bytes: "512", space_level: "critical" },
      ],
      global_reserve: [],
      capability_matrix: {},
    });
    const inv = multiInventory(sampleDiag(), badDiag);
    inv.filesystems[1].mountpoint = "/mnt/disk1"; // duplicate mountpoint
    const { doc, app, close } = setup(inv);
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();

    const chips = [...doc.querySelectorAll(".btrd-devices-pools .btrd-pool-button")];
    assert.equal(chips[0].getAttribute("aria-pressed"), "true");
    assert.equal(chips[1].getAttribute("aria-pressed"), "false");

    chips[1].focus();
    await click(chips[1]);
    await flush();
    assert.equal(doc.activeElement?.getAttribute("data-devices-fs-index"), "1", "focus preserved on duplicate-mount chip");
    assert.equal(doc.querySelector('[data-devices-fs-index="0"]').getAttribute("aria-pressed"), "false");
    assert.equal(doc.querySelector('[data-devices-fs-index="1"]').getAttribute("aria-pressed"), "true");
    assert.match(doc.body.textContent, /RAID6 profile is experimental/);
    assert.match(doc.body.textContent, /No other active warnings for this filesystem\./);
    assert.match(doc.body.textContent, /Capability matrix is unavailable for this filesystem\./);

    await click(doc.querySelector('[data-devices-tab="devices"]'));
    await flush();
    const devRows = [...doc.querySelectorAll(".btrd-devices-table tbody tr")];
    assert.equal(devRows.length, 2, "null/non-object devices filtered without crash");
    assert.match(devRows[0].textContent, /missing/);
    assert.match(devRows[0].textContent, /Errors unavailable/);
    assert.equal(devRows[0].textContent.includes("-100"), false, "negative bytes rejected");
    assert.equal(devRows[0].textContent.includes("/dev/"), false, "bare /dev/ rejected");
    assert.match(devRows[1].textContent, /No errors/, "array stats falls back to valid errors array");
    const profRow = doc.querySelector(".btrd-profiles-table tbody tr");
    assert.match(profRow.textContent, /Unknown/, "missing profile never fabricated as single");
    assert.match(profRow.textContent, /Critical/, "critical space level rendered");
    assert.equal(doc.querySelector(".btrd-global-reserve"), null, "array global_reserve ignored");
    close();
  }

  // 2. Async race: stale in-flight diagnostics must not poison freshly invalidated cache after refresh; NOT_CHECKED handled
  {
    let resolveFirst;
    let diagCalls = 0;
    const inv = multiInventory(sampleDiag(), null);
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "diagnostics") {
        diagCalls++;
        if (diagCalls === 1) {
          return new Promise((resolve) => { resolveFirst = resolve; });
        }
        return sampleDiag({ fsid: FSID_2, health: "healthy", warnings: [], profile_warnings: [], devices: [sampleDiag().devices[0]] });
      }
      if (action === "inventory") return inv;
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    // Click disk2 (in-flight diagnostics #1)
    await click(doc.querySelector('[data-devices-fs-index="1"]'));
    await flush();
    assert.equal(diagCalls, 1);
    // Switching back and forth while #1 is in flight must deduplicate (still 1 call)
    await click(doc.querySelector('[data-devices-fs-index="0"]'));
    await flush();
    await click(doc.querySelector('[data-devices-fs-index="1"]'));
    await flush();
    assert.equal(diagCalls, 1, "in-flight diagnostics request is deduplicated");

    // Invalidate cache via full app.refresh() before #1 resolves
    const refreshed = app.refresh();
    await flush();
    // Now resolve stale #1 with an error-like / warning payload
    resolveFirst(sampleDiag({ fsid: FSID_2, health: "warning", warnings: ["STALE_PAYLOAD"], profile_warnings: [] }));
    await refreshed;
    await flush();
    // Should have fetched #2 fresh and NOT show STALE_PAYLOAD
    assert.equal(diagCalls, 2, "refresh invalidated cache and fetched fresh diagnostics");
    assert.equal(doc.body.textContent.includes("STALE_PAYLOAD"), false, "stale in-flight response did not poison refreshed cache");
    // Filesystem health row for disk2 reflects API-fetched healthy state (not stale Unknown)
    const row2 = doc.querySelectorAll(".btrd-devices-fs-row")[1];
    assert.match(row2.textContent, /Healthy/);
    close();
  }

  // 3. API rejecting with NOT_CHECKED renders NOT_CHECKED notice without duplication
  {
    const inv = multiInventory(sampleDiag(), null);
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "diagnostics") {
        const err = new Error("Not checked");
        err.code = "NOT_CHECKED";
        throw err;
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    await click(doc.querySelector('[data-devices-fs-index="1"]'));
    await flush();
    const matches = (doc.querySelector('[data-devices-panel="health"]').textContent.match(/This disk has not been checked since the server started\./g) || []).length;
    // Once for disk3 in the Filesystem health list, once in Platform card (never duplicated below topGrid)
    assert.equal(matches, 2);
    close();
  }
});

test("Checksums & NOCOW card runs bounded probe strictly on demand and handles every state safely", async () => {
  let resolveProbe;
  let probeCalls = 0;
  const inv = multiInventory(
    sampleDiag({ nocow_mount: { nodatacow: false, nodatasum: false } }),
    sampleDiag({
      fsid: FSID_2,
      health: "warning",
      nocow_mount: { nodatacow: true, nodatasum: true },
      warnings: ["Filesystem mounted with nodatacow: new files skip copy-on-write, data checksums and compression"],
      profile_warnings: [],
    }),
  );
  inv.filesystems[0].mount_flags = { nodatacow: false, nodatasum: false };
  inv.filesystems[1].mount_flags = { nodatacow: true, nodatasum: true };
  const { doc, app, close } = setup(inv, (action) => {
    if (action === "inventory") return inv;
    if (action === "nocow_probe") {
      probeCalls++;
      if (probeCalls === 1) {
        return new Promise((resolve) => { resolveProbe = resolve; });
      }
      if (probeCalls === 2) {
        return {
          schema: 1,
          has_nocow: true,
          mount_nodatacow: false,
          mount_nodatasum: false,
          root_nocow: false,
          scanned_entries: 1000,
          nocow_files: 3,
          nocow_dirs: 1,
          skipped_nested: 2,
          unreadable_entries: 0,
          truncated: true,
          max_entries: 1000,
          max_depth: 8,
          samples: ["domains/win11.img", "db/pgdata", "/etc/passwd"],
        };
      }
      if (probeCalls === 3) {
        return {
          schema: 1,
          has_nocow: true,
          mount_nodatacow: true,
          mount_nodatasum: true,
          root_nocow: false,
          scanned_entries: 42,
          nocow_files: 0,
          nocow_dirs: 0,
          skipped_nested: 1,
          unreadable_entries: 0,
          truncated: false,
          samples: [],
        };
      }
      throw new Error("PROPERTY_UNAVAILABLE");
    }
  });
  await app.refresh();
  await nav(doc, "Devices & Health");
  await flush();

  const card = () => doc.querySelector(".btrd-devices-nocow-card");
  assert.ok(card());
  assert.equal(probeCalls, 0, "no automatic nocow_probe on load");
  assert.match(card().textContent, /CoW & checksums active/);
  assert.match(card().textContent, /No NOCOW scan has been run yet\./);

  // Trigger bounded scan -> loading state + duplicate click ignored
  const btn = doc.querySelector('[data-devices-nocow-trigger="true"]');
  btn.focus();
  await click(btn);
  await flush();
  assert.equal(probeCalls, 1);
  assert.match(card().textContent, /Checking NOCOW flags \(bounded to 1,000 entries\)…/);
  assert.equal(doc.querySelector('[data-devices-nocow-trigger="true"]').disabled, true);

  // Refresh invalidates nocowProbeCache before #1 finishes -> stale #1 must be discarded
  const refreshing = app.refresh();
  await flush();
  resolveProbe({
    schema: 1,
    has_nocow: false,
    mount_nodatacow: false,
    mount_nodatasum: false,
    root_nocow: false,
    scanned_entries: 9,
    nocow_files: 0,
    nocow_dirs: 0,
    skipped_nested: 0,
    unreadable_entries: 0,
    truncated: false,
    samples: [],
  });
  await refreshing;
  await flush();
  assert.match(card().textContent, /No NOCOW scan has been run yet\./, "stale in-flight probe did not poison refreshed cache");

  // Run #2 -> NOCOW detected + truncated + unsafe /etc/passwd sample filtered + focus retained
  const trigger2 = doc.querySelector('[data-devices-nocow-trigger="true"]');
  trigger2.focus();
  await click(trigger2);
  await flush();
  assert.equal(probeCalls, 2);
  assert.equal(doc.activeElement?.getAttribute("data-devices-nocow-trigger"), "true", "focus retained on NOCOW trigger after async render");
  assert.match(card().textContent, /NOCOW flag \(\+C\) detected\./);
  assert.match(card().textContent, /Scanned 1000 entries · 3 NOCOW files · 1 NOCOW directory · 2 nested subvolumes skipped/);
  assert.match(card().textContent, /domains\/win11\.img/);
  assert.match(card().textContent, /db\/pgdata/);
  assert.equal(card().textContent.includes("/etc/passwd"), false, "absolute sample path rejected");
  assert.match(card().textContent, /Scan limit reached/);
  assert.match(card().textContent, /Bounded scan reached its limit \(1000 entries \/ depth 8\)/);

  // Switch to disk2 -> Mount nodatacow badge visible with zero scan, then run #3 (mount nodatacow, zero +C flags)
  await click(doc.querySelector('[data-devices-fs-index="1"]'));
  await flush();
  assert.match(card().textContent, /Mount nodatacow/);
  await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
  await flush();
  assert.match(card().textContent, /Mounted with nodatacow \(no per-inode \+C flags found in scanned entries\)/);
  assert.equal(card().textContent.includes("NOCOW flag (+C) detected"), false, "mount nodatacow must not claim per-inode +C flags");

  // Run #4 error -> Unavailable state
  await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
  await flush();
  assert.match(card().textContent, /Unavailable/);
  assert.match(card().textContent, /NOCOW probe could not be completed for this filesystem\. Refresh and try again\./);
  close();
});

test("Checksums & NOCOW handles unknown mount flags, nodatasum-only, root_nocow, unreadable entries and tab-switch isolation", async () => {
  // 1. mountFlags === null -> fail-closed Unknown pill (never "CoW & checksums active")
  {
    const inv = multiInventory(
      sampleDiag({ nocow_mount: null }),
      sampleDiag({ fsid: FSID_2, nocow_mount: { nodatacow: false, nodatasum: true }, warnings: [], profile_warnings: [] }),
    );
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        return {
          schema: 1,
          has_nocow: true,
          mount_nodatacow: false,
          mount_nodatasum: true,
          root_nocow: false,
          scanned_entries: 12,
          nocow_files: 0,
          nocow_dirs: 0,
          skipped_nested: 0,
          unreadable_entries: 0,
          truncated: false,
          samples: [],
        };
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    const card = () => doc.querySelector(".btrd-devices-nocow-card");
    assert.match(card().textContent, /Unknown/);
    assert.equal(card().textContent.includes("CoW & checksums active"), false);

    // Switch to disk2 -> nodatasum mount without per-inode +C flags
    await click(doc.querySelector('[data-devices-fs-index="1"]'));
    await flush();
    assert.match(card().textContent, /Mount nodatasum/);
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    assert.match(card().textContent, /Mounted with nodatasum \(CoW active, no per-inode \+C flags found in scanned entries\)/);
    assert.equal(card().textContent.includes("NOCOW flag (+C) detected"), false);
    close();
  }

  // 2. root_nocow: true with 0 files/dirs + unreadable entries warning (and clean + unreadable never shows green OK)
  {
    let n = 0;
    const inv = multiInventory(
      sampleDiag({ nocow_mount: { nodatacow: false, nodatasum: false } }),
      sampleDiag({ fsid: FSID_2, nocow_mount: { nodatacow: false, nodatasum: false }, warnings: [], profile_warnings: [] }),
    );
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        n++;
        if (n === 1) {
          return {
            schema: 1,
            has_nocow: true,
            mount_nodatacow: false,
            mount_nodatasum: false,
            root_nocow: true,
            scanned_entries: 5,
            nocow_files: 0,
            nocow_dirs: 0,
            skipped_nested: 0,
            unreadable_entries: 0,
            truncated: false,
            samples: [],
          };
        }
        return {
          schema: 1,
          has_nocow: false,
          mount_nodatacow: false,
          mount_nodatasum: false,
          root_nocow: false,
          scanned_entries: 8,
          nocow_files: 0,
          nocow_dirs: 0,
          skipped_nested: 0,
          unreadable_entries: 3,
          truncated: false,
          samples: [],
        };
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    const card = () => doc.querySelector(".btrd-devices-nocow-card");
    assert.match(card().textContent, /NOCOW flag \(\+C\) detected\./);
    assert.match(card().textContent, /root directory has \+C/);

    await click(doc.querySelector('[data-devices-fs-index="1"]'));
    await flush();
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    assert.equal(card().textContent.includes("No NOCOW flags found"), false, "unreadable entries must suppress unqualified OK pill");
    assert.match(card().textContent, /Scan incomplete/);
    assert.match(card().textContent, /3 entries could not be inspected during the bounded probe\./);
    close();
  }

  // 3. Switching tab while probe is in flight must NOT tear down the target tab
  {
    let resolveInFlight;
    const inv = multiInventory(sampleDiag({ nocow_mount: { nodatacow: false, nodatasum: false } }), sampleDiag({ fsid: FSID_2 }));
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        return new Promise((resolve) => { resolveInFlight = resolve; });
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    await click(doc.querySelector('[data-devices-tab="devices"]'));
    await flush();
    const beforePanel = doc.querySelector('[data-devices-panel="devices"]');
    assert.ok(beforePanel);
    resolveInFlight({
      schema: 1,
      has_nocow: false,
      mount_nodatacow: false,
      mount_nodatasum: false,
      root_nocow: false,
      scanned_entries: 4,
      nocow_files: 0,
      nocow_dirs: 0,
      skipped_nested: 0,
      unreadable_entries: 0,
      truncated: false,
      samples: [],
    });
    await flush();
    const afterPanel = doc.querySelector('[data-devices-panel="devices"]');
    assert.equal(afterPanel, beforePanel, "in-flight probe completion must not redraw unrelated Devices tab");
    close();
  }

  // 4. Truncated bounded scan with 0 detected +C flags must NOT render green ok pill / "No NOCOW flags found"
  {
    const inv = multiInventory(
      sampleDiag({ nocow_mount: { nodatacow: false, nodatasum: false } }),
    );
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        return {
          schema: 1,
          has_nocow: false,
          mount_nodatacow: false,
          mount_nodatasum: false,
          root_nocow: false,
          scanned_entries: 1000,
          nocow_files: 0,
          nocow_dirs: 0,
          skipped_nested: 0,
          unreadable_entries: 0,
          truncated: true,
          max_entries: 1000,
          max_depth: 8,
          samples: [],
        };
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    const card = doc.querySelector(".btrd-devices-nocow-card");
    assert.equal(card.textContent.includes("No NOCOW flags found"), false, "truncated scan must not show unqualified OK pill");
    assert.match(card.textContent, /Scan incomplete/);
    assert.match(card.textContent, /unchecked paths beyond the scan limit may still carry NOCOW flags/);
    assert.match(card.textContent, /Scan limit reached/);
    assert.equal(card.querySelector('.btrd-nocow-status .btrd-device-pill[data-severity="ok"]'), null, "no green ok pill on truncated scan");
    assert.equal(card.querySelector('.btrd-nocow-status .btrd-device-pill')?.dataset.severity, "warning", "truncated scan renders warning pill");
    close();
  }

  // 5. Top-level navTarget clears devicesPendingFocus so focus is not stolen on return
  {
    let resolveProbe;
    const inv = multiInventory(
      sampleDiag({ nocow_mount: { nodatacow: false, nodatasum: false } }),
    );
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        return new Promise((resolve) => { resolveProbe = resolve; });
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    const trigger = doc.querySelector('[data-devices-nocow-trigger="true"]');
    trigger.focus();
    await click(trigger);
    await flush();
    resolveProbe({
      schema: 1,
      has_nocow: false,
      mount_nodatacow: false,
      mount_nodatasum: false,
      root_nocow: false,
      scanned_entries: 4,
      nocow_files: 0,
      nocow_dirs: 0,
      skipped_nested: 0,
      unreadable_entries: 0,
      truncated: false,
      samples: [],
    });
    // Navigate away immediately before the async renderDevicesHealth restores pending focus
    await nav(doc, "Overview");
    await flush();
    await nav(doc, "Devices & Health");
    await flush();
    assert.notEqual(
      doc.activeElement?.getAttribute("data-devices-nocow-trigger"),
      "true",
      "devicesPendingFocus must be cleared by navTarget and not steal focus on return",
    );
    close();
  }

  // 6. liveProbeFlags and currentFs.mount_flags override stale diag.nocow_mount
  {
    const inv = multiInventory(
      sampleDiag({ nocow_mount: { nodatacow: true, nodatasum: true } }),
    );
    inv.filesystems[0].mount_flags = { nodatacow: false, nodatasum: false };
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "nocow_probe") {
        return {
          schema: 1,
          has_nocow: true,
          mount_nodatacow: false,
          mount_nodatasum: true,
          root_nocow: false,
          scanned_entries: 6,
          nocow_files: 0,
          nocow_dirs: 0,
          skipped_nested: 0,
          unreadable_entries: 0,
          truncated: false,
          samples: [],
        };
      }
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    const card = () => doc.querySelector(".btrd-devices-nocow-card");
    assert.match(card().textContent, /CoW & checksums active/, "currentFs.mount_flags overrides stale diag.nocow_mount");
    assert.equal(card().textContent.includes("Mount nodatacow"), false);
    await click(doc.querySelector('[data-devices-nocow-trigger="true"]'));
    await flush();
    assert.match(card().textContent, /Mount nodatasum/, "liveProbeFlags overrides currentFs.mount_flags and stale diag.nocow_mount");
    assert.equal(card().textContent.includes("CoW & checksums active"), false);
    assert.equal(card().textContent.includes("Mount nodatacow"), false);
    close();
  }
});

test("Devices & Health handles empty, not-checked, unavailable, incomplete, empty-devices/profiles and platform-unavailable states", async () => {
  // 1. No mounted filesystems
  {
    const { doc, app, close } = setup({ ...inventoryWith([]), filesystems: [] });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();
    assert.match(doc.body.textContent, /No mounted Btrfs filesystems were found\./);
    close();
  }

  // 2. Not checked + diagnostics unavailable + incomplete + empty devices/profiles + platform unavailable
  {
    const incompleteDiag = sampleDiag({
      complete: false,
      platform: { kernel: null, btrfs_progs: null, known: false },
      capability_matrix: {},
      devices: [],
      profiles: [],
      profile_warnings: [],
      warnings: [],
      global_reserve: null,
    });
    const inv = multiInventory(incompleteDiag, null);
    const { doc, app, close } = setup(inv, (action) => {
      if (action === "diagnostics") throw new Error("DIAGNOSTICS_UNAVAILABLE");
    });
    await app.refresh();
    await nav(doc, "Devices & Health");
    await flush();

    // disk1: incomplete + platform unavailable + capability fallback
    assert.match(doc.body.textContent, /Platform versions are unavailable, so capability checks stay unavailable\./);
    assert.match(doc.body.textContent, /Some device or platform evidence is unavailable\. Values stay unknown until the next successful check\./);
    assert.match(doc.body.textContent, /Unavailable — Kernel version unavailable; btrfs-progs version unavailable/);

    await click(doc.querySelector('[data-devices-tab="devices"]'));
    await flush();
    assert.match(doc.body.textContent, /No devices were reported for this filesystem\. Refresh and check that the filesystem is mounted\./);
    assert.match(doc.body.textContent, /No profile allocation was reported for this filesystem\./);

    // disk2: checked=true, diagnostics=null, API fails -> Diagnostics unavailable
    await click(doc.querySelector('[data-devices-fs="/mnt/disk2"]'));
    await flush();
    assert.match(doc.body.textContent, /Diagnostics are unavailable for this filesystem\. Run Refresh to try again\./);

    // disk3: unchecked -> Not checked
    await click(doc.querySelector('[data-devices-fs="/mnt/disk3"]'));
    await flush();
    assert.match(doc.body.textContent, /This disk has not been checked since the server started\./);
    close();
  }
});

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("Devices & Health renders cleanly without overflow across 1440, 1280 and 390 viewports in headless Chrome", async (t) => {
  if (!existsSync(chrome)) {
    t.skip("Google Chrome unavailable");
    return;
  }
  const { chromium } = await import("playwright");
  const styles = await Promise.all(
    [
      "tests/gui/unraid-stock.css",
      "src/frontend/tokens.css",
      "src/frontend/components.css",
      "src/frontend/BTRDWorkspace.css",
    ].map((file) => readFile(file, "utf8")),
  );
  const script = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
  const inv = multiInventory(sampleDiag(), sampleDiag({
    fsid: FSID_2,
    health: "healthy",
    mutable: true,
    warnings: [],
    profile_warnings: [],
  }));
  const saveDir = process.env.BTRD_S03_VISUAL_DIR || "";
  if (saveDir) mkdirSync(saveDir, { recursive: true });

  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const viewports = [
      { name: "1440", width: 1440, height: 900 },
      { name: "1280", width: 1280, height: 800 },
      { name: "390", width: 390, height: 844 },
    ];
    const themes = saveDir ? ["black", "white"] : ["black"];
    for (const theme of themes) {
      for (const vp of viewports) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route("https://fixture.invalid/**", (route) =>
          route.fulfill({
            contentType: "text/html; charset=utf-8",
            body:
              '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
              styles.join("\n") +
              '</style><body style="margin:0"><main id="btrfs-director"></main>',
          }),
        );
        await page.goto("https://fixture.invalid/");
        await page.addScriptTag({ content: script });
        await page.evaluate(
          async ([inventory, theme]) => {
            const api = async (action) => {
              if (action === "inventory" || action === "refresh") return inventory;
              if (action === "overview") return { timestamp: 1766672400, filesystems: [], alerts: [], protection: [] };
              if (action === "jobs") return [];
              if (action === "nocow_probe") {
                return {
                  schema: 1,
                  has_nocow: true,
                  mount_nodatacow: false,
                  mount_nodatasum: false,
                  root_nocow: false,
                  scanned_entries: 412,
                  nocow_files: 3,
                  nocow_dirs: 1,
                  skipped_nested: 2,
                  unreadable_entries: 0,
                  truncated: true,
                  max_entries: 1000,
                  max_depth: 8,
                  samples: ["domains/win11.img", "db/pgdata"],
                };
              }
              return {};
            };
            await window.btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme }).refresh();
          },
          [inv, theme],
        );
        if (vp.width <= 600) {
          const toggle = page.locator("#btrfs-director .btrd-menu-toggle");
          if (await toggle.isVisible()) await toggle.click();
        }
        await page.locator('#btrfs-director nav[aria-label="Plugin sections"] button').filter({ hasText: "Devices & Health" }).first().click();
        await page.locator('[data-devices-panel="health"]').waitFor();
        const healthOverflow = await page.evaluate(() => {
          const dots = [...document.querySelectorAll("#btrfs-director .btrd-devices-pools .btrd-status-dot")];
          const dotSizes = dots.map((d) => {
            const r = d.getBoundingClientRect();
            return { w: r.width, h: r.height, sev: d.dataset.severity };
          });
          return {
            docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            rootOverflow: document.getElementById("btrfs-director").scrollWidth > document.getElementById("btrfs-director").clientWidth + 1,
            dotSizes,
          };
        });
        assert.equal(healthOverflow.docOverflow, false, `health doc overflow ${theme} ${vp.name}`);
        assert.equal(healthOverflow.rootOverflow, false, `health root overflow ${theme} ${vp.name}`);
        assert.equal(healthOverflow.dotSizes.length, 3);
        for (const d of healthOverflow.dotSizes) {
          assert.ok(d.w >= 6 && d.h >= 6, `status dot visible ${theme} ${vp.name}: ${JSON.stringify(d)}`);
        }
        assert.equal(healthOverflow.dotSizes[0].sev, "warning");
        assert.equal(healthOverflow.dotSizes[1].sev, "ok");
        assert.equal(healthOverflow.dotSizes[2].sev, "unknown");
        await page.locator('[data-devices-nocow-trigger="true"]').click();
        await page.locator(".btrd-nocow-result").waitFor();
        const nocowOverflow = await page.evaluate(() => ({
          docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          rootOverflow: document.getElementById("btrfs-director").scrollWidth > document.getElementById("btrfs-director").clientWidth + 1,
        }));
        assert.equal(nocowOverflow.docOverflow, false, `nocow doc overflow ${theme} ${vp.name}`);
        assert.equal(nocowOverflow.rootOverflow, false, `nocow root overflow ${theme} ${vp.name}`);
        if (saveDir) {
          await page.screenshot({ path: `${saveDir}/s04-health-nocow-${theme}-${vp.name}.png`, fullPage: true });
        }

        await page.locator('[data-devices-tab="devices"]').click();
        await page.locator('[data-devices-panel="devices"]').waitFor();
        const devOverflow = await page.evaluate(() => ({
          docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          rootOverflow: document.getElementById("btrfs-director").scrollWidth > document.getElementById("btrfs-director").clientWidth + 1,
        }));
        assert.equal(devOverflow.docOverflow, false, `devices doc overflow ${theme} ${vp.name}`);
        assert.equal(devOverflow.rootOverflow, false, `devices root overflow ${theme} ${vp.name}`);
        if (saveDir) {
          await page.screenshot({ path: `${saveDir}/s03-devices-${theme}-${vp.name}.png`, fullPage: true });
        }
        assert.deepEqual(errors, [], `page errors ${theme} ${vp.name}`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});

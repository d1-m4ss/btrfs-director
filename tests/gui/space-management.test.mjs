// The Overview Space Management card is graphical like ZFS Director: a used-capacity ring with
// a legend for Used/Available and each Btrfs space kind, with no clipped table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const spaces = [
  {
    kind: "Data",
    profile: "single",
    flags: "1",
    total_bytes: "19293001482240",
    used_bytes: "19169498845184",
    pressure: false,
  },
  {
    kind: "System",
    profile: "DUP",
    flags: "34",
    total_bytes: "8388608",
    used_bytes: "1949696",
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
  {
    kind: "GlobalReserve",
    profile: "single",
    flags: "562949953421312",
    total_bytes: "536870912",
    used_bytes: "0",
    pressure: false,
  },
];
const devices = [
  {
    devid: "1",
    missing: false,
    path_token: "L2Rldi9tZDFwMQ",
    uuid: "9f81baf5-39a9-4b05-a7ab-4753c9b40ba3",
    total_bytes: "22000969920512",
    used_bytes: "19333820448768",
    errors: ["0", "0", "0", "0", "0"],
  },
];
const diagnostics = {
  schema: 1,
  complete: true,
  counters_reset: false,
  mutable: true,
  readonly: false,
  fsid: "a",
  health: "healthy",
  warnings: [],
  spaces,
  devices,
  usage: { overall: { free_estimated: "2900000000000", free_min: null, device_unallocated: "2666149519360", global_reserve: "536870912", global_reserve_used: "0" }, devices: null, pending_deletion: 0 },
  maintenance: {
    balance: { known: true, active: false },
    replace: { known: true, active: false },
  },
  space_note:
    "Allocated logical space is not a sum of reclaimable snapshot sizes; shared extents, profiles and delayed references affect physical use.",
  checksum_note: "NOCOW or nodatasum file data may lack checksums.",
  space_release_guaranteed: false,
};

async function openFilesystem(diagnosticsValue) {
  const inv = inventoryWith([subvolume("data", "b")]);
  const overview = {
    timestamp: 1,
    filesystems: [
      {
        fsid: "a",
        mountpoint: "/mnt/pool",
        health: diagnosticsValue?.health || "healthy",
        diagnostics: diagnosticsValue,
      },
    ],
    alerts: [],
    protection: [],
  };
  const view = setup(inv, (action) =>
    action === "overview" ? overview : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-fsid="a"]'));
  return view;
}

function spaceCard(doc) {
  return [...doc.querySelectorAll(".btrd-overview-card")].find((card) =>
    card.querySelector("h3")?.textContent.includes("Space Management"),
  );
}

test("Overview Space Management shows a used-capacity ring and legend like ZFS Director", async (t) => {
  const view = await openFilesystem(diagnostics);
  t.after(() => view.close());
  const card = spaceCard(view.doc);
  assert.ok(card);
  assert.equal(card.querySelector(".btrd-space-table"), null);
  const ring = card.querySelector(".btrd-space-ring");
  assert.ok(ring);
  assert.equal(ring.getAttribute("role"), "img");
  assert.equal(ring.getAttribute("aria-label"), "87% used of filesystem capacity");
  assert.equal(
    ring.querySelector(".btrd-space-ring-center strong").textContent,
    "87%",
  );
  assert.equal(ring.querySelector(".btrd-space-ring-center span").textContent, "Used");
  assert.match(ring.style.background, /^conic-gradient\(/);
  for (const color of ["--chart-1", "--chart-2", "--chart-3"])
    assert.ok(ring.style.background.includes("var(" + color + ")"), color);
  assert.match(ring.style.background, /var\(--bg-subtle\)/);

  const values = card.querySelector(".btrd-space-legend .btrd-overview-values");
  assert.ok(values);
  assert.deepEqual(
    [...values.querySelectorAll("dt")].map((node) => node.textContent),
    ["Used", "Available"],
  );
  assert.ok(card.querySelector('[title="19188969148416 bytes"]'));
  assert.ok(card.querySelector('[title="2900000000000 bytes"]'));
  assert.match(values.textContent, /17\.45 TiB/);
  assert.match(values.textContent, /2\.64 TiB/);

  const parts = [...card.querySelectorAll(".btrd-space-part")];
  assert.deepEqual(
    parts.map((row) => row.querySelector("span").textContent),
    ["Data · single", "System · DUP", "Metadata · DUP", "GlobalReserve · single"],
  );
  assert.equal(parts[0].querySelector("i").style.background, "var(--chart-1)");
  assert.equal(parts[1].querySelector("i").style.background, "var(--chart-3)");
  assert.equal(parts[2].querySelector("i").style.background, "var(--chart-2)");
  assert.equal(parts[3].querySelector("i").style.background, "var(--chart-4)");
  assert.ok(parts[0].querySelector('strong [title="19169498845184 bytes"]'));
  assert.match(parts[0].title, /Allocated 19293001482240 bytes/);
  assert.match(parts[0].title, /19169498845184 bytes used/);
  assert.match(card.textContent, /Mounted writable/);
  assert.match(card.textContent, /Device 1/);
  assert.match(card.textContent, /no errors/);
  assert.match(card.textContent, /space/);
  assert.equal(card.querySelector("pre"), null);
});

test("Space Management marks missing devices and error counters", async (t) => {
  const broken = {
    ...diagnostics,
    readonly: true,
    spaces: [
      {
        kind: "Metadata",
        profile: "RAID1",
        flags: "16",
        total_bytes: "1000",
        used_bytes: "999",
      },
    ],
    devices: [
      {
        devid: "1",
        missing: true,
        errors: ["0", "1", "0", "0", "0"],
        total_bytes: "1000",
        used_bytes: "999",
      },
    ],
  };
  const view = await openFilesystem(broken);
  t.after(() => view.close());
  const card = spaceCard(view.doc);
  assert.ok(card.querySelector(".btrd-space-ring"));
  assert.match(card.textContent, /Metadata · RAID1/);
  assert.match(card.textContent, /MISSING/);
  assert.match(card.textContent, /errors: 0, 1, 0, 0, 0/);
  assert.match(card.textContent, /Mounted read only/);
});

test("Space Management falls back to the space legend when device capacity is unavailable", async (t) => {
  const noDevices = {
    ...diagnostics,
    devices: [],
    spaces: [spaces[0]],
    usage: undefined,
  };
  const view = await openFilesystem(noDevices);
  t.after(() => view.close());
  const card = spaceCard(view.doc);
  assert.equal(card.querySelector(".btrd-space-ring"), null);
  assert.match(card.querySelector(".btrd-space-values").textContent, /Unknown/);
  assert.match(card.textContent, /Data · single/);
  assert.ok(card.querySelector('strong [title="19169498845184 bytes"]'));
});

test("Space Management treats unknown device error counters as unavailable", async (t) => {
  const unknown = {
    ...diagnostics,
    health: "unknown",
    spaces: [],
    devices: [
      {
        devid: "1",
        missing: false,
        errors: null,
        total_bytes: "1000",
        used_bytes: "999",
      },
    ],
  };
  const view = await openFilesystem(unknown);
  t.after(() => view.close());
  const card = spaceCard(view.doc);
  assert.match(card.textContent, /Device 1/);
  assert.match(card.textContent, /errors unavailable/);
  assert.doesNotMatch(card.textContent, /no errors/);
});

test("Space Management clamps used space and ignores invalid negative counters", async (t) => {
  const over = {
    ...diagnostics,
    spaces: [{ kind: "Data", profile: "single", total_bytes: "2000", used_bytes: "2000" }],
    usage: { overall: { free_estimated: "0", free_min: null, device_unallocated: "0", global_reserve: "0", global_reserve_used: "0" }, devices: null, pending_deletion: 0 },
    devices: [
      {
        devid: "1",
        missing: false,
        errors: ["0", "0", "0", "0", "0"],
        total_bytes: "1000",
        used_bytes: "1000",
      },
    ],
  };
  const view = await openFilesystem(over);
  t.after(() => view.close());
  let card = spaceCard(view.doc);
  let ring = card.querySelector(".btrd-space-ring");
  assert.ok(ring);
  assert.equal(ring.getAttribute("aria-label"), "100% used of filesystem capacity");
  assert.equal(ring.querySelector("strong").textContent, "100%");
  assert.ok(card.querySelector('[title="0 bytes"]'));
  assert.doesNotMatch(ring.style.background, /\s-\d/);

  const negative = {
    ...diagnostics,
    spaces: [],
    devices: [
      {
        devid: "1",
        missing: false,
        errors: ["0", "0", "0", "0", "0"],
        total_bytes: "1000",
        used_bytes: "-50",
      },
    ],
  };
  const second = await openFilesystem(negative);
  t.after(() => second.close());
  card = spaceCard(second.doc);
  assert.equal(card.querySelector(".btrd-space-ring"), null);
  assert.equal(card.querySelector(".btrd-space-values"), null);
  assert.doesNotMatch(card.textContent, /-\d+% Used/);
  assert.doesNotMatch(card.textContent, /-50 used/);
  assert.match(card.textContent, /Device 1/);
});

test("Space Management reports unavailable diagnostics without drawing a ring", async (t) => {
  const view = await openFilesystem({
    health: "unknown",
    reason: "DIAGNOSTICS_INCOMPLETE",
  });
  t.after(() => view.close());
  const card = spaceCard(view.doc);
  assert.equal(card.querySelector(".btrd-space-ring"), null);
  assert.equal(card.querySelector(".btrd-space-part"), null);
  assert.match(card.textContent, /Space details unknown/);
});

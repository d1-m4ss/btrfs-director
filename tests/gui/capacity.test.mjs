// Used and Available of a filesystem are its data, not the chunks allocated on the disks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, nav, setup } from "./support.mjs";

const GiB = 2 ** 30;
const size = (value) => String(value * GiB);
const fsid = inventory.filesystems[0].fsid;
// Two disks of 1000 GiB in RAID1: 901 GiB allocated on each, 400 GiB of data.
const device = (devid) => ({ devid, path: "/dev/sd" + devid, missing: false, state: "online", total_bytes: size(1000), used_bytes: size(901), errors: ["0", "0", "0", "0", "0"] });
const space = (kind, total, used) => ({ kind, profile: "RAID1", total_bytes: size(total), used_bytes: size(used), space_level: null });
const diagnostics = (free) => ({
  schema: 1, fsid, complete: true, readonly: false, health: "healthy", warnings: [],
  devices: [device("1"), device("2")],
  spaces: [space("Data", 900, 399), space("Metadata", 1, 1), { kind: "GlobalReserve", profile: "single", total_bytes: size(0.5), used_bytes: "0" }],
  profiles: [space("Data", 900, 399), space("Metadata", 1, 1)],
  ...(free === null ? {} : { usage: { overall: { free_estimated: size(free), free_min: null, device_unallocated: size(198), global_reserve: size(0.5), global_reserve_used: "0" }, devices: null, pending_deletion: 0 } }),
});

async function open(t, value) {
  const inv = structuredClone(inventory);
  inv.filesystems[0].diagnostics = value;
  const row = { fsid, mountpoint: inv.filesystems[0].mountpoint, health: "healthy", diagnostics: value };
  const view = setup(inv, (action) =>
    action === "overview" ? { schema: 1, timestamp: 1766000100, complete: true, filesystems: [row], alerts: [], issues: [], protection: [] } : undefined,
  );
  t.after(() => view.close());
  await view.app.refresh();
  await flush(40);
  return view;
}

test("a RAID1 filesystem shows its data, not the allocated chunks", async (t) => {
  const { doc } = await open(t, diagnostics(599));
  assert.equal(doc.querySelector(".btrd-pool-capacity").textContent, "400 GiB / 999 GiB");
  await nav(doc, "Subvolumes");
  assert.match(doc.querySelector("[data-fs-chip]").textContent, /400 GiB \/ 999 GiB/);
  await click(doc.querySelector('[data-ref-fsid="' + fsid + '"]'));
  const ring = doc.querySelector(".btrd-space-ring");
  assert.equal(ring.getAttribute("aria-label"), "40% used of filesystem capacity");
  assert.deepEqual([...doc.querySelectorAll(".btrd-space-values dd")].map((node) => node.textContent), ["400 GiB", "599 GiB"]);
  // The legend adds up to Used.
  assert.deepEqual([...doc.querySelectorAll(".btrd-space-part strong")].map((node) => node.textContent), ["399 GiB", "1 GiB", "0 B"]);
});

test("the number counted per disk replaces the btrfs estimate", async (t) => {
  // Unequal or missing disks: btrfs-progs says 599 GiB, the present disks can take 40.
  const { doc } = await open(t, { ...diagnostics(599), available_bytes: size(40) });
  assert.equal(doc.querySelector(".btrd-pool-capacity").textContent, "400 GiB / 440 GiB");
});

test("without the free estimate Available is unknown and there is no percent", async (t) => {
  const { doc } = await open(t, diagnostics(null));
  assert.equal(doc.querySelector(".btrd-pool-capacity").textContent, "400 GiB / —");
  await nav(doc, "Subvolumes");
  await click(doc.querySelector('[data-ref-fsid="' + fsid + '"]'));
  assert.equal(doc.querySelector(".btrd-space-ring"), null);
  assert.deepEqual([...doc.querySelectorAll(".btrd-space-values dd")].map((node) => node.textContent), ["400 GiB", "Unknown"]);
});

test("per-device numbers are called Allocated and Unallocated", async (t) => {
  const { doc } = await open(t, diagnostics(599));
  await nav(doc, "Devices & Health");
  await flush(40);
  await click(doc.querySelector('[data-devices-tab="devices"]') ?? [...doc.querySelectorAll("button")].find((node) => node.textContent === "Devices & profiles"));
  await flush(40);
  const table = doc.querySelector(".btrd-devices-table");
  const heads = [...table.querySelectorAll("th")].map((node) => node.textContent);
  assert.deepEqual(heads, ["Device", "Path", "State", "Media", "Capacity", "Allocated", "Errors", "Serial"]);
  const cells = [...table.querySelector("tbody tr").querySelectorAll("td")].map((node) => node.textContent);
  assert.deepEqual(cells.slice(4, 6), ["1,000 GiB", "901 GiB99 GiB unallocated"]);
});

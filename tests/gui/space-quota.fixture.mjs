// Shared synthetic data of the S08 DOM tests and screenshots.
import { click, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const GiB = 1024 ** 3;
const bytes = (value) => String(value);
export const usage = {
  overall: { device_size: bytes(8000 * GiB), device_allocated: bytes(3100 * GiB), device_unallocated: bytes(4900 * GiB), used: bytes(2900 * GiB), free_estimated: bytes(2510 * GiB), free_min: bytes(2460 * GiB), global_reserve: bytes(512 * 1024 ** 2), global_reserve_used: "0" },
  devices: ["sdb1", "sdc1"].map((name, index) => ({ devid: String(index + 1), path: "/dev/" + name, unallocated: bytes(2450 * GiB), kinds: [
    { kind: "Data", profile: "RAID1", bytes: bytes(1536 * GiB) },
    { kind: "Metadata", profile: "RAID1", bytes: bytes(13 * GiB) },
    { kind: "System", profile: "RAID1", bytes: bytes(32 * 1024 ** 2) },
  ] })),
  pending_deletion: 2,
};
export const diagnostics = {
  schema: 1, complete: true, counters_reset: false, mutable: true, readonly: false, fsid: "a", health: "healthy", warnings: [],
  spaces: [
    { kind: "Data", profile: "RAID1", flags: "17", total_bytes: bytes(1536 * GiB), used_bytes: bytes(1448 * GiB) },
    { kind: "Metadata", profile: "RAID1", flags: "20", total_bytes: bytes(13 * GiB), used_bytes: bytes(9 * GiB) },
    { kind: "System", profile: "RAID1", flags: "18", total_bytes: bytes(32 * 1024 ** 2), used_bytes: bytes(1024 ** 2) },
    { kind: "GlobalReserve", profile: "single", flags: "562949953421312", total_bytes: bytes(512 * 1024 ** 2), used_bytes: "0" },
  ],
  devices: [1, 2].map((devid) => ({ devid: String(devid), missing: false, total_bytes: bytes(4000 * GiB), used_bytes: bytes(1549 * GiB), errors: ["0", "0", "0", "0", "0"] })),
  maintenance: { balance: { known: true, active: false }, replace: { known: true, active: false } },
  usage,
  space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes; shared extents, profiles and delayed references affect physical use.",
  space_release_guaranteed: false,
};
export function quotaState(state = {}, extra = {}) {
  return {
    known: true, fsid: "a",
    state: { enabled: true, consistent: true, rescan_running: false, ...state },
    groups_included: true,
    groups: [{ id: "0/256", referenced: bytes(5 * GiB), exclusive: bytes(2 * GiB), max_referenced: bytes(6 * GiB), max_exclusive: null }],
    ...extra,
  };
}
export async function view({ diagnostics: value, quota = quotaState(), filesystem = false, usageReply, duReply }) {
  const data = subvolume("data", "b");
  data.ref.subvol_id = "256";
  const inv = inventoryWith([data]);
  inv.capabilities.quota = { available: true };
  const overview = { timestamp: 1, filesystems: [{ fsid: "a", mountpoint: "/mnt/pool", health: "healthy", diagnostics: value }], alerts: [], protection: [] };
  const page = setup(inv, (action) =>
    action === "overview" ? overview : action === "diagnostics" ? value : action === "quota_state" ? quota : action === "usage" ? usageReply : action === "space_du" ? duReply : undefined,
  );
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  await click(page.doc.querySelector(filesystem ? '[data-ref-fsid="a"]' : '[data-ref-uuid="b"]'));
  await click(page.doc.querySelector(filesystem ? '[data-ref-fsid="a"]' : '[data-ref-uuid="b"]'));
  return page;
}
export async function openQuota(quota) {
  const page = await view({ diagnostics, quota, filesystem: true });
  const link = [...page.doc.querySelectorAll("button")].find((node) => node.textContent === "Quota settings");
  await click(link);
  return page;
}

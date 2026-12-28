// One synthetic server for the gallery: two pools and an unchecked disk, long and Cyrillic names, every end state of a job.
const GiB = 1024 ** 3, TiB = 1024 ** 4;
const now = 1798286400; // 2026-12-26 12:00 UTC
const text = (value) => String(Math.round(value));
const token = (value) => Buffer.from(value).toString("base64url");
const pool = "11111111-1111-4111-8111-111111111111", disk = "22222222-2222-4222-8222-222222222222";
const mount = (path) => ({ root_token: token(path), mount_id: "30" });
const rootRef = (fsid, path) => ({ kind: "filesystem", fsid, subvol_id: "5", mount_identity: mount(path) });
let next = 256;
const sub = (name, uuid, extra = {}, fsid = pool, path = "/mnt/cache") => ({
  name, ro: false, generation: "48213", otime: { sec: now - 40 * 86400, nsec: 0 }, parent_uuid: null, received_uuid: null,
  protected: false, protection_known: true, managed: false, compression: "zstd", compression_property: "zstd",
  ref: { fsid, uuid, subvol_id: text(next++), path_token: token(name), mount_identity: mount(path) }, ...extra,
});
const snap = (name, uuid, parent, days, extra = {}) =>
  sub(name, uuid, { ro: true, parent_uuid: parent, otime: { sec: now - days * 86400, nsec: 0 }, ...extra });
const policyId = "p".repeat(32);
const managed = (days) => ".btrfs-director/snapshots/" + policyId + "/btrd_" + policyId + ".202612" + (26 - days) + "T0300+0000";
const long = "Документы и архивы/Очень длинное имя подтома с пробелами, кириллицей и ещё одним словом — backup of the old office server 2019-2024";
const subvolumes = [
  sub("photos", "photos", { compression: "zstd" }), sub("photos/raw", "raw"), sub("appdata", "appdata"), sub("domains", "vm", { compression: "none", compression_property: "" }),
  sub(long, "long"), sub("Музыка", "music"),
  snap(managed(0), "snap-1", "photos", 0.4, { managed: true, managed_kind: "snapshot" }),
  snap(managed(1), "snap-2", "photos", 1.4, { managed: true, managed_kind: "snapshot" }),
  snap("snaps/photos before the import", "snap-3", "photos", 12, { protected: true }),
  snap("snaps/Фото до переезда на новый диск, проверенная копия со всеми альбомами 2004-2025", "snap-4", "photos", 33),
  ...Array.from({ length: 26 }, (_, i) => snap("snaps/photos-2026-11-" + String(26 - i).padStart(2, "0") + "-030000", "old-" + i, "photos", 30 + i)),
  snap("snaps/" + long.split("/")[1], "long-snap", "long", 3),
];
const devices = [
  { devid: "1", uuid: "aaaa0001-0000-4000-8000-000000000001", path: "/dev/sdb1", missing: false, total_bytes: text(4 * TiB), used_bytes: text(2.6 * TiB), errors: ["0", "0", "0", "0", "0"], serial: "WD-WX42D91A0001", state: "online", kernel_state: "running", health: "ok", rotation: "hdd" },
  { devid: "2", uuid: "aaaa0002-0000-4000-8000-000000000002", path: "/dev/sdc1", missing: false, total_bytes: text(4 * TiB), used_bytes: text(2.6 * TiB), errors: ["0", "0", "0", "0", "0"], serial: "WD-WX42D91A0002", state: "online", kernel_state: "running", health: "ok", rotation: "hdd" },
];
const capability = (available, reason = "") => ({ available, requires: { capabilities: [], kernel: "4.0", btrfs_progs: "4.0" }, reason });
const profile = (kind, name, total, used, level = null) => ({ kind, profile: name, total_bytes: text(total), used_bytes: text(used), space_level: level, pressure: Boolean(level) });
const diagnostics = {
  schema: 1, fsid: pool, complete: true, readonly: false, counters_reset: false, mutable: true, health: "healthy", warnings: [], devices,
  spaces: [["Data", 2590, 2412], ["Metadata", 13, 9.4], ["System", 0.03125, 0.001]].map(([kind, total, used]) => ({ kind, profile: "RAID1", flags: "17", total_bytes: text(total * GiB), used_bytes: text(used * GiB), pressure: false })),
  profiles: [profile("Data", "RAID1", 2590 * GiB, 2412 * GiB), profile("Metadata", "RAID1", 13 * GiB, 9.4 * GiB), profile("System", "RAID1", GiB / 32, GiB / 1024)],
  global_reserve: { total_bytes: text(GiB / 2), used_bytes: "0" },
  usage: {
    overall: { device_size: text(8 * TiB), device_allocated: text(5206 * GiB), device_unallocated: text(2986 * GiB), used: text(4843 * GiB), free_estimated: text(1671 * GiB), free_min: text(1671 * GiB), global_reserve: text(GiB / 2), global_reserve_used: "0" },
    devices: ["sdb1", "sdc1"].map((name, i) => ({ devid: text(i + 1), path: "/dev/" + name, unallocated: text(1493 * GiB), kinds: [["Data", 2590], ["Metadata", 13], ["System", 0.03125]].map(([kind, size]) => ({ kind, profile: "RAID1", bytes: text(size * GiB) })) })),
    pending_deletion: 2,
  },
  available_bytes: text(1671 * GiB),
  maintenance: { balance: { known: true, active: false }, replace: { known: true, active: false }, scrub: { known: true, active: false } },
  balance: { known: true, active: false, running: false, paused: false, cancel_requested: false, expected: "0", considered: "0", completed: "0", owned_by_director: false, owner_job_id: null },
  scrub: { known: true, exit: 0, kernel_active: false, finished: true, cancelled: false, text: "UUID: " + pool + "\nScrub started: Sun Dec 20 02:00:04 2026\nStatus: finished\nDuration: 6:12:34\nTotal to scrub: 5.19TiB\nRate: 243.41MiB/s\nError summary: no errors found\n" },
  platform: { kernel: "6.12.54-Unraid", btrfs_progs: "btrfs-progs v6.14", known: true },
  capability_matrix: Object.fromEntries([
    ...["compression", "quota", "squota", "balance", "defrag", "recompress", "device-add", "device-remove", "device-replace", "device-resize", "scrub"].map((key) => [key, capability(true)]),
    ["send-v2", capability(false, "Platform capability not verified: send-v2; btrfs-progs 6.15+ required")],
  ]),
  space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes; shared extents, profiles and delayed references affect physical use.",
  checksum_note: "NOCOW or nodatasum file data may lack checksums; scrub cannot verify bytes without a checksum.",
};
const diskWarnings = ["Nonzero device error counters", "Space is above the warning threshold (83%)"];
const diskDiagnostics = {
  ...diagnostics, fsid: disk, health: "warning", warnings: diskWarnings,
  devices: [{ ...devices[0], uuid: "bbbb0001-0000-4000-8000-000000000001", path: "/dev/nvme0n1p1", rotation: "ssd", serial: "S5GXNX0T312345", total_bytes: text(931 * GiB), used_bytes: text(773 * GiB), errors: ["0", "0", "0", "2", "0"], health: "error" }],
  spaces: diagnostics.spaces.map((row) => ({ ...row, profile: "single", total_bytes: text(row.total_bytes / 3.4), used_bytes: text(row.used_bytes / 3.25) })),
  profiles: [profile("Data", "single", 762 * GiB, 742 * GiB, "warning"), profile("Metadata", "DUP", 5 * GiB, 3.1 * GiB), profile("System", "DUP", GiB / 32, GiB / 1024)],
  balance: { known: true, active: true, running: true, paused: false, cancel_requested: false, expected: "42", considered: "19", completed: "17", owned_by_director: true, owner_job_id: "job-balance", filters: { dusage: 50, musage: null, limit: 20, full_balance: false } },
  usage: undefined,
  available_bytes: undefined,
};
const names = ["snapshot", "delete", "create", "quota", "readfile", "property-set", "archive", "restore", "acl", "clone", "rename", "rollback", "defrag", "ssh", "send", "receive", "scrub-start", "scrub-resume", "scrub-cancel", "balance-status", "balance-start", "balance-pause", "balance-resume", "balance-cancel", "device-add", "device-remove", "device-replace", "device-resize"];
const inventory = {
  schema: 1, timestamp: now, checked_at: now, refresh: { hdd: 0, ssd: 30 }, complete: true, mutable: true, server_timezone: "Europe/Athens",
  capabilities: { ...Object.fromEntries(names.map((name) => [name, { available: true, reason: "" }])) },
  filesystems: [
    { fsid: pool, mountpoint: "/mnt/cache", aliases: ["/mnt/cache"], device: "0:40", media: "hdd", ro: false, checked: true, checked_at: now - 95, complete: true, root_ref: rootRef(pool, "/mnt/cache"), compression_mount: { algorithm: "zstd", level: "3", force: false }, subvolumes, diagnostics },
    { fsid: disk, mountpoint: "/mnt/nvme_projects", aliases: ["/mnt/nvme_projects"], device: "0:41", media: "ssd", ro: false, checked: true, checked_at: now - 20, complete: true, root_ref: rootRef(disk, "/mnt/nvme_projects"), subvolumes: [sub("work", "work", {}, disk, "/mnt/nvme_projects"), sub("backup", "backup", {}, disk, "/mnt/nvme_projects"), { ...sub(".btrfs-director/receives/local_n/btrd_r1.20261224T0100+0000", "bad", { ro: true, managed: true, managed_kind: "receive" }, disk, "/mnt/nvme_projects") }], diagnostics: diskDiagnostics },
    { fsid: null, mountpoint: "/mnt/disk3", aliases: ["/mnt/disk3"], device: "0:42", media: "hdd", ro: false, checked: false, checked_at: null, complete: false, subvolumes: [] },
  ],
};
const photos = subvolumes[0].ref, appdata = subvolumes[2].ref;
const timing = (extra) => ({ frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "Europe/Athens", ...extra });
const definitions = [
  { id: "p1", revision: 4, kind: "policy", name: "Фото — ежедневно", source: photos, timing: timing(), retention: { daily: 7, weekly: 4, monthly: 6, minimum_hours: 24 }, targets: [], cleanup: true, enabled: true, schedule_reason: null, hooks: { pre: "immich-stop.sh", post: "immich-start.sh", timeout: 60 }, last_job: { id: "job-policy", state: "completed", updated: now - 32000 }, last_completed: now - 32000, next_run: { scheduled_at: now + 46800, timezone: "Europe/Athens" } },
  { id: "p2", revision: 1, kind: "policy", name: "appdata hourly", source: appdata, timing: timing({ frequency: "hourly", minute: 5 }), retention: { hourly: 24, daily: 7 }, targets: [], cleanup: false, enabled: true, next_run: { scheduled_at: now + 300, timezone: "Europe/Athens" }, last_job: { id: "job-failed", state: "failed", updated: now - 3300 }, last_completed: now - 90000 },
  { id: "p3", revision: 1, kind: "policy", name: "Documents of the old office server, weekly on Sunday with a long name", source: subvolumes[4].ref, timing: timing({ frequency: "weekly", weekday: 7 }), retention: { weekly: 8 }, targets: [], cleanup: true, enabled: false, last_job: null, last_completed: null },
  { id: "r1", revision: 2, kind: "replication", name: "Photos to NVMe", source: photos, timing: timing({ hour: 4 }), retention: { daily: 7 }, targets: [{ id: "local_n", type: "local", ref: rootRef(disk, "/mnt/nvme_projects"), retention: { daily: 30 } }], cleanup: true, enabled: true, next_run: { scheduled_at: now + 50400, timezone: "Europe/Athens" }, send_stream: "compressed", missed_alert: true, missed_alert_limit_seconds: 108000, last_job: { id: "job-replicated", state: "completed", updated: now - 28000 }, last_completed: now - 28000 },
  { id: "r2", revision: 1, kind: "replication", name: "Offsite", source: appdata, timing: timing({ frequency: "weekly", weekday: 6, hour: 1 }), retention: { weekly: 4 }, targets: [{ id: "far", type: "ssh", credential_id: "cred-1", ref: { fsid: "far", mount_identity: { host: "nas.example" } } }], cleanup: false, enabled: false, missed_alert: false, last_job: { id: "job-recovery", state: "recovery_required", updated: now - 86000 }, last_completed: null },
];
const scope = (ref) => ({ objects: [ref], targets: [], exclusions: [] });
const stage = (name, time, evidence) => ({ name, time, ...(evidence ? { evidence } : {}) });
const job = (id, type, state, ref, extra = {}) => ({ id, type, state, scope: scope(ref), payload: {}, created: now - 4000, started_at: now - 3990, finished_at: ["running", "queued", "recovery_required"].includes(state) ? null : now - 3500, updated: now - 3500, stages: [stage("execution_intent", now - 3990)], ...extra });
const checks = ["IDENTITY_INCOMPLETE", "RECEIVE_WRITABLE", "RECEIVED_UUID_MISMATCH", "TRANSFER_INCOMPLETE", "READBACK_REQUIRED", "MANIFEST_MISMATCH", "TARGET_IDENTITY_CHANGED"].map((code) => ({ code, state: "passed" }));
const oldDisk = { path: "/dev/sdc1", uuid: devices[1].uuid, total_bytes: devices[1].total_bytes, missing: false, serial: devices[1].serial, model: "WDC WD40EFRX-68N32N0", by_id: "/dev/disk/by-id/ata-WDC_WD40EFRX-68N32N0_WD-WX42D91A0002" };
const candidates = [
  { name: "sdd", path: "/dev/sdd", by_id: "/dev/disk/by-id/ata-WDC_WD60EFPX-68C5ZN0_WD-WX12D55K1234", rdev: "8:48", bytes: text(6 * 10 ** 12), serial: "WD-WX12D55K1234", model: "WDC WD60EFPX-68C5ZN0", refusals: [] },
  { name: "sde", path: "/dev/sde", by_id: null, rdev: "8:64", bytes: "16000000000", serial: null, model: "Ultra Fit", refusals: ["Unraid boot flash"] },
  { name: "sdf", path: "/dev/sdf", by_id: null, rdev: "8:80", bytes: text(4 * 10 ** 12), serial: "ZGY1A2B3", model: "ST4000VN008", refusals: ["Unraid array disk"] },
];
const active = [
  job("job-replicating", "replication", "running", photos, { definition_id: "r1", authorization: { kind: "grant" }, progress: 42, finished_at: null, updated: now, stages: [stage("execution_intent", now - 900), stage("snapshot-created", now - 890, { consistency: "filesystem-consistent" }), stage("target-intent", now - 880)] }),
  job("job-balance", "balance-start", "running", rootRef(disk, "/mnt/nvme_projects"), { authorization: { kind: "review" }, finished_at: null, updated: now, stages: [stage("execution_intent", now - 600), stage("balance-intent", now - 590)] }),
  job("job-queued", "archive", "queued", subvolumes[8].ref, { started_at: null, finished_at: null, stages: [] }),
];
const jobs = [
  job("job-recovery", "replication", "recovery_required", appdata, { definition_id: "r2", authorization: { kind: "review" }, error: "INTERRUPTED_EXECUTION", holds: 2, retained: [{ reason: "replication-source" }], stages: [stage("execution_intent", now - 86900), stage("snapshot-created", now - 86800), stage("target-intent", now - 86700, { target_id: "far", send_stream: { requested: "v2", used: "v1", reason: "Receiver: btrfs-progs 6.0+ required" } })] }),
  job("job-failed", "policy", "failed", appdata, { definition_id: "p2", authorization: { kind: "grant" }, error: "HOOK_PRE_FAILED", stages: [stage("execution_intent", now - 3900), stage("hook-pre", now - 3800)] }),
  job("job-replicated", "replication", "completed", photos, { definition_id: "r1", authorization: { kind: "grant" }, stages: [stage("execution_intent", now - 28900), stage("snapshot-created", now - 28800, { consistency: "filesystem-consistent" }), stage("target-intent", now - 28700, { target_id: "local_n", send_stream: { requested: "compressed", used: "v2", reason: "" } }), { ...stage("receive-verified", now - 28000, { target_id: "local_n", proof: { checks }, receive_verification: { evidence: { transaction: { source_url: "/btrd/snapshots/r1/btrd_r1.20261226T0200+0000" } } } }), verified: true }] }),
  job("job-policy", "policy", "completed", photos, { definition_id: "p1", authorization: { kind: "grant" }, stages: [stage("execution_intent", now - 32100), stage("snapshot-created", now - 32000, { consistency: "application-consistent" })] }),
  job("job-replaced", "device-replace", "completed", rootRef(pool, "/mnt/cache"), { payload: { device_plan: { action: "device-replace", devid: "2", current: oldDisk, device: candidates[0] } }, stages: [stage("device-intent", now - 90000)] }),
  job("job-warning", "defrag", "completed", photos, { warning: "DEFRAG_UNMEASURED", payload: { defrag: { compression: "zstd" } }, stages: [stage("result", now - 3500, { compression: "zstd", skipped: { compressed: 812, nocow: 4 }, measured: { files: 2000, data_bytes: text(120 * GiB), compressed_bytes: text(71 * GiB), unreadable_entries: 1, truncated: true } })] }),
  job("job-zip", "archive", "completed", subvolumes[8].ref, { artifact: { id: "z1", state: "complete", expires: 4102444800 } }),
  job("job-cancelled", "restore", "cancelled", subvolumes[8].ref, { payload: { destination: photos, name: "restored-2025" } }),
  job("job-damaged", "restore", "recovery_required", photos, { problem: "invalid_journal", holds: 0 }),
  job("job-rolled", "rollback", "completed", photos, {}),
  job("job-long", "snapshot", "completed", subvolumes[4].ref, {}),
];
const entry = (name, type, size, extra = {}) => ({ name, type, path_token: token("2025/" + name), size, mtime: now - 86400, mode: 33188, uid: 99, gid: 100, boundary: false, ...extra });
const files = [
  entry("Отпуск", "directory", 0), entry("raw", "directory", 0), entry(".thumbnails", "directory", 0),
  entry("current", "symlink", 12, { link_token: token("Отпуск") }), entry("control.sock", "special", 0),
  entry("IMG_0001.jpg", "file", 4.2e6), entry("clip 4K HDR.mov", "file", 3.4e9), entry("Договор аренды и приложения к нему — подписанный экземпляр, скан 600 dpi, версия 3 (final).pdf", "file", 18.4e6), entry("export.zip", "file", 91e6), entry("notes.txt", "file", 811),
  ...Array.from({ length: 14 }, (_, i) => entry("IMG_01" + String(i).padStart(2, "0") + ".jpg", "file", 3e6 + i * 31000)),
];
const reviews = {
  rollback: { ok: true, subvolume: { path: "/mnt/cache/photos" }, snapshot: { uuid: "snap-3", path: "/mnt/cache/snaps/photos before the import", label: "photos before the import", time: now - 12 * 86400 }, kept_name: "photos_20261226-120000", kept_path: "/mnt/cache/.btrfs-director/replaced/photos_20261226-120000", nested: [], definitions: [], viewers: [{ container: "immich" }], blockers: [] },
  defrag: { ok: true, path: "/mnt/cache/photos", compression: "zstd", reserve_bytes: text(800 * GiB), free_bytes: text(1671 * GiB), snapshots: 30, nested: 1, measured: { files: 2000, data_bytes: text(120 * GiB), shared_bytes: text(96 * GiB), compressed_bytes: "0", truncated: true } },
  restore: { files: 19, bytes: 3.6e9, selection: files.filter((row) => row.type !== "special").map((row) => row.path_token), conflicts: [], links: [{ path_token: token("2025/current"), target_token: token("Отпуск") }], metadata: { files: 19, directories: 3, symlinks: 1, hardlinks: 2, sparse: 1, acl: 3, xattrs: 4, capabilities: 0, owners: ["99:100"] } },
  convertdirectory: { action: "convertdirectory", path: "Фото 2026", entries: 1204, bytes: 48 * GiB, empty: false, hardlinks_outside: 0, fifos: 0, sockets: 0, complete: true },
  "balance-start": { action: "start", mountpoint: "/mnt/cache", filters: { dusage: 15, limit: 10 }, filter_summary: { data: "usage=15,limit=10", metadata: "Not modified" }, ownership: "Tracked by Director (allows Pause / Resume / Cancel)", schedule_warning: null },
};
const known = (entries) => ({ status: "known", entries, reason: "" });
export const data = {
  now, pool, inventory, definitions, active, jobs, files, candidates, reviews, oldDisk,
  members: Object.fromEntries(devices.map((row, i) => [row.devid, i ? { by_id: oldDisk.by_id, serial: oldDisk.serial, model: oldDisk.model } : { by_id: oldDisk.by_id.replace(/2$/, "1"), serial: row.serial, model: oldDisk.model }])),
  broken: { ...diagnostics, health: "error", warnings: ["Missing device", "Nonzero device error counters", "Data uses several profiles: RAID1, single"], devices: [{ ...devices[0], errors: ["3", "0", "1", "0", "0"], health: "error" }, { devid: "2", path: null, missing: true, total_bytes: devices[1].total_bytes, used_bytes: devices[1].used_bytes, errors: null, serial: null, state: "missing", kernel_state: null, health: "missing", rotation: null }], profiles: [profile("Data", "RAID1", 2590 * GiB, 2412 * GiB, "critical"), profile("Data", "single", 12 * GiB, 3 * GiB), profile("Metadata", "RAID1", 13 * GiB, 12 * GiB, "warning")] },
  overview: {
    timestamp: now, stale: false, alerts: [{ job_id: "job-failed", code: "JOB_FAILED" }, { job_id: "job-recovery", code: "JOB_RECOVERY" }], issues: [],
    protection: definitions.map(({ id, kind, name, enabled, last_job }) => ({ id, kind, name, enabled, last_job })),
    maintenance_history: [{ time: now - 7200, label: "/mnt/nvme_projects", severity: "warning", reasons: ["Space is above the warning threshold (83%)"] }, { time: now - 400000, label: "/mnt/cache", severity: "ok", reasons: [] }],
    maintenance_schedules: { complete: true, schedules: [{ owner: "Unraid", section: "balance_cache", type: "balance", pool: "cache", active: true, mode: 2, schedule: {} }] },
  },
  replies: {
    quota_state: { known: true, fsid: pool, state: { enabled: true, consistent: true, rescan_running: false }, groups_included: true, alerts: [{ severity: "warning", reason: "Qgroup 0/256 uses 83.3% of its referenced limit." }], groups: subvolumes.slice(0, 9).map((row, i) => ({ id: "0/" + row.ref.subvol_id, referenced: text((500 - i * 31) * GiB), exclusive: text((120 - i * 9) * GiB), max_referenced: i ? null : text(600 * GiB), max_exclusive: null })) },
    space_du: { ok: true, total: text(500 * GiB), exclusive: text(120 * GiB), set_shared: text(380 * GiB), partial: false },
    compression_probe: { files: 2000, data_bytes: text(120 * GiB), compressed_bytes: text(71 * GiB), shared_bytes: text(96 * GiB), unreadable_entries: 0, skipped_nested: 1, truncated: true },
    usage: { smb: known([{ name: "photos", path: "/mnt/cache/photos" }]), nfs: known([]), docker: known([{ name: "immich", state: "running", path: "/mnt/cache/photos", destination: "/usr/src/app/upload", evidence: "exact" }]), vm: { status: "unavailable", entries: null, reason: "Trusted Libvirt client is unavailable" } },
    nocow_probe: { schema: 1, has_nocow: true, mount_nodatacow: false, mount_nodatasum: false, root_nocow: false, scanned_entries: 1000, nocow_files: 3, nocow_dirs: 1, skipped_nested: 2, unreadable_entries: 0, truncated: true, max_entries: 1000, max_depth: 8, samples: ["domains/win11/vdisk1.img", "appdata/postgres/data"] },
    preferences: { menu_location: "Main:2", job_retention_days: 30, refresh_hdd: 0, refresh_ssd: 30, notifications_enabled: true, space_warning_percent: 80, space_critical_percent: 90, snap_max_days_alert: 30, snap_prefix: "", snap_pattern: "Y-m-d-His" },
    preferences_preview: { valid: true, errors: {}, snapshot_preview: "photos_2026-12-26-120000" },
    credentials: [{ id: "cred-1", name: "Office NAS", host: "nas.example", port: 22, user: "root", fingerprint: "SHA256:uNiVztksCsDhcc0u9e8BrDJhhUuqBxLrqQ4kpgqF5nM", revision: 1, used_by: ["Offsite"] }, { id: "cred-2", name: "Дача", host: "192.0.2.4", port: 2222, user: "root", fingerprint: "SHA256:aaVztksCsDhcc0u9e8BrDJhhUuqBxLrqQ4kpgqF5nM", revision: 1, used_by: [] }],
    external: { complete: true, records: [{ path: "/boot/config/plugins/snapshots/snapshots.cfg", status: "active", reason: "" }], blockers: [], snapshots_plugin: true },
    hooks: { directory: "/boot/config/plugins/btrfs.director/hooks", hooks: [{ name: "immich-stop.sh", usable: true }, { name: "immich-start.sh", usable: true }, { name: "open.sh", usable: false, problem: "writable by others" }] },
    retention_plan: { blocked: false, keep: [managed(0), "snaps/photos before the import"], delete: [{ ref: { uuid: managed(1) }, target_id: null }], decisions: {}, targets: [], warnings: [] },
    directories: { complete: true, directories: ["Отпуск", "Фото 2026", "raw exports", ".btrd-restore-j" + "b".repeat(40)] },
    btrbk_preflight: { schema: 1, definition_id: "r1", btrbk: "0.32.7", config: "timestamp_format long\nvolume /btrd/source/0\n  snapshot_dir /btrd/snapshots/r1\n  target /btrd/targets/local_n\n", config_check: { ok: true, output: "" }, cleanup: true, hooks: [], problems: [], not_run: null, dry_run: { ok: true, exit: 0, output: "format=\"transaction\"", actions: [{ type: "snapshot", status: "dryrun_success", target: "/btrd/snapshots/r1/btrd_r1.20261227T0200+0000", source: "/btrd/source/0", message: "" }, { type: "send-receive", status: "dryrun_success", target: "/btrd/targets/local_n/btrd_r1.20261227T0200+0000", source: "/btrd/snapshots/r1/btrd_r1.20261227T0200+0000", message: "" }] } },
    property_read: { property: "compression", value: "zstd" },
    recovery_review: { action: "recovery-acknowledge", token: "t", summary: { job_id: "job-recovery", discovery: { objects: [{ status: "present", ref: appdata }], receives: [], issues: [] }, retained: [{ ref: subvolumes.find((row) => row.managed).ref }] } },
    balance_status: diskDiagnostics.balance,
  },
};

/* Serialized into the page: no outside names. */
export function fakeApi(data, flags) {
  return async (action, payload = {}) => {
    if (flags.hang?.includes(action)) return new Promise(() => {});
    if (flags.fail?.includes(action)) throw Object.assign(new Error(flags.failure || "NATIVE_FAILED"), { code: flags.failure || "NATIVE_FAILED" });
    const first = data.inventory.filesystems[0];
    if (action === "inventory" || action === "refresh") {
      if (flags.empty) return { ...data.inventory, filesystems: [] };
      if (flags.unread) return { ...data.inventory, first_check: Boolean(flags.first), filesystems: data.inventory.filesystems.map((fs) => ({ ...fs, checked: false, checked_at: null, diagnostics: null, subvolumes: [] })) };
      if (flags.broken) return { ...data.inventory, filesystems: [{ ...first, diagnostics: data.broken }] };
      if (flags.healthy) return { ...data.inventory, filesystems: [first] };
      return data.inventory;
    }
    if (action === "preferences")
      return {
        ...data.replies.preferences,
        destructive_mode: !flags.modeOff,
        destructive_actions: ["delete", "delete-snapshots", "rollback", "movedirectory", "deletedirectory", "cleanupmutation", "convertdirectory", "resumeconversion", "convert", "restore", "device-add", "device-remove", "device-replace", "stop_processes"],
        destructive_shrink_actions: ["device-resize"],
        notifications_enabled: !flags.alertsOff,
      };
    if (action === "review" && payload.action === "delete" && flags.nested) {
      const nested = [
        { path: "/mnt/cache/photos/raw", uuid: "raw", ro: false },
        ...Array.from({ length: 24 }, (_, i) => ({ path: "/mnt/cache/photos/.snapshots/Фото перед импортом " + (i + 1) + "/photos", uuid: "n" + i, ro: true })),
      ];
      if (!payload.recursive)
        throw Object.assign(new Error("This subvolume holds " + nested.length + " other subvolumes, so it cannot be deleted alone. Nothing was deleted."), { code: "NESTED_SUBVOLUMES", nested });
      return { action: "delete", token: "t", scope: {}, summary: { ok: true, path: "/mnt/cache/photos", nested } };
    }
    if (action === "review" && payload.action === "device-stats-reset")
      return { action: payload.action, token: "t", scope: { objects: [payload.ref] }, summary: { action: payload.action, mountpoint: "/mnt/cache", devices: [{ devid: "1", path: "/dev/sdb1", stats: { write: "3", read: "0", flush: "1", corruption: "0", generation: "0" } }], missing: ["2"] } };
    if (action === "overview") {
      const filesystems = (flags.empty || flags.unread ? [] : flags.healthy || flags.broken ? [first] : data.inventory.filesystems).filter((fs) => fs.diagnostics).map((fs) => ({ fsid: fs.fsid, mountpoint: fs.mountpoint, media: fs.media, checked_at: fs.checked_at, health: (flags.broken ? data.broken : fs.diagnostics).health, diagnostics: flags.broken ? data.broken : fs.diagnostics }));
      return { ...data.overview, filesystems, notifications_off: Boolean(flags.alertsOff), ...(flags.empty || flags.healthy || flags.unread ? { alerts: [], protection: [] } : {}) };
    }
    if (action === "jobs" && flags.services) return { active: [], jobs: [], running: 0, total: 0, policy: { days: 30 }, services: flags.services };
    if (action === "jobs") return flags.none || flags.empty || flags.healthy ? { active: [], jobs: [], running: 0, total: 0, policy: { days: 30 } } : { active: data.active, jobs: data.jobs, running: data.active.length, total: data.jobs.length, offset: 0, limit: 100, policy: { days: 30 }, operation: { job: "job-replicating", label: "the replication job of /mnt/cache/photos", minutes: 15, blocks: true } };
    if (action === "definitions" && flags.blocked) {
      const reasons = { p1: "STATE_UNAVAILABLE", p2: "FILESYSTEM_ABSENT", p3: "GRANT_MISMATCH" };
      return data.definitions.map((row) => (reasons[row.id] ? { ...row, enabled: true, next_run: null, schedule_reason: reasons[row.id] } : row));
    }
    if (action === "definitions") return flags.none ? [] : data.definitions;
    if (action === "diagnostics") return (data.inventory.filesystems.find((fs) => fs.fsid === payload.ref?.fsid) || first).diagnostics;
    if (action === "files") return { entries: flags.noFiles ? [] : data.files, total: flags.noFiles ? 0 : data.files.length, offset: 0, limit: 100, display_path: "/2025", parent_token: "" };
    if (action === "device_options")
      return { managed: flags.managed ? "Unraid keeps the device assignment of this filesystem: it is an Unraid pool. Change its devices on the Main page." : null, candidates: flags.managed ? [] : data.candidates, members: data.members, replace: flags.managed ? null : flags.replacing ? { state: "running", progress_1000: 425, write_errors: "0", read_errors: "0" } : { state: "never", progress_1000: 0, write_errors: "0", read_errors: "0" }, job_id: flags.replacing ? "job-7" : null };
    if (action === "replication_preview") {
      const target = { id: "local_n", type: "local", label: "/mnt/nvme_projects", available: true, fsid: data.inventory.filesystems[1].fsid, mountpoint: "/mnt/nvme_projects" };
      return { schema: 1, ready: Boolean(flags.ready), definition_id: payload.id, source_label: "photos", targets: [target], blockers: flags.ready ? [] : [{ code: "RECEIVER_PARENT_UNVERIFIED", message: "The destination holds snapshot copies that could not be verified.", target_id: "local_n", target_label: target.label, fsid: target.fsid, mountpoint: target.mountpoint, snapshots: [{ uuid: "bad", name: ".btrfs-director/receives/local_n/btrd_r1.20261224T0100+0000" }] }] };
    }
    if (action === "review") {
      if (flags.refuse === payload.action) throw Object.assign(new Error("IDENTITY_CHANGED"), { code: "IDENTITY_CHANGED" });
      if (payload.device) {
        const plan = { action: payload.action, mountpoint: "/mnt/cache", devid: payload.device.devid };
        if (plan.devid) plan.current = data.oldDisk;
        if (payload.device.device) Object.assign(plan, { device: data.candidates[0], checked: "No known signature, samples of the disk are zero" });
        if (payload.device.size) Object.assign(plan, { size: payload.device.size, device_bytes: data.oldDisk.total_bytes });
        return { action: payload.action, token: "t", scope: { objects: [payload.ref] }, summary: plan };
      }
      return { action: payload.action, token: "t", expires: data.now + 600, scope: payload, summary: data.reviews[payload.action] || {} };
    }
    return data.replies[action] ?? {};
  };
}

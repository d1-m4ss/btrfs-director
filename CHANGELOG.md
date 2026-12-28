### 2026.12.28.5

- **Fix:** a filesystem with Docker data in a folder on Btrfs is no longer view-only. Docker mounts `system/docker/btrfs` on itself and keeps the layers of images and containers there as subvolumes; BTRFS Director could not read them and refused every change on that filesystem. These subvolumes are now left out, and the Subvolumes page says how many and where.
- When the subvolume list cannot be read completely, the message names the subvolume and the reason.

### 2026.12.28.4

First public release.

- **Subvolumes:** tree of subvolumes and snapshots with sizes (with or without quotas); create, snapshot, clone, rename, delete, protect, roll back, properties, POSIX ACL, quotas, compression measurement, recompression and defragmentation, usage by shares, containers and VMs.
- **Folders:** move, rename, delete and convert a folder to a subvolume.
- **Snapshot File Manager:** browse a read-only snapshot, download ZIP archives, review and run a file restore.
- **Snapshot policies:** schedules, retention with a preview, pre and post hooks, a snapshot folder of your choice.
- **Replication:** local and SSH destinations with the bundled, unchanged btrbk 0.32.7; inspection before the first run, verified results, bandwidth limit, send stream v1 or v2.
- **Scrub and balance:** manual runs and per-filesystem schedules, progress, advice on whether a balance is needed.
- **Devices & Health:** profiles, error counters; add, remove, replace and resize disks of Btrfs filesystems outside the Unraid array and pools.
- **Jobs:** progress, errors, stage history and recovery review.
- Unraid notifications, space thresholds, diagnostic bundle, Unraid themes.
- Sleeping hard disks are not read just because a page is opened.

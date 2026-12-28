### 2026.12.29.1

- **Enable is no longer refused because of other snapshot tools.** A policy or replication job used to be saved but left off while the Snapshots plugin, a User Script or btrbk mentioned snapshots. Now it is enabled at once, and the page names the other tools in one note. Automatic deletion removes only snapshots BTRFS Director created itself.
- A new policy or job is named after its subvolume (`media`, then `media 2`); the name can be changed. An empty name is refused in plain words before the review.
- Policy form: the name and the subvolume share a row, the missed-run alert is below them.
- The actions of a policy or job use one button style; Enable stands out while it is off.
- Folders named `.snapshots` are not offered as a subvolume to snapshot.
- **Fix:** creating a subvolume with a name that a folder or file already holds is refused at the review, and the message says how to convert that folder to a subvolume. It used to leave a job in "needs inspection" and a staged subvolume.
- The Space Management card of a subvolume shows that subvolume: its size, its share of the filesystem, the other data and the free space. It used to show the same filesystem numbers on every subvolume.
- "Show folders in tree" is remembered in the browser, with the folder names, so the folders are in the tree again the next time the page is opened. Refresh reads them again.
- Old snapshot deletion that is off reads Off in the details as in the list; the review uses the text font; a clipped column title is shorter.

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

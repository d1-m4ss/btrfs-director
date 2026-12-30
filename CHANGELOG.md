### 2026.12.30.2

- **Diff parser performance (linear O(N)):** replaced the O(N²) directory-rename scan in `btrd-file-ops.pl` (and the PHP fallback parser) with a parent-to-children subtree index so comparing tens of thousands of new files (`mkfile` + `rename`) finishes in seconds instead of timing out, including nested files modified before an ancestor directory rename.
- **Accurate overflow (>100,000 changes) summary:** overflow mode now tracks temporary `o*-*` names from `btrfs send` instead of counting raw stream commands, so temporary names never appear in the Top-level folders table and new files count as `Added` rather than `Renamed`.
- **Restore & download modified files inside renamed folders:** files modified or attribute-changed inside a renamed folder now record their pre-rename `old_path` and `old_path_token`, so restoring or downloading the `Older (From)` version resolves the original path in the older snapshot.
- **Streaming NDJSON diff cache:** Diff results are now stored and paged as line-delimited compact JSON, cutting PHP memory usage for 100,000-entry comparisons well below the 128 MiB limit.
- **Safer defaults & accuracy:** attribute-only changes (`chmod`/`chown`/`xattr`/`chattr`) now start as `entry_type: unknown` (preventing false file Download buttons on folders before browse enrichment); if the snapshot's original subvolume is missing, the Restore dialog no longer auto-selects another writable subvolume or `Overwrite` mode.
- **Tests & documentation:** added direct Perl parser contract tests (including a 40,000-file benchmark), registered the native Btrfs `diff` suite in `tests/native/diff.php`, and updated `README.md` and `docs/KNOWN_LIMITATIONS.md` for Diff and `copy-beside` restore.

### 2026.12.30.1

- **Snapshot File Manager / Diff:** unified **File Manager / Diff** inside the Snapshot File Manager (Diff starts Off by default so browsing stays fast and never wakes sleeping HDDs). Compares any two read-only snapshots of the same subvolume — ordered Older (From) → Newer (To) by generation — using confined `btrfs send --no-data -p | btrfs receive --dump`, with 5 change kinds (`Added`, `Modified`, `Deleted`, `Renamed`, and dedicated `Attributes only`), changed-byte estimates, collapsed deleted folders (including nested kernel temp-rename chains), `Folders` / `All changes` views, and >100,000-change / size-cap folder drill-down (`Compare folder`).
- **Live (Current data) comparison:** creates a private read-only temporary snapshot, runs the comparison in the background while you keep browsing, and immediately deletes the temporary snapshot upon completion, Cancel, or crash reconciliation so deleted files free disk space right away.
- **Jobs & notifications:** comparisons wait behind active balances on the same filesystem, send a single Unraid notification when taking 30 seconds or longer, cache results in RAM (24 h snapshot / 1 h live), reopen from **Jobs → Open Diff** without waking sleeping HDDs, and can be deleted manually via **Delete record**. Temporary snapshot release dialogs clearly disclose deletion before confirmation.
- **New restore mode — Copy next to current item (`*.restore.*`):** restores selected files or folders beside live paths (e.g. `config.yaml` → `config.restore.yaml`) without overwriting existing files, refusing collisions and preserving & readback-verifying owner, mode, POSIX ACLs, extended attributes, nanosecond mtime (including newly created missing ancestor directories), hard links, and non-following symlinks.
- **UX & mobile:** File Manager / Diff stays open across periodic background refreshes, hides the sleeping-HDD unread card while viewing cached Diff results, surfaces queue-start warnings in the Diff banner, and uses a dedicated 6-column responsive mobile layout for Diff tables and controls.

### 2026.12.29.4

- **Fix:** `Delete finished jobs` now also deletes cancelled and failed job records that hold nothing (for example a `Create` that was refused because the name was taken), not only completed ones. Running work, recovery and retained data, damaged journals, scrub and balance control records and the newest result of each policy or replication are still kept.
- **Jobs:** a trash icon in the header of each finished job card deletes that one record (after a confirmation) without opening the card.
- **Plugins page:** the plugin now shows its name, a short description and a Support Thread link in the Unraid plugin list.

### 2026.12.29.3

- **Jobs:** added a `Delete record` button inside each finished job card (with confirmation) to remove a single chosen job record without touching data, while keeping active, recovery, retained-hold, damaged-journal and scrub/balance control records protected and preserving policy last-result history.
- **Fix:** `Delete finished jobs` without "Everything" now deletes cleanly completed `Create`, `Convert directory`, `Snapshot` and `Clone` records that hold no retained objects, and highlights the status notice when 0 records are removed.
- **Community Applications:** updated `<Support>` to the Unraid Forum support thread and refreshed template screenshots.

### 2026.12.29.2

- **Fix:** new subvolumes inherit the owner, mode and POSIX ACLs (access and default) of their parent folder instead of `root 0700`, so shares and containers can access them right away.
- **Fix:** `Clone` is offered only on read-only snapshots (writable subvolumes point to `Snapshots → Operations → Clone`), and Review refuses an invalid clone or name before a job is queued.
- **Fix:** taking a snapshot or clone onto a taken name ends as failed with the conflicting path instead of leaving a job in "needs inspection"; snapshots behind nested mount points are never recorded as deleted on an interrupted cleanup.
- **Jobs:** `Cancel owned job` and `Delete finished jobs` now ask for confirmation first; elapsed and running durations use readable units (`1 h 6 min`, `1 d 3 h`) instead of raw seconds; the `Open in Jobs` button is hidden on the Jobs page.
- **Forms & status:** empty subvolume, policy and replication names are refused immediately with focus on the name field and the alert visible above the buttons; creating a policy or replication job shows a confirmation banner while preserving any standing list warning; long policy names truncate between words and wrap on narrow screens.
- **Navigation & copy:** `Devices & Health` stays highlighted on `Filesystem & scrub`; singular counts (`1 visible object`, `1 match`).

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

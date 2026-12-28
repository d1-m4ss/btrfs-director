# BTRFS Director

**English** · [Русский](README.ru.md)

Manage Btrfs in the Unraid WebGUI: subvolumes and snapshots, a **Snapshot File Manager**, scheduled snapshot policies, and replication to another disk or over SSH with the bundled, unchanged **btrbk 0.32.7**.

> **Status: first public release, beta.** Tested locally, with real Btrfs in Linux containers and in an Unraid 7.3.3 virtual machine. It has **not** been tested across physical hardware; see [docs/TESTING.md](docs/TESTING.md). Keep an independent backup.

![Subvolumes tree with sizes and snapshots](docs/images/subvolumes.png)

## Requirements

- **Unraid 7.3.3 or newer**, x86_64, with at least one Btrfs filesystem.
- The plugin uses the system PHP, Perl, `btrfs`, rsync and ACL tools. Remote replication needs OpenSSH; a bandwidth limit needs `mbuffer`.

## Install

1. Open **Plugins → Install Plugin** in Unraid.
2. Paste this URL and click **Install**:

   ```text
   https://raw.githubusercontent.com/d1-m4ss/btrfs-director/main/plugin/btrfs.director.plg
   ```

3. Open **Main → BTRFS Director**.

The plugin package is contained in that one file, checked against its SHA-256. Installation changes no data. See [installation, upgrades and removal](docs/INSTALLATION.md).

**Two switches are off after a fresh install:** automation (each policy and replication has to be enabled after a review) and **Destructive Mode** in Settings (until then delete, rollback, restore and device changes are refused). An enabled policy with automatic deletion removes its own expired snapshots even while Destructive Mode is off.

Unraid notifications and the counting of subvolume sizes are on by default; both can be turned off in Settings. See [when disks are read](docs/INSTALLATION.md#when-disks-are-read).

## Features

| Area | What you can do |
| --- | --- |
| Overview | Health, used and available space, warnings, what needs attention |
| Subvolumes | Tree with sizes; create, snapshot, clone, rename, delete, protect, roll back; properties, POSIX ACL, quotas, compression, defragmentation; usage by shares, containers and VMs |
| Folders | Move, rename, delete, convert a folder to a subvolume |
| Snapshot File Manager | Browse a read-only snapshot, download ZIP, review and restore files |
| Snapshot Policies | Scheduled snapshots and retention by btrbk, with a preview; pre and post hooks |
| Replication | btrbk send/receive to local and SSH destinations, schedules, verified results |
| Filesystem & scrub | Scrub and balance, their schedules and progress, whether a balance is needed |
| Devices & Health | Profiles, error counters; add, remove, replace, resize disks (only for Btrfs filesystems outside the Unraid array and pools, such as Unassigned Devices) |
| Jobs | Progress, errors, stage history, recovery review |
| Settings | Notifications and thresholds, snapshot names and folder, refresh timers, menu location, diagnostic bundle |

## Screenshots

All pictures show the real interface with invented demo data.

| | |
| --- | --- |
| ![Overview](docs/images/overview.png) Overview | ![Snapshots](docs/images/snapshots.png) Snapshots |
| ![File Manager](docs/images/file-manager.png) Snapshot File Manager | ![Snapshot policy](docs/images/snapshot-policy.png) Snapshot Policies |
| ![Replication](docs/images/replication.png) Replication | ![Scrub and balance](docs/images/maintenance.png) Schedules and balance advice |
| ![Running scrub](docs/images/scrub-running.png) Running scrub | ![Jobs](docs/images/jobs.png) Jobs |
| ![Quota settings](docs/images/quota.png) Quota settings | ![Settings](docs/images/settings.png) Settings |
| ![Light theme, overview](docs/images/overview-light.png) Light theme | ![Light theme, subvolumes](docs/images/subvolumes-light.png) Light theme |

## Safety

- No `btrfs check --repair`, no automatic repair, no automatic defragmentation. A balance starts by itself only from a schedule you turned on.
- Every change goes through review, confirmation, a second check of the object, execution and a read-back. What cannot be proved is marked for inspection and not repeated on its own.
- A local snapshot is a restore point on the same disk. **It is not a backup.**
- Removing the plugin removes its code only. Settings, snapshots, copies on receivers and recovery data stay.
- SSH private keys for remote replication are stored unencrypted on the flash drive, and so are included in flash backups.

## Limitations

The full list is in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). The most important:

- Physical hardware, power loss and a licensed Unraid array have not been verified.
- A filesystem whose only device is a partition cannot be replaced or removed. Disks of the array and of pools are refused for device operations.
- Nested subvolumes are not part of a snapshot, so they are not restored, archived or rolled back.
- A scrub started by Unraid or a console cannot be cancelled here.
- Narrow screens are not a supported layout.

## Help

[Troubleshooting](docs/TROUBLESHOOTING.md) · [GitHub Issues](https://github.com/d1-m4ss/btrfs-director/issues). Include the Unraid version, what you did and the error text; remove private names and addresses.

## Build from source

The package needs a static x86_64 Linux helper, built on Linux (Debian 13):

```sh
gcc -static -std=c11 -O2 -Wall -Wextra -Werror -D_FORTIFY_SOURCE=2 \
  -fstack-protector-strong -Wl,-z,relro,-z,now src/native/btrd-fs.c -o /tmp/btrd-fs
python3 tools/build-installer.py --helper /tmp/btrd-fs --output artifacts/candidate
python3 tools/check-package.py artifacts/candidate
```

Without `--plugin-url` the result is a PLG for a local install from the flash drive. Checks: `npm ci`, `npm test`, `npm run test:gui` (see [docs/TESTING.md](docs/TESTING.md)).

## License and credits

[GPL-3.0-or-later](LICENSE). Parts ported from [ZFS Director](https://github.com/d1-m4ss/zfs-director), a successor of [ZFS Master](https://github.com/IkerSaint/ZFS-Master-Unraid) by Carlos Rodriguez (IkerSaint), keep GPL-2.0-or-later. [btrbk](https://github.com/digint/btrbk) is bundled unchanged under GPL-3.0-or-later. The native helper is statically linked with the GNU C Library (LGPL-2.1-or-later). Details: [NOTICE.md](NOTICE.md). Developed using AI-assisted coding tools.

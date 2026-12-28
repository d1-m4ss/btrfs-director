# BTRFS Director provenance

The paths below are relative to `src/`. The Debian source package of the C library linked into the helper is attached to each GitHub release.

BTRFS Director additions are copyright (C) 2026 [d1-m4ss](https://github.com/d1-m4ss).
The distribution as a whole is provided under GPL-3.0-or-later; the full text is
in `LICENSE` at the repository root (the same text as `src/COPYING`). No warranty is provided.

## Ported from ZFS Director

ZFS Director is a plugin of the same author and a successor of ZFS Master. The
parts listed here were copied, translated or closely modelled on its code. They
keep GPL-2.0-or-later (`vendor/licenses/GPL-2.0.txt`).

Original ZFS Master: Carlos Rodriguez (IkerSaint), copyright 2021,
GPL-2.0-or-later. ZFS Director additions: copyright (C) 2026 d1-m4ss,
GPL-2.0-or-later. ZFS Director's backend and interface work includes adaptations
from https://github.com/dlang123/ZFS-Master-Unraid at commit
fe7b59a43cdff7a5d0bff36779051c8cdfd10b91. Its vector artwork is distributed under
GPL-2.0-or-later. This does not assign the new Btrfs work to those authors.

| Here | From ZFS Director |
| --- | --- |
| `scripts/btrd-file-ops.pl`: FD confinement, target-FID creation authentication, metadata copy, folder move, delete and conversion | `zfsm-directory.pl`, `zfsm-files.pl`, `zfsm-copy-confined.pl`, baseline 576b9f4a059554bce8f005a5246519c313886281 |
| `include/BTRDDirectories.php`: steps and refusals of folder actions | folder actions |
| `include/BTRDUsage.php` | `ZFSMUsage.php`, `ZFSMUsageOwnership.php` |
| `include/BTRDBusy.php` | `ZFSMDestroyBusy.php` |
| `include/BTRDDiagnosticBundle.php` | `ZFSMCompatibility.php` |
| `include/BTRDArchive.php`: link target validation | `zfsmValidateLinkTargetPath` |
| `include/BTRDQuotas.php`: usage alerts | `zfsmQuotaUsageAlerts` |
| `include/BTRDNotifications.php`: missed-run alert | replication lag alerts |
| `include/BTRDHistory.php`, `include/BTRDJobs.php`: job records, their times, deleting finished jobs, last results | Jobs, `ZFSMLastResults` |
| `include/BTRDPreferences.php`: subvolume name filter | `dataset_exclusion` |
| `frontend/BTRDWorkspace.js`, `frontend/BTRDWorkspace.css`: shell, workspace, dialogs, protection screens, action menus, symbols, wording | `ZFSMWorkspace.js`, `ZFSMWorkspace.css`, `ZFSMProtection.js` and the other frontend modules, baseline 2026.12.20.2 and later |
| `frontend/tokens.css`, `frontend/components.css` | Modern Dense Infra design tokens and components as used in ZFS Director 2026.12.20.2 |

## btrbk

`vendor/btrbk/btrbk` is the unchanged btrbk v0.32.7 Perl script from
https://github.com/digint/btrbk/tree/v0.32.7, distributed under
GPL-3.0-or-later. Its license is `vendor/btrbk/COPYING`; the pinned source and
hash are in `vendor/btrbk/PROVENANCE.json`. No system btrbk installation is
replaced.

## C library in the native helper

`native/btrd-fs` is linked statically. It contains parts of:

- **the GNU C Library (glibc)**, copyright (C) Free Software Foundation, Inc. and
  others, licensed under the GNU Lesser General Public License, version 2.1 or
  later (`vendor/licenses/LGPL-2.1.txt`). The library and its use are covered by
  that license. The test builds use the unchanged glibc 2.41-12+deb13u6 of
  Debian 13; its source is the Debian source package `glibc` of that version
  (https://snapshot.debian.org/package/glibc/2.41-12%2Bdeb13u6/).
- **libgcc and the GCC start files** (GCC 14.2.0), under GPL-3.0-or-later with the
  GCC Runtime Library Exception 3.1, which permits this distribution.

You may change the C library and link the helper again. The complete source of
the helper is in `native/`. On Debian 13 for x86_64:

```sh
gcc -static -std=c11 -O2 -Wall -Wextra -Werror -D_FORTIFY_SOURCE=2 \
  -fstack-protector-strong -Wl,-z,relro,-z,now native/btrd-fs.c -o btrd-fs
```

The plugin checks the SHA-256 of the helper recorded in `liveplugin.json`; a
rebuilt helper needs a rebuilt package (`tools/build-installer.py` in the source
archive).

## Not redistributed

System Perl, PHP, rsync, ACL tools, btrfs-progs and OpenSSH are runtime
dependencies. This package does not contain or replace them.

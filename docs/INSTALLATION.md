# Installation, upgrades and removal

## Requirements

- Unraid 7.3.3 or newer on x86_64, with at least one Btrfs filesystem.
- System tools of Unraid: PHP 8.3+, Perl with JSON::PP, Digest::SHA and
  MIME::Base64, btrfs-progs, rsync, getfacl and setfacl. OpenSSH enables remote
  replication; a bandwidth limit needs mbuffer. The plugin installs none of them
  and replaces none.
- btrfs-progs 6.14 and 7.3 were tested in Linux containers, 7.1 on Unraid 7.3.3.
  Another version gives a warning in Settings and switches nothing off.

## Install

Open **Plugins → Install Plugin**, paste this URL and click **Install**:

```text
https://raw.githubusercontent.com/d1-m4ss/btrfs-director/main/plugin/btrfs.director.plg
```

Then open **Main → BTRFS Director**. The package is embedded in the PLG; the
installer checks its SHA-256 and verifies all installed files before activating
them. A fresh installation changes no data and needs no setup step.

Policies and replications are saved disabled; enabling each one is a separate
review. **Destructive Mode** in Settings is off: delete, rollback, restore and
device changes are refused until you turn it on. An enabled
policy with automatic deletion removes its own expired snapshots even while Destructive Mode is off.

## Upgrade

Update from the Plugins page like any other plugin. Settings, state, snapshots and
receives are kept. An upgrade is refused while a job is queued or running or a
recovery is pending.

## Remove

Remove the plugin on the Plugins page. Only its code is removed; see
[Start, stop, upgrade and removal](#start-stop-upgrade-and-removal).

## Where Director keeps its state

- Definitions, jobs, ownership records, credentials, preferences and recovery
  evidence are on the flash drive, in
  `/boot/config/plugins/btrfs.director/state`, next to `settings.json`. No folder
  is created on a pool for them.
- Locks, reviews, downloads, check results, ZIP archives and the status of a
  running scrub are in RAM, in `/var/lib/btrfs.director/run`. A reboot empties
  it: an archive expires and is made again on request.
- The status of a scrub is copied to the flash when the scrub ends or is
  interrupted, or the array stops. After a power loss there is no copy, so
  **Resume** is unavailable and says so.
- A `Prepare ZIP` archive keeps its size limits and is refused unless a quarter
  of the available memory stays free. A folder above 512 MiB is downloaded with
  `Download folder`, which streams a ZIP directly from the snapshot without a
  RAM artifact or size limit (no resume).
- Receivers, saved originals and quarantine stay on the filesystem they belong
  to, under `.btrfs-director/`.

Settings of an earlier test build, which kept its state on a pool, are refused
with `SETTINGS_LEGACY`, and nothing is migrated. Remove that plugin first, so
that its own code releases its state bind and cron launcher, then remove
`/boot/config/plugins/btrfs.director/settings.json` and install again. The old
`.btrfs-director/state` folder on the pool is not used and is not changed.

## When disks are read

Opening the page reads no disk: it shows the stored result of the last check. A
filesystem is checked on **Refresh**, on the timer chosen for HDD or for
SSD/NVMe, after a job that used it, and by an action itself when you confirm it.
The timers are Off, 30 s, 1, 2, 5, 15 or 30 min; the default is Off for HDD and
30 s for SSD/NVMe. A filesystem whose media cannot be told apart is marked
unknown.

Disks are also read without anyone asking:

- **After an installation and after each array start** every Btrfs filesystem is
  read once (after an installation only if the array is already started). This
  can spin up sleeping hard disks and has no switch.
- **In the background, while Unraid notifications are on** (the default), the
  pass that runs every minute reads a filesystem again when its timer is due,
  also with the page closed. With the default timers that is SSD/NVMe only. A
  timer set for HDD keeps those disks from sleeping. **Settings** has the switch
  for notifications and the two timers.
- **Subvolume sizes** (on by default, **Settings → Show subvolume sizes**) are
  counted in the background, and only on disks that are not asleep.
- **Health and space** of an already checked filesystem are refreshed about every
  5 minutes from what the kernel holds in memory; a sleeping disk stays asleep.

The Snapshot File Manager shows a loader while it reads a folder. A spun-down
hard disk may not answer within the ordinary 10-second preview limit: instead
of the raw execution-limit error, the dialog explains that the disk is asleep
and offers **Spin up disk and retry**. That request shares one total wake
deadline of up to a minute across its bounded read steps (identity, list,
browse), never above configured step limits (usually the disk wakes on the
first step). It stays bounded and read-only and does not run a spin-up command
or change any disk setting. Other loads after the notice do not send `wake`.

**Settings → Snapshot folder** chooses where new snapshots go. The default is
the plugin's hidden folder: `<pool>/.btrfs-director/snapshots/`. With an own
folder, for example `.snapshots`:

- a snapshot made by hand goes to `<pool>/.snapshots/<source>/<name>`;
- a schedule or replication job created from then on keeps its snapshots in
  `<pool>/.snapshots/<source>/btrd_<job id>/`, a subvolume that only this job
  writes, so automatic deletion and replication never meet other snapshots;
- `<source>` is the source path with `/` written as `.` (`media.music`); a real
  dot in a name is written `%2E`.

Jobs that already exist keep their folder and nothing is moved. An existing
folder is used as it is; missing folders are created as root-owned folders
readable by everyone, so a snapshot there is reachable with the same file
permissions it has itself. Neither the folder nor a folder above it may be a
subvolume, except one named `.snapshots`. A link or a file in its place, or in
the place of the folder of a source, and a read-only folder are refused by the
snapshot or the job; saving the setting reads no disk. A job whose folder can no longer be used fails and says so: choose a
folder in Settings if needed, then edit and save the job. A subvolume named
`.snapshots` is not a row of the Subvolumes list unless **Show recovery files**
is on; its snapshots stay in the Snapshots tab of the source and of the
filesystem.

Snapshot names are generated automatically from the subvolume path and UTC
date/time plus a short uniqueness suffix (`data-games-2026-12-24-210000-256-a1b2`);
there is no editable name field for a new snapshot. The review returns
`name`; an API client must send that reviewed `name` back in the execute
payload (the UI does). A read-only snapshot cannot be snapshotted and a new
subvolume cannot be created inside it; its Snapshots tab lists the snapshots
stored inside its path (as do `.snapshots` containers), while ownership counts
and rollback stay on the history chain. Compression is collected for writable
user subvolumes during a filesystem check (`Refresh`, timer or after a job) and
shown with creation time from the stored inventory in Overview and Properties;
selecting a subvolume reads no disk (an older record without it says `Refresh
to read`, a failed read `Unavailable`). A subvolume Space Management card always
shows filesystem Used/Available and only shows Referenced/Exclusive when quota
accounting is enabled and consistent (qgroups are not additive).

## Start, stop, upgrade and removal

A launcher in cron runs once a minute while a Btrfs filesystem is mounted,
notifications are on, a schedule is enabled or a job needs it; what that reads is
listed in [When disks are read](#when-disks-are-read). A job you start runs at once. If the worker cannot be
started, the job stays queued with a warning; it runs at the next runtime start,
or with the next job or scheduled run.

The plugin's own `event/started` and `event/stopping_svcs` call verified runtime
start/stop. Stop prevents enqueue and worker execution, stops only processes
whose full owned tuple is proved and removes only its exact cron launcher with
external-command readback. Upgrade takes the lifecycle and worker gates and
refuses queued/running jobs or pending recovery. Schema-incompatible state is
never silently replaced or restored.

Removal is refused only while a device operation (add, remove, replace, resize)
is queued or running; any other running job is cancelled. Removal then stops the
owned runtime and removes only plugin code. It preserves
settings, the state folder, snapshots, receives and recovery evidence. Storage
cleanup is a separate reviewed operation. Reinstalling compatible code uses the
same state folder again. A code rollback never substitutes an older state copy.
Review reported recovery before retrying failed activation.

SSH private keys of remote replication are part of that state and therefore stay
on the flash drive after removal, unencrypted, and in every flash backup. The
removal output names the folders and the command that deletes them. To delete
them, with the plugin removed, run
`rm -r -- /boot/config/plugins/btrfs.director/state/credentials /boot/config/plugins/btrfs.director/state/ssh`
(leave out a folder that does not exist). This cannot be undone: a later
installation needs the keys entered again, and earlier flash backups still
contain them. To withdraw a key, also remove its public key on the receiver.

## Rollback and folder actions

**Rollback** puts a new writable copy of a snapshot in place of a subvolume.
Nested subvolumes are not rolled back and move along unchanged. The replaced
version stays read only in `.btrfs-director/replaced/` on the same filesystem,
so the rollback can be undone from it. Rollback, delete, and move, delete or
convert of a folder are refused while something uses the subvolume or folder;
the dialog names what uses it and offers **Stop** for ordinary host processes
only (SIGTERM). Docker containers and Samba clients have to be stopped by hand.

A scrub that BTRFS Director started can be cancelled, in Jobs or in Devices &
Health, and Scrub resume continues from where it stopped. Stopping the array
cancels it. Btrfs can only cancel all scrubs of a filesystem together, a running
device replace included (the kernel starts no replace while a scrub runs). So Director looks at every device first and cancels only
when each active one is being scrubbed by its own `btrfs scrub` and no replace
runs; otherwise it cancels nothing, says what holds the disk, and stopping the
array reports that. A scrub or replace started elsewhere within the milliseconds
between that look and the cancel is ended too. Stop reports success only after
the kernel is verified idle, never merely because a process exited.

## Long jobs and device operations

A replication, restore, ZIP, folder move, folder delete, folder conversion or
recursive permission change does not stop snapshots. Other changes on the same filesystems wait for it. Device
operations (add, remove, replace, resize) are offered only for disks that are
proved to be empty, unused and not managed by Unraid. See
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## Saved original without a job record

An overwrite restore keeps the previous content as a read-only snapshot at
`<destination>/.btrd-restore-<job id>/original`. While its job record exists,
**Release retained** on the Jobs page lifts the hold and the snapshot can then be
deleted like any other. If the job record is missing (state lost or restored from
an older copy), the interface refuses to delete it on purpose: without the record
nothing proves that the original is no longer needed. Remove it by hand only
after checking that you do not need the replaced files:

```sh
btrfs subvolume show /mnt/<pool>/<destination>/.btrd-restore-<job id>/original
btrfs subvolume delete /mnt/<pool>/<destination>/.btrd-restore-<job id>/original
```

Run the first command and confirm the path and creation time before the second.
The deletion cannot be undone.

## Copy left by an interrupted replication

On a local receiver the next run deletes the unfinished copy itself and sends
again. It does so only for the very subvolume that was recorded, after a sync,
when the interruption became known (same UUID, subvolume ID and generation); a
receiver that is not mounted then is recorded once it is mounted again, and then,
as after a reboot, only if the copy has not changed since the interruption. A
copy that was changed or replaced since, or that could not be recorded, stays. No
record is made while anything of the transfer still runs: a **Cancel** that could
not stop it leaves the copy. An array stop records the copy only in the time it
has left, and a record that a stop request finds under way is given up: the copy
stays then too. An SSH receiver is never cleaned up.

The next run of the job verifies the snapshots an interrupted run had already
transferred and takes over those that are complete: the same name and received
UUID as this job's source snapshot, read only on both sides and with equal
content. An incomplete copy is never taken over, and a copy whose content differs
is compared once and refused afterwards. The run stops with
`RECEIVER_PARENT_UNVERIFIED`, and the job's **Child results** name the copy. Move
that subvolume to another folder on the receiver, then run the job again. Btrfs
moves a read-only one only after `btrfs property set -f <copy> ro false`, which
makes it writable, removes its received mark and keeps the files. A local
receiver keeps the copies under `<pool>/.btrfs-director/receives/<target id>/`.

## Damaged job journal

If a saved job journal is damaged, its job shows **Review damaged journal**. The
review lists what can still be identified and states what cannot. Confirming
moves the file aside (`native_journals/<job id>.jsonl.damaged-*` in the private
state directory) without changing it and keeps the identified objects held.
Until then, deletion is blocked for objects on the job's filesystems that no
other job is recorded to have created.

The review names any pool of the job that is not mounted or cannot be listed:
objects saved there are not searched for. A journal larger than 4 MiB cannot be
read, so it is not set aside; it stays where it is and deletion stays blocked
for what it could cover.

## What an interrupted run keeps

The snapshots and copies an interrupted run made stay held: automatic deletion
skips them. **Review recovery** acknowledges the interruption but keeps the
hold; **Release retained** on the Jobs page lifts it.

## Damaged deletion record

If the record of old snapshot deletion of a run is damaged, it is renamed to
`retention_journal/<job id>-<n>.json.damaged` in the private state directory,
and the job and its definition show a warning. What that run deleted cannot be
checked; nothing is marked as deleted.

## Receivers that are not available

Editing a replication job keeps a receiver whose pool is not mounted or whose
SSH key cannot be read, shown as unavailable. It leaves the job only by
**Remove**.

## Notifications and thresholds

**Settings → Notifications & thresholds** controls Unraid notifications (on by
default), the space warning and critical thresholds (80 % and 90 %) and the age
after which a snapshot is reported. The background check uses stored results and
reads disks only for media with a non-zero refresh timer, so with
`HDD = No refresh` spinning disks are not woken for it.

## Known limitations

The full list is in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

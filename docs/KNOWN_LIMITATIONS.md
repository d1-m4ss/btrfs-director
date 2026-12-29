# Known limitations

This page lists behaviour to expect from version 2026.12.29.1.

## Not verified

Physical hardware as a test matrix, power loss, a full fault and reboot matrix and
a licensed Unraid array have not been verified. See [TESTING.md](TESTING.md).

## Sleeping hard disks

- A review, an action or a read started by a button waits up to 60 seconds in all for
  a sleeping disk. What the page reads by itself (the folder tree, the device actions
  of a card) still gives up after 10 seconds. After the 60 seconds each further call
  of the same request gets up to 10 seconds.
- Count shared data and the blank check of a new device keep their own 60 seconds,
  which may come on top of the wait.
- A preview that scans data gets the longer wait unless Unraid reports every disk of
  the filesystem as spinning (`spundown="0"` in `disks.ini`) or it is flash storage.
  Encrypted disks are not matched, so there such a preview may take 60 seconds. This
  has not been verified on a physical server.
- A folder action preview counts for 4 seconds; a disk that spins up during that
  count leaves it incomplete. Open the preview again.
- The time limit of the web server in front of a waiting request has not been
  verified on Unraid.

## File Manager and restore

- Restore recreates every symbolic link as a link, including absolute links and
  links that leave the snapshot. ZFS Director refuses those. After a restore such
  a link points to the same text, which may be outside the restored folder.
- A ZIP refuses absolute and escaping links, links with `..` after a folder name,
  and special files.
- The restore review lists links that may leave the restored folder first, up to 1000,
  then others up to 100 in all; the rest are counted. The mark is read from the link
  text only.
- Overwrite restore is offered only for the root of a subvolume, not for a chosen
  folder.
- A running restore job reports no percentage of its own progress.
- `Prepare ZIP` keeps its archive in RAM and has size limits. A folder above
  512 MiB is downloaded with `Download folder`, which cannot resume.
- Nested subvolumes are not part of a snapshot and are not restored or archived.

## Jobs

- Jobs made by an earlier test build have no recorded end: they show
  `Finished: Unknown`. Their start, when shown, comes from the stage history.
- Snapshots, retention and replication go on beside a running balance, scrub or
  defragment; other maintenance and device jobs on that filesystem wait, and
  rollback and folder conversion are refused. A device operation makes every job
  on its filesystem wait.
- While a replication, restore, ZIP, folder move, folder delete, folder
  conversion or recursive permission change runs, only snapshots and policies run
  beside it on the same filesystems. Everything else there waits, including another replication or ZIP.
- A snapshot taken during a restore, folder conversion, folder delete or
  recursive permission change may show the operation half done.
- While a defragment rewrites a subvolume, deleting, renaming, rolling back,
  changing its properties, recursive ACL changes and folder conversion inside it
  are refused. Snapshots taken during the run keep the old extents and use more
  space.
- A running rollback cannot be cancelled.
- The scheduler looks at an interrupted job once. That first look can be
  incomplete, for example while a pool is not mounted; **Review recovery** reads
  the current state.
- A read-only copy with the expected received UUID but different content is
  compared once. Later runs refuse it without reading it again, until you move it
  to another folder of the receiver.
- A deletion of many snapshots writes its progress to the flash after each one (a
  job of 1000 snapshots has a record of about 350 KB).
- With notifications off, no enabled schedule and no Btrfs mounted the minute check
  ends. A pool mounted later is watched again after the next start of Director or a
  change of its settings.
- Unraid keeps one of two notifications sent within one second. Director spaces its own
  within a process; a failed start and the monitor may still meet.
- A lasting error adds `retention-reconcile-deferred` to the audit log once a day.
- Destructive Mode is off after a fresh install. Until it is
  enabled in Settings, delete, rollback, restore and device changes are refused.
  Retention and the removal of an unfinished replication copy go on: they were
  allowed when the policy or the job was saved.

## Disks

- A filesystem whose only member is a partition cannot be replaced or removed.
- A new disk or a replacement target must be a whole disk that is proved to be
  empty, unused and not managed by Unraid.
- Disks of the Unraid array and of pools are refused. On a server without an
  array, disk operations work only if Unraid itself reports zero array slots.
- A pulled disk is shown as missing for `sd`, `vd` and `nvme` device names only.
- Read errors during a replace have not been reproduced on a real kernel.
- Subvolumes behind a separate mount point inside a filesystem are not shown and not
  managed. Docker with its data in a folder on Btrfs keeps the layers of images and
  containers this way (`system/docker/btrfs`); the Subvolumes page says how many were
  left out and where.
- A snapshot of an interrupted cleanup that now lies behind such a mount point is not
  recorded as deleted. If its folder was also renamed meanwhile, it still is: only the
  recorded path is compared. The snapshot itself is never touched.

## Schedules of scrub and balance

- Verified locally, with real Btrfs in a container and in an Unraid VM; not on physical hardware.
- A scrub or balance that Unraid schedules itself for the same disk wins; ours cannot be turned on beside it.
- When the state of a filesystem cannot be read from the kernel, the run waits.
- The advice sees totals only, not how full each chunk is. A balance that says "may help" can move nothing.
- A balance schedule does nothing on a filesystem with mixed block groups.
- A schedule waits for a manual run and still runs after it.
- A notification is sent at most once: a runner that dies between the mark and the script loses it. An end older than a
  day is not announced.
- The scheduled balance leaves metadata alone and never runs a full balance.

## Schedules and replication

- With an own snapshot folder, the `btrd_<job id>` subvolumes cannot be deleted
  or renamed from the page, also after their job is removed, and a `.snapshots`
  subvolume that holds one cannot be deleted recursively there.
- Renaming a source does not move its snapshots: a job keeps the folder named
  after the old path, also when the renamed subvolume is chosen in it again.
- A subvolume that holds the snapshots of an existing job cannot be renamed on
  the page.

- A replication that is cancelled or cut off by an array stop in the middle of a
  transfer leaves its unfinished copy on the destination. On this server the next
  run deletes that copy, if its own record proves that it began it and nobody has
  touched it since, and sends the snapshot again. On an SSH receiver it cannot
  delete it: the next run sends nothing and names that copy
  (`RECEIVER_PARENT_UNVERIFIED`) until you move it to another folder there.
- Old copies on an SSH receiver are deleted only if the folder that holds them belongs
  to root and nobody else can write to it. A subvolume made with **Create** is as open
  as the folder it is made in: for a receiver run `chown root:root` and `chmod 700` on it.
- The copy has to be moved by hand on this server too, if it could not be recorded:
  the array stop had no time left, the transfer did not end after **Cancel**, or a
  stop request found the record being made.
- If the receiver is not mounted when the interruption is noticed, or a start of
  Director has no time left for the record, the record is made later, once the
  receiver is mounted at its place. A record made later or after a reboot takes
  only a copy that was neither created nor changed after the interruption was
  noted and after this server booted; any other copy stays. Without a reboot, a
  start with no time left can therefore keep a copy too: data of the transfer
  that is written out afterwards counts as a change. While the receiver is mounted
  but cannot be listed completely, the minute check reads it again after 1, 2,
  4 … and then every 60 minutes, which wakes its disks.
- An unfinished copy that was changed after the interruption and before this server
  noticed it or booted again is not seen as changed: the copy is recorded and the
  next run deletes it. That needs a change on another machine, or here before
  Director could start and followed by another reboot, or with a clock that was
  behind at the time. A change before the first look within the same boot is not
  noticed either. The snapshot it was sent from is still there; only the change is
  lost, so do not work inside `.btrfs-director/receives`.
- A job that has left the history before the record was made records nothing, and
  its copy stays. Without a schedule and notifications there is no minute check:
  the record waits for the next job or start.
- During an array stop the `sync` of a very busy receiver may go on and delay its
  unmount.
- The bandwidth limit needs `mbuffer` on this server. Without it a replication with
  a limit is refused instead of running without one.
- A schedule whose pool is not mounted waits and runs the missed run later. A
  different disk at the same path turns the schedule off.
- The missed-run notification is counted again after a reboot, a plugin start or
  enabling, so a long gap is reported only after the first limit has passed again.
- A delivered copy is verified by its metadata. File contents are compared only
  when the copy of an interrupted run is taken over.
- A transfer, copy, restore or scrub is stopped as failed after 30 days.
- An interrupted balance or device operation can be closed while its filesystem is
  not mounted. After that the kernel may still go on with a balance or a replace at
  the next mount. A replace stays under the control of the plugin while its job
  record exists (only "Everything" in Delete finished jobs removes it); one whose
  filesystem got another UUID in between does not. If such a replace is cancelled by
  hand with `btrfs replace cancel`, a later replace started by hand between the same
  two disks is taken for the plugin's own, so an array stop cancels it too.
- An interrupted rollback can be closed only while its filesystem is mounted. If the
  pool is gone for good, the plugin refuses updates until that job is closed;
  removing and installing the plugin again still works and keeps the record.
- Another snapshot tool (the Snapshots plugin, a User Script, btrbk, snapper) is not
  stopped and does not stop a policy: both keep working. BTRFS Director deletes only
  snapshots it created itself, so two tools mean two sets of snapshots.

## Maintenance

- If the worker of a scrub dies before it has noted itself as the owner of that scrub and
  the pool is unmounted within the same minute, the first array stop is refused with
  `SCRUB_STOP_UNVERIFIED`; the next one passes.
- A scrub started by Unraid or a console cannot be cancelled in BTRFS Director.
  Its own scrub can: Cancel, or stopping the array; Scrub resume continues it.
- Btrfs cancels all scrubs of a filesystem together, and a device replace with
  them; the Unraid 7.3.3 kernel does not stop a scrub by a signal either. While a
  scrub Director did not start holds any device, or a replace runs, Director
  therefore cancels nothing, also not its own scrub, and stopping the array says
  so. One started in the milliseconds between that check and the cancel is ended
  with ours.

## Space, quotas and compression

- The test kernel of the Linux container refuses to enable quotas. Enabling, limits,
  the list and disabling passed in the Unraid VM.
- The Docker and VM parts of **Usage** have not been run natively.
- The compression measurement gives the share of data stored compressed, not the
  ratio. A NOCOW flag or own property on an inner folder is not part of the
  effective result, and the property of a read-only subvolume is not read.
- Recompress / defragment is not offered for the whole filesystem or its top
  level, shows no percentage, does not compress NOCOW files and ends the sharing
  of data with snapshots and reflinked copies. The free space limit is checked in
  256 MiB steps. A reboot in the middle of such a job has not been tested.
- Without quotas the tree shows the space of the files before compression, shared extents
  (snapshots, reflinks) counted in every file that has them, read from each subvolume's own
  b-tree. A subvolume is shown with the writable ones inside it; snapshots are never part.
  "≥": one of those inside is not counted yet. The minute pass starts one separate run per
  server, only while all disks of a pool are reported awake (Unraid reports that for array
  and pool disks, so other hard disks are not counted by themselves). A subvolume is read
  again only after its own change seen by a check of the disks, at most once a day, at once
  after Refresh; the page shows the new numbers with its next read. A count stops after 2
  minutes, a run starts none it could not give that within 10. Sizes appear when the run
  ends; a run cut by a reboot or power loss stores nothing. "Show subvolume sizes" in
  Settings turns it off and removes the stored numbers. Not run natively: the 2 minute
  limit and a sleeping rotating disk.
- In a narrow tree rows below the third level indent less, so levels there may look alike.

## Hooks, btrbk check and replication

- After a crash or a reboot the post hook of an interrupted run is not run. The job and the notification say that
  the application may still be stopped and name the command to run by hand.
- That open warning does not stop the schedule: snapshots go on, and the next run may start the application again.
  The warning stays until it is acknowledged in Jobs; acknowledging starts nothing.
- On cancel and on array stop the post hook gets at most 20 seconds, less when the stop has little time left.
- When an SSH receiver refuses, the page says that it ended without an explanation;
  the reason is not shown. Run the receiver command by hand to see it.
- **Check with btrbk** has not been run natively against an SSH receiver.
- Send stream version 2 has not been run against an older receiver on real
  hardware.

## Interface

- A row shown from the stored overview stays clickable after it changed; the
  server refuses the action by revision.
- In the black theme the selected row of a list box has a contrast of 3.68:1, the
  theme's accent pair; the mark of the current step in a dialog has the same.
- Desktop is the target layout. Narrow screens are not a supported layout.

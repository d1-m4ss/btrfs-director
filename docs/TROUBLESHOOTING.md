# Troubleshooting

Director never repairs a filesystem and never runs `btrfs check --repair`. When a
result cannot be confirmed it stops and keeps what exists. Before you delete
anything by hand, confirm the path and creation time with
`btrfs subvolume show <path>`; a deletion cannot be undone.

Messages are shown in the interface; **Jobs → job details** also shows the error
code used in this table.

## A job did not finish

| Job state | Meaning | What to do |
| --- | --- | --- |
| Waiting | The job is queued. It starts when the runtime and the filesystem are free. A schedule queues no second run behind it: later slots are counted on the job and are not run afterwards. | A balance, scrub or defragment makes only other maintenance and device jobs wait. A replication, restore, ZIP, folder move, folder delete, folder conversion or recursive permission change makes everything except snapshots and policies wait. A device operation makes every job on its filesystem wait. The **Running now** strip names the job. Wait for it, pause the balance, or cancel the scrub. |
| Failed | The run ended with an error and is not repeated. Its change was not applied, but a failed replication may already have created the source snapshot, and a failed balance may already have moved some chunks. | Read the error, correct the cause, check the disk, refresh, review and start again. |
| Interrupted: needs inspection | The result is unknown. | Open the job, check the disk, then **Review recovery**. |
| Cancelled | Stopped on request or turned off before it started. | Start again if needed. Read the job details for a partial copy that was kept. |

`Finished: Unknown` means that nobody observed the end of the run, for example
after a reboot or when the worker could not be proved stopped.

## Common codes

| Code | Cause | What to do |
| --- | --- | --- |
| `BUSY`, `RUNTIME_BUSY` | Another operation holds the item or the plugin. | Try again when it finishes. |
| `IDENTITY_CHANGED`, `REBIND_REVIEW_REQUIRED` | The object, disk or path is not the one that was reviewed. | Refresh and review again. |
| `GRANT_CHANGED` and other `GRANT_*` | The permission for scheduled runs no longer matches. | Review and enable the definition again. |
| `RUNTIME_STOPPED`, `START_REQUIRED` | The plugin is stopped. | It starts with the array; check the array and the plugin state. |
| `INTERRUPTED_EXECUTION`, `WORKER_ERROR` | The background worker stopped. | **Review recovery** in Jobs. |
| `NO_SPACE`, `SPACE_PRESSURE` | Too little free space. | Free space. Snapshots keep old data: deleting files alone may free nothing. |
| `MAINTENANCE_BUSY` | A rollback or folder conversion was asked for while a scrub, balance or defragment runs. | Wait, pause the balance or cancel the scrub, then start again. |
| `FILESYSTEM_ABSENT` | A pool of a scheduled definition is not mounted. The schedule stays on. | Mount the pool; the missed run follows. |
| `SOURCE_CHANGED` | Files were written during the operation. | Stop the writers and repeat. The original stays in place. |
| `ARCHIVE_UNSUPPORTED_ENTRY` | The selection contains a special file or a link that leaves the snapshot. | Deselect the named path, or restore it instead of making a ZIP. |
| `ARTIFACT_CHANGED`, `DOWNLOAD_*` | The prepared ZIP is gone or changed. | Prepare it again. ZIP files live in RAM and do not survive a reboot. |
| `SETTINGS_LEGACY` | Settings of an earlier test build. | Follow [INSTALLATION.md](INSTALLATION.md#where-director-keeps-its-state). |
| `SNAPSHOTS_PLUGIN_ACTIVE` | The Snapshots plugin manages the same snapshots. | Remove it in Plugins → Installed Plugins; its snapshots stay. |
| `TIMEZONE_UNAVAILABLE` | The server has no data for the time zone of a schedule. | Choose an installed time zone. |

## Cases with a manual step

These are described in [INSTALLATION.md](INSTALLATION.md):

- [a saved original without a job record](INSTALLATION.md#saved-original-without-a-job-record);
- [a copy left by an interrupted replication](INSTALLATION.md#copy-left-by-an-interrupted-replication)
  (`RECEIVER_PARENT_UNVERIFIED`);
- [a damaged job journal](INSTALLATION.md#damaged-job-journal);
- [a damaged deletion record](INSTALLATION.md#damaged-deletion-record).

## The page does not show current data

The page shows the last stored check without reading a disk. Press **Refresh**,
or set a refresh interval in Settings. With `HDD = No refresh` spinning disks are
not woken. In the File Manager, a sleeping disk may need **Spin up disk and
retry**.

## Scheduled runs or notifications do not happen

The cron launcher exists only while a definition is enabled or Unraid
notifications are turned on. Notifications are on by default. Check that the
definition is enabled and read its next run time on its card.

- A pool that is not mounted does not turn a schedule off. The missed run follows
  when the pool is back.
- A different disk or filesystem at the same path does turn it off, with a warning
  in Overview. Review the definition and enable it again.
- A missed-run notification needs Unraid notifications in Settings and the
  `Notify if a scheduled run is missed` switch of the policy or replication. It
  is counted again after a reboot, a plugin start or enabling.

## Health shows Error

A device of the filesystem is missing, or a scrub started in BTRFS Director found
uncorrectable errors. The damaged files are named in the system log. The scrub
mark clears after a clean scrub started here. A pulled disk is recognised for
`sd`, `vd` and `nvme` device names only.

## Sending a report

**Settings → Compatibility & diagnostics → Download diagnostic bundle** saves
versions, stored check results and job summaries. It has no credentials, settings,
job payloads, raw error texts or private paths. It reads no disk. Look through the
file before you share it.

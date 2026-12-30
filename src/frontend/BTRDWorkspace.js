/* BTRFS Director workspace. UI shell, workspace tabs, dialogs and protection screens
   follow ZFS Director 2026.12.20.2 (GPL-2.0-or-later) and the Modern Dense Infra design system.
   Data, mutations and review flows are BTRFS Director's own. */
// Declared theme list: ['auto','black','gray','white','azure']
(function (global) {
  "use strict";
  const THEMES = ["auto", "black", "gray", "white", "azure"];
  const THEME_LABELS = {
    auto: "Unraid (auto)",
    black: "Black",
    gray: "Gray",
    white: "White",
    azure: "Azure",
  };
  const DEFRAG_WARNING =
    "Rewriting ends the sharing of data with snapshots and reflinked copies: it is stored again, and used space can grow by up to its full size. Snapshots and nested subvolumes are not rewritten. With compression, NOCOW files are skipped, and so is every part of up to 256 MiB of a file where at least half of the data is already stored with the chosen algorithm: data appended uncompressed to such a part stays as it is. Parts that hardly compress can be rewritten again on every run. “Defragment only” can write compressed data back uncompressed, unless the compression property or mount option compresses new data. A stopped run does not resume by itself; a new run goes through the files again and, with compression, rewrites the parts that are not compressed yet. Snapshots and replication go on; other maintenance waits. Snapshots taken during the run keep the old extents and use more space. While it runs, delete, rename, rollback, property changes and recursive ACL changes of this subvolume are refused.";
  // Backend codes as sentences. Exact entries win over the prefix families.
  const CODE_TEXT = {
    ACL_MASK_REQUIRED: "These ACL entries also need a mask entry.",
    ACTION_FORBIDDEN: "This action is not allowed here.",
    AMBIGUOUS_IDENTITY: "Two objects share one identity, so nothing was changed.",
    ARTIFACT_CHANGED: "The prepared file changed. Prepare it again.",
    AUTH_REQUIRED: "Your session is no longer valid. Reload the page and sign in.",
    BOOTSTRAP_UNAVAILABLE: "The background worker could not start.",
    BROWSE_INCOMPLETE: "The folder could not be read completely.",
    BUSY: "Another operation is using this item. Try again when it finishes.",
    CAPABILITY_UNAVAILABLE: "This server cannot run the required operation right now.",
    COMMON_PARENT_UNVERIFIED: "No common parent snapshot is verified on this receiver.",
    CREDENTIAL_CHANGED: "The SSH credential changed. Review the replication again.",
    CREDENTIAL_IN_USE: "A replication still uses this SSH key.",
    DESTRUCTIVE_MODE_OFF: "Destructive Mode is disabled. Enable it in Settings before this operation.",
    CROSS_FILESYSTEM: "Both items must be on the same filesystem.",
    CSRF_INVALID: "The page is out of date. Reload it and try again.",
    DEFINITION_BUSY: "A job for this definition is still running.",
    DEFINITION_CHANGED: "The definition changed. Reload it and review again.",
    DEFINITION_ENABLED: "Disable the policy or replication first.",
    DEFINITION_NOT_FOUND: "This policy or replication no longer exists.",
    DEPENDENCY_CHANGED: "A required program changed since it was checked.",
    DEPENDENCY_MISSING: "A required program is missing on this server.",
    DESTINATION_EXISTS: "The destination already exists.",
    DIAGNOSTICS_INCOMPLETE: "Filesystem diagnostics could not be read completely.",
    DIAGNOSTICS_UNKNOWN: "Filesystem health could not be checked.",
    DIRECTORY_ROOT_FORBIDDEN: "A filesystem root cannot be changed this way.",
    DISABLED: "Schedule is off.",
    DISPATCH_INTERRUPTED: "The job was interrupted before it started.",
    EXTERNAL_OWNER: "Another tool manages this item.",
    ROLLBACK_BLOCKED:
      "Something started using the subvolume, so it was not rolled back. Nothing was changed.",
    ROLLBACK_MOVE_REFUSED:
      "A nested subvolume could not be moved, so the rollback was reversed. The previous version is at its path again.",
    ROLLBACK_NOT_APPLIED:
      "The rollback was interrupted and not applied. The previous version is at its path. Start it again.",
    ROLLBACK_NOT_CANCELLABLE: "A running rollback cannot be cancelled.",
    ROLLBACK_STATE_UNKNOWN:
      "A version or subvolume of this rollback is not where it was left, so it cannot go on by itself. Nothing was deleted. Review recovery in Jobs shows where everything is and closes it.",
    ROLLBACK_HOLDS:
      "A rollback of this subvolume is not finished. Finish it in Jobs with Review recovery first.",
    ROLLBACK_SWAP_REFUSED: "The new version could not be put in place.",
    ROLLBACK_UNFINISHED:
      "Not every nested subvolume could be moved. Nothing was deleted; the rollback waits.",
    SUBVOLUME_IN_USE: "The subvolume is in use, so nothing was changed.",
    RENAME_NOT_REVERTED:
      "The name was taken over during the rename and could not be put back. Check both names before doing anything else.",
    INVALID_PATH_TOKEN: "The path was not understood. Refresh and try again.",
    SERVICE_DIRECTORY: "A protected service directory is in the way.",
    DIRECTORY_MISSING: "The folder, or the parent of the destination, does not exist.",
    DIRECTORY_SYMLINK: "The folder or a parent of it is a symbolic link.",
    DIRECTORY_IS_SUBVOLUME: "This is a subvolume, not a folder.",
    NESTED_MOUNT: "Something is mounted on or inside the folder.",
    DESTINATION_INSIDE_SOURCE: "The destination is inside the folder itself.",
    DIRECTORY_NOT_EMPTY:
      "The folder is not empty. Choose to delete it with all its contents.",
    UNSUPPORTED_FILE_TYPE: "A device file is inside, so the folder cannot be converted.",
    OFFLINE_CONFIRMATION_REQUIRED: "Confirm that all writers are stopped.",
    DIRECTORY_IN_USE: "The folder is in use.",
    DIRECTORY_JOB_PENDING: "Another job on this folder is not finished.",
    CONVERSION_UNFINISHED:
      "A conversion of these files is unfinished. Resume or cancel it first.",
    RESTORE_UNFINISHED: "The restore that owns these files is not finished.",
    CLEANUP_NOT_ELIGIBLE: "Only a completed recovery folder can be cleaned.",
    CONVERSION_NOT_UNFINISHED: "This conversion is no longer unfinished.",
    CONVERSION_CANCELLED: "The conversion was stopped. Resume or cancel it.",
    CONVERSION_STATE_UNKNOWN:
      "The disk matches neither the original nor the copy. Nothing was changed.",
    CONVERSION_ALREADY_PUBLISHED:
      "The new subvolume is already in place. Resume instead.",
    OPERATION_CANCELLED: "The operation was stopped before it finished.",
    REQUEST_FAILED: "The request could not be processed. See Jobs.",
    REVIEW_SCOPE_CHANGED: "The object changed after the preview. Check again.",
    SOURCE_CHANGED:
      "Files were written during the operation. The original stays in place.",
    COPY_FAILED: "The copy could not be made.",
    NAMESPACE_CREATE_FAILED: "The copy could not be made.",
    NAME_OCCUPIED: "A file or folder with this name is already there.",
    PUBLISH_FAILED: "The rename was refused.",
    DELETE_INCOMPLETE:
      "The contents changed during deletion. The rest was kept.",
    RECOVERY_REQUIRED: "The private folder of the job needs inspection.",
    NO_SPACE: "There is not enough free space.",
    UNRAID_MANAGED: "Unraid keeps the device assignment of this filesystem.",
    UNRAID_STATE_UNKNOWN: "The Unraid disk assignment cannot be read.",
    DEVICE_UNAVAILABLE: "The selected device is no longer there.",
    DEVICE_IN_USE: "The device is in use.",
    DEVICE_BUSY: "The device is in use.",
    DEVICE_NOT_BLANK: "This disk is not blank. A new disk, or one filled with zeros completely, is needed. Preclear leaves its signature and Clear of Unassigned Devices removes only signatures. Zeroing a disk destroys everything on it.",
    DEVICE_READ_FAILED: "The disk cannot be read, so it cannot be checked. Nothing was written.",
    REPLACE_WRITE_ERRORS: "Writing to the new disk failed in places. Run a Scrub.",
    DEVICE_DEGRADED: "A device is missing. Remove or replace the missing one first.",
    DEVICE_LAST_PARTITION:
      "This is the only member on a partition. Without one, Unassigned Devices could not mount the filesystem again. To move to another disk, format it in Unassigned Devices and copy the data to it, or replicate it there with BTRFS Director.",
    DEVICE_UNIDENTIFIED: "The disk has no serial number and no stable name, so it cannot be told apart.",
    CONFIRMATION_MISMATCH: "The typed text does not match the disk. Nothing was started.",
    DEVICE_UNREADABLE: "The device cannot be checked for existing data.",
    DEVICE_TOO_FEW: "The profile needs more devices than would be left.",
    DEVICE_TOO_SMALL: "The device or the new size is too small.",
    DEVICE_FAILED: "Btrfs refused the device operation.",
    DEVICE_STILL_RUNNING: "The kernel is still working on this operation. Wait until it ends, or cancel it in Devices & Health.",
    DEVICE_NOT_FINISHED: "The operation did not finish. Check Devices before you start it again.",
    REPLACE_NOT_RUNNING: "No replace is running.",
    DEVICE_NOT_RUNNING: "Nothing of this kind is running on this filesystem.",
    DEVICE_NOT_CANCELLABLE: "A device operation is cancelled in Devices & Health, not here. Adding a device cannot be cancelled.",
    FILESYSTEM_NOT_MOUNTED: "This filesystem is not mounted.",
    DEVICE_STATE_UNKNOWN: "The state of the device operation cannot be read. Check it in Devices & Health.",
    TURNED_OFF:
      "The job was turned off before this run started. Nothing was changed.",
    FILESYSTEM_READONLY: "The filesystem is read only.",
    FILESYSTEM_SCOPE_FORBIDDEN: "This filesystem cannot be used here.",
    FILESYSTEM_SCOPE_REQUIRED: "Choose a filesystem first.",
    FILESYSTEM_WARNING: "The filesystem reports a problem.",
    FOREIGN_REVIEW_REQUIRED: 
      "BTRFS Director did not create it. To delete it anyway, tick the box that says so and review again.",
    FULL_REVIEW_REQUIRED: "The receiver has no copy to continue from. Use Run full to review a full transfer.",
    GRANT_CHANGED: "Permission for scheduled runs changed. Review and enable it again.",
    UNRAID_SCHEDULE_ACTIVE: "Unraid already has an active schedule of this kind for this disk. Turn that one off first.",
    MAINTENANCE_MISSED: "A scheduled scrub or balance was missed: it could not be started for seven days or until the next run.",
    SCHEDULE_WAITING: "The disk or the array got busy before this scheduled run could start. It waits again and starts later.",
    GRANT_FORBIDDEN: "Scheduled runs cannot perform this action.",
    GRANT_REQUIRED: "Review and enable it before it can run on schedule.",
    GRANT_REVISION_CHANGED: "The definition changed. Review and enable it again.",
    GRANT_SCOPE_CHANGED: "The selected items changed. Review and enable it again.",
    HELPER_ABI: "The plugin helper does not match this server.",
    HOOK_APP_STOPPED: "A snapshot hook run was interrupted. The application may still be stopped.",
    HOOK_MISSING: "A snapshot hook is not in the hook folder.",
    HOOK_POST_FAILED: "The snapshot was taken, but the post hook failed. Check the application.",
    HOOK_PRE_FAILED: "The pre hook failed. No snapshot was taken.",
    HOOK_UNSAFE: "A snapshot hook can be changed by others than root and was not run.",
    INVALID_HOOK: "Invalid snapshot hook settings.",
    IDENTITY_AMBIGUOUS: "Two objects share one identity, so nothing was changed.",
    IDENTITY_CHANGED: "An item was replaced since the last check. Review it again.",
    IDENTITY_INCOMPLETE: "The identity of an item could not be confirmed.",
    IDENTITY_REQUIRED: "The identity of an item could not be confirmed.",
    INTERNAL_NAMESPACE: "This folder is used by BTRFS Director itself.",
    INTERRUPTED_EXECUTION: "The job was interrupted. Check the result before you retry.",
    INVENTORY_INCOMPLETE: "The subvolume list could not be read completely.",
    FILESYSTEM_UNAVAILABLE: "The filesystem of this subvolume is not mounted.",
    JOB_AUTHORIZATION_REQUIRED: "This job needs a new review.",
    JOB_STATE: "The job is no longer in a state that allows this.",
    JOB_ACTIVE: "This job is still queued or running.",
    JOB_PINNED: "This record is needed by scrub or balance control.",
    DELETE_FAILED: "The temporary snapshot or staging directory could not be removed.",
    STAGING_NOT_EMPTY: "The staging folder still holds an unexpected entry and was left intact.",
    LOCK_ORDER: "Another operation is using this item. Try again when it finishes.",
    DEFRAG_FAILED: "Some files were not rewritten.",
    DEFRAG_METADATA_UNKNOWN: "Stopped: the room left for metadata could not be read.",
    DEFRAG_UNMEASURED: "Every step finished, but nothing could be measured afterwards, so the result is not verified.",
    DEFRAG_NOT_COMPRESSED: "Every step finished, but none of the checked data is stored compressed, so the result is not verified. Data that does not compress stays like that.",
    DEFRAG_METADATA_LIMIT:
      "Stopped: there is too little room for metadata, and no unallocated space for more. Free up space or run a balance.",
    DEFRAG_NOCOW:
      "NOCOW data cannot be compressed: the subvolume has the NOCOW flag (chattr +C) or the mount uses nodatacow or nodatasum. Choose Defragment only.",
    DEFRAG_NO_SPACE: "Free space is already at the limit. Free up space or lower the limit.",
    DEFRAG_SPACE_LIMIT: "Stopped at the free space limit. What is already rewritten stays so. A new run starts from the beginning; with compression it rewrites the parts that are not compressed yet.",
    MAINTENANCE_BUSY: "Filesystem maintenance is running.",
    MANIFEST_UNVERIFIED: "The received data could not be verified.",
    METHOD_NOT_ALLOWED: "This request is not allowed.",
    MOUNTINFO_UNAVAILABLE: "The list of mounted filesystems could not be read.",
    NOT_CHECKED: "This disk has not been checked since the server started.",
    MOUNT_ROOT_FORBIDDEN: "A mounted root cannot be changed.",
    NATIVE_FAILED: "A Btrfs operation failed.",
    NATIVE_JOURNAL_INVALID: "A saved operation journal is damaged.",
    NATIVE_JOURNAL_DAMAGED:
      "A damaged job journal may name this object. Open Jobs and use Review damaged journal.",
    JOURNAL_DAMAGED:
      "The record of old snapshot deletion was damaged; what it deleted cannot be checked.",
    JOURNAL_NOT_DAMAGED: "This job has no damaged journal.",
    JOURNAL_TOO_LARGE:
      "The journal is larger than 4 MiB and cannot be read, so it is not set aside.",
    NATIVE_SCHEDULES_UNAVAILABLE: "Unraid schedules could not be read.",
    NESTED_SUBVOLUME: "Nested subvolumes are not included.",
    DOWNLOAD_INTERRUPTED:
    "The file stream ended before all bytes were sent. Request a fresh download.",
  DOWNLOAD_CANCELLED:
    "The browser disconnected; the server transfer was interrupted.",
  HEALTH_UNREAD:
    "The health of a filesystem has not been read for a while. Refresh it.",
  IDENTITY_UNKNOWN:
    "The object could not be identified. Refresh and check what is on disk.",
  COUNTERS_NOT_RESET:
    "Some error counters were not reset. The old values are in this job.",
  COUNTERS_ROSE_AGAIN:
    "The counters were reset, but errors have been counted again since. Check the device.",
  RATE_LIMIT_UNAVAILABLE:
    "The bandwidth limit needs mbuffer (/usr/bin/mbuffer), which is not available on this server. Install mbuffer or clear the bandwidth limit. Nothing was sent.",
  UNFINISHED_COPY_REMOVED:
    "An unfinished copy left by an interrupted run was removed and sent again.",
  NESTED_SUBVOLUMES: "This subvolume holds other subvolumes, so it cannot be deleted alone. Nothing was deleted.",
    PARENT_READONLY: "This lies in a read-only subvolume. Make that one writable first.",
    NOTHING_RETAINED: "This job holds nothing to release.",
    OBJECT_REFERENCED: "A policy, replication or job still uses this item.",
    OPERATION_FORBIDDEN: "This operation is not allowed here.",
    OWNERSHIP_CONFLICT: "Another definition already owns this item.",
    OWNERSHIP_SCOPE_MISMATCH: "This item does not belong to the selected definition.",
    OWNERSHIP_UNKNOWN: "Who manages this item could not be confirmed.",
    OWNERSHIP_UNPROVEN: "Who manages this item could not be confirmed.",
    PATH_OUTSIDE_ROOT: "The path is outside the selected subvolume.",
    PLATFORM_UNSUPPORTED: "This Unraid version is not supported.",
    PROPERTY_FORBIDDEN: "This property cannot be changed here.",
    PROTECTED: "The item is protected.",
    QGROUPS_INCOMPLETE: "Quota data is incomplete.",
    QUIESCENCE_UNPROVEN: "It could not be confirmed that nothing is writing there.",
    QUOTA_DISABLED: "Quotas are disabled on this filesystem.",
    QUOTA_INCONSISTENT: "Quota data is inconsistent and needs a rescan.",
    QUOTA_RESCAN_UNSUPPORTED: "Simple quotas (squota) have no rescan.",
    QUOTA_STATE_UNKNOWN: "Quota state is unknown.",
    READBACK_UNVERIFIED: "The result could not be verified after the operation. Check it before you retry.",
    READONLY_DESTINATION: "The destination is read only.",
    READONLY_OBJECT: "The item is read only.",
    READONLY_SOURCE: "The source is read only.",
    FILESYSTEM_ABSENT: "The filesystem is not mounted. The schedule runs when it is back.",
    REBIND_REVIEW_REQUIRED: "The disk or its path changed. Review this item again.",
    RECEIVED_UUID_MISMATCH: "The received snapshot does not match the source.",
    RECEIVER_IDENTITY_CHANGED: "The destination is not the one that was reviewed.",
    RECEIVER_NOT_MOUNTED: "The replication destination is not mounted at its place.",
    RECEIVER_UNREADABLE: "The replication destination could not be listed completely.",
    OUT_OF_TIME: "There was not enough time. It is done at the next check.",
    RECEIVER_PARENT_UNVERIFIED:
      "The destination holds a snapshot copy that this job has not verified, so nothing is sent on top of it. The job details name the copy and say what to do.",
    RECEIVER_SCOPE_UNPROVEN: "The destination folder could not be confirmed.",
    RECEIVER_UNAVAILABLE: "The replication destination cannot be reached.",
    RECEIVE_NOT_FRESH: "The received snapshot already existed, so it proves nothing.",
    POLICY_MISSED: "No snapshot was made within the schedule-based alert limit.",
    POLICY_UNVERIFIED: "The scheduled snapshot is waiting or running longer than expected.",
    RECEIVE_UNVERIFIED: "The received data could not be verified.",
    RECEIVE_WRITABLE: "The received snapshot is writable, so it is not accepted.",
    CONTENT_NOT_VERIFIED:
      "The copy looks complete, but its content was not compared. The next run checks it before using it.",
    RECOVERY_PENDING: "An interrupted job must be recovered first.",
    RECOVERY_PROCESS_ACTIVE: "The interrupted process is still running.",
    RECOVERY_REVIEW_REQUIRED: "Check and recover the interrupted job first.",
    RECOVERY_SOURCE_IDENTITY_UNAVAILABLE: "The source of the interrupted job can no longer be identified.",
    REMOTE_DELETE_UNVERIFIED: "Deletion on the destination could not be verified.",
    REMOTE_READBACK_PENDING: "The destination has not been checked yet.",
    REMOTE_SCOPE_CHANGED: "The remote destination changed. Review the replication again.",
    REPLICATION_MISSED: "No verified copy appeared within the schedule-based alert limit.",
    REPLICATION_UNVERIFIED: "The last replication run was not verified.",
    REPLICATION_REFERENCE: "Replication still needs this snapshot.",
    REQUEST_CONFLICT: "The same request is already being processed.",
    RESTORE_SAME_OBJECT: "Restore needs a destination different from the source.",
    RETENTION_INVENTORY_CHANGED: "Snapshots changed during cleanup planning. Nothing was deleted.",
    RETENTION_NAMESPACE_MISSING: "The folder with policy snapshots is missing.",
    RETENTION_REQUIRED:
      "Automatic deletion needs at least one Retain for value above 0. Set one, or turn off automatic deletion.",
    RETENTION_PLAN_FAILED: "Old snapshot deletion could not be planned.",
    RETENTION_REVIEW_CHANGED: "The deletion list changed. Review it again.",
    RETENTION_SCOPE_CHANGED: "The snapshots of this policy changed. Review it again.",
    ROLLBACK_SAME_OBJECT: "Choose a different snapshot to restore from.",
    RUNTIME_BUSY: "The plugin is busy. Try again shortly.",
    RUNTIME_NOT_READY: "The plugin is not ready yet.",
    RUNTIME_STOPPED: "The plugin is stopped.",
    SCOPE_OVERLAP: "Source and destination overlap.",
    BALANCE_FAILED: "Balance failed.",
    BALANCE_MIXED_GROUPS:
      "This filesystem keeps data and metadata in the same block groups. Use the same data and metadata usage limit, or a full balance.",
    BALANCE_NOT_PAUSED: "No paused balance is available to resume.",
    BALANCE_NOT_RUNNING: "No running balance is active on this filesystem.",
    BALANCE_STATE_UNKNOWN: "Balance state is unknown.",
    BALANCE_STOP_UNVERIFIED: "It could not be confirmed that balance stopped.",
    SCRUB_CANCEL_UNAVAILABLE:
      "This scrub was not started by BTRFS Director, so it cannot be cancelled here. Cancel it where it was started.",
    SCRUB_CANCEL_SHARED:
      "Another scrub or a device replace holds this filesystem, so the scrub was not cancelled: Btrfs would end all of them. Cancel again after it has ended.",
    SCRUB_CANCELLED: "The scrub was cancelled. Scrub resume continues from where it stopped.",
    SCRUB_NOT_RUNNING: "No scrub is running.",
    SCRUB_FAILED: "Scrub failed.",
    SCRUB_UNCORRECTABLE: "Scrub finished and found uncorrectable errors. Which files are damaged is in the system log (Tools > System Log); restore them from a backup or a replica.",
    SCRUB_NOTHING_TO_RESUME:
      "There is no interrupted scrub to resume. Start a new scrub.",
    SCRUB_STATE_MISSING:
      "There is no saved scrub progress for this filesystem, so it cannot be resumed. Start a new scrub.",
    SCRUB_STATE_UNKNOWN: "Scrub state is unknown.",
    START_REQUIRED: "BTRFS Director has not been started yet.",
    START_TIMEOUT:
      "The start took too long, for example because a disk had to spin up. Start it again.",
    ARRAY_STOPPED: "The array is not started. BTRFS Director starts together with it.",
    SCRUB_STOP_UNVERIFIED: "It could not be confirmed that scrub stopped.",
    SETTINGS_LEGACY:
      "The settings are from an earlier test build. Remove the BTRFS Director plugin, delete /boot/config/plugins/btrfs.director/settings.json and install the plugin again. Nothing on the disks is changed.",
    SNAPSHOT_FAILED: "The snapshot could not be created.",
    SNAPSHOT_FOLDER_UNUSABLE:
      "The snapshot folder cannot be used on this pool. Choose another folder in Settings; for a job, then edit and save the job.",
    SNAPSHOT_NOT_CREATED: "No snapshot was created.",
    SNAPSHOT_READONLY_REQUIRED: "A read-only snapshot is required.",
    SNAPSHOT_UNVERIFIED: "The new snapshot could not be verified.",
    SOURCE_READONLY: "The source is read only.",
    SPACE_PRESSURE: "The filesystem is running out of space.",
    SNAPSHOT_AGE: "The newest snapshot is older than the configured warning age.",
    SSH_QUERY_FAILED: "The remote server did not answer the request.",
    STOPPED: "The plugin is stopped.",
    TARGET_REQUIRED: "Choose a destination.",
    TARGET_SCOPE_REQUIRED: "Choose a destination.",
    TIMEZONE_UNAVAILABLE: "The time zone of this schedule is not available.",
    TOP_LEVEL_FORBIDDEN: "The top level of a filesystem cannot be changed.",
    DEFAULT_SUBVOLUME_FORBIDDEN:
      "The filesystem default subvolume cannot be deleted or renamed.",
    DEFAULT_SUBVOLUME_UNKNOWN:
      "The filesystem default subvolume could not be confirmed, so the change was refused.",
    TRANSFER_AMBIGUOUS: "It is unclear whether the transfer finished. Check the destination.",
    PROCESS_LIMIT: "The disk did not answer in time. It may have been asleep. Try again in a minute.",
    PARTIAL_DELIVERY: "Not every target confirmed its snapshot. Open the job details to see which one.",
    SOURCE_FAILED: "The source snapshot could not be made or read.",
    TARGET_FAILED: "The target could not be written or checked.",
    WORKER_EXITED_UNVERIFIED: "The job process ended before it reported a result. Check the result before you retry.",
    CANCEL_UNVERIFIED: "The job was stopped, but its result could not be checked. Inspect it before you retry.",
    CANCEL_FAILED: "The job could not be stopped.",
    TRANSFER_FAILED: "The transfer failed.", SEND_KERNEL_BUSY: "Btrfs refused to send while a balance or deduplication is in progress. The next run sends again.", DEFRAG_RUNNING: "A recompression or defragment job is rewriting this subvolume. Wait until it ends or cancel it in Jobs.",
    TRANSFER_NOT_SENT: "Nothing was sent to the destination.",
    UNSUPPORTED_SCHEDULE_FORMAT: "This schedule format is not supported.",
    UNSUPPORTED_VERSION: "This version is not supported.",
    UPGRADE_BUSY: "Jobs must finish before the plugin is updated.",
    WORKER_ERROR: "The background worker stopped with an error.",
    WORKER_FAILED: "The background worker stopped with an error.",
  };
  const CODE_FAMILIES = [
    [/^STATE_/, "Plugin state could not be read or saved."],
    [/^CRON_/, "The Unraid schedule could not be updated."],
    [/^GRANT_/, "The permission for scheduled runs no longer matches. Review it and turn it on again."],
    [/^PROCESS_|^INVALID_PID$/, "A background process could not be confirmed."],
    [/^NATIVE_/, "The Btrfs helper returned an unexpected result."],
    [/^INVALID_/, "Some of the entered values are not valid."],
    [/^PACKAGE_/, "The plugin files failed verification. Reinstall the plugin."],
    [/^REVIEW_/, "The review is no longer valid. Review the action again."],
    [/^SETTINGS_/, "Plugin settings could not be read."],
    [/^ARCHIVE_/, "The download archive could not be prepared within its limits."],
    [/^DOWNLOAD_/, "The download is no longer available. Prepare it again."],
    [/^BTRBK_/, "The schedule engine could not complete the request."],
    [/^LIFECYCLE_/, "The plugin could not complete a start or stop step."],
  ];
  function describeCode(value) {
    const text = String(value ?? "");
    if (!/^[A-Z][A-Z0-9_]*$/.test(text)) return text;
    if (Object.hasOwn(CODE_TEXT, text)) return CODE_TEXT[text];
    const family = CODE_FAMILIES.find(([pattern]) => pattern.test(text));
    return family
      ? family[1]
      : "The operation did not finish. Reload the page and try again.";
  }
  global.btrdDescribeCode = describeCode;
  const baseName = (path) => String(path || "").split("/").pop();
  // A rollback keeps the previous version in this folder, as <name>_<YYYYMMDD-HHMMSS>.
  function keptVersion(object) {
    const found = /(?:^|\/)\.btrfs-director\/replaced\/([^/]+)$/.exec(
      String(object?.name || ""),
    );
    if (!found) return null;
    const stamp = /^(.+)_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(found[1]);
    const name = stamp ? stamp[1] : found[1];
    return {
      name,
      label: name + " · before rollback",
      stamp: stamp ? stamp.slice(2).map(Number) : null,
    };
  }
  // A job's snapshot is .btrfs-director/snapshots/<id>/btrd_<id>.<time>: people read the job and the time.
  // Anything else is called by its last path segment; the full path stays beside it.
  function snapshotLabel(path, definitions) {
    const text = String(path || "");
    const base = text.slice(text.lastIndexOf("/") + 1);
    const managed =
      /^btrd_([A-Za-z0-9_-]+)\.(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(?:[+-]\d{4})?)?(?:_(\d+))?$/.exec(
        base,
      );
    if (!managed) return base;
    const [, id, year, month, day, hour, minute, second, copy] = managed;
    // The form of a name proves nothing: without its job the snapshot keeps its own name.
    const owner = (definitions || []).find((d) => d.id === id);
    if (!owner?.name) return base;
    return (
      owner.name +
      " · " +
      year +
      "-" +
      month +
      "-" +
      day +
      (hour ? " " + hour + ":" + minute + (second ? ":" + second : "") : "") +
      (copy ? " (" + copy + ")" : "")
    );
  }
  function issueText(issue) {
    const message = String(issue.message || "");
    if (!message || /^[A-Z][A-Z0-9_]*$/.test(message))
      return describeCode(issue.code || message || "ISSUE");
    return message;
  }
  const NOT_CHECKED_ALL = "Disks have not been checked since the server started.";
  const NOT_CHECKED = "This disk has not been checked since the server started.";
  const CHECKING_ALL = "Checking the disks after the start. The page fills in by itself.";
  const CHECKING = "Checking this disk after the start. The page fills in by itself.";
  const REFRESH_OPTIONS = [
    ["0", "No refresh"],
    ["30", "30 seconds"],
    ["60", "1 minute"],
    ["120", "2 minutes"],
    ["300", "5 minutes"],
    ["900", "15 minutes"],
    ["1800", "30 minutes"],
  ];
  const HEALTH_LABELS = {
    healthy: "Healthy",
    warning: "Warning",
    error: "Error",
    unknown: "Unknown",
  };
  const NAV = [
    ["Overview", "Overview", "overview"],
    ["Subvolumes", "Subvolumes", "dataset"],
    ["Policies", "Snapshot Policies", "snapshot"],
    ["Replication", "Replication", "replication"],
    ["Jobs", "Jobs", "jobs"],
    ["Settings", "Settings", "settings"],
    ["Devices", "Devices & Health", "pool"],
  ];
  const SCREEN_TITLES = {
    Overview: "Overview",
    Subvolumes: "Subvolumes",
    Policies: "Snapshot Policies",
    Replication: "Replication",
    Jobs: "Jobs",
    Maintenance: "Filesystem & scrub",
    Settings: "Settings",
    Devices: "Devices & Health",
  };
  // What Unraid's menu keys are called here; the keys are never shown.
  const MENU_LOCATIONS = [
    ["Main:2", "Main tab (default)"],
    ["Utilities", "Settings only (hide Main tab)"],
  ];
  const DRAWINGS = {
    director:
      "M4.94 4.13h3.5a1.25 1.25 0 0 1 1.25 1.25v2.5a1.25 1.25 0 0 1-1.25 1.25h-3.5a1.25 1.25 0 0 1-1.25-1.25v-2.5a1.25 1.25 0 0 1 1.25-1.25Z M6.69 9.13v8.25a1.75 1.75 0 0 0 1.75 1.75h4 M6.69 13.13h5.75 M13.57 10.88h5.25a1.13 1.13 0 0 1 1.13 1.12v1.75a1.13 1.13 0 0 1-1.13 1.13h-5.25a1.13 1.13 0 0 1-1.13-1.13V12a1.13 1.13 0 0 1 1.13-1.12Z M13.57 17.13h5.25a1.13 1.13 0 0 1 1.13 1.12V20a1.13 1.13 0 0 1-1.13 1.13h-5.25A1.13 1.13 0 0 1 12.44 20v-1.75a1.13 1.13 0 0 1 1.13-1.12Z M14.44 2.88h5.87v5.87 M20.31 2.88l-5.75 5.75",
    overview: "M12 3a9 9 0 1 0 9 9 M12 3v9h9 M16 3v5h5",
    dataset: "M3 6h7l2 3h9v11H3Z M13 13h5v4h-5Z",
    camera:
      "M3 7h4l2-3h6l2 3h4v13H3Z M16 13a4 4 0 1 0-8 0 4 4 0 0 0 8 0",
    // The ZFS Director dataset mark: a subvolume must not look like a plain folder.
    subvolume: "M3 6h7l2 3h9v11H3Z M13 13h5v4h-5Z",
    snapshot:
      "M3 6h7l2 3h8v3 M3 6v14h8 M16 12a5 5 0 1 0 0 10 5 5 0 1 0 0-10 M16 14v3l2 1",
    protection: "M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7Z M9 12l2 2 4-4",
    shield: "M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z M8 12l3 3 5-6",
    replication:
      "M3 5h7v6H3Z M14 13h7v6h-7Z M14 5h6v5 M17 7l3-2-2-2 M4 14v5h6 M7 17l3 2-2 2",
    jobs: "M5 3h14v18H5Z M8 7h2 M12 7h4 M8 12h2 M12 12h4 M8 17h2 M12 17h4",
    maintenance: "M13 2 5 14h6l-1 8 9-13h-6Z",
    settings: "M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6",
    details: "M5 3h14v18H5Z M8 7h8 M8 11h8 M8 15h4",
    properties: "M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6",
    files: "M3 6h7l2 3h9v11H3Z",
    actions: "M13 2 5 14h6l-1 8 9-13h-6Z",
    pool: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v6c0 4 16 4 16 0V6 M4 12v6c0 4 16 4 16 0v-6",
    space: "M12 3a9 9 0 1 0 9 9 M12 3v9h9 M16 3v5h5",
    folder: "M3 6h7l2 3h9v11H3Z",
    showfolders: "M3 6h7l2 3h9v11H3Z M12 12v6 M9 15h6",
    hidefolders: "M3 6h7l2 3h9v11H3Z M9 15h6",
    movefolder: "M3 6h7l2 3h9v11H3Z M8 15h8 M13 12l3 3-3 3",
    clone: "M3 4h12v4H7v9H3Z M7 8h7l2 3h5v10H7Z",
    file: "M5 3h9l5 5v13H5Z M14 3v5h5 ",
    text: "M5 3h9l5 5v13H5Z M14 3v5h5 M8 12h8 M8 15h8 M8 18h5",
    code: "M5 3h9l5 5v13H5Z M14 3v5h5 M10 12l-2 3 2 3 M14 12l2 3-2 3",
    pdf: "M5 3h9l5 5v13H5Z M14 3v5h5 M8 18v-6h3v3H8 M14 12v6 M14 12h2 M14 15h2",
    image: "M3 3h18v18H3Z M3 17l6-6 5 5 3-3 4 4 M15 7h2v2h-2Z",
    video: "M3 5h13v14H3Z M16 10l5-3v10l-5-3 M8 9l4 3-4 3Z",
    audio:
      "M5 3h9l5 5v13H5Z M14 3v5h5 M14 11v6 M14 11l3-1 M11 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    archive:
      "M5 3h9l5 5v13H5Z M14 3v5h5 M10 9h2 M12 11h2 M10 13h2 M12 15h2 M10 17h4v2h-4Z",
    link: "M10 13a5 5 0 0 0 7.54 .54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
    unavailable: "M4 4h16v16H4Z M4 20 20 4",
    download: "M12 3v12 M7 10l5 5 5-5 M4 17v4h16v-4",
    restore: "M4 10a8 8 0 1 1 0 7 M4 4v6h6 M12 7v6l4 2",
    refresh: "M20 9a8 8 0 1 0 0 7 M20 3v6h-6",
    up: "M12 21V4 M5 11l7-7 7 7",
    check: "M4 4h16v16H4Z M7 12l3 3 7-7",
    clear: "M5 5h14v14H5Z M9 9l6 6 M15 9l-6 6",
    close: "M6 6l12 12 M18 6 6 18",
    expand: "M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7",
    "chevron-left": "M15 5l-7 7 7 7",
    "chevron-right": "M9 5l7 7-7 7",
    "chevron-down": "M5 9l7 7 7-7",
    create: "M12 5v14 M5 12h14",
    rename: "m15 4 5 5-11 11H4v-5Z M13 6l5 5",
    delete: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
    protect: "M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7Z M9 12l2 2 4-4",
    unprotect: "M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7Z M9 12h6",
    acl: "M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7Z M9 12l2 2 4-4",
    quota: "M4 4h16v16H4Z M8 8h8 M8 12h8 M8 16h4",
    defrag: "M4 4h16 M7 9h10 M10 14h4 M12 14v6 M8 17l4 4 4-4",
    convert: "M3 6h7l2 3h9v11H3Z M7 14h10 M14 11l3 3-3 3",
    rollback: "M4 10a8 8 0 1 1 0 7 M4 4v6h6 M12 7v6l4 2",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0",
    sleep: "M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5Z",
    ssh: "M6 10h12v11H6Z M8 10V7a4 4 0 0 1 8 0v3",
  };
  const ACTIONS = {
    snapshot: [
      "Take Snapshot",
      "snapshot",
      "Create a read-only snapshot of this subvolume. Nested subvolumes need separate snapshots.",
    ],
    create: [
      "Create subvolume",
      "create",
      "Create an empty subvolume inside this filesystem.",
    ],
    clone: [
      "Clone",
      "clone",
      "Create a writable copy of this snapshot.",
    ],
    rename: ["Rename", "rename", "Change the subvolume name."],
    delete: [
      "Delete",
      "delete",
      "Delete this subvolume after an exact preview.",
    ],
    protect: [
      "Protect",
      null,
      "Protect this object from Director retention and deletion.",
    ],
    unprotect: [
      "Unprotect",
      null,
      "Remove the Director protection from this subvolume.",
    ],
    files: [
      "File Manager",
      "readfile",
      "Browse, download or restore files from a read-only snapshot.",
    ],
    properties: [
      "Edit subvolume",
      "property-set",
      "Set compression or read-only. You review the change first.",
    ],
    archive: [
      "Prepare ZIP",
      "archive",
      "Create a ZIP archive of the selected files.",
    ],
    restore: [
      "Restore selected",
      "restore",
      "Restore selected files into a writable subvolume.",
    ],
    acl: ["POSIX ACL", "acl", "Review and change POSIX ACL entries."],
    defrag: [
      "Recompress / defragment",
      "defrag",
      "Rewrite existing files, with or without compression.",
    ],
    quota: [
      "Quota settings",
      "quota",
      "Enable or disable accounting, rescan or set a qgroup limit.",
    ],
    convert: [
      "Convert directory",
      "convert",
      "Convert a directory into a subvolume with a retained original.",
    ],
    rollback: [
      "Rollback",
      "rollback",
      "Replace this subvolume with a snapshot. The current version is kept. Stop applications writing here first.",
    ],
  };
  const DANGER_ACTIONS = ["delete", "rollback"];
  const NEEDS_MODE = "Needs Destructive Mode";
  const VIEW_ONLY = "View only — the filesystems could not be read completely";
  const STALE_BLOCK = "Showing the last check. Refresh this filesystem before making changes.";
  const RECURSIVE = "Recursive: also delete the subvolumes and snapshots inside it";
  const ALERTS_OFF = "Off — notifications are disabled in Settings";
  const MODE_SHRINK = "Destructive Mode is disabled. Enable it in Settings before shrinking a device.";
  // Actions on an ordinary folder: items, order, symbols and help of ZFS Director.
  // [menu label, dialog title, drawing, help, word for a blocked answer]
  const DIRECTORY_ACTIONS = {
    convertdirectory: [
      "Convert to subvolume",
      "Convert directory to subvolume",
      "convert",
      "Use when you need to turn a directory into a separate Btrfs subvolume. Stop its writers first.",
      "Converting",
    ],
    movedirectory: [
      "Move / Rename",
      "Move directory",
      "movefolder",
      "Use when you need to move or rename this ordinary directory.",
      "Moving",
    ],
    cleanupmutation: [
      "Clean completed recovery",
      "Clean completed recovery",
      "delete",
      "Review a completed recovery journal and archive it before removing its empty container. Retained data stays protected.",
      "Cleaning",
    ],
    deletedirectory: [
      "Delete directory",
      "Delete directory",
      "delete",
      "Use when you no longer need this directory and its contents.",
      "Deleting",
    ],
    resumeconversion: ["Resume", "Resume conversion"],
    cancelconversion: ["Cancel", "Cancel conversion"],
  };
  const MUTATION_FOLDER = /^\.btrd-mutation-[a-f0-9]{48}$/;
  const RESTORE_FOLDER = /^\.btrd-restore-j[a-f0-9]{40}$/;
  function folderActions(name) {
    if (MUTATION_FOLDER.test(name))
      return ["cleanupmutation", "deletedirectory"];
    if (RESTORE_FOLDER.test(name)) return ["deletedirectory"];
    if (name === ".btrfs-director" || name.startsWith(".btrd-")) return [];
    return ["convertdirectory", "movedirectory", "deletedirectory"];
  }
  // The Operations of a snapshot: items, symbols and order of ZFS Director.
  const SNAPSHOT_OPERATIONS = [
    ["Restore files / Browse", "files", "▱"],
    ["Rename", "rename", "✎"],
    ["Protect", "protect", "▣"],
    ["Unprotect", "unprotect", "□"],
    ["Clone", "clone", "⧉"],
    ["Rollback", "rollback", "↶"],
    ["Delete", "delete", "×"],
  ];
  const ACTION_LABELS = {
    enable: "Enable",
    disable: "Disable",
    run: "Run now",
    "run-full": "Run full",
    delete: "Remove",
  };
  function btrdCreateWorkspace({
    root,
    api: transport,
    collapsible = false,
    theme = "auto",
    hostTheme = "",
    jobsTimeout = 15000,
    jobsPoll = 2500,
    dateTime: dateSettings = null,
  }) {
    if (!root) throw new Error("BTRFS workspace root is missing");
    const doc = root.ownerDocument;
    const win = doc.defaultView || global;
    let stopped = false,
      inventory = null,
      selected = null,
      view = "Overview",
      tab = "overview",
      query = "",
      filter = "all",
      page = 1,
      epoch = 0;
    let themePref = theme,
      themeSelect = null,
      overlayButton = null,
      statusEl = null,
      keptError = null,
      operationBar = null,
      operationSeen = "",
      renderEpoch = 0;
    let healthState = { loaded: false, data: null, error: null };
    let usageCache = new Map(),
      duCache = new Map(),
      compressionCache = new Map();
    let quotaCache = new Map(),
      jobsSummary = { active: 0, error: false, known: false },
      services = null,
      startingServices = false,
      startFailure = "",
      definitionsCache = null,
      receivers = [],
      inventoryFailed = false,
      overviewPaint = null,
      jobsData = null,
      jobsPaint = null,
      jobsTimer = null,
      showRecovery = false,
      showFiltered = false;
    // The stored result is read for free; disks are only read by a check.
    let applied = "",
      refreshTimer = null,
      ageTimer = null,
      jobsWatch = null,
      watchedJobs = 0,
      scrubJobs = null,
      balanceWatch = null,
      checks = 0,
      manualCheck = false,
      firstUntil = null,
      readsStored = false,
      // The manual check still unanswered: a collapse cuts it off and Expand runs it again.
      manualAsked = null,
      // What the header says about the manual check: it runs (since, names, slow) or how it ended (ok, text).
      checkRun = null,
      checkEnd = null,
      checkTimer = null,
      checkNode = null,
      checkHint = null,
      checkError = "";
    // Per mount point: when the page last asked, and when it first saw a result.
    const askedAt = new Map(),
      seenAt = new Map();
    // How far this browser's clock is ahead of the server's, in ms, as of the last read.
    let clockSkew = 0;
    const serverNow = () => Math.floor((win.Date.now() - clockSkew) / 1000);
    // Balance cards of the current page, filesystems with a queued or running balance job, and their live status.
    const balanceCards = new Map(),
      liveBalance = new Map();
    // Running and queued scrubs and balances from the job poll, and the Maintenance cards that draw them.
    let maintRuns = new Map(),
      maintPainters = [];
    let balanceJobs = new Set(),
      balanceJobsKnown = false;
    // Ordinary directories are read per subvolume, only for those the user asked for.
    let folderCache = new Map(),
      selectedFolder = null,
      paintTree = null;
    // As ZFS Director keeps its directory listing: the choice survives a reload, in this browser. The names are
    // kept with it, so that opening the page reads no directory and wakes no disk; Refresh reads them again.
    const folderListings = new Set();
    try {
      const stored = JSON.parse(
        global.localStorage.getItem("btrd.folders") || "{}",
      );
      if (stored && typeof stored === "object" && !Array.isArray(stored))
        for (const [key, names] of Object.entries(stored).slice(0, 500)) {
          folderListings.add(key);
          // Nothing stored (a read that failed, a very long list): empty until Refresh, never a read on page open.
          folderCache.set(key, {
            pending: false,
            names:
              Array.isArray(names) &&
              names.every((name) => typeof name === "string")
                ? names
                : [],
          });
        }
    } catch {}
    function keepFolders() {
      const stored = {};
      for (const key of folderListings) {
        const entry = folderCache.get(key);
        stored[key] =
          entry && Array.isArray(entry.names) && entry.names.length <= 2000
            ? entry.names
            : null;
      }
      try {
        global.localStorage.setItem("btrd.folders", JSON.stringify(stored));
      } catch {
        // Browser storage is optional.
      }
    }
    const followedFolderJobs = new Map();
    const jobsInFlight = new Map();
    let protectionKind = "policy",
      protectionQuery = "",
      protectionStatus = "all",
      protectionSelected = null,
      protectionRows = null,
      protectionError = "",
      externalSources = null;
    let snapQuery = "",
      snapSort = "name",
      snapDirection = "asc",
      snapPage = 1,
      snapScope = null,
      snapSelection = new Set(),
      snapSelectionOwner = "",
      snapshotHighlight = null;
    let jobsPage = 1,
      jobsLimit = 10,
      jobsFilter = "all",
      jobsType = "all",
      jobsSort = "newest",
      jobsError = "",
      jobsEverything = false,
      jobsNotice = "",
      jobsExpanded = new Set();
    let maintenanceSchedules = null,
      maintenanceError = "",
      settingsCredentials = null,
      settingsCredentialsError = "";
    let devicesTab = "health",
      devicesFsKey = "",
      devicesDiagCache = new Map(),
      nocowProbeCache = new Map(),
      devicesPendingFocus = null;
    let fm = null;
    // The open snapshot menu outlives a redraw, with the focus inside it.
    const operationMenus = new Map();
    let openSnapshot = null,
      operationsFocus = null;
    let collapsed = new Set();
    const prefs = global.localStorage;
    try {
      const stored = JSON.parse(prefs.getItem("btrd.collapsed") || "[]");
      if (Array.isArray(stored)) collapsed = new Set(stored);
    } catch {}
    try {
      const saved = prefs.getItem("btrd.theme");
      if (saved && THEMES.includes(saved)) themePref = saved;
    } catch {}
    const deletedHere = new Set();
    // As ZFS Director: the picked object and the Jobs page size survive a reload.
    try {
      const size = Number(prefs.getItem("btrd.jobsPageSize"));
      if ([10, 25, 50, 100].includes(size)) jobsLimit = size;
    } catch {}
    function keep(key, value) {
      try {
        prefs.setItem(key, value);
      } catch {
        // Browser storage is optional.
      }
    }
    function keptSelection() {
      try {
        const saved = JSON.parse(prefs.getItem("btrd.selection") || "null");
        if (saved?.uuid) return objectByIdentity(saved.uuid);
        const fs = (inventory?.filesystems || []).find(
          (item) => item.fsid === saved?.fsid,
        );
        return fs ? fsObject(fs) : null;
      } catch {
        return null;
      }
    }
    // ---------- links and the collapsible block on the Non-tabbed Main view ----------
    const wanted = new URLSearchParams(win.location.search).get("section") || "";
    const linked = Object.keys(SCREEN_TITLES).find(
      (key) => key.toLowerCase() === wanted.toLowerCase(),
    );
    if (linked) view = linked;
    let folded = false,
      pauses = 0,
      // Expand draws the section again only if it was never drawn or something was cut off.
      redraw = false;
    // A link to a section opens expanded and leaves the stored choice alone.
    if (collapsible && !wanted)
      try {
        folded = prefs.getItem("btrd.mainCollapsed") === "true";
      } catch {}
    // A collapsed block asks nothing, and the answer to an earlier read is dropped: nothing is
    // drawn, no timer is armed and a loop stops before its next request. A change sent before the
    // collapse is different: its error or warning is shown after Expand, and until it has answered
    // the same action is not sent again.
    const never = new Promise(() => {});
    // What a dialog waits for after a click: a sleeping hard disk may have to spin up first.
    const WAITED_REVIEWS = new Set([
      "review", "definition_review", "credential_review", "credential_remove_review",
      "recovery_review", "release_review", "journal_review", "retention_plan", "maintenance_review",
      "replication_preview", "btrbk_preflight",
    ]);
    // One line in the dialog that sent the requests, or on the page without one, until the last of them ends.
    const sleepingDiskNotes = new Map();
    function placeSleepingDiskNote(dialog, note) {
      const footer = dialog?.querySelector(".btrd-action-footer");
      const files = dialog?.querySelector("[data-explorer-status]");
      if (footer) footer.parentNode.insertBefore(note, footer);
      else if (files) files.after(note);
      else (dialog || root.querySelector(".btrd-main-body") || root).append(note);
    }
    // A redraw takes a line with it while its request still waits.
    function keepSleepingDiskNotes() {
      for (const [dialog, { note }] of sleepingDiskNotes)
        if (!note.isConnected && (!dialog || dialog.isConnected)) placeSleepingDiskNote(dialog, note);
    }
    function sleepingDiskNote(dialog) {
      if (dialog && !dialog.isConnected) return null;
      let shown = sleepingDiskNotes.get(dialog);
      if (!shown) {
        const note = el(
          "p",
          "A sleeping hard disk needs up to a minute to spin up." +
            (dialog ? "" : " You can keep using the page."),
          { class: "btrd-muted btrd-dialog-wait", role: "status" },
        );
        placeSleepingDiskNote(dialog, note);
        sleepingDiskNotes.set(dialog, (shown = { note, waiting: 0 }));
      } else if (!shown.note.isConnected) placeSleepingDiskNote(dialog, shown.note);
      shown.waiting++;
      return () => {
        if (--shown.waiting) return;
        shown.note.remove();
        sleepingDiskNotes.delete(dialog);
      };
    }
    async function send(action, payload, request) {
      let done = null,
        timer = null;
      if (WAITED_REVIEWS.has(action)) {
        // The File Manager lies over the page and an action dialog over both.
        const dialog = topDialog() || root.querySelector(".btrd-file-dialog");
        timer = win.setTimeout(() => (done = sleepingDiskNote(dialog)), 5000);
      }
      try {
        return await transport(action, payload, request);
      } catch (error) {
        if (error?.code === "PROCESS_LIMIT" && error.message === "Native helper exceeded execution limit")
          // A recovery review may finish a rollback, and a confirmed action may have begun.
          error.message =
            "The disk did not answer in time. It may have been asleep." +
            (WAITED_REVIEWS.has(action) && action !== "recovery_review" ? " Nothing was changed." : "") +
            " Try again in a minute.";
        throw error;
      } finally {
        if (timer !== null) win.clearTimeout(timer);
        done?.();
      }
    }
    // The reads of src/backend/BTRDApi.php. Every other action changes something.
    const READ_ACTIONS = new Set([
      "overview", "maintenance_schedules", "maintenance_plans", "inventory", "refresh", "jobs", "definitions",
      "definition_inspect", "retention_plan", "external", "files", "diff_info", "diff_page", "property_read", "nocow_probe",
      "balance_status", "diagnostics", "credentials", "quota_state", "directories", "preferences",
      "preferences_preview", "replication_preview", "hooks", "btrbk_preflight",
      "compression_probe", "usage", "space_du", "device_options", "diagnostics_bundle",
    ]);
    // Requests of the drawn section not answered yet, the changes among them, and what the
    // changes left by a collapse answered.
    let waiting = 0;
    const changing = new Set(),
      late = [];
    const api = (action, payload, request) => {
      if (folded) return never;
      if (!collapsible) return send(action, payload, request);
      const asked = pauses;
      const change = READ_ACTIONS.has(action) ? null : { action, asked };
      if (change) {
        if ([...changing].some((c) => c.action === action && c.asked !== pauses))
          return Promise.reject(
            new Error(
              "The previous request of this kind has not finished yet. Try again in a moment.",
            ),
          );
        changing.add(change);
      }
      // The job count of the sidebar belongs to no section and is always asked again.
      const counted = !(action === "jobs" && payload?.limit === 1);
      if (counted) waiting++;
      const settle = (outcome) => {
        changing.delete(change);
        if (asked === pauses) {
          if (counted) waiting--;
          return true;
        }
        if (change) {
          late.push(outcome);
          if (!folded && !stopped && showLate()) load({ quiet: true });
        }
        return false;
      };
      return Promise.resolve(send(action, payload, request)).then(
        (value) => (settle({ value }) ? value : never),
        (error) => {
          if (settle({ error })) throw error;
          return never;
        },
      );
    };
    // The dialog that sent these changes is gone: say what they answered. True when one succeeded.
    function showLate() {
      const failed = [];
      let done = false;
      for (const { value, error } of late.splice(0)) {
        if (error) {
          failed.push(describeCode(error.message || String(error)));
          continue;
        }
        done = true;
        if (typeof value?.warning === "string")
          failed.push(describeCode(value.warning));
        queued({ job: value?.job });
        if (value?.job && Object.hasOwn(DIRECTORY_ACTIONS, value.job.type))
          followFolderJob(value.job);
      }
      if (failed.length) keepError(failed.join(" "));
      return done;
    }
    // ---------- DOM helpers ----------
    const el = (tag, text, attrs = {}) => {
      const node = doc.createElement(tag);
      if (text !== undefined && text !== null) node.textContent = String(text);
      if (typeof attrs === "string") attrs = { class: attrs };
      for (const [key, value] of Object.entries(attrs)) {
        if (value === false || value === null || value === undefined) continue;
        node.setAttribute(key, value === true ? "" : value);
      }
      return node;
    };
    const svgIcon = (name, cls) => {
      const key = Object.hasOwn(DRAWINGS, name) ? name : "file";
      const ns = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(ns, "svg");
      const path = doc.createElementNS(ns, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("class", "btrd-icon" + (cls ? " " + cls : ""));
      svg.dataset.icon = key;
      path.setAttribute("d", DRAWINGS[key]);
      svg.append(path);
      return svg;
    };
    // A button that is off while its own request runs.
    const once = (fn) => async (event) => {
      const node = event.currentTarget;
      if (node.disabled) return;
      node.disabled = true;
      try {
        await fn(event);
      } finally {
        node.disabled = false;
      }
    };
    const button = (label, fn, attrs = {}) => {
      const node = el("button", undefined, { type: "button", ...attrs });
      if (typeof label === "string") node.textContent = label;
      else if (Array.isArray(label)) node.append(...label);
      else if (label) node.append(label);
      if (fn) node.addEventListener("click", fn);
      return node;
    };
    const iconButton = (iconName, label, fn, attrs = {}) => {
      const node = button(svgIcon(iconName), fn, {
        "aria-label": label,
        title: label,
        ...attrs,
      });
      node.classList.add("btrd-action-icon-button");
      return node;
    };
    const fileIcon = (entry) => {
      if (entry.type === "directory") return svgIcon("folder");
      if (entry.type === "symlink") return svgIcon("link");
      if (entry.type !== "file") return svgIcon("unavailable");
      const extension = String(entry.name || "")
        .split(".")
        .pop()
        .toLowerCase();
      for (const [kind, extensions] of [
        [
          "image",
          [
            "jpg",
            "jpeg",
            "png",
            "gif",
            "webp",
            "avif",
            "heic",
            "svg",
            "tiff",
            "bmp",
          ],
        ],
        ["video", ["mp4", "mkv", "mov", "webm", "avi", "m4v"]],
        ["audio", ["mp3", "flac", "wav", "aac", "ogg", "m4a"]],
        ["archive", ["zip", "gz", "bz2", "xz", "zst", "tar", "7z", "rar"]],
        ["pdf", ["pdf"]],
        [
          "code",
          [
            "json",
            "yaml",
            "yml",
            "xml",
            "html",
            "css",
            "js",
            "ts",
            "php",
            "py",
            "sh",
            "sql",
            "toml",
          ],
        ],
        ["text", ["txt", "md", "log", "csv", "ini", "conf"]],
      ])
        if (extensions.includes(extension)) return svgIcon(kind);
      return svgIcon("file");
    };
    function field(
      container,
      label,
      name,
      type = "text",
      value = "",
      attrs = {},
    ) {
      const wrap = el("label", undefined, { class: "btrd-field" });
      let input;
      if (Array.isArray(type)) {
        input = el("select", undefined, { name, ...attrs });
        for (const option of type)
          input.append(
            el(
              "option",
              option && typeof option === "object"
                ? (option.label ?? option)
                : option,
              {
                value:
                  option && typeof option === "object"
                    ? (option.value ?? option)
                    : option,
              },
            ),
          );
        // A saved value the list cannot offer stays chosen and says so.
        if (value !== "") {
          if (![...input.options].some((o) => o.value === String(value)))
            input.append(
              el("option", String(value) + " — unavailable", {
                value: String(value),
              }),
            );
          input.value = String(value);
        }
      } else if (type === "checkbox") {
        input = el("input", undefined, { type: "checkbox", name, ...attrs });
        if (value === true) input.checked = true;
        wrap.append(input, el("span", label));
        container.append(wrap);
        return input;
      } else if (type === "textarea") {
        input = el("textarea", undefined, { name, ...attrs });
        input.value = value;
      } else {
        input = el("input", undefined, {
          type,
          name,
          value: String(value ?? ""),
          ...attrs,
        });
      }
      wrap.append(el("span", label), input);
      container.append(wrap);
      return input;
    }
    // ---------- formatting ----------
    const UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
    function bytes(value) {
      if (value === null || value === undefined || value === "") return "—";
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      if (n < 0) return "-" + bytes(-n);
      const power =
        n > 0
          ? Math.min(Math.floor(Math.log(n) / Math.log(1024)), UNITS.length - 1)
          : 0;
      return (
        (n / 1024 ** power).toLocaleString(undefined, {
          maximumFractionDigits: 2,
        }) +
        " " +
        UNITS[power]
      );
    }
    function bytesNode(value) {
      const node = el("span", bytes(value), { class: "btrd-bytes" });
      if (value !== null && value !== undefined && value !== "")
        node.title = String(value) + " bytes";
      return node;
    }
    function pad(n) {
      return String(n).padStart(2, "0");
    }
    function dateParts(value, timeZone) {
      if (value === null || value === undefined || value === "") return null;
      const d = new Date(
        typeof value === "number" || /^\d+(?:\.\d+)?$/.test(String(value))
          ? Number(value) * 1000
          : value,
      );
      if (!Number.isFinite(d.getTime())) return null;
      const settings = dateSettings || global.btrdDateTimeSettings || {};
      const config = {
        timeZone: timeZone || settings.timeZone || "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        weekday: "long",
        hourCycle: "h23",
      };
      let formatter;
      try {
        formatter = new Intl.DateTimeFormat("en-GB", config);
      } catch {
        formatter = new Intl.DateTimeFormat("en-GB", {
          ...config,
          timeZone: "UTC",
        });
      }
      const part = Object.fromEntries(
        formatter.formatToParts(d).map((p) => [p.type, p.value]),
      );
      const short = part.hour + ":" + part.minute;
      const tokens = {
        d: part.day,
        e: String(Number(part.day)),
        m: part.month,
        Y: part.year,
        y: part.year.slice(-2),
        A: part.weekday,
        a: part.weekday.slice(0, 3),
        H: part.hour,
        M: part.minute,
        S: part.second,
        R: short,
        T: short + ":" + part.second,
        "%": "%",
      };
      // A format with a token this view does not know falls back to the default, as in ZFS Director.
      const format = (pattern, fallback) =>
        (typeof pattern !== "string" || /%[^demYyAaHMSRT%]/.test(pattern)
          ? fallback
          : pattern
        ).replace(/%([a-zA-Z%])/g, (_, token) => tokens[token] || "");
      return {
        date: format(settings.dateFormat, "%d-%m-%Y"),
        time: format(settings.timeFormat, "%T"),
        short,
      };
    }
    function dateTime(value, timeZone) {
      const p = dateParts(value, timeZone);
      return p ? p.date + ", " + p.time : "—";
    }
    function shortTime(value) {
      const p = dateParts(value);
      return p ? p.short : "—";
    }
    function otimeSeconds(object) {
      const o = object && object.otime;
      if (o && typeof o === "object" && typeof o.sec === "number" && o.sec > 0)
        return o.sec;
      if (typeof o === "number" && o > 0) return o;
      return null;
    }
    // When a snapshot was made, as shown and sorted. A kept version was made when the rollback ran:
    // its stamp is the server's wall clock, in the zone the server's times are shown in.
    function madeSeconds(object) {
      const stamp = keptVersion(object)?.stamp;
      if (!stamp) return otimeSeconds(object);
      const [year, month, day, hour, minute, second] = stamp;
      const wall = Date.UTC(year, month - 1, day, hour, minute, second);
      const settings = dateSettings || global.btrdDateTimeSettings || {};
      let zone;
      try {
        zone = new Intl.DateTimeFormat("en-GB", {
          timeZone: settings.timeZone || "UTC",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
        });
      } catch {
        return wall / 1000;
      }
      let at = wall;
      // Twice: the zone's offset at the first guess may differ from the one at the result.
      for (let pass = 0; pass < 2; pass++) {
        const p = Object.fromEntries(
          zone.formatToParts(at).map((x) => [x.type, Number(x.value)]),
        );
        at -=
          Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
          wall;
      }
      return at / 1000;
    }
    function otimeText(object, short) {
      const sec = otimeSeconds(object);
      if (sec === null) return "—";
      return short ? shortTime(sec) : dateTime(sec);
    }
    function otimeTitle(object) {
      const o = object && object.otime;
      if (o && typeof o === "object" && typeof o.sec === "number")
        return (
          dateTime(o.sec) +
          (typeof o.nsec === "number"
            ? "." + String(o.nsec).padStart(9, "0")
            : "")
        );
      return "";
    }
    function modeString(mode) {
      if (typeof mode !== "number" || !Number.isFinite(mode)) return "—";
      return (mode & 0o7777).toString(8).padStart(4, "0");
    }
    function entryType(type) {
      return (
        {
          file: "File",
          directory: "Directory",
          symlink: "Symlink",
          other: "Other",
          special: "Special",
        }[type] || "—"
      );
    }
    function plural(n, singular, pluralWord) {
      return n === 1 ? singular : pluralWord || singular + "s";
    }
    // ---------- theme / frame / overlay ----------
    function systemTheme() {
      try {
        if (typeof win.matchMedia === "function")
          return win.matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light";
      } catch {}
      return "light";
    }
    function applyTheme() {
      const host = ["black", "gray", "white", "azure"].includes(hostTheme)
        ? hostTheme
        : "";
      let palette =
        themePref === "auto"
          ? host || (systemTheme() === "dark" ? "black" : "white")
          : themePref;
      if (!["black", "gray", "white", "azure"].includes(palette))
        palette = "black";
      root.dataset.theme = themePref;
      root.dataset.palette = palette;
      root.dataset.followHost = String(themePref === "auto" && Boolean(host));
      if (themeSelect) themeSelect.value = themePref;
    }
    root.classList.add("ui-app");
    root.dataset.frame = "fixed";
    root.dataset.layout = "tree";
    root.dataset.overlay = "false";
    function sizeFrame() {
      try {
        const style = win.getComputedStyle ? win.getComputedStyle(root) : null;
        const pad = style
          ? parseFloat(style.paddingLeft || 0) +
            parseFloat(style.paddingRight || 0)
          : 0;
        root.dataset.wide = String((root.clientWidth || 0) - pad > 850);
        if (folded) {
          root.style.removeProperty("--btrd-frame-height");
          return;
        }
        const top = root.getBoundingClientRect
          ? root.getBoundingClientRect().top + (win.scrollY || 0)
          : 0;
        const height =
          root.dataset.overlay === "true"
            ? Math.floor((win.innerHeight || 900) * 0.96)
            : Math.max(520, Math.floor((win.innerHeight || 900) - top - 32));
        root.style.setProperty("--btrd-frame-height", height + "px");
      } catch {}
    }
    function setOverlay(on) {
      if (on && folded) return;
      root.dataset.overlay = String(on);
      try {
        doc.documentElement.style.overflow = on ? "hidden" : "";
      } catch {}
      if (overlayButton) {
        overlayButton.setAttribute("aria-pressed", String(on));
        overlayButton.replaceChildren(
          svgIcon(on ? "close" : "expand"),
          el("span", on ? "Close window" : "Large window"),
        );
        overlayButton.title = on
          ? "Return to the page (Esc)"
          : "Open the plugin in a large window over the page";
      }
      sizeFrame();
    }
    // ---------- layers (modals) ----------
    function topLayer() {
      const layers = [...root.children].filter(
        (n) => n.classList && n.classList.contains("btrd-layer"),
      );
      return layers[layers.length - 1] || null;
    }
    function closeLayer(layer) {
      if (!layer) return;
      const close = layer._btrdClose;
      if (typeof close === "function") {
        layer._btrdClose = null;
        try {
          close();
        } catch {}
      }
      if (layer.parentNode) layer.remove();
    }
    // As a modal <dialog> does: the focus moves in, and Tab goes round inside.
    function focusTitle(dialog, title) {
      title.tabIndex = -1;
      // A step of a dialog hides or disables the button that was pressed: the
      // focus stays with the dialog instead of falling to the page.
      const hold = () => {
        if (!dialog.isConnected || topLayer()?.querySelector("[role=dialog]") !== dialog)
          return;
        const active = doc.activeElement;
        if (!dialog.contains(active) || active.closest("[hidden]") || active.matches(":disabled"))
          title.focus({ preventScroll: true });
      };
      win.queueMicrotask(hold);
      new win.MutationObserver(hold).observe(dialog, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["hidden", "disabled"],
      });
    }
    function trapFocus(event, dialog) {
      const stops = [
        ...dialog.querySelectorAll(
          "button, input, select, textarea, summary, a[href], [tabindex]",
        ),
      ].filter(
        (node) =>
          node.tabIndex >= 0 &&
          !node.matches(":disabled") &&
          !node.closest("[hidden]") &&
          (!node.closest("details:not([open])") ||
            node.matches("details:not([open]) > summary")),
      );
      const active = doc.activeElement;
      const at = stops.indexOf(active);
      // A step that stays inside is left to the browser.
      if (
        dialog.contains(active) &&
        (event.shiftKey ? at > 0 : at !== stops.length - 1)
      )
        return;
      event.preventDefault();
      stops.at(event.shiftKey ? -1 : 0)?.focus();
    }
    function openActionDialog(title, hooks = {}) {
      const opener = doc.activeElement;
      const layer = el("div", undefined, { class: "btrd-layer" });
      const dialog = el("section", undefined, {
        class: "btrd-action-dialog",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": title,
      });
      const heading = el("header", undefined, { class: "btrd-action-heading" });
      const h2 = el("h2", title);
      const close = button("Close", () => closeLayer(layer), {
        class: "btrd-dialog-close",
      });
      heading.append(h2, close);
      const body = el("div", undefined, { class: "btrd-action-body" });
      const foot = el("footer", undefined, { class: "btrd-action-footer" });
      dialog.append(heading, body, foot);
      layer.append(dialog);
      root.append(layer);
      focusTitle(dialog, h2);
      layer._btrdClose = () => {
        hooks.onClose?.();
        // After the layer has gone; a redraw may have replaced the opener.
        win.queueMicrotask(() => {
          if (layer._btrdRestoreFocus === false) return;
          const back = opener?.isConnected
            ? opener
            : opener?.dataset?.operations &&
              root.querySelector(
                '[data-operations="' + opener.dataset.operations + '"]',
              );
          if (!stopped && back && back !== doc.body)
            back.focus({ preventScroll: true });
        });
      };
      return { layer, dialog, body, foot, h2, close };
    }
    // ---------- status / api ----------
    function message(text, error = false) {
      let status = root.querySelector("[role=status]");
      if (!status) {
        status = el("p", "", { role: "status", class: "btrd-global-status" });
        root.prepend(status);
      }
      status.hidden = false;
    status.textContent = error ? describeCode(text) : text;
    status.dataset.error = String(Boolean(error));
      status.classList.toggle("error", Boolean(error));
      if (status === statusEl) statusEl = status;
    }
    // A refusal that must survive the redraw after it. As in ZFS Director, it
    // stays on screen until it is dismissed or the section changes.
    function dropKeptError() {
      keptError?.box.remove();
      keptError = null;
    }
    function keepError(text, code) {
      dropKeptError();
      const box = el("div", undefined, {
        class: "btrd-error btrd-kept-error",
        role: "alert",
      });
      box.append(el("span", text));
      if (code) {
        const details = el("details");
        details.append(el("summary", "Details"), el("code", code));
        box.append(details);
      }
      box.append(button("Dismiss", dropKeptError));
      keptError = { box, view };
      root.querySelector(".btrd-main-body")?.prepend(box);
      box.scrollIntoView?.({ block: "nearest" });
    }
    // A dialog covers the page and its status line, so a refusal is also said
    // inside the dialog that asked, as in ZFS Director. The background inventory
    // read is not the dialog's question.
    function topDialog() {
      const dialogs = root.querySelectorAll(".btrd-action-dialog");
      return dialogs.length ? dialogs[dialogs.length - 1] : null;
    }
    // Above the buttons, outside the scrolling body: read without scrolling.
    function dialogError(dialog, text) {
      if (!dialog) return;
      dialog.querySelector(".btrd-dialog-error")?.remove();
      if (!text) return;
      const box = el("p", text, {
        class: "btrd-error btrd-dialog-error",
        role: "alert",
      });
      const footer = dialog.querySelector(".btrd-action-footer");
      if (footer) footer.parentNode.insertBefore(box, footer);
      else dialog.append(box);
    }
    async function perform(action, payload) {
      const dialog = action === "inventory" ? null : topDialog();
      dialogError(dialog, "");
      // A read sent before or during a save may answer with what the save replaced,
      // also when the answer of the save is lost.
      const saving = action === "preferences_save";
      if (saving) outdateSafety();
      try {
        const result = await api(action, payload);
        if (action === "execute" && payload?.action === "delete")
          deletedHere.add(payload.payload?.ref?.uuid);
        if (action === "execute" || action === "definition_control")
          queued(result);
        return result;
      } catch (error) {
        const text = error && error.message ? error.message : String(error);
        followModeRefusal(error);
        if (!dialog && action !== "inventory" && fm) fm.fail(describeCode(text));
        else message(text, true);
        if (dialog) dialogError(dialog, describeCode(text));
        throw error;
      } finally {
        if (saving) outdateSafety();
      }
    }
    // A queued job is watched until it ends; a worker that did not start is said.
    const balanceScope = (job) =>
      typeof job?.type === "string" && job.type.startsWith("balance-")
        ? job.scope?.objects?.[0]?.fsid
        : undefined;
    function setBalanceJobs(active) {
      const previous = balanceJobs;
      balanceJobsKnown = true;
      balanceJobs = new Set(
        active
          .filter((job) => ["queued", "running"].includes(job?.state))
          .map(balanceScope)
          .filter(Boolean),
      );
      for (const fsid of previous)
        if (!balanceJobs.has(fsid)) liveBalance.delete(fsid);
      if (balanceWatch === null) watchBalance();
    }
    // True when a scrub began since the last read; the first read comes with the page and its disk results.
    function setScrubJobs(active) {
      const previous = scrubJobs;
      scrubJobs = new Set(
        active
          .filter((job) => job?.state === "running" && /^scrub-(start|resume)$/.test(job.type))
          .map((job) => job.id),
      );
      return previous !== null && [...scrubJobs].some((id) => !previous.has(id));
    }
    // A stored result that still shows a balance, with no job left to follow it, is asked once.
    function askBalance(fsid, card) {
      if (balanceJobs.has(fsid)) return true;
      return balanceJobsKnown && card.active && liveBalance.get(fsid)?.checked !== card.checked;
    }
    // A stored disk result is old while a balance job runs: its card asks the kernel state, no disk check.
    function watchBalance(delay = jobsPoll) {
      win.clearTimeout(balanceWatch);
      balanceWatch = null;
      if (stopped || view !== "Maintenance" || hidden()) return;
      if (![...balanceCards].some(([fsid, card]) => askBalance(fsid, card))) return;
      balanceWatch = win.setTimeout(pollBalance, delay);
    }
    async function pollBalance() {
      const generation = renderEpoch;
      for (const [fsid, card] of balanceCards) {
        if (!askBalance(fsid, card)) continue;
        const result = await safeApi("balance_status", { ref: card.ref }, null);
        if (stopped || generation !== renderEpoch) return;
        // Without a job an unreadable answer is remembered too, so it is not asked again and again.
        const status = result?.known === true ? result : null;
        if (status || !balanceJobs.has(fsid)) {
          liveBalance.set(fsid, { status, checked: card.checked });
          card.paint();
        }
      }
      watchBalance();
    }
    function queued(result) {
      const fsid = balanceScope(result?.job);
      if (fsid) balanceJobs.add(fsid);
      if (result?.job) watchedJobs = Math.max(watchedJobs, 1);
      if (typeof result?.warning === "string")
        keepError(describeCode(result.warning));
    }
    async function safeApi(action, payload, fallback) {
      try {
        return await api(action, payload);
      } catch (error) {
        return typeof fallback === "function" ? fallback(error) : fallback;
      }
    }
    const cap = (action) => {
      const feature = ACTIONS[action]?.[1];
      return !feature
        ? { available: true }
        : (inventory &&
            inventory.capabilities &&
            inventory.capabilities[feature]) || {
            available: false,
            reason: "Not available on this server",
          };
    };
    const isUnread = (fs) => Boolean(fs) && fs.checked === false;
    // After a start the server checks the disks by itself; the page only waits for the result.
    const firstCheck = () => Boolean(inventory && inventory.first_check);
    // The page may be opened moments before the server announces the check: it looks again for a minute.
    const awaitsCheck = () => {
      const now = win.Date.now();
      if (firstUntil === null || firstCheck()) firstUntil = now + 60000;
      const failed = new Set((inventory?.issues || []).map((issue) => issue.mountpoint));
      return (
        firstCheck() ||
        (now < firstUntil &&
          (inventory?.filesystems || []).some((fs) => isUnread(fs) && !failed.has(fs.mountpoint)))
      );
    };
    const notChecked = () => (firstCheck() ? CHECKING : NOT_CHECKED);
    const nothingChecked = () => {
      const list = (inventory && inventory.filesystems) || [];
      return list.length > 0 && list.every(isUnread);
    };
    // ZFS Director's Destructive Mode. The server names what it gates; nothing is listed here.
    let safety = null,
      notificationsOff = false,
      // The field of General settings a link asked for.
      settingsFocus = "";
    // Reads and saves are numbered: an answer sent before what the page already holds is dropped.
    let safetyAsked = 0,
      safetyTaken = 0,
      // What the page was last drawn with.
      drawnSafety = "";
    const outdateSafety = () => (safetyTaken = ++safetyAsked);
    const gated = (action) =>
      Boolean(safety && !safety.mode && safety.actions.includes(action));
    const gatedShrink = (action) =>
      Boolean(safety && !safety.mode && safety.shrink.includes(action));
    function takeSafety(preferences, ticket) {
      if (ticket < safetyTaken) return;
      if (preferences) safetyTaken = ticket;
      if (typeof preferences?.notifications_enabled === "boolean")
        notificationsOff = !preferences.notifications_enabled;
      if (Array.isArray(preferences?.destructive_actions))
        safety = {
          mode: preferences.destructive_mode === true,
          actions: preferences.destructive_actions,
          shrink: preferences.destructive_shrink_actions || [],
        };
    }
    // What a draw takes from the preferences.
    const safetyShape = () =>
      JSON.stringify([safety, notificationsOff]);
    // Unread, the server still refuses at review and at confirmation.
    const readSafety = () => {
      const ticket = ++safetyAsked;
      return api("preferences", {}).then(
        (preferences) => takeSafety(preferences, ticket),
        () => {},
      );
    };
    // Turned off elsewhere since the page read it.
    function followModeRefusal(error) {
      if (error?.code !== "DESTRUCTIVE_MODE_OFF" && error?.message !== "DESTRUCTIVE_MODE_OFF")
        return;
      readSafety().then(() => !stopped && render());
    }
    function openSettings(name) {
      settingsFocus = name;
      for (const layer of root.querySelectorAll(":scope > .btrd-layer"))
        closeLayer(layer);
      fm?.dispose();
      navTarget("Settings");
    }
    const settingsLink = (name = "destructive_mode") =>
      button("Open Settings", () => openSettings(name), { class: "btrd-link-button" });
    // A reason under its button; the one about the mode leads to the setting.
    function reasonLine(reason) {
      const line = el("p", reason, "btrd-muted btrd-action-reason");
      if (reason === NEEDS_MODE) line.append(" — ", settingsLink());
      return line;
    }
    function modeNote(what) {
      const note = el("p", "Destructive Mode is disabled. Enable it in Settings to " + what + ". ", {
        class: "btrd-muted",
        "data-destructive-note": true,
      });
      note.append(settingsLink());
      return note;
    }
    // R-09: a filesystem that could not be read holds back only itself, as in ZFS Director.
    const issueTargets = (issue) =>
      (inventory.filesystems || []).filter(
        (fs) =>
          issue.mountpoint &&
          (fs.mountpoint === issue.mountpoint || (fs.aliases || []).includes(issue.mountpoint)),
      );
    // Only a problem that names no filesystem holds back everything.
    function allViewOnly() {
      const issues = inventory.issues || [];
      return (
        inventory.mutable === false &&
        !(issues.length && issues.every((issue) => issueTargets(issue).length))
      );
    }
    const oldList = (fs) =>
      Boolean(fs.stale) ||
      (fs.complete === false && !isUnread(fs)) ||
      (inventory.issues || []).some((issue) => issueTargets(issue).includes(fs));
    function viewOnly(fsid) {
      if (!inventory) return "";
      if (allViewOnly()) return VIEW_ONLY;
      return (inventory.filesystems || []).some((fs) => fs.fsid === fsid && oldList(fs))
        ? STALE_BLOCK
        : "";
    }
    function blockReason(action, object) {
      if (isUnread(fsOf(object))) return notChecked();
      const held = viewOnly(object?.ref?.fsid);
      if (held) return held;
      const capability = cap(action);
      if (!capability.available)
        return capability.reason || "Not available on this server";
      if (object && !isFilesystem(object) && object.ro === true && action === "snapshot")
        return "Read-only snapshots cannot be snapshotted. Select the original subvolume instead.";
      if (object && !isFilesystem(object) && object.ro !== true && action === "clone")
        return "Clone works on a snapshot: take one, then use Snapshots, Operations, Clone.";
      if (object && object.ro === true && action === "create")
        return isFilesystem(object)
          ? "The filesystem is read only."
          : "A read-only snapshot cannot hold a new subvolume.";
      if (
        object &&
        object.protection_known === false &&
        ["delete", "protect", "unprotect"].includes(action)
      )
        return "Protection state is unknown for this object";
      return gated(action) ? NEEDS_MODE : "";
    }
    function isFilesystem(object) {
      return Boolean(object && object.ref && object.ref.kind === "filesystem");
    }
    function fsOf(object) {
      if (!inventory || !object || !object.ref) return null;
      return (
        (inventory.filesystems || []).find(
          (fs) => fs.fsid === object.ref.fsid,
        ) || null
      );
    }
    function objectByIdentity(uuid, fsid) {
      for (const fs of (inventory && inventory.filesystems) || []) {
        if (uuid) {
          const found = (fs.subvolumes || []).find((o) => o.ref.uuid === uuid);
          if (found) return found;
        } else if (fsid === fs.fsid)
          return {
            name: fs.mountpoint,
            ref: fs.root_ref,
            ro: Boolean(fs.ro),
            kind: "filesystem",
            filesystem: fs,
          };
      }
      return null;
    }
    function fsObject(fs) {
      return {
        name: fs.mountpoint,
        ref: fs.root_ref,
        ro: Boolean(fs.ro),
        kind: "filesystem",
      };
    }
    function resolveSelection() {
      if (!inventory) return;
      if (!selected) return;
      const ref = selected.ref || {};
      let found = ref.uuid
        ? objectByIdentity(ref.uuid)
        : objectByIdentity(null, ref.fsid);
      // A disk gets its real fsid at its first check: it keeps the mount point.
      if (!found && !ref.uuid) {
        const fs = (inventory.filesystems || []).find(
          (item) => item.mountpoint === selected.name,
        );
        if (fs) found = fsObject(fs);
      }
      // A rollback leaves the path with a new subvolume; the previous one moves aside.
      if (found && keptVersion(found) && !keptVersion(selected))
        found =
          fsOf(found)?.subvolumes.find((o) => o.name === selected.name) || found;
      if (found) selected = found;
      else if (ref.uuid) {
        // Gone from a filesystem that was read in full: nothing may act on it.
        const fs = fsOf(selected);
        if (fs && !isUnread(fs) && fs.complete !== false) {
          // Deleted here on request: that is the result, not an error.
          if (!deletedHere.has(ref.uuid))
            keepError(selected.name + " no longer exists.");
          selected = fsObject(fs);
          selectedFolder = null;
          tab = "overview";
        }
      }
    }
    // One request per inventory read; every caller waits for the same answer.
    function getHealth() {
      const state = healthState;
      if (!state.request)
        state.request = api("overview", {}).then(
          (data) => {
            state.data = data && typeof data === "object" ? data : {};
            state.loaded = true;
            return state;
          },
          (error) => {
            state.error = error;
            state.loaded = true;
            return state;
          },
        );
      return state.request;
    }
    // php-fpm on Unraid can leave a request without a worker for minutes, so the
    // light jobs read is abandoned and asked once more. The inventory read is
    // never cut off. One request per query is in flight at a time.
    function fetchJobs(query) {
      if (folded) return never;
      const key = JSON.stringify(query);
      if (jobsInFlight.has(key)) return jobsInFlight.get(key);
      const attempt = () =>
        new Promise((resolve, reject) => {
          const abort = new win.AbortController();
          const asked = pauses;
          const timer = win.setTimeout(() => {
            if (asked !== pauses) return;
            abort.abort();
            reject(new Error("Jobs request timed out"));
          }, jobsTimeout);
          api("jobs", query, { signal: abort.signal }).then(
            (value) => {
              win.clearTimeout(timer);
              resolve(value);
            },
            (error) => {
              win.clearTimeout(timer);
              reject(error);
            },
          );
        });
      const request = attempt()
        .catch((error) => {
          if (stopped) throw error;
          return attempt();
        })
        .finally(() => jobsInFlight.delete(key));
      jobsInFlight.set(key, request);
      return request;
    }
    function healthRow(fs) {
      const data = healthState.data;
      if (!data || !Array.isArray(data.filesystems)) return null;
      return (
        data.filesystems.find((row) => row && row.fsid === fs.fsid) || null
      );
    }
    function healthSeverity(health) {
      return health === "healthy"
        ? "ok"
        : health === "warning"
          ? "warning"
          : health === "error"
            ? "error"
            : "unknown";
    }
    function fsHealth(fs) {
      const row = healthRow(fs);
      if (row && ["healthy", "warning", "error", "unknown"].includes(row.health))
        return row.health;
      return "unknown";
    }
    // As in ZFS Director: an error is never lowered by a milder source.
    function worstHealth(fs, state) {
      return fsHealth(fs) === "error" ? "error" : state;
    }
    function byteCount(value) {
      if (value === null || value === undefined || value === "") return null;
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    // Logical numbers of a filesystem: Used is the data it holds (not the chunks allocated on the disks, and not
    // doubled on RAID1), Available is what new data can still take. An unknown number stays unknown.
    // Counted per device by the backend; btrfs-progs overstates it for unequal or missing disks.
    function availableBytes(d) {
      return d.available_bytes ?? d.usage?.overall?.free_estimated;
    }
    function diagnosticsCapacity(d) {
      if (!d || !Array.isArray(d.spaces)) return null;
      const kinds = d.spaces.filter((space) => space && space.kind !== "GlobalReserve");
      if (!kinds.length) return null;
      let used = 0;
      for (const space of kinds) {
        const n = byteCount(space.used_bytes);
        if (n === null) return null;
        used += n;
      }
      const available = byteCount(availableBytes(d));
      return { used, available, total: available === null ? null : used + available };
    }
    function capacityText(capacity) {
      if (!capacity) return "— / —";
      return bytes(capacity.used) + " / " + (capacity.total === null ? "—" : bytes(capacity.total));
    }
    function capacityTitle(capacity) {
      if (!capacity) return "Capacity unavailable";
      return capacity.used + " bytes used" + (capacity.total === null ? "; free space unknown" : " of " + capacity.total + " bytes");
    }
    // A device holds chunks: what is allocated to them and what is not.
    function deviceUnallocated(device) {
      const total = byteCount(device.total_bytes),
        allocated = byteCount(device.used_bytes);
      return total === null || allocated === null ? null : Math.max(0, total - allocated);
    }
    function deviceUsageText(device) {
      const unallocated = deviceUnallocated(device);
      if (unallocated === null) return "";
      return " · " + bytes(Number(device.total_bytes)) + " · " + bytes(Number(device.used_bytes)) + " allocated · " + bytes(unallocated) + " unallocated";
    }
    function deviceErrorsText(device) {
      const errors = Array.isArray(device.errors)
        ? device.errors.map(String)
        : null;
      if (!errors || !errors.length) return "errors unavailable";
      return errors.some((value) => value !== "0")
        ? "errors: " + errors.join(", ")
        : "no errors";
    }
    function fsCapacity(fs) {
      const row = healthRow(fs);
      return diagnosticsCapacity(row && row.diagnostics);
    }
    async function diagnosticsFor(fs) {
      if (isUnread(fs)) return { error: "NOT_CHECKED", reason: notChecked() };
      await getHealth();
      const row = healthRow(fs);
      if (row && row.diagnostics) return row.diagnostics;
      if (row && row.reason) return { error: row.reason };
      try {
        const result = await api("diagnostics", { ref: fs.root_ref });
        return result && typeof result === "object"
          ? result
          : { error: "Space details unknown" };
      } catch (error) {
        return { error: (error && error.code) || "Space details unknown" };
      }
    }
    // Each read of the count takes a ticket, so a slow older answer cannot replace a newer one.
    let jobsAsked = 0,
      jobsShown = 0;
    function setJobsRunning(active, ticket) {
      if (ticket < jobsShown) return;
      jobsShown = ticket;
      jobsSummary = { active, error: false, known: true };
      paintJobsSummary();
      jobsCounted(active);
    }
    // A finished job has stored what it changed: the page reads it, no disk check.
    function jobsCounted(active) {
      const ended = active < watchedJobs;
      watchedJobs = active;
      watchJobs();
      if (!ended) return;
      // Alerts and last runs may differ even where no disk does: draw them again.
      applied = "";
      definitionsCache = null;
      load({ quiet: true });
    }
    // The server pauses Director when its services did not start. An older answer has no `services`.
    function serviceState() {
      const state = services?.state;
      return ["failed", "maintenance", "starting"].includes(state) ? state : "";
    }
    const servicesPaused = () =>
      ["failed", "maintenance"].includes(serviceState());
    function setServices(next) {
      const waited = Boolean(serviceState());
      services = next && typeof next === "object" ? next : null;
      // Director has started, often together with the array: other disks and their first check.
      if (waited && services && !serviceState()) {
        firstUntil = null;
        load({ quiet: true });
      }
      if (!servicesPaused()) startFailure = "";
    }
    const SERVICES_STARTING =
      "BTRFS Director is starting. Scheduled jobs run again in a few minutes.";
    function pausedText() {
      const count = Number(services?.schedules) || 0;
      return (
        "BTRFS Director is paused. " +
        (count > 0
          ? count +
            (count === 1
              ? " scheduled snapshot policy or replication is"
              : " scheduled snapshot policies and replications are") +
            " not running."
          : "Background tasks are not running.")
      );
    }
    function pausedReason() {
      return services?.reason ? "Reason: " + describeCode(services.reason) : "";
    }
    function startNowButton() {
      const control = button(
        startingServices ? "Starting…" : "Start now",
        startServices,
        { "data-service-start": "1" },
      );
      // Not `disabled`: a disabled button would drop the keyboard focus.
      if (startingServices) {
        control.setAttribute("aria-disabled", "true");
        control.setAttribute("aria-busy", "true");
      }
      return control;
    }
    function serviceLines() {
      const box = el("div", undefined, { class: "btrd-service-text" });
      box.append(el("span", servicesPaused() ? pausedText() : SERVICES_STARTING));
      if (servicesPaused())
        for (const [line, cls] of [
          [pausedReason(), "btrd-muted"],
          [startFailure, "btrd-service-error"],
        ])
          if (line) box.append(el("small", line, { class: cls }));
      return box;
    }
    function repaintServices() {
      if (overviewPaint) keepFocus(overviewPaint);
      if (jobsPaint) jobsPaint();
    }
    async function startServices() {
      if (startingServices) return;
      startingServices = true;
      startFailure = "";
      repaintServices();
      try {
        const answer = await perform("services_start", {});
        if (stopped) return;
        setServices(answer);
        if (typeof answer?.warning === "string") keepError(answer.warning);
        if (serviceState() === "failed") startFailure = "Start failed.";
      } catch {
        // perform() has shown why.
      } finally {
        startingServices = false;
      }
      if (stopped) return;
      repaintServices();
      watchJobs();
      if (!serviceState()) {
        message("BTRFS Director is running.");
      }
    }
    // The Jobs page polls by itself; elsewhere the count is asked while work runs or a start is awaited.
    function watchJobs() {
      win.clearTimeout(jobsWatch);
      jobsWatch = null;
      if (
        stopped ||
        !(watchedJobs || serviceState()) ||
        view === "Jobs" ||
        hidden()
      )
        return;
      jobsWatch = win.setTimeout(async () => {
        jobsWatch = null;
        await loadJobsSummary();
        if (!stopped) paintJobsSummary();
      }, watchedJobs || serviceState() === "starting" ? jobsPoll : jobsPoll * 4);
    }
    function paintJobsSummary() {
      const label = root.querySelector('[data-section="Jobs"] .btrd-nav-label');
      if (label)
        label.textContent =
          jobsSummary.active > 0 ? "Jobs · " + jobsSummary.active : "Jobs";
      if (overviewPaint) keepFocus(overviewPaint);
    }
    // "Running now" of ZFS Director. Seen on two reads in a row, so that the
    // second-long check of a schedule does not flash the strip.
    function renderOperation(operation) {
      const reported = typeof operation?.job === "string" ? operation : null,
        key = reported ? reported.job : "",
        next =
          reported && (key === operationSeen || (operationBar && !operationBar.hidden))
            ? reported
            : null;
      operationSeen = key;
      if (!operationBar) return;
      if (!next) {
        operationBar.hidden = true;
        operationBar.replaceChildren();
        delete operationBar.dataset.shown;
        return;
      }
      // The server names the work as part of a sentence ("the scrub of …").
      const name = String(next.label).replace(/^the /, "");
      const text =
        name.charAt(0).toUpperCase() +
        name.slice(1) +
        (Number.isInteger(next.minutes)
          ? " · " + (next.minutes < 1 ? "under 1 min" : durationWords(next.minutes * 60, true))
          : "");
      // Drawn again only when the words change: the button keeps the focus.
      const shown = next.job + " " + text + " " + next.blocks;
      operationBar.hidden = false;
      if (operationBar.dataset.shown === shown) return;
      operationBar.dataset.shown = shown;
      operationBar.replaceChildren(
        el("span", "", "btrd-operation-pulse"),
        el("strong", "Running now:"),
        el("span", text, "btrd-operation-text"),
        ...(next.blocks
          ? [el("span", "Other changes wait until it finishes.", "btrd-muted")]
          : []),
        button("Open in Jobs", () => {
          jobsExpanded.add(next.job);
          navTarget("Jobs");
        }, { class: "btrd-secondary", hidden: view === "Jobs" }),
      );
    }
    async function loadJobsSummary() {
      const ticket = ++jobsAsked;
      const result = await fetchJobs({ offset: 0, limit: 1 }).catch(() => null);
      if (ticket < jobsShown) return;
      jobsShown = ticket;
      if (result && typeof result === "object") {
        // Queued and running only, as the Jobs banner counts; recovery is not running work.
        const active =
          typeof result.running === "number"
            ? result.running
            : Array.isArray(result.active)
              ? result.active.length
              : 0;
        jobsSummary = { active, error: false, known: true };
        setServices(result.services);
        if (Array.isArray(result.active)) setBalanceJobs(result.active);
        if (Array.isArray(result.active)) setMaintRuns(result.active);
        renderOperation(result.operation);
        const scrubStarted = Array.isArray(result.active) && setScrubJobs(result.active);
        const ended = active < watchedJobs;
        jobsCounted(active);
        // The stored disk result now says that it runs, so Scrub cancel becomes available.
        if (scrubStarted && !ended) {
          applied = "";
          load({ quiet: true });
        }
      } else {
        jobsSummary = {
          active: jobsSummary.active,
          error: true,
          known: true,
        };
        watchJobs();
      }
    }
    async function loadDefinitions() {
      if (definitionsCache) return definitionsCache;
      definitionsCache = api("definitions", {})
        .then((rows) => (Array.isArray(rows) ? rows : []))
        .catch((error) => {
          definitionsCache = null;
          throw error;
        });
      return definitionsCache;
    }
    function normalizedQuota(raw) {
      if (
        raw &&
        raw.known === true &&
        raw.state &&
        typeof raw.state === "object"
      ) {
        return {
          known: true,
          state: {
            enabled: raw.state.enabled === true,
            consistent: raw.state.consistent === true,
            rescan_running: raw.state.rescan_running === true,
            mode: raw.state.mode === "squota" ? "squota" : "qgroup",
            rescan_progress: raw.state.rescan_progress || null,
          },
          alerts: Array.isArray(raw.alerts) ? raw.alerts : [],
          groups_included: raw.groups_included === true,
          groups: Array.isArray(raw.groups) ? raw.groups : [],
          reason: null,
        };
      }
      return {
        known: false,
        state: null,
        groups_included: false,
        groups: [],
        reason: (raw && raw.reason) || "QUOTA_STATE_UNKNOWN",
        error: true,
      };
    }
    function loadQuota(fs, live = false) {
      if (!fs || isUnread(fs))
        return Promise.resolve({
          known: false,
          reason: "QUOTA_STATE_UNKNOWN",
          error: true,
        });
      if (!live && quotaCache.has(fs.fsid)) return quotaCache.get(fs.fsid);
      const capability =
        inventory && inventory.capabilities && inventory.capabilities.quota;
      const promise = (async () => {
        if (!capability || capability.available !== true)
          return {
            known: false,
            reason:
              capability && capability.reason
                ? capability.reason
                : "Native quota capability is unavailable",
            capabilityUnavailable: true,
            error: true,
          };
        try {
          return normalizedQuota(
            await api("quota_state", {
              ref: fs.root_ref,
              ...(live ? { live: true } : {}),
            }),
          );
        } catch (error) {
          return {
            known: false,
            reason: (error && error.message) || "QUOTA_STATE_UNKNOWN",
            error: true,
          };
        }
      })();
      promise.then((value) => {
        promise.value = value;
      });
      quotaCache.set(fs.fsid, promise);
      return promise;
    }
    function quotaStatusText(q) {
      if (!q || !q.known)
        return (
          "Quota: Unknown" +
          (q && q.reason && q.reason !== "QUOTA_STATE_UNKNOWN"
            ? " · " + q.reason
            : "")
        );
      if (!q.state.enabled) return "Quota: Disabled";
      if (q.state.rescan_running)
        return "Quota: Enabled · rescan running — usage unknown";
      if (!q.state.consistent)
        return "Quota: Enabled · inconsistent — usage unknown";
      return q.state.mode === "squota"
        ? "Quota: Enabled · simple quotas (squota)"
        : "Quota: Enabled · consistent";
    }
    function quotaExplain(q) {
      if (q && q.pending) return "Loading quota state…";
      if (!q || !q.known)
        return "Quota state is unknown; referenced and exclusive sizes are unavailable.";
      if (!q.state.enabled)
        return "Quota accounting is disabled for this filesystem; referenced and exclusive sizes are unavailable.";
      if (q.state.rescan_running)
        return "Quota rescan is running; referenced and exclusive sizes are unavailable until it finishes.";
      if (!q.state.consistent)
        return "Quota accounting is inconsistent; referenced and exclusive sizes are unavailable until a rescan completes.";
      return "";
    }
    function quotaGroupsMap(q) {
      const map = new Map();
      if (
        q &&
        q.known &&
        q.state.enabled &&
        q.state.consistent &&
        !q.state.rescan_running &&
        q.groups_included
      )
        for (const group of q.groups) map.set(group.id, group);
      return map;
    }
    let snapshotQuota = "";
    let snapshotQuotaLoaded = false;
    // ---------- collapse ----------
    function paintFold() {
      const control = root.querySelector("[data-collapse-toggle]");
      if (!control) return;
      if (folded) root.dataset.collapsed = "true";
      else delete root.dataset.collapsed;
      root.querySelector(".btrd-sidebar").hidden = folded;
      root.querySelector(".btrd-main-body").hidden = folded;
      const label = (folded ? "Expand" : "Collapse") + " BTRFS Director";
      control.setAttribute("aria-expanded", String(!folded));
      control.setAttribute("aria-label", label);
      control.title = label;
      control.replaceChildren(
        svgIcon(folded ? "chevron-right" : "chevron-down"),
        el("span", folded ? "Expand" : "Collapse"),
      );
      const count = inventory?.filesystems?.length || 0;
      root.querySelector(".btrd-collapsed-summary").textContent = inventory
        ? count + " " + plural(count, "filesystem") + " · collapsed"
        : "Collapsed — expand to load BTRFS inventory";
    }
    // Jobs the user started keep running on the server: only this page stops asking.
    function setFolded(next) {
      folded = next;
      try {
        prefs.setItem("btrd.mainCollapsed", String(next));
      } catch {}
      if (next) {
        pauses++;
        // The Jobs list is polled, so always drawn again: it has nothing typed to lose.
        if (waiting || view === "Jobs") redraw = true;
        waiting = 0;
        for (const timer of [jobsTimer, refreshTimer, ageTimer, checkTimer, jobsWatch, balanceWatch])
          win.clearTimeout(timer);
        jobsTimer = refreshTimer = ageTimer = jobsWatch = balanceWatch = null;
        for (const layer of [...root.children].filter((n) =>
          n.classList?.contains("btrd-layer"),
        )) {
          layer._btrdRestoreFocus = false;
          closeLayer(layer);
        }
        if (root.dataset.overlay === "true") setOverlay(false);
        checks = 0;
        manualCheck = false;
        // What was on its way never answers a folded page.
        readsStored = false;
        checkRun = null;
        paintBusy();
        paintFold();
        sizeFrame();
        return;
      }
      // Whatever was being read is asked again.
      const draw = redraw;
      redraw = false;
      if (draw) {
        healthState = { loaded: false, data: null, error: null };
        quotaCache = new Map();
        devicesDiagCache = new Map();
        nocowProbeCache = new Map();
        for (const [key, entry] of folderCache)
          if (entry.pending) folderCache.set(key, { names: entry.names, stale: true });
        definitionsCache = null;
      }
      jobsInFlight.clear();
      paintFold();
      sizeFrame();
      if (inventory) {
        if (draw) render();
        loadJobsSummary().then(() => {
          if (!stopped) paintJobsSummary();
        });
      }
      const again = manualAsked;
      load({ quiet: true }).then(() => {
        if (again && again === manualAsked) check(again.mountpoints);
      });
      showLate();
      followedFolderJobs.forEach(followFolderJob);
      paintAge();
      paintCheck();
      watchBalance();
    }
    // ---------- shell / render ----------
    function navTarget(key) {
      view = key;
      page = 1;
      selectedFolder = null;
      devicesPendingFocus = null;
      if (key !== "Subvolumes") snapshotHighlight = null;
      if (key === "Subvolumes") tab = "overview";
      if (key === "Snapshots") tab = "snapshots";
      render();
    }
    function selectObject(object, nextTab) {
      snapshotHighlight = null;
      selected = object;
      keep(
        "btrd.selection",
        JSON.stringify({ uuid: object.ref.uuid, fsid: object.ref.fsid }),
      );
      selectedFolder = null;
      if (nextTab) tab = nextTab;
      if (isFilesystem(selected) && tab === "properties") tab = "overview";
      snapPage = 1;
      snapQuery = "";
      snapSelection.clear();
      snapSelectionOwner = "";
      render();
    }
    function chooseTab(key) {
      if (!selected) return;
      tab = key;
      render();
    }
    async function render() {
      if (stopped) return;
      ++renderEpoch;
      drawnSafety = safetyShape();
      const generation = renderEpoch;
      const onToggle = doc.activeElement?.hasAttribute("data-collapse-toggle");
      overviewPaint = null;
      win.clearTimeout(jobsTimer);
      win.clearTimeout(balanceWatch);
      balanceWatch = null;
      balanceCards.clear();
      maintPainters = [];
      noteOperationsFocus();
      const layers = [...root.children].filter(
        (n) => n.classList && n.classList.contains("btrd-layer"),
      );
      for (const child of [...root.childNodes])
        if (!layers.includes(child)) child.remove();
      root.dataset.screen = view.toLowerCase();
      statusEl = el("p", undefined, {
        class: "btrd-global-status",
        role: "status",
      });
      paintStatus(statusEl);
      const shell = el("div", undefined, { class: "btrd-shell" });
      const sidebar = el("aside", undefined, { class: "btrd-sidebar" });
      const brand = el("div", undefined, { class: "btrd-brand" });
      const brandText = el("div");
      brandText.append(
        el("strong", "BTRFS Director"),
        el("small", "for Unraid"),
      );
      brand.append(svgIcon("director"), brandText);
      sidebar.append(brand);
      const nav = el("nav", undefined, {
        class: "btrd-global-nav",
        "aria-label": "Plugin sections",
      });
      for (const [key, label, iconName] of NAV) {
        // "Filesystem & scrub" has no menu item of its own.
        const current = view === key || (view === "Maintenance" && key === "Devices");
        const item = button("", () => navTarget(key), {
          "data-section": key,
          "aria-current": current ? "page" : null,
          "aria-pressed": String(current),
        });
        item.append(
          svgIcon(iconName),
          el(
            "span",
            key === "Jobs" && jobsSummary.active > 0
              ? "Jobs · " + jobsSummary.active
              : label,
            "btrd-nav-label",
          ),
        );
        nav.append(item);
      }
      sidebar.append(
        nav,
        el("p", "BTRFS Director · local management", {
          class: "btrd-sidebar-note",
        }),
      );
      const main = el("div", undefined, { class: "btrd-main" });
      const header = el("header", undefined, { class: "btrd-header" });
      const breadcrumb = el("div", undefined, { class: "btrd-breadcrumb" });
      breadcrumb.append(
        el("span", "Storage"),
        el("span", "›"),
        el("strong", SCREEN_TITLES[view] || view),
      );
      const controls = el("div", undefined, { class: "btrd-controls" });
      overlayButton = button(
        "",
        () => setOverlay(root.dataset.overlay !== "true"),
        {
          "data-overlay-toggle": "",
          class: "btrd-overlay-button",
          "aria-pressed": "false",
        },
      );
      setOverlay(root.dataset.overlay === "true");
      const themePicker = themeControl();
      const refreshButton = refreshControl();
      // The order of ZFS Director: last check, Refresh, Large window, theme, Collapse.
      controls.append(refreshButton, overlayButton, themePicker);
      if (collapsible) {
        const strip = el("div", undefined, { class: "btrd-collapsed-brand" });
        strip.append(
          svgIcon("director"),
          el("strong", "BTRFS Director"),
          el("span", "", "btrd-collapsed-summary"),
        );
        controls.append(
          button("", () => setFolded(!folded), {
            "data-collapse-toggle": "",
            class: "btrd-collapse-button",
          }),
        );
        header.append(strip);
      }
      if (!checkNode) {
        checkNode = el("span", undefined, { class: "btrd-check-status" });
        checkNode.append(el("span"), el("span", "", { "aria-hidden": "true" }));
        checkHint = el("p", "", { class: "btrd-check-hint", "aria-live": "polite" });
      }
      refreshButton.before(checkNode);
      header.append(
        breadcrumb,
        controls,
        checkHint,
        el("span", undefined, { class: "btrd-check-line", "aria-hidden": "true" }),
      );
      main.append(header);
      const body = el("div", undefined, { class: "btrd-main-body" });
      body.append(statusEl);
      operationBar ??= el("div", undefined, {
        class: "btrd-operation-bar",
        role: "status",
        hidden: true,
      });
      body.append(operationBar);
      const openJobs = operationBar.querySelector("button");
      if (openJobs) openJobs.hidden = view === "Jobs";
      if (keptError && keptError.view !== view) keptError = null;
      if (keptError) body.append(keptError.box);
      if (nothingChecked() && !["Jobs", "Settings"].includes(view))
        body.append(uncheckedNotice(firstCheck() ? CHECKING_ALL : NOT_CHECKED_ALL));
      const content = el("div", undefined, { class: "btrd-content" });
      main.append(body);
      shell.append(sidebar, main);
      if (layers.length) root.insertBefore(shell, layers[0]);
      else root.append(shell);
      keepSleepingDiskNotes();
      applyTheme();
      paintFold();
      sizeFrame();
      if (onToggle)
        root
          .querySelector("[data-collapse-toggle]")
          ?.focus({ preventScroll: true });
      if (folded) {
        redraw = true;
        return;
      }
      paintBusy();
      watchJobs();
      if (view === "Subvolumes" && inventory) {
        await renderWorkspace(body, content);
        return;
      }
      body.append(content);
      const surface = el("section", undefined, { class: "btrd-section" });
      content.append(surface);
      if (!inventory) {
        pageHeading(surface, SCREEN_TITLES[view] || view, "");
        surface.append(
          inventoryFailed
            ? el(
                "p",
                "Inventory could not be read. Refresh to try again.",
                "btrd-error",
              )
            : loading("Reading filesystems and subvolumes…"),
        );
        return;
      }
      try {
        if (view === "Overview") await renderOverview(surface);
        else if (view === "Policies" || view === "Replication")
          await renderProtection(
            surface,
            view === "Policies" ? "policy" : "replication",
          );
        else if (view === "Jobs") await renderJobs(surface);
        else if (view === "Maintenance") await renderMaintenance(surface);
        else if (view === "Settings") await renderSettings(surface);
        else if (view === "Devices") await renderDevicesHealth(surface);
      } catch (error) {
        if (generation === renderEpoch && !stopped)
          surface.append(
            el("p", describeCode((error && error.message) || String(error)), {
              class: "btrd-error",
            }),
          );
      }
    }
    function loading(text) {
      return el("p", text, {
        class: "btrd-muted btrd-loading",
        "aria-live": "polite",
      });
    }
    function loaderNode(text) {
      const node = el("div", undefined, { class: "btrd-loader" });
      node.append(
        el("span", undefined, { class: "btrd-spinner", "aria-hidden": "true" }),
        el("span", text),
      );
      return node;
    }
    let tooltipSeq = 0;
    function tooltipWrap(node, text) {
      const wrap = el("span", undefined, {
        class: "btrd-tip-wrap",
        tabindex: "0",
        "data-tip": text,
        "aria-label": (node.textContent || "").trim() || text,
      });
      const id = "btrd-tip-" + ++tooltipSeq;
      const tip = el("span", text, {
        class: "btrd-sr-only",
        role: "tooltip",
        id,
      });
      wrap.setAttribute("aria-describedby", id);
      wrap.append(node, tip);
      return wrap;
    }
    function compressionText(value) {
      if (value === undefined || value === null) return "—";
      const text = String(value);
      return text === "" || text === "no" ? "none" : text;
    }
    function compressionCell(object) {
      let text;
      if (object && typeof object.compression === "string")
        text = compressionText(object.compression);
      else if (!object || object.ro === true) text = "—";
      else if (object.compression === null) text = "Unavailable";
      else text = "Refresh to read";
      const node = el("span", text, { class: "btrd-compression" });
      if (text === "Refresh to read")
        node.title = "Compression is read during the filesystem check; press Refresh.";
      return node;
    }
    // Redraws keep the keyboard where it was: the control is found again by name.
    function keepFocus(draw) {
      const node = doc.activeElement;
      // Controls inside a job card carry no identity of their own: the card does.
      const card =
        node && root.contains(node) && !node.hasAttribute("data-job-id")
          ? node.closest("[data-job-id]")
          : null;
      const inCard = card && {
        id: card.getAttribute("data-job-id"),
        tag: node.tagName,
        text: node.textContent,
        index: [...card.querySelectorAll(node.tagName)].indexOf(node),
      };
      const key =
        !card && node && root.contains(node)
          ? [
              "data-ref-uuid",
              "data-ref-fsid",
              "data-folder",
              "data-fs-chip",
              "data-devices-fs-index",
              "data-devices-tab",
              "data-devices-nocow-trigger",
              "data-tab",
              "data-tree-toggle",
              "data-definition-id",
              "data-job-id",
              "data-operations",
              "data-service-start",
              "aria-label",
            ]
              .map((name) => [name, node.getAttribute(name)])
              .find(([, value]) => value)
          : null;
      const caret =
        node && node.type === "search" ? node.selectionStart : null;
      draw();
      if (inCard) {
        const same = [...root.querySelectorAll("[data-job-id]")].find(
          (item) => item.getAttribute("data-job-id") === inCard.id,
        );
        const found = same ? [...same.querySelectorAll(inCard.tag)] : [];
        (
          found.find((item) => item.textContent === inCard.text) ||
          found[inCard.index]
        )?.focus({ preventScroll: true });
        return;
      }
      if (!key) return;
      const next = [...root.querySelectorAll("[" + key[0] + "]")].find(
        (item) => item.getAttribute(key[0]) === key[1],
      );
      if (!next) return;
      next.focus({ preventScroll: true });
      if (caret !== null)
        try {
          next.setSelectionRange(caret, caret);
        } catch {}
    }
    function themeControl() {
      themeSelect = el("select", undefined, {
        "aria-label": "Workspace theme",
      });
      for (const value of THEMES)
        themeSelect.append(el("option", THEME_LABELS[value], { value }));
      themeSelect.addEventListener("change", () => {
        themePref = themeSelect.value;
        try {
          prefs.setItem("btrd.theme", themePref);
        } catch {}
        applyTheme();
      });
      return themeSelect;
    }
    function refreshControl() {
      const label = el("span", "Refresh", { class: "btrd-refresh-label" });
      label.hidden = true;
      return button([svgIcon("refresh", "btrd-refresh-icon"), label], () => check(), {
        "aria-label": "Refresh",
        title: "Refresh",
        class: "btrd-refresh-button",
      });
    }
    // A failed check stays said until a check succeeds. Nothing checked is not an error.
    function paintStatus(node) {
      const incomplete =
        inventory && !inventory.complete && !nothingChecked();
      const old =
        incomplete && !allViewOnly()
          ? (inventory.filesystems || [])
              .filter((fs) => !isUnread(fs) && oldList(fs))
              .map((fs) => fs.mountpoint)
          : [];
      node.textContent =
        checkError ||
        (!inventory
          ? "Loading BTRFS Director…"
          : inventory.complete
            ? "Filesystems read again"
            : allViewOnly()
              ? VIEW_ONLY
              : old.length
                ? "Showing the last check of " + old.join(", ") + ". Refresh " +
                  (old.length === 1 ? "this filesystem" : "these filesystems") +
                  " before making changes."
                : (inventory.issues || []).map(issueText)[0] || VIEW_ONLY);
      if (checkError || incomplete) node.dataset.error = "true";
      else delete node.dataset.error;
      node.hidden = Boolean(inventory) && !checkError && !incomplete;
    }
    function uncheckedNotice(text, mountpoints) {
      const notice = el("div", undefined, {
        class: "btrd-notice btrd-unchecked",
      });
      if (firstCheck()) {
        notice.append(el("span", text));
        return notice;
      }
      const now = button("Check now", () => check(mountpoints), {
        class: "btrd-primary",
        "data-check-now": "",
      });
      now.disabled = manualCheck;
      notice.append(el("span", text), now);
      return notice;
    }
    function paintBusy() {
      const control = root.querySelector(".btrd-refresh-button");
      if (control) {
        if (checks) control.setAttribute("aria-busy", "true");
        else control.removeAttribute("aria-busy");
        control.disabled = manualCheck;
        control.querySelector(".btrd-refresh-label").textContent = checkRun
          ? "Checking…"
          : "Refresh";
      }
      for (const now of root.querySelectorAll("[data-check-now]"))
        now.disabled = manualCheck;
      paintCheck();
    }
    // Only a check the user asked for is told in the header: a disk may need a minute to spin up.
    function paintCheck() {
      win.clearTimeout(checkTimer);
      checkTimer = null;
      const header = root.querySelector(".btrd-header");
      if (!header || !checkNode || stopped) return;
      header.toggleAttribute("data-checking", Boolean(checkRun));
      const now = win.Date.now();
      if (checkEnd?.ok && now >= checkEnd.until) checkEnd = null;
      const state = checkRun ? "run" : checkEnd ? (checkEnd.ok ? "ok" : "error") : "idle";
      const seconds = checkRun
        ? Math.max(0, Math.floor((now - checkRun.since) / 1000))
        : 0;
      const at = inventory?.checked_at;
      const text = checkRun
        ? checkRun.text
        : checkEnd
          ? checkEnd.text
          : typeof at === "number"
            ? "Last checked " +
              agoWords(Math.max(0, serverNow() - at)) +
              " · " +
              shortTime(at)
            : "";
      checkNode.dataset.state = state;
      const [words, clock] = checkNode.children;
      // Screen readers hear the start and the end, not every second.
      words.setAttribute("aria-live", state === "idle" ? "off" : "polite");
      if (words.textContent !== text) words.textContent = text;
      clock.textContent = checkRun
        ? " · " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
        : "";
      const hint =
        checkRun?.slow && seconds >= 5
          ? "A sleeping hard disk needs up to a minute to spin up. You can keep using the page."
          : "";
      if (checkHint.textContent !== hint) checkHint.textContent = hint;
      checkHint.hidden = !hint;
      if (hidden()) return;
      if (checkRun) checkTimer = win.setTimeout(paintCheck, 1000 - ((now - checkRun.since) % 1000));
      else if (checkEnd?.ok) checkTimer = win.setTimeout(paintCheck, checkEnd.until - now);
      else if (text) checkTimer = win.setTimeout(paintCheck, 30000);
    }
    function checkScope(mountpoints, data) {
      return ((data && data.filesystems) || []).filter(
        (fs) => !mountpoints || mountpoints.includes(fs.mountpoint),
      );
    }
    function checkStarted(mountpoints) {
      const scope = checkScope(mountpoints, inventory);
      checkEnd = null;
      checkRun = {
        since: win.Date.now(),
        slow: scope.some((fs) => fs.media !== "ssd"),
        text:
          "Checking " +
          (scope.length === 1
            ? scope[0].mountpoint
            : scope.length
              ? scope.length + " filesystems"
              : "filesystems"),
      };
    }
    function checkEnded(mountpoints, data, failure) {
      checkRun = null;
      const scope = checkScope(mountpoints, data);
      const failed = scope.filter((fs) => isUnread(fs) || fs.complete === false);
      const missed = failed.length;
      const at = inventory?.checked_at;
      checkEnd = failure
        ? {
            ok: false,
            missed: checkScope(mountpoints, inventory).map((fs) => fs.mountpoint),
            text:
              "✕ Check failed" +
              (typeof at === "number" ? " · showing results from " + shortTime(at) : ""),
          }
        : missed
          ? {
              ok: false,
              missed: failed.map((fs) => fs.mountpoint),
              text:
                "✕ " + missed + " of " + scope.length + " " +
                plural(scope.length, "filesystem") + " could not be checked",
            }
          : { ok: true, text: "✓ Checked just now", until: win.Date.now() + 5000 };
    }
    function agoWords(seconds) {
      if (seconds < 60) return "just now";
      if (seconds < 3600) return Math.floor(seconds / 60) + " min ago";
      if (seconds < 86400) return Math.floor(seconds / 3600) + " h ago";
      return Math.floor(seconds / 86400) + " d ago";
    }
    // The age is repainted by itself; it asks the server nothing.
    function paintAge() {
      win.clearTimeout(ageTimer);
      ageTimer = null;
      const node = root.querySelector(".btrd-refresh-status");
      if (!node || stopped || hidden()) return;
      const at = Number(node.dataset.checkedAt);
      const seconds = Math.max(0, serverNow() - at);
      node.textContent =
        "Last checked " + agoWords(seconds) + " · " + shortTime(at);
      node.title = dateTime(at);
      ageTimer = win.setTimeout(paintAge, 30000);
    }
    function decodePathToken(token) {
      try {
        const text = String(token || "");
        let base = text.replace(/-/g, "+").replace(/_/g, "/");
        while (base.length % 4) base += "=";
        const binary = win.atob(base);
        const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
        if (typeof win.TextDecoder === "function")
          return new win.TextDecoder().decode(bytes);
        return binary;
      } catch {
        return String(token || "");
      }
    }
    function pageHeading(host, title, subtitle, actions) {
      const head = el("header", undefined, { class: "btrd-pagehead" });
      const text = el("div");
      text.append(el("h2", title), el("p", subtitle || "", "btrd-muted"));
      head.append(text);
      if (actions) head.append(actions);
      host.append(head);
      return head;
    }
    function metricCard(label, value, wide, small) {
      const metric = el("section", undefined, {
        class: "btrd-dashboard-metric" + (wide ? " btrd-metric-wide" : ""),
      });
      metric.append(el("span", label), el("strong", value));
      if (small) metric.append(el("small", small, "btrd-muted"));
      return metric;
    }
    function overviewCard(title, iconName, aside) {
      const card = el("section", undefined, { class: "btrd-overview-card" });
      const header = el("header");
      const h3 = el("h3");
      h3.append(svgIcon(iconName), el("span", title));
      header.append(h3);
      if (aside) header.append(el("small", aside));
      card.append(header);
      return card;
    }
    function kv(list, rows, technical = true) {
      for (const [label, value, isTechnical] of rows) {
        list.append(el("dt", label));
        const dd = el(
          "dd",
          undefined,
          (isTechnical ?? technical) ? { class: "btrd-value-technical" } : {},
        );
        if (value instanceof Node) dd.append(value);
        else
          dd.textContent =
            value === null || value === undefined || value === ""
              ? "—"
              : String(value);
        list.append(dd);
      }
      return list;
    }
    function flattenRows(value, depth = 0, out = []) {
      if (depth > 2 || value === null || value === undefined) return out;
      if (typeof value !== "object") return out;
      for (const [key, item] of Object.entries(value)) {
        if (
          ["schema", "token", "scope", "request", "revision", "id"].includes(
            key,
          ) &&
          depth === 0 &&
          key !== "id"
        )
          continue;
        if (item === null || typeof item !== "object") out.push([key, item]);
        else if (Array.isArray(item)) {
          if (
            item.every((entry) => entry === null || typeof entry !== "object")
          )
            out.push([key, item.join(", ")]);
          else
            out.push([
              key,
              item.length + " " + plural(item.length, "entry", "entries"),
            ]);
        } else if (depth < 1) flattenRows(item, depth + 1, out);
      }
      return out;
    }
    /** Human path of a stored ref; path tokens never reach the screen. */
    function scopePath(ref) {
      if (!ref || typeof ref !== "object") return "—";
      const rel = decodePathToken(ref.path_token);
      const fs = ((inventory && inventory.filesystems) || []).find(
        (row) => row.fsid === ref.fsid,
      );
      const mount =
        fs && typeof fs.mountpoint === "string" ? fs.mountpoint : "";
      if (mount && rel) return mount.replace(/\/+$/, "") + "/" + rel;
      if (mount) return mount;
      return rel || "—";
    }
    // "0/<id>" is the qgroup of one subvolume; an unknown number stays a number.
    function qgroupPath(fsid, id) {
      const number = /^0\/(\d+)$/.exec(String(id))?.[1];
      const fs = number && inventory?.filesystems?.find((row) => row.fsid === fsid);
      if (!fs) return "";
      if (number === String(fs.root_ref?.subvol_id ?? "5")) return fs.mountpoint;
      const object = (fs.subvolumes || []).find((row) => String(row.ref?.subvol_id) === number);
      return object ? scopePath(object.ref) : "";
    }
    function qgroupLabel(fsid, id) {
      const path = qgroupPath(fsid, id);
      return path ? id + " · " + path : String(id);
    }
    function scopeObjectPaths(scope) {
      const paths = [];
      for (const obj of Array.isArray(scope && scope.objects)
        ? scope.objects
        : []) {
        const path = scopePath(obj);
        if (!paths.includes(path)) paths.push(path);
      }
      return paths;
    }
    function exclusionSummary(scope) {
      const paths = [];
      let missing = 0;
      for (const uuid of Array.isArray(scope && scope.exclusions)
        ? scope.exclusions
        : []) {
        const found = objectByIdentity(uuid);
        if (!found) {
          missing++;
          continue;
        }
        const path = scopePath(found.ref);
        if (!paths.includes(path)) paths.push(path);
      }
      if (missing)
        paths.push(
          missing +
            " excluded " +
            plural(missing, "subvolume") +
            " (not found in current inventory)",
        );
      return paths;
    }
    const DEVICE_TITLES = {
      "device-add": "Add device",
      "device-remove": "Remove device",
      "device-replace": "Replace device",
      "device-resize": "Resize device",
      "replace-cancel": "Cancel replace",
    };
    // What the kernel is doing and can be asked to stop; btrfs calls all three through one job type.
    const CANCEL_TITLES = { replace: "Cancel replace", remove: "Cancel removal", resize: "Cancel shrink" };
    const DEVICE_WAITS =
      "This can take days. Until it ends, snapshots, replication, balance and scrub on this filesystem wait. Stopping the array cancels it.";
    // Equal disks are told apart by model, serial and the stable name.
    const stableName = (row) => (row.by_id ? row.by_id.split("/").pop() : null);
    const serialName = (row) => (row.serial ? "S/N " + row.serial : null);
    const deviceName = (row) =>
      [row.path, row.model, serialName(row), bytes(row.bytes), stableName(row)].filter(Boolean).join(" · ");
    const memberName = (dev) =>
      [
        "devid " + dev.devid,
        deviceMissing(dev) ? "missing" : dev.path,
        dev.model,
        serialName(dev),
        bytes(dev.total_bytes),
        stableName(dev),
      ]
        .filter(Boolean)
        .join(" · ");
    function deviceRows(action, plan) {
      const rows = [
        ["Filesystem", plan.mountpoint || "—", true],
        ["Action", plan.operation ? CANCEL_TITLES[plan.operation] : DEVICE_TITLES[action], false],
      ];
      const old = plan.current;
      if (old) rows.push(["Device", memberName({ ...old, devid: plan.devid }), true]);
      if (old?.uuid) rows.push(["Device UUID", old.uuid, true]);
      if (plan.device) rows.push(["New device", deviceName(plan.device), true]);
      if (plan.checked) rows.push(["Checked", plan.checked, false]);
      if (plan.warnings) rows.push(["Warning", plan.warnings.join("\n"), false]);
      if (plan.size)
        rows.push([
          "New size",
          plan.size === "max" ? "Whole device (" + bytes(plan.device_bytes) + ")" : bytes(plan.size),
          false,
        ]);
      return rows;
    }
    function reviewRowsFor(action, payload, summary, reviewedScope) {
      if (DEVICE_TITLES[action])
        return deviceRows(action, payload?.device_plan || summary || {});
      const scope =
        reviewedScope && Array.isArray(reviewedScope.objects)
          ? reviewedScope
          : summary;
      const paths = scopeObjectPaths(scope);
      if (action === "snapshot") {
        const rows = [
          ["Name", payload.name || "—"],
          [
            paths.length > 1 ? "Subvolumes" : "Subvolume",
            paths.length ? paths.join("\n") : "—",
          ],
        ];
        const excluded = exclusionSummary(scope);
        if (excluded.length) rows.push(["Excluded", excluded.join("\n")]);
        return rows;
      }
      if (action === "create")
        return [
          ["Parent", paths[0] || "—"],
          ["Name", payload.name || "—"],
        ];
      if (action === "clone")
        return [
          ["Source", paths[0] || "—"],
          ["Name", payload.name || "—"],
        ];
      if (action === "rename")
        return [
          ["Subvolume", paths[0] || "—"],
          ["New name", payload.name || "—"],
        ];
      if (action === "convert")
        return [
          ["Subvolume", paths[0] || "—"],
          ["Directory", payload.relative_path || "—"],
        ];
      if (action === "properties") {
        const value =
          payload.value === true
            ? "true"
            : payload.value === false
              ? "false"
              : payload.value === undefined || payload.value === null
                ? "—"
                : String(payload.value);
        return [
          ["Subvolume", paths[0] || "—"],
          ["Property", payload.property || "—"],
          ["Value", value],
        ];
      }
      if (action === "defrag") {
        const measured = summary?.measured;
        const atLeast = measured?.truncated ? "more than " : "";
        return [
          ["Subvolume", summary.path || paths[0] || "—"],
          ["Compression", summary.compression || "Defragment only"],
          [
            "Data in files checked",
            measured ? atLeast + bytes(measured.data_bytes) : "Unknown",
          ],
          [
            "Of it shared now (will take new space)",
            measured ? atLeast + bytes(measured.shared_bytes) : "Unknown",
          ],
          ...(measured?.truncated
            ? [
                [
                  "Estimate covers",
                  "Only a part of the files (" + measured.files + " checked)",
                ],
              ]
            : []),
          ["Skipped files", "The amounts include files the run will skip"],
          ["Free now", bytes(summary.free_bytes)],
          ["Stops before free space falls below", bytes(summary.reserve_bytes)],
          ["Snapshots of this subvolume", summary.snapshots],
          ["Nested subvolumes (not rewritten)", summary.nested],
        ];
      }
      if (action === "protect" || action === "unprotect")
        return [["Subvolume", paths[0] || "—"]];
      if (
        action === "scrub-start" ||
        action === "scrub-resume" ||
        action === "scrub-cancel"
      )
        return [["Filesystem", paths[0] || "—"]];
      if (
        action === "balance-start" ||
        action === "balance-pause" ||
        action === "balance-resume" ||
        action === "balance-cancel"
      ) {
        const fsLabel =
          (summary && typeof summary.mountpoint === "string" && summary.mountpoint) ||
          paths[0] ||
          "—";
        const b = payload.balance || (summary && summary.filters) || null;
        const filterSummary = (summary && summary.filter_summary) || null;
        const actionLabel =
          action === "balance-start"
            ? b && b.full_balance
              ? "Full balance start"
              : "Filtered balance start"
            : {
                "balance-pause": "Balance pause",
                "balance-resume": "Balance resume",
                "balance-cancel": "Balance cancel",
              }[action];
        const rows = [
          ["Filesystem", fsLabel],
          ["Action", actionLabel],
        ];
        if (filterSummary) {
          rows.push(["Data filter", filterSummary.data || "Not modified"]);
          rows.push(["Metadata filter", filterSummary.metadata || "Not modified"]);
        } else if (b && typeof b === "object") {
          if (b.full_balance) {
            rows.push(["Data filter", "Full balance (unfiltered)"]);
            rows.push(["Metadata filter", "Full balance (unfiltered)"]);
          } else {
            const d = [];
            const m = [];
            if (b.dusage !== null && b.dusage !== undefined) d.push("usage=" + b.dusage);
            if (b.musage !== null && b.musage !== undefined) m.push("usage=" + b.musage);
            if (b.limit !== null && b.limit !== undefined) {
              if (b.dusage !== null && b.dusage !== undefined || b.musage === null || b.musage === undefined) d.push("limit=" + b.limit);
              if (b.musage !== null && b.musage !== undefined) m.push("limit=" + b.limit);
            }
            rows.push(["Data filter", d.length ? d.join(",") : "Not modified"]);
            rows.push(["Metadata filter", m.length ? m.join(",") : "Not modified"]);
          }
        }
        rows.push([
          "Ownership",
          "Tracked by Director (allows Pause / Resume / Cancel)",
        ]);
        return rows;
      }
      if (action === "acl")
        return [
          ["Subvolume", paths[0] || "—"],
          [
            "ACL entries",
            typeof payload.acl === "string" ? payload.acl : "—",
          ],
          ["Recursive", payload.acl_recursive ? "Yes" : "No"],
        ];
      if (action === "archive") {
        const excluded = (
          Array.isArray(summary && summary.exclusions)
            ? summary.exclusions
            : []
        )
          .map((item) =>
            item && typeof item === "object" &&
            typeof item.path_token === "string"
              ? decodePathToken(item.path_token)
              : typeof item === "string"
                ? item
                : null,
          )
          .filter(Boolean);
        return [
          ["Files", String((summary && summary.files) || 0)],
          ["Directories", String((summary && summary.directories) || 0)],
          ["Estimated size", bytes(summary && summary.estimated_bytes)],
          ["Excluded", excluded.length ? excluded.join("\n") : "—"],
          ["Size limit", bytes(summary && summary.max_bytes)],
        ];
      }
      return flattenRows(summary).filter(([key]) => key !== "token");
    }
    function describeFinding(code) {
      const text = code ? describeCode(code) : "—";
      return /did not finish\. Reload the page/i.test(text)
        ? "Needs attention"
        : text;
    }
    function renderRecoverySummary(container, summary) {
      const discovery = summary.discovery || {};
      const objects = Array.isArray(discovery.objects)
        ? discovery.objects
        : [];
      const receives = Array.isArray(discovery.receives)
        ? discovery.receives
        : [];
      const issues = Array.isArray(discovery.issues) ? discovery.issues : [];
      const rows = [
        [
          "Objects",
          objects.length
            ? objects
                .map((item) => {
                  if (!item) return "—";
                  const path = scopePath(item.current_ref || item.ref);
                  if ((item.status || "present") === "present") return path;
                  return path + " — " + (item.code ? describeFinding(item.code) : "unavailable");
                })
                .join("\n")
            : "—",
        ],
        [
          "Receives",
          receives.length
            ? receives
                .map((item) => {
                  if (!item) return "—";
                  const verification = item.verification || {};
                  return (
                    scopePath(item.source) +
                    " → " +
                    scopePath(item.target) +
                    (verification.code
                      ? " · " + describeFinding(verification.code)
                      : "")
                  );
                })
                .join("\n")
            : "—",
        ],
      ];
      if (issues.length)
        rows.push([
          "Issues",
          issues
            .map((item) => describeFinding(item && item.code) + (item?.path ? " — " + item.path : ""))
            .join("\n"),
        ]);
      const retained = Array.isArray(summary.retained)
        ? summary.retained
        : [];
      if (retained.length)
        rows.push([
          "Retained",
          retained
            .map((item) => {
              if (!item) return "—";
              return scopePath(item.ref || item.current_ref);
            })
            .join("\n"),
        ]);
      const dl = el("dl", undefined, {
        class: "btrd-properties btrd-recovery-values",
      });
      kv(dl, rows);
      container.append(dl);
      const scrub =
        discovery.scrub && typeof discovery.scrub === "object"
          ? discovery.scrub
          : null;
      if (scrub) {
        container.append(el("h4", "Scrub"));
        // "btrfs scrub status" would call the replace a running scrub.
        if (scrubIsReplace(scrub)) {
          container.append(el("p", REPLACE_RUNS, "btrd-muted"));
        } else if (typeof scrub.text === "string" && scrub.text.trim()) {
          const { rows: scrubRows, loose } = scrubStatusRows(scrub.text);
          if (scrubRows.length) {
            const sdl = el("dl", undefined, {
              class: "btrd-properties btrd-scrub-values",
            });
            for (const [label, value] of scrubRows)
              sdl.append(el("dt", label), el("dd", value));
            container.append(sdl);
          }
          for (const line of loose)
            container.append(el("p", line, "btrd-muted"));
        } else {
          let status = "Scrub status is unavailable.";
          if (scrub.kernel_active === true) status = "Scrub is running.";
          else if (scrub.kernel_active === false)
            status = "Scrub is not running.";
          else if (
            scrub.known === false ||
            scrub.reason === "SCRUB_STATE_MISSING"
          )
            status = "No scrub progress is saved for this filesystem.";
          else if (
            scrub.code === "SCRUB_STATE_UNKNOWN" ||
            scrub.reason === "SCRUB_STATE_UNKNOWN"
          )
            status = "Scrub state is unknown.";
          container.append(el("p", status, "btrd-muted"));
        }
      }
      const balance =
        discovery.balance && typeof discovery.balance === "object"
          ? discovery.balance
          : null;
      if (balance) {
        container.append(el("h4", "Balance"));
        let status = "Balance state is unknown.";
        if (balance.known === true) {
          if (balance.active === false) status = "No balance is running.";
          else if (balance.paused === true) status = "Balance is paused.";
          else if (balance.running === true) status = "Balance is running.";
          else status = "Balance is active.";
        }
        if (balance.code === "FILESYSTEM_NOT_MOUNTED")
          status =
            "This filesystem is not mounted. If it is mounted again, an unfinished balance goes on by itself.";
        container.append(el("p", status, "btrd-muted"));
      }
      if (discovery.device?.code === "FILESYSTEM_NOT_MOUNTED")
        container.append(
          el("h4", "Device operation"),
          el(
            "p",
            "This filesystem is not mounted, so the result cannot be read." +
              (summary.job_type === "device-replace"
                ? " If it is mounted again, an unfinished replace goes on by itself."
                : ""),
            "btrd-muted",
          ),
        );
    }
    function renderReviewSummary(container, summary) {
      if (summary && summary.discovery && typeof summary.discovery === "object") {
        renderRecoverySummary(container, summary);
        return;
      }
      if (summary && summary.filter_summary && typeof summary.filter_summary === "object") {
        const dl = el("dl", undefined, { class: "btrd-properties" });
        const rows = [];
        if (typeof summary.mountpoint === "string") rows.push(["Filesystem", summary.mountpoint]);
        if (typeof summary.action === "string") {
          const isFull = Boolean(summary.filters && summary.filters.full_balance);
          rows.push([
            "Action",
            summary.action === "start"
              ? isFull ? "Full balance start" : "Filtered balance start"
              : "Balance " + summary.action,
          ]);
        }
        rows.push(["Data filter", summary.filter_summary.data || "Not modified"]);
        rows.push(["Metadata filter", summary.filter_summary.metadata || "Not modified"]);
        rows.push(["Ownership", summary.ownership || "Tracked by Director (allows Pause / Resume / Cancel)"]);
        kv(dl, rows);
        container.append(dl);
        if (typeof summary.schedule_warning === "string" && summary.schedule_warning) {
          container.append(el("div", summary.schedule_warning, { class: "btrd-callout btrd-callout-warning" }));
        }
        container.append(
          el(
            "div",
            "Queued as one Director Job with pre-execution revalidation of filesystem identity, writable state, and idle maintenance locks.",
            { class: "btrd-callout btrd-balance-info" },
          ),
        );
        return;
      }
      const rows = flattenRows(summary)
        .filter(([key]) => !["token", "id", "revision"].includes(key))
        .map(([key, value]) => [
          { name: "Name", host: "Host", port: "Port", user: "User", fingerprint: "Fingerprint" }[key] || key,
          value,
        ]);
      if (rows.length) {
        const dl = el("dl", undefined, { class: "btrd-properties" });
        kv(dl, rows);
        container.append(dl);
      }
    }
    // ---------- Overview ----------
    async function renderOverview(surface) {
      const pageHead = pageHeading(
        surface,
        "Overview",
        "Filesystems, subvolumes, capacity and health.",
        button("Open subvolumes", () => navTarget("Subvolumes"), {
          class: "btrd-primary",
        }),
      );
      const metrics = el("div", undefined, { class: "btrd-dashboard-metrics" });
      const filesystems = (inventory && inventory.filesystems) || [];
      const subvolumeCount = filesystems.reduce(
        (n, fs) =>
          n + subvolumeTree(fs, false).shown.size,
        0,
      );
      const jobsValue = () =>
        !jobsSummary.known
          ? "Loading…"
          : jobsSummary.error
            ? "Status unavailable"
            : serviceState()
              ? servicesPaused()
                ? "Paused"
                : "Starting"
            : jobsSummary.active === 0
              ? "No active jobs"
              : jobsSummary.active +
                " " +
                plural(jobsSummary.active, "job", "jobs") +
                " queued or running";
      metrics.append(
        metricCard("Filesystems", filesystems.length),
        metricCard(
          "Subvolumes",
          nothingChecked() ? (firstCheck() ? "Checking…" : "Not checked yet") : subvolumeCount,
          false,
          filesystems
            .filter(isUnread)
            .map((fs) => fs.mountpoint + (firstCheck() ? " is being checked" : " not checked yet"))
            .join(", "),
        ),
        metricCard(
          "Background tasks",
          jobsValue(),
          true,
          "Snapshots, restores, ZIP preparation and policy runs.",
        ),
      );
      surface.append(metrics);
      const status = el("section", undefined, {
        class: "btrd-dashboard-summary",
      });
      const list = el("section", undefined, { class: "btrd-dashboard-pools" });
      surface.append(status, list);
      const paint = () => {
      const health = healthState;
      const data = health.data;
      metrics.querySelector(".btrd-metric-wide strong").textContent =
        jobsValue();
      status.replaceChildren(el("h3", "Status"));
      list.replaceChildren(el("h3", "Storage filesystems"));
      const items = el("ul");
      const add = (severity, text, label, go) => {
        const li = el("li", undefined, { class: "btrd-summary-item" });
        li.dataset.severity = severity;
        const icon = el(
          "span",
          { ok: "✓", warning: "⚠", error: "✕", unknown: "?", info: "•" }[
            severity
          ] || "•",
          "btrd-health-icon",
        );
        icon.setAttribute("aria-hidden", "true");
        li.append(icon, el("span", text));
        if (go && label)
          li.append(button(label, go, { "data-reason-action": severity }));
        items.append(li);
      };
      let problems = 0;
      if (serviceState()) {
        const paused = servicesPaused();
        add(paused ? "warning" : "info", "");
        const item = items.lastElementChild;
        item.setAttribute("data-services", serviceState());
        item.lastElementChild.replaceWith(serviceLines());
        if (serviceState() === "failed") item.append(startNowButton());
      }
      if (!health.loaded) {
        // Filled in when the health read answers.
      } else if (health.error || !data) {
        problems++;
        add(
          "error",
          "Native health, capacity and protection status are unknown.",
        );
        add("info", "Click Refresh to load filesystem health.");
      } else {
        const unread = filesystems.filter(isUnread);
        const healthFilesystems = (
          Array.isArray(data.filesystems) ? data.filesystems : []
        ).filter(
          (row) => !unread.some((fs) => fs.mountpoint === row.mountpoint),
        );
        let checked = 0;
        // Critical space has a reason line and an alert: they are one line.
        const critical = new Set(
          (data.alerts || data.issues || [])
            .filter((alert) => alert?.code === "SPACE_PRESSURE")
            .map((alert) => alert.message),
        );
        const shown = new Set();
        for (const row of healthFilesystems) {
          const name = row.mountpoint || row.fsid || "filesystem";
          const state = row.health || "unknown";
          // Every warning gets its own line, as in ZFS Director.
          const reasons = row.diagnostics?.warnings ?? [];
          if (state === "healthy") checked++;
          else if (state === "unknown") {
            problems++;
            add(
              "unknown",
              "Filesystem " + name + ": health unknown",
              "Open filesystem",
              () => {
                view = "Maintenance";
                render();
              },
            );
          } else {
            problems++;
            const lines = reasons.length
              ? reasons.slice(0, 10)
              : [state === "error" ? "Error" : state];
            if (reasons.length > 10)
              lines.push("+" + (reasons.length - 10) + " more warnings");
            for (const reason of lines) {
              shown.add(name + ": " + reason);
              add(
                state === "warning" && !critical.has(name + ": " + reason)
                  ? "warning"
                  : "error",
                "Filesystem " + name + ": " + reason,
                "Open filesystem",
                () => {
                  view = "Maintenance";
                  render();
                },
              );
            }
          }
        }
        const alerts = Array.isArray(data.alerts)
          ? data.alerts
          : Array.isArray(data.issues)
            ? data.issues
            : [];
        const attention = alerts.filter(
          (alert) => alert && alert.job_id,
        ).length;
        if (attention > 0) {
          problems++;
          add(
            "warning",
            attention +
              " " +
              plural(attention, "job", "jobs") +
              " " +
              plural(attention, "needs", "need") +
              " attention",
            "Open Jobs",
            () => {
              view = "Jobs";
              page = 1;
              render();
            },
          );
        }
        if (data.notifications_off === true)
          add(
            "warning",
            "Notifications are off: failures and missed runs are not reported to Unraid. Turn them on in Settings.",
            "Open Settings",
            () => openSettings("notifications_enabled"),
          );
        // Alerts without a job (inventory, space, protection state) keep their own text.
        const listed = new Set(shown);
        const notices = [...alerts, ...((inventory && inventory.issues) || [])]
          .filter(
            (alert) =>
              alert &&
              !alert.job_id &&
              !["FILESYSTEM_WARNING", "DIAGNOSTICS_UNKNOWN"].includes(
                alert.code,
              ),
          )
          .map((alert) => [
            alert.severity === "error" ? "error" : "warning",
            issueText(alert),
          ])
          .filter(([, text]) => !listed.has(text) && listed.add(text));
        for (const [severity, text] of notices.slice(0, 20)) {
          problems++;
          add(severity, text, "Open filesystem", () => {
            view = "Maintenance";
            render();
          });
        }
        if (notices.length > 20)
          add("warning", "+" + (notices.length - 20) + " more alerts");
        if (jobsSummary.active > 0)
          add(
            "info",
            jobsSummary.active +
              " " +
              plural(jobsSummary.active, "job", "jobs") +
              " queued or running",
            "Open Jobs",
            () => {
              view = "Jobs";
              page = 1;
              render();
            },
          );
        if (!problems) {
          // A filesystem the answer leaves out is not verified either.
          const total = Math.max(filesystems.length, healthFilesystems.length);
          const unknown = total - checked;
          if (!healthFilesystems.length && !filesystems.length)
            add(
              "unknown",
              "No current filesystem inventory. Refresh to inspect actual Btrfs state.",
            );
          else if (unknown)
            add(
              "unknown",
              checked +
                " of " +
                total +
                " filesystems checked; the rest are not verified yet.",
            );
          else {
            const count = healthFilesystems.length || filesystems.length;
            add(
              "ok",
              (count === 1 ? "The filesystem is" : "All " + count + " filesystems are") +
                (serviceState()
                  ? " healthy."
                  : " healthy and no job needs attention."),
            );
          }
        }
      }
      for (const item of (data && data.protection) || []) {
        const kind = item.kind === "replication" ? "replication" : "policy";
        const last = item.last_job;
        const bad =
          last && ["failed", "recovery_required"].includes(last.state);
        // As in ZFS Director: only problems and work in progress are listed.
        if (!bad && !["queued", "running"].includes(last?.state)) continue;
        if (bad) problems++;
        add(
          bad ? "warning" : "info",
          (kind === "replication" ? "Replication " : "Snapshot policy ") +
            (item.name || item.id) +
            ": " +
            (item.enabled ? "Enabled" : "Disabled") +
            " · " +
            (last
              ? "last job " +
                jobStatusText(last).replace("✓ ", "").toLowerCase() +
                (last.updated ? " " + dateTime(last.updated) : "")
              : "no job yet"),
          kind === "replication" ? "Open replication" : "Open policy",
          () => {
            view = kind === "replication" ? "Replication" : "Policies";
            protectionSelected = item.id;
            render();
          },
        );
      }
      if (items.childElementCount) status.append(items);
      if (!health.loaded) status.append(loading("Loading filesystem health…"));
      status.dataset.state = problems || servicesPaused() ? "attention" : "ok";
      if (!filesystems.length)
        list.append(
          el(
            "p",
            "No filesystems in current inventory. Refresh to inspect actual Btrfs state.",
            "btrd-muted",
          ),
        );
      for (const fs of filesystems) {
        const state = fsHealth(fs);
        const severity = healthSeverity(state);
        const label = !health.loaded
          ? "Loading…"
          : isUnread(fs)
            ? (firstCheck() ? "Checking…" : "Not checked")
            : (HEALTH_LABELS[state] ?? "Unknown");
        const row = el("div", undefined, { class: "btrd-dashboard-pool" });
        const nameButton = button(
          fs.mountpoint,
          () => {
            view = "Subvolumes";
            tab = "overview";
            selectObject(fsObject(fs));
          },
          { "data-fs-open": fs.fsid },
        );
        row.append(nameButton);
        const badge = el("span", undefined, {
          class: "btrd-overview-health btrd-pool-health",
        });
        badge.dataset.severity = severity;
        const icon = el(
          "span",
          { healthy: "✓", warning: "⚠", error: "✕", unknown: "?" }[state] || "?",
          "btrd-health-icon",
        );
        icon.setAttribute("aria-hidden", "true");
        badge.append(icon, el("span", label));
        const healthText =
          healthRow(fs) &&
          Array.isArray(
            healthRow(fs).diagnostics && healthRow(fs).diagnostics.warnings,
          )
            ? healthRow(fs).diagnostics.warnings.join(" · ")
            : "";
        badge.title =
          healthText ||
          {
            healthy: "Native filesystem health is healthy.",
            unknown: "Filesystem health is not verified.",
          }[state] ||
          "Review Maintenance diagnostics.";
        row.append(badge);
        const diag = healthRow(fs) && healthRow(fs).diagnostics;
        const mountState = diag ? (diag.readonly ? "ro" : "rw") : "—";
        row.append(el("span", mountState, { class: "btrd-pool-state" }));
        const capacity = fsCapacity(fs);
        const capacityNode = el("span", undefined, {
          class: "btrd-pool-capacity",
        });
        capacityNode.textContent = capacityText(capacity);
        capacityNode.title = capacityTitle(capacity);
        row.append(capacityNode);
        list.append(row);
        const warnings = (
          diag && Array.isArray(diag.warnings) ? diag.warnings : []
        ).slice(0, 3);
        if (warnings.length) {
          const why = el("div", undefined, { class: "btrd-dashboard-reasons" });
          for (const warning of warnings) {
            const line = el("div", undefined, { class: "btrd-reason-line" });
            const mark = el("span", "⚠", "btrd-health-icon");
            mark.setAttribute("aria-hidden", "true");
            line.append(mark, el("span", warning));
            why.append(line);
          }
          list.append(why);
        }
      }
      // The oldest of the health readings; the age of the lists is told where they are shown.
      const healthTimes = filesystems
        .map((fs) => fs.health_checked_at)
        .filter((time) => typeof time === "number");
      const healthAt = healthTimes.length ? Math.min(...healthTimes) : data?.timestamp;
      if (data && typeof healthAt === "number") {
        const observed = el(
          "p",
          "Health and space as of " + dateTime(healthAt),
          "btrd-muted",
        );
        list.append(observed);
      }
      
      };
      paint();
      overviewPaint = paint;
      if (healthState.loaded) return;
      await getHealth();
      if (!stopped && surface.isConnected) keepFocus(paint);
    }
    // ---------- Workspace (Subvolumes / Snapshots) ----------
    function snapshotScopeFor(fs) {
      const objects = Array.isArray(fs.subvolumes) ? fs.subvolumes : [];
      return objects.filter((o) => o.ro === true);
    }
    // Read once per inventory: the versions each subvolume has replaced, and, by name, the kept
    // versions whose successor is not there to be named.
    const histories = new WeakMap();
    function historyIndex(fs) {
      const objects = fs.subvolumes || [];
      let index = histories.get(objects);
      if (index) return index;
      index = {
        byUuid: new Map(objects.map((o) => [o.ref.uuid, o])),
        replaced: new Map(),
        unlinked: new Map(),
        writable: new Map(),
      };
      const add = (map, key, value) =>
        map.has(key) ? map.get(key).push(value) : map.set(key, [value]);
      for (const o of objects) {
        const kept = keptVersion(o);
        if (index.byUuid.has(o.replaced_by))
          add(index.replaced, o.replaced_by, o);
        else if (kept) add(index.unlinked, kept.name, o);
        if (!o.ro && !isService(o)) add(index.writable, baseName(o.name), o);
      }
      histories.set(objects, index);
      return index;
    }
    // After a rollback the path holds a new subvolume, while its earlier snapshots still name
    // the kept version as their parent. replaced_by names the direct successor of a kept version,
    // also after a rename. A version without that link belongs to a subvolume of the same name
    // when the snapshot chain says so, or when no other subvolume has that name.
    function historyOf(object, fs) {
      const uuids = new Set([object.ref.uuid]);
      if (object.ro || isFilesystem(object) || !object.ref.uuid) return uuids;
      const { byUuid, replaced, unlinked, writable } = historyIndex(fs);
      const name = baseName(object.name);
      const only = (writable.get(name) || []).every(
        (o) => o.ref.uuid === object.ref.uuid,
      );
      const from = (a, b) =>
        Boolean(a?.parent_uuid) &&
        (a.parent_uuid === b.ref.uuid ||
          byUuid.get(a.parent_uuid)?.parent_uuid === b.ref.uuid);
      const kept = unlinked.get(name) || [];
      for (let grew = true; grew; ) {
        grew = false;
        // A Set also walks what is added on the way: the whole chain of rollbacks and Undo.
        for (const uuid of uuids)
          for (const version of replaced.get(uuid) || [])
            uuids.add(version.ref.uuid);
        for (const version of kept) {
          if (uuids.has(version.ref.uuid)) continue;
          const linked = [...uuids].some((uuid) => {
            const member = byUuid.get(uuid) || object;
            return from(member, version) || from(version, member);
          });
          // Its successor is gone: the name alone must not give it to another subvolume.
          if (!linked && (!only || version.replaced_by)) continue;
          uuids.add(version.ref.uuid);
          grew = true;
        }
      }
      return uuids;
    }
    function containedSnapshots(object, fs) {
      if (!object || !object.ref || isFilesystem(object) || !fs) return [];
      const base = decodePathToken(object.ref.path_token || "");
      if (!base) return [];
      const prefix = base + "/";
      return snapshotScopeFor(fs).filter((s) => {
        const path = decodePathToken(s.ref.path_token || "");
        return s.ref.uuid !== object.ref.uuid && path.startsWith(prefix);
      });
    }
    function snapshotsOf(object, fs) {
      const uuids = historyOf(object, fs);
      return snapshotScopeFor(fs).filter(
        (s) =>
          s.ref.uuid !== object.ref.uuid &&
          (uuids.has(s.parent_uuid) || uuids.has(s.ref.uuid)),
      );
    }
    function isSnapshotContainerPath(object) {
      return decodePathToken(object && object.ref ? object.ref.path_token || "" : "")
        .split("/")
        .includes(".snapshots");
    }
    // The Snapshots tab also lists read-only snapshots stored inside a snapshot or a
    // `.snapshots` container; ownership/counts/rollback keep snapshotsOf's history only.
    function snapshotsForTab(object, fs) {
      const result = snapshotsOf(object, fs);
      if (object.ro !== true && !isSnapshotContainerPath(object)) return result;
      for (const snapshot of containedSnapshots(object, fs))
        if (!result.some((row) => row.ref.uuid === snapshot.ref.uuid))
          result.push(snapshot);
      return result;
    }
    // The subvolume a snapshot belongs to: its parent, else what has replaced it, else the one
    // whose history has it. Only a kept version or a snapshot of one needs more than the parent.
    function rollbackTarget(snapshot, fs) {
      const { byUuid } = historyIndex(fs);
      const writable = (fs.subvolumes || []).filter(
        (o) => !o.ro && !isService(o) && o.ref.uuid,
      );
      const parent = writable.find((o) => o.ref.uuid === snapshot.parent_uuid);
      if (parent) return parent;
      let version =
        keptVersion(snapshot) || snapshot.replaced_by
          ? snapshot
          : byUuid.get(snapshot.parent_uuid);
      const seen = new Set();
      while (byUuid.has(version?.replaced_by) && !seen.has(version)) {
        seen.add(version);
        version = byUuid.get(version.replaced_by);
      }
      if (writable.includes(version)) return version;
      const name = keptVersion(version)?.name;
      if (!name) return null;
      const owners = writable.filter(
        (o) =>
          baseName(o.name) === name &&
          snapshotsOf(o, fs).some((s) => s.ref.uuid === snapshot.ref.uuid),
      );
      return (
        owners.find((o) => o.ref.uuid === selected?.ref.uuid) ||
        (owners.length === 1 ? owners[0] : null)
      );
    }
    // The tree holds the user's subvolumes, as ZFS Director holds datasets: clones are listed
    // like any other. Snapshots are not. The plugin's own subvolumes, and the originals and
    // stages that restore and create keep, appear only with "Show recovery files".
    function isService(object) {
      const name = String(object.name || "");
      return (
        /(^|\/)\.btrd-(restore|create)-[^/]*(\/|$)/.test(name) ||
        (/(^|\/)\.btrfs-director\//.test(name) &&
          !/(^|\/)\.btrfs-director\/receives\/manual\/./.test(name))
      );
    }
    // .snapshots holds snapshots and is not one of the user's subvolumes. No other subvolume can be the folder of Settings.
    function isContainer(object) {
      return !object.ro && /(^|\/)\.snapshots$/.test(String(object.name || ""));
    }
    function isHidden(object, recovery = false) {
      if (isService(object)) return !recovery;
      return (
        object.ro === true &&
        Boolean(object.parent_uuid || object.received_uuid)
      );
    }
    // The namespace subvolumes themselves are never listed, not even as the parent of a match.
    function isNamespace(object) {
      const name = String(object.name || "");
      return (
        /(^|\/)\.btrfs-director\/(snapshots|receives|state)\/[^/]+$/.test(name) ||
        (!object.ro && /(^|\/)btrd_[0-9a-f]{32}$/.test(name))
      );
    }
    function subvolumeMatches(object, snapshotsOnly, snapshotted) {
      const q = query.trim().toLocaleLowerCase();
      if (
        filter === "no-direct" &&
        (object.ro || isService(object) || snapshotted.has(object.ref.uuid))
      )
        return false;
      if (snapshotsOnly && !object.ro) return false;
      if (filter === "snapshots" && !object.ro) return false;
      if (
        q &&
        !String(object.name || "")
          .toLocaleLowerCase()
          .includes(q)
      )
        return false;
      return true;
    }
    // The one rule for what the tree shows; Overview counts with it too.
    function subvolumeTree(
      fs,
      filtering,
      snapshotsOnly = false,
      recovery = false,
      alsoShow = null,
      hideFiltered = false,
    ) {
      const all = fs && Array.isArray(fs.subvolumes) ? fs.subvolumes : [];
      const objects = all.filter(
        (o) => !isNamespace(o) && (recovery || !isContainer(o)),
      );
      objects.sort((a, b) =>
        String(a.name || "").localeCompare(String(b.name || ""), undefined, {
          numeric: true,
        }),
      );
      // "No direct snapshots" counts the history the Snapshots tab lists: a snapshot of the
      // subvolume, or a kept version of it.
      const parents = new Set(
        objects.filter((o) => o.ro).map((o) => o.parent_uuid),
      );
      const snapshotted = new Set(
        filtering && filter === "no-direct"
          ? objects
              .filter(
                (o) => parents.has(o.ref.uuid) || historyOf(o, fs).size > 1,
              )
              .map((o) => o.ref.uuid)
          : [],
      );
      // The name filter of Settings only leaves rows out of the list.
      const listed = (o) => !(hideFiltered && o.hidden_by_filter);
      const matches = objects.filter(
        (o) =>
          listed(o) &&
          (filtering
            ? subvolumeMatches(o, snapshotsOnly, snapshotted)
            : !isHidden(o, recovery)),
      );
      const byName = new Map(objects.map((o) => [String(o.name || ""), o]));
      const parentOf = (object) => {
        const parts = String(object.name || "").split("/");
        while (parts.length > 1) {
          parts.pop();
          const found = byName.get(parts.join("/"));
          if (found) return found;
        }
        return null;
      };
      const children = new Map(),
        topLevel = [];
      for (const object of objects) {
        const parent = parentOf(object);
        if (!parent) topLevel.push(object);
        else if (children.has(parent)) children.get(parent).push(object);
        else children.set(parent, [object]);
      }
      const shown = new Set();
      const extra = alsoShow ? objects.filter((o) => listed(o) && alsoShow(o)) : [];
      for (const match of [...matches, ...extra])
        for (let o = match; o && !shown.has(o); o = parentOf(o)) shown.add(o);
      return { matches, shown, children, topLevel };
    }
    // Without quotas the tree shows what the plugin counted (BTRDSizes.php).
    function countedTitle(object, fs, counted) {
      if (counted?.total)
        return [
          "Files in this subvolume and the writable subvolumes inside it: " +
            counted.total +
            " bytes. Counted " +
            dateTime(counted.counted_at) +
            ".",
          counted.partial && !counted.nested_failed
            ? "Some subvolumes inside it are not counted yet, so the real size is larger."
            : "",
          counted.nested_failed
            ? "A subvolume inside it could not be counted" +
              (counted.partial
                ? ", so the real size is larger."
                : " again, so its part is old.")
            : "",
          counted.failed ? "Not counted again: " + counted.failed.reason : "",
        ]
          .filter(Boolean)
          .join(" ");
      if (counted?.failed) return "Not counted: " + counted.failed.reason;
      return object.ro
        ? "Read-only snapshots are not counted by themselves."
        : "Size not counted yet. It is counted in the background while the disk is awake.";
    }
    // The number of the Snapshots tab, also of snapshots the tree does not list.
    /* Deep rows of a narrow column: the indent gives way, so the name keeps its width. */
    const treeIndent = (depth) => {
      const full = Math.min(depth, 8) * 18;
      return full > 54 ? "min(" + full + "px, max(54px, 40%))" : full + "px";
    };
    function snapshotMark(object, fs) {
      if (object.ro || !fs) return [];
      const count = snapshotsForTab(object, fs).length;
      if (!count) return [];
      const words = count + (count === 1 ? " snapshot" : " snapshots");
      const mark = el("span", undefined, {
        class: "btrd-snap-mark",
        role: "img",
        "aria-label": words,
        title: words,
      });
      mark.append(svgIcon("snapshot"), el("span", String(count)));
      return [mark];
    }
    const folderKey = (object) =>
      isFilesystem(object)
        ? object.ref.fsid
        : object.ref.fsid + ":" + object.ref.uuid;
    function loadFolders(object) {
      const key = folderKey(object);
      let entry = folderCache.get(key);
      if (entry && !entry.stale) return entry;
      entry = { pending: true, names: entry?.names };
      folderCache.set(key, entry);
      const cache = folderCache;
      Promise.resolve()
        .then(() => api("directories", { ref: object.ref }))
        .then((data) => {
          if (data?.complete !== true || !Array.isArray(data.directories))
            throw new Error("Incomplete folder list");
          entry.names = data.directories;
        })
        .catch(() => {
          entry.failed = true;
        })
        .then(() => {
          entry.pending = false;
          if (stopped || cache !== folderCache) return;
          if (folderCache.get(key) === entry) keepFolders();
          if (
            selectedFolder?.key === key &&
            !entry.failed &&
            !entry.names.includes(selectedFolder.name)
          ) {
            selectedFolder = null;
            render();
          } else paintTree?.();
        });
      return entry;
    }
    function toggleFolders(object) {
      const key = folderKey(object);
      folderCache.delete(key);
      if (folderListings.has(key)) folderListings.delete(key);
      else {
        folderListings.add(key);
        loadFolders(object);
      }
      collapsed.delete(key);
      keepFolders();
      render();
    }
    function selectFolder(object, name) {
      selected = object;
      selectedFolder = { key: folderKey(object), name };
      if (tab !== "actions") tab = "overview";
      render();
    }
    function renderFolderDetail(container) {
      const fs = fsOf(selected);
      const path = [
        fs ? fs.mountpoint : "",
        isFilesystem(selected) ? null : selected.name,
        selectedFolder.name,
      ]
        .filter(Boolean)
        .join("/");
      const heading = el("div", undefined, { class: "btrd-detail-heading" });
      heading.append(
        el("h2", selectedFolder.name),
        el("div", "Directory · " + path, { class: "btrd-muted" }),
      );
      if (tab !== "actions") tab = "overview";
      const tabs = el("nav", undefined, {
        class: "btrd-tabs",
        "aria-label": "Workspace tabs",
      });
      for (const [key, label] of [
        ["overview", "Overview"],
        ["actions", "Actions"],
      ]) {
        const control = button("", () => chooseTab(key), {
          "data-tab": key,
          "aria-pressed": String(tab === key),
        });
        control.append(svgIcon(key), el("span", label));
        tabs.append(control);
      }
      const body = el("div", undefined, { class: "btrd-detail-body" });
      body.dataset.tab = tab;
      if (tab === "overview")
        body.append(el("p", "Directory listing: " + selectedFolder.name));
      else renderFolderActions(body, selected, selectedFolder.name);
      container.replaceChildren(heading, tabs, body);
    }
    async function renderWorkspace(body, content) {
      const filesystems = (inventory && inventory.filesystems) || [];
      resolveSelection();
      if (!selected) selected = keptSelection();
      if (!selected && filesystems.length) selected = fsObject(filesystems[0]);
      if (selected && isFilesystem(selected)) {
        const fs = fsOf(selected);
        if (!fs)
          selected = filesystems.length ? fsObject(filesystems[0]) : null;
      }
      const snapshotsView = false;
      const selectedFs = selected ? fsOf(selected) : filesystems[0] || null;
      const unread = isUnread(selectedFs);
      const topbar = el("div", undefined, { class: "btrd-topbar" });
      const pools = el("nav", undefined, {
        class: "btrd-pools",
        "aria-label": "Filesystems",
      });
      const paintPools = () => {
      pools.replaceChildren();
      for (const fs of filesystems) {
        const state = fsHealth(fs);
        const severity = healthSeverity(state);
        const chip = button(
          "",
          () => {
            tab = snapshotsView ? "snapshots" : "overview";
            selectObject(fsObject(fs));
          },
          {
            "data-fs-chip": fs.fsid,
            "aria-pressed": String(selectedFs && selectedFs.fsid === fs.fsid),
            class: "btrd-pool-button",
          },
        );
        chip.dataset.severity = severity;
        const dot = el("span", undefined, { class: "btrd-status-dot" });
        dot.dataset.severity = severity;
        const healthLabel = el("span", undefined, {
          class: "btrd-pool-health",
        });
        healthLabel.append(
          dot,
          el(
            "span",
            isUnread(fs)
              ? (firstCheck() ? "Checking…" : "Not checked")
              : healthState.loaded
                ? HEALTH_LABELS[state] || state
                : "Loading…",
          ),
        );
        const capacity = fsCapacity(fs);
        const usage = el(
          "span",
          capacityText(capacity),
          "btrd-muted",
        );
        usage.title = capacityTitle(capacity);
        chip.append(
          el("span", fs.mountpoint, "btrd-pool-name"),
          healthLabel,
          usage,
        );
        pools.append(chip);
      }
      };
      paintPools();
      topbar.append(pools);
      const checkedAt = unread
        ? null
        : (selectedFs?.checked_at ?? inventory.checked_at);
      if (typeof checkedAt === "number")
        topbar.append(
          el("p", undefined, {
            class: "btrd-refresh-status",
            "data-checked-at": checkedAt,
          }),
        );
      const tools = el("div", undefined, { class: "btrd-dataset-tools" });
      const scrubButton = button(
        [svgIcon("pool"), el("span", "Filesystem & scrub")],
        () => {
          view = "Maintenance";
          page = 1;
          render();
        },
        { title: "View filesystem health, scrub progress and maintenance" },
      );
      scrubButton.disabled = !selectedFs;
      const createCap = cap("create");
      const createButton = button(
        "Create subvolume",
        () => {
          if (selectedFs) reviewAction("create", {}, fsObject(selectedFs));
        },
        { "data-section": "create", class: "btrd-primary" },
      );
      const createHeld = viewOnly(selectedFs?.fsid);
      createButton.disabled =
        !selectedFs || unread || Boolean(createHeld) || !createCap.available;
      if (createButton.disabled)
        createButton.title = unread
          ? notChecked()
          : createHeld || createCap.reason || "Not available on this server";
      tools.append(scrubButton, createButton);
      topbar.append(tools);
      body.append(topbar);
      paintAge();
      body.append(content);
      const workarea = el("div", undefined, { class: "btrd-workarea" });
      content.append(workarea);
      const browser = el("div", undefined, { class: "btrd-browser" });
      const detail = el("section", undefined, { class: "btrd-detail" });
      workarea.append(browser, detail);
      browser.addEventListener("keydown", (event) => {
        const node = event.target.closest(".btrd-tree-node");
        if (!node) return;
        const items = [...browser.querySelectorAll(".btrd-tree-node")];
        const index = items.indexOf(node);
        const next = {
          Home: 0,
          End: items.length - 1,
          ArrowUp: Math.max(0, index - 1),
          ArrowDown: Math.min(items.length - 1, index + 1),
        }[event.key];
        if (next !== undefined) {
          event.preventDefault();
          items[next].focus();
          return;
        }
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const toggle = node.parentElement.querySelector("[data-tree-toggle]");
        if (
          toggle &&
          !toggle.disabled &&
          toggle.getAttribute("aria-expanded") ===
            String(event.key === "ArrowLeft")
        )
          keepFocus(() => toggle.click());
      });
      if (selectedFs && !unread) loadQuota(selectedFs);
      let quota = null,
        groups = new Map();
      const readQuota = () => {
        quota = selectedFs && !unread
          ? (quotaCache.get(selectedFs.fsid)?.value ?? { pending: true })
          : null;
        groups = quotaGroupsMap(quota);
      };
      const paintBrowser = () => {
      const scroll = browser.scrollTop;
      browser.replaceChildren();
      // tree tools
      const toolsRow = el("div", undefined, { class: "btrd-browser-tools" });
      const searchWrap = el("div", undefined, { class: "btrd-search" });
      const search = el("input", undefined, {
        type: "search",
        placeholder: "Search subvolumes...",
        "aria-label": "Search subvolumes",
        autocomplete: "off",
      });
      search.value = query;
      search.addEventListener("input", () => {
        query = search.value;
        page = 1;
        keepFocus(() => render());
      });
      const clearSearch = button(
        "",
        () => {
          query = "";
          filter = "all";
          page = 1;
          render();
        },
        {
          "aria-label": "Clear search",
          title: "Clear search",
          class: "btrd-search-clear",
        },
      );
      clearSearch.append(el("span", "×"));
      clearSearch.hidden = !query && filter === "all";
      searchWrap.append(search, clearSearch);
      const filterSelect = el("select", undefined, {
        "aria-label": "Filter subvolumes",
      });
      for (const [value, label] of [
        ["all", "All objects"],
        ["snapshots", "Snapshots"],
        ["no-direct", "No direct snapshots"],
      ])
        filterSelect.append(el("option", label, { value }));
      filterSelect.value = snapshotsView ? "snapshots" : filter;
      filterSelect.addEventListener("change", () => {
        filter = filterSelect.value;
        page = 1;
        render();
      });
      toolsRow.append(searchWrap, filterSelect);
      if (showRecovery) {
        const notice = el("section", undefined, {
          class: "btrd-notice",
          "data-recovery-files": "",
        });
        notice.append(
          el("strong", "Recovery files"),
          el(
            "p",
            "Service subvolumes hold snapshots, received copies and originals kept by restore. Release retained objects from Jobs after reviewing them.",
          ),
          button("Hide recovery files", () => {
            showRecovery = false;
            page = 1;
            render();
          }),
        );
        browser.append(notice);
      }
      browser.append(toolsRow);
      const snapshotsOnly = snapshotsView || filter === "snapshots";
      // Nesting follows the subvolume paths. Snapshots live in the Snapshots tab;
      // search and the Snapshots filter bring them into the tree.
      const filtering =
        Boolean(query.trim()) || snapshotsOnly || filter !== "all";
      const needle = query.trim().toLocaleLowerCase();
      const root = selectedFs ? fsObject(selectedFs) : null;
      // While filtering, only folders whose name matches the search are shown.
      // Only what the user expanded is in the cache: nothing else reads folders.
      const listedFolders = (object) => {
        const key = folderKey(object);
        if (!folderListings.has(key)) return [];
        if (filtering && (snapshotsOnly || !needle)) return [];
        // A stored name may have become a subvolume since it was read: the inventory wins.
        const base = isFilesystem(object) ? "" : object.name + "/";
        const taken = new Set();
        for (const row of selectedFs?.subvolumes || [])
          if (row.name.startsWith(base) && !row.name.slice(base.length).includes("/"))
            taken.add(row.name.slice(base.length));
        const names = (loadFolders(object).names || []).filter(
          (name) => !taken.has(name),
        );
        return filtering
          ? names.filter((name) => name.toLocaleLowerCase().includes(needle))
          : names;
      };
      const { matches, shown, children, topLevel } = subvolumeTree(
        selectedFs,
        filtering,
        snapshotsOnly,
        showRecovery,
        filtering ? (object) => listedFolders(object).length > 0 : null,
        !showFiltered,
      );
      if (inventory.filter_error)
        browser.append(
          el("p", inventory.filter_error, {
            class: "btrd-notice",
            "data-filter-error": "",
            role: "alert",
          }),
        );
      const filtered = ((selectedFs && selectedFs.subvolumes) || []).filter(
        (o) =>
          o.hidden_by_filter &&
          !isService(o) &&
          !isNamespace(o) &&
          !isContainer(o),
      ).length;
      if (filtered) {
        const note = el("div", undefined, {
          class: "btrd-notice",
          "data-filtered-objects": "",
        });
        const what = filtered === 1 ? "1 object" : filtered + " objects";
        note.append(
          el(
            "p",
            showFiltered
              ? "Showing " + what + " that the name filter in Settings hides."
              : "The name filter in Settings hides " + what + ".",
          ),
          button(showFiltered ? "Hide them" : "Show them", () => {
            showFiltered = !showFiltered;
            page = 1;
            render();
          }),
        );
        browser.append(note);
      }
      const rows =
        !filtering && selectedFs
          ? [{ kind: "filesystem", fs: selectedFs }]
          : [];
      const fsOpen =
        filtering || !selectedFs || !collapsed.has(selectedFs.fsid);
      const toggleButton = (key, open, label, id) => {
        const toggle = button(
          "",
          () => {
            if (collapsed.has(key)) collapsed.delete(key);
            else collapsed.add(key);
            try {
              prefs.setItem("btrd.collapsed", JSON.stringify([...collapsed]));
            } catch {}
            render();
          },
          {
            "aria-label": (open ? "Collapse " : "Expand ") + label,
            "aria-expanded": String(open),
            "data-tree-toggle": id,
            class: "btrd-tree-toggle",
          },
        );
        toggle.append(svgIcon(open ? "chevron-down" : "chevron-right"));
        toggle.disabled = filtering;
        return toggle;
      };
      const folderRows = (object, depth) => {
        const key = folderKey(object);
        if (!folderListings.has(key)) return;
        const entry = loadFolders(object);
        if (!filtering && (entry.pending || entry.failed))
          rows.push({ kind: "note", depth, failed: entry.failed });
        for (const name of listedFolders(object))
          rows.push({ kind: "folder", object, name, depth });
      };
      const walk = (list, depth, parentName) => {
        for (const object of list) {
          if (!shown.has(object)) continue;
          const key = selectedFs.fsid + ":" + object.ref.uuid;
          const kids = (children.get(object) || []).filter((k) => shown.has(k));
          const open = filtering || !collapsed.has(key);
          const folders = listedFolders(object).length > 0;
          rows.push({
            kind: "object",
            object,
            key,
            depth,
            open,
            branch: kids.length > 0 || folders,
            label: parentName
              ? String(object.name).slice(parentName.length + 1)
              : object.name,
          });
          if (open) {
            walk(kids, depth + 1, String(object.name || ""));
            folderRows(object, depth + 1);
          }
        }
      };
      if (fsOpen) {
        walk(topLevel, filtering ? 0 : 1, "");
        if (root) folderRows(root, filtering ? 0 : 1);
      }
      const pageSize = 200,
        pages = Math.max(1, Math.ceil(rows.length / pageSize));
      page = Math.max(1, Math.min(page, pages));
      const visible = rows.slice((page - 1) * pageSize, page * pageSize);
      const countLine = el(
        "p",
        (filtering ? matches.length + " " + plural(matches.length, "match", "matches") + " · " : "") +
          rows.length +
          " " +
          plural(rows.length, "visible object"),
        "btrd-muted",
      );
      if (!unread) browser.append(countLine);
      if (
        !unread &&
        !matches.length &&
        !rows.some((row) => row.kind === "folder")
      ) {
        browser.append(
          el(
            "p",
            selectedFs
              ? "No matching subvolumes. Clear search or change the filter."
              : "No filesystems in current inventory. Refresh to inspect actual Btrfs state.",
            "btrd-notice",
          ),
        );
      }
      if (pages > 1) {
        const paging = el("div", undefined, { class: "btrd-buttons" });
        const previous = button(
          "Previous",
          () => {
            page--;
            render();
          },
          { "aria-label": "Previous subvolumes page" },
        );
        const next = button(
          "Next",
          () => {
            page++;
            render();
          },
          { "aria-label": "Next subvolumes page" },
        );
        previous.disabled = page === 1;
        next.disabled = page === pages;
        paging.append(
          previous,
          el("span", "Page " + page + " / " + pages),
          next,
        );
        browser.append(paging);
      }
      for (const row of visible) {
        if (row.kind === "filesystem") {
          const fs = row.fs;
          const line = el("div", undefined, { class: "btrd-tree-row" });
          const node = button("", () => selectObject(fsObject(fs)), {
            "data-ref-fsid": fs.fsid,
            "aria-pressed": String(
              Boolean(
                !selectedFolder &&
                selected &&
                isFilesystem(selected) &&
                selected.ref.fsid === fs.fsid,
              ),
            ),
            class: "btrd-tree-node",
            title: fs.mountpoint,
          });
          const capacity = fsCapacity(fs);
          const size = el("small", capacity ? bytes(capacity.used) : "—");
          size.title = capacityTitle(capacity);
          node.append(
            svgIcon("pool", "btrd-object-icon"),
            el("span", fs.mountpoint, "btrd-node-label"),
            size,
          );
          node.dataset.icon = "pool";
          line.append(
            topLevel.some((o) => shown.has(o)) || listedFolders(root).length
              ? toggleButton(fs.fsid, fsOpen, fs.mountpoint, fs.fsid)
              : el("span", undefined, { class: "btrd-tree-spacer" }),
            node,
          );
          browser.append(line);
          continue;
        }
        if (row.kind === "note") {
          const note = el(
            "p",
            row.failed
              ? "Folders could not be read. Refresh to try again."
              : "Loading folders…",
            row.failed ? "btrd-error" : "btrd-muted",
          );
          note.style.paddingLeft = "calc(" + treeIndent(row.depth) + " + 24px)";
          browser.append(note);
          continue;
        }
        const object = row.object;
        if (row.kind === "folder") {
          const line = el("div", undefined, { class: "btrd-tree-row" });
          line.style.paddingLeft = treeIndent(row.depth);
          const id = folderKey(object) + "/" + row.name;
          const node = button("", () => selectFolder(object, row.name), {
            "data-folder": id,
            "aria-pressed": String(
              Boolean(
                selectedFolder &&
                selectedFolder.key === folderKey(object) &&
                selectedFolder.name === row.name,
              ),
            ),
            class: "btrd-tree-node",
            title: row.name,
          });
          const size = el("small", "Directory");
          size.title = "Directory listing";
          node.append(
            svgIcon("folder", "btrd-object-icon"),
            el("span", row.name, "btrd-node-label"),
            size,
          );
          node.dataset.icon = "folder";
          line.append(
            el("span", undefined, { class: "btrd-tree-spacer" }),
            node,
          );
          browser.append(line);
          continue;
        }
        const line = el("div", undefined, { class: "btrd-tree-row" });
        const node = button("", () => selectObject(object), {
          "data-ref-uuid": object.ref.uuid,
          "aria-pressed": String(
            Boolean(
              !selectedFolder &&
              selected && selected.ref && selected.ref.uuid === object.ref.uuid,
            ),
          ),
          class: "btrd-tree-node",
          title: object.name,
        });
        line.style.paddingLeft = treeIndent(row.depth);
        line.append(
          row.branch
            ? toggleButton(row.key, row.open, object.name, object.ref.uuid)
            : el("span", undefined, { class: "btrd-tree-spacer" }),
        );
        const group = groups.get("0/" + object.ref.subvol_id);
        const fs = fsOf(object);
        const counted = group ? null : fs?.sizes?.[object.ref.uuid];
        const sizeText = group
          ? bytes(group.referenced)
          : counted?.total
            ? (counted.partial ? "≥" : "") + bytes(counted.total)
            : "—";
        // Without quotas nothing to show: sizes turned off, or a row of the plugin's own.
        const silent =
          !group && (fs?.sizes_off || isService(object) || isContainer(object));
        const size = el("small", silent ? "" : sizeText);
        size.title = silent
          ? ""
          : group
          ? "Referenced " + group.referenced + " bytes"
          : countedTitle(object, fs, counted);
        const name = el("span", "", "btrd-node-name");
        name.append(
          el("span", row.label, "btrd-node-label"),
          ...snapshotMark(object, fs),
        );
        name.prepend(
          svgIcon(object.ro ? "snapshot" : "subvolume", "btrd-object-icon"),
        );
        node.append(name, size);
        if (node.querySelector(".btrd-snap-mark"))
          node.classList.add("btrd-has-mark");
        node.dataset.icon = object.ro ? "snapshot" : "subvolume";
        line.append(node);
        browser.append(line);
      }
      browser.scrollTop = scroll;
      };
      const paintDetail = () => {
        noteOperationsFocus();
        detail.replaceChildren();
        if (selectedFolder && selected) renderFolderDetail(detail);
        else renderDetail(detail, { snapshotsView, quota, groups });
      };
      readQuota();
      paintTree = () => {
        if (browser.isConnected) keepFocus(paintBrowser);
      };
      paintBrowser();
      for (const issue of inventory.issues || []) {
        // The notice in the detail pane stands for the failed check of the chosen filesystem.
        if (selectedFs?.stale && issue.code === selectedFs.stale.code && issueTargets(issue).includes(selectedFs))
          continue;
        content.append(
          el("p", issueText(issue), {
            class: "btrd-error",
          }),
        );
      }
      // Subvolumes behind a nested mount point (Docker's layers) are counted, not listed.
      for (const place of (selectedFs && selectedFs.skipped) || []) {
        const count = Number(place.count) || 0;
        if (count < 1) continue;
        const many = count + " " + plural(count, "subvolume");
        content.append(
          el(
            "p",
            typeof place.path === "string"
              ? many + " under " + place.path + (count === 1 ? " is" : " are") +
                " not shown: that folder is mounted separately, the way Docker keeps its layers. BTRFS Director does not manage them."
              : many + " behind other mount points " + (count === 1 ? "is" : "are") + " not shown.",
            { class: "btrd-muted", "data-skipped-subvolumes": "" },
          ),
        );
      }
      paintDetail();
      const waiting = !healthState.loaded || Boolean(quota && quota.pending);
      if (!waiting) return;
      await Promise.all([
        getHealth(),
        selectedFs && !unread ? loadQuota(selectedFs) : null,
      ]);
      if (stopped || !content.isConnected) return;
      readQuota();
      keepFocus(() => {
        paintPools();
        paintBrowser();
        // Forms and pickers the user may be typing in are left alone.
        if (tab === "overview" || tab === "snapshots") paintDetail();
      });
    }
    function renderDetail(container, context) {
      if (!selected) {
        container.append(
          el(
            "p",
            "Select a subvolume to inspect snapshots and available actions.",
            "btrd-muted",
          ),
        );
        return;
      }
      const object = selected,
        fs = fsOf(object),
        filesystem = isFilesystem(object);
      const heading = el("div", undefined, { class: "btrd-detail-heading" });
      const mountpoint = fs ? fs.mountpoint : "";
      const title = object.name || "Filesystem root";
      heading.append(
        el("h2", title),
        el(
          "div",
          (filesystem ? "filesystem" : object.ro ? "snapshot" : "subvolume") +
            " · " +
            (filesystem ? mountpoint : mountpoint + "/" + object.name),
          { class: "btrd-muted" },
        ),
      );
      const badges = el("div", undefined, { class: "btrd-detail-tags" });
      badges.style.display = "flex";
      badges.style.gap = "6px";
      badges.style.flexWrap = "wrap";
      badges.style.marginTop = "6px";
      const unread = isUnread(fs);
      if (!unread)
        badges.append(
          el("span", object.ro ? "Read only" : "Writable", "btrd-tag"),
          el("span", "ID " + object.ref.subvol_id, "btrd-tag"),
        );
      if (object.protected) badges.append(el("span", "Protected", "btrd-tag"));
      if (object.protection_known === false)
        badges.append(el("span", "Protection unknown", "btrd-tag"));
      if (object.managed) badges.append(el("span", "Managed", "btrd-tag"));
      heading.append(badges);
      const tabDefs = [
        ["overview", "Overview", "overview"],
        ["properties", "Properties", "code"],
        ["snapshots", "Snapshots", "snapshot"],
        ["files", "File Manager / Diff", "files"],
        ["actions", "Actions", "actions"],
      ];
      if (unread || (isFilesystem(object) && tab === "properties"))
        tab = "overview";
      const tabs = el("nav", undefined, {
        class: "btrd-tabs",
        "aria-label": "Workspace tabs",
      });
      for (const [key, label, iconName] of tabDefs) {
        const control = button("", () => chooseTab(key), {
          "data-tab": key,
          "aria-pressed": String(tab === key),
        });
        control.append(svgIcon(iconName), el("span", label));
        if (key === "properties" && filesystem) {
          control.disabled = true;
          control.title = "Select a subvolume to change properties.";
        }
        if (unread && key !== "overview") {
          control.disabled = true;
          control.title = notChecked();
        }
        tabs.append(control);
      }
      const detailBody = el("div", undefined, { class: "btrd-detail-body" });
      detailBody.dataset.tab = tab;
      container.replaceChildren(heading, tabs, detailBody);
      if (unread) {
        // With nothing checked at all, the notice above the page says it.
        if (!nothingChecked())
          detailBody.append(uncheckedNotice(notChecked(), [fs.mountpoint]));
      } else if (tab === "overview") {
        renderDetailOverview(detailBody, object, fs, context);
        if (typeof fs.health_checked_at === "number")
          detailBody.append(
            el("p", "Health and space as of " + dateTime(fs.health_checked_at), {
              class: "btrd-muted",
              "data-health-time": true,
            }),
          );
      }
      else if (tab === "properties")
        renderDetailProperties(detailBody, object, fs);
      else if (tab === "snapshots")
        renderSnapshotsTab(detailBody, object, fs, context);
      else if (tab === "files") renderFilesTab(detailBody, object, fs);
      else if (tab === "actions") renderActionsTab(detailBody, object, fs);
      if (!unread && fs.stale) {
        const note = el("div", undefined, {
          class: "btrd-notice btrd-unchecked",
          "data-severity": "warning",
          "data-stale": true,
        });
        note.append(
          el("span", "The last check failed, so the list shown is old. " + describeCode(fs.stale.message || fs.stale.code)),
          button("Refresh", () => check([fs.mountpoint]), { class: "btrd-secondary" }),
        );
        detailBody.prepend(note);
      }
    }
    function quickActionButton(action, object, labelOverride) {
      const [label] = ACTIONS[action];
      const node = button(
        labelOverride || label,
        () => {
          if (action === "files") openSelectedFileManager(object);
          else reviewAction(action, {}, object);
        },
        { "data-action": action, class: "btrd-secondary" },
      );
      if (action === "snapshot" && isFilesystem(object)) {
        node.disabled = true;
        node.title = "Select a subvolume to take a snapshot.";
        return node;
      }
      const reason = blockReason(action, object);
      node.disabled = Boolean(reason);
      if (reason) node.title = reason;
      return node;
    }
    function latestRows(latest) {
      const made = latest && madeSeconds(latest);
      return [
        [
          "Latest snapshot",
          latest ? keptVersion(latest)?.label || latest.name : "—",
        ],
        ["Latest snapshot created", made ? dateTime(made) : "—"],
        ["Snapshot status", latest ? "Latest direct snapshot" : "No direct snapshots"],
        [
          "Snapshot age",
          made
            ? durationWords(Math.max(0, serverNow() - made))
            : "—",
        ],
      ];
    }
    // The history the Snapshots tab lists, and what was snapshotted from it.
    function successSnapshots(object, fs) {
      const direct = object.ref.uuid ? snapshotsOf(object, fs) : [];
      const children = new Map();
      for (const s of snapshotScopeFor(fs)) {
        if (!s.parent_uuid) continue;
        if (!children.has(s.parent_uuid)) children.set(s.parent_uuid, []);
        children.get(s.parent_uuid).push(s);
      }
      const descendants = new Set(direct);
      for (const s of descendants)
        for (const child of children.get(s.ref.uuid) || [])
          descendants.add(child);
      const latest =
        [...direct].sort(
          (a, b) => (madeSeconds(b) || 0) - (madeSeconds(a) || 0),
        )[0] || null;
      return { direct, descendants: [...descendants], latest };
    }
    function renderDetailOverview(host, object, fs, context) {
      const filesystem = isFilesystem(object);
      const quota = context && context.quota;
      const groups = (context && context.groups) || new Map();
      if (!filesystem) {
        const hero = el("div", undefined, { class: "btrd-dataset-hero" });
        const tags = el("div", undefined, { class: "btrd-dataset-tags" });
        tags.append(
          el(
            "span",
            object.ro ? "Read only snapshot" : "Writable subvolume",
            "btrd-tag",
          ),
        );
        if (object.parent_uuid)
          tags.append(
            el("span", "Parent UUID " + object.parent_uuid, "btrd-tag"),
          );
        const actions = el("div", undefined, { class: "btrd-buttons" });
        if (!object.ro) actions.append(quickActionButton("snapshot", object));
        actions.append(
          quickActionButton("files", object),
          button("Subvolume actions", () => chooseTab("actions"), {
            class: "btrd-secondary",
          }),
        );
        hero.append(tags, actions);
        host.append(hero);
      }
      const cards = el("div", undefined, { class: "btrd-overview-cards" });
      // Details
      const details = overviewCard("Details", "details");
      const dl = el("dl", undefined, { class: "btrd-overview-values" });
      const rows = [
        ["Name", object.name || "Filesystem root"],
        [
          "Type",
          filesystem
            ? "Filesystem"
            : object.ro
              ? "Read-only snapshot"
              : "Subvolume",
        ],
        ["Filesystem", fs ? fs.mountpoint : "—"],
        filesystem
          ? ["Mounted", fs && fs.ro ? "read only" : "writable"]
          : ["Path", fs ? fs.mountpoint + "/" + object.name : "—"],
        filesystem
          ? ["FSID", object.ref.fsid]
          : ["UUID", object.ref.uuid || "—"],
        ["Subvolume ID", object.ref.subvol_id],
      ];
      if (!filesystem) {
        const created = otimeSeconds(object);
        rows.push(
          ["Compression", compressionCell(object)],
          ...(created ? [["Created", dateTime(created)]] : []),
          ["Generation", object.generation ?? "—"],
          ["Parent UUID", object.parent_uuid || "—"],
          ["Received UUID", object.received_uuid || "—"],
          ["Read only", object.ro ? "Yes" : "No"],
        );
      }
      if (filesystem) {
        rows.push(["Read only", fs && fs.ro ? "Yes" : "No"]);
      }
      kv(dl, rows);
      details.append(dl);
      cards.append(details);
      // Space / Quota
      if (filesystem) {
        const space = overviewCard(
          "Space Management",
          "space",
        );
        renderSpaceContent(space, fs);
        cards.append(space);
        const quotaCard = overviewCard("Quota", "quota", "Qgroups");
        const qdl = el("dl", undefined, { class: "btrd-overview-values" });
        kv(qdl, [
          ["Status", quotaStatusText(quota).replace("Quota: ", "")],
          [
            "Accounting",
            quota && quota.known
              ? quota.state.enabled
                ? "Enabled"
                : "Disabled"
              : "Unknown",
          ],
          [
            "Consistency",
            quota && quota.known
              ? quota.state.rescan_running
                ? "Rescan running"
                : quota.state.consistent
                  ? "Consistent"
                  : "Inconsistent"
              : "Unknown",
          ],
        ]);
        quotaCard.append(qdl);
        const note = quotaExplain(quota);
        if (note) quotaCard.append(el("p", note, "btrd-muted"));
        const link = button(
          "Quota settings",
          () => reviewAction("quota", {}, fsObject(fs)),
          { class: "btrd-link-button" },
        );
        const held = viewOnly(fs.fsid);
        link.disabled =
          Boolean(held) ||
          !(
            inventory.capabilities &&
            inventory.capabilities.quota &&
            inventory.capabilities.quota.available
          );
        if (link.disabled)
          link.title =
            held ||
            (inventory.capabilities &&
              inventory.capabilities.quota &&
              inventory.capabilities.quota.reason) ||
            "View only";
        quotaCard.append(link);
        cards.append(quotaCard);
        const protection = overviewCard(
          "Data Protection",
          "shield",
          "Snapshots",
        );
        const snaps = successSnapshots(object, fs);
        const pdl = el("dl", undefined, { class: "btrd-overview-values" });
        kv(pdl, [
          ["Snapshots in filesystem", snapshotScopeFor(fs).length],
          [
            "Protected snapshots",
            snapshotScopeFor(fs).some((s) => s.protection_known === false)
              ? "—"
              : snapshotScopeFor(fs).filter((s) => s.protected).length,
          ],
          ...latestRows(snaps.latest),
        ]);
        protection.append(pdl);
        cards.append(protection);
      } else {
        const group = groups.get("0/" + object.ref.subvol_id);
        const space = overviewCard(
          "Space Management",
          "space",
          "Filesystem & quota",
        );
        const spaceHost = el("div", undefined, { class: "btrd-space-host" });
        space.append(spaceHost);
        // Its own size: from the qgroup, else the background count the tree shows.
        const counted = group ? null : fs?.sizes?.[object.ref.uuid];
        const ownBytes = group
          ? byteCount(group.referenced)
          : counted?.total
            ? byteCount(counted.total)
            : null;
        const own =
          ownBytes === null
            ? null
            : {
                bytes: ownBytes,
                partial: !group && Boolean(counted.partial),
                counted: !group,
                title: group
                  ? "Referenced " + group.referenced + " bytes"
                  : countedTitle(object, fs, counted),
              };
        renderSpaceSummary(
          spaceHost,
          fs,
          "Filesystem space (the whole filesystem).",
          own,
        );
        const sdl = el("dl", undefined, { class: "btrd-overview-values" });
        const refValue = group ? bytesNode(group.referenced) : "—";
        const excValue = group ? bytesNode(group.exclusive) : "—";
        const squota = quota?.state?.mode === "squota";
        kv(sdl, [
          ["Referenced", refValue],
          ["Exclusive", excValue],
          [
            "Shared",
            group && !squota
              ? bytesNode(
                  String(
                    BigInt(group.referenced) - BigInt(group.exclusive),
                  ),
                )
              : "—",
          ],
        ]);
        space.append(sdl);
        if (group)
          space.append(
            el(
              "p",
              squota
                ? "Simple quotas count the extents this subvolume allocated. They do not show what is shared with snapshots."
                : "Shared data is also used by snapshots or reflinks, so deleting this subvolume alone does not free it.",
              "btrd-muted",
            ),
          );
        const qdl = el("dl", undefined, {
          class: "btrd-overview-values btrd-quota-values",
        });
        kv(qdl, [
          ["Quota", quotaStatusText(quota).replace("Quota: ", "")],
          [
            "Accounting",
            quota && quota.known
              ? quota.state.enabled
                ? "Enabled"
                : "Disabled"
              : "Unknown",
          ],
        ]);
        space.append(qdl);
        const note =
          quotaExplain(quota) ||
          (!group ? "No qgroup counters are reported for this subvolume." : "");
        if (note) space.append(el("p", note, "btrd-muted"));
        space.append(duSection(object));
        if (group) {
          const lim = el("dl", undefined, { class: "btrd-overview-values" });
          kv(lim, [
            [
              "Referenced limit",
              group.max_referenced === null ||
              group.max_referenced === undefined
                ? "none"
                : bytesNode(group.max_referenced),
            ],
            [
              "Exclusive limit",
              group.max_exclusive === null || group.max_exclusive === undefined
                ? "none"
                : bytesNode(group.max_exclusive),
            ],
          ]);
          space.append(lim);
        }
        const link = button(
          "Quota settings",
          () => reviewAction("quota", {}, object),
          { class: "btrd-link-button" },
        );
        const qcap = inventory.capabilities && inventory.capabilities.quota;
        const held = viewOnly(object.ref.fsid);
        link.disabled = Boolean(held) || !(qcap && qcap.available);
        if (link.disabled) link.title = held || (qcap && qcap.reason) || "View only";
        space.append(link);
        cards.append(space);
        const protection = overviewCard(
          "Data Protection",
          "shield",
          "Snapshots",
        );
        const snaps = successSnapshots(object, fs);
        const pdl = el("dl", undefined, { class: "btrd-overview-values" });
        kv(pdl, [
          [
            "Director protection",
            object.protection_known === false
              ? "Unknown"
              : object.protected
                ? "Protected"
                : "Unprotected",
          ],
          [
            "Ownership",
            object.protection_known === false
              ? "Unknown"
              : object.managed
              ? "Managed" +
                (object.managed_kind ? " (" + object.managed_kind + ")" : "")
              : "External / unmanaged",
          ],
          ["Direct snapshots", snaps.direct.length],
          ["Including descendants", snaps.descendants.length],
          ...latestRows(snaps.latest),
        ]);
        protection.append(pdl);
        cards.append(protection);
        cards.append(compressionCard(object, fs));
        cards.append(usageCard(object));
      }
      host.append(cards);
      const all = el("details", undefined, { class: "btrd-all-properties" });
      all.append(el("summary", "All properties"));
      const allDl = el("dl", undefined, { class: "btrd-properties" });
      const raw = [];
      raw.push(
        ["name", object.name || "Filesystem root"],
        ["fsid", object.ref.fsid],
        ["subvol_id", object.ref.subvol_id],
        ["uuid", object.ref.uuid || "—"],
        ["ro", String(Boolean(object.ro))],
      );
      if (!filesystem) {
        for (const key of [
          "parent_uuid",
          "received_uuid",
          "generation",
          "send_transid",
          "receive_transid",
          "otime",
          "ino",
          "protected",
          "managed",
          "managed_kind",
          "definition_id",
        ])
          if (object[key] !== undefined && object[key] !== null)
            raw.push([
              key,
              typeof object[key] === "object"
                ? JSON.stringify(object[key])
                : String(object[key]),
            ]);
      }
      for (const key of ["device", "aliases", "mountpoint", "ro"])
        if (fs && fs[key] !== undefined)
          raw.push([
            "filesystem." + key,
            typeof fs[key] === "object"
              ? JSON.stringify(fs[key])
              : String(fs[key]),
          ]);
      kv(allDl, raw);
      all.append(allDl);
      host.append(all);
    }
    function spaceColor(kind) {
      return (
        {
          Data: "var(--chart-1)",
          Metadata: "var(--chart-2)",
          System: "var(--chart-3)",
          GlobalReserve: "var(--chart-4)",
          "Data+Metadata": "var(--chart-2)",
        }[kind] || "var(--chart-4)"
      );
    }
    function spaceTableNode(diagnostics) {
      if (!Array.isArray(diagnostics.spaces) || !diagnostics.spaces.length)
        return null;
      const wrap = el("div", undefined, { class: "btrd-table-wrap" });
      const table = el("table", undefined, {
        class: "btrd-table btrd-readable-table btrd-space-table",
      });
      const head = el("thead"),
        hr = el("tr");
      for (const label of ["Space", "Profile", "Allocated", "Used"]) {
        const th = el("th", label);
        th.scope = "col";
        hr.append(th);
      }
      head.append(hr);
      table.append(head);
      const tbody = el("tbody");
      for (const space of diagnostics.spaces) {
        const tr = el("tr");
        tr.append(
          el("td", space.kind || "Unknown"),
          el("td", space.profile || "single"),
        );
        const allocated = el("td", undefined, { class: "is-num" });
        allocated.append(bytesNode(space.total_bytes));
        const used = el("td", undefined, { class: "is-num" });
        used.append(bytesNode(space.used_bytes));
        tr.append(allocated, used);
        tbody.append(tr);
      }
      table.append(tbody);
      wrap.append(table);
      return wrap;
    }
    // The size of one subvolume against its filesystem: what it takes, what the rest takes, what is free.
    function ownSpaceNode(capacity, own) {
      const { used, available, total } = capacity;
      const body = el("div", undefined, { class: "btrd-space-body" });
      body.dataset.ownSpace = "";
      const mine = Math.min(own.bytes, total);
      const others = Math.max(0, Math.min(used, total) - mine);
      const share = (mine / total) * 100;
      const rest = share + (others / total) * 100;
      const percent =
        (own.partial ? "≥" : "") +
        (share > 0 && share < 1 ? "<1%" : Math.round(share) + "%");
      const otherColor = "color-mix(in srgb, var(--accent) 28%, var(--bg-subtle))";
      const ring = el("div", undefined, { class: "btrd-space-ring" });
      ring.setAttribute("role", "img");
      ring.setAttribute(
        "aria-label",
        "This subvolume takes " + percent + " of the filesystem",
      );
      ring.style.background =
        "conic-gradient(var(--accent) 0% " +
        share.toFixed(4) +
        "%, " +
        otherColor +
        " " +
        share.toFixed(4) +
        "% " +
        rest.toFixed(4) +
        "%, var(--bg-subtle) " +
        rest.toFixed(4) +
        "% 100%)";
      const inside = el("div", undefined, { class: "btrd-space-ring-center" });
      inside.append(el("strong", percent), el("span", "of filesystem"));
      ring.append(inside);
      const legend = el("div", undefined, { class: "btrd-space-legend" });
      const part = (color, label, value, title) => {
        const row = el("div", undefined, { class: "btrd-space-part" });
        const dot = el("i");
        dot.style.background = color;
        const number = el("strong");
        number.append(value);
        if (title) row.title = title;
        row.append(dot, el("span", label), number);
        legend.append(row);
      };
      const ownValue = bytesNode(own.bytes);
      part(
        "var(--accent)",
        "This subvolume",
        own.partial ? el("span", "≥" + ownValue.textContent) : ownValue,
        own.title,
      );
      part(otherColor, "Other data", bytesNode(others), "The rest of what the filesystem holds: other subvolumes, snapshots and metadata.");
      part("var(--bg-subtle)", "Available", bytesNode(available), "Free space of the whole filesystem.");
      body.append(ring, legend);
      return body;
    }
    function spaceUsageNode(diagnostics, own = null) {
      const spaces = Array.isArray(diagnostics.spaces)
        ? diagnostics.spaces
        : [];
      const capacity = diagnosticsCapacity(diagnostics);
      // A size counted from the files is before compression: larger than what the filesystem holds, it is no share.
      if (own && capacity && capacity.total > 0 && own.bytes <= capacity.used)
        return ownSpaceNode(capacity, own);
      const body = el("div", undefined, { class: "btrd-space-body" });
      let legend = null;
      if (capacity && capacity.total > 0) {
        const { used, available, total } = capacity;
        const percent = Math.round((used / total) * 100);
        const ring = el("div", undefined, { class: "btrd-space-ring" });
        ring.setAttribute("role", "img");
        ring.setAttribute(
          "aria-label",
          percent + "% used of filesystem capacity",
        );
        const parts = [];
        for (const space of spaces) {
          const value = byteCount(space.used_bytes);
          if (space.kind === "GlobalReserve" || value === null) continue;
          parts.push({ color: spaceColor(space.kind), value });
        }
        const partsTotal = parts.reduce((sum, part) => sum + part.value, 0);
        const share = used / total;
        const segments = [];
        if (partsTotal > 0) {
          let cursor = 0;
          for (const part of parts) {
            const end = Math.min(
              100,
              cursor + (part.value / partsTotal) * share * 100,
            );
            if (end > cursor)
              segments.push(
                part.color +
                  " " +
                  cursor.toFixed(4) +
                  "% " +
                  end.toFixed(4) +
                  "%",
              );
            cursor = end;
          }
          if (cursor < 100)
            segments.push(
              "var(--bg-subtle) " + cursor.toFixed(4) + "% 100%",
            );
        } else {
          const end = share * 100;
          segments.push(
            "var(--accent) 0% " + end.toFixed(4) + "%",
            "var(--bg-subtle) " + end.toFixed(4) + "% 100%",
          );
        }
        ring.style.background = "conic-gradient(" + segments.join(", ") + ")";
        const inside = el("div", undefined, {
          class: "btrd-space-ring-center",
        });
        inside.append(el("strong", percent + "%"), el("span", "Used"));
        ring.append(inside);
        body.append(ring);
        legend = el("div", undefined, { class: "btrd-space-legend" });
        const values = el("dl", undefined, {
          class: "btrd-overview-values btrd-space-values",
        });
        kv(values, [
          ["Used", bytesNode(used)],
          ["Available", bytesNode(available)],
        ]);
        legend.append(values);
      } else if (capacity && capacity.total === null) {
        legend = el("div", undefined, { class: "btrd-space-legend" });
        const values = el("dl", undefined, { class: "btrd-overview-values btrd-space-values" });
        kv(values, [
          ["Used", bytesNode(capacity.used)],
          ["Available", "Unknown"],
        ]);
        legend.append(values);
      }
      if (spaces.length) {
        if (!legend) {
          legend = el("div", undefined, { class: "btrd-space-legend" });
        }
        for (const space of spaces) {
          const row = el("div", undefined, { class: "btrd-space-part" });
          const dot = el("i");
          dot.style.background = spaceColor(space.kind);
          const value = el("strong");
          value.append(bytesNode(space.used_bytes));
          const totalBytes = Number(space.total_bytes),
            usedBytes = Number(space.used_bytes);
          const tooltip =
            (Number.isFinite(totalBytes)
              ? "Allocated " + totalBytes + " bytes"
              : "") +
            (Number.isFinite(usedBytes)
              ? (Number.isFinite(totalBytes) ? " · " : "") +
                usedBytes +
                " bytes used"
              : "");
          if (tooltip) row.title = tooltip;
          row.append(
            dot,
            el(
              "span",
              (space.kind || "Unknown") +
                (space.profile ? " · " + space.profile : ""),
            ),
            value,
          );
          legend.append(row);
        }
      }
      if (legend) body.append(legend);
      else
        body.append(
          el("p", "Space information is unavailable.", "btrd-muted"),
        );
      return body;
    }
    /** Per-device allocation, free estimate and pending deletion from btrfs-progs; unknown is never shown as zero. */
    function appendSpaceDetails(container, diagnostics) {
      const usage = diagnostics.usage;
      if (!usage) return;
      // With copies or parity a raw byte is not a byte of data.
      const raw = (diagnostics.spaces || []).some(
        (space) =>
          space.kind !== "GlobalReserve" &&
          /^(DUP|RAID1|RAID5|RAID6)/.test(space.profile),
      )
        ? " (raw, all devices)"
        : "";
      const rows = Array.isArray(usage.devices) ? usage.devices : [];
      if (rows.length) {
        const kinds = ["Data", "Metadata", "System", "Data+Metadata"].filter(
          (kind) =>
            rows.some((row) => row.kinds.some((part) => part.kind === kind)),
        );
        const wrap = el("div", undefined, { class: "btrd-table-wrap" });
        const table = el("table", undefined, {
          class: "btrd-table btrd-readable-table btrd-usage-table",
          "aria-label": "Allocation by device",
        });
        const head = el("tr");
        for (const label of ["Device", ...kinds, "Unallocated", "Size"]) {
          const th = el("th", label);
          th.scope = "col";
          head.append(th);
        }
        const thead = el("thead"),
          tbody = el("tbody");
        thead.append(head);
        table.append(thead, tbody);
        for (const row of rows) {
          const tr = el("tr");
          tr.append(el("td", row.path || "Device " + row.devid));
          for (const kind of kinds) {
            const cell = el("td", undefined, { class: "is-num" });
            const parts = row.kinds.filter((part) => part.kind === kind);
            for (const part of parts) {
              const line = el("span", undefined, { class: "btrd-usage-part" });
              line.append(bytesNode(part.bytes), " " + part.profile);
              cell.append(line);
            }
            if (!parts.length) cell.textContent = "—";
            tr.append(cell);
          }
          const free = el("td", undefined, { class: "is-num" });
          free.append(bytesNode(row.unallocated));
          const size = el("td", undefined, { class: "is-num" });
          const device = (diagnostics.devices || []).find(
            (item) => String(item.devid) === String(row.devid),
          );
          if (device) size.append(bytesNode(device.total_bytes));
          else size.textContent = "—";
          tr.append(free, size);
          tbody.append(tr);
        }
        wrap.append(table);
        container.append(el("h4", "Allocation by device" + raw), wrap);
        // The table needs the whole row; a half-width card would cut columns off.
        container.classList.add("btrd-space-wide");
      } else if (usage.devices_reason)
        container.append(
          el("h4", "Allocation by device"),
          el("p", "Unknown — " + usage.devices_reason, "btrd-muted"),
        );
      const list = el("dl", undefined, {
        class: "btrd-overview-values btrd-usage-values",
      });
      const values = [];
      const overall = usage.overall;
      if (overall) {
        const free = el("span");
        const available = availableBytes(diagnostics);
        free.append(bytesNode(available));
        if (overall.free_min && byteCount(overall.free_min) <= byteCount(available)) {
          free.append(" (at least ");
          free.append(bytesNode(overall.free_min));
          free.append(")");
        }
        const reserve = el("span");
        reserve.append(bytesNode(overall.global_reserve));
        if (overall.global_reserve_used !== null) {
          reserve.append(", used ");
          reserve.append(bytesNode(overall.global_reserve_used));
        }
        values.push(
          ["Free (estimated)", free],
          ["Unallocated" + raw, bytesNode(overall.device_unallocated)],
          ["Global reserve", reserve],
        );
      } else if (usage.overall_reason)
        values.push(["Free (estimated)", "Unknown — " + usage.overall_reason]);
      const pending = usage.pending_deletion;
      values.push([
        "Awaiting cleanup",
        typeof pending !== "number"
          ? "Unknown" +
            (usage.pending_deletion_reason
              ? " — " + usage.pending_deletion_reason
              : "")
          : pending
            ? pending + " " + plural(pending, "deleted subvolume")
            : "None",
      ]);
      kv(list, values);
      container.append(list);
      if (pending > 0)
        container.append(
          el(
            "p",
            "Deleted subvolumes release their space in the background. Free space keeps growing until the Btrfs cleaner finishes.",
            "btrd-muted",
          ),
        );
      container.append(
        el(
          "p",
          "Btrfs also applies reference changes with a delay (delayed refs), so free space can lag behind a deletion or a rewrite for a while, even when nothing is listed as awaiting cleanup.",
          "btrd-muted",
        ),
      );
    }
    /** `btrfs filesystem du -s` of one subvolume. It reads every extent, so only on request. */
    function duSection(object) {
      const section = el("div");
      const body = el("div", undefined, { class: "btrd-space-du" });
      const key = object.ref.fsid + ":" + object.ref.uuid;
      const count = button(
        "Count shared data",
        async () => {
          const cache = duCache;
          cache.set(key, { loading: true });
          draw();
          try {
            const data = await api("space_du", { ref: object.ref });
            cache.set(key, { data });
          } catch (error) {
            cache.set(key, {
              error: describeCode((error && error.message) || "UNKNOWN"),
            });
          }
          if (cache === duCache) render();
        },
        "btrd-button",
      );
      count.dataset.spaceDu = "true";
      const draw = () => {
        const entry = duCache.get(key);
        body.replaceChildren();
        count.disabled = entry?.loading === true;
        if (!entry) return;
        if (entry.loading)
          body.append(el("p", "Counting extents…", "btrd-muted"));
        else if (entry.error)
          body.append(el("p", entry.error, { class: "btrd-error" }));
        else if (entry.data.reason)
          body.append(el("p", "Unknown — " + entry.data.reason, "btrd-muted"));
        else {
          const list = el("dl", undefined, { class: "btrd-overview-values" });
          kv(list, [
            ["Total", bytesNode(entry.data.total)],
            ["Exclusive", bytesNode(entry.data.exclusive)],
            ["Shared, counted once", bytesNode(entry.data.set_shared)],
          ]);
          body.append(
            list,
            el(
              "p",
              "Counted by btrfs filesystem du. Nested subvolumes are included; data shared inside this subvolume is not exclusive." +
                (entry.data.partial ? " Some files could not be read." : ""),
              "btrd-muted",
            ),
          );
        }
      };
      draw();
      section.append(
        count,
        el(
          "p",
          "Reads the extent records of every file, which can wake a sleeping disk. Compressed data counts with its uncompressed size.",
          "btrd-muted",
        ),
        body,
      );
      return section;
    }
    /** "Usage" of ZFS Director: who refers to this subvolume. Read on request, resolving paths can wake a disk. */
    function compressionCard(object, fs) {
      const card = overviewCard("Compression", "details", "New and existing data");
      const body = el("div", undefined, { class: "btrd-compression-measure" });
      const key = object.ref.fsid + ":" + object.ref.uuid;
      const named = (algorithm, level) => algorithm + (level ? ":" + level : "");
      const list = el("dl", undefined, { class: "btrd-overview-values" });
      const property = object.compression_property;
      const effective = object.compression_effective;
      const mount = fs?.compression_mount;
      let result = object.ro ? "Read-only: no new data" : "Refresh to read";
      if (effective)
        result =
          effective.algorithm === "none"
            ? effective.source === "nocow"
              ? "Not compressed (nodatacow or nodatasum mount)"
              : effective.source === "nocow-flag"
                ? "Not compressed (NOCOW flag, chattr +C)"
                : effective.source === "nocompress"
                  ? "Not compressed (no-compression flag, chattr +m)"
                  : "Not compressed (property)"
            : named(effective.algorithm, effective.level) +
              (effective.source === "property"
                ? " (from property"
                : " (from mount option") +
              (effective.forced ? ", forced)" : ")");
      kv(list, [
        [
          "Property",
          property === undefined
            ? compressionCell(object)
            : property === ""
              ? "Not set"
              : property === "no" || property === "none"
                ? "none (do not compress)"
                : property,
        ],
        [
          "Mount option",
          mount === undefined
            ? "Refresh to read"
            : mount
              ? (mount.force ? "compress-force=" : "compress=") +
                named(mount.algorithm, mount.level)
              : "Not set",
        ],
        ["New data", result],
      ]);
      const draw = () => {
        const entry = compressionCache.get(key);
        body.replaceChildren();
        measure.disabled = entry?.loading === true;
        if (!entry) return;
        if (entry.loading) {
          body.append(el("p", "Reading file extents…", "btrd-muted"));
          return;
        }
        if (entry.error) {
          body.append(el("p", entry.error, { class: "btrd-error" }));
          return;
        }
        const data = entry.data;
        const total = BigInt(data.data_bytes);
        const share = (value) =>
          total
            ? bytes(value) + " (" + (BigInt(value) * 100n) / total + "%)"
            : bytes(value);
        const values = el("dl", undefined, { class: "btrd-overview-values" });
        kv(values, [
          ["Files checked", data.files],
          ["Data checked", bytes(data.data_bytes)],
          ["Stored compressed", share(data.compressed_bytes)],
          ["Shared", share(data.shared_bytes)],
        ]);
        body.append(values);
        const limits = [];
        if (data.truncated)
          limits.push("The bounded scan reached its limit; the rest was not checked.");
        if (data.skipped_nested)
          limits.push("Nested subvolumes are not included.");
        if (data.unreadable_entries)
          limits.push(data.unreadable_entries + " entries could not be read.");
        limits.push(
          "Sizes are of the data before compression; the space saved is not measured.",
        );
        body.append(el("p", limits.join(" "), "btrd-muted"));
      };
      const measure = button(
        "Measure existing data",
        async () => {
          const cache = compressionCache;
          cache.set(key, { loading: true });
          draw();
          try {
            cache.set(key, {
              data: await api("compression_probe", { ref: object.ref }),
            });
          } catch (error) {
            cache.set(key, {
              error: describeCode((error && error.message) || "UNKNOWN"),
            });
          }
          if (cache === compressionCache) render();
        },
        { class: "btrd-link-button", "data-compression-measure": true },
      );
      draw();
      card.append(
        list,
        el(
          "p",
          "The mount option and the property do not change existing data. Folders and files inside can carry their own property; NOCOW data is never compressed.",
          "btrd-muted",
        ),
        body,
        measure,
      );
      return card;
    }
    function usageCard(object) {
      const card = overviewCard("Usage", "details", "Read-only summary");
      const body = el("div", undefined, { class: "btrd-usage-services" });
      const key = object.ref.fsid + ":" + object.ref.uuid;
      const services = [
        ["smb", "SMB", "/Shares"],
        ["nfs", "NFS", "/Shares"],
        ["docker", "Docker", "/Docker"],
        ["vm", "VM", "/VMs"],
      ];
      const state = (value) =>
        value?.status === "unavailable"
          ? "Not available"
          : value?.status === "error"
            ? "Error"
            : "Unknown";
      const summary = (value) =>
        value?.status === "known" && Array.isArray(value.entries)
          ? value.entries.length
            ? value.entries.length +
              " configured " +
              plural(value.entries.length, "use")
            : "No configured use found"
          : state(value);
      const draw = () => {
        const entry = usageCache.get(key);
        body.replaceChildren();
        check.disabled = entry?.loading === true;
        if (!entry) return;
        if (entry.loading) {
          body.append(
            el("p", "Reading service configuration…", "btrd-muted"),
          );
          return;
        }
        if (entry.error) {
          body.append(el("p", entry.error, { class: "btrd-error" }));
          return;
        }
        const list = el("dl", undefined, { class: "btrd-overview-values" });
        kv(
          list,
          services.map(([name, label]) => [label, summary(entry.data[name])]),
        );
        body.append(list);
        for (const [name, label, page] of services) {
          const value = entry.data[name];
          if (!value) continue;
          if (value.reason)
            body.append(el("p", label + ": " + value.reason, "btrd-muted"));
          if (!Array.isArray(value.entries) || !value.entries.length) continue;
          const references = el("ul", undefined, {
            class: "btrd-usage-references",
          });
          for (const row of value.entries)
            references.append(
              el(
                "li",
                label +
                  ": " +
                  row.name +
                  (row.state ? " (" + row.state + ")" : "") +
                  " · " +
                  row.path +
                  (row.destination ? " → " + row.destination : "") +
                  (row.configured_path
                    ? " · Configured: " + row.configured_path
                    : "") +
                  (row.evidence === "verified_user_share_location"
                    ? " · Verified user-share location"
                    : row.evidence === "parent_folder"
                      ? " · Through a parent folder"
                      : ""),
              ),
            );
          const open = el("a", "Open " + label);
          open.href = page;
          body.append(references, open);
        }
        body.append(
          el(
            "p",
            "Configured service paths do not prove active I/O. Unresolved paths are shown as unknown.",
            "btrd-muted",
          ),
        );
      };
      const check = button(
        "Check usage",
        async () => {
          const cache = usageCache;
          cache.set(key, { loading: true });
          draw();
          try {
            cache.set(key, {
              data: await api("usage", { ref: object.ref }),
            });
          } catch (error) {
            cache.set(key, {
              error: describeCode((error && error.message) || "UNKNOWN"),
            });
          }
          if (cache === usageCache) render();
        },
        { class: "btrd-link-button", "data-usage-check": true },
      );
      draw();
      card.append(body, check);
      return card;
    }
    function renderSpaceSummary(container, fs, caption = "", own = null) {
      if (caption && !own)
        container.append(
          el("p", caption, "btrd-muted btrd-space-caption"),
        );
      container.append(el("p", "Reading native diagnostics…", "btrd-muted"));
      diagnosticsFor(fs).then((diagnostics) => {
        if (!container.isConnected) return;
        for (const node of container.querySelectorAll("p.btrd-muted"))
          if (node.textContent === "Reading native diagnostics…") node.remove();
        if (!diagnostics || diagnostics.error) {
          container.append(
            el(
              "p",
              diagnostics &&
                diagnostics.error &&
                typeof diagnostics.error === "string" &&
                !diagnostics.error.startsWith("DIAGNOSTICS")
                ? diagnostics.reason || diagnostics.error
                : (diagnostics && diagnostics.reason) ||
                    "Space details unknown",
              "btrd-muted",
            ),
          );
          return;
        }
        if (
          diagnostics.health === "unknown" &&
          !Array.isArray(diagnostics.spaces) &&
          !Array.isArray(diagnostics.devices)
        ) {
          container.append(el("p", "Space details unknown", "btrd-muted"));
          return;
        }
        const capacity = diagnosticsCapacity(diagnostics);
        const shared = own && capacity?.total > 0 && own.bytes <= capacity.used;
        if (own && !shared)
          container.append(
            el("p", caption, "btrd-muted btrd-space-caption"),
          );
        container.append(spaceUsageNode(diagnostics, own));
        if (own && !shared) {
          const line = el(
            "p",
            "Files of this subvolume: " +
              (own.partial ? "≥" : "") +
              bytes(own.bytes) +
              (own.counted ? ", before compression." : "."),
            "btrd-muted",
          );
          line.dataset.ownSize = "";
          container.append(line);
        } else if (own?.counted) {
          container.append(
            el(
              "p",
              "The size of this subvolume is counted from its files, before compression, so the share is approximate.",
              "btrd-muted",
            ),
          );
        }
      });
    }
    function renderSpaceContent(container, fs) {
      container.append(el("p", "Reading native diagnostics…", "btrd-muted"));
      diagnosticsFor(fs).then((diagnostics) => {
        if (!container.isConnected) return;
        const loading = container.querySelector("p.btrd-muted");
        if (loading) loading.remove();
        if (!diagnostics || diagnostics.error) {
          container.append(
            el(
              "p",
              diagnostics &&
                diagnostics.error &&
                typeof diagnostics.error === "string" &&
                !diagnostics.error.startsWith("DIAGNOSTICS")
                ? diagnostics.reason || diagnostics.error
                : (diagnostics && diagnostics.reason) ||
                    "Space details unknown",
              "btrd-muted",
            ),
          );
          return;
        }
        if (
          diagnostics.health === "unknown" &&
          !Array.isArray(diagnostics.spaces) &&
          !Array.isArray(diagnostics.devices)
        ) {
          container.append(el("p", "Space details unknown", "btrd-muted"));
          return;
        }
        container.append(spaceUsageNode(diagnostics));
        appendSpaceDetails(container, diagnostics);
        if (typeof diagnostics.readonly === "boolean")
          container.append(
            el(
              "p",
              diagnostics.readonly ? "Mounted read only" : "Mounted writable",
              "btrd-muted",
            ),
          );
        if (diagnostics.space_note)
          container.append(el("p", diagnostics.space_note, "btrd-muted"));
        for (const device of diagnostics.devices || []) {
          let line = "Device " + device.devid;
          if (deviceMissing(device)) line += " · MISSING";
          line += deviceUsageText(device);
          line += " · " + deviceErrorsText(device);
          container.append(el("p", line, "btrd-device-line"));
        }
      });
    }
    function renderDetailProperties(host, object, fs) {
      host.append(el("h3", "Properties"));
      const dl = el("dl", undefined, { class: "btrd-properties" });
      const created = otimeSeconds(object);
      const filesystem = isFilesystem(object);
      const rows = [
        ["Name", object.name || "Filesystem root"],
        ["UUID", object.ref.uuid || "—"],
        ["Subvolume ID", object.ref.subvol_id],
        ...(filesystem ? [] : [["Compression", compressionCell(object)]]),
        ...(created ? [["Created", dateTime(created)]] : []),
        ["Generation", object.generation ?? "—"],
        ["Parent UUID", object.parent_uuid || "—"],
        ["Received UUID", object.received_uuid || "—"],
        ["Read only", object.ro ? "Yes" : "No"],
        ["Path", fs ? fs.mountpoint + "/" + object.name : "—"],
      ];
      kv(dl, rows);
      host.append(dl);
      const capability = cap("properties");
      const change = button(
        "Change property…",
        () => reviewAction("properties", {}, object),
        { class: "btrd-secondary", "data-action": "properties" },
      );
      const held = viewOnly(object.ref.fsid);
      change.disabled = Boolean(held) || !capability.available;
      if (change.disabled)
        change.title = held || capability.reason || "Not available on this server";
      host.append(change);
      if (change.disabled && change.title)
        host.append(el("p", change.title, "btrd-muted"));
    }
    function renderFilesTab(host, object, fs) {
      host.append(
        el("h3", "Snapshot File Manager / Diff"),
        el(
          "p",
          "Choose a snapshot to browse files, compare changes, prepare a ZIP or review a restore.",
          "btrd-muted",
        ),
      );
      const choices = snapshotScopeFor(fs);
      const entry = el("div", undefined, { class: "btrd-file-entry" });
      const label = el("label");
      const select = el("select", undefined, {
        "aria-label": "Snapshot to browse",
      });
      const empty = el("option", "Choose snapshot", { value: "" });
      select.append(empty);
      for (const snap of choices) {
        const option = el("option", snap.name, { value: snap.ref.uuid });
        select.append(option);
      }
      if (object.ro && choices.some((s) => s.ref.uuid === object.ref.uuid))
        select.value = object.ref.uuid;
      label.append(el("span", "Snapshot"), select);
      const open = button(
        "Open File Manager / Diff",
        () => {
          const snap = choices.find((s) => s.ref.uuid === select.value);
          if (snap) openFileManager(snap);
        },
        { "data-open-file-manager": "" },
      );
      open.disabled =
        !select.value ||
        !(
          inventory.capabilities &&
          inventory.capabilities.readfile &&
          inventory.capabilities.readfile.available
        );
      select.addEventListener("change", () => {
        open.disabled =
          !select.value ||
          !(
            inventory.capabilities &&
            inventory.capabilities.readfile &&
            inventory.capabilities.readfile.available
          );
      });
      entry.append(label, open);
      host.append(entry);
      if (!choices.length)
        host.append(
          el(
            "p",
            "No read-only snapshots are available in this filesystem. Create one from Snapshots or Actions.",
            "btrd-notice",
          ),
        );
    }
    // Only the protection change that can happen is offered; unknown state keeps
    // Protect, disabled with its reason.
    function protectionApplies(action, object) {
      if (action !== "protect" && action !== "unprotect") return true;
      const held = object.protection_known !== false && Boolean(object.protected);
      return (action === "unprotect") === held;
    }
    function actionSections(bar, standard, destructive) {
      if (standard.childElementCount) {
        const section = el("section", undefined, {
          class: "btrd-action-section",
        });
        section.append(
          el("h3", "Actions", "btrd-action-section-title"),
          standard,
        );
        bar.append(section);
      }
      if (destructive.childElementCount) {
        const section = el("section", undefined, {
          class: "btrd-action-section btrd-action-danger-section",
        });
        section.append(
          el("h3", "Danger zone", "btrd-action-section-title"),
          el(
            "p",
            "Destructive operations. Review the exact preview before confirming.",
            "btrd-action-section-note",
          ),
          destructive,
        );
        bar.append(section);
      }
    }
    function renderActionsTab(host, object, fs) {
      const filesystem = isFilesystem(object);
      const bar = el("div", undefined, { class: "btrd-actions" });
      const standard = el("div", undefined, { class: "btrd-action-group" });
      const destructive = el("div", undefined, { class: "btrd-action-group" });
      const order = [
        "snapshot",
        "create",
        "clone",
        "rename",
        "protect",
        "unprotect",
        "properties",
        "defrag",
        "acl",
        "quota",
        "delete",
        "rollback",
      ];
      const allowed = filesystem
        ? ["create", "quota"]
        : order.filter(
            (action) =>
              !["archive", "restore", "delete", "rollback"].includes(action) &&
              !(object.ro && ["snapshot", "create", "defrag"].includes(action)) &&
              protectionApplies(action, object),
          );
      const addItem = (action, group) => {
        const [label, , staticHelp] = ACTIONS[action];
        const help = staticHelp;
        const message = blockReason(action, object);
        const disabled = Boolean(message);
        const control = button(
          "",
          () => reviewAction(action, {}, object),
          {
            "data-action": action,
            "aria-description": message || help,
            title: label + " — " + (message || help),
            class: "btrd-action-label-button",
          },
        );
        control.append(
          svgIcon(
            action === "snapshot" ? "camera" : action,
            "btrd-action-svg",
          ),
          el("span", label, "btrd-action-name"),
        );
        control.dataset.description = help;
        if (DANGER_ACTIONS.includes(action))
          control.classList.add("btrd-danger");
        control.disabled = disabled;
        const item = el("div", undefined, { class: "btrd-action-item" });
        item.append(control);
        if (disabled && message) item.append(reasonLine(message));
        group.append(item);
      };
      for (const action of allowed) addItem(action, standard);
      const listed = folderListings.has(folderKey(object));
      const label = listed ? "Hide folders in tree" : "Show folders in tree";
      const foldersHelp = listed
        ? "Use when you want to hide ordinary directories from the list; files are kept."
        : "Lists the ordinary folders inside this subvolume in the subvolume tree.";
      const folders = button("", () => toggleFolders(object), {
        title: label + " — " + foldersHelp,
        "aria-description": foldersHelp,
        class: "btrd-action-label-button",
      });
      folders.dataset.description = foldersHelp;
      folders.append(
        svgIcon(listed ? "hidefolders" : "showfolders", "btrd-action-svg"),
        el("span", label, "btrd-action-name"),
      );
      const folderItem = el("div", undefined, { class: "btrd-action-item" });
      folderItem.append(folders);
      standard.append(folderItem);
      for (const action of DANGER_ACTIONS)
        if (!filesystem) addItem(action, destructive);
      actionSections(bar, standard, destructive);
      host.append(bar);
      if (allViewOnly())
        host.append(
          el(
            "p",
            "View only — incomplete native evidence. Refresh before making changes.",
            "btrd-notice",
          ),
        );
    }
    // ---------- Snapshots tab ----------
    function snapshotRetentionLabel(object, definitions) {
      const state =
        object.protection_known === false
          ? "Protection unknown"
          : [
              object.protected ? "Protected" : "Unprotected",
              object.managed ? "Managed" : "External",
            ].join(" · ");
      let owner = null;
      if (object.definition_id)
        owner = (definitions || []).find((d) => d.id === object.definition_id);
      const retention =
        "Retention: " +
        (owner
          ? owner.name
          : object.definition_id
            ? object.definition_id
            : "None");
      return [state, retention];
    }
    // ---------- snapshot Operations menu ----------
    function hideOperations() {
      const menu = operationMenus.get(openSnapshot);
      if (!menu) return;
      if (menu.list.matches?.("[popover]") && menu.list.hidePopover)
        try {
          menu.list.hidePopover();
        } catch {}
      menu.operations.open = false;
      menu.trigger.setAttribute("aria-expanded", "false");
    }
    function closeOperations() {
      hideOperations();
      openSnapshot = null;
    }
    // Over the page, below the button or above it where there is more room.
    function placeOperations() {
      const menu = operationMenus.get(openSnapshot);
      if (!menu?.trigger.isConnected) return;
      const { trigger, list } = menu,
        anchor = trigger.getBoundingClientRect();
      const width = Math.min(210, win.innerWidth - 16),
        height = win.innerHeight;
      list.style.width = width + "px";
      list.style.maxHeight = "none";
      const natural = list.getBoundingClientRect().height;
      const below = Math.max(0, height - Math.max(8, anchor.bottom + 5) - 8);
      const above = Math.max(0, Math.min(height - 8, anchor.top - 5) - 8);
      const downward = below >= natural || below >= above;
      const available = Math.max(40, downward ? below : above),
        actual = Math.min(natural, available);
      list.style.maxHeight = actual + "px";
      list.style.left =
        Math.max(8, Math.min(anchor.right - width, win.innerWidth - width - 8)) +
        "px";
      const top = downward ? anchor.bottom + 5 : anchor.top - 5 - actual;
      list.style.top = Math.max(8, Math.min(top, height - actual - 8)) + "px";
    }
    function showOperations(uuid) {
      hideOperations();
      const menu = operationMenus.get(uuid);
      openSnapshot = menu ? uuid : null;
      if (!menu) return;
      menu.operations.open = true;
      menu.trigger.setAttribute("aria-expanded", "true");
      if (menu.list.showPopover)
        try {
          menu.list.showPopover();
        } catch {}
      placeOperations();
    }
    // Before a redraw removes the open menu: where the focus inside it was.
    function noteOperationsFocus() {
      const menu = operationMenus.get(openSnapshot);
      if (menu?.operations.isConnected)
        operationsFocus = menu.operations.contains(doc.activeElement)
          ? doc.activeElement.dataset.snapshotAction || "trigger"
          : null;
    }
    function reopenOperations() {
      const focus = operationsFocus;
      operationsFocus = null;
      showOperations(openSnapshot);
      const menu = operationMenus.get(openSnapshot);
      if (!menu || !focus) return;
      (
        [...menu.list.querySelectorAll("button:enabled")].find(
          (item) => item.dataset.snapshotAction === focus,
        ) || menu.trigger
      ).focus({ preventScroll: true });
    }
    function snapshotOperations(snapshot, fs, fmButton) {
      const uuid = snapshot.ref.uuid,
        name = snapshot.name || "";
      const operations = el("details", undefined, {
        class: "btrd-operations",
      });
      const trigger = el("summary", "Operations", {
        role: "button",
        "aria-expanded": "false",
        "aria-label": "Operations",
        "aria-haspopup": "true",
        "aria-description": "Snapshot operations for " + name,
        "data-operations": uuid,
      });
      const list = el("div", undefined, {
        class: "btrd-operation-list",
        role: "group",
        "aria-label": "Operations for " + name,
      });
      // In the top layer; without popovers the list stays in place in the page.
      if (win.HTMLElement.prototype.showPopover)
        list.setAttribute("popover", "manual");
      const target = rollbackTarget(snapshot, fs);
      for (const [label, action, symbol] of SNAPSHOT_OPERATIONS) {
        if (!protectionApplies(action, snapshot)) continue;
        const reason =
          action === "files"
            ? fmButton.disabled
              ? fmButton.title
              : ""
            : action !== "rollback"
              ? blockReason(action, snapshot)
              : target
                ? blockReason(action, target)
                : "The subvolume of this snapshot was not found.";
        const help = ACTIONS[action][2];
        const icon = el("span", symbol, {
          class: "btrd-operation-icon",
          "aria-hidden": "true",
        });
        const item = button(
          [icon, label],
          () => {
            closeOperations();
            // The dialog gives the focus back to this button.
            trigger.focus({ preventScroll: true });
            if (action === "files") openFileManager(snapshot);
            else if (action === "rollback")
              openRollbackDialog(target, snapshot);
            else reviewAction(action, {}, snapshot);
          },
          {
            class: DANGER_ACTIONS.includes(action) ? "btrd-danger" : "",
            title: reason || help + "\nTarget: " + name,
            "aria-description": reason || help,
            "data-snapshot-action": action,
          },
        );
        item.disabled = Boolean(reason);
        list.append(item);
      }
      operations.append(trigger, list);
      operationMenus.set(uuid, { operations, trigger, list });
      trigger.addEventListener("click", (event) => {
        event.preventDefault();
        if (openSnapshot === uuid) closeOperations();
        else showOperations(uuid);
      });
      operations.addEventListener("keydown", (event) => {
        const items = [...list.querySelectorAll("button:enabled")];
        if (event.key === "Tab")
          win.setTimeout(() => {
            if (
              openSnapshot === uuid &&
              operations.isConnected &&
              !operations.contains(doc.activeElement)
            )
              closeOperations();
          });
        if (event.key === "Escape" && operations.open) {
          // Only the menu closes, not the large window behind it.
          event.preventDefault();
          event.stopPropagation();
          closeOperations();
          trigger.focus({ preventScroll: true });
        } else if (
          ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) &&
          items.length
        ) {
          event.preventDefault();
          if (!operations.open) showOperations(uuid);
          const index = items.indexOf(doc.activeElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : event.key === "ArrowDown"
                  ? (index + 1) % items.length
                  : index < 0
                    ? items.length - 1
                    : (index - 1 + items.length) % items.length;
          items[next].focus({ preventScroll: true });
        }
      });
      return operations;
    }
    // ---------- rollback ----------
    function blockerLines(rows) {
      const using = {
        cwd: "working folder",
        root: "runs inside it",
        open_file: "open file",
        map: "mapped file",
      };
      const groups = new Map();
      for (const item of rows) {
        // The folder check names the path "path".
        const row = { ...item, detail: item.detail ?? item.path };
        const key = [row.kind, row.name, row.pid].join("\u0000");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      return [...groups.values()].map((group) => {
        const { kind, name, detail, pid, command, container } = group[0];
        const more =
          group.length > 1 ? " and " + (group.length - 1) + " more" : "";
        const who = container
          ? "Container " +
            container +
            (pid ? " (" + (command || "process") + ", PID " + pid + ")" : "")
          : pid
            ? name + ", PID " + pid
            : name;
        const inside = "Nested subvolume " + name;
        // Samba and NFS serve other computers: stopping them would cut off every share.
        const quit =
          /^(smbd([[-]|$)|nfsd$)/.test(command || "")
            ? "close this network folder on the computers that use it."
            : "";
        if (using[kind])
          return (
            who +
            " (" +
            using[kind] +
            ": " +
            detail +
            more +
            ") — " +
            (container
              ? "stop the container."
              : quit ||
                (kind === "cwd"
                  ? "leave that folder or stop the process."
                  : "stop the program."))
          );
        const text = {
          bind_mount:
            (name === "host" ? "Also mounted" : who + " has it mounted") +
            " at " +
            detail +
            more +
            (name === "host"
              ? " — unmount it."
              : container
                ? " — stop the container."
                : " — " + (quit || "stop the program.")),
          nested_mount:
            "Something is mounted inside it at " + detail + " — unmount it.",
          loop_device:
            detail +
            " is in use as a disk image (" +
            name +
            ") — stop the VM or service that uses it.",
          swap_file: detail + " is an active swap file — turn swap off.",
          scan_incomplete:
            "Not everything that could use it was checked (" +
            detail +
            ") — check again.",
          nested_readonly:
            inside +
            " is read-only and cannot be carried over (" +
            detail +
            ") — move it out of this subvolume first.",
          nested_target:
            inside +
            " cannot be carried over (" +
            detail +
            ") — choose another snapshot or move it out first.",
          job: "A job is using it (" + name + ") — wait until it finishes.",
          unfinished_rollback:
            detail +
            " (job " +
            name +
            ") — finish it first with Review recovery in Jobs.",
          reference:
            "Another task still needs it (" +
            detail +
            ": " +
            name +
            ") — release it in Jobs.",
          top_level:
            "The top level of a filesystem cannot be rolled back — choose a subvolume.",
          cross_filesystem:
            "The snapshot is on another filesystem — choose a snapshot from this one.",
          same_object:
            "This is the current version itself — choose a snapshot.",
          mount_root:
            "This subvolume is mounted on its own — unmount it first.",
          snapshot_writable:
            "The chosen snapshot is writable — choose a read-only one.",
          source_readonly:
            "This subvolume is read-only — make it writable in Properties first.",
          protected: "This subvolume is protected — choose Unprotect first.",
          read_only: name + " is read-only — make it writable first.",
          metadata_space:
            name +
            " has too little free space for metadata — free some space first.",
        }[kind];
        return text || name + ": " + detail + " — resolve this, then check again.";
      });
    }
    // What stands in the way, for rollback, folder actions and subvolume delete.
    function blockerBox(rows, subject = "subvolume", verb = "Rollback") {
      const inUse = rows.every((row) =>
        ["cwd", "root", "open_file", "map", "bind_mount"].includes(row.kind),
      );
      const box = el("div", undefined, { class: "btrd-error", role: "alert" });
      const list = el("ul", undefined, { class: "btrd-rollback-list" });
      for (const line of blockerLines(rows)) list.append(el("li", line));
      box.append(
        el(
          "p",
          !rows.length
            ? verb + " is not possible right now. Check again."
            : inUse
              ? "This " +
                subject +
                " is in use. Stop these first, then check again:"
              : verb + " is not possible yet. Resolve these, then check again:",
        ),
        list,
      );
      return box;
    }
    // The request of the backend written after this dialog:
    // {action, ref, snapshot_uuid, processes: [{pid, start}]} → {succeeded: [sentence], failed: [sentence]}.
    function stopProcesses(payload, processes) {
      return api("stop_processes", {
        ...payload,
        processes: processes.map(({ pid, start }) => ({ pid, start })),
      });
    }
    // "Stop N processes" with the confirmation of ZFS Director. `guard()` is taken before the
    // request and says afterwards whether the dialog still shows the answer the list came from.
    function stopControl({ processes, payload, host, guard, done }) {
      const node = button(
        "Stop " +
          (processes.length === 1
            ? "1 process"
            : processes.length + " processes"),
        () => {
          const panel = el("section", undefined, {
            class: "btrd-rollback-stop",
          });
          panel.append(
            el("h4", "Stop processes?"),
            el(
              "p",
              "These will be closed (SIGTERM). Unsaved work in them is lost.",
            ),
          );
          for (const row of processes)
            panel.append(el("p", row.command + " · PID " + row.pid));
          const actions = el("div", undefined, { class: "btrd-buttons" });
          const cancel = button(
            "Cancel",
            () => {
              panel.remove();
              node.hidden = false;
              node.focus({ preventScroll: true });
            },
            { class: "btrd-secondary" },
          );
          const confirm = button(
            "Stop processes",
            async () => {
              const current = guard();
              confirm.disabled = cancel.disabled = true;
              panel.querySelector(".btrd-error")?.remove();
              const progress = el("p", "Stopping…", {
                class: "btrd-muted",
                role: "status",
              });
              panel.append(progress);
              let answer;
              try {
                answer = await stopProcesses(payload, processes);
              } catch (error) {
                progress.remove();
                panel.append(
                  el(
                    "p",
                    "Stopping processes failed: " +
                      describeCode(error?.message || String(error)),
                    { class: "btrd-error", role: "alert" },
                  ),
                );
                confirm.disabled = cancel.disabled = false;
                return;
              }
              // Give SIGTERM a moment, then check exactly as Check again would.
              await new Promise((ready) => win.setTimeout(ready, 1000));
              if (current()) done(Object.values(answer?.failed || {}));
            },
            { class: "btrd-danger", "data-confirm-stop": "" },
          );
          actions.append(confirm, cancel);
          panel.append(actions);
          host.append(panel);
          node.hidden = true;
          panel.scrollIntoView?.({ block: "nearest" });
          cancel.focus({ preventScroll: true });
        },
        { class: "btrd-danger", "data-stop-processes": "" },
      );
      if (gated("stop_processes")) {
        node.disabled = true;
        node.title = NEEDS_MODE;
        host.append(modeNote("stop these processes"));
      }
      return node;
    }
    function factsList(list) {
      const dl = el("dl", undefined, { class: "btrd-confirmation-values" });
      for (const [term, value] of list)
        dl.append(el("dt", term), el("dd", value));
      return dl;
    }
    function openRollbackDialog(subvolume, chosen = null) {
      const fs = fsOf(subvolume);
      if (!fs) return;
      let generation = 0,
        timer = null,
        closed = false,
        payload = null,
        definitions = [];
      const name = baseName(subvolume.name);
      const path = fs.mountpoint + "/" + subvolume.name;
      const ui = openActionDialog("Rollback " + name, {
        onClose: () => {
          closed = true;
          win.clearTimeout(timer);
        },
      });
      const body = el("div", undefined, {
        class: "btrd-rollback",
        "aria-live": "polite",
      });
      ui.body.append(body);
      const snapshots = () =>
        snapshotsOf(subvolume, fsOf(subvolume) || fs).sort(
          (a, b) => (madeSeconds(b) || 0) - (madeSeconds(a) || 0),
        );
      const labelOf = (snapshot) =>
        keptVersion(snapshot)?.label ||
        snapshotLabel(snapshot.name, definitions);
      const whenOf = (snapshot) => {
        const sec = madeSeconds(snapshot);
        return sec === null ? "" : dateTime(sec);
      };
      const state = (value) => {
        ui.dialog.dataset.rollback = value;
        body.replaceChildren();
        ui.foot.replaceChildren();
        ui.dialog.querySelector(".btrd-dialog-error")?.remove();
      };
      const secondary = (label, fn) =>
        button(label, fn, { class: "btrd-secondary" });
      const closeButton = () => secondary("Close", () => closeLayer(ui.layer));
      const rollButton = (fn) => {
        const node = button("Roll back", fn, {
          class: "btrd-danger",
          "data-confirm": true,
          "data-confirm-operation": "",
          "data-confirm-kind": "destructive",
        });
        node.disabled = !fn;
        return node;
      };
      function choose(previous = "") {
        generation++;
        state("choose");
        const list = snapshots();
        const form = el("form", undefined, { class: "btrd-form" });
        form.addEventListener("submit", (event) => event.preventDefault());
        const review_ = button("Review", () => review(select.value), {
          "data-review-submit": true,
          class: "btrd-primary",
        });
        const select = field(form, "Snapshot", "snapshot_uuid", [
          { value: "", label: "Choose snapshot" },
          ...list.map((s) => ({
            value: s.ref.uuid,
            label: [labelOf(s), whenOf(s)].filter(Boolean).join(" · "),
          })),
        ]);
        if (list.some((s) => s.ref.uuid === previous)) select.value = previous;
        review_.disabled = !select.value;
        select.addEventListener("change", () => {
          review_.disabled = !select.value;
        });
        body.append(factsList([["Subvolume", path]]));
        body.append(
          list.length
            ? form
            : el(
                "p",
                "There are no snapshots of this subvolume. Take a snapshot first.",
                "btrd-notice",
              ),
        );
        ui.foot.append(closeButton(), review_);
      }
      // Back to the list it was chosen from, or out to the menu it was opened from.
      const back = (uuid) =>
        secondary("Back", () => (chosen ? closeLayer(ui.layer) : choose(uuid)));
      async function review(uuid, stopFailed = []) {
        const ticket = ++generation;
        const snapshot =
          snapshots().find((s) => s.ref.uuid === uuid) ||
          (chosen?.ref.uuid === uuid ? chosen : null);
        state("loading");
        body.append(
          factsList([["Subvolume", path]]),
          el("p", "Checking what uses this subvolume…", {
            class: "btrd-muted",
            role: "status",
          }),
        );
        ui.foot.append(back(uuid), rollButton(null));
        payload = {
          action: "rollback",
          ref: subvolume.ref,
          snapshot_uuid: uuid,
        };
        let result;
        try {
          result = await perform("review", payload);
          if (!result?.summary) throw new Error("INVALID_RESPONSE");
        } catch (error) {
          if (closed || ticket !== generation) return;
          state("error");
          body.append(
            el("p", describeCode(error?.message || String(error)), {
              class: "btrd-error",
              role: "alert",
            }),
          );
          ui.foot.append(back(uuid), recheck(uuid), rollButton(null));
          return;
        }
        if (closed || ticket !== generation) return;
        const summary = result.summary;
        const blockers = summary.blockers || [];
        const blocked =
          blockers.length > 0 || !result.token || summary.ok === false;
        const found = summary.snapshot;
        const when =
          (snapshot && whenOf(snapshot)) ||
          (found?.time ? dateTime(found.time) : "");
        const to = [snapshot ? labelOf(snapshot) : found?.label, when]
          .filter(Boolean)
          .join(" · ");
        state(blocked ? "blocked" : "free");
        const facts = [
          ["Subvolume", summary.subvolume?.path || path],
          ["Back to", to || "—"],
        ];
        if (!blocked)
          facts.push(
            ["Current version", "kept as " + name + " · before rollback"],
            ["Newer snapshots", "stay"],
            [
              "Schedules",
              (summary.definitions || [])
                .map(
                  (d) =>
                    d.name +
                    (d.enabled ? " continues" : " continues, still disabled"),
                )
                .join("; ") || "None",
            ],
          );
        body.append(factsList(facts));
        for (const text of stopFailed)
          body.append(el("p", text, { class: "btrd-error", role: "alert" }));
        if (blocked) {
          body.append(blockerBox(blockers));
          ui.foot.append(back(uuid));
          if (summary.stoppable?.length)
            ui.foot.append(
              stopControl({
                processes: summary.stoppable,
                payload,
                host: body,
                guard: () => {
                  const ticket = generation;
                  return () => !closed && ticket === generation;
                },
                done: (failed) => review(uuid, failed),
              }),
            );
          ui.foot.append(recheck(uuid), rollButton(null));
          return;
        }
        const viewers = [
          ...new Set(
            (summary.viewers || []).map((v) => v.container || v.name),
          ),
        ];
        body.append(
          el(
            "p",
            "Files changed after this snapshot go back to their old state. Stop applications that write here first." +
              (viewers.length
                ? " These containers can see this folder: " +
                  viewers.join(", ") +
                  "."
                : ""),
            { class: "btrd-notice", "data-severity": "warning" },
          ),
        );
        if (summary.nested?.length) {
          const list = el("ul", undefined, { class: "btrd-rollback-list" });
          for (const nested of summary.nested)
            list.append(el("li", nested.path || nested.name));
          body.append(
            el(
              "p",
              "These nested subvolumes are not rolled back and stay as they are",
            ),
            list,
          );
        }
        const confirm = rollButton(async () => {
          confirm.disabled = true;
          let answer;
          try {
            answer = await perform("execute", {
              token: result.token,
              action: "rollback",
              payload: { ...payload, name: summary.kept_name },
            });
          } catch (error) {
            if (closed || ticket !== generation) return;
            state("error");
            body.append(
              el("p", describeCode(error?.message || String(error)), {
                class: "btrd-error",
                role: "alert",
              }),
            );
            ui.foot.append(back(uuid), recheck(uuid), rollButton(null));
            return;
          }
          if (!answer?.job) {
            closeLayer(ui.layer);
            message("Operation recorded");
            load();
          } else if (!closed) follow(answer.job, uuid, to);
        });
        ui.foot.append(back(uuid), confirm);
      }
      // A replaced item is found again only after the list was read again.
      const recheck = (uuid) =>
        button(
          "Check again",
          async () => {
            const ticket = ++generation;
            ui.foot.querySelector(".btrd-primary").disabled = true;
            await load({ quiet: true });
            if (closed || ticket !== generation) return;
            subvolume =
              objectByIdentity(subvolume.ref.uuid, subvolume.ref.fsid) ||
              subvolume;
            review(uuid);
          },
          { class: "btrd-primary" },
        );
      function follow(job, uuid, to) {
        const ticket = ++generation;
        state("running");
        body.append(
          factsList([
            ["Subvolume", path],
            ["Back to", to],
          ]),
          el(
            "p",
            "Rolling back… You can close this window; the job continues in Jobs.",
            { class: "btrd-notice", role: "status" },
          ),
        );
        ui.foot.append(closeButton());
        // The API has no lookup by id: after a few misses the result is left to Jobs.
        let misses = 0;
        const poll = async () => {
          let current = null;
          try {
            const answer = await fetchJobs({
              offset: 0,
              limit: 100,
              type: "rollback",
            });
            current = [
              ...(answer?.active || []),
              ...(answer?.jobs || []),
            ].find((row) => row.id === job.id);
          } catch {}
          if (closed || ticket !== generation) return;
          misses = current ? 0 : misses + 1;
          if (
            ["completed", "failed", "cancelled", "recovery_required"].includes(
              current?.state,
            )
          )
            finish(current, uuid);
          else if (misses >= 5) lost();
          else timer = win.setTimeout(poll, jobsPoll);
        };
        timer = win.setTimeout(poll, jobsPoll);
      }
      const openJobs = () =>
        button(
          "Open Jobs",
          () => {
            closeLayer(ui.layer);
            navTarget("Jobs");
          },
          { class: "btrd-primary" },
        );
      function lost() {
        state("unknown");
        body.append(
          factsList([["Subvolume", path]]),
          el("p", "The result of this rollback is not known here. See Jobs.", {
            class: "btrd-notice",
            "data-severity": "warning",
            role: "alert",
          }),
        );
        ui.foot.append(closeButton(), openJobs());
        load({ quiet: true });
      }
      function finish(job, uuid) {
        state(
          job.state === "completed"
            ? "done"
            : ["failed", "cancelled"].includes(job.state)
              ? "failed"
              : "recovery_required",
        );
        body.append(factsList([["Subvolume", path]]));
        if (job.state === "completed") {
          body.append(
            el(
              "p",
              "Rolled back. The previous version is kept as " +
                name +
                " · before rollback until you delete it. To undo, choose Rollback on it in Snapshots.",
              { class: "btrd-notice", "data-severity": "ok", role: "status" },
            ),
          );
          ui.foot.append(closeButton());
        } else if (["failed", "cancelled"].includes(job.state)) {
          body.append(
            el("p", job.state === "cancelled"
              ? "This rollback was cancelled." + (job.error ? " " + describeCode(job.error) : "")
              : describeCode(job.error), {
              class: "btrd-error",
              role: "alert",
            }),
          );
          const blockers = (job.stages || [])
            .filter((stage) => stage.name === "result")
            .flatMap((stage) => stage.evidence?.blockers || []);
          if (blockers.length) body.append(blockerBox(blockers));
          body.append(...rollbackPreserved(job));
          ui.foot.append(closeButton(), recheck(uuid));
        } else {
          const unknown = job.error === "ROLLBACK_STATE_UNKNOWN";
          const unfinished =
            !unknown &&
            (job.stages || []).findLast?.(
              (stage) => stage.name === "rollback-unfinished",
            );
          if (unknown)
            body.append(
              el("p", describeCode(job.error), {
                class: "btrd-error",
                role: "alert",
              }),
            );
          else if (unfinished) {
            if (job.error && job.error !== "ROLLBACK_UNFINISHED")
              body.append(el("p", describeCode(job.error), "btrd-error"));
            body.append(...rollbackUnfinished(unfinished.evidence || {}));
          } else
            body.append(
              el(
                "p",
                (job.error ? describeCode(job.error) + " " : "") +
                  "The rollback is not finished. It is finished with the next job run or at array start. Do not change this subvolume until then.",
                {
                  class: "btrd-notice",
                  "data-severity": "warning",
                  role: "alert",
                },
              ),
            );
          ui.foot.append(closeButton(), openJobs());
        }
        load({ quiet: true });
      }
      loadDefinitions()
        .catch(() => [])
        .then((found) => {
          definitions = found;
          if (closed) return;
          if (chosen) review(chosen.ref.uuid);
          else choose();
        });
    }
    // ---------- folder actions (docs/API-directories.md) ----------
    const folderToken = (text) =>
      win
        .btoa(
          encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_, code) =>
            String.fromCharCode(parseInt(code, 16)),
          ),
        )
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const folderPath = (owner, name) =>
      [
        fsOf(owner)?.mountpoint,
        isFilesystem(owner) ? null : owner.name,
        name,
      ]
        .filter(Boolean)
        .join("/");
    function viewJob(id) {
      jobsExpanded.add(id);
      jobsFilter = "all";
      jobsType = "all";
      jobsPage = 1;
      navTarget("Jobs");
    }
    function renderFolderActions(host, owner, name) {
      const bar = el("div", undefined, { class: "btrd-actions" });
      const standard = el("div", undefined, { class: "btrd-action-group" });
      const destructive = el("div", undefined, { class: "btrd-action-group" });
      const retained = MUTATION_FOLDER.test(name) || RESTORE_FOLDER.test(name);
      const actions = folderActions(name);
      const held = viewOnly(owner.ref.fsid);
      const reason = held
        ? held
        : owner.ro
          ? "This subvolume is read-only — make it writable in Properties first."
          : name.startsWith("non-UTF-8 name")
            ? "This name cannot be read as text, so it cannot be changed here."
            : "";
      if (RESTORE_FOLDER.test(name))
        bar.append(
          el(
            "p",
            "Files replaced by a restore. Delete them when you no longer need them.",
            "btrd-notice",
          ),
        );
      if (!actions.length)
        bar.append(
          el(
            "p",
            "Protected service directory. Retained data requires recovery review.",
            "btrd-notice",
          ),
        );
      for (const action of actions) {
        const [itemLabel, , drawing, help] = DIRECTORY_ACTIONS[action];
        const label =
          action === "deletedirectory" && retained
            ? "Delete retained files"
            : itemLabel;
        const control = button(
          "",
          () => openDirectoryDialog(action, { owner, name }),
          {
            "data-action": action,
            "aria-description": reason || help,
            title: label + " — " + (reason || help),
            class: "btrd-action-label-button",
          },
        );
        control.append(
          svgIcon(drawing, "btrd-action-svg"),
          el("span", label, "btrd-action-name"),
        );
        control.dataset.description = help;
        const blocked = reason || (gated(action) ? NEEDS_MODE : "");
        control.disabled = Boolean(blocked);
        if (blocked && !reason) {
          control.title = label + " — " + blocked;
          control.setAttribute("aria-description", blocked);
        }
        const danger =
          action === "deletedirectory" || action === "cleanupmutation";
        if (danger) control.classList.add("btrd-danger");
        const item = el("div", undefined, { class: "btrd-action-item" });
        item.append(control);
        if (blocked) item.append(reasonLine(blocked));
        (danger ? destructive : standard).append(item);
      }
      actionSections(bar, standard, destructive);
      host.append(bar);
      if (actions.includes("convertdirectory"))
        offerUnfinished(bar, owner, name);
    }
    // An interrupted conversion of this folder is resumed or cancelled from here too.
    async function offerUnfinished(bar, owner, name) {
      let answer;
      try {
        answer = await fetchJobs({
          offset: 0,
          limit: 100,
          group: "needs_attention",
        });
      } catch {
        return;
      }
      const token = folderToken(name);
      const job = [...(answer?.active || []), ...(answer?.jobs || [])].find(
        (row) => {
          const ref = row.scope?.objects?.[0];
          return (
            row.type === "convertdirectory" &&
            row.state === "recovery_required" &&
            row.payload?.path_token === token &&
            ref?.fsid === owner.ref.fsid &&
            (ref.kind === "filesystem"
              ? isFilesystem(owner)
              : ref.uuid === owner.ref.uuid)
          );
        },
      );
      if (!job || stopped || !bar.isConnected) return;
      const reason =
        "A conversion of this folder is unfinished. Resume or cancel it first.";
      for (const control of bar.querySelectorAll("[data-action]")) {
        control.disabled = true;
        control.title = reason;
        control.setAttribute("aria-description", reason);
      }
      const notice = el("div", undefined, {
        class: "btrd-notice",
        "data-severity": "warning",
        "data-unfinished": job.id,
      });
      const controls = el("div", undefined, { class: "btrd-buttons" });
      for (const action of ["resumeconversion", "cancelconversion"])
        controls.append(
          button(
            DIRECTORY_ACTIONS[action][0],
            () => openDirectoryDialog(action, { owner, name, jobId: job.id }),
            {
              "data-job-action": action,
              disabled: gated(action),
              title: gated(action) ? NEEDS_MODE : null,
            },
          ),
        );
      notice.append(el("p", reason), controls);
      if (gated("resumeconversion")) notice.append(modeNote("resume it"));
      bar.prepend(notice);
    }
    // The folder list is read again once the job has ended.
    function followFolderJob(job) {
      followedFolderJobs.set(job.id, job);
      let misses = 0;
      // Collapsing ends this watch; expanding starts a new one.
      const asked = pauses;
      const poll = async () => {
        if (stopped || asked !== pauses) return;
        let current = null;
        try {
          const answer = await fetchJobs({
            offset: 0,
            limit: 100,
            type: job.type,
          });
          current = [...(answer?.active || []), ...(answer?.jobs || [])].find(
            (row) => row.id === job.id,
          );
        } catch {}
        if (stopped) return;
        misses = current ? 0 : misses + 1;
        if (current && !["queued", "running"].includes(current.state)) {
          followedFolderJobs.delete(job.id);
          for (const entry of folderCache.values())
            entry.stale = !entry.pending;
          await load({ quiet: true });
          if (!stopped) paintTree?.();
        } else if (misses < 5) win.setTimeout(poll, jobsPoll);
        else followedFolderJobs.delete(job.id);
      };
      win.setTimeout(poll, jobsPoll);
    }
    function openDirectoryDialog(action, { owner, name, jobId, path }) {
      const [, title, , , doing] = DIRECTORY_ACTIONS[action];
      const retained =
        owner && (MUTATION_FOLDER.test(name) || RESTORE_FOLDER.test(name));
      const resume = action === "resumeconversion",
        cancel = action === "cancelconversion";
      const conversion = resume || action === "convertdirectory";
      const folder = path || folderPath(owner, name);
      let generation = 0,
        closed = false,
        definitions = [];
      const entered = { destination: name, recursive: false };
      const ui = openActionDialog(title, {
        onClose: () => {
          closed = true;
        },
      });
      const body = el("div", undefined, {
        class: "btrd-rollback",
        "aria-live": "polite",
      });
      ui.body.append(body);
      const state = (value) => {
        ui.dialog.dataset.directory = value;
        body.replaceChildren(factsList([["Folder", folder]]));
        ui.foot.replaceChildren();
        ui.dialog.querySelector(".btrd-dialog-error")?.remove();
      };
      const secondary = (label, fn) =>
        button(label, fn, { class: "btrd-secondary" });
      const closeButton = () => secondary("Close", () => closeLayer(ui.layer));
      const backButton = () => secondary("Back", () => form());
      const recheck = (payload) =>
        button("Check again", () => review(payload), { class: "btrd-primary" });
      const danger = (text) => el("p", text, "btrd-error");
      const offline =
        "Stop Docker containers, VMs, SMB/NFS clients and every other writer. The copy shares blocks with the original, so it needs little extra space. The original stays in place under an _archived_ name; keep writers stopped until you have inspected the result. Progress and recovery controls are in Jobs.";
      function form() {
        generation++;
        state("form");
        const node = el("form", undefined, { class: "btrd-form" });
        node.addEventListener("submit", (event) => event.preventDefault());
        const needed = [];
        const check = (label, field_) => {
          const input = field(node, label, field_, "checkbox");
          needed.push(() => input.checked);
          return input;
        };
        let destination = null,
          recursive = null;
        if (conversion) {
          body.append(danger(offline));
          check(
            "All writers are stopped; I will inspect the result before restarting them",
            "offline_confirmed",
          );
        }
        if (action === "movedirectory") {
          destination = field(
            node,
            "New full directory path (within the same subvolume)",
            "destination",
            "text",
            entered.destination,
          );
          needed.push(() => destination.value && destination.value !== name);
          check(
            "I confirm moving this directory to the path entered above.",
            "confirmed",
          );
        }
        if (action === "deletedirectory" && !retained) {
          recursive = field(
            node,
            "Recursively delete all files and subdirectories (otherwise only an empty directory is removed)",
            "recursive",
            "checkbox",
            entered.recursive,
          );
        }
        if (retained && action === "deletedirectory")
          body.append(
            el(
              "p",
              "These files were kept from an earlier operation. Everything in this folder is deleted.",
              "btrd-notice",
            ),
          );
        if (action === "cleanupmutation")
          body.append(
            el(
              "p",
              "Only a completed journal-only recovery container can be cleaned. Unfinished operations, retained objects and unknown journals remain protected. A fresh review is required.",
              "btrd-notice",
            ),
          );
        if (cancel)
          check(
            "I confirm requesting cancellation. The retained source will not be deleted.",
            "confirmed",
          );
        const next = button(
          action === "deletedirectory" || action === "cleanupmutation"
            ? "Load fresh preview"
            : "Review",
          () => {
            if (destination) entered.destination = destination.value;
            if (recursive) entered.recursive = recursive.checked;
            const payload =
              resume || cancel
                ? { action, job_id: jobId }
                : { action, ref: owner.ref, path_token: folderToken(name) };
            if (action === "convertdirectory") payload.offline_confirmed = true;
            if (destination)
              payload.destination_token = folderToken(entered.destination);
            if (action === "deletedirectory")
              payload.recursive = Boolean(retained || entered.recursive);
            review(payload);
          },
          { class: "btrd-primary", "data-review-submit": true },
        );
        const ready = () => {
          next.disabled = !needed.every((test) => test());
        };
        node.addEventListener("input", ready);
        node.addEventListener("change", ready);
        ready();
        body.append(node);
        ui.foot.append(closeButton(), next);
      }
      const failed = (error, payload) => {
        if (error?.blockers) return blocked(error, payload);
        state("error");
        body.append(
          el("p", describeCode(error?.message || String(error)), {
            class: "btrd-error",
            role: "alert",
          }),
        );
        ui.foot.append(backButton(), recheck(payload));
      };
      function blocked(found, payload, stopFailed = []) {
        state("blocked");
        for (const text of stopFailed)
          body.append(el("p", text, { class: "btrd-error", role: "alert" }));
        body.append(
          blockerBox(found.blockers || [], "folder", doing),
        );
        ui.foot.append(backButton());
        if (found.stoppable?.length)
          ui.foot.append(
            stopControl({
              processes: found.stoppable,
              payload,
              host: body,
              guard: () => {
                const ticket = generation;
                return () => !closed && ticket === generation;
              },
              done: (failures) => review(payload, failures),
            }),
          );
        ui.foot.append(recheck(payload));
      }
      async function review(payload, stopFailed = []) {
        const ticket = ++generation;
        state("loading");
        body.append(
          el("p", "Checking the folder…", {
            class: "btrd-muted",
            role: "status",
          }),
        );
        ui.foot.append(backButton());
        let result;
        try {
          result = await perform("review", payload);
          if (!result?.summary) throw new Error("INVALID_RESPONSE");
        } catch (error) {
          if (closed || ticket !== generation) return;
          return failed(error, payload);
        }
        if (closed || ticket !== generation) return;
        const summary = result.summary;
        if (summary.blockers?.length || !result.token)
          return blocked(summary, payload, stopFailed);
        preview(summary, result.token, payload);
        for (const text of stopFailed)
          body.append(el("p", text, { class: "btrd-error", role: "alert" }));
      }
      function preview(summary, token, payload) {
        state("preview");
        const least = summary.complete === false ? "at least " : "";
        const facts = [];
        if (action === "movedirectory")
          facts.push(["Move to", folderPath(owner, entered.destination)]);
        if (summary.retained) facts.push(["Contents", "Retained files"]);
        else if (typeof summary.entries === "number")
          facts.push([
            "Contents",
            summary.empty
              ? "Empty folder"
              : least +
                summary.entries +
                " " +
                plural(summary.entries, "entry", "entries") +
                (typeof summary.bytes === "number"
                  ? " · " + least + bytes(summary.bytes)
                  : ""),
          ]);
        if (action === "deletedirectory")
          facts.push([
            "Mode",
            payload.recursive
              ? "Recursive: all files and subdirectories"
              : "Only an empty folder",
          ]);
        if (action === "convertdirectory")
          facts.push([
            "Original",
            "kept beside it as " +
              baseName(folder) +
              "_archived_<date>-<time>",
          ]);
        if (resume || cancel)
          facts.push([
            "Now",
            {
              original: "The original is in place.",
              swapped:
                "The new subvolume is in place; the original still has its temporary name.",
              published: "The new subvolume is in place.",
            }[summary.state] || "—",
          ]);
        body.append(factsList(facts));
        if (least)
          body.append(
            el(
              "p",
              "The folder was too large to count completely; it is all checked before anything changes.",
              "btrd-muted",
            ),
          );
        for (const text of specialFiles(summary))
          body.append(
            el("p", text, {
              class: "btrd-notice",
              "data-severity": "warning",
            }),
          );
        if (action === "convertdirectory") {
          const note = summary.snapshots_note || {
            policies: definitions.filter((d) => d.kind === "policy"),
            replications: definitions.filter((d) => d.kind === "replication"),
          };
          const named = [
            ...(note.policies || []).map((d) => "policy " + (d.name || d.id)),
            ...(note.replications || []).map(
              (d) => "replication " + (d.name || d.id),
            ),
          ];
          body.append(
            el(
              "p",
              "The folder becomes its own subvolume: its files will no longer be in new snapshots of " +
                (isFilesystem(owner)
                  ? fsOf(owner)?.mountpoint
                  : owner.name) +
                "." +
                (named.length
                  ? " This affects " +
                    named.join(", ") +
                    ". Add the new subvolume there if it should stay protected."
                  : ""),
              { class: "btrd-notice", "data-severity": "warning" },
            ),
          );
        }
        if (conversion) body.append(danger(offline));
        if (action === "deletedirectory" || action === "cleanupmutation")
          body.append(
            danger(
              "Deletion is permanent. Only proceed if you have reviewed the target and selected scope.",
            ),
          );
        const confirm = button(
          "Confirm " + title.toLowerCase(),
          async () => {
            confirm.disabled = true;
            const ticket = ++generation;
            let answer;
            try {
              answer = await perform("execute", {
                token,
                action,
                payload,
              });
            } catch (error) {
              if (closed || ticket !== generation) return;
              return failed(error, payload);
            }
            if (answer?.job) followFolderJob(answer.job);
            if (closed || ticket !== generation) return;
            if (!answer?.job) {
              closeLayer(ui.layer);
              message("Operation recorded");
              load();
            } else queuedJob(answer.job);
          },
          {
            class: cancel ? "btrd-primary" : "btrd-danger",
            "data-confirm": true,
            "data-confirm-operation": "",
          },
        );
        if (action === "deletedirectory" || action === "cleanupmutation") {
          const node = el("form", undefined, { class: "btrd-form" });
          node.addEventListener("submit", (event) => event.preventDefault());
          const ack = field(
            node,
            action === "deletedirectory"
              ? "Delete this folder permanently"
              : "I reviewed the affected objects and confirm this change.",
            "acknowledge",
            "checkbox",
          );
          confirm.disabled = true;
          ack.addEventListener("change", () => {
            confirm.disabled = !ack.checked;
          });
          body.append(node);
        }
        ui.foot.append(backButton(), confirm);
      }
      function queuedJob(job) {
        state("queued");
        const deletion = action === "deletedirectory";
        body.append(
          el(
            "h4",
            deletion
              ? "Deletion queued"
              : conversion
                ? "Conversion queued"
                : cancel
                  ? "Cancellation requested"
                  : "Operation in progress",
          ),
          el(
            "p",
            "The operation has not finished. Follow its stage and progress in Jobs.",
            { class: "btrd-notice", role: "status" },
          ),
        );
        ui.foot.append(
          closeButton(),
          button(
            deletion
              ? "View deletion progress"
              : conversion
                ? "View conversion progress"
                : "View progress in Jobs",
            () => {
              closeLayer(ui.layer);
              viewJob(job.id);
            },
            { class: "btrd-primary", "data-view-job": job.id },
          ),
        );
      }
      // Only the fallback for a preview without snapshots_note needs the definitions.
      (action === "convertdirectory"
        ? loadDefinitions().catch(() => [])
        : Promise.resolve([])
      ).then((found) => {
        definitions = found.filter(
          (d) =>
            d.source?.uuid === owner?.ref.uuid ||
            (d.scope?.objects || []).some((o) => o.uuid === owner?.ref.uuid),
        );
        if (!closed) form();
      });
    }
    // What hard links, pipes and sockets mean for the action on them.
    function specialFiles(summary) {
      const texts = [];
      const least = summary.complete === false ? "At least " : "";
      const action = summary.action;
      if (summary.hardlinks_outside)
        texts.push(
          least +
            summary.hardlinks_outside +
            " " +
            plural(summary.hardlinks_outside, "file is", "files are") +
            " also linked from outside this folder (hard links). " +
            (action === "convertdirectory"
              ? "The subvolume gets its own copy: after the conversion they are separate files."
              : action === "deletedirectory"
                ? "The data stays under those other names; only the names in this folder are removed."
                : "They stay linked after the move."),
        );
      const special = (summary.fifos || 0) + (summary.sockets || 0);
      if (special)
        texts.push(
          least +
            (summary.fifos || 0) +
            " named " +
            plural(summary.fifos || 0, "pipe") +
            " and " +
            (summary.sockets || 0) +
            " " +
            plural(summary.sockets || 0, "socket") +
            " are inside. " +
            (action === "convertdirectory"
              ? "The copy holds new, unconnected ones: restart the programs that use them."
              : action === "deletedirectory"
                ? "Programs that use them lose the connection point."
                : "Programs that open them by the old path will not find them."),
        );
      return texts;
    }
    function renderSnapshotsTab(host, object, fs, context) {
      operationMenus.clear();
      const filesystem = isFilesystem(object);
      const readOnlyObject = !filesystem && object.ro === true;
      const quota = context && context.quota;
      const groups = (context && context.groups) || new Map();
      const ownerKey = object.ref.uuid || object.ref.fsid || "";
      if (snapSelectionOwner !== ownerKey) {
        snapSelectionOwner = ownerKey;
        snapSelection.clear();
        snapScope = null;
      }
      if (!snapScope) snapScope = filesystem ? "fs" : "direct";
      if (!isUnread(fs) && fs.complete !== false) {
        const present = new Set((fs.subvolumes || []).map((o) => o.ref.uuid));
        for (const uuid of snapSelection)
          if (!present.has(uuid)) snapSelection.delete(uuid);
      }
      const all = snapshotScopeFor(fs);
      if (snapshotHighlight && snapshotHighlight.fsid !== fs.fsid) snapshotHighlight = null;
      if (snapshotHighlight && snapshotHighlight.inventory !== inventory && !all.some((s) => snapshotHighlight.ids.has(s.ref.uuid))) snapshotHighlight = null;
      const own = filesystem ? null : snapshotsForTab(object, fs);
      const inScope = () =>
        snapScope === "direct" && !filesystem ? own : all;
      const toolbar = el("div", undefined, { class: "btrd-buttons" });
      const selectAllLabel = el("label", undefined, {
        class: "btrd-select-all",
      });
      const selectAll = el("input", undefined, {
        type: "checkbox",
        "aria-label": "Select visible page",
      });
      selectAllLabel.append(selectAll, el("span", "Select visible page"));
      toolbar.append(selectAllLabel);
      const takeTip = filesystem
        ? "Select a subvolume to take a snapshot."
        : viewOnly(fs.fsid)
          ? viewOnly(fs.fsid)
          : !cap("snapshot").available
            ? cap("snapshot").reason || "Not available on this server"
            : "";
      if (!readOnlyObject) {
        const takeButton = button(
          [svgIcon("camera"), el("span", "Take snapshot")],
          () => {
            if (isFilesystem(object)) return;
            reviewAction("snapshot", {}, object);
          },
          { class: "btrd-snapshot-action-button" },
        );
        takeButton.disabled =
          filesystem || Boolean(viewOnly(fs.fsid)) || !cap("snapshot").available;
        takeButton.setAttribute("aria-description", takeTip || ACTIONS.snapshot[2]);
        takeButton.title =
          "Take snapshot — " + (takeTip || ACTIONS.snapshot[2]);
        toolbar.append(
          takeButton.disabled && takeTip
            ? tooltipWrap(takeButton, takeTip)
            : takeButton,
        );
      }
      const destroyReason = () =>
        blockReason("delete", fsObject(fs)) || (gated("delete-snapshots") ? NEEDS_MODE : "");
      const destroyButton = button(
        [svgIcon("delete"), el("span", "Delete selected snapshots")],
        () => openBulkDeleteModal(),
        { class: "btrd-snapshot-action-button btrd-danger" },
      );
      const count = el("span", undefined, {
        class: "btrd-muted btrd-snapshot-count",
      });
      count.setAttribute("aria-live", "polite");
      toolbar.append(destroyButton, count);
      host.append(toolbar);
      if (gated("delete-snapshots") || gated("delete") || gated("rollback"))
        host.append(modeNote("delete snapshots or roll back"));
      const help = el("details", undefined, { class: "btrd-snapshot-help" });
      help.append(el("summary", "What do snapshot actions do?"));
      const explain = el("dl", undefined, { class: "btrd-properties" });
      for (const [label, action] of [
        ["Take snapshot", "snapshot"],
        ["Rename", "rename"],
        ["Protect", "protect"],
        ["Unprotect", "unprotect"],
        ["Clone", "clone"],
        ["Rollback", "rollback"],
        ["Delete", "delete"],
      ]) {
        if (readOnlyObject && action === "snapshot") continue;
        explain.append(el("dt", label), el("dd", ACTIONS[action][2]));
      }
      explain.append(
        el("dt", "Referenced"),
        el(
          "dd",
          "Data accessible from this snapshot, including blocks shared with other snapshots or subvolumes.",
        ),
      );
      explain.append(
        el("dt", "Exclusive"),
        el(
          "dd",
          "Data referenced only by this snapshot according to qgroup accounting.",
        ),
      );
      explain.append(
        el(
          "p",
          "Referenced and Exclusive values come from qgroups only while accounting is enabled and consistent. Snapshot sizes cannot be summed to predict reclaimable space.",
        ),
      );
      help.append(explain);
      host.append(help);
      const note = quotaExplain(quota);
      if (note)
        host.append(el("p", note, "btrd-muted btrd-snapshot-size-note"));
      const controls = el("div", undefined, {
        class: "btrd-snapshot-controls",
      });
      if (!filesystem) {
        const scopeLabel = el("label", "Scope", "btrd-snapshot-sort");
        const scopeSelect = el("select", undefined, {
          "aria-label": "Snapshot scope",
          class: "btrd-snapshot-scope-select",
        });
        for (const [value, label] of [
          [
            "direct",
            readOnlyObject ? "Inside this snapshot" : "Direct snapshots",
          ],
          ["fs", "Whole filesystem"],
        ])
          scopeSelect.append(el("option", label, { value }));
        scopeSelect.value = snapScope;
        scopeSelect.addEventListener("change", () => {
          snapScope = scopeSelect.value;
          snapPage = 1;
          render();
        });
        scopeLabel.append(scopeSelect);
        controls.append(scopeLabel);
      }
      const searchLabel = el(
        "label",
        "Search snapshots",
        "btrd-snapshot-search",
      );
      const search = el("input", undefined, {
        type: "search",
        "aria-label": "Search snapshots",
        placeholder: "Snapshot or path...",
      });
      search.value = snapQuery;
      search.addEventListener("input", () => {
        snapQuery = search.value;
        snapPage = 1;
        keepFocus(() => render());
      });
      searchLabel.append(search);
      controls.append(searchLabel);
      const sortLabel = el("label", "Sort snapshots", "btrd-snapshot-sort");
      const sortSelect = el("select", undefined, {
        "aria-label": "Sort snapshots",
      });
      for (const [value, label] of [
        ["name", "Name"],
        ["creation", "Creation date"],
        ["referenced", "Referenced"],
        ["exclusive", "Exclusive"],
      ])
        sortSelect.append(el("option", label, { value }));
      sortSelect.value = snapSort;
      sortSelect.addEventListener("change", () => {
        snapSort = sortSelect.value;
        snapPage = 1;
        render();
      });
      sortLabel.append(sortSelect);
      controls.append(sortLabel);
      const directionLabel = el("label", "Direction", "btrd-snapshot-sort");
      const directionSelect = el("select", undefined, {
        "aria-label": "Snapshot sort direction",
      });
      for (const [value, label] of [
        ["asc", "Ascending"],
        ["desc", "Descending"],
      ])
        directionSelect.append(el("option", label, { value }));
      directionSelect.value = snapDirection;
      directionSelect.addEventListener("change", () => {
        snapDirection = directionSelect.value;
        snapPage = 1;
        render();
      });
      directionLabel.append(directionSelect);
      controls.append(directionLabel);
      const pagination = el("div", undefined, {
        class: "btrd-snapshot-pagination",
      });
      const previous = button(
        "Previous",
        () => {
          snapPage = Math.max(1, snapPage - 1);
          render();
        },
        { "aria-label": "Previous snapshots page" },
      );
      const next = button(
        "Next",
        () => {
          snapPage++;
          render();
        },
        { "aria-label": "Next snapshots page" },
      );
      const pageLabel = el("span", "Page 1 of 1");
      pageLabel.setAttribute("aria-live", "polite");
      pagination.append(previous, pageLabel, next);
      controls.append(pagination);
      host.append(controls);
      host.append(
        el(
          "p",
          "Filesystem: " +
            (fs ? fs.mountpoint : "filesystem") +
            (snapScope === "fs"
              ? " · Whole filesystem."
              : readOnlyObject
                ? " · Snapshots inside this snapshot."
                : " · Direct snapshots only.") +
            " Search also filters by path.",
          "btrd-muted btrd-snapshot-scope",
        ),
      );
      const q = snapQuery.trim().toLocaleLowerCase();
      const filtered = inScope().filter((s) => {
        if (!q) return true;
        return [s.name, s.ref.uuid, s.parent_uuid, s.received_uuid]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(q);
      });
      const sizeOf = (s, key) => {
        const group = groups.get("0/" + s.ref.subvol_id);
        if (!group) return null;
        const raw = key === "referenced" ? group.referenced : group.exclusive;
        return raw;
      };
      filtered.sort((a, b) => {
        let order = 0;
        if (snapSort === "name")
          order = String(a.name || "").localeCompare(
            String(b.name || ""),
            undefined,
            { numeric: true },
          );
        else if (snapSort === "creation")
          order = (madeSeconds(a) || 0) - (madeSeconds(b) || 0);
        else {
          const av = sizeOf(a, snapSort),
            bv = sizeOf(b, snapSort);
          if (av === null || bv === null)
            return av === null ? (bv === null ? 0 : 1) : -1;
          const an = Number(av),
            bn = Number(bv);
          order = an === bn ? 0 : an < bn ? -1 : 1;
        }
        return (
          (snapDirection === "desc" ? -order : order) ||
          String(a.name || "").localeCompare(String(b.name || ""))
        );
      });
      const pageSize = 50,
        pages = Math.max(1, Math.ceil(filtered.length / pageSize));
      snapPage = Math.max(1, Math.min(snapPage, pages));
      const visible = filtered.slice(
        (snapPage - 1) * pageSize,
        snapPage * pageSize,
      );
      previous.disabled = snapPage === 1;
      next.disabled = snapPage === pages;
      pageLabel.textContent = "Page " + snapPage + " of " + pages;
      if (!inScope().length) {
        host.append(
          el(
            "p",
            filesystem
              ? "No snapshots for this filesystem."
              : readOnlyObject
                ? "No snapshots are stored inside this snapshot."
                : "No snapshots for this subvolume.",
            "btrd-notice",
          ),
        );
      } else if (!filtered.length) {
        host.append(el("p", "No snapshots match this search.", "btrd-notice"));
      }
      const wrap = el("div", undefined, { class: "btrd-table-wrap" });
      const table = el("table", undefined, {
        class: "btrd-table btrd-readable-table btrd-snapshot-table",
      });
      table.append(
        el("caption", "Snapshots for " + (object.name || "filesystem")),
      );
      const thead = el("thead"),
        headRow = el("tr");
      for (const label of [
        "Select",
        "Name",
        "Referenced",
        "Exclusive",
        "Read only",
        "Protection",
        "Retention",
        "Creation Date",
        "Actions",
      ]) {
        const th = el("th", label);
        th.scope = "col";
        headRow.append(th);
      }
      thead.append(headRow);
      table.append(thead);
      const tbody = el("tbody");
      table.append(tbody);
      wrap.append(table);
      const rowChecks = [];
      function syncSelection() {
        const selectedCount = filtered.filter((s) =>
          snapSelection.has(s.ref.uuid),
        ).length;
        const visibleSelected = visible.filter((s) =>
          snapSelection.has(s.ref.uuid),
        ).length;
        selectAll.disabled = !visible.length;
        selectAll.checked =
          visible.length > 0 && visibleSelected === visible.length;
        selectAll.indeterminate =
          visibleSelected > 0 && visibleSelected < visible.length;
        const blocked = destroyReason();
        destroyButton.disabled = Boolean(blocked) || snapSelection.size === 0;
        destroyButton.title =
          blocked ||
          (snapSelection.size === 0
            ? "Select snapshots to delete."
            : "Delete selected snapshots — " + ACTIONS.delete[2]);
        destroyButton.setAttribute("aria-description", ACTIONS.delete[2]);
        const start = visible.length ? (snapPage - 1) * pageSize + 1 : 0;
        const end = visible.length ? start + visible.length - 1 : 0;
        count.textContent =
          "Showing " +
          start +
          "–" +
          end +
          " of " +
          filtered.length +
          " matching " +
          plural(filtered.length, "snapshot") +
          " (" +
          all.length +
          " total); " +
          snapSelection.size +
          " selected across all pages";
        for (const check of rowChecks)
          check.input.checked = snapSelection.has(check.uuid);
      }
      selectAll.addEventListener("change", () => {
        for (const snapshot of visible) {
          if (selectAll.checked) snapSelection.add(snapshot.ref.uuid);
          else snapSelection.delete(snapshot.ref.uuid);
        }
        syncSelection();
      });
for (const snapshot of visible) {
        const tr = el("tr");
        tr.dataset.snapshotUuid = snapshot.ref.uuid;
        const selectCell = el("td");
        const check = el("input", undefined, {
          type: "checkbox",
          "aria-label": "Select snapshot " + (snapshot.name || ""),
        });
        check.checked = snapSelection.has(snapshot.ref.uuid);
        check.disabled = Boolean(viewOnly(fs.fsid));
        check.addEventListener("change", () => {
          if (check.checked) snapSelection.add(snapshot.ref.uuid);
          else snapSelection.delete(snapshot.ref.uuid);
          syncSelection();
        });
        rowChecks.push({ input: check, uuid: snapshot.ref.uuid });
        selectCell.append(check);
        tr.append(selectCell);
        const nameCell = el("td");
        nameCell.dataset.label = "Name";
        const kept = keptVersion(snapshot);
        const label = kept?.label || snapshotLabel(snapshot.name) || "—";
        const nameSpan = el("span");
        // The time of a job's snapshot stays in one piece when the name wraps.
        const paintName = (text) => {
          const at = text.lastIndexOf(" · ");
          if (at < 0) nameSpan.replaceChildren(text);
          else
            nameSpan.replaceChildren(
              text.slice(0, at + 3),
              el("span", text.slice(at + 3)),
            );
        };
        paintName(label);
        nameSpan.title = snapshot.name || "";
        nameCell.append(nameSpan);
        if (label !== (snapshot.name || "—")) {
          const path = el("small", snapshot.name, "btrd-muted btrd-mono");
          path.title = snapshot.name;
          nameCell.append(path);
          if (!kept)
            loadDefinitions()
              .then((rows) => {
                paintName(snapshotLabel(snapshot.name, rows));
              })
              .catch(() => {});
        }
        nameCell.append(
          el("small", "UUID: " + (snapshot.ref.uuid || "—"), "btrd-muted"),
        );
        nameCell.append(
          el(
            "small",
            "Parent: " +
              (snapshot.parent_uuid || "None") +
              " · Received: " +
              (snapshot.received_uuid || "None"),
            "btrd-muted",
          ),
        );
        tr.append(nameCell);
        if (snapshotHighlight && snapshotHighlight.ids.has(snapshot.ref.uuid)) {
          tr.dataset.highlight = "true";
          tr.tabIndex = -1;
          nameCell.append(el("small", "Blocks replication", "btrd-snapshot-highlight-label"));
        }
        const refCell = el("td", undefined, { class: "is-num" });
        refCell.dataset.label = "Referenced";
        const ref = sizeOf(snapshot, "referenced");
        refCell.append(ref === null ? el("span", "—") : bytesNode(ref));
        tr.append(refCell);
        const excCell = el("td", undefined, { class: "is-num" });
        excCell.dataset.label = "Exclusive";
        const exc = sizeOf(snapshot, "exclusive");
        excCell.append(exc === null ? el("span", "—") : bytesNode(exc));
        tr.append(excCell);
        const roCell = el("td", "Yes", {});
        roCell.dataset.label = "Read only";
        if (!snapshot.ro) roCell.textContent = "No";
        tr.append(roCell);
        const protectionCell = el("td");
        protectionCell.dataset.label = "Protection";
        protectionCell.append(
          el("small", snapshotRetentionLabel(snapshot, null)[0], "btrd-muted"),
        );
        tr.append(protectionCell);
        const retentionCell = el("td");
        retentionCell.dataset.label = "Retention";
        // What a rollback left behind says so in place of a retention definition.
        const note = kept
          ? "Kept until you delete it"
          : !filesystem &&
              snapshot.ref.uuid === object.parent_uuid &&
              own.some(keptVersion)
            ? "Current version was restored from it"
            : "";
        if (note) retentionCell.dataset.note = note;
        retentionCell.append(
          el(
            "small",
            note || snapshotRetentionLabel(snapshot, null)[1],
            "btrd-muted",
          ),
        );
        tr.append(retentionCell);
        const createdCell = el("td", undefined, { class: "is-num" });
        createdCell.dataset.label = "Creation Date";
        const createdParts = dateParts(madeSeconds(snapshot));
        const created = el(
          "span",
          createdParts ? createdParts.date + "," : "—",
        );
        if (!kept && otimeTitle(snapshot))
          created.title = otimeTitle(snapshot);
        createdCell.append(created);
        if (createdParts)
          createdCell.append(el("small", createdParts.time, "btrd-muted"));
        tr.append(createdCell);
        const actionsCell = el("td");
        actionsCell.dataset.label = "Actions";
        const fmButton = button(
          "File Manager / Diff",
          () => openFileManager(snapshot),
          { "data-file-manager": snapshot.name || "" },
        );
        const fmCap = inventory.capabilities && inventory.capabilities.readfile;
        fmButton.disabled = !(fmCap && fmCap.available);
        if (fmButton.disabled)
          fmButton.title =
            (fmCap && fmCap.reason) || "Native credential required";
        actionsCell.append(fmButton);
        if (!fmButton.disabled) fmButton.title = ACTIONS.files[2];
        const operations = snapshotOperations(snapshot, fs, fmButton);
        actionsCell.append(operations);
        tr.append(actionsCell);
        tbody.append(tr);
      }
      host.append(wrap);
      syncSelection();
      if (openSnapshot) reopenOperations();
      loadDefinitions()
          .then((rows) => {
            for (const tr of tbody.querySelectorAll("tr[data-snapshot-uuid]")) {
              const snapshot = visible.find(
                (s) => s.ref.uuid === tr.dataset.snapshotUuid,
              );
              const protectionCell = tr.children[5];
              const retentionCell = tr.children[6];
              if (snapshot && protectionCell && retentionCell) {
                const parts = snapshotRetentionLabel(snapshot, rows);
                protectionCell.replaceChildren(
                  el("small", parts[0], "btrd-muted"),
                );
                retentionCell.replaceChildren(
                  el(
                    "small",
                    retentionCell.dataset.note || parts[1],
                    "btrd-muted",
                  ),
                );
              }
            }
          })
          .catch(() => {});
    }
    function openDestinationSnapshots(fsid, ids) {
      const fs = (inventory?.filesystems || []).find((row) => row.fsid === fsid);
      if (!fs || !Array.isArray(ids) || !ids.length) return false;
      const wanted = new Set(ids);
      const rows = snapshotScopeFor(fs)
        .slice()
        .sort((a, b) =>
          String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true }),
        );
      const index = rows.findIndex((row) => wanted.has(row.ref.uuid));
      snapshotHighlight = { fsid, ids: wanted, inventory };
      selected = fsObject(fs);
      view = "Subvolumes";
      tab = "snapshots";
      snapQuery = "";
      snapSort = "name";
      snapDirection = "asc";
      snapPage = index >= 0 ? Math.floor(index / 50) + 1 : 1;
      snapSelection.clear();
      snapSelectionOwner = "";
      snapScope = "fs";
      const focusHighlighted = () => {
        const highlighted = root.querySelector('[data-highlight="true"]');
        if (!highlighted || stopped) return;
        highlighted.focus({ preventScroll: true });
        highlighted.scrollIntoView?.({ block: "nearest" });
      };
      Promise.resolve(render()).then(focusHighlighted);
      return true;
    }
    function openBulkDeleteModal() {
      const fs = fsOf(selected);
      if (!fs) return;
      const all = snapshotScopeFor(fs);
      const targets = all.filter((s) => snapSelection.has(s.ref.uuid));
      if (!targets.length) return;
      // An unknown owner blocks the operation by itself; it is not "external".
      const foreign = targets.filter(
        (t) => t.managed !== true && t.protection_known !== false,
      );
      const ui = openActionDialog("Delete selected snapshots");
      const formStep = el("div");
      const reviewStep = el("div");
      reviewStep.hidden = true;
      ui.body.append(formStep, reviewStep);
      const refusal = el("p", "", { class: "btrd-error", role: "alert" });
      refusal.hidden = true;
      const refuse = (text) => {
        refusal.textContent = text;
        refusal.hidden = !text;
      };
      formStep.append(refusal);
      const list = el("div", undefined, {
        class: "btrd-confirmation",
        "data-destructive": "true",
      });
      list.append(
        el(
          "h4",
          "Are you sure you want to delete " +
            targets.length +
            " " +
            plural(targets.length, "snapshot") +
            "?",
        ),
      );
      list.append(pathList(targets), el("p", "Deleting can't be undone."));
      formStep.append(list);
      let foreignBox = null;
      if (foreign.length) {
        const wrap = el("label", undefined, { class: "btrd-field" });
        foreignBox = el("input", undefined, {
          type: "checkbox",
          name: "explicit_foreign",
        });
        wrap.append(
          foreignBox,
          el(
            "span",
            "Also delete " +
              foreign.length +
              " " +
              plural(foreign.length, "snapshot") +
              " that BTRFS Director did not create",
          ),
        );
        formStep.append(wrap);
      }
      let reviewed = null,
        payload = null,
        reviewBusy = false;
      const closeButton = button("Close", () => closeLayer(ui.layer), {
        class: "btrd-secondary",
      });
      const backButton = button("Back", () => showForm(), {
        class: "btrd-secondary",
      });
      backButton.hidden = true;
      const confirmButton = button(
        "Confirm",
        async () => {
          confirmButton.disabled = true;
          try {
            const result = await perform("execute", {
              token: reviewed.token,
              action: "delete-snapshots",
              payload,
            });
            closeLayer(ui.layer);
            snapSelection.clear();
            message(
              result && result.job
                ? "Queued: " + result.job.id
                : "Operation recorded",
            );
            await load();
          } catch {
            confirmButton.disabled = false;
          }
        },
        {
          "data-confirm": true,
          "data-confirm-operation": "",
          class: "btrd-danger",
        },
      );
      confirmButton.hidden = true;
      const reviewButton = button(
        "Review",
        async () => {
          if (reviewBusy) return;
          reviewBusy = true;
          reviewButton.disabled = true;
          refuse("");
          try {
            payload = {
              action: "delete-snapshots",
              ref: fs.root_ref,
              snapshot_uuids: targets.map((t) => t.ref.uuid),
              explicit_foreign: Boolean(foreignBox && foreignBox.checked),
            };
            reviewed = await api("review", payload);
            reviewStep.replaceChildren();
            const ready = el("div", undefined, {
              class: "btrd-confirmation",
              "data-destructive": "true",
            });
            ready.append(
              el(
                "h4",
                "Reviewed " +
                  targets.length +
                  " " +
                  plural(targets.length, "deletion"),
              ),
            );
            ready.append(pathList(targets), el("p", "Deleting can't be undone."));
            reviewStep.append(ready);
            showReview();
          } catch (error) {
            followModeRefusal(error);
            refuse((error && error.message) || "Review failed.");
            reviewButton.disabled = false;
          } finally {
            reviewBusy = false;
          }
        },
        { "data-review-submit": true, class: "btrd-primary" },
      );
      if (targets.length > 1000) {
        reviewButton.disabled = true;
        refuse(
          "Select at most 1000 snapshots; " + targets.length + " are selected.",
        );
      }
      ui.foot.append(closeButton, backButton, reviewButton, confirmButton);
      function showReview() {
        formStep.hidden = true;
        reviewStep.hidden = false;
        reviewButton.hidden = true;
        backButton.hidden = false;
        confirmButton.hidden = false;
      }
      function showForm() {
        formStep.hidden = false;
        reviewStep.hidden = true;
        reviewButton.hidden = false;
        reviewButton.disabled = false;
        backButton.hidden = true;
        confirmButton.hidden = true;
      }
    }
    // ---------- Action dialogs ----------
    function pathList(targets) {
      const list = el("ul", undefined, { class: "btrd-confirmation-paths" });
      for (const target of targets) list.append(el("li", scopePath(target.ref)));
      return list;
    }
    function destructiveConfirmBlock(container, title, rows, warning) {
      const block = el("div", undefined, {
        class: "btrd-confirmation",
        "data-destructive": "true",
      });
      block.append(el("h4", title));
      const dl = el("dl", undefined, { class: "btrd-confirmation-values" });
      for (const [label, value] of rows) {
        const dd = el("dd");
        if (value instanceof Node) dd.append(value);
        else
          dd.textContent =
            value === null || value === undefined ? "—" : String(value);
        dl.append(el("dt", label), dd);
      }
      block.append(dl, el("p", warning));
      container.append(block);
      return block;
    }
    async function archiveStreamDownload(selection) {
      if (
        !selection ||
        !Array.isArray(selection.path_tokens) ||
        !selection.path_tokens.length
      )
        return { ok: false };
      try {
        const result = await perform("archive_stream", { selection });
        if (result && result.url) {
          win.location.assign(result.url);
          return { ok: true, excluded: Number(result.excluded) || 0 };
        }
        return { ok: false };
      } catch (error) {
        return { ok: false, error };
      }
    }
    function reviewAction(action, extra = {}, target = null, hooks = {}) {
      const object = target || selected;
      if (!object) return;
      if (action === "quota") return quotaModal(object, extra, hooks);
      if (action === "rollback") return openRollbackDialog(object);
      const title =
        ACTIONS[action]?.[0] ||
        {
          "scrub-start": "Scrub start",
          "scrub-resume": "Scrub resume",
          "scrub-cancel": "Scrub cancel",
          "balance-start": "Balance start",
          "balance-pause": "Balance pause",
          "balance-resume": "Balance resume",
          "balance-cancel": "Balance cancel",
          "device-stats-reset": "Reset error counters",
        }[action] ||
        action;
      const ui = openActionDialog(
        action === "delete"
          ? object.ro && object.parent_uuid
            ? "Delete snapshot"
            : "Delete subvolume"
          : title,
      );
      const targetPath = object.ref ? scopePath(object.ref) : "";
      const targetLine = el(
        "p",
        targetPath && targetPath !== "—" ? targetPath : object.name || "—",
        { class: "btrd-form-target" },
      );
      const form = el("form", undefined, { class: "btrd-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      const reviewBox = el("div", undefined, { class: "btrd-review-box" });
      reviewBox.hidden = true;
      ui.body.append(targetLine, form, reviewBox);
      if (action === "scrub-start")
        form.append(
          el(
            "p",
            "Scrub reads and verifies the whole filesystem and can increase disk activity. It cannot be limited to a subvolume.",
            "btrd-notice",
          ),
        );
      if (action === "snapshot")
        form.append(
          el(
            "p",
            "The snapshot name is generated automatically from the subvolume name and UTC date and time when reviewed.",
            "btrd-notice",
          ),
        );
      if (["create", "clone", "rename", "convert", "restore"].includes(action))
        field(
          form,
          "Name",
          "name",
          "text",
          action === "restore"
            ? "restored-" + new Date().toISOString().slice(0, 10)
            : "",
        );
      if (action === "snapshot") {
        // A grouped snapshot takes what lies below this path on the same filesystem, without
        // read-only and Director's own subvolumes, but with a released restore original
        // (BTRDHttp.php): compare the path bytes, not the shown names.
        const pathOf = (ref) =>
          win.atob(
            String(ref.path_token || "")
              .replace(/-/g, "+")
              .replace(/_/g, "/"),
          );
        const inside = pathOf(object.ref);
        const fs = fsOf(object);
        const nested = (fs && fs.subvolumes ? fs.subvolumes : [])
          .filter((o) => {
            const path = pathOf(o.ref);
            return (
              path !== inside &&
              (inside === "" || path.startsWith(inside + "/")) &&
              o.ro !== true &&
              !isNamespace(o) &&
              (!isService(o) ||
                /(^|\/)\.btrd-restore-j[a-f0-9]{40}\/original$/.test(o.name))
            );
          })
          .map((o) => ({ value: o.ref.uuid, label: o.name }));
        if (nested.length) {
          field(
            form,
            "Include child subvolumes (separate points in time)",
            "children",
            "checkbox",
          );
          const excluded = field(
            form,
            "Exclude selected child subvolumes",
            "exclude_uuids",
            nested,
          );
          excluded.multiple = true;
          excluded.selectedIndex = -1;
        }
      }
      if (action === "delete") {
        field(
          form,
          "BTRFS Director did not create it: delete it anyway",
          "explicit_foreign",
          "checkbox",
        );
        // A snapshot holds nothing of its own unless something was put into it before it became read only.
        const under = object.name + "/";
        if (!object.ro || (fsOf(object)?.subvolumes || []).some((o) => o.name.startsWith(under)))
          field(form, RECURSIVE, "recursive", "checkbox");
      }
      if (action === "properties") {
        const property = field(form, "Property", "property", [
          { value: "compression", label: "Compression" },
          { value: "ro", label: "Read only" },
        ]);
        const value = field(form, "Value", "value");
        value.placeholder = "zstd, lzo, zlib or none";
        // Two exact values: free text once turned "yes" into "make writable".
        const readOnlyValue = field(form, "Value", "ro_value", [
          { value: "true", label: "On (read only)" },
          { value: "false", label: "Off (writable)" },
        ]);
        readOnlyValue.value = String(object.ro === true);
        const pick = () => {
          value.closest("label").hidden = property.value === "ro";
          readOnlyValue.closest("label").hidden = property.value !== "ro";
        };
        property.addEventListener("change", pick);
        pick();
      }
      if (action === "defrag") {
        field(form, "Compression", "compression", [
          { value: "zstd", label: "zstd" },
          { value: "lzo", label: "lzo" },
          { value: "zlib", label: "zlib" },
          { value: "", label: "Defragment only" },
        ]);
        field(form, "Keep free, GiB (empty: from the critical space alert)", "free_limit_gib");
        form.append(el("p", DEFRAG_WARNING, "btrd-callout btrd-callout-warning"));
      }
      if (action === "acl") {
        field(
          form,
          "POSIX ACL entries (numeric IDs; include mask)",
          "acl",
          "text",
          "u::rwx,g::r-x,m::r-x,o::---",
        );
        field(
          form,
          "Apply recursively inside this subvolume",
          "acl_recursive",
          "checkbox",
        );
      }
      if (action === "convert")
        field(form, "Relative directory path", "relative_path");
      if (action === "restore") {
        const destinations = (inventory.filesystems || []).flatMap((fs) =>
          (fs.subvolumes || [])
            .filter((o) => !o.ro)
            .map((o) => ({
              value: o.ref.uuid,
              label: fs.mountpoint + "/" + o.name,
            })),
        );
        field(form, "Destination", "destination_uuid", destinations);
        const mode = field(form, "Restore mode", "mode", [
          { value: "new-only", label: "New folder (recommended)" },
          {
            value: "overwrite",
            label: "Overwrite with retained original snapshot",
          },
        ]);
        const nameInput = form.querySelector("[name=name]");
        mode.addEventListener("change", () => {
          const wrap = nameInput.closest("label");
          nameInput.disabled = mode.value === "overwrite";
          if (wrap) wrap.hidden = nameInput.disabled;
        });
      }
      let payload = null,
        reviewed = null,
        destinationLabel = "—";
      const backButton = button("Back", () => showForm(), {
        class: "btrd-secondary",
      });
      backButton.hidden = true;
      const reviewButton = button("Review", () => submitReview(), {
        "data-review-submit": true,
        class: "btrd-primary",
      });
      ui.foot.append(backButton, reviewButton);
      let confirmButton = null;
      let blockedControls = [],
        closedForm = 0;
      function clearBlocked() {
        for (const node of blockedControls) node.remove();
        blockedControls = [];
      }
      // Something uses it: no Confirm, only what to do about it and a new check.
      function showBlocked(summary) {
        form.hidden = true;
        reviewButton.hidden = true;
        backButton.hidden = false;
        reviewBox.append(
          blockerBox(
            summary.blockers || [],
            "subvolume",
            action === "rename" ? "Renaming" : "Deleting",
          ),
        );
        reviewBox.hidden = false;
        if (summary.stoppable?.length)
          blockedControls.push(
            stopControl({
              processes: summary.stoppable,
              payload,
              host: reviewBox,
              guard: () => {
                const ticket = closedForm;
                return () => ui.layer.isConnected && ticket === closedForm;
              },
              done: async (failures) => {
                await submitReview();
                for (const text of failures)
                  reviewBox.append(
                    el("p", text, { class: "btrd-error", role: "alert" }),
                  );
              },
            }),
          );
        blockedControls.push(
          button("Check again", () => submitReview(), {
            class: "btrd-primary",
          }),
        );
        ui.foot.append(...blockedControls);
      }
      function showArchiveBlocked(summary) {
        clearBlocked();
        form.hidden = true;
        reviewButton.hidden = true;
        backButton.hidden = false;
        const block = el("div", undefined, { class: "btrd-confirmation" });
        block.append(el("h4", "Review Prepare ZIP"));
        const dl = el("dl", undefined, {
          class: "btrd-confirmation-values",
        });
        const known = typeof summary.estimated_bytes === "number";
        if (known) {
          for (const [key, value] of reviewRowsFor(
            "archive",
            payload,
            summary,
            reviewed.scope,
          ))
            dl.append(
              el("dt", key),
              el(
                "dd",
                value === null || value === undefined || value === ""
                  ? "—"
                  : String(value),
              ),
            );
        } else {
          dl.append(
            el("dt", "ZIP limit"),
            el("dd", bytes(summary.max_bytes ?? 536870912)),
          );
        }
        block.append(dl);
        const maxBytes = bytes(summary.max_bytes ?? 536870912);
        if (summary.code === "ARCHIVE_LIMIT" && known)
          block.append(
            el(
              "p",
              "Estimated size " +
                bytes(summary.estimated_bytes) +
                " · ZIP limit " +
                maxBytes,
              "btrd-error",
            ),
          );
        else if (summary.message)
          block.append(el("p", summary.message, "btrd-error"));
        block.append(
          el(
            "p",
            "Prepare ZIP builds the archive in memory. Use Download folder to stream it directly, or copy the folder via SMB/SSH; otherwise select fewer files.",
          ),
        );
        const streamNote = el("p", undefined, { class: "btrd-muted" });
        streamNote.hidden = true;
        const streamButton = button(
          "Download folder",
          async () => {
            if (streamButton.disabled) return;
            streamButton.disabled = true;
            streamNote.hidden = true;
            const outcome = await archiveStreamDownload(payload.selection);
            if (!outcome.ok) {
              streamButton.disabled = false;
              streamNote.hidden = false;
              streamNote.className = "btrd-error";
              streamNote.textContent =
                "The folder download could not be started. " +
                describeCode(
                  outcome.error && outcome.error.message
                    ? outcome.error.message
                    : "Try again.",
                );
              return;
            }
            streamNote.hidden = false;
            streamNote.className = "btrd-muted";
            streamNote.textContent =
              outcome.excluded > 0
                ? "Download started; excluded " +
                  outcome.excluded +
                  " nested " +
                  plural(outcome.excluded, "subvolume") +
                  "."
                : "Download started.";
          },
          { class: "btrd-primary" },
        );
        block.append(streamButton, streamNote);
        reviewBox.append(block);
        reviewBox.hidden = false;
      }
      function showForm() {
        closedForm++;
        clearBlocked();
        reviewBox.hidden = true;
        if (confirmButton) {
          confirmButton.remove();
          confirmButton = null;
        }
        reviewButton.hidden = false;
        reviewButton.disabled = false;
        backButton.hidden = true;
        form.hidden = false;
      }
      const clearNested = () => ui.body.querySelector(".btrd-nested")?.remove();
      let reviewing = false;
      async function submitReview() {
        // A double click must not leave two Confirm buttons.
        if (reviewing) return;
        reviewing = true;
        reviewButton.disabled = true;
        try {
          const values = {};
          for (const input of form.elements) {
            if (!input.name) continue;
            if (input.type === "checkbox") values[input.name] = input.checked;
            else if (input.multiple)
              values[input.name] = [...input.selectedOptions].map(
                (o) => o.value,
              );
            else values[input.name] = input.value;
          }
          // The server refuses an empty name only when the job runs.
          if (["create", "clone", "rename"].includes(action) && !values.name.trim()) {
            reviewButton.disabled = false;
            dialogError(ui.dialog, "Enter a subvolume name.");
            form.querySelector('[name="name"]').focus();
            return;
          }
          if (values.destination_uuid) {
            const destinationSelect = form.querySelector(
              '[name="destination_uuid"]',
            );
            const chosenOption =
              destinationSelect && destinationSelect.options
                ? destinationSelect.options[destinationSelect.selectedIndex]
                : null;
            destinationLabel = chosenOption
              ? chosenOption.textContent
              : values.destination_uuid;
            const destination = (inventory.filesystems || [])
              .flatMap((fs) => fs.subvolumes || [])
              .find((o) => o.ref.uuid === values.destination_uuid);
            values.destination = destination ? destination.ref : undefined;
            delete values.destination_uuid;
          }
          if (action === "properties") {
            if (values.property === "ro")
              values.value = values.ro_value === "true";
            delete values.ro_value;
          }
          if (action === "defrag") {
            const text = String(values.free_limit_gib || "").trim();
            const gib = Number(text);
            values.defrag = {
              compression: values.compression,
              // Anything that is not a positive number goes as typed and is refused by the server.
              ...(text && {
                reserve_bytes:
                  gib > 0 ? String(Math.round(gib * 1024 ** 3)) : text,
              }),
            };
            delete values.compression;
            delete values.free_limit_gib;
          }
          payload = {
            action,
            ref: object.ref,
            // With nothing nested the fields are absent; the request stays the same.
            ...(action === "snapshot" && { children: false, exclude_uuids: [] }),
            ...values,
            ...extra,
          };
          if (payload.destination === undefined) delete payload.destination;
          if (payload.recursive === false) delete payload.recursive;
          clearNested();
          if (action === "restore" && payload.mode === "overwrite")
            delete payload.name;
          reviewed = await perform("review", payload);
          if (
            action === "snapshot" &&
            typeof reviewed.name === "string" &&
            reviewed.name
          )
            payload = { ...payload, name: reviewed.name };
          const summary = reviewed.summary ?? reviewed.scope ?? payload;
          reviewBox.replaceChildren();
          clearBlocked();
          if (
            (action === "delete" || action === "rename") &&
            (summary.blockers?.length || summary.ok === false)
          )
            return showBlocked(summary);
          if (action === "archive" && reviewed.token === null)
            return showArchiveBlocked(summary);
          form.hidden = true;
          const page = el("div", undefined, { class: "btrd-review" });
          if (action === "snapshot" && reviewed.stored_in)
            page.append(
              el(
                "p",
                reviewed.stored_each
                  ? "The snapshots will be stored in " + reviewed.stored_in + ", each in the folder of its own source."
                  : "The snapshot will be stored in " + reviewed.stored_in,
                "btrd-muted",
              ),
            );
          if (action === "delete") {
            const deletePath = summary.path || scopePath(object.ref);
            const rows = [
              [
                "Path",
                deletePath !== "—" ? deletePath : object.name || "—",
              ],
            ];
            if (values.explicit_foreign)
              rows.push([
                "BTRFS Director did not create it: delete it anyway",
                "Yes",
              ]);
            const block = destructiveConfirmBlock(
              page,
              "Are you sure you want to delete this subvolume?",
              rows,
              "Deleting can't be undone.",
            );
            if (summary.nested?.length)
              block.lastElementChild.before(nestedList("Also deleted", summary.nested));
          } else if (action === "restore") {
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(el("h4", "Review the destination before restoring."));
            const dl = el("dl", undefined, {
              class: "btrd-confirmation-values",
            });
            dl.append(el("dt", "Destination"), el("dd", destinationLabel));
            dl.append(
              el("dt", "Restore mode"),
              el(
                "dd",
                values.mode === "overwrite"
                  ? "Overwrite with retained original snapshot"
                  : "New folder (recommended)",
              ),
            );
            if (values.mode !== "overwrite")
              dl.append(el("dt", "Name"), el("dd", payload.name || "—"));
            dl.append(
              el("dt", "Selected paths"),
              el(
                "dd",
                String(
                  ((payload.selection && payload.selection.path_tokens) || [])
                    .length,
                ) +
                  " " +
                  plural(
                    ((payload.selection && payload.selection.path_tokens) || [])
                      .length,
                    "path",
                  ),
              ),
            );
            block.append(
              dl,
              el(
                "p",
                "A new folder keeps existing files untouched; overwrite keeps the original snapshot for recovery.",
              ),
            );
            page.append(block);
            if (reviewed.summary && Array.isArray(reviewed.summary.selected)) {
              const list = el("ul", undefined, { class: "btrd-review-paths" });
              for (const path of reviewed.summary.selected)
                list.append(el("li", path));
              page.append(el("p", "Selected paths", "btrd-label"), list);
            }
          } else if (action === "quota") {
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(el("h4", "Review quota change"));
            const dl = el("dl", undefined, {
              class: "btrd-confirmation-values",
            });
            dl.append(
              el("dt", "Quota action"),
              el(
                "dd",
                {
                  limit: "Set limit (consistent accounting required)",
                  enable: "Enable accounting for entire filesystem",
                  disable: "Disable accounting for entire filesystem",
                  rescan: "Rescan entire filesystem",
                }[values.quota_action] ||
                  values.quota_action ||
                  "—",
              ),
            );
            if (values.quota_action === "limit") {
              dl.append(el("dt", "Qgroup"), el("dd", values.qgroup || "—"));
              dl.append(
                el("dt", "Maximum referenced bytes (exact integer or none)"),
                el("dd", values.limit || "—"),
              );
            }
            block.append(dl);
            page.append(block);
          } else if (action === "device-stats-reset") {
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(el("h4", "Review " + title));
            const dl = el("dl", undefined, {
              class: "btrd-confirmation-values",
            });
            for (const device of summary.devices || [])
              dl.append(
                el("dt", "Device " + device.devid + " · " + device.path),
                el("dd", devicesHealthErrorsText(device)),
              );
            block.append(dl);
            for (const devid of summary.missing || [])
              block.append(
                el("p", "Device " + devid + " is missing: its counts stay."),
              );
            block.append(
              el(
                "p",
                "It only clears the counts and repairs nothing. The old values stay in the job.",
              ),
            );
            page.append(block);
          } else {
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(el("h4", "Review " + title));
            const dl = el("dl", undefined, {
              class: "btrd-confirmation-values",
            });
            for (const [key, value] of reviewRowsFor(
              action,
              payload,
              summary,
              reviewed.scope,
            ))
              dl.append(
                el("dt", key),
                el(
                  "dd",
                  value === null || value === undefined || value === ""
                    ? "—"
                    : String(value),
                ),
              );
            block.append(dl);
            if (action === "defrag")
              block.append(
                el("div", DEFRAG_WARNING, {
                  class: "btrd-callout btrd-callout-warning",
                }),
              );
            if (
              action === "balance-start" ||
              action === "balance-pause" ||
              action === "balance-resume" ||
              action === "balance-cancel"
            ) {
              block.prepend(balanceReviewHead(block.querySelector("h4")));
              for (const warning of [summary?.schedule_warning, summary?.space_warning])
                if (typeof warning === "string" && warning)
                  block.append(el("div", warning, { class: "btrd-callout btrd-callout-warning" }));
              block.append(
                el(
                  "div",
                  "Queued as one Director Job with pre-execution revalidation of filesystem identity, writable state, and idle maintenance locks.",
                  { class: "btrd-callout btrd-balance-info" },
                ),
              );
            }
            page.append(block);
          }
          reviewBox.append(page);
          reviewBox.hidden = false;
          reviewButton.hidden = true;
          backButton.hidden = false;
          confirmButton = button(
            action === "balance-start" ? "Confirm & start balance" : "Confirm",
            async () => {
              confirmButton.disabled = true;
              try {
                const result = await perform("execute", {
                  token: reviewed.token,
                  action,
                  payload,
                });
                closeLayer(ui.layer);
                message(
                  result && result.job
                    ? "Queued: " + result.job.id
                    : "Operation recorded",
                );
                if (action === "quota") {
                  const fs = fsOf(object);
                  if (fs) quotaCache.delete(fs.fsid);
                }
                if (typeof hooks.onConfirmed === "function")
                  hooks.onConfirmed(result, action, object);
                await load();
              } catch {
                confirmButton.disabled = false;
              }
            },
            { "data-confirm": true },
          );
          if (DANGER_ACTIONS.includes(action)) {
            confirmButton.classList.add("btrd-danger");
            confirmButton.setAttribute("data-confirm-operation", "");
            confirmButton.setAttribute("data-confirm-kind", "destructive");
          } else confirmButton.classList.add("btrd-primary");
          ui.foot.append(confirmButton);
        } catch (error) {
          reviewButton.disabled = false;
          // A read-only one whose content the stored list does not know yet had no choice to offer.
          if (action === "delete" && error?.code === "NESTED_SUBVOLUMES" && !form.querySelector('[name="recursive"]'))
            field(form, RECURSIVE, "recursive", "checkbox");
          // Named before the choice is offered again, as ZFS Director lists what a destroy takes.
          if (action === "delete" && error?.nested?.length)
            form.after(nestedList("Inside it", error.nested));
        } finally {
          reviewing = false;
        }
      }
    }
    function nestedList(title, rows) {
      const box = el("div", undefined, { class: "btrd-nested" });
      const list = el("ul", undefined, { class: "btrd-nested-list", tabindex: "0" });
      for (const row of rows) {
        const item = el("li", row.path);
        if (row.ro) item.append(" ", el("span", "read-only", "btrd-muted"));
        list.append(item);
      }
      box.append(el("p", title + " (" + rows.length + ")", "btrd-label"), list);
      return box;
    }
    // ---------- Quota modal ----------
    function quotaModal(object, extra = {}, hooks = {}) {
      const fs = fsOf(object);
      if (!fs) return;
      const ui = openActionDialog("Quota");
      const quotaPath = scopePath(object.ref);
      const identity = el(
        "p",
        quotaPath !== "—" ? quotaPath : object.name || fs.mountpoint,
        { class: "btrd-form-target" },
      );
      ui.body.append(identity);
      const statusBox = el("section", undefined, {
        class: "btrd-quota-status",
      });
      ui.body.append(statusBox);
      const form = el("form", undefined, { class: "btrd-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      const reviewBox = el("div", undefined, { class: "btrd-review-box" });
      reviewBox.hidden = true;
      ui.body.append(form, reviewBox);
      let quota = null,
        loading = true,
        reviewed = null,
        payload = null,
        confirmButton = null;
      const actionSelect = field(
        form,
        "Quota action",
        "quota_action",
        [
          {
            value: "limit",
            label: "Set limit (consistent accounting required)",
          },
          { value: "enable", label: "Enable accounting for entire filesystem" },
          { value: "rescan", label: "Rescan entire filesystem" },
          { value: "disable", label: "Disable accounting for entire filesystem" },
        ],
        "limit",
      );
      const qgroupInput = field(form, "Qgroup", "qgroup", []);
      const qgroupWrap = qgroupInput.closest("label");
      // Number and unit, as the quota field of ZFS Director.
      const limitInput = field(
        form,
        "Referenced limit (0 for no limit)",
        "limit",
        "text",
        "",
        { inputmode: "decimal", maxlength: "32" },
      );
      const unitInput = field(
        form,
        "Quota unit",
        "limit_unit",
        [
          { value: "M", label: "MiB" },
          { value: "G", label: "GiB" },
          { value: "T", label: "TiB" },
        ],
        "M",
      );
      const limitError = el("p", "", { class: "btrd-error btrd-menu-error", role: "alert" });
      form.append(limitError);
      // Exact bytes with integers only; a fraction of a byte is cut. null for what is not a limit.
      function limitBytes() {
        const text = limitInput.value.trim();
        const found = /^([0-9]+)(?:\.([0-9]+))?$/.exec(text);
        if (!found) return null;
        const unit = 1n << { M: 20n, G: 30n, T: 40n }[unitInput.value],
          fraction = found[2] || "";
        const total =
          BigInt(found[1]) * unit +
          (BigInt(fraction || "0") * unit) / 10n ** BigInt(fraction.length);
        // 0 is no limit, as in ZFS Director; the kernel would take 0 as "nothing fits".
        if (total === 0n) return "none";
        return total <= 18446744073709551615n ? String(total) : null;
      }
      // The limit the selected qgroup has now.
      function presentLimit() {
        const group = (quota?.groups_included ? quota.groups || [] : []).find(
          (item) => item.id === qgroupInput.value,
        );
        return group?.max_referenced ?? null;
      }
      // Filled in exactly, so an untouched field changes nothing. Typed text stays.
      let filledFor = null;
      function fillLimit() {
        const present = presentLimit(),
          key = qgroupInput.value + " " + present;
        if (key === filledFor) return;
        filledFor = key;
        const value = BigInt(present ?? 0);
        const [unit, shift] =
          value && value % (1n << 40n) === 0n
            ? ["T", 40n]
            : value && value % (1n << 30n) === 0n
              ? ["G", 30n]
              : ["M", 20n];
        // A power of two divides into a finite decimal fraction.
        const size = 1n << shift,
          fraction = String(((value % size) * 10n ** shift) / size)
            .padStart(Number(shift), "0")
            .replace(/0+$/, "");
        limitInput.value = value / size + (fraction ? "." + fraction : "");
        unitInput.value = unit;
      }
      const backButton = button("Back", () => showForm(), {
        class: "btrd-secondary",
      });
      backButton.hidden = true;
      const reviewButton = button("Review", () => submitReview(), {
        "data-review-submit": true,
        class: "btrd-primary",
      });
      const refreshStatus = button("Refresh status", () => loadStatus(), {
        class: "btrd-secondary btrd-quota-refresh",
      });
      ui.foot.append(backButton, reviewButton);
      actionSelect.addEventListener("change", () => {
        syncFormState();
      });
      qgroupInput.addEventListener("change", () => {
        limitError.textContent = "";
        applyState();
      });
      function optionFor(value) {
        return [...actionSelect.options].find(
          (option) => option.value === value,
        );
      }
      function applyState() {
        const known = Boolean(quota && quota.known);
        const state = known ? quota.state : null;
        const enabled = state && state.enabled === true,
          consistent = state && state.consistent === true,
          rescan = state && state.rescan_running === true;
        const rules = {
          limit: {
            allowed: known && enabled && consistent && !rescan,
            title: !known
              ? "Quota state is unknown."
              : rescan
                ? "Quota rescan is running."
                : !enabled
                  ? "Quota accounting is disabled."
                  : !consistent
                    ? "Quota accounting is inconsistent; rescan first."
                    : "",
          },
          enable: {
            allowed: known && !enabled && consistent && !rescan,
            title: !known
              ? "Quota state is unknown."
              : rescan
                ? "Quota rescan is running."
                : enabled
                  ? "Quota accounting is already enabled."
                  : "Quota accounting is inconsistent; rescan first.",
          },
          rescan: {
            allowed: known && enabled && !rescan && state.mode !== "squota",
            title: !known
              ? "Quota state is unknown."
              : rescan
                ? "Quota rescan is running."
                : state.mode === "squota"
                  ? "Simple quotas (squota) have no rescan."
                  : "Quota accounting is disabled.",
          },
          disable: {
            allowed: known && enabled && !rescan,
            title: !known
              ? "Quota state is unknown."
              : rescan
                ? "Quota rescan is running."
                : "Quota accounting is disabled.",
          },
        };
        for (const value of ["limit", "enable", "rescan", "disable"]) {
          const option = optionFor(value);
          if (!option) continue;
          option.disabled = loading || !rules[value].allowed;
          option.title = rules[value].allowed ? "" : rules[value].title;
        }
        actionSelect.disabled = loading || rescan || !known;
        if (actionSelect.disabled && rescan && known) {
          actionSelect.title =
            "Quota actions are unavailable while a rescan is running.";
          const rescanOption = optionFor("rescan");
          if (
            rescanOption &&
            !actionSelect.querySelector("option[data-rescan-note]")
          ) {
            const note = el(
              "option",
              "Quota actions are unavailable while a rescan is running.",
              {
                value: "rescan-blocked",
                disabled: true,
                "data-rescan-note": "",
              },
            );
            actionSelect.prepend(note);
            actionSelect.value = "rescan-blocked";
          }
        } else {
          actionSelect.title = "";
          const note = actionSelect.querySelector("option[data-rescan-note]");
          if (note) note.remove();
        }
        const current = optionFor(actionSelect.value);
        if ((!current || current.disabled) && known) {
          const fallback = ["limit", "enable", "rescan"].find(
            (value) => rules[value].allowed,
          );
          if (fallback) actionSelect.value = fallback;
          else if (actionSelect.querySelector("option[data-rescan-note]"))
            actionSelect.value = "rescan-blocked";
          // Nothing safe to preselect: Disable is chosen by hand only.
          else actionSelect.selectedIndex = -1;
        }
        const groups =
          quota &&
          quota.known &&
          quota.groups_included &&
          Array.isArray(quota.groups)
            ? quota.groups
            : [];
        const defaultQgroup = "0/" + object.ref.subvol_id;
        const previous = qgroupInput.value;
        qgroupInput.replaceChildren();
        const ids = groups.map((group) => group.id);
        if (!ids.includes(defaultQgroup)) ids.unshift(defaultQgroup);
        for (const id of ids)
          qgroupInput.append(el("option", qgroupLabel(object.ref.fsid, id), { value: id }));
        qgroupInput.value = ids.includes(previous) ? previous : defaultQgroup;
        const limitSelected = actionSelect.value === "limit";
        if (qgroupWrap) qgroupWrap.hidden = !limitSelected;
        qgroupInput.disabled = !limitSelected || loading;
        limitInput.disabled = loading || !known;
        unitInput.disabled = limitInput.disabled;
        limitInput.closest("label").hidden = !limitSelected;
        unitInput.closest("label").hidden = !limitSelected;
        if (limitSelected && known && !loading) fillLimit();
        reviewButton.disabled =
          loading || !known || !rules[actionSelect.value]?.allowed;
      }
      function syncFormState() {
        const limitSelected = actionSelect.value === "limit";
        if (qgroupWrap) qgroupWrap.hidden = !limitSelected;
        qgroupInput.disabled = !limitSelected;
        applyState();
      }
      function renderQuotaStatus() {
        statusBox.replaceChildren();
        const line = el("p", undefined, { class: "btrd-quota-line" });
        if (loading) {
          line.textContent = "Loading quota state…";
          line.className = "btrd-muted";
          statusBox.append(line, refreshStatus);
          return;
        }
        if (!quota || !quota.known) {
          let text = "Quota state is unknown. Quota status could not be read.";
          if (quota && quota.capabilityUnavailable)
            text =
              "Quota state is unknown. Native quota capability is unavailable." +
              (quota.reason ? " " + quota.reason : "");
          else if (
            quota &&
            quota.reason &&
            quota.reason !== "QUOTA_STATE_UNKNOWN"
          )
            text = "Quota: Unknown · " + quota.reason;
          line.textContent = text;
          line.className = "btrd-error";
        } else if (!quota.state.enabled) {
          line.textContent =
            "Quota accounting is disabled for this filesystem.";
          line.className = "btrd-muted";
        } else if (quota.state.rescan_running) {
          line.textContent =
            "Quota accounting is enabled. A rescan is running" +
            (quota.state.rescan_progress
              ? " (position " + quota.state.rescan_progress + ")"
              : "") +
            "; referenced and exclusive usage are unknown until it finishes.";
          line.className = "btrd-muted";
        } else if (!quota.state.consistent) {
          line.textContent =
            "Quota accounting is enabled but inconsistent. Referenced and exclusive usage are unknown until a rescan completes.";
          line.className = "btrd-muted";
        } else {
          line.textContent = "Quota accounting is enabled and consistent.";
          line.className = "btrd-muted";
        }
        const head = el("div", undefined, { class: "btrd-quota-status-head" });
        head.append(line, refreshStatus);
        statusBox.append(head);
        if (quota && quota.known && quota.state.enabled)
          statusBox.append(
            el(
              "p",
              quota.state.mode === "squota"
                ? "Accounting mode: simple quotas (squota). Each extent counts for the subvolume that allocated it; these figures are not comparable with classic qgroups."
                : "Accounting mode: classic qgroups.",
              "btrd-muted",
            ),
          );
        for (const alert of (quota && quota.alerts) || [])
          statusBox.append(
            el(
              "p",
              String(alert.reason).replace(/(?<=Qgroup )0\/\d+/, (id) => qgroupLabel(object.ref.fsid, id)),
              alert.severity === "error"
                ? { class: "btrd-error" }
                : { class: "btrd-notice", "data-severity": "warning" },
            ),
          );
        if (
          quota &&
          quota.known &&
          quota.state.enabled &&
          quota.state.consistent &&
          !quota.state.rescan_running
        ) {
          const groups =
            quota.groups_included && Array.isArray(quota.groups)
              ? quota.groups
              : [];
          if (!groups.length)
            statusBox.append(
              el("p", "No qgroups were reported.", "btrd-muted"),
            );
          else {
            const shown = groups.slice(0, 100);
            const wrap = el("div", undefined, { class: "btrd-table-wrap" });
            const table = el("table", undefined, {
              class: "btrd-table btrd-readable-table btrd-quota-table",
            });
            const thead = el("thead"),
              hr = el("tr");
            for (const label of [
              "Qgroup",
              "Referenced",
              "Exclusive",
              "Referenced limit",
              "Exclusive limit",
            ]) {
              const th = el("th", label);
              th.scope = "col";
              hr.append(th);
            }
            thead.append(hr);
            table.append(thead);
            const tbody = el("tbody");
            const limit = (value) =>
              value === null || value === undefined
                ? el("td", "none", { class: "is-num" })
                : el("td", bytes(value), { class: "is-num", title: value + " bytes" });
            for (const group of shown) {
              const tr = el("tr");
              tr.append(
                el("td", qgroupLabel(object.ref.fsid, group.id)),
                el("td", bytes(group.referenced), { class: "is-num", title: group.referenced + " bytes" }),
                el("td", bytes(group.exclusive), { class: "is-num", title: group.exclusive + " bytes" }),
                limit(group.max_referenced),
                limit(group.max_exclusive),
              );
              tbody.append(tr);
            }
            table.append(tbody);
            wrap.append(table);
            statusBox.append(wrap);
            if (groups.length > 100)
              statusBox.append(
                el(
                  "p",
                  "Showing the first 100 of " + groups.length + " qgroups.",
                  "btrd-muted",
                ),
              );
          }
          // A simple quota counts an extent only for the subvolume that allocated it.
          if (quota.state.mode !== "squota")
            statusBox.append(
              el(
                "p",
                "Qgroup counters are not additive; shared extents count toward each referencing qgroup.",
                "btrd-muted",
              ),
            );
        }
      }
      // The dialog was asked for: it reads the disk.
      async function loadStatus() {
        loading = true;
        renderQuotaStatus();
        applyState();
        quota = await loadQuota(fs, true);
        loading = false;
        renderQuotaStatus();
        applyState();
      }
      function showForm() {
        reviewBox.hidden = true;
        if (confirmButton) {
          confirmButton.remove();
          confirmButton = null;
        }
        reviewButton.hidden = false;
        reviewButton.disabled = false;
        backButton.hidden = true;
        form.hidden = false;
      }
      async function submitReview() {
        limitError.textContent = "";
        const limit = actionSelect.value === "limit" ? limitBytes() : "";
        if (limit === null) {
          limitError.textContent = limitInput.value.trim()
            ? "Enter a number such as 10 or 1.5, up to 16 million TiB, or 0 for no limit."
            : "Enter a limit, or 0 for no limit.";
          return;
        }
        if (
          actionSelect.value === "limit" &&
          limit === String(presentLimit() ?? "none")
        ) {
          limitError.textContent = "The limit is unchanged.";
          return;
        }
        reviewButton.disabled = true;
        try {
          const values = {
            quota_action: actionSelect.value,
            limit,
          };
          if (values.quota_action === "limit")
            values.qgroup = qgroupInput.value;
          payload = { action: "quota", ref: object.ref, ...values, ...extra };
          reviewed = await perform("review", payload);
          const summary = reviewed.summary ?? reviewed.scope ?? payload;
          reviewBox.replaceChildren();
          form.hidden = true;
          const block = el("div", undefined, { class: "btrd-confirmation" });
          block.append(el("h4", "Review quota change"));
          const dl = el("dl", undefined, { class: "btrd-confirmation-values" });
          dl.append(
            el("dt", "Quota action"),
            el(
              "dd",
              {
                limit: "Set limit (consistent accounting required)",
                enable: "Enable accounting for entire filesystem",
                rescan: "Rescan entire filesystem",
                disable: "Disable accounting for entire filesystem",
              }[values.quota_action] || values.quota_action,
            ),
          );
          if (values.quota_action === "limit") {
            dl.append(el("dt", "Qgroup"), el("dd", qgroupLabel(object.ref.fsid, values.qgroup)));
            dl.append(
              el("dt", "Maximum referenced"),
              el(
                "dd",
                values.limit === "none"
                  ? "No limit (unlimited)"
                  : bytes(values.limit) + " · " + values.limit + " bytes",
              ),
            );
          }
          block.append(dl);
          if (["enable", "rescan"].includes(values.quota_action))
            block.append(
              el(
                "p",
                "The rescan of the whole filesystem runs in the background. Use Refresh status to follow it.",
                "btrd-muted",
              ),
            );
          // An irreversible removal is ticked before it is confirmed, as in ZFS Director.
          const removal = values.quota_action === "disable";
          let ack = null;
          if (removal) {
            const node = el("form", undefined, { class: "btrd-form" });
            node.addEventListener("submit", (event) => event.preventDefault());
            ack = field(
              node,
              "Disable quotas and lose all limits and usage numbers",
              "acknowledge",
              "checkbox",
            );
            block.append(
              el(
                "div",
                "Limits stop applying on the entire filesystem. All limits and usage numbers are lost. This cannot be undone. Enabling quotas again starts a new count; the limits have to be set again.",
                { class: "btrd-callout btrd-callout-warning" },
              ),
              node,
            );
          }
          const page = el("div", undefined, { class: "btrd-review" });
          page.append(block);
          reviewBox.append(page);
          reviewBox.hidden = false;
          reviewButton.hidden = true;
          backButton.hidden = false;
          confirmButton = button(
            "Confirm",
            async () => {
              confirmButton.disabled = true;
              try {
                const result = await perform("execute", {
                  token: reviewed.token,
                  action: "quota",
                  payload,
                });
                closeLayer(ui.layer);
                message(
                  result && result.job
                    ? "Queued: " + result.job.id
                    : "Operation recorded",
                );
                quotaCache.delete(fs.fsid);
                if (typeof hooks.onConfirmed === "function")
                  hooks.onConfirmed(result, "quota", object);
                await load();
              } catch {
                confirmButton.disabled = false;
              }
            },
            { "data-confirm": true, class: removal ? "btrd-danger" : "btrd-primary" },
          );
          if (removal) {
            confirmButton.setAttribute("data-confirm-operation", "");
            confirmButton.setAttribute("data-confirm-kind", "destructive");
            confirmButton.disabled = true;
            const confirm = confirmButton;
            ack.addEventListener("change", () => {
              confirm.disabled = !ack.checked;
            });
          }
          ui.foot.append(confirmButton);
        } catch {
          reviewButton.disabled = false;
        }
      }
      loadStatus();
    }
    // ---------- Snapshot File Manager ----------
    function openSelectedFileManager(object) {
      if (!object) return;
      if (object.ro) {
        openFileManager(object);
        return;
      }
      const fs = fsOf(object);
      const snaps = fs ? snapshotScopeFor(fs) : [];
      if (!snaps.length) {
        message(
          "No read-only snapshots are available in this filesystem.",
          true,
        );
        return;
      }
      chooseTab("files");
    }
    function openDiffJob(job) {
      if (!job) return;
      const fromMeta = job.payload?.from_meta || null;
      const fromRef = job.payload?.from_ref || fromMeta?.ref || (job.scope?.objects || [])[0] || null;
      if (!fromRef) return;
      let snap = null;
      for (const fs of inventory?.filesystems || []) {
        for (const obj of fs.subvolumes || []) {
          if (obj.ref?.uuid === fromRef.uuid) {
            snap = obj;
            break;
          }
        }
        if (snap) break;
      }
      if (!snap) {
        snap = {
          name: fromMeta?.name || decodePathToken(fromRef.path_token || ""),
          ro: true,
          ref: fromRef,
          otime_sec: fromMeta?.otime || null,
        };
      }
      openFileManager(snap, job);
    }
    function openFileManager(snapshot, initialDiffJob = null) {
      const opener = doc.activeElement;
      if (!snapshot || fm) {
        if (fm) fm.dispose();
      }
      const fs = fsOf(snapshot);
      const identity =
        (fs ? fs.mountpoint + "/" : "") + (snapshot.name || snapshot.ref.uuid);
      const layer = el("div", undefined, { class: "btrd-layer" });
      const host = el("section", undefined, {
        class: "btrd-file-dialog btrd-explorer",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": "Snapshot File Manager",
      });
      let disposed = false,
        generation = 0,
        ready = false,
        available = true,
        path = "",
        offset = 0,
        limit = 100,
        total = 0,
        search = "",
        sortVal = "name:asc",
        kindVal = "all",
        entries = [],
        formBusy = false,
        streamBusy = false,
        hidden = false,
        restoreOpen = false,
        restoreBusy = false,
        restoreGeneration = 0,
        formDiffMode = false,
        pendingRestore = null;
      let diffOn = Boolean(initialDiffJob),
        diffShowing = false,
        diffInfo = null,
        diffJob = initialDiffJob || null,
        diffPage = null,
        diffPath = "",
        diffView = "folders",
        diffKinds = new Set(["added", "modified", "deleted", "renamed", "attributes"]),
        diffFilter = "",
        diffOffset = 0,
        diffBusy = false,
        diffStaleLive = false,
        diffWarning = "",
        diffReadyPending = false,
        diffGeneration = 0,
        diffElapsedTimer = null,
        diffFilterTimer = null;
      const diffSelected = new Map();
      const chosen = new Map(),
        trackedJobs = new Map(),
        downloading = new Set();
      let jobFingerprint = "",
        jobTimer = null,
        debounce = null;
      const events = new AbortController();
      const signal = events.signal;
      host.tabIndex = -1;
      const header = el("header", undefined, { class: "btrd-explorer-header" });
      const headingWrap = el("div");
      const heading = el("h3");
      heading.append(svgIcon("snapshot"), el("span", "Snapshot File Manager / Diff"));
      const identityNode = el("p", identity, "btrd-muted");
      identityNode.title = identity;
      const notice = el(
        "p",
        diffOn
          ? "Read-only comparison · Nothing is changed until you restore."
          : "Read-only snapshot · Select files to download or restore.",
        "btrd-muted",
      );
      headingWrap.append(heading, identityNode, notice);
      const diffToggle = el("button", undefined, {
        type: "button",
        class: "btrd-diff-toggle",
        "data-diff-toggle": "",
        "aria-pressed": String(diffOn),
      });
      const diffPill = el("span", undefined, {
        class: "btrd-diff-toggle-pill",
        "aria-hidden": "true",
      });
      const diffToggleText = el("span", diffOn ? "Diff: On" : "Diff: Off");
      diffToggle.append(diffPill, diffToggleText);
      const closeButton = button(
        [svgIcon("close"), el("span", "Close")],
        () => close(),
        { class: "btrd-explorer-close" },
      );
      const headerActions = el("div", undefined, {
        class: "btrd-explorer-header-actions",
      });
      headerActions.append(diffToggle, closeButton);
      header.append(headingWrap, headerActions);
      host.append(header);
      // Unified Diff inline controls (hidden while Diff: Off)
      const diffBar = el("div", undefined, { class: "btrd-diff-bar" });
      diffBar.hidden = true;
      const diffSelectLabel = el("label");
      diffSelectLabel.append(el("span", "Compare with"));
      const diffSelect = el("select", undefined, { "aria-label": "Compare with" });
      diffSelectLabel.append(diffSelect);
      const diffHint = el("span", "", "btrd-diff-hint");
      const diffCompareBtn = button("Compare", () => startDiff(false, ""), {
        class: "btrd-primary",
        "data-diff-compare": "",
      });
      diffCompareBtn.disabled = true;
      const diffSummaryRight = el("span", "", "btrd-diff-summary-right");
      diffBar.append(diffSelectLabel, diffHint, diffCompareBtn, diffSummaryRight);
      const diffRunningBar = el("div", undefined, {
        class: "btrd-diff-running",
        role: "status",
      });
      diffRunningBar.hidden = true;
      const diffBanner = el("div", undefined, { class: "btrd-diff-banner" });
      diffBanner.hidden = true;
      const diffDirection = el("div", undefined, { class: "btrd-diff-direction" });
      diffDirection.hidden = true;
      const diffNavRow = el("div", undefined, { class: "btrd-diff-navrow" });
      diffNavRow.hidden = true;
      const diffCrumbs = el("nav", undefined, {
        class: "btrd-explorer-path",
        "aria-label": "Diff path",
      });
      const diffSeg = el("div", undefined, {
        class: "btrd-diff-seg",
        role: "group",
        "aria-label": "Diff view mode",
      });
      const segFolders = button(
        "Folders",
        () => {
          if (diffView === "folders") return;
          diffView = "folders";
          diffOffset = 0;
          loadDiffPage();
        },
        { "aria-pressed": "true" },
      );
      const segFlat = button(
        "All changes",
        () => {
          if (diffView === "flat") return;
          diffView = "flat";
          diffOffset = 0;
          loadDiffPage();
        },
        { "aria-pressed": "false" },
      );
      diffSeg.append(segFolders, segFlat);
      diffNavRow.append(diffCrumbs, diffSeg);
      const diffToolbar = el("div", undefined, { class: "btrd-diff-toolbar" });
      diffToolbar.hidden = true;
      const diffKindsWrap = el("div", undefined, {
        class: "btrd-diff-kinds",
        role: "group",
        "aria-label": "Filter by change kind",
      });
      const diffKindButtons = new Map();
      for (const [k, label] of [
        ["added", "Added"],
        ["modified", "Modified"],
        ["deleted", "Deleted"],
        ["renamed", "Renamed"],
        ["attributes", "Attributes only"],
      ]) {
        const countSpan = el("span", "0", "btrd-diff-kind-n");
        const b = button([el("span", label), countSpan], () => {
          if (diffKinds.has(k)) diffKinds.delete(k);
          else diffKinds.add(k);
          b.setAttribute("aria-pressed", String(diffKinds.has(k)));
          diffOffset = 0;
          loadDiffPage();
        }, {
          class: "btrd-diff-kind",
          "data-kind": k,
          "aria-pressed": "true",
        });
        diffKindButtons.set(k, { button: b, count: countSpan });
        diffKindsWrap.append(b);
      }
      const diffSearch = el("input", undefined, {
        type: "search",
        placeholder: "Filter names…",
        "aria-label": "Filter diff names",
        autocomplete: "off",
      });
      diffToolbar.append(diffKindsWrap, diffSearch);
      const diffControls = el("div", undefined, { class: "btrd-diff-controls" });
      diffControls.hidden = true;
      const diffSelBar = el("div", undefined, { class: "btrd-diff-selection" });
      const diffSelAll = button(
        [svgIcon("check"), el("span", "Select all on this page")],
        () => {
          for (const row of diffPage?.entries || []) {
            if (!row.is_nav_folder && isDiffRowRestorable(row) && row.available !== false)
              diffSelected.set(row.path_token || row.path, row);
          }
          syncDiffSelection();
        },
        { "aria-label": "Select all diff entries on this page" },
      );
      const diffSelClear = button(
        [svgIcon("clear"), el("span", "Clear selection")],
        () => {
          diffSelected.clear();
          syncDiffSelection();
        },
        { "aria-label": "Clear diff selection" },
      );
      const diffSelCount = el("span", "0 selected", "btrd-muted btrd-mono");
      diffSelBar.append(diffSelAll, diffSelClear, diffSelCount);
      const diffPagBar = el("div", undefined, { class: "btrd-diff-pagination" });
      const diffPrev = button(
        [svgIcon("chevron-left"), el("span", "Previous")],
        () => {
          diffOffset = Math.max(0, diffOffset - 200);
          loadDiffPage();
        },
        { "aria-label": "Previous diff page" },
      );
      const diffPageCount = el("span", "", "btrd-muted");
      const diffNext = button(
        [svgIcon("chevron-right"), el("span", "Next")],
        () => {
          diffOffset += 200;
          loadDiffPage();
        },
        { "aria-label": "Next diff page" },
      );
      diffPagBar.append(diffPrev, diffPageCount, diffNext);
      const diffBulkBar = el("div", undefined, {
        class: "btrd-diff-bulk btrd-buttons",
      });
      const diffBulkRestore = button(
        [svgIcon("restore"), el("span", "Restore…")],
        () => openDiffRestore([...diffSelected.values()]),
        { "aria-label": "Restore selected changes" },
      );
      const diffBulkZip = button(
        [svgIcon("archive"), el("span", "Download ZIP")],
        () => queueDiffArchive([...diffSelected.values()]),
        { "aria-label": "Download selected diff files as ZIP" },
      );
      diffBulkBar.append(diffBulkRestore, diffBulkZip);
      diffControls.append(diffSelBar, diffPagBar, diffBulkBar);
      const diffWrap = el("div", undefined, { class: "btrd-diff-list" });
      diffWrap.hidden = true;
      host.append(
        diffBar,
        diffRunningBar,
        diffBanner,
        diffDirection,
        diffNavRow,
        diffToolbar,
        diffControls,
      );
      const crumbs = el("nav", undefined, {
        class: "btrd-explorer-path",
        "aria-label": "Snapshot path",
      });
      const rootCrumb = button("Snapshot root", () => go(""), {
        class: "btrd-crumb",
      });
      rootCrumb.prepend(svgIcon("snapshot"));
      const crumbPath = el("span", "/", "btrd-crumb-path");
      crumbs.append(rootCrumb, crumbPath);
      host.append(crumbs);
      const jobsSection = el("section", undefined, {
        class: "btrd-explorer-jobs",
      });
      jobsSection.hidden = true;
      const jobLine = el("div", undefined, {
        class: "btrd-explorer-job-summary",
      });
      const jobMessage = el("span");
      jobMessage.setAttribute("role", "status");
      jobMessage.setAttribute("aria-live", "polite");
      const jobProgress = el("progress", undefined, {
        "aria-label": "Operation progress",
      });
      jobProgress.max = 100;
      jobProgress.hidden = true;
      const viewedErrors = new Set();
      const jobErrorText = el("span");
      const jobError = button(
        jobErrorText,
        () => {
          jobDetails.open = true;
          markErrorsViewed();
        },
        { class: "btrd-error", "aria-label": "Operation errors" },
      );
      jobError.hidden = true;
      const downloadZip = button(
        [svgIcon("download"), el("span", "Download")],
        () => {},
        { class: "btrd-download-zip" },
      );
      downloadZip.hidden = true;
      jobLine.append(jobMessage, jobProgress, jobError, downloadZip);
      const jobDetails = el("details", undefined, {
        class: "btrd-explorer-jobs-details",
      });
      const jobToggle = el("summary", "Details");
      const jobList = el("div", undefined, {
        class: "btrd-explorer-job-list",
      });
      jobDetails.append(jobToggle, jobList);
      jobDetails.addEventListener("toggle", () => {
        if (jobDetails.open) markErrorsViewed();
      });
      jobLine.append(jobDetails);
      jobsSection.append(jobLine);
      host.append(jobsSection);
      const bar = el("div", undefined, { class: "btrd-explorer-toolbar" });
      const up = iconButton("up", "Parent", () => go(lastParent), {
        class: "btrd-explorer-up",
        title: "Parent folder",
      });
      const filter = el("input", undefined, {
        type: "search",
        placeholder: "Filter names...",
        "aria-label": "Filter names",
        autocomplete: "off",
      });
      const kindSelect = el("select", undefined, {
        "aria-label": "File types",
      });
      for (const [value, label] of [
        ["all", "All types"],
        ["file", "Files only"],
        ["directory", "Folders only"],
      ])
        kindSelect.append(el("option", label, { value }));
      const sortSelect = el("select", undefined, {
        "aria-label": "Sort files",
      });
      for (const [value, label] of [
        ["name:asc", "Name A–Z"],
        ["name:desc", "Name Z–A"],
        ["size:desc", "Largest first"],
        ["size:asc", "Smallest first"],
        ["mtime:desc", "Newest first"],
        ["mtime:asc", "Oldest first"],
      ])
        sortSelect.append(el("option", label, { value }));
      const showHidden = iconButton(
        "eye",
        "Show hidden files",
        () => {
          hidden = !hidden;
          showHidden.setAttribute("aria-pressed", String(hidden));
          offset = 0;
          load();
        },
        {
          class: "btrd-explorer-hidden",
          title: "Show hidden files — Show files and folders whose names start with a dot. Off by default.",
        },
      );
      showHidden.setAttribute("aria-pressed", "false");
      const refreshFiles = iconButton(
        "refresh",
        "Refresh files",
        () => load(),
        { class: "btrd-explorer-refresh" },
      );
      bar.append(up, filter, kindSelect, sortSelect, showHidden, refreshFiles);
      host.append(bar);
      const statusBox = el("div", undefined, { class: "btrd-explorer-status", "data-explorer-status": "" });
      statusBox.setAttribute("role", "status");
      host.append(statusBox);
      const wrap = el("div", undefined, { class: "btrd-explorer-list" });
      const table = el("table", undefined, {
        class: "btrd-table btrd-file-table",
      });
      const thead = el("thead"),
        headRow = el("tr");
      for (const label of ["Select", "Name", "Size", "Modified", "Actions"]) {
        const th = el("th", label);
        th.scope = "col";
        headRow.append(th);
      }
      thead.append(headRow);
      const tbody = el("tbody");
      table.append(thead, tbody);
      wrap.append(table);
      const controls = el("div", undefined, {
        class: "btrd-explorer-controls",
      });
      const selectionBar = el("div", undefined, {
        class: "btrd-explorer-selection",
      });
      const selectPage = button(
        [svgIcon("check"), el("span", "Select page")],
        () => selectVisiblePage(),
        { class: "btrd-select-page", "aria-label": "Select page" },
      );
      const clearSelection = button(
        [svgIcon("clear"), el("span", "Clear selection")],
        () => {
          chosen.clear();
          syncSelection();
        },
        { "aria-label": "Clear selection" },
      );
      const selectedCount = el("span", "Selected: 0");
      const selectedCounter = button(
        [svgIcon("details"), selectedCount],
        () => openSelection(),
        {
          class: "btrd-selected-counter",
          "aria-label": "Review selected files",
          title: "See and remove selected paths across all folders and pages.",
        },
      );
      selectedCounter.disabled = true;
      const selectionContext = el("small", "", {
        class: "btrd-explorer-selection-context",
      });
      selectionContext.hidden = true;
      selectionBar.append(
        selectPage,
        clearSelection,
        selectedCounter,
        selectionContext,
      );
      const paginationBar = el("div", undefined, {
        class: "btrd-explorer-pagination",
      });
      const previousPage = button(
        [svgIcon("chevron-left"), el("span", "Previous")],
        () => {
          offset = Math.max(0, offset - limit);
          load();
        },
        { "aria-label": "Previous page", title: "Previous page" },
      );
      const nextPage = button(
        [svgIcon("chevron-right"), el("span", "Next")],
        () => {
          offset += limit;
          load();
        },
        { "aria-label": "Next page", title: "Next page" },
      );
      const pageCount = el("span", undefined, "btrd-muted");
      paginationBar.append(previousPage, pageCount, nextPage);
      const bulkBar = el("div", undefined, {
        class: "btrd-explorer-bulk btrd-buttons",
      });
      const restoreFiles = button(
        [svgIcon("restore"), el("span", "Restore files")],
        () => openRestoreForm(),
        { "aria-label": "Restore files" },
      );
      const prepareZip = button(
        [svgIcon("archive"), el("span", "Prepare ZIP")],
        () => queueArchive([...chosen.keys()]),
        { "aria-label": "Prepare ZIP" },
      );
      const downloadFolder = button(
        [svgIcon("download"), el("span", "Download folder")],
        () => streamFolder([...chosen.keys()]),
        {
          "aria-label": "Download folder",
          title:
            "Download the selection as one ZIP streamed directly from the snapshot; no 512 MiB limit.",
        },
      );
      downloadFolder.disabled = true;
      bulkBar.append(restoreFiles, prepareZip, downloadFolder);
      controls.append(selectionBar, paginationBar, bulkBar);
      if (gated("restore")) {
        restoreFiles.title = CODE_TEXT.DESTRUCTIVE_MODE_OFF;
        controls.append(modeNote("restore files"));
      }
      host.append(controls);
      const content = el("div", undefined, { class: "btrd-explorer-body" });
      const restoreHost = el("div", undefined, {
        class: "btrd-explorer-restore",
      });
      restoreHost.hidden = true;
      const selectionReview = el("section", undefined, {
        class: "btrd-explorer-selection-review",
        "aria-label": "Selected paths",
      });
      selectionReview.hidden = true;
      content.append(restoreHost, selectionReview, wrap, diffWrap);
      host.append(content);
      host.append(
        el(
          "footer",
          "Selection persists across folders and pages · Restores require a separate preview and confirmation.",
          "btrd-explorer-footer",
        ),
      );
      layer.append(host);
      root.append(layer);
      focusTitle(host, heading);
      let lastParent = "";
      function status(text, error = false, success = false) {
        const formError = restoreOpen && restoreHost._form?.error;
        if (error && formError) {
          formError.textContent = "⚠ " + describeCode(text);
          return;
        }
        statusBox.className = error
          ? "btrd-error"
          : success
            ? "btrd-success"
            : "btrd-explorer-status";
        statusBox.textContent = (error ? "⚠ " : success ? "✓ " : "") + text;
        statusBox.setAttribute("role", error ? "alert" : "status");
        statusBox.hidden = restoreOpen;
      }
      function showSleepPanel() {
        const hdd = Boolean(fs && fs.media === "hdd");
        const maybeAsleep = Boolean(fs) && fs.media !== "ssd";
        statusBox.className = "btrd-explorer-sleep";
        statusBox.setAttribute("role", "alert");
        const card = el("div", undefined, { class: "btrd-sleep-card" });
        const icon = el("span", undefined, {
          class: "btrd-sleep-icon",
          "aria-hidden": "true",
        });
        icon.append(svgIcon("sleep"));
        const copy = el("div", undefined, { class: "btrd-sleep-copy" });
        copy.append(
          el(
            "strong",
            hdd
              ? "The disk is asleep"
              : maybeAsleep
                ? "The disk may be asleep"
                : "The folder did not load in time",
          ),
        );
        if (maybeAsleep) {
          copy.append(
            el(
              "p",
              "This snapshot is on " +
                (fs.mountpoint || "a hard disk") +
                ". The folder waited for the disk to wake up, but it did not answer in time.",
            ),
            el(
              "p",
              "To see the files in this snapshot, spin up the disk. Waking a hard disk can take up to a minute.",
              "btrd-muted",
            ),
          );
        } else {
          copy.append(
            el(
              "p",
              "The disk did not answer in time. Try loading the folder again.",
            ),
          );
        }
        const attrs = { class: "btrd-primary" };
        if (maybeAsleep) attrs["data-wake-disk"] = "";
        const wake = button(
          maybeAsleep ? "Spin up disk and retry" : "Try again",
          () => load(maybeAsleep),
          attrs,
        );
        card.append(icon, copy, wake);
        statusBox.replaceChildren(card);
        wake.focus({ preventScroll: true });
      }
      // Automatic refresh Off for hard disks means that Director does not wake them by itself.
      const asksFirst = () =>
        Number(inventory?.refresh?.hdd ?? 1) === 0 &&
        Boolean(fs) &&
        fs.media !== "ssd";
      function showUnreadPanel() {
        statusBox.className = "btrd-explorer-sleep";
        statusBox.setAttribute("role", "status");
        const card = el("div", undefined, { class: "btrd-sleep-card" });
        const icon = el("span", undefined, {
          class: "btrd-sleep-icon",
          "aria-hidden": "true",
        });
        icon.append(svgIcon("sleep"));
        const copy = el("div", undefined, { class: "btrd-sleep-copy" });
        copy.append(
          el("strong", "Files have not been read yet"),
          el(
            "p",
            "Automatic refresh is off for hard disks, so the files on " +
              (fs.mountpoint || "this disk") +
              " are read only when you ask.",
          ),
          el(
            "p",
            "If the disk is asleep, it spins up first. This can take up to a minute.",
            "btrd-muted",
          ),
        );
        const show = button("Spin up and show files", () => load(true), {
          class: "btrd-primary",
          "data-wake-disk": "",
        });
        card.append(icon, copy, show);
        statusBox.replaceChildren(card);
        syncAvailability();
        show.focus({ preventScroll: true });
      }
      const selectable = (entry) =>
        Boolean(entry) &&
        entry.boundary !== true &&
        ["file", "directory", "symlink"].includes(entry.type);
      function syncAvailability() {
        const usable = ready && available;
        const formUsable = (formDiffMode || ready) && available;
        selectPage.disabled = !usable || !entries.some(selectable);
        clearSelection.disabled = !chosen.size || formBusy;
        selectedCounter.disabled = !chosen.size || formBusy || restoreOpen;
        previousPage.disabled = !usable || offset === 0;
        nextPage.disabled = !usable || offset + limit >= total;
        restoreFiles.disabled = !chosen.size || formBusy || !usable;
        prepareZip.disabled = !chosen.size || formBusy || !usable;
        up.disabled = !path || formBusy;
        // The snapshot's own filesystem: its last check is not proof of what is there now.
        const held = viewOnly(snapshot.ref.fsid);
        restoreFiles.disabled =
          !chosen.size || formBusy || !usable || restoreOpen || gated("restore") || Boolean(held);
        restoreFiles.title = gated("restore") ? CODE_TEXT.DESTRUCTIVE_MODE_OFF : held;
        prepareZip.disabled =
          !chosen.size || formBusy || !usable || restoreOpen;
        downloadFolder.disabled =
          !chosen.size || formBusy || !usable || restoreOpen || streamBusy;
        for (const control of restoreHost.querySelectorAll("button,input,select"))
          if (control.dataset.keep !== "1")
            control.disabled = !formUsable || formBusy || restoreBusy;
        const restoreForm = restoreHost._form;
        if (restoreForm && restoreForm.startButton)
          restoreForm.startButton.disabled =
            !formUsable ||
            formBusy ||
            restoreBusy ||
            !restoreForm.confirmBox ||
            !restoreForm.confirmBox.checked;
        if (restoreForm && restoreForm.confirmBox)
          restoreForm.confirmBox.disabled = !formUsable || formBusy || restoreBusy;
        for (const tr of tbody.querySelectorAll("tr[data-entry]")) {
          const token = tr.dataset.entry;
          for (const control of tr.querySelectorAll("input,button")) {
            const entry = entries.find((e) => e.path_token === token);
            if (control.type === "checkbox")
              control.disabled = !usable || formBusy || !selectable(entry);
            else control.disabled = !usable || formBusy || downloading.has(token);
          }
        }
        syncDiffSelection();
      }
      function syncSelection() {
        for (const check of tbody.querySelectorAll("input[type=checkbox]"))
          check.checked = chosen.has(check.dataset.path);
        const folders = [...chosen.values()].filter(
          (entry) => entry.type === "directory",
        ).length;
        const links = [...chosen.values()].filter(
          (entry) => entry.type === "symlink",
        ).length;
        const files = chosen.size - folders - links;
        const outside = [...chosen.keys()].filter(
          (token) => !entries.some((entry) => entry.path_token === token),
        ).length;
        const counted = (n, word) => (n ? n + " " + plural(n, word) : "");
        selectedCount.textContent =
          "Selected: " +
          chosen.size +
          (chosen.size
            ? " " +
              ((folders && (files || links)) || (files && links)
                ? "items"
                : folders
                  ? plural(folders, "folder")
                  : links
                    ? plural(links, "symlink")
                    : plural(files, "file"))
            : "");
        selectionContext.textContent = chosen.size
          ? [
              "Across all folders and pages",
              outside ? outside + " outside this view" : "",
              counted(files, "file"),
              counted(links, "symbolic link"),
              counted(folders, "folder"),
            ]
              .filter(Boolean)
              .join(" · ")
          : "";
        selectionContext.hidden = !chosen.size;
        if (!selectionReview.hidden) renderSelection();
        syncAvailability();
      }
      function openSelection() {
        if (!chosen.size || formBusy || restoreOpen) return;
        renderSelection();
        selectionReview.hidden = false;
        wrap.hidden = true;
      }
      function closeSelection() {
        if (selectionReview.hidden) return;
        selectionReview.hidden = true;
        wrap.hidden = false;
      }
      function renderSelection() {
        const back = button("Back to files", () => {
          closeSelection();
          selectedCounter.focus({ preventScroll: true });
        });
        selectionReview.replaceChildren(
          el("h4", "Selected across all folders and pages"),
          back,
        );
        if (!chosen.size) {
          selectionReview.append(el("p", "Nothing selected."));
          return;
        }
        const list = el("ul");
        for (const [token, entry] of chosen) {
          const path = decodePathToken(token);
          const name = el("span");
          name.append(
            svgIcon(entry.type === "directory" ? "folder" : "file"),
            doc.createTextNode(path),
          );
          const remove = button(
            [svgIcon("clear"), el("span", "Remove")],
            () => {
              chosen.delete(token);
              syncSelection();
              selectionReview
                .querySelector("button")
                ?.focus({ preventScroll: true });
            },
            { "aria-label": "Remove selected " + path },
          );
          const row = el("li");
          row.append(name, remove);
          list.append(row);
        }
        selectionReview.append(list);
      }
      function go(nextPath) {
        if (formBusy) return;
        path = nextPath;
        closeSelection();
        offset = 0;
        search = "";
        filter.value = "";
        debounce = null;
        load();
      }
      function breadcrumb(displayPath) {
      const value = displayPath || "/";
      crumbPath.textContent = value;
      crumbPath.title = value;
      crumbPath.hidden = value === "/";
    }
      function renderRows() {
        tbody.replaceChildren();
        for (const entry of entries) {
          const tr = el("tr");
          tr.dataset.entry = entry.path_token;
          const selectCell = el("td");
          const check = el("input", undefined, {
            type: "checkbox",
            "aria-label": "Select " + entry.name,
          });
          check.dataset.path = entry.path_token;
          check.checked = chosen.has(entry.path_token);
          if (!selectable(entry)) check.disabled = true;
          check.addEventListener("change", () => {
            if (check.checked) chosen.set(entry.path_token, entry);
            else chosen.delete(entry.path_token);
            syncSelection();
          });
          selectCell.append(check);
          tr.append(selectCell);
          const nameCell = el("td");
          const meta = [
            entryType(entry.type),
            "Mode " + modeString(entry.mode),
            "Owner " + entry.uid + ":" + entry.gid,
          ].join(" · ");
          if (entry.boundary === true) {
            const label = el("span", undefined, { class: "btrd-file-name" });
            label.append(fileIcon(entry), el("span", entry.name));
            label.title = "Nested subvolume — excluded · " + meta;
            nameCell.append(
              label,
              el("small", "Nested subvolume — excluded", "btrd-muted"),
            );
          } else if (entry.type === "directory") {
            const open = button("", () => go(entry.path_token), {
              class: "btrd-file-name",
              title: "Open " + entry.name + " · " + meta,
            });
            open.append(fileIcon(entry), el("span", entry.name));
            nameCell.append(open);
          } else if (entry.type === "file") {
            const open = button("", () => downloadFile(entry), {
              class: "btrd-file-name",
              title: "Download " + entry.name + " · " + meta,
            });
            open.append(fileIcon(entry), el("span", entry.name));
            nameCell.append(open);
          } else {
            const label = el("span", undefined, { class: "btrd-file-name" });
            label.append(fileIcon(entry), el("span", entry.name));
            label.title = meta;
            nameCell.append(
              label,
              el(
                "small",
                entry.type === "symlink"
                  ? "Symbolic link" +
                      (entry.link_token
                        ? " → " + decodePathToken(entry.link_token)
                        : "") +
                      " · restored as a link, not followed"
                  : "Unavailable or unsupported",
                "btrd-muted",
              ),
            );
          }
          tr.append(nameCell);
          const sizeCell = el(
            "td",
            entry.type === "directory" ? "Folder" : bytes(entry.size),
          );
          sizeCell.title =
            entry.type === "directory"
              ? "Folder"
              : "Size " + entry.size + " bytes";
          tr.append(sizeCell);
          const modifiedCell = el("td", dateTime(entry.mtime));
          tr.append(modifiedCell);
          const actionsCell = el("td");
          if (
            entry.boundary !== true &&
            (entry.type === "directory" || entry.type === "file")
          ) {
            const action =
              entry.type === "directory"
                ? button(
                    [svgIcon("archive"), el("span", "ZIP")],
                    () => queueArchive([entry.path_token]),
                    {
                      class: "btrd-action-label-button",
                      title: "Prepare this folder as a ZIP in the background.",
                    },
                  )
                : button(
                    [svgIcon("download"), el("span", "Download")],
                    () => downloadFile(entry),
                    {
                      class: "btrd-action-label-button",
                      title: "Download this saved file directly.",
                    },
                  );
            actionsCell.append(action);
          }
          tr.append(actionsCell);
          tbody.append(tr);
        }
      }
      async function load(wake = false) {
        if (disposed) return;
        const mine = ++generation;
        const waking = Boolean(wake);
        ready = false;
        tbody.replaceChildren();
        syncAvailability();
        statusBox.className = "btrd-explorer-status btrd-explorer-loading";
        statusBox.setAttribute("role", "status");
        statusBox.replaceChildren(
          loaderNode(
            waking && fs && fs.media !== "ssd"
              ? "Spinning up the disk and reading the snapshot folder…"
              : "Reading snapshot folder…",
          ),
        );
        const [key, direction] = sortVal.split(":");
        try {
          const result = await api("files", {
            ref: snapshot.ref,
            path_token: path,
            search,
            sort: key,
            direction,
            offset,
            limit,
            type: kindVal,
            hidden,
            wake: waking,
          });
          if (disposed || mine !== generation) return;
          if (!result || !Array.isArray(result.entries))
            throw new Error("Invalid response");
          entries = result.entries;
          total = Number(result.total) || 0;
          offset = Number(result.offset) || 0;
          limit = Number(result.limit) || limit;
          lastParent = result.parent_token ?? "";
          if (
            offset > 0 &&
            total > 0 &&
            offset >= total &&
            entries.length === 0
          ) {
            offset = Math.max(0, Math.floor((total - 1) / limit) * limit);
            load();
            return;
          }
          breadcrumb(result.display_path ?? "/");
          renderRows();
          ready = true;
          const pages = Math.max(1, Math.ceil(total / limit));
          const start = total ? offset + 1 : 0;
          const end = total ? Math.min(offset + entries.length, total) : 0;
          pageCount.textContent = "Page " + (Math.floor(offset / limit) + 1) + " / " + pages + " · Items " + start + "–" + end + " of " + total;
          if (!total) {
            statusBox.replaceChildren();
            statusBox.className = "btrd-explorer-status";
            statusBox.setAttribute("role", "status");
            if (search.trim()) {
              const wrapNote = el("span", "No entries match this search. ");
              const clear = button(
                "Clear search",
                () => {
                  search = "";
                  filter.value = "";
                  offset = 0;
                  load();
                },
                { class: "btrd-link-button" },
              );
              statusBox.append(wrapNote, clear);
            } else if (kindVal !== "all" || !entries.length)
              statusBox.textContent = "This folder is empty.";
          } else {
            statusBox.textContent = "";
            statusBox.className = "btrd-explorer-status";
            statusBox.setAttribute("role", "status");
          }
          syncSelection();
        } catch (error) {
          if (disposed || mine !== generation) return;
          entries = [];
          tbody.replaceChildren();
          ready = false;
          const message = error && error.message ? String(error.message) : "";
          const code = error && error.code ? String(error.code) : "";
          const timeout =
            /PROCESS_.*(LIMIT|TIMEOUT)|TIMEOUT/.test(code) ||
            /exceeded (?:its )?execution limit|timed? ?out/i.test(message);
          if (timeout) showSleepPanel();
          else
            status(
              "Folder contents could not be read." +
                (message ? " " + message : ""),
              true,
            );
        } finally {
          if (!disposed && mine === generation) {
            syncAvailability();
          }
        }
      }
      async function downloadFile(entry) {
        if (
          disposed ||
          !ready ||
          available !== true ||
          downloading.has(entry.path_token) ||
          formBusy
        )
          return;
        downloading.add(entry.path_token);
        syncAvailability();
        try {
          const result = await perform("download", {
            ref: snapshot.ref,
            path_token: entry.path_token,
          });
          if (result && result.url) {
            win.location.assign(result.url);
            if (!disposed)
              status(
                "Download requested. Check browser Downloads for the saved file.",
              );
          }
        } catch {
        } finally {
          downloading.delete(entry.path_token);
          if (!disposed) syncAvailability();
        }
      }
      function selectVisiblePage() {
        for (const entry of entries)
          if (selectable(entry)) chosen.set(entry.path_token, entry);
        syncSelection();
      }
      function jobLabel(job) {
        const type =
          job.type === "archive"
            ? "ZIP"
            : job.type === "restore"
              ? "Restore"
              : "Operation";
        const state =
          {
            queued: "Waiting",
            running: "Running",
            completed: "Completed",
            failed: "Failed",
            recovery_required: "Needs attention",
            cancelled: "Cancelled",
          }[job.state] || String(job.state || "");
        const percent =
          typeof job.progress === "number" && job.state === "running"
            ? " · " + job.progress + "%"
            : "";
        if (job.type === "archive" && job.state === "completed" && expired(job))
          return type + " · Expired — prepare again";
        return type + " · " + state + percent;
      }
      const expired = (job) =>
        Boolean(job.artifact) && job.artifact.state !== "complete";
      function restoreTarget(job) {
        const uuid = job.payload?.destination?.uuid;
        for (const owner of inventory?.filesystems || [])
          for (const object of owner.subvolumes || [])
            if (object.ref.uuid === uuid)
              return (
                owner.mountpoint +
                "/" +
                object.name +
                (job.payload.mode === "new-only" && job.payload.name
                  ? "/" + job.payload.name
                  : "")
              );
        return "";
      }
      function artifactFor(job) {
        if (expired(job)) return null;
        for (const stage of (job.stages || []).slice().reverse()) {
          const artifact =
            stage && stage.evidence && stage.evidence.artifact_id;
          if (artifact) return artifact;
        }
        return null;
      }
      const needsLook = (job) =>
        ["failed", "recovery_required"].includes(job.state);
      const errorKey = (job) =>
        [job.id, job.state, job.error || ""].join("\u0000");
      function markErrorsViewed() {
        for (const job of trackedJobs.values())
          if (needsLook(job)) viewedErrors.add(errorKey(job));
        jobError.hidden = true;
      }
      function renderJobs() {
        // Job IDs here are hashes, not times as in ZFS Director: the newest is by creation.
        const jobs = [...trackedJobs.values()].sort(
          (a, b) =>
            (b.created ?? Infinity) - (a.created ?? Infinity) ||
            String(b.id).localeCompare(String(a.id)),
        );
        const fingerprint = JSON.stringify(
          jobs.map((job) => [job.id, job.state, job.progress, job.error]),
        );
        if (fingerprint === jobFingerprint) return;
        jobFingerprint = fingerprint;
        jobsSection.hidden = !jobs.length;
        if (!jobs.length) return;
        const latest = jobs[0];
        const label = jobLabel(latest);
        jobMessage.textContent = label;
        jobMessage.className =
          latest.state === "completed"
            ? "btrd-success"
            : ["failed", "recovery_required"].includes(latest.state)
              ? "btrd-error"
              : "";
        const active = latest.state === "queued" || latest.state === "running";
        jobProgress.hidden = !active;
        if (
          typeof latest.progress === "number" &&
          Number.isFinite(latest.progress)
        )
          jobProgress.value = Math.max(0, Math.min(100, latest.progress));
        else jobProgress.removeAttribute("value");
        const unseen = jobs.filter(
          (job) => needsLook(job) && !viewedErrors.has(errorKey(job)),
        );
        jobErrorText.textContent =
          unseen.length +
          " " +
          plural(unseen.length, "operation needs", "operations need") +
          " attention";
        jobError.hidden = !unseen.length;
        const artifact =
          latest.type === "archive" && latest.state === "completed"
            ? artifactFor(latest)
            : null;
        downloadZip.hidden = !artifact;
        downloadZip.disabled = !artifact;
        downloadZip.onclick = artifact
          ? async () => {
              try {
                const result = await perform("artifact_download", {
                  artifact_id: artifact,
                });
                if (result && result.url) win.location.assign(result.url);
              } catch {}
            }
          : null;
        jobToggle.textContent =
          "Details" + (jobs.length > 1 ? " (+" + (jobs.length - 1) + ")" : "");
        jobList.replaceChildren();
        for (const job of jobs) {
          const card = el("div", undefined, { class: "btrd-explorer-job" });
          card.dataset.jobId = job.id;
          card.append(el("strong", jobLabel(job)), el("small", job.id, "btrd-muted"));
          if (job.error)
            card.append(
              el("p", job.error_message || describeCode(job.error), turnedOff(job) ? "btrd-muted" : "btrd-error"),
            );
          const target = job.type === "restore" ? restoreTarget(job) : "";
          if (target) card.append(el("p", target, "btrd-muted"));
          if (job.type === "archive" && job.state === "completed") {
            const jobArtifact = artifactFor(job);
            if (jobArtifact) {
              const dl = button(
                [svgIcon("download"), el("span", "Download")],
                async () => {
                  try {
                    const result = await perform("artifact_download", {
                      artifact_id: jobArtifact,
                    });
                    if (result && result.url) win.location.assign(result.url);
                  } catch {}
                },
                { class: "btrd-action-label-button" },
              );
              dl.title = "Download ZIP " + job.id;
              card.append(dl);
            }
          }
          const view = button("View job", () => {
            close();
            viewJob(job.id);
          });
          view.dataset.jobAction = "view";
          card.append(view);
          jobList.append(card);
        }
        if (jobDetails.open) markErrorsViewed();
      }
      function trackJob(job) {
        if (!job || !job.id) return;
        trackedJobs.set(job.id, job);
        renderJobs();
        schedulePoll();
      }
      // As in ZFS Director, jobs started earlier on this snapshot stay visible after reopening.
      async function loadSnapshotJobs() {
        try {
          const result = await api("jobs", { offset: 0, limit: 100 });
          if (disposed) return;
          for (const job of [
            ...((result && result.active) || []),
            ...((result && result.jobs) || []),
          ])
            if (
              ["restore", "archive"].includes(job.type) &&
              job.payload?.ref?.uuid === snapshot.ref.uuid
            )
              trackedJobs.set(job.id, job);
          renderJobs();
          schedulePoll();
        } catch {}
      }
      function schedulePoll() {
        if (disposed || jobTimer) return;
        const activeTracked = [...trackedJobs.values()].some((job) =>
          ["queued", "running"].includes(job.state),
        );
        const activeDiff = Boolean(
          diffJob && ["queued", "running"].includes(diffJob.state),
        );
        if (!activeTracked && !activeDiff) return;
        jobTimer = setTimeout(async () => {
          jobTimer = null;
          if (disposed) return;
          try {
            const result = await api("jobs", { offset: 0, limit: 100 });
            const rows = Array.isArray(result)
              ? result
              : [
                  ...((result && result.active) || []),
                  ...((result && result.jobs) || []),
                ];
            for (const job of rows) {
              if (trackedJobs.has(job.id)) {
                const prev = trackedJobs.get(job.id);
                trackedJobs.set(job.id, job);
                if (
                  job.type === "restore" &&
                  job.state === "completed" &&
                  prev?.state !== "completed" &&
                  diffJob?.payload?.is_live
                ) {
                  diffStaleLive = true;
                  renderDiffBanner();
                }
              }
              if (diffJob && job.id === diffJob.id) {
                const prevState = diffJob.state;
                diffJob = job;
                if (prevState !== job.state) {
                  if (job.state !== "queued") diffWarning = "";
                  if (job.state === "completed") {
                    stopDiffElapsedTimer();
                    if (restoreOpen) {
                      diffReadyPending = true;
                      renderDiffRunning();
                    } else {
                      diffReadyPending = false;
                      diffShowing = true;
                      diffOffset = 0;
                      diffPath = job.payload?.prefix || "";
                      diffSelected.clear();
                      loadDiffPage();
                    }
                  } else if (["failed", "cancelled", "recovery_required"].includes(job.state)) {
                    stopDiffElapsedTimer();
                    renderDiffRunning();
                    renderDiffBanner();
                  } else renderDiffRunning();
                } else if (["queued", "running"].includes(job.state)) {
                  renderDiffRunning();
                }
              }
            }
            renderJobs();
          } catch {}
          if (!disposed) schedulePoll();
        }, 3000);
      }
      function queueArchive(tokens) {
        if (!tokens.length || formBusy) return;
        reviewAction(
          "archive",
          {
            selection: { ref: snapshot.ref, path_tokens: tokens },
            ref: snapshot.ref,
          },
          snapshot,
          {
            onConfirmed: (result) => {
              if (result && result.job) trackJob(result.job);
            },
          },
        );
      }
      function streamFolder(tokens) {
        if (!tokens.length || formBusy || streamBusy) return;
        streamBusy = true;
        syncAvailability();
        archiveStreamDownload({
          ref: snapshot.ref,
          path_tokens: tokens,
        }).then((outcome) => {
          streamBusy = false;
          if (disposed) return;
          if (!outcome.ok)
            status(
              "The folder download could not be started. " +
                describeCode(
                  outcome.error && outcome.error.message
                    ? outcome.error.message
                    : "Try again.",
                ),
              true,
            );
          else if (outcome.excluded > 0)
            status(
              "Download started; excluded " +
                outcome.excluded +
                " nested " +
                plural(outcome.excluded, "subvolume") +
                ".",
            );
          else status("Download started.", false, true);
          syncAvailability();
        });
      }
      function closeRestore() {
        restoreGeneration++;
        pendingRestore = null;
        restoreOpen = false;
        formDiffMode = false;
        restoreHost.hidden = true;
        restoreHost.replaceChildren();
        syncDiffVisibility();
        syncAvailability();
        if (diffShowing && diffToggle.isConnected)
          diffToggle.focus({ preventScroll: true });
        else if (restoreFiles && restoreFiles.isConnected)
          restoreFiles.focus({ preventScroll: true });
      }
      function openRestoreForm(override = null) {
        const diffMode = Boolean(override && override.diffItems);
        if (!diffMode && (!chosen.size || formBusy || !ready || !available || restoreOpen)) return;
        if (diffMode) {
          if (formBusy || !available || restoreOpen) return;
          if (gated("restore")) {
            status(CODE_TEXT.DESTRUCTIVE_MODE_OFF, true);
            return;
          }
          const items = override.diffItems;
          if (!diffJob?.payload?.is_live && items.some((i) => i.kind === "added") && items.some((i) => i.kind === "deleted")) {
            status("Added items exist only in Newer (To) and Deleted items exist only in Older (From). Restore them separately.", true);
            return;
          }
        }
        closeSelection();
        restoreOpen = true;
        formDiffMode = diffMode;
        pendingRestore = null;
        restoreGeneration++;
        syncDiffVisibility();
        restoreHost.hidden = false;
        restoreHost.replaceChildren();
        const title = el("h4", "Restore selected files");
        restoreHost.append(title);
        const grid = el("div", undefined, {
          class: "btrd-explorer-restore-fields",
        });
        let versionSelect = null;
        let diffSourceRef = snapshot.ref;
        let diffResolveSelection = null;
        if (diffMode) {
          const items = override.diffItems;
          const single = items.length === 1 ? items[0] : null;
          const isLive = Boolean(diffJob?.payload?.is_live);
          const fromRef = diffJob?.payload?.from_ref || snapshot.ref;
          const toRef = diffJob?.payload?.to_ref || null;
          const fromMeta = diffJob?.payload?.from_meta || { name: snapshot.name };
          const toMeta = diffJob?.payload?.to_meta || null;
          const fromLabel = "Older (From): " + diffSideLabel(fromMeta);
          const toLabel = isLive ? "Current data" : "Newer (To): " + diffSideLabel(toMeta);
          const hasAdded = items.some((i) => i.kind === "added");
          const allDeleted = items.every((i) => i.kind === "deleted");
          const pickToDefault = hasAdded && !isLive && Boolean(toRef);
          diffSourceRef = pickToDefault ? toRef : fromRef;
          const ctxBox = el("p", "", "btrd-muted");
          if (single) {
            ctxBox.textContent =
              "Selected: " +
              single.path +
              " (" +
              single.kind +
              (single.old_path ? " ← " + single.old_path : "") +
              ")";
            if ((single.kind === "modified" || single.kind === "renamed" || single.kind === "attributes") && !isLive && toRef) {
              const vLabel = el("label");
              vLabel.append(el("span", "Version"));
              versionSelect = el("select", undefined, { "aria-label": "Version" });
              versionSelect.append(
                el(
                  "option",
                  fromLabel + (single.old_path ? " · Old path (" + single.old_path + ")" : ""),
                  { value: "from" },
                ),
                el(
                  "option",
                  toLabel + (single.old_path ? " · New path (" + single.path + ")" : ""),
                  { value: "to" },
                ),
              );
              vLabel.append(versionSelect);
              versionSelect.addEventListener("change", () => {
                restoreGeneration++;
                pendingRestore = null;
                reviewPanel.replaceChildren();
                formError.textContent = "";
              });
              restoreHost.append(vLabel);
            } else {
              restoreHost.append(
                el(
                  "p",
                  "Version: " + (pickToDefault ? toLabel : fromLabel) + (allDeleted ? " (only available side)" : ""),
                  "btrd-muted",
                ),
              );
            }
          } else {
            const byKind = {};
            for (const i of items) byKind[i.kind] = (byKind[i.kind] || 0) + 1;
            const summaryParts = Object.entries(byKind).map(([k, n]) => n + " " + k);
            ctxBox.textContent =
              "Selection: " +
              items.length +
              " items (" +
              summaryParts.join(" · ") +
              ") · Source: " +
              (pickToDefault ? toLabel : fromLabel);
          }
          restoreHost.append(ctxBox);
          diffResolveSelection = () => {
            const pickTo = versionSelect ? versionSelect.value === "to" : pickToDefault;
            const useRef = pickTo && toRef ? toRef : fromRef;
            const tokens = items.map((i) =>
              !pickTo && i.old_path_token ? i.old_path_token : i.path_token,
            );
            return { ref: useRef, path_tokens: tokens };
          };
        }
        const destLabel = el("label");
        destLabel.append(el("span", "Destination"));
        const destSelect = el("select", undefined, { "aria-label": "Destination" });
        const destinations = (inventory.filesystems || []).flatMap((fs) =>
          (fs.subvolumes || [])
            .filter((o) => !o.ro)
            .map((o) => ({
              value: o.ref.uuid,
              label: fs.mountpoint + "/" + o.name,
              ref: o.ref,
            })),
        );
        for (const option of destinations) {
          const held = viewOnly(option.ref.fsid);
          const item = el("option", option.label + (held ? " — showing the last check" : ""), {
            value: option.value,
            disabled: Boolean(held),
          });
          item.dataset.ref = JSON.stringify(option.ref);
          destSelect.append(item);
        }
        const original = fs && rollbackTarget(snapshot, fs);
        const offered = destinations.filter((option) => !viewOnly(option.ref.fsid));
        const hasOriginal = offered.some((option) => option.value === original?.ref.uuid);
        if (hasOriginal) {
          destSelect.value = original.ref.uuid;
        } else {
          destSelect.prepend(
            el("option", "Select destination subvolume…", { value: "" }),
          );
          destSelect.value = "";
        }
        destLabel.append(destSelect);
        const modeLabel = el("label");
        modeLabel.append(el("span", "Restore mode"));
        const modeSelect = el("select", undefined, { "aria-label": "Restore mode" });
        for (const [value, label] of [
          ["new-only", "New folder (recommended)"],
          ["copy-beside", "Copy next to current item"],
          ["overwrite", "Overwrite with retained original snapshot"],
        ])
          modeSelect.append(el("option", label, { value }));
        modeLabel.append(modeSelect);
        const nameLabel = el("label");
        nameLabel.append(el("span", "New folder name"));
        const nameInput = el("input", undefined, {
          type: "text",
          "aria-label": "New folder name",
        });
        nameInput.value = "restored-" + new Date().toISOString().slice(0, 10);
        nameLabel.append(nameInput);
        if (diffMode && hasOriginal && override.diffItems.every((i) => i.kind === "deleted")) {
          modeSelect.value = "overwrite";
          nameLabel.hidden = true;
        }
        grid.append(destLabel, modeLabel, nameLabel);
        const hint = el(
          "p",
          "New folder keeps existing files untouched; copy next to current creates a .restore copy without overwriting; overwrite keeps the original snapshot for recovery. Selected folders include their contents; nested subvolumes are excluded.",
          "btrd-muted",
        );
        const actions = el("div", undefined, { class: "btrd-buttons" });
        const formError = el("p", "", {
          class: "btrd-error btrd-menu-error",
          role: "alert",
        });
        const reviewPanel = el("div");
        const reviewBtn = button("Review restore", () => submitRestore(), {
          class: "btrd-secondary",
        });
        const closeBtn = button("Close restore form", () => closeRestore(), {
          class: "btrd-secondary",
        });
        actions.append(reviewBtn, closeBtn);
        modeSelect.addEventListener("change", () => {
          nameLabel.hidden = modeSelect.value !== "new-only";
          restoreGeneration++;
          pendingRestore = null;
          reviewPanel.replaceChildren();
          formError.textContent = "";
        });
        nameInput.addEventListener("input", () => {
          restoreGeneration++;
          pendingRestore = null;
          reviewPanel.replaceChildren();
          formError.textContent = "";
        });
        destSelect.addEventListener("change", () => {
          restoreGeneration++;
          pendingRestore = null;
          reviewPanel.replaceChildren();
          formError.textContent = "";
        });
        restoreHost.append(grid, hint, actions, formError, reviewPanel);
        destSelect.focus({ preventScroll: true });
        restoreHost._form = {
          destSelect,
          modeSelect,
          nameInput,
          reviewBtn,
          closeBtn,
          reviewPanel,
          error: formError,
          diffMode,
          diffResolveSelection,
          diffSourceRef,
        };
        syncAvailability();
      }
      // A known code already says what to do; other texts get the hint.
      function refusedRestore(error, fallback) {
        const raw = error?.message || fallback,
          text = describeCode(raw);
        return text === raw ? raw + " Review again before retrying." : text;
      }
      async function submitRestore() {
        const form = restoreHost._form;
        if (restoreBusy || !available || !form || (!form.diffMode && !ready)) return;
        form.error.textContent = "";
        // It may have failed after the form was opened.
        const held = viewOnly(snapshot.ref.fsid);
        if (held) {
          status(held, true);
          return;
        }
        const destinationOption =
          form.destSelect.options[form.destSelect.selectedIndex] || null;
        if (!destinationOption || !destinationOption.value || destinationOption.disabled) {
          form.error.textContent = "Choose a restore destination.";
          status("Choose a restore destination.", true);
          return;
        }
        let destination = null;
        try {
          destination = JSON.parse(destinationOption.dataset.ref || "null");
        } catch {}
        if (!destination) {
          form.error.textContent = "Choose a restore destination.";
          status("Choose a restore destination.", true);
          return;
        }
        const mine = ++restoreGeneration;
        restoreBusy = true;
        formBusy = true;
        syncAvailability();
        try {
          const sel = form.diffMode && form.diffResolveSelection
            ? form.diffResolveSelection()
            : { ref: snapshot.ref, path_tokens: [...chosen.keys()] };
          const payload = {
            action: "restore",
            ref: sel.ref,
            selection: sel,
            destination,
            mode: form.modeSelect.value,
          };
          if (payload.mode === "new-only") payload.name = form.nameInput.value;
          const files = form.diffMode
            ? sel.path_tokens.map((t) => ({ name: decodePathToken(t) }))
            : [...chosen.values()];
          const reviewed = await perform("review", payload);
          if (disposed || mine !== restoreGeneration) return;
          pendingRestore = {
            reviewed,
            payload,
            destinationLabel: destinationOption.textContent,
            files,
          };
          renderRestoreReview();
        } catch (error) {
          if (!disposed && mine === restoreGeneration)
            status(
              refusedRestore(error, "Restore preview failed."),
              true,
            );
        } finally {
          restoreBusy = false;
          formBusy = false;
          if (!disposed) syncAvailability();
        }
      }
      // Read from the text alone: after a name, `..` leads wherever that name points.
      function linkReach(path, target) {
        const outside = " · points outside the restored folder";
        if (target.startsWith("/")) return outside;
        let depth = path.split("/").length - 1;
        let named = false;
        for (const part of target.split("/")) {
          if (part === "" || part === ".") continue;
          if (part !== "..") {
            depth++;
            named = true;
          } else if (named) return " · may point outside the restored folder";
          else if (--depth < 0) return outside;
        }
        return "";
      }
      function preservedMetadata(metadata, overwrite) {
        const box = el("div", undefined, { class: "btrd-preserved" });
        const list = el("ul");
        const owners = (metadata.owners || []).join(", ");
        list.append(
          el(
            "li",
            "Owner, group, mode and modification time" +
              (owners ? " (owners " + owners + ")" : ""),
          ),
        );
        for (const [key, one, many] of [
          ["acl", "item with ACL", "items with ACL"],
          [
            "xattrs",
            "item with extended attributes",
            "items with extended attributes",
          ],
          [
            "capabilities",
            "item with file capabilities",
            "items with file capabilities",
          ],
          [
            "hardlinks",
            "hard-linked file stays linked",
            "hard-linked files stay linked",
          ],
          ["sparse", "sparse file keeps its holes", "sparse files keep their holes"],
        ])
          if (metadata[key])
            list.append(el("li", metadata[key] + " " + plural(metadata[key], one, many)));
        box.append(el("strong", "Will be preserved"), list);
        if (overwrite)
          box.append(el("p", "Existing folders keep their current metadata", "btrd-muted"));
        return box;
      }
      function renderRestoreReview() {
        const form = restoreHost._form;
        if (!form || !pendingRestore) return;
        const { reviewed, payload, destinationLabel, files } = pendingRestore;
        const panel = el("section", undefined, {
          class: "btrd-restore-review btrd-preview",
        });
        const summary = reviewed.summary || reviewed.scope || payload;
        const plan = summary && typeof summary === "object" ? summary : {};
        const selectedPaths = Array.isArray(plan.selection)
          ? plan.selection.map(decodePathToken)
          : files.map((entry) => entry.name);
        const totalBytes = Number(plan.bytes || 0);
        panel.append(
          el("h4", "Review restore"),
          el(
            "p",
            (Number.isInteger(plan.files)
              ? plan.files + " " + plural(plan.files, "file")
              : selectedPaths.length +
                " selected " +
                plural(selectedPaths.length, "path")) +
              (plan.metadata?.symlinks
                ? " · " +
                  plan.metadata.symlinks +
                  " " +
                  plural(plan.metadata.symlinks, "symbolic link")
                : "") +
              " · " +
              bytes(totalBytes),
          ),
          el("p", "Destination: " + destinationLabel),
        );
        if (payload.mode === "overwrite")
          panel.append(el("p", "Restore mode: Overwrite with retained original snapshot"));
        if (payload.mode === "copy-beside")
          panel.append(el("p", "Restore mode: Copy next to current item (.restore)"));
        if (payload.mode === "new-only")
          panel.append(el("p", "New folder name: " + (payload.name || "")));
        panel.append(el("strong", "Selected paths"));
        const selectedList = el("ul");
        for (const path of selectedPaths) selectedList.append(el("li", path));
        panel.append(selectedList);
        const links = Array.isArray(plan.links) ? plan.links : [];
        if (links.length) {
          panel.append(
            el(
              "strong",
              "Symbolic links (restored as links; targets are not followed)",
            ),
          );
          const linkList = el("ul", undefined, { class: "btrd-links" });
          for (const link of links) {
            const path = decodePathToken(link.path_token);
            const target = decodePathToken(link.target_token);
            linkList.append(el("li", path + " → " + target + linkReach(path, target)));
          }
          const more = (plan.metadata?.symlinks || 0) - links.length;
          const outsideMore =
            (plan.metadata?.external_links || 0) - links.length;
          if (more > 0)
            linkList.append(
              el(
                "li",
                "and " +
                  more +
                  " more" +
                  (outsideMore > 0
                    ? ", " +
                      outsideMore +
                      " of them may point outside the restored folder"
                    : ""),
              ),
            );
          panel.append(linkList);
        }
        if (plan.metadata)
          panel.append(preservedMetadata(plan.metadata, payload.mode === "overwrite"));
        const conflicts = Array.isArray(plan.conflicts)
          ? plan.conflicts.map(decodePathToken)
          : [];
        if (conflicts.length) {
          panel.append(
            el(
              "p",
              "These current files will be replaced. Their previous contents will be retained in this job’s recovery folder.",
              "btrd-notice",
            ),
            el(
              "strong",
              conflicts.length + " " + plural(conflicts.length, "replacement"),
            ),
          );
          const conflictList = el("ul", undefined, { class: "btrd-conflicts" });
          for (const path of conflicts) conflictList.append(el("li", path));
          panel.append(conflictList);
        } else
          panel.append(
            el("p", "No current files will be replaced.", "btrd-notice"),
          );
        panel.append(
          el(
            "p",
            "Stop applications writing to these paths before starting. The snapshot is protected while copying; other current files are kept.",
            "btrd-muted",
          ),
        );
        const confirmLabel = el("label", undefined, { class: "btrd-checkbox" });
        const confirmBox = el("input", undefined, { type: "checkbox" });
        confirmBox.dataset.keep = "1";
        confirmLabel.append(
          confirmBox,
          el(
            "span",
            "I confirm this selection and destination" +
              (conflicts.length
                ? " and all " +
                  conflicts.length +
                  " listed " +
                  plural(conflicts.length, "replacement") +
                  "."
                : "."),
          ),
        );
        const start = button(
          "Start restore",
          async () => {
            if (!confirmBox.checked || restoreBusy || !pendingRestore) return;
            const current = pendingRestore;
            restoreBusy = true;
            formBusy = true;
            syncAvailability();
            try {
              const result = await perform("execute", {
                token: current.reviewed.token,
                action: "restore",
                payload: current.payload,
              });
              if (disposed) return;
              closeRestore();
              chosen.clear();
              diffSelected.clear();
              syncSelection();
              syncDiffSelection();
              if (result && result.job) trackJob(result.job);
              status("Restore queued. Track progress above or in Jobs.");
            } catch (error) {
              if (!disposed) {
                pendingRestore = null;
                form.reviewPanel.replaceChildren();
                status(refusedRestore(error, "Restore failed."), true);
              }
            } finally {
              restoreBusy = false;
              formBusy = false;
              if (!disposed) syncAvailability();
            }
          },
          { class: "btrd-secondary" },
        );
        start.dataset.startRestore = "";
        start.dataset.keep = "1";
        start.disabled = true;
        form.confirmBox = confirmBox;
        form.startButton = start;
        confirmBox.addEventListener("change", () => {
          start.disabled = !confirmBox.checked || restoreBusy;
        });
        panel.append(confirmLabel, start);
        form.reviewPanel.replaceChildren(panel);
        syncAvailability();
      }
      // ---------- Unified Snapshot Diff controller inside File Manager / Diff ----------
      function diffSideLabel(meta) {
        if (!meta) return "";
        const name = baseName(meta.name || "");
        const d = meta.otime ? dateTime(meta.otime) : "";
        return (d ? d + " · " : "") + (name || meta.name || "");
      }
      function diffMiddleTruncate(text, max = 56) {
        const s = String(text || "");
        if (s.length <= max) return s;
        const head = Math.ceil((max - 1) * 0.6);
        const tail = max - 1 - head;
        return s.slice(0, head) + "…" + s.slice(s.length - tail);
      }
      function diffFormatElapsed(sec) {
        const s = Math.max(0, Math.floor(Number(sec) || 0));
        return Math.floor(s / 60) + " min " + (s % 60) + " s";
      }
      function isDiffRowRestorable(row) {
        return !(row.kind === "added" && diffJob?.payload?.is_live);
      }
      function stopDiffElapsedTimer() {
        if (diffElapsedTimer) {
          win.clearInterval(diffElapsedTimer);
          diffElapsedTimer = null;
        }
      }
      function startDiffElapsedTimer() {
        stopDiffElapsedTimer();
        if (!diffJob || !["queued", "running"].includes(diffJob.state)) return;
        diffElapsedTimer = win.setInterval(() => {
          if (disposed || !diffJob || !["queued", "running"].includes(diffJob.state)) {
            stopDiffElapsedTimer();
            return;
          }
          renderDiffRunning();
        }, 1000);
      }
      function sameSubvolumeSnapshots() {
        if (!fs) return [];
        const parentUuid = snapshot.parent_uuid || null;
        return (fs.subvolumes || [])
          .filter(
            (s) =>
              s &&
              s.ro === true &&
              s.ref?.uuid &&
              s.ref.uuid !== snapshot.ref.uuid &&
              (!parentUuid || !s.parent_uuid || s.parent_uuid === parentUuid),
          )
          .sort(
            (a, b) =>
              (madeSeconds(b) || 0) - (madeSeconds(a) || 0) ||
              Number(b.cgen || 0) - Number(a.cgen || 0),
          );
      }
      function populateDiffSelect() {
        const prev = diffSelect.value;
        diffSelect.replaceChildren();
        diffSelect.append(el("option", "Choose snapshot or Current data…", { value: "" }));
        diffSelect.append(el("option", "Current data", { value: "__live__" }));
        for (const s of sameSubvolumeSnapshots()) {
          const d = madeSeconds(s) ? dateTime(madeSeconds(s)) + " · " : "";
          diffSelect.append(
            el("option", d + (baseName(s.name) || s.name || s.ref.uuid), {
              value: s.ref.uuid,
            }),
          );
        }
        if (prev && [...diffSelect.options].some((o) => o.value === prev)) {
          diffSelect.value = prev;
        } else if (diffJob) {
          if (diffJob.payload?.is_live) diffSelect.value = "__live__";
          else {
            const other =
              diffJob.payload?.to_ref?.uuid === snapshot.ref.uuid
                ? diffJob.payload?.from_ref?.uuid
                : diffJob.payload?.to_ref?.uuid;
            if (other && [...diffSelect.options].some((o) => o.value === other))
              diffSelect.value = other;
          }
        }
        diffCompareBtn.disabled = !diffSelect.value || diffBusy;
      }
      function syncDiffVisibility() {
        const showingDiff = diffOn && diffShowing && !restoreOpen;
        const showRun =
          diffOn &&
          Boolean(
            diffJob &&
              (["queued", "running"].includes(diffJob.state) || diffReadyPending),
          );
        diffBar.hidden = !diffOn || restoreOpen;
        diffRunningBar.hidden = !showRun;
        diffBanner.hidden = !diffOn || !diffBanner.childElementCount || restoreOpen;
        diffDirection.hidden = !showingDiff || !diffDirection.childElementCount;
        const hideDiffChrome =
          !showingDiff || Boolean(diffPage?.truncated) || Boolean(diffPage?.cache_missing);
        diffNavRow.hidden = hideDiffChrome;
        diffToolbar.hidden = hideDiffChrome;
        diffControls.hidden = hideDiffChrome;
        diffWrap.hidden = !showingDiff;
        const showBrowseControls = !restoreOpen && !showingDiff;
        const showBrowseList =
          !restoreOpen && !showingDiff && selectionReview.hidden;
        crumbs.hidden = !showBrowseControls;
        bar.hidden = !showBrowseControls;
        controls.hidden = !showBrowseControls;
        statusBox.hidden =
          restoreOpen ||
          (showingDiff && statusBox.classList.contains("btrd-explorer-sleep"));
        wrap.hidden = !showBrowseList;
        notice.textContent = diffOn
          ? "Read-only comparison · Nothing is changed until you restore."
          : "Read-only snapshot · Select files to download or restore.";
      }
      function renderDiffRunning() {
        diffRunningBar.replaceChildren();
        if (!diffJob) {
          syncDiffVisibility();
          return;
        }
        if (diffReadyPending) {
          const showBtn = button(
            "Show diff",
            () => {
              diffReadyPending = false;
              closeRestore();
              diffShowing = true;
              diffOffset = 0;
              diffPath = diffJob.payload?.prefix || "";
              loadDiffPage();
            },
            { class: "btrd-primary" },
          );
          diffRunningBar.append(
            el("strong", "Comparison finished."),
            el("span", "Ready to view when you finish restoring.", "btrd-muted"),
            showBtn,
          );
          syncDiffVisibility();
          return;
        }
        if (!["queued", "running"].includes(diffJob.state)) {
          syncDiffVisibility();
          return;
        }
        const stages = Array.isArray(diffJob.stages) ? diffJob.stages : [];
        const lastStage = stages.length ? stages[stages.length - 1]?.name : "";
        let label = diffJob.state === "queued" ? "Waiting in queue…" : "Comparing…";
        if (diffJob.waiting_for)
          label = "Waiting for " + diffJob.waiting_for + " to finish…";
        else if (lastStage === "taking-temp-snapshot")
          label = "Taking a temporary snapshot…";
        else if (lastStage === "removing-temp-snapshot")
          label = "Removing the temporary snapshot…";
        const started = diffJob.started_at || diffJob.created || serverNow();
        const elapsedSec = Math.max(0, serverNow() - started);
        const barEl = el("span", undefined, {
          class: "btrd-diff-indeterminate",
          "aria-hidden": "true",
        });
        const cancelBtn = button("Cancel", async () => {
          try {
            cancelBtn.disabled = true;
            await perform("cancel", { job_id: diffJob.id });
            schedulePoll();
          } catch {} finally {
            cancelBtn.disabled = false;
          }
        });
        cancelBtn.style.marginLeft = "auto";
        diffRunningBar.append(
          el("strong", label),
          el("span", diffFormatElapsed(elapsedSec), "btrd-mono"),
          barEl,
          el("span", "You can keep browsing this snapshot below.", "btrd-muted"),
          cancelBtn,
        );
        syncDiffVisibility();
      }
      function renderDiffBanner() {
        diffBanner.replaceChildren();
        diffBanner.removeAttribute("data-severity");
        if (diffStaleLive && diffJob?.payload?.is_live) {
          diffBanner.dataset.severity = "warning";
          const again = button("Compare again", () => startDiff(true, diffJob.payload?.prefix || ""), {
            class: "btrd-primary",
          });
          again.style.marginLeft = "auto";
          diffBanner.append(
            el("strong", "Current data changed after this comparison."),
            el("span", "Compare again."),
            again,
          );
        } else if (diffJob && ["failed", "recovery_required"].includes(diffJob.state)) {
          diffBanner.dataset.severity = "danger";
          const retry = button("Try again", () => startDiff(true, diffJob.payload?.prefix || ""));
          retry.style.marginLeft = "auto";
          diffBanner.append(
            el("strong", "Comparison failed: "),
            el("span", describeCode(diffJob.error_message || diffJob.error || "Comparison failed.")),
            retry,
          );
        } else if (diffJob && diffJob.state === "cancelled") {
          diffBanner.dataset.severity = "warning";
          const again = button("Compare again", () => startDiff(true, diffJob.payload?.prefix || ""));
          again.style.marginLeft = "auto";
          const hasTempHold =
            Array.isArray(diffJob.retained) &&
            diffJob.retained.some((r) => r?.reason === "diff-temp-snapshot");
          diffBanner.append(
            el(
              "span",
              diffJob.cleanup_warning ||
                (hasTempHold
                  ? "Comparison cancelled, but the temporary snapshot is still retained. Check Jobs to clean it up."
                  : "Comparison cancelled. Any temporary snapshot was removed."),
            ),
            again,
          );
        } else if (diffJob && diffJob.cleanup_warning) {
          diffBanner.dataset.severity = "warning";
          diffBanner.append(el("span", diffJob.cleanup_warning));
        } else if (diffWarning) {
          diffBanner.dataset.severity = "warning";
          diffBanner.append(el("span", diffWarning));
        } else if (diffInfo?.swapped || diffJob?.payload?.swapped) {
          diffBanner.append(
            el("span", "The older snapshot is always on the left. Sides were swapped."),
          );
        } else if (diffInfo?.nested_subvolumes?.length) {
          diffBanner.append(
            el(
              "span",
              "Nested subvolumes are not compared here: " +
                diffInfo.nested_subvolumes.join(", ") +
                ".",
            ),
          );
        }
        syncDiffVisibility();
      }
      async function fetchDiffInfo() {
        const target = diffSelect.value;
        diffInfo = null;
        diffHint.textContent = "";
        diffCompareBtn.disabled = !target || diffBusy;
        diffCompareBtn.textContent = "Compare";
        if (!target) {
          renderDiffBanner();
          return;
        }
        const isLive = target === "__live__";
        if (isLive) {
          diffHint.textContent =
            "Director takes a temporary read-only snapshot, compares, and deletes it right after.";
        }
        if (asksFirst() && !ready) {
          diffHint.textContent =
            (diffHint.textContent ? diffHint.textContent + " · " : "") +
            "Disk may be asleep · Click Compare to wake and compare.";
          renderDiffBanner();
          return;
        }
        const targetSnap = isLive
          ? null
          : sameSubvolumeSnapshots().find((s) => s.ref.uuid === target) || null;
        try {
          const info = await api("diff_info", {
            from_ref: snapshot.ref,
            ...(targetSnap ? { to_ref: targetSnap.ref } : {}),
            is_live: isLive,
          });
          if (disposed || diffSelect.value !== target) return;
          diffInfo = info;
          if (info.reusable_job?.state === "completed")
            diffCompareBtn.textContent = "Show cached diff";
          renderDiffBanner();
        } catch (error) {
          if (!disposed) status(error?.message || "Cannot prepare comparison.", true);
        }
      }
      async function startDiff(force = false, prefix = "") {
        const target =
          diffSelect.value ||
          (diffJob
            ? diffJob.payload?.is_live
              ? "__live__"
              : diffJob.payload?.to_ref?.uuid === snapshot.ref.uuid
                ? diffJob.payload?.from_ref?.uuid
                : diffJob.payload?.to_ref?.uuid
            : "");
        if (!target || diffBusy) return;
        const isLive = target === "__live__";
        const targetSnap = isLive
          ? null
          : sameSubvolumeSnapshots().find((s) => s.ref.uuid === target) || null;
        const fallbackToRef =
          !isLive && !targetSnap && diffJob
            ? diffJob.payload?.to_ref?.uuid === target
              ? diffJob.payload.to_ref
              : diffJob.payload?.from_ref?.uuid === target
                ? diffJob.payload.from_ref
                : null
            : null;
        const resolvedToRef = targetSnap ? targetSnap.ref : fallbackToRef;
        diffGeneration++;
        diffBusy = true;
        diffCompareBtn.disabled = true;
        diffStaleLive = false;
        diffWarning = "";
        try {
          const res = await perform("diff_start", {
            from_ref: snapshot.ref,
            ...(resolvedToRef ? { to_ref: resolvedToRef } : {}),
            is_live: isLive,
            prefix,
            force: Boolean(force),
          });
          if (disposed) return;
          diffJob = res.job;
          if (res.warning) {
            diffWarning = String(res.warning);
            status(diffWarning, true);
          }
          if (diffJob.state === "completed") {
            diffShowing = true;
            diffPath = prefix;
            diffOffset = 0;
            diffSelected.clear();
            await loadDiffPage();
          } else {
            renderDiffRunning();
            renderDiffBanner();
            startDiffElapsedTimer();
            schedulePoll();
          }
        } catch (error) {
          if (!disposed) status(error?.message || "Could not start comparison.", true);
        } finally {
          diffBusy = false;
          diffCompareBtn.disabled = !diffSelect.value;
          syncDiffVisibility();
        }
      }
      function renderDiffBreadcrumbs() {
        diffCrumbs.replaceChildren(
          button(
            [svgIcon("snapshot"), el("span", "Diff root")],
            () => {
              diffPath = "";
              diffOffset = 0;
              loadDiffPage();
            },
            { class: "btrd-crumb" },
          ),
        );
        let p = "";
        for (const part of diffPath.split("/").filter(Boolean)) {
          p += (p ? "/" : "") + part;
          const dest = p;
          diffCrumbs.append(
            el("span", "/", "btrd-crumb-path"),
            button([svgIcon("folder"), el("span", part)], () => {
              diffPath = dest;
              diffOffset = 0;
              loadDiffPage();
            }, { class: "btrd-crumb" }),
          );
        }
      }
      function syncDiffSelection() {
        const n = diffSelected.size;
        diffSelCount.textContent = n + " selected";
        diffSelClear.disabled = !n;
        diffBulkRestore.disabled = !n || !available || gated("restore") || formBusy;
        diffBulkZip.disabled = !n || !available || formBusy;
        for (const chk of diffWrap.querySelectorAll("input[type=checkbox][data-diff-token]"))
          chk.checked = diffSelected.has(chk.dataset.diffToken);
      }
      function diffRowDownloadSide(row) {
        const isLive = Boolean(diffJob?.payload?.is_live);
        const fromRef = diffJob?.payload?.from_ref || snapshot.ref;
        const toRef = diffJob?.payload?.to_ref || null;
        if (row.kind === "deleted") return { ref: fromRef, token: row.path_token };
        if (isLive)
          return {
            ref: fromRef,
            token: row.old_path_token || row.path_token,
          };
        return { ref: toRef || fromRef, token: row.path_token };
      }
      function openDiffRestore(items) {
        if (!items.length) return;
        openRestoreForm({ diffItems: items });
      }
      function queueDiffArchive(items) {
        if (!items.length || !diffJob || formBusy) return;
        const isLive = Boolean(diffJob.payload?.is_live);
        if (!isLive && items.some((i) => i.kind === "added") && items.some((i) => i.kind === "deleted")) {
          status("Added items exist only in Newer (To) and Deleted items exist only in Older (From). Download them separately.", true);
          return;
        }
        const useTo = !isLive && items.some((i) => i.kind === "added") && Boolean(diffJob.payload?.to_ref);
        const useRef = useTo ? diffJob.payload.to_ref : diffJob.payload.from_ref;
        const tokens = items.map((i) =>
          !useTo && i.old_path_token ? i.old_path_token : i.path_token,
        );
        reviewAction(
          "archive",
          { selection: { ref: useRef, path_tokens: tokens }, ref: useRef },
          snapshot,
          {
            onConfirmed: (result) => {
              if (result && result.job) trackJob(result.job);
            },
          },
        );
      }
      async function loadDiffPage() {
        if (disposed || !diffJob) return;
        const mine = ++diffGeneration;
        try {
          const kindsCsv = diffKinds.size ? [...diffKinds].join(",") : "none";
          const page = await api("diff_page", {
            job_id: diffJob.id,
            path: diffPath,
            view: diffView,
            kinds: kindsCsv,
            filter: diffFilter,
            offset: diffOffset,
            limit: 200,
            enrich: !(asksFirst() && !ready),
          });
          if (disposed || mine !== diffGeneration) return;
          diffPage = page;
          if (page.job) diffJob = page.job;
          if (page.cache_missing) {
            diffWrap.replaceChildren();
            const again = button(
              "Compare again",
              () => startDiff(true, diffJob.payload?.prefix || ""),
              { class: "btrd-primary" },
            );
            const box = el("div", undefined, { class: "btrd-diff-empty" });
            box.append(
              el("strong", "Previous result is no longer available"),
              el(
                "p",
                "Temporary comparison results are kept in memory and cleared on expiry or reboot.",
              ),
              again,
            );
            diffWrap.append(box);
            syncDiffVisibility();
            return;
          }
          const counts = page.counts || {
            total: 0,
            added: 0,
            modified: 0,
            deleted: 0,
            renamed: 0,
            attributes: 0,
            changed_bytes: 0,
          };
          const changedNote =
            counts.changed_bytes > 0
              ? " · about " + bytes(counts.changed_bytes) + " of changed ranges"
              : "";
          const isSizeTrunc =
            Boolean(page.truncated) && page.truncated_reason === "size";
          diffSummaryRight.textContent = page.truncated
            ? isSizeTrunc
              ? Number(counts.total || 0).toLocaleString() + " changes (list too large)"
              : "More than " + Number(page.limit || 100000).toLocaleString() + " changes"
            : Number(counts.total || 0).toLocaleString() + " changes" + changedNote;
          diffDirection.replaceChildren(
            el("span", "Older (From):"),
            el("code", diffSideLabel(diffJob.payload?.from_meta)),
            el("span", "→"),
            el("span", "Newer (To):"),
            el(
              "code",
              diffJob.payload?.is_live
                ? "Current data"
                : diffSideLabel(diffJob.payload?.to_meta),
            ),
          );
          for (const [k, ctrl] of diffKindButtons)
            ctrl.count.textContent = Number(counts[k] || 0).toLocaleString();
          renderDiffBreadcrumbs();
          segFolders.setAttribute("aria-pressed", String(diffView === "folders"));
          segFlat.setAttribute("aria-pressed", String(diffView === "flat"));
          diffWrap.replaceChildren();
          if (page.truncated) {
            const b = el("div", undefined, { class: "btrd-diff-banner" });
            b.dataset.severity = "warning";
            b.append(
              el(
                "strong",
                isSizeTrunc
                  ? "The change list is too large to load at once (" +
                    Number(counts.total || 0).toLocaleString() +
                    " changes)."
                  : "More than " +
                    Number(page.limit || 100000).toLocaleString() +
                    " changes. The full list is not shown.",
              ),
              el("span", "Click a folder below to compare only that folder with full change labels."),
            );
            const t = el("table", undefined, { class: "btrd-table btrd-diff-overflow-table" });
            const th = el("thead");
            const hr = el("tr");
            for (const h of ["Folder", "Changes", "Action"]) {
              const c = el("th", h);
              c.scope = "col";
              hr.append(c);
            }
            th.append(hr);
            const tb = el("tbody");
            for (const f of page.top_folders || []) {
              const tr = el("tr");
              const folderPrefix =
                (diffJob.payload?.prefix ? diffJob.payload.prefix + "/" : "") + f.name;
              const nameCell = el("td");
              nameCell.append(svgIcon("folder"), el("span", " " + f.name));
              const openTd = el("td");
              if (f.name === "(root)") {
                openTd.append(el("span", "Root files", "btrd-muted"));
              } else if (f.non_utf8) {
                openTd.append(el("span", "Non-UTF-8 name", "btrd-muted"));
              } else {
                const openBtn = button(
                  "Compare folder",
                  () => startDiff(false, folderPrefix),
                );
                openTd.append(openBtn);
              }
              tr.append(
                nameCell,
                el("td", Number(f.count || 0).toLocaleString() + " changes", "btrd-mono"),
                openTd,
              );
              tb.append(tr);
            }
            t.append(th, tb);
            diffWrap.append(b, t);
            syncDiffVisibility();
            return;
          }
          const rows = page.entries || [];
          if (!rows.length) {
            const box = el("div", undefined, { class: "btrd-diff-empty" });
            if ((counts.total || 0) === 0) {
              box.append(
                el("strong", "No changes between these snapshots."),
                el(
                  "p",
                  "No files or folders were added, modified, deleted, renamed or had attribute changes.",
                ),
              );
            } else {
              const clr = button("Clear filters", () => {
                diffKinds = new Set(["added", "modified", "deleted", "renamed", "attributes"]);
                for (const [, c] of diffKindButtons)
                  c.button.setAttribute("aria-pressed", "true");
                diffFilter = "";
                diffSearch.value = "";
                diffOffset = 0;
                loadDiffPage();
              });
              box.append(
                el("strong", "Nothing matches the filter."),
                el(
                  "p",
                  "Active filters hide all " +
                    Number(counts.total).toLocaleString() +
                    " changes in this view.",
                ),
                clr,
              );
            }
            diffWrap.append(box);
            diffPageCount.textContent = "Page 1 / 1 · Items 0 of 0";
            diffPrev.disabled = true;
            diffNext.disabled = true;
            syncDiffSelection();
            syncDiffVisibility();
            return;
          }
          const t = el("table", undefined, { class: "btrd-table btrd-diff-table" });
          const th = el("thead");
          const hr = el("tr");
          for (const [h, cls] of [
            ["Select", ""],
            ["Name", ""],
            ["Change", "btrd-diff-change-col"],
            ["Size", ""],
            ["Modified", ""],
            ["Actions", ""],
          ]) {
            const c = el("th", h, cls || undefined);
            c.scope = "col";
            hr.append(c);
          }
          th.append(hr);
          const tb = el("tbody");
          t.append(th, tb);
          for (const row of rows) {
            const tr = el("tr");
            if (row.is_nav_folder) {
              const openDir = button([svgIcon("folder"), el("span", row.name)], () => {
                diffPath = row.path;
                diffOffset = 0;
                loadDiffPage();
              }, { class: "btrd-file-name" });
              const dirTd = el("td");
              dirTd.append(openDir);
              tr.append(
                el("td"),
                dirTd,
                el("td", row.change_count + " " + plural(row.change_count, "change"), "btrd-muted"),
                el("td", "Folder"),
                el("td", "—", "btrd-muted"),
                el("td"),
              );
              tb.append(tr);
              continue;
            }
            const restorable = isDiffRowRestorable(row) && row.available !== false;
            const tok = row.path_token || row.path;
            const chk = el("input", undefined, {
              type: "checkbox",
              "aria-label": "Select " + row.path,
            });
            chk.dataset.diffToken = tok;
            chk.checked = diffSelected.has(tok);
            chk.disabled = !restorable;
            chk.addEventListener("change", () => {
              if (chk.checked) diffSelected.set(tok, row);
              else diffSelected.delete(tok);
              syncDiffSelection();
            });
            const displayName = diffView === "flat" ? row.path : row.name || row.path;
            const nameCell = el("td");
            const labelSpan = el("span", undefined, {
              class: "btrd-file-name",
              title: row.path,
            });
            labelSpan.append(
              svgIcon(
                row.entry_type === "directory"
                  ? "folder"
                  : row.entry_type === "symlink"
                    ? "link"
                    : "file",
              ),
              el("span", diffMiddleTruncate(displayName)),
            );
            nameCell.append(labelSpan);
            if (row.old_path)
              nameCell.append(el("span", "← " + row.old_path, "btrd-diff-oldpath"));
            if (row.entry_type === "symlink")
              nameCell.append(
                el(
                  "small",
                  row.available !== false
                    ? "Symbolic link · restored as a link, not followed"
                    : "Symbolic link · not selectable (absolute, escaping or unsupported target)",
                  "btrd-muted",
                ),
              );
            const chgCell = el("td", undefined, { class: "btrd-diff-change-col" });
            const stack = el("div", undefined, { class: "btrd-diff-change-stack" });
            const badgeLabel =
              {
                added: "Added",
                modified: "Modified",
                deleted: "Deleted",
                renamed: "Renamed",
                attributes: "Attributes only",
              }[row.kind] || row.kind;
            const badge = el("span", badgeLabel, {
              class: "btrd-diff-badge",
              "data-kind": row.kind,
            });
            stack.append(badge);
            if (row.renamed_modified)
              stack.append(el("span", "and modified", "btrd-diff-change-sub"));
            else if (row.replaced)
              stack.append(el("span", "Replaced", "btrd-diff-change-sub"));
            else if (row.entry_type === "directory" && row.deleted_items > 0)
              stack.append(
                el(
                  "span",
                  Number(row.deleted_items).toLocaleString() +
                    " " +
                    plural(row.deleted_items, "item"),
                  "btrd-diff-change-sub",
                ),
              );
            else if (row.changed_bytes > 0)
              stack.append(
                el("span", "about " + bytes(row.changed_bytes), "btrd-diff-change-sub"),
              );
            chgCell.append(stack);
            const sizeText =
              row.entry_type === "directory"
                ? "Folder"
                : row.entry_type === "symlink"
                  ? "Symlink"
                  : row.size !== null && row.size !== undefined
                    ? bytes(row.size)
                    : "—";
            const modText = row.mtime ? dateTime(row.mtime) : "—";
            const actCell = el("td");
            const actWrap = el("div", undefined, { class: "btrd-diff-row-actions" });
            if (
              row.entry_type === "file" &&
              row.available !== false &&
              !(row.kind === "added" && diffJob.payload?.is_live)
            ) {
              const dl = diffRowDownloadSide(row);
              actWrap.append(
                button(
                  [svgIcon("download"), el("span", "Download")],
                  async () => {
                    try {
                      const r = await perform("download", {
                        ref: dl.ref,
                        path_token: dl.token,
                      });
                      if (r && r.url) win.location.assign(r.url);
                    } catch (error) {
                      if (!disposed)
                        status(error?.message || "Download failed.", true);
                    }
                  },
                  { "aria-label": "Download " + displayName },
                ),
              );
            }
            if (restorable) {
              actWrap.append(
                button(
                  [svgIcon("restore"), el("span", "Restore…")],
                  () => openDiffRestore([row]),
                  { "aria-label": "Restore " + displayName },
                ),
              );
            } else if (row.kind === "added" && diffJob.payload?.is_live) {
              const note = el("span", "In Current data", "btrd-muted");
              note.title =
                "Already in Current data; nothing to restore from the older snapshot.";
              actWrap.append(note);
            }
            actCell.append(actWrap);
            const chkTd = el("td");
            chkTd.append(chk);
            tr.append(chkTd, nameCell, chgCell, el("td", sizeText), el("td", modText), actCell);
            tb.append(tr);
          }
          diffWrap.append(t);
          const totalRows = Number(page.total || 0);
          diffPageCount.textContent =
            "Page " +
            (Math.floor(diffOffset / 200) + 1) +
            " / " +
            Math.max(1, Math.ceil(totalRows / 200)) +
            " · Items " +
            (totalRows
              ? diffOffset + 1 + "–" + Math.min(diffOffset + 200, totalRows) + " of " + totalRows
              : "0 of 0");
          diffPrev.disabled = diffOffset === 0;
          diffNext.disabled = diffOffset + 200 >= totalRows;
          renderDiffBanner();
          syncDiffSelection();
          syncDiffVisibility();
        } catch (error) {
          if (!disposed) status(error?.message || "Could not load diff page.", true);
        }
      }
      diffToggle.addEventListener(
        "click",
        () => {
          diffOn = !diffOn;
          diffToggle.setAttribute("aria-pressed", String(diffOn));
          diffToggleText.textContent = diffOn ? "Diff: On" : "Diff: Off";
          if (diffOn) {
            populateDiffSelect();
            if (diffJob?.state === "completed") {
              diffShowing = true;
              loadDiffPage();
            } else if (diffSelect.value) {
              fetchDiffInfo();
            }
          } else {
            diffGeneration++;
            diffShowing = false;
          }
          syncDiffVisibility();
        },
        { signal },
      );
      diffSelect.addEventListener(
        "change",
        () => {
          diffGeneration++;
          diffShowing = false;
          diffJob = null;
          diffPage = null;
          diffStaleLive = false;
          diffWarning = "";
          diffReadyPending = false;
          stopDiffElapsedTimer();
          fetchDiffInfo();
          syncDiffVisibility();
        },
        { signal },
      );
      diffSearch.addEventListener(
        "input",
        () => {
          if (diffFilterTimer) win.clearTimeout(diffFilterTimer);
          diffFilter = diffSearch.value;
          diffOffset = 0;
          diffFilterTimer = win.setTimeout(() => {
            diffFilterTimer = null;
            loadDiffPage();
          }, 160);
        },
        { signal },
      );

      filter.addEventListener(
        "input",
        () => {
          search = filter.value;
          offset = 0;
          if (debounce) clearTimeout(debounce);
          debounce = setTimeout(() => {
            debounce = null;
            load();
          }, 150);
        },
        { signal },
      );
      sortSelect.addEventListener(
        "change",
        () => {
          sortVal = sortSelect.value;
          offset = 0;
          load();
        },
        { signal },
      );
      kindSelect.addEventListener(
        "change",
        () => {
          kindVal = kindSelect.value;
          offset = 0;
          load();
        },
        { signal },
      );
      host.addEventListener(
        "keydown",
        (event) => {
          if (restoreOpen || (diffOn && diffShowing)) return;
          if (event.key === "Escape" && filter.value) {
            event.preventDefault();
            filter.value = "";
            search = "";
            offset = 0;
            load();
            return;
          }
          if (
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.key.length !== 1 ||
            event.target.closest("input,select,textarea") ||
            (event.key === " " && event.target.closest("button"))
          )
            return;
          event.preventDefault();
          filter.focus({ preventScroll: true });
          filter.value += event.key;
          filter.dispatchEvent(new Event("input"));
        },
        { signal },
      );
      function close() {
        if (disposed) return;
        disposed = true;
        generation++;
        if (jobTimer) {
          clearTimeout(jobTimer);
          jobTimer = null;
        }
        if (debounce) {
          clearTimeout(debounce);
          debounce = null;
        }
        if (diffFilterTimer) {
          win.clearTimeout(diffFilterTimer);
          diffFilterTimer = null;
        }
        stopDiffElapsedTimer();
        events.abort();
        layer.remove();
        if (fm && fm.layer === layer) fm = null;
        // Back to where it was opened from, unless something else took the focus.
        win.queueMicrotask(() => {
          const back = opener?.isConnected
            ? opener
            : opener?.dataset?.operations &&
              root.querySelector('[data-operations="' + opener.dataset.operations + '"]');
          if (!stopped && back && (!doc.activeElement || doc.activeElement === doc.body))
            back.focus({ preventScroll: true });
        });
      }
      layer._btrdClose = close;
      fm = { layer, dispose: close, snapshot, fail: (text) => status(text, true) };
      // Close button and layer teardown both use close().
      closeButton.onclick = () => close();
      if (asksFirst()) showUnreadPanel();
      else load();
      if (initialDiffJob) {
        populateDiffSelect();
        if (diffJob.state === "completed") {
          diffShowing = true;
          diffPath = diffJob.payload?.prefix || "";
          loadDiffPage();
        } else {
          renderDiffRunning();
          startDiffElapsedTimer();
          schedulePoll();
        }
        syncDiffVisibility();
      }
      loadSnapshotJobs();
    }
    // ---------- Policies / Replication ----------
    // Why the scheduler does not start it. A refusal without words of its own is still named.
    function scheduleReason(code) {
      if (code === "STATE_UNAVAILABLE")
        return "Scheduled runs are not starting: BTRFS Director cannot save its state on the boot device (/boot).";
      const text = describeCode(code);
      return text === describeCode("UNKNOWN_REFUSAL")
        ? "Scheduled runs do not start (" + code.toLowerCase().replace(/_/g, " ") + ")."
        : text;
    }
    function nextRunText(d) {
      if (!d.enabled) return "Schedule is off";
      const reason =
        d.schedule_reason && d.schedule_reason !== "DISABLED"
          ? scheduleReason(d.schedule_reason)
          : "";
      if (!d.next_run) return "Unavailable" + (reason ? ": " + reason : "");
      // In the zone of the schedule, which is named after it.
      const time = dateTime(d.next_run.scheduled_at, d.next_run.timezone);
      return (
        time + " · " + d.next_run.timezone + (reason ? " · " + reason : "")
      );
    }
    function scheduleLabel(d) {
      return d.enabled ? "Next run: " + nextRunText(d) : "Schedule is off";
    }
    function scheduleSummary(d) {
      return scheduleWords(d) + " · " + (d.timing?.timezone || "UTC");
    }
    // Age gap between the newest policy snapshot of the source and the one each
    // destination has verified. Without proof for every destination: Unknown.
    function replicationLag(d) {
      const verified = d.verified_sources;
      if (!inventory.complete || !Array.isArray(verified) || !verified.length)
        return "Unknown";
      // Snapshots taken before a rollback of the source name the version that was kept.
      let sources = new Set([d.source?.uuid]);
      for (const fs of inventory.filesystems || []) {
        const source = (fs.subvolumes || []).find(
          (object) => object.ref.uuid === d.source?.uuid,
        );
        if (source) sources = historyOf(source, fs);
      }
      const snapshots = (inventory.filesystems || [])
        .flatMap((fs) => fs.subvolumes || [])
        .filter(
          (object) =>
            object.ro &&
            object.definition_id === d.id &&
            sources.has(object.parent_uuid) &&
            otimeSeconds(object),
        );
      const newest = Math.max(...snapshots.map(otimeSeconds));
      let lag = 0;
      for (const row of verified) {
        const found = snapshots.find((object) => object.ref.uuid === row.uuid);
        if (!found) return "Unknown";
        lag = Math.max(lag, newest - otimeSeconds(found));
      }
      return durationWords(lag);
    }
    function durationWords(seconds, precise) {
      // How long a job ran keeps two units; the ages and lags keep one.
      if (precise) {
        for (const [size, unit, next, under] of [
          [86400, "d", 3600, "h"],
          [3600, "h", 60, "min"],
          [60, "min", 1, "s"],
        ])
          if (seconds >= size) {
            const rest = Math.floor((seconds % size) / next);
            return (
              Math.floor(seconds / size) +
              " " +
              unit +
              (rest ? " " + rest + " " + under : "")
            );
          }
        return seconds + " s";
      }
      for (const [size, unit] of [
        [86400, "day"],
        [3600, "hour"],
        [60, "minute"],
      ])
        if (seconds >= size) {
          const n = Math.floor(seconds / size);
          return n + " " + plural(n, unit);
        }
      return seconds + " " + plural(seconds, "second");
    }
    function missedAlertText(definition) {
      if (definition.missed_alert === false) return "Off";
      if (notificationsOff) return ALERTS_OFF;
      const seconds = definition.missed_alert_limit_seconds;
      if (!Number.isInteger(seconds) || seconds <= 0) return "On";
      const hours = Math.floor(seconds / 3600);
      if (hours < 48) return "On — limit " + hours + " " + plural(hours, "hour");
      const days = Math.floor(hours / 24);
      const rest = hours % 24;
      return (
        "On — limit " +
        days +
        " " +
        plural(days, "day") +
        (rest ? " " + rest + " " + plural(rest, "hour") : "")
      );
    }
    // Why the actions of a definition wait, or "".
    function definitionHeld(definition) {
      if (inventory.mutable && inventory.complete) return "";
      if (allViewOnly()) return VIEW_ONLY;
      for (const fsid of [
        definition.source?.fsid,
        ...(definition.targets || [])
          .filter((target) => target.type === "local")
          .map((target) => target.ref?.fsid),
      ]) {
        if (!inventory.filesystems.some((item) => item.fsid === fsid))
          return "View only — a filesystem it uses could not be read";
        const held = viewOnly(fsid);
        if (held) return held;
      }
      return "";
    }
    function definitionSourceName(d) {
      const source = d.source;
      if (!source || typeof source !== "object") return d.source_name || "—";
      const object = objectByIdentity(source.uuid, source.fsid);
      const fs = inventory.filesystems.find(
        (item) => item.fsid === source.fsid,
      );
      if (object && fs) return fs.mountpoint + "/" + object.name;
      const path = savedPath(source);
      return path ? path + " (unavailable)" : source.uuid || source.fsid || "—";
    }
    // Where a saved reference last pointed; empty when it was not recorded.
    function savedPath(ref) {
      const mount = ref?.mount_identity?.root_token;
      if (!mount) return "";
      const inside = ref.path_token ? decodePathToken(ref.path_token) : "";
      const root = decodePathToken(mount);
      return inside ? root.replace(/\/$/, "") + "/" + inside : root;
    }
    function receiverName(target) {
      const saved = receivers.find((item) => item.id === target.credential_id);
      const host =
        (saved && saved.host) ||
        (target.ref && target.ref.mount_identity && target.ref.mount_identity.host);
      if (saved && saved.name) return saved.name + " (" + host + ")";
      return host ? "SSH " + host : "Unknown SSH receiver";
    }
    function definitionTargets(d) {
      const targets = Array.isArray(d.targets) ? d.targets : [];
      if (!targets.length) return "—";
      return targets
        .map((target) => {
          if (target.type === "local") {
            const fs = inventory.filesystems.find(
              (item) =>
                item.fsid === (target.ref && target.ref.fsid) ||
                item.fsid === target.fsid,
            );
            if (fs) return fs.mountpoint;
            const mount = target.ref?.mount_identity?.root_token;
            return (
              (mount ? decodePathToken(mount) : "Local receiver") +
              " (unavailable)"
            );
          }
          if (target.type === "ssh") return receiverName(target);
          return target.type || "Target";
        })
        .join(", ");
    }
    function retentionSummary(d) {
      const r = d.retention || {};
      return retentionWords({ retention: r });
    }
    const WEEKDAYS = [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ];
    const MONTHS = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];
    function scheduleWords(d) {
      const t = d.timing || {};
      const two = (n) => String(Number(n) || 0).padStart(2, "0");
      const at = two(t.hour) + ":" + two(t.minute);
      switch (t.frequency) {
        case "frequent":
          return Number(t.interval) === 1
            ? "Every minute"
            : "Every " + (t.interval || 15) + " minutes";
        case "hourly":
          return "Hourly at :" + two(t.minute);
        case "daily":
          return "Daily at " + at;
        case "weekly":
          return (
            "Weekly on " + WEEKDAYS[(t.weekday || 1) - 1] + " at " + at
          );
        case "monthly":
          return "Monthly on day " + (t.day || 1) + " at " + at;
        case "yearly":
          return (
            "Yearly on " +
            (t.day || 1) +
            " " +
            MONTHS[(t.month || 1) - 1] +
            " at " +
            at
          );
        default:
          return "Unknown schedule";
      }
    }
    function retentionWords(d) {
      const r = d.retention || {};
      const parts = [];
      for (const [key, unit] of [
        ["hourly", "hour"],
        ["daily", "day"],
        ["weekly", "week"],
        ["monthly", "month"],
        ["yearly", "year"],
      ])
        if (Number(r[key]) > 0)
          parts.push(
            r[key] + " " + plural(Number(r[key]), unit) + " (" + key + ")",
          );
      if (Number(r.frequent_minutes) > 0)
        parts.push("all from the last " + r.frequent_minutes + " min");
      if (Number(r.minimum_hours) > 0)
        parts.push("at least " + r.minimum_hours + " h");
      return parts.length ? parts.join(", ") : "not set";
    }
    // No period and no recent window: only the newest snapshot would survive.
    function noRetention(r) {
      return [
        "hourly",
        "daily",
        "weekly",
        "monthly",
        "yearly",
        "frequent_minutes",
      ].every((key) => !(Number((r || {})[key]) > 0));
    }
    // Copies that automatic deletion also removes, by receiver.
    function copyWords(d) {
      if (d.kind !== "replication") return "";
      const targets = d.targets || [];
      const names = d.receiverNames || (targets.length && definitionTargets(d));
      if (!names) return "";
      const own = targets
        .filter((target) => target.retention)
        .map(
          (target) =>
            definitionTargets({ targets: [target] }) +
            " keeps " +
            retentionWords(target),
        );
      return (
        ", and their copies on " +
        names +
        (own.length ? " (own retention: " + own.join("; ") + ")" : "")
      );
    }
    function deletionWords(d) {
      // The same word as in the list: deletion that is off is Off also while the schedule is paused.
      if (!d.cleanup) return "Off — snapshots remain until you delete them.";
      if (!d.enabled) return "Paused — no scheduled creation or deletion.";
      if (noRetention(d.retention))
        return "On, but nothing is deleted: every Retain for is 0. Edit the retention first.";
      return (
        "On — delete snapshots outside " +
        retentionWords(d) +
        copyWords(d) +
        ". The newest of each period are kept however old they are; periods shorter than the schedule do not count while a longer one is set. Only verified snapshots created by this " +
        (d.kind === "replication" ? "job" : "policy") +
        " are eligible; the latest one, protected snapshots and those replication still needs are kept."
      );
    }
    const RUN_LABELS = {
      queued: ["Waiting", "unknown"],
      running: ["Running", "unknown"],
      completed: ["Completed", "completed"],
      failed: ["Failed", "failed"],
      cancelled: ["Cancelled", "unknown"],
      recovery_required: ["Interrupted", "recovery_required"],
    };
    function lastOutcome(d) {
      if (!d.last_job) return ["Not run yet", "none"];
      if (
        cleanupWarning(d.last_job) ||
        (d.retention_journal_damaged && d.last_job.state === "completed")
      )
        return ["Completed with warnings", "completed_with_warnings"];
      if (turnedOff(d.last_job)) return ["Cancelled", "none"];
      return RUN_LABELS[d.last_job.state] || [d.last_job.state, "unknown"];
    }
    function needsAttention(d) {
      return Boolean(
        (d.schedule_reason && d.schedule_reason !== "DISABLED") ||
        ["failed", "recovery_required"].includes(d.last_job?.state) ||
        cleanupWarning(d.last_job) ||
        d.retention_journal_damaged,
      );
    }
    function lastSnapshot(d) {
      let latest = null;
      for (const fs of inventory.filesystems || [])
        for (const object of fs.subvolumes || [])
          if (
            object.ro &&
            object.definition_id === d.id &&
            (!latest || (otimeSeconds(object) || 0) > otimeSeconds(latest))
          )
            latest = object;
      return latest
        ? snapshotLabel(latest.name, [d])
        : "None in the current inventory";
    }
    function targetKinds(d) {
      const kinds = (d.targets || []).map((t) =>
        t.type === "ssh" ? "Remote SSH" : "Local",
      );
      return [...new Set(kinds)].join(", ");
    }
    function externalBlock() {
      const found = externalSources;
      const records = found && Array.isArray(found.records) ? found.records : [];
      const blockers =
        found && Array.isArray(found.blockers) ? found.blockers : [];
      if (!found || (!records.length && !blockers.length)) return null;
      const block = el("details", undefined, {
        class: "btrd-card btrd-external",
      });
      block.append(
        el("summary", "External sources & ownership (" + records.length + ")"),
        el(
          "p",
          "Schedules made outside BTRFS Director. They are only listed here; Director does not change or take them over.",
          "btrd-muted",
        ),
      );
      const list = el("dl", undefined, { class: "btrd-properties" });
      for (const record of records)
        list.append(
          el("dt", record.path || "—"),
          el(
            "dd",
            [record.status, record.reason && describeCode(record.reason)]
              .filter(Boolean)
              .join(" · ") || "—",
          ),
        );
      block.append(list);
      const listed = new Set(records.map((record) => record.path));
      for (const blocker of blockers) {
        if (listed.has(blocker.path)) continue;
        block.append(
          el(
            "p",
            typeof blocker === "string"
              ? blocker
              : [
                  blocker.path,
                  blocker.reason && describeCode(blocker.reason),
                ]
                  .filter(Boolean)
                  .join(": "),
            "btrd-muted",
          ),
        );
      }
      return block;
    }
    async function renderProtection(surface, kind) {
      protectionKind = kind;
      const host = el("div", undefined, { class: "btrd-page" });
      surface.append(host);
      const known = JSON.stringify([protectionRows, externalSources, receivers]);
      drawProtection(host, kind);
      const [rows, external, saved] = await Promise.all([
        safeApi("definitions", {}, null),
        safeApi("external", {}, null),
        kind === "replication" ? safeApi("credentials", {}, null) : null,
      ]);
      externalSources = external;
      if (Array.isArray(saved)) receivers = saved;
      if (rows === null) {
        protectionRows = null;
        protectionError =
          (kind === "policy" ? "Snapshot policies" : "Replication jobs") +
          " could not be read. Refresh to try again.";
      } else {
        protectionRows = Array.isArray(rows) ? rows : [];
        protectionError = "";
      }
      if (!host.isConnected) return;
      if (
        protectionError ||
        JSON.stringify([protectionRows, externalSources, receivers]) !== known
      )
        keepFocus(() => {
          host.replaceChildren();
          drawProtection(host, kind);
        });
    }
    function drawProtection(surface, kind) {
      const pending = protectionRows === null && !protectionError;
      const all = (protectionRows || []).filter(
        (d) => (d.kind || "policy") === kind,
      );
      const actionsDiv = el("div", undefined, { class: "btrd-buttons" });
      if (kind === "replication")
        actionsDiv.append(
          button(
            [svgIcon("ssh"), el("span", "SSH credentials")],
            () => credentialForm(),
            { class: "btrd-secondary" },
          ),
        );
      actionsDiv.append(
        button(
          kind === "policy" ? "New policy" : "New replication",
          () => definitionForm(kind),
          { class: "btrd-primary" },
        ),
      );
      pageHeading(
        surface,
        kind === "policy" ? "Snapshot Policies" : "Replication",
        kind === "policy"
          ? "Create snapshots on schedule and choose when old snapshots are deleted."
          : "Local and SSH replication with verified receiver evidence.",
        actionsDiv,
      );
      // Above everything else on both pages, not inside the collapsed External sources block.
      // Decision of 2026-12-28 (external sources, warn): outside snapshot tools are named, nothing is refused.
      const outside = (externalSources && Array.isArray(externalSources.blockers) ? externalSources.blockers : []).filter(
        (blocker) => blocker && typeof blocker === "object",
      );
      if (outside.length) {
        const names = [
          ...new Set(outside.map((blocker) => (blocker.owner === "snapshots-plugin" ? "Snapshots plugin" : String(blocker.path || "")))),
        ].filter(Boolean);
        const note = el("div", undefined, { class: "btrd-notice", "data-outside-snapshots": "" });
        note.append(
          el("strong", "Other snapshot tools found"),
          el(
            "p",
            names.slice(0, 3).join(", ") +
              (names.length > 3 ? " and " + (names.length - 3) + " more" : "") +
              ". They may create or delete snapshots on their own schedule. BTRFS Director does not stop them, and its automatic deletion removes only snapshots it created. If you do not want two sets of snapshots, turn one off.",
          ),
        );
        surface.append(note);
      }
      const metrics = el("div", undefined, {
        class: "btrd-protection-metrics btrd-metrics",
      });
      const attentionCount = all.filter(needsAttention).length;
      for (const [label, value] of [
        [kind === "policy" ? "Snapshot policies" : "Replication jobs", all.length],
        kind === "policy"
          ? ["Enabled", all.filter((d) => d.enabled === true).length]
          : [
              "Verified complete",
              all.filter((d) => d.last_job?.state === "completed").length,
            ],
        ["Needs attention", attentionCount],
      ]) {
        const card = el("section", undefined, {
          class: "btrd-protection-card",
        });
        card.append(el("h3", label), el("strong", pending ? "…" : protectionError ? "Unknown" : value));
        metrics.append(card);
      }
      surface.append(metrics);
      const toolbar = el("div", undefined, {
        class: "btrd-protection-toolbar",
      });
      const searchField = el("label", undefined, { class: "btrd-field" });
      const searchInput = el("input", undefined, {
        type: "search",
        "aria-label": "Search definitions",
        placeholder: "Name, source or target",
      });
      searchInput.value = protectionQuery;
      searchInput.addEventListener("input", () => {
        protectionQuery = searchInput.value;
        keepFocus(() => render());
      });
      searchField.append(
        el(
          "span",
          kind === "policy"
            ? "Search subvolume / template"
            : "Search replication jobs",
        ),
        searchInput,
      );
      const statusField = el("label", undefined, { class: "btrd-field" });
      const statusSelect = el("select", undefined, {
        "aria-label": "Filter definitions",
      });
      for (const [value, label] of [
        ["all", "All statuses"],
        ["enabled", "Enabled"],
        ["disabled", "Disabled"],
        ["attention", "Needs attention"],
      ])
        statusSelect.append(el("option", label, { value }));
      statusSelect.value = protectionStatus;
      statusSelect.addEventListener("change", () => {
        protectionStatus = statusSelect.value;
        render();
      });
      statusField.append(el("span", "Status"), statusSelect);
      toolbar.append(searchField, statusField);
      surface.append(toolbar);
      const q = protectionQuery.trim().toLocaleLowerCase();
      const filtered = all.filter((d) => {
        const status = protectionStatus;
        if (status === "enabled" && !d.enabled) return false;
        if (status === "disabled" && d.enabled) return false;
        if (status === "attention" && !needsAttention(d)) return false;
        if (!q) return true;
        return [
          d.name,
          definitionSourceName(d),
          definitionTargets(d),
          d.template,
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(q);
      });
      const main = el("div", undefined, { class: "btrd-protection-main" });
      const list = el("div", undefined, { class: "btrd-protection-list" });
      const panelTitle = el("div", undefined, {
        class: "btrd-protection-panel-title",
      });
      panelTitle.append(
        el(
          "strong",
          kind === "policy" ? "Snapshot policies" : "Replication jobs",
        ),
        el("span", pending || protectionError ? "" : filtered.length + " displayed"),
      );
      list.append(panelTitle);
      if (protectionError) list.append(el("p", protectionError, "btrd-error"));
      else if (pending)
        list.append(
          loading(
            kind === "policy"
              ? "Loading snapshot policies…"
              : "Loading replication jobs…",
          ),
        );
      else {
        const wrap = el("div", undefined, {
          class: "btrd-protection-table-wrap",
        });
        const table = el("table", undefined, {
          class: "btrd-table btrd-protection-table",
        });
        const thead = el("thead"),
          hr = el("tr");
        for (const label of kind === "policy"
          ? [
              "Subvolume / policy",
              "Schedule & retention",
              "Last execution",
              "Status",
            ]
          : ["Job / source", "Destination", "Last verified", "Status"]) {
          const th = el("th", label);
          th.scope = "col";
          hr.append(th);
        }
        thead.append(hr);
        table.append(thead);
        const tbody = el("tbody");
        if (!filtered.length) {
          const tr = el("tr");
          const td = el(
            "td",
            all.length
              ? kind === "policy"
                ? "No snapshot policies match this filter."
                : "No replication jobs match this filter."
              : kind === "policy"
                ? "No snapshot policies yet."
                : "No replication jobs yet.",
            {},
          );
          td.colSpan = 4;
          tr.append(td);
          tbody.append(tr);
        }
        for (const d of filtered) {
          const tr = el("tr", undefined, {
            "data-definition-id": d.id,
            tabindex: "0",
          });
          if (protectionSelected === d.id) tr.classList.add("is-selected");
          const cell = (label, ...lines) => {
            const td = el("td");
            td.dataset.label = label;
            const stack = el("div", undefined, {
              class: "btrd-protection-cell",
            });
            stack.append(...lines);
            td.append(stack);
            tr.append(td);
          };
          const small = (text) => el("small", text, "btrd-muted");
          const sourceLine = (def) => {
            const line = small("");
            line.append(
              el("span", definitionSourceName(def), "btrd-mono"),
              el("span", " · " + scheduleWords(def)),
            );
            return line;
          };
          const when = (seconds, unknown) =>
            seconds
              ? el("span", dateTime(seconds), "btrd-protection-when")
              : el("span", unknown);
          if (kind === "policy") {
            cell(
              "Subvolume / policy",
              el("strong", definitionSourceName(d), "btrd-mono"),
              small(d.name || d.id),
            );
            cell(
              "Schedule & retention",
              el("span", scheduleWords(d)),
              small("Retention: " + retentionWords(d)),
              small(
                "Auto-delete: " +
                  (!d.cleanup ? "Off" : d.enabled ? "On" : "Paused"),
              ),
              small(scheduleLabel(d)),
            );
            cell(
              "Last execution",
              when(d.last_job?.updated, "No runs yet"),
            );
          } else {
            cell(
              "Job / source",
              el("strong", d.name || d.id),
              sourceLine(d),
              small(scheduleLabel(d)),
            );
            cell(
              "Destination",
              el("strong", definitionTargets(d), "btrd-mono"),
              small(targetKinds(d)),
            );
            cell(
              "Last verified",
              when(d.last_completed, "Unknown"),
              small("Lag: " + replicationLag(d)),
            );
          }
          const [outcome, outcomeKey] = lastOutcome(d);
          const badge = el("span", outcome, "btrd-protection-badge");
          badge.dataset.outcome = outcomeKey;
          const statusCell = el("td");
          statusCell.dataset.label = "Status";
          const stack = el("div", undefined, { class: "btrd-status-stack" });
          stack.append(
            badge,
            el("span", "Schedule: " + (d.enabled ? "on" : "paused")),
            small("Managed by BTRFS Director"),
          );
          statusCell.append(stack);
          tr.append(statusCell);
          tr.addEventListener("click", () => {
            protectionSelected = d.id;
            keepFocus(() => render());
            openHiddenDefinition(d, kind);
          });
          tr.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              protectionSelected = d.id;
              keepFocus(() => render());
              openHiddenDefinition(d, kind);
            }
          });
          tbody.append(tr);
        }
        table.append(tbody);
        wrap.append(table);
        list.append(wrap);
        if (filtered.length)
          list.append(
            el(
              "p",
              "Select a row for details and actions.",
              "btrd-protection-footer",
            ),
          );
        if (kind === "policy")
          list.append(
            el(
              "p",
              "Only snapshots that a policy created itself are deleted when they expire.",
              "btrd-protection-footer",
            ),
          );
      }
      main.append(list);
      let current = filtered.find((d) => d.id === protectionSelected) || null;
      if (!current && filtered.length) {
        protectionSelected = filtered[0].id;
        current = filtered[0];
        const row = list.querySelector("tr[data-definition-id]");
        if (row) row.classList.add("is-selected");
      }
      if (current) {
        const inspector = el("aside", undefined, {
          class: "btrd-protection-inspector",
          "aria-label": "Selected definition",
        });
        const head = el("div", undefined, {
          class: "btrd-protection-inspector-head",
        });
        head.append(
          el("strong", current.name || current.id),
          el("span", "Managed", "btrd-protection-badge"),
        );
        inspector.append(head, definitionPanel(current, kind).body);
        main.append(inspector);
      }
      surface.append(main);
      const external = externalBlock();
      if (external) surface.append(external);
      if (kind === "replication")
        surface.append(
          el(
            "p",
            "A run is marked completed only after Director checks that the destination really received the new snapshots.",
            "btrd-muted",
          ),
        );
    }
    // Only the plugin itself writes binding_blocked: at a restart, or when a rollback is given up.
    function scheduleOffWords(code) {
      const words = {
        RECOVERY_PENDING:
          ": a job of this definition waits in Jobs. Review recovery there, then enable the schedule.",
        REBIND_REVIEW_REQUIRED:
          ": a disk or subvolume it names is no longer where it was. Check the source and destinations with Edit, then enable it.",
      };
      return (
        "The plugin turned this schedule off" +
        (words[code] || ". " + describeCode(code) + " Enable it again once that is resolved.")
      );
    }
    // Details and actions of one definition: the inspector, or a dialog.
    function definitionPanel(current, kind) {
        const body = el("div", undefined, {
          class: "btrd-protection-inspector-body",
        });
        const review = el("dl", undefined, { class: "btrd-protection-review" });
        const [outcome] = lastOutcome(current);
        const state =
          (current.enabled ? "Enabled" : "Disabled") + " · " + outcome;
        const schedule =
          scheduleWords(current) +
          " · " +
          (current.timing?.timezone || "UTC");
        const lastRun = current.last_job?.updated
          ? dateTime(current.last_job.updated)
          : "No runs yet";
        const rowsKv =
          kind === "policy"
            ? [
                ["Name", current.name || current.id],
                ["Status", state],
                ["Source", definitionSourceName(current)],
                ["Snapshot creation", schedule],
                ["Old snapshot deletion", deletionWords(current)],
                ["Last run", lastRun],
                ["Last snapshot", lastSnapshot(current)],
                ["Missed-run alert", missedAlertText(current)],
                ["Next run", nextRunText(current)],
              ]
            : [
                ["Destination", definitionTargets(current)],
                ["Schedule", schedule],
                ["Status", state],
                [
                  "Last verified",
                  current.last_completed
                    ? dateTime(current.last_completed)
                    : "Unknown",
                ],
                ["Checkpoint lag", replicationLag(current)],
                ["Missed-run alert", missedAlertText(current)],
                ["Next run", nextRunText(current)],
              ];
        for (const [key, value] of rowsKv) {
          review.append(el("dt", key), el("dd", String(value)));
        }
        if (current.retention_journal_damaged)
          body.append(
            el(
              "p",
              "The record of old snapshot deletion for one run is damaged. What that run deleted cannot be checked; nothing was marked as deleted. See Jobs.",
              "btrd-error",
            ),
          );
        // First in the panel: the table below scrolls.
        if (current.binding_blocked && !current.enabled)
          body.append(el("p", scheduleOffWords(current.binding_blocked), "btrd-error"));
        body.append(review);
        body.append(
          el(
            "p",
            kind === "policy"
              ? "A policy never deletes snapshots made by hand, protected snapshots or snapshots that replication still needs."
              : "Director never rolls back or overwrites the destination. A run counts as done only after the destination is checked.",
            "btrd-muted",
          ),
        );
        const config = el("details", undefined, {
          class: "btrd-protection-details",
        });
        const facts = el("dl", undefined, { class: "btrd-protection-review" });
        for (const [key, value] of [
          ...(kind === "replication"
            ? [
                ["Source", definitionSourceName(current)],
                ["Send stream", streamWords(current.send_stream)],
                ["Bandwidth limit", current.bandwidth || "No limit"],
              ]
            : [["Snapshot hooks", hookWords(current.hooks)]]),
          ["Template", current.template || "custom"],
          ["Retention", retentionSummary(current)],
          ["Guarded cleanup", current.cleanup ? "Enabled" : "Disabled"],
          ["Revision", String(current.revision ?? "—")],
        ])
          facts.append(el("dt", key), el("dd", value));
        config.append(el("summary", "Configuration & ownership"), facts);
        body.append(config);
        const buttons = el("div", undefined, { class: "btrd-buttons" });
        buttons.append(
          button("Inspect", () => inspectDefinition(current, kind), {
            class: "btrd-secondary",
          }),
          button("Edit", () => definitionForm(kind, current), {
            class: "btrd-secondary",
          }),
          button("Preview retention", () => retentionPreview(current), {
            class: "btrd-secondary",
          }),
          button("Check with btrbk", () => btrbkCheck(current), {
            class: "btrd-secondary",
          }),
        );
        buttons.append(
          button(
            "Run now",
            () =>
              kind === "replication"
                ? inspectReplication(current, "run")
                : definitionControl(current, "run"),
            { class: "btrd-secondary" },
          ),
        );
        if (kind === "replication")
          buttons.append(
            button("Run full", () => inspectReplication(current, "run-full"), {
              class: "btrd-secondary",
            }),
          );
        buttons.append(
          button(
            current.enabled ? "Disable" : "Enable",
            () =>
              definitionControl(
                current,
                current.enabled ? "disable" : "enable",
              ),
            // The next step of a definition that is off stands out; the rest look alike.
            { class: current.enabled ? "btrd-secondary" : "btrd-primary" },
          ),
          button(
            kind === "policy" ? "Remove policy" : "Remove job",
            () => definitionControl(current, "delete"),
            { class: "btrd-danger" },
          ),
        );
        // Looking and switching off stay; the rest waits for its own filesystems only.
        const held = definitionHeld(current);
        if (held)
          for (const item of buttons.querySelectorAll("button")) {
            if (["Inspect", "Preview retention", "Disable"].includes(item.textContent))
              continue;
            item.disabled = true;
            item.title = held;
          }
        body.append(buttons);
        return { body, buttons };
    }
    function openHiddenDefinition(definition, kind) {
      const inspector = root.querySelector(".btrd-protection-inspector");
      if (!inspector || win.getComputedStyle(inspector).display !== "none")
        return;
      const ui = openActionDialog(definition.name || definition.id);
      const panel = definitionPanel(definition, kind);
      // Each action opens its own dialog, so this one leaves first.
      panel.buttons.addEventListener(
        "click",
        (event) => {
          if (event.target.closest("button")) closeLayer(ui.layer);
        },
        true,
      );
      ui.body.append(panel.body);
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
    }
    async function inspectDefinition(definition, kind) {
      try {
        const result = await perform("definition_inspect", {
          id: definition.id,
        });
        const row = (result && result.definition) || definition;
        const ui = openActionDialog(
          kind === "policy"
            ? "Snapshot policy details"
            : "Replication details",
        );
        const dl = el("dl", undefined, { class: "btrd-properties" });
        kv(dl, [
          ["Name", row.name || row.id],
          ["Kind", kind === "policy" ? "Snapshot policy" : "Replication"],
          ["Status", row.enabled ? "Enabled" : "Disabled"],
          ["Source", definitionSourceName(row)],
          ["Targets", definitionTargets(row)],
          ["Schedule", scheduleSummary(row)],
          ...(kind === "policy"
            ? [["Snapshot hooks", hookWords(row.hooks)]]
            : [
                ["Send stream", streamWords(row.send_stream)],
                ["Bandwidth limit", row.bandwidth || "No limit"],
              ]),
          ["Template", row.template || "custom"],
          ["Retention", retentionSummary(row)],
          ["Guarded cleanup", row.cleanup ? "Enabled" : "Disabled"],
          ["Revision", String(row.revision ?? "—")],
        ]);
        ui.body.append(dl);
        ui.foot.append(
          button("Close", () => closeLayer(ui.layer), {
            class: "btrd-secondary",
          }),
        );
      } catch {}
    }
    // ---------- Check with btrbk (S12) ----------
    // btrbk's own configuration check and dry run; the server changes nothing.
    function btrbkActionText(definition, row) {
      const name = (url) => String(url || "").split("/").pop();
      if (row.type === "snapshot") return "Create snapshot " + name(row.target);
      if (row.type !== "send-receive")
        return row.type + " " + name(row.target || row.source);
      const id = /\/targets\/([^/]+)\/[^/]+$/.exec(row.target || "")?.[1];
      const target = (definition.targets || []).find((item) => item.id === id);
      return (
        "Send " +
        name(row.source) +
        " to " +
        (target ? definitionTargets({ targets: [target] }) : "the destination")
      );
    }
    async function btrbkCheck(definition) {
      const ui = openActionDialog("Check with btrbk");
      ui.body.append(
        el("p", definition.name || definition.id, { class: "btrd-form-target" }),
      );
      const waiting = loading("btrbk is reading the configuration…");
      ui.body.append(waiting);
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
      let result = null,
        error = "";
      try {
        result = await api("btrbk_preflight", { id: definition.id });
      } catch (caught) {
        error = (caught && caught.message) || String(caught);
      }
      if (!ui.layer.isConnected || stopped) return;
      waiting.remove();
      if (error || !result?.config_check) {
        ui.body.append(
          el("p", describeCode(error || "The check is unavailable."), "btrd-error"),
        );
        return;
      }
      const folded = (label, text) => {
        const node = el("details", undefined, { class: "btrd-job-evidence" });
        node.append(el("summary", label), el("pre", text || "—"));
        return node;
      };
      ui.body.append(
        result.config_check.ok
          ? el(
              "p",
              "Configuration accepted by btrbk " + result.btrbk + ".",
              "btrd-success",
            )
          : el("p", "btrbk rejected the configuration.", "btrd-error"),
      );
      const dry = result.dry_run;
      if (dry) {
        ui.body.append(
          dry.ok
            ? el("p", "btrbk dry run passed. Nothing was changed.", "btrd-success")
            : el(
                "p",
                "Dry run: btrbk reports a problem (exit " +
                  dry.exit +
                  "). Nothing was changed.",
                "btrd-error",
              ),
        );
        if (dry.actions.length) {
          const list = el("ul", undefined, { class: "btrd-btrbk-actions" });
          for (const row of dry.actions)
            list.append(el("li", btrbkActionText(definition, row)));
          ui.body.append(el("p", "btrbk would:", "btrd-muted"), list);
        }
        const output = folded("btrbk output", dry.output);
        output.open = !dry.ok;
        ui.body.append(output);
      } else if (result.config_check.ok)
        ui.body.append(el("p", result.not_run, "btrd-notice"));
      // What btrbk does not do: Director's own steps of a run, and what would make a run fail.
      for (const problem of result.problems || [])
        ui.body.append(el("p", "A run would fail: " + problem, "btrd-error"));
      const steps = [
        result.cleanup &&
          "Delete old snapshots and copies by the retention of this definition (cleanup, not part of the btrbk dry run).",
        ...(result.hooks || []).map(
          (hook) =>
            "Run the hook " +
            hook.name +
            (hook.phase === "pre" ? " before" : " after") +
            " the snapshot (not run by this check).",
        ),
      ].filter(Boolean);
      if (steps.length) {
        const list = el("ul", undefined, { class: "btrd-director-actions" });
        for (const step of steps) list.append(el("li", step));
        ui.body.append(el("p", "Director would also:", "btrd-muted"), list);
      }
      if (result.cleanup === false)
        ui.body.append(el("p", "Cleanup is off: Director deletes nothing.", "btrd-muted"));
      for (const stream of result.streams || [])
        ui.body.append(
          el(
            "p",
            "Send stream to " +
              definitionTargets({
                targets: (definition.targets || []).filter(
                  (t) => t.id === stream.target,
                ),
              }) +
              ": " +
              streamUsed(stream),
            "btrd-muted",
          ),
        );
      if (!result.config_check.ok)
        ui.body.append(folded("btrbk output", result.config_check.output));
      ui.body.append(
        folded("Generated configuration", result.config),
        el(
          "p",
          "Director gives btrbk its own generated configuration; /etc/btrbk.conf is not read.",
          "btrd-muted",
        ),
      );
    }
    async function inspectReplication(definition, action = "run") {
      if ([...root.querySelectorAll(".btrd-action-dialog")].some((node) => node.getAttribute("aria-label") === "Inspect before running")) return;
      const ui = openActionDialog("Inspect before running");
      ui.body.append(loading("Checking source and destination…"));
      let result = null,
        error = "";
      try {
        result = await api("replication_preview", { id: definition.id });
      } catch (caught) {
        error = (caught && caught.message) || String(caught);
      }
      if (!ui.layer.isConnected || stopped) return;
      ui.body.replaceChildren();
      if (error || !result) {
        ui.body.append(
          el("p", describeCode(error || "Replication preview is unavailable."), "btrd-error"),
        );
        return;
      }
      const blockers = Array.isArray(result.blockers) ? result.blockers : [];
      if (blockers.length) {
        const snapshotProblem = blockers.some((blocker) => Array.isArray(blocker.snapshots) && blocker.snapshots.length > 0);
        ui.body.append(
          el(
            "p",
            snapshotProblem
              ? "This replication cannot run yet. Nothing has been changed; remove the blocking snapshots on the destination and inspect again."
              : "This replication cannot run yet. Nothing has been changed; resolve the blocker below and inspect again.",
            "btrd-notice",
          ),
        );
        for (const blocker of blockers) {
          const card = el("section", undefined, { class: "btrd-card" });
          card.append(el("h3", blocker.target_label || "Destination"));
          const generic = blocker.message === "The destination could not be reached or verified.";
          const text = !blocker.message || generic
            ? describeCode(blocker.code || "TARGET_UNAVAILABLE")
            : (blocker.code && blocker.code !== "RECEIVER_PARENT_UNVERIFIED" ? describeCode(blocker.code) + " " : "") + blocker.message;
          card.append(el("p", text, "btrd-error"));
          const snapshots = Array.isArray(blocker.snapshots) ? blocker.snapshots : [];
          if (snapshots.length) {
            const list = el("ul", undefined, { class: "btrd-warning-list" });
            for (const snapshot of snapshots)
              list.append(
                el(
                  "li",
                  (snapshot.name || "Unnamed snapshot") +
                    (snapshot.reason ? " — " + snapshot.reason : ""),
                ),
              );
            card.append(list);
            const targetFs = blocker.fsid ? (inventory?.filesystems || []).find((fs) => fs.fsid === blocker.fsid) : null;
            const rows = targetFs && !isUnread(targetFs) ? snapshotScopeFor(targetFs) : [];
            const present = snapshots.filter(
              (snapshot) => snapshot.uuid && rows.some((row) => row.ref.uuid === snapshot.uuid),
            );
            if (targetFs && !isUnread(targetFs) && present.length) {
              const ids = present.map((snapshot) => snapshot.uuid);
              card.append(
                button(
                  "Open destination Snapshots",
                  () => {
                    ui.layer._btrdRestoreFocus = false;
                    closeLayer(ui.layer);
                    openDestinationSnapshots(blocker.fsid, ids);
                  },
                  { class: "btrd-secondary" },
                ),
              );
            }
            if (targetFs && !isUnread(targetFs)) {
              const writable = snapshots.some((snapshot) =>
                (targetFs.subvolumes || []).some((row) => row.ref?.uuid === snapshot.uuid && row.ro !== true),
              );
              if (writable)
                card.append(
                  el(
                    "p",
                    "A writable blocker cannot be removed from Snapshots. Remove it in Subvolumes, then inspect again.",
                    "btrd-muted",
                  ),
                );
              else if (present.length < snapshots.length)
                card.append(el("p", "Refresh this filesystem in Subvolumes before opening its Snapshots.", "btrd-muted"));
            } else if (targetFs)
              card.append(el("p", "Refresh this filesystem in Subvolumes before opening its Snapshots.", "btrd-muted"));
          }
          ui.body.append(card);
        }
        return;
      }
      ui.body.append(
        el(
          "p",
          "Source and destination checks passed. No blocking snapshots were found. Nothing has been changed yet.",
          "btrd-notice",
        ),
      );
      const facts = el("dl", undefined, { class: "btrd-properties" });
      facts.append(
        el("dt", "Source"),
        el("dd", definition.source ? definitionSourceName(definition) : result.source_label || "—"),
        el("dt", "Destinations"),
        el("dd", (result.targets || []).map((target) => target.label).join(", ") || "—"),
      );
      ui.body.append(facts);
      for (const copy of (result.targets || []).flatMap((t) => t.unfinished || []))
        ui.body.append(
          el(
            "p",
            "An unfinished copy left by an interrupted run will be removed and sent again: " +
              copy.name,
            "btrd-notice",
          ),
        );
      const actions = el("div", undefined, { class: "btrd-buttons" });
      actions.append(
        button(
          action === "run-full" ? "Review full transfer" : "Continue to review",
          () => {
            ui.layer._btrdRestoreFocus = false;
            closeLayer(ui.layer);
            const nextUi = definitionControl(definition, action);
            nextUi?.dialog?.querySelector('[data-review-submit]')?.focus();
          },
          { class: "btrd-primary" },
        ),
      );
      ui.foot.append(actions);
    }
    function definitionControl(definition, action) {
      const removing = action === "delete";
      const title = removing
        ? definition.kind === "replication"
          ? "Remove job"
          : "Remove policy"
        : "Review " + action;
      const ui = openActionDialog(title);
      ui.body.append(
        el("p", definition.name || definition.id, {
          class: "btrd-form-target",
        }),
      );
      if (removing) {
        const block = el("div", undefined, {
          class: "btrd-confirmation",
          "data-destructive": "true",
        });
        block.append(
          el(
            "h4",
            "Are you sure you want to remove this " +
              (definition.kind === "replication" ? "replication job" : "policy") +
              "?",
          ),
        );
        const list = el("dl", undefined, {
          class: "btrd-confirmation-values",
        });
        list.append(
          el("dt", "Name"),
          el("dd", definition.name || definition.id),
          el("dt", "Source"),
          el("dd", definitionSourceName(definition)),
        );
        block.append(
          list,
          el(
            "p",
            "Scheduled runs stop. Existing snapshots and job history are kept.",
          ),
        );
        ui.body.append(block);
      } else {
        const dl = el("dl", undefined, { class: "btrd-properties" });
        kv(dl, [
          ["Name", definition.name || definition.id],
          ["Source", definitionSourceName(definition)],
          ["Targets", definitionTargets(definition)],
          ["Action", ACTION_LABELS[action] || action],
          ["Schedule", scheduleSummary(definition)],
          ...(definition.kind === "replication" &&
          (action === "enable" ||
            (action === "run" &&
              definition.enabled &&
              definition.grant?.first_full === true))
            ? [
                [
                  "First copy",
                  "The first run sends a full copy to each receiver that never had one. Later runs send only changes.",
                ],
              ]
            : []),
          ...(action === "disable"
            ? []
            : [
                ["Retention", retentionWords(definition)],
                [
                  "Old snapshot deletion",
                  deletionWords({ ...definition, enabled: true }),
                ],
              ]),
        ]);
        ui.body.append(dl);
      }
      let confirmButton = null;
      // The dialog holds the revision it was opened with; the server refuses an older one.
      const reportChanged = async () => {
        const rows = await safeApi("definitions", {}, null);
        if (!Array.isArray(rows)) return;
        const found = rows.find((row) => row.id === definition.id);
        if (found && found.revision === definition.revision) return;
        dialogError(
          ui.dialog,
          "This " +
            (definition.kind === "replication" ? "job" : "policy") +
            " changed since it was opened. Close this window and open it again.",
        );
        definitionsCache = null;
        await load();
      };
      const reviewButton = button(
        "Review",
        async () => {
          reviewButton.disabled = true;
          try {
            const review = await perform("definition_review", {
              id: definition.id,
              revision: definition.revision,
              action,
            });
            // Only the Confirm of the latest review is on screen.
            confirmButton?.remove();
            confirmButton = button(
              "Confirm",
              async () => {
                confirmButton.disabled = true;
                try {
                  await perform("definition_control", {
                    id: definition.id,
                    revision: definition.revision,
                    action,
                    token: review.token,
                  });
                  closeLayer(ui.layer);
                  await load();
                } catch {
                  // The review is spent: Confirm stays off until a new one passes.
                  reviewButton.disabled = false;
                  await reportChanged();
                }
              },
              removing
                ? {
                    "data-confirm": true,
                    "data-confirm-operation": "",
                    class: "btrd-danger",
                  }
                : { "data-confirm": true, class: "btrd-primary" },
            );
            ui.foot.append(confirmButton);
          } catch {
            reviewButton.disabled = false;
            await reportChanged();
          }
        },
        { "data-review-submit": true, class: "btrd-primary" },
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        reviewButton,
      );
      return ui;
    }
    async function removeCredential(row) {
      const reviewed = await perform("credential_remove_review", {
        id: row.id,
      }).catch(() => null);
      if (!reviewed || stopped) return;
      const ui = openActionDialog("Remove SSH key");
      ui.body.append(
        el(
          "p",
          "The private key and the pinned host key stored by the plugin are deleted. The receiver server is not changed.",
        ),
      );
      renderReviewSummary(ui.body, reviewed.summary);
      if (reviewed.key_notice)
        ui.body.append(el("p", reviewed.key_notice, "btrd-muted"));
      const confirm = button(
        "Remove key",
        async () => {
          confirm.disabled = true;
          try {
            await perform("credential_remove", {
              id: row.id,
              token: reviewed.token,
            });
          } catch {
            confirm.disabled = false;
            return;
          }
          closeLayer(ui.layer);
          message("SSH key removed");
          await load();
        },
        { "data-confirm": true, class: "btrd-danger" },
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        confirm,
      );
    }
    function credentialForm() {
      const ui = openActionDialog("Pinned SSH credentials");
      const form = el("form", undefined, { class: "btrd-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      ui.body.append(
        el(
          "p",
          "Use a dedicated receiver key with a restricted forced command. Verify the host fingerprint through a trusted channel.",
        ),
      );
      const grid = el("div", undefined, {
        class: "btrd-protection-fields btrd-form-grid",
      });
      field(grid, "Name", "name", "text", "");
      field(grid, "Remote host", "host", "text", "");
      field(grid, "SSH user", "user", "text", "root");
      field(grid, "Port", "port", "number", "22");
      field(grid, "Known hosts line of the receiver", "known_hosts", "textarea", "", {
        rows: "6",
        autocomplete: "off",
        spellcheck: "false",
      });
      field(grid, "Private key", "private_key", "textarea", "", {
        rows: "6",
        autocomplete: "off",
        spellcheck: "false",
      });
      form.append(grid);
      ui.body.append(form);
      const listHost = el("div", undefined, { class: "btrd-credential-list" });
      // One line for the whole dialog: the review moves it under its summary.
      const keyNote = el("p", "", "btrd-muted");
      const tellKey = (text) => {
        if (!text) return;
        keyNote.textContent = text;
        ui.body.append(keyNote);
      };
      ui.body.append(listHost);
      function renderList(rows) {
        tellKey(rows?.[0]?.key_notice);
        (rows || []).forEach((row) =>
          listHost.append(
            el(
              "p",
              row.name + " · " + row.host + " · " + row.fingerprint,
              "btrd-muted",
            ),
          ),
        );
      }
      safeApi("credentials", {}, []).then((rows) => {
        if (Array.isArray(rows)) renderList(rows);
      });
      let confirmButton = null;
      const reviewButton = button(
        "Review fingerprint",
        async () => {
          reviewButton.disabled = true;
          try {
            const input = {};
            for (const item of form.elements) {
              if (!item.name) continue;
              input[item.name] =
                item.name === "port" ? Number(item.value) : item.value;
            }
            const reviewed = await perform("credential_review", input);
            input.id = reviewed.summary && reviewed.summary.id;
            renderReviewSummary(ui.body, reviewed.summary);
            tellKey(reviewed.key_notice);
            confirmButton = button(
              "Confirm pinned key",
              async () => {
                confirmButton.disabled = true;
                try {
                  await perform("credential_confirm", {
                    input,
                    token: reviewed.token,
                  });
                  closeLayer(ui.layer);
                  message("Pinned SSH credential saved");
                  await load();
                } catch {
                  confirmButton.disabled = false;
                }
              },
              { "data-confirm": true, class: "btrd-primary" },
            );
            ui.foot.append(confirmButton);
          } catch {
            reviewButton.disabled = false;
          }
        },
        { "data-review-submit": true, class: "btrd-primary" },
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        reviewButton,
      );
    }
    // Why a snapshot stays, as btrdRetentionDecide says it.
    const KEEP_REASONS = {
      latest: "Latest snapshot of this definition",
      count: "Among the newest of a retention period",
      protected: "Protected",
      replication: "Used by replication",
      in_use: "Used by a job, restore or another definition",
      foreign: "Not created by this definition",
      future: "Dated in the future",
      hourly: "Kept by the hourly rule",
      daily: "Kept by the daily rule",
      weekly: "Kept by the weekly rule",
      monthly: "Kept by the monthly rule",
      yearly: "Kept by the yearly rule",
      minimum: "Younger than the minimum age",
      recent: "Inside the recent snapshots window",
      schedule: "Kept by the retention periods",
      no_rules: "No retention period is set",
      evidence: "Could not be checked fully; kept",
    };
    async function retentionPreview(definition) {
      const ui = openActionDialog("Retention preview");
      const loading = el(
        "p",
        "Loading current retention evidence…",
        "btrd-muted",
      );
      ui.body.append(loading);
      try {
        const plan = await perform("retention_plan", {
          id: definition.id,
          revision: definition.revision,
        });
        loading.remove();
        ui.body.append(
          el(
            "p",
            definition.name +
              " · " +
              ((definition.timing && definition.timing.timezone) || "UTC"),
            "btrd-muted",
          ),
        );
        ui.body.append(
          el(
            "p",
            plan.blocked
              ? "Cleanup blocked: target or reference evidence is incomplete."
              : definition.cleanup
                ? "Preview of the snapshots that exist now. A run first makes a new snapshot, so it can also delete one that is kept here, usually the latest. Protected and held snapshots are checked again before deleting."
                : "Preview of the snapshots that exist now. Old snapshot deletion is off, so a run deletes nothing.",
            { class: plan.blocked ? "btrd-error" : "btrd-muted" },
          ),
        );
        for (const warning of plan.warnings || [])
          ui.body.append(
            el(
              "p",
              issueText(warning),
              { class: "btrd-error" },
            ),
          );
        for (const target of plan.targets || [])
          if (!target.reachable || target.parent_known !== true)
            ui.body.append(
              el(
                "p",
                "Receiver " +
                  target.id +
                  ": " +
                  describeCode(target.code || "COMMON_PARENT_UNVERIFIED"),
                { class: "btrd-error" },
              ),
            );
        const wrap = el("div", undefined, { class: "btrd-table-wrap" });
        const table = el("table", undefined, {
          class: "btrd-table btrd-readable-table btrd-retention-table",
        });
        const head = el("tr");
        for (const label of ["Decision", "Snapshot", "Scope", "Reason"]) {
          const th = el("th", label);
          th.scope = "col";
          head.append(th);
        }
        const thead = el("thead");
        thead.append(head);
        const tbody = el("tbody");
        const names = new Map(
          (inventory.filesystems || []).flatMap((fs) =>
            (fs.subvolumes || []).map((o) => [o.ref.uuid, o.name]),
          ),
        );
        const row = (decision, uuid, scope, reason) => {
          const line = el("tr");
          for (const text of [
            decision,
            (names.has(uuid) ? names.get(uuid) + " · " : "") + uuid,
            scope,
            reason,
          ])
            line.append(el("td", text));
          tbody.append(line);
        };
        for (const uuid of plan.keep || []) {
          const group = Object.entries(plan.decisions || {}).find(
            ([, decision]) => decision.keep && decision.keep.includes(uuid),
          );
          row(
            "Keep",
            uuid,
            group
              ? String(group[0]).startsWith("snapshots/")
                ? "Source"
                : group[0] || "—"
              : "—",
            KEEP_REASONS[group?.[1].reasons?.[uuid]] ??
              (plan.blocked
                ? "Could not be checked fully; kept"
                : "Kept by the rules, protection or use"),
          );
        }
        for (const entry of plan.delete || [])
          row(
            "Delete",
            entry.ref && entry.ref.uuid
              ? entry.ref.uuid
              : String(entry.ref || ""),
            entry.target_id ? "Receiver " + entry.target_id : "Source",
            "Outside the retention rules",
          );
        table.append(thead, tbody);
        wrap.append(table);
        ui.body.append(wrap);
        if (!(
          (plan.keep && plan.keep.length) ||
          (plan.delete && plan.delete.length)
        ))
          ui.body.append(
            el(
              "p",
              "No snapshot candidates in the current catalogue.",
              "btrd-muted",
            ),
          );
      } catch {
        loading.remove();
        ui.body.append(
          el(
            "p",
            "Retention evidence could not be read. No cleanup is authorized by this preview.",
            "btrd-error",
          ),
        );
      }
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
    }
    // One snapshot schedule per definition: the most frequent chosen period sets
    // the time, the longer ones only keep some of those snapshots.
    const PERIODS = [
      ["hourly", "Hourly", "hours", 24],
      ["daily", "Daily", "days", 7],
      ["weekly", "Weekly", "weeks", 4],
      ["monthly", "Monthly", "months", 12],
      ["yearly", "Yearly", "years", 5],
      ["frequent", "Frequent", "minutes", 60],
    ];
    const BY_FREQUENCY = [
      "frequent",
      "hourly",
      "daily",
      "weekly",
      "monthly",
      "yearly",
    ];
    const TEMPLATES = {
      custom: { daily: 7 },
      balanced: { hourly: 24, daily: 7, weekly: 4, monthly: 12 },
      archive: { daily: 30, weekly: 12, monthly: 24, yearly: 5 },
      frequent: {
        hourly: 48,
        daily: 14,
        frequent_minutes: 60,
        minimum_hours: 24,
      },
    };
    const countKey = (tier) =>
      tier === "frequent" ? "frequent_minutes" : tier;
    function randomId() {
      const bytes = new Uint8Array(16);
      if (win.crypto && win.crypto.getRandomValues)
        win.crypto.getRandomValues(bytes);
      else
        for (let i = 0; i < bytes.length; i++)
          bytes[i] = Math.floor(Math.random() * 256);
      return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    function periodEditor(host, existing) {
      const timing = existing?.timing || {};
      const stored = existing?.retention || { daily: 7 };
      const saved = timing.frequency || "daily";
      const two = (n) => String(Number(n) || 0).padStart(2, "0");
      const clockTime = two(timing.hour ?? 3) + ":" + two(timing.minute);
      const range = (from, to, label = String) =>
        Array.from({ length: to - from + 1 }, (_, i) => ({
          value: String(from + i),
          label: label(from + i),
        }));
      const periods = el("section", undefined, {
        class: "btrd-policy-periods",
      });
      periods.append(
        el("h3", "When to create snapshots"),
        el(
          "p",
          "Director takes one snapshot per run, on the most frequent period you choose. Longer periods keep the first snapshot of each day, week, month or year for that long.",
          "btrd-notice",
        ),
      );
      const more = el("details", undefined, {
        class: "btrd-protection-details",
      });
      more.append(el("summary", "More periods"));
      const rows = {};
      for (const [tier, label, unit, fallback] of PERIODS) {
        const count = Number(stored[countKey(tier)] || 0);
        const rank = BY_FREQUENCY.indexOf(tier);
        const savedRank = BY_FREQUENCY.indexOf(saved);
        const on = tier === saved || (rank > savedRank && count > 0);
        // A period more frequent than the schedule creates nothing, but
        // still decides how long snapshots are kept.
        const window = rank < savedRank && count > 0;
        const row = el("div", undefined, {
          class: "btrd-policy-period",
          "data-period": tier,
        });
        const check = field(row, label, "period_" + tier, "checkbox", on);
        check.parentNode.classList.add("btrd-policy-period-toggle");
        const clock = el("div", undefined, { class: "btrd-policy-clock" });
        row.append(clock);
        const inputs = {};
        const add = (key, text, name, type, value) => {
          inputs[key] = field(clock, text, name, type, value);
        };
        if (tier === "frequent")
          add(
            "interval",
            "Create every (minutes)",
            "frequent_interval",
            "number",
            timing.interval ?? 15,
          );
        if (tier === "hourly")
          add(
            "minute",
            "Create at minute",
            "hourly_minute",
            range(0, 59, (n) => ":" + two(n)),
            saved === "hourly" ? (timing.minute ?? 0) : 0,
          );
        if (tier === "weekly")
          add(
            "weekday",
            "Day of week",
            "weekly_day",
            WEEKDAYS.map((name, i) => ({ value: String(i + 1), label: name })),
            timing.weekday ?? 1,
          );
        if (tier === "yearly")
          add(
            "month",
            "Month",
            "yearly_month",
            MONTHS.map((name, i) => ({ value: String(i + 1), label: name })),
            timing.month ?? 1,
          );
        if (tier === "monthly" || tier === "yearly")
          add(
            "day",
            "Day of month",
            tier + "_day",
            range(1, Math.max(28, Number(timing.day) || 1)),
            timing.day ?? 1,
          );
        if (rank >= 2)
          add("time", "Creation time", tier + "_time", "time", clockTime);
        const retain = field(
          row,
          "Retain for (" + unit + ")",
          countKey(tier),
          "number",
          on || window ? count : "",
          { min: "0", step: "1" },
        );
        check.addEventListener("change", () => {
          if (check.checked && retain.value === "")
            retain.value = String(count || fallback);
        });
        const hint = el("small", "", {
          class: "btrd-muted",
          "data-time-hint": tier,
        });
        clock.append(hint);
        rows[tier] = {
          row,
          check,
          inputs,
          retain,
          hint,
          label,
          window,
          rank,
        };
        (tier === "hourly" || tier === "daily" || on || window
          ? periods
          : more
        ).append(row);
      }
      periods.append(more);
      const cleanupSection = el("section", undefined, {
        class: "btrd-policy-cleanup",
      });
      cleanupSection.append(el("h3", "Old snapshot deletion"));
      const cleanup = field(
        cleanupSection,
        "Automatically delete expired snapshots",
        "cleanup",
        "checkbox",
        Boolean(existing?.cleanup),
      );
      cleanupSection.append(
        el(
          "p",
          "Deletes only expired snapshots verified as created by this definition. The latest one, protected snapshots and those replication still needs are kept.",
          "btrd-notice",
        ),
      );
      const summary = el("p", "", {
        class: "btrd-policy-summary",
        "data-policy-summary": "",
      });
      const advanced = el("details", undefined, {
        class: "btrd-protection-details",
      });
      advanced.append(el("summary", "Advanced"));
      const timezone = field(
        advanced,
        "Time zone",
        "timezone",
        "text",
        timing.timezone || inventory.server_timezone || "UTC",
      );
      const minimum = field(
        advanced,
        "Keep every snapshot for at least (hours)",
        "minimum_hours",
        "number",
        stored.minimum_hours || 0,
        { min: "0", step: "1" },
      );
      const template = field(
        advanced,
        "Retention template",
        "template",
        [
          { value: "custom", label: "Custom" },
          { value: "balanced", label: "Balanced" },
          { value: "archive", label: "Archive" },
          { value: "frequent", label: "Frequent" },
        ],
        existing?.template || "custom",
      );
      let templateChosen = false;
      template.addEventListener("change", () => {
        templateChosen = true;
        // Custom means "what is in the form now".
        if (template.value === "custom") return;
        const preset = TEMPLATES[template.value] || {};
        for (const [tier, row] of Object.entries(rows)) {
          const count = preset[countKey(tier)] || 0;
          row.window = false;
          row.check.checked = count > 0;
          row.retain.value = count ? String(count) : "";
        }
        minimum.value = String(preset.minimum_hours || 0);
      });
      host.append(periods, cleanupSection, summary, advanced);

      const top = () => BY_FREQUENCY.find((tier) => rows[tier].check.checked);
      const timingOf = (tier) => {
        const inputs = rows[tier].inputs;
        const out = { frequency: tier };
        for (const key of ["interval", "minute", "weekday", "day", "month"])
          if (inputs[key]) out[key] = inputs[key].value;
        if (inputs.time) {
          const [hour, minute] = inputs.time.value.split(":");
          if (minute !== undefined) {
            out.hour = String(Number(hour));
            out.minute = String(Number(minute));
          }
        }
        return out;
      };
      const words = (tier) => {
        const t = timingOf(tier);
        for (const key of Object.keys(t))
          if (key !== "frequency") t[key] = Number(t[key]);
        return scheduleWords({ timing: t });
      };
      const retention = () => {
        const out = {};
        for (const [tier, row] of Object.entries(rows))
          out[countKey(tier)] =
            row.check.checked || row.window ? row.retain.value : "0";
        out.minimum_hours = minimum.value || "0";
        return out;
      };
      const sync = () => {
        const first = top();
        for (const [tier, row] of Object.entries(rows)) {
          // A window that the new schedule reaches is an ordinary period again.
          if (row.window && first && row.rank > rows[first].rank) {
            row.window = false;
            row.check.checked = true;
          }
          const on = row.check.checked;
          const kept = !on && row.window;
          row.row.dataset.periodOff = String(!on && !kept);
          for (const input of Object.values(row.inputs))
            input.closest(".btrd-field").hidden = tier !== first;
          row.hint.textContent = kept
            ? "Retention window only: snapshots are created " +
              (first === "frequent"
                ? "every " + rows.frequent.inputs.interval.value + " minutes"
                : first) +
              ". Set 0 to stop keeping this window."
            : !on
              ? ""
              : tier === first
                ? words(tier) + "."
                : "Kept from the snapshots above.";
        }
        summary.textContent = first
          ? "Snapshot creation: " +
            words(first) +
            ". Retention: " +
            retentionWords({ retention: retention() }) +
            ". Old snapshot deletion: " +
            (cleanup.checked
              ? "On — expired snapshots are deleted automatically."
              : "Off — snapshots remain until you delete them.")
          : "Choose at least one period.";
      };
      const problem = () => {
        const first = top();
        if (!first) return "Choose at least one period.";
        const inputs = rows[first].inputs;
        if (inputs.time && !inputs.time.value) return "Enter a creation time.";
        if (inputs.interval && !/^([1-9]|[1-5]\d|60)$/.test(inputs.interval.value))
          return "Create every 1 to 60 minutes.";
        for (const row of Object.values(rows))
          if (
            (row.check.checked || row.window) &&
            !/^\d{1,6}$/.test(row.retain.value)
          )
            return "Enter how long to retain " + row.label + " snapshots.";
        if (!/^\d{1,6}$/.test(minimum.value || "0"))
          return "Enter a whole number of hours.";
        if (cleanup.checked && noRetention(retention()))
          return CODE_TEXT.RETENTION_REQUIRED;
        return "";
      };
      const values = () => {
        const first = top();
        const counts = retention();
        const used = rows[first].inputs;
        const t = timingOf(first);
        if (!used.time && first !== "hourly") delete t.minute;
        return {
          ...t,
          ...counts,
          cleanup: cleanup.checked,
          timezone: timezone.value,
          // A saved definition without a template stays without one.
          ...(existing && !existing.template && !templateChosen
            ? {}
            : { template: template.value }),
        };
      };
      return {
        sync,
        problem,
        values,
        words: () => words(top()),
        retention,
      };
    }
    // ---------- Snapshot hooks of a policy (S11) ----------
    function hookWords(hooks) {
      if (!hooks || (!hooks.pre && !hooks.post)) return "None";
      return (
        [
          hooks.pre && "Before: " + hooks.pre,
          hooks.post && "After: " + hooks.post,
        ]
          .filter(Boolean)
          .join(" · ") +
        " · Time limit " +
        (hooks.timeout || 60) +
        " s"
      );
    }
    function hookFields(host, existing) {
      const saved = existing?.hooks || {};
      const box = el("section", undefined, { class: "btrd-policy-hooks" });
      const note = el(
        "div",
        "A hook pauses or resumes an application around the snapshot. Loading the hook list…",
        "btrd-notice",
      );
      box.append(el("h3", "Snapshot hooks (optional)"), note);
      const none = [{ value: "", label: "None" }];
      const pre = field(box, "Before the snapshot (pre hook)", "pre_hook", none);
      const post = field(box, "After the snapshot (post hook)", "post_hook", none);
      const timeout = field(
        box,
        "Hook time limit (seconds)",
        "hook_timeout",
        "number",
        saved.timeout || 60,
        { min: "1", max: "600" },
      );
      for (const node of [pre, post, timeout]) node.disabled = true;
      host.append(box);
      let loaded = false;
      const ready = safeApi("hooks", {}, null).then((list) => {
        if (!Array.isArray(list?.hooks)) {
          note.textContent =
            "Hooks could not be listed. " +
            (existing ? "The saved ones stay." : "The policy is created without them.");
          return;
        }
        loaded = true;
        for (const [select, value] of [
          [pre, saved.pre || ""],
          [post, saved.post || ""],
        ]) {
          for (const hook of list.hooks) {
            const option = el(
              "option",
              hook.name + (hook.usable ? "" : " — not usable"),
              { value: hook.name },
            );
            if (!hook.usable) {
              option.disabled = true;
              option.title = hook.problem || "";
            }
            select.append(option);
          }
          if (value && !list.hooks.some((hook) => hook.name === value))
            select.append(el("option", value + " — unavailable", { value }));
          select.value = value;
        }
        for (const node of [pre, post, timeout]) node.disabled = false;
        const rules = el("ul");
        for (const rule of [
          "Start each script with set -e: only its exit code says whether the snapshot is application-consistent. If the pre hook fails, no snapshot is taken.",
          "The post hook runs after the pre hook, also when the run is cancelled or the array stops (then for at most 20 s).",
          "After a crash or reboot it is not run: the job says that the application may still be stopped and names the hook to run by hand.",
          "That warning does not stop the schedule: the next run takes its snapshot and may start the application again. The warning stays until you acknowledge it in Jobs.",
          "The last 4 KB of output are stored with the job; common password forms are masked, but do not print secrets.",
          "A hook holds the job queue while it runs: no other job starts until it ends.",
        ])
          rules.append(el("li", rule));
        note.replaceChildren(
          el(
            "p",
            "Bash scripts of root in " +
              list.directory +
              ". Each gets the phase and the subvolume path as arguments.",
          ),
          rules,
        );
      });
      const values = () =>
        loaded
          ? {
              pre_hook: pre.value,
              post_hook: post.value,
              hook_timeout: timeout.value,
            }
          : {};
      return {
        ready,
        values,
        problem() {
          const seconds = Number(timeout.value);
          return loaded &&
            (pre.value || post.value) &&
            !(Number.isInteger(seconds) && seconds >= 1 && seconds <= 600)
            ? "The hook time limit is 1 to 600 seconds."
            : "";
        },
        words() {
          if (!loaded) return existing ? "Unchanged" : "None";
          return (
            hookWords({
              pre: pre.value,
              post: post.value,
              timeout: Number(timeout.value),
            }) +
            (pre.value
              ? ". Result: application-consistent only when the pre hook succeeds."
              : ". Result: filesystem-consistent.")
          );
        },
      };
    }
    function jobConsistency(job) {
      const found = (job.stages || []).findLast?.(
        (stage) => stage.evidence?.consistency,
      )?.evidence.consistency;
      if (!found) return [];
      return [
        el(
          "p",
          "Consistency: " +
            found +
            (found === "application-consistent"
              ? " — the pre hook succeeded before the snapshot."
              : " — running applications were not asked to pause."),
          "btrd-muted",
        ),
      ];
    }
    // ---------- Send stream and destination checks of a replication (S13) ----------
    const SEND_STREAMS = {
      v1: "Version 1",
      v2: "Version 2",
      compressed: "Version 2 with compressed data",
    };
    const streamWords = (value) => SEND_STREAMS[value] || SEND_STREAMS.v1;
    const streamUsed = (stream) =>
      streamWords(stream.used).replace("V", "v") +
      (stream.reason ? " — " + stream.reason : "");
    function streamField(host, existing) {
      const select = field(
        host,
        "Send stream",
        "send_stream",
        Object.entries(SEND_STREAMS).map(([value, label]) => ({ value, label })),
      );
      select.value = existing?.send_stream || "v1";
      const note = el(
        "p",
        "Version 2 needs kernel and btrfs-progs 6.0 or later on this server and on the receiver. Otherwise version 1 is sent and the job says why.",
        "btrd-muted",
      );
      note.style.gridColumn = "1/-1";
      host.append(note);
      return select;
    }
    // In the order the server makes them; the code is what a failed check returns.
    const RECEIVE_CHECKS = {
      IDENTITY_INCOMPLETE: "Source and copy are identified",
      RECEIVE_WRITABLE: "Source and copy are read-only",
      RECEIVED_UUID_MISMATCH: "The copy records this source as its origin",
      TRANSFER_INCOMPLETE: "This snapshot was sent completely",
      READBACK_REQUIRED: "The copy is new and was read back after the transfer",
      MANIFEST_MISMATCH: "File contents compared with the source",
      TARGET_IDENTITY_CHANGED: "The copy is in the reviewed receiver",
    };
    const CHECK_STATES = {
      passed: "✓ ",
      failed: "✗ Failed: ",
      "not-run": "– Not checked: ",
    };
    function jobReceive(job, definitions) {
      const definition = definitions.find((d) => d.id === job.definition_id);
      const where = (id) => {
        const target = (definition?.targets || []).find((t) => t.id === id);
        return target ? definitionTargets({ targets: [target] }) : String(id);
      };
      const streams = new Map(),
        copies = [];
      for (const child of job.children || []) {
        if (child.send_stream) streams.set(child.id, child.send_stream);
        if (child.receive_checks)
          copies.push([
            child.receive_checks.snapshot,
            child.id,
            child.receive_checks.checks,
          ]);
      }
      for (const stage of job.stages || []) {
        const evidence = stage.evidence || {};
        if (evidence.send_stream)
          streams.set(evidence.target_id, evidence.send_stream);
        if (stage.name === "receive-verified" && evidence.proof?.checks)
          copies.push([
            String(
              evidence.receive_verification?.evidence?.transaction?.source_url ||
                "",
            )
              .split("/")
              .pop(),
            evidence.target_id,
            evidence.proof.checks,
          ]);
      }
      const nodes = [...streams].map(([id, stream]) =>
        el(
          "p",
          "Send stream to " + where(id) + ": " + streamUsed(stream),
          "btrd-muted",
        ),
      );
      // Failed copies come first; a run of many snapshots shows the first 20.
      for (const [snapshot, id, checks] of copies.slice(0, 20)) {
        const count = (state) =>
          checks.filter((row) => row.state === state).length;
        const failed = count("failed");
        const node = el("details", undefined, {
          class: "btrd-job-evidence btrd-receive-checks",
        });
        node.open = failed > 0;
        const list = el("ul");
        for (const row of checks)
          list.append(
            el(
              "li",
              (CHECK_STATES[row.state] || "") +
                (RECEIVE_CHECKS[row.code] || row.code),
              row.state === "failed" ? { class: "is-failed" } : undefined,
            ),
          );
        node.append(
          el(
            "summary",
            "Destination checks · " +
              snapshot +
              " → " +
              where(id) +
              ": " +
              count("passed") +
              " of " +
              checks.length +
              " passed" +
              (failed ? ", " + failed + " failed" : ""),
          ),
          list,
        );
        nodes.push(node);
      }
      const rest = copies.length - 20;
      if (rest > 0)
        nodes.push(
          el("p", rest + (rest === 1 ? " more copy is" : " more copies are") + " not listed here.", "btrd-muted"),
        );
      return nodes;
    }
    async function definitionForm(kind, existing = null) {
      const wizard = kind === "replication";
      let receiversReady = Promise.resolve();
      const ui = openActionDialog(
        (existing ? "Edit " : "Create ") +
          (wizard ? "replication job" : "snapshot policy"),
      );
      const form = el("form", undefined, { class: "btrd-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      const stepNote = el("p", "", "btrd-notice");
      const steps = el("ol", undefined, { class: "btrd-protection-steps" });
      const verb = existing ? "save your changes" : "create the policy";
      const firstStep =
        "Step 1 of 2 · Choose settings. Next, review and " + verb + ".";
      if (wizard) {
        for (const [index, label] of [
          "Source",
          "Destinations",
          "Schedule",
          "Review",
        ].entries())
          steps.append(
            el("li", label, { class: index === 0 ? "is-current" : "" }),
          );
        ui.body.append(steps, form);
      } else {
        stepNote.textContent = firstStep;
        ui.body.append(stepNote, form);
      }
      const gridPolicy = el("div", undefined, {
        class: "btrd-protection-fields btrd-form-grid",
      });
      const stepSource = el("div", undefined, {
        class: "btrd-protection-fields btrd-form-grid btrd-wizard-step",
        "data-step": "1",
      });
      const stepTargets = el("div", undefined, {
        class: "btrd-protection-fields btrd-form-grid btrd-wizard-step",
        "data-step": "2",
      });
      const stepSchedule = el("div", undefined, {
        class: "btrd-protection-fields btrd-form-grid btrd-wizard-step",
        "data-step": "3",
      });
      let activeInput = null,
        missedAlertInput = null;
      if (wizard) {
        stepSource.append(el("h3", "Source"));
        stepTargets.append(el("h3", "Destinations"));
        stepSchedule.append(el("h3", "Schedule and retention"));
        stepTargets.hidden = true;
        stepSchedule.hidden = true;
        form.append(stepSource, stepTargets, stepSchedule);
      } else {
        form.append(gridPolicy);
        activeInput = field(
          gridPolicy,
          "Policy active",
          "enabled",
          "checkbox",
          existing ? Boolean(existing.enabled) : true,
        );
        activeInput.parentNode.classList.add("btrd-policy-active");
      }
      let grid = wizard ? stepSource : gridPolicy;
      const nameInput = field(
        grid,
        wizard ? "Job name" : "Policy name",
        "name",
        "text",
        existing?.name || (wizard ? "Replication job" : "Snapshot policy"),
      );
      const sources = [];
      for (const fs of inventory.filesystems || [])
        for (const object of fs.subvolumes || [])
          if (
            !object.ro &&
            !isNamespace(object) &&
            !String(object.name || "").startsWith(".btrfs-director/") &&
            // A folder that holds snapshots (.snapshots, also of other tools) is not something to snapshot.
            !/(^|\/)\.snapshots(\/|$)/.test(String(object.name || ""))
          )
            sources.push({
              value: object.ref.uuid,
              label: fs.mountpoint + "/" + object.name,
            });
      // The saved source stays selected even when it cannot be offered.
      const saved = existing?.source;
      let missingSource = "";
      if (saved?.uuid && !sources.some((item) => item.value === saved.uuid)) {
        const present = objectByIdentity(saved.uuid, saved.fsid);
        if (!present) missingSource = saved.uuid;
        sources.push({
          value: saved.uuid,
          label: present
            ? definitionSourceName(existing)
            : (savedPath(saved) || saved.uuid) + " — unavailable",
        });
      }
      const sourceInput = field(
        grid,
        wizard ? "Source" : "Subvolume",
        "source_uuid",
        sources,
        existing?.source?.uuid || "",
      );
      // A new definition is named after its subvolume until the name is typed by hand.
      if (!existing) {
        const taken = new Set(
          (protectionRows || []).filter((row) => row && (row.kind || "policy") === kind).map((row) => String(row.name || "")),
        );
        // "media", and "media 2" when a definition of this kind already has that name.
        // The server counts bytes: a long folder name is cut on a character, with room for the number.
        const clip = (text) => {
          const encoder = new win.TextEncoder();
          let kept = "";
          for (const letter of text) {
            if (encoder.encode(kept + letter).length > 100) {
              // Cut between words; where a long word would take most of the name with it, cut at the limit.
              const words = /[\p{L}\p{M}\p{N}]/u.test(letter)
                ? kept.replace(/[\p{L}\p{M}\p{N}]+$/u, "")
                : kept;
              const cut = words.replace(/[\s\p{Pd}\p{Ps}\p{Pi}\p{Pc}.,;:!?&+|·'"]+$/u, "");
              return cut.length * 2 < kept.length ? kept : cut;
            }
            kept += letter;
          }
          return kept;
        };
        const sourceName = () => {
          const base = clip((sourceInput.selectedOptions[0]?.textContent || "").split("/").filter(Boolean).pop() || "");
          if (!base || !taken.has(base)) return base;
          let n = 2;
          while (taken.has(base + " " + n)) n++;
          return base + " " + n;
        };
        let named = sourceName();
        if (named) nameInput.value = named;
        sourceInput.addEventListener("change", () => {
          const next = sourceName();
          if (next && (nameInput.value === named || nameInput.value.trim() === "")) nameInput.value = next;
          if (next) named = next;
        });
      }
      if (!wizard) {
        // Under the row of the name and the subvolume, each on a line of its own.
        missedAlertInput = field(
          gridPolicy,
          "Notify if a scheduled run is missed",
          "missed_alert",
          "checkbox",
          existing?.missed_alert !== false,
        );
        missedAlertInput.parentNode.classList.add("btrd-policy-active");
        const missedHint = el(
          "p",
          "Alerts when no snapshot run completes for the schedule interval plus 25% (at least 1 hour), counted anew after a restart or after enabling. Notifications must also be enabled in Settings.",
          "btrd-muted",
        );
        missedHint.style.gridColumn = "1/-1";
        missedHint.style.margin = "0";
        gridPolicy.append(missedHint);
        if (notificationsOff) gridPolicy.append(el("p", ALERTS_OFF, "btrd-notice"));
      }
      let locals = null,
        remote = null;
      // Saved receivers the lists cannot offer: id -> label. Only Remove drops one.
      const kept = new Map();
      let keptList = null;
      const keepReceiver = (target, label) => {
        kept.set(target.id, label);
        const row = el("p", label + " — unavailable, kept as saved ", {
          "data-kept-receiver": target.id,
          class: "btrd-notice",
        });
        row.append(
          button(
            "Remove",
            () => {
              kept.delete(target.id);
              row.remove();
              dropReview();
            },
            { class: "btrd-ghost", type: "button" },
          ),
        );
        keptList.append(row);
      };
      if (wizard) {
        const sourceNote = el(
          "p",
          "The source is checked again right before every run.",
          "btrd-notice",
        );
        sourceNote.style.gridColumn = "1/-1";
        grid.append(sourceNote);
        grid = stepTargets;
        locals = field(
          grid,
          "Local receiver filesystems (multiple selection)",
          "target_fsids",
          (inventory.filesystems || []).map((fs) => ({
            value: fs.fsid,
            label: isUnread(fs)
              ? fs.mountpoint + " — not checked"
              : fs.mountpoint,
          })),
        );
        locals.multiple = true;
        const selected = new Set(
          (existing && existing.targets ? existing.targets : [])
            .filter((t) => t.type === "local")
            .map((t) => (t.ref && t.ref.fsid) || t.fsid),
        );
        const unreadIds = new Set(
          (inventory.filesystems || []).filter(isUnread).map((fs) => fs.fsid),
        );
        for (const option of locals.options) {
          option.disabled = unreadIds.has(option.value);
          if (option.disabled) option.title = notChecked();
          option.selected = !option.disabled && selected.has(option.value);
        }
        keptList = el("div", undefined, { class: "btrd-kept-receivers" });
        keptList.style.gridColumn = "1/-1";
        for (const target of existing?.targets || []) {
          if (target.type !== "local") continue;
          const fsid = target.ref?.fsid || target.fsid;
          // A saved receiver on an unread disk is kept as saved, not dropped.
          if (
            (inventory.filesystems || []).some(
              (fs) => fs.fsid === fsid && !isUnread(fs),
            )
          )
            continue;
          const mount = target.ref?.mount_identity?.root_token;
          keepReceiver(
            target,
            mount ? decodePathToken(mount) : "Local receiver",
          );
        }
        remote = field(
          grid,
          "Pinned SSH receivers (multiple selection)",
          "credential_ids",
          [],
        );
        remote.multiple = true;
        const ids = new Set(
          (existing && existing.targets ? existing.targets : [])
            .filter((t) => t.type === "ssh")
            .map((t) => t.credential_id),
        );
        const waitingOption = el("option", "Loading receivers…", { value: "" });
        waitingOption.disabled = true;
        remote.append(waitingOption);
        receiversReady = safeApi("credentials", {}, []).then((credentials) => {
          waitingOption.remove();
          if (Array.isArray(credentials)) receivers = credentials;
          for (const c of Array.isArray(credentials) ? credentials : []) {
            const option = el(
              "option",
              c.name + " · " + c.host + " · " + c.fingerprint,
              { value: c.id },
            );
            remote.append(option);
            option.selected = ids.has(option.value);
          }
          const offered = new Set([...remote.options].map((o) => o.value));
          for (const target of existing?.targets || [])
            if (target.type === "ssh" && !offered.has(target.credential_id))
              keepReceiver(target, receiverName(target));
        });
        const notice = el(
          "p",
          "Each receiver has a separate result and retained incremental parent. Nested subvolumes need separate definitions; a snapshot holds only their empty placeholders. Same-filesystem copies do not protect against device failure.",
          "btrd-notice",
        );
        notice.style.gridColumn = "1/-1";
        grid.append(keptList, notice);
        grid = stepSchedule;
      }
      const editor = periodEditor(grid, existing);
      const hooks = wizard ? null : hookFields(grid, existing);
      const streamInput = wizard ? streamField(grid, existing) : null;
      const limitInput = wizard
        ? field(
            grid,
            "Bandwidth limit (native units, e.g. 5m)",
            "bandwidth",
            "text",
            existing?.bandwidth || "",
          )
        : null;
      if (wizard) {
        activeInput = field(
          grid,
          "Job active",
          "enabled",
          "checkbox",
          existing ? Boolean(existing.enabled) : true,
        );
        activeInput.parentNode.classList.add("btrd-policy-active");
        missedAlertInput = field(
          grid,
          "Notify if a scheduled run is missed",
          "missed_alert",
          "checkbox",
          existing?.missed_alert !== false,
        );
        grid.append(
          el(
            "p",
            "Alerts when no verified copy appears for the schedule interval plus 25% (at least 1 hour). Turn off for one-off or manual replications. Notifications must also be enabled in Settings.",
            "btrd-muted",
          ),
        );
        if (notificationsOff) grid.append(el("p", ALERTS_OFF, "btrd-notice"));
      }
      form.addEventListener("input", editor.sync);
      form.addEventListener("change", editor.sync);
      editor.sync();
      const errors = el("p", "", { class: "btrd-error btrd-form-error", role: "alert" });
      errors.hidden = true;
      const reviewBox = el("div", undefined, { class: "btrd-review-box" });
      reviewBox.hidden = true;
      ui.body.append(reviewBox);
      // Above the buttons, outside the scrolling body: read without scrolling.
      ui.dialog.insertBefore(errors, ui.foot);
      let payload = null,
        confirmButton = null,
        step = 1;
      // One id per new definition, so that repeating Create cannot add a second.
      const newId = existing ? "" : randomId();
      let createdRevision = 0;
      const setSteps = (active) => {
        for (const [index, li] of [...steps.children].entries())
          li.classList.toggle("is-current", index === active);
      };
      const dropReview = () => {
        if (confirmButton) {
          confirmButton.remove();
          confirmButton = null;
        }
        reviewBox.hidden = true;
        errors.hidden = true;
        form.hidden = false;
      };
      const backButton = button(
        wizard ? "Back" : "Back to settings",
        () => {
          dropReview();
          if (wizard) {
            showStep(Math.max(1, step - 1));
          } else {
            reviewButton.hidden = false;
            backButton.hidden = true;
            stepNote.textContent = firstStep;
          }
        },
        { class: "btrd-secondary" },
      );
      backButton.hidden = true;
      const nextButton = button(
        "Next",
        () => {
          // The name is on the first step: an empty one is said here, not three steps later.
          const unnamed = step === 1 && nameInput.value.trim() === "";
          errors.textContent = unnamed ? "Enter a job name." : "";
          errors.hidden = !unnamed;
          if (unnamed) return nameInput.focus();
          if (step < 3) showStep(step + 1);
        },
        { class: "btrd-primary" },
      );
      nextButton.hidden = !wizard;
      const deletionReview = (active, names, retention) => {
        if (!payload.cleanup)
          return "Off — snapshots remain until you delete them.";
        if (!active)
          return (
            "Paused — deletion" +
            (names ? " of snapshots and their copies on " + names : "") +
            " starts only after the " +
            (wizard ? "job" : "policy") +
            " is enabled."
          );
        return deletionWords({
          enabled: true,
          cleanup: true,
          kind,
          receiverNames: names,
          retention,
        });
      };
      // A schedule as the server keeps it (btrdTiming).
      const timingFrom = (from) => {
        const out = {
          frequency: from.frequency || "daily",
          timezone: from.timezone || "UTC",
        };
        for (const [key, fallback] of [
          ["interval", 15],
          ["minute", 0],
          ["hour", 0],
          ["weekday", 1],
          ["day", 1],
          ["month", 1],
        ])
          out[key] = Number(from[key] ?? fallback);
        return out;
      };
      // What a narrower retention or a new schedule makes deletable among the existing snapshots.
      const narrowing = async (retention) => {
        if (!existing || !payload.cleanup) return [];
        const before = existing.retention || {};
        const after = {};
        for (const [key, value] of Object.entries(retention))
          after[key] = Number(value) || 0;
        const narrower = Object.keys(after).some(
          (key) => after[key] < (Number(before[key]) || 0),
        );
        // The schedule decides too which periods count, so a new one is counted like new numbers.
        const timing = timingFrom(payload);
        const saved = timingFrom(existing.timing || {});
        const moved = Object.keys(timing).some(
          (key) => timing[key] !== saved[key],
        );
        if (existing.cleanup && !narrower && !moved) return [];
        const request = { id: existing.id, revision: existing.revision };
        const [now, then] = await Promise.all([
          existing.cleanup
            ? safeApi("retention_plan", request, null)
            : { delete: [] },
          safeApi(
            "retention_plan",
            { ...request, retention: after, ...(moved ? { timing } : {}) },
            null,
          ),
        ]);
        const usable = (plan) =>
          plan && !plan.blocked && Array.isArray(plan.delete);
        let count =
          "Cannot be counted now: the snapshots or a receiver could not be read. Open Retention preview before the next run.";
        if (usable(now) && usable(then)) {
          const key = (entry) =>
            (entry.target_id || "") + " " + (entry.ref && entry.ref.uuid);
          const already = new Set(now.delete.map(key));
          const added = then.delete.filter((e) => !already.has(key(e))).length;
          count = added
            ? added +
              " existing " +
              plural(added, "snapshot") +
              (added === 1 ? " that is" : " that are") +
              " kept now."
            : "No existing snapshot that is kept now.";
        }
        return [
          [
            "Retention before",
            existing.cleanup
              ? retentionWords(existing)
              : "Automatic deletion off — nothing is deleted.",
          ],
          ["Retention after", retentionWords({ retention: after })],
          ["Becomes deletable", count],
        ];
      };
      // What each receiver keeps: its own saved retention, else that of the source.
      const receiverRetention = (receivers, retention) => [
        "Retention on receivers",
        !payload.cleanup
          ? "Copies are kept until you delete them."
          : receivers
              .map(({ label, matches }) => {
                const own = (existing?.targets || []).find(matches)?.retention;
                return (
                  label +
                  ": " +
                  retentionWords({ retention: own || retention }) +
                  (own ? ", its own" : ", same as the source")
                );
              })
              .join("; "),
      ];
      // Nothing may leave or repeat the dialog while a save is on its way.
      const lock = (on) => {
        for (const node of [confirmButton, backButton, ui.close])
          if (node) node.disabled = on;
      };
      const current = async (id) => {
        const rows = await safeApi("definitions", {}, null);
        return Array.isArray(rows)
          ? rows.find((row) => row.id === id) || false
          : null;
      };
      const save = async (active) => {
        lock(true);
        let saved;
        try {
          saved = await perform("definition_save", payload);
        } catch {
          // The answer may be what was lost: remember what the server has.
          const found = existing ? null : await current(payload.id);
          if (found) createdRevision = found.revision;
          lock(false);
          return;
        }
        // The same review token and grant as the Enable and Disable actions.
        const action = active
          ? saved.enabled
            ? ""
            : "enable"
          : saved.enabled
            ? "disable"
            : "";
        let outcome = "",
          failed = false,
          code = "";
        if (action)
          try {
            const request = {
              id: saved.id,
              revision: saved.revision,
              action,
            };
            const review = await api("definition_review", request);
            queued(
              await api("definition_control", {
                ...request,
                token: review.token,
              }),
            );
          } catch (error) {
            const name = wizard ? "Job" : "Policy";
            const found = await current(saved.id);
            if (found && Boolean(found.enabled) === active)
              outcome = name + " saved and " + action + "d.";
            else {
              failed = true;
              const reason = (error && error.message) || String(error);
              if (found !== null && /^[A-Z][A-Z0-9_]*$/.test(reason))
                code = reason;
              outcome =
                found === null
                  ? name +
                    " saved. Whether it is enabled could not be read; check the list."
                  : name +
                    " saved but not " +
                    action +
                    "d: " +
                    describeCode(reason);
            }
          }
        closeLayer(ui.layer);
        definitionsCache = null;
        // Before the redraw: its inventory read can take tens of seconds.
        if (failed) keepError(outcome, code);
        const read = await load();
        if (outcome && !failed) message(outcome);
        else if (!existing && !failed) {
          const made =
            (wizard ? "Replication job" : "Policy") +
            " “" +
            payload.name +
            "” created" +
            (active ? " and enabled." : ". It is not enabled.");
          // The line may hold the reason of a failed read, or a standing warning (paintStatus): neither is replaced.
          const status = root.querySelector("[role=status]");
          if (status?.dataset.error === "true") {
            const standing = status.textContent;
            const marker = "Current list warning: ";
            const at = standing.indexOf(marker);
            const warning = at >= 0 ? standing.slice(at + marker.length) : standing;
            message(
              made +
                (read === false
                  ? " The list could not be read again: " + standing
                  : " " + marker + warning),
              true,
            );
          } else message(made);
        }
      };
      const reviewButton = button(
        wizard
          ? "Review definition"
          : existing
            ? "Review changes"
            : "Review & create policy",
        async () => {
          reviewButton.disabled = true;
          await receiversReady;
          await hooks?.ready;
          const problem =
            (nameInput.value.trim() === ""
              ? wizard ? "Enter a job name." : "Enter a policy name."
              : new win.TextEncoder().encode(nameInput.value).length > 120
                ? "The name is too long. Shorten it."
                : "") ||
            editor.problem() ||
            hooks?.problem() ||
            // As BTRD_BANDWIDTH of the server.
            (limitInput &&
            !/^([1-9][0-9]{0,9}[kmg]?)?$/.test(limitInput.value.trim())
              ? "Choose a supported bandwidth limit."
              : "") ||
            (missingSource && sourceInput.value === missingSource
              ? "The source " +
                (savedPath(saved) || missingSource) +
                " is not available. Mount its pool, or choose another source."
              : "");
          errors.textContent = problem;
          errors.hidden = !problem;
          if (problem) {
            reviewButton.disabled = false;
            // The name is at the top of a long form: its refusal takes the user there.
            if (nameInput.value.trim() === "") {
              nameInput.scrollIntoView?.({ block: "center" });
              nameInput.focus({ preventScroll: true });
            } else errors.scrollIntoView?.({ block: "nearest" });
            return;
          }
          // Everything the review shows is read here, before any wait, from the
          // same state as the payload that Save will send.
          payload = {
            kind,
            ...(existing
              ? { id: existing.id, revision: existing.revision }
              : { id: newId, revision: createdRevision }),
            name: nameInput.value,
            source_uuid: sourceInput.value,
            ...editor.values(),
            ...(hooks ? hooks.values() : {}),
          };
          const chosen = (select) => [...select.selectedOptions];
          const localChoice = wizard ? chosen(locals) : [];
          const remoteChoice = wizard ? chosen(remote) : [];
          const keptLabels = [...kept.values()];
          if (wizard) {
            payload.target_fsids = localChoice.map((o) => o.value);
            payload.credential_ids = remoteChoice.map((o) => o.value);
            payload.send_stream = streamInput.value;
            payload.bandwidth = limitInput.value.trim();
            if (kept.size) payload.keep_target_ids = [...kept.keys()];
          }
          payload.missed_alert = Boolean(missedAlertInput?.checked);
          const active = Boolean(activeInput?.checked);
          const retention = editor.retention();
          const words = editor.words();
          const chosenSource = chosen(sourceInput)[0]?.textContent || "—";
          const sourceLabel =
            saved?.uuid && sourceInput.value !== saved.uuid
              ? definitionSourceName(existing) + " → " + chosenSource
              : chosenSource;
          const unavailable = keptLabels.map((label) => label + " (unavailable)");
          const destinations = [
            ...[...localChoice, ...remoteChoice].map((o) => o.textContent),
            ...unavailable,
          ].join(", ");
          const receiverList = [
            ...localChoice.map((o) => ({
              label: o.textContent,
              matches: (t) =>
                t.type === "local" && (t.ref?.fsid || t.fsid) === o.value,
            })),
            ...remoteChoice.map((o) => ({
              label: receiverName({ credential_id: o.value }),
              matches: (t) =>
                t.type === "ssh" && t.credential_id === o.value,
            })),
            ...[...kept].map(([id, label]) => ({
              label,
              matches: (t) => t.id === id,
            })),
          ];
          const names = receiverList.map((item) => item.label).join(", ");
          const frozen = [...form.elements].filter((node) => !node.disabled);
          const freeze = (on) => {
            for (const node of frozen) node.disabled = on;
            backButton.disabled = on;
          };
          freeze(true);
          let impact;
          try {
            impact = await narrowing(retention);
          } finally {
            freeze(false);
            reviewButton.disabled = false;
          }
          if (!ui.layer.isConnected) return;
          const rows = [
            [wizard ? "Job name" : "Policy name", payload.name],
            [wizard ? "Source" : "Subvolume", sourceLabel],
            ...(wizard ? [["Destinations", destinations || "—"]] : []),
            ["Snapshot creation", words],
            ...(hooks ? [["Snapshot hooks", hooks.words()]] : []),
            ...(wizard
              ? [
                  ["Send stream", streamWords(payload.send_stream)],
                  ["Bandwidth limit", payload.bandwidth || "No limit"],
                ]
              : []),
            ["Retention", retentionWords({ retention })],
            ["Old snapshot deletion", deletionReview(active, names, retention)],
            ...(wizard && receiverList.length
              ? [receiverRetention(receiverList, retention)]
              : []),
            ...impact,
            ["Time zone", payload.timezone],
            [
              wizard ? "Job active" : "Policy active",
              active
                ? "Yes — scheduled " +
                  (wizard ? "runs" : "snapshots") +
                  " start after you confirm."
                : existing?.enabled
                  ? "No — the " +
                    (wizard ? "job" : "policy") +
                    " is disabled when you save."
                  : "No — saved disabled. Enable it later with a separate review.",
            ],
            [
              "Missed-run alert",
              !missedAlertInput?.checked
                ? "Off"
                : notificationsOff
                  ? ALERTS_OFF
                  : "On — based on the " +
                    (wizard ? "job" : "policy") +
                    " schedule (+25%, at least 1 hour)",
            ],
            ...(wizard
              ? [
                  [
                    "First copy",
                    (active
                      ? "The first run"
                      : "After you enable the job, its first run") +
                      " sends a full copy to each new receiver. Later runs send only changes.",
                  ],
                ]
              : []),
          ];
          form.hidden = true;
          reviewBox.replaceChildren();
          const dl = el("dl", undefined, { class: "btrd-properties" });
          for (const [key, value] of rows)
            dl.append(el("dt", key), el("dd", value));
          reviewBox.append(
            el(
              "h3",
              wizard
                ? "Review definition"
                : "Review before " + (existing ? "saving" : "creating"),
            ),
            dl,
          );
          reviewBox.hidden = false;
          reviewButton.hidden = true;
          nextButton.hidden = true;
          backButton.hidden = false;
          if (wizard) {
            step = 4;
            setSteps(3);
          } else
            stepNote.textContent =
              "Step 2 of 2 · Review the settings, then " + verb + ".";
          confirmButton = button(
            existing
              ? "Save changes"
              : wizard
                ? "Create job"
                : "Create policy",
            () => save(active),
            { "data-confirm": true, class: "btrd-primary" },
          );
          ui.foot.append(confirmButton);
        },
        { "data-review-submit": true, class: "btrd-primary" },
      );
      function showStep(next) {
        step = next;
        for (const [index, node] of [
          stepSource,
          stepTargets,
          stepSchedule,
        ].entries())
          node.hidden = index !== next - 1;
        dropReview();
        setSteps(Math.min(next - 1, 3));
        backButton.hidden = next === 1;
        nextButton.hidden = next >= 3;
        reviewButton.hidden = next !== 3;
      }
      reviewButton.hidden = wizard;
      ui.foot.append(backButton, nextButton, reviewButton);
    }
    // ---------- Jobs ----------
    function cleanupWarning(job) {
      return job?.state === "completed"
        ? job.cleanup_warning || job.warning || ""
        : "";
    }
    function jobStatusText(job) {
      const state = job.state;
      if (state === "running") return "Running";
      if (state === "queued") return "Waiting";
      if (state === "completed")
        return cleanupWarning(job) ? "Completed with warnings" : "✓ Completed";
      if (state === "failed") return "Failed";
      if (state === "cancelled") return "Cancelled";
      if (state === "recovery_required") {
        if (
          job.type === "replication" &&
          ["IDENTITY_CHANGED", "REMOTE_SCOPE_CHANGED", "CREDENTIAL_CHANGED"].includes(job.error)
        )
          return "Needs review: source or destination changed";
        return "Interrupted: needs inspection";
      }
      return String(state || "");
    }
    // Turned off before its queued run started: a finished outcome, not a problem.
    function turnedOff(job) {
      return job.state === "cancelled" && (job.error === "TURNED_OFF" || job.error === "SCHEDULE_WAITING");
    }
    function jobGroup(job) {
      if (["queued", "running"].includes(job.state)) return "active";
      if (job.state === "completed" || turnedOff(job)) return "completed";
      return "needs_attention";
    }
    const JOB_TYPES = [
      ["all", "All types"],
      ["snapshot", "Snapshot"],
      ["create", "Create"],
      ["clone", "Clone"],
      ["rename", "Rename"],
      ["delete", "Delete"],
      ["delete-snapshots", "Delete snapshots"],
      ["device-stats-reset", "Reset error counters"],
      ["download", "Download"],
      ["protect", "Protect"],
      ["unprotect", "Unprotect"],
      ["properties", "Properties"],
      ["defrag", "Recompress / defragment"],
      ["acl", "POSIX ACL"],
      ["quota", "Quota"],
      ["archive", "ZIP"],
      ["diff", "Snapshot Diff"],
      ["restore", "Restore"],
      ["rollback", "Rollback"],
      ["convertdirectory", "Convert directory"],
      ["movedirectory", "Move directory"],
      ["deletedirectory", "Delete directory"],
      ["resumeconversion", "Resume conversion"],
      ["cancelconversion", "Cancel conversion"],
      ["cleanupmutation", "Clean completed recovery"],
      ["scrub-start", "Scrub start"],
      ["scrub-resume", "Scrub resume"],
      ["scrub-cancel", "Scrub cancel"],
      ["balance-start", "Balance start"],
      ["balance-pause", "Balance pause"],
      ["balance-resume", "Balance resume"],
      ["balance-cancel", "Balance cancel"],
      ["device-add", "Add device"],
      ["device-remove", "Remove device"],
      ["device-replace", "Replace device"],
      ["device-resize", "Resize device"],
      ["replace-cancel", "Cancel device operation"],
      ["policy", "Policy"],
      ["replication", "Replication"],
    ];
    function jobPath(ref) {
      if (!ref) return "";
      const root = ref.mount_identity && ref.mount_identity.root_token;
      return [
        root ? decodePathToken(root) : "",
        ref.path_token ? decodePathToken(ref.path_token) : "",
      ]
        .filter(Boolean)
        .join("/");
    }
    function jobTitle(job, definitions) {
      const label =
        JOB_TYPES.find(([value]) => value === job.type)?.[1] ||
        job.type ||
        "Job";
      const objects = (job.scope && job.scope.objects) || [];
      const payload = job.payload || {};
      if (job.type === "diff") {
        const fromName = baseName(job.payload?.from_meta?.name || "") || "snapshot";
        const toName = job.payload?.is_live
          ? "Current data"
          : baseName(job.payload?.to_meta?.name || "") || "snapshot";
        return "Snapshot Diff · " + fromName + " → " + toName;
      }
      if (job.type === "delete-snapshots")
        return (
          "Delete " +
          objects.length +
          " " +
          plural(objects.length, "snapshot") +
          (objects[0]
            ? " · " +
              jobPath({ mount_identity: objects[0].mount_identity })
            : "")
        );
      const definition =
        job.definition_id &&
        definitions.find((d) => d.id === job.definition_id);
      if (definition) {
        const source = jobPath(definition.source);
        const targets = (definition.targets || [])
          .map((target) =>
            target.type === "ssh"
              ? receiverName(target)
              : target.ref
                ? jobPath(target.ref)
                : "",
          )
          .filter(Boolean);
        return (
          label +
          " · " +
          (source
            ? source + (targets.length ? " → " + targets.join(", ") : "")
            : definition.name)
        );
      }
      let first = jobPath(objects[0]);
      // A folder job names its owner in the scope and the folder in the request.
      if (payload.path_token && Object.hasOwn(DIRECTORY_ACTIONS, job.type))
        first = [first, decodePathToken(payload.path_token)]
          .filter(Boolean)
          .join("/");
      let subject = /(^|\/)btrd_[^/]+$/.test(first)
        ? snapshotLabel(first, definitions)
        : first;
      if (job.type === "restore" && payload.destination)
        subject +=
          " → " +
          [jobPath(payload.destination), payload.name]
            .filter(Boolean)
            .join("/");
      else {
        if (objects.length > 1) subject += " (+" + (objects.length - 1) + ")";
        if (payload.name) subject += " → " + payload.name;
      }
      // A device job says which disks it took; their full names are in its details.
      const plan = payload.device_plan;
      if (plan?.devid || plan?.device)
        subject +=
          " · " +
          [plan.devid && "devid " + plan.devid, plan.device?.path]
            .filter(Boolean)
            .join(" → ");
      return subject ? label + " · " + subject : label;
    }
    // Stage names the worker records, as what is happening after each one.
    const JOB_PHASES = {
      execution_intent: "preparing",
      "snapshot-intent": "creating snapshot",
      "hook-pre": "creating snapshot",
      "hook-post": "after the snapshot",
      "snapshot-created": "snapshot created",
      "receive-compare": "comparing the contents of an interrupted copy",
      "target-intent": "sending data",
      "transfer-proof": "checking the destination",
      "receive-verified": "finishing",
      "retention-delete-intent": "deleting expired snapshots",
      "retention-deleted": "finishing",
      "creation-intent": "creating",
      "creation-native-returned": "checking the result",
      "snapshot-deleted": "deleting snapshots",
      "archive-staging": "preparing ZIP",
      restore_intent: "restoring files",
      acl_intent: "applying ACL",
      "scrub-intent": "scrubbing filesystem",
      "balance-intent": "balancing filesystem",
      "device-intent": "working on the devices",
    };
    function jobPhase(job) {
      const name = (Array.isArray(job.stages) ? job.stages : []).at(-1)?.name;
      if (!name || name === "intent") return "";
      return (
        JOB_PHASES[name] ||
        (name.endsWith("-created") ? "finishing" : name.replace(/[-_]/g, " "))
      );
    }
    // Where a run that did not finish normally stopped, and what the user can do about it.
    // From the most to the least redundant, as the kernel prefers profiles for new chunks.
    const PROFILE_ORDER = ["RAID1C4", "RAID6", "RAID1C3", "RAID5", "RAID10", "RAID1", "DUP", "RAID0", "single"];
    // Chunks written while a device was missing may have one copy only; a replace does not add the second.
    function mixedProfileNote(job) {
      const fsid = job.scope?.objects?.[0]?.fsid;
      const fs = (inventory?.filesystems || []).find((item) => item.fsid === fsid);
      const rows = fs?.diagnostics?.profiles || [];
      // The plugin's Balance does not convert: give the btrfs command; "soft" leaves what already has the profile.
      const filters = {};
      const note = ["Data", "Metadata", "System", "Data+Metadata"]
        .map((kind) => {
          const found = [...new Set(rows.filter((row) => row.kind === kind).map((row) => row.profile))].sort(
            (a, b) => PROFILE_ORDER.indexOf(a) - PROFILE_ORDER.indexOf(b),
          );
          if (found.length < 2) return "";
          // "-m" covers the system chunks too; a mixed block group needs both filters.
          for (const flag of kind === "Data" ? ["-d"] : kind === "Data+Metadata" ? ["-d", "-m"] : ["-m"])
            filters[flag] ??= flag + "convert=" + found[0].toLowerCase() + ",soft";
          return " " + kind + " has several profiles (" + found.join(", ") + "): part of it has no second copy until it is converted to " + found[0] + ".";
        })
        .join("");
      if (!note) return "";
      const path = /^[\w.\/@%+=:,-]+$/.test(fs.mountpoint) ? fs.mountpoint : "'" + fs.mountpoint.replaceAll("'", "'\\''") + "'";
      return note + " BTRFS Director does not convert profiles; do it on the server with: btrfs balance start " + Object.values(filters).join(" ") + " " + path;
    }
    // What a replace or an add leaves behind. The record may be old, so no line here ever tells to erase a disk:
    // the Review of a later Add or Replace says what a disk needs, after it has looked at it.
    function newDiskNextStep(job) {
      const plan = job.payload?.device_plan || {};
      const replace = job.type === "device-replace";
      const started = (Array.isArray(job.stages) ? job.stages : []).some((stage) => stage.name === "device-intent");
      // The kernel wipes only the signature of the old disk at the end, and nothing on one that is not there: a pulled
      // disk still says that it belongs to this filesystem.
      const old = plan.current?.missing
        ? " If the missing disk turns up again, never connect it together with the new one."
        : " The old disk cannot be mounted any more, but its data is still on it: do not format it until a scrub is clean, and never connect a repaired old disk together with the new one.";
      if (replace && job.state === "completed")
        return (
          "the data was " + (plan.current?.missing ? "rebuilt" : "copied") + ", not verified: run a Scrub of this filesystem." +
          old +
          (plan.current?.missing ? mixedProfileNote(job) : "") +
          (Number(plan.device?.bytes) > Number(plan.current?.total_bytes)
            ? " The additional room of the bigger disk is not used until you run Resize on it."
            : "")
        );
      if (!started) return "";
      const member = "The new disk may be part of the filesystem. Do not erase it. Check Devices.";
      if (job.state === "cancelled") {
        // Cancelled is proven by the worker that saw the kernel stop, or by a review that read it; an old review is not.
        if (!replace || (job.resolution && job.device_outcome !== "cancelled")) return member;
        return (plan.current?.missing ? "the device stays missing." : "the old disk stays in use.") + " The new disk is no longer blank.";
      }
      if (job.state === "failed")
        return "correct the cause above. " + member + (job.error === "REPLACE_WRITE_ERRORS" ? old : "");
      return job.state === "recovery_required" ? "open this job and check the devices, then use Review recovery. " + member : "";
    }
    function jobNextStep(job, definitions) {
      if (turnedOff(job)) return "";
      if (job.type === "device-replace" || job.type === "device-add") {
        const note = newDiskNextStep(job);
        if (note) return "Next step: " + note;
      }
      let step = "";
      if (job.state === "failed")
        step = !job.definition_id
          ? "correct the cause above, refresh, then review and start the action again."
          : definitions.find((d) => d.id === job.definition_id)?.enabled === false
            ? "correct the cause above, then use Run now on its screen. Its schedule is off, so it will not run by itself."
            : "correct the cause above, then use Run now on its screen or wait for the next scheduled run.";
      else if (job.state === "recovery_required")
        step =
          "open this job, check what is on disk, then use Review recovery. Nothing is repeated or removed automatically.";
      else if (job.state === "cancelled")
        step = "start the action again if you still need it.";
      if (!step) return "";
      const reached = (Array.isArray(job.stages) ? job.stages : []).findLast(
        (stage) => stage.name !== "execution_intent" && JOB_PHASES[stage.name],
      );
      return (
        (reached ? "Stopped while: " + JOB_PHASES[reached.name] + ". " : "") +
        "Next step: " +
        step
      );
    }
    // Stages the history lists that are not a phase of the work, and their words.
    const STAGE_WORDS = {
      intent: "queued",
      execution_intent: "started",
      result: "result",
      cancel: "cancel requested",
      interrupted: "interrupted",
      reconciliation_required: "needs a check",
      "unfinished-copy-waiting": "unfinished copy to be looked at later",
      "unfinished-copy-recorded": "unfinished copy noted",
      "recovery-discovery": "looked for what was left on disk",
      "recovery-acknowledged": "recovery confirmed",
      "journal-quarantined": "damaged journal set aside",
      "retained-released": "held objects released",
      "hook-pre": "before-snapshot hook",
      "hook-post": "after-snapshot hook",
      "transfer-started": "transfer started",
      "unfinished-copy-intent": "removing an unfinished copy",
      "unfinished-copy-removed": "unfinished copy removed",
      "counters-intent": "old error counters saved",
      "conversion-intent": "converting folder",
      "conversion-copy-verified": "copy verified",
      "conversion-copy-kept": "copy kept",
      "retention-reconciled": "expired snapshots rechecked",
      "retention-unverified": "deletion not verified",
      "rollback-intent": "rollback started",
      "rollback-staged": "new version prepared",
      "rollback-swap-intent": "swapping versions",
      "rollback-completed": "rollback done",
      "rollback-recovered": "previous version put back",
      "rollback-recovery-failed": "previous version could not be put back",
      "rollback-unfinished": "rollback not finished",
      "balance-kernel-idle": "balance no longer running",
      "scrub-kernel-idle": "scrub no longer running",
      "scrub-returned": "scrub returned",
    };
    // A stage this page does not know keeps the name the worker recorded.
    function stageTitle(name) {
      const words = STAGE_WORDS[name] || JOB_PHASES[name];
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : name || "Stage";
    }
    function jobOrigin(job) {
      const kind = job.authorization?.kind;
      return kind === "grant"
        ? "scheduled"
        : kind === "review"
          ? "manual run"
          : "";
    }
    // Percentages come from worker checkpoints only; without one the bar stays
    // indeterminate, and no remaining time is invented.
    function jobProgress(job) {
      if (!["queued", "running"].includes(job.state)) return null;
      const box = el("div", undefined, { class: "btrd-job-feedback" });
      const bar = el("progress", undefined, {
        max: "100",
        "aria-label": "Operation progress",
      });
      const stages = Array.isArray(job.stages) ? job.stages : [];
      let text = "Waiting to start…";
      if (job.state === "queued" && job.waiting_for)
        text =
          "Waiting for " +
          job.waiting_for +
          ". Cancel owned job removes it from the queue.";
      if (job.state === "running" && job.live) {
        if (Number.isFinite(job.live.percent)) bar.value = job.live.percent;
        text = liveText(job.live);
      } else if (job.state === "running") {
        if (Number.isFinite(job.progress) && job.progress > 0) {
          const percent = Math.min(100, job.progress);
          bar.value = percent;
          text = percent + "%";
          if (job.type === "delete-snapshots")
            text +=
              " · " +
              (stages.filter((stage) => stage.name === "snapshot-deleted")
                .length +
                Number(job.omitted_stages?.["snapshot-deleted"] || 0)) +
              " / " +
              job.scope.objects.length +
              " snapshots deleted";
        } else
          text =
            "Working · " +
            (jobPhase(job) || "running") +
            " · percentage unavailable";
      }
      box.append(bar, el("span", text, "btrd-muted"));
      return box;
    }
    // What an unfinished rollback left where, and what lets it go on (docs/API-rollback.md).
    function rollbackUnfinished(found) {
      const list = el("ul");
      for (const row of found.unmoved || []) {
        // Only a name in the way is solved by renaming; see nested_place in btrd-file-ops.pl.
        const advice =
          row.reason === "no space"
            ? "free some space on this filesystem."
            : /^(folder that is not empty|subvolume|file|symlink|special|placeholder parent)$| on the way$/.test(
                  row.reason,
                )
              ? "rename what is in the way at " + row.to + "."
              : "it could not be moved to " +
                row.to +
                "; resolve that error.";
        list.append(
          el(
            "li",
            row.name + ": " + row.reason + ". Now at " + row.from + "; " + advice,
          ),
        );
      }
      return [
        el(
          "p",
          (found.reversed
            ? "The rollback was reversed, but these nested subvolumes are still in the version that was not applied, at "
            : "The new version is in place, but these nested subvolumes are still with the previous version, at ") +
            found.previous +
            ". Nothing was deleted.",
          "btrd-error",
        ),
        list,
        el(
          "p",
          "Then use Review recovery. The rollback is also tried with the next job and after a restart.",
          "btrd-muted",
        ),
      ];
    }
    // Review recovery of a rollback that waits: what does not move, or why this attempt failed. There is nothing to confirm.
    function rollbackWaits(summary) {
      if (summary?.job_state !== "recovery_required") return;
      const ui = openActionDialog("Rollback not finished yet");
      if (summary.unfinished)
        ui.body.append(...rollbackUnfinished(summary.unfinished));
      else
        ui.body.append(
          ...(summary.error
            ? [el("p", describeCode(summary.error), "btrd-error")]
            : []),
          el(
            "p",
            "Nothing was deleted. The rollback is tried again with the next job and after a restart; Review recovery tries it now.",
            "btrd-muted",
          ),
        );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
    }
    // The new version of a reversed rollback, when it was at the path for a moment.
    function rollbackPreserved(job) {
      const stage = (job.stages || []).findLast?.(
        (entry) => entry.name === "rollback-preserved",
      );
      if (!stage) return [];
      return [
        el(
          "p",
          "The new version was at the path for a moment. It is kept read-only as " +
            stage.evidence?.path +
            ", with anything written to it then. Delete it from the snapshots when you do not need it.",
          "btrd-muted",
        ),
      ];
    }
    const nestedPlaces = (rows) => {
      const list = el("ul");
      for (const row of rows || [])
        list.append(
          el("li", row.name + ": " + (row.path || "no longer exists") + "."),
        );
      return list;
    };
    // A rollback that cannot go on: where everything is, and what Acknowledge does with it.
    function rollbackWhere(found) {
      const staged = (path) => /\/snapshots\/staging\/[^/]+$/.test(path || "");
      const held = [found.previous, found.new].find(staged);
      // An interrupted Confirm has moved it already.
      const moved = [found.previous, found.new].includes(found.destination);
      return [
        el(
          "p",
          "Previous version: " +
            (found.previous || "no longer exists") +
            ". New version: " +
            (found.new || "no longer exists") +
            ".",
        ),
        ...(found.nested?.length
          ? [el("p", "Nested subvolumes:"), nestedPlaces(found.nested)]
          : []),
        el(
          "p",
          (held
            ? "Confirm moves the version in " +
              held +
              " to " +
              found.destination +
              ", where it is listed with the replaced versions. "
            : moved
              ? "The version from the staging folder is already at " +
                found.destination +
                ". Confirm makes it read-only and closes this rollback. "
              : "Confirm closes this rollback; no version is left in the staging folder. ") +
            "Nothing is deleted.",
        ),
      ];
    }
    // What the end of such a rollback, or a finished one, has to tell.
    function rollbackEnded(job) {
      const find = (name) =>
        (job.stages || []).findLast?.((entry) => entry.name === name)?.evidence;
      const ended = find("rollback-abandoned");
      const lines = [];
      if (ended?.kept)
        lines.push(
          "The version that was in the staging folder is kept read-only as " +
            ended.kept +
            ".",
        );
      if (ended?.left)
        lines.push(
          "A version could not be moved and stays at " +
            ended.left +
            " (" +
            ended.reason +
            ").",
        );
      if (ended?.turned_off?.length)
        lines.push(
          "Turned off, because their subvolume is not at its path: " +
            ended.turned_off.join(", ") +
            ".",
        );
      for (const row of find("rollback-nested-changed")?.nested || [])
        lines.push(
          "Nested subvolume " +
            row.name +
            (row.path ? " is now at " + row.path : " no longer exists") +
            ".",
        );
      return [
        ...lines.map((line) => el("p", line, "btrd-muted")),
        ...(ended?.nested?.length ? [nestedPlaces(ended.nested)] : []),
      ];
    }
    function jobHistory(job, body) {
      body.append(el("h4", "Stage history"));
      const stages = Array.isArray(job.stages) ? job.stages : [];
      if (stages.length > 50)
        body.append(
          el(
            "p",
            stages.length -
              50 +
              " earlier stage events omitted here; Inspect shows the full record.",
            "btrd-muted",
          ),
        );
      const dropped = Object.values(job.omitted_stages || {}).reduce(
        (sum, count) => sum + Number(count || 0),
        0,
      );
      if (dropped)
        body.append(
          el(
            "p",
            dropped +
              " older repeated stage events are not kept in the job record.",
            "btrd-muted",
          ),
        );
      const list = el("ol", undefined, { class: "btrd-job-stages" });
      list.setAttribute("aria-label", "Recorded job stages");
      const block = (label, value) => {
        const node = el("details", undefined, { class: "btrd-job-evidence" });
        node.append(
          el("summary", label),
          el("pre", JSON.stringify(value, null, 2).slice(0, 20000)),
        );
        return node;
      };
      for (const stage of stages.slice(-50)) {
        const li = el("li");
        li.append(
          el("span", stageTitle(stage.name)),
          el("span", stage.time ? dateTime(stage.time) : ""),
          el("span", stage.verified === true ? "✓" : "", {
            class: "btrd-success",
          }),
        );
        const evidence = stage.evidence ?? stage.details;
        if (evidence && Object.keys(evidence).length)
          li.append(block("Technical diagnostics", evidence));
        list.append(li);
      }
      body.append(list);
      if (job.children?.length)
        body.append(block("Child results", job.children));
      if (job.retained?.length)
        body.append(block("Retained objects", job.retained));
    }
    function showRecoveryFiles() {
      showRecovery = true;
      view = "Subvolumes";
      query = "";
      filter = "all";
      page = 1;
      render();
    }
    function removeZips() {
      const ui = openActionDialog("Remove generated ZIPs");
      ui.body.append(
        el(
          "p",
          "Remove this session’s generated downloads. Active and unresolved recovery evidence is retained.",
        ),
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        button(
          "Confirm ZIP cleanup",
          once(async () => {
            try {
              await perform("artifact_cleanup", {});
              closeLayer(ui.layer);
              await load();
            } catch {}
          }),
          { "data-confirm": true, class: "btrd-danger" },
        ),
      );
    }
    function cancelJob(job, definitions) {
      // BTRD_DEVICE_JOBS and rollback: the server refuses to cancel these once running.
      const deviceJob = ["device-add", "device-remove", "device-replace", "device-resize"].includes(job.type);
      const nonCancellableRunning = deviceJob || job.type === "rollback";
      const refused = job.state === "running" && deviceJob;
      const ui = openActionDialog("Cancel job");
      const named = [
        jobTitle(job, definitions),
        definitions.find((d) => d.id === job.definition_id)?.name,
        jobOrigin(job),
      ].filter(Boolean);
      ui.body.append(
        el("p", (refused ? "Job: " : "Cancel this job: ") + named.join(" · ") + "."),
        el(
          "p",
          refused
            ? job.type === "device-add"
              ? "Adding a device cannot be cancelled."
              : "This device operation is cancelled in Devices & Health, not here."
            : job.state === "queued"
              ? nonCancellableRunning
                ? "It is waiting and is removed from the queue. If it has already started by then, it cannot be cancelled here."
                : "It is waiting and is removed from the queue. If it has started by then, it is asked to stop; what it has already done is not undone."
              : "It is running and is asked to stop. What it has already done is not undone.",
        ),
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
      if (refused) return;
      ui.foot.append(
        button(
          "Confirm cancel",
          once(async () => {
            try {
              await perform("cancel", { job_id: job.id });
              closeLayer(ui.layer);
              await load();
            } catch {}
          }),
          { "data-confirm": true, class: "btrd-danger" },
        ),
      );
    }
    // What goes is chosen by the server (btrdHistoryDeleteFinished) when it is asked; "total" is what the page counts now.
    function deleteFinishedJobs(request, filters, total) {
      const ui = openActionDialog("Delete finished jobs");
      ui.body.append(
        el(
          "p",
          request.everything
            ? "Delete the records of all finished jobs. The filters are ignored."
            : "Delete the records of finished jobs matched by these filters: " +
                filters +
                ".",
        ),
        ...(total &&
        (!request.everything ||
          (request.group === "all" && request.type === "all"))
          ? [
              el(
                "p",
                total +
                  " finished job " +
                  plural(total, "record matches", "records match") +
                  " now.",
              ),
            ]
          : []),
        el(
          "p",
          "Only job records are removed, never data. Queued or running work, recovery data, retained originals, damaged journals and records that control a scrub or balance are kept." +
            (request.everything
              ? ""
              : " The newest result of each policy or replication and a device replace that may go on are kept too."),
          "btrd-muted",
        ),
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        button(
          "Confirm delete",
          once(async () => {
            try {
              const answer = await perform("jobs_delete_finished", request);
              closeLayer(ui.layer);
              jobsNotice = (answer && answer.message) || "";
              jobsPage = 1;
              jobsData = null;
              await render();
            } catch {}
          }),
          { "data-confirm": true, class: "btrd-danger" },
        ),
      );
    }
    function deleteJob(job, definitions) {
      const ui = openActionDialog("Delete job record");
      const named = [
        jobTitle(job, definitions),
        definitions.find((d) => d.id === job.definition_id)?.name,
        jobOrigin(job),
      ].filter(Boolean);
      ui.body.append(
        el("p", "Delete this job record: " + named.join(" · ") + "."),
        el(
          "p",
          "Only the job record is removed, never data.",
          "btrd-muted",
        ),
      );
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
        button(
          "Confirm delete",
          once(async () => {
            try {
              const answer = await perform("jobs_delete_one", { job_id: job.id });
              closeLayer(ui.layer);
              jobsNotice = (answer && answer.message) || "";
              const onPage = jobsData?.result?.jobs?.length || 0;
              if (jobsPage > 1 && onPage <= 1) jobsPage -= 1;
              jobsData = null;
              await render();
            } catch {}
          }),
          { "data-confirm": true, class: "btrd-danger" },
        ),
      );
    }
    async function renderJobs(surface) {
      const actions = el("div", undefined, { class: "btrd-buttons" });
      actions.append(
        button("Show recovery files", showRecoveryFiles, {
          class: "btrd-secondary",
        }),
        button("Remove my generated ZIPs", removeZips, {
          class: "btrd-secondary",
        }),
      );
      pageHeading(
        surface,
        "Jobs",
        "Background operations, verified results and recovery.",
        actions,
      );
      const host = el("div", undefined, { class: "btrd-page" });
      surface.append(host);
      const query = {
        offset: (jobsPage - 1) * jobsLimit,
        limit: jobsLimit,
      };
      // Filtering happens on the server, so it covers every page.
      if (jobsFilter !== "all") query.group = jobsFilter;
      if (jobsType !== "all") query.type = jobsType;
      if (jobsSort !== "newest") query.sort = jobsSort;
      const key = JSON.stringify(query);
      let painted = null;
      const later = () => win.setTimeout(paint, 0);
      const paint = () => {
        if (stopped || folded || (painted !== null && !host.isConnected)) return;
        // Replacing a focused select would close its open list.
        const focused = doc.activeElement;
        if (focused?.tagName === "SELECT" && host.contains(focused)) {
          focused.addEventListener("blur", later, { once: true });
          return;
        }
        const data = jobsData && jobsData.key === key ? jobsData : null;
        const signature = JSON.stringify([
          data,
          jobsError,
          jobsNotice,
          services,
          startingServices,
          startFailure,
        ]);
        if (signature === painted) return;
        painted = signature;
        keepFocus(() => {
          host.replaceChildren();
          paintJobs(host, data);
        });
      };
      // Read, draw what changed, wait, read again; never two reads at once.
      const read = async () => {
        const ticket = ++jobsAsked;
        const result = await fetchJobs(query).catch(() => null);
        const definitions = await loadDefinitions().catch(() => []);
        if (stopped || !host.isConnected) return;
        if (result === null)
          jobsError =
            jobsData?.key === key
              ? "Jobs could not be read. Showing the last received state."
              : "Jobs could not be read. Refresh to try again.";
        else {
          jobsError = "";
          jobsData = { key, result, definitions };
          setServices(result.services);
          renderOperation(result.operation);
          if (typeof result.running === "number")
            setJobsRunning(result.running, ticket);
        }
        paint();
        win.clearTimeout(jobsTimer);
        jobsTimer = win.setTimeout(
          read,
          result && !result.running ? jobsPoll * 4 : jobsPoll,
        );
      };
      jobsError = "";
      jobsPaint = () => {
        if (host.isConnected) paint();
      };
      paint();
      await read();
    }
    function paintJobs(surface, data) {
      const result = data ? data.result : null;
      const definitions = data ? data.definitions : [];
      const activeRows =
        result && Array.isArray(result.active) ? result.active : [];
      const historyRows =
        result && Array.isArray(result.jobs) ? result.jobs : [];
      const total =
        result && typeof result.total === "number" ? result.total : 0;
      // Counted by the server over every job, so a filter cannot hide running work.
      const running =
        result && typeof result.running === "number"
          ? result.running
          : activeRows.length;
      const rows = Array.isArray(result)
        ? result
        : [...activeRows, ...historyRows];
      const pages = Math.max(1, Math.ceil(total / jobsLimit));
      if (jobsError)
        surface.append(
          el("p", jobsError, { class: "btrd-error", role: "alert" }),
        );
      if (data && serviceState()) {
        const box = el("div", undefined, {
          class: "btrd-notice btrd-service-notice",
          "data-services": serviceState(),
        });
        if (servicesPaused()) box.dataset.severity = "warning";
        box.append(serviceLines());
        if (serviceState() === "failed") box.append(startNowButton());
        surface.append(box);
      }
      if (data && (running || !servicesPaused()))
        surface.append(
          el(
            "p",
            running
              ? running +
                  " " +
                  plural(running, "job", "jobs") +
                  " queued or running."
              : "No jobs queued or running.",
            { class: "btrd-notice", role: "status" },
          ),
        );
      const toolbar = el("div", undefined, {
        class: "btrd-buttons btrd-jobs-toolbar",
      });
      const choice = (label, values, current, change) => {
        const wrap = el("label");
        const select = el("select", undefined, { "aria-label": label });
        for (const [value, caption] of values)
          select.append(el("option", caption, { value }));
        select.value = current;
        select.addEventListener("change", () => {
          change(select.value);
          render();
        });
        wrap.append(el("span", label + " "), select);
        toolbar.append(wrap);
      };
      choice(
        "Job status",
        [
          ["all", "All"],
          ["active", "Active"],
          ["needs_attention", "Needs attention"],
          ["completed", "Completed"],
        ],
        ["all", "active", "needs_attention", "completed"].includes(jobsFilter)
          ? jobsFilter
          : "all",
        (value) => {
          jobsFilter = value;
          jobsPage = 1;
        },
      );
      choice(
        "Job type",
        JOB_TYPES,
        JOB_TYPES.some(([value]) => value === jobsType) ? jobsType : "all",
        (value) => {
          jobsType = value;
          jobsPage = 1;
        },
      );
      choice(
        "Sort jobs",
        [
          ["newest", "Newest first"],
          ["oldest", "Oldest first"],
          ["attention", "Attention first"],
        ],
        jobsSort,
        (value) => {
          jobsSort = value;
          jobsPage = 1;
        },
      );
      choice(
        "Jobs per page",
        [
          [10, "10"],
          [25, "25"],
          [50, "50"],
          [100, "100"],
        ],
        String(jobsLimit),
        (value) => {
          jobsLimit = Number(value) || 10;
          keep("btrd.jobsPageSize", String(jobsLimit));
          jobsPage = 1;
        },
      );
      const everything = el("label", undefined, {
        class: "btrd-jobs-archive-toggle",
      });
      const everythingBox = el("input", undefined, {
        type: "checkbox",
        "aria-label": "Everything, ignore the filters",
      });
      everythingBox.checked = jobsEverything;
      everythingBox.addEventListener("change", () => {
        jobsEverything = everythingBox.checked;
      });
      everything.append(
        everythingBox,
        el("span", "Everything, ignore the filters"),
      );
      const drop = button(
        "Delete finished jobs",
        () =>
          deleteFinishedJobs(
            { group: jobsFilter, type: jobsType, everything: jobsEverything },
            ["Job status", "Job type"]
              .map(
                (label) =>
                  label +
                  " “" +
                  toolbar.querySelector('[aria-label="' + label + '"]')
                    .selectedOptions[0].textContent +
                  "”",
              )
              .join(", "),
            total,
          ),
        // data-operations: a dialog finds this button again after a redraw.
        { class: "btrd-danger", "data-delete-finished": "", "data-operations": "delete-finished" },
      );
      drop.disabled = !data || Boolean(jobsError);
      toolbar.append(everything, drop);
      surface.append(toolbar);
      if (!data) {
        if (!jobsError) surface.append(loading("Loading jobs…"));
        return;
      }
      if (jobsNotice)
        surface.append(
          el("p", jobsNotice, {
            class: "btrd-notice",
            role: "status",
            ...(jobsNotice.startsWith("Deleted 0 ")
              ? { "data-severity": "warning" }
              : {}),
          }),
        );
      const days = result?.policy?.days;
      if (days !== undefined)
        surface.append(
          el(
            "p",
            (days
              ? "Finished jobs are deleted after " +
                days +
                (days === 1 ? " day." : " days.")
              : "Finished jobs are kept until you delete them.") +
              " Change it in Settings.",
            "btrd-muted",
          ),
        );
      const paging = el("div", undefined, { class: "btrd-buttons" });
      const previous = button("Previous jobs", () => {
        jobsPage = Math.max(1, jobsPage - 1);
        render();
      });
      const next = button("Next jobs", () => {
        if (jobsPage * jobsLimit < total) {
          jobsPage++;
          render();
        }
      });
      previous.disabled = jobsPage <= 1;
      next.disabled = !(jobsPage * jobsLimit < total);
      paging.append(
        previous,
        el("span", "Page " + jobsPage + " / " + pages + " · " + total + " total"),
        next,
      );
      surface.append(paging);
      const groupOrder =
        jobsSort === "attention"
          ? { needs_attention: 0, active: 1, completed: 2 }
          : { active: 0, completed: 1, needs_attention: 2 };
      const sorted = rows.slice().sort((a, b) => {
        const d =
          (groupOrder[jobGroup(a)] ?? 3) - (groupOrder[jobGroup(b)] ?? 3);
        if (d) return d;
        if (jobsSort === "oldest") return (a.created || 0) - (b.created || 0);
        return (
          (b.updated || 0) - (a.updated || 0) ||
          String(a.id || "").localeCompare(String(b.id || ""))
        );
      });
      if (!sorted.length)
        surface.append(el("p", "No background jobs.", "btrd-notice"));
      let previousGroup = "";
      for (const job of sorted) {
        const group = jobGroup(job);
        if (group !== previousGroup) {
          surface.append(
            el(
              "h3",
              {
                active: "Active",
                needs_attention: "Needs Attention",
                completed: "Completed",
              }[group],
            ),
          );
          previousGroup = group;
        }
        surface.append(jobCard(job, definitions));
      }
    }
    // As in ZFS Director the closed card is one glance: what, state, when, progress or
    // the failure. Identifiers, times, stages and controls open under it.
    // What a finished recompression measured afterwards, and what it left alone.
    function defragOutcome(job) {
      const scrub = ["scrub-start", "scrub-resume"].includes(job.type);
      if (job.type !== "defrag" && !scrub) return [];
      const result = (job.stages || []).findLast?.(
        (stage) => stage.name === "result",
      )?.evidence;
      if (scrub) return job.warning && result?.errors ? [result.errors] : [];
      const lines = [];
      const measured = result?.measured;
      const total = BigInt(measured?.data_bytes || 0);
      if (total)
        lines.push(
          "Checked after the run: " +
            (measured.truncated ? "only a part of the files, " : "") +
            measured.files +
            " " +
            plural(measured.files, "file") +
            (measured.truncated ? " checked" : "") +
            (result.compression
              ? "; " +
                (BigInt(measured.compressed_bytes) * 100n) / total +
                "% of their data is stored compressed"
              : "") +
            ".",
        );
      if (measured?.unreadable_entries)
        lines.push(
          "Not measured: " +
            measured.unreadable_entries +
            " " +
            plural(measured.unreadable_entries, "entry", "entries") +
            " could not be read.",
        );
      const skipped = [
        ["compressed", "already compressed"],
        ["nocow", "NOCOW"],
        ["swap", "swap files"],
        ["vanished", "gone during the run"],
        ["changed", "replaced during the run"],
      ]
        .filter(([key]) => result?.skipped?.[key])
        .map(([key, text]) => result.skipped[key] + " " + text);
      if (skipped.length) lines.push("Skipped: " + skipped.join(", ") + ".");
      return lines;
    }
    // ---------- Copy of job details, ported from ZFS Director ----------
    // ZFS Director masks by key name; the text of a value goes through the rules of btrdHookMask and btrdRedact.
    function redactedText(text) {
      if (/-----BEGIN .*PRIVATE KEY-----/.test(text)) return "[redacted]";
      return [
        [/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)(?!\d{1,5}\/)\S+@/gi, "$1[REDACTED]@"],
        [/(?<![\w./-])([\w.-]+:)[^\s/:=]+@(?=[\w[])/g, "$1[REDACTED]@"],
        [/((?<![\w-])(?:-u|--user)[ =]?)("[^"\n:]*:[^"\n]*"|'[^'\n:]*:[^'\n]*'|[^\s:"'=]+:\S+)/g, "$1[REDACTED]"],
        [/(authorization["']?\s*[:=]\s*(?:(?:bearer|basic|token|digest)\s+)?)(?!bearer\b|basic\b)[^\s"']+/gi, "$1[REDACTED]"],
        [/(\bbearer\s+)[a-z0-9._~+/=-]{16,}/gi, "$1[REDACTED]"],
        [/([a-z0-9_]*(?:pass|pwd|secret|token|key)[a-z0-9_]*["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s;]+)/gi, "$1[REDACTED]"],
        [/(--?[a-z-]*(?:pass|pwd|secret|token)[a-z-]*[ =])(?!\[)\S+/gi, "$1[REDACTED]"],
        [/(?<![\w-])(-p)[^\s-]\S*/g, "$1[REDACTED]"],
        [/((?:sshpass|(?<![\w-])login(?![\w-]))[^\n]*?(?<![\w-])-p +)("[^"\n]*"|'[^'\n]*'|\S+)/gi, "$1[REDACTED]"],
        [/((?<![\w-])(?:set-)?cookie\s*:\s*)[^\n"']+/gi, "$1[REDACTED]"],
        [/\b(password|token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]"],
      ].reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
    }
    function redactedActivity(value) {
      if (Array.isArray(value)) return value.map(redactedActivity);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            /password|passphrase|secret|token|credential|authorization|cookie|keymaterial|(?:api|private|encryption|access|signing|client)key|^key$/i.test(key.replace(/[^a-z0-9]/gi, ""))
              ? "[redacted]"
              : redactedActivity(item),
          ]),
        );
      return typeof value === "string" ? redactedText(value) : value;
    }
    const COPY_NOTE =
      "Only common secrets are masked: look through hosts, paths and script output before sharing.";
    async function copyActivity(host, value) {
      const text = JSON.stringify(redactedActivity(value), null, 2);
      let notice = host.querySelector("[data-copy-status]");
      if (!notice) {
        notice = el("p", "", { "data-copy-status": "", role: "status", class: "btrd-muted" });
        host.append(notice);
      }
      host.querySelector("[data-copy-fallback]")?.remove();
      try {
        if (win.isSecureContext && typeof win.navigator.clipboard?.writeText === "function")
          await win.navigator.clipboard.writeText(text);
        else {
          if (typeof doc.execCommand !== "function") throw new Error("Clipboard API unavailable");
          const previous = doc.activeElement,
            temporary = doc.createElement("textarea");
          temporary.value = text;
          temporary.readOnly = true;
          temporary.tabIndex = -1;
          temporary.setAttribute("aria-hidden", "true");
          temporary.style.cssText = "position:fixed;opacity:0;pointer-events:none";
          doc.body.append(temporary);
          try {
            temporary.focus({ preventScroll: true });
            temporary.select();
            if (doc.execCommand("copy") !== true) throw new Error("Clipboard copy was refused");
          } finally {
            temporary.remove();
            if (previous?.isConnected) previous.focus({ preventScroll: true });
          }
        }
        notice.textContent = "Copied. " + COPY_NOTE;
      } catch {
        notice.textContent =
          "Copy unavailable. Select and copy the text below manually. " + COPY_NOTE;
        const fallback = el("textarea", undefined, {
          "data-copy-fallback": "",
          "aria-label": "Redacted event data to copy manually",
          rows: "8",
          style: "width:100%",
        });
        fallback.readOnly = true;
        fallback.value = text;
        host.append(fallback);
        fallback.focus();
        fallback.select();
      }
    }
    function jobCard(job, definitions) {
      const card = el("article", undefined, { class: "btrd-job" });
      card.dataset.jobId = job.id;
      const details = el("details", undefined, { class: "btrd-job-details" });
      details.open = jobsExpanded.has(job.id);
      details.addEventListener("toggle", () => {
        if (details.open) jobsExpanded.add(job.id);
        else jobsExpanded.delete(job.id);
      });
      const summary = el("summary", undefined, {
        class: "btrd-job-summary",
        "aria-label": "Inspect job " + job.id + " / recovery information",
      });
      const titleWrap = el("div");
      titleWrap.append(el("strong", jobTitle(job, definitions)));
      const origin = [
        definitions.find((d) => d.id === job.definition_id)?.name,
        jobOrigin(job),
      ]
        .filter(Boolean)
        .join(" · ");
      if (origin)
        titleWrap.append(el("small", origin, "btrd-job-subtitle"));
      const phase = job.state === "running" ? jobPhase(job) : "";
      const status = el(
        "span",
        jobStatusText(job) + (phase ? ": " + phase : ""),
        {
          class: "btrd-job-status",
          role: "status",
          "aria-label": "Job " + job.id + " status",
        },
      );
      if (job.state === "completed" && !cleanupWarning(job))
        status.classList.add("btrd-success");
      if (
        ["failed", "recovery_required"].includes(job.state) ||
        cleanupWarning(job)
      )
        status.dataset.severity = "warning";
      const damagedJournal =
        job.problem === "invalid_journal" &&
        !["queued", "running"].includes(job.state);
      const canDeleteRecord =
        !["queued", "running", "recovery_required"].includes(job.state) &&
        !damagedJournal &&
        !job.holds;
      const meta = el("span", undefined, { class: "btrd-job-meta" });
      meta.append(
        el("span", job.created ? dateTime(job.created) : "", "btrd-muted"),
      );
      if (canDeleteRecord)
        meta.append(
          button(
            svgIcon("delete"),
            (event) => {
              event.preventDefault();
              event.stopPropagation();
              deleteJob(job, definitions);
            },
            {
              class: "btrd-danger btrd-job-delete-icon",
              "aria-label": "Delete job record " + job.id,
              title: "Delete record",
              "data-delete-job": job.id,
              "data-operations": "delete-" + job.id,
            },
          ),
        );
      summary.append(titleWrap, status, meta);
      const feedback = el("span", undefined, { class: "btrd-job-feedback" });
      const progress = jobProgress(job);
      if (progress) feedback.append(progress);
      const alert = (text) =>
        feedback.append(el("p", text, { class: "btrd-error", role: "alert" }));
      if (turnedOff(job))
        feedback.append(el("p", describeCode(job.error), "btrd-muted"));
      else if (job.error) alert(job.error_message || describeCode(job.error));
      const warning = cleanupWarning(job);
      if (warning === "RETENTION_REQUIRED")
        alert("Old snapshot deletion was skipped: every Retain for is 0.");
      else if (warning && /^(defrag|scrub-)/.test(job.type))
        alert(describeCode(warning));
      else if (warning && warning !== "RETENTION_UNVERIFIED")
        alert(
          "Old snapshot deletion was blocked: " +
            describeCode(warning).replace(/\.?$/, ".") +
            " Nothing was deleted.",
        );
      for (const line of defragOutcome(job))
        feedback.append(el("p", line, "btrd-muted"));
      if (
        job.started_at &&
        (/^(restore|convertdirectory|resumeconversion|deletedirectory)$/.test(job.type) ||
          (job.type === "acl" && job.payload?.acl?.recursive === true))
      )
        feedback.append(el("p", "A snapshot taken while this job ran may show it half done.", "btrd-muted"));
      if (job.problem === "invalid_journal")
        alert(
          "Saved job journal requires inspection. Its retained data is kept." +
            (damagedJournal
              ? " Use Review damaged journal; until then, deletion is blocked for objects it may name."
              : ""),
        );
      const unverified = (job.stages || []).filter(
        (stage) => stage.name === "retention-unverified",
      );
      if (
        unverified.some((stage) => stage.evidence?.code !== "JOURNAL_DAMAGED")
      )
        alert(
          "Some old snapshot deletions of this run could not be checked. Those snapshots were not marked as deleted.",
        );
      if (
        unverified.some((stage) => stage.evidence?.code === "JOURNAL_DAMAGED")
      )
        alert(
          "The record of old snapshot deletion for this run is damaged. What it deleted cannot be checked; nothing was marked as deleted.",
        );
      // An interrupted definition run keeps what it made until both reviews are done.
      const interrupted = job.state === "recovery_required";
      if (
        job.definition_id &&
        (interrupted ||
          (job.holds &&
            (job.stages || []).some(
              (stage) => stage.name === "recovery-acknowledged",
            )))
      )
        feedback.append(
          el(
            "p",
            "Snapshots and copies made by this run stay held: automatic deletion skips them until you use " +
              (interrupted
                ? "Review recovery and then Release retained."
                : "Release retained."),
            "btrd-muted",
          ),
        );
      const skipped = job.skipped?.count;
      if (skipped)
        feedback.append(
          el(
            "p",
            skipped +
              " scheduled " +
              plural(skipped, "run was", "runs were") +
              " skipped while this one waited, last at " +
              dateTime(job.skipped.last) +
              ". Nothing ran for them.",
            "btrd-muted",
          ),
        );
      const nextStep = damagedJournal ? "" : jobNextStep(job, definitions);
      if (nextStep)
        feedback.append(el("p", nextStep, "btrd-muted btrd-job-next"));
      if (feedback.childElementCount) summary.append(feedback);
      const body = el("div", undefined, { class: "btrd-job-body" });
      const stages = Array.isArray(job.stages) ? job.stages : [];
      const started =
        job.started_at ??
        stages.find((stage) => stage.name === "execution_intent")?.time;
      const active = ["queued", "running"].includes(job.state);
      const finished = active ? null : job.finished_at;
      const ended = job.state === "running" ? serverNow() : finished;
      const times = [];
      if (job.created) times.push("Queued: " + dateTime(job.created));
      if (started) times.push("Started: " + dateTime(started));
      // As in ZFS Director, an end that was not recorded stays unknown.
      if (!active && (started || finished))
        times.push("Finished: " + (finished ? dateTime(finished) : "Unknown"));
      if (started && ended >= started)
        times.push("Elapsed: " + durationWords(ended - started, true));
      if (job.updated) times.push("Last update: " + dateTime(job.updated));
      if (times.length)
        body.append(el("p", times.join(" · "), "btrd-muted btrd-job-times"));
      body.append(el("p", "Job ID: " + job.id, "btrd-muted btrd-mono"));
      const devices = job.payload?.device_plan;
      if (devices?.current || devices?.device)
        body.append(
          el(
            "p",
            "Devices: " +
              [
                devices.current && memberName({ ...devices.current, devid: devices.devid }),
                devices.device && deviceName(devices.device),
              ]
                .filter(Boolean)
                .join(" → "),
            "btrd-muted",
          ),
        );
      body.append(...jobConsistency(job), ...jobReceive(job, definitions));
      if (job.error && !turnedOff(job))
        body.append(el("p", "Error code: " + job.error, "btrd-muted btrd-mono"));
      jobHistory(job, body);
      const original = (job.retained || []).find?.(
        (kept) => kept?.reason === "conversion-original" && kept.path_token,
      );
      if (original)
        body.append(
          el(
            "p",
            "The original is kept beside the subvolume as " +
              baseName(decodePathToken(original.path_token)) +
              ". Delete it when you have inspected the result.",
            "btrd-muted",
          ),
        );
      const unproven = stages.findLast?.(
        (stage) => stage.evidence?.native?.original_changed,
      );
      if (unproven)
        body.append(
          el(
            "p",
            "The archived original " +
              baseName(unproven.evidence.native.archived_path || "") +
              " has changes that the new folder does not have. Do not delete it before you have compared the two.",
            "btrd-error",
          ),
        );
      for (const setAside of stages.filter(
        (stage) => stage.name === "conversion-copy-kept",
      ))
        body.append(
          el(
            "p",
            "A copy that had been in place for a moment was changed there, so it was not removed. It is kept as " +
              setAside.evidence?.path +
              "; compare it with the folder before you delete it.",
            "btrd-error",
          ),
        );
      const unfinished =
        job.state === "recovery_required" &&
        job.error !== "ROLLBACK_STATE_UNKNOWN" &&
        stages.findLast?.((stage) => stage.name === "rollback-unfinished");
      if (unfinished)
        body.append(...rollbackUnfinished(unfinished.evidence || {}));
      body.append(...rollbackPreserved(job), ...rollbackEnded(job));
      const partial = stages.findLast?.(
        (stage) => stage.evidence?.native?.partial_copy === "kept",
      );
      if (partial)
        body.append(
          el(
            "p",
            "A partial copy is kept in " +
              partial.evidence.native.retained_folder +
              ".",
            "btrd-muted",
          ),
        );
        const buttons = el("div", undefined, { class: "btrd-buttons" });
        buttons.append(
          button("Copy", () => copyActivity(body, job), { class: "btrd-secondary", "aria-label": "Copy job " + job.id, title: COPY_NOTE }),
        );
        // A running rollback cannot be cancelled.
        if (
          ["queued", "running"].includes(job.state) &&
          !(job.type === "rollback" && job.state === "running")
        ) {
          const cancel = button(
            "Cancel owned job",
            () => cancelJob(job, definitions),
            { "data-operations": "cancel-" + job.id },
          );
          buttons.append(cancel);
        }
        if (
          ["convertdirectory", "resumeconversion"].includes(job.type) &&
          job.state === "recovery_required"
        ) {
          const owner = (job.scope?.objects || [])[0];
          const folder = [
            jobPath(owner),
            job.payload?.path_token
              ? decodePathToken(job.payload.path_token)
              : "",
          ]
            .filter(Boolean)
            .join("/");
          for (const action of ["resumeconversion", "cancelconversion"])
            buttons.append(
              button(
                DIRECTORY_ACTIONS[action][0],
                () =>
                  openDirectoryDialog(action, {
                    name: "",
                    path: folder,
                    jobId:
                      job.type === "resumeconversion"
                        ? job.payload?.job_id
                        : job.id,
                  }),
                {
                  "data-job-action": action,
                  disabled: gated(action),
                  title: gated(action) ? NEEDS_MODE : null,
                },
              ),
            );
          if (gated("resumeconversion")) buttons.append(modeNote("resume it"));
        }
        if (job.type === "diff" && job.state === "completed") {
          const d = job.diff || {};
          if (d.cache_status === "ready") {
            buttons.append(
              button("Open Diff", () => openDiffJob(job), {
                class: "btrd-primary",
                "data-open-diff": job.id,
              }),
            );
            if (d.expires)
              body.append(
                el("p", "Diff cache expires: " + dateTime(d.expires), "btrd-muted"),
              );
          } else {
            body.append(
              el("p", "Diff cache expired. Compare again.", "btrd-muted"),
            );
          }
        }
        const artifact = job.state === "completed" ? job.artifact : null;
        if (artifact) {
          if (
            artifact.state === "complete" &&
            artifact.expires > serverNow()
          ) {
            buttons.append(
              button(
                [svgIcon("download"), el("span", "Download ZIP")],
                async () => {
                  try {
                    const r = await perform("artifact_download", {
                      artifact_id: artifact.id,
                    });
                    if (r && r.url) win.location.assign(r.url);
                  } catch {}
                },
                { class: "btrd-action-label-button" },
              ),
            );
            body.append(
              el(
                "p",
                "ZIP expires: " + dateTime(artifact.expires),
                "btrd-muted",
              ),
            );
          } else
            body.append(
              el("p", "ZIP expired. Prepare a new archive.", "btrd-muted"),
            );
        }
          buttons.append(
            button("Inspect", () => {
              const ui = openActionDialog("Job evidence");
              ui.body.append(el("pre", JSON.stringify(job, null, 2)));
              ui.foot.append(
                button("Close", () => closeLayer(ui.layer), {
                  class: "btrd-secondary",
                }),
              );
            }),
          );
        if (canDeleteRecord)
          buttons.append(
            button("Delete record", () => deleteJob(job, definitions), {
              class: "btrd-danger",
            }),
          );
        if (damagedJournal)
          buttons.append(
            button("Review damaged journal", async () => {
              try {
                const reviewed = await perform("journal_review", {
                  job_id: job.id,
                });
                const found = reviewed.summary?.identified || [];
                const mentioned = (reviewed.summary?.mentioned || []).length;
                const unchecked = reviewed.summary?.unchecked || [];
                const ui = openActionDialog("Review damaged journal");
                ui.body.append(
                  el("p", reviewed.summary?.unknown || "", "btrd-error"),
                  el("h3", "Still identified"),
                );
                if (found.length) {
                  const list = el("ul");
                  for (const item of found)
                    list.append(
                      el(
                        "li",
                        item.path +
                          (item.kind === "original"
                            ? " — original saved by the job"
                            : " — created by the job"),
                      ),
                    );
                  ui.body.append(list);
                } else
                  ui.body.append(
                    el(
                      "p",
                      unchecked.length
                        ? "No object was identified on the pools that were searched."
                        : "No object could be identified.",
                    ),
                  );
                if (unchecked.length)
                  ui.body.append(
                    el(
                      "p",
                      "Not searched: " +
                        unchecked.join(", ") +
                        (unchecked.length === 1 ? " is" : " are") +
                        " not mounted or could not be listed. Objects this job saved there cannot be listed.",
                      "btrd-error",
                    ),
                  );
                if (mentioned)
                  ui.body.append(
                    el(
                      "p",
                      mentioned +
                        " " +
                        plural(mentioned, "UUID") +
                        " from the unreadable part " +
                        (mentioned === 1 ? "stays" : "stay") +
                        " held.",
                    ),
                  );
                ui.body.append(
                  el(
                    "p",
                    "The damaged file is kept beside the other journals for inspection. Nothing is deleted. What is identified stays held until you release it.",
                  ),
                );
                ui.foot.append(
                  button("Close", () => closeLayer(ui.layer), {
                    class: "btrd-secondary",
                  }),
                  button(
                    "Set journal aside",
                    once(async () => {
                      try {
                        await perform("journal_confirm", {
                          job_id: job.id,
                          token: reviewed.token,
                        });
                        closeLayer(ui.layer);
                        await load();
                      } catch {}
                    }),
                    { "data-confirm": true, class: "btrd-primary" },
                  ),
                );
              } catch {}
            }),
          );
        if (
          !damagedJournal &&
          job.holds &&
          ["completed", "failed", "cancelled"].includes(job.state)
        )
          buttons.append(
            button("Release retained", async () => {
              try {
                const reviewed = await perform("release_review", {
                  job_id: job.id,
                });
                const deletesTemp = Boolean(reviewed.summary?.deletes_temp_snapshot);
                const ui = openActionDialog(
                  deletesTemp
                    ? "Delete temporary snapshot and release"
                    : "Release retained objects",
                );
                if (reviewed.summary?.warning)
                  ui.body.append(
                    el("p", reviewed.summary.warning, "btrd-error"),
                  );
                const list = el("ul");
                for (const hold of reviewed.summary?.holds || [])
                  list.append(el("li", hold.path + " — " + hold.reason));
                ui.body.append(
                  list,
                  el(
                    "p",
                    deletesTemp
                      ? reviewed.summary?.notice ||
                        "Confirming this action deletes Director’s hidden temporary comparison snapshot to free space and clears the hold. Your data and regular snapshots are not touched."
                      : "Releasing deletes nothing. Delete, rename and rollback become available again for these objects.",
                  ),
                );
                ui.foot.append(
                  button("Close", () => closeLayer(ui.layer), {
                    class: "btrd-secondary",
                  }),
                  button(
                    deletesTemp ? "Delete temporary snapshot" : "Release retained",
                    once(async () => {
                      try {
                        await perform("release_confirm", {
                          job_id: job.id,
                          token: reviewed.token,
                        });
                        closeLayer(ui.layer);
                        await load();
                      } catch {}
                    }),
                    { "data-confirm": true, class: "btrd-primary" },
                  ),
                );
              } catch {}
            }),
          );
        if (job.state === "recovery_required" && !damagedJournal)
          buttons.append(
            button("Review recovery", async () => {
              try {
                const request = { job_id: job.id };
                let reviewed = await perform("recovery_review", request);
                // A rollback is finished, not acknowledged: there is nothing to confirm.
                if (reviewed.token === null) {
                  await load();
                  rollbackWaits(reviewed.summary);
                  return;
                }
                const ui = openActionDialog(
                  "Review retained recovery evidence",
                );
                const show = () => {
                  ui.body.replaceChildren();
                  if (reviewed.summary?.rollback) {
                    ui.body.append(...rollbackWhere(reviewed.summary.rollback));
                    return;
                  }
                  renderReviewSummary(ui.body, reviewed.summary);
                  if (job.error === "HOOK_APP_STOPPED")
                    ui.body.append(
                      el("p", job.error_message || describeCode(job.error), "btrd-error"),
                      el("p", "Acknowledging does not start the application. Run the command first.", "btrd-notice"),
                    );
                  ui.body.append(
                    el(
                      "p",
                      "Acknowledge the interruption and retain discovered objects. This does not retry, adopt or delete them." +
                        (job.definition_id
                          ? " The snapshots and copies of this run stay held afterwards until you use Release retained."
                          : ""),
                    ),
                  );
                };
                const again = button(
                  "Review",
                  once(async () => {
                    try {
                      reviewed = await perform("recovery_review", request);
                      if (reviewed.token === null) {
                        closeLayer(ui.layer);
                        await load();
                        rollbackWaits(reviewed.summary);
                        return;
                      }
                      show();
                      again.hidden = true;
                      confirm.disabled = false;
                    } catch {}
                  }),
                  { class: "btrd-primary" },
                );
                again.hidden = true;
                const confirm = button(
                  "Confirm retained recovery",
                  async () => {
                    if (confirm.disabled) return;
                    confirm.disabled = true;
                    try {
                      await perform("recovery_resolve", {
                        job_id: job.id,
                        token: reviewed.token,
                      });
                      closeLayer(ui.layer);
                      await load();
                    } catch (error) {
                      again.hidden = false;
                      if (error?.message === "Review scope or revision changed")
                        dialogError(
                          ui.dialog,
                          "What was found changed since the review. Review it again.",
                        );
                    }
                  },
                  { "data-confirm": true, class: "btrd-primary" },
                );
                show();
                ui.foot.append(
                  button("Close", () => closeLayer(ui.layer), {
                    class: "btrd-secondary",
                  }),
                  again,
                  confirm,
                );
              } catch {}
            }),
          );
        if (buttons.childElementCount) body.append(buttons);
      details.append(summary, body);
      card.append(details);
      return card;
    }
    // ---------- Maintenance ----------
    function healthBadge(health, unread = false) {
      const state = ["healthy", "warning", "error", "unknown"].includes(health)
        ? health
        : "unknown";
      const badge = el("span", undefined, { class: "btrd-overview-health" });
      badge.dataset.severity = healthSeverity(state);
      const icon = el(
        "span",
        { healthy: "✓", warning: "⚠", error: "✕", unknown: "?" }[state] || "?",
        "btrd-health-icon",
      );
      icon.setAttribute("aria-hidden", "true");
      badge.append(
        icon,
        el(
          "span",
          unread ? (firstCheck() ? "Checking…" : "Not checked") : HEALTH_LABELS[state],
        ),
      );
      return badge;
    }
    function diagnosticsOfFilesystem(fs) {
      if (!fs) return null;
      if (
        fs.diagnostics &&
        typeof fs.diagnostics === "object" &&
        !fs.diagnostics.error
      )
        return fs.diagnostics;
      const row = healthRow(fs);
      if (row && row.diagnostics && typeof row.diagnostics === "object")
        return row.diagnostics;
      return null;
    }
    // "Sun Dec 20 02:00:04 2026" has no zone: the numbers stay, only their order changes.
    function wallClock(value) {
      const found = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d\d):(\d\d):(\d\d) (\d{4})$/.exec(value);
      const month = found ? "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(found[1]) / 3 : -1;
      if (month < 0 || !Number.isInteger(month)) return value;
      const [, , day, hour, minute, second, year] = found;
      return dateTime(Date.UTC(year, month, day, hour, minute, second) / 1000, "UTC");
    }
    function scrubStatusRows(text) {
      const rows = [];
      const loose = [];
      for (const raw of String(text || "").split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const index = line.indexOf(":");
        if (index > 0 && index < 60) {
          const label = line.slice(0, index).trim();
          if (label.toLowerCase() === "uuid") continue;
          // The words of ZFS Director for what btrfs calls "Rate" and "Time left".
          const named = { Rate: "Scan speed", "Time left": "Time remaining" }[
            label
          ];
          rows.push([named || label, wallClock(line.slice(index + 1).trim())]);
        } else loose.push(line);
      }
      return { rows, loose };
    }
    const FOREIGN_SCRUB = "Cannot control a scrub started outside BTRFS Director";
    const REPLACE_RUNS = "A device replace is running.";
    // The kernel copies for a replace with the same scrub, so an active one that is not ours may be just that.
    function scrubIsReplace(scrub) {
      return scrub?.kernel_active === true && scrub.replace === true && scrub.owned !== true;
    }
    // "btrfs scrub resume" continues an aborted or interrupted scrub only.
    function scrubResumeRefusal(diag) {
      const scrub = diag && diag.scrub;
      if (scrubIsReplace(scrub)) return REPLACE_RUNS;
      if (scrub?.kernel_active === true) return "A scrub is running.";
      if (diag?.maintenance?.replace?.active === true) return "A device replace is not finished.";
      if (scrub?.reason === "SCRUB_STATE_MISSING") return "No scrub progress is saved for this filesystem.";
      const status = scrub?.known === true && /^\s*Status:\s*(\S+)/m.exec(String(scrub.text || ""))?.[1];
      if (!status) return "Scrub state is unknown.";
      return status === "aborted" || status === "interrupted" ? "" : "There is no interrupted scrub to resume.";
    }
    // Cancel stops a scrub of this plugin that is running now, as Balance does.
    function scrubCancelRefusal(diag) {
      const scrub = diag && diag.scrub;
      if (scrubIsReplace(scrub)) return REPLACE_RUNS;
      if (scrub?.kernel_active === true) return scrub.owned === true ? "" : FOREIGN_SCRUB;
      if (scrub?.reason === "SCRUB_STATE_MISSING") return "No scrub progress is saved for this filesystem.";
      return scrub?.kernel_active === false ? "No scrub is running." : "Scrub state is unknown.";
    }
    function openScrubStatusDialog(fs, diagnostics) {
      const ui = openActionDialog("Scrub status — " + fs.mountpoint);
      const diag =
        diagnostics &&
        typeof diagnostics === "object" &&
        !diagnostics.error
          ? diagnostics
          : null;
      const state = worstHealth(
        fs,
        diag && ["healthy", "warning", "error", "unknown"].includes(diag.health)
          ? diag.health
          : "unknown",
      );
      const summary = el("p", undefined, { class: "btrd-scrub-summary" });
      summary.append(healthBadge(state));
      if (diag) {
        if (typeof diag.readonly === "boolean")
          summary.append(
            el(
              "span",
              " · " + (diag.readonly ? "Mounted read only" : "Mounted writable"),
            ),
          );
        const capacity = diagnosticsCapacity(diag);
        if (capacity) {
          const cap = el("span", " · " + capacityText(capacity));
          cap.title = capacityTitle(capacity);
          summary.append(cap);
        }
      }
      ui.body.append(summary);
      if (diag && Array.isArray(diag.warnings) && diag.warnings.length) {
        const ul = el("ul", undefined, { class: "btrd-warning-list" });
        for (const warning of diag.warnings) ul.append(el("li", warning));
        ui.body.append(ul);
      }
      ui.body.append(el("h3", "Scrub"));
      const scrub =
        diag && diag.scrub && typeof diag.scrub === "object"
          ? diag.scrub
          : null;
      if (!scrub) {
        ui.body.append(el("p", "Scrub status is unavailable.", "btrd-muted"));
      } else if (scrubIsReplace(scrub)) {
        ui.body.append(el("p", REPLACE_RUNS, "btrd-muted"));
      } else if (scrub.known === true) {
        const { rows, loose } = scrubStatusRows(scrub.text);
        if (rows.length) {
          const dl = el("dl", undefined, {
            class: "btrd-properties btrd-scrub-values",
          });
          for (const [label, value] of rows)
            dl.append(el("dt", label), el("dd", value));
          ui.body.append(dl);
        }
        for (const line of loose)
          ui.body.append(el("p", line, "btrd-muted"));
        if (!rows.length && !loose.length) {
          const status = scrub.kernel_active
            ? "running"
            : scrub.cancelled
              ? "cancelled"
              : scrub.finished
                ? "finished"
                : "unknown";
          const dl = el("dl", undefined, {
            class: "btrd-properties btrd-scrub-values",
          });
          dl.append(el("dt", "Status"), el("dd", status));
          ui.body.append(dl);
        }
      } else if (scrub.reason && scrub.reason !== "SCRUB_STATE_MISSING") {
        ui.body.append(el("p", "Scrub status is unavailable."));
        if (scrub.reason === "SCRUB_STATE_UNKNOWN")
          ui.body.append(el("p", "Scrub state is unknown.", "btrd-muted"));
      } else {
        ui.body.append(
          el("p", "No scrub progress is saved for this filesystem."),
          el(
            "p",
            "Start a new scrub in BTRFS Director to see its status here.",
            "btrd-muted",
          ),
        );
      }
      const spaces = diag ? spaceTableNode(diag) : null;
      if (spaces) ui.body.append(el("h3", "Space"), spaces);
      if (diag && Array.isArray(diag.devices) && diag.devices.length) {
        ui.body.append(el("h3", "Devices"));
        for (const device of diag.devices) {
          let line = "Device " + device.devid;
          if (deviceMissing(device)) line += " · MISSING";
          line += deviceUsageText(device);
          line += " · " + deviceErrorsText(device);
          ui.body.append(el("p", line, "btrd-device-line"));
        }
      }
      ui.foot.append(
        button("Close", () => closeLayer(ui.layer), {
          class: "btrd-secondary",
        }),
      );
    }
    function balanceScheduleWarningFor(fs, schedules, balance) {
      if (balance && typeof balance.schedule_warning === "string" && balance.schedule_warning) {
        return balance.schedule_warning;
      }
      const pool = String(fs && fs.mountpoint ? fs.mountpoint : "").split("/").filter(Boolean).pop() || "";
      if (!pool || !Array.isArray(schedules)) return null;
      const hit = schedules.find(
        (row) =>
          row &&
          row.type === "balance" &&
          row.active === true &&
          String(row.pool || "").toLowerCase() === pool.toLowerCase(),
      );
      return hit
        ? "Unraid already has an active balance schedule for this pool. Avoid overlapping runs."
        : null;
    }
    function balanceFilterText(filters, kind) {
      if (!filters || typeof filters !== "object") return "Not modified";
      if (filters.full_balance) return "Full balance (unfiltered)";
      const parts = [];
      if (kind === "data") {
        if (filters.dusage !== null && filters.dusage !== undefined) parts.push("usage=" + filters.dusage);
        if (filters.limit !== null && filters.limit !== undefined && (filters.dusage !== null && filters.dusage !== undefined || filters.musage === null || filters.musage === undefined)) parts.push("limit=" + filters.limit);
      } else {
        if (filters.musage !== null && filters.musage !== undefined) parts.push("usage=" + filters.musage);
        if (filters.limit !== null && filters.limit !== undefined && filters.musage !== null && filters.musage !== undefined) parts.push("limit=" + filters.limit);
      }
      return parts.length ? parts.join(",") : "Not modified";
    }
    function balanceViewState(fs, unread, diag) {
      const capObj = (action) =>
        inventory.capabilities && inventory.capabilities["balance-" + action];
      const matrixBal =
        diag && diag.capability_matrix && diag.capability_matrix.balance
          ? diag.capability_matrix.balance
          : null;
      const capMissing =
        (matrixBal && matrixBal.available === false) ||
        !(capObj("start") && capObj("start").available);
      const capReason =
        (matrixBal && matrixBal.available === false && matrixBal.reason) ||
        (capObj("start") && capObj("start").reason) ||
        "Not available on this server";
      const base = {
        state: "unknown",
        pill: "Unknown",
        severity: "unknown",
        text: notChecked(),
        canStatus: false,
        canStart: false,
        canPause: false,
        canResume: false,
        canCancel: false,
        reasons: {},
      };
      if (unread) {
        for (const a of ["status", "start", "pause", "resume", "cancel"]) base.reasons[a] = notChecked();
        return base;
      }
      const rawBal =
        diag && diag.balance && typeof diag.balance === "object"
          ? diag.balance
          : diag && diag.maintenance && diag.maintenance.balance && typeof diag.maintenance.balance === "object"
            ? {
                known: diag.maintenance.balance.known === true,
                active: diag.maintenance.balance.active,
                running: diag.maintenance.balance.running === true,
                paused: diag.maintenance.balance.paused === true,
                cancel_requested: diag.maintenance.balance.cancel_requested === true,
                expected: diag.maintenance.balance.expected || "0",
                considered: diag.maintenance.balance.considered || "0",
                completed: diag.maintenance.balance.completed || "0",
                owned_by_director: false,
              }
            : null;
      if (!diag || !rawBal || rawBal.known !== true) {
        base.text = "Not available on this server";
        if (rawBal && rawBal.reason === "BALANCE_STATE_UNKNOWN") base.text = "Balance state is unknown.";
        base.canStatus = Boolean(capObj("status") && capObj("status").available);
        if (!base.canStatus) base.reasons.status = (capObj("status") && capObj("status").reason) || "Not available on this server";
        for (const a of ["start", "pause", "resume", "cancel"]) base.reasons[a] = capMissing ? capReason : "Balance state is unknown.";
        return base;
      }
      const canAction = (a) => Boolean(capObj(a) && capObj(a).available);
      const readonly = Boolean(diag.readonly || fs.ro);
      const scrubActive = Boolean(
        (diag.scrub && diag.scrub.kernel_active === true) ||
        (diag.maintenance && diag.maintenance.scrub && diag.maintenance.scrub.active === true),
      );
      const replaceActive = Boolean(diag.maintenance && diag.maintenance.replace && diag.maintenance.replace.active === true);
      const completed = String(rawBal.completed ?? "0");
      const expected = String(rawBal.expected ?? "0");
      if (rawBal.active === true) {
        const statusOk = canAction("status");
        const statusReason = statusOk ? "" : (capObj("status") && capObj("status").reason) || "Not available on this server";
        if (rawBal.owned_by_director !== true) {
          return {
            state: "external",
            chunks: [completed, expected],
            pill: rawBal.cancel_requested === true ? "Cancelling" : "External balance",
            severity: "warning",
            text: "Active outside BTRFS Director (read-only)",
            canStatus: statusOk,
            canStart: false,
            canPause: false,
            canResume: false,
            canCancel: false,
            reasons: {
              status: statusReason,
              start: "Cannot control a balance started outside BTRFS Director",
              pause: "Cannot control a balance started outside BTRFS Director",
              resume: "Cannot control a balance started outside BTRFS Director",
              cancel: "Cannot control a balance started outside BTRFS Director",
            },
          };
        }
        const canMut = (a) => !capMissing && !readonly && canAction(a);
        const mutReason = (a) =>
          capMissing
            ? capReason
            : readonly
              ? "Filesystem is mounted read-only"
              : !canAction(a)
                ? (capObj(a) && capObj(a).reason) || "Not available on this server"
                : "";
        if (rawBal.paused === true) {
          const canResume = canMut("resume") && !scrubActive && !replaceActive;
          const canCancel = canMut("cancel");
          return {
            state: "paused",
            chunks: [completed, expected],
            pill: rawBal.cancel_requested === true ? "Cancelling" : "Paused",
            severity: "warning",
            text: completed + " of " + expected + " chunks completed · Owned by Director",
            canStatus: statusOk,
            canStart: false,
            canPause: false,
            canResume,
            canCancel,
            reasons: {
              status: statusReason,
              start: "Balance is paused",
              pause: "Balance is paused",
              resume: canResume
                ? ""
                : mutReason("resume") || "Another maintenance operation is active",
              cancel: canCancel ? "" : mutReason("cancel"),
            },
          };
        }
        const cancelling = rawBal.cancel_requested === true;
        const canPause = !cancelling && canMut("pause");
        const canCancel = canMut("cancel");
        return {
          state: "running",
          chunks: [completed, expected],
          pill: cancelling ? "Cancelling" : "Running",
          severity: "warning",
          text: completed + " of " + expected + " chunks completed · Owned by Director",
          canStatus: statusOk,
          canStart: false,
          canPause,
          canResume: false,
          canCancel,
          reasons: {
            status: statusReason,
            start: cancelling ? "Cancellation requested" : "Balance is running",
            pause: cancelling ? "Cancellation requested" : canPause ? "" : mutReason("pause"),
            resume: cancelling ? "Cancellation requested" : "Balance is running",
            cancel: canCancel ? "" : mutReason("cancel"),
          },
        };
      }
      if (capMissing) {
        base.text = "Not available on this server";
        base.canStatus = canAction("status");
        if (!base.canStatus) base.reasons.status = (capObj("status") && capObj("status").reason) || "Not available on this server";
        for (const a of ["start", "pause", "resume", "cancel"]) base.reasons[a] = capReason;
        return base;
      }
      if (readonly || scrubActive || replaceActive) {
        const why = readonly
          ? "Filesystem is mounted read-only"
          : "Another maintenance operation is active";
        return {
          state: "blocked",
          pill: "Blocked",
          severity: "warning",
          text: why,
          canStatus: canAction("status"),
          canStart: false,
          canPause: false,
          canResume: false,
          canCancel: false,
          reasons: {
            status: canAction("status") ? "" : (capObj("status") && capObj("status").reason) || "Not available on this server",
            start: why,
            pause: "No active Director balance",
            resume: "No active Director balance",
            cancel: "No active Director balance",
          },
        };
      }
      const canStart = canAction("start");
      return {
        state: "idle",
        pill: "Idle",
        severity: "ok",
        text: "No balance is running. Filtered balance rewrites only matching chunks; profile conversion and automatic repair are disabled.",
        canStatus: canAction("status"),
        canStart,
        canPause: false,
        canResume: false,
        canCancel: false,
        reasons: {
          status: canAction("status") ? "" : (capObj("status") && capObj("status").reason) || "Not available on this server",
          start: canStart ? "" : (capObj("start") && capObj("start").reason) || "Not available on this server",
          pause: "No active Director balance",
          resume: "No active Director balance",
          cancel: "No active Director balance",
        },
      };
    }
    function openBalanceStatusDialog(fs, result) {
      const ui = openActionDialog("Balance status — " + fs.mountpoint);
      const data = result && typeof result === "object" && !result.error ? result : null;
      const known = Boolean(data && data.known === true);
      let pillText = "Unknown";
      let severity = "unknown";
      let stateLabel = "Unknown";
      let ownership = "Unknown";
      if (known) {
        if (data.active === true) {
          if (data.owned_by_director === true) {
            pillText = data.paused ? "Paused" : data.cancel_requested ? "Cancelling" : "Running";
            severity = "warning";
            stateLabel = data.paused ? "Paused" : data.cancel_requested ? "Cancel requested" : "Running";
            ownership = "Owned by Director";
          } else {
            pillText = "External balance";
            severity = "warning";
            stateLabel = data.paused ? "Paused (external)" : "Running (external)";
            ownership = "Active outside BTRFS Director (read-only)";
          }
        } else {
          pillText = "Idle";
          severity = "ok";
          stateLabel = "Idle";
          ownership = "None";
        }
      }
      const head = el("p", undefined, { class: "btrd-scrub-summary" });
      head.append(el("span", pillText, { class: "btrd-device-pill", "data-severity": severity }));
      head.append(el("span", " · " + ownership));
      ui.body.append(head);
      if (known) {
        const dl = el("dl", undefined, { class: "btrd-properties btrd-balance-values" });
        const rows = [
          ["Kernel state", stateLabel],
          ["Expected", String(data.expected ?? "0")],
          ["Considered", String(data.considered ?? "0")],
          ["Completed", String(data.completed ?? "0")],
          ["Ownership", ownership],
        ];
        if (data.owned_by_director && data.filters && typeof data.filters === "object") {
          rows.push(["Data filter", balanceFilterText(data.filters, "data")]);
          rows.push(["Metadata filter", balanceFilterText(data.filters, "metadata")]);
        }
        kv(dl, rows);
        ui.body.append(dl);
        if (data.schedule_warning) {
          ui.body.append(el("div", data.schedule_warning, { class: "btrd-callout btrd-callout-warning" }));
        }
      } else {
        ui.body.append(el("p", "Balance state is unknown.", "btrd-muted"));
      }
      ui.foot.append(button("Close", () => closeLayer(ui.layer), { class: "btrd-secondary" }));
    }
    function balanceReviewHead(title) {
      const head = el("div", undefined, { class: "btrd-balance-subhead" });
      head.append(title, el("span", "Confirmation required", { class: "btrd-device-pill", "data-severity": "warning" }));
      return head;
    }
    function openBalanceStartDialog(fs, diag, schedules) {
      const ui = openActionDialog("Start filtered balance — " + fs.mountpoint);
      const balanceData = diag && diag.balance ? diag.balance : null;
      const head = el("p", undefined, { class: "btrd-scrub-summary" });
      head.append(el("span", "Writable", { class: "btrd-device-pill", "data-severity": "ok" }));
      ui.body.append(head);
      const advice = adviceNode(diag);
      if (advice) ui.body.append(advice);
      const presets = [
        { id: "empty", label: "Reclaim empty chunks (dusage=0)", dusage: "0", musage: "", limit: "" },
        { id: "light", label: "Light data reclaim (dusage=15, limit=10)", dusage: "15", musage: "", limit: "10" },
        { id: "moderate", label: "Moderate data reclaim (dusage=50, limit=20)", dusage: "50", musage: "", limit: "20" },
        { id: "metadata", label: "Metadata reclaim (musage=15, limit=10)", dusage: "", musage: "15", limit: "10" },
        { id: "custom", label: "Custom safe filters", dusage: "", musage: "", limit: "" },
      ];
      const form = el("form", undefined, { class: "btrd-form btrd-balance-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      const presetField = el("div", undefined, { class: "btrd-field" });
      const presetId = "btrd-balance-preset";
      const presetLabel = el("label", "Filter preset", { for: presetId });
      const presetSelect = el("select", undefined, { id: presetId, name: "preset" });
      for (const p of presets) {
        const opt = el("option", p.label, { value: p.id });
        if (p.id === "light") opt.selected = true;
        presetSelect.append(opt);
      }
      presetField.append(presetLabel, presetSelect);
      const fieldsRow = el("div", undefined, { class: "btrd-balance-fields" });
      const mkNum = (id, label, val, min, max) => {
        const wrap = el("div", undefined, { class: "btrd-field" });
        const input = el("input", undefined, {
          id,
          type: "number",
          min: String(min),
          max: String(max),
          step: "1",
          placeholder: "—",
          value: val,
          class: "btrd-devices-mono",
        });
        wrap.append(el("label", label, { for: id }), input);
        return { wrap, input };
      };
      const dField = mkNum("btrd-balance-dusage", "Data usage ≤ %", "15", 0, 100);
      const mField = mkNum("btrd-balance-musage", "Metadata usage ≤ %", "", 0, 100);
      const lField = mkNum("btrd-balance-limit", "Chunk limit", "10", 1, 10000);
      fieldsRow.append(dField.wrap, mField.wrap, lField.wrap);

      const fullWrap = el("label", undefined, { class: "btrd-balance-check" });
      const fullCheck = el("input", undefined, { type: "checkbox", name: "full_balance" });
      fullWrap.append(
        fullCheck,
        el("span", "Allow unfiltered full balance (slow, high I/O — not recommended on large pools)"),
      );

      const errLine = el("p", "", { class: "btrd-error", role: "alert" });
      errLine.hidden = true;

      const syncFull = () => {
        const full = Boolean(fullCheck.checked);
        dField.input.disabled = full;
        mField.input.disabled = full;
        lField.input.disabled = full;
        presetSelect.disabled = full;
        errLine.hidden = true;
      };
      presetSelect.addEventListener("change", () => {
        const p = presets.find((item) => item.id === presetSelect.value);
        if (p && p.id !== "custom") {
          dField.input.value = p.dusage;
          mField.input.value = p.musage;
          lField.input.value = p.limit;
        }
        errLine.hidden = true;
      });
      const markCustom = () => {
        if (presetSelect.value !== "custom") presetSelect.value = "custom";
        errLine.hidden = true;
      };
      for (const input of [dField.input, mField.input, lField.input]) {
        input.addEventListener("input", markCustom);
      }
      fullCheck.addEventListener("change", syncFull);

      form.append(presetField, fieldsRow, fullWrap, errLine);

      const schedWarn = balanceScheduleWarningFor(fs, schedules, balanceData);
      if (schedWarn) {
        form.append(el("div", schedWarn, { class: "btrd-callout btrd-callout-warning" }));
      }
      const safeNote = el("div", undefined, { class: "btrd-callout btrd-balance-info" });
      safeNote.append(
        "Safe bounds: only ",
        el("code", "dusage"),
        ", ",
        el("code", "musage"),
        ", and ",
        el("code", "limit"),
        " filters are permitted. Profile conversion (",
        el("code", "-dconvert/-mconvert"),
        "), ",
        el("code", "-f"),
        ", and ",
        el("code", "btrfs check --repair"),
        " are never executed.",
      );
      form.append(safeNote);
      const reviewBox = el("div", undefined, { class: "btrd-review-box" });
      reviewBox.hidden = true;
      ui.body.append(form, reviewBox);

      const parseOpt = (input, min, max, label) => {
        const raw = String(input.value || "").trim();
        if (raw === "") return { ok: true, value: null };
        if (!/^[0-9]+$/.test(raw)) return { ok: false, error: label + " must be a whole number." };
        const n = Number(raw);
        if (!Number.isInteger(n) || n < min || n > max) {
          return { ok: false, error: label + " must be between " + min + " and " + max + "." };
        }
        return { ok: true, value: n };
      };
      const cancelBtn = button("Cancel", () => closeLayer(ui.layer), { class: "btrd-secondary" });
      const backBtn = button(
        "Back",
        () => {
          reviewedState = null;
          dialogError(ui.dialog, "");
          errLine.hidden = true;
          reviewBox.hidden = true;
          reviewBox.replaceChildren();
          form.hidden = false;
          backBtn.hidden = true;
          confirmBtn.hidden = true;
          cancelBtn.hidden = false;
          reviewBtn.hidden = false;
          reviewBtn.disabled = false;
        },
        { class: "btrd-secondary" },
      );
      backBtn.hidden = true;
      let reviewedState = null;
      const confirmBtn = button(
        "Confirm & start balance",
        async () => {
          if (!reviewedState) return;
          confirmBtn.disabled = true;
          dialogError(ui.dialog, "");
          try {
            const result = await perform("execute", {
              token: reviewedState.reviewed.token,
              action: "balance-start",
              payload: reviewedState.request,
            });
            if (stopped || !ui.layer.isConnected) return;
            closeLayer(ui.layer);
            message(
              result && result.job
                ? "Queued: " + result.job.id
                : "Operation recorded",
            );
            await load();
          } catch {
            if (stopped || !ui.layer.isConnected) return;
            // Keep confirmBtn disabled on failure so stale tokens require Back + re-review.
            confirmBtn.disabled = true;
          }
        },
        { class: "btrd-primary", "data-confirm": true },
      );
      confirmBtn.hidden = true;
      const reviewBtn = button(
        "Review balance",
        async () => {
          errLine.hidden = true;
          dialogError(ui.dialog, "");
          let payload;
          if (fullCheck.checked) {
            payload = {
              preset: "full",
              dusage: null,
              musage: null,
              limit: null,
              full_balance: true,
            };
          } else {
            const d = parseOpt(dField.input, 0, 100, "Data usage");
            if (!d.ok) { errLine.textContent = d.error; errLine.hidden = false; return; }
            const m = parseOpt(mField.input, 0, 100, "Metadata usage");
            if (!m.ok) { errLine.textContent = m.error; errLine.hidden = false; return; }
            const l = parseOpt(lField.input, 1, 10000, "Chunk limit");
            if (!l.ok) { errLine.textContent = l.error; errLine.hidden = false; return; }
            if (d.value === null && m.value === null && l.value === null) {
              errLine.textContent = "Specify at least one filter or allow an unfiltered full balance.";
              errLine.hidden = false;
              return;
            }
            payload = {
              preset: presetSelect.value || "custom",
              dusage: d.value,
              musage: m.value,
              limit: l.value,
              full_balance: false,
            };
          }
          reviewBtn.disabled = true;
          const request = { action: "balance-start", ref: fs.root_ref, balance: payload };
          try {
            const reviewed = await perform("review", request);
            if (stopped || !ui.layer.isConnected) return;
            reviewedState = { reviewed, request };
            const summary = reviewed.summary || {};
            reviewBox.replaceChildren();
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(balanceReviewHead(el("h4", "Review Balance start")));
            const dl = el("dl", undefined, { class: "btrd-properties btrd-confirmation-values" });
            const rows = reviewRowsFor("balance-start", request, summary, reviewed.scope);
            kv(dl, rows);
            block.append(dl);
            for (const warning of [summary.schedule_warning, summary.space_warning])
              if (typeof warning === "string" && warning)
                block.append(el("div", warning, { class: "btrd-callout btrd-callout-warning" }));
            block.append(
              el(
                "div",
                "Queued as one Director Job with pre-execution revalidation of filesystem identity, writable state, and idle maintenance locks.",
                { class: "btrd-callout btrd-balance-info" },
              ),
            );
            reviewBox.append(block);
            form.hidden = true;
            reviewBox.hidden = false;
            cancelBtn.hidden = true;
            reviewBtn.hidden = true;
            backBtn.hidden = false;
            confirmBtn.hidden = false;
            confirmBtn.disabled = false;
          } catch {
            if (stopped || !ui.layer.isConnected) return;
            reviewBtn.disabled = false;
          }
        },
        { class: "btrd-primary" },
      );
      ui.foot.append(cancelBtn, backBtn, reviewBtn, confirmBtn);
    }
    // ---------- scrub and balance: advice, progress, schedules ----------
    function adviceNode(diag) {
      const advice = diag && diag.balance_advice;
      if (!advice || typeof advice.text !== "string") return null;
      const box = el("div", undefined, { class: "btrd-advice", "data-verdict": advice.verdict });
      box.append(el("p", advice.text));
      if (advice.verdict !== "unknown")
        box.append(
          el(
            "p",
            "Data chunks: " + bytes(advice.allocated) + " allocated, " + bytes(advice.used) + " used, " +
              bytes(advice.reclaimable) + " unused inside them. Unallocated: " + bytes(advice.room) + " of " + bytes(advice.size) + ".",
            "btrd-muted",
          ),
        );
      return box;
    }
    // Only what btrfs printed: no percentage, speed or time is worked out here.
    function liveText(live) {
      const state = live.cancelling ? "Cancelling" : live.paused ? "Paused" : "";
      const percent = Number.isFinite(live.percent) ? Math.floor(live.percent) + "%" : "Percentage unavailable";
      const parts =
        live.kind === "balance"
          ? [percent, live.done + " of " + live.total + " chunks"]
          : [
              percent,
              live.done && live.total ? live.done + " of " + live.total : live.total ? live.total + " to check" : "",
              live.rate || "",
              live.left ? live.left + " left" : "",
            ];
      return [state, ...parts].filter(Boolean).join(" · ");
    }
    function chunkBar([completed, expected], state) {
      const box = el("div", undefined, { class: "btrd-run" });
      const bar = el("progress", undefined, { max: "100", "aria-label": "Balance progress" });
      const total = Number(expected);
      const percent = total > 0 ? Math.min(100, Math.floor((Number(completed) * 100) / total)) : null;
      if (percent !== null) bar.value = percent;
      box.append(bar, el("span", (state === "paused" ? "Paused · " : "") + (percent === null ? "Percentage unavailable" : percent + "%"), "btrd-muted"));
      return box;
    }
    function setMaintRuns(active) {
      maintRuns = new Map(
        active
          .filter((job) => ["queued", "running"].includes(job?.state) && /^(scrub|balance)-(start|resume)$/.test(job.type))
          .map((job) => [job.scope?.objects?.[0]?.fsid + ":" + job.type.split("-")[0], job]),
      );
      for (const paint of maintPainters) paint();
    }
    // The run of this type now, or how the last one ended.
    function runNode(fs, type, plans) {
      const box = el("div", undefined, { class: "btrd-run", "data-run": type });
      const fsid = fs.fsid || fs.root_ref?.fsid;
      let shown = null;
      const paint = () => {
        const job = maintRuns.get(fsid + ":" + type);
        const last = plans?.runs?.[fsid]?.[type];
        const next = JSON.stringify([job?.state, job?.live, job?.waiting_for, last]);
        if (next === shown) return;
        shown = next;
        box.replaceChildren();
        if (job?.state === "queued")
          box.append(el("span", "Waiting to start" + (job.waiting_for ? " for " + job.waiting_for : "") + "…", "btrd-muted"));
        else if (job && type === "scrub") {
          const bar = el("progress", undefined, { max: "100", "aria-label": "Scrub progress" });
          if (Number.isFinite(job.live?.percent)) bar.value = job.live.percent;
          box.append(bar, el("span", job.live ? liveText(job.live) : "Scrub is running · percentage unavailable", "btrd-muted"));
        } else if (!job && last) {
          const line = el("span", "Last " + type + ": " + last.text + " · " + dateTime(last.at), "btrd-run-last");
          line.dataset.severity = last.severity;
          box.append(line);
        }
        box.hidden = !box.childNodes.length;
      };
      paint();
      maintPainters.push(paint);
      return box;
    }
    // `said` is the run that the line above the schedule already tells.
    function scheduleText(plan, unraid, said) {
      const parts = ["Schedule: " + (plan?.enabled ? scheduleWords(plan) : "Off")];
      if (plan?.enabled && unraid) parts.push("Not run: Unraid has its own schedule");
      else if (plan?.enabled && plan.next_run) parts.push("next " + dateTime(plan.next_run.scheduled_at, plan.next_run.timezone));
      else if (!plan?.enabled && unraid) parts.push("Unraid has its own schedule");
      if (plan?.waiting) parts.push("Waiting: " + plan.waiting.reason);
      else if (plan?.running) parts.push("Running now");
      else if (plan?.last && !(said && said.text === plan.last.text && said.at === plan.last.at)) parts.push("last: " + plan.last.text + " · " + dateTime(plan.last.at));
      return parts.join(" · ");
    }
    function scheduleRow(fs, type, plans, unread) {
      const row = el("div", undefined, { class: "btrd-schedule", "data-schedule": type });
      const fsid = fs.fsid || fs.root_ref?.fsid;
      if (!plans) {
        row.append(el("span", "Schedule: could not be read.", "btrd-muted"));
        return row;
      }
      const plan = (plans.schedules || []).find((item) => item.fsid === fsid && item.type === type);
      const unraid = Boolean(plans.unraid?.[fsid]?.includes(type));
      const text = el("span", scheduleText(plan, unraid, plans.runs?.[fsid]?.[type]), "btrd-schedule-text");
      if (plan?.waiting || (plan?.enabled && unraid) || plan?.last?.code === "missed" || plan?.problem)
        text.dataset.severity = "warning";
      const node = button("Schedule…", () => openScheduleDialog(fs, type, plan, plans), { class: "btrd-secondary" });
      node.setAttribute("aria-label", (type === "scrub" ? "Scrub" : "Balance") + " schedule of " + fs.mountpoint);
      // An own schedule that is on can always be turned off.
      const why = unread || !fs.root_ref ? notChecked() : unraid && !plan?.enabled ? "Unraid has an active " + type + " schedule for this disk. Turn it off in Unraid first." : "";
      node.disabled = Boolean(why);
      if (why) node.title = why;
      row.append(text, node);
      if (plan?.problem) row.append(el("small", plan.problem, "btrd-schedule-note"));
      return row;
    }
    function unmountedSchedules(plans) {
      const present = new Set((inventory.filesystems || []).map((fs) => fs.fsid || fs.root_ref?.fsid));
      const rows = (plans?.schedules || []).filter((plan) => plan.enabled && !present.has(plan.fsid));
      if (!rows.length) return null;
      const card = el("section", undefined, { class: "btrd-card" });
      card.append(el("h3", "Schedules of filesystems that are not mounted"));
      for (const plan of rows) {
        const row = el("div", undefined, { class: "btrd-schedule" });
        row.append(
          el("span", plan.mountpoint + " · " + plan.type + " · " + scheduleText(plan, false), "btrd-schedule-text"),
          button("Schedule…", () => openScheduleDialog({ mountpoint: plan.mountpoint, root_ref: plan.ref }, plan.type, plan, plans), { class: "btrd-secondary" }),
        );
        card.append(row);
      }
      return card;
    }
    function openScheduleDialog(fs, type, plan, plans) {
      const name = type === "scrub" ? "Scrub" : "Balance";
      const ui = openActionDialog(name + " schedule — " + fs.mountpoint);
      const timing = plan?.timing || {};
      const two = (n) => String(Number(n) || 0).padStart(2, "0");
      const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), label: String(from + i) }));
      const named = (list) => list.map((label, i) => ({ value: String(i + 1), label }));
      const form = el("div", undefined, { class: "btrd-schedule-form" });
      const enabled = field(form, "Enabled", "enabled", "checkbox", plan ? plan.enabled : true);
      const frequency = field(form, "Frequency", "frequency", [
        { value: "weekly", label: "Weekly" },
        { value: "monthly", label: "Monthly" },
        { value: "yearly", label: "Yearly" },
      ], timing.frequency || "monthly");
      const month = field(form, "Month", "month", named(MONTHS), timing.month ?? 1);
      const weekday = field(form, "Day of week", "weekday", named(WEEKDAYS), timing.weekday ?? 1);
      const day = field(form, "Day of month", "day", numbers(1, Math.max(28, Number(timing.day) || 1)), timing.day ?? 1);
      const time = field(form, "Start time", "time", "time", two(timing.hour ?? 3) + ":" + two(timing.minute));
      const zone = field(form, "Time zone", "timezone", "text", timing.timezone || plans.server_timezone || inventory.server_timezone || "UTC");
      const shown = () => {
        month.parentNode.hidden = frequency.value !== "yearly";
        weekday.parentNode.hidden = frequency.value !== "weekly";
        day.parentNode.hidden = frequency.value === "weekly";
      };
      frequency.addEventListener("change", shown);
      shown();
      const what = el(
        "p",
        type === "scrub"
          ? "Reads all data of the disk and checks it. On a large hard disk this can take a day or more."
          : "Runs only when a balance is needed. It rewrites data chunks that are at most half full.",
        "btrd-notice",
      );
      const waits = el(
        "p",
        "A run waits while a parity check or another scrub, balance or device operation is going on. After 7 days it is missed.",
        "btrd-muted",
      );
      const confirmation = el("p", "", { class: "btrd-notice", "data-schedule-confirm": "" });
      confirmation.hidden = true;
      ui.body.append(form, what, waits, confirmation);
      const request = () => {
        const [hour, minute] = String(time.value || "00:00").split(":").map(Number);
        const value = { frequency: frequency.value, hour, minute, timezone: zone.value.trim() };
        if (value.frequency === "weekly") value.weekday = Number(weekday.value);
        else value.day = Number(day.value);
        if (value.frequency === "yearly") value.month = Number(month.value);
        return { ref: fs.root_ref, type, enabled: enabled.checked, timing: value, revision: plan?.revision || 0 };
      };
      let input = null,
        token = null;
      const step = (confirming) => {
        for (const node of [form, what, waits]) node.hidden = confirming;
        confirmation.hidden = !confirming;
        save.hidden = confirming;
        back.hidden = confirm.hidden = !confirming;
      };
      const cancel = button("Cancel", () => closeLayer(ui.layer), { class: "btrd-secondary" });
      const back = button("Back", () => step(false), { class: "btrd-secondary" });
      const save = button("Review", async () => {
        save.disabled = true;
        input = request();
        try {
          token = (await perform("maintenance_review", input)).token;
          confirmation.textContent = input.enabled
            ? name + " of " + fs.mountpoint + " will run by itself: " + scheduleWords(input) + " (" + input.timing.timezone + ")."
            : "The " + type + " schedule of " + fs.mountpoint + " will be off.";
          step(true);
          confirm.focus();
        } catch {
          // perform() has said why, in this dialog.
        } finally {
          save.disabled = false;
        }
      }, { class: "btrd-primary" });
      const confirm = button("Confirm schedule", async () => {
        confirm.disabled = true;
        try {
          await perform("maintenance_save", { ...input, token });
          if (stopped) return;
          closeLayer(ui.layer);
          message("Schedule saved.");
          applied = "";
          load({ quiet: true });
        } catch {
          confirm.disabled = false;
        }
      }, { class: "btrd-primary" });
      ui.foot.append(cancel, back, save, confirm);
      step(false);
    }
    async function renderMaintenance(surface) {
      pageHeading(
        surface,
        "Filesystem health and scrub",
        "Health and scrub of existing Btrfs filesystems.",
      );
      const epoch = renderEpoch;
      const health = await getHealth();
      const plans = await safeApi("maintenance_plans", {}, () => null);
      if (stopped || epoch !== renderEpoch) return;
      const schedules = health?.data?.maintenance_schedules?.schedules || [];
      maintPainters = [];
      for (const fs of inventory.filesystems || []) {
        const card = el("section", undefined, { class: "btrd-card" });
        const unread = isUnread(fs);
        const diag = unread ? null : diagnosticsOfFilesystem(fs);
        const state = unread
          ? "unknown"
          : worstHealth(
              fs,
              diag && ["healthy", "warning", "error", "unknown"].includes(diag.health)
                ? diag.health
                : "unknown",
            );
        const head = el("div", undefined, { class: "btrd-maint-head" });
        head.append(el("h3", fs.mountpoint), healthBadge(state, unread));
        const capacity = diagnosticsCapacity(diag);
        if (capacity) {
          const cap = el("span", capacityText(capacity), "btrd-maint-capacity");
          cap.title = capacityTitle(capacity);
          head.append(cap);
        }
        card.append(head);
        if (unread) card.append(el("p", notChecked(), "btrd-muted"));
        else if (!diag || state === "unknown")
          card.append(el("p", "Filesystem health is unknown.", "btrd-muted"));
        if (!unread && diag && Array.isArray(diag.warnings) && diag.warnings.length) {
          const ul = el("ul", undefined, { class: "btrd-warning-list" });
          for (const warning of diag.warnings) ul.append(el("li", warning));
          card.append(ul);
        }
        const buttons = el("div", undefined, { class: "btrd-buttons" });
        for (const action of ["status", "start", "resume", "cancel"]) {
          const label = "Scrub " + action;
          const node = button(label, () => {
            if (action === "status") {
              perform("diagnostics", { ref: fs.root_ref })
                .then((result) => {
                  if (stopped) return;
                  openScrubStatusDialog(fs, result);
                })
                .catch(() => {});
            } else {
              selected = {
                name: fs.mountpoint,
                ref: fs.root_ref,
                ro: Boolean(fs.ro),
                kind: "filesystem",
              };
              reviewAction("scrub-" + action, {}, selected);
            }
          });
          const cancelRefusal = action === "cancel" ? scrubCancelRefusal(diag) : "";
          const foreign = cancelRefusal === FOREIGN_SCRUB;
          node.disabled =
            unread ||
            foreign ||
            (action !== "status" &&
              !(
                inventory.capabilities &&
                inventory.capabilities["scrub-" + action] &&
                inventory.capabilities["scrub-" + action].available
              ));
          const held = action === "start" || action === "resume" ? viewOnly(fs.fsid) : "";
          if (held && !unread) node.disabled = true;
          if (unread) node.title = notChecked();
          else if (held) node.title = held;
          else if (foreign) node.title = cancelRefusal;
          else if (node.disabled) {
            node.title =
              (inventory.capabilities &&
                inventory.capabilities["scrub-" + action] &&
                inventory.capabilities["scrub-" + action].reason) ||
              "Not available on this server";
          } else if (cancelRefusal) {
            node.disabled = true;
            node.title = cancelRefusal;
          } else if (action === "resume" && scrubResumeRefusal(diag)) {
            node.disabled = true;
            node.title = scrubResumeRefusal(diag);
          }
          buttons.append(node);
        }
        card.append(buttons);
        // The reason of a disabled button in view, not only in its tooltip.
        if (!unread)
          for (const node of buttons.children)
            if (node.disabled) card.append(el("p", node.textContent + ": " + node.title, "btrd-muted"));
        card.append(runNode(fs, "scrub", plans), scheduleRow(fs, "scrub", plans, unread));
        const balSection = el("div", undefined, { class: "btrd-balance-section" });
        let shown = "";
        const paintBalance = () => {
          const kept = liveBalance.get(fs.root_ref?.fsid);
          // A newer disk check replaces an answer that no job keeps fresh.
          const live = kept && (balanceJobs.has(fs.root_ref?.fsid) || kept.checked === fs.checked_at) ? kept.status : null;
          const bal = balanceViewState(fs, unread, live ? { ...(diag || {}), balance: live } : diag);
          const next = JSON.stringify(bal);
          if (next === shown) return;
          shown = next;
          const focused = balSection.contains(doc.activeElement) ? doc.activeElement.textContent : null;
          const balHead = el("div", undefined, { class: "btrd-balance-subhead" });
          balHead.append(
            el("h4", "Balance"),
            el("span", bal.pill, {
              class: "btrd-device-pill",
              "data-severity": bal.severity,
            }),
          );
          const balText = el("p", bal.text, "btrd-muted");
          const balButtons = el("div", undefined, { class: "btrd-buttons" });
          const balDefs = [
            { action: "status", label: "Balance status", enabled: bal.canStatus, primary: false },
            { action: "start", label: "Balance start…", enabled: bal.canStart, primary: bal.state === "idle" && bal.canStart },
            { action: "pause", label: "Balance pause", enabled: bal.canPause, primary: false },
            { action: "resume", label: "Balance resume", enabled: bal.canResume, primary: false },
            { action: "cancel", label: "Balance cancel", enabled: bal.canCancel, primary: false },
          ];
          for (const def of balDefs) {
            const node = button(
              def.label,
              async () => {
                if (def.action === "status") {
                  node.disabled = true;
                  try {
                    const result = await perform("balance_status", { ref: fs.root_ref });
                    if (stopped) return;
                    openBalanceStatusDialog(fs, result);
                  } catch {
                    // perform() displays the error
                  } finally {
                    if (!stopped && node.isConnected) node.disabled = !bal.canStatus;
                  }
                } else if (def.action === "start") {
                  openBalanceStartDialog(fs, diag, schedules);
                } else {
                  selected = {
                    name: fs.mountpoint,
                    ref: fs.root_ref,
                    ro: Boolean(fs.ro),
                    kind: "filesystem",
                  };
                  reviewAction("balance-" + def.action, {}, selected);
                }
              },
              def.primary ? { class: "btrd-primary" } : {},
            );
            const held = def.action === "start" || def.action === "resume" ? viewOnly(fs.fsid) : "";
            node.disabled = !def.enabled || Boolean(held);
            if (node.disabled && (held || bal.reasons[def.action])) {
              node.title = held || bal.reasons[def.action];
            }
            balButtons.append(node);
          }
          // A phone has no hover: say why a button is disabled unless the pill or the text above already does.
          const stated = [bal.text, "Balance is paused", "Balance is running", "Cancellation requested", "No active Director balance"];
          const why = ["idle", "running", "paused"].includes(bal.state)
            ? [...new Set(balDefs.filter((def) => !def.enabled).map((def) => bal.reasons[def.action]))]
                .filter((reason) => reason && !stated.includes(reason))
            : [];
          balSection.replaceChildren(balHead, balText);
          if (bal.chunks) balSection.append(chunkBar(bal.chunks, bal.state));
          const advice = unread ? null : adviceNode(diag);
          if (advice) balSection.append(advice);
          balSection.append(balButtons);
          if (why.length) balSection.append(el("p", why.join(" · "), "btrd-muted"));
          if (focused !== null)
            [...balButtons.children].find((node) => node.textContent === focused)?.focus();
        };
        paintBalance();
        if (!unread && fs.root_ref?.fsid)
          balanceCards.set(fs.root_ref.fsid, {
            ref: fs.root_ref,
            paint: paintBalance,
            checked: fs.checked_at,
            active: balanceViewState(fs, unread, diag).state.match(/^(running|paused|external)$/) !== null,
          });
        card.append(balSection, runNode(fs, "balance", plans), scheduleRow(fs, "balance", plans, unread));
        surface.append(card);
      }
      const orphans = unmountedSchedules(plans);
      if (orphans) surface.append(orphans);
      if (balanceWatch === null) watchBalance();
      const history = (health?.data?.maintenance_history || []).filter(
        (entry) => entry && typeof entry === "object",
      );
      const historyCard = el("section", undefined, { class: "btrd-card" });
      historyCard.append(el("h3", "Maintenance transitions"));
      if (health?.data?.maintenance_history_warning)
        historyCard.append(el("p", health.data.maintenance_history_warning, "btrd-error"));
      if (!health?.loaded || health?.error)
        historyCard.append(el("p", "Maintenance history is unavailable until health is loaded.", "btrd-muted"));
      else if (!history.length)
        historyCard.append(el("p", "No recorded transitions yet. This is not a complete native scrub/TRIM history.", "btrd-muted"));
      else {
        const list = el("ul", undefined, { class: "btrd-warning-list btrd-maint-history" });
        for (const entry of history.slice(0, 20)) {
          const when = entry.time ? dateTime(entry.time) : "Time unknown";
          const reasons = Array.isArray(entry.reasons) && entry.reasons.length
            ? " · " + entry.reasons.join("; ")
            : " · recovered";
          const line = el("li", when + " · " + (entry.label || entry.group || "Storage") + " · " + (entry.severity || "unknown") + reasons);
          line.dataset.severity = entry.severity || "unknown";
          list.append(line);
        }
        historyCard.append(list);
      }
      surface.append(historyCard);
      watchBalance(0);
    }
    // ---------- Devices & Health ----------
    const CAPABILITY_LABELS = {
      compression: "Compression",
      quota: "Quota",
      scrub: "Scrub",
      balance: "Balance",
      "device-add": "Device add",
      "device-remove": "Device remove",
      "device-replace": "Device replace",
      "device-resize": "Device resize",
      defrag: "Defrag",
      recompress: "Recompress",
      "send-v2": "Send v2",
      squota: "Simple quotas",
      rollback: "Rollback",
    };
    const DEVICE_ERROR_LABELS = ["write", "read", "flush", "corruption", "generation"];
    const UNSIGNED_INT = /^(?:0|[1-9][0-9]*)$/;
    function statusPill(text, severity) {
      const pill = el("span", text, { class: "btrd-device-pill" });
      pill.dataset.severity = severity;
      return pill;
    }
    function safeBytesNode(value) {
      if (typeof value === "string" && UNSIGNED_INT.test(value)) return bytesNode(value);
      if (typeof value === "number" && Number.isFinite(value) && value >= 0 && Number.isInteger(value))
        return bytesNode(String(value));
      return el("span", "—");
    }
    // No disk behind the member: the kernel says so, or only its state does because the disk was pulled.
    function deviceMissing(device) {
      return device?.missing === true || device?.state === "missing";
    }
    function deviceStateInfo(device) {
      if (deviceMissing(device)) return { state: "missing", severity: "error" };
      const raw = typeof device?.state === "string" ? device.state : "unknown";
      const state = ["online", "error", "missing", "unknown"].includes(raw) ? raw : "unknown";
      const severity = state === "online" ? "ok" : state === "unknown" ? "unknown" : "error";
      return { state, severity };
    }
    function devicesHealthErrorsText(device) {
      const stats =
        device && typeof device.stats === "object" && device.stats !== null && !Array.isArray(device.stats)
          ? device.stats
          : null;
      const list = Array.isArray(device?.errors) && device.errors.length === 5 ? device.errors : null;
      if (!stats && !list) return "Errors unavailable";
      const nonzero = [];
      for (let i = 0; i < DEVICE_ERROR_LABELS.length; i++) {
        const label = DEVICE_ERROR_LABELS[i];
        const value = stats ? stats[label] : list[i];
        const str =
          typeof value === "string"
            ? value
            : typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0
              ? String(value)
              : "";
        if (!UNSIGNED_INT.test(str)) return "Errors unavailable";
        if (str !== "0") nonzero.push(label + " " + str);
      }
      return nonzero.length ? nonzero.join(" · ") : "No errors";
    }
    function deviceMediaText(device) {
      if (device?.rotation === "hdd") return "HDD";
      if (device?.rotation === "ssd") return "SSD";
      return "Unknown";
    }
    function profileLevelInfo(row) {
      if (row?.space_level === "critical") return { label: "Critical", severity: "error" };
      if (row?.space_level === "warning") return { label: "Warning", severity: "warning" };
      return { label: "OK", severity: "ok" };
    }
    function devicesFsIdentity(fs, index) {
      return String(index) + "\0" + String(fs?.fsid || "") + "\0" + String(fs?.mountpoint || "");
    }
    function devicesFsHealthState(fs, resolvedDiag = null) {
      if (!fs || isUnread(fs)) return "unknown";
      const diag =
        resolvedDiag && typeof resolvedDiag === "object" && !resolvedDiag.error
          ? resolvedDiag
          : diagnosticsOfFilesystem(fs);
      if (diag && ["healthy", "warning", "error", "unknown"].includes(diag.health))
        return worstHealth(fs, diag.health);
      return fsHealth(fs);
    }
    async function resolveFilesystemDiagnostics(fs, key) {
      if (!fs || isUnread(fs)) return { status: "not_checked", data: null };
      const stored = diagnosticsOfFilesystem(fs);
      if (stored && typeof stored === "object" && !stored.error && Array.isArray(stored.devices)) {
        return { status: "ok", data: stored };
      }
      const cache = devicesDiagCache;
      if (cache.has(key)) {
        const existing = cache.get(key);
        return existing && typeof existing.then === "function" ? await existing : existing;
      }
      if (!fs.root_ref) return { status: "unavailable", data: null };
      const pending = (async () => {
        try {
          const result = await api("diagnostics", { ref: fs.root_ref });
          const entry =
            result && typeof result === "object" && !result.error && Array.isArray(result.devices)
              ? { status: "ok", data: result }
              : { status: "unavailable", data: null };
          if (devicesDiagCache === cache) cache.set(key, entry);
          return entry;
        } catch (error) {
          const entry =
            error && error.code === "NOT_CHECKED"
              ? { status: "not_checked", data: null }
              : { status: "unavailable", data: null };
          if (devicesDiagCache === cache) cache.set(key, entry);
          return entry;
        }
      })();
      cache.set(key, pending);
      return await pending;
    }
    const DEVICE_NOTES = {
      "device-add":
        "The new device joins the filesystem empty. Run a Balance afterwards to spread the existing data over it. Only a blank disk is accepted: no known signature, and samples of it must be zero.",
      "device-remove":
        "Btrfs moves all data of this device to the others before it lets it go. Cancel removal keeps the device. " +
        "This can take days. Until it ends, snapshots, replication, balance and scrub on this filesystem wait. Stopping the array cancels it.",
      "device-replace":
        "Btrfs copies the device while the filesystem stays in use. Cancel replace stops the copy and keeps the old device. " +
        "This can take days. Until it ends, snapshots, replication, balance and scrub on this filesystem wait. Stopping the array cancels it.",
      "device-resize":
        "Shrinking moves data away from the cut area; Cancel shrink keeps the old size. It can take days, and until it ends " +
        "snapshots, replication, balance and scrub on this filesystem wait. Stopping the array cancels it. Growing is immediate.",
      "replace-cancel":
        "The copy stops and the old device stays in the filesystem. The new disk is no longer blank afterwards.",
    };
    const CANCEL_NOTES = {
      replace: DEVICE_NOTES["replace-cancel"],
      remove: "The removal stops and the device stays in the filesystem. Data already moved stays where it is now.",
      resize: "The shrink stops and the device keeps its old size.",
    };
    /** Form, Review and Confirm of one device operation. */
    function openDeviceDialog(fs, action, dev, candidates = [], operation = "replace") {
      const cancelling = action === "replace-cancel";
      const title = cancelling ? CANCEL_TITLES[operation] : DEVICE_TITLES[action];
      const note = cancelling ? CANCEL_NOTES[operation] : DEVICE_NOTES[action];
      const ui = openActionDialog(title + " — " + fs.mountpoint);
      const form = el("form", undefined, { class: "btrd-form btrd-device-form" });
      form.addEventListener("submit", (event) => event.preventDefault());
      const errLine = el("p", "", { class: "btrd-error", role: "alert" });
      errLine.hidden = true;
      let select = null;
      let size = null;
      let whole = null;
      if (dev) form.append(el("p", memberName(dev), "btrd-devices-mono"));
      if (action === "device-add" || action === "device-replace") {
        const field = el("div", undefined, { class: "btrd-field" });
        select = el("select", undefined, { id: "btrd-device-target", name: "device" });
        const free = candidates.filter((row) => !row.refusals.length);
        select.append(el("option", free.length ? "Choose a device" : "No unused device found", { value: "" }));
        for (const row of candidates) {
          const option = el(
            "option",
            deviceName(row) + (row.refusals.length ? " — " + row.refusals.join("; ") : ""),
            { value: row.name },
          );
          option.disabled = row.refusals.length > 0;
          select.append(option);
        }
        field.append(el("label", "New device", { for: "btrd-device-target" }), select);
        form.append(field);
      }
      if (action === "device-resize") {
        const field = el("div", undefined, { class: "btrd-field" });
        size = el("input", undefined, {
          id: "btrd-device-size",
          type: "number",
          min: "0.25",
          step: "any",
          value: String(Math.floor((Number(dev.total_bytes) / 2 ** 30) * 100) / 100),
          class: "btrd-devices-mono",
        });
        field.append(el("label", "New size, GiB", { for: "btrd-device-size" }), size);
        const wrap = el("label", undefined, { class: "btrd-balance-check" });
        whole = el("input", undefined, { type: "checkbox", name: "max" });
        whole.addEventListener("change", () => (size.disabled = whole.checked));
        wrap.append(whole, el("span", "Use the whole device"));
        form.append(field, wrap);
      }
      form.append(el("div", note, { class: "btrd-callout btrd-balance-info" }), errLine);
      const reviewBox = el("div", undefined, { class: "btrd-review-box" });
      reviewBox.hidden = true;
      ui.body.append(form, reviewBox);
      const input = () => {
        const chosen = {};
        if (cancelling && operation !== "replace") chosen.operation = operation;
        if (dev) chosen.devid = String(dev.devid);
        if (select) {
          if (!select.value) return { error: "Choose the new device." };
          chosen.device = select.value;
        }
        if (size) {
          const gib = Number(size.value);
          if (!whole.checked && !(gib >= 0.25)) return { error: "Enter a size of at least 0.25 GiB." };
          // As the server judges it: an unknown current size counts as shrinking.
          if (gatedShrink(action) && !whole.checked && !(Math.floor(gib * 2 ** 30) >= Number(dev.total_bytes)))
            return { error: MODE_SHRINK };
          chosen.size = whole.checked ? "max" : String(Math.floor(gib * 2 ** 30));
        }
        return { chosen };
      };
      let reviewed = null;
      let typed = null;
      const stage = (confirming) => {
        form.hidden = confirming;
        reviewBox.hidden = !confirming;
        cancelBtn.hidden = confirming;
        reviewBtn.hidden = confirming;
        reviewBtn.disabled = false;
        backBtn.hidden = !confirming;
        confirmBtn.hidden = !confirming;
        confirmBtn.disabled = false;
      };
      const cancelBtn = button("Cancel", () => closeLayer(ui.layer), { class: "btrd-secondary" });
      const backBtn = button(
        "Back",
        () => {
          reviewed = null;
          dialogError(ui.dialog, "");
          reviewBox.replaceChildren();
          stage(false);
        },
        { class: "btrd-secondary" },
      );
      const confirmBtn = button(
        cancelling ? "Confirm & " + title.toLowerCase() : "Confirm",
        async () => {
          if (!reviewed) return;
          confirmBtn.disabled = true;
          dialogError(ui.dialog, "");
          try {
            const result = await perform("execute", {
              token: reviewed.token,
              action,
              payload: reviewed.request,
              ...(typed ? { confirm: typed.value.trim() } : {}),
            });
            if (stopped || !ui.layer.isConnected) return;
            closeLayer(ui.layer);
            message(result && result.job ? "Queued: " + result.job.id : "Operation recorded");
            await load();
          } catch {
            // A used or stale token needs Back and a new Review.
          }
        },
        { class: "btrd-primary", "data-confirm": true },
      );
      const reviewBtn = button(
        "Review",
        async () => {
          errLine.hidden = true;
          dialogError(ui.dialog, "");
          const { chosen, error } = input();
          if (error) {
            errLine.textContent = error;
            errLine.hidden = false;
            return;
          }
          reviewBtn.disabled = true;
          const request = { action, ref: fs.root_ref };
          if (Object.keys(chosen).length) request.device = chosen;
          try {
            const answer = await perform("review", request);
            if (stopped || !ui.layer.isConnected) return;
            reviewed = { token: answer.token, request };
            const block = el("div", undefined, { class: "btrd-confirmation" });
            block.append(balanceReviewHead(el("h4", "Review " + title)));
            const list = el("dl", undefined, { class: "btrd-properties btrd-confirmation-values" });
            kv(list, deviceRows(action, answer.summary || {}));
            block.append(list, el("div", note, { class: "btrd-callout btrd-balance-info" }));
            const target = answer.summary?.device;
            typed = null;
            let want = "";
            if (target) {
              // The server compares the same text again before it queues the job.
              want = target.serial ? target.serial.slice(-4) : stableName(target) || "";
              typed = el("input", undefined, {
                id: "btrd-device-confirm",
                name: "confirm",
                type: "text",
                autocomplete: "off",
                class: "btrd-devices-mono",
              });
              typed.addEventListener("input", () => {
                confirmBtn.disabled = typed.value.trim().toLowerCase() !== want.toLowerCase();
              });
              const field = el("div", undefined, { class: "btrd-field" });
              field.append(
                el(
                  "label",
                  target.serial
                    ? "Type the last 4 characters of the serial number of the new disk"
                    : "Type the stable name of the new disk: " + want,
                  { for: "btrd-device-confirm" },
                ),
                typed,
              );
              block.append(field);
            }
            reviewBox.replaceChildren(block);
            stage(true);
            if (typed) confirmBtn.disabled = true;
          } catch {
            if (!stopped && ui.layer.isConnected) reviewBtn.disabled = false;
          }
        },
        { class: "btrd-primary" },
      );
      stage(false);
      ui.foot.append(cancelBtn, backBtn, reviewBtn, confirmBtn);
    }
    const replaceActive = (replace) => replace?.state === "running" || replace?.state === "suspended";
    const replaceProgress = (replace) =>
      "Replace " +
      replace.state +
      ": " +
      (Number(replace.progress_1000) / 10).toFixed(1) +
      "% · write errors " +
      replace.write_errors;
    /** A running replace is re-read until it ends; the page stays usable meanwhile. */
    function followReplace(fs, line, generation) {
      win.setTimeout(async () => {
        if (stopped || generation !== renderEpoch || !line.isConnected) return;
        const answer = hidden() ? undefined : await safeApi("device_options", { ref: fs.root_ref }, null);
        if (stopped || generation !== renderEpoch || !line.isConnected) return;
        if (answer && !answer.busy && !replaceActive(answer.replace)) {
          await load();
          return;
        }
        if (replaceActive(answer?.replace)) line.textContent = replaceProgress(answer.replace);
        followReplace(fs, line, generation);
      }, jobsPoll);
    }
    /** Device actions of the chosen filesystem, added to the Devices card once the server has said what is allowed. */
    async function appendDeviceOperations(card, fs, devices, generation) {
      const features = ["device-add", "device-remove", "device-replace", "device-resize"];
      const able = (name) => inventory?.capabilities?.[name]?.available === true;
      if (!features.some(able) || !fs.root_ref) return;
      const answer = await safeApi("device_options", { ref: fs.root_ref }, (error) => ({
        error: describeCode(error?.message || String(error)),
      }));
      if (stopped || generation !== renderEpoch || !answer) return;
      const bar = el("div", undefined, { class: "btrd-device-actions" });
      card.querySelector("h3").after(bar);
      if (answer.error) {
        bar.append(el("p", answer.error, "btrd-muted"));
        return;
      }
      if (answer.managed) {
        bar.append(el("div", answer.managed, { class: "btrd-callout btrd-balance-info" }));
        return;
      }
      const running = replaceActive(answer.replace);
      if (running) {
        const callout = el("div", undefined, { class: "btrd-callout btrd-callout-warning btrd-device-replace" });
        const line = el("span", replaceProgress(answer.replace));
        callout.append(line);
        if (answer.job_id)
          callout.append(
            button("Cancel replace", () => openDeviceDialog(fs, "replace-cancel", null), {
              class: "btrd-secondary",
              "data-device-action": "replace-cancel",
            }),
          );
        else callout.append(el("span", "Started outside BTRFS Director."));
        bar.append(callout);
        followReplace(fs, line, generation);
      }
      const busy = answer.busy;
      if (busy) {
        const callout = el("div", undefined, { class: "btrd-callout btrd-callout-warning btrd-device-busy" });
        const line = el(
          "span",
          "Btrfs is " + (busy.operation === "remove" ? "removing a device. " : "resizing a device. ") + DEVICE_WAITS,
        );
        callout.append(line);
        if (busy.job_id)
          callout.append(
            button(CANCEL_TITLES[busy.operation], () => openDeviceDialog(fs, "replace-cancel", null, [], busy.operation), {
              class: "btrd-secondary",
              "data-device-action": busy.operation + "-cancel",
            }),
          );
        else callout.append(el("span", "Started outside BTRFS Director."));
        bar.append(callout);
        followReplace(fs, line, generation);
      }
      const action = (name, label, dev) => {
        const member = dev && { ...dev, ...answer.members?.[dev.devid] };
        const control = button(label, () => openDeviceDialog(fs, name, member, answer.candidates || []), {
          class: "btrd-secondary",
          "data-device-action": name,
        });
        const blocked = name === "device-resize" ? "" : (dev && answer.blocked?.[dev.devid]) || "";
        const held = viewOnly(fs.fsid);
        control.disabled = running || !!busy || !able(name) || !!blocked || !!held || gated(name);
        if (held) control.title = held;
        else if (!able(name)) control.title = inventory?.capabilities?.[name]?.reason || "";
        else if (blocked) control.title = blocked;
        else if (gated(name)) control.title = NEEDS_MODE;
        return control;
      };
      bar.append(action("device-add", "Add device…", null));
      if (["device-add", "device-remove", "device-replace"].some(gated) || gatedShrink("device-resize"))
        bar.append(modeNote("add, remove, replace or shrink devices"));
      const rows = card.querySelectorAll("tbody tr");
      if (!rows.length) return;
      card.querySelector("thead tr").append(el("th", "Actions"));
      devices.forEach((dev, index) => {
        const cell = el("td", undefined, { class: "btrd-device-row-actions" });
        const controls = el("div", undefined, { class: "btrd-device-row-buttons" });
        controls.append(action("device-replace", "Replace…", dev));
        if (!deviceMissing(dev)) controls.append(action("device-resize", "Resize…", dev));
        controls.append(action("device-remove", "Remove…", dev));
        cell.append(controls);
        if (answer.blocked?.[dev.devid])
          card.append(el("p", "Device " + dev.devid + ": " + answer.blocked[dev.devid], "btrd-muted btrd-device-blocked"));
        rows[index]?.append(cell);
        const known = answer.members?.[dev.devid];
        const label = known && [known.model, serialName(known), stableName(known)].filter(Boolean).join(" · ");
        if (label) rows[index]?.querySelector("td")?.append(el("div", label, "btrd-device-identity btrd-muted"));
      });
    }
    async function renderDevicesHealth(surface) {
      const generation = renderEpoch;
      pageHeading(
        surface,
        "Devices & Health",
        "Filesystem health, platform capabilities, block devices and allocation profiles.",
      );
      const filesystems = (inventory && inventory.filesystems) || [];
      if (!filesystems.length) {
        const empty = el("section", undefined, { class: "btrd-card btrd-devices-empty" });
        empty.append(el("p", "No mounted Btrfs filesystems were found.", "btrd-muted"));
        surface.append(empty);
        return;
      }
      let currentIndex = filesystems.findIndex(
        (fs, index) => devicesFsIdentity(fs, index) === devicesFsKey,
      );
      if (currentIndex < 0) currentIndex = 0;
      const currentFs = filesystems[currentIndex];
      const currentKey = devicesFsIdentity(currentFs, currentIndex);
      devicesFsKey = currentKey;

      const fsBar = el("nav", undefined, {
        class: "btrd-pools btrd-devices-pools",
        "aria-label": "Filesystems",
      });
      const chipDots = new Map();
      filesystems.forEach((fs, index) => {
        const key = devicesFsIdentity(fs, index);
        const cached = devicesDiagCache.get(key);
        const cachedDiag = cached && cached.status === "ok" ? cached.data : null;
        const state = devicesFsHealthState(fs, cachedDiag);
        const chip = button(
          "",
          () => {
            devicesFsKey = key;
            devicesPendingFocus = null;
            keepFocus(() => render());
          },
          {
            class: "btrd-pool-button",
            "data-devices-fs": fs.mountpoint || "",
            "data-devices-fs-index": String(index),
            "aria-pressed": String(index === currentIndex),
          },
        );
        const dot = el("span", undefined, { class: "btrd-status-dot", "aria-hidden": "true" });
        dot.dataset.severity = healthSeverity(state);
        chipDots.set(index, dot);
        chip.append(dot, el("span", fs.mountpoint || "Filesystem", "btrd-pool-name"));
        fsBar.append(chip);
      });
      const tabs = el("nav", undefined, {
        class: "btrd-tabs btrd-devices-tabs",
        "aria-label": "Devices & Health tabs",
      });
      for (const [key, label] of [
        ["health", "Health & integrity"],
        ["devices", "Devices & profiles"],
      ]) {
        const control = button(label, () => {
          devicesTab = key;
          devicesPendingFocus = null;
          keepFocus(() => render());
        }, {
          "data-devices-tab": key,
          "aria-pressed": String(devicesTab === key),
        });
        tabs.append(control);
      }
      const panel = el("div", undefined, {
        class: "btrd-devices-panel",
        "data-devices-panel": devicesTab,
      });
      surface.append(fsBar, tabs, panel);

      const resolved = await resolveFilesystemDiagnostics(currentFs, currentKey);
      if (generation !== renderEpoch || stopped) {
        devicesPendingFocus = null;
        return;
      }
      const diag = resolved.status === "ok" ? resolved.data : null;
      const activeDot = chipDots.get(currentIndex);
      if (activeDot) {
        activeDot.dataset.severity = healthSeverity(devicesFsHealthState(currentFs, diag));
      }

      const raidWarnings = Array.isArray(diag?.profile_warnings)
        ? diag.profile_warnings.filter((w) => typeof w === "string" && w.trim() !== "")
        : [];
      const appendRaidWarnings = (host) => {
        if (!raidWarnings.length) return;
        const callout = el("section", undefined, {
          class: "btrd-callout btrd-callout-warning btrd-raid-warning",
          role: "alert",
        });
        for (const text of raidWarnings) callout.append(el("p", text));
        host.append(callout);
      };

      const appendStateNotice = (host, includeUnavailableCards = true) => {
        if (resolved.status === "not_checked") {
          if (includeUnavailableCards) {
            const box = el("section", undefined, { class: "btrd-card" });
            box.append(el("p", notChecked(), "btrd-muted"));
            host.append(box);
          }
          return true;
        }
        if (resolved.status === "unavailable" || !diag) {
          if (includeUnavailableCards) {
            const box = el("section", undefined, { class: "btrd-card" });
            box.append(
              el(
                "p",
                "Diagnostics are unavailable for this filesystem. Run Refresh to try again.",
                "btrd-error",
              ),
            );
            host.append(box);
          }
          return true;
        }
        if (diag.complete === false) {
          const note = el("section", undefined, {
            class: "btrd-callout btrd-callout-warning btrd-incomplete-notice",
          });
          note.append(
            el(
              "p",
              "Some device or platform evidence is unavailable. Values stay unknown until the next successful check.",
            ),
          );
          host.append(note);
        }
        return false;
      };

      if (devicesTab === "health") {
        const topGrid = el("div", undefined, { class: "btrd-devices-grid" });
        const healthCard = el("section", undefined, { class: "btrd-card btrd-devices-health-card" });
        healthCard.append(el("h3", "Filesystem health"));
        const fsList = el("ul", undefined, { class: "btrd-devices-fs-list" });
        filesystems.forEach((fs, index) => {
          const li = el("li", undefined, { class: "btrd-devices-fs-row" });
          const unread = isUnread(fs);
          const key = devicesFsIdentity(fs, index);
          const cached = devicesDiagCache.get(key);
          const rowDiag =
            index === currentIndex
              ? diag
              : cached && cached.status === "ok"
                ? cached.data
                : null;
          const state = devicesFsHealthState(fs, rowDiag);
          const meta = el("div", undefined, { class: "btrd-devices-fs-meta" });
          meta.append(healthBadge(state, unread), el("strong", fs.mountpoint || "Filesystem"));
          const sub = unread
            ? el("span", notChecked(), "btrd-muted")
            : el(
                "span",
                fs.health_checked_at
                  ? "Health and space as of " + dateTime(fs.health_checked_at)
                  : fs.checked_at ? "Checked " + dateTime(fs.checked_at) : "Checked",
                "btrd-muted",
              );
          meta.append(sub);
          li.append(meta);
          if (!unread) {
            li.append(
              button(
                "Open Scrub & Space",
                () => {
                  devicesPendingFocus = null;
                  view = "Maintenance";
                  render();
                },
                { class: "btrd-secondary btrd-devices-scrub-link" },
              ),
            );
          }
          fsList.append(li);
        });
        healthCard.append(fsList);

        const platformKnown =
          diag?.platform &&
          diag.platform.known === true &&
          typeof diag.platform.kernel === "string" &&
          diag.platform.kernel.trim() !== "" &&
          typeof diag.platform.btrfs_progs === "string" &&
          diag.platform.btrfs_progs.trim() !== "";
        const platformCard = el("section", undefined, { class: "btrd-card btrd-devices-platform-card" });
        platformCard.append(el("h3", "Platform"));
        if (resolved.status === "not_checked") {
          platformCard.append(el("p", notChecked(), "btrd-muted"));
        } else if (resolved.status === "unavailable" || !diag) {
          platformCard.append(
            el(
              "p",
              "Diagnostics are unavailable for this filesystem. Run Refresh to try again.",
              "btrd-error",
            ),
          );
        } else if (platformKnown) {
          const dl = el("dl", undefined, { class: "btrd-settings-facts" });
          dl.append(
            el("dt", "Kernel"),
            el("dd", diag.platform.kernel.trim()),
            el("dt", "btrfs-progs"),
            el("dd", diag.platform.btrfs_progs.trim()),
          );
          platformCard.append(dl);
        } else {
          platformCard.append(
            el(
              "p",
              "Platform versions are unavailable, so capability checks stay unavailable.",
              "btrd-muted",
            ),
          );
        }
        topGrid.append(healthCard, platformCard);
        panel.append(topGrid);

        if (appendStateNotice(panel, false)) {
          devicesPendingFocus = null;
          return;
        }
        appendRaidWarnings(panel);

        const warningsCard = el("section", undefined, { class: "btrd-card btrd-devices-warnings-card" });
        warningsCard.append(el("h3", "Warnings"));
        const raidSet = new Set(raidWarnings);
        const warnings = Array.isArray(diag.warnings)
          ? diag.warnings.filter(
              (w) => typeof w === "string" && w.trim() !== "" && !raidSet.has(w),
            )
          : [];
        if (warnings.length) {
          const ul = el("ul", undefined, { class: "btrd-warning-list" });
          for (const warning of warnings) ul.append(el("li", warning));
          warningsCard.append(ul);
        } else {
          warningsCard.append(
            el(
              "p",
              raidSet.size
                ? "No other active warnings for this filesystem."
                : "No active warnings for this filesystem.",
              "btrd-muted",
            ),
          );
        }
        if (typeof diag.checksum_note === "string" && diag.checksum_note.trim() !== "") {
          warningsCard.append(el("p", diag.checksum_note, "btrd-muted btrd-devices-note"));
        }
        panel.append(warningsCard);

        const nocowCard = el("section", undefined, { class: "btrd-card btrd-devices-nocow-card" });
        nocowCard.append(el("h3", "Checksums & NOCOW"));
        const isValidMountFlags = (obj) =>
          Boolean(
            obj &&
              typeof obj === "object" &&
              !Array.isArray(obj) &&
              typeof obj.nodatacow === "boolean" &&
              typeof obj.nodatasum === "boolean",
          );
        const nocowState = nocowProbeCache.get(currentKey) || null;
        const liveProbeFlags =
          nocowState?.status === "ok" &&
          nocowState.data &&
          typeof nocowState.data.mount_nodatacow === "boolean" &&
          typeof nocowState.data.mount_nodatasum === "boolean"
            ? {
                nodatacow: nocowState.data.mount_nodatacow,
                nodatasum: nocowState.data.mount_nodatasum,
              }
            : null;
        const mountFlags = liveProbeFlags
          ? liveProbeFlags
          : isValidMountFlags(currentFs.mount_flags)
            ? currentFs.mount_flags
            : isValidMountFlags(diag.nocow_mount)
              ? diag.nocow_mount
              : null;
        const mountNoCow = mountFlags ? mountFlags.nodatacow : null;
        const mountNoSum = mountFlags ? mountFlags.nodatasum : null;
        const nocowHead = el("div", undefined, { class: "btrd-nocow-head" });
        const mountPolicy = el("div", undefined, { class: "btrd-nocow-policy" });
        mountPolicy.append(
          el("strong", "Mount checksum policy: "),
          mountFlags === null
            ? statusPill("Unknown", "unknown")
            : mountNoCow
              ? statusPill("Mount nodatacow", "warning")
              : mountNoSum
                ? statusPill("Mount nodatasum", "warning")
                : statusPill("CoW & checksums active", "ok"),
        );
        const probeBtn = button(
          "Check NOCOW flags",
          () => {
            if (!currentFs.root_ref) return;
            const cache = nocowProbeCache;
            const existing = cache.get(currentKey);
            if (existing && existing.status === "loading") return;
            const triggerHadFocus =
              doc.activeElement &&
              doc.activeElement.getAttribute("data-devices-nocow-trigger") === "true";
            cache.set(currentKey, { status: "loading", data: null });
            keepFocus(() => render());
            const finishProbe = () => {
              if (
                !stopped &&
                view === "Devices" &&
                devicesTab === "health" &&
                devicesFsKey === currentKey
              ) {
                const active = doc.activeElement;
                const onTrigger =
                  active &&
                  active.getAttribute("data-devices-nocow-trigger") === "true";
                const focusLost =
                  !active || active === doc.body || active === doc.documentElement;
                if (onTrigger || (triggerHadFocus && focusLost)) {
                  devicesPendingFocus = currentKey;
                }
                keepFocus(() => render());
              }
            };
            api("nocow_probe", { ref: currentFs.root_ref, max_entries: 1000, max_depth: 8 })
              .then((res) => {
                if (nocowProbeCache !== cache) return;
                const valid =
                  res &&
                  typeof res === "object" &&
                  !Array.isArray(res) &&
                  typeof res.has_nocow === "boolean" &&
                  typeof res.mount_nodatacow === "boolean" &&
                  typeof res.mount_nodatasum === "boolean" &&
                  typeof res.root_nocow === "boolean" &&
                  typeof res.scanned_entries === "number" &&
                  Number.isInteger(res.scanned_entries) &&
                  res.scanned_entries >= 0 &&
                  typeof res.nocow_files === "number" &&
                  Number.isInteger(res.nocow_files) &&
                  res.nocow_files >= 0 &&
                  typeof res.nocow_dirs === "number" &&
                  Number.isInteger(res.nocow_dirs) &&
                  res.nocow_dirs >= 0 &&
                  typeof res.skipped_nested === "number" &&
                  Number.isInteger(res.skipped_nested) &&
                  res.skipped_nested >= 0 &&
                  typeof res.unreadable_entries === "number" &&
                  Number.isInteger(res.unreadable_entries) &&
                  res.unreadable_entries >= 0 &&
                  typeof res.truncated === "boolean";
                cache.set(
                  currentKey,
                  valid ? { status: "ok", data: res } : { status: "error", data: null },
                );
                finishProbe();
              })
              .catch(() => {
                if (nocowProbeCache !== cache) return;
                cache.set(currentKey, { status: "error", data: null });
                finishProbe();
              });
          },
          {
            class: "btrd-secondary",
            "data-devices-nocow-trigger": "true",
          },
        );
        probeBtn.disabled = Boolean(nocowState && nocowState.status === "loading");
        nocowHead.append(mountPolicy, probeBtn);
        nocowCard.append(
          nocowHead,
          el(
            "p",
            "Inspects up to 1,000 entries (depth 8) inside the selected filesystem without crossing into nested subvolumes or following symlinks.",
            "btrd-muted btrd-devices-note",
          ),
        );
        if (mountNoCow) {
          nocowCard.append(
            el(
              "p",
              "Filesystem mounted with nodatacow: new files skip copy-on-write, data checksums and compression.",
              "btrd-devices-note",
            ),
          );
        } else if (mountNoSum) {
          nocowCard.append(
            el(
              "p",
              "Filesystem mounted with nodatasum: new file data has no checksums and cannot be verified by scrub.",
              "btrd-devices-note",
            ),
          );
        }
        if (!nocowState) {
          nocowCard.append(
            el(
              "p",
              "No NOCOW scan has been run yet. Click “Check NOCOW flags” to inspect up to 1,000 entries on demand.",
              "btrd-muted btrd-devices-note",
            ),
          );
        } else if (nocowState.status === "loading") {
          nocowCard.append(
            el("p", "Checking NOCOW flags (bounded to 1,000 entries)…", {
              class: "btrd-muted btrd-devices-note",
              "aria-live": "polite",
            }),
          );
        } else if (nocowState.status === "error" || !nocowState.data) {
          const errRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
          errRow.append(
            statusPill("Unavailable", "error"),
            " NOCOW probe could not be completed for this filesystem. Refresh and try again.",
          );
          nocowCard.append(errRow);
        } else {
          const p = nocowState.data;
          const samples = (Array.isArray(p.samples) ? p.samples : [])
            .filter(
              (s) =>
                typeof s === "string" &&
                s.trim() !== "" &&
                !s.startsWith("/") &&
                !/[\x00-\x1f\x7f]/.test(s),
            )
            .slice(0, 20);
          const nestedNote =
            p.skipped_nested +
            " " +
            plural(p.skipped_nested, "nested subvolume", "nested subvolumes") +
            " skipped";
          const hasInodeNocow =
            p.root_nocow || p.nocow_files > 0 || p.nocow_dirs > 0;
          if (hasInodeNocow) {
            const box = el("div", undefined, {
              class: "btrd-callout btrd-callout-warning btrd-nocow-result",
              role: "alert",
            });
            const countsParts = [
              "Scanned " + p.scanned_entries + " entries",
              ...(p.root_nocow ? ["root directory has +C"] : []),
              p.nocow_files +
                " NOCOW " +
                plural(p.nocow_files, "file", "files"),
              p.nocow_dirs +
                " NOCOW " +
                plural(p.nocow_dirs, "directory", "directories"),
              nestedNote,
            ];
            box.append(
              el(
                "p",
                "NOCOW flag (+C) detected. Files created with NOCOW lack data checksums, cannot be verified or repaired by scrub, and do not use Btrfs compression.",
              ),
              el("p", countsParts.join(" · ")),
            );
            if (samples.length) {
              const ul = el("ul", undefined, { class: "btrd-nocow-samples" });
              for (const sample of samples) {
                const li = el("li");
                li.append(el("code", sample));
                ul.append(li);
              }
              box.append(ul);
            }
            nocowCard.append(box);
          } else if (p.mount_nodatacow) {
            const box = el("div", undefined, {
              class: "btrd-callout btrd-callout-warning btrd-nocow-result",
              role: "alert",
            });
            box.append(
              el(
                "p",
                "Mounted with nodatacow (no per-inode +C flags found in scanned entries). New files skip copy-on-write, data checksums and compression.",
              ),
              el("p", "Scanned " + p.scanned_entries + " entries · " + nestedNote),
            );
            nocowCard.append(box);
          } else if (p.mount_nodatasum) {
            const box = el("div", undefined, {
              class: "btrd-callout btrd-callout-warning btrd-nocow-result",
              role: "alert",
            });
            box.append(
              el(
                "p",
                "Mounted with nodatasum (CoW active, no per-inode +C flags found in scanned entries). New file data has no checksums and cannot be verified by scrub.",
              ),
              el("p", "Scanned " + p.scanned_entries + " entries · " + nestedNote),
            );
            nocowCard.append(box);
          } else if (p.unreadable_entries > 0) {
            const warnRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
            warnRow.append(
              statusPill("Scan incomplete", "warning"),
              " Scanned " +
                p.scanned_entries +
                " entries (" +
                nestedNote +
                "). No +C flags found in readable entries, but some entries could not be inspected.",
            );
            nocowCard.append(warnRow);
          } else if (p.truncated) {
            const warnRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
            warnRow.append(
              statusPill("Scan incomplete", "warning"),
              " Scanned " +
                p.scanned_entries +
                " entries (" +
                nestedNote +
                "). No +C flags found in scanned entries, but unchecked paths beyond the scan limit may still carry NOCOW flags.",
            );
            nocowCard.append(warnRow);
          } else {
            const cleanRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
            cleanRow.append(
              statusPill("No NOCOW flags found", "ok"),
              " Scanned " +
                p.scanned_entries +
                " entries (" +
                nestedNote +
                "). No +C flags or nodatasum mount options were detected.",
            );
            nocowCard.append(cleanRow);
          }
          if (p.unreadable_entries > 0) {
            const unreadRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
            unreadRow.append(
              statusPill("Unreadable entries", "warning"),
              " " +
                p.unreadable_entries +
                " " +
                plural(p.unreadable_entries, "entry", "entries") +
                " could not be inspected during the bounded probe.",
            );
            nocowCard.append(unreadRow);
          }
          if (p.truncated) {
            const truncRow = el("p", undefined, { class: "btrd-devices-note btrd-nocow-status" });
            const maxE =
              typeof p.max_entries === "number" && Number.isInteger(p.max_entries)
                ? p.max_entries
                : 1000;
            const maxD =
              typeof p.max_depth === "number" && Number.isInteger(p.max_depth)
                ? p.max_depth
                : 8;
            truncRow.append(
              statusPill("Scan limit reached", "warning"),
              " Bounded scan reached its limit (" +
                maxE +
                " entries / depth " +
                maxD +
                "); unchecked paths may also carry NOCOW flags.",
            );
            nocowCard.append(truncRow);
          }
        }
        panel.append(nocowCard);
        if (
          devicesPendingFocus === currentKey &&
          generation === renderEpoch &&
          !stopped
        ) {
          devicesPendingFocus = null;
          const trigger = panel.querySelector('[data-devices-nocow-trigger="true"]');
          if (trigger && !trigger.disabled) trigger.focus({ preventScroll: true });
        }

        const matrixCard = el("section", undefined, { class: "btrd-card btrd-devices-matrix-card" });
        matrixCard.append(el("h3", "Capability matrix"));
        const matrix =
          diag.capability_matrix &&
          typeof diag.capability_matrix === "object" &&
          !Array.isArray(diag.capability_matrix)
            ? diag.capability_matrix
            : null;
        const matrixKeys = matrix ? Object.keys(matrix) : [];
        if (!matrixKeys.length) {
          matrixCard.append(
            el(
              "p",
              platformKnown
                ? "Capability matrix is unavailable for this filesystem."
                : "Unavailable — Kernel version unavailable; btrfs-progs version unavailable",
              "btrd-muted",
            ),
          );
        } else {
          const wrap = el("div", undefined, { class: "btrd-table-wrap" });
          const table = el("table", undefined, {
            class: "btrd-table btrd-readable-table btrd-capability-table",
          });
          const thead = el("thead");
          const htr = el("tr");
          for (const title of ["Capability", "State", "Reason"]) htr.append(el("th", title));
          thead.append(htr);
          const tbody = el("tbody");
          for (const key of matrixKeys) {
            const row = matrix[key] && typeof matrix[key] === "object" ? matrix[key] : {};
            const tr = el("tr");
            const available = row.available === true;
            tr.append(el("td", CAPABILITY_LABELS[key] || key));
            const stateTd = el("td");
            stateTd.append(
              statusPill(available ? "Available" : "Unavailable", available ? "ok" : "unknown"),
            );
            tr.append(stateTd);
            const reason = available
              ? "—"
              : typeof row.reason === "string" && row.reason.trim() !== ""
                ? row.reason
                : "Unavailable";
            tr.append(el("td", reason));
            tbody.append(tr);
          }
          table.append(thead, tbody);
          wrap.append(table);
          matrixCard.append(wrap);
        }
        panel.append(matrixCard);
        return;
      }

      // Devices & profiles tab
      if (appendStateNotice(panel, true)) return;
      appendRaidWarnings(panel);

      const devicesCard = el("section", undefined, { class: "btrd-card btrd-devices-table-card" });
      devicesCard.append(el("h3", "Devices"));
      const devices = (Array.isArray(diag.devices) ? diag.devices : []).filter(
        (dev) => dev && typeof dev === "object",
      );
      if (!devices.length) {
        devicesCard.append(
          el(
            "p",
            "No devices were reported for this filesystem. Refresh and check that the filesystem is mounted.",
            "btrd-muted",
          ),
        );
      } else {
        const wrap = el("div", undefined, { class: "btrd-table-wrap" });
        const table = el("table", undefined, {
          class: "btrd-table btrd-readable-table btrd-devices-table",
        });
        const thead = el("thead");
        const htr = el("tr");
        for (const title of ["Device", "Path", "State", "Media", "Capacity", "Allocated", "Errors", "Serial"]) {
          htr.append(el("th", title));
        }
        thead.append(htr);
        const tbody = el("tbody");
        for (const dev of devices) {
          const tr = el("tr");
          const safePath =
            typeof dev.path === "string" && dev.path.startsWith("/dev/") && dev.path.length > 5
              ? dev.path
              : "—";
          const devIdText =
            typeof dev.devid === "string" && dev.devid.trim() !== ""
              ? dev.devid.trim()
              : typeof dev.devid === "number" && Number.isFinite(dev.devid)
                ? String(dev.devid)
                : "—";
          const { state, severity } = deviceStateInfo(dev);
          const statePill = statusPill(state, severity);
          const stateNode =
            typeof dev.kernel_state === "string" && dev.kernel_state.trim() !== ""
              ? tooltipWrap(statePill, "Kernel state: " + dev.kernel_state.trim())
              : statePill;
          const capTd = el("td");
          capTd.append(safeBytesNode(dev.total_bytes));
          const usedTd = el("td");
          if (deviceMissing(dev)) usedTd.textContent = "—";
          else usedTd.append(safeBytesNode(dev.used_bytes));
          // The second line of the same cell: a column of its own does not fit 1280 px.
          const unallocated = deviceMissing(dev) ? null : deviceUnallocated(dev);
          if (unallocated !== null) {
            const free = el("div", undefined, "btrd-muted btrd-device-free");
            free.append(safeBytesNode(String(unallocated)), " ", el("br"), "unallocated");
            usedTd.append(free);
          }
          const stateTd = el("td");
          stateTd.append(stateNode);
          const serial =
            typeof dev.serial === "string" && dev.serial.trim() !== ""
              ? dev.serial
              : "Not reported";
          tr.append(
            el("td", devIdText),
            el("td", safePath, "btrd-devices-mono"),
            stateTd,
            el("td", deviceMediaText(dev)),
            capTd,
            usedTd,
            el("td", devicesHealthErrorsText(dev)),
            el("td", serial, "btrd-devices-mono"),
          );
          tbody.append(tr);
        }
        table.append(thead, tbody);
        wrap.append(table);
        devicesCard.append(wrap);
        devicesCard.append(
          el(
            "p",
            "Error counters use the labels: write, read, flush, corruption, generation. A nonzero counter lists its value; zero counters show “No errors”.",
            "btrd-muted btrd-devices-note",
          ),
        );
        const counted = devices.some(
          (dev) =>
            !deviceMissing(dev) &&
            !["No errors", "Errors unavailable"].includes(
              devicesHealthErrorsText(dev),
            ),
        );
        if (counted && currentFs.root_ref) {
          const reset = button(
            "Reset error counters",
            () =>
              reviewAction("device-stats-reset", {}, {
                name: currentFs.mountpoint,
                ref: currentFs.root_ref,
                kind: "filesystem",
              }),
            { class: "btrd-secondary" },
          );
          // The server refuses both: the zeros of a read-only mount would be lost.
          const held =
            viewOnly(currentFs.fsid) ||
            (currentFs.ro || diag.readonly ? CODE_TEXT.FILESYSTEM_READONLY : "");
          reset.disabled = Boolean(held);
          reset.title = held;
          const row = el("div", undefined, { class: "btrd-buttons" });
          row.append(reset);
          devicesCard.append(row);
        }
      }
      panel.append(devicesCard);
      appendDeviceOperations(devicesCard, currentFs, devices, generation);

      const profilesCard = el("section", undefined, { class: "btrd-card btrd-profiles-table-card" });
      profilesCard.append(el("h3", "Profiles & allocation"));
      const profiles = (Array.isArray(diag.profiles) ? diag.profiles : []).filter(
        (row) => row && typeof row === "object" && row.kind !== "GlobalReserve",
      );
      if (!profiles.length) {
        profilesCard.append(
          el("p", "No profile allocation was reported for this filesystem.", "btrd-muted"),
        );
      } else {
        const wrap = el("div", undefined, { class: "btrd-table-wrap" });
        const table = el("table", undefined, {
          class: "btrd-table btrd-readable-table btrd-profiles-table",
        });
        const thead = el("thead");
        const htr = el("tr");
        for (const title of ["Kind", "Profile", "Allocated", "Used", "Space level"]) {
          htr.append(el("th", title));
        }
        thead.append(htr);
        const tbody = el("tbody");
        for (const row of profiles) {
          const tr = el("tr");
          const allocTd = el("td");
          allocTd.append(safeBytesNode(row.total_bytes));
          const usedTd = el("td");
          usedTd.append(safeBytesNode(row.used_bytes));
          const level = profileLevelInfo(row);
          const levelTd = el("td");
          levelTd.append(statusPill(level.label, level.severity));
          const kindText =
            typeof row.kind === "string" && row.kind.trim() !== "" ? row.kind.trim() : "Unknown";
          const profileText =
            typeof row.profile === "string" && row.profile.trim() !== ""
              ? row.profile.trim()
              : "Unknown";
          tr.append(
            el("td", kindText),
            el("td", profileText, "btrd-devices-mono"),
            allocTd,
            usedTd,
            levelTd,
          );
          tbody.append(tr);
        }
        table.append(thead, tbody);
        wrap.append(table);
        profilesCard.append(wrap);
      }
      if (
        diag.global_reserve &&
        typeof diag.global_reserve === "object" &&
        !Array.isArray(diag.global_reserve)
      ) {
        const gr = el("p", undefined, { class: "btrd-muted btrd-devices-note btrd-global-reserve" });
        gr.append(
          el("strong", "Global reserve (metadata reservation): "),
          safeBytesNode(diag.global_reserve.total_bytes),
          " reserved · ",
          safeBytesNode(diag.global_reserve.used_bytes),
          " used (excluded from chunk profiles above).",
        );
        profilesCard.append(gr);
      }
      if (typeof diag.space_note === "string" && diag.space_note.trim() !== "") {
        profilesCard.append(el("p", diag.space_note, "btrd-muted btrd-devices-note"));
      }
      panel.append(profilesCard);
    }
    // ---------- Settings ----------
    async function renderSettings(surface) {
      pageHeading(
        surface,
        "Settings",
        "Plugin preferences and replication integration.",
      );
      const general = el("details", undefined, {
        class: "btrd-general-settings",
      });
      general.append(el("summary", "General settings"));
      const generalBody = el("div", undefined, { class: "btrd-settings-body" });
      const menuSelect = el("select", undefined, {
        name: "menu_location",
        "aria-describedby": "btrd-menu-location-help btrd-menu-location-error",
      });
      for (const [value, text] of MENU_LOCATIONS)
        menuSelect.append(el("option", text, { value }));
      menuSelect.disabled = true;
      const menuField = el("label", undefined, { class: "btrd-field" });
      menuField.append(el("span", "Unraid menu location"), menuSelect);
      const menuError = el("p", "", {
        id: "btrd-menu-location-error",
        class: "btrd-error btrd-menu-error",
        role: "alert",
      });
      const menuSave = button(
        "Save menu location",
        async () => {
          menuSave.disabled = true;
          menuError.textContent = "";
          try {
            await perform("preferences_save", { menu_location: menuSelect.value });
            message("Menu location saved.");
          } catch (error) {
            menuError.textContent = describeCode(error?.message || String(error));
          } finally {
            menuSave.disabled = false;
          }
        },
        { class: "btrd-secondary" },
      );
      menuSave.disabled = true;
      generalBody.append(
        menuField,
        el(
          "p",
          "Changing where BTRFS Director appears takes effect after reloading the Unraid WebGUI page.",
          { class: "btrd-muted", id: "btrd-menu-location-help" },
        ),
        menuError,
        menuSave,
      );
      const themeField = el("label", undefined, { class: "btrd-field" });
      const settingsTheme = el("select", undefined, {
        "aria-label": "Theme preference",
      });
      for (const value of THEMES)
        settingsTheme.append(el("option", THEME_LABELS[value], { value }));
      settingsTheme.value = themePref;
      settingsTheme.addEventListener("change", () => {
        themePref = settingsTheme.value;
        try {
          prefs.setItem("btrd.theme", themePref);
        } catch {}
        applyTheme();
      });
      themeField.append(el("span", "Theme"), settingsTheme);
      generalBody.append(
        themeField,
        el("p", "The theme is also available in the top bar.", "btrd-muted"),
      );
      const modeSelect = el("select", undefined, { name: "destructive_mode" });
      modeSelect.append(el("option", "No", { value: "0" }), el("option", "Yes", { value: "1" }));
      const modeField = el("label", undefined, { class: "btrd-field" });
      modeField.append(el("span", "Destructive Mode"), modeSelect);
      const modeSave = button(
        "Save Destructive Mode",
        async () => {
          const mode = modeSelect.value === "1";
          modeSave.disabled = true;
          try {
            await perform("preferences_save", { destructive_mode: mode });
            if (safety) safety.mode = mode;
            else await readSafety();
            modeSelect.dataset.held = mode ? "1" : "0";
            message("Destructive Mode saved.");
          } catch {
            // Whether the server took it is unknown: show what it holds.
            await readSafety();
            if (safety) modeSelect.value = modeSelect.dataset.held = safety.mode ? "1" : "0";
          } finally {
            modeSave.disabled = false;
          }
        },
        { class: "btrd-secondary" },
      );
      modeSelect.disabled = modeSave.disabled = true;
      generalBody.append(
        modeField,
        el(
          "p",
          "Destructive Mode enables deleting subvolumes and snapshots, rollback, restore, deleting, moving and converting directories, adding, removing, replacing and shrinking devices, and stopping processes. Scheduled retention works without it.",
          "btrd-notice",
        ),
        modeSave,
      );
      // Opened from a button that needs the mode: the setting is shown, not the list of sections.
      const wanted = settingsFocus;
      settingsFocus = "";
      if (wanted) general.open = true;
      const daysInput = el("input", undefined, {
        type: "number",
        name: "job_retention_days",
        min: "0",
        max: "3650",
        step: "1",
      });
      const daysField = el("label", undefined, { class: "btrd-field" });
      daysField.append(el("span", "Keep finished jobs (days)"), daysInput);
      const daysSave = button(
        "Save job retention",
        async () => {
          const days = Number(daysInput.value);
          if (
            daysInput.value === "" ||
            !Number.isInteger(days) ||
            days < 0 ||
            days > 3650
          )
            return message("Enter a whole number of days from 0 to 3650.", true);
          daysSave.disabled = true;
          try {
            await perform("preferences_save", { job_retention_days: days });
            jobsData = null;
            message("Job retention saved.");
          } catch {
          } finally {
            daysSave.disabled = false;
          }
        },
        { class: "btrd-secondary" },
      );
      daysSave.disabled = true;
      generalBody.append(
        daysField,
        el("p", "0 keeps them until you delete them.", "btrd-muted"),
        daysSave,
      );
      const refreshSelect = (name, label, hint) => {
        const select = el("select", undefined, { name });
        for (const [value, text] of REFRESH_OPTIONS)
          select.append(el("option", text, { value }));
        const wrap = el("label", undefined, { class: "btrd-field" });
        wrap.append(el("span", label), select);
        const note = el("p", hint, "btrd-muted");
        generalBody.append(wrap, note);
        return [select, note];
      };
      const [hddSelect, hddHint] = refreshSelect(
        "refresh_hdd",
        "Refresh interval: HDD",
        "Spinning disks are read once after a start and when you press Refresh. Health and space are still checked about every 5 minutes without waking a disk; the list of subvolumes is not read again.",
      );
      const spinning = el(
        "p",
        "Regular checks can keep hard drives spinning.",
        { class: "btrd-notice", "data-severity": "warning" },
      );
      generalBody.append(spinning);
      const [ssdSelect] = refreshSelect(
        "refresh_ssd",
        "Refresh interval: SSD / NVMe",
        "Works while the page is open.",
      );
      ssdSelect.value = "30";
      const warnSpinning = () => {
        spinning.hidden = hddSelect.value === "0";
        hddHint.hidden = !spinning.hidden;
      };
      warnSpinning();
      hddSelect.addEventListener("change", warnSpinning);
      const refreshSave = button(
        "Save refresh settings",
        async () => {
          const refreshValues = {
            refresh_hdd: Number(hddSelect.value),
            refresh_ssd: Number(ssdSelect.value),
          };
          refreshSave.disabled = true;
          try {
            await perform("preferences_save", refreshValues);
            inventory.refresh = {
              hdd: refreshValues.refresh_hdd,
              ssd: refreshValues.refresh_ssd,
            };
            schedule();
            message("Refresh settings saved.");
          } catch {
          } finally {
            refreshSave.disabled = false;
          }
        },
        { class: "btrd-secondary" },
      );
      refreshSave.disabled = true;
      generalBody.append(refreshSave);
      general.append(generalBody);
      surface.append(general);
      let unread = null;
      const safetyTicket = ++safetyAsked;
      const preferences = await safeApi("preferences", {}, (error) => {
        unread = error;
        return null;
      });
      if (!preferences)
        menuError.textContent =
          "Settings could not be read. " +
          (unread?.message ? describeCode(unread.message) : "Reload the page.");
      if (!preferences) generalBody.append(el("p", "Preferences could not be read. Save buttons are disabled until the page is reloaded.", "btrd-error"));
      const alertsTitle = el("h3", "Notifications & thresholds", "btrd-settings-section-title");
      const notifyInput = field(
        generalBody,
        "Enable Unraid notifications",
        "notifications_enabled",
        "checkbox",
        preferences?.notifications_enabled === true,
      );
      generalBody.append(
        el(
          "p",
          "Off by default. When enabled, Director sends meaningful storage problems to Unraid notifications and records maintenance transitions. Notifications are sent only for changes, with a 5-minute debounce for the same severity.",
          "btrd-muted",
        ),
      );
      const noticesInput = field(
        generalBody,
        "Scrub and balance: started and finished",
        "maintenance_notices",
        "checkbox",
        preferences?.maintenance_notices !== false,
      );
      let noticesStored = noticesInput.checked;
      const warningInput = field(generalBody, "Space warning threshold (%)", "space_warning_percent", "number", preferences?.space_warning_percent ?? 80, { min: "1", max: "99", step: "1" });
      const criticalInput = field(generalBody, "Space critical threshold (%)", "space_critical_percent", "number", preferences?.space_critical_percent ?? 90, { min: "2", max: "100", step: "1" });
      const ageInput = field(generalBody, "Snapshot age warning (days)", "snap_max_days_alert", "number", preferences?.snap_max_days_alert ?? 30, { min: "0", max: "36500", step: "1" });
      generalBody.insertBefore(alertsTitle, notifyInput.closest(".btrd-field"));
      generalBody.append(el("p", "0 turns the snapshot age warning off.", "btrd-muted"));
      const alertsSave = button("Save alerts & thresholds", async () => {
        const values = {
          notifications_enabled: Boolean(notifyInput.checked),
          ...(noticesInput.checked !== noticesStored ? { maintenance_notices: noticesInput.checked } : {}),
          space_warning_percent: Number(warningInput.value),
          space_critical_percent: Number(criticalInput.value),
          snap_max_days_alert: Number(ageInput.value),
        };
        if (warningInput.value === "" || !Number.isInteger(values.space_warning_percent) || values.space_warning_percent < 1 || values.space_warning_percent > 99) return message("Space warning threshold must be from 1 to 99 percent.", true);
        if (criticalInput.value === "" || !Number.isInteger(values.space_critical_percent) || values.space_critical_percent < 2 || values.space_critical_percent > 100) return message("Space critical threshold must be from 2 to 100 percent.", true);
        if (values.space_critical_percent <= values.space_warning_percent) return message("Space critical threshold must be higher than the warning threshold.", true);
        if (ageInput.value === "" || !Number.isInteger(values.snap_max_days_alert) || values.snap_max_days_alert < 0 || values.snap_max_days_alert > 36500) return message("Snapshot age warning must be from 0 to 36500 days.", true);
        alertsSave.disabled = true;
        try {
          await perform("preferences_save", values);
          noticesStored = noticesInput.checked;
          notificationsOff = !values.notifications_enabled;
          healthState = { loaded: false, data: null, error: null };
          quotaCache = new Map();
      usageCache = new Map();
      duCache = new Map();
      compressionCache = new Map();
          usageCache = new Map();
          compressionCache = new Map();
          devicesDiagCache = new Map();
          nocowProbeCache = new Map();
          devicesPendingFocus = null;
          message("Alert and notification settings saved.");
        } catch {} finally { alertsSave.disabled = false; }
      }, { class: "btrd-secondary" });
      alertsSave.disabled = true;
      generalBody.append(alertsSave);
      const namingTitle = el("h3", "Snapshot names", "btrd-settings-section-title");
      const prefixInput = field(generalBody, "Snapshot name prefix", "snap_prefix", "text", preferences?.snap_prefix ?? "", { maxlength: "128" });
      const patternInput = field(generalBody, "Snapshot name date format", "snap_pattern", "text", preferences?.snap_pattern ?? "Y-m-d-His", { maxlength: "128" });
      generalBody.insertBefore(namingTitle, prefixInput.closest(".btrd-field"));
      generalBody.append(el("p", "The date uses UTC. Example patterns: Y-m-d-His, Ymd-His, Y-m-d_H-i. The subvolume path, id and a short random suffix stay in the final name for uniqueness.", "btrd-muted"));
      const previewNode = el("p", "Snapshot name preview: …", { class: "btrd-muted", id: "btrd-snapshot-preview", role: "status", "aria-live": "polite" });
      previewNode.dataset.snapshotPreview = "";
      generalBody.append(previewNode);
      prefixInput.setAttribute("aria-describedby", "btrd-snapshot-preview");
      patternInput.setAttribute("aria-describedby", "btrd-snapshot-preview");
      const namingSave = button("Save snapshot names", async () => { namingSave.disabled = true; try { await perform("preferences_save", { snap_prefix: prefixInput.value, snap_pattern: patternInput.value }); message("Snapshot naming saved."); } catch {} finally { namingSave.disabled = false; } }, { class: "btrd-secondary" });
      namingSave.disabled = true;
      generalBody.append(namingSave);
      generalBody.append(el("h3", "Snapshot folder", "btrd-settings-section-title"));
      const placeSelect = field(generalBody, "Snapshot folder", "snapshot_place", [
        { value: "", label: "The plugin's hidden folder (.btrfs-director/snapshots)" },
        { value: "own", label: "Own folder on each pool" },
      ]);
      placeSelect.value = preferences?.snapshot_folder ? "own" : "";
      const folderInput = field(generalBody, "Folder below the pool root", "snapshot_folder", "text", preferences?.snapshot_folder || ".snapshots", { maxlength: "128" });
      const folderPreview = el("p", "", { class: "btrd-muted", "data-folder-preview": "", role: "status", "aria-live": "polite" });
      const folderError = el("p", "", { class: "btrd-error btrd-menu-error", role: "alert", "data-folder-error": "" });
      const showFolder = () => {
        const own = placeSelect.value === "own";
        folderInput.disabled = !own;
        const pool = inventory?.filesystems?.[0]?.mountpoint || "/mnt/disk1";
        folderPreview.textContent =
          "Example for media/music: " +
          String(pool).replace(/\/$/, "") +
          (own
            ? "/" + folderInput.value + "/media.music/<name>"
            : "/.btrfs-director/snapshots/manual/<name>");
      };
      placeSelect.addEventListener("change", showFolder);
      folderInput.addEventListener("input", showFolder);
      showFolder();
      const folderSave = button("Save snapshot folder", async () => {
        folderSave.disabled = true;
        folderError.textContent = "";
        const value = placeSelect.value === "own" ? folderInput.value.trim() : "";
        try {
          if (placeSelect.value === "own" && !value)
            throw new Error("Enter a folder name, for example .snapshots.");
          await perform("preferences_save", { snapshot_folder: value });
          message("Snapshot folder saved.");
        } catch (error) {
          folderError.textContent = describeCode(error?.message || String(error));
        } finally {
          folderSave.disabled = false;
        }
      }, { class: "btrd-secondary" });
      folderSave.disabled = !preferences;
      generalBody.append(
        folderPreview,
        el("p", "New snapshots go to this folder. Existing schedules and replication jobs keep their folder while it can be used, and nothing is moved. A job keeps its snapshots in <source>/btrd_<job id>/ below the folder. In the folder named after a source, / is written as a dot and a real dot as %2E.", "btrd-muted"),
        folderError,
        folderSave,
      );
      const advanced = el("details", undefined, { class: "btrd-settings-advanced" });
      const exclusionInput = el("textarea", undefined, {
        name: "subvolume_exclusion",
        rows: "2",
        maxlength: "1024",
        "aria-describedby": "btrd-exclusion-help btrd-exclusion-error",
      });
      exclusionInput.value = preferences?.subvolume_exclusion ?? "";
      const exclusionField = el("label", undefined, { class: "btrd-field" });
      exclusionField.append(el("span", "Hide subvolumes whose name matches (regular expression)"), exclusionInput);
      const exclusionError = el("p", "", { id: "btrd-exclusion-error", class: "btrd-error btrd-menu-error", role: "alert" });
      const exclusionSave = button("Save subvolume filter", async () => {
        exclusionSave.disabled = true;
        exclusionError.textContent = "";
        try {
          await perform("preferences_save", { subvolume_exclusion: exclusionInput.value });
          message("Subvolume filter saved.");
          await load({ quiet: true });
        } catch (error) {
          exclusionError.textContent = describeCode(error?.message || String(error));
        } finally {
          exclusionSave.disabled = false;
        }
      }, { class: "btrd-secondary" });
      exclusionSave.disabled = !preferences;
      advanced.append(
        el("summary", "Advanced"),
        exclusionField,
        el("p", "Matched against filesystem/path without /mnt/, for example ^cache/temp(?:/|$). Hidden subvolumes are only left out of the Subvolumes list: policies, replication, retention and reviews still include them.", { class: "btrd-muted", id: "btrd-exclusion-help" }),
        exclusionError,
        exclusionSave,
      );
      generalBody.append(advanced);
      const sizesBox = el("input", undefined, {
        type: "checkbox",
        name: "show_subvolume_sizes",
        "aria-describedby": "btrd-sizes-help",
      });
      sizesBox.checked = preferences?.show_subvolume_sizes !== false;
      sizesBox.disabled = !preferences;
      sizesBox.addEventListener("change", async () => {
        sizesBox.disabled = true;
        try {
          await perform("preferences_save", { show_subvolume_sizes: sizesBox.checked });
          message("Saved.");
          await load({ quiet: true });
        } catch {
          sizesBox.checked = !sizesBox.checked;
        } finally {
          sizesBox.disabled = false;
        }
      });
      const sizesField = el("label", undefined, { class: "btrd-checkbox" });
      sizesField.append(sizesBox, el("span", "Show subvolume sizes"));
      advanced.before(
        sizesField,
        el("p", "Counted in the background from the disk's own records, only while the disk is awake. When off, nothing is read, and sizes appear only with quotas.", { class: "btrd-muted", id: "btrd-sizes-help" }),
      );
      let previewTicket = 0;
      const refreshNamingPreview = async () => { const ticket = ++previewTicket; const result = await safeApi("preferences_preview", { snap_prefix: prefixInput.value, snap_pattern: patternInput.value }, null); if (ticket !== previewTicket || !previewNode.isConnected) return; const errors = (result && result.errors) || {}; for (const [key, input] of [["snap_prefix", prefixInput], ["snap_pattern", patternInput]]) { if (errors[key] || !result) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); } if (result && result.valid === true) { previewNode.textContent = "Snapshot name preview: " + result.snapshot_preview; delete previewNode.dataset.invalid; } else { const error = Object.values(errors)[0]; previewNode.textContent = error || "Snapshot name preview is unavailable."; previewNode.dataset.invalid = "true"; } };
      prefixInput.addEventListener("input", refreshNamingPreview);
      patternInput.addEventListener("input", refreshNamingPreview);
      if (preferences?.job_retention_days !== undefined) {
          daysInput.value = String(preferences.job_retention_days);
          daysSave.disabled = false;
        }
      if (preferences?.refresh_hdd !== undefined) {
        hddSelect.value = String(preferences.refresh_hdd);
        ssdSelect.value = String(preferences.refresh_ssd ?? 30);
        warnSpinning();
        refreshSave.disabled = false;
      }
      takeSafety(preferences, safetyTicket);
      if (preferences?.destructive_mode !== undefined) {
        // `held` tells a shown mode from one the user chose and has not saved.
        modeSelect.value = modeSelect.dataset.held =
          (safety ? safety.mode : preferences.destructive_mode === true) ? "1" : "0";
        modeSelect.disabled = modeSave.disabled = false;
      }
      if (preferences) {
        menuSelect.value =
          preferences.menu_location === "Utilities" ? "Utilities" : "Main:2";
        menuSelect.disabled = false;
        menuSave.disabled = false;
        alertsSave.disabled = false;
        namingSave.disabled = false;
        refreshNamingPreview();
      }
      const asked = wanted && generalBody.isConnected && generalBody.querySelector('[name="' + wanted + '"]');
      if (asked) {
        asked.focus({ preventScroll: true });
        asked.scrollIntoView?.({ block: "center" });
      }
      const dynamic = el("div", undefined, { class: "btrd-page" });
      surface.append(dynamic);
      // Ported from ZFS Director: "Compatibility & diagnostics" with the support bundle.
      const support = el("section", undefined, { class: "btrd-card" });
      const supportStatus = el("p", "", { class: "btrd-muted", role: "status", "aria-live": "polite" });
      const download = button(
        "Download diagnostic bundle",
        async () => {
          download.disabled = true;
          try {
            const answer = await api("diagnostics_bundle", {});
            if (!answer || typeof answer !== "object" || Array.isArray(answer)) throw new Error("Invalid diagnostic bundle");
            const url = win.URL.createObjectURL(new win.Blob([JSON.stringify(answer, null, 2)], { type: "application/json" }));
            const link = doc.createElement("a");
            link.href = url;
            link.download = "btrfs-director-diagnostics-" + String(answer.generated_at || "now").replace(/[^0-9A-Za-z]+/g, "-").replace(/^-|-$/g, "") + ".json";
            doc.body.append(link);
            link.click();
            link.remove();
            win.setTimeout(() => win.URL.revokeObjectURL(url), 5000);
            supportStatus.textContent = "Support bundle downloaded.";
            supportStatus.className = "btrd-muted";
          } catch (error) {
            supportStatus.textContent = "Diagnostic bundle unavailable: " + describeCode(error.message);
            supportStatus.className = "btrd-error";
          } finally {
            download.disabled = false;
          }
        },
        { class: "btrd-secondary" },
      );
      support.append(
        el("h3", "Compatibility & diagnostics"),
        el("p", "Read-only versions and a sanitized support bundle for troubleshooting. No secrets or file contents are included.", "btrd-muted"),
        download,
        supportStatus,
      );
      const progs = inventory.capabilities?.["btrfs-progs"]?.reason;
      if (progs) support.append(el("p", progs, "btrd-notice"));
      surface.append(support);
      const paint = (creds) => {
      dynamic.replaceChildren();
      const integration = el("section", undefined, {
        class: "btrd-settings-integration",
      });
      integration.append(el("h3", "Replication integration"));
      const grid = el("div", undefined, { class: "btrd-settings-grid" });
      const sshCap =
        inventory.capabilities && inventory.capabilities.ssh
          ? inventory.capabilities.ssh
          : { available: false, reason: "Not available on this server" };
      const safetyCard = el("section", undefined, { class: "btrd-card" });
      safetyCard.append(el("h3", "Safety & diagnostics"));
      const facts = el("dl", undefined, { class: "btrd-settings-facts" });
      // btrfs-progs is there only as a warning about its version: not a feature.
      const caps = Object.entries(inventory.capabilities || {}).filter(
        ([name]) => name !== "btrfs-progs",
      );
      const availableCaps = caps.filter(([, value]) => value && value.available === true);
      facts.append(
        el("dt", "Inventory"),
        el(
          "dd",
          inventory.complete ? "Complete" : "Incomplete",
        ),
        el("dt", "Capabilities"),
        el("dd", availableCaps.length + " of " + caps.length + " available"),
      );
      safetyCard.append(facts);
      const capDetails = el("details", undefined, { class: "btrd-settings-capabilities" });
      capDetails.append(el("summary", "Capability details"));
      const capList = el("dl", undefined, { class: "btrd-properties" });
      for (const [name, cap] of caps)
        capList.append(
          el("dt", name),
          el("dd", cap && cap.available ? "Available" : (cap && cap.reason) || "Unavailable"),
        );
      capDetails.append(capList);
      safetyCard.append(capDetails);
      const sshCard = el("section", undefined, { class: "btrd-card" });
      sshCard.append(
        el("h3", "SSH keys for remote replication"),
        el(
          "p",
          "A remote replication logs in to the other server with a dedicated receiver key and a restricted forced command. Director keeps the credential reference and verifies the pinned host fingerprint through a trusted channel.",
          "btrd-muted",
        ),
      );
      if (!sshCap.available)
        sshCard.append(
          el(
            "p",
            "SSH is unavailable: " +
              describeCode(sshCap.reason || "Unavailable"),
            "btrd-error",
          ),
        );
      if (creds === undefined)
        sshCard.append(loading("Loading SSH keys…"));
      else if (creds === null)
        sshCard.append(
          el("p", "Pinned SSH credentials could not be read.", "btrd-error"),
        );
      else if (!creds.length)
        sshCard.append(el("p", "No pinned SSH credentials.", "btrd-muted"));
      else
        for (const [index, row] of creds.entries()) {
          const name = row.name || "SSH key " + (index + 1);
          const item = el("div", undefined, { class: "btrd-ssh-key" });
          const head = el("div", undefined, { class: "btrd-ssh-key-head" });
          const title = el("div");
          title.append(
            el("strong", name),
            " ",
            el("span", "Pinned", "btrd-status-ok"),
          );
          head.append(title);
          const files = el("dl", undefined, { class: "btrd-ssh-files" });
          files.append(
            el("dt", "Host"),
            el("dd", (row.host || "—") + (row.port ? ":" + row.port : "")),
            el("dt", "Fingerprint"),
            el("dd", row.fingerprint || "—"),
          );
          const used = row.used_by || [];
          const usedBy = used.join(", ");
          files.append(
            el("dt", "Used by"),
            el("dd", usedBy || "Not used by any replication"),
          );
          const remove = button("Remove", () => removeCredential(row), {
            class: "btrd-secondary",
            "aria-label": "Remove SSH key " + name,
          });
          if (used.length) {
            remove.disabled = true;
            remove.title = "Choose another key in " + usedBy + " first";
          }
          head.append(remove);
          item.append(head, files);
          sshCard.append(item);
        }
      if (creds?.[0]?.key_notice)
        sshCard.append(el("p", creds[0].key_notice, "btrd-muted"));
      sshCard.append(
        button(
          [svgIcon("ssh"), el("span", "Add SSH credential")],
          () => credentialForm(),
          { class: "btrd-secondary" },
        ),
      );
      grid.append(sshCard, safetyCard);
      integration.append(grid);
      dynamic.append(integration);
      };
      paint(undefined);
      const creds = await safeApi("credentials", {}, null);
      if (!stopped && dynamic.isConnected) keepFocus(() => paint(creds));
    }
    // ---------- stored result, checks, timers ----------
    // A collapsed block waits like a hidden page.
    const hidden = () => folded || doc.visibilityState === "hidden";
    // An unchecked disk has no fsid, root or subvolumes: give it a key to draw by.
    function normalize(data) {
      if (!data || !Array.isArray(data.filesystems)) return data;
      return {
        ...data,
        filesystems: data.filesystems.map((fs) => {
          if (!isUnread(fs)) return fs;
          const fsid = fs.fsid || "mount:" + fs.mountpoint;
          return {
            ...fs,
            fsid,
            root_ref: fs.root_ref || {
              kind: "filesystem",
              fsid,
              subvol_id: "5",
            },
            subvolumes: [],
          };
        }),
      };
    }
    // What the page draws from a result, without the times that always move.
    const shapeOf = (data) =>
      JSON.stringify(data, (key, value) =>
        ["timestamp", "checked_at", "collected_at", "refresh"].includes(key)
          ? undefined
          : value,
      );
    function read(data) {
      const now = win.Date.now();
      if (data.timestamp) clockSkew = now - data.timestamp * 1000;
      for (const fs of data.filesystems || []) {
        const seen = seenAt.get(fs.mountpoint);
        if (!seen || seen.checkedAt !== fs.checked_at)
          // The age comes from the server's own clock; the browser's may differ.
          seenAt.set(fs.mountpoint, {
            checkedAt: fs.checked_at,
            at:
              now -
              Math.max(0, (data.timestamp || 0) - (fs.checked_at || 0)) * 1000,
          });
      }
    }
    async function apply(data, ticket, quiet) {
      const shape = shapeOf(data);
      const same = shape === applied;
      // A quiet read counts as applied only once it is on the page: a slow overview may be overtaken.
      if (!quiet) applied = shape;
      inventory = normalize(data);
      inventoryFailed = false;
      read(inventory);
      schedule();
      if (quiet && same) {
        const fs = selected && fsOf(selected);
        const node = root.querySelector(".btrd-refresh-status");
        if (node && fs?.checked_at) node.dataset.checkedAt = fs.checked_at;
        paintAge();
        return;
      }
      resolveSelection();
      if (quiet) {
        if ((await redrawQuietly(ticket)) !== false) applied = shape;
        return;
      }
      healthState = { loaded: false, data: null, error: null };
      quotaCache = new Map();
      usageCache = new Map();
      duCache = new Map();
      compressionCache = new Map();
      devicesDiagCache = new Map();
      nocowProbeCache = new Map();
      devicesPendingFocus = null;
      definitionsCache = null;
      protectionRows = null;
      externalSources = null;
      snapSelectionOwner = "";
      const summary = loadJobsSummary().then(() => {
        if (!stopped) paintJobsSummary();
      });
      await Promise.all([render(), summary]);
    }
    // A check the user did not ask for: nothing typed, opened or scrolled is lost.
    async function redrawQuietly(ticket) {
      healthState = { loaded: false, data: null, error: null };
      quotaCache = new Map();
      usageCache = new Map();
      duCache = new Map();
      compressionCache = new Map();
      devicesDiagCache = new Map();
      nocowProbeCache = new Map();
      devicesPendingFocus = null;
      // Settings and Jobs show nothing a check changes that cannot wait.
      if (view === "Settings" || view === "Jobs") return;
      const fs = (selected && fsOf(selected)) || inventory.filesystems?.[0];
      await Promise.all([
        getHealth(),
        view === "Subvolumes" && fs ? loadQuota(fs) : null,
      ]);
      if (stopped || ticket !== epoch) return false;
      redrawKeeping();
    }
    // A redraw the user did not ask for: opened blocks, focus and scroll stay.
    function redrawKeeping() {
      const opened = [...root.querySelectorAll("details[open] > summary")]
        // The snapshot menus look alike; the open one reopens itself.
        .filter((node) => !node.closest(".btrd-layer, .btrd-operations"))
        .map((node) => node.textContent);
      const tree = root.querySelector(".btrd-browser")?.scrollTop || 0;
      const top = win.scrollY;
      keepFocus(() => {
        render();
        for (const node of root.querySelectorAll("details > summary"))
          if (opened.includes(node.textContent)) node.parentNode.open = true;
      });
      const browser = root.querySelector(".btrd-browser");
      if (browser) browser.scrollTop = tree;
      if (top) win.scrollTo(0, top);
    }
    // Reads what the server has stored. No disk is touched.
    // Answers false when the list could not be read.
    async function load({ quiet = false } = {}) {
      if (stopped || folded) return;
      const ticket = ++epoch;
      if (!inventory) {
        inventoryFailed = false;
        render();
      }
      try {
        let data;
        const safetyRead = readSafety();
        try {
          data = await perform("inventory", {});
        } catch (error) {
          if (!inventory && !stopped && ticket === epoch) {
            inventoryFailed = true;
            render();
            message(error && error.message ? error.message : String(error), true);
          }
          return false;
        }
        if (stopped || ticket !== epoch) return;
        await apply(data, ticket, quiet && Boolean(inventory));
        // A slow answer must not hold the page back, and a quiet read may draw nothing: draw again if the page
        // shows another mode. Settings reads it itself and holds what is typed.
        safetyRead.then(() => {
          if (stopped || !inventory) return;
          if (view !== "Settings") {
            if (safetyShape() !== drawnSafety) redrawKeeping();
            return;
          }
          const select = root.querySelector('[name="destructive_mode"]');
          if (safety && select && select.value === select.dataset.held)
            select.value = select.dataset.held = safety.mode ? "1" : "0";
        });
      } catch {}
    }
    // Reads the disks: on the user's request, or for a timer's media group.
    async function check(mountpoints, maxAge) {
      if (stopped || folded) return;
      const manual = maxAge === undefined;
      if (manual && manualCheck) return;
      const ticket = ++epoch;
      const payload = {
        ...(mountpoints ? { mountpoints } : {}),
        ...(manual ? {} : { max_age: maxAge }),
      };
      const now = win.Date.now();
      for (const fs of (inventory && inventory.filesystems) || [])
        if (!mountpoints || mountpoints.includes(fs.mountpoint))
          askedAt.set(fs.mountpoint, now);
      checks++;
      if (manual) {
        manualCheck = true;
        manualAsked = { mountpoints };
        checkStarted(mountpoints);
      }
      win.clearTimeout(refreshTimer);
      refreshTimer = null;
      paintBusy();
      let data = null,
        failure = "";
      try {
        data = await api("refresh", payload);
      } catch (error) {
        failure = describeCode((error && error.message) || String(error));
      }
      checks--;
      if (manual) {
        manualCheck = false;
        manualAsked = null;
        checkEnded(mountpoints, data, failure);
      } else if (!failure && checkEnd && !checkEnd.ok) {
        // The timer reads some disks only: the error stays until those that failed are read.
        const read = checkScope(mountpoints, data)
          .filter((fs) => !isUnread(fs) && fs.complete !== false)
          .map((fs) => fs.mountpoint);
        if (checkEnd.missed.every((name) => read.includes(name))) checkEnd = null;
      }
      if (stopped) return;
      paintBusy();
      try {
        if (failure) {
          // The old result stays; the timer tries again after its interval.
          checkError = failure;
          message(failure, true);
          schedule();
          return;
        }
        const status = root.querySelector(".btrd-global-status");
        if (checkError && status) {
          checkError = "";
          paintStatus(status);
        }
        checkError = "";
        // Something newer was asked meanwhile: the stored result has both.
        if (ticket !== epoch) return await load({ quiet: true });
        // The folders the user had expanded are read again with their disks.
        if (manual)
          for (const entry of folderCache.values()) entry.stale = !entry.pending;
        await apply(data, ticket, !manual);
      } catch {}
    }
    const groupOf = (fs) => (fs.media === "ssd" ? "ssd" : "hdd");
    function dueAt(fs, interval) {
      const seen = seenAt.get(fs.mountpoint);
      const checked = !isUnread(fs) && seen ? seen.at : -Infinity;
      // A time from the future means the browser clock went back: it does not count.
      const now = win.Date.now(),
        past = (time) => (time > now + 999 ? -Infinity : time);
      const last = Math.max(
        past(checked),
        past(askedAt.get(fs.mountpoint) ?? -Infinity),
      );
      return last + interval * 1000;
    }
    function timedDisks() {
      const rows = [];
      for (const fs of (inventory && inventory.filesystems) || []) {
        // The server reads it now; the page only takes the results, one disk after the other.
        if (isUnread(fs) && firstCheck()) continue;
        const group = groupOf(fs);
        const interval = Number(inventory.refresh?.[group]) || 0;
        if (interval > 0) rows.push({ fs, group, interval });
      }
      return rows;
    }
    function schedule() {
      win.clearTimeout(refreshTimer);
      refreshTimer = null;
      if (stopped || checks || hidden()) return;
      const times = timedDisks().map((row) => dueAt(row.fs, row.interval));
      // A read of this kind sets its next one when the page is drawn: a slow server is not asked twice.
      if (!readsStored && awaitsCheck()) times.push(win.Date.now() + 3000);
      if (!times.length) return;
      const next = Math.min(...times);
      refreshTimer = win.setTimeout(
        tick,
        Math.max(0, next - win.Date.now()),
      );
    }
    async function tick() {
      refreshTimer = null;
      if (stopped || folded || checks || hidden()) return;
      const now = win.Date.now();
      const due = timedDisks().filter(
        (row) => dueAt(row.fs, row.interval) <= now,
      );
      const groups = ["ssd", "hdd"]
        .map((group) => due.filter((row) => row.group === group))
        .filter((rows) => rows.length);
      if (!groups.length) {
        // The stored result only: it has one disk more each time.
        if (awaitsCheck()) {
          readsStored = true;
          try {
            await load({ quiet: true });
          } finally {
            readsStored = false;
          }
        }
        return schedule();
      }
      // One after the other: the server checks one group at a time, the fast disks first.
      for (const rows of groups)
        await check(
          rows.map((row) => row.fs.mountpoint),
          rows[0].interval,
        );
    }
    // Hidden: every timer waits. Shown: another device may have checked meanwhile.
    function onVisibility() {
      if (hidden()) {
        for (const timer of [refreshTimer, ageTimer, jobsWatch, balanceWatch])
          win.clearTimeout(timer);
        refreshTimer = ageTimer = jobsWatch = balanceWatch = null;
        return;
      }
      if (inventory) load({ quiet: true });
      paintAge();
      paintCheck();
      watchJobs();
      watchBalance();
    }
    function stop() {
      stopped = true;
      epoch++;
      renderEpoch++;
      for (const timer of [jobsTimer, refreshTimer, ageTimer, checkTimer, jobsWatch, balanceWatch])
        win.clearTimeout(timer);
      doc.removeEventListener("visibilitychange", onVisibility);
      doc.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("scroll", onScroll, { capture: true });
      if (typeof win.removeEventListener === "function") {
        win.removeEventListener("keydown", onKeyDown);
        win.removeEventListener("resize", onResize);
        win.removeEventListener("load", onLoad);
      }
      if (typeof media?.removeEventListener === "function")
        media.removeEventListener("change", onMedia);
      else media?.removeListener?.(onMedia);
      if (fm) fm.dispose();
      for (const layer of [...root.children].filter(
        (n) => n.classList && n.classList.contains("btrd-layer"),
      ))
        closeLayer(layer);
    }
    // ---------- global listeners ----------
    function onKeyDown(event) {
      if (event.key === "Tab" && !event.defaultPrevented) {
        const dialog = topLayer()?.querySelector("[role=dialog]");
        if (dialog) trapFocus(event, dialog);
      }
      if (event.key !== "Escape") return;
      const layer = topLayer();
      if (layer) {
        const dialog = layer.querySelector("[role=dialog]");
        if (dialog) {
          event.preventDefault();
          const closeButton = dialog.querySelector(
            ".btrd-dialog-close, .btrd-explorer-close",
          );
          if (closeButton) closeButton.click();
        }
        return;
      }
      if (root.dataset.overlay === "true") {
        event.preventDefault();
        setOverlay(false);
      }
    }
    const onResize = () => {
      sizeFrame();
      placeOperations();
    };
    const onPointerDown = (event) => {
      const menu = operationMenus.get(openSnapshot);
      if (menu && !menu.operations.contains(event.target)) closeOperations();
    };
    const onScroll = (event) => {
      if (!event.target?.closest?.(".btrd-operation-list")) placeOperations();
    };
    doc.addEventListener("pointerdown", onPointerDown);
    doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
    const onLoad = () => sizeFrame();
    if (typeof win.addEventListener === "function") {
      win.addEventListener("keydown", onKeyDown);
      win.addEventListener("resize", onResize);
      win.addEventListener("load", onLoad);
    }
    doc.addEventListener("visibilitychange", onVisibility);
    let media = null;
    const onMedia = () => {
      if (themePref === "auto") applyTheme();
    };
    try {
      media =
        typeof win.matchMedia === "function"
          ? win.matchMedia("(prefers-color-scheme: dark)")
          : null;
      if (media) {
        if (typeof media.addEventListener === "function")
          media.addEventListener("change", onMedia);
        else if (typeof media.addListener === "function")
          media.addListener(onMedia);
      }
    } catch {}
    applyTheme();
    sizeFrame();
    // Nothing is read while collapsed, so the strip is drawn here.
    if (folded) render();
    // The page opens with `refresh`: it reads the stored result, never a disk.
    return { refresh: () => load(), check, stop };
  }
  global.btrdCreateWorkspace = btrdCreateWorkspace;
})(globalThis);

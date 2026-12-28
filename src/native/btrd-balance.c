/* Safe bounded Btrfs balance operations with private per-filesystem ownership tracking.
 * Included after btrd-scrub.c so scrub_kernel_active() is available.
 * Never accepts raw filter strings, never passes BTRFS_BALANCE_FORCE or convert flags,
 * executes BTRFS_IOC_BALANCE_V2 directly without /tools/btrfs-real,
 * and never controls a balance started outside BTRFS Director.
 *
 * Ownership proof: every start writes a random 128-bit tag into data/meta/sys vstart+vend of the
 * balance arguments, into the private marker file and, through PHP, into the balances record. Without the VRANGE filter the kernel ignores
 * these fields, but keeps them with the balance until it ends and returns them from BALANCE_PROGRESS;
 * btrfs-progs sends zeros. A balance is Director's only while the kernel carries the marker's tag,
 * so a stale marker can never apply to somebody else's balance.
 */
typedef struct {
  bool has_dusage;
  uint64_t dusage;
  bool has_musage;
  uint64_t musage;
  bool has_limit;
  uint64_t limit;
  bool full_balance;
} BalanceFilters;

static BalanceFilters balance_filters;
typedef struct {
  char job[97];
  uint64_t tag[2];
} BalanceOwner;
static int balance_dir_fd = -1;
static BalanceOwner balance_owner;
static bool balance_release_only;

static int balance_private_dir(int parent, const char *name, bool create) {
  if (create && mkdirat(parent, name, 0700) < 0 && errno != EEXIST) syserr("STATE_UNAVAILABLE");
  struct stat presence;
  if (!create && fstatat(parent, name, &presence, AT_SYMLINK_NOFOLLOW) < 0) {
    if (errno == ENOENT) return -1;
    syserr("STATE_UNAVAILABLE");
  }
  int fd = beneath(parent, name, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  struct stat st;
  if (fstat(fd, &st) < 0 || st.st_uid != 0 || (st.st_mode & 0777) != 0700) {
    close(fd);
    fail("STATE_NAMESPACE_FOREIGN", "Balance state directory is not private");
  }
  if (create && fsync(parent) < 0) {
    close(fd);
    syserr("STATE_UNAVAILABLE");
  }
  return fd;
}

/* "<job> <32 hex digits of the tag>": the marker file, and the payload's "mark" from the balances record. */
static void balance_parse_owner(char *content, BalanceOwner *out) {
  char *space = strchr(content, ' ');
  if (!space || space - content >= (ptrdiff_t)sizeof out->job || strlen(space + 1) != 32 || strspn(space + 1, "0123456789abcdef") != 32) {
    fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is invalid");
  }
  *space = 0;
  if (!ascii_id(content)) fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is invalid");
  memcpy(out->job, content, strlen(content) + 1);
  unsigned long long high = 0, low = 0;
  if (sscanf(space + 1, "%16llx%16llx", &high, &low) != 2) fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is invalid");
  out->tag[0] = high;
  out->tag[1] = low;
}

static bool balance_payload_owner(int payload, BalanceOwner *out) {
  memset(out, 0, sizeof *out);
  if (field(payload, "mark") < 0) return false;
  char mark[160];
  getstr(payload, "mark", mark, sizeof mark);
  balance_parse_owner(mark, out);
  return true;
}

static bool balance_read_owner(int dir, BalanceOwner *out) {
  memset(out, 0, sizeof *out);
  if (dir < 0) return false;
  int fd = openat(dir, ".director-job", O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) {
    if (errno == ENOENT) return false;
    syserr("STATE_UNAVAILABLE");
  }
  struct stat st;
  if (fstat(fd, &st) < 0 || !S_ISREG(st.st_mode) || st.st_uid != 0 || (st.st_mode & 0777) != 0600 || st.st_nlink != 1) {
    close(fd);
    fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is unsafe");
  }
  char content[160];
  if (st.st_size <= 0 || st.st_size >= (off_t)sizeof content) {
    close(fd);
    fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is invalid");
  }
  ssize_t n = read(fd, content, sizeof content - 1);
  close(fd);
  if (n != (ssize_t)st.st_size) fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is invalid");
  content[n] = 0;
  balance_parse_owner(content, out);
  return true;
}

static void balance_write_owner(int dir, const BalanceOwner *owner) {
  struct stat existing;
  if (fstatat(dir, ".director-job", &existing, AT_SYMLINK_NOFOLLOW) == 0) {
    if (!S_ISREG(existing.st_mode) || existing.st_uid != 0 || (existing.st_mode & 0777) != 0600 || existing.st_nlink != 1) {
      fail("STATE_NAMESPACE_FOREIGN", "Balance owner marker is unsafe");
    }
  } else if (errno != ENOENT) {
    syserr("STATE_UNAVAILABLE");
  }
  unsigned char rnd[8] = {0};
  if (syscall(SYS_getrandom, rnd, sizeof rnd, 0) != (ssize_t)sizeof rnd) syserr("STATE_UNAVAILABLE");
  char tmp[64];
  snprintf(tmp, sizeof tmp, ".director-job.tmp.%02x%02x%02x%02x%02x%02x%02x%02x",
           rnd[0], rnd[1], rnd[2], rnd[3], rnd[4], rnd[5], rnd[6], rnd[7]);
  int fd = openat(dir, tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) syserr("STATE_UNAVAILABLE");
  char content[160];
  int len = snprintf(content, sizeof content, "%s %016llx%016llx", owner->job,
                     (unsigned long long)owner->tag[0], (unsigned long long)owner->tag[1]);
  if (write(fd, content, (size_t)len) != (ssize_t)len || fsync(fd) < 0) {
    int saved = errno;
    close(fd);
    unlinkat(dir, tmp, 0);
    errno = saved;
    syserr("STATE_UNAVAILABLE");
  }
  if (close(fd) < 0) {
    int saved = errno;
    unlinkat(dir, tmp, 0);
    errno = saved;
    syserr("STATE_UNAVAILABLE");
  }
  if (renameat(dir, tmp, dir, ".director-job") < 0) {
    int saved = errno;
    unlinkat(dir, tmp, 0);
    errno = saved;
    syserr("STATE_UNAVAILABLE");
  }
  if (fsync(dir) < 0) syserr("STATE_UNAVAILABLE");
}

static void balance_clear_owner(int dir) {
  if (dir < 0) return;
  if (unlinkat(dir, ".director-job", 0) < 0 && errno != ENOENT) syserr("STATE_UNAVAILABLE");
  if (fsync(dir) < 0) syserr("STATE_UNAVAILABLE");
}

typedef struct {
  bool active;
  bool ours; /* the kernel carries the tag of the marker */
  uint64_t state;
  bool running;
  bool paused;
  bool pause_requested;
  bool cancel_requested;
  uint64_t expected;
  uint64_t considered;
  uint64_t completed;
} BalanceProgress;

static bool balance_tagged(const struct btrfs_balance_args *args, const BalanceOwner *owner) {
  return args->vstart == owner->tag[0] && args->vend == owner->tag[1];
}

static void balance_kernel_progress(Root *source, const BalanceOwner *owner, BalanceProgress *out) {
  memset(out, 0, sizeof *out);
  struct btrfs_ioctl_balance_args balance = {0};
  int br = ioctl(source->fd, BTRFS_IOC_BALANCE_PROGRESS, &balance);
  if (br == 0) {
    out->active = true;
    out->ours = owner->job[0] && balance_tagged(&balance.data, owner) && balance_tagged(&balance.meta, owner);
    out->state = (uint64_t)balance.state;
    out->running = (balance.state & BTRFS_BALANCE_STATE_RUNNING) != 0;
    out->paused = !out->running;
    out->pause_requested = (balance.state & BTRFS_BALANCE_STATE_PAUSE_REQ) != 0;
    out->cancel_requested = (balance.state & BTRFS_BALANCE_STATE_CANCEL_REQ) != 0;
    out->expected = (uint64_t)balance.stat.expected;
    out->considered = (uint64_t)balance.stat.considered;
    out->completed = (uint64_t)balance.stat.completed;
  } else if (errno != ENOTCONN) {
    syserr("BALANCE_STATE_UNKNOWN");
  }
}

static bool balance_replace_active(Root *source) {
  struct btrfs_ioctl_dev_replace_args replace = {0};
  replace.cmd = BTRFS_IOCTL_DEV_REPLACE_CMD_STATUS;
  if (ioctl(source->fd, BTRFS_IOC_DEV_REPLACE, &replace) != 0 || replace.result != 0) {
    fail("BALANCE_STATE_UNKNOWN", "Cannot inspect device replace state");
  }
  return replace.status.replace_state == BTRFS_IOCTL_DEV_REPLACE_STATE_STARTED ||
         replace.status.replace_state == BTRFS_IOCTL_DEV_REPLACE_STATE_SUSPENDED;
}

static void balance_print_status_fields(const BalanceProgress *p) {
  printf("\"known\":true,\"active\":%s", p->active ? "true" : "false");
  if (p->active) {
    printf(",\"state\":\"%llu\"", (unsigned long long)p->state);
  }
  printf(",\"running\":%s,\"paused\":%s,\"pause_requested\":%s,\"cancel_requested\":%s,\"expected\":\"%llu\",\"considered\":\"%llu\",\"completed\":\"%llu\",\"owner_job_id\":",
         p->running ? "true" : "false",
         p->paused ? "true" : "false",
         p->pause_requested ? "true" : "false",
         p->cancel_requested ? "true" : "false",
         (unsigned long long)p->expected,
         (unsigned long long)p->considered,
         (unsigned long long)p->completed);
  if (p->ours) jsonstr(balance_owner.job);
  else printf("null");
}

static uint64_t balance_strict_uint(int t, uint64_t min_val, uint64_t max_val) {
  if (t < 0 || tokens[t].type < '0' || tokens[t].type > '9') fail("INVALID_INPUT", "Balance filter value must be an integer");
  int n = tokens[t].end - tokens[t].start;
  if (n < 1 || n > 20) fail("INVALID_INPUT", "Balance filter value outside bounds");
  uint64_t value = 0;
  for (int i = tokens[t].start; i < tokens[t].end; i++) {
    char c = input[i];
    if (c < '0' || c > '9') fail("INVALID_INPUT", "Balance filter value must be an integer");
    if (value > (max_val - (uint64_t)(c - '0')) / 10) fail("INVALID_INPUT", "Balance filter value outside bounds");
    value = value * 10 + (uint64_t)(c - '0');
  }
  if (value < min_val || value > max_val) fail("INVALID_INPUT", "Balance filter value outside bounds");
  return value;
}

static bool balance_strict_bool(int t) {
  if (t < 0) fail("INVALID_INPUT", "Boolean balance flag required");
  int len = tokens[t].end - tokens[t].start;
  if (len == 4 && memcmp(input + tokens[t].start, "true", 4) == 0) return true;
  if (len == 5 && memcmp(input + tokens[t].start, "false", 5) == 0) return false;
  fail("INVALID_INPUT", "Balance full_balance flag must be boolean");
  return false;
}

static void balance_parse_filters(int payload, BalanceFilters *out) {
  memset(out, 0, sizeof *out);
  int obj = field(payload, "balance");
  if (obj < 0 || tokens[obj].type != '{') fail("INVALID_INPUT", "Balance filter object is required");
  bool seen_dusage = false, seen_musage = false, seen_limit = false, seen_full = false;
  for (int p = obj + 1; p < tokens[obj].next;) {
    int k = p, v = k + 1;
    if (eq(k, "dusage")) {
      if (seen_dusage) fail("INVALID_INPUT", "Duplicate balance filter field");
      seen_dusage = true;
      if (!nulltoken(v)) { out->has_dusage = true; out->dusage = balance_strict_uint(v, 0, 100); }
    } else if (eq(k, "musage")) {
      if (seen_musage) fail("INVALID_INPUT", "Duplicate balance filter field");
      seen_musage = true;
      if (!nulltoken(v)) { out->has_musage = true; out->musage = balance_strict_uint(v, 0, 100); }
    } else if (eq(k, "limit")) {
      if (seen_limit) fail("INVALID_INPUT", "Duplicate balance filter field");
      seen_limit = true;
      if (!nulltoken(v)) { out->has_limit = true; out->limit = balance_strict_uint(v, 1, 10000); }
    } else if (eq(k, "full_balance")) {
      if (seen_full) fail("INVALID_INPUT", "Duplicate balance filter field");
      seen_full = true;
      out->full_balance = balance_strict_bool(v);
    } else {
      fail("INVALID_INPUT", "Unsupported balance filter field");
    }
    p = tokens[v].next;
  }
  bool any_filter = out->has_dusage || out->has_musage || out->has_limit;
  if (out->full_balance && any_filter) fail("INVALID_INPUT", "Full balance cannot be combined with chunk filters");
  if (!out->full_balance && !any_filter) fail("INVALID_INPUT", "Specify at least one balance filter or allow full balance");
}

/* The marker lives in RAM. After a restart the kernel goes on with our balance and only the balances record still has
 * its tag: the marker is written again, but only while the kernel carries that very tag. */
static void balance_restore_owner(Root *source, int state_fd, int payload) {
  BalanceOwner recorded, stored;
  BalanceProgress now;
  if (!balance_payload_owner(payload, &recorded)) return;
  balance_kernel_progress(source, &recorded, &now);
  if (!now.ours) return;
  int parent = balance_private_dir(state_fd, "balance", true);
  int dir = balance_private_dir(parent, source->fsid, true);
  close(parent);
  if (!balance_read_owner(dir, &stored)) balance_write_owner(dir, &recorded);
  close(dir);
}

static void balance_prepare(int payload) {
  char alias[128], state_alias[128];
  getstr(payload, "alias", alias, sizeof alias);
  getstr(payload, "state_alias", state_alias, sizeof state_alias);
  if (nroots != 2 || !strcmp(alias, state_alias)) fail("INVALID_SCOPE", "Balance requires filesystem and protected state roots");
  Root *source = findroot(alias);
  Root *state = findroot(state_alias);
  if (state->state != 2 || source->state) fail("STATE_SCOPE_REQUIRED", "Balance ownership stays in the runtime state folder");

  memset(&balance_owner, 0, sizeof balance_owner);
  balance_release_only = false;
  if (balance_dir_fd >= 0) { close(balance_dir_fd); balance_dir_fd = -1; }

  bool is_start = !strcmp(operation, "balance-start");
  bool is_status = !strcmp(operation, "balance-status");
  bool is_pause = !strcmp(operation, "balance-pause");
  bool is_resume = !strcmp(operation, "balance-resume");
  bool is_cancel = !strcmp(operation, "balance-cancel");

  if (!is_start) balance_restore_owner(source, state->fd, payload);

  int parent = balance_private_dir(state->fd, "balance", is_start);
  int dir = parent >= 0 ? balance_private_dir(parent, source->fsid, is_start) : -1;
  if (parent >= 0) close(parent);

  BalanceProgress progress;
  if (is_status) {
    balance_read_owner(dir, &balance_owner);
    if (dir >= 0) close(dir);
  } else if (is_start) {
    char job[97];
    getstr(payload, "job_id", job, sizeof job);
    if (!ascii_id(job)) { if (dir >= 0) close(dir); fail("PROCESS_OWNERSHIP_UNPROVEN", "Invalid balance ownership marker"); }
    balance_parse_filters(payload, &balance_filters);
    balance_kernel_progress(source, &balance_owner, &progress);
    if (progress.active) { if (dir >= 0) close(dir); fail("MAINTENANCE_BUSY", "A balance is already active on this filesystem"); }
    if (scrub_kernel_active(source)) { if (dir >= 0) close(dir); fail("MAINTENANCE_BUSY", "A kernel scrub already owns this filesystem"); }
    if (balance_replace_active(source)) { if (dir >= 0) close(dir); fail("MAINTENANCE_BUSY", "A device replace already owns this filesystem"); }
    /* Delay writing .director-job until immediately before BTRFS_IOC_BALANCE_V2 inside balance_run(). */
    if (!balance_payload_owner(payload, &balance_owner) || strcmp(balance_owner.job, job)) { if (dir >= 0) close(dir); fail("PROCESS_OWNERSHIP_UNPROVEN", "Invalid balance ownership marker"); }
    balance_dir_fd = dir;
  } else if (is_pause || is_resume || is_cancel) {
    char job[97];
    getstr(payload, "owner_job_id", job, sizeof job);
    if (!ascii_id(job)) { if (dir >= 0) close(dir); fail("PROCESS_OWNERSHIP_UNPROVEN", "Invalid balance ownership marker"); }
    int release = field(payload, "release");
    balance_release_only = is_cancel && release >= 0 && balance_strict_bool(release);
    bool recorded = dir >= 0 && balance_read_owner(dir, &balance_owner) && !strcmp(balance_owner.job, job);
    if (!recorded && !balance_release_only) {
      if (dir >= 0) close(dir);
      fail("PROCESS_OWNERSHIP_UNPROVEN", "Balance was not started by the recorded Director job");
    }
    if (!recorded) memset(&balance_owner, 0, sizeof balance_owner);
    balance_kernel_progress(source, &balance_owner, &progress);
    if (balance_release_only) {
      /* Only forgets: never an ioctl on the balance. The marker stays while the kernel carries its tag. */
      if (recorded && !progress.ours) balance_clear_owner(dir);
    } else if (!progress.active) {
      balance_clear_owner(dir);
      close(dir);
      if (is_pause) fail("BALANCE_NOT_RUNNING", "No running Director balance to pause");
      if (is_resume) fail("BALANCE_NOT_PAUSED", "No paused Director balance to resume");
      fail("BALANCE_NOT_RUNNING", "No active Director balance to cancel");
    } else if (!progress.ours) {
      close(dir);
      fail("PROCESS_OWNERSHIP_UNPROVEN", "The active balance is not the one BTRFS Director started");
    } else if (is_pause) {
      if (!progress.running) { close(dir); fail("BALANCE_NOT_RUNNING", "No running Director balance to pause"); }
    } else if (is_resume) {
      if (!progress.paused) { close(dir); fail("BALANCE_NOT_PAUSED", "No paused Director balance to resume"); }
      if (scrub_kernel_active(source)) { close(dir); fail("MAINTENANCE_BUSY", "A kernel scrub already owns this filesystem"); }
      if (balance_replace_active(source)) { close(dir); fail("MAINTENANCE_BUSY", "A device replace already owns this filesystem"); }
    }
    balance_dir_fd = dir;
  } else {
    if (dir >= 0) close(dir);
    fail("OPERATION_FORBIDDEN", "Unknown balance action");
  }

  int remove = (int)(state - roots);
  close(state->fd);
  close(state->mount_fd);
  for (int i = remove; i < nroots - 1; i++) roots[i] = roots[i + 1];
  nroots--;
}

/* The marker of a balance that the kernel no longer carries is removed. */
static void balance_forget_if_gone(const BalanceProgress *after) {
  if (!after->ours && balance_dir_fd >= 0) balance_clear_owner(balance_dir_fd);
}

static void balance_fail_excluded(void) {
  fail("MAINTENANCE_BUSY", "Another device add, remove, replace or resize is running on this filesystem");
}

/* Mixed block groups hold data and metadata together: the kernel takes only identical filters for both. */
static bool balance_mixed_groups(Root *source) {
  struct btrfs_ioctl_feature_flags features = {0};
  return ioctl(source->fd, BTRFS_IOC_GET_FEATURES, &features) == 0 && (features.incompat_flags & BTRFS_FEATURE_INCOMPAT_MIXED_GROUPS);
}

static void balance_run(Root *r) {
  const char *action = operation + 8;
  BalanceProgress before, after;

  if (!strcmp(action, "status") || (!strcmp(action, "cancel") && balance_release_only)) {
    balance_kernel_progress(r, &balance_owner, &after);
    printf("{\"exit\":0,");
    balance_print_status_fields(&after);
    putchar('}');
    return;
  }

  bool is_pause = !strcmp(action, "pause");
  if (is_pause || !strcmp(action, "cancel")) {
    /* Ownership is checked against the kernel immediately before the control ioctl. */
    BalanceOwner disk_owner;
    if (balance_dir_fd < 0 || !balance_read_owner(balance_dir_fd, &disk_owner) || strcmp(disk_owner.job, balance_owner.job)) {
      fail("PROCESS_OWNERSHIP_UNPROVEN", "Balance was not started by the recorded Director job");
    }
    balance_kernel_progress(r, &disk_owner, &before);
    if (!before.active) {
      balance_clear_owner(balance_dir_fd);
      fail("BALANCE_NOT_RUNNING", "Balance is no longer active");
    }
    if (!before.ours) fail("PROCESS_OWNERSHIP_UNPROVEN", "The active balance is not the one BTRFS Director started");
    int rc = ioctl(r->fd, BTRFS_IOC_BALANCE_CTL, (unsigned long)(is_pause ? BTRFS_BALANCE_CTL_PAUSE : BTRFS_BALANCE_CTL_CANCEL));
    if (rc > 0) balance_fail_excluded();
    if (rc < 0) {
      if (errno == ENOTCONN) {
        balance_kernel_progress(r, &balance_owner, &after);
        balance_forget_if_gone(&after);
        fail("BALANCE_NOT_RUNNING", "Balance is no longer running");
      }
      syserr("BALANCE_FAILED");
    }
    balance_kernel_progress(r, &balance_owner, &after);
    balance_forget_if_gone(&after);
    printf("{\"exit\":0,");
    balance_print_status_fields(&after);
    putchar('}');
    return;
  }

  bool is_start = !strcmp(action, "start");
  bool is_resume = !strcmp(action, "resume");
  if (!is_start && !is_resume) fail("OPERATION_FORBIDDEN", "Unknown balance action");

  struct btrfs_ioctl_balance_args args = {0};
  if (is_start) {
    if (balance_filters.full_balance) {
      args.flags = BTRFS_BALANCE_DATA | BTRFS_BALANCE_METADATA | BTRFS_BALANCE_SYSTEM;
    } else {
      if (balance_filters.has_dusage) {
        args.flags |= BTRFS_BALANCE_DATA;
        args.data.flags |= BTRFS_BALANCE_ARGS_USAGE;
        args.data.usage = balance_filters.dusage;
      }
      if (balance_filters.has_musage) {
        args.flags |= BTRFS_BALANCE_METADATA;
        args.meta.flags |= BTRFS_BALANCE_ARGS_USAGE;
        args.meta.usage = balance_filters.musage;
      }
      /* "At most N chunks" is the range 0..N: the single value of ARGS_LIMIT shares its bytes with limit_min,
       * so the kernel moves nothing when fewer than N chunks match. */
      if (balance_filters.has_limit) {
        if (balance_filters.has_dusage || !balance_filters.has_musage) {
          args.flags |= BTRFS_BALANCE_DATA;
          args.data.flags |= BTRFS_BALANCE_ARGS_LIMIT_RANGE;
          args.data.limit_max = balance_filters.limit;
        }
        if (balance_filters.has_musage) {
          args.flags |= BTRFS_BALANCE_METADATA;
          args.meta.flags |= BTRFS_BALANCE_ARGS_LIMIT_RANGE;
          args.meta.limit_max = balance_filters.limit;
        }
      }
    }
    /* The same tag in all three: mixed block groups need identical data and metadata arguments. */
    args.data.vstart = args.meta.vstart = args.sys.vstart = balance_owner.tag[0];
    args.data.vend = args.meta.vend = args.sys.vend = balance_owner.tag[1];
  } else {
    args.flags = BTRFS_BALANCE_RESUME;
  }

  /* Re-check kernel maintenance state immediately before writing owner and calling BTRFS_IOC_BALANCE_V2. */
  if (is_start) {
    balance_kernel_progress(r, &balance_owner, &before);
    if (before.active) fail("MAINTENANCE_BUSY", "A balance is already active on this filesystem");
    if (scrub_kernel_active(r)) fail("MAINTENANCE_BUSY", "A kernel scrub already owns this filesystem");
    if (balance_replace_active(r)) fail("MAINTENANCE_BUSY", "A device replace already owns this filesystem");
    balance_write_owner(balance_dir_fd, &balance_owner);
  } else {
    BalanceOwner disk_owner;
    if (balance_dir_fd < 0 || !balance_read_owner(balance_dir_fd, &disk_owner) || strcmp(disk_owner.job, balance_owner.job)) {
      fail("PROCESS_OWNERSHIP_UNPROVEN", "Balance was not started by the recorded Director job");
    }
    balance_kernel_progress(r, &disk_owner, &before);
    if (!before.active || !before.paused) fail("BALANCE_NOT_PAUSED", "No paused Director balance to resume");
    if (!before.ours) fail("PROCESS_OWNERSHIP_UNPROVEN", "The active balance is not the one BTRFS Director started");
    if (scrub_kernel_active(r)) fail("MAINTENANCE_BUSY", "A kernel scrub already owns this filesystem");
    if (balance_replace_active(r)) fail("MAINTENANCE_BUSY", "A device replace already owns this filesystem");
  }

  int rc = ioctl(r->fd, BTRFS_IOC_BALANCE_V2, &args);
  int saved_errno = rc < 0 ? errno : 0;
  balance_kernel_progress(r, &balance_owner, &after);

  /* A positive result is a kernel refusal: another exclusive device operation. */
  if (rc > 0) {
    balance_forget_if_gone(&after);
    balance_fail_excluded();
  }

  const char *outcome = "failed";
  int exit_code = 0;
  if (rc == 0) {
    outcome = "completed";
    balance_forget_if_gone(&after);
  } else if (saved_errno == EINPROGRESS) {
    balance_forget_if_gone(&after);
    fail("MAINTENANCE_BUSY", "A balance is already active on this filesystem");
  } else if (saved_errno == ECANCELED) {
    if (after.ours && after.paused) {
      outcome = "paused";
    } else if (!after.ours) {
      outcome = "cancelled";
      balance_forget_if_gone(&after);
    } else {
      exit_code = saved_errno;
    }
  } else if (saved_errno == ENOTCONN && is_resume) {
    balance_forget_if_gone(&after);
    fail("BALANCE_NOT_PAUSED", "No paused Director balance to resume");
  } else {
    balance_forget_if_gone(&after);
    errno = saved_errno;
    if (saved_errno == ENOSPC || saved_errno == EDQUOT) fail("NO_SPACE", "Btrfs ran out of space during the balance. Some block groups may already have been moved. Snapshots and replication during the balance also used space. Free space or use usage filters, then start it again.");
    if (saved_errno == EROFS) fail("FILESYSTEM_READONLY", "Filesystem is mounted read-only");
    if (saved_errno == EINVAL && balance_mixed_groups(r)) fail("BALANCE_MIXED_GROUPS", "This filesystem keeps data and metadata in the same block groups, so Btrfs needs one filter for both. Use the same data and metadata usage limit, or a full balance. Nothing was rebalanced.");
    syserr("BALANCE_FAILED");
  }

  printf("{\"exit\":%d,\"outcome\":\"%s\",\"errno\":%d,\"state_after_ioctl\":\"%llu\",",
         exit_code, outcome, saved_errno, (unsigned long long)args.state);
  balance_print_status_fields(&after);
  /* The counters of this run; after a completed balance the kernel reports none any more. */
  if (rc == 0 || saved_errno == ECANCELED) printf(",\"moved\":\"%llu\"", (unsigned long long)args.stat.completed);
  putchar('}');
}

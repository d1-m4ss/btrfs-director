import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, nav, setup, tab } from "./support.mjs";

const token = (path) => Buffer.from(path).toString("base64url");

function diffInventory() {
  const inv = structuredClone(inventory);
  const fs = inv.filesystems[0];
  const baseSnap = fs.subvolumes.find((s) => s.ref.uuid === "c");
  fs.subvolumes.push({
    ...structuredClone(baseSnap),
    name: ".btrfs-director/snapshots/snap2",
    cgen: 200,
    otime_sec: 1766318400,
    ref: {
      ...structuredClone(baseSnap.ref),
      uuid: "c2",
      subvol_id: "260",
      path_token: token(".btrfs-director/snapshots/snap2"),
    },
  });
  baseSnap.cgen = 100;
  baseSnap.otime_sec = 1766232000;
  return inv;
}

const findBtn = (scope, label) =>
  [...scope.querySelectorAll("button")].find((n) => n.textContent.trim() === label);

test("File Manager / Diff stays open across periodic refresh and runs unified Diff + D3 Restore + Jobs delete flow", async () => {
  const inv = diffInventory();
  const calls = [];
  let diffJob = null;
  const deletedJobs = [];

  const view = setup(inv, (action, payload) => {
    calls.push({ action, payload });
    if (action === "files") {
      return {
        entries: [
          { name: "notes.txt", type: "file", path_token: token("notes.txt"), size: 120, mtime: 1766232000, mode: 33188, uid: 0, gid: 0 },
        ],
        total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "",
      };
    }
    if (action === "diff_info") {
      return {
        fsid: inv.filesystems[0].fsid, is_live: Boolean(payload.is_live), swapped: false,
        from_ref: payload.from_ref, to_ref: payload.to_ref || null,
        from_meta: { name: ".btrfs-director/snapshots/snap", otime: 1766232000, ref: payload.from_ref },
        to_meta: payload.is_live ? { name: "Current data" } : { name: ".btrfs-director/snapshots/snap2", otime: 1766318400, ref: payload.to_ref },
        nested_subvolumes: [], reusable_job: null,
      };
    }
    if (action === "diff_start") {
      diffJob = {
        id: "jdiff001", schema: 1, type: "diff", state: "running",
        created: 1766318400, started_at: 1766318400, updated: 1766318400,
        scope: { objects: [payload.from_ref, payload.to_ref || payload.from_ref], targets: [], exclusions: [] },
        payload: {
          is_live: Boolean(payload.is_live), prefix: "",
          from_ref: payload.from_ref, to_ref: payload.to_ref || null,
          from_meta: { name: ".btrfs-director/snapshots/snap", otime: 1766232000, ref: payload.from_ref },
          to_meta: { name: ".btrfs-director/snapshots/snap2", otime: 1766318400, ref: payload.to_ref },
        },
        stages: [{ name: "comparing", time: 1766318400 }],
        retained: [],
        diff: { cache_status: "running", expires: 0, is_live: false },
      };
      return { job: diffJob, diff: diffJob.diff };
    }
    if (action === "jobs") {
      const list = diffJob && !deletedJobs.includes(diffJob.id) ? [diffJob] : [];
      return {
        active: list.filter((j) => ["queued", "running"].includes(j.state)),
        jobs: list.filter((j) => !["queued", "running"].includes(j.state)),
        running: list.filter((j) => ["queued", "running"].includes(j.state)).length,
        total: list.length, offset: 0, limit: 100,
        policy: { days: 7 }, services: { paused: false, state: "running" },
      };
    }
    if (action === "diff_page") {
      return {
        job: diffJob, diff: diffJob.diff, ready: true, cache_missing: false, truncated: false,
        counts: { total: 4, added: 1, modified: 1, deleted: 1, renamed: 0, attributes: 1, changed_bytes: 4096 },
        path: payload.path || "", view: payload.view || "folders", offset: 0, limit: 200, total: 4,
        entries: [
          { name: "new.txt", path: "new.txt", path_token: token("new.txt"), kind: "added", entry_type: "file", size: 512, mtime: 1766318400, changed_bytes: 0, deleted_items: 0, available: true },
          { name: "gone.txt", path: "gone.txt", path_token: token("gone.txt"), kind: "deleted", entry_type: "file", size: 100, mtime: 1766232000, changed_bytes: 0, deleted_items: 0, available: true },
          { name: "attr.sh", path: "attr.sh", path_token: token("attr.sh"), kind: "attributes", entry_type: "file", size: 200, mtime: 1766318400, changed_bytes: 0, deleted_items: 0, available: true },
          { name: "link.cfg", path: "link.cfg", path_token: token("link.cfg"), kind: "modified", entry_type: "symlink", size: null, mtime: 1766318400, changed_bytes: 4096, deleted_items: 0, available: true },
        ],
      };
    }
    if (action === "review" && payload.action === "restore") {
      return { token: "revtok1", summary: { mode: payload.mode, files: 1, bytes: 512, selection: payload.selection.path_tokens, conflicts: [], links: [], metadata: { files: 1 } } };
    }
    if (action === "jobs_delete_one") {
      deletedJobs.push(payload.job_id);
      return { deleted: 1, job_id: payload.job_id, message: "Deleted 1 finished job record." };
    }
  });

  view.dom.window.document.body.append(view.root);
  try {
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");

  // Entry button renamed to "File Manager / Diff"
  const fmBtn = view.doc.querySelector('tr[data-snapshot-uuid="c"] [data-file-manager]');
  assert.equal(fmBtn.textContent, "File Manager / Diff");
  await click(fmBtn);

  const mgr = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  assert.ok(mgr, "File Manager / Diff opens");
  assert.match(mgr.querySelector("h3").textContent, /Snapshot File Manager \/ Diff/);

  // Regression: periodic refresh does NOT close open File Manager / Diff
  await view.app.refresh();
  await flush();
  assert.ok(view.doc.querySelector('[aria-label="Snapshot File Manager"]'), "Dialog stays open across periodic refresh");

  // Diff is Off by default; turn On -> select snapshot -> Compare -> non-blocking loader keeps files visible
  const toggle = mgr.querySelector("[data-diff-toggle]");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  await click(toggle);
  assert.equal(toggle.getAttribute("aria-pressed"), "true");

  const select = mgr.querySelector('[aria-label="Compare with"]');
  select.value = "c2";
  select.dispatchEvent(new view.dom.window.Event("change"));
  await flush();

  await click(mgr.querySelector("[data-diff-compare]"));
  assert.match(mgr.querySelector(".btrd-diff-running").textContent, /Comparing…/);
  assert.match(mgr.querySelector(".btrd-explorer-list").textContent, /notes\.txt/, "File Manager list stays visible under running diff loader");

  // Close and simulate completed diff in Jobs -> Open Diff
  await click(mgr.querySelector(".btrd-explorer-close"));
  diffJob = {
    ...diffJob,
    state: "completed",
    finished_at: 1766318445,
    diff: { cache_status: "ready", expires: 1766404845, is_live: false },
  };
  await nav(view.doc, "Jobs");
  await flush();

  const openDiffBtn = view.doc.querySelector('[data-open-diff="jdiff001"]');
  assert.ok(openDiffBtn, "Jobs shows Open Diff button for ready diff cache");
  await click(openDiffBtn);

  const mgr2 = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  assert.match(mgr2.textContent, /Older \(From\):/);
  assert.match(mgr2.textContent, /Newer \(To\):/);
  assert.match(mgr2.textContent, /Attributes only/);
  assert.match(mgr2.textContent, /Symlink/);

  // Mixed Added + Deleted selection rejected cleanly without hitting backend
  await click(mgr2.querySelector('[aria-label="Select new.txt"]'));
  await click(mgr2.querySelector('[aria-label="Select gone.txt"]'));
  await click(mgr2.querySelector('[aria-label="Restore selected changes"]'));
  assert.match(mgr2.textContent, /Restore them separately/);

  // D3 Restore: restoring Added item offers all 3 modes (including copy-beside) and sends to_ref ("c2")
  await click(mgr2.querySelector('[aria-label="Clear diff selection"]'));
  await click(mgr2.querySelector('[aria-label="Restore new.txt"]'));
  const modeSel = mgr2.querySelector('[aria-label="Restore mode"]');
  assert.deepEqual([...modeSel.options].map((o) => o.value), ["new-only", "copy-beside", "overwrite"]);
  modeSel.value = "copy-beside";
  modeSel.dispatchEvent(new view.dom.window.Event("change"));
  await click(findBtn(mgr2, "Review restore"));
  const revCall = calls.find((c) => c.action === "review" && c.payload?.action === "restore");
  assert.equal(revCall?.payload?.mode, "copy-beside");
  assert.equal(revCall?.payload?.ref?.uuid, "c2", "Added item restores from Newer (To) snapshot ref");
  assert.match(mgr2.textContent, /Copy next to current item/);

  // Close and delete diff record from Jobs
  await click(mgr2.querySelector(".btrd-explorer-close"));
  await click(findBtn(view.doc, "Delete record"));
  await click(findBtn(view.doc, "Confirm delete"));
  assert.deepEqual(deletedJobs, ["jdiff001"]);
  } finally {
    view.app.stop?.();
    view.dom.window.close();
  }
});

test("BTRFS Diff hides sleeping HDD unread card when showing cached diff and surfaces diff_start warning", async () => {
  const inv = diffInventory();
  inv.refresh = { hdd: 0, ssd: 30 };
  inv.filesystems[0].media = "hdd";
  const fs = inv.filesystems[0];
  const snap1 = fs.subvolumes.find((s) => s.ref.uuid === "c");
  const snap2 = fs.subvolumes.find((s) => s.ref.uuid === "c2");
  let startCalls = 0;
  let filesCalls = 0;
  const cachedJob = {
    id: "jdiff_hdd",
    type: "diff",
    state: "completed",
    created: 1766318400,
    started_at: 1766318401,
    finished_at: 1766318410,
    payload: {
      from_ref: snap1.ref,
      to_ref: snap2.ref,
      is_live: false,
      prefix: "",
      from_meta: { name: snap1.name, otime: snap1.otime_sec },
      to_meta: { name: snap2.name, otime: snap2.otime_sec },
    },
    evidence: { summary: { total: 1, added: 0, modified: 0, deleted: 0, renamed: 1, attributes: 0, changed_bytes: 0, truncated: false, limit: 100000 } },
    diff: { cache_status: "ready", expires: 1766404845, is_live: false },
    retained: [],
  };
  const view = setup(inv, (action, payload) => {
    if (action === "jobs") return [cachedJob];
    if (action === "files") {
      filesCalls++;
      return { entries: [], total: 0, offset: 0, limit: 200 };
    }
    if (action === "diff_info") {
      return {
        fsid: fs.fsid, is_live: Boolean(payload.is_live), swapped: false,
        from_ref: payload.from_ref, to_ref: payload.to_ref || null,
        from_meta: { name: snap1.name, otime: snap1.otime_sec, ref: snap1.ref },
        to_meta: { name: snap2.name, otime: snap2.otime_sec, ref: snap2.ref },
        nested_subvolumes: [], reusable_job: null,
      };
    }
    if (action === "diff_page") {
      return {
        job: cachedJob,
        ready: true,
        cache_missing: false,
        truncated: false,
        limit: 100000,
        counts: { total: 1, added: 0, modified: 0, deleted: 0, renamed: 1, attributes: 0, changed_bytes: 0 },
        top_folders: [{ name: "docs", count: 1 }],
        entries: [
          { kind: "renamed", entry_type: "unknown", path: "docs/moved-dir", path_token: token("docs/moved-dir"), name: "moved-dir", old_path: "docs/old-dir", available: true },
        ],
        total: 1,
        path: "",
        view: "flat",
      };
    }
    if (action === "diff_start") {
      startCalls++;
      return {
        job: { ...cachedJob, id: "jdiff_warn", state: "queued" },
        warning: "The job is queued, but it could not be started now.",
      };
    }
  });
  view.dom.window.document.body.append(view.root);
  try {
    await view.app.refresh();
    await nav(view.doc, "Jobs");
    await flush();
    await click(view.doc.querySelector('[data-open-diff="jdiff_hdd"]'));
    await flush();

    const mgr = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
    const statusBox = mgr.querySelector("[data-explorer-status]");
    assert.equal(filesCalls, 0, "Opening cached Diff on sleeping HDD must not read snapshot files");
    assert.equal(statusBox.hidden, true, "Sleeping HDD unread card must be hidden while showing Diff");
    // Unknown renamed entry must NOT show a Download button when enrich=false
    assert.equal(mgr.querySelector('[aria-label="Download docs/moved-dir"]'), null, "Renamed entry with unknown type must not offer Download");

    // Switching Diff Off brings back the unread card cleanly
    await click(mgr.querySelector("[data-diff-toggle]"));
    assert.equal(statusBox.hidden, false, "Unread card reappears when Diff is turned Off");

    // Turn Diff back On, trigger Compare with warning -> warning is visible in UI
    await click(mgr.querySelector("[data-diff-toggle]"));
    const select = mgr.querySelector('[aria-label="Compare with"]');
    select.value = "c2";
    select.dispatchEvent(new view.dom.window.Event("change"));
    await flush();
    await click(mgr.querySelector("[data-diff-compare]"));
    await flush();
    assert.equal(startCalls, 1);
    assert.match(mgr.querySelector(".btrd-diff-banner").textContent, /could not be started now/);
  } finally {
    view.app.stop?.();
    view.dom.window.close();
  }
});

test("Diff uses old_path_token for modified file in renamed folder, hides Download for unknown attributes, and guards missing original subvolume", async () => {
  const inv = diffInventory();
  const fs = inv.filesystems[0];
  const snap1 = fs.subvolumes.find((s) => s.ref.uuid === "c");
  const snap2 = fs.subvolumes.find((s) => s.ref.uuid === "c2");
  // Remove original parent subvolume link so rollbackTarget() returns null (missing original)
  snap1.parent_uuid = "missing-parent-uuid";
  const calls = [];
  const diffJob = {
    id: "jdiff_edge",
    type: "diff",
    state: "completed",
    created: 1766318400,
    started_at: 1766318401,
    finished_at: 1766318410,
    payload: {
      from_ref: snap1.ref,
      to_ref: snap2.ref,
      is_live: false,
      prefix: "",
      from_meta: { name: snap1.name, otime: snap1.otime_sec },
      to_meta: { name: snap2.name, otime: snap2.otime_sec },
    },
    evidence: { summary: { total: 3, added: 0, modified: 1, deleted: 1, renamed: 0, attributes: 1, changed_bytes: 256, truncated: false, limit: 100000 } },
    diff: { cache_status: "ready", expires: 1766404845, is_live: false },
    retained: [],
  };

  const view = setup(inv, (action, payload) => {
    calls.push({ action, payload });
    if (action === "jobs") return [diffJob];
    if (action === "diff_info") {
      return {
        fsid: fs.fsid, is_live: false, swapped: false,
        from_ref: payload.from_ref, to_ref: payload.to_ref || null,
        from_meta: { name: snap1.name, otime: snap1.otime_sec, ref: snap1.ref },
        to_meta: { name: snap2.name, otime: snap2.otime_sec, ref: snap2.ref },
        nested_subvolumes: [], reusable_job: null,
      };
    }
    if (action === "diff_page") {
      return {
        job: diffJob, ready: true, cache_missing: false, truncated: false, limit: 100000,
        counts: { total: 3, added: 0, modified: 1, deleted: 1, renamed: 0, attributes: 1, changed_bytes: 256 },
        top_folders: [{ name: "dir2", count: 1 }],
        entries: [
          { kind: "modified", entry_type: "file", path: "dir2/child.txt", path_token: token("dir2/child.txt"), name: "child.txt", old_path: "dir/child.txt", old_path_token: token("dir/child.txt"), changed_bytes: 256, available: true },
          { kind: "deleted", entry_type: "file", path: "gone.txt", path_token: token("gone.txt"), name: "gone.txt", available: true },
          { kind: "attributes", entry_type: "unknown", path: "some-folder", path_token: token("some-folder"), name: "some-folder", available: true },
        ],
        total: 3, path: "", view: "flat",
      };
    }
    if (action === "review" && payload.action === "restore") {
      return { token: "revtok_edge", summary: { mode: payload.mode, files: 1, bytes: 256, selection: payload.selection.path_tokens, conflicts: [], links: [], metadata: { files: 1 } } };
    }
  });
  view.dom.window.document.body.append(view.root);
  try {
    await view.app.refresh();
    await nav(view.doc, "Jobs");
    await flush();
    await click(view.doc.querySelector('[data-open-diff="jdiff_edge"]'));
    await flush();
    const mgr = view.doc.querySelector('[aria-label="Snapshot File Manager"]');

    // attributes + entry_type === "unknown" must NOT show Download button
    assert.equal(mgr.querySelector('[aria-label="Download some-folder"]'), null);

    // Restore deleted item when original subvolume is missing: dest unselected, mode defaults to new-only, submit shows error
    await click(mgr.querySelector('[aria-label="Restore gone.txt"]'));
    const destSel = mgr.querySelector('[aria-label="Destination"]');
    const modeSel = mgr.querySelector('[aria-label="Restore mode"]');
    assert.equal(destSel.value, "", "Missing original subvolume must leave Destination unselected");
    assert.equal(modeSel.value, "new-only", "Missing original subvolume must default to new-only even for deleted items");
    await click(findBtn(mgr, "Review restore"));
    assert.match(mgr.querySelector(".btrd-menu-error").textContent, /Choose a restore destination/);

    // Restore modified file inside renamed folder: Version dropdown shows old path and Older sends old_path_token
    await click(findBtn(mgr, "Close restore form"));
    await click(mgr.querySelector('[aria-label="Restore child.txt"]'));
    const verSel = mgr.querySelector('[aria-label="Version"]');
    assert.match(verSel.options[0].textContent, /Old path \(dir\/child\.txt\)/);
    verSel.value = "from";
    verSel.dispatchEvent(new view.dom.window.Event("change"));
    const destSel2 = mgr.querySelector('[aria-label="Destination"]');
    destSel2.value = "b";
    destSel2.dispatchEvent(new view.dom.window.Event("change"));
    await click(findBtn(mgr, "Review restore"));
    const rev = calls.find((c) => c.action === "review" && c.payload?.action === "restore");
    assert.equal(rev?.payload?.ref?.uuid, "c");
    assert.deepEqual([...rev?.payload?.selection?.path_tokens], [token("dir/child.txt")]);
  } finally {
    view.app.stop?.();
    view.dom.window.close();
  }
});

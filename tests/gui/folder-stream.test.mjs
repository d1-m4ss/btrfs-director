// File Manager streams a folder as a ZIP without the 512 MiB RAM budget; Prepare ZIP preview
// explains the limit with the real estimate and offers the streaming fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const folderToken = Buffer.from("restore-20250101").toString("base64url");
const folderEntry = {
  path_token: folderToken,
  name: "restore-20250101",
  type: "directory",
  size: 0,
  mtime: 1766232000,
  mode: 16877,
  uid: 0,
  gid: 0,
  boundary: false,
};
const snapshotUuid = "6099f060-8506-7147-9371-428b4229553b";

function inventory() {
  return inventoryWith([
    subvolume("data", "db0aec81-f2e3-b549-a8ed-680f7b12e05f"),
    subvolume("data/restore-20250101", snapshotUuid, {
      ro: true,
      parent_uuid: "db0aec81-f2e3-b549-a8ed-680f7b12e05f",
    }),
  ]);
}

async function openManager(t, handler) {
  const inv = inventory();
  const view = setup(inv, (action, payload) => {
    if (action === "files")
      return {
        entries: [folderEntry],
        total: 1,
        offset: 0,
        limit: 100,
        display_path: "/",
        parent_token: "",
      };
    return handler(action, payload);
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  const filter = view.doc.querySelector('select[aria-label="Filter subvolumes"]');
  filter.value = "snapshots";
  filter.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
  await flush();
  await click(view.doc.querySelector(`[data-ref-uuid="${snapshotUuid}"]`));
  await click(view.doc.querySelector('[data-action="files"]'));
  const manager = view.doc.querySelector(
    '[role="dialog"][aria-label="Snapshot File Manager"]',
  );
  assert.ok(manager);
  return { view, manager };
}

const button = (scope, label) =>
  [...scope.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === label,
  );

test("File Manager has a Download folder stream button that grants a one-use ZIP download", async (t) => {
  const { view, manager } = await openManager(t, (action) => {
    if (action === "archive_stream")
      return {
        token: "stream-token",
        expires: 1,
        url: "/plugins/btrfs.director/backend/BTRDDownload.php?token=stream-token",
        excluded: 1,
      };
    return undefined;
  });
  const download = manager.querySelector('button[aria-label="Download folder"]');
  assert.ok(download);
  assert.equal(download.textContent.trim(), "Download folder");
  assert.equal(download.disabled, true);
  assert.match(download.title, /no 512 MiB limit/);
  await click(button(manager, "Select page"));
  assert.equal(download.disabled, false);
  await click(download);
  await flush();
  const call = view.calls.find((entry) => entry.action === "archive_stream");
  assert.ok(call);
  assert.deepEqual(JSON.parse(JSON.stringify(call.payload)), {
    selection: {
      ref: JSON.parse(
        JSON.stringify(
          view.calls
            .filter((entry) => entry.action === "files")
            .at(-1).payload.ref,
        ),
      ),
      path_tokens: [folderToken],
    },
  });
  assert.equal(call.payload.selection.ref.uuid, snapshotUuid);
  assert.equal(
    view.calls.some((entry) => entry.action === "artifact_download"),
    false,
  );
  assert.equal(manager.querySelector(".btrd-explorer-restore").hidden, true);
  assert.match(manager.textContent, /Download started; excluded 1 nested subvolume\./);
});

test("Download folder reports a failed grant request and re-enables the button", async (t) => {
  let rejectDownload;
  const pending = new Promise((resolve, reject) => {
    rejectDownload = reject;
  });
  const { view, manager } = await openManager(t, (action) => {
    if (action === "archive_stream") return pending;
    return undefined;
  });
  await click(button(manager, "Select page"));
  const download = manager.querySelector('button[aria-label="Download folder"]');
  assert.equal(download.disabled, false);
  download.click();
  await flush(1);
  assert.equal(download.disabled, true, "disabled while the grant request runs");
  rejectDownload(new Error("The snapshot changed"));
  await flush(20);
  assert.equal(download.disabled, false);
  const alert = manager.querySelector('[role="alert"]');
  assert.ok(alert);
  assert.match(alert.textContent, /The folder download could not be started\. The snapshot changed/);
});

test("Prepare ZIP above 512 MiB shows the real estimate, limit and Download folder fallback", async (t) => {
  const { view, manager } = await openManager(t, (action) => {
    if (action === "review")
      return {
        token: null,
        action: "archive",
        scope: {
          objects: [
            view.calls
              .filter((entry) => entry.action === "files")
              .at(-1).payload.ref,
          ],
          targets: [],
          exclusions: [],
        },
        summary: {
          ok: false,
          over_limit: true,
          code: "ARCHIVE_LIMIT",
          files: 27,
          directories: 3,
          estimated_bytes: 13207024435,
          exclusions: [],
          max_bytes: 536870912,
          message: "Archive exceeds the 512 MiB staging budget",
        },
      };
    if (action === "archive_stream") return { token: "stream-token", expires: 1, url: "" };
    return undefined;
  });
  await click(button(manager, "Select page"));
  await click(manager.querySelector('button[aria-label="Prepare ZIP"]'));
  const dialog = view.doc.querySelector('[role="dialog"][aria-label="Prepare ZIP"]');
  assert.ok(dialog);
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /Review Prepare ZIP/);
  assert.match(dialog.textContent, /Files/);
  assert.match(dialog.textContent, /27/);
  assert.match(dialog.textContent, /Directories/);
  assert.match(dialog.textContent, /3/);
  assert.match(dialog.textContent, /Estimated size/);
  assert.match(dialog.textContent, /12\.3 GiB/);
  assert.match(dialog.textContent, /Size limit/);
  assert.match(dialog.textContent, /512 MiB/);
  assert.match(dialog.textContent, /Estimated size 12\.3 GiB · ZIP limit 512 MiB/);
  assert.match(
    dialog.textContent,
    /Prepare ZIP builds the archive in memory\. Use Download folder to stream it directly, or copy the folder via SMB\/SSH; otherwise select fewer files\./,
  );
  assert.equal(dialog.querySelector("[data-confirm]"), null);
  assert.equal(dialog.querySelector("pre"), null);
  assert.doesNotMatch(dialog.textContent, /"estimated_bytes"|"max_bytes"/);
  const stream = button(dialog, "Download folder");
  assert.ok(stream);
  await click(stream);
  await flush();
  const call = view.calls.find((entry) => entry.action === "archive_stream");
  assert.ok(call);
  assert.deepEqual(
    JSON.parse(JSON.stringify(call.payload.selection.path_tokens)),
    [folderToken],
  );
  assert.equal(call.payload.selection.ref.uuid, snapshotUuid);
  await click(button(dialog, "Back"));
  await flush();
  assert.equal(dialog.querySelector("[data-review-submit]").hidden, false);
});

test("Blocked Prepare ZIP's Download folder guards a pending request and reports errors", async (t) => {
  let rejectDownload;
  const pending = new Promise((resolve, reject) => {
    rejectDownload = reject;
  });
  const { view, manager } = await openManager(t, (action) => {
    if (action === "review")
      return {
        token: null,
        action: "archive",
        summary: {
          ok: false,
          over_limit: true,
          code: "ARCHIVE_LIMIT",
          files: 1,
          directories: 1,
          estimated_bytes: 13207024435,
          exclusions: [],
          max_bytes: 536870912,
          message: "Archive exceeds the 512 MiB staging budget",
        },
      };
    if (action === "archive_stream") return pending;
    return undefined;
  });
  await click(button(manager, "Select page"));
  await click(manager.querySelector('button[aria-label="Prepare ZIP"]'));
  const dialog = view.doc.querySelector('[role="dialog"][aria-label="Prepare ZIP"]');
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  const stream = button(dialog, "Download folder");
  stream.click();
  stream.click();
  await flush(5);
  assert.equal(
    view.calls.filter((entry) => entry.action === "archive_stream").length,
    1,
  );
  assert.equal(stream.disabled, true);
  rejectDownload(new Error("Archive selection changed"));
  await flush(20);
  assert.equal(stream.disabled, false);
  assert.match(
    dialog.textContent,
    /The folder download could not be started\. Archive selection changed/,
  );
});

test("Prepare ZIP blocked by the bounded preview explains the streaming alternative", async (t) => {
  const { view, manager } = await openManager(t, (action) => {
    if (action === "review")
      return {
        token: null,
        action: "archive",
        summary: {
          ok: false,
          over_limit: true,
          limited_preview: true,
          code: "ARCHIVE_LIMIT",
          max_bytes: 536870912,
          message: "Archive selection exceeds the bounded preview limit; select fewer paths",
        },
      };
    return undefined;
  });
  await click(button(manager, "Select page"));
  await click(manager.querySelector('button[aria-label="Prepare ZIP"]'));
  const dialog = view.doc.querySelector('[role="dialog"][aria-label="Prepare ZIP"]');
  await click(dialog.querySelector("[data-review-submit]"));
  await flush();
  assert.match(dialog.textContent, /Review Prepare ZIP/);
  assert.match(dialog.textContent, /ZIP limit/);
  assert.match(dialog.textContent, /512 MiB/);
  assert.match(dialog.textContent, /Archive selection exceeds the bounded preview limit/);
  assert.match(dialog.textContent, /Use Download folder to stream it directly/);
  assert.ok(button(dialog, "Download folder"));
  assert.equal(dialog.querySelector("[data-confirm]"), null);
});

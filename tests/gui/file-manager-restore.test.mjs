// File Manager and restore review as in ZFS Director: symbolic links, preserved metadata, earlier jobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const token = (path) => Buffer.from(path).toString("base64url");
const entry = (name, type, extra = {}) => ({
  name,
  type,
  path_token: token("app/" + name),
  size: 1,
  mtime: 1766232000,
  mode: 33188,
  uid: 0,
  gid: 0,
  ...extra,
});
const entries = [
  entry("a.conf", "file"),
  entry("current", "symlink", { link_token: token("a.conf") }),
  entry("control.sock", "special"),
];
// "aaa-other" sorts first: the restore form must still start on the snapshot's own subvolume.
const volumes = () => [
  subvolume("aaa-other", "a"),
  subvolume("photos", "b"),
  subvolume("photos-snap", "c", { ro: true, parent_uuid: "b" }),
];
const plan = {
  files: 1,
  bytes: 10,
  selection: [token("app")],
  conflicts: [],
  links: [{ path_token: token("app/current"), target_token: token("a.conf") }],
  metadata: { files: 1, directories: 1, symlinks: 1, hardlinks: 2, sparse: 1, acl: 3, xattrs: 4, capabilities: 1, owners: ["0:0", "99:100"] },
};
const earlier = (snapshotUuid) => ({
  id: "j9",
  type: "restore",
  state: "completed",
  stages: [],
  payload: { ref: { uuid: snapshotUuid }, destination: { uuid: "b" }, mode: "new-only", name: "restored-old" },
});

async function open(jobs = [], summary = plan) {
  const view = setup(inventoryWith(volumes()), (action) => {
    if (action === "files") return { entries, total: 3, offset: 0, limit: 100, display_path: "/app", parent_token: "" };
    if (action === "review") return { token: "t", summary };
    if (action === "jobs") return { active: [], jobs, total: jobs.length, offset: 0, limit: 100 };
    if (action === "download") return { url: "#download" };
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  await click([...view.doc.querySelectorAll('tr[data-snapshot-uuid="c"] button')].find((n) => n.textContent === "File Manager / Diff"));
  await flush();
  view.manager = view.doc.querySelector('[aria-label="Snapshot File Manager"]');
  assert.ok(view.manager);
  return view;
}
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
const box = (view, name) => view.manager.querySelector('input[aria-label="Select ' + name + '"]');

test("a symbolic link shows its target and is selectable; a special file is not", async () => {
  const view = await open();
  assert.match(view.manager.querySelector(".btrd-file-table").textContent, /Symbolic link → a\.conf · restored as a link, not followed/);
  assert.equal(box(view, "current").disabled, false);
  assert.equal(box(view, "control.sock").disabled, true);
  await click(button(view.manager, "Select page"));
  assert.equal(view.manager.querySelector('[aria-label="Review selected files"]').textContent, "Selected: 2 items");
  assert.equal(
    view.manager.querySelector(".btrd-explorer-selection-context").textContent,
    "Across all folders and pages · 1 file · 1 symbolic link",
  );
  view.close();
});

test("the restore form starts on the original subvolume and the review names links and metadata", async () => {
  const view = await open();
  await click(box(view, "a.conf"));
  await click(button(view.manager, "Restore files"));
  const destination = view.manager.querySelector('select[aria-label="Destination"]');
  assert.equal(destination.value, "b");
  await click(button(view.manager, "Review restore"));
  const panel = view.manager.querySelector(".btrd-restore-review");
  assert.match(panel.textContent, /1 file · 1 symbolic link · /);
  assert.match(panel.textContent, /Symbolic links \(restored as links; targets are not followed\)app\/current → a\.conf/);
  assert.equal(panel.querySelector(".btrd-preserved strong").textContent, "Will be preserved");
  assert.doesNotMatch(panel.textContent, /Existing folders/);
  assert.deepEqual(
    [...panel.querySelectorAll(".btrd-preserved li")].map((node) => node.textContent),
    [
      "Owner, group, mode and modification time (owners 0:0, 99:100)",
      "3 items with ACL",
      "4 items with extended attributes",
      "1 item with file capabilities",
      "2 hard-linked files stay linked",
      "1 sparse file keeps its holes",
    ],
  );
  view.close();
});

test("an overwrite says which metadata it keeps and which links leave the restored folder", async () => {
  const link = (path, target) => ({ path_token: token(path), target_token: token(target) });
  const view = await open([], {
    ...plan,
    links: [
      link("app/sibling", "../other/file"),
      link("app/absolute", "/etc/hostname"),
      link("app/climbing", "../../secret"),
      link("app/chained", "deep/link/../../secret"),
    ],
  });
  await click(box(view, "a.conf"));
  await click(button(view.manager, "Restore files"));
  const mode = [...view.manager.querySelectorAll("select")].find((node) => node.querySelector('option[value="overwrite"]'));
  mode.value = "overwrite";
  mode.dispatchEvent(new view.dom.window.Event("change"));
  await click(button(view.manager, "Review restore"));
  const panel = view.manager.querySelector(".btrd-restore-review");
  assert.equal(panel.querySelector(".btrd-preserved strong").textContent, "Will be preserved");
  assert.match(panel.querySelector(".btrd-preserved").textContent, /Existing folders keep their current metadata/);
  assert.deepEqual(
    [...panel.querySelectorAll(".btrd-links li")].map((node) => node.textContent),
    [
      "app/sibling → ../other/file",
      "app/absolute → /etc/hostname · points outside the restored folder",
      "app/climbing → ../../secret · points outside the restored folder",
      "app/chained → deep/link/../../secret · may point outside the restored folder",
    ],
  );
  view.close();
});

test("earlier restore jobs of this snapshot are shown when the File Manager is opened again", async () => {
  const view = await open([earlier("c"), { ...earlier("zz"), id: "j8" }]);
  const cards = view.manager.querySelectorAll(".btrd-explorer-job");
  assert.equal(cards.length, 1);
  assert.match(cards[0].textContent, /Restore · Completed/);
  assert.match(cards[0].textContent, /\/mnt\/pool\/photos\/restored-old/);
  view.close();
});

test("the newest job leads, whatever its ID sorts like", async () => {
  const view = await open([
    { ...earlier("c"), id: "jffff", state: "completed", created: 100 },
    { ...earlier("c"), id: "j0000", state: "failed", error: "NO_SPACE", created: 200 },
  ]);
  assert.match(view.manager.querySelector(".btrd-explorer-job-summary > span").textContent, /Restore · Failed/);
  view.close();
});

test("a single file download says where to look for the file", async () => {
  const view = await open();
  await click(button(view.manager.querySelector(".btrd-file-table"), "Download"));
  assert.match(view.manager.textContent, /Download requested\. Check browser Downloads for the saved file\./);
  view.close();
});

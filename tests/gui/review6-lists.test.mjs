// S20: lists. One unreadable disk must not freeze the definitions of another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const policy = (name, fsid, extra = {}) => ({
  id: name, revision: 1, kind: "policy", name, enabled: true,
  source: { fsid, uuid: "b", subvol_id: "354", path_token: Buffer.from("photos").toString("base64url"), mount_identity: { mount_id: "1" } },
  targets: [], scope: { objects: [], targets: [], exclusions: [] },
  timing: { frequency: "daily", hour: 1, minute: 0, timezone: "UTC" }, retention: { daily: 3 },
  ...extra,
});

async function buttonsOf(t, fsid) {
  const inv = inventoryWith([subvolume("photos", "b")]);
  inv.filesystems.push({ fsid: "z", mountpoint: "/mnt/broken", ro: false, complete: false, checked: true, subvolumes: [], root_ref: { kind: "filesystem", fsid: "z", subvol_id: "5" } });
  inv.complete = inv.mutable = false;
  inv.issues = [{ mountpoint: "/mnt/broken", code: "NATIVE_DISCOVERY_FAILED", message: "no" }];
  const view = setup(inv, (action) => (action === "definitions" ? [policy("mine", fsid)] : undefined));
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  await click(view.doc.querySelector('[data-definition-id="mine"]') ?? [...view.doc.querySelectorAll("button, tr")].find((n) => n.textContent.includes("mine")));
  const all = [...view.doc.querySelectorAll("button")];
  const state = (label) => {
    const node = all.find((n) => n.textContent === label);
    assert.ok(node, label);
    return !node.disabled;
  };
  return Object.fromEntries(["Inspect", "Preview retention", "Disable", "Edit", "Run now", "Remove policy"].map((label) => [label, state(label)]));
}

test("a policy of a readable filesystem keeps all its actions", async (t) => {
  assert.deepEqual(await buttonsOf(t, "a"), { Inspect: true, "Preview retention": true, Disable: true, Edit: true, "Run now": true, "Remove policy": true });
});

test("a policy of the unreadable filesystem can still be inspected, previewed and disabled", async (t) => {
  assert.deepEqual(await buttonsOf(t, "z"), { Inspect: true, "Preview retention": true, Disable: true, Edit: false, "Run now": false, "Remove policy": false });
});

test("the Jobs order is asked from the server", async (t) => {
  const view = setup(inventoryWith([subvolume("photos", "b")]), (action) =>
    action === "jobs" ? { active: [], jobs: [], total: 30, offset: 0, limit: 10 } : undefined,
  );
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  const sort = [...view.doc.querySelectorAll("select")].find((node) => node.querySelector('option[value="attention"]'));
  sort.value = "attention";
  sort.dispatchEvent(new view.dom.window.Event("change"));
  await flush();
  const last = view.calls.filter((call) => call.action === "jobs" && call.payload.limit > 1).at(-1);
  assert.equal(last.payload.sort, "attention");
  assert.equal(last.payload.offset, 0);
});

// "Check with btrbk" shows what btrbk says about a definition and what a run would do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const definition = {
  id: "r1",
  revision: 2,
  kind: "replication",
  name: "Offsite",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [{ id: "local1", type: "local", ref: { fsid: "a" } }],
  cleanup: false,
  enabled: false,
  last_job: null,
  last_completed: null,
};
const answer = {
  schema: 1,
  definition_id: "r1",
  btrbk: "0.32.7",
  config: "volume /btrd/source/0\n",
  config_check: { ok: true, output: "volume /btrd/source/0\n" },
  dry_run: {
    ok: true,
    exit: 0,
    output: "format=\"transaction\"",
    actions: [
      { type: "snapshot", status: "dryrun_success", target: "/btrd/snapshots/r1/btrd_r1.20261226T0100+0000", source: "/btrd/source/0", message: "" },
      { type: "send-receive", status: "dryrun_success", target: "/btrd/targets/local1/btrd_r1.20261226T0100+0000", source: "/btrd/snapshots/r1/btrd_r1.20261226T0100+0000", message: "" },
    ],
  },
  not_run: null,
};
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
async function checked(reply) {
  const view = setup(inventory, (action) => {
    if (action === "definitions") return [definition];
    if (action === "btrbk_preflight") {
      if (reply instanceof Error) throw reply;
      return reply;
    }
  });
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(button(view.doc, "Check with btrbk"));
  await flush(20);
  return view;
}

test("a passed check names what a run would do and sends only the definition ID", async () => {
  const { doc, calls, close } = await checked(answer);
  assert.deepEqual({ ...calls.find((c) => c.action === "btrbk_preflight").payload }, { id: "r1" });
  const text = dialog(doc).textContent;
  assert.match(text, /Configuration accepted by btrbk 0\.32\.7\./);
  assert.match(text, /btrbk dry run passed\. Nothing was changed\./);
  assert.match(text, /btrbk would:/);
  assert.doesNotMatch(text, /A run would/);
  assert.deepEqual(
    [...dialog(doc).querySelectorAll(".btrd-btrbk-actions li")].map((li) => li.textContent),
    [
      "Create snapshot btrd_r1.20261226T0100+0000",
      "Send btrd_r1.20261226T0100+0000 to /mnt/pool",
    ],
  );
  const config = [...dialog(doc).querySelectorAll("details")].find((node) => node.querySelector("summary").textContent === "Generated configuration");
  assert.match(config.querySelector("pre").textContent, /volume \/btrd\/source\/0/);
  assert.match(text, /\/etc\/btrbk\.conf is not read\./);
  close();
});

test("a dry run that is not possible says why; a problem is not called passed", async () => {
  const first = await checked({ ...answer, dry_run: null, not_run: "No dry run: the snapshot folder does not exist yet. The first run creates it." });
  assert.match(dialog(first.doc).textContent, /No dry run: the snapshot folder does not exist yet\./);
  assert.doesNotMatch(dialog(first.doc).textContent, /Dry run passed/);
  first.close();
  const failed = await checked({ ...answer, dry_run: { ok: false, exit: 10, actions: [], output: "ERROR: no common parent" } });
  assert.match(dialog(failed.doc).textContent, /btrbk reports a problem \(exit 10\)\./);
  assert.match(dialog(failed.doc).textContent, /ERROR: no common parent/);
  failed.close();
  const rejected = await checked({ ...answer, config_check: { ok: false, output: "ERROR: Parse error" }, dry_run: null, not_run: "btrbk rejected the configuration." });
  assert.match(dialog(rejected.doc).textContent, /btrbk rejected the configuration\./);
  assert.doesNotMatch(dialog(rejected.doc).textContent, /accepted/);
  rejected.close();
});

test("the cleanup by Director and the hooks are lines of their own; a problem of a run is an error", async () => {
  const { doc, close } = await checked({ ...answer, cleanup: true, hooks: [{ phase: "pre", name: "stop.sh" }, { phase: "post", name: "start.sh" }], problems: ["The hook start.sh is not in /hooks."] });
  assert.deepEqual(
    [...dialog(doc).querySelectorAll(".btrd-director-actions li")].map((li) => li.textContent),
    [
      "Delete old snapshots and copies by the retention of this definition (cleanup, not part of the btrbk dry run).",
      "Run the hook stop.sh before the snapshot (not run by this check).",
      "Run the hook start.sh after the snapshot (not run by this check).",
    ],
  );
  assert.match(dialog(doc).querySelector(".btrd-error").textContent, /A run would fail: The hook start\.sh is not in \/hooks\./);
  close();
  const plain = await checked({ ...answer, cleanup: false, hooks: [], problems: [] });
  assert.equal(dialog(plain.doc).querySelector(".btrd-director-actions"), null);
  assert.match(dialog(plain.doc).textContent, /Cleanup is off: Director deletes nothing\./);
  plain.close();
});

test("a failed request is shown as an error, not as a result", async () => {
  const { doc, close } = await checked(new Error("CREDENTIAL_CHANGED"));
  assert.ok(dialog(doc).querySelector(".btrd-error"));
  assert.doesNotMatch(dialog(doc).textContent, /accepted|passed/);
  close();
});

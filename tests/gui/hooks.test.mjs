// Policy form, review, details and Jobs show the opt-in snapshot hooks and the consistency of a run.
import test from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  click,
  flush,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const source = subvolume("apps", "s").ref;
const inventory = inventoryWith([subvolume("apps", "s")]);
const list = {
  directory: "/boot/config/plugins/btrfs.director/hooks",
  hooks: [
    { name: "stop.sh", usable: true },
    { name: "start.sh", usable: true },
    { name: "open.sh", usable: false, problem: "writable by others" },
  ],
};
const policy = (extra = {}) => ({
  id: "p1",
  revision: 2,
  kind: "policy",
  name: "Apps",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [],
  cleanup: false,
  enabled: false,
  last_job: null,
  last_completed: null,
  ...extra,
});
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const reviewRows = (doc) =>
  Object.fromEntries(
    [...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling.textContent,
    ]),
  );
async function page(section, handler) {
  const view = setup(inventory, handler);
  await view.app.refresh();
  await nav(view.doc, section);
  return view;
}
const saved = (calls) =>
  calls.filter((call) => call.action === "definition_save").at(-1).payload;

test("a new policy offers usable hooks, reviews and saves them", async () => {
  const { doc, calls, close } = await page("Snapshot Policies", (action) =>
    action === "hooks"
      ? list
      : action === "definition_save"
        ? { id: "new", revision: 1, enabled: true }
        : undefined,
  );
  await click(button(doc, "New policy"));
  await flush(20);
  const pre = input(doc, "pre_hook");
  assert.deepEqual(
    [...pre.options].map((o) => [o.textContent, o.disabled]),
    [
      ["None", false],
      ["stop.sh", false],
      ["start.sh", false],
      ["open.sh — not usable", true],
    ],
  );
  assert.equal(input(doc, "hook_timeout").value, "60");
  assert.equal(input(doc, "hook_timeout").max, "600");
  assert.match(dialog(doc).textContent, /Start each script with set -e: only its exit code says whether the snapshot is application-consistent\./);
  assert.match(dialog(doc).textContent, /A hook holds the job queue while it runs: no other job starts until it ends\./);
  assert.match(dialog(doc).textContent, /After a crash or reboot it is not run: the job says that the application may still be stopped/);
  assert.match(dialog(doc).textContent, /That warning does not stop the schedule: the next run takes its snapshot and may start the application again\. The warning stays until you acknowledge it in Jobs\./);

  assert.match(dialog(doc).textContent, /\/boot\/config\/plugins\/btrfs\.director\/hooks/);
  pre.value = "stop.sh";
  input(doc, "post_hook").value = "start.sh";
  input(doc, "hook_timeout").value = "120";
  await click(button(doc, "Review & create policy"));
  assert.equal(
    reviewRows(doc)["Snapshot hooks"],
    "Before: stop.sh · After: start.sh · Time limit 120 s. Result: application-consistent only when the pre hook succeeds.",
  );
  await click(button(doc, "Create policy"));
  await flush(20);
  const payload = saved(calls);
  assert.equal(payload.pre_hook, "stop.sh");
  assert.equal(payload.post_hook, "start.sh");
  assert.equal(payload.hook_timeout, "120");
  close();
});

test("editing keeps the saved hooks; without the list they are not touched", async () => {
  const hooked = policy({ hooks: { pre: "gone.sh", timeout: 30 } });
  let fail = false;
  const { doc, calls, close } = await page("Snapshot Policies", (action) => {
    if (action === "definitions") return [hooked];
    if (action === "hooks") {
      if (fail) throw new Error("offline");
      return list;
    }
    if (action === "definition_save") return { ...hooked, revision: 3 };
  });
  await click(button(doc, "Edit"));
  await flush(20);
  assert.equal(input(doc, "pre_hook").value, "gone.sh");
  assert.equal(input(doc, "hook_timeout").value, "30");
  await click(dialog(doc).querySelector(".btrd-dialog-close"));
  fail = true;
  await click(button(doc, "Edit"));
  await flush(20);
  assert.match(dialog(doc).textContent, /Hooks could not be listed\. The saved ones stay\./);
  await click(button(doc, "Review changes"));
  assert.equal(reviewRows(doc)["Snapshot hooks"], "Unchanged");
  await click(button(doc, "Save changes"));
  await flush(20);
  assert.equal("pre_hook" in saved(calls), false);
  assert.equal("post_hook" in saved(calls), false);
  close();
});

test("replication has no hooks; policy details name them", async () => {
  const { doc, close } = await page("Snapshot Policies", (action) =>
    action === "definitions"
      ? [policy({ hooks: { pre: "stop.sh", post: "start.sh", timeout: 60 } })]
      : undefined,
  );
  const inspector = doc.querySelector(".btrd-protection-inspector");
  assert.match(inspector.textContent, /Snapshot hooksBefore: stop\.sh · After: start\.sh · Time limit 60 s/);
  await nav(doc, "Replication");
  await click(button(doc, "New replication"));
  await flush(20);
  assert.equal(input(doc, "pre_hook"), null);
  close();
});

test("a job says whether its snapshot is application- or filesystem-consistent", async () => {
  const job = (id, consistency) => ({
    id,
    type: "policy",
    state: "completed",
    created: 1766000000,
    updated: 1766000100,
    scope: { objects: [source], targets: [], exclusions: [] },
    stages: [
      { name: "snapshot-created", time: 1766000050, evidence: { consistency } },
    ],
  });
  const jobs = [job("a", "application-consistent"), job("b", "filesystem-consistent")];
  const { doc, close } = await page("Jobs", (action) =>
    action === "jobs"
      ? { active: [], jobs, running: 0, total: 2 }
      : undefined,
  );
  const text = (id) => doc.querySelector('.btrd-job[data-job-id="' + id + '"] .btrd-job-body').textContent;
  assert.match(text("a"), /Consistency: application-consistent — the pre hook succeeded before the snapshot\./);
  assert.match(text("b"), /Consistency: filesystem-consistent — running applications were not asked to pause\./);
  close();
});

test("an interrupted hook run says that snapshots go on and that acknowledging starts nothing", async (t) => {
  const words = "The application may still be stopped: the post hook start.sh did not finish. Scheduled snapshots keep running, and the next run may start the application again; this warning stays until you acknowledge it in Jobs. Run it by hand: bash '/boot/config/plugins/btrfs.director/hooks/start.sh' post '/mnt/cache/apps' failed";
  const job = { id: "j3", type: "policy", state: "recovery_required", error: "HOOK_APP_STOPPED", error_message: words, definition_id: "p1", created: 1, updated: 2, scope: { objects: [source], targets: [], exclusions: [] }, stages: [] };
  const { doc, close } = await page("Jobs", (action) => {
    if (action === "definitions") return [policy()];
    if (action === "jobs") return { active: [job], jobs: [], running: 0, total: 1 };
    if (action === "recovery_review") return { action: "recovery-acknowledge", token: "t", summary: { job_id: "j3", discovery: {}, retained: [] } };
  });
  t.after(close);
  await click(button(doc, "Review recovery"));
  await flush(20);
  const text = dialog(doc).textContent;
  assert.ok(text.includes(words), "the command is in front of the person who acknowledges");
  assert.match(text, /Acknowledging does not start the application/);
});

// A schedule that the plugin turned off by itself says why, where the definition is shown.
test("a definition says why the plugin turned its schedule off", async (t) => {
  for (const [code, words] of [
    ["RECOVERY_PENDING", /turned this schedule off: a job of this definition waits in Jobs/],
    ["REBIND_REVIEW_REQUIRED", /turned this schedule off: a disk or subvolume it names is no longer where it was/],
    ["IDENTITY_CHANGED", /turned this schedule off\. .+Enable it again/],
    [undefined, null],
  ]) {
    const { doc, close } = await page("Snapshot Policies", (action) =>
      action === "definitions" ? [policy({ binding_blocked: code })] : undefined,
    );
    t.after(close);
    await click(doc.querySelector("tr[data-definition-id]"));
    await flush(20);
    if (words) assert.match(doc.body.textContent, words);
    else assert.doesNotMatch(doc.body.textContent, /turned this schedule off/);
  }
});

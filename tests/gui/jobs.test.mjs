// Jobs cards read like ZFS Director: what moves where, who started it, what is happening.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  click,
  flush,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const mounted = (ref) => ({
  ...ref,
  mount_identity: {
    mount_id: "1",
    root_token: Buffer.from("/mnt/pool").toString("base64url"),
  },
});
const source = mounted(subvolume("apps", "s").ref);
const target = mounted(subvolume("backup", "t").ref);
const definition = {
  id: "r1",
  revision: 1,
  kind: "replication",
  name: "Apps offsite",
  source,
  targets: [{ type: "local", ref: target }],
  enabled: true,
};
function job(id, state, extra = {}) {
  return {
    id,
    type: "replication",
    state,
    definition_id: "r1",
    authorization: { kind: "grant" },
    scope: { objects: [source] },
    payload: {},
    created: 1766000000,
    updated: 1766000100,
    stages: [{ name: "intent", time: 1766000000 }],
    ...extra,
  };
}
const reply = (...jobs) => ({
  active: jobs.filter((j) => ["queued", "running"].includes(j.state)),
  jobs: jobs.filter((j) => !["queued", "running"].includes(j.state)),
  running: jobs.filter((j) => ["queued", "running"].includes(j.state)).length,
  total: jobs.filter((j) => !["queued", "running"].includes(j.state)).length,
});
async function jobsPage(jobs, options = {}) {
  const context = setup(
    inventoryWith([subvolume("apps", "s"), subvolume("backup", "t")]),
    (action) =>
      action === "definitions"
        ? [definition]
        : action === "jobs"
          ? typeof jobs === "function"
            ? jobs()
            : reply(...jobs)
          : undefined,
    options,
  );
  await context.app.refresh();
  await nav(context.doc, "Jobs");
  return context;
}
const card = (doc, id) =>
  doc.querySelector('.btrd-job[data-job-id="' + id + '"]');
const summary = (doc, id) => card(doc, id).querySelector("summary");

test("a card shows source, target, who started it and the phase", async () => {
  const running = job("j1", "running", {
    stages: [
      { name: "intent", time: 1766000000 },
      { name: "target-intent", time: 1766000010 },
    ],
  });
  const manual = job("j2", "completed", {
    authorization: { kind: "review" },
  });
  const { doc, close } = await jobsPage([running, manual]);
  const head = summary(doc, "j1");
  assert.equal(
    head.querySelector("strong").textContent,
    "Replication · /mnt/pool/apps → /mnt/pool/backup",
  );
  assert.equal(
    head.querySelector(".btrd-job-subtitle").textContent,
    "Apps offsite · scheduled",
  );
  assert.equal(
    head.querySelector('[role="status"]').textContent,
    "Running: sending data",
  );
  assert.doesNotMatch(head.textContent, /j1|target-intent|target_intent/);
  assert.match(card(doc, "j1").textContent, /Job ID: j1/);
  assert.equal(
    summary(doc, "j2").querySelector(".btrd-job-subtitle").textContent,
    "Apps offsite · manual run",
  );
  close();
});

test("a failure is shown in a red block without opening the card", async () => {
  const { doc, close } = await jobsPage([
    job("j1", "failed", { error: "The destination is not reachable." }),
  ]);
  const error = summary(doc, "j1").querySelector(".btrd-error");
  assert.equal(error.textContent, "The destination is not reachable.");
  assert.equal(error.getAttribute("role"), "alert");
  close();
});

test("the page pages like ZFS Director", async () => {
  const { doc, close } = await jobsPage([job("j1", "completed")]);
  assert.match(
    doc.querySelector(".btrd-section").textContent,
    /Previous jobsPage 1 \/ 1 · 1 totalNext jobs/,
  );
  close();
});

test("running jobs are read again and an opened card stays open", async () => {
  let percent = 10;
  const { doc, close } = await jobsPage(
    () => reply(job("j1", "running", { progress: percent })),
    { jobsPoll: 20 },
  );
  const details = card(doc, "j1").querySelector("details");
  details.open = true;
  await flush();
  summary(doc, "j1").focus();
  percent = 40;
  await flush(80);
  assert.match(card(doc, "j1").textContent, /40%/);
  assert.equal(card(doc, "j1").querySelector("details").open, true);
  assert.equal(doc.activeElement, summary(doc, "j1"));
  close();
});

test("one failed poll keeps the list without an error; repeated failures say it is old", async () => {
  let fail = 0;
  const { doc, close } = await jobsPage(
    () => {
      if (fail > 0) {
        fail--;
        return Promise.reject(new Error("502"));
      }
      return reply(job("j1", "running"));
    },
    { jobsPoll: 30 },
  );
  fail = 1;
  await flush(70);
  assert.equal(doc.querySelector('.btrd-section [role="alert"]'), null);
  assert.ok(card(doc, "j1"));
  fail = 1000;
  await flush(120);
  assert.match(
    doc.querySelector('.btrd-section [role="alert"]').textContent,
    /Jobs could not be read\. Showing the last received state\./,
  );
  assert.ok(card(doc, "j1"));
  close();
});

test("Show recovery files opens the tree with the service subvolumes", async () => {
  const context = setup(
    inventoryWith([
      subvolume("data", "b"),
      subvolume("data/.btrd-create-" + "a".repeat(40) + "/new", "c"),
      subvolume(".btrfs-director/receives/r1/copy", "d", {
        ro: true,
        received_uuid: "b",
      }),
      subvolume("data/snap", "e", { ro: true, parent_uuid: "b" }),
    ]),
  );
  const { doc, app, close } = context;
  await app.refresh();
  await nav(doc, "Subvolumes");
  const listed = () =>
    [...doc.querySelectorAll("[data-ref-uuid]")].map((n) => n.dataset.refUuid);
  assert.deepEqual(listed(), ["b"]);
  await nav(doc, "Jobs");
  await click(
    [...doc.querySelectorAll("button")].find(
      (n) => n.textContent === "Show recovery files",
    ),
  );
  assert.deepEqual(listed().sort(), ["b", "c", "d"]);
  assert.match(doc.querySelector("[data-recovery-files]").textContent, /Recovery files/);
  await click(
    [...doc.querySelectorAll("button")].find(
      (n) => n.textContent === "Hide recovery files",
    ),
  );
  assert.deepEqual(listed(), ["b"]);
  close();
});

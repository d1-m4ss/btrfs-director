// S20: what the final screenshots showed as internal words or as numbers that disagree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume, tab } from "./support.mjs";

const volumes = () => [subvolume("photos", "b"), subvolume("photos-snap", "c", { ro: true, parent_uuid: "b" })];
const running = {
  id: "j1",
  type: "snapshot",
  state: "running",
  authorization: { kind: "review" },
  scope: { objects: [volumes()[0].ref] },
  payload: {},
  created: 1766000000,
  updated: 1766000020,
  stages: [
    { name: "execution_intent", time: 1766000010 },
    { name: "snapshot-intent", time: 1766000020, evidence: { alias: "source/0" } },
    { name: "something-new", time: 1766000030 },
  ],
};
async function open(t, options) {
  const inventory = inventoryWith(volumes());
  const view = setup(
    inventory,
    (action) =>
      action === "jobs"
        ? {
            active: [running],
            jobs: [],
            running: 2,
            total: 0,
            offset: 0,
            limit: 10,
            operation: { job: "j1", label: "the scrub of /mnt/pool", minutes: 3, blocks: true },
          }
        : action === "overview"
          ? {
              schema: 1,
              timestamp: 1766000100,
              complete: true,
              filesystems: [{ fsid: inventory.filesystems[0].fsid, mountpoint: inventory.filesystems[0].mountpoint, health: "healthy" }],
              issues: [],
              protection: [],
            }
          : undefined,
    options,
  );
  t.after(view.close);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await flush(40);
  return view;
}

test("Overview counts queued and running jobs with the same words as Jobs", async (t) => {
  const view = await open(t);
  await nav(view.doc, "Overview");
  assert.match(view.doc.body.textContent, /2 jobs queued or running/);
  assert.doesNotMatch(view.doc.body.textContent, /background jobs? running/);
});

test("the Running now strip starts the name of the work like a title", async (t) => {
  const view = await open(t);
  await flush(2700);
  assert.match(view.doc.querySelector(".btrd-operation-bar").textContent, /Running now:Scrub of \/mnt\/pool · 3 min/);
});

test("stages of a job are named in words, not by their codes", async (t) => {
  const view = await open(t);
  await nav(view.doc, "Jobs");
  const stages = view.doc.querySelector('.btrd-job[data-job-id="j1"] .btrd-job-stages').textContent;
  assert.doesNotMatch(stages, /execution_intent|snapshot-intent/);
  assert.match(stages, /Started/);
  assert.match(stages, /Creating snapshot/);
  // A stage this page does not know yet is still shown.
  assert.match(stages, /something-new/);
  assert.match(stages, /Technical diagnostics/);
});

test("the delete dialog says what it deletes", async (t) => {
  const view = await open(t);
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "actions");
  await click([...view.doc.querySelectorAll("button")].find((node) => /^Delete/.test(node.textContent.trim())));
  const dialog = view.doc.querySelector('[role="dialog"]');
  assert.equal(dialog.querySelector("h2, h3").textContent, "Delete subvolume");
  assert.match(dialog.textContent, /BTRFS Director did not create/);
  assert.doesNotMatch(dialog.textContent, /externally managed/);
});

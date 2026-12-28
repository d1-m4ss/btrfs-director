import test from "node:test";
import assert from "node:assert/strict";
import { click, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const summary = { ok: true, path: "/mnt/pool/data", compression: "zstd", reserve_bytes: "1073741824", free_bytes: "10737418240", snapshots: 2, nested: 1, measured: { files: 4, data_bytes: "34603008", shared_bytes: "17301504", compressed_bytes: "0", truncated: true } };

async function actions({ ro = false } = {}) {
  const data = subvolume("data", "b");
  data.ref.subvol_id = "256";
  data.ro = ro;
  const inv = inventoryWith([data]);
  inv.capabilities.defrag = { available: true };
  const page = setup(inv, (action) => (action === "review" ? { token: "signed", summary } : undefined));
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  await click(page.doc.querySelector('[data-ref-uuid="b"]'));
  await click([...page.doc.querySelectorAll(".btrd-tabs button")].find((node) => node.textContent.includes("Actions")));
  return page;
}
const dialog = (page) => page.doc.querySelector('[role="dialog"]');
const press = (page, label) => click([...dialog(page).querySelectorAll("button")].find((node) => node.textContent === label));

test("recompression is reviewed with its estimate, limit and warning before it is queued", async (t) => {
  const page = await actions();
  t.after(() => page.close());
  await click(page.doc.querySelector('[data-action="defrag"]'));
  assert.match(dialog(page).textContent, /ends the sharing of data with snapshots/);
  assert.match(dialog(page).textContent, /Snapshots and replication go on; other maintenance waits\. Snapshots taken during the run keep the old extents and use more space\./);
  assert.doesNotMatch(dialog(page).textContent, /Jobs on this filesystem wait/);
  dialog(page).querySelector('[name="free_limit_gib"]').value = "1";
  await press(page, "Review");
  const sent = page.calls.find((call) => call.action === "review").payload;
  assert.deepEqual({ ...sent.defrag }, { compression: "zstd", reserve_bytes: "1073741824" });
  assert.equal("free_limit_gib" in sent, false);
  const text = dialog(page).textContent;
  assert.match(text, /Subvolume\/mnt\/pool\/data/);
  assert.match(text, /Data in files checkedmore than 33 MiB/);
  assert.doesNotMatch(text, /Data to rewrite|real amounts are larger/);
  assert.match(text, /shared now \(will take new space\)more than 16\.5 MiB/);
  assert.match(text, /Free now10 GiBStops before free space falls below1 GiB/);
  assert.match(text, /used space can grow/);
  assert.match(text, /Estimate coversOnly a part of the files \(4 checked\)/);
  assert.match(text, /The amounts include files the run will skip/);
  assert.match(text, /delete, rename, rollback, property changes and recursive ACL changes of this subvolume are refused/);
  assert.match(text, /“Defragment only” can write compressed data back uncompressed/);
  assert.match(text, /every part of up to 256 MiB of a file where at least half of the data is already stored with the chosen algorithm: data appended uncompressed to such a part stays as it is/);
  assert.match(text, /Parts that hardly compress can be rewritten again on every run\..*a new run goes through the files again and, with compression, rewrites the parts that are not compressed yet/);
  assert.equal(page.calls.some((call) => call.action === "execute"), false);
  await press(page, "Confirm");
  assert.equal(JSON.stringify(page.calls.find((call) => call.action === "execute").payload.payload.defrag), JSON.stringify(sent.defrag));
});

test("an empty limit leaves the default to the server and a read-only snapshot is not offered", async (t) => {
  const page = await actions();
  t.after(() => page.close());
  await click(page.doc.querySelector('[data-action="defrag"]'));
  await press(page, "Review");
  assert.equal(JSON.stringify(page.calls.find((call) => call.action === "review").payload.defrag), '{"compression":"zstd"}');
  const snapshot = await actions({ ro: true });
  t.after(() => snapshot.close());
  assert.equal(snapshot.doc.querySelector('[data-action="defrag"]'), null);
});

function defragJob(id, evidence, extra = {}) {
  return { id, type: "defrag", state: "completed", scope: { objects: [] }, payload: { defrag: { compression: evidence.compression } }, created: 1766000000, updated: 1766000100, stages: [{ name: "result", time: 1766000100, evidence }], ...extra };
}

test("a finished job says what was measured and what was skipped", async (t) => {
  const none = { nocow: 0, swap: 0, vanished: 0, changed: 0, compressed: 0 };
  const jobs = [
    defragJob("part", { compression: "zstd", skipped: { ...none, compressed: 3, nocow: 1 }, measured: { files: 4, data_bytes: "200", compressed_bytes: "84", unreadable_entries: 7, truncated: true } }),
    defragJob("plain", { compression: "", skipped: none, measured: { files: 4, data_bytes: "200", compressed_bytes: "0", truncated: false } }),
    defragJob("blind", { compression: "zstd", skipped: { ...none, swap: 1, vanished: 2, changed: 1 } }, { warning: "DEFRAG_UNMEASURED" }),
  ];
  const page = setup(inventoryWith([]), (action) =>
    action === "definitions" ? [] : action === "jobs" ? { active: [], jobs, running: 0, total: jobs.length } : undefined);
  t.after(() => page.close());
  await page.app.refresh();
  await nav(page.doc, "Jobs");
  const head = (id) => page.doc.querySelector('.btrd-job[data-job-id="' + id + '"] summary').textContent;
  assert.match(head("part"), /Checked after the run: only a part of the files, 4 files checked; 42% of their data is stored compressed\./);
  assert.match(head("part"), /Skipped: 3 already compressed, 1 NOCOW\./);
  assert.match(head("part"), /Not measured: 7 entries could not be read\./);
  assert.match(head("plain"), /✓ Completed.*Checked after the run: 4 files\./);
  assert.doesNotMatch(head("plain"), /Skipped|stored compressed/);
  assert.match(head("blind"), /Completed with warnings/);
  assert.match(head("blind"), /Every step finished, but nothing could be measured afterwards/);
  assert.match(head("blind"), /Skipped: 1 swap files?, 2 gone during the run, 1 replaced during the run\./);
  assert.doesNotMatch(head("blind"), /Old snapshot deletion|Checked after the run/);
});

test("a scrub with uncorrectable errors says so, with its counters and the next step", async (t) => {
  const job = { id: "bad", type: "scrub-start", state: "completed", warning: "SCRUB_UNCORRECTABLE", scope: { objects: [] }, payload: {}, created: 1766000000, updated: 1766000100, stages: [{ name: "result", time: 1766000100, evidence: { errors: "Error summary: csum=1; Uncorrectable: 1" } }] };
  const page = setup(inventoryWith([]), (action) =>
    action === "definitions" ? [] : action === "jobs" ? { active: [], jobs: [job], running: 0, total: 1 } : undefined);
  t.after(() => page.close());
  await page.app.refresh();
  await nav(page.doc, "Jobs");
  const head = page.doc.querySelector('.btrd-job[data-job-id="bad"] summary').textContent;
  assert.match(head, /Completed with warnings/);
  assert.match(head, /Scrub finished and found uncorrectable errors\..*system log/);
  assert.match(head, /Error summary: csum=1; Uncorrectable: 1/);
  assert.doesNotMatch(head, /Old snapshot deletion/);
});

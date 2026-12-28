// S08: allocation by device, pending deletion, shared bytes and quota modes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click } from "./support.mjs";
import { diagnostics, openQuota, quotaState, view } from "./space-quota.fixture.mjs";

test("Space Management lists allocation by device, free estimate and pending deletion", async (t) => {
  const page = await view({ diagnostics, filesystem: true });
  t.after(() => page.close());
  const table = page.doc.querySelector(".btrd-usage-table");
  assert.deepEqual(
    [...table.querySelectorAll("th")].map((node) => node.textContent),
    ["Device", "Data", "Metadata", "System", "Unallocated", "Size"],
  );
  assert.equal(table.querySelectorAll("tbody tr").length, 2);
  assert.match(table.textContent, /\/dev\/sdb1/);
  assert.match(table.textContent, /RAID1/);
  const values = page.doc.querySelector(".btrd-usage-values").textContent;
  assert.match(values, /Free \(estimated\)/);
  assert.match(values, /Global reserve/);
  assert.match(values, /Unallocated \(raw, all devices\)/);
  assert.match(page.doc.body.textContent, /Allocation by device \(raw, all devices\)/);
  assert.match(values, /Awaiting cleanup2 deleted subvolumes/);
  assert.match(page.doc.body.textContent, /release their space in the background/);
  assert.match(page.doc.body.textContent, /delayed refs/);
});

test("unknown pending deletion and missing usage are not shown as zero", async (t) => {
  const page = await view({ diagnostics: { ...diagnostics, usage: { overall: null, devices: null, pending_deletion: null, pending_deletion_reason: "btrfs subvolume list -d did not answer.", overall_reason: "btrfs filesystem usage did not answer.", devices_reason: "The output of btrfs device usage was not understood." } }, filesystem: true });
  t.after(() => page.close());
  assert.equal(page.doc.querySelector(".btrd-usage-table"), null);
  assert.match(page.doc.querySelector(".btrd-usage-values").textContent, /^Free \(estimated\)Unknown — btrfs filesystem usage did not answer\.Awaiting cleanupUnknown — btrfs subvolume list -d did not answer\.$/);
  assert.match(page.doc.body.textContent, /Allocation by deviceUnknown — The output of btrfs device usage was not understood\./);
});

test("a subvolume shows shared bytes of classic qgroups and none for squota", async (t) => {
  const classic = await view({ diagnostics, quota: quotaState() });
  t.after(() => classic.close());
  assert.match(classic.doc.body.textContent, /Shared3\.00 GiB|Shared3 GiB/);
  const simple = await view({ diagnostics, quota: quotaState({ mode: "squota" }) });
  t.after(() => simple.close());
  assert.match(simple.doc.body.textContent, /Shared—/);
  assert.match(simple.doc.body.textContent, /do not show what is shared/);
});

test("the quota dialog names the mode, shows limit alerts and offers no rescan for squota", async (t) => {
  const page = await openQuota(quotaState({ mode: "squota" }, { alerts: [{ severity: "warning", reason: "Qgroup 0/256 uses 85% of its referenced limit." }] }));
  t.after(() => page.close());
  const dialog = page.doc.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /simple quotas \(squota\)/);
  assert.doesNotMatch(dialog.textContent, /shared extents count toward each referencing qgroup/);
  assert.match(dialog.textContent, /uses 85% of its referenced limit/);
  assert.equal(dialog.querySelector('option[value="rescan"]').disabled, true);
});

test("a running rescan shows its position", async (t) => {
  const page = await openQuota(quotaState({ consistent: false, rescan_running: true, rescan_progress: "13631488" }, { groups_included: false, groups: [] }));
  t.after(() => page.close());
  assert.match(page.doc.querySelector('[role="dialog"]').textContent, /position 13631488/);
});

test("the usage card reads services only on request and keeps unknown apart from unused", async (t) => {
  const page = await view({ diagnostics, usageReply: {
    smb: { status: "known", entries: [{ name: "data", path: "/mnt/pool/data" }], reason: "" },
    nfs: { status: "known", entries: [], reason: "" },
    docker: { status: "known", entries: [{ name: "web", state: "running", path: "/mnt/pool", destination: "/srv", evidence: "parent_folder" }], reason: "" },
    vm: { status: "unavailable", entries: null, reason: "Trusted Libvirt client is unavailable" },
  } });
  t.after(() => page.close());
  assert.equal(page.calls.filter((call) => call.action === "usage").length, 0);
  await click(page.doc.querySelector("[data-usage-check]"));
  const text = page.doc.querySelector(".btrd-usage-services").textContent;
  assert.equal(page.calls.filter((call) => call.action === "usage").length, 1);
  assert.match(text, /SMB1 configured use/);
  assert.match(text, /NFSNo configured use found/);
  assert.match(text, /VMNot available/);
  assert.match(text, /web \(running\) · \/mnt\/pool → \/srv · Through a parent folder/);
});

test("single-profile numbers are not labelled raw", async (t) => {
  const single = { ...diagnostics, spaces: diagnostics.spaces.map((space) => ({ ...space, profile: "single" })) };
  const page = await view({ diagnostics: single, filesystem: true });
  t.after(() => page.close());
  assert.doesNotMatch(page.doc.body.textContent, /raw, all devices/);
});

test("shared and exclusive data are counted by du only on request", async (t) => {
  const page = await view({ diagnostics, duReply: { ok: true, total: "3221225472", exclusive: "1073741824", set_shared: "2147483648", partial: true } });
  t.after(() => page.close());
  assert.equal(page.calls.filter((call) => call.action === "space_du").length, 0);
  assert.match(page.doc.body.textContent, /Reads the extent records of every file, which can wake a sleeping disk\./);
  await click(page.doc.querySelector("[data-space-du]"));
  assert.equal(page.calls.filter((call) => call.action === "space_du").length, 1);
  const text = page.doc.querySelector(".btrd-space-du").textContent;
  assert.match(text, /Total3 GiBExclusive1 GiBShared, counted once2 GiB/);
  assert.match(text, /Nested subvolumes are included/);
  assert.match(page.doc.body.textContent, /can wake a sleeping disk\. Compressed data counts with its uncompressed size/);
  assert.match(text, /Some files could not be read/);
});

test("a du that does not finish says why", async (t) => {
  const page = await view({ diagnostics, duReply: { ok: true, reason: "btrfs filesystem du did not finish in 60 seconds." } });
  t.after(() => page.close());
  await click(page.doc.querySelector("[data-space-du]"));
  assert.equal(page.doc.querySelector(".btrd-space-du").textContent, "Unknown — btrfs filesystem du did not finish in 60 seconds.");
});

test("a negative Unallocated is shown with a unit", async (t) => {
  const short = structuredClone(diagnostics);
  short.usage.overall.device_unallocated = "-1048576";
  short.usage.devices[0].unallocated = "-1048576";
  const page = await view({ diagnostics: short, filesystem: true });
  t.after(() => page.close());
  assert.match(page.doc.querySelector(".btrd-usage-values").textContent, /Unallocated \(raw, all devices\)-1 MiB/);
  assert.match(page.doc.querySelector(".btrd-usage-table tbody tr").textContent, /-1 MiB/);
});

const quotaOption = (dialog, value) => dialog.querySelector('[name="quota_action"] option[value="' + value + '"]');
const inDialog = (dialog, label) => [...dialog.querySelectorAll("button")].find((node) => node.textContent === label);

test("quotas are disabled only after what is lost has been read and ticked", async (t) => {
  const page = await openQuota(quotaState());
  t.after(() => page.close());
  const dialog = page.doc.querySelector('[role="dialog"]');
  const select = dialog.querySelector('[name="quota_action"]');
  assert.equal(quotaOption(dialog, "disable").disabled, false);
  select.value = "disable";
  select.dispatchEvent(new page.dom.window.Event("change"));
  await click(inDialog(dialog, "Review"));
  const text = dialog.textContent;
  assert.match(text, /Limits stop applying on the entire filesystem\./);
  assert.match(text, /All limits and usage numbers are lost\. This cannot be undone\./);
  assert.match(text, /Enabling quotas again starts a new count; the limits have to be set again\./);
  assert.doesNotMatch(text, /rescan of the whole filesystem runs/);
  const confirm = inDialog(dialog, "Confirm");
  assert.equal(confirm.disabled, true);
  assert.equal(confirm.classList.contains("btrd-danger"), true);
  const tick = dialog.querySelector('[name="acknowledge"]');
  tick.checked = true;
  tick.dispatchEvent(new page.dom.window.Event("change"));
  assert.equal(confirm.disabled, false);
  await click(confirm);
  assert.equal(page.calls.find((call) => call.action === "execute").payload.payload.quota_action, "disable");
});

test("disabling quotas is offered where they are enabled and no rescan runs, consistent or not", async (t) => {
  for (const [state, disabled] of [[{ enabled: false }, true], [{ rescan_running: true, consistent: false }, true], [{ consistent: false }, false]]) {
    const page = await openQuota(quotaState(state, { groups_included: false, groups: [] }));
    t.after(() => page.close());
    assert.equal(quotaOption(page.doc.querySelector('[role="dialog"]'), "disable").disabled, disabled);
  }
});

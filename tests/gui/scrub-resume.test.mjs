// Scrub resume is offered only for an interrupted scrub; otherwise it says why not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flush, inventory, nav, setup } from "./support.mjs";

const status = (word) => ({ known: true, exit: 0, kernel_active: word === "running", text: "UUID: x\nScrub started:    Sun Dec 20 02:00:04 2026\nStatus:           " + word + "\n" });

async function resume(t, scrub, maintenance) {
  const inv = structuredClone(inventory);
  inv.capabilities ??= {};
  for (const name of ["scrub-start", "scrub-resume", "scrub-status"]) inv.capabilities[name] = { available: true };
  inv.filesystems[0].diagnostics = { schema: 1, fsid: inv.filesystems[0].fsid, complete: true, readonly: false, health: "healthy", warnings: [], devices: [], spaces: [], profiles: [], ...(scrub ? { scrub } : {}), ...(maintenance ? { maintenance } : {}) };
  const view = setup(inv, (action) => (action === "diagnostics" ? inv.filesystems[0].diagnostics : undefined));
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Devices & Health");
  await flush(40);
  [...view.doc.querySelectorAll("button")].find((node) => node.textContent === "Open Scrub & Space").click();
  await flush(40);
  const button = [...view.doc.querySelectorAll(".btrd-buttons button")].find((node) => node.textContent === "Scrub resume");
  assert.ok(button, "Scrub resume");
  return { view, button, card: button.closest(".btrd-card").textContent };
}

for (const word of ["aborted", "interrupted"])
  test("an " + word + " scrub can be resumed", async (t) => {
    const { button } = await resume(t, status(word));
    assert.equal(button.disabled, false);
  });

// The kernel copies for a replace with the same scrub, and btrfs then calls the last interrupted scrub running.
const replacing = { ...status("running"), replace: true, owned: false };
for (const [name, scrub, reason, maintenance] of [
  ["a running device replace", replacing, "A device replace is running."],
  ["a suspended device replace", status("aborted"), "A device replace is not finished.", { replace: { known: true, active: true } }],
  ["a finished scrub", status("finished"), "There is no interrupted scrub to resume."],
  ["a running scrub", status("running"), "A scrub is running."],
  ["no saved progress", { known: false, reason: "SCRUB_STATE_MISSING" }, "No scrub progress is saved for this filesystem."],
  ["an unreadable state", { known: false, reason: "SCRUB_STATE_UNKNOWN" }, "Scrub state is unknown."],
  ["no scrub state", null, "Scrub state is unknown."],
])
  test("Scrub resume is disabled with the reason for " + name, async (t) => {
    const { button, card } = await resume(t, scrub, maintenance);
    assert.equal(button.disabled, true);
    assert.equal(button.title, reason);
    assert.ok(card.includes("Scrub resume: " + reason), card);
  });

test("Scrub status names a running device replace and calls no scrub running", async (t) => {
  const { view, button } = await resume(t, replacing);
  [...button.closest(".btrd-card").querySelectorAll("button")].find((node) => node.textContent === "Scrub status").click();
  await flush(40);
  const text = view.doc.querySelector('[role="dialog"]').textContent;
  assert.match(text, /A device replace is running\./);
  assert.doesNotMatch(text, /Statusrunning|Scrub started/);
});

// R-20: the words of ZFS Director for the numbers btrfs itself prints; none is made up.
test("Scrub status names speed and time remaining only when btrfs says them", async (t) => {
  const shown = async (scrub) => {
    const { view, button } = await resume(t, scrub);
    [...button.closest(".btrd-card").querySelectorAll("button")].find((node) => node.textContent === "Scrub status").click();
    await flush(40);
    return Object.fromEntries([...view.doc.querySelectorAll('[role="dialog"] .btrd-scrub-values dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
  };
  const running = await shown({ ...status("running"), text: "Status:           running\nTime left:        1:02:03\nTotal to scrub:   5.19TiB\nRate:             243.41MiB/s\n" });
  assert.equal(running["Scan speed"], "243.41MiB/s");
  assert.equal(running["Time remaining"], "1:02:03");
  const silent = await shown(status("running"));
  assert.equal("Scan speed" in silent, false);
  assert.equal("Time remaining" in silent, false);
});

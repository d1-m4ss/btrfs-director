import test from "node:test";
import assert from "node:assert/strict";
import { click, flush, fsRef, inventory, nav, setup } from "./support.mjs";

const plan = {
  devid: "2",
  current: { path: "/dev/sdc", model: "WDC WD40", serial: "WD-OLD2", total_bytes: "4000787030016", missing: false, by_id: "/dev/disk/by-id/ata-OLD_2" },
  device: { path: "/dev/sdd", model: "WDC WD80", serial: "WD-NEW9", bytes: "8001563222016", by_id: "/dev/disk/by-id/ata-NEW_9" },
};
const job = (id, type, payload) => ({ id, type, state: "completed", scope: { objects: [{ ...fsRef, mount_identity: { root_token: Buffer.from("/mnt/pool").toString("base64url") } }], targets: [] }, payload, stages: [], created: 1798000000 });

test("a device job has a short title in the list and the whole disk names in its details", async () => {
  const jobs = { jobs: [job("j1", "device-replace", { device_plan: plan }), job("j2", "device-remove", { device_plan: { devid: "3", current: plan.current } })], active: [], total: 2 };
  const page = setup(inventory, (action) => (action === "jobs" ? jobs : undefined));
  await page.app.refresh();
  await nav(page.doc, "Jobs");
  await flush(30);
  const card = (id) => page.doc.querySelector('[data-job-id="' + id + '"]');
  assert.equal(card("j1").querySelector("summary strong").textContent, "Replace device · /mnt/pool · devid 2 → /dev/sdd");
  assert.equal(card("j2").querySelector("summary strong").textContent, "Remove device · /mnt/pool · devid 3");
  const full = card("j1").querySelector(".btrd-job-body").textContent;
  for (const part of ["devid 2", "S/N WD-OLD2", "ata-OLD_2", "/dev/sdd", "WDC WD80", "S/N WD-NEW9", "ata-NEW_9"]) assert.ok(full.includes(part), part);
  page.close();
});

test("the hooks help is a short list", async () => {
  const page = setup(inventory, (action) => (action === "hooks" ? { directory: "/boot/config/hooks", hooks: [] } : undefined));
  await page.app.refresh();
  await nav(page.doc, "Snapshot Policies");
  await click([...page.doc.querySelectorAll("button")].find((node) => node.textContent === "New policy"));
  await flush(30);
  const help = page.doc.querySelector(".btrd-policy-hooks .btrd-notice");
  assert.equal(help.querySelector("p").textContent, "Bash scripts of root in /boot/config/hooks. Each gets the phase and the subvolume path as arguments.");
  assert.equal(help.querySelectorAll("li").length, 6);
  for (const item of help.querySelectorAll("li")) assert.ok(item.textContent.length < 220, item.textContent);
  page.close();
});

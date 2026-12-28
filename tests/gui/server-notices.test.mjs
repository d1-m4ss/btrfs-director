// What the server answers and the page has to say: R-24 downloads, R-15 btrfs-progs, R-22 keys, a start with a warning.
import test from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const source = subvolume("apps", "s").ref;
const words = (node) => node.textContent.replace(/\s+/g, " ").trim();
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
async function open(t, data, handler, section) {
  const view = setup(data, handler);
  t.after(() => view.close());
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, section);
  await flush(30);
  return view;
}

test("an interrupted download is a job of its own type, with words for its codes", async (t) => {
  const job = (id, error, state) => ({ id, type: "download", state, error, created: 1766000000, updated: 1766000100, scope: { objects: [source], targets: [], exclusions: [] }, stages: [] });
  const rows = [job("d1", "DOWNLOAD_INTERRUPTED", "failed"), job("d2", "DOWNLOAD_CANCELLED", "cancelled")];
  const { doc } = await open(t, inventory, (action) => (action === "jobs" ? rows : undefined), "Jobs");
  const types = [...doc.querySelectorAll("select option")].map((option) => option.textContent);
  assert.ok(types.includes("Download"));
  assert.match(words(doc.querySelector('[data-job-id="d1"]')), /Download/);
  assert.match(words(doc.querySelector('[data-job-id="d1"]')), /The file stream ended before all bytes were sent\. Request a fresh download\./);
  assert.match(words(doc.querySelector('[data-job-id="d2"]')), /The browser disconnected; the server transfer was interrupted\./);
});

test("an untested btrfs-progs is told in Compatibility and is not counted as a feature", async (t) => {
  const data = inventoryWith([subvolume("apps", "s")]);
  const reason = "btrfs-progs 7.9 has not been tested with BTRFS Director (tested: 6.14, 7.1).";
  data.capabilities["btrfs-progs"] = { available: false, reason };
  const { doc, root } = await open(t, data, undefined, "Settings");
  const total = Object.keys(data.capabilities).length - 1;
  assert.match(words(root), new RegExp("Capabilities" + total + " of " + total + " available"));
  const support = [...doc.querySelectorAll("h3")].find((node) => node.textContent === "Compatibility & diagnostics").parentNode;
  assert.ok(words(support).includes(reason));
});

test("where the private key lies is said once in the list, the add form and the removal", async (t) => {
  const key_notice = "The private key is stored unencrypted on the flash drive.";
  const row = (id) => ({ id, revision: 1, name: id, host: "192.0.2.9", port: 22, fingerprint: "SHA256:x", used_by: [], key_notice });
  const { doc } = await open(
    t,
    inventory,
    (action) => {
      if (action === "credentials") return [row("one"), row("two")];
      if (action === "credential_review") return { token: "t", summary: { id: "three", name: "three" }, key_notice };
      if (action === "credential_remove_review") return { token: "t", summary: { id: "one", name: "one" }, key_notice };
    },
    "Settings",
  );
  const times = (node) => words(node).split(key_notice).length - 1;
  assert.equal(times(doc.querySelector(".btrd-settings-integration")), 1);
  await click(doc.querySelector('[aria-label="Remove SSH key one"]'));
  await flush(20);
  const dialog = () => doc.querySelector(".btrd-action-dialog");
  assert.equal(times(dialog()), 1);
  await click(button(doc, "Close"));
  await click([...doc.querySelectorAll("button")].find((node) => node.textContent === "Add SSH credential"));
  await flush(20);
  assert.equal(times(dialog()), 1);
  await click(button(doc, "Review fingerprint"));
  await flush(20);
  assert.equal(times(dialog()), 1);
});

test("Start now shows the warning of the answer", async (t) => {
  const failed = { state: "failed", code: null, reason: "x", schedules: 0 };
  const warning = "Notifications are not running. The schedule launcher could not be published";
  const { doc, root } = await open(
    t,
    inventory,
    (action) => {
      if (action === "jobs") return { active: [], jobs: [], total: 0, running: 0, services: failed };
      if (action === "services_start") return { state: "running", code: null, reason: null, schedules: 0, warning };
    },
    "Overview",
  );
  await click(doc.querySelector("[data-service-start]"));
  await flush(30);
  assert.ok(words(root).includes(warning));
});

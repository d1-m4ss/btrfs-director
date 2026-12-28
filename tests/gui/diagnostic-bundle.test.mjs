// "Download diagnostic bundle" in Settings, ported from ZFS Director.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventory, nav, setup } from "./support.mjs";

async function settings(t, answer) {
  const asked = [];
  const view = setup(inventory, (action, payload) => {
    if (action !== "diagnostics_bundle") return undefined;
    asked.push(payload);
    return answer();
  });
  t.after(() => view.close());
  await view.app.refresh();
  await nav(view.doc, "Settings");
  await flush(40);
  const card = [...view.doc.querySelectorAll(".btrd-card")].find((node) => node.querySelector("h3")?.textContent === "Compatibility & diagnostics");
  assert.ok(card, "card");
  return { ...view, card, asked, download: [...card.querySelectorAll("button")].find((node) => node.textContent === "Download diagnostic bundle") };
}

test("the bundle is saved as a JSON file", async (t) => {
  const bundle = { schema: 1, generated_at: "2026-12-26T10:00:00+00:00", filesystems: [] };
  const view = await settings(t, () => bundle);
  assert.match(view.card.textContent, /Read-only versions and a sanitized support bundle for troubleshooting\. No secrets or file contents are included\./);
  const saved = [];
  const win = view.doc.defaultView;
  win.URL.createObjectURL = (blob) => (saved.push(blob), "blob:1");
  win.URL.revokeObjectURL = () => {};
  win.HTMLAnchorElement.prototype.click = function () {
    saved.push(this.download);
  };
  await click(view.download);
  await flush(20);
  assert.equal(JSON.stringify(view.asked), "[{}]");
  assert.equal(saved[0].type, "application/json");
  assert.equal(saved[1], "btrfs-director-diagnostics-2026-12-26T10-00-00-00-00.json");
  assert.match(view.card.querySelector('[role="status"]').textContent, /^Support bundle downloaded\.$/);
  assert.equal(view.download.disabled, false);
});

test("a failed bundle says so", async (t) => {
  const view = await settings(t, () => {
    throw new Error("nope");
  });
  await click(view.download);
  await flush(20);
  assert.match(view.card.querySelector('[role="status"]').textContent, /^Diagnostic bundle unavailable: /);
  assert.equal(view.download.disabled, false);
});

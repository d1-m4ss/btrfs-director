import test from "node:test";
import assert from "node:assert/strict";
import { click, inventoryWith, nav, setup, subvolume } from "./support.mjs";

async function view({ extra = {}, mount, reply }) {
  const data = Object.assign(subvolume("data", "b"), extra);
  data.ref.subvol_id = "256";
  const inv = inventoryWith([data]);
  if (mount !== undefined) inv.filesystems[0].compression_mount = mount;
  const page = setup(inv, (action) => (action === "compression_probe" ? reply : undefined));
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  await click(page.doc.querySelector('[data-ref-uuid="b"]'));
  await click(page.doc.querySelector('[data-ref-uuid="b"]'));
  return page;
}
const card = (page) => page.doc.querySelector(".btrd-compression-measure").closest("section").textContent;

test("the card shows property, mount option and what new data gets", async (t) => {
  const page = await view({
    mount: { algorithm: "zstd", level: "3", force: true },
    extra: { compression: "none", compression_property: "", compression_effective: { algorithm: "zstd", level: "3", source: "mount", forced: true } },
  });
  t.after(() => page.close());
  assert.match(card(page), /PropertyNot setMount optioncompress-force=zstd:3New datazstd:3 \(from mount option, forced\)/);
  assert.match(card(page), /do not change existing data/);
});

test("a none property and a missing check are told apart", async (t) => {
  const off = await view({ mount: null, extra: { compression: "none", compression_property: "none", compression_effective: { algorithm: "none", level: null, source: "property", forced: false } } });
  t.after(() => off.close());
  assert.match(card(off), /Propertynone \(do not compress\)Mount optionNot setNew dataNot compressed \(property\)/);
  const old = await view({});
  t.after(() => old.close());
  assert.match(card(old), /PropertyRefresh to readMount optionRefresh to readNew dataRefresh to read/);
});

test("existing data is measured only on request", async (t) => {
  const page = await view({ reply: { files: 4, data_bytes: "34603008", compressed_bytes: "17301504", shared_bytes: "0", unreadable_entries: 0, skipped_nested: 1, truncated: true } });
  t.after(() => page.close());
  const probes = () => page.calls.filter((call) => call.action === "compression_probe");
  assert.equal(probes().length, 0);
  await click(page.doc.querySelector("[data-compression-measure]"));
  assert.equal(probes().length, 1);
  assert.match(card(page), /Files checked4Data checked33 MiBStored compressed16\.5 MiB \(50%\)Shared0 B \(0%\)/);
  assert.match(card(page), /bounded scan reached its limit/);
  assert.match(card(page), /Nested subvolumes are not included/);
});

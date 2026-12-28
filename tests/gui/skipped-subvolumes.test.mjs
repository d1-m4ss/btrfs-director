// Subvolumes behind a nested mount point (Docker's layers) are named in one quiet line, not as an error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryWith, nav, setup, subvolume } from "./support.mjs";

async function open(skipped) {
  const inventory = inventoryWith([subvolume("data", "b")]);
  if (skipped) inventory.filesystems[0].skipped = skipped;
  const page = setup(inventory);
  page.dom.window.document.body.append(page.root);
  await page.app.refresh();
  await nav(page.doc, "Subvolumes");
  return page;
}
const lines = (page) => [...page.doc.querySelectorAll("[data-skipped-subvolumes]")].map((node) => [node.className, node.textContent]);

test("the Subvolumes page says how many subvolumes are not shown and where they are", async () => {
  const page = await open([
    { path: "/mnt/pool/system/docker/btrfs", count: 303 },
    { path: "/mnt/pool/other", count: 1 },
    { path: null, count: 2 },
  ]);
  try {
    assert.deepEqual(lines(page), [
      ["btrd-muted", "303 subvolumes under /mnt/pool/system/docker/btrfs are not shown: that folder is mounted separately, the way Docker keeps its layers. BTRFS Director does not manage them."],
      ["btrd-muted", "1 subvolume under /mnt/pool/other is not shown: that folder is mounted separately, the way Docker keeps its layers. BTRFS Director does not manage them."],
      ["btrd-muted", "2 subvolumes behind other mount points are not shown."],
    ]);
    assert.equal(page.doc.querySelector(".btrd-error"), null, "it is not an error");
    assert.ok(page.doc.querySelector('[data-ref-uuid="b"]'), "the subvolumes that can be managed are listed as before");
  } finally {
    page.close();
  }
});

test("without skipped subvolumes there is no such line", async () => {
  const page = await open(null);
  try {
    assert.deepEqual(lines(page), []);
  } finally {
    page.close();
  }
});

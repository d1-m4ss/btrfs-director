// Overview never calls a filesystem healthy when its health was not reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flush, inventory, setup } from "./support.mjs";

const statusText = async (rows) => {
  const { doc, app, close } = setup(inventory, (action) =>
    action === "overview"
      ? { schema: 1, timestamp: 1766000100, complete: true, filesystems: rows, issues: [], protection: [] }
      : undefined,
  );
  await app.refresh();
  await flush(40);
  const text = doc.body.textContent;
  close();
  return text;
};
const row = { fsid: inventory.filesystems[0].fsid, mountpoint: inventory.filesystems[0].mountpoint };

test("a filesystem without a health row is not verified, not healthy", async () => {
  const text = await statusText([]);
  assert.doesNotMatch(text, /healthy and no job needs attention/);
  assert.match(text, /0 of 1 filesystems checked; the rest are not verified yet\./);
});

test("a filesystem reported healthy is called healthy", async () => {
  assert.match(await statusText([{ ...row, health: "healthy" }]), /healthy and no job needs attention/);
});

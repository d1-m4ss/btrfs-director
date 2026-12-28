// R-25: ages follow the server's clock, and a browser clock that went back does not postpone the next check.
import test from "node:test";
import assert from "node:assert/strict";
import { flush, inventoryWith, setup, subvolume } from "./support.mjs";

const line = (view) => view.root.querySelector(".btrd-refresh-status")?.textContent || view.root.textContent;

for (const [name, offset] of [["ahead of", -7200], ["behind", 7200]])
  test("the age of the last check is right with a browser " + name + " the server", async (t) => {
    const server = Math.floor(Date.now() / 1000) + offset;
    const data = inventoryWith([subvolume("apps", "s")]);
    data.timestamp = server;
    data.checked_at = server - 3600;
    const view = setup(data);
    t.after(() => view.close());
    view.dom.window.document.body.append(view.root);
    await view.app.refresh();
    await flush(20);
    assert.match(line(view), /Last checked 1 h ago/);
  });

test("a browser clock that went back does not postpone the next check", async (t) => {
  const data = inventoryWith([subvolume("apps", "s")]);
  data.timestamp = data.checked_at = Math.floor(Date.now() / 1000);
  data.filesystems[0].checked_at = data.timestamp;
  data.filesystems[0].media = "ssd";
  data.refresh = { ssd: 1, hdd: 0 };
  const view = setup(data);
  t.after(() => view.close());
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await flush(20);
  const window = view.dom.window,
    real = window.Date.now.bind(window.Date);
  window.Date.now = () => real() - 3600000;
  const before = view.calls.filter((call) => call.action === "refresh").length;
  await new Promise((resolve) => setTimeout(resolve, 2600));
  assert.ok(view.calls.filter((call) => call.action === "refresh").length > before);
});

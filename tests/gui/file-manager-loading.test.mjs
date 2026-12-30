// File Manager loading feedback and an explicit wake path for a sleeping disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, deferred, flush, inventory, nav, setup, tab } from "./support.mjs";

const entry = {
  name: "readme.txt",
  type: "file",
  path_token: Buffer.from("readme.txt").toString("base64url"),
  size: 12,
  mtime: 1766232000,
  mode: 33188,
  uid: 0,
  gid: 0,
  boundary: false,
};
const page = { entries: [entry], total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" };

async function openManager(handler, media = "hdd", refresh = undefined) {
  const inv = structuredClone(inventory);
  inv.filesystems[0].media = media;
  if (refresh) inv.refresh = refresh;
  const view = setup(inv, handler);
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="b"]'));
  await tab(view.doc, "snapshots");
  const fileManager = [...view.doc.querySelectorAll('tr[data-snapshot-uuid="c"] button')].find(
    (node) => node.textContent.trim() === "File Manager / Diff",
  );
  assert.ok(fileManager, "File Manager row action");
  await click(fileManager);
  await flush();
  view.manager = view.doc.querySelector('[role="dialog"][aria-label="Snapshot File Manager"]');
  assert.ok(view.manager);
  return view;
}

test("File Manager shows a designed loader while a folder is being read", async () => {
  const gate = deferred();
  const view = await openManager((action) =>
    action === "files" ? gate.promise : undefined,
  );
  try {
    const status = view.manager.querySelector(".btrd-explorer-loading");
    assert.ok(status);
    assert.equal(status.getAttribute("role"), "status");
    const loader = status.querySelector(".btrd-loader");
    assert.ok(loader);
    assert.ok(loader.querySelector(".btrd-spinner"));
    assert.match(loader.textContent, /Reading snapshot folder/);
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 0);
    assert.equal(view.calls.filter((call) => call.action === "files")[0].payload.wake, false);
    gate.resolve(page);
    await flush();
    assert.equal(view.manager.querySelector(".btrd-loader"), null);
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("a timed-out hard disk explains the sleeping disk and spins it up on request", async () => {
  const gate = deferred();
  const files = [];
  const view = await openManager((action, payload) => {
    if (action === "files") {
      files.push(payload);
      if (files.length === 1) {
        const error = new Error("Native helper exceeded execution limit");
        error.code = "PROCESS_LIMIT";
        throw error;
      }
      return gate.promise;
    }
  });
  try {
    const panel = view.manager.querySelector(".btrd-explorer-sleep");
    assert.ok(panel);
    assert.match(panel.textContent, /The disk is asleep/);
    assert.match(panel.textContent, /\/mnt\/pool/);
    assert.match(panel.textContent, /spin up/i);
    const wake = panel.querySelector("button[data-wake-disk]");
    assert.ok(wake);
    assert.equal(wake.textContent, "Spin up disk and retry");
    assert.equal(files[0].wake, false);
    wake.click();
    await flush();
    assert.equal(files.length, 2);
    assert.equal(files[1].wake, true, "the retry asks the server for the longer wake limit");
    assert.match(view.manager.querySelector(".btrd-loader").textContent, /Spinning up the disk/);
    gate.resolve(page);
    await flush();
    assert.equal(view.manager.querySelector(".btrd-sleep-card"), null);
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("a timeout on non-rotating storage stays a retry notice without sending a wake request", async () => {
  const files = [];
  const view = await openManager((action, payload) => {
    if (action === "files") {
      files.push(payload);
      if (files.length === 1) {
        const error = new Error("Native helper exceeded execution limit");
        error.code = "PROCESS_LIMIT";
        throw error;
      }
      return page;
    }
  }, "ssd");
  try {
    const panel = view.manager.querySelector(".btrd-explorer-sleep");
    assert.ok(panel);
    assert.match(panel.textContent, /The folder did not load in time/);
    assert.equal(panel.querySelector("button[data-wake-disk]"), null);
    const retry = [...panel.querySelectorAll("button")].find(
      (node) => node.textContent === "Try again",
    );
    assert.ok(retry);
    assert.equal(files[0].wake, false);
    await click(retry);
    assert.equal(files.length, 2);
    assert.equal(files[1].wake, false, "SSD retry keeps the ordinary preview limit");
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("a non-timeout failure after waking does not leave wake enabled for later loads", async () => {
  const files = [];
  const view = await openManager((action, payload) => {
    if (action === "files") {
      files.push(payload);
      if (files.length === 1) {
        const error = new Error("Native helper exceeded execution limit");
        error.code = "PROCESS_LIMIT";
        throw error;
      }
      if (files.length === 2) {
        const error = new Error("Snapshot vanished");
        error.code = "IDENTITY_CHANGED";
        throw error;
      }
      return page;
    }
  });
  try {
    const wake = view.manager.querySelector("button[data-wake-disk]");
    assert.ok(wake);
    assert.equal(view.doc.activeElement, wake, "recovery action takes keyboard focus");
    await click(wake);
    assert.equal(files[1].wake, true);
    assert.match(view.manager.querySelector('[role="alert"]').textContent, /Snapshot vanished/);
    await click(view.manager.querySelector('button[aria-label="Refresh files"]'));
    assert.equal(files.length, 3);
    assert.equal(files[2].wake, false);
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("a non-timeout browse failure still reports the exact cause and not a sleeping disk", async () => {
  const view = await openManager((action) => {
    if (action === "files") {
      const error = new Error("Snapshot no longer exists");
      error.code = "IDENTITY_CHANGED";
      throw error;
    }
  });
  try {
    const status = view.manager.querySelector('[role="alert"]');
    assert.ok(status);
    assert.match(status.textContent, /Folder contents could not be read\. Snapshot no longer exists/);
    assert.equal(view.manager.querySelector(".btrd-sleep-card"), null);
  } finally {
    view.close();
  }
});

test("unknown disk type still offers waking and shows the spinning loader on retry", async () => {
  const gate = deferred();
  const files = [];
  const view = await openManager((action, payload) => {
    if (action === "files") {
      files.push(payload);
      if (files.length === 1) {
        const error = new Error("Native helper exceeded execution limit");
        error.code = "PROCESS_LIMIT";
        throw error;
      }
      return gate.promise;
    }
  }, "unknown");
  try {
    const panel = view.manager.querySelector(".btrd-explorer-sleep");
    assert.ok(panel);
    assert.match(panel.textContent, /The disk may be asleep/);
    const wake = panel.querySelector("button[data-wake-disk]");
    assert.ok(wake);
    wake.click();
    await flush();
    assert.equal(files[1].wake, true);
    assert.match(
      view.manager.querySelector(".btrd-loader").textContent,
      /Spinning up the disk/,
    );
    gate.resolve(page);
    await flush();
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("other loads after a sleep notice do not silently send wake", async () => {
  const files = [];
  const view = await openManager((action, payload) => {
    if (action === "files") {
      files.push(payload);
      if (files.length === 1) {
        const error = new Error("Native helper exceeded execution limit");
        error.code = "PROCESS_LIMIT";
        throw error;
      }
      return page;
    }
  });
  try {
    assert.ok(view.manager.querySelector(".btrd-sleep-card"));
    await click(view.manager.querySelector('button[aria-label="Refresh files"]'));
    assert.equal(files.length, 2);
    assert.equal(files[1].wake, false);
    assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
  } finally {
    view.close();
  }
});

test("with automatic refresh off for hard disks nothing is read until the user asks", async () => {
  for (const [media, hdd, asks] of [
    ["hdd", 0, true],
    ["unknown", 0, true],
    ["ssd", 0, false],
    ["hdd", 300, false],
  ]) {
    const files = [];
    const view = await openManager(
      (action, payload) => {
        if (action === "files") {
          files.push(payload);
          return page;
        }
      },
      media,
      { hdd, ssd: 30 },
    );
    try {
      const card = view.manager.querySelector(".btrd-sleep-card");
      assert.equal(Boolean(card), asks, media + " " + hdd);
      assert.equal(files.length, asks ? 0 : 1);
      if (!asks) continue;
      assert.match(card.textContent, /Files have not been read yet/);
      const show = card.querySelector("[data-wake-disk]");
      assert.equal(show.textContent, "Spin up and show files");
      await click(show);
      assert.equal(files.length, 1);
      assert.equal(files[0].wake, true);
      assert.equal(view.manager.querySelectorAll("tbody tr").length, 1);
    } finally {
      view.close();
    }
  }
});

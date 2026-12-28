import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const source = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
export const flush = (ms = 8) =>
  new Promise((resolve) => setTimeout(resolve, ms));
export function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const mount = { mount_id: "1" };
export const fsRef = {
  kind: "filesystem",
  fsid: "a",
  subvol_id: "5",
  mount_identity: mount,
};
export function subvolume(name, uuid, extra = {}) {
  return {
    name,
    ro: false,
    ref: {
      fsid: "a",
      uuid,
      subvol_id: String(256 + uuid.charCodeAt(0)),
      path_token: Buffer.from(name).toString("base64url"),
      mount_identity: mount,
    },
    generation: "10",
    otime: { sec: 1766000000, nsec: 0 },
    parent_uuid: null,
    received_uuid: null,
    protected: false,
    protection_known: true,
    managed: false,
    ...extra,
  };
}
export function inventoryWith(subvolumes) {
  return {
    complete: true,
    mutable: true,
    timestamp: 1766232000,
    checked_at: 1766232000,
    filesystems: [
      {
        fsid: "a",
        mountpoint: "/mnt/pool",
        ro: false,
        root_ref: fsRef,
        subvolumes,
      },
    ],
    capabilities: Object.fromEntries(
      [
        "snapshot",
        "delete",
        "create",
        "quota",
        "readfile",
        "property-set",
        "archive",
        "restore",
        "acl",
        "clone",
        "rename",
        "ssh",
      ].map((key) => [key, { available: true }]),
    ),
  };
}
export const inventory = inventoryWith([
  subvolume("data", "b"),
  subvolume("data/snap1", "c", {
    ro: true,
    parent_uuid: "b",
    protected: true,
    managed: true,
    managed_kind: "snapshot",
  }),
]);
export function setup(inv = inventory, handler = null, options = {}) {
  const dom = new JSDOM('<main id="btrfs-director"></main>', {
    url: "https://fixture.invalid",
    runScripts: "outside-only",
  });
  dom.window.eval(source);
  const calls = [];
  const api = async (action, payload, request) => {
    calls.push({ action, payload, request });
    if (handler) {
      const custom = handler(action, payload, request, calls);
      if (custom !== undefined) return custom;
    }
    if (action === "inventory" || action === "refresh") return inv;
    if (action === "review") return { token: "review-token", scope: payload };
    if (action === "quota_state")
      return { known: false, reason: "QUOTA_STATE_UNKNOWN" };
    if (action === "definitions" || action === "credentials") return [];
    return {};
  };
  const root = dom.window.document.querySelector("#btrfs-director");
  const app = dom.window.btrdCreateWorkspace({
    root,
    api,
    theme: "black",
    ...options,
  });
  const doc = dom.window.document;
  const close = () => {
    app.stop();
    dom.window.close();
  };
  return { dom, doc, root, calls, app, close };
}
export async function nav(doc, label) {
  const button = [
    ...doc.querySelectorAll('nav[aria-label="Plugin sections"] button'),
  ].find((node) => node.textContent.trim().replace(/ · \d+$/, "") === label);
  assert.ok(button, "nav " + label);
  button.click();
  await flush();
}
export async function tab(doc, key) {
  const button = doc.querySelector('[data-tab="' + key + '"]');
  assert.ok(button, "tab " + key);
  button.click();
  await flush();
}
export async function click(node) {
  assert.ok(node, "element to click");
  node.click();
  await flush();
}

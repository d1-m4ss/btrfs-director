// Real Chrome layout for the File Manager loading and sleeping-disk states.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { inventoryWith, subvolume } from "./support.mjs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const styles = await Promise.all(
  [
    "tests/gui/unraid-stock.css",
    "src/frontend/tokens.css",
    "src/frontend/components.css",
    "src/frontend/BTRDWorkspace.css",
  ].map((file) => readFile(file, "utf8")),
);
const script = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
const inventory = inventoryWith([
  subvolume("data", "b"),
  subvolume("data/snap1", "c", {
    ro: true,
    parent_uuid: "b",
    protected: true,
    managed: true,
    managed_kind: "snapshot",
  }),
]);
inventory.filesystems[0].mountpoint = "/mnt/disk2";
inventory.filesystems[0].media = "hdd";

async function open(browser, width, mode) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://fixture.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        '<!doctype html><meta charset="utf-8"><style>' +
        styles.join("\n") +
        '</style><body style="margin:0"><main id="btrfs-director"></main>',
    }),
  );
  await page.goto("https://fixture.invalid/");
  await page.addScriptTag({ content: script });
  await page.evaluate(
    async ([inventory, mode]) => {
      let settle;
      window.__files = [];
      const pending = new Promise((resolve) => (settle = resolve));
      const entries = [
        {
          name: "readme.txt",
          type: "file",
          path_token: "cmVhZG1lLnR4dA",
          size: 12,
          mtime: 1766232000,
          mode: 33188,
          uid: 0,
          gid: 0,
          boundary: false,
        },
      ];
      const api = async (action, payload) => {
        if (action === "inventory" || action === "refresh") return inventory;
        if (action === "definitions" || action === "credentials" || action === "jobs")
          return [];
        if (action === "quota_state")
          return { known: false, reason: "QUOTA_STATE_UNKNOWN" };
        if (action === "overview") return {};
        if (action === "files") {
          window.__files.push(payload);
          if (mode === "timeout")
            throw Object.assign(
              new Error("Native helper exceeded execution limit"),
              { code: "PROCESS_LIMIT" },
            );
          return pending;
        }
        return {};
      };
      window.__settle = () =>
        settle({ entries, total: 1, offset: 0, limit: 100, display_path: "/", parent_token: "" });
      const app = window.btrdCreateWorkspace({
        root: document.getElementById("btrfs-director"),
        api,
        theme: "black",
      });
      await app.refresh();
    },
    [inventory, mode],
  );
  const root = page.locator("#btrfs-director");
  await root.getByRole("button", { name: /^Subvolumes/ }).first().click();
  await root.locator('[data-ref-uuid="b"]').first().click();
  await root.locator('[data-tab="snapshots"]').click();
  await root
    .locator('tr[data-snapshot-uuid="c"]')
    .getByRole("button", { name: "File Manager / Diff" })
    .click();
  await page.waitForSelector(".btrd-file-dialog");
  return { page, errors };
}

test(
  "File Manager loader and sleeping-disk notice fit desktop and mobile dialogs",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390]) {
      const loader = await open(browser, width, "loading");
      await loader.page.waitForSelector(".btrd-loader");
      const loaderState = await loader.page.evaluate(() => {
        const dialog = document.querySelector(".btrd-file-dialog");
        const node = dialog.querySelector(".btrd-loader");
        const box = node.getBoundingClientRect();
        const spinner = dialog.querySelector(".btrd-spinner");
        const style = spinner && getComputedStyle(spinner);
        return {
          text: node.textContent,
          height: box.height,
          spinner: Boolean(
            spinner && style.borderTopColor !== style.borderBottomColor,
          ),
          dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
          pageOverflow:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        };
      });
      assert.match(loaderState.text, /Reading snapshot folder/);
      assert.ok(loaderState.height >= 80);
      assert.equal(loaderState.spinner, true);
      assert.equal(loaderState.dialogOverflow, 0);
      assert.equal(loaderState.pageOverflow, 0);
      await loader.page.evaluate(() => window.__settle());
      await loader.page.waitForSelector(".btrd-file-table tbody tr");
      assert.deepEqual(loader.errors, []);
      await loader.page.close();

      const sleep = await open(browser, width, "timeout");
      await sleep.page.waitForSelector(".btrd-sleep-card");
      const sleepState = await sleep.page.evaluate(() => {
        const dialog = document.querySelector(".btrd-file-dialog");
        const card = dialog.querySelector(".btrd-sleep-card");
        const button = card.querySelector("button[data-wake-disk]");
        const box = card.getBoundingClientRect();
        const action = button.getBoundingClientRect();
        return {
          text: card.textContent,
          cardWidth: box.width,
          buttonRight: action.right,
          buttonLeft: action.left,
          viewport: innerWidth,
          cardOverflow: card.scrollWidth - card.clientWidth,
          dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
          pageOverflow:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        };
      });
      assert.match(sleepState.text, /The disk is asleep/);
      assert.match(sleepState.text, /Spin up disk and retry/);
      assert.ok(sleepState.cardWidth >= 280);
      assert.ok(sleepState.buttonLeft >= 0);
      assert.ok(sleepState.buttonRight <= sleepState.viewport);
      assert.equal(sleepState.cardOverflow, 0);
      assert.equal(sleepState.dialogOverflow, 0);
      assert.equal(sleepState.pageOverflow, 0);
      assert.deepEqual(sleep.errors, []);
      await sleep.page.close();
    }
  },
);

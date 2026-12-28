// Real Chrome layout for the details fixed after the visual QA pass: TiB values stay on one line,
// the disabled snapshot tooltip is visible and fits the viewport, snapshot scope stays readable,
// and mobile policy metrics / scrub table do not clip.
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
const diagnostics = {
  schema: 1,
  complete: true,
  counters_reset: false,
  mutable: true,
  readonly: false,
  fsid: "a",
  health: "healthy",
  warnings: [],
  usage: { overall: { free_estimated: "2000000000000" } },
  spaces: [
    { kind: "Data", profile: "single", flags: "1", total_bytes: "19293001482240", used_bytes: "19169498845184", pressure: false },
    { kind: "Metadata", profile: "DUP", flags: "36", total_bytes: "20401094656", used_bytes: "19468353536", pressure: false },
    { kind: "System", profile: "DUP", flags: "34", total_bytes: "8388608", used_bytes: "1949696", pressure: false },
  ],
  devices: [
    { devid: "1", missing: false, total_bytes: "22000969920512", used_bytes: "19333820448768", errors: ["0", "0", "0", "0", "0"] },
  ],
  maintenance: { balance: { known: true, active: false }, replace: { known: true, active: false } },
  space_note: "Allocated logical space is not a sum of reclaimable snapshot sizes.",
  scrub: {
    known: true,
    exit: 0,
    kernel_active: false,
    finished: true,
    cancelled: false,
    text: "Status: finished\nDuration: 0:12:34\nTotal to scrub: 18.00TiB\nError summary: no errors found\n",
  },
};
const inventory = inventoryWith([
  subvolume("data", "b"),
  subvolume("data/snap1", "c", {
    ro: true,
    parent_uuid: "b",
    protected: true,
    managed: true,
    managed_kind: "snapshot",
  }),
  subvolume("data/snap1/inner", "d", { ro: true, parent_uuid: "other" }),
]);
inventory.filesystems[0].mountpoint = "/mnt/disk2";
inventory.filesystems[0].media = "hdd";
inventory.filesystems[0].checked = true;
inventory.filesystems[0].checked_at = 1766232000;
inventory.filesystems[0].diagnostics = diagnostics;
const source = inventory.filesystems[0].subvolumes[0].ref;
const definition = {
  id: "p1",
  revision: 2,
  kind: "policy",
  name: "data-snapshots",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "UTC" },
  retention: { daily: 7, weekly: 4, minimum_hours: 24 },
  cleanup: true,
  enabled: true,
  last_job: null,
  last_completed: null,
};

async function open(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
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
    async ([inventory, definition, diagnostics]) => {
      const api = async (action, payload) => {
        if (action === "inventory" || action === "refresh") return inventory;
        if (action === "overview")
          return {
            timestamp: 1766232000,
            filesystems: [{ fsid: "a", mountpoint: "/mnt/disk2", health: "healthy", checked_at: 1766232000, media: "hdd", diagnostics }],
            alerts: [],
            protection: [],
          };
        if (action === "diagnostics") return diagnostics;
        if (action === "quota_state")
          return { known: true, state: { enabled: false, consistent: true, rescan_running: false }, groups_included: false };
        if (action === "property_read")
          return { property: payload.property, value: payload.ref.uuid === "b" ? "zstd" : "none" };
        if (action === "definitions") return [definition];
        if (action === "credentials" || action === "jobs") return [];
        if (action === "review") return { token: "t", scope: payload };
        return {};
      };
      await window
        .btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: "black" })
        .refresh();
    },
    [inventory, definition, diagnostics],
  );
  const root = page.locator("#btrfs-director");
  return { page, root, errors };
}

test(
  "TiB values, disabled snapshot tooltip, scope select and mobile tables keep their layout",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390, 320]) {
      const { page, root, errors } = await open(browser, width);
      await root.getByRole("button", { name: /^Subvolumes/ }).first().click();
      await root.locator('[data-ref-fsid="a"]').first().click();
      await root.locator(".btrd-space-ring").waitFor();
      const values = await page.evaluate(() =>
        [...document.querySelectorAll(".btrd-space-values dd .btrd-bytes")].map((node) => ({
          text: node.textContent,
          lines: node.getClientRects().length,
          fits: node.closest("dd").scrollWidth <= node.closest("dd").clientWidth + 1,
        })),
      );
      assert.deepEqual(
        values.map((row) => row.text),
        ["17.45 TiB", "1.82 TiB"],
      );
      assert.ok(values.every((row) => row.lines === 1 && row.fits), JSON.stringify(values));

      await root.locator('button[data-tab="snapshots"]').click();
      const wrap = root.locator(".btrd-tip-wrap").first();
      await wrap.hover();
      await page.waitForTimeout(150);
      const tip = await page.evaluate(() => {
        const node = document.querySelector(".btrd-tip-wrap");
        const style = getComputedStyle(node, "::after");
        const box = node.getBoundingClientRect();
        const width = parseFloat(style.width);
        const left = parseFloat(style.left);
        const right = parseFloat(style.right);
        const tooltipLeft = Number.isFinite(left)
          ? box.left + left
          : Number.isFinite(right)
            ? box.right - right - width
            : NaN;
        return {
          visible: style.visibility === "visible" && Number(style.opacity) > 0.9,
          anchored: width > 0 && (left === 0 || right === 0),
          tooltipLeft,
          tooltipRight: tooltipLeft + width,
          viewport: innerWidth,
        };
      });
      assert.equal(tip.visible, true);
      assert.equal(tip.anchored, true);
      assert.ok(tip.tooltipLeft >= 0, JSON.stringify(tip));
      assert.ok(tip.tooltipRight <= tip.viewport, JSON.stringify(tip));

      await root.locator('select[aria-label="Filter subvolumes"]').selectOption("snapshots");
      await root.locator('[data-ref-uuid="c"]').first().click();
      await root.locator('button[data-tab="snapshots"]').click();
      const scope = await page.evaluate(() => {
        const select = document.querySelector('select[aria-label="Snapshot scope"]');
        return {
          option: select.options[select.selectedIndex].textContent,
          width: select.clientWidth,
          row: Boolean(document.querySelector('tr[data-snapshot-uuid="d"]')),
        };
      });
      assert.equal(scope.option, "Inside this snapshot");
      assert.ok(scope.width >= 190, "scope select wide enough for its label");
      assert.equal(scope.row, true);

      await root.getByRole("button", { name: /^Snapshot Policies/ }).first().click();
      await root.locator(".btrd-protection-metrics").waitFor();
      const metrics = await page.evaluate(() => {
        const grid = document.querySelector(".btrd-protection-metrics");
        const last = grid.lastElementChild.getBoundingClientRect();
        return { fits: grid.scrollWidth <= grid.clientWidth + 1, right: last.right, viewport: innerWidth };
      });
      assert.equal(metrics.fits, true);
      assert.ok(metrics.right <= metrics.viewport);

      await root.getByRole("button", { name: /^Subvolumes/ }).first().click();
      await root.getByRole("button", { name: "Filesystem & scrub" }).first().click();
      await root.getByRole("button", { name: "Scrub status" }).first().click();
      await page.locator('[role="dialog"]').waitFor();
      const scrub = await page.evaluate(() => {
        const table = document.querySelector(".btrd-space-table");
        return { fits: table.scrollWidth <= table.parentElement.clientWidth + 1, scroll: table.scrollWidth, client: table.parentElement.clientWidth, cells: [...table.querySelectorAll('th,td')].map(n => [n.textContent, n.getBoundingClientRect().width]) };
      });
      assert.equal(scrub.fits, true, JSON.stringify(scrub));
      assert.deepEqual(errors, []);
      await page.close();
    }
  },
);

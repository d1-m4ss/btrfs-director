// Retention preview must not read as a promise (a run makes a new snapshot first), and a long object
// name must not push Scope and Reason out of the dialog. Chrome, under Unraid's stock rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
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
const shots = process.env.BTRD_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const inventory = inventoryWith([subvolume("apps", "s")]);
const source = inventory.filesystems[0].subvolumes[0].ref;
const id = "p".repeat(32);
const definition = {
  id,
  kind: "policy",
  revision: 2,
  name: "nightly",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [],
  cleanup: true,
  enabled: false,
  last_job: null,
  last_completed: null,
};
const path = (time) => ".btrfs-director/snapshots/" + id + "/btrd_" + id + "." + time + "+0000";
const plan = {
  blocked: false,
  keep: [path("20261222T200431"), path("20261222T200541")],
  delete: [{ ref: { uuid: path("20261222T200455") }, target_id: null }],
  decisions: {},
  targets: [],
  warnings: [],
};
const after =
  "Preview of the snapshots that exist now. A run first makes a new snapshot, so it can also delete one that is kept here, usually the latest. Protected and held snapshots are checked again before deleting.";
const off = "Preview of the snapshots that exist now. Old snapshot deletion is off, so a run deletes nothing.";

async function open(browser, width, theme, cleanup) {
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
    async (data) => {
      const api = async (action) =>
        ({
          inventory: data.inventory,
          definitions: [data.definition],
          external: { complete: true, records: [], blockers: [], snapshots_plugin: false },
          retention_plan: data.plan,
          jobs: { active: [], jobs: [], running: 0, total: 0, policy: { days: 7 } },
          credentials: [],
        })[action] ?? {};
      localStorage.clear();
      await window
        .btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: data.theme })
        .refresh();
    },
    { inventory, definition: { ...definition, cleanup }, plan, theme },
  );
  const root = page.locator("#btrfs-director");
  await root.getByRole("button", { name: /^Snapshot Policies( · \d+)?$/i }).first().click();
  await root.locator('tr[data-definition-id="' + definition.id + '"]').click();
  await root.getByRole("button", { name: /^preview retention$/i }).click();
  const dialog = root.getByRole("dialog");
  await dialog.locator("table").waitFor();
  return { page, root, dialog, errors };
}

test(
  "the retention preview names what a run may still delete and shows all four columns",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390])
      for (const theme of ["white", "black"]) {
        const tag = theme + "-" + width;
        const { page, dialog, errors } = await open(browser, width, theme, true);
        await dialog.getByText(after, { exact: true }).waitFor({ timeout: 3000 });
        const box = await dialog.locator("table").evaluate((table) => {
          const wrap = table.parentElement;
          const edge = wrap.getBoundingClientRect().right;
          return {
            client: wrap.clientWidth,
            scroll: wrap.scrollWidth,
            outside: [...table.querySelectorAll("th,td")]
              .filter((cell) => cell.getBoundingClientRect().right > edge + 1)
              .map((cell) => cell.textContent),
            page: document.documentElement.scrollWidth,
            object: table.querySelector("tbody td:nth-child(2)").getBoundingClientRect().width,
          };
        });
        if (width === 1440) {
          assert.deepEqual(box.outside, [], tag);
          assert.ok(box.scroll <= box.client + 1, tag + " " + JSON.stringify(box));
        } else {
          assert.ok(box.scroll > box.client, tag + " the table scrolls inside the dialog");
          assert.ok(box.object >= 200, tag + " the object name is squeezed: " + box.object);
        }
        assert.ok(box.page <= width, tag + " the page scrolls sideways");
        if (shots) await page.screenshot({ path: shots + "/retention-preview-" + tag + ".png" });
        assert.deepEqual(errors, []);
        await page.close();
      }

    // With cleanup off a run deletes nothing, so the preview must not say that it can.
    const { page, root, dialog } = await open(browser, 1440, "white", false);
    await dialog.getByText(off, { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await dialog.getByText(after, { exact: true }).count(), 0);
    // Only this table wraps its second column; other readable tables keep one line per cell.
    assert.deepEqual(
      await root.evaluate((node) => {
        const read = (name) => {
          const table = document.createElement("table");
          table.className = name;
          table.innerHTML = "<tbody><tr><td>a</td><td>b</td></tr></tbody>";
          node.append(table);
          return getComputedStyle(table.querySelector("td:nth-child(2)")).whiteSpace;
        };
        return [
          read("btrd-table btrd-readable-table"),
          read("btrd-table btrd-readable-table btrd-space-table"),
          read("btrd-table btrd-readable-table btrd-quota-table"),
          read("btrd-table btrd-readable-table btrd-retention-table"),
        ];
      }),
      ["nowrap", "nowrap", "nowrap", "normal"],
    );
    await page.close();
  },
);

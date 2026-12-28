// List boxes (select[multiple]) under a host that paints every option white: no drop-down chevron, the
// theme's colors, and a selection that stays visible without focus. Chrome, checked by painted pixels.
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
const host = "select option,option{background:#fff;color:#000}";
const script = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
const shots = process.env.BTRD_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const inventory = inventoryWith([subvolume("data", "s"), subvolume("data/media", "t"), subvolume("data/photos", "u")]);
inventory.filesystems.push({ ...inventory.filesystems[0], fsid: "b", mountpoint: "/mnt/backup", subvolumes: [] });
const credentials = ["nas", "office"].map((name) => ({ id: name, name, host: name + ".example", port: 22, user: "root", fingerprint: "SHA256:" + name, revision: 1 }));

async function open(browser, width, theme) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://fixture.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        '<!doctype html><meta charset="utf-8"><style>' +
        [...styles, host].join("\n") +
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
          definitions: [],
          external: { complete: true, records: [], blockers: [], snapshots_plugin: false },
          jobs: { active: [], jobs: [], running: 0, total: 0, policy: { days: 7 } },
          credentials: data.credentials,
        })[action] ?? {};
      localStorage.clear();
      await window
        .btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: data.theme })
        .refresh();
    },
    { inventory, credentials, theme },
  );
  return { page, root: page.locator("#btrfs-director"), errors };
}

// The color a token resolves to inside the plugin, as computed styles report it.
const token = (root, name) =>
  root.evaluate((node, name) => {
    const probe = node.appendChild(document.createElement("i"));
    probe.style.color = "var(" + name + ")";
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

// The painted color at the right end of a row, away from its text.
async function painted(page, option) {
  const box = await option.boundingBox();
  const png = await page.screenshot({ clip: { x: box.x + box.width - 6, y: box.y + box.height / 2, width: 1, height: 1 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return "rgb(" + r + ", " + g + ", " + b + ")";
  }, png.toString("base64"));
}

async function check(page, root, list, tag) {
  const colors = {};
  for (const name of ["--bg-input", "--text-primary", "--accent", "--accent-fg", "--text-muted"])
    colors[name] = await token(root, name);
  const options = list.locator("option");
  await list.selectOption(await options.nth(0).getAttribute("value"));
  const read = (option) =>
    option.evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }));
  for (const state of ["focused", "unfocused", "hovered"]) {
    if (state === "focused") await list.focus();
    else await list.evaluate((node) => node.blur());
    if (state === "hovered") await list.hover();
    else await page.mouse.move(0, 0);
    const where = tag + " " + state;
    assert.equal(await list.evaluate((node) => getComputedStyle(node).backgroundImage), "none", where + " chevron");
    // The list keeps the rows' background under the mouse, so rows do not read as stripes.
    assert.equal(await list.evaluate((node) => getComputedStyle(node).backgroundColor), colors["--bg-input"], where + " list");
    assert.equal(await painted(page, options.nth(0)), colors["--accent"], where + " selected row");
    // Chrome forces `color` of a focused selection; the text is painted with the fill color.
    assert.equal(await options.nth(0).evaluate((node) => getComputedStyle(node).webkitTextFillColor), colors["--accent-fg"], where + " selected text");
    assert.deepEqual(await read(options.nth(1)), { color: colors["--text-primary"], background: colors["--bg-input"] }, where);
  }
  await options.nth(1).evaluate((node) => (node.disabled = true));
  assert.equal((await read(options.nth(1))).color, colors["--text-muted"], tag + " disabled");
  await options.nth(1).evaluate((node) => (node.disabled = false));
}

test(
  "list boxes follow the theme under a host that paints options white",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390])
      for (const theme of ["white", "black"]) {
        const tag = theme + "-" + width;
        const { page, root, errors } = await open(browser, width, theme);
        // A drop-down keeps its chevron.
        assert.notEqual(
          await root.locator("select:not([multiple])").first().evaluate((node) => getComputedStyle(node).backgroundImage),
          "none",
          tag,
        );
        await root.getByRole("button", { name: /^Replication( · \d+)?$/i }).first().click();
        await root.getByRole("button", { name: /^new replication$/i }).first().click();
        const dialog = root.getByRole("dialog");
        await dialog.getByRole("button", { name: /^next$/i }).click();
        const lists = dialog.locator("select[multiple]:visible");
        await lists.nth(1).locator("option", { hasText: "office" }).waitFor({ state: "attached" });
        assert.equal(await lists.count(), 2, tag);
        for (const index of [0, 1]) await check(page, root, lists.nth(index), tag + " destinations " + index);
        await lists.nth(0).evaluate((node) => node.blur());
        if (shots) await page.screenshot({ path: shots + "/list-destinations-" + tag + ".png" });
        assert.deepEqual(errors, []);
        await page.close();

        const excluded = await open(browser, width, theme);
        await excluded.root.getByRole("button", { name: /^Subvolumes( · \d+)?$/i }).first().click();
        await excluded.root.locator('[data-ref-uuid="s"]').first().click();
        await excluded.root.locator('[data-action="snapshot"]:visible:enabled').first().click();
        const list = excluded.root.getByRole("dialog").locator("select[multiple]");
        await check(excluded.page, excluded.root, list, tag + " excluded");
        if (shots) await excluded.page.screenshot({ path: shots + "/list-excluded-" + tag + ".png" });
        assert.deepEqual(excluded.errors, []);
        await excluded.page.close();
      }
  },
);

// A refusal answered while a modal dialog is open has to be read inside that dialog, in Chrome under
// Unraid's stock rules: the status line under the overlay cannot be seen.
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
const definition = {
  id: "p".repeat(32),
  kind: "policy",
  revision: 2,
  name: "nightly",
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [],
  cleanup: false,
  enabled: false,
  last_job: null,
  last_completed: null,
};
const refusal =
  "An outside schedule or script may manage the same snapshots: /boot/config/plugins/user.scripts/scripts/nightly_copy_of_the_application_data/script, /etc/cron.d/job2, /etc/cron.d/job3 and 2 more. Turn it off or move its snapshot commands out, then enable this job again. Details: External sources below.";
const stale = "This policy changed since it was opened. Close this window and open it again.";

async function open(browser, width, theme) {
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
      window.fixture = { fail: {}, rows: [data.definition] };
      const api = async (action) => {
        if (window.fixture.fail[action]) throw new Error(window.fixture.fail[action]);
        return (
          {
            inventory: data.inventory,
            definitions: structuredClone(window.fixture.rows),
            external: { complete: true, records: [], blockers: [], snapshots_plugin: false },
            definition_review: { token: "t" },
            jobs: { active: [], jobs: [], running: 0, total: 0, policy: { days: 7 } },
            credentials: [],
          }[action] ?? {}
        );
      };
      localStorage.clear();
      await window
        .btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: data.theme })
        .refresh();
    },
    { inventory, definition, theme },
  );
  const root = page.locator("#btrfs-director");
  await root.getByRole("button", { name: /^Snapshot Policies( · \d+)?$/i }).first().click();
  await root.locator('tr[data-definition-id="' + definition.id + '"]').click();
  const fail = (action, message) =>
    page.evaluate(([a, m]) => (window.fixture.fail = m ? { [a]: m } : {}), [action, message]);
  const act = async (name) => {
    await root.getByRole("button", { name }).first().click();
    return root.getByRole("dialog");
  };
  return { page, root, fail, act, errors };
}
// Readable means on top: the point in the middle of the text belongs to the text, not to an overlay.
// Nothing is scrolled first: the text has to be on screen as the dialog is.
const readable = (locator) =>
  locator.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getClientRects()[0];
    return Boolean(box) && node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });

test(
  "a refusal is shown inside the dialog that asked",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390])
      for (const theme of ["white", "black"]) {
        const tag = theme + "-" + width;
        const { page, fail, act, errors } = await open(browser, width, theme);
        const dialog = await act(/^enable$/i);
        const review = dialog.getByRole("button", { name: /^review$/i });
        const alert = dialog.getByRole("alert");

        await fail("definition_review", refusal);
        await review.click();
        await alert.waitFor({ timeout: 3000 });
        assert.equal(await alert.textContent(), refusal, tag);
        assert.equal(await readable(alert), true, tag + " the refusal is covered");
        assert.equal(await review.isEnabled(), true);
        if (shots) await page.screenshot({ path: shots + "/dialog-refusal-" + tag + ".png" });

        // The next attempt that works takes the old message away.
        await fail();
        await review.click();
        const confirm = dialog.getByRole("button", { name: /^confirm$/i });
        await confirm.waitFor();
        assert.equal(await alert.count(), 0, tag + " stale alert");

        await fail("definition_control", refusal);
        await confirm.click();
        await alert.waitFor({ timeout: 3000 });
        assert.equal(await alert.textContent(), refusal);
        assert.equal(await alert.count(), 1);
        assert.equal(await readable(alert), true, tag + " the refusal of Confirm is covered");
        assert.equal(await confirm.isDisabled(), true, "Confirm waits for a new review");
        if (shots) await page.screenshot({ path: shots + "/dialog-refusal-confirm-" + tag + ".png" });
        await fail();
        await review.click();
        await dialog.locator("[data-confirm]:not([disabled])").waitFor({ timeout: 3000 });
        assert.equal(await confirm.count(), 1, "one Confirm");
        assert.equal(await alert.count(), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
  },
);

test(
  "a definition changed elsewhere is named and the list is read again",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    const { page, root, fail, act, errors } = await open(browser, 1440, "white");
    const dialog = await act(/^run now$/i);
    await page.evaluate(() => (window.fixture.rows = [{ ...window.fixture.rows[0], revision: 3, name: "renamed" }]));
    await fail("definition_review", "Stale state revision");
    await dialog.getByRole("button", { name: /^review$/i }).click();
    await dialog.getByRole("alert").filter({ hasText: stale }).waitFor({ timeout: 3000 });
    await root.locator('tr[data-definition-id="' + definition.id + '"]').filter({ hasText: "renamed" }).waitFor({ timeout: 3000 });
    assert.equal(await dialog.getByRole("alert").textContent(), stale);
    assert.equal(await dialog.getByRole("button", { name: /^review$/i }).isEnabled(), true);
    assert.deepEqual(errors, []);
    await page.close();
  },
);

test(
  "other dialogs on the same path show their refusal too",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    const { page, fail, act, errors } = await open(browser, 1440, "white");
    await fail("retention_plan", refusal);
    const preview = await act(/^preview retention$/i);
    await preview.getByRole("alert").waitFor({ timeout: 3000 });
    assert.equal(await preview.getByRole("alert").textContent(), refusal);
    assert.equal(await readable(preview.getByRole("alert")), true);
    assert.deepEqual(errors, []);
    await page.close();
  },
);

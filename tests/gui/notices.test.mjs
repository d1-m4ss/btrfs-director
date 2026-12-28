// The Snapshots plugin warning, a run that was turned off while queued, and the Status card
// with a long name, in Chrome under Unraid's stock rules. BTRD_SHOTS=<dir> also saves screenshots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { inventoryWith, subvolume } from "./support.mjs";
import { scenario } from "../php-runtime.mjs";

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
const longName = "nightly_copy_of_the_application_data_to_the_second_disk_1797943275037_active_replication";
const definition = (id, kind, extra) => ({
  id,
  kind,
  revision: 2,
  name: longName,
  source,
  timing: { frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "UTC" },
  retention: { daily: 7 },
  targets: [],
  cleanup: false,
  enabled: false,
  last_job: null,
  last_completed: null,
  ...extra,
});
// The policy row is what PHP really answers after a queued run was turned off, not a hand-written one.
async function turnedOffDefinitions() {
  const ref = { fsid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", uuid: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", subvol_id: "256", path_token: "aG9tZQ", mount_identity: "test" };
  const stored = {
    id: "p".repeat(32),
    name: longName,
    source: ref,
    scope: { objects: [ref], targets: [], exclusions: [] },
    timing: { frequency: "hourly", timezone: "UTC" },
    retention: { daily: 7 },
    targets: [],
  };
  return scenario(
    `
    $id=str_repeat('p',32);
    $control=static function(string $action)use($ctx,$id){$d=btrdStateRead($ctx,'definitions',$id);$review=btrdDefinitionReview($ctx,['id'=>$id,'revision'=>$d['revision'],'action'=>$action]);return btrdDefinitionControl($ctx,['id'=>$id,'revision'=>$d['revision'],'action'=>$action,'token'=>$review['token']]);};
    btrdDefinitionSave($ctx,json_decode('${JSON.stringify(stored)}',true));$control('enable');
    $scheduler=array_replace($ctx,['auth'=>['authenticated'=>true,'method'=>'CLI','scheduler'=>true,'session_id'=>'scheduler']]);$job=btrdScheduleTick($scheduler,100900)['jobs'][0];
    $control('disable');btrdWork($ctx,$job['id']);
    return btrdHttpRead('definitions',[],$ctx);`,
    { now: 100000, settings: { paths: { state: "/state", external_sources: [] }, auth: { authenticated: true, method: "POST", csrf_valid: true, session_id: "one" } } },
  );
}
const external = (installed) => {
  const listed = { path: "/etc/btrbk/listed.conf", status: "active", reason: "External snapshot or replication configuration found" };
  const extra = { path: "/etc/cron.d/unlisted", status: "unknown", reason: "Configuration cannot be inspected" };
  // Without outside tools nothing is found; an installed Snapshots plugin alone adds no blocker.
  return installed
    ? { complete: true, records: [listed], blockers: [listed, extra], snapshots_plugin: true }
    : { complete: true, records: [], blockers: [], snapshots_plugin: false };
};
const job = (id, state, error) => ({
  id,
  type: "policy",
  state,
  error,
  definition_id: "p".repeat(32),
  authorization: { kind: "grant" },
  scope: { objects: [source], targets: [], exclusions: [] },
  payload: {},
  created: 1766000000,
  updated: 1766000100,
  stages: [],
  retained: [],
  holds: 0,
});
const turnedOff = job("a".repeat(32), "cancelled", "TURNED_OFF");
const changed = job("b".repeat(32), "failed", "GRANT_CHANGED");
const overview = {
  schema: 1,
  timestamp: 1766000100,
  complete: true,
  filesystems: [],
  issues: [{ key: "job:x", code: "FAILED", message: "policy requires attention: x", job_id: "x" }],
  protection: [
    { id: "r".repeat(32), name: longName, kind: "replication", enabled: true, last_job: { id: "c", state: "failed", updated: 1766000100 } },
    { id: "p".repeat(32), name: "Turned off", kind: "policy", enabled: false, last_job: { id: turnedOff.id, state: "cancelled", updated: 1766000100 } },
    { id: "s".repeat(32), name: "Short", kind: "policy", enabled: true, last_job: { id: "d", state: "failed", updated: 1766000100 } },
  ],
};

async function open(browser, width, theme, installed, definitions) {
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
    async (data) => {
      const jobs = { active: [], jobs: data.jobs, running: 0, total: data.jobs.length, policy: { days: 7 } };
      const api = async (action) =>
        ({
          inventory: data.inventory,
          definitions: data.definitions,
          external: data.external,
          overview: data.overview,
          jobs,
          credentials: [],
        })[action] ?? {};
      localStorage.clear();
      await window
        .btrdCreateWorkspace({ root: document.getElementById("btrfs-director"), api, theme: data.theme })
        .refresh();
    },
    { inventory, definitions, overview, jobs: [turnedOff, changed], external: external(installed), theme },
  );
  const root = page.locator("#btrfs-director");
  const nav = (name) =>
    root
      .getByRole("button", { name: new RegExp("^" + name + "( · \\d+)?$", "i") })
      .first()
      .click();
  return { page, root, nav, errors };
}
const shot = async (locator, name) => {
  if (shots) await locator.screenshot({ path: shots + "/" + name + ".png" });
};
const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test(
  "plugin warning, turned-off run and Status card",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    const definitions = [...(await turnedOffDefinitions()), definition("r".repeat(32), "replication", {})];
    for (const width of [1440, 390])
      for (const theme of ["white", "black"]) {
        const tag = theme + "-" + width;
        const { page, root, nav, errors } = await open(browser, width, theme, true, definitions);
        for (const [section, file] of [["Snapshot Policies", "policies"], ["Replication", "replication"]]) {
          await nav(section);
          const note = root.locator("[data-outside-snapshots]");
          await note.waitFor();
          assert.equal(await note.getAttribute("data-severity"), null, "a note, not a warning");
          assert.equal(await note.locator("strong").textContent(), "Other snapshot tools found");
          assert.equal(
            await note.locator("p").textContent(),
            "/etc/btrbk/listed.conf, /etc/cron.d/unlisted. They may create or delete snapshots on their own schedule. BTRFS Director does not stop them, and its automatic deletion removes only snapshots it created. If you do not want two sets of snapshots, turn one off.",
          );
          assert.equal(await note.locator("strong").evaluate((node) => getComputedStyle(node).display), "block", "the title on its own line");
          assert.equal(await note.evaluate((node) => Boolean(node.closest("details"))), false, "not collapsed");
          const [warning, metrics] = [await note.boundingBox(), await root.locator(".btrd-protection-metrics").boundingBox()];
          assert.ok(warning.y + warning.height <= metrics.y + 1, "warning above the counters");
          if (section === "Snapshot Policies")
            assert.equal(
              await root.locator('tr[data-definition-id] [data-outcome="none"]').first().textContent(),
              "Cancelled",
              "a turned-off run is shown without a warning colour",
            );
          const block = root.locator(".btrd-external");
          await block.locator("summary").click();
          const listing = await block.textContent();
          assert.doesNotMatch(listing, /[{}]/, "no raw JSON");
          assert.equal(listing.split("/etc/btrbk/listed.conf").length - 1, 1, "a listed blocker is not repeated");
          assert.match(listing, /\/etc\/cron\.d\/unlisted: Configuration cannot be inspected/);
          assert.equal(await overflow(page), 0, tag + " " + section);
          await shot(root, "snapshots-plugin-" + file + "-" + tag);
        }

        await nav("Jobs");
        const card = root.locator('.btrd-job[data-job-id="' + turnedOff.id + '"]');
        await card.waitFor();
        const headings = await root.locator("h3").allTextContents();
        const groupOf = (id) =>
          page.evaluate((id) => {
            let node = document.querySelector('.btrd-job[data-job-id="' + id + '"]');
            while (node && node.tagName !== "H3") node = node.previousElementSibling;
            return node?.textContent;
          }, id);
        assert.equal(await groupOf(turnedOff.id), "Completed", headings.join());
        assert.equal(await groupOf(changed.id), "Needs Attention");
        const text = await card.innerText();
        assert.match(text, /Cancelled/);
        assert.match(text, /The job was turned off before this run started\. Nothing was changed\./);
        assert.doesNotMatch(text, /enable it again|TURNED_OFF/i);
        assert.equal(await card.locator('[role="alert"]').count(), 0, "a turned-off run is not an alert");
        const failed = root.locator('.btrd-job[data-job-id="' + changed.id + '"]');
        assert.match(await failed.innerText(), /Permission for scheduled runs changed\. Review and enable it again\./);
        assert.equal(await failed.locator('[role="alert"]').count(), 1);
        await shot(root, "jobs-turned-off-" + tag);

        await nav("Overview");
        const items = root.locator(".btrd-summary-item");
        await items.filter({ hasText: longName }).waitFor();
        // The mark sits on the first line of its text, both in a wrapped row and in a short row with a button.
        for (const name of [longName, "Short", "needs attention"]) {
          const item = items.filter({ hasText: name });
          assert.equal(await item.locator("button").count(), 1, name);
          const place = await item.evaluate((node) => {
            const icon = node.querySelector(".btrd-health-icon").getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(node.querySelector(".btrd-health-icon+span"));
            const line = range.getClientRects()[0];
            return { beside: icon.right <= line.left + 1, offset: (icon.top + icon.bottom - line.top - line.bottom) / 2 };
          });
          assert.equal(place.beside && Math.abs(place.offset) <= 2, true, tag + " " + name + " " + JSON.stringify(place));
        }
        assert.equal(await root.locator(".btrd-summary-item").filter({ hasText: "Turned off" }).count(), 0, "a turned-off run is no problem");
        assert.equal(await overflow(page), 0, tag + " overview");
        await shot(root.locator(".btrd-dashboard-summary"), "status-card-" + tag);
        assert.deepEqual(errors, []);
        await page.close();
      }
    const clean = await open(browser, 1440, "white", false, definitions);
    for (const section of ["Snapshot Policies", "Replication"]) {
      await clean.nav(section);
      await clean.root.locator(".btrd-protection-metrics").waitFor();
      assert.equal(await clean.root.locator("[data-outside-snapshots]").count(), 0, section);
    }
    await clean.page.close();
  },
);

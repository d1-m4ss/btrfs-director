// Real layout in Chrome under Unraid's stock rules and with real-shaped snapshot names; jsdom computes
// neither. Skipped where Chrome is not installed.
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

const policyId = "9f2c4b7e1a6d4c0e8b3f5a2d7c9e1b40";
const jobId = "c48e0a2f7d914b36b5e8f1a3c6d2097e";
const managed = (id, stamp, uuid) =>
  subvolume(
    ".btrfs-director/snapshots/" + id + "/btrd_" + id + "." + stamp + "+0000",
    uuid,
    { ro: true, parent_uuid: "s", managed: true, definition_id: id },
  );
const inventory = inventoryWith([
  subvolume("apps", "s"),
  managed(policyId, "20260102T030000", "o"),
  managed(policyId, "20260103T030000", "p"),
  managed(jobId, "20260103T110000", "q"),
]);
const timing = {
  frequency: "daily",
  hour: 3,
  minute: 0,
  interval: 15,
  weekday: 1,
  day: 1,
  month: 1,
  timezone: "UTC",
};
const common = {
  revision: 2,
  source: inventory.filesystems[0].subvolumes[0].ref,
  timing,
  retention: { daily: 7, weekly: 4, minimum_hours: 24 },
  cleanup: true,
  enabled: true,
  last_job: null,
  last_completed: null,
};
const ran = Date.UTC(2026, 0, 3, 3) / 1000;
const definitions = [
  {
    ...common,
    id: policyId,
    kind: "policy",
    name: "gui_1797943275037_active_replication",
    last_job: { updated: ran, verified_outcome: "completed" },
  },
  {
    ...common,
    id: "1".repeat(32),
    kind: "policy",
    name: "Often",
    timing: { ...timing, frequency: "frequent", interval: 1 },
  },
  {
    ...common,
    id: jobId,
    kind: "replication",
    name: "Apps to the second disk",
    last_completed: ran,
    targets: [
      { id: "local", type: "local", destination_ref: common.source },
    ],
  },
];

async function open(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // A real origin: the workspace keeps its choices in localStorage.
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
    async ([inventory, definitions]) => {
      const api = async (action) =>
        action === "diagnostics"
          ? {
              complete: true,
              readonly: false,
              health: "healthy",
              warnings: [],
              usage: { overall: { free_estimated: "8000000000" } },
              spaces: ["Data", "Metadata", "System"].map((kind) => ({
                kind,
                profile: "single",
                total_bytes: "8589934592",
                used_bytes: "491520",
              })),
              devices: [
                {
                  devid: "1",
                  missing: false,
                  errors: ["0", "0", "0", "0", "0"],
                  total_bytes: "8589934592",
                  used_bytes: "491520",
                },
              ],
            }
          : action === "inventory"
          ? inventory
          : action === "definitions"
            ? definitions
            : action === "credentials" || action === "jobs"
              ? []
              : action === "quota_state"
                ? { known: false, reason: "QUOTA_STATE_UNKNOWN" }
                : {};
      await window
        .btrdCreateWorkspace({
          root: document.getElementById("btrfs-director"),
          api,
          theme: "black",
        })
        .refresh();
    },
    [inventory, definitions],
  );
  const root = page.locator("#btrfs-director");
  const nav = async (name) => {
    const close = root.locator(".btrd-layer .btrd-dialog-close");
    if (await close.count()) await close.first().click();
    await root
      .getByRole("button", { name: new RegExp("^" + name + "( · \\d+)?$", "i") })
      .first()
      .click();
  };
  return { page, root, nav, errors };
}

function measure() {
  const root = document.querySelector("#btrfs-director");
  const shown = (node) => node.getClientRects().length > 0;
  const all = (selector) =>
    [...root.querySelectorAll(selector)].filter(shown);
  return {
    justified: all("p,li,dt,dd")
      .filter((node) => getComputedStyle(node).textAlign === "justify")
      .map((node) => node.textContent.slice(0, 40)),
    paddedLists: all("dl")
      .filter((list) => getComputedStyle(list).paddingTop !== "0px")
      .map((list) => list.className),
    unevenRows: all("dt")
      .filter((term) => {
        const value = term.nextElementSibling;
        if (!value || !shown(value)) return false;
        const a = term.getBoundingClientRect(),
          b = value.getBoundingClientRect();
        return a.right <= b.left + 1 && Math.abs(a.top - b.top) > 1;
      })
      .map((term) => term.textContent),
    brokenWords: all(".btrd-tag,.btrd-protection-steps li span")
      .filter(
        (node) =>
          !/\s/.test(node.textContent.trim()) &&
          node.getClientRects()[0].height >
            parseFloat(getComputedStyle(node).fontSize) * 2.2,
      )
      .map((node) => node.textContent),
    tableOverflow: all(".btrd-table-wrap").map(
      (wrap) => wrap.scrollWidth - wrap.clientWidth,
    ),
    pageOverflow:
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  };
}

// Text in the protection lists is set in the UI font; only technical names, paths and dates are mono.
function fonts() {
  const root = document.querySelector("#btrfs-director");
  const scope = root.querySelectorAll(
    ".btrd-protection-table td, .btrd-protection-inspector-head",
  );
  const mono = [],
    ui = [];
  for (const host of scope) {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode,
        text = node.textContent.trim();
      if (!text || !node.parentElement.getClientRects().length) continue;
      (getComputedStyle(node.parentElement).fontFamily.includes("JetBrains")
        ? mono
        : ui
      ).push(text);
    }
  }
  return { mono, ui };
}

// Empty room inside a button that its label and padding do not explain.
function loose() {
  return [
    ...document.querySelectorAll(
      "#btrfs-director .btrd-protection-inspector-body button",
    ),
  ]
    .filter((button) => button.getClientRects().length)
    .map((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const style = getComputedStyle(button);
      const extra =
        button.getBoundingClientRect().width -
        range.getBoundingClientRect().width -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        parseFloat(style.borderLeftWidth) -
        parseFloat(style.borderRightWidth);
      return { text: button.textContent, extra: Math.round(extra) };
    })
    .filter((button) => button.extra > 1);
}

async function check(page, label) {
  await page.waitForTimeout(350);
  const result = await page.evaluate(measure);
  assert.deepEqual(
    { label, ...result, tableOverflow: result.tableOverflow.filter((x) => x > 0) },
    {
      label,
      justified: [],
      paddedLists: [],
      unevenRows: [],
      brokenWords: [],
      tableOverflow: [],
      pageOverflow: 0,
    },
  );
}

test(
  "stock Unraid rules and long snapshot names keep the layout",
  { skip: !existsSync(chrome) && "Google Chrome is not installed" },
  async (t) => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: chrome });
    t.after(() => browser.close());
    for (const width of [1440, 390]) {
      const { page, root, nav, errors } = await open(browser, width);
      await nav("Subvolumes");
      await root.locator("[data-ref-fsid]").first().click();
      await root.locator(".btrd-space-ring").waitFor();
      await check(page, width + " filesystem overview");
      await root
        .locator(".btrd-tree-node")
        .filter({ hasText: /^apps/ })
        .first()
        .click();
      await root.locator('[data-tab="snapshots"]').click();
      await check(page, width + " snapshots");
      const names = await root
        .locator(".btrd-snapshot-table tbody tr td:nth-child(2) span[title]")
        .allTextContents();
      assert.deepEqual(names.sort(), [
        "Apps to the second disk · 2026-01-03 11:00:00",
        "gui_1797943275037_active_replication · 2026-01-02 03:00:00",
        "gui_1797943275037_active_replication · 2026-01-03 03:00:00",
      ]);
      if (width === 1440)
        for (const button of await root
          .locator(".btrd-snapshot-table tbody button")
          .all()) {
          const box = await button.boundingBox();
          if (!box) continue; // an item of a closed menu
          assert.ok(box.x + box.width <= width, "action button on screen");
        }
      for (const section of ["Snapshot Policies", "Replication"]) {
        await nav(section);
        await root.locator("tr[data-definition-id]").first().click();
        await check(page, width + " " + section);
        const found = await page.evaluate(fonts);
        const technical =
          /^(apps|\/.*|\d{2}-\d{2}-\d{4}.*|gui_\d+_active_replication · \d.*)$/;
        assert.ok(found.mono.length, section + " has technical text");
        assert.deepEqual(
          found.mono.filter((text) => !technical.test(text)),
          [],
          width + " " + section + " mono",
        );
        assert.deepEqual(
          found.ui.filter((text) => /^\d{2}-\d{2}-\d{4}/.test(text)),
          [],
          width + " " + section + " dates",
        );
        assert.deepEqual(await page.evaluate(loose), []);
        if (section === "Snapshot Policies")
          assert.ok(
            found.ui.includes("Every minute"),
            "a one-minute schedule reads in the singular",
          );
      }
      await nav("New replication");
      await check(page, width + " wizard");
      await root.locator(".btrd-dialog-close").first().click();
      await nav("Settings");
      await check(page, width + " settings");
      await nav("Subvolumes");
      await root
        .locator(".btrd-tree-node")
        .filter({ hasText: /^apps/ })
        .first()
        .click();
      const look = (tab) =>
        tab.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.backgroundColor, style.borderBottomColor];
        });
      for (const name of ["overview", "snapshots", "actions"]) {
        const tab = root.locator(`button[data-tab="${name}"]`);
        await tab.click();
        await page.waitForTimeout(250);
        const hovered = await look(tab);
        await page.mouse.move(1, 1);
        await page.waitForTimeout(250);
        assert.deepEqual(hovered, await look(tab), name + " tab under the mouse");
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  },
);

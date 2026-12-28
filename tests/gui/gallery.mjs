// Renders every screen with one synthetic server, for the visual acceptance (plan S17).
// node tests/gui/gallery.mjs --out <dir> [--theme black,white] [--size 1440x900,390x844] [--only name,name]
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { data, fakeApi } from "./gallery.fixture.mjs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const styles = (
  await Promise.all(
    ["tests/gui/unraid-stock.css", "src/frontend/tokens.css", "src/frontend/components.css", "src/frontend/BTRDWorkspace.css"].map(
      (file) => readFile(file, "utf8"),
    ),
  )
).join("\n");
const script = await readFile("src/frontend/BTRDWorkspace.js", "utf8");

const root = "#btrfs-director ";
const dialog = '[role="dialog"] ';
const nav = async (p, label) => {
  // A phone hides the sections behind the menu button.
  const menu = p.locator(root + ".btrd-menu-toggle");
  if (await menu.isVisible()) await menu.click();
  await p.locator(root + 'nav[aria-label="Plugin sections"] button').filter({ hasText: label }).first().click();
};
const press = (p, label, scope = root) => p.locator(scope + "button:visible").filter({ hasText: new RegExp("^\\W*" + label) }).first().click();
const pick = async (p, uuid, tab) => {
  await nav(p, "Subvolumes");
  await p.locator('[data-ref-uuid="' + uuid + '"]').first().click();
  if (tab) await p.click('[data-tab="' + tab + '"]');
};
const pool = async (p) => {
  await nav(p, "Subvolumes");
  await p.locator('[data-ref-fsid="' + data.pool + '"]').first().click();
};
const see = (p, selector) => p.locator(selector).first().scrollIntoViewIfNeeded();
const action = async (p, uuid, name) => {
  await pick(p, uuid, "actions");
  await p.click('[data-action="' + name + '"]');
  await p.waitForSelector(dialog);
};
const operation = async (p, name, uuid = "snap-3") => {
  await pick(p, "photos", "snapshots");
  await p.click('tr[data-snapshot-uuid="' + uuid + '"] .btrd-operations summary');
  if (name) await p.click('tr[data-snapshot-uuid="' + uuid + '"] [data-snapshot-action="' + name + '"]');
};
// Automatic refresh is off for hard disks in the fixture: the files are read after a click.
const files = async (p) => {
  await operation(p, "files");
  await p.click("[data-wake-disk]");
  await p.waitForSelector(".btrd-file-table tbody tr");
};
const protection = async (p, screen, id) => {
  await nav(p, screen);
  await p.waitForSelector("tr[data-definition-id]");
  if (id) await p.click('tr[data-definition-id="' + id + '"]');
};
const devices = async (p, tab) => {
  await nav(p, "Devices & Health");
  if (tab) await p.click('[data-devices-tab="devices"]');
  await p.waitForTimeout(80);
};
const device = async (p, name, row, fill, review) => {
  await devices(p, true);
  await p.locator('[data-device-action="' + name + '"]').nth(row).click();
  await p.waitForSelector(dialog);
  if (fill) await fill(p);
  if (review) {
    await press(p, "Review", dialog);
    await p.waitForTimeout(80);
  }
};
const disk = (p) => p.selectOption(dialog + "select", "sdd");
const maintenance = async (p) => {
  await nav(p, "Subvolumes");
  await press(p, "Filesystem & scrub");
};
const job = async (p, id) => {
  await nav(p, "Jobs");
  await p.waitForSelector(".btrd-job");
  if (id) {
    await p.click('.btrd-job[data-job-id="' + id + '"] summary');
    await see(p, '.btrd-job[data-job-id="' + id + '"] .btrd-job-body');
  }
};

export const shots = {
  overview: async (p) => nav(p, "Overview"),
  "overview-healthy": [async (p) => nav(p, "Overview"), { healthy: true }],
  "overview-problem": [async (p) => nav(p, "Overview"), { broken: true }],
  "maintenance-problem": [maintenance, { broken: true }],
  "check-running": [async (p) => { await nav(p, "Overview"); await p.click(".btrd-refresh-button"); }, { hang: ["refresh"] }],
  "check-slow": [async (p) => { await nav(p, "Subvolumes"); await p.click(".btrd-refresh-button"); await p.clock.setFixedTime(data.now * 1000 + 14000); await p.waitForTimeout(1100); }, { hang: ["refresh"] }],
  "check-done": async (p) => { await nav(p, "Overview"); await p.click(".btrd-refresh-button"); },
  "check-failed": [async (p) => { await nav(p, "Overview"); await p.click(".btrd-refresh-button"); }, { fail: ["refresh"] }],
  "overview-paused": [async (p) => nav(p, "Overview"), { services: { state: "failed", code: "CRON_UPDATE_FAILED", reason: "Unraid update_cron failed", schedules: 3 } }],
  "jobs-paused": [async (p) => nav(p, "Jobs"), { none: true, services: { state: "failed", code: "CRON_UPDATE_FAILED", reason: "Unraid update_cron failed", schedules: 3 } }],
  "file-manager-unread": async (p) => operation(p, "files"),
  "overview-empty": [async (p) => nav(p, "Overview"), { empty: true }],
  "overview-not-checked": [async (p) => nav(p, "Overview"), { unread: true }],
  "overview-first-check": [async (p) => nav(p, "Overview"), { unread: true, first: true }],
  "overview-inventory-error": [async () => {}, { fail: ["inventory", "refresh"] }],
  "overview-health-error": [async () => {}, { fail: ["overview"] }],
  "overview-loading": [async () => {}, { hang: ["overview"] }],
  "inventory-loading": [async () => {}, { hang: ["inventory", "refresh"] }],
  "nontabbed-open": [async (p) => nav(p, "Overview"), { collapsible: true }],
  "running-now": async (p) => {
    await nav(p, "Overview");
    await p.waitForSelector(root + ".btrd-operation-bar:not([hidden])");
  },
  "restore-refused": [
    async (p) => {
      await files(p);
      await press(p, "Select page", dialog);
      await press(p, "Restore files", dialog);
      await press(p, "Review restore", dialog);
      await p.waitForTimeout(80);
    },
    { refuse: "restore" },
  ],
  "collapsed-main-block": [async (p) => p.click("[data-collapse-toggle]"), { collapsible: true }],
  "subvolumes-tree": async (p) => nav(p, "Subvolumes"),
  "subvolumes-empty": [async (p) => nav(p, "Subvolumes"), { empty: true }],
  "subvolumes-not-checked": [async (p) => nav(p, "Subvolumes"), { unread: true }],
  "subvolumes-no-match": async (p) => {
    await nav(p, "Subvolumes");
    await p.fill('[aria-label="Search subvolumes"]', "zzz");
  },
  "filesystem-overview": pool,
  "filesystem-space": async (p) => {
    await pool(p);
    await see(p, ".btrd-usage-values");
  },
  "subvolume-overview": async (p) => pick(p, "photos"),
  "subvolume-overview-lower": async (p) => {
    await pick(p, "photos");
    await p.click("[data-usage-check]");
    await p.click("[data-space-du]");
    await p.click("[data-compression-measure]");
    await p.waitForTimeout(80);
    await see(p, "[data-usage-check]");
  },
  "subvolume-long-name": async (p) => pick(p, "long"),
  "subvolume-properties": async (p) => pick(p, "photos", "properties"),
  "subvolume-snapshots": async (p) => pick(p, "photos", "snapshots"),
  "subvolume-snapshots-long-name": async (p) => pick(p, "long", "snapshots"),
  "subvolume-snapshots-empty": async (p) => pick(p, "vm", "snapshots"),
  "snapshot-operations-menu": async (p) => operation(p),
  "snapshot-delete-dialog": async (p) => operation(p, "delete"),
  "snapshots-delete-selected": async (p) => {
    await pick(p, "photos", "snapshots");
    await p.click('input[aria-label="Select visible page"]');
    await press(p, "Delete selected");
  },
  "snapshot-take": async (p) => action(p, "photos", "snapshot"),
  "snapshot-rename": async (p) => operation(p, "rename"),
  "snapshot-clone": async (p) => operation(p, "clone"),
  "subvolume-actions": async (p) => pick(p, "photos", "actions"),
  "subvolume-actions-danger": async (p) => {
    await pick(p, "photos", "actions");
    await see(p, ".btrd-action-danger-section");
  },
  "snapshot-selected-actions": async (p) => {
    await nav(p, "Subvolumes");
    await p.selectOption('select[aria-label="Filter subvolumes"]', "snapshots");
    await p.locator('[data-ref-uuid="snap-3"]').first().click();
    await p.click('[data-tab="actions"]');
  },
  "file-manager-tab": async (p) => pick(p, "photos", "files"),
  "subvolume-create": async (p) => action(p, "photos", "create"),
  "subvolume-edit": async (p) => action(p, "photos", "properties"),
  "subvolume-delete": async (p) => action(p, "photos", "delete"),
  "subvolume-rollback": async (p) => action(p, "photos", "rollback"),
  "rollback-review": async (p) => {
    await operation(p, "rollback");
    await p.waitForTimeout(80);
  },
  "acl-dialog": async (p) => action(p, "photos", "acl"),
  "quota-dialog": async (p) => {
    await pool(p);
    await press(p, "Quota settings");
    await p.waitForTimeout(80);
  },
  "defrag-dialog": async (p) => action(p, "photos", "defrag"),
  "defrag-review": async (p) => {
    await action(p, "photos", "defrag");
    await press(p, "Review", dialog);
    await p.waitForSelector(dialog + ".btrd-confirmation-values");
  },
  "folder-actions": async (p) => {
    await pick(p, "photos", "actions");
    await press(p, "Show folders in tree");
    await p.locator('[data-folder$="/Фото 2026"]').click();
    await p.click('[data-tab="actions"]');
  },
  "folder-convert-review": async (p) => {
    await shots["folder-actions"](p);
    await p.click('[data-action="convertdirectory"]');
    await p.waitForTimeout(120);
  },
  "file-manager": files,
  "file-manager-selected": async (p) => {
    await files(p);
    await press(p, "Select page", dialog);
    await p.click('[aria-label="Review selected files"]');
  },
  "file-manager-empty": [async (p) => operation(p, "files"), { noFiles: true }],
  "file-manager-asleep": [async (p) => operation(p, "files"), { fail: ["files"], failure: "PROCESS_TIMEOUT" }],
  "file-manager-loading": [async (p) => operation(p, "files"), { hang: ["files"] }],
  "restore-review": async (p) => {
    await files(p);
    await press(p, "Select page", dialog);
    await press(p, "Restore files", dialog);
    await press(p, "Review restore", dialog);
    await p.waitForSelector(".btrd-restore-review");
    await see(p, ".btrd-restore-review");
  },
  "restore-form": async (p) => {
    await files(p);
    await press(p, "Select page", dialog);
    await press(p, "Restore files", dialog);
  },
  policies: async (p) => protection(p, "Snapshot Policies", "p1"),
  "policies-empty": [async (p) => nav(p, "Snapshot Policies"), { none: true }],
  "policies-error": [async (p) => nav(p, "Snapshot Policies"), { fail: ["definitions"] }],
  "policies-details": async (p) => {
    await protection(p, "Snapshot Policies", "p1");
    await see(p, ".btrd-protection-inspector:visible, [role=dialog]:visible"); // a phone opens the details as a dialog
  },
  "policy-form": async (p) => {
    await protection(p, "Snapshot Policies", "p1");
    await press(p, "Edit");
    await p.waitForSelector('[name="pre_hook"]');
  },
  "policy-form-hooks": async (p) => {
    await shots["policy-form"](p);
    await see(p, '[name="hook_timeout"]');
  },
  "policy-review": async (p) => {
    await shots["policy-form"](p);
    await press(p, "Review changes", dialog);
    await p.waitForSelector(".btrd-review-box");
  },
  "policy-retention-preview": async (p) => {
    await protection(p, "Snapshot Policies", "p1");
    await press(p, "Preview retention");
    await p.waitForSelector(dialog + "table");
  },
  "policy-remove": async (p) => {
    await protection(p, "Snapshot Policies", "p1");
    await press(p, "Remove policy");
    await p.waitForSelector(dialog);
  },
  replication: async (p) => protection(p, "Replication", "r1"),
  "replication-empty": [async (p) => nav(p, "Replication"), { none: true }],
  "replication-details": async (p) => {
    await protection(p, "Replication", "r1");
    await see(p, ".btrd-protection-inspector:visible, [role=dialog]:visible"); // a phone opens the details as a dialog
  },
  "replication-form": async (p) => {
    await protection(p, "Replication", "r1");
    await press(p, "New replication");
    await p.waitForTimeout(80);
  },
  "replication-btrbk-check": async (p) => {
    await protection(p, "Replication", "r1");
    await press(p, "Check with btrbk");
    await p.waitForSelector(".btrd-btrbk-actions");
  },
  "replication-inspect-blocked": async (p) => {
    await protection(p, "Replication", "r1");
    await press(p, "Run now");
    await p.waitForTimeout(80);
  },
  "replication-inspect-ready": [
    async (p) => {
      await protection(p, "Replication", "r1");
      await press(p, "Run now");
      await p.waitForTimeout(80);
    },
    { ready: true },
  ],
  "replication-job-checks": async (p) => job(p, "job-replicated"),
  jobs: async (p) => job(p),
  "jobs-lower": async (p) => {
    await job(p);
    await see(p, '.btrd-job[data-job-id="job-warning"]');
  },
  "jobs-end": async (p) => {
    await job(p);
    await see(p, ".btrd-job:last-child");
  },
  "jobs-recovery-open": async (p) => job(p, "job-recovery"),
  "jobs-failed-open": async (p) => job(p, "job-failed"),
  "jobs-zip-open": async (p) => job(p, "job-zip"),
  "jobs-replaced-open": async (p) => job(p, "job-replaced"),
  "jobs-empty": [async (p) => nav(p, "Jobs"), { none: true }],
  "jobs-error": [async (p) => nav(p, "Jobs"), { fail: ["jobs"] }],
  "jobs-recovery-review": async (p) => {
    await job(p, "job-recovery");
    await press(p, "Review recovery");
    await p.waitForSelector(dialog);
  },
  settings: async (p) => nav(p, "Settings"),
  "settings-general": async (p) => {
    await nav(p, "Settings");
    await p.click(".btrd-general-settings summary");
  },
  "settings-general-lower": async (p) => {
    await nav(p, "Settings");
    await p.click(".btrd-general-settings summary");
    await see(p, "#btrd-snapshot-preview");
  },
  "settings-credential-form": async (p) => {
    await nav(p, "Settings");
    await press(p, "Add SSH credential");
    await p.waitForSelector(dialog);
  },
  "maintenance-balance": maintenance,
  "maintenance-lower": async (p) => {
    await maintenance(p);
    await see(p, "h3:text-is('Maintenance transitions')");
  },
  "scrub-status": async (p) => {
    await maintenance(p);
    await press(p, "Scrub status");
    await p.waitForSelector(dialog);
  },
  "scrub-start-review": async (p) => {
    await maintenance(p);
    await press(p, "Scrub start");
    await p.waitForSelector(dialog);
  },
  "balance-start": async (p) => {
    await maintenance(p);
    await p.locator("button:enabled").filter({ hasText: "Balance start" }).first().click();
    await p.waitForSelector(dialog);
  },
  "balance-status": async (p) => {
    await maintenance(p);
    await press(p, "Balance status");
    await p.waitForSelector(dialog);
  },
  "devices-health": async (p) => devices(p),
  "devices-health-lower": async (p) => {
    await devices(p);
    await p.click('[data-devices-nocow-trigger="true"]');
    await p.waitForTimeout(80);
    await see(p, "h3:text-is('Capability matrix')");
  },
  "devices-profiles": async (p) => devices(p, true),
  "devices-profiles-lower": async (p) => {
    await devices(p, true);
    await see(p, "h3:text-is('Profiles & allocation')");
  },
  "devices-problem": [async (p) => devices(p, true), { broken: true }],
  "devices-problem-health": [async (p) => devices(p), { broken: true }],
  "devices-managed": [async (p) => devices(p, true), { managed: true }],
  "devices-replace-running": [async (p) => devices(p, true), { replacing: true }],
  "device-add": async (p) => device(p, "device-add", 0, disk),
  "device-add-review": async (p) => device(p, "device-add", 0, disk, true),
  "device-replace": async (p) => device(p, "device-replace", 1, disk),
  "device-replace-review": async (p) => device(p, "device-replace", 1, disk, true),
  "device-remove-review": async (p) => device(p, "device-remove", 1, null, true),
  "device-resize": async (p) => device(p, "device-resize", 0),
  "device-resize-review": async (p) => device(p, "device-resize", 0, (page) => page.fill(dialog + 'input[type="number"]', "3000"), true),
  "mode-off-actions": [async (p) => shots["subvolume-actions-danger"](p), { modeOff: true }],
  "mode-off-settings": [
    async (p) => {
      await pick(p, "photos", "actions");
      await press(p, "Open Settings");
      await p.waitForTimeout(80);
    },
    { modeOff: true },
  ],
  "mode-off-devices": [async (p) => devices(p, true), { modeOff: true }],
  "nested-delete-refused": [
    async (p) => {
      await action(p, "photos", "delete");
      await press(p, "Review", dialog);
      await p.waitForSelector(dialog + ".btrd-nested");
      await see(p, dialog + ".btrd-nested");
    },
    { nested: true },
  ],
  "nested-delete-review": [
    async (p) => {
      await action(p, "photos", "delete");
      await p.check(dialog + '[name="recursive"]');
      await press(p, "Review", dialog);
      await p.waitForSelector(dialog + ".btrd-nested");
    },
    { nested: true },
  ],
  "alerts-off-overview": [async (p) => nav(p, "Overview"), { alertsOff: true }],
  "alerts-off-policy": [async (p) => shots["policies-details"](p), { alertsOff: true }],
  "schedule-blocked": [async (p) => protection(p, "Snapshot Policies", "p1"), { blocked: true }],
  "counters-reset": [
    async (p) => {
      await devices(p, true);
      await see(p, 'button:text-is("Reset error counters")');
    },
    { broken: true },
  ],
  "counters-reset-review": [
    async (p) => {
      await devices(p, true);
      await press(p, "Reset error counters");
      await press(p, "Review", dialog);
      await p.waitForTimeout(80);
    },
    { broken: true },
  ],
  "bandwidth-field": async (p) => {
    await protection(p, "Replication", "r1");
    await press(p, "Edit");
    await press(p, "Next", dialog);
    await press(p, "Next", dialog);
    await see(p, '[name="bandwidth"]');
  },
};

// What an eye misses on a big page: sideways scroll, text cut without an ellipsis or a title, weak contrast.
function audit() {
  const found = [];
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth + 1) found.push("page scrolls sideways: " + doc.scrollWidth + " > " + doc.clientWidth);
  // On a desktop nothing may hide behind a sideways scroll bar inside a card or a dialog.
  if (innerWidth >= 1200)
    for (const box of (document.querySelector('[role="dialog"]') || document).querySelectorAll("*"))
      if (box.scrollWidth > box.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(box).overflowX))
        found.push("scrolls sideways inside: " + box.tagName.toLowerCase() + "." + box.className + " " + box.scrollWidth + " > " + box.clientWidth);
  const parse = (text) => (text.match(/[\d.]+/g) || []).map(Number);
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (text) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = text;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const light = (color) => {
    const [r, g, b] = color.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const seen = new Set();
  const add = (text) => !seen.has(text) && seen.add(text) && found.push(text);
  const scope = document.querySelector('[role="dialog"]') || document.querySelector("#btrfs-director");
  for (const node of scope.querySelectorAll("*")) {
    const own = [...node.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
    if (!own || !node.getClientRects().length || node.closest("svg,option,[hidden],.btrd-sr-only")) continue;
    const style = getComputedStyle(node);
    if (style.visibility === "hidden" || Number(style.opacity) === 0) continue;
    const name = node.tagName.toLowerCase() + "." + node.className + " «" + own.slice(0, 50) + "»";
    if (node.scrollWidth > node.clientWidth + 1 && node.clientWidth && ["hidden", "clip"].includes(style.overflowX) && !node.title && !node.closest("[title]"))
      add("cut without a title: " + name);
    const box = node.getBoundingClientRect();
    // A table shown as cards keeps its header for screen readers only.
    const head = node.closest("thead");
    if (!(head && getComputedStyle(head).position === "absolute") && box.width > 0 && box.height > 3 * parseFloat(style.fontSize) && box.width < 2.5 * parseFloat(style.fontSize) && own.length > 5) add("squeezed column: " + name);
    const chain = [];
    let opacity = 1;
    for (let up = node; up; up = up.parentElement) {
      const s = getComputedStyle(up);
      opacity *= Number(s.opacity);
      if (s.backgroundImage !== "none") add("");
      chain.push(rgba(s.backgroundColor));
      if (chain.at(-1)[3] === 1) break;
    }
    let back = [255, 255, 255];
    for (const layer of chain.reverse()) back = over(layer, back);
    const color = rgba(style.color);
    color[3] *= opacity;
    const [a, b] = [light(over(color, back)), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const off = node.closest(":disabled,[aria-disabled=true]");
    if (ratio < (off ? 2 : 4.4)) add("contrast " + ratio.toFixed(1) + (off ? " (disabled)" : "") + ": " + name);
  }
  return found.filter(Boolean);
}

// A fresh page with the fixture server, brought to one screen. `before` runs in the page before the steps.
export async function openShot(browser, name, { theme = "black", width = 1440, height = 900, before } = {}) {
  const entry = shots[name];
  const [open, flags] = Array.isArray(entry) ? entry : [entry, {}];
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", timezoneId: "UTC" });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const problems = [];
  page.on("pageerror", (error) => problems.push("script error: " + error.message));
  const back = { black: "#1c1b1b", gray: "#606e7f", azure: "#e4e2e4", white: "#f2f2f2" }[theme];
  await page.route("https://fixture.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style><body style="margin:0;padding:10px;background:${back}"><main id="btrfs-director"></main>`,
    }),
  );
  await page.clock.setFixedTime(data.now * 1000);
  await page.goto("https://fixture.invalid/Main");
  await page.addScriptTag({ content: script });
  await page.evaluate(
    ([data, flags, theme, api]) => {
      const app = window.btrdCreateWorkspace({
        root: document.getElementById("btrfs-director"),
        api: new Function("return " + api)()(data, flags),
        theme,
        collapsible: Boolean(flags.collapsible),
      });
      app.refresh();
    },
    [data, flags, theme, fakeApi.toString()],
  );
  await page.waitForTimeout(120);
  if (before) await page.evaluate(before);
  try {
    await open(page);
  } catch (error) {
    problems.push("not reached: " + error.message.split("\n")[0]);
  }
  await page.waitForTimeout(120);
  return { context, page, problems };
}

export async function render({ out, themes, sizes, only }) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: chrome });
  mkdirSync(out, { recursive: true });
  const report = [];
  try {
    for (const theme of themes)
      for (const size of sizes) {
        const [width, height] = size.split("x").map(Number);
        for (const name of Object.keys(shots)) {
          if (only && !only.includes(name)) continue;
          const { context, page, problems } = await openShot(browser, name, { theme, width, height });
          problems.push(...(await page.evaluate(audit)));
          await page.screenshot({ path: resolve(out, name + "-" + theme + "-" + size + ".png") });
          if (problems.length) report.push({ name, theme, size, problems });
          await context.close();
        }
      }
  } finally {
    await browser.close();
  }
  return report;
}

if (process.argv[1]?.endsWith("gallery.mjs")) {
  if (!existsSync(chrome)) throw new Error("Google Chrome is not installed");
  const out = resolve(option("out", "artifacts/visual/S17"));
  const themes = option("theme", "black").split(",");
  const sizes = option("size", "1440x900").split(",");
  const report = await render({ out, themes, sizes, only: option("only", "")?.split(",").filter(Boolean).length ? option("only").split(",") : null });
  writeFileSync(resolve(out, "report-" + themes.join("_") + "-" + sizes.join("_") + ".json"), JSON.stringify(report, null, 1));
  for (const row of report) for (const problem of row.problems) console.log(row.name, row.theme, row.size, problem);
  console.log("DONE", report.length);
}

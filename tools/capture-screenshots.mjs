// Screenshots of the real frontend with invented demo data, for the README and Community Applications.
// node tools/capture-screenshots.mjs [--out docs/images]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { data } from "../tests/gui/gallery.fixture.mjs";
import { openShot } from "../tests/gui/gallery.mjs";

const at = process.argv.indexOf("--out");
const out = resolve(at < 0 ? "docs/images" : process.argv[at + 1]);
const GiB = 1024 ** 3;

// The gallery data is made to stress layouts; here it gets plain demo names.
const names = [
  [/Документы и архивы\/Очень длинное имя подтома[^"]*?2019-2024/g, "documents/office archive"],
  [/Очень длинное имя подтома[^"]*?2019-2024/g, "office archive"],
  [/Фото до переезда на новый диск[^"]*?2004-2025/g, "photos before moving to the new disk"],
  [/Фото — ежедневно/g, "Photos daily"],
  [/Documents of the old office server, weekly on Sunday with a long name/g, "Documents weekly"],
  [/Договор аренды[^"]*?\(final\)\.pdf/g, "Rental agreement, signed scan.pdf"],
  [/Фото 2026/g, "Photos 2026"],
  [/Отпуск/g, "Holidays"],
  [/Музыка/g, "music"],
  [/Дача/g, "Cabin server"],
  [/WD-WX\w+|ZGY\w+|S5GX\w+/g, "DEMO-SERIAL"],
  [/Europe\/Athens/g, "Europe/Berlin"],
  [/p{32}/g, "3f9a1c7be2d84a06b5c19e2f7a4d8c10"],
];
const plain = (text) => names.reduce((done, [from, to]) => done.replace(from, to), text);
// Paths travel as base64url tokens that the page decodes, so the names inside them are replaced too.
const cleanText = (text) => {
  if (/^[A-Za-z0-9_-]{4,}$/.test(text)) {
    const inside = Buffer.from(text, "base64url").toString("utf8");
    if (Buffer.from(inside).toString("base64url") === text && plain(inside) !== inside) return Buffer.from(plain(inside)).toString("base64url");
  }
  return plain(text);
};
const clean = (value) => {
  if (typeof value === "string") return cleanText(value);
  if (value && typeof value === "object") for (const key of Object.keys(value)) value[key] = clean(value[key]);
  return value;
};
clean(data);

const [cache, nvme] = data.inventory.filesystems;
const sized = (gib) => ({ total: String(Math.round(gib * GiB)), partial: false, counted_at: data.now - 600, generation: "48213" });
cache.sizes = Object.fromEntries(
  Object.entries({ photos: 412, raw: 188, appdata: 36, vm: 240, long: 64, music: 92 }).map(([uuid, gib]) => [uuid, sized(gib)]),
);
cache.diagnostics.balance_advice = {
  verdict: "not-needed", allocated: 2590 * GiB, used: 2412 * GiB, reclaimable: 178 * GiB, room: 1493 * GiB, size: 4096 * GiB,
  text: "A balance is not needed: 1.5 TiB can still be allocated.",
};
nvme.diagnostics.balance_advice = {
  verdict: "needed", allocated: 890 * GiB, used: 610 * GiB, reclaimable: 280 * GiB, room: 24 * GiB, size: 931 * GiB,
  text: "A balance may help: only 24.0 GiB can still be allocated, and 280.0 GiB inside the data chunks is unused.",
};
nvme.diagnostics.balance = { known: true, active: false, running: false, paused: false, cancel_requested: false, expected: "0", considered: "0", completed: "0", owned_by_director: false, owner_job_id: null };
nvme.diagnostics.health = "warning";
data.active = data.active.filter((job) => job.type !== "balance-start");
data.overview.maintenance_schedules = { complete: true, schedules: [] };
data.replies.external = { complete: true, records: [], blockers: [], snapshots_plugin: false };

const timing = (extra) => ({ frequency: "monthly", day: 1, hour: 3, minute: 0, month: 1, weekday: 7, interval: 15, timezone: "Europe/Berlin", ...extra });
const plan = (fs, type, extra, days) => ({
  id: type + "-" + fs.fsid, fsid: fs.fsid, ref: fs.root_ref, mountpoint: fs.mountpoint, type, enabled: true, revision: 1, timing: timing(extra),
  next_run: { scheduled_at: data.now + days * 86400, timezone: "Europe/Berlin", key: "k" }, running: false, waiting: null, last: null, problem: null,
});
const ended = (text, days) => ({ text, at: data.now - days * 86400, severity: "normal" });
data.replies.maintenance_plans = {
  schedules: [
    plan(cache, "scrub", {}, 6), plan(cache, "balance", { frequency: "weekly" }, 1),
    plan(nvme, "scrub", { day: 15 }, 20), plan(nvme, "balance", { frequency: "weekly", hour: 4 }, 1),
  ],
  unraid: {},
  runs: {
    [cache.fsid]: { scrub: ended("Completed, no errors", 25), balance: ended("Skipped: not needed", 6) },
    [nvme.fsid]: { scrub: ended("Completed, no errors", 11) },
  },
  server_timezone: "Europe/Berlin",
};

// A scrub that runs now; applied only for its own picture.
const runScrub = () => {
  data.active.unshift({
    id: "job-scrub", type: "scrub-start", state: "running", scope: { objects: [cache.root_ref], targets: [], exclusions: [] }, payload: {},
    authorization: { kind: "review" }, created: data.now - 5400, started_at: data.now - 5390, finished_at: null, updated: data.now, stages: [],
    live: { kind: "scrub", done: "2.18TiB", total: "4.73TiB", percent: 46, rate: "412.00MiB/s", left: "1:48:20", paused: false, cancelling: false },
  });
  cache.diagnostics.maintenance.scrub = { known: true, active: true };
  cache.diagnostics.scrub = { known: true, exit: 0, owned: true, kernel_active: true, finished: false, cancelled: false, text: "Status: running\n" };
};

const shots = [
  // file, gallery screen, theme, step after it
  ["overview", "overview"],
  ["subvolumes", "subvolume-overview"],
  ["snapshots", "subvolume-snapshots"],
  ["snapshot-policy", "policies"],
  ["replication", "replication"],
  ["file-manager", "file-manager"],
  ["maintenance", "maintenance-balance"],
  ["quota", "quota-dialog"],
  ["jobs", "jobs"],
  ["settings", "settings-general"],
  ["overview-light", "overview", "white"],
  ["subvolumes-light", "subvolume-overview", "white"],
  ["scrub-running", "maintenance-balance", "black", null, runScrub],
];

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
mkdirSync(out, { recursive: true });
const screenshots = [];
let failed = 0;
try {
  for (const [file, name, theme = "black", step, prepare] of shots) {
    prepare?.();
    const { context, page, problems } = await openShot(browser, name, { theme, width: 1440, height: 980 });
    if (step) await step(page);
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(out, file + ".png") });
    await context.close();
    if (problems.length) failed++;
    console.log(file, problems.join("; ") || "ok");
    screenshots.push({ file: file + ".png", screen: name, theme, width: 1440, height: 980, sha256: createHash("sha256").update(readFileSync(resolve(out, file + ".png"))).digest("hex") });
  }
} finally {
  await browser.close();
}
const sources = ["src/frontend/BTRDWorkspace.js", "src/frontend/BTRDWorkspace.css", "src/frontend/tokens.css", "src/frontend/components.css"];
writeFileSync(
  resolve(out, "manifest.json"),
  JSON.stringify({
    schema: 1, synthetic: true, source: "tests/gui/gallery.fixture.mjs with the demo names of tools/capture-screenshots.mjs; no real inventories or files",
    source_hashes: Object.fromEntries(sources.map((name) => [name, createHash("sha256").update(readFileSync(name)).digest("hex")])),
    screenshots,
  }, null, 2) + "\n",
);
console.log("DONE", failed);
process.exit(failed ? 1 : 0);

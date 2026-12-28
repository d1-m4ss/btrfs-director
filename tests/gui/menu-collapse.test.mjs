// The collapsible block on the Non-tabbed Main view and the "Unraid menu location" setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { deferred, flush, inventoryWith, subvolume, nav } from "./support.mjs";

const source = await readFile("src/frontend/BTRDWorkspace.js", "utf8");
const KEY = "btrd.mainCollapsed";

// Two disks of different media, both long overdue: the timer has two groups to read.
function inventory() {
  const inv = inventoryWith([subvolume("data", "b")]);
  const [first] = inv.filesystems;
  Object.assign(first, { media: "ssd", checked: true, checked_at: 1766230000 });
  inv.filesystems.push({
    ...first,
    fsid: "z",
    mountpoint: "/mnt/disk1",
    media: "hdd",
    root_ref: { ...first.root_ref, fsid: "z" },
    subvolumes: [],
  });
  inv.refresh = { ssd: 30, hdd: 60 };
  return inv;
}

// Timers are collected, not run: a test fires them itself and counts what is armed.
async function mount({ collapsible = true, stored, url = "https://fixture.invalid/Main", handler } = {}) {
  const dom = new JSDOM('<main id="btrfs-director"><p role="status">Loading BTRFS Director…</p></main>', {
    url,
    runScripts: "outside-only",
  });
  const w = dom.window;
  if (stored !== undefined) w.localStorage.setItem(KEY, stored);
  const timers = new Map();
  let sequence = 0;
  w.setTimeout = (fn, ms) => {
    timers.set(++sequence, { fn, ms });
    return sequence;
  };
  w.clearTimeout = (id) => timers.delete(id);
  w.eval(source);
  const calls = [];
  const api = async (action, payload) => {
    calls.push({ action, payload });
    const custom = handler?.(action, payload, calls);
    if (custom !== undefined) return custom;
    if (action === "inventory" || action === "refresh") return inventory();
    if (action === "definitions" || action === "credentials") return [];
    if (action === "jobs") return { active: [], running: 0, jobs: [], total: 0 };
    return {};
  };
  const root = w.document.querySelector("main");
  const app = w.btrdCreateWorkspace({ root, api, theme: "black", collapsible });
  app.refresh();
  await flush();
  const fire = async () => {
    const due = [...timers.values()];
    timers.clear();
    for (const timer of due) timer.fn();
    await flush();
  };
  const $ = (selector) => root.querySelector(selector);
  const toggle = () => $("[data-collapse-toggle]");
  const press = async () => {
    toggle().focus();
    toggle().click();
    await flush();
  };
  const actions = (from = 0) => calls.slice(from).map((call) => call.action);
  // Every way the page can wake a workspace without a click on it.
  const wake = async () => {
    w.document.dispatchEvent(new w.Event("visibilitychange"));
    w.dispatchEvent(new w.Event("resize"));
    w.dispatchEvent(new w.Event("load"));
    app.refresh();
    app.check();
    await flush();
    await fire();
  };
  const close = () => {
    app.stop();
    w.close();
  };
  return { w, doc: w.document, root, app, calls, timers, fire, wake, close, $, toggle, press, actions };
}

function assertCollapsed(page, on) {
  assert.equal(page.root.dataset.collapsed, on ? "true" : undefined);
  assert.equal(page.$(".btrd-sidebar").hidden, on);
  assert.equal(page.$(".btrd-main-body").hidden, on);
  assert.equal(page.toggle().getAttribute("aria-expanded"), String(!on));
  assert.equal(page.toggle().getAttribute("aria-label"), on ? "Expand BTRFS Director" : "Collapse BTRFS Director");
  assert.equal(page.toggle().textContent, on ? "Expand" : "Collapse");
}

test("a page that is not collapsible has no button and neither reads nor writes the stored state", async () => {
  for (const collapsible of [false, null]) {
    const page = await mount({ collapsible, stored: "true" });
    assert.equal(page.toggle(), null);
    assert.equal(page.$(".btrd-collapsed-brand"), null);
    assert.equal(page.root.dataset.collapsed, undefined);
    assert.equal(page.$(".btrd-main-body").hidden, false);
    assert.ok(page.actions().includes("inventory"));
    assert.equal(page.w.localStorage.getItem(KEY), "true");
    page.close();
  }
});

test("collapse hides the workspace, leaves the large window and stops every timer and request", async () => {
  const page = await mount();
  assertCollapsed(page, false);
  page.$("[data-overlay-toggle]").click();
  assert.equal(page.root.dataset.overlay, "true");
  assert.ok(page.timers.size > 0, "a refresh timer is armed while expanded");
  await page.press();
  assertCollapsed(page, true);
  assert.equal(page.root.dataset.overlay, "false");
  assert.equal(page.doc.documentElement.style.overflow, "");
  assert.equal(page.root.style.getPropertyValue("--btrd-frame-height"), "");
  assert.equal(page.$(".btrd-collapsed-summary").textContent, "2 filesystems · collapsed");
  assert.equal(page.doc.activeElement, page.toggle());
  assert.equal(page.w.localStorage.getItem(KEY), "true");
  assert.equal(page.timers.size, 0);
  const before = page.calls.length;
  await page.wake();
  assert.deepEqual(page.actions(before), []);
  assert.equal(page.timers.size, 0);
  assert.equal(page.root.style.getPropertyValue("--btrd-frame-height"), "");
  assertCollapsed(page, true);

  await page.press();
  assertCollapsed(page, false);
  assert.equal(page.w.localStorage.getItem(KEY), "false");
  assert.equal(page.doc.activeElement, page.toggle(), "focus stays on the rebuilt button");
  assert.ok(page.actions(before).includes("inventory"), "a fresh load");
  assert.ok(page.actions(before).includes("jobs"));
  assert.ok(!page.actions(before).includes("overview"), "nothing was being read: the section is not drawn again");
  assert.notEqual(page.root.style.getPropertyValue("--btrd-frame-height"), "");
  assert.ok(page.timers.size > 0);
  page.close();
});

test("a redraw keeps the button, the hidden flags and the focus right", async () => {
  const page = await mount();
  page.toggle().focus();
  const first = page.toggle();
  await nav(page.doc, "Settings");
  assert.notEqual(page.toggle(), first);
  assertCollapsed(page, false);
  page.toggle().focus();
  page.app.refresh();
  await flush();
  assert.equal(page.doc.activeElement, page.toggle());
  page.close();
});

test("a cold start in the collapsed state asks for nothing", async () => {
  const page = await mount({ stored: "true" });
  assertCollapsed(page, true);
  assert.equal(page.$(".btrd-collapsed-summary").textContent, "Collapsed — expand to load BTRFS inventory");
  assert.equal(page.$(".btrd-collapsed-brand strong").textContent, "BTRFS Director");
  assert.ok(page.$('.btrd-collapsed-brand [data-icon="director"]'));
  assert.equal(page.$(".btrd-section"), null, "no screen is drawn behind the strip");
  await page.wake();
  assert.deepEqual(page.calls, []);
  assert.equal(page.timers.size, 0);
  assert.equal(page.w.localStorage.getItem(KEY), "true");
  await page.press();
  assertCollapsed(page, false);
  assert.ok(page.actions().includes("inventory"));
  assert.ok(page.$("[data-section]"));
  assert.match(page.$(".btrd-main-body").textContent, /\/mnt\/disk1/);
  page.close();
});

test("an unusable browser storage leaves the block expanded and the button working", async () => {
  const dom = new JSDOM('<main></main>', { url: "https://fixture.invalid/Main", runScripts: "outside-only" });
  const w = dom.window;
  Object.defineProperty(w, "localStorage", {
    value: {
      getItem() { throw new Error("denied"); },
      setItem() { throw new Error("denied"); },
    },
  });
  w.eval(source);
  const root = w.document.querySelector("main");
  const app = w.btrdCreateWorkspace({ root, api: async () => ({}), collapsible: true });
  app.refresh();
  await flush();
  root.querySelector("[data-collapse-toggle]").click();
  assert.equal(root.dataset.collapsed, "true");
  app.stop();
  w.close();
});

test("a section deep link opens expanded and keeps the stored choice", async () => {
  const page = await mount({ stored: "true", url: "https://fixture.invalid/Main?section=settings" });
  assertCollapsed(page, false);
  assert.equal(page.root.dataset.screen, "settings");
  assert.equal(page.w.localStorage.getItem(KEY), "true");
  page.close();
});

test("the section of a link is validated, on any route", async () => {
  for (const [url, screen] of [
    ["https://fixture.invalid/Main/BTRFSDirector?section=settings", "settings"],
    ["https://fixture.invalid/Main/BTRFSDirector?section=Jobs", "jobs"],
    ["https://fixture.invalid/Main/BTRFSDirector?section=devices", "devices"],
    ["https://fixture.invalid/Main/BTRFSDirector?section=constructor", "overview"],
    ["https://fixture.invalid/Main/BTRFSDirector", "overview"],
  ]) {
    const page = await mount({ collapsible: false, url });
    assert.equal(page.root.dataset.screen, screen, url);
    page.close();
  }
});

test("collapsing between two disk groups stops before the next read, and the late answer draws nothing", async () => {
  const read = deferred();
  const page = await mount({ handler: (action) => (action === "refresh" ? read.promise : undefined) });
  await page.fire();
  assert.equal(page.actions().filter((a) => a === "refresh").length, 1, "the fast disks are being read");
  await page.press();
  const body = page.$(".btrd-main-body"), html = body.innerHTML, before = page.calls.length;
  const changed = inventory();
  changed.filesystems[1].mountpoint = "/mnt/renamed";
  read.resolve(changed);
  await flush();
  await page.fire();
  assert.deepEqual(page.actions(before), []);
  assert.equal(page.$(".btrd-main-body"), body);
  assert.equal(body.innerHTML, html);
  assert.equal(page.timers.size, 0);
  await page.press();
  assert.equal(page.$(".btrd-refresh-button").disabled, false);
  assert.equal(page.$(".btrd-refresh-button").getAttribute("aria-busy"), null, "the dropped read leaves nothing busy");
  assert.ok(page.timers.size > 0);
  page.close();
});

test("an inventory that arrives after collapsing is not drawn and is asked for again", async () => {
  const first = deferred();
  let asked = 0;
  const page = await mount({ handler: (action) => (action === "inventory" && !asked++ ? first.promise : undefined) });
  await page.press();
  const before = page.calls.length, html = page.$(".btrd-main-body").innerHTML;
  first.resolve(inventory());
  await flush();
  await page.fire();
  assert.deepEqual(page.actions(before), []);
  assert.equal(page.$(".btrd-main-body").innerHTML, html);
  assert.equal(page.$(".btrd-collapsed-summary").textContent, "Collapsed — expand to load BTRFS inventory");
  await page.press();
  assert.ok(page.actions(before).includes("inventory"));
  assert.match(page.$(".btrd-main-body").textContent, /\/mnt\/disk1/);
  page.close();
});

test("a jobs read in flight is neither repeated nor followed up after collapsing, and is asked again on expand", async () => {
  const held = deferred();
  let hold = false;
  const page = await mount({ handler: (action) => (action === "jobs" && hold ? held.promise : undefined) });
  hold = true;
  await nav(page.doc, "Jobs");
  await page.press();
  const before = page.calls.length;
  // The timeout of the request that was in flight would ask once more.
  await page.fire();
  assert.equal(page.timers.size, 0, "no second attempt");
  held.resolve({ active: [{ id: "j1", state: "running", type: "snapshot" }], running: 1, jobs: [], total: 0 });
  await flush();
  await page.fire();
  assert.deepEqual(page.actions(before), []);
  assert.equal(page.timers.size, 0);
  hold = false;
  await page.press();
  assert.ok(
    page.calls.slice(before).some((c) => c.action === "jobs" && c.payload.limit > 1),
    "the list of the open section, not only the count",
  );
  page.close();
});

test("a running job is watched again only after expanding", async () => {
  const page = await mount({
    handler: (action) => (action === "jobs" ? { active: [], running: 1, jobs: [], total: 0 } : undefined),
  });
  await nav(page.doc, "Subvolumes");
  await page.press();
  assert.equal(page.timers.size, 0);
  const before = page.calls.length;
  page.doc.dispatchEvent(new page.w.Event("visibilitychange"));
  assert.equal(page.timers.size, 0, "neither the job watch nor the age of the check");
  await page.wake();
  assert.deepEqual(page.actions(before), []);
  await page.press();
  await page.fire();
  assert.ok(page.actions(before).includes("jobs"));
  page.close();
});

test("a health read dropped by collapsing is asked again on expand", async () => {
  const held = deferred();
  let asked = 0;
  const page = await mount({ handler: (action) => (action === "overview" && !asked++ ? held.promise : undefined) });
  await page.press();
  const before = page.calls.length;
  held.resolve({ filesystems: [] });
  await flush();
  assert.deepEqual(page.actions(before), []);
  await page.press();
  assert.ok(page.actions(before).includes("overview"));
  page.close();
});

test("collapsing closes an open dialog, so nothing hangs below the strip", async () => {
  const page = await mount();
  await nav(page.doc, "Settings");
  [...page.root.querySelectorAll("button")].find((node) => node.textContent === "Add SSH credential").click();
  await flush();
  assert.ok(page.$(".btrd-layer"));
  await page.press();
  assert.equal(page.$(".btrd-layer"), null);
  assert.equal(page.timers.size, 0);
  page.close();
});

test("a button left in the hidden page reaches nothing", async () => {
  const page = await mount();
  await nav(page.doc, "Settings");
  const save = [...page.root.querySelectorAll("button")].find((node) => node.textContent === "Save menu location");
  await page.press();
  const before = page.calls.length;
  save.click();
  await flush();
  assert.deepEqual(page.actions(before), []);
  page.close();
});

// A folder deletion was confirmed: the page now polls its job until it ends.
async function followingFolderJob(accepted) {
  const job = { id: "j1", type: "deletedirectory", state: "queued" };
  const page = await mount({
    handler: (action, payload) => {
      if (action === "directories") return { directories: payload.ref.kind ? ["appdata"] : [], complete: true };
      if (action === "review") return { token: "t", summary: { action: payload.action, entries: 0, empty: true, complete: true } };
      if (action === "execute") return accepted ? accepted.promise : { job };
    },
  });
  const byText = (text) => [...page.root.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
  const press = async (node) => {
    assert.ok(node);
    node.click();
    await flush();
  };
  await nav(page.doc, "Subvolumes");
  await press(page.$('[data-tab="actions"]'));
  await press(byText("Show folders in tree"));
  await press(
    [...page.root.querySelectorAll(".btrd-tree-node")].find(
      (node) => node.querySelector(".btrd-node-label").textContent === "appdata",
    ),
  );
  await press(page.$('[data-tab="actions"]'));
  await press(page.$('[data-action="deletedirectory"]'));
  await press(page.$(".btrd-action-footer .btrd-primary"));
  const acknowledge = page.$('input[name="acknowledge"]');
  acknowledge.checked = true;
  acknowledge.dispatchEvent(new page.w.Event("change"));
  await press(page.$("[data-confirm]"));
  assert.ok(page.actions().includes("execute"));
  return page;
}

test("the watch of a folder job sleeps while collapsed", async () => {
  const page = await followingFolderJob();
  await page.press();
  const before = page.calls.length;
  await page.fire();
  await page.fire();
  assert.deepEqual(page.actions(before), []);
  assert.equal(page.timers.size, 0);
  // Expanded again, the same job is followed to its end.
  await page.press();
  const expanded = page.calls.length;
  await page.fire();
  assert.ok(
    page.calls.slice(expanded).some((c) => c.action === "jobs" && c.payload.type === "deletedirectory"),
    "the folder job is watched again",
  );
  page.close();
});

test("collapsing and expanding before the next poll of a folder job leaves one watch, not two", async () => {
  const page = await followingFolderJob();
  await page.press();
  await page.press();
  const before = page.calls.length;
  await page.fire();
  assert.equal(page.calls.slice(before).filter((c) => c.payload.type === "deletedirectory").length, 1);
  page.close();
});

// ---------- what survives the collapse ----------
test("a folder list still being read when the block collapses is read again, and the folders stay open", async () => {
  const reads = [];
  let hold = false;
  const page = await mount({
    handler: (action, payload) => {
      if (action !== "directories") return;
      if (hold) return (reads.push(deferred()), reads.at(-1).promise);
      return { directories: payload.ref.kind ? ["appdata"] : [], complete: true };
    },
  });
  const byText = (text) => [...page.root.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
  const folder = () =>
    [...page.root.querySelectorAll(".btrd-node-label")].find((node) => node.textContent === "appdata");
  await nav(page.doc, "Subvolumes");
  page.$('[data-tab="actions"]').click();
  await flush();
  hold = true;
  byText("Show folders in tree").click();
  await flush();
  assert.equal(reads.length, 1);
  await page.press();
  hold = false;
  await page.press();
  assert.ok(folder(), "the folders the user opened are read again");
  page.close();
});

test("a typed value in Settings survives collapse and expand", async () => {
  const page = await mount({ handler: (action) => (action === "preferences" ? stored("Main:2") : undefined) });
  await nav(page.doc, "Settings");
  const input = page.$('input[name="space_warning_percent"]');
  input.value = "55";
  await page.press();
  await page.press();
  assert.equal(page.$('input[name="space_warning_percent"]'), input);
  assert.equal(input.value, "55");
  page.close();
});

test("a manual Refresh cut off by collapsing runs again on expand, with automatic refresh off", async () => {
  const reads = [];
  const off = () => Object.assign(inventory(), { refresh: { ssd: 0, hdd: 0 } });
  const page = await mount({
    handler: (action) => {
      if (action === "inventory") return off();
      if (action === "refresh") return (reads.push(deferred()), reads.at(-1).promise);
    },
  });
  assert.equal(reads.length, 0);
  page.$(".btrd-refresh-button").click();
  await flush();
  assert.equal(reads.length, 1);
  // Twice: the block is collapsed again before the repeated check has answered.
  for (const expected of [2, 3]) {
    await page.press();
    await page.press();
    assert.equal(reads.length, expected);
  }
  reads.at(-1).resolve(off());
  await flush();
  assert.equal(page.$(".btrd-refresh-button").disabled, false);
  await page.press();
  await page.press();
  assert.equal(reads.length, 3, "a finished check is not repeated");
  page.close();
});

test("the list of actions that only read is the one of the backend", async () => {
  const php = await readFile("src/backend/BTRDApi.php", "utf8");
  const names = (text) => [...text.matchAll(/['"]([a-z_]+)['"]/g)].map((m) => m[1]).sort();
  const backend = names(php.match(/\$reads=\[([^\]]*)\]/)[1]);
  assert.ok(backend.length > 10);
  assert.deepEqual(names(source.match(/const READ_ACTIONS = new Set\(\[([^\]]*)\]\)/)[1]), backend);
});

// ---------- a change sent before the collapse ----------
const button = (page, label) => [...page.root.querySelectorAll("button")].find((node) => node.textContent === label);
const kept = (page) => page.$(".btrd-kept-error span")?.textContent;
const sent = (page) => page.calls.filter((call) => call.action === "preferences_save").length;

// "Save menu location" stays unanswered until the test answers it.
async function saving() {
  const held = [];
  const page = await mount({
    handler: (action) => {
      if (action === "preferences") return stored("Main:2");
      if (action === "preferences_save") return (held.push(deferred()), held.at(-1).promise);
    },
  });
  await nav(page.doc, "Settings");
  button(page, "Save menu location").click();
  await flush();
  assert.equal(held.length, 1);
  return { page, held };
}

for (const [name, answer, text] of [
  ["an error", (held) => held.reject(new Error("The disk is full.")), "The disk is full."],
  ["a warning", (held) => held.resolve({ warning: "The worker did not start." }), "The worker did not start."],
]) {
  test(`${name} that answers while collapsed is shown after expanding`, async () => {
    const { page, held } = await saving();
    await page.press();
    const before = page.calls.length;
    answer(held[0]);
    await flush();
    assert.deepEqual(page.actions(before), []);
    assert.equal(page.timers.size, 0);
    assert.equal(kept(page), undefined);
    await page.press();
    assert.equal(kept(page), text);
    page.close();
  });

  test(`${name} that answers after expanding is shown`, async () => {
    const { page, held } = await saving();
    await page.press();
    await page.press();
    assert.equal(kept(page), undefined);
    answer(held[0]);
    await flush();
    assert.equal(kept(page), text);
    page.close();
  });
}

test("a change that succeeds after expanding reads the stored result again", async () => {
  const { page, held } = await saving();
  await page.press();
  await page.press();
  const before = page.calls.length;
  held[0].resolve({});
  await flush();
  // The preferences say whether Destructive Mode is on; they are read with every stored result.
  assert.deepEqual(page.actions(before), ["preferences", "inventory"]);
  assert.equal(kept(page), undefined);
  page.close();
});

test("a change still unanswered cannot be sent a second time", async () => {
  const { page, held } = await saving();
  await page.press();
  await page.press();
  const save = button(page, "Save menu location");
  assert.equal(save.disabled, false, "the section is drawn again");
  save.click();
  await flush();
  assert.equal(sent(page), 1);
  assert.equal(
    page.$('[id="btrd-menu-location-error"]').textContent,
    "The previous request of this kind has not finished yet. Try again in a moment.",
  );
  held[0].resolve({});
  await flush();
  button(page, "Save menu location").click();
  await flush();
  assert.equal(sent(page), 2);
  page.close();
});

test("a folder job accepted while collapsed is followed after expanding", async () => {
  const accepted = deferred();
  const page = await followingFolderJob(accepted);
  await page.press();
  accepted.resolve({ job: { id: "j1", type: "deletedirectory", state: "queued" } });
  await flush();
  assert.equal(page.timers.size, 0);
  await page.press();
  const before = page.calls.length;
  await page.fire();
  assert.ok(page.calls.slice(before).some((c) => c.action === "jobs" && c.payload.type === "deletedirectory"));
  page.close();
});

// ---------- Settings: Unraid menu location ----------
const stored = (value) => ({ job_retention_days: 7, refresh_hdd: 0, refresh_ssd: 30, menu_location: value });
const save = (page) => [...page.root.querySelectorAll("button")].find((node) => node.textContent === "Save menu location");

test("General settings start with the menu location, in words", async () => {
  const page = await mount({
    collapsible: false,
    handler: (action) => (action === "preferences" ? stored("Utilities") : undefined),
  });
  await nav(page.doc, "Settings");
  const body = page.$(".btrd-general-settings .btrd-settings-body");
  const select = body.querySelector('select[name="menu_location"]');
  assert.equal(body.firstElementChild, select.closest("label"));
  assert.equal(select.closest("label").querySelector("span").textContent, "Unraid menu location");
  assert.deepEqual(
    [...select.options].map((o) => [o.value, o.textContent]),
    [["Main:2", "Main tab (default)"], ["Utilities", "Settings only (hide Main tab)"]],
  );
  assert.equal(select.value, "Utilities");
  const described = select.getAttribute("aria-describedby").split(" ").map((id) => page.doc.getElementById(id));
  assert.equal(described.length, 2);
  assert.equal(described[0].textContent, "Changing where BTRFS Director appears takes effect after reloading the Unraid WebGUI page.");
  assert.equal(described[1].getAttribute("role"), "alert");
  assert.equal(described[1].textContent, "");
  assert.doesNotMatch(page.root.textContent, /Main:2|UNRAID-OS/);
  select.value = "Main:2";
  save(page).click();
  await flush();
  assert.equal(
    JSON.stringify(page.calls.filter((c) => c.action === "preferences_save").map((c) => c.payload)),
    '[{"menu_location":"Main:2"}]',
  );
  assert.match(page.$(".btrd-global-status").textContent, /Menu location saved\./);
  page.close();
});

test("an unknown or unread menu location is shown as the Main tab; a refused save is said under the field", async () => {
  let readable = false;
  const page = await mount({
    collapsible: false,
    handler: (action) => {
      if (action === "preferences") return readable ? stored("UNRAID-OS") : Promise.reject(new Error("no"));
      if (action === "preferences_save") return Promise.reject(new Error("Choose Main tab or Settings only."));
    },
  });
  await nav(page.doc, "Settings");
  assert.equal(save(page).disabled, true);
  readable = true;
  await nav(page.doc, "Overview");
  await nav(page.doc, "Settings");
  const select = page.$('select[name="menu_location"]');
  assert.equal(select.value, "Main:2");
  assert.equal(select.options.length, 2);
  save(page).click();
  await flush();
  const error = page.doc.getElementById(select.getAttribute("aria-describedby").split(" ")[1]);
  assert.equal(error.textContent, "Choose Main tab or Settings only.");
  assert.equal(save(page).disabled, false);
  page.close();
});

test("only the brand mark takes the orange ground", async () => {
  const [tokens, css] = await Promise.all(
    ["tokens.css", "BTRDWorkspace.css"].map((name) => readFile("src/frontend/" + name, "utf8")),
  );
  assert.match(tokens, /--brand-mark: #ea580c;/);
  assert.equal(tokens.match(/#ea580c/g).length, 1);
  const rules = css.split("}").filter((rule) => rule.includes("var(--brand-mark)"));
  assert.ok(rules.length >= 1);
  for (const rule of rules)
    for (const selector of rule.split("{")[0].split(","))
      assert.match(selector.trim(), /(\.btrd-brand|\.btrd-collapsed-brand)>\.btrd-icon$/);
});

test("a collapse while the page waits for the server's first check does not end the waiting", async () => {
  for (const pending of ["inventory", "overview"]) {
    let hold = false;
    let done = 0;
    const waiting = () => {
      const inv = inventory();
      Object.assign(inv, { first_check: done < 2, refresh: { ssd: 0, hdd: 0 } });
      inv.filesystems = inv.filesystems.map((fs, index) =>
        index < done ? fs : { ...fs, checked: false, checked_at: null, subvolumes: [] },
      );
      return inv;
    };
    const page = await mount({
      handler: (action) =>
        hold && action === pending ? new Promise(() => {}) : action === "inventory" ? waiting() : undefined,
    });
    assert.match(page.root.textContent, /Checking the disks after the start/);
    done = 1;
    hold = true;
    await page.fire();
    await page.press();
    hold = false;
    await page.press();
    done = 2;
    await page.fire();
    await page.fire();
    assert.doesNotMatch(page.root.textContent, /Checking|not been checked/, pending);
    page.close();
  }
});

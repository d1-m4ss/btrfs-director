import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush } from "./support.mjs";

function prefs(overrides = {}) {
  return {
    job_retention_days: 7,
    refresh_hdd: 0,
    refresh_ssd: 30,
    notifications_enabled: false,
    space_warning_percent: 80,
    space_critical_percent: 90,
    snap_max_days_alert: 30,
    snap_prefix: "",
    snap_pattern: "Y-m-d-His",
    ...overrides,
  };
}
const button = (root, text) =>
  [...root.querySelectorAll("button")].find((node) => node.textContent === text);

test("Settings exposes opt-in notifications, alert thresholds and snapshot naming with preview", async () => {
  const calls = [];
  const { doc, app, close } = setup(undefined, (action, payload) => {
    calls.push({ action, payload });
    if (action === "preferences") return prefs();
    if (action === "preferences_preview") return payload.snap_pattern.includes("/")
      ? { valid: false, errors: { snap_pattern: "The generated snapshot name is not valid." } }
      : { valid: true, errors: {}, snapshot_preview: "subvolume-" + payload.snap_prefix + "20261022-000000-<id>-xxxx" };
    if (action === "preferences_save") return { ...prefs(), ...payload };
  });
  await app.refresh();
  await nav(doc, "Settings");
  const general = doc.querySelector(".btrd-general-settings");
  const notify = general.querySelector('[name="notifications_enabled"]');
  assert.equal(notify.checked, false, "notifications are off by default");
  assert.equal(general.querySelector('[name="space_warning_percent"]').value, "80");
  assert.equal(general.querySelector('[name="space_critical_percent"]').value, "90");
  assert.equal(general.querySelector('[name="snap_max_days_alert"]').value, "30");
  assert.match(general.textContent, /Notifications & thresholds/);
  assert.match(general.textContent, /Snapshot names/);

  notify.checked = true;
  general.querySelector('[name="space_warning_percent"]').value = "75";
  general.querySelector('[name="space_critical_percent"]').value = "92";
  general.querySelector('[name="snap_max_days_alert"]').value = "14";
  await click(button(general, "Save alerts & thresholds"));
  const alerts = calls.find((call) => call.action === "preferences_save" && call.payload.notifications_enabled === true);
  assert.deepEqual({ ...alerts.payload }, {
    notifications_enabled: true,
    space_warning_percent: 75,
    space_critical_percent: 92,
    snap_max_days_alert: 14,
  });
  assert.match(doc.body.textContent, /Alert and notification settings saved\./);

  const prefix = general.querySelector('[name="snap_prefix"]');
  const pattern = general.querySelector('[name="snap_pattern"]');
  prefix.value = "backup-";
  pattern.value = "Ymd-His";
  pattern.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await flush();
  assert.match(general.querySelector("[data-snapshot-preview]").textContent, /subvolume-backup-20261022-000000-<id>-xxxx/);
  await click(button(general, "Save snapshot names"));
  const naming = calls.find((call) => call.action === "preferences_save" && call.payload.snap_pattern === "Ymd-His");
  assert.deepEqual({ ...naming.payload }, { snap_prefix: "backup-", snap_pattern: "Ymd-His" });
  assert.match(doc.body.textContent, /Snapshot naming saved\./);

  pattern.value = "Y/m/d";
  pattern.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await flush();
  const preview = general.querySelector("[data-snapshot-preview]");
  assert.equal(preview.dataset.invalid, "true");
  assert.match(preview.textContent, /not valid/);
  assert.equal(preview.getAttribute("role"), "status");
  assert.equal(preview.getAttribute("aria-live"), "polite");
  assert.equal(prefix.getAttribute("aria-describedby"), preview.id);
  assert.equal(pattern.getAttribute("aria-describedby"), preview.id);
  assert.equal(pattern.getAttribute("aria-invalid"), "true");
  assert.equal(prefix.hasAttribute("aria-invalid"), false);
  close();
});

test("invalid alert thresholds are refused before sending a request", async () => {
  const calls = [];
  const { doc, app, close } = setup(undefined, (action, payload) => {
    calls.push({ action, payload });
    if (action === "preferences") return prefs();
  });
  await app.refresh();
  await nav(doc, "Settings");
  const general = doc.querySelector(".btrd-general-settings");
  general.querySelector('[name="space_warning_percent"]').value = "95";
  general.querySelector('[name="space_critical_percent"]').value = "90";
  await click(button(general, "Save alerts & thresholds"));
  assert.match(doc.body.textContent, /critical threshold must be higher/i);
  assert.equal(calls.filter((call) => call.action === "preferences_save").length, 0);
  close();
});

test("failed preferences read keeps new save controls disabled and shows the error", async () => {
  const { doc, app, close } = setup(undefined, (action) => {
    if (action === "preferences") return null;
  });
  await app.refresh();
  await nav(doc, "Settings");
  const general = doc.querySelector(".btrd-general-settings");
  assert.ok(general, "settings page renders without waiting for preferences");
  assert.match(general.textContent, /Preferences could not be read/);
  assert.equal(button(general, "Save alerts & thresholds").disabled, true);
  assert.equal(button(general, "Save snapshot names").disabled, true);
  assert.equal(general.querySelector('[name="notifications_enabled"]').checked, false);
  close();
});


test("saving alert thresholds refreshes cached Overview health", async () => {
  const calls = [];
  const { doc, app, close } = setup(undefined, (action, payload) => {
    calls.push(action);
    if (action === "preferences") return prefs();
    if (action === "preferences_save") return { ...prefs(), ...payload };
    if (action === "overview") return { filesystems: [], issues: [], maintenance_history: [] };
  });
  await app.refresh();
  await nav(doc, "Settings");
  const general = doc.querySelector(".btrd-general-settings");
  general.querySelector('[name="snap_max_days_alert"]').value = "1";
  await click(button(general, "Save alerts & thresholds"));
  const before = calls.filter((action) => action === "overview").length;
  await nav(doc, "Overview");
  await flush();
  assert.ok(calls.filter((action) => action === "overview").length > before, "overview is reloaded with the new threshold");
  close();
});

test("the menu location cannot be chosen before the settings are loaded", async () => {
  let answer;
  const late = new Promise((resolve) => (answer = resolve));
  const { doc, app, close } = setup(undefined, (action) => {
    if (action === "preferences") return late;
  });
  await app.refresh();
  await nav(doc, "Settings");
  const select = doc.querySelector('[name="menu_location"]');
  assert.equal(select.disabled, true);
  answer({ ...prefs(), menu_location: "Utilities" });
  await flush();
  assert.equal(select.disabled, false);
  assert.equal(select.value, "Utilities");
  close();
});

test("a failed settings load keeps the menu location disabled and says why", async () => {
  const { doc, app, close } = setup(undefined, (action) => {
    if (action === "preferences") return Promise.reject(new Error("STATE_CORRUPT"));
  });
  await app.refresh();
  await nav(doc, "Settings");
  await flush();
  assert.equal(doc.querySelector('[name="menu_location"]').disabled, true);
  assert.equal(button(doc, "Save menu location").disabled, true);
  const reason = doc.querySelector("#btrd-menu-location-error").textContent;
  assert.match(reason, /^Settings could not be read\. /);
  assert.equal(reason.includes("STATE_CORRUPT"), false);
  close();
});

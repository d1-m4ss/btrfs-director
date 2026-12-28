// R-07: why a schedule does not start is said in words. R-01: notifications that are off are never shown as "On".
import { test } from "node:test";
import assert from "node:assert/strict";
import { click, flush, inventoryWith, nav, setup, subvolume } from "./support.mjs";

const inventory = () => inventoryWith([subvolume("apps", "s")]);
const definition = (id, extra = {}) => ({
  id,
  revision: 1,
  kind: "policy",
  name: "Policy " + id,
  enabled: true,
  source: { uuid: "s", fsid: "a", path_token: Buffer.from("apps").toString("base64url") },
  targets: [],
  timing: { frequency: "daily", timezone: "UTC", hour: 3, minute: 0 },
  retention: { daily: 7 },
  missed_alert: true,
  missed_alert_limit_seconds: 108000,
  next_run: { scheduled_at: 1766300000, timezone: "UTC" },
  ...extra,
});
const STATE = "Scheduled runs are not starting: BTRFS Director cannot save its state on the boot device (/boot).";
const OFF = "Off — notifications are disabled in Settings";
const WARNING = "Notifications are off: failures and missed runs are not reported to Unraid. Turn them on in Settings.";

async function open(answers = {}) {
  const view = setup(inventory(), (action, payload) => {
    if (action === "definitions") return answers.definitions || [definition("p1")];
    if (action === "preferences") return { notifications_enabled: answers.notifications !== false, destructive_actions: [] };
    if (action === "overview") return { filesystems: [], issues: [], alerts: [], protection: [], notifications_off: answers.notifications === false };
    if (action === "credentials" || action === "hooks") return [];
  });
  view.dom.window.document.body.append(view.root);
  await view.app.refresh();
  await flush();
  return view;
}
const row = (view, id) => view.doc.querySelector('tr[data-definition-id="' + id + '"]');
const inspector = (view) => view.doc.querySelector(".btrd-protection-inspector");
const button = (scope, label) => [...scope.querySelectorAll("button")].find((node) => node.textContent === label);
const dialog = (view) => view.doc.querySelector(".btrd-action-dialog");

test("every refusal of a scheduled run has words in the row, the details and Needs attention", async () => {
  const reasons = {
    p1: ["STATE_UNAVAILABLE", STATE],
    p2: ["FILESYSTEM_ABSENT", "The filesystem is not mounted."],
    p3: ["GRANT_SCOPE_CHANGED", "The selected items changed. Review and enable it again."],
    p4: ["GRANT_REVOKED", "The permission for scheduled runs no longer matches. Review it and turn it on again."],
    p5: ["SOURCE_DEFAULT_SUBVOLUME", "Scheduled runs do not start (source default subvolume)."],
  };
  const view = await open({ definitions: Object.entries(reasons).map(([id, [code]]) => definition(id, { schedule_reason: code })) });
  await nav(view.doc, "Snapshot Policies");
  for (const [id, [code, words]] of Object.entries(reasons)) {
    assert.ok(row(view, id).textContent.includes(words), id + ": " + row(view, id).textContent);
    assert.ok(!row(view, id).textContent.includes(code), id);
    await click(row(view, id));
    assert.ok(inspector(view).textContent.includes(words), id + " details");
  }
  const card = [...view.doc.querySelectorAll(".btrd-protection-card")].find((node) => node.textContent.startsWith("Needs attention"));
  assert.equal(card.querySelector("strong").textContent, "5");
  view.close();
});

test("Overview says that notifications are off and leads to the switch", async () => {
  const view = await open({ notifications: false });
  await nav(view.doc, "Overview");
  await flush();
  const line = [...view.doc.querySelectorAll(".btrd-dashboard-summary *")].find((node) => node.textContent === WARNING);
  assert.ok(line, view.doc.querySelector(".btrd-dashboard-summary").textContent);
  await click(button(view.doc.querySelector(".btrd-dashboard-summary"), "Open Settings"));
  const box = view.doc.querySelector('[name="notifications_enabled"]');
  assert.equal(box.closest("details").open, true);
  assert.equal(view.doc.activeElement, box);
  view.close();
});

test("with notifications on, Overview is silent about them", async () => {
  const view = await open();
  await nav(view.doc, "Overview");
  await flush();
  assert.doesNotMatch(view.doc.body.textContent, /Notifications are off/);
  view.close();
});

test("details, form and save review say Off while notifications are disabled", async () => {
  const view = await open({ notifications: false });
  await nav(view.doc, "Snapshot Policies");
  await click(row(view, "p1"));
  assert.ok(inspector(view).textContent.includes("Missed-run alert" + OFF), inspector(view).textContent);
  await click(button(view.doc, "New policy"));
  await flush();
  assert.ok(dialog(view).textContent.includes(OFF));
  await click(button(view.doc, "Review & create policy"));
  await flush(30);
  const review = Object.fromEntries(
    [...dialog(view).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
  );
  assert.equal(review["Missed-run alert"], OFF);
  view.close();
});

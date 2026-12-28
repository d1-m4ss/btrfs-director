import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const button = (doc, text) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const inventory = inventoryWith([subvolume("apps", "s")]);

test("replication wizard sends the per-job missed-run alert option and shows it in review and inspector", async () => {
  const calls = [];
  const handler = (action, payload) => {
    calls.push({ action, payload });
    if (action === "definitions")
      return [
        {
          id: "r1",
          revision: 1,
          kind: "replication",
          name: "Nightly offsite",
          enabled: true,
          source: { uuid: "s", fsid: "a", path_token: Buffer.from("apps").toString("base64url") },
          targets: [{ type: "local", ref: { fsid: "a" } }],
          timing: { frequency: "daily", timezone: "UTC", hour: 3, minute: 0 },
          retention: { daily: 7 },
          missed_alert: true,
          missed_alert_limit_seconds: 108000,
        },
      ];
    if (action === "definition_save") return { id: "new", revision: 1 };
    if (action === "definition_review") return { token: "enable-token" };
    if (action === "definition_control") return { id: "new", revision: 2 };
    if (action === "credentials") return [];
  };
  const { doc, app, close } = setup(inventory, handler);
  await app.refresh();
  await nav(doc, "Replication");
  assert.match(doc.querySelector(".btrd-protection-inspector").textContent, /Missed-run alertOn — limit 30 hours/);

  await click(button(doc, "New replication"));
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  const missed = dialog(doc).querySelector('[name="missed_alert"]');
  assert.ok(missed);
  assert.equal(missed.checked, true);
  assert.match(dialog(doc).textContent, /Notify if a scheduled run is missed/);
  missed.click();
  await click(button(doc, "Review definition"));
  const review = Object.fromEntries(
    [...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
  );
  assert.equal(review["Missed-run alert"], "Off");
  await click(button(doc, "Create job"));
  await flush(30);
  const sent = calls.find((call) => call.action === "definition_save");
  assert.equal(sent.payload.missed_alert, false);
  close();
});

test("Maintenance shows recorded maintenance transitions and says when there are none", async () => {
  const handler = (action) => {
    if (action === "overview")
      return {
        filesystems: [],
        issues: [],
        maintenance_history: [
          {
            time: 1766232000,
            group: "a",
            label: "/mnt/pool",
            severity: "warning",
            reasons: ["/mnt/pool: Data space is at least 80% used"],
          },
          { time: 1766231000, group: "a", label: "/mnt/pool", severity: "ok", reasons: [] },
        ],
      };
    if (action === "inventory")
      return inventory;
  };
  const { doc, app, close } = setup(inventory, handler);
  await app.refresh();
  await nav(doc, "Subvolumes");
  await click(button(doc, "Filesystem & scrub"));
  await flush();
  const card = [...doc.querySelectorAll(".btrd-card")].find((node) => node.querySelector("h3")?.textContent === "Maintenance transitions");
  assert.ok(card);
  assert.match(card.textContent, /Data space is at least 80% used/);
  assert.match(card.textContent, /recovered/);
  close();

  const empty = setup(inventory, (action) =>
    action === "overview" ? { filesystems: [], issues: [], maintenance_history: [] } : undefined,
  );
  await empty.app.refresh();
  await nav(empty.doc, "Subvolumes");
  await click(button(empty.doc, "Filesystem & scrub"));
  await flush();
  assert.match(empty.doc.body.textContent, /No recorded transitions yet\. This is not a complete native scrub\/TRIM history\./);
  empty.close();
});

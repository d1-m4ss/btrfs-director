import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush, inventoryWith, subvolume } from "./support.mjs";

const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const button = (doc, text) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
const inventory = inventoryWith([subvolume("apps", "s")]);

test("policy dialog has the missed-run switch of replications, and the inspector shows it", async () => {
  const calls = [];
  const handler = (action, payload) => {
    calls.push({ action, payload });
    if (action === "definitions")
      return [
        {
          id: "p1",
          revision: 1,
          kind: "policy",
          name: "Hourly apps",
          enabled: true,
          source: { uuid: "s", fsid: "a", path_token: Buffer.from("apps").toString("base64url") },
          targets: [],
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
    if (action === "hooks") return [];
  };
  const { doc, app, close } = setup(inventory, handler);
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  assert.match(doc.querySelector(".btrd-protection-inspector").textContent, /Missed-run alertOn — limit 30 hours/);

  await click(button(doc, "New policy"));
  await flush();
  const missed = dialog(doc).querySelector('[name="missed_alert"]');
  assert.ok(missed);
  assert.equal(missed.checked, true);
  assert.match(dialog(doc).textContent, /Notify if a scheduled run is missed/);
  missed.click();
  await click(button(doc, "Review & create policy"));
  await flush(30);
  const review = Object.fromEntries(
    [...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]),
  );
  assert.equal(review["Missed-run alert"], "Off");
  await click(button(doc, "Create policy"));
  await flush(30);
  const sent = calls.find((call) => call.action === "definition_save");
  assert.equal(sent.payload.missed_alert, false);
  close();
});

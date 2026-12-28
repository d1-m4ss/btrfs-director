// A new policy is named after its subvolume, an empty name is refused in plain words,
// folders of snapshots are not offered, and the policy form keeps its rows in order.
import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, inventoryWith, subvolume } from "./support.mjs";

const inventory = inventoryWith([
  subvolume("media", "m"),
  subvolume("data/games", "g"),
  subvolume(".snapshots", "x"),
  subvolume("data/.snapshots/old", "y"),
]);
const timing = { frequency: "daily", hour: 3, minute: 0, interval: 15, weekday: 1, day: 1, month: 1, timezone: "UTC" };
const policy = (id, name, extra = {}) => ({
  id, revision: 1, kind: "policy", name, source: subvolume("media", "m").ref, timing,
  retention: { daily: 7 }, cleanup: false, enabled: false, last_job: null, last_completed: null, ...extra,
});
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const button = (doc, text) => [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
function set(doc, name, value) {
  const node = input(doc, name);
  node.value = value;
  node.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  node.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}
async function open(rows = [], label = "New policy", section = "Snapshot Policies") {
  const view = setup(inventory, (action) => (action === "definitions" ? rows : undefined));
  await view.app.refresh();
  await nav(view.doc, section);
  await click(button(view.doc, label));
  return view;
}

test("a new policy takes the name of its subvolume and follows the choice until a name is typed", async () => {
  const { doc, close } = await open();
  const options = [...input(doc, "source_uuid").options];
  assert.equal(input(doc, "name").value, "media");
  set(doc, "source_uuid", options.find((option) => option.textContent.endsWith("/data/games")).value);
  assert.equal(input(doc, "name").value, "games", "the name follows the subvolume");
  set(doc, "name", "My games");
  set(doc, "source_uuid", options[0].value);
  assert.equal(input(doc, "name").value, "My games", "a typed name is kept");
  close();
});

test("a name that a policy already has gets a number", async () => {
  const { doc, close } = await open([policy("p1", "media"), policy("p2", "media 2")]);
  assert.equal(input(doc, "name").value, "media 3");
  close();
});

test("a replication job is named the same way, and a policy of that name does not count", async () => {
  const { doc, close } = await open([policy("p1", "media")], "New replication", "Replication");
  assert.equal(input(doc, "name").value, "media");
  set(doc, "name", "  ");
  await click(button(doc, "Next"));
  assert.equal(dialog(doc).querySelector('.btrd-error[role="alert"]').textContent, "Enter a job name.");
  assert.equal(dialog(doc).querySelector('[data-step="1"]').hidden, false, "the first step stays");
  close();
});

test("an empty or too long name is refused before the review, in plain words", async () => {
  const { doc, calls, close } = await open();
  const alert = () => dialog(doc).querySelector('.btrd-error[role="alert"]');
  set(doc, "name", "");
  await click(button(doc, "Review & create policy"));
  assert.equal(alert().textContent, "Enter a policy name.");
  set(doc, "name", "я".repeat(61));
  await click(button(doc, "Review & create policy"));
  assert.equal(alert().textContent, "The name is too long. Shorten it.");
  assert.equal(calls.filter((call) => call.action === "definition_save").length, 0);
  close();
});

test("folders of snapshots are not offered as a subvolume to snapshot", async () => {
  const { doc, close } = await open();
  assert.deepEqual(
    [...input(doc, "source_uuid").options].map((option) => option.textContent),
    ["/mnt/pool/media", "/mnt/pool/data/games"],
  );
  close();
});

test("the name and the subvolume share a row, and the missed-run alert comes after them", async () => {
  const { doc, close } = await open();
  const fields = [...dialog(doc).querySelectorAll(".btrd-protection-fields > *")].map(
    (node) => node.querySelector("input,select")?.name || node.tagName.toLowerCase(),
  );
  assert.deepEqual(fields.slice(0, 5), ["enabled", "name", "source_uuid", "missed_alert", "p"]);
  close();
});

test("the actions of a policy look alike, and Enable stands out while the policy is off", async () => {
  const view = setup(inventory, (action) => (action === "definitions" ? [policy("p1", "media")] : undefined));
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  await click(view.doc.querySelector('tr[data-definition-id="p1"]'));
  const buttons = [...view.doc.querySelectorAll(".btrd-protection-inspector .btrd-buttons button")].map((node) => [node.textContent, node.className]);
  assert.deepEqual(buttons, [
    ["Inspect", "btrd-secondary"], ["Edit", "btrd-secondary"], ["Preview retention", "btrd-secondary"],
    ["Check with btrbk", "btrd-secondary"], ["Run now", "btrd-secondary"], ["Enable", "btrd-primary"], ["Remove policy", "btrd-danger"],
  ]);
  const facts = Object.fromEntries([...view.doc.querySelectorAll(".btrd-protection-inspector dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
  assert.equal(facts["Old snapshot deletion"], "Off — snapshots remain until you delete them.", "the same word as in the list");
  view.close();
});

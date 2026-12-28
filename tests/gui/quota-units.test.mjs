import test from "node:test";
import assert from "node:assert/strict";
import { openQuota, quotaState } from "./space-quota.fixture.mjs";
import { click } from "./support.mjs";

const dialogOf = (page) => page.doc.querySelector('[role="dialog"]');
const press = (dialog, label) => click([...dialog.querySelectorAll("button")].find((node) => node.textContent === label));
function pick(page, id) {
  const select = dialogOf(page).querySelector('[name="qgroup"]');
  select.value = id;
  select.dispatchEvent(new page.dom.window.Event("change"));
}
async function review(page, value, unit) {
  const dialog = dialogOf(page);
  dialog.querySelector('[name="limit"]').value = value;
  if (unit) dialog.querySelector('[name="limit_unit"]').value = unit;
  await press(dialog, "Review");
  return dialog.querySelector(".btrd-confirmation-values")?.textContent ?? "";
}

test("a quota limit is a number with a unit and the review shows the exact bytes", async (t) => {
  const page = await openQuota(quotaState());
  t.after(() => page.close());
  const dialog = dialogOf(page);
  const limit = dialog.querySelector('[name="limit"]');
  assert.match(limit.closest("label").textContent, /Referenced limit \(0 for no limit\)/);
  assert.equal(limit.getAttribute("inputmode"), "decimal");
  assert.deepEqual([...dialog.querySelectorAll('[name="limit_unit"] option')].map((o) => [o.value, o.textContent]), [["M", "MiB"], ["G", "GiB"], ["T", "TiB"]]);
  const text = await review(page, "8388609", "T");
  // 8388609 TiB is past the exact integers of a float.
  assert.match(text, /9223373136366403584 bytes/);
  await press(dialog, "Confirm");
  assert.equal(page.calls.find((call) => call.action === "execute").payload.payload.limit, "9223373136366403584");
});

test("a fraction is cut to whole bytes and 0 removes the limit", async (t) => {
  const page = await openQuota(quotaState());
  t.after(() => page.close());
  pick(page, "0/256");
  const dialog = dialogOf(page);
  assert.match(await review(page, "1.1", "G"), /1181116006 bytes/);
  await press(dialog, "Back");
  assert.match(await review(page, "0", "M"), /No limit/);
  assert.deepEqual(page.calls.filter((call) => call.action === "review").map((call) => call.payload.limit), ["1181116006", "none"]);
});

test("the present limit is filled in, untouched it changes nothing, blank removes nothing", async (t) => {
  const page = await openQuota(quotaState());
  t.after(() => page.close());
  pick(page, "0/256");
  const dialog = dialogOf(page);
  const limit = dialog.querySelector('[name="limit"]'), unit = dialog.querySelector('[name="limit_unit"]');
  assert.deepEqual([limit.value, unit.value], ["6", "G"]);
  await press(dialog, "Review");
  assert.match(dialog.textContent, /The limit is unchanged/);
  assert.equal(await review(page, "6144", "M"), "", "the same number of bytes is no change");
  assert.equal(await review(page, "", "G"), "");
  assert.match(dialog.textContent, /Enter a limit, or 0 for no limit/);
  assert.equal(page.calls.filter((call) => call.action === "review").length, 0);
});

test("a qgroup without a limit starts at 0", async (t) => {
  const state = quotaState();
  state.groups[0].max_referenced = null;
  const page = await openQuota(state);
  t.after(() => page.close());
  pick(page, "0/256");
  assert.equal(dialogOf(page).querySelector('[name="limit"]').value, "0");
});

for (const [name, state] of [["inconsistent", { consistent: false }], ["inconsistent simple quota", { consistent: false, mode: "squota" }]])
  test("an " + name + " accounting selects no forbidden action and keeps Review off", async (t) => {
    const page = await openQuota(quotaState(state));
    t.after(() => page.close());
    const dialog = dialogOf(page);
    const select = dialog.querySelector('[name="quota_action"]');
    const chosen = select.options[select.selectedIndex];
    const review = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Review");
    assert.equal(Boolean(chosen?.disabled), false);
    assert.equal(review.disabled, !chosen);
    if (!chosen) {
      select.value = "disable";
      select.dispatchEvent(new page.dom.window.Event("change"));
      assert.equal(review.disabled, false);
    }
  });

test("a value that is no number or too large is refused before the review", async (t) => {
  const page = await openQuota(quotaState());
  t.after(() => page.close());
  const dialog = dialogOf(page);
  for (const value of ["12abc", "-1", "1,5", "1e3", "16777216"]) {
    assert.equal(await review(page, value, "T"), "", value);
    assert.match(dialog.textContent, /Enter a number such as 10 or 1\.5/, value);
  }
  assert.equal(page.calls.filter((call) => call.action === "review").length, 0);
});

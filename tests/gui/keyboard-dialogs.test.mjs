// Every dialog of the gallery, in a real browser: focus goes in, Tab stays in, Esc closes, focus comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { openShot, shots } from "./gallery.mjs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// The last control pressed outside every dialog is where the focus has to return.
const record = () => {
  document.addEventListener("click", (event) => {
    const control = event.target.closest("button,summary,a[href],tr[tabindex],[tabindex]");
    if (control && !control.closest('[role="dialog"]')) window.__opener = control;
  }, true);
};
const state = () => {
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((node) => node.getClientRects().length);
  const top = dialogs.at(-1), active = document.activeElement;
  const describe = (node) => !node ? "none" : node.tagName.toLowerCase() + (node.getAttribute("aria-label") ? "[" + node.getAttribute("aria-label") + "]" : "") + " «" + (node.textContent || "").trim().slice(0, 40) + "»";
  // A choice in a menu closes the menu: the focus belongs on the button that opened it.
  const opener = window.__opener, menu = opener?.closest("details")?.querySelector("summary");
  return { count: dialogs.length, inside: Boolean(top && top.contains(active)), active: describe(active), back: Boolean(opener?.isConnected && (active === opener || opener.contains(active) || active === menu)), opener: describe(window.__opener), body: active === document.body };
};

test("keyboard in every dialog", async (t) => {
  if (!existsSync(chrome)) return t.skip("Google Chrome unavailable");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: chrome });
  const problems = [];
  let dialogs = 0;
  try {
    for (const name of Object.keys(shots)) {
      if (process.env.BTRD_KEYBOARD_ONLY && !process.env.BTRD_KEYBOARD_ONLY.split(",").includes(name)) continue;
      const { context, page } = await openShot(browser, name, { before: record });
      const first = await page.evaluate(state);
      if (first.count) {
        dialogs++;
        if (!first.inside) problems.push(name + ": focus is not in the dialog after opening: " + first.active);
        for (const key of ["Tab", "Shift+Tab"]) {
          const seen = new Set();
          for (let step = 0; step < 60; step++) {
            await page.keyboard.press(key);
            const now = await page.evaluate(state);
            if (!now.inside) {
              problems.push(name + ": " + key + " leaves the dialog for " + now.active);
              break;
            }
            seen.add(now.active);
          }
          if (!seen.size) problems.push(name + ": " + key + " reaches nothing");
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(60);
        const after = await page.evaluate(state);
        if (after.count >= first.count) problems.push(name + ": Esc does not close the dialog");
        else if (!after.count && !after.back) problems.push(name + ": focus does not return to " + after.opener + ", it is on " + after.active);
        else if (after.count && !after.inside) problems.push(name + ": after Esc the focus left the outer dialog: " + after.active);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.ok(process.env.BTRD_KEYBOARD_ONLY || dialogs > 30, "dialogs checked: " + dialogs);
  assert.deepEqual(problems, []);
});

import test from "node:test";
import assert from "node:assert/strict";
import { setup, nav, click, flush } from "./support.mjs";

const key = (id, used_by) => ({
  id,
  name: id + "-key",
  host: "backup.lan",
  port: 22,
  fingerprint: "SHA256:" + id,
  used_by,
});
function keys(removeError) {
  let rows = [key("used", ["Offsite", "Nightly"]), key("spare", [])];
  return (action, payload) => {
    if (action === "credentials") return rows;
    if (action === "credential_remove_review")
      return { token: "remove-token", summary: rows[1] };
    if (action === "credential_remove") {
      if (removeError) return Promise.reject(new Error(removeError));
      rows = rows.filter((row) => row.id !== payload.id);
      return { removed: payload.id };
    }
  };
}
const remove = (doc, name) =>
  doc.querySelector('button[aria-label="Remove SSH key ' + name + '"]');
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");

test("SSH key cards list their replications and only spare keys can be removed", async () => {
  const { doc, app, close } = setup(undefined, keys());
  await app.refresh();
  await nav(doc, "Settings");
  const text = [...doc.querySelectorAll(".btrd-ssh-key")]
    .map((node) => node.textContent)
    .join(" | ");
  assert.match(text, /Used by\s*Offsite, Nightly/);
  assert.match(text, /Used by\s*Not used by any replication/);
  assert.equal(remove(doc, "used-key").disabled, true);
  assert.equal(
    remove(doc, "used-key").title,
    "Choose another key in Offsite, Nightly first",
  );
  assert.equal(remove(doc, "spare-key").disabled, false);
  close();
});

test("an SSH key is removed only after its review is confirmed", async () => {
  const { doc, app, calls, close } = setup(undefined, keys());
  await app.refresh();
  await nav(doc, "Settings");
  await click(remove(doc, "spare-key"));
  assert.match(dialog(doc).textContent, /SHA256:spare/);
  assert.equal(
    calls.filter((call) => call.action === "credential_remove").length,
    0,
  );
  await click(dialog(doc).querySelector("[data-confirm]"));
  const sent = calls.find((call) => call.action === "credential_remove");
  assert.deepEqual(
    { ...sent.payload },
    { id: "spare", token: "remove-token" },
  );
  assert.equal(dialog(doc), null);
  assert.equal(remove(doc, "spare-key"), null);
  close();
});

test("a rejected key removal keeps the dialog and can be retried", async () => {
  const { doc, app, close } = setup(undefined, keys("Choose another key first"));
  await app.refresh();
  await nav(doc, "Settings");
  await click(remove(doc, "spare-key"));
  await click(dialog(doc).querySelector("[data-confirm]"));
  assert.ok(dialog(doc));
  assert.equal(dialog(doc).querySelector("[data-confirm]").disabled, false);
  assert.match(
    doc.querySelector("[role=status]").textContent,
    /Choose another key first/,
  );
  close();
});

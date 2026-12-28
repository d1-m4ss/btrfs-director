// "Copy" in the job details, ported from ZFS Director, with the masking of the project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "../php-runtime.mjs";
import { click, flush, inventory, nav, setup } from "./support.mjs";

// Every secret carries the word PLANT.
const samples = [
  "mysqldump -pPLANTdb --single-transaction",
  "sshpass -p PLANTssh ssh root@host",
  "curl -u admin:PLANTcurl https://x",
  "git clone https://user:PLANTurl@host/repo",
  "rsync user:PLANTat@host:/data",
  "Authorization: Bearer PLANTbearer0123456789",
  "API_TOKEN=PLANTenv MY_PASSWORD='PLANTquoted word'",
  "tool --password PLANTlong",
  "Set-Cookie: session=PLANTcookie",
  "nothing to hide: mkdir -p /mnt/pool && cp -p a b",
];
const job = {
  id: "j-copy", type: "snapshot", state: "failed", created: 1766000000, updated: 1766000100, scope: { objects: [] },
  payload: { samples, password: "PLANTkey", token: "PLANTtoken", ssh: { private_key: "PLANTpk" }, note: "-----BEGIN OPENSSH PRIVATE KEY-----\nPLANTblock" },
  stages: [{ name: "hook-pre", time: 1766000050, evidence: { log: "password=PLANTlog", authorization: "PLANTauth" } }],
  error: "HOOK_FAILED", error_message: "secret: PLANTmessage",
};

async function jobs(t, prepare) {
  const view = setup(inventory, (action) =>
    action === "jobs" ? { active: [], jobs: [job], running: 0, total: 1, offset: 0, limit: 100, policy: { days: 30 } } : undefined,
  );
  t.after(() => view.close());
  prepare(view.doc.defaultView, view.doc);
  await view.app.refresh();
  await nav(view.doc, "Jobs");
  await flush(40);
  const card = view.doc.querySelector('[data-job-id="j-copy"]');
  const copy = card.querySelector('[aria-label="Copy job j-copy"]');
  assert.equal(copy?.textContent, "Copy");
  await click(copy);
  await flush(20);
  return card;
}

test("Copy puts the job without its secrets on the clipboard", async (t) => {
  let text = null;
  const card = await jobs(t, (win) => {
    Object.defineProperty(win, "isSecureContext", { value: true });
    Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async (value) => (text = value) } });
  });
  assert.doesNotMatch(text, /PLANT/);
  const copied = JSON.parse(text);
  assert.deepEqual([copied.id, copied.error, copied.stages[0].name], ["j-copy", "HOOK_FAILED", "hook-pre"]);
  assert.deepEqual([copied.payload.password, copied.payload.token, copied.payload.ssh.private_key, copied.payload.note], Array(4).fill("[redacted]"));
  assert.equal(card.querySelector("[data-copy-status]").textContent, "Copied. Only common secrets are masked: look through hosts, paths and script output before sharing.");
  // The same text as the masking on the server gives.
  const server = [];
  for (const sample of samples) server.push(await call("btrdRedact", [await call("btrdHookMask", [sample])]));
  assert.deepEqual(copied.payload.samples, server);
  assert.equal(server.at(-1), samples.at(-1));
});

test("without a clipboard the masked text is offered for manual copy", async (t) => {
  const card = await jobs(t, (win, doc) => {
    doc.execCommand = () => false;
  });
  assert.equal(card.querySelector("[data-copy-status]").textContent, "Copy unavailable. Select and copy the text below manually. Only common secrets are masked: look through hosts, paths and script output before sharing.");
  const fallback = card.querySelector("[data-copy-fallback]");
  assert.equal(fallback.getAttribute("aria-label"), "Redacted event data to copy manually");
  assert.doesNotMatch(fallback.value, /PLANT/);
  assert.match(fallback.value, /"HOOK_FAILED"/);
});

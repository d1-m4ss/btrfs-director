// The policy form follows ZFS Director: periods with their times and retention,
// old snapshot deletion, a plain summary and one review that creates the policy.
import test from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  click,
  flush,
  deferred,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const inventory = inventoryWith([subvolume("apps", "s")]);
const dialog = (doc) => doc.querySelector(".btrd-action-dialog");
const input = (doc, name) => dialog(doc).querySelector('[name="' + name + '"]');
const period = (doc, key) =>
  dialog(doc).querySelector('[data-period="' + key + '"]');
const hint = (doc, key) =>
  period(doc, key).querySelector("[data-time-hint]").textContent;
const button = (doc, text) =>
  [...doc.querySelectorAll("button")].find((node) => node.textContent === text);
function set(doc, name, value) {
  const node = input(doc, name);
  if (node.type === "checkbox") node.checked = value;
  else node.value = value;
  node.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  node.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
}
async function open(handler = () => undefined, label = "New policy") {
  const view = setup(inventory, handler);
  await view.app.refresh();
  await nav(view.doc, "Snapshot Policies");
  await click(button(view.doc, label));
  return view;
}
const saving = (action, payload) => {
  if (action === "definition_save") return { id: "new", revision: 1 };
  if (action === "definition_review") return { token: "enable-token" };
  if (action === "definition_control") return { id: "new", revision: 2 };
};
const sent = (calls, action) => calls.filter((call) => call.action === action);
const reviewRows = (doc) =>
  Object.fromEntries(
    [...dialog(doc).querySelectorAll(".btrd-review-box dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling.textContent,
    ]),
  );

test("a new policy opens with the ZFS layout and sensible values", async () => {
  const { doc, close } = await open();
  assert.match(
    dialog(doc).textContent,
    /Step 1 of 2 · Choose settings\. Next, review and create the policy\./,
  );
  assert.equal(input(doc, "enabled").checked, true);
  assert.equal(input(doc, "name").value, "apps", "named after the subvolume");
  assert.match(dialog(doc).textContent, /When to create snapshots/);
  assert.match(dialog(doc).textContent, /Old snapshot deletion/);
  for (const key of ["hourly", "daily"])
    assert.equal(period(doc, key).closest("details"), null, key);
  for (const key of ["weekly", "monthly", "yearly", "frequent"])
    assert.equal(
      period(doc, key).closest("details").querySelector("summary").textContent,
      "More periods",
      key,
    );
  assert.equal(input(doc, "period_daily").checked, true);
  assert.equal(input(doc, "period_hourly").checked, false);
  assert.equal(input(doc, "daily").value, "7");
  assert.equal(input(doc, "daily_time").type, "time");
  assert.equal(input(doc, "daily_time").value, "03:00");
  assert.equal(hint(doc, "daily"), "Daily at 03:00.");
  assert.equal(
    input(doc, "timezone").closest("details").querySelector("summary")
      .textContent,
    "Advanced",
  );
  assert.ok(button(doc, "Review & create policy"));
  assert.equal(input(doc, "frequency"), null);
  close();
});

test("only the most frequent period sets the time; longer ones keep from it", async () => {
  const { doc, calls, close } = await open(saving);
  set(doc, "period_hourly", true);
  set(doc, "hourly_minute", "15");
  set(doc, "period_weekly", true);
  assert.equal(input(doc, "hourly").value, "24");
  assert.equal(input(doc, "weekly").value, "4");
  assert.equal(hint(doc, "hourly"), "Hourly at :15.");
  assert.equal(hint(doc, "daily"), "Kept from the snapshots above.");
  assert.equal(input(doc, "daily_time").closest(".btrd-field").hidden, true);
  assert.equal(input(doc, "weekly_day").closest(".btrd-field").hidden, true);
  assert.match(
    dialog(doc).querySelector("[data-policy-summary]").textContent,
    /Snapshot creation: Hourly at :15\. Retention: 24 hours \(hourly\), 7 days \(daily\), 4 weeks \(weekly\)\./,
  );
  await click(button(doc, "Review & create policy"));
  await click(dialog(doc).querySelector("[data-confirm]"));
  const payload = sent(calls, "definition_save")[0].payload;
  assert.deepEqual(
    Object.fromEntries(
      [
        "kind",
        "frequency",
        "minute",
        "hourly",
        "daily",
        "weekly",
        "monthly",
        "yearly",
        "frequent_minutes",
        "minimum_hours",
        "cleanup",
        "timezone",
        "source_uuid",
      ].map((key) => [key, payload[key]]),
    ),
    {
      kind: "policy",
      frequency: "hourly",
      minute: "15",
      hourly: "24",
      daily: "7",
      weekly: "4",
      monthly: "0",
      yearly: "0",
      frequent_minutes: "0",
      minimum_hours: "0",
      cleanup: false,
      timezone: "UTC",
      source_uuid: "s",
    },
  );
  assert.equal("enabled" in payload, false);
  close();
});

test("a one-minute period reads in the singular wherever the wizard says it", async () => {
  const { doc, close } = await open(saving);
  set(doc, "period_frequent", true);
  set(doc, "frequent_interval", "1");
  const text = dialog(doc).textContent;
  assert.match(text, /every minute/i);
  assert.doesNotMatch(text, /every 1 minutes/i);
  close();
});

test("a weekly schedule takes its day from a list and its time from a clock", async () => {
  const { doc, calls, close } = await open(saving);
  set(doc, "period_daily", false);
  set(doc, "period_weekly", true);
  assert.equal(input(doc, "weekly_day").tagName, "SELECT");
  set(doc, "weekly_day", "5");
  set(doc, "weekly_time", "04:30");
  assert.equal(hint(doc, "weekly"), "Weekly on Friday at 04:30.");
  await click(button(doc, "Review & create policy"));
  await click(dialog(doc).querySelector("[data-confirm]"));
  const payload = sent(calls, "definition_save")[0].payload;
  assert.deepEqual(
    [payload.frequency, payload.weekday, payload.hour, payload.minute],
    ["weekly", "5", "4", "30"],
  );
  assert.equal(payload.daily, "0");
  close();
});

test("one review names activation and deletion, then creates an active policy", async () => {
  const { doc, calls, close } = await open(saving);
  set(doc, "cleanup", true);
  await click(button(doc, "Review & create policy"));
  assert.equal(sent(calls, "definition_save").length, 0);
  const rows = reviewRows(doc);
  assert.equal(rows["Snapshot creation"], "Daily at 03:00");
  assert.equal(
    rows["Policy active"],
    "Yes — scheduled snapshots start after you confirm.",
  );
  assert.match(
    rows["Old snapshot deletion"],
    /^On — delete snapshots outside 7 days \(daily\)\./,
  );
  assert.match(dialog(doc).textContent, /Step 2 of 2/);
  await click(button(doc, "Create policy"));
  await flush(30);
  assert.deepEqual({ ...sent(calls, "definition_review")[0].payload }, {
    id: "new",
    revision: 1,
    action: "enable",
  });
  assert.deepEqual({ ...sent(calls, "definition_control")[0].payload }, {
    id: "new",
    revision: 1,
    action: "enable",
    token: "enable-token",
  });
  assert.equal(dialog(doc), null);
  close();
});

test("a policy that is not active is only saved", async () => {
  const { doc, calls, close } = await open(saving);
  set(doc, "enabled", false);
  set(doc, "cleanup", true);
  await click(button(doc, "Review & create policy"));
  const rows = reviewRows(doc);
  assert.match(rows["Policy active"], /^No — saved disabled\./);
  assert.match(rows["Old snapshot deletion"], /^Paused/);
  await click(button(doc, "Create policy"));
  await flush(30);
  assert.equal(sent(calls, "definition_save").length, 1);
  assert.equal(sent(calls, "definition_review").length, 0);
  assert.equal(sent(calls, "definition_control").length, 0);
  close();
});

test("a refused activation says the policy was saved but is not enabled", async () => {
  const { doc, close } = await open((action, payload) => {
    if (action === "definition_control")
      return Promise.reject(new Error("EXTERNAL_OWNER"));
    return saving(action, payload);
  });
  await click(button(doc, "Review & create policy"));
  await click(button(doc, "Create policy"));
  await flush(30);
  assert.match(
    doc.body.textContent,
    /Policy saved but not enabled: Another tool manages this item\./,
  );
  assert.equal(dialog(doc), null);
  close();
});

// The redraw after a save reads the whole inventory and can take tens of seconds
// on a loaded server; the refusal must be on screen before that read answers.
async function refused(code) {
  let held = false;
  const read = deferred();
  const view = await open((action, payload) => {
    if (action === "definition_control") {
      held = true;
      return Promise.reject(new Error(code));
    }
    if (action === "inventory" && held) return read.promise;
    return saving(action, payload);
  });
  await click(button(view.doc, "Review & create policy"));
  await click(button(view.doc, "Create policy"));
  await flush(30);
  const answer = async () => {
    read.resolve(inventory);
    await flush(30);
  };
  const alert = () => view.doc.querySelector(".btrd-kept-error");
  return { ...view, answer, alert };
}

test("a refused activation is shown before the redraw and stays after it", async () => {
  const { doc, alert, answer, close } = await refused("FILESYSTEM_SCOPE_FORBIDDEN");
  const text = /^Policy saved but not enabled: This filesystem cannot be used here\./;
  assert.equal(dialog(doc), null);
  assert.ok(alert(), "shown while the inventory read is still waiting");
  assert.equal(alert().getAttribute("role"), "alert");
  assert.match(alert().textContent, text);
  assert.equal(alert().querySelector("details code").textContent, "FILESYSTEM_SCOPE_FORBIDDEN");
  await answer();
  assert.match(alert().textContent, text);
  assert.equal(doc.querySelectorAll(".btrd-kept-error").length, 1);
  await click(button(doc, "Dismiss"));
  assert.equal(alert(), null);
  close();
});

test("a kept refusal is dropped when the section changes", async () => {
  const { doc, alert, answer, close } = await refused("EXTERNAL_OWNER");
  await answer();
  assert.ok(alert());
  await nav(doc, "Jobs");
  assert.equal(alert(), null);
  await nav(doc, "Snapshot Policies");
  assert.equal(alert(), null);
  close();
});

test("a policy needs at least one period", async () => {
  const { doc, calls, close } = await open(saving);
  set(doc, "period_daily", false);
  await click(button(doc, "Review & create policy"));
  assert.match(
    dialog(doc).querySelector('[role="alert"]').textContent,
    /Choose at least one period\./,
  );
  assert.equal(dialog(doc).querySelector("[data-confirm]"), null);
  assert.equal(sent(calls, "definition_save").length, 0);
  close();
});

test("editing shows the saved periods and keeps a finer one as a window", async () => {
  const existing = {
    id: "p1",
    revision: 4,
    kind: "policy",
    name: "Apps",
    source: subvolume("apps", "s").ref,
    enabled: true,
    cleanup: true,
    timing: { frequency: "daily", hour: 2, minute: 5, timezone: "UTC" },
    retention: { hourly: 24, daily: 7, weekly: 4 },
  };
  const { doc, calls, close } = await open((action, payload) => {
    if (action === "definitions") return [existing];
    return saving(action, payload);
  }, "Edit");
  assert.equal(input(doc, "name").value, "Apps");
  assert.equal(input(doc, "daily_time").value, "02:05");
  assert.equal(input(doc, "period_weekly").checked, true);
  assert.equal(input(doc, "period_hourly").checked, false);
  assert.equal(input(doc, "enabled").checked, true);
  assert.equal(input(doc, "hourly").value, "24");
  assert.match(
    period(doc, "hourly").textContent,
    /Retention window only: snapshots are created daily\./,
  );
  await click(button(doc, "Review changes"));
  await click(button(doc, "Save changes"));
  await flush(30);
  const payload = sent(calls, "definition_save")[0].payload;
  assert.deepEqual(
    [payload.id, payload.revision, payload.hourly, payload.weekly],
    ["p1", 4, "24", "4"],
  );
  assert.equal(sent(calls, "definition_control").length, 1);
  close();
});

test("templates fill the periods", async () => {
  const { doc, close } = await open();
  set(doc, "template", "balanced");
  assert.equal(input(doc, "period_hourly").checked, true);
  assert.equal(input(doc, "period_monthly").checked, true);
  assert.equal(input(doc, "monthly").value, "12");
  assert.equal(hint(doc, "hourly"), "Hourly at :00.");
  close();
});

test("the replication schedule step uses the same periods and creates an active job by one review", async () => {
  const view = setup(inventory, saving);
  await view.app.refresh();
  const { doc, calls } = view;
  await nav(doc, "Replication");
  await click(button(doc, "New replication"));
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  assert.ok(period(doc, "daily"));
  assert.equal(input(doc, "name").value, "apps", "named after the subvolume");
  assert.equal(input(doc, "enabled").checked, true);
  await click(button(doc, "Review definition"));
  assert.equal(reviewRows(doc)["Snapshot creation"], "Daily at 03:00");
  assert.equal(
    reviewRows(doc)["Job active"],
    "Yes — scheduled runs start after you confirm.",
  );
  assert.equal(
    reviewRows(doc)["First copy"],
    "The first run sends a full copy to each new receiver. Later runs send only changes.",
  );
  await click(button(doc, "Create job"));
  await flush(30);
  assert.equal(sent(calls, "definition_save")[0].payload.frequency, "daily");
  assert.equal(sent(calls, "definition_review")[0].payload.action, "enable");
  assert.equal(sent(calls, "definition_control").length, 1);
  view.close();
});

test("an inactive replication job is saved disabled without a grant", async () => {
  const view = setup(inventory, saving);
  await view.app.refresh();
  const { doc, calls } = view;
  await nav(doc, "Replication");
  await click(button(doc, "New replication"));
  await click(button(doc, "Next"));
  await click(button(doc, "Next"));
  input(doc, "enabled").click();
  await click(button(doc, "Review definition"));
  assert.equal(
    reviewRows(doc)["Job active"],
    "No — saved disabled. Enable it later with a separate review.",
  );
  await click(button(doc, "Create job"));
  await flush(30);
  assert.equal(sent(calls, "definition_save").length, 1);
  assert.equal(sent(calls, "definition_review").length, 0);
  view.close();
});

test("a disabled definition without a next run shows words, not a code", async () => {
  const { doc, app, close } = setup(undefined, (action) =>
    action === "definitions"
      ? [
          {
            id: "p",
            name: "Paused",
            kind: "policy",
            enabled: false,
            next_run: null,
            schedule_reason: "DISABLED",
          },
        ]
      : undefined,
  );
  await app.refresh();
  await nav(doc, "Snapshot Policies");
  const row = doc.querySelector("tr[data-definition-id]").textContent;
  assert.match(row, /Schedule is off/);
  assert.doesNotMatch(row, /DISABLED/);
  close();
});

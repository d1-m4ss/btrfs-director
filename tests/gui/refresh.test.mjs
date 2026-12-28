// Opening a page never reads a disk: design notes §D.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  setup,
  nav,
  tab,
  click,
  flush,
  deferred,
  inventoryWith,
  subvolume,
} from "./support.mjs";

const NOW = 1766232000;
const NOTHING = "Disks have not been checked since the server started.";
const THIS = "This disk has not been checked since the server started.";

function disk(mountpoint, fsid, media, age) {
  const checked = age !== null;
  const mount_identity = { mount_id: fsid };
  return {
    mountpoint,
    fsid: checked ? fsid : null,
    media,
    checked,
    checked_at: checked ? NOW - age : null,
    diagnostics: null,
    ro: false,
    ...(checked
      ? {
          root_ref: { kind: "filesystem", fsid, subvol_id: "5", mount_identity },
          subvolumes: [subvolume("data", "b")].map((item) => ({
            ...item,
            ref: { ...item.ref, fsid, uuid: fsid + "-b", mount_identity },
          })),
        }
      : { subvolumes: [] }),
  };
}
function stored(disks, refresh = { hdd: 0, ssd: 0 }) {
  const times = disks.map((fs) => fs.checked_at).filter(Boolean);
  return {
    ...inventoryWith([]),
    filesystems: disks,
    timestamp: NOW,
    checked_at: times.length ? Math.max(...times) : null,
    refresh,
  };
}
// The page's clock and timers, moved by hand.
function clock(view) {
  const win = view.dom.window;
  let now = NOW * 1000,
    sequence = 0;
  const timers = new Map();
  win.Date.now = () => now;
  win.setTimeout = (fn, ms = 0) => {
    timers.set(++sequence, { at: now + ms, fn });
    return sequence;
  };
  win.clearTimeout = (id) => timers.delete(id);
  return {
    timers,
    async advance(seconds) {
      await flush(2);
      const end = now + seconds * 1000;
      for (let steps = 0; steps < 500; steps++) {
        const due = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].fn();
        await flush(2);
      }
      now = end;
      await flush(2);
    },
  };
}
function page(data, handler = null, options = {}) {
  const view = setup(data, handler, options);
  view.time = clock(view);
  return view;
}
const sent = (view, action) =>
  view.calls
    .filter((call) => call.action === action)
    .map((call) => JSON.parse(JSON.stringify(call.payload)));
const live = (view) =>
  view.calls.filter(
    (call) =>
      ["refresh", "directories", "files", "retention_plan"].includes(
        call.action,
      ) ||
      (call.action === "quota_state" && call.payload.live),
  );
// Maintenance has no sidebar entry: the workspace opens it from the top row.
async function maintenance(view) {
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc, "Filesystem & scrub"));
}
const button = (node, label) =>
  [...node.querySelectorAll("button")].find(
    (item) => item.textContent.trim() === label,
  );
async function visibility(view, state) {
  Object.defineProperty(view.doc, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  view.doc.dispatchEvent(new view.dom.window.Event("visibilitychange"));
  await view.time.advance(0);
}
const mixed = (refresh) =>
  stored(
    [
      disk("/mnt/cache", "a", "ssd", 3600),
      disk("/mnt/disk1", "h", "hdd", 3600),
      disk("/mnt/disk2", "u", "unknown", 3600),
      disk("/mnt/nvme", "n", "ssd", 3600),
    ],
    refresh,
  );

test("opening and moving around read only the stored result", async () => {
  const view = page(stored([disk("/mnt/pool", "a", "ssd", 3600)]));
  await view.app.refresh();
  await view.time.advance(7200);
  for (const section of [
    "Subvolumes",
    "Snapshot Policies",
    "Replication",
    "Jobs",
    "Settings",
    "Devices & Health",
    "Subvolumes",
  ])
    await nav(view.doc, section);
  await maintenance(view);
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  for (const key of ["properties", "snapshots", "files", "actions", "overview"])
    await tab(view.doc, key);
  assert.deepEqual(sent(view, "inventory"), [{}]);
  assert.deepEqual(live(view), []);
  view.close();
});

test("the timers check their own media group, with its age limit", async () => {
  const view = page(mixed({ hdd: 0, ssd: 30 }));
  await view.app.refresh();
  await view.time.advance(0);
  assert.deepEqual(sent(view, "refresh"), [
    { mountpoints: ["/mnt/cache", "/mnt/nvme"], max_age: 30 },
  ]);
  view.close();
  const hdd = page(mixed({ hdd: 900, ssd: 0 }));
  await hdd.app.refresh();
  await hdd.time.advance(0);
  assert.deepEqual(sent(hdd, "refresh"), [
    { mountpoints: ["/mnt/disk1", "/mnt/disk2"], max_age: 900 },
  ]);
  hdd.close();
});

test("a disk is checked again only when its result is older than the interval", async () => {
  const data = stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 });
  const view = page(data);
  await view.app.refresh();
  await view.time.advance(19);
  assert.equal(sent(view, "refresh").length, 0);
  await view.time.advance(2);
  assert.equal(sent(view, "refresh").length, 1);
  // The server answered with the same age: the next try waits a whole interval.
  await view.time.advance(28);
  assert.equal(sent(view, "refresh").length, 1);
  await view.time.advance(2);
  assert.equal(sent(view, "refresh").length, 2);
  view.close();
});

test("a browser clock that differs from the server's keeps the interval", async () => {
  for (const offset of [-600, -2, 2, 600]) {
    const data = stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 });
    // The server is ahead of or behind the page by the offset.
    data.timestamp += offset;
    data.filesystems[0].checked_at += offset;
    const view = page(data);
    await view.app.refresh();
    await view.time.advance(19);
    assert.equal(sent(view, "refresh").length, 0, String(offset));
    await view.time.advance(1);
    assert.equal(sent(view, "refresh").length, 1, String(offset));
    view.close();
  }
});

test("two media groups are checked one after the other, SSD first", async () => {
  let running = 0,
    most = 0;
  const data = mixed({ hdd: 30, ssd: 30 });
  const view = page(data, (action) => {
    if (action !== "refresh") return undefined;
    most = Math.max(most, ++running);
    return flush(1).then(() => {
      running--;
      return data;
    });
  });
  await view.app.refresh();
  await view.time.advance(0);
  await flush(10);
  assert.deepEqual(
    sent(view, "refresh").map((call) => call.mountpoints[0]),
    ["/mnt/cache", "/mnt/disk1"],
  );
  assert.equal(most, 1);
  view.close();
});

test("a hidden page checks nothing and catches up when it is shown", async () => {
  const view = page(mixed({ hdd: 0, ssd: 30 }));
  await visibility(view, "hidden");
  await view.app.refresh();
  await view.time.advance(600);
  assert.equal(sent(view, "refresh").length, 0);
  await visibility(view, "visible");
  assert.equal(sent(view, "inventory").length, 2);
  assert.equal(sent(view, "refresh").length, 1);
  await visibility(view, "hidden");
  await view.time.advance(600);
  assert.equal(sent(view, "refresh").length, 1);
  assert.equal(view.time.timers.size, 0);
  view.close();
});

test("a running check is not started twice and shows the busy state", async () => {
  const gate = deferred();
  const data = stored([disk("/mnt/pool", "a", "ssd", 3600)], {
    hdd: 0,
    ssd: 30,
  });
  const view = page(data, (action) =>
    action === "refresh" ? gate.promise : undefined,
  );
  await view.app.refresh();
  await view.time.advance(300);
  assert.equal(sent(view, "refresh").length, 1);
  const control = () => view.doc.querySelector(".btrd-refresh-button");
  assert.equal(control().getAttribute("aria-busy"), "true");
  assert.ok(control().querySelector(".btrd-refresh-icon"), "it turns");
  await nav(view.doc, "Subvolumes");
  assert.equal(control().getAttribute("aria-busy"), "true");
  gate.resolve(stored([disk("/mnt/pool", "a", "ssd", 0)], data.refresh));
  await view.time.advance(0);
  assert.equal(control().getAttribute("aria-busy"), null);
  view.close();
});

test("a failed check keeps the old result, says so and waits an interval", async () => {
  let fail = true;
  const data = stored([disk("/mnt/pool", "a", "ssd", 3600)], {
    hdd: 0,
    ssd: 30,
  });
  const view = page(data, (action) => {
    if (action !== "refresh") return undefined;
    return fail
      ? Promise.reject(new Error("The check did not finish."))
      : stored([disk("/mnt/pool", "a", "ssd", 0)], data.refresh);
  });
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await view.time.advance(0);
  assert.equal(sent(view, "refresh").length, 1);
  const status = () => view.doc.querySelector(".btrd-global-status");
  assert.equal(status().textContent, "The check did not finish.");
  assert.equal(status().hidden, false);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  await view.time.advance(29);
  await nav(view.doc, "Overview");
  assert.equal(status().textContent, "The check did not finish.");
  assert.equal(sent(view, "refresh").length, 1);
  fail = false;
  await view.time.advance(2);
  assert.equal(sent(view, "refresh").length, 2);
  assert.equal(status().hidden, true);
  view.close();
});

test("after a failed check the next good one restores the status line", async () => {
  let fail = true;
  const data = {
    ...stored([disk("/mnt/pool", "a", "ssd", 60)]),
    complete: false,
  };
  const view = page(data, (action) =>
    action === "refresh" && fail
      ? Promise.reject(new Error("The check did not finish."))
      : undefined,
  );
  await view.app.refresh();
  const status = () => view.doc.querySelector(".btrd-global-status");
  await click(view.doc.querySelector(".btrd-refresh-button"));
  assert.equal(status().textContent, "The check did not finish.");
  fail = false;
  await click(view.doc.querySelector(".btrd-refresh-button"));
  assert.equal(status().textContent, "View only — the filesystems could not be read completely");
  view.close();
});

test("stop clears every timer and listener", async () => {
  const view = page(mixed({ hdd: 30, ssd: 30 }));
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  view.app.stop();
  assert.equal(view.time.timers.size, 0);
  const before = view.calls.length;
  await visibility(view, "visible");
  await view.time.advance(600);
  assert.equal(view.calls.length, before);
  view.dom.window.close();
});

test("the top row says when the selected disk was checked", async () => {
  const view = page(
    stored([
      disk("/mnt/pool", "a", "ssd", 3600),
      disk("/mnt/disk1", "h", "hdd", 30),
    ]),
  );
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  const line = () => view.doc.querySelector(".btrd-refresh-status").textContent;
  assert.match(line(), /^Last checked 1 h ago · \d\d:\d\d$/);
  await click(view.doc.querySelector('[data-fs-chip="h"]'));
  assert.match(line(), /^Last checked just now · /);
  await view.time.advance(300);
  assert.match(line(), /^Last checked 5 min ago · /);
  view.close();
});

test("the refresh button checks every filesystem", async () => {
  const view = page(mixed());
  await view.app.refresh();
  await click(view.doc.querySelector(".btrd-refresh-button"));
  assert.deepEqual(sent(view, "refresh"), [{}]);
  view.close();
});

test("with nothing checked every data view offers Check now", async () => {
  const none = stored([
    disk("/mnt/cache", "a", "ssd", null),
    disk("/mnt/disk1", "h", "hdd", null),
  ]);
  const view = page({ ...none, complete: false, mutable: false }, (action) => {
    if (action === "overview") return { filesystems: [] };
    if (action === "refresh")
      return stored([
        disk("/mnt/cache", "a", "ssd", 0),
        disk("/mnt/disk1", "h", "hdd", 0),
      ]);
  });
  await view.app.refresh();
  for (const section of [
    "Overview",
    "Subvolumes",
    "Snapshot Policies",
    "Replication",
    "Maintenance",
  ]) {
    if (section === "Maintenance") await maintenance(view);
    else await nav(view.doc, section);
    const notice = view.doc.querySelector(".btrd-unchecked");
    assert.ok(notice, section);
    assert.equal(notice.querySelector("span").textContent, NOTHING, section);
    assert.ok(button(notice, "Check now"), section);
    assert.equal(view.doc.querySelectorAll(".btrd-unchecked").length, 1);
    assert.equal(
      view.doc.querySelector(".btrd-global-status").hidden,
      true,
      section,
    );
    assert.doesNotMatch(view.root.textContent, /are healthy/, section);
  }
  await nav(view.doc, "Settings");
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  await nav(view.doc, "Subvolumes");
  await click(button(view.doc.querySelector(".btrd-unchecked"), "Check now"));
  assert.deepEqual(sent(view, "refresh"), [{}]);
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  view.close();
});

test("an unchecked disk is named, blocked and checked on its own", async () => {
  const data = stored([
    disk("/mnt/cache", "a", "ssd", 60),
    disk("/mnt/disk1", "h", "hdd", null),
  ]);
  const view = page(data, (action) => {
    if (action === "refresh")
      return stored([
        disk("/mnt/cache", "a", "ssd", 60),
        disk("/mnt/disk1", "h", "hdd", 0),
      ]);
  });
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  const before = view.calls.length;
  await click(view.doc.querySelector('[data-fs-chip="mount:/mnt/disk1"]'));
  const notice = view.doc.querySelector(".btrd-unchecked");
  assert.equal(notice.querySelector("span").textContent, THIS);
  assert.equal(view.doc.querySelector(".btrd-refresh-status"), null);
  const create = button(view.doc, "Create subvolume");
  assert.equal(create.disabled, true);
  assert.equal(create.title, THIS);
  for (const key of ["properties", "snapshots", "files", "actions"]) {
    const control = view.doc.querySelector('[data-tab="' + key + '"]');
    assert.equal(control.disabled, true, key);
    assert.equal(control.title, THIS, key);
  }
  assert.doesNotMatch(view.root.textContent, /No matching subvolumes/);
  assert.equal(view.calls.length, before, "nothing is asked about it");
  await click(button(notice, "Check now"));
  assert.deepEqual(sent(view, "refresh"), [{ mountpoints: ["/mnt/disk1"] }]);
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  assert.equal(
    view.doc.querySelector(".btrd-detail-heading h2").textContent,
    "/mnt/disk1",
  );
  view.close();
});

test("Maintenance blocks scrub for an unchecked disk", async () => {
  const view = page(
    stored([
      disk("/mnt/cache", "a", "ssd", 60),
      disk("/mnt/disk1", "h", "hdd", null),
    ]),
  );
  await view.app.refresh();
  await maintenance(view);
  const card = [...view.doc.querySelectorAll(".btrd-card")].find(
    (node) => node.querySelector("h3")?.textContent === "/mnt/disk1",
  );
  for (const action of ["status", "start", "resume", "cancel"]) {
    const control = button(card, "Scrub " + action);
    assert.equal(control.disabled, true, action);
    assert.equal(control.title, THIS, action);
  }
  assert.match(card.textContent, new RegExp(THIS));
  assert.doesNotMatch(card.textContent, /mount:|null/);
  view.close();
});

test("an unchecked disk is not offered as a replication receiver", async () => {
  const view = page(
    stored([
      disk("/mnt/cache", "a", "ssd", 60),
      disk("/mnt/disk1", "h", "hdd", null),
    ]),
  );
  await view.app.refresh();
  await nav(view.doc, "Replication");
  await click(
    [...view.doc.querySelectorAll("button")].find((node) =>
      node.textContent.trim() === "New replication",
    ),
  );
  const option = [
    ...view.doc.querySelector("[name=target_fsids]").options,
  ].find((node) => node.textContent.startsWith("/mnt/disk1"));
  assert.equal(option.disabled, true);
  assert.equal(option.title, THIS);
  view.close();
});

test("General settings save the two refresh intervals", async () => {
  const view = page(stored([disk("/mnt/disk1", "h", "hdd", 3600)]), (action) =>
    action === "preferences"
      ? { job_retention_days: 30, refresh_hdd: 0, refresh_ssd: 30 }
      : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Settings");
  const general = view.doc.querySelector(".btrd-general-settings");
  const hdd = general.querySelector("[name=refresh_hdd]");
  const ssd = general.querySelector("[name=refresh_ssd]");
  assert.equal(
    hdd.closest("label").querySelector("span").textContent,
    "Refresh interval: HDD",
  );
  assert.equal(
    ssd.closest("label").querySelector("span").textContent,
    "Refresh interval: SSD / NVMe",
  );
  assert.deepEqual(
    [...hdd.options].map((o) => [o.value, o.textContent]),
    [
      ["0", "No refresh"],
      ["30", "30 seconds"],
      ["60", "1 minute"],
      ["120", "2 minutes"],
      ["300", "5 minutes"],
      ["900", "15 minutes"],
      ["1800", "30 minutes"],
    ],
  );
  assert.equal(hdd.value, "0");
  assert.equal(ssd.value, "30");
  assert.match(
    general.textContent,
    /Spinning disks are read once after a start and when you press Refresh\./,
  );
  assert.match(general.textContent, /Works while the page is open\./);
  const warning = () =>
    [...general.querySelectorAll("[data-severity=warning]")].find(
      (node) =>
        node.textContent === "Regular checks can keep hard drives spinning.",
    );
  // The hint is true only while the HDD timer is off.
  const hint = [...general.querySelectorAll("p")].find((node) =>
    node.textContent.startsWith("Spinning disks"),
  );
  assert.equal(warning().hidden, true);
  assert.equal(hint.hidden, false);
  hdd.value = "300";
  hdd.dispatchEvent(new view.dom.window.Event("change"));
  assert.equal(warning().hidden, false);
  assert.equal(hint.hidden, true);
  await view.time.advance(0);
  assert.equal(sent(view, "refresh").length, 0, "not before it is saved");
  await click(button(general, "Save refresh settings"));
  assert.deepEqual(sent(view, "preferences_save"), [
    { refresh_hdd: 300, refresh_ssd: 30 },
  ]);
  await view.time.advance(0);
  assert.deepEqual(sent(view, "refresh"), [
    { mountpoints: ["/mnt/disk1"], max_age: 300 },
  ]);
  hdd.value = "0";
  await click(button(general, "Save refresh settings"));
  await view.time.advance(900);
  assert.equal(sent(view, "refresh").length, 1);
  view.close();
});

test("a background check leaves the settings being edited alone", async () => {
  const data = stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 });
  const view = page(data, (action) =>
    action === "refresh"
      ? stored([disk("/mnt/pool", "a", "ssd", 0)], data.refresh)
      : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Settings");
  const input = view.doc.querySelector("[name=job_retention_days]");
  input.value = "12";
  await view.time.advance(25);
  assert.equal(sent(view, "refresh").length, 1);
  assert.equal(view.doc.querySelector("[name=job_retention_days]"), input);
  assert.equal(input.value, "12");
  view.close();
});

test("a background check keeps what is open on the page", async () => {
  const data = stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 });
  let extra = false;
  const view = page(data, (action) => {
    if (action !== "refresh") return undefined;
    const next = stored([disk("/mnt/pool", "a", "ssd", 0)], data.refresh);
    if (extra)
      next.filesystems[0].subvolumes.push({
        ...next.filesystems[0].subvolumes[0],
        name: "media",
        ref: { ...next.filesystems[0].subvolumes[0].ref, uuid: "a-m" },
      });
    return next;
  });
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  const open = () => view.doc.querySelector("details.btrd-all-properties");
  open().open = true;
  const kept = open();
  await view.time.advance(21);
  assert.equal(open(), kept, "an unchanged result redraws nothing");
  extra = true;
  await view.time.advance(31);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-m"]'));
  assert.equal(open().open, true);
  assert.equal(
    view.doc.querySelector(".btrd-detail-heading h2").textContent,
    "data",
  );
  view.close();
});

test("folder names are read only when the user asks for them", async () => {
  const view = page(
    stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 }),
    (action) =>
      action === "directories"
        ? { directories: ["appdata"], complete: true }
        : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  await tab(view.doc, "actions");
  await click(button(view.doc, "Show folders in tree"));
  const tree = () => view.doc.querySelector(".btrd-browser").textContent;
  assert.equal(sent(view, "directories").length, 1);
  assert.match(tree(), /appdata/);
  await view.time.advance(120);
  await nav(view.doc, "Overview");
  await nav(view.doc, "Subvolumes");
  assert.equal(sent(view, "directories").length, 1, "timers do not read them");
  assert.match(tree(), /appdata/);
  // The user's own refresh reads the disks, the expanded folders among them.
  await click(view.doc.querySelector(".btrd-refresh-button"));
  assert.equal(sent(view, "directories").length, 2);
  view.close();
});

test("the end of a job reads the stored result and starts no check", async () => {
  let running = 1;
  const view = page(
    stored([disk("/mnt/pool", "a", "ssd", 3600)]),
    (action) =>
      action === "jobs" ? { jobs: [], active: [], total: 0, running } : undefined,
    { jobsPoll: 1000 },
  );
  await view.app.refresh();
  await view.time.advance(3);
  assert.equal(sent(view, "inventory").length, 1);
  running = 0;
  await view.time.advance(2);
  assert.equal(sent(view, "inventory").length, 2);
  // The finished job may have failed without changing a disk: the alerts are read again.
  assert.equal(sent(view, "overview").length, 2);
  await view.time.advance(60);
  assert.equal(sent(view, "inventory").length, 2);
  assert.equal(sent(view, "refresh").length, 0);
  view.close();
});

test("a job that was queued but could not be started is reported", async () => {
  const view = page(stored([disk("/mnt/pool", "a", "ssd", 60)]), (action) =>
    action === "execute"
      ? {
          job: { id: "j1" },
          warning: "The job is queued but the worker could not be started.",
        }
      : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await click(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  await tab(view.doc, "actions");
  await click(view.doc.querySelector('[data-action="snapshot"]'));
  await click(view.doc.querySelector("[data-review-submit]"));
  await click(view.doc.querySelector("[data-confirm]"));
  await view.time.advance(0);
  assert.match(
    view.doc.querySelector(".btrd-kept-error").textContent,
    /queued but the worker could not be started/,
  );
  view.close();
});

test("the quota dialog asks the disk, the pages do not", async () => {
  const view = page(stored([disk("/mnt/pool", "a", "ssd", 60)]));
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  assert.deepEqual(
    sent(view, "quota_state").map((payload) => payload.live),
    [undefined],
  );
  await click(button(view.doc, "Quota settings"));
  assert.equal(sent(view, "quota_state").at(-1).live, true);
  view.close();
});

test("a second background check during a slow redraw does not leave the old page", async () => {
  const data = stored([disk("/mnt/pool", "a", "ssd", 10)], { hdd: 0, ssd: 30 });
  let slow = null;
  const view = page(data, (action) => {
    if (action === "overview" && slow) return slow.promise;
    if (action !== "refresh") return undefined;
    const next = stored([disk("/mnt/pool", "a", "ssd", 0)], data.refresh);
    if (slow)
      next.filesystems[0].subvolumes.push({
        ...next.filesystems[0].subvolumes[0],
        name: "media",
        ref: { ...next.filesystems[0].subvolumes[0].ref, uuid: "a-m" },
      });
    return next;
  });
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  await view.time.advance(21);
  slow = deferred();
  await view.time.advance(31);
  const before = sent(view, "refresh").length;
  await view.time.advance(31);
  assert.ok(sent(view, "refresh").length > before, "a second read came while the first was drawing");
  slow.resolve({ schema: 1, timestamp: NOW, complete: true, filesystems: [], alerts: [], issues: [], protection: [] });
  await view.time.advance(1);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-m"]'));
  view.close();
});

test("a manual check says that it runs, that a disk may sleep, and how it ended", async () => {
  const disks = [disk("/mnt/pool", "a", "ssd", 3600), disk("/mnt/disk2", "b", "hdd", 7200)];
  const data = stored(disks, { hdd: 0, ssd: 0 });
  let answer = deferred();
  const view = page(data, (action) => (action === "refresh" ? answer.promise : undefined));
  const state = () => view.doc.querySelector(".btrd-check-status");
  const control = () => view.doc.querySelector(".btrd-refresh-button");
  const hint = () => view.doc.querySelector(".btrd-check-hint");
  const header = () => view.doc.querySelector(".btrd-header");
  await view.app.refresh();
  assert.equal(state().dataset.state, "idle");
  assert.match(state().textContent, /^Last checked /);
  await click(control());
  assert.equal(control().textContent, "Checking…");
  assert.equal(state().textContent, "Checking 2 filesystems · 0:00");
  assert.ok(header().hasAttribute("data-checking"));
  await view.time.advance(3);
  assert.equal(state().textContent, "Checking 2 filesystems · 0:03");
  assert.equal(hint().hidden, true);
  await view.time.advance(11);
  assert.equal(state().textContent, "Checking 2 filesystems · 0:14");
  assert.match(hint().textContent, /up to a minute to spin up/);
  await nav(view.doc, "Settings");
  assert.equal(state().textContent, "Checking 2 filesystems · 0:14");
  assert.equal(control().textContent, "Checking…");
  assert.equal(state().children[0].getAttribute("aria-live"), "polite");
  assert.equal(state().children[1].getAttribute("aria-hidden"), "true");
  answer.resolve(stored([disk("/mnt/pool", "a", "ssd", 0), disk("/mnt/disk2", "b", "hdd", 0)], data.refresh));
  await view.time.advance(0);
  assert.equal(state().textContent, "✓ Checked just now");
  assert.equal(control().textContent, "Refresh");
  assert.equal(hint().hidden, true);
  assert.ok(!header().hasAttribute("data-checking"));
  await view.time.advance(6);
  assert.equal(state().dataset.state, "idle");
  answer = deferred();
  await click(control());
  answer.reject(new Error("The check did not finish."));
  await view.time.advance(0);
  assert.match(state().textContent, /^✕ Check failed · showing results from /);
  await view.time.advance(60);
  assert.equal(state().dataset.state, "error");
  answer = deferred();
  await click(control());
  answer.resolve(stored([disk("/mnt/pool", "a", "ssd", 0), { ...disk("/mnt/disk2", "b", "hdd", 0), complete: false }], data.refresh));
  await view.time.advance(0);
  assert.equal(state().textContent, "✕ 1 of 2 filesystems could not be checked");
  view.close();
});

test("a check by the timer only turns the icon", async () => {
  const gate = deferred();
  const view = page(stored([disk("/mnt/pool", "a", "ssd", 3600)], { hdd: 0, ssd: 30 }), (action) =>
    action === "refresh" ? gate.promise : undefined,
  );
  await view.app.refresh();
  await view.time.advance(8);
  const control = view.doc.querySelector(".btrd-refresh-button");
  assert.equal(control.getAttribute("aria-busy"), "true");
  assert.equal(control.textContent, "Refresh");
  assert.equal(view.doc.querySelector(".btrd-check-status").dataset.state, "idle");
  assert.equal(view.doc.querySelector(".btrd-check-hint").hidden, true);
  view.close();
});

test("the check state goes on after a hidden tab and a collapse, and the timer does not clear the error of another disk", async () => {
  const both = (complete) => stored([disk("/mnt/pool", "a", "ssd", 0), { ...disk("/mnt/disk2", "b", "hdd", 0), complete }], { hdd: 0, ssd: 30 });
  let answer = deferred();
  const view = page(both(true), (action) => (action === "refresh" ? answer.promise : undefined));
  const state = () => view.doc.querySelector(".btrd-check-status");
  const show = (value) => {
    Object.defineProperty(view.doc, "visibilityState", { configurable: true, get: () => value });
    view.doc.dispatchEvent(new view.dom.window.Event("visibilitychange"));
  };
  await view.app.refresh();
  await click(view.doc.querySelector(".btrd-refresh-button"));
  show("hidden");
  await view.time.advance(20);
  show("visible");
  assert.equal(state().textContent, "Checking 2 filesystems · 0:20");
  assert.match(view.doc.querySelector(".btrd-check-hint").textContent, /spin up/);
  await view.time.advance(2);
  assert.equal(state().textContent, "Checking 2 filesystems · 0:22");
  answer.resolve(both(false));
  await view.time.advance(0);
  assert.equal(state().textContent, "✕ 1 of 2 filesystems could not be checked");
  answer = deferred();
  const before = sent(view, "refresh").length;
  await view.time.advance(40);
  assert.equal(sent(view, "refresh").length, before + 1);
  assert.deepEqual(sent(view, "refresh").at(-1).mountpoints, ["/mnt/pool"]);
  answer.resolve(both(false));
  await view.time.advance(0);
  assert.equal(state().dataset.state, "error");
  view.close();
});

test("after a start the page waits for the server's own check, reads no disk and fills in by itself", async () => {
  let state = {
    ...stored([disk("/mnt/disk1", "a", "hdd", null), disk("/mnt/disk2", "b", "hdd", null)]),
    first_check: true,
  };
  const view = page(state, (action) => (action === "inventory" ? state : undefined));
  await view.app.refresh();
  const text = () => view.doc.querySelector("#btrfs-director, body").textContent;
  const notice = () => view.doc.querySelector(".btrd-unchecked");
  for (const section of ["Overview", "Devices & Health", "Subvolumes"]) {
    await nav(view.doc, section);
    assert.match(notice().textContent, /^Checking the disks after the start\./);
    assert.equal(notice().querySelector("button"), null);
    assert.doesNotMatch(text(), /not been checked|not checked/i, section);
    assert.equal(view.doc.querySelectorAll('[title*="not been checked"]').length, 0, section);
  }
  state = { ...stored([disk("/mnt/disk1", "a", "hdd", 0), disk("/mnt/disk2", "b", "hdd", null)]), first_check: true };
  await view.time.advance(3);
  assert.equal(notice(), null);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-b"]'), "the first disk is shown at once");
  state = {
    ...stored([disk("/mnt/disk1", "a", "hdd", 0), disk("/mnt/disk2", "b", "hdd", null)]),
    issues: [{ mountpoint: "/mnt/disk2", code: "NATIVE_IO", message: "The disk could not be read" }],
    complete: false,
  };
  await view.time.advance(3);
  await nav(view.doc, "Devices & Health");
  assert.match(text(), new RegExp(THIS), "a disk that could not be checked is said");
  const asked = sent(view, "inventory").length;
  await view.time.advance(60);
  assert.equal(sent(view, "inventory").length, asked, "nothing is asked after the first check");
  assert.deepEqual(sent(view, "refresh"), []);
  view.close();
});

test("a failed read, a hidden or a collapsed page does not end or multiply the waiting", async () => {
  let fail = false;
  let state = { ...stored([disk("/mnt/disk1", "a", "hdd", null)]), first_check: true };
  const view = page(state, (action) =>
    action === "inventory" ? (fail ? Promise.reject(new Error("offline")) : state) : undefined,
  );
  await view.app.refresh();
  fail = true;
  await view.time.advance(7);
  fail = false;
  const asked = sent(view, "inventory").length;
  await visibility(view, "hidden");
  await view.time.advance(60);
  assert.equal(sent(view, "inventory").length, asked);
  state = stored([disk("/mnt/disk1", "a", "hdd", 0)]);
  await visibility(view, "visible");
  await view.time.advance(3);
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  view.close();
});

test("a page opened just before the check starts notices it, and stops looking after a minute", async () => {
  const none = stored([disk("/mnt/disk1", "a", "hdd", null)]);
  let state = none;
  const view = page(none, (action) => (action === "inventory" ? state : undefined));
  await view.app.refresh();
  state = { ...none, first_check: true };
  await view.time.advance(3);
  assert.match(view.doc.querySelector(".btrd-unchecked").textContent, /^Checking the disks/);
  state = none;
  await view.time.advance(70);
  assert.equal(view.doc.querySelector(".btrd-unchecked").textContent.startsWith(NOTHING), true);
  const asked = sent(view, "inventory").length;
  await view.time.advance(300);
  assert.equal(sent(view, "inventory").length, asked);
  assert.deepEqual(sent(view, "refresh"), []);
  view.close();
});

test("an overview slower than the waiting still puts each checked disk on the page", async () => {
  let state = {
    ...stored([disk("/mnt/disk1", "a", "hdd", null), disk("/mnt/disk2", "b", "hdd", null)]),
    first_check: true,
  };
  let slow = null;
  const view = page(state, (action) =>
    action === "inventory" ? state : action === "overview" && slow ? slow.promise : undefined,
  );
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  slow = deferred();
  state = { ...stored([disk("/mnt/disk1", "a", "hdd", 0), disk("/mnt/disk2", "b", "hdd", null)]), first_check: true };
  await view.time.advance(3);
  const asked = sent(view, "inventory").length;
  await view.time.advance(12);
  assert.equal(sent(view, "inventory").length, asked, "not asked again while the answer is awaited");
  slow.resolve({});
  await flush(10);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  view.close();
});

test("with timers on, the page still leaves the first check to the server and shows each disk as it comes", async () => {
  const at = (first, second, first_check) => ({
    ...stored([disk("/mnt/cache", "a", "ssd", first), disk("/mnt/disk2", "b", "hdd", second)], { hdd: 1800, ssd: 1800 }),
    first_check,
  });
  let state = at(null, null, true);
  const view = page(state, (action) => (action === "inventory" ? state : undefined));
  await view.app.refresh();
  await nav(view.doc, "Subvolumes");
  state = at(0, null, true);
  await view.time.advance(3);
  assert.ok(view.doc.querySelector('[data-ref-uuid="a-b"]'));
  assert.deepEqual(sent(view, "refresh"), []);
  state = at(0, 0, false);
  await view.time.advance(3);
  assert.deepEqual(sent(view, "refresh"), []);
  view.close();
});

test("an open page reads the disks again when Director starts together with the array", async () => {
  let state = stored([]);
  let services = { state: "maintenance", code: null, reason: "The array is not started.", schedules: 0 };
  const view = page(state, (action) =>
    action === "inventory"
      ? state
      : action === "jobs"
        ? { running: 0, active: [], jobs: [], total: 0, services }
        : undefined,
  );
  await view.app.refresh();
  await view.time.advance(300);
  state = { ...stored([disk("/mnt/disk1", "a", "hdd", null)]), first_check: true };
  services = { state: "running", code: null, reason: null, schedules: 0 };
  await view.time.advance(60);
  assert.match(view.doc.querySelector(".btrd-unchecked").textContent, /^Checking the disks/);
  state = stored([disk("/mnt/disk1", "a", "hdd", 0)]);
  await view.time.advance(3);
  assert.equal(view.doc.querySelector(".btrd-unchecked"), null);
  assert.deepEqual(sent(view, "refresh"), []);
  view.close();
});

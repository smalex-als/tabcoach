import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("space reminders schedule the nearest deadline, skip archives and deliver once across restarts", async () => {
  const source = readFileSync(new URL("../extension/reminders.js", import.meta.url), "utf8");
  let now = 100;
  const waiting = (name, when) => ({
    name, status: { state: "waiting", reason: "Review", reminder: { id: name, when } },
  });
  const records = {
    "dashboard.project.A": waiting("A", 200),
    "dashboard.project.B": waiting("B", 500),
    "dashboard.project.C": { ...waiting("C", 50), archive: {} },
  };
  const notifications = [];
  let alarm;
  const event = { addListener() {} };
  const chrome = {
    runtime: { onStartup: event, onInstalled: event, getURL: path => path },
    alarms: {
      onAlarm: event,
      create: (_, options) => { alarm = options.when; },
      clear: () => { alarm = undefined; },
    },
    notifications: { create: (_, options) => notifications.push(options.title) },
    storage: {
      onChanged: event,
      local: { get: () => records, set: changes => Object.assign(records, changes) },
    },
  };
  const sync = () => vm.runInNewContext(source + "\nsyncReminders()", { chrome, Date: { now: () => now } });
  await sync();
  assert.equal(alarm, 200);
  now = 250;
  await sync();
  assert.equal(alarm, 500);
  records["dashboard.project.B"].status = { state: "done" };
  await sync();
  assert.equal(alarm, undefined);
  now = 600;
  await sync();
  assert.deepEqual(notifications, ["Follow-up due · A"]);
});

// Keep one alarm for the next follow-up. Reconcile from local storage after
// Chrome restarts, including deadlines that passed while Chrome was closed.
const followUpAlarm = "space.followUp";
const deliveredKey = "space.deliveredReminders";
let reminderQueue = Promise.resolve();

async function syncReminders() {
  const records = await chrome.storage.local.get(null);
  const delivered = new Set(records[deliveredKey] || []);
  const keep = new Set();
  const due = [];
  const now = Date.now();
  let next = Infinity;
  for (const [key, project] of Object.entries(records)) {
    if (!key.startsWith("dashboard.project.") || project?.status?.state !== "waiting") continue;
    const reminder = project.status.reminder;
    if (!reminder?.id || !Number.isFinite(reminder.when)) continue;
    if (delivered.has(reminder.id)) {
      keep.add(reminder.id);
    } else if (!project.archive) {
      if (reminder.when <= now) due.push(project);
      else next = Math.min(next, reminder.when);
    }
  }
  if (Number.isFinite(next)) await chrome.alarms.create(followUpAlarm, { when: next });
  else await chrome.alarms.clear(followUpAlarm);
  for (const { name, status } of due) {
    try {
      await chrome.notifications.create("follow-up:" + status.reminder.id, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icon-128.png"),
        title: "Follow-up due · " + name,
        message: status.reason || "Check this space in Tabcoach.",
      });
      keep.add(status.reminder.id);
    } catch (error) {
      console.warn("Tabcoach could not show the follow-up reminder", error);
    }
  }
  if (keep.size !== delivered.size || due.length)
    await chrome.storage.local.set({ [deliveredKey]: [...keep] });
}

function scheduleReminders() {
  reminderQueue = reminderQueue
    .then(syncReminders)
    .catch((error) => console.warn("Space reminders", error));
}

chrome.runtime.onStartup.addListener(scheduleReminders);
chrome.runtime.onInstalled.addListener(scheduleReminders);
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === followUpAlarm) scheduleReminders();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((key) => key.startsWith("dashboard.project."))) {
    scheduleReminders();
  }
});

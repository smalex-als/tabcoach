import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../extension/autosave.js", import.meta.url), "utf8");
const project = { name: "Work", color: "blue" };
const key = "space.autosave.Work";
const tab = { id: 1, index: 0, groupId: 3, url: "https://example.org/" };
function setup() {
  const records = { "dashboard.project.Work": { ...project } };
  const windows = [{ id: 5, tabs: [tab] }];
  const groups = [{ id: 3, windowId: 5, title: "Work" }];
  const created = [];
  const updates = [];
  const chrome = {
    storage: {
      local: {
        get: async () => records,
        set: async (changes) => Object.assign(records, changes),
        remove: async (k) => delete records[k],
      },
      session: { remove: async () => {}, set: async (change) => Object.assign(records, change) },
    },
    windows: {
      getAll: async () => windows,
      get: async (id) => windows.find((w) => w.id === id),
      update: async (id, change) => updates.push([id, change]),
    },
    tabGroups: { query: async () => groups, update: async (id, change) => groups.push({ id, ...change }) },
    tabs: {
      create: async (props) => {
        created.push(props);
        return { id: created.length + 10 };
      },
      group: async () => 42,
      update: async (id, change) => updates.push([id, change]),
    },
  };
  const worker = vm.createContext({
    chrome,
    console: { warn() {} },
    workspaceWindows: async () => [{ home: 1, parked: 2, ...project }],
    workspaceMarker: (id) => "parked#" + id,
    dashboardUrl: "dashboard",
    workspaceState: async () => undefined,
    workspaceKey: (id) => "window." + id,
  });
  vm.runInContext(source, worker);
  return { worker, records, windows, groups, created, updates };
}

test("autosave keeps order, skips private and internal pages, and limits distinct versions", () => {
  const { worker } = setup();
  const pages = [
    { ...tab, id: 2, index: 1, url: "chrome://newtab/" },
    tab,
    { ...tab, incognito: true },
    { ...tab, url: "chrome://settings/" },
  ];
  let saved = worker.nextBackup(undefined, pages, 5, 1);
  assert.deepEqual(Array.from(saved.ids), [1, 2]);
  pages[0].active = true;
  saved = worker.nextBackup(saved, pages, 5, 2);
  assert.equal(saved.history.length, 1);
  assert.equal(saved.history[0].when, 1);
  assert.equal(saved.history[0].selected, 1);
  for (let n = 3; n <= 15; n++) saved = worker.nextBackup(saved, [{ ...tab, url: tab.url + n }], 5, n);
  assert.equal(saved.history.length, 10);
  assert.equal(saved.history.at(-1).when, 6);
});

test("window loss restores the ordered group once and activates the selected page in the picker", async () => {
  const { worker, records, windows, groups, created, updates } = setup();
  windows[0].tabs.push({ ...tab, id: 2, index: 1, active: true, url: tab.url + "two" });
  await worker.captureSpaces();
  windows.pop();
  groups.pop();
  await worker.captureSpaces();
  assert.ok(!records[key].empty);
  await worker.resumeSpace(7, project, true);
  await worker.resumeSpace(7, project, true);
  assert.deepEqual(
    created.map((t) => t.url),
    [tab.url, tab.url + "two"],
  );
  assert.equal(updates[0][0], 12);
  assert.equal(groups[0].title, project.name);
});

test("closing the last tab leaves the space empty but preserves History", async () => {
  const { worker, records, windows, groups, created } = setup();
  await worker.captureSpaces();
  windows[0].tabs = [];
  groups.pop();
  vm.runInContext("removedTabs.add(1)", worker);
  await worker.captureSpaces();
  windows.pop();
  await worker.resumeSpace(7, project, true);
  assert.equal(records[key].empty, true);
  assert.equal(records[key].history[0].links[0].url, tab.url);
  assert.equal(created.length, 0);
});

test("archived or deleted spaces never reopen", async () => {
  const { worker, records, windows, groups, created } = setup();
  await worker.captureSpaces();
  windows.pop();
  groups.pop();
  records["dashboard.project.Work"].archive = { links: [] };
  await worker.resumeSpace(7, project);
  delete records["dashboard.project.Work"];
  await worker.resumeSpace(7, project);
  assert.equal(created.length, 0);
});

test("reconnection requires a unique Dashboard and marker and updates both IDs", async () => {
  const { worker, records, windows, updates } = setup();
  windows[0].tabs.push({ url: "dashboard", id: 4 });
  const marker = { url: "parked#1", windowId: 6, id: 8 };
  windows.push({ id: 6, tabs: [marker, marker] });
  await worker.reconnectRestoredWindows();
  assert.equal(updates.length, 0);
  windows[1].tabs.pop();
  await worker.reconnectRestoredWindows();
  assert.equal(records["window.5"].parked, 6);
  assert.equal(records["window.5"].marker, 8);
  assert.equal(updates[0][1].url, "parked#5");
  assert.equal(updates[1][1].state, "minimized");
});

test("a storage failure is reported without preventing switching", async () => {
  const { worker, records } = setup();
  worker.chrome.storage.local.set = async () => {
    throw Error("quota");
  };
  let switched = false;
  worker.switchWorkspace = async () => {
    switched = true;
  };
  await worker.selectSavedSpace({ windowId: 5 }, project);
  assert.ok(switched);
  assert.match(records["space.saveError"], /quota/);
});

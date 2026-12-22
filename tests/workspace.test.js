import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../extension/workspace.js", import.meta.url), "utf8");

function loadWorker() {
  const listener = { addListener() {} };
  const chrome = {
    runtime: { getURL: (path) => "chrome-extension://test/" + path, onMessage: listener },
    windows: { onRemoved: listener },
  };
  const context = vm.createContext({ chrome, console });
  vm.runInContext(source, context);
  context.selectSavedSpace = context.switchWorkspace;
  return context;
}

test("restore puts pinned tabs first and keeps new tabs with their original group", () => {
  const worker = loadWorker();
  const tabs = [
    { id: 2, groupId: -1 },
    { id: 5, groupId: 20 },
    { id: 6, groupId: 20 },
    { id: 1, groupId: -1, pinned: true },
    { id: 3, groupId: 10 },
    { id: 4, groupId: -1 },
  ];
  const units = worker.workspaceUnits(tabs, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    Array.from(units, (u) => [u.tab.id, u.size]),
    [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
    ],
  );
});

test("switching moves live groups once and leaves the dashboard and selected group alone", async () => {
  const worker = loadWorker();
  const dashboard = {
    id: 1,
    index: 0,
    pinned: true,
    windowId: 7,
    url: "chrome-extension://test/dashboard.html",
    groupId: -1,
  };
  const tabs = [dashboard, ...[11, 22, 22, -1].map((groupId, i) => ({ id: i + 2, windowId: 7, groupId }))];
  const moves = [];
  const records = {};
  const { chrome } = worker;
  chrome.storage = {
    local: { get: async () => records, set: async (data) => Object.assign(records, data) },
  };
  chrome.tabs = {
    query: async ({ windowId }) =>
      windowId === 8 ? [{ id: 9, url: "chrome-extension://test/parked.html#7", active: true }] : tabs,
    get: async (id) => tabs.find((t) => t.id === id),
    move: async (id, to) => moves.push(["tab", id, to.windowId]),
  };
  chrome.tabGroups = {
    query: async () => [
      { id: 11, title: "A" },
      { id: 22, title: "B" },
    ],
    move: async (id, to) => moves.push(["group", id, to.windowId]),
  };
  chrome.windows.create = async (options) => {
    assert.equal(options.state, "minimized");
    return { id: 8, tabs: [{ id: 9 }] };
  };
  chrome.windows.update = async () => {};
  await worker.switchWorkspace(dashboard, { name: "A", color: "blue" });
  assert.deepEqual(moves, [
    ["group", 22, 8],
    ["tab", 5, 8],
  ]);
  assert.equal(records["workspace.window.7"].name, "A");
});

test("Dashboard leaves its group and moves ahead of existing pinned tabs", async () => {
  const worker = loadWorker();
  const calls = [];
  worker.chrome.tabs = {
    get: async () => ({ url: "chrome-extension://test/dashboard.html", groupId: 4, pinned: false }),
    ungroup: async (id) => calls.push(["ungroup", id]),
    update: async (id, change) => {
      calls.push(["pin", id, change.pinned]);
      return { index: 2 };
    },
    move: async (id, target) => calls.push(["move", id, target.index]),
  };
  await worker.pinDashboard(9);
  assert.deepEqual(calls, [
    ["ungroup", 9],
    ["pin", 9, true],
    ["move", 9, 0],
  ]);
});

test("recovery uses the exact home marker and ignores unmarked windows and arbitrary group names", async () => {
  const worker = loadWorker();
  const records = {};
  worker.chrome.storage = {
    local: { get: async () => records, set: async (data) => Object.assign(records, data) },
  };
  worker.chrome.tabs = {
    query: async () => [
      { windowId: 1, id: 10, url: "chrome-extension://test/dashboard.html" },
      { windowId: 2, id: 11, url: "chrome-extension://test/parked.html#1" },
      { windowId: 2, id: 12, url: "https://open.test" },
      { windowId: 3, id: 13, url: "chrome-extension://test/parked.html#12" },
      { windowId: 4, id: 14, title: "System", url: "https://other.test" },
    ],
  };
  const state = await worker.recoverWorkspace(1);
  assert.equal(state.parked, 2);
  assert.equal(state.marker, 11);
  assert.deepEqual([...state.order], [10, 11, 12]);
  assert.equal(await worker.recoverWorkspace(5), undefined);
});

test("toolbar opens Dashboard pinned first and reuses it even while loading", async () => {
  const worker = loadWorker();
  const tabs = [];
  const activations = [];
  worker.chrome.tabs = {
    query: async ({ windowId }) => tabs.filter((tab) => tab.windowId === windowId),
    create: async ({ url, ...options }) => {
      tabs.push({ ...options, pendingUrl: url, id: tabs.length + 1, groupId: -1 });
    },
    get: async (id) => tabs.find((tab) => tab.id === id),
    update: async (id, change) => activations.push([id, change.active]),
  };
  await worker.openDashboard(7);
  await worker.openDashboard(7);
  await worker.openDashboard(8);
  assert.deepEqual(
    tabs.map((tab) => tab.windowId),
    [7, 8],
  );
  assert.deepEqual(activations, [[1, true]]);
  for (const tab of tabs) {
    assert.equal(tab.pendingUrl, "chrome-extension://test/dashboard.html");
    assert.equal(tab.index, 0);
    assert.equal(tab.pinned, true);
    assert.equal(tab.active, true);
  }
});

test("move a live tab directly to a parked workspace without switching windows", async () => {
  const worker = loadWorker();
  const { chrome } = worker;
  const state = { name: "Alpha", parked: 8 };
  const moves = [];
  chrome.storage = { local: { get: async () => ({ "workspace.window.7": state }) } };
  chrome.windows.get = async () => ({ id: 8 });
  chrome.tabGroups = { query: async ({ windowId }) => (windowId === 8 ? [{ id: 22, title: "Beta" }] : []) };
  chrome.tabs = {
    get: async (id) => ({ id, windowId: 7, groupId: 11, pinned: id === 4 }),
    group: async ({ groupId, tabIds }) => moves.push([groupId, tabIds]),
  };
  const dashboard = { id: 1, windowId: 7 };
  await worker.moveToWorkspace(dashboard, 2, { name: "Beta" });
  await worker.moveToWorkspace(dashboard, 3, { name: "Alpha" });
  await assert.rejects(worker.moveToWorkspace(dashboard, 4, { name: "Beta" }), /cannot|no longer/);
  assert.deepEqual(moves, [[22, 2]]);
  assert.equal(state.name, "Alpha");
});

test("extension reload restores both extension pages without losing focus state or moving live tabs", async () => {
  const worker = loadWorker();
  const key = "workspace.window.7";
  const records = { [key]: { name: "Beta", color: "blue", marker: 2, parked: 8, order: [1, 3, 4] } };
  const created = [];
  worker.chrome.storage = {
    local: { get: async () => records, set: async (data) => Object.assign(records, data) },
  };
  worker.chrome.windows.getAll = async () => [
    { id: 7, tabs: [{ id: 3, url: "https://beta.test" }] },
    { id: 8, tabs: [{ id: 4, url: "https://alpha.test" }] },
    { id: 9, tabs: [] },
  ];
  worker.chrome.tabs = {
    create: async (options) => {
      created.push(options);
      return { id: 10 + created.length };
    },
  };
  await worker.restoreWorkspaceWindows();
  assert.deepEqual(
    created.map((t) => [t.windowId, t.url, t.active]),
    [
      [7, "chrome-extension://test/dashboard.html", false],
      [8, "chrome-extension://test/parked.html#7", true],
    ],
  );
  assert.equal(created[0].pinned, true);
  assert.equal(records[key].marker, 12);
  assert.equal(records[key].name, "Beta");
  assert.deepEqual(records[key].order, [1, 3, 4]);
});

test("the first native new tab creates the workspace group in its own window", async () => {
  const worker = loadWorker();
  const tab = { id: 12, windowId: 7, groupId: -1, active: true, url: "chrome://newtab/" };
  const calls = [];
  worker.chrome.storage = {
    local: { get: async () => ({ "workspace.window.7": { name: "Alpha", color: "green" } }) },
  };
  worker.chrome.tabs = {
    get: async () => tab,
    group: async (options) => {
      calls.push([options.createProperties.windowId, options.tabIds]);
      return 21;
    },
  };
  worker.chrome.tabGroups = {
    query: async () => [],
    update: async (id, group) => calls.push([id, group.title, group.color]),
  };
  await worker.includeWorkspaceTab(tab);
  assert.deepEqual(calls, [
    [7, 12],
    [21, "Alpha", "green"],
  ]);
});

test("picker activates the destination before parking the source, without flashing Dashboard", async () => {
  const worker = loadWorker();
  const actions = [];
  const dashboard = {
    id: 1,
    windowId: 7,
    groupId: -1,
    pinned: true,
    index: 0,
    url: "chrome-extension://test/dashboard.html",
  };
  const source = { id: 2, windowId: 7, groupId: 11, active: true };
  const target = [
    { id: 3, groupId: 12, lastAccessed: 40 },
    { id: 4, groupId: 12, lastAccessed: 70 },
  ];
  let destination = 8;
  worker.chrome.windows.get = async () => ({ type: "normal" });
  worker.chrome.windows.update = async (id, props) => {
    if (props.focused) actions.push(["focus", id]);
  };
  worker.chrome.storage = {
    local: {
      get: async () => ({
        "workspace.window.7": { parked: 8 },
        "dashboard.project.Alpha": { name: "Alpha" },
      }),
      set: async () => {},
    },
  };
  worker.chrome.tabs = {
    get: async (id) => (id === 1 ? dashboard : source),
    query: async ({ windowId, groupId }) =>
      groupId === 12
        ? target
        : windowId === 7
          ? [dashboard, source]
          : [...target, { id: 9, url: "chrome-extension://test/parked.html#7", active: true }],
    update: async (id) => actions.push(["activate", id]),
  };
  worker.chrome.tabGroups = {
    query: async ({ windowId }) => (windowId === destination ? [{ id: 12, title: "Alpha" }] : []),
    move: async (id, { windowId }) => {
      if (id === 12) destination = windowId;
      actions.push(["move", id, windowId]);
    },
  };
  await worker.chooseSpace(7, "Alpha");
  assert.deepEqual(actions, [
    ["move", 12, 7],
    ["activate", 4],
    ["move", 11, 8],
    ["focus", 7],
  ]);
  actions.length = 0;
  destination = null;
  await worker.chooseSpace(7, "Alpha");
  assert.deepEqual(actions, [
    ["activate", 1],
    ["move", 11, 8],
    ["focus", 7],
  ]);
  actions.length = 0;
  await worker.chooseSpace(7);
  assert.deepEqual(actions, [
    ["activate", 1],
    ["focus", 7],
  ]);
});

test("Ctrl+0 toggles Dashboard and the most recent page", async () => {
  const worker = loadWorker();
  const dash = { id: 1, index: 0, url: "chrome-extension://test/dashboard.html", active: true };
  const first = { id: 2, index: 1, url: "https://example.test/", lastAccessed: 5, pinned: true };
  const recent = { id: 3, index: 2, url: first.url, lastAccessed: 20 };
  const win = { type: "normal", tabs: [recent, dash, first] };
  const actions = [];
  worker.chrome.windows.get = async (id) => {
    assert.equal(id, 7);
    return win;
  };
  worker.isTabSwitcherUrl = () => false;
  worker.switchToTab = async (id) => actions.push(id);
  worker.openDashboard = async (id) => actions.push("dashboard" + id);
  const press = (n) => worker.switchByNumber(n, { windowId: 7 });
  await press(0);
  dash.active = false;
  await press(0);
  win.tabs = [dash];
  dash.active = true;
  await press(0);
  assert.deepEqual(actions, [3, "dashboard7"]);
});

test("number shortcuts ignore private and parked windows", async () => {
  const worker = loadWorker();
  const win = { type: "normal", incognito: true, tabs: [] };
  worker.chrome.windows.get = async () => win;
  worker.isTabSwitcherUrl = () => false;
  worker.openDashboard = () => assert.fail("unexpected Dashboard");
  await worker.switchByNumber(0, { windowId: 8 });
  win.incognito = false;
  win.tabs.push({ url: "chrome-extension://test/parked.html#7" });
  await worker.switchByNumber(0, { windowId: 8 });
});

test("cycling follows sidebar order, skips archives and wraps in either direction", () => {
  const { adjacentSpace } = loadWorker();
  const records = {
    "dashboard.workspaceOrder": ["Beta", "Archived", "Alpha"],
    "dashboard.project.Alpha": { name: "Alpha" },
    "dashboard.project.Beta": { name: "Beta" },
    "dashboard.project.Archived": { name: "Archived", archive: {} },
    "dashboard.project.Delta": { name: "Delta" },
    "dashboard.project.Charlie": { name: "Charlie" },
  };
  assert.equal(adjacentSpace(records, "Beta", 1), "Alpha");
  assert.equal(adjacentSpace(records, "Alpha", -1), "Beta");
  assert.equal(adjacentSpace(records, "Alpha", 1), "Charlie");
  assert.equal(adjacentSpace(records, "Beta", -1), "Delta");
  assert.equal(adjacentSpace(records, "Delta", 1), "Beta");
  assert.equal(adjacentSpace(records, undefined, 1), "Beta");
  assert.equal(adjacentSpace(records, undefined, -1), "Delta");
  assert.equal(adjacentSpace({}, undefined, 1), undefined);
  assert.equal(adjacentSpace({ "dashboard.project.Alpha": { name: "Alpha" } }, "Alpha", 1), undefined);
});

test("Ctrl+digits select live sidebar positions and ignore missing spaces", async () => {
  const worker = loadWorker();
  const records = {
    "dashboard.workspaceOrder": ["Beta", "Archived", "Alpha"],
    "dashboard.project.Alpha": { name: "Alpha" },
    "dashboard.project.Beta": { name: "Beta" },
    "dashboard.project.Archived": { name: "Archived", archive: {} },
  };
  const chosen = [];
  worker.chrome.storage = { local: { get: async () => records } };
  worker.shortcutWindow = async (tab) => ({ home: tab.windowId });
  worker.chooseSpace = async (home, name) => chosen.push([home, name]);
  const press = (digit) => worker.switchByNumber(digit, { windowId: 7 });
  await press(1);
  await press(2);
  await press(3);
  await press(10);
  records["dashboard.workspaceOrder"].reverse();
  await press(1);
  assert.deepEqual(chosen, [
    [7, "Beta"],
    [7, "Alpha"],
    [7, "Alpha"],
  ]);
});

test("extension pages leave Command+digits and Ctrl+Shift+digits to the browser", () => {
  const messages = [];
  let keydown;
  vm.runInNewContext(readFileSync(new URL("../extension/number-keys.js", import.meta.url), "utf8"), {
    window: {
      addEventListener: (_, handler) => {
        keydown = handler;
      },
    },
    chrome: { runtime: { sendMessage: (message) => messages.push(message) } },
  });
  const press = (keys) => keydown({ code: "Digit2", preventDefault() {}, stopPropagation() {}, ...keys });
  press({ metaKey: true });
  press({ ctrlKey: true, shiftKey: true });
  press({ ctrlKey: true });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, "tabcoach:number");
  assert.equal(messages[0].digit, 2);
});

// Keep live tabs in a companion window. Dashboard and the space picker share the same switch logic.
// Serialize browser mutations so a newly opened tab never joins a half-moved group.
const workspaceKey = (id) => "workspace.window." + id;
const workspaceMarker = (id) => chrome.runtime.getURL("parked.html") + "#" + id;
const dashboardUrl = chrome.runtime.getURL("dashboard.html");
let workspaceQueue = Promise.resolve();

function queueWorkspace(action) {
  const result = workspaceQueue.then(action);
  workspaceQueue = result.catch((error) => console.warn("Workspace", error));
  return result;
}

async function workspaceState(id) {
  const key = workspaceKey(id);
  return (await chrome.storage.local.get(key))[key];
}

async function workspaceGroups(windowId, name) {
  const groups = await chrome.tabGroups.query({ windowId });
  return groups.filter((group) => group.title?.trim().replace(/\s+/g, " ") === name);
}

// Older versions only kept the pairing in session storage. Recover a missing
// record only from an explicit marker, never from a window's minimized state.
async function recoverWorkspace(home) {
  const state = await workspaceState(home);
  if (state?.parked && (await chrome.windows.get(state.parked).catch(() => null))) return state;
  const tabs = await chrome.tabs.query({ windowType: "normal" });
  const markers = tabs.filter(
    (t) => !t.incognito && t.windowId !== home && (t.pendingUrl || t.url) === workspaceMarker(home),
  );
  if (markers.length > 1)
    throw new Error("Multiple inactive windows found. Review them in Chrome’s Window menu.");
  if (!markers.length) {
    if (state?.parked) await chrome.storage.local.remove(workspaceKey(home));
    return state?.parked ? undefined : state;
  }
  const marker = markers[0];
  const recovered = {
    marker: marker.id,
    parked: marker.windowId,
    order: tabs.filter((t) => t.windowId === home || t.windowId === marker.windowId).map((t) => t.id),
  };
  await chrome.storage.local.set({ [workspaceKey(home)]: recovered });
  return recovered;
}

// Treat each Chrome group as a single unit. New tabs stay with their group.
function workspaceUnits(tabs, order) {
  const ranks = new Map(order.map((id, index) => [id, index]));
  const units = new Map();
  for (const tab of tabs) {
    const key = tab.groupId === -1 ? "tab:" + tab.id : "group:" + tab.groupId;
    const unit = units.get(key) || { tab, size: 0, rank: Infinity };
    unit.size++;
    unit.rank = Math.min(unit.rank, ranks.get(tab.id) ?? Infinity);
    units.set(key, unit);
  }
  return [...units.values()].sort((a, b) => Number(b.tab.pinned) - Number(a.tab.pinned) || a.rank - b.rank);
}

async function moveWorkspaceTabs(tabs, windowId, order) {
  let offset = 0;
  for (const { tab, size } of workspaceUnits(tabs, order || [])) {
    const index = order ? offset : -1;
    offset += size;
    const current = await chrome.tabs.get(tab.id);
    if (current.windowId !== tab.windowId || current.groupId !== tab.groupId) continue;
    if (current.windowId === windowId && current.index === index) continue;
    if (tab.groupId !== -1) {
      await chrome.tabGroups.move(tab.groupId, { windowId, index });
    } else {
      await chrome.tabs.move(tab.id, { windowId, index });
      if (tab.pinned) await chrome.tabs.update(tab.id, { pinned: true });
    }
  }
}

// Keep the identifying title visible without bringing the window to the front.
async function showWorkspaceMarker(home, state, tabs) {
  const url = workspaceMarker(home);
  const marker = tabs.find((t) => (t.pendingUrl || t.url) === url);
  if (!marker) {
    const created = await chrome.tabs.create({ windowId: state.parked, url, active: true });
    state.marker = created.id;
    return;
  }
  state.marker = marker.id;
  if (!marker.active) await chrome.tabs.update(marker.id, { active: true });
}

async function removeWorkspaceMarker(home, state) {
  if (!state?.marker) return;
  const marker = await chrome.tabs.get(state.marker).catch(() => null);
  if (marker?.windowId === state.parked && (marker.pendingUrl || marker.url) === workspaceMarker(home)) {
    await chrome.tabs.remove(marker.id);
  }
}

async function pinDashboard(id) {
  const tab = await chrome.tabs.get(id);
  if ((tab.pendingUrl || tab.url) !== dashboardUrl) throw new Error("Reopen Dashboard.");
  if (tab.groupId !== -1) await chrome.tabs.ungroup(id);
  const pinned = tab.pinned ? tab : await chrome.tabs.update(id, { pinned: true });
  if (pinned.index !== 0) await chrome.tabs.move(id, { index: 0 });
}

async function openDashboard(windowId, { activate = true } = {}) {
  const tabs = await chrome.tabs.query({ windowId });
  const dashboard = tabs.find((tab) => (tab.pendingUrl || tab.url) === dashboardUrl);
  if (dashboard) {
    if (!activate) return dashboard;
    await pinDashboard(dashboard.id);
    return chrome.tabs.update(dashboard.id, { active: true });
  } else {
    return chrome.tabs.create({ windowId, url: dashboardUrl, active: activate, pinned: true, index: 0 });
  }
}

// Reloading an unpacked extension closes its own pages, including both
// Dashboard and the marker. The normal windows and their live tabs survive.
async function restoreWorkspaceWindows() {
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"], populate: true });
  const byId = new Map(windows.filter((w) => !w.incognito).map((w) => [w.id, w]));
  for (const { home, ...state } of await workspaceWindows()) {
    const source = byId.get(home);
    const parked = byId.get(state.parked);
    if (!source && !parked) {
      await chrome.storage.local.remove(workspaceKey(home));
      continue;
    }
    let windowId = home;
    if (!source) {
      // An empty workspace may have contained only Dashboard.
      const replacement = await chrome.windows.create({ url: dashboardUrl, focused: false });
      windowId = replacement.id;
    } else if (!source.tabs.some((t) => (t.pendingUrl || t.url) === dashboardUrl)) {
      await chrome.tabs.create({ windowId, url: dashboardUrl, active: false, pinned: true, index: 0 });
    }
    if (parked) {
      await showWorkspaceMarker(windowId, state, parked.tabs);
    } else {
      delete state.parked;
      delete state.marker;
      delete state.order;
    }
    await chrome.storage.local.set({ [workspaceKey(windowId)]: state });
    if (windowId !== home) await chrome.storage.local.remove(workspaceKey(home));
  }
}

async function ensureParkedWindow(home, state, tabs) {
  if (state.parked) return;
  const win = await chrome.windows.create({
    url: workspaceMarker(home),
    state: "minimized",
    focused: false,
  });
  state.order = tabs.map((t) => t.id);
  state.parked = win.id;
  state.marker = win.tabs[0].id;
  await chrome.storage.local.set({ [workspaceKey(home)]: state });
}

async function moveToWorkspace(dashboard, tabId, project) {
  const home = dashboard.windowId;
  const state = (await recoverWorkspace(home)) || {};
  const tab = await chrome.tabs.get(tabId);
  if (tab.pinned || tab.id === dashboard.id || ![home, state.parked].includes(tab.windowId)) {
    throw new Error("This tab can no longer be moved.");
  }
  if (state.name === project.name) return;
  const groups = await workspaceGroups(home, project.name);
  if (state.parked) groups.push(...(await workspaceGroups(state.parked, project.name)));
  if (groups.length > 1) throw new Error("Rename duplicate groups in Chrome before moving tabs.");
  if (groups.length) {
    // Chrome moves the live tab directly into the destination group's window.
    if (groups[0].id !== tab.groupId) await chrome.tabs.group({ groupId: groups[0].id, tabIds: tab.id });
    return;
  }
  if (state.name && !state.parked) {
    await ensureParkedWindow(home, state, await chrome.tabs.query({ windowId: home }));
  }
  const destination = state.name ? state.parked : home;
  const restored = await resumeSpace(destination, project, false);
  if (restored != null) {
    await chrome.tabs.group({ groupId: restored, tabIds: tab.id });
    return;
  }
  const groupId = await chrome.tabs.group({
    createProperties: { windowId: destination },
    tabIds: tab.id,
  });
  await chrome.tabGroups.update(groupId, { title: project.name, color: project.color });
}

async function switchWorkspace(dashboard, project, { activateRecent = false } = {}) {
  const home = dashboard.windowId;
  const key = workspaceKey(home);
  const state = (await recoverWorkspace(home)) || {};
  await pinDashboard(dashboard.id);
  const tabs = await chrome.tabs.query({ windowId: home });
  if (!tabs.some((t) => t.id === dashboard.id && (t.pendingUrl || t.url) === dashboardUrl))
    throw new Error("Reopen Dashboard.");
  if (tabs.some((t) => t.url?.startsWith(chrome.runtime.getURL("parked.html")))) {
    throw new Error("Switch spaces from your original window.");
  }
  if (!project && !state.parked) {
    await chrome.storage.local.remove(key);
    return;
  }
  const parked = state.parked ? await chrome.tabs.query({ windowId: state.parked }) : [];
  if (!project) {
    const returning = parked.filter(
      (t) => t.id !== state.marker || (t.pendingUrl || t.url) !== workspaceMarker(home),
    );
    // Dashboard may have been reopened with a different tab ID while focused.
    const order = [dashboard.id, ...state.order.filter((id) => id !== dashboard.id)];
    await moveWorkspaceTabs([...tabs, ...returning], home, order);
    await removeWorkspaceMarker(home, state);
    await chrome.storage.local.remove(key);
    return;
  }
  const here = await workspaceGroups(home, project.name);
  const away = state.parked ? await workspaceGroups(state.parked, project.name) : [];
  if (here.length + away.length > 1) throw new Error("Rename duplicate groups in Chrome before switching.");
  const outgoing = tabs.filter((t) => t.id !== dashboard.id && t.groupId !== here[0]?.id);
  if (outgoing.length) await ensureParkedWindow(home, state, tabs);
  // Bring the destination in first. Removing the active group before selecting
  // its replacement would make Chrome show Dashboard between the two spaces.
  if (away.length) await chrome.tabGroups.move(away[0].id, { windowId: home, index: -1 });
  const [group] = await workspaceGroups(home, project.name);
  if (group?.collapsed) await chrome.tabGroups.update(group.id, { collapsed: false });
  if (activateRecent) {
    const candidates = group ? await chrome.tabs.query({ windowId: home, groupId: group.id }) : [];
    const recent = candidates.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    const target = recent?.id ?? dashboard.id;
    if (!tabs.some((t) => t.id === target && t.active)) await chrome.tabs.update(target, { active: true });
  }
  await moveWorkspaceTabs(outgoing, state.parked);
  if (state.parked) {
    await showWorkspaceMarker(home, state, await chrome.tabs.query({ windowId: state.parked }));
  }
  state.name = project.name;
  state.color = project.color;
  await chrome.storage.local.set({ [key]: state });
  if (state.parked) await chrome.windows.update(state.parked, { state: "minimized" });
  await chrome.windows.update(home, { focused: true });
}

async function includeWorkspaceTab(tab) {
  const state = await workspaceState(tab.windowId);
  if (!state?.name) return;
  const page = await chrome.tabs.get(tab.id).catch(() => null);
  if (
    !page ||
    page.windowId !== tab.windowId ||
    page.groupId !== -1 ||
    page.pinned ||
    (page.pendingUrl || page.url || "").startsWith(chrome.runtime.getURL(""))
  )
    return;
  const groups = await workspaceGroups(tab.windowId, state.name);
  if (groups.length === 1) {
    if (page.active && groups[0].collapsed) await chrome.tabGroups.update(groups[0].id, { collapsed: false });
    await chrome.tabs.group({ groupId: groups[0].id, tabIds: page.id });
  }
  if (!groups.length) {
    const id = await chrome.tabs.group({ createProperties: { windowId: page.windowId }, tabIds: page.id });
    await chrome.tabGroups.update(id, { title: state.name, color: state.color });
  }
}

async function workspaceWindows() {
  return Object.entries(await chrome.storage.local.get(null))
    .filter(([key]) => key.startsWith("workspace.window."))
    .map(([key, state]) => ({ home: Number(key.slice("workspace.window.".length)), ...state }));
}

chrome.windows.onRemoved.addListener((id) =>
  queueWorkspace(async () => {
    for (const state of await workspaceWindows()) {
      if (state.home !== id && state.parked !== id) continue;
      if (state.parked === id && state.name) {
        // The active group still exists even if its companion window was closed.
        await chrome.storage.local.set({
          [workspaceKey(state.home)]: { name: state.name, color: state.color },
        });
        continue;
      }
      await chrome.storage.local.remove(workspaceKey(state.home));
      if (state.home === id && state.parked) {
        await chrome.windows.update(state.parked, { state: "normal" });
        await removeWorkspaceMarker(id, state);
      }
    }
  }),
);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== dashboardUrl || !sender.tab || sender.tab.incognito) return;
  if (message?.type === "tabcoach:recover-workspace") {
    queueWorkspace(async () => {
      await reconnectRestoredWindows();
      return recoverWorkspace(sender.tab.windowId);
    }).then(
      () => respond({ ok: true }),
      (error) => respond({ ok: false, error: error.message }),
    );
    return true;
  }
  if (!["tabcoach:switch-workspace", "tabcoach:move-to-workspace"].includes(message?.type)) return;
  queueWorkspace(() =>
    message.type === "tabcoach:move-to-workspace"
      ? moveToWorkspace(sender.tab, message.tabId, message.project)
      : selectSavedSpace(sender.tab, message.project, { resume: message.resume }),
  ).then(
    () => respond({ ok: true }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});

const spacePickerUrl = chrome.runtime.getURL("spaces.html");

async function openSpaceSwitcher(tab) {
  const source = tab?.windowId != null ? await chrome.windows.get(tab.windowId) : null;
  const home =
    source?.type === "normal" ? source : await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  if (!home || home.incognito) return;
  const { switcherOpenLeft } = await getSettings();
  const url = spacePickerUrl + "?windowId=" + home.id + (switcherOpenLeft ? "&left=1" : "");
  const existing = (await chrome.tabs.query({ windowType: "popup" })).find(
    (t) => (t.pendingUrl || t.url) === url,
  );
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.runtime.sendMessage({ type: "tabcoach:focus-spaces", windowId: home.id }).catch(() => {});
    return;
  }
  const width = 436;
  const keys = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  const count = keys.filter((key) => key.startsWith("dashboard.project.")).length;
  const height = switcherOpenLeft ? home.height : Math.min(home.height, 570, 164 + Math.max(2, count) * 43);
  const options = { url, type: "popup", width, height, focused: true };
  const left = switcherOpenLeft ? home.left - width : home.left + Math.round((home.width - width) / 2);
  const top = switcherOpenLeft ? home.top : home.top + Math.max(0, Math.round((home.height - height) / 3));
  try {
    await chrome.windows.create({ ...options, left, top });
  } catch (error) {
    if (!isInvalidWindowBoundsError(error)) throw error;
    await chrome.windows.create(options);
  }
}

async function chooseSpace(home, name) {
  const source = await chrome.windows.get(home);
  if (source.incognito || source.type !== "normal") throw new Error("Choose a regular browser window.");
  const key = "dashboard.project." + name;
  const project = name ? (await chrome.storage.local.get(key))[key] : null;
  if (name && (!project || project.archive)) throw new Error("This space no longer exists.");
  const dashboard = await openDashboard(home, { activate: !project });
  if (project) {
    await selectSavedSpace(dashboard, project, { activateRecent: true });
  } else {
    await chrome.windows.update(home, { focused: true });
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    message?.type !== "tabcoach:choose-space" ||
    !sender.url?.startsWith(spacePickerUrl + "?") ||
    sender.tab?.incognito
  )
    return;
  const home = Number(new URL(sender.url).searchParams.get("windowId"));
  queueWorkspace(() => chooseSpace(home, message.name)).then(
    () => respond({ ok: true }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});

async function shortcutWindow(tab) {
  const source = tab ?? (await getFocusedActiveTab());
  if (!source || source.incognito) return;
  const url = source.pendingUrl || source.url || "";
  const popup = isTabSwitcherUrl(url) || url.startsWith(spacePickerUrl + "?");
  const home = popup ? Number(new URL(url).searchParams.get("windowId")) : source.windowId;
  const win = await chrome.windows.get(home, { populate: true });
  if (win.incognito || win.type !== "normal") return;
  const tabs = win.tabs;
  const address = (t) => t.pendingUrl || t.url || "";
  if (tabs.some((t) => address(t).startsWith(chrome.runtime.getURL("parked.html#")))) return;
  return { source, popup, home, tabs };
}

// Match the sidebar: custom positions first, then alphabetical order.
function sidebarSpaceNames(records) {
  const order = records["dashboard.workspaceOrder"] ?? [];
  const rank = new Map(order.map((name, i) => [name, i]));
  return Object.entries(records)
    .filter(([key, project]) => key.startsWith("dashboard.project.") && !project.archive)
    .map(([, project]) => project.name)
    .sort((a, b) => (rank.get(a) ?? order.length) - (rank.get(b) ?? order.length) || a.localeCompare(b));
}

function adjacentSpace(records, active, step) {
  const names = sidebarSpaceNames(records);
  if (!names.length) return;
  const index = names.indexOf(active);
  if (index < 0) return step === 1 ? names[0] : names.at(-1);
  if (names.length > 1) return names[(index + step + names.length) % names.length];
}

async function cycleSpace(step, tab) {
  if (step !== 1 && step !== -1) return;
  return switchSpaceFromShortcut(tab, (records, active) => adjacentSpace(records, active, step));
}

async function switchSpaceFromShortcut(tab, resolveName) {
  const context = await shortcutWindow(tab);
  if (!context) return;
  const { source, popup, home } = context;
  const records = await chrome.storage.local.get(null);
  const name = resolveName(records, records[workspaceKey(home)]?.name);
  if (!name) return;
  await chooseSpace(home, name);
  if (popup) {
    await chrome.windows.update(home, { focused: true });
    if (!(await getSettings()).switcherOpenLeft) await chrome.tabs.remove(source.id);
  }
}

async function switchByNumber(digit, tab) {
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) return;
  if (digit > 0) {
    return switchSpaceFromShortcut(tab, (records) => sidebarSpaceNames(records)[digit - 1]);
  }
  const context = await shortcutWindow(tab);
  if (!context) return;
  const { source, popup, home, tabs } = context;
  const address = (t) => t.pendingUrl || t.url || "";
  const dashboard = tabs.find((t) => address(t) === dashboardUrl && t.active);
  if (!dashboard) {
    await openDashboard(home);
    if (popup) await chrome.windows.update(home, { focused: true });
  } else {
    const pages = tabs.filter((t) => address(t) !== dashboardUrl && !isTabSwitcherUrl(address(t)));
    const target = pages.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (!target) return;
    await switchToTab(target.id, { windowId: home, source: "chrome-extension:tab-number" });
  }
  if (popup && !(await getSettings()).switcherOpenLeft) await chrome.tabs.remove(source.id);
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!["tabcoach:number", "tabcoach:cycle-space"].includes(message?.type) || !sender.tab) return;
  if (
    sender.url !== dashboardUrl &&
    !isTabSwitcherUrl(sender.url) &&
    !sender.url?.startsWith(spacePickerUrl + "?")
  )
    return;
  queueWorkspace(() => {
    if (message.type === "tabcoach:cycle-space") return cycleSpace(message.step, sender.tab);
    return switchByNumber(message.digit, sender.tab);
  });
});

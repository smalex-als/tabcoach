// These records are separate from user-managed project data and manual sessions.
const autosaveKey = (name) => "space.autosave." + name;
const projectKey = (name) => "dashboard.project." + name;
const autoLimit = 10;
const closingWindows = new Set();
const removedTabs = new Set();
let autosaveTimer;

function webTabUrl(tab) {
  const url = tab.pendingUrl || tab.url || "";
  return /^https?:\/\//i.test(url) || url === "chrome://newtab/" ? url : "";
}

function nextBackup(previous, tabs, windowId, when) {
  const pages = tabs.filter((t) => !t.incognito && webTabUrl(t)).sort((a, b) => a.index - b.index);
  if (!pages.length) return;
  const links = pages.map((t) => ({ title: t.title || webTabUrl(t), url: webTabUrl(t) }));
  const last = previous?.history[0];
  const same = last?.links.length === links.length && links.every((l, i) => l.url === last.links[i].url);
  const recent = pages.reduce((best, t) => ((t.lastAccessed || 0) > (best.lastAccessed || 0) ? t : best));
  const selected = pages.find((t) => t.active) || recent;
  const snapshot = { when: same ? last.when : when, links, selected: pages.indexOf(selected) };
  const older = same ? previous.history.slice(1) : previous?.history || [];
  return { windowId, ids: pages.map((t) => t.id), history: [snapshot, ...older].slice(0, autoLimit) };
}

async function captureSpaces() {
  const removed = new Set(removedTabs);
  const [records, windows, groups] = await Promise.all([
    chrome.storage.local.get(null),
    chrome.windows.getAll({ windowTypes: ["normal"], populate: true }),
    chrome.tabGroups.query({}),
  ]);
  const regular = windows.filter((w) => !w.incognito && !closingWindows.has(w.id));
  const changes = {};
  for (const [k, project] of Object.entries(records)) {
    if (!k.startsWith("dashboard.project.") || project.archive) continue;
    const name = project.name;
    const matches = groups.filter((g) => g.title?.trim().replace(/\s+/g, " ") === name);
    const key = autosaveKey(name);
    const previous = records[key];
    let next;
    if (matches.length === 1) {
      const group = matches[0];
      const owner = regular.find((w) => w.id === group.windowId);
      if (!owner) continue;
      next = nextBackup(
        previous,
        owner.tabs.filter((t) => t.groupId === group.id),
        owner.id,
        Date.now(),
      );
    }
    // An intentional last-tab close or a move to another group leaves the
    // space empty. Whole-window loss must retain its last recoverable version.
    if (!next && !matches.length && previous && !previous.empty) {
      const owner = regular.find((w) => w.id === previous.windowId);
      if (owner && previous.ids.some((id) => removed.has(id) || owner.tabs.some((t) => t.id === id)))
        next = { ...previous, empty: true };
    }
    if (next && JSON.stringify(next) !== JSON.stringify(previous)) changes[key] = next;
  }
  if (Object.keys(changes).length) await chrome.storage.local.set(changes);
  for (const id of removed) removedTabs.delete(id);
}

async function saveSpacesSafely() {
  try {
    await captureSpaces();
    await chrome.storage.session.remove("space.saveError");
  } catch (error) {
    console.warn("TabCoach autosave failed", error);
    await chrome.storage.session.set({ "space.saveError": String(error) });
  }
}

function scheduleSpaceSave() {
  if (autosaveTimer) return;
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    queueWorkspace(saveSpacesSafely);
  }, 400);
}

// Restore lazily. Never open copies of groups Chrome has restored in another window.
async function resumeSpace(home, project, activateRecent) {
  const name = project.name;
  const key = autosaveKey(name);
  const records = await chrome.storage.local.get([key, projectKey(name)]);
  const saved = records[key];
  const latest = saved?.history[0];
  if (!latest || saved.empty || !records[projectKey(name)] || records[projectKey(name)].archive) return;
  if ((await chrome.tabGroups.query({})).some((g) => g.title?.trim().replace(/\s+/g, " ") === name)) return;
  if (await chrome.windows.get(saved.windowId).catch(() => null)) return;
  const ids = [];
  for (const link of latest.links) {
    if (!webTabUrl(link)) continue;
    const tab = await chrome.tabs.create({
      windowId: home,
      active: false,
      url: link.url === "chrome://newtab/" ? undefined : link.url,
    });
    ids.push(tab.id);
  }
  if (!ids.length) return;
  const id = await chrome.tabs.group({ createProperties: { windowId: home }, tabIds: ids });
  await chrome.tabGroups.update(id, { title: name, color: project.color });
  if (activateRecent) await chrome.tabs.update(ids[latest.selected] ?? ids[0], { active: true });
  return id;
}

async function selectSavedSpace(dashboard, project, options = {}) {
  await saveSpacesSafely();
  await switchWorkspace(dashboard, project, options);
  if (project && options.resume !== false)
    await resumeSpace(dashboard.windowId, project, options.activateRecent);
  await saveSpacesSafely();
}

// Chrome may restore both windows with new IDs. Reuse live pages only when
// the old marker and the matching Dashboard identify a unique pair.
async function reconnectRestoredWindows() {
  const states = await workspaceWindows();
  if (!states.length) return;
  const windows = (await chrome.windows.getAll({ windowTypes: ["normal"], populate: true })).filter(
    (w) => !w.incognito,
  );
  const ids = new Set(windows.map((w) => w.id));
  const dashboards = windows.filter((w) => w.tabs.some((t) => (t.pendingUrl || t.url) === dashboardUrl));
  const groups = await chrome.tabGroups.query({});
  for (const state of states) {
    if (ids.has(state.home) || !state.name) continue;
    const markers = windows.flatMap((w) =>
      w.tabs.filter((t) => (t.pendingUrl || t.url) === workspaceMarker(state.home)),
    );
    if (markers.length > 1) continue;
    const matching = dashboards.filter((w) =>
      groups.some((g) => g.windowId === w.id && g.title?.trim().replace(/\s+/g, " ") === state.name),
    );
    const home = matching.length === 1 ? matching[0] : undefined;
    if (!home || (await workspaceState(home.id))) continue;
    const next = { name: state.name, color: state.color };
    const marker = markers[0];
    if (marker && marker.windowId !== home.id) {
      const parked = windows.find((w) => w.id === marker.windowId);
      next.parked = parked.id;
      next.marker = marker.id;
      next.order = [...home.tabs, ...parked.tabs].map((t) => t.id);
      await chrome.tabs.update(marker.id, { url: workspaceMarker(home.id), active: true });
      await chrome.windows.update(parked.id, { state: "minimized" });
    } else if (state.parked) continue;
    await chrome.storage.local.set({ [workspaceKey(home.id)]: next });
    await chrome.storage.local.remove(workspaceKey(state.home));
  }
}

function registerSpaceAutosave() {
  for (const event of [
    chrome.tabs.onCreated,
    chrome.tabs.onMoved,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onReplaced,
    chrome.tabs.onActivated,
    chrome.tabGroups.onCreated,
    chrome.tabGroups.onRemoved,
    chrome.tabGroups.onUpdated,
  ]) {
    event.addListener(scheduleSpaceSave);
  }
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.url || change.title || change.groupId !== undefined || change.status === "complete")
      scheduleSpaceSave();
  });
  chrome.tabs.onRemoved.addListener((id, info) => {
    if (info.isWindowClosing) closingWindows.add(info.windowId);
    else removedTabs.add(id);
    scheduleSpaceSave();
  });
  chrome.windows.onRemoved.addListener((id) => closingWindows.delete(id));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some((k) => k.startsWith("dashboard.project.")))
      scheduleSpaceSave();
  });
  chrome.runtime.onStartup.addListener(() => {
    scheduleSpaceSave();
    setTimeout(() => queueWorkspace(reconnectRestoredWindows), 1000);
  });
  chrome.runtime.onInstalled.addListener(scheduleSpaceSave);
}

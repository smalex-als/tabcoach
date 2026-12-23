// Only monitor sessions opened by this browser, and only for this browser session.
const agentTabAlarm = "tabcoach.agent-tabs";
const agentTabKey = (id) => "agent.tabs." + id;

async function watchAgentTabs({ space, id }, home, started) {
  const key = agentTabKey(id);
  const previous = (await chrome.storage.session.get(key))[key];
  const since = previous?.space === space ? previous.since : started;
  await chrome.storage.session.set({ [key]: { space, id, home, since } });
  if (!(await chrome.alarms.get(agentTabAlarm)))
    await chrome.alarms.create(agentTabAlarm, { periodInMinutes: 0.5 });
}

async function placeAgentTabs({ space, home }, urls) {
  // Resolve the current project name by stable space ID, including after a rename.
  const records = await chrome.storage.local.get(null);
  const projects = Object.entries(records).filter(([key, project]) =>
    key.startsWith("dashboard.project.") && !project.archive && records["space.agents." + project.name] === space);
  if (projects.length !== 1) return false;
  const project = projects[0][1];
  const win = await chrome.windows.get(home).catch(() => null);
  if (!win || win.incognito || win.type !== "normal") return false;
  const state = (await recoverWorkspace(home)) || {};
  const groups = (await chrome.tabGroups.query({})).filter(
    (g) => g.title?.trim().replace(/\s+/g, " ") === project.name,
  );
  if (groups.length > 1) return false;
  let group = groups[0];
  if (group && group.windowId !== home && group.windowId !== state.parked) return false;
  if (!group && state.name && state.name !== project.name && !state.parked)
    await ensureParkedWindow(home, state, await chrome.tabs.query({ windowId: home }));
  const windowId = group?.windowId ?? (state.name && state.name !== project.name ? state.parked : home);
  if (windowId !== home) {
    const parked = await chrome.windows.get(windowId);
    if (parked.incognito || parked.type !== "normal") return false;
  }
  // Restore a recoverable group before adding pages so autosave keeps the original tabs.
  let groupId = group?.id ?? await resumeSpace(windowId, project, false);
  const existing = groupId == null ? [] : await chrome.tabs.query({ windowId, groupId });
  const opened = new Set(existing.map((t) => t.pendingUrl || t.url));
  for (const url of new Set(urls)) {
    if (opened.has(url)) continue;
    // Group a blank tab first so even a failed move cannot navigate in a different space.
    const tab = await chrome.tabs.create({ windowId, url: "about:blank", active: false });
    try {
      if (groupId == null) {
        groupId = await chrome.tabs.group({ createProperties: { windowId }, tabIds: tab.id });
        await chrome.tabGroups.update(groupId, { title: project.name, color: project.color });
      } else {
        await chrome.tabs.group({ groupId, tabIds: tab.id });
      }
      await chrome.tabs.update(tab.id, { url, active: false });
    } catch (error) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      throw error;
    }
  }
  return true;
}

async function pollAgentTabs() {
  const records = await chrome.storage.session.get(null);
  const sessions = Object.entries(records).filter(([k]) => k.startsWith("agent.tabs.")).map(([, s]) => s);
  if (!sessions.length) {
    await chrome.alarms.clear(agentTabAlarm);
    return;
  }
  if (!(await getSettings()).localServerEnabled) return;
  for (let i = 0; i < sessions.length; i += 100) {
    const targets = sessions.slice(i, i + 100).map(({ id, space, since }) => ({ id, space, since }));
    const result = await requestAgent({ action: "agentTabs", sessions: targets });
    if (!result.ok || !Array.isArray(result.batches)) return;
    for (const batch of result.batches) {
      if (!Array.isArray(batch.urls) || !batch.urls.length || batch.urls.length > 8 ||
          !batch.urls.every((url) => typeof url === "string" && URL.canParse(url) && new URL(url).protocol === "https:"))
        continue;
      await queueWorkspace(async () => {
        const key = agentTabKey(batch.id);
        const target = (await chrome.storage.session.get(key))[key];
        if (!target || target.space !== batch.space || !(batch.when > target.since)) return;
        if (await placeAgentTabs(target, batch.urls))
          await chrome.storage.session.set({ [key]: { ...target, since: batch.when } });
      }).catch(() => {}); // queueWorkspace logs failures. Retry only unacknowledged batches.
    }
  }
}

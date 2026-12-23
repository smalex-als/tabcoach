import {
  canOpen,
  tabDropIndex,
  orderedProjects,
  missingLinks,
  nameOf,
  type Link,
  type Project,
  type Snapshot,
} from "./model.ts";

type Backup = { history: Snapshot[]; empty?: boolean; windowId: number };
export const orderKey = "dashboard.workspaceOrder";
export const agentsKey = (name: string) => "space.agents." + name;
export const tasksKey = (name: string) => "space.tasks." + name;
export const notesKey = (name: string) => "space.notes." + name;
export const backupKey = (name: string) => "space.autosave." + name;
const prefix = "dashboard.project.";
export const key = (name: string) => prefix + name;

export async function createProject(project: Project, existing: Project[]) {
  const record: Record<string, unknown> = { [key(project.name)]: project };
  if ((await chrome.storage.local.get(orderKey))[orderKey]) {
    record[orderKey] = [...existing.map((p) => p.name), project.name];
  }
  await chrome.storage.local.set(record);
}

export async function save(project: Project) {
  await chrome.storage.local.set({ [key(project.name)]: project });
}

async function bookmarkFolders() {
  const root = (await chrome.bookmarks.search({ title: "Tabcoach" })).find(
    (node) => !node.url && node.title === "Tabcoach",
  );
  if (!root) return [];
  const [tree] = await chrome.bookmarks.getSubTree(root.id);
  return (tree?.children ?? []).filter((folder) => !folder.url);
}

async function bookmarks() {
  return (await bookmarkFolders()).flatMap((folder) =>
    (folder.children ?? []).flatMap((node) =>
      node.url ? [{ title: node.title, url: node.url, name: folder.title, id: node.id }] : [],
    ),
  );
}

export async function switchWorkspace(project?: Project, resume = true) {
  const result = await chrome.runtime.sendMessage({
    type: "tabcoach:switch-workspace",
    resume,
    project: project && { name: project.name, color: project.color },
  });
  if (!result?.ok) throw new Error(result?.error || "Could not switch space");
}

async function currentSpace() {
  const { id } = await chrome.windows.getCurrent();
  const key = "workspace.window." + id;
  return (await chrome.storage.local.get(key))[key] as { parked?: number; name?: string } | undefined;
}

export async function recoverWorkspace() {
  const response = await chrome.runtime.sendMessage({ type: "tabcoach:recover-workspace" });
  if (!response?.ok) throw new Error(response?.error || "Could not check inactive windows");
}

export async function otherWindows() {
  const home = await chrome.windows.getCurrent();
  const state = await currentSpace();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"], populate: true });
  const groups = await chrome.tabGroups.query({});
  return windows.flatMap((w) => {
    if (w.incognito || w.id == null || w.id === home.id || w.id === state?.parked) return [];
    const pages = (w.tabs || []).filter((t) => !t.url?.startsWith(chrome.runtime.getURL("")));
    if (!pages.length) return [];
    const candidates = groups.filter((g) => g.windowId === w.id && g.title);
    const names = candidates.map((g) => g.title);
    return [
      {
        id: w.id,
        groups: candidates,
        count: pages.length,
        title: names.join(", ") || pages[0]?.title || "Untitled window",
      },
    ];
  });
}

export async function bringGroupHere(groupId: number, fromWindow: number, project: Project) {
  const home = await chrome.windows.getCurrent();
  const state = await currentSpace();
  const group = await chrome.tabGroups.get(groupId);
  if (
    home.id == null ||
    state?.name !== project.name ||
    group.windowId !== fromWindow ||
    nameOf(group.title) !== project.name ||
    (await groupFor(project.name))
  ) {
    throw new Error("The space or group changed. Check the open tabs and try again.");
  }
  const source = await chrome.windows.get(fromWindow);
  if (source.incognito || source.type !== "normal") throw new Error("Choose a regular Chrome window.");
  await chrome.tabGroups.move(groupId, { windowId: home.id, index: -1 });
  if (group.collapsed) await chrome.tabGroups.update(groupId, { collapsed: false });
}

export async function showWindow(id: number) {
  const win = await chrome.windows.get(id);
  if (win.state === "minimized") await chrome.windows.update(id, { state: "normal" });
  await chrome.windows.update(id, { focused: true });
}

export function storedProjects(records: Record<string, unknown>, archived = false) {
  return orderedProjects(
    Object.entries(records)
      .filter(([k]) => k.startsWith(prefix))
      .map(([, value]) => value as Project)
      .filter((p) => Boolean(p.archive) === archived),
    records[orderKey] as string[] | undefined,
  );
}

export async function read() {
  const state = await currentSpace();
  const [groups, tabs, records, resources] = await Promise.all([
    chrome.tabGroups.query({ windowId: chrome.windows.WINDOW_ID_CURRENT }),
    chrome.tabs.query({ currentWindow: true }),
    chrome.storage.local.get(null),
    bookmarks(),
  ]);
  if (state?.parked) {
    groups.push(...(await chrome.tabGroups.query({ windowId: state.parked })));
    tabs.push(...(await chrome.tabs.query({ windowId: state.parked })));
  }
  const projects = storedProjects(records);
  const backups = new Map(projects.map((p) => [p.name, records[backupKey(p.name)] as Backup | undefined]));
  const saveError = (await chrome.storage.session.get("space.saveError"))["space.saveError"] as
    string | undefined;
  const namedGroups = groups.map((g) => ({ ...g, name: nameOf(g.title) }));
  const pages = tabs.flatMap((t) => {
    if (t.incognito || t.id == null || !t.url || t.url.startsWith(chrome.runtime.getURL(""))) return [];
    const group = namedGroups.find((g) => g.id === t.groupId);
    return [
      {
        ...t,
        id: t.id,
        title: t.title || t.url,
        url: t.url,
        name: group ? group.name || "Unnamed group" : "Ungrouped",
      },
    ];
  });
  return {
    pages,
    projects,
    agentSpaces: new Map(
      projects.flatMap(({ name }) => {
        const id = records[agentsKey(name)];
        return typeof id === "string" ? [[name, id] as const] : [];
      }),
    ),
    archived: storedProjects(records, true),
    backups,
    saveError,
    groups: namedGroups,
    resources,
    paired: Boolean(state?.parked),
    active: state?.name || "",
  };
}

export type Data = Awaited<ReturnType<typeof read>>;
export type Page = Data["pages"][number];

export async function bookmark(page: Page) {
  const result = await chrome.runtime.sendMessage({
    type: "tabcoach:toggle-bookmark",
    windowId: page.windowId,
    tabId: page.id,
    title: page.title,
    url: page.url,
    groupTitle: page.name,
  });
  if (!result?.ok) throw new Error(result?.error || "Bookmark update failed");
}

async function groupFor(name: string) {
  const groups = await chrome.tabGroups.query({ windowId: chrome.windows.WINDOW_ID_CURRENT });
  const matches = groups.filter((g) => nameOf(g.title) === name);
  if (matches.length > 1) throw new Error("Rename duplicate groups in Chrome before adding tabs.");
  return matches[0];
}

export async function assign(id: number, project: Project) {
  const result = await chrome.runtime.sendMessage({
    type: "tabcoach:move-to-workspace",
    tabId: id,
    project: { name: project.name, color: project.color },
  });
  if (!result?.ok) throw new Error(result?.error || "Could not move tab");
}

export async function openLinks(links: Link[], project?: Project, resume = true) {
  if (project && (await currentSpace())?.name !== project.name) await switchWorkspace(project, resume);
  const group = project && (await groupFor(project.name));
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter(
    (t) => !project || (group && t.groupId === group.id),
  );
  const missing = missingLinks(
    links,
    tabs.map((t) => t.pendingUrl || t.url || ""),
  );
  let first = tabs.find((t) => t.url === links[0]?.url)?.id;
  for (const { url } of missing) {
    const { id } = await chrome.tabs.create({ url, active: false });
    if (id == null) continue;
    first ??= id;
  }
  if (first != null) await chrome.tabs.update(first, { active: true });
  else if (!missing.length) throw new Error("Only HTTP and HTTPS pages can be reopened.");
}

export async function addTab() {
  const dashboard = await chrome.tabs.getCurrent();
  if (!dashboard) throw new Error("Reopen Dashboard.");
  await chrome.tabs.create({ windowId: dashboard.windowId, active: true });
}

export async function reorderTab(source: Page, target: Page, after: boolean) {
  const tabs = await chrome.tabs.query({ currentWindow: true, groupId: source.groupId });
  const from = tabs.find((t) => t.id === source.id);
  const to = tabs.find((t) => t.id === target.id);
  if (source.groupId < 0 || !from || !to || from.pinned || to.pinned) {
    throw new Error("The tabs are no longer in the same space.");
  }
  const index = tabDropIndex(from.index, to.index, after);
  if (index !== from.index) await chrome.tabs.move(source.id, { index });
}

export function validSpaceName(name: string) {
  return !!name && !["Ungrouped", "Unnamed group", "App Bookmarks"].includes(name);
}

async function spaceContext(name: string) {
  const home = await chrome.windows.getCurrent();
  const stateKey = "workspace.window." + home.id;
  const records = await chrome.storage.local.get(null);
  const project = records[key(name)] as Project | undefined;
  if (!project) throw new Error("This space no longer exists.");
  const state = records[stateKey] as { name?: string; parked?: number } | undefined;
  const groups = (await chrome.tabGroups.query({})).filter((g) => nameOf(g.title) === name);
  if (groups.length > 1 || groups.some((g) => g.windowId !== home.id && g.windowId !== state?.parked))
    throw new Error("Check other Chrome windows for groups with this name before changing this space.");
  return { project, records, stateKey, state, group: groups[0] };
}

export async function editSpace(name: string, title: string, color: string) {
  const { project, records, stateKey, state, group } = await spaceContext(name);
  const renamed = title !== name;
  const folders = renamed ? await bookmarkFolders() : [];
  if (
    renamed &&
    (!validSpaceName(title) ||
      records[key(title)] ||
      folders.some((f) => f.title === title) ||
      (await chrome.tabGroups.query({})).some((g) => nameOf(g.title) === title))
  ) {
    throw new Error("Choose a unique name that is not used by another space, group or bookmark folder.");
  }
  const folder = folders.find((f) => f.title === name);
  const changes: Record<string, unknown> = { [key(title)]: { ...project, name: title, color } };
  if (state?.name === name) changes[stateKey] = { ...state, name: title, color };
  if (renamed && records[agentsKey(name)]) changes[agentsKey(title)] = records[agentsKey(name)];
  if (renamed && records[tasksKey(name)]) changes[tasksKey(title)] = records[tasksKey(name)];
  if (renamed && records[notesKey(name)]) changes[notesKey(title)] = records[notesKey(name)];
  if (renamed && records[backupKey(name)]) changes[backupKey(title)] = records[backupKey(name)];
  if (renamed && Array.isArray(records[orderKey]))
    changes[orderKey] = records[orderKey].map((n) => (n === name ? title : n));
  if (group) await chrome.tabGroups.update(group.id, { title, color: color as chrome.tabGroups.Color });
  try {
    if (folder) await chrome.bookmarks.update(folder.id, { title });
    await chrome.storage.local.set(changes);
  } catch (error) {
    if (group) await chrome.tabGroups.update(group.id, { title: name, color: group.color });
    if (folder) await chrome.bookmarks.update(folder.id, { title: name });
    throw error;
  }
  if (renamed)
    await chrome.storage.local.remove([
      key(name),
      backupKey(name),
      notesKey(name),
      tasksKey(name),
      agentsKey(name),
    ]);
}

export async function archiveSpace(name: string) {
  const { project, records, state, group } = await spaceContext(name);
  if (project.archive) throw new Error("This space is already archived.");
  const tabs = group ? await chrome.tabs.query({ groupId: group.id, windowId: group.windowId }) : [];
  const links = tabs.map((t) => ({ title: t.title || t.url || "", url: t.url || "" }));
  const backup = records[backupKey(name)] as Backup | undefined;
  if (!group && backup && !backup.empty && !(await chrome.windows.get(backup.windowId).catch(() => null))) {
    links.push(...(backup.history[0]?.links || []));
  }
  if (tabs.some((t, i) => t.id == null || t.pinned || t.pendingUrl || !canArchive(links[i]!.url)))
    throw new Error(
      "Only web pages and blank new tabs can be archived. Move other tabs out of the space and wait for pages to load.",
    );
  if (
    !confirm(
      "Archive “" +
        name +
        "”? This saves the space and closes " +
        tabs.length +
        " tabs. Unsaved page edits will be lost. Notes, tasks, bookmarks and history are kept.",
    )
  )
    return false;
  // Keep the archive separate from the 20 manual snapshots. Never close a tab before saving.
  await save({ ...project, archive: { when: Date.now(), links } });
  if (group && tabs.length) {
    const current = await chrome.tabs.query({ groupId: group.id, windowId: group.windowId });
    if (
      current.length !== tabs.length ||
      current.some((t, i) => t.id !== tabs[i]?.id || t.url !== tabs[i]?.url || t.pendingUrl || t.pinned)
    ) {
      await save(project);
      throw new Error("Tabs changed during archiving. No tabs were closed.");
    }
  }
  // Keep the recovery copy even if Chrome closes only some of the tabs.
  let incomplete = false;
  try {
    if (tabs.length) await chrome.tabs.remove(tabs.map((t) => t.id!));
  } catch {
    incomplete = true;
  }
  if (state?.name === name) await switchWorkspace();
  if (incomplete)
    throw new Error(
      "Space archived. Some tabs may still be open. Restore it from Archived to recover missing tabs.",
    );
  return true;
}

function canArchive(url: string) {
  return canOpen(url) || url === "chrome://newtab/";
}

export async function restoreSpace(name: string) {
  const { project } = await spaceContext(name);
  const { archive, ...restored } = project;
  if (!archive) throw new Error("This space is already active.");
  await switchWorkspace(restored, false);
  const group = await groupFor(name);
  const open = group ? await chrome.tabs.query({ groupId: group.id }) : [];
  const home = await chrome.windows.getCurrent();
  for (const link of archive.links) {
    const existing = open.findIndex((t) => (t.pendingUrl || t.url) === link.url);
    if (existing >= 0) {
      open.splice(existing, 1);
      continue;
    }
    if (!canArchive(link.url)) throw new Error("Unsupported archived URL.");
    await chrome.tabs.create({
      windowId: home.id,
      active: false,
      url: link.url === "chrome://newtab/" ? undefined : link.url,
    });
  }
  await save(restored);
}

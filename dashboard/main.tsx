import { ArchivePreview } from "./ArchivePreview.tsx";
import { SpaceStatusButton, SpaceSummary } from "./SpaceStatus.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Agents, useAgentStatuses, AgentBadge } from "./Agents.tsx";
import { Tasks, useBoard } from "./Tasks.tsx";
import { taskCount } from "./taskModel.ts";
import { Notes } from "./Notes.tsx";
import { SpaceMenu, type MenuTarget } from "./SpaceMenu.tsx";
import { SidebarResize } from "./SidebarResize.tsx";
import { createRoot } from "react-dom/client";
import {
  Archive,
  ArrowUpRight,
  Bookmark,
  Clock3,
  Globe,
  GripVertical,
  History,
  Layers,
  LayoutGrid,
  Plus,
  Search,
  Settings,
  X,
  Camera,
  RotateCcw,
  FolderPlus,
  Pin,
  PanelLeft,
  ChartColumn,
  Trash2,
} from "lucide-react";
import {
  addTab,
  createProject,
  backupKey,
  notesKey,
  tasksKey,
  agentsKey,
  archiveSpace,
  restoreSpace,
  editSpace,
  validSpaceName,
  orderKey,
  switchWorkspace,
  assign,
  reorderTab,
  bookmark,
  key,
  openLinks,
  recoverWorkspace,
  otherWindows,
  bringGroupHere,
  showWindow,
  read,
  save,
  type Data,
} from "./browser.ts";
import { moveProject, canOpen, nameOf, snapshot, type Link, type Project } from "./model.ts";

import { SpaceSwitcher, colors } from "./SpaceSwitcher.tsx";
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const views = ["Tabs", "Resources", "History"] as const;
const projectViews = ["Tabs", "Tasks", "Agents", "Notes", "Resources", "History"] as const;
type View = (typeof projectViews)[number];
const empty: Data = {
  paired: false,
  backups: new Map(),
  agentSpaces: new Map(),
  saveError: undefined,
  active: "",
  projects: [],
  archived: [],
  pages: [],
  groups: [],
  resources: [],
};

// Keep loaded icons for live tabs across space switches, even for no-store URLs.
const tabIcons = new Map<number, HTMLImageElement>();

function Site({ link, tabId }: { link: Link & { favIconUrl?: string }; tabId?: number }) {
  const icon = useRef<HTMLSpanElement>(null);
  const src = link.favIconUrl;
  useLayoutEffect(() => {
    if (tabId == null || !src || !icon.current) return;
    let image = tabIcons.get(tabId);
    if (!image || image.getAttribute("src") !== src) {
      const next = new Image();
      next.alt = "";
      next.draggable = false;
      next.hidden = true;
      next.onload = () => {
        next.hidden = false;
      };
      next.onerror = () => {
        if (tabIcons.get(tabId) === next) tabIcons.delete(tabId);
      };
      next.src = src;
      tabIcons.set(tabId, next);
      image = next;
    }
    icon.current.append(image);
    return () => image.remove();
  }, [tabId, src]);
  return (
    <>
      <span className="favicon" ref={icon}>
        <Globe size={18} />
      </span>
      <span className="site">
        <b>{link.title || link.url}</b>
        <small>{link.url.replace(/^https?:\/\//, "")}</small>
      </span>
    </>
  );
}

function Dashboard() {
  const [previewName, setPreviewName] = useState("");
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [data, setData] = useState(empty);
  const [name, select] = useState("");
  const [selectedView, setView] = useState<View>("Tabs");
  const [query, search] = useState("");
  const [order, sort] = useState("Window order");
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropName, setDropName] = useState("");
  const [dropTab, setDropTab] = useState<number | null>(null);
  const [dragProject, setDragProject] = useState("");
  const [after, setAfter] = useState(false);
  function clearDrag() {
    setDragProject("");
    setDropTab(null);
    setDragId(null);
    setDropName("");
  }
  const [sidebar, toggle] = useState(innerWidth > 760);
  const statuses = useAgentStatuses(sidebar ? [...data.agentSpaces.values()].sort().join(" ") : "");
  const finder = useRef<HTMLDialogElement>(null);
  const [windows, setWindows] = useState<Awaited<ReturnType<typeof otherWindows>>>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const actionPending = useRef(false);
  async function refresh() {
    if (actionPending.current) return;
    const request = ++version.current;
    try {
      const current = await read();
      if (request === version.current) {
        setData(current);
        select(current.active);
      }
    } catch (e) {
      report(String(e));
    }
  }
  useEffect(() => {
    let timer: number;
    function update() {
      clearTimeout(timer);
      timer = window.setTimeout(refresh, 120);
    }
    const events = [
      chrome.tabs.onUpdated,
      chrome.tabs.onCreated,
      chrome.tabs.onRemoved,
      chrome.tabs.onMoved,
      chrome.tabs.onAttached,
      chrome.tabs.onDetached,
      chrome.tabs.onActivated,
      chrome.tabGroups.onUpdated,
      chrome.tabGroups.onRemoved,
      chrome.tabGroups.onCreated,
      chrome.bookmarks.onChanged,
      chrome.bookmarks.onMoved,
      chrome.bookmarks.onCreated,
      chrome.bookmarks.onRemoved,
    ];
    const storage = (changes: Record<string, unknown>, area: string) => {
      if (area === "session" && "space.saveError" in changes) update();
      if (
        area === "local" &&
        Object.keys(changes).some((k) => k.startsWith("workspace.window.") || k.startsWith(backupKey("")))
      )
        update();
      if (
        area === "local" &&
        Object.keys(changes).some(
          (k) => k === orderKey || k.startsWith(key("")) || k.startsWith(agentsKey("")),
        )
      )
        update();
    };
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.select();
      }
    }
    events.forEach((e) => e.addListener(update));
    chrome.storage.onChanged.addListener(storage);
    window.addEventListener("keydown", shortcut);
    window.addEventListener("focus", update);
    void recoverWorkspace()
      .catch((e) => report(String(e)))
      .finally(refresh);
    return () => {
      clearTimeout(timer);
      events.forEach((e) => e.removeListener(update));
      chrome.storage.onChanged.removeListener(storage);
      window.removeEventListener("keydown", shortcut);
      window.removeEventListener("focus", update);
    };
  }, []);
  async function run(action: () => Promise<unknown>) {
    if (actionPending.current || busy) return;
    // Ignore intermediate tab moves and invalidate reads started before the switch.
    actionPending.current = true;
    version.current++;
    setBusy(true);
    report("");
    try {
      await action();
    } catch (e) {
      report(e instanceof Error ? e.message : String(e));
    } finally {
      actionPending.current = false;
      await refresh();
      setBusy(false);
    }
  }
  function navigate(target: string, next: View = "Tabs") {
    select(target);
    setView(next);
    search("");
    report("");
    if (innerWidth <= 760) toggle(false);
    window.scrollTo(0, 0);
  }
  const { pages, projects, groups, resources, archived } = data;
  useEffect(() => {
    const live = new Set(pages.map((t) => t.id));
    for (const id of tabIcons.keys()) {
      if (!live.has(id)) tabIcons.delete(id);
    }
  }, [pages]);
  const preview = archived.find((p) => p.name === previewName);
  function archive(p: Project) {
    void run(async () => {
      if ((await archiveSpace(p.name)) && name === p.name) navigate("");
    });
  }
  function removeSpace(p: Project) {
    if (
      !confirm(
        "Delete “" +
          p.name +
          "” and its notes, tasks, agent links and saved sessions" +
          (p.archive ? " and archived links" : "") +
          "? Open tabs and bookmarks will stay in place.",
      )
    )
      return;
    void run(async () => {
      if (name === p.name) await switchWorkspace();
      await chrome.storage.local.remove([
        key(p.name),
        backupKey(p.name),
        notesKey(p.name),
        tasksKey(p.name),
        agentsKey(p.name),
      ]);
      if (name === p.name) navigate("");
    });
  }
  function openMenu(e: React.MouseEvent, p: Project) {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ project: p, x: e.clientX || rect.left + 32, y: e.clientY || rect.bottom });
  }
  async function reorder(source: string, target: string, below: boolean) {
    const names = projects.map((p) => p.name);
    const next = moveProject(names, source, target, below);
    if (next === names) return;
    try {
      await chrome.storage.local.set({ [orderKey]: next });
      await refresh();
    } catch (e) {
      report(String(e));
    }
  }
  function tabCount(p: Project) {
    const live = pages.filter((t) => t.name === p.name).length;
    const backup = data.backups.get(p.name);
    if (!live && backup && !backup.empty && backup.history[0])
      return <small title="Tabs in latest autosave">↻ {backup.history[0].links.length}</small>;
    return <small>{live}</small>;
  }
  const dragged = pages.find((t) => t.id === dragId && !t.pinned);
  const canDrop = (target: Project) => !busy && dragged && dragged.name !== target.name;
  const project = projects.find((p) => p.name === name);
  const [lastTick, tick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(
      ...projects.map((p) => p.status?.reminder?.when ?? Infinity).filter((t) => t > now),
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => tick(Date.now()), Math.min(next - now + 1, 2147483647));
    return () => clearTimeout(timer);
  }, [projects, lastTick]);
  const board = useBoard(project?.name);
  const view =
    !project && (selectedView === "Tasks" || selectedView === "Notes" || selectedView === "Agents")
      ? "Tabs"
      : selectedView;
  const available = groups.filter(
    (g) => g.name && ![...projects, ...archived].some((p) => p.name === g.name),
  );
  const inScope = (item: { name: string }) => !project || item.name === project.name;
  const matches = (item: Link & { name?: string }) =>
    [item.title, item.url, item.name].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const scoped = pages.filter(inScope);
  const visible = scoped.filter(matches);
  const manualOrder = order === "Window order";
  function findTabs() {
    void run(async () => {
      setWindows(await otherWindows());
      finder.current?.showModal();
    });
  }
  if (order !== "Window order")
    visible.sort(
      (a, b) => (order === "Oldest first" ? 1 : -1) * ((a.lastAccessed || 0) - (b.lastAccessed || 0)),
    );
  const saved = resources.filter(inScope).filter(matches);
  const history = (p: Project) => [
    ...p.history.map((h) => ({ ...h, owner: p, automatic: false })),
    ...(data.backups.get(p.name)?.history || []).map((h) => ({ ...h, owner: p, automatic: true })),
  ];
  const sessions = projects
    .filter(inScope)
    .flatMap(history)
    .filter((h) => h.links.some((l) => matches({ ...l, name: h.owner.name })))
    .sort((a, b) => b.when - a.when);
  const counts: Partial<Record<View, number>> = {
    Tabs: visible.length,
    Tasks: board.value ? taskCount(board.value) : undefined,
    Resources: saved.length,
    History: sessions.length,
  };
  function create(raw: string, color: string) {
    const title = nameOf(raw);
    if (
      !validSpaceName(title) ||
      [...projects, ...archived].some((p) => p.name === title) ||
      groups.filter((g) => g.name === title).length > 1
    ) {
      report("Choose a unique space name. Rename duplicate or reserved groups in Chrome first.");
      return;
    }
    const owner = { name: title, color, history: [] };
    void run(async () => {
      const links = pages
        .filter((t) => t.name === title && canOpen(t.url))
        .map(({ title, url }) => ({ title, url }));
      await createProject(links.length ? snapshot(owner, links) : owner, projects);
      await switchWorkspace(owner);
      navigate(title);
    });
  }
  return (
    <div className={sidebar ? "app" : "app compact"}>
      {sidebar && (
        <aside>
          <header>
            <i>
              <Layers size={20} />
            </i>
            TabCoach
            <button className="mobile" title="Hide sidebar" onClick={() => toggle(false)}>
              <X />
            </button>
          </header>
          <nav>
            {views.map((v, i) => {
              const Icon = [LayoutGrid, Bookmark, History][i]!;
              return (
                <button
                  key={v}
                  className={!project && view === v ? "active" : ""}
                  aria-disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await switchWorkspace();
                      navigate("", v);
                    })
                  }
                >
                  <Icon />
                  {v === "Tabs" ? "All tabs" : v}
                  <small>
                    {[pages.length, resources.length, projects.reduce((n, p) => n + history(p).length, 0)][i]}
                  </small>
                </button>
              );
            })}
          </nav>
          <h3>
            Spaces
            <button title="Create space" onClick={() => dialog.current?.showModal()}>
              <Plus />
            </button>
          </h3>
          <section>
            {projects.map((p, i) => (
              <button
                key={p.name}
                title="Right-click for space options · Drag to reorder"
                aria-haspopup="dialog"
                onContextMenu={(e) => openMenu(e, p)}
                draggable={projects.length > 1}
                data-dragging={dragProject === p.name}
                data-insert={dragProject && dropName === p.name ? (after ? "after" : "before") : undefined}
                data-drop={!dragProject && dropName === p.name}
                onKeyDown={(e) => {
                  if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
                  e.preventDefault();
                  const down = e.key === "ArrowDown";
                  const target = projects[i + (down ? 1 : -1)];
                  if (target) void reorder(p.name, target.name, down);
                }}
                onDragStart={(e) => {
                  if (busy) return e.preventDefault();
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("application/x-tabcoach-project", p.name);
                  setDragProject(p.name);
                }}
                onDragEnd={clearDrag}
                onDragOver={(e) => {
                  if (dragProject) {
                    if (dragProject === p.name) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    setAfter(e.clientY >= rect.top + rect.height / 2);
                  } else if (!canDrop(p)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDropName(p.name);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropName("");
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  clearDrag();
                  if (
                    dragProject &&
                    e.dataTransfer.getData("application/x-tabcoach-project") === dragProject
                  ) {
                    void reorder(dragProject, p.name, after);
                    return;
                  }
                  if (
                    dragged &&
                    canDrop(p) &&
                    e.dataTransfer.getData("application/x-tabcoach-tab") === String(dragged.id)
                  )
                    void run(() => assign(dragged.id, p));
                }}
                className={name === p.name ? "active" : ""}
                aria-disabled={busy}
                onClick={() =>
                  run(async () => {
                    await switchWorkspace(p);
                    navigate(p.name);
                  })
                }
              >
                <GripVertical className="workspace-grip" aria-hidden="true" />
                <em style={{ background: colors[p.color] }} />
                <span>
                  {p.name}
                  <AgentBadge statuses={statuses[data.agentSpaces.get(p.name) ?? ""]} />
                  <SpaceSummary status={p.status} />
                </span>
                {tabCount(p)}
              </button>
            ))}
            {!!available.length && (
              <>
                <h3>Import Chrome groups</h3>
                {available.map((g) => (
                  <button key={g.id} title={"Import " + g.name} onClick={() => create(g.name, g.color)}>
                    <em style={{ background: colors[g.color] }} />
                    <span>{g.name}</span>
                    <Plus />
                  </button>
                ))}
              </>
            )}
            {archived.length > 0 && (
              <details className="archives">
                <summary>
                  <Archive />
                  Archived <small>{archived.length}</small>
                </summary>
                {archived.map((p) => (
                  <button
                    key={p.name}
                    disabled={busy}
                    aria-haspopup="dialog"
                    title={"Preview " + p.name}
                    onContextMenu={(e) => openMenu(e, p)}
                    onClick={() => setPreviewName(p.name)}
                  >
                    <em style={{ background: colors[p.color] }} />
                    <span>{p.name}</span>
                    <small>{p.archive?.links.length}</small>
                  </button>
                ))}
              </details>
            )}
          </section>
          <footer>
            <a href="stats.html" target="_blank">
              <ChartColumn />
              Statistics
            </a>
            <button onClick={() => void chrome.runtime.openOptionsPage()}>
              <Settings />
              Settings
            </button>
          </footer>
          <SidebarResize />
        </aside>
      )}
      <main>
        <div className="bar">
          <button title="Toggle sidebar" onClick={() => toggle(!sidebar)}>
            <PanelLeft />
          </button>
          <label>
            <Search />
            <input
              type="search"
              ref={input}
              placeholder={
                view === "Tasks"
                  ? "Search tasks"
                  : view === "Notes"
                    ? "Search notes"
                    : "Search by title, URL or group"
              }
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <kbd>⌘ K</kbd>
          </label>
          <button disabled={busy} onClick={findTabs}>
            Find tabs in other windows
          </button>
          <dialog ref={finder}>
            <h2>Other Chrome windows</h2>
            <p>Choose a window to bring it to the front. Tabs stay in their groups.</p>
            {!windows.length && <p>No other windows with tabs.</p>}
            {windows.map((w) => (
              <section key={w.id}>
                <button
                  className="window-choice"
                  onClick={() =>
                    run(async () => {
                      finder.current?.close();
                      await showWindow(w.id);
                    })
                  }
                >
                  {w.count} tabs · {w.title}
                </button>
                {project &&
                  !scoped.length &&
                  w.groups
                    .filter((g) => nameOf(g.title) === project.name)
                    .map((g) => (
                      <button
                        className="outline"
                        key={g.id}
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            finder.current?.close();
                            await bringGroupHere(g.id, w.id, project);
                            navigate(project.name);
                          })
                        }
                      >
                        Move “{project.name}” group here
                      </button>
                    ))}
              </section>
            ))}
            <p>Closed a group? Check Chrome’s Recently Closed menu or restore a saved session in History.</p>
            <button onClick={() => finder.current?.close()}>Close</button>
          </dialog>
        </div>
        <article>
          <div className="heading">
            <div className="space-heading">
              <h1>
                {project && <em style={{ background: colors[project.color] }} />}
                {project?.name || "Overview"}
              </h1>
              {project && <SpaceStatusButton key={project.name} project={project} />}
            </div>
            {project && (
              <button
                className="outline"
                title="Archive space and close its tabs"
                disabled={busy}
                onClick={() => archive(project)}
              >
                <Archive />
                Archive
              </button>
            )}
            {project && (
              <button
                className="outline"
                disabled={busy || !scoped.length}
                title="Save all HTTP and HTTPS tabs in this space"
                onClick={() =>
                  run(async () => {
                    await save(
                      snapshot(
                        project,
                        scoped.map(({ title, url }) => ({ title, url })),
                      ),
                    );
                    navigate(name, "History");
                  })
                }
              >
                <Camera />
                Save session
              </button>
            )}
            <button className="primary" disabled={busy} onClick={() => run(addTab)}>
              <Plus />
              New tab
            </button>
          </div>
          <div className="views">
            {(project ? projectViews : views).map((v) => (
              <button key={v} className={view === v ? "chosen" : ""} onClick={() => setView(v)}>
                {v}
                {counts[v] !== undefined && <small>{counts[v]}</small>}
              </button>
            ))}
          </div>
          {data.saveError && <p role="alert">Autosave failed. {data.saveError}</p>}
          {error && (
            <p role="alert">
              {error}
              <button onClick={() => report("")}>
                <X />
              </button>
            </p>
          )}
          {view === "Notes" && project && <Notes key={project.name} name={project.name} query={query} />}
          {view === "Tasks" && project && (
            <Tasks
              key={project.name}
              name={project.name}
              board={board}
              tabs={scoped}
              resources={resources.filter(inScope)}
              space={data.agentSpaces.get(project.name)}
              query={query}
            />
          )}
          {view === "Agents" && project && (
            <Agents
              key={project.name}
              name={project.name}
              tabs={scoped}
              resources={resources.filter(inScope)}
            />
          )}
          {view !== "Tasks" && view !== "Notes" && view !== "Agents" && (
            <div className="caption">
              {view === "Tabs" ? "Open tabs" : view === "History" ? "Saved sessions" : "Tabcoach bookmarks"}
              {view === "Tabs" && (
                <select aria-label="Sort tabs" value={order} onChange={(e) => sort(e.target.value)}>
                  <option>Window order</option>
                  <option>Recently visited</option>
                  <option>Oldest first</option>
                </select>
              )}
            </div>
          )}
          {view !== "Tasks" && view !== "Notes" && view !== "Agents" && !counts[view] && (
            <div className="empty">
              <Layers size={32} />
              <strong>
                {query
                  ? "No matches"
                  : { Tabs: "No open tabs", Resources: "No saved links", History: "No sessions yet" }[view]}
              </strong>
              {query
                ? "Try a different search."
                : {
                    Tabs: project
                      ? "No matching Chrome group. Check other windows, History or Chrome’s Recently Closed menu."
                      : "Open a new tab or restore a saved session.",
                    Resources: "Use the bookmark icon beside a tab to save it here.",
                    History: "Import a Chrome group or save a session in a space.",
                  }[view]}
              {project && view === "Tabs" && !query && (
                <button className="outline" onClick={findTabs}>
                  Find matching groups
                </button>
              )}
            </div>
          )}
          {view === "Tabs" &&
            visible.map((t) => {
              const marked = resources.some((r) => r.url === t.url && r.name === t.name);
              const destinations = projects.filter((p) => p.name !== t.name);
              const canReorder = manualOrder && t.groupId >= 0 && !t.pinned;
              const movable = !t.pinned && (destinations.length > 0 || canReorder);
              const acceptsTab =
                canReorder &&
                !busy &&
                dragged &&
                dragged.id !== t.id &&
                dragged.groupId === t.groupId &&
                dragged.windowId === t.windowId;
              return (
                <div
                  className="row"
                  key={t.id}
                  draggable={movable && !busy}
                  data-insert={dropTab === t.id ? (after ? "after" : "before") : undefined}
                  onDragOver={(e) => {
                    if (!acceptsTab) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect();
                    setAfter(e.clientY >= rect.top + rect.height / 2);
                    setDropTab(t.id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTab(null);
                  }}
                  onDrop={(e) => {
                    if (!acceptsTab || !dragged) return;
                    e.preventDefault();
                    clearDrag();
                    if (e.dataTransfer.getData("application/x-tabcoach-tab") !== String(dragged.id)) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    void run(() => reorderTab(dragged, t, e.clientY >= rect.top + rect.height / 2));
                  }}
                  data-dragging={dragId === t.id}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("application/x-tabcoach-tab", String(t.id));
                    setDragId(t.id);
                  }}
                  onDragEnd={clearDrag}
                >
                  {movable && <GripVertical className="grip" aria-hidden="true" />}
                  <button
                    className="link"
                    title={t.url}
                    onClick={() =>
                      run(async () => {
                        if (data.paired && !project) await switchWorkspace();
                        await chrome.tabs.update(t.id, { active: true });
                      })
                    }
                  >
                    <Site link={t} tabId={t.id} />
                  </button>
                  {!project && t.groupId !== -1 && <span className="tag">{t.name}</span>}
                  <time>{t.lastAccessed ? date.format(t.lastAccessed) : "—"}</time>
                  {t.pinned ? (
                    <Pin />
                  ) : (
                    !!destinations.length && (
                      <label className="move" title="Move to space">
                        <FolderPlus />
                        <select
                          aria-label={"Move " + t.title + " to space"}
                          value=""
                          disabled={busy}
                          onChange={(e) => {
                            const target = destinations.find((p) => p.name === e.target.value);
                            if (target) void run(() => assign(t.id, target));
                          }}
                        >
                          <option disabled value="">
                            Move to…
                          </option>
                          {destinations.map((p) => (
                            <option key={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </label>
                    )
                  )}
                  <button
                    title={marked ? "Remove bookmark" : "Bookmark"}
                    aria-disabled={busy}
                    onClick={() => run(() => bookmark(t))}
                  >
                    <Bookmark fill={marked ? "currentColor" : "none"} className={marked ? "marked" : ""} />
                  </button>
                  <button
                    className="close-tab"
                    title="Close tab"
                    disabled={t.pinned}
                    aria-disabled={busy || t.pinned}
                    onClick={() => run(() => chrome.tabs.remove(t.id))}
                  >
                    <X />
                  </button>
                </div>
              );
            })}
          {view === "Resources" &&
            saved.map((r) => (
              <div className="row" key={r.id}>
                <button
                  className="link"
                  onClick={() =>
                    run(() =>
                      openLinks(
                        [r],
                        projects.find((p) => p.name === r.name),
                      ),
                    )
                  }
                >
                  <Site link={r} />
                  <ArrowUpRight />
                </button>
                <span className="tag">{r.name}</span>
                <button
                  className="remove-bookmark"
                  title="Remove bookmark"
                  aria-label={`Remove bookmark “${r.title || r.url}” from ${r.name}`}
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Remove “${r.title || r.url}” from Chrome bookmarks in Tabcoach/${r.name}?`))
                      void run(() => chrome.bookmarks.remove(r.id));
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          {view === "History" &&
            sessions.map((h) => (
              <details key={h.owner.name + h.when + String(h.automatic)}>
                <summary>
                  <Clock3 />
                  <span className="tag">{h.automatic ? "Autosave" : "Saved"}</span>
                  {date.format(h.when)} · {h.links.length} tabs <span className="tag">{h.owner.name}</span>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={(e) => {
                      e.preventDefault();
                      void run(() => openLinks(h.links, h.owner, false));
                    }}
                  >
                    <RotateCcw />
                    Restore
                  </button>
                </summary>
                {h.links.map((l, i) => (
                  <button className="link" key={i} onClick={() => run(() => openLinks([l], h.owner, false))}>
                    <Site link={l} />
                    <ArrowUpRight />
                  </button>
                ))}
              </details>
            ))}
        </article>
      </main>
      {preview && (
        <ArchivePreview
          key={preview.name}
          project={preview}
          resources={resources.filter((r) => r.name === preview.name)}
          close={() => setPreviewName("")}
          restore={() => {
            setPreviewName("");
            void run(async () => {
              await restoreSpace(preview.name);
              navigate(preview.name);
            });
          }}
        />
      )}
      {menu && (
        <SpaceMenu
          target={menu}
          close={() => setMenu(null)}
          remove={() => removeSpace(menu.project)}
          archive={() => archive(menu.project)}
          edit={(title, color) =>
            run(async () => {
              await editSpace(menu.project.name, title, color);
              if (name === menu.project.name) navigate(title, view);
            })
          }
        />
      )}
      <dialog ref={dialog}>
        <form
          autoComplete="off"
          method="dialog"
          onSubmit={(e) => {
            const title = new FormData(e.currentTarget).get("spaceName") as string;
            create(title, groups.find((g) => g.name === nameOf(title))?.color || "purple");
            e.currentTarget.reset();
          }}
        >
          <h2>New space</h2>
          <input
            name="spaceName"
            autoComplete="off"
            required
            autoFocus
            maxLength={100}
            placeholder="Space name"
          />
          <p>Use a Chrome group’s name to include its tabs and save a first session.</p>
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button className="primary">Create space</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  chrome.extension.inIncognitoContext ? (
    <p>Open Dashboard in a regular Chrome window.</p>
  ) : location.pathname === "/spaces.html" ? (
    <SpaceSwitcher />
  ) : (
    <Dashboard />
  ),
);

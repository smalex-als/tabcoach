import { memo, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Copy, ExternalLink, Eye, RefreshCw, Plus, Terminal, Pencil, Trash2, GripVertical, Check, X } from "lucide-react";
import { collectContext, jiraTicket } from "./context.ts";
import { agentActivity, moveProject, type Link } from "./model.ts";
import { agentsKey, key, type Page } from "./browser.ts";

const labels = {
  idle: "Idle",
  working: "Working",
  blocked: "Needs input",
  done: "Done",
  starting: "Starting",
  unknown: "Running",
  stopped: "Stopped",
  offline: "Herdr offline",
};
type AgentProfile = "codex" | "codex2" | "claude";
type Session = {
  profile?: AgentProfile;
  status?: keyof typeof labels;
  id: string;
  directory: string;
  title: string;
  created: number;
};
export type RunTiming = { startedAt?: number; repliedAt?: number; observedAt?: number };
export type RunState = "working" | "blocked" | "unknown" | "review" | "finished";
type Context = Awaited<ReturnType<typeof collectContext>>;
type Edit =
  | { action: "rename"; id: string; title: string }
  | { action: "remove"; id: string }
  | { action: "reorder"; order: string[] };
type Reply = { when: number; text: string; urls: string[] };
type Action =
  | Edit
  | { action: "list" }
  | { action: "preview"; id: string }
  | {
      action: "run";
      id: string;
      runId: string;
      title: string;
      description: string;
      spaceName: string;
      context: Context;
    }
  | { action: "runs"; runIds: string[] }
  | {
      action: "create";
      profile: AgentProfile;
      requestId: string;
      directory: string;
      title: string;
      context?: Context;
      spaceName: string;
    }
  | { action: "open"; id: string; runId?: string; spaceName: string; context?: Context };

export async function request(space: string, action: Action) {
  const result = await chrome.runtime.sendMessage({ type: "tabcoach:agent", request: { space, ...action } });
  if (!result?.ok) throw new Error(result?.error || "Could not reach the TabCoach server.");
  if (action.action === "create" && result.session?.profile !== action.profile)
    throw new Error("Agent profile not confirmed. Update and restart the TabCoach server before launching.");
  return result as { sessions: Session[]; session: Session; states: Record<string, RunState>; timings?: Record<string, RunTiming>; reply: Reply | null };
}

export async function listAssignees(space: string) {
  const { sessions } = await request(space, { action: "list" });
  return sessions.map(({ id, title, directory, created, profile }) => ({ id, title, directory, created, profile }));
}

export async function spaceId(name: string) {
  const field = agentsKey(name);
  return navigator.locks.request(field, async () => {
    const records = await chrome.storage.local.get([key(name), field]);
    if (!records[key(name)]) throw new Error("This space no longer exists.");
    if (typeof records[field] === "string") return records[field];
    const id = crypto.randomUUID();
    await chrome.storage.local.set({ [field]: id });
    return id;
  });
}

const ReplyMarkdown = memo(function ReplyMarkdown({ text }: { text: string }) {
  return (
    <div className="reply-markdown" tabIndex={0}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noreferrer">{children}</a>
            ) : <>{children}</>,
          img: ({ alt }) => <span>{alt || "Image"}</span>,
          table: ({ children }) => <div className="reply-table"><table>{children}</table></div>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});

function ReplyPreview({ space, session, close }: { space: string; session: Session; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reply, setReply] = useState<Reply | null>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, reload] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (!copyStatus) return;
    const timer = window.setTimeout(() => setCopyStatus(""), 2200);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);
  async function copyReply() {
    if (!reply) return;
    try {
      await navigator.clipboard.writeText(reply.text);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy failed");
    }
  }
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setCopyStatus("");
    request(space, { action: "preview", id: session.id })
      .then((result) => {
        if (active) setReply(result.reply);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [space, session.id, refresh]);

  return (
    <dialog className="reply-preview" ref={dialog} aria-labelledby="reply-heading" onClose={close}>
      <div className="heading">
        <h2 id="reply-heading">Last reply</h2>
        <span role="status">{copyStatus}</span>
        <button
          title="Copy Markdown"
          aria-label="Copy Markdown"
          disabled={loading || !reply}
          onClick={() => void copyReply()}
        >
          {copyStatus === "Copied" ? <Check size={16} /> : <Copy size={16} />}
        </button>
        <button
          title="Refresh reply"
          aria-label="Refresh reply"
          disabled={loading}
          onClick={() => reload((n) => n + 1)}
        >
          <RefreshCw size={16} />
        </button>
        <button title="Close" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X />
        </button>
      </div>
      <p>{session.title}{session.profile && " · " + session.profile}{reply && " · " + new Date(reply.when).toLocaleString()}</p>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Reading local history…</p>}
      {!loading && !error && !reply && <p>No final reply found in recent local history.</p>}
      {reply && (
        <>
          <ReplyMarkdown text={reply.text} />
          {reply.urls.length ? (
            <details>
              <summary>Links recognized by TabCoach ({reply.urls.length})</summary>
              {reply.urls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
            </details>
          ) : <small>No links marked for opening.</small>}
        </>
      )}
    </dialog>
  );
}

export function Agents({ name, tabs, resources }: { name: string; tabs: Page[]; resources: Link[] }) {
  const tickets = tabs.map((t) => jiraTicket(t.url)).filter((t) => !!t);
  const ticketCount = new Set(tickets.map((t) => t.url)).size;
  const [profile, setProfile] = useState<AgentProfile>("codex");
  const [preview, setPreview] = useState<Session>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [space, setSpace] = useState("");
  const [directory, setDirectory] = useState("");
  const [draft, setDraft] = useState<{ directory: string; profile: AgentProfile; title: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("list");
  const [createId, setCreateId] = useState("");
  const [failed, setFailed] = useState<Session>();
  const [editing, setEditing] = useState<{ id: string; title: string }>();
  const [drag, setDrag] = useState("");
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [retry, reload] = useState(0);
  const creating = !!draft;
  useEffect(() => {
    if (creating) dialog.current?.showModal();
  }, [creating]);
  function cancel() {
    if (busy || !draft) return;
    const dirty = draft.title || draft.directory !== directory || draft.profile !== profile;
    if (dirty && !confirm("Discard unsaved changes?")) return;
    setDraft(undefined);
    setCreateId("");
    setError("");
  }
  useEffect(() => {
    let active = true;
    async function load() {
      setError("");
      setBusy("list");
      try {
        const id = await spaceId(name);
        const { sessions } = await request(id, { action: "list" });
        if (!active) return;
        setSpace(id);
        setSessions(sessions);
        setDirectory(
          sessions.reduce<Session | undefined>(
            (last, s) => (!last || s.created > last.created ? s : last),
            undefined,
          )?.directory ?? "",
        );
      } catch (e) {
        if (active) setError(String(e));
      } finally {
        if (active) setBusy("");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [name, retry]);

  useEffect(() => {
    if (!space || busy) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await request(space, { action: "list" });
        if (active) setSessions(result.sessions);
      } catch {
        if (active) setSessions((previous) => previous.map((s) => ({ ...s, status: "offline" })));
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [busy, space]);

  async function edit(change: Edit) {
    if (busy) return;
    setBusy("edit");
    setError("");
    setFailed(undefined);
    try {
      await request(space, change);
      if (change.action === "reorder") {
        setSessions(change.order.map((id) => sessions.find((s) => s.id === id)!));
      } else if (change.action === "rename") {
        setSessions(sessions.map((s) => (s.id === change.id ? { ...s, title: change.title } : s)));
      } else {
        setSessions(sessions.filter((s) => s.id !== change.id));
      }
      setEditing(undefined);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function launch(existing?: Session) {
    if (busy || !space) return;
    setBusy(existing?.id || "create");
    setError("");
    setFailed(undefined);
    let session = existing;
    try {
      const context = await collectContext(name, tabs, resources);

      if (!session) {
        if (!draft) return;
        const { directory, title, profile } = draft;
        const requestId = createId || crypto.randomUUID();
        setCreateId(requestId);
        const result = await request(space, {
          action: "create",
          profile,
          requestId,
          context,
          spaceName: name,
          directory: directory.trim(),
          title: title.trim() || name.slice(0, 100) + " · " + new Date().toLocaleString(),
        });
        session = result.session;
        setCreateId("");
        setSessions((previous) => [result.session, ...previous.filter((s) => s.id !== result.session.id)]);
        setDraft(undefined);
        setProfile(profile);
        setDirectory(session.directory);
      }
      setBusy(session.id);
      await request(space, {
        action: "open",
        id: session.id,
        spaceName: name,
        context: existing ? context : undefined,
      });
    } catch (e) {
      setFailed(session);
      setError(
        (session ? "Agent saved. Could not open “" + session.title + "”. " : "") +
          (e instanceof Error ? e.message : String(e)),
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="agents">
      {preview && <ReplyPreview space={space} session={preview} close={() => setPreview(undefined)} />}
      <div className="caption">
        Agents · Herdr
        {space && (
          <button
            className="primary"
            disabled={!!busy || !!editing}
            onClick={() => {
              setError("");
              setFailed(undefined);
              setDraft({ directory, profile, title: "" });
            }}
          >
            <Plus /> New agent
          </button>
        )}
      </div>
      {error && !draft && (
        <p role="alert">
          {error}
          {failed && (
            <button disabled={!!busy} onClick={() => void launch(failed)}>
              Retry Open
            </button>
          )}
          {!space && <button onClick={() => reload((n) => n + 1)}>Retry</button>}
        </p>
      )}
      {busy === "list" && <p>Loading agents…</p>}
      {space && (
        <>
          {draft && (
            <dialog
              ref={dialog}
              aria-labelledby="agent-heading"
              onCancel={(e) => {
                e.preventDefault();
                cancel();
              }}
            >
              <form
                autoComplete="off"
                onChange={() => setCreateId("")}
                onSubmit={(e) => {
                  e.preventDefault();
                  void launch();
                }}
              >
                <h2 id="agent-heading">New agent</h2>
                <label>
                  Agent name (optional)
                  <input
                    autoFocus
                    maxLength={120}
                    value={draft.title}
                    disabled={!!busy}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  />
                </label>
                <label>
                  Agent profile
                  <select
                    value={draft.profile}
                    disabled={!!busy}
                    onChange={(e) => setDraft({ ...draft, profile: e.target.value as AgentProfile })}
                  >
                    <option value="codex">codex</option>
                    <option value="codex2">codex2</option>
                    <option value="claude">claude</option>
                  </select>
                </label>
                <label>
                  Project folder
                  <input
                    placeholder="Default: ~/TabCoach/…"
                    value={draft.directory}
                    disabled={!!busy}
                    onChange={(e) => setDraft({ ...draft, directory: e.target.value })}
                  />
                </label>
                <p>
                  Missing folders are created automatically. Context is saved in <code>.tabcoach/</code>.
                  <br />
                  Notes · Resources ({resources.length}) · Open tabs ({tabs.length}) · Jira tickets ({ticketCount})
                </p>
                {error && <p role="alert">{error}</p>}
                <div>
                  <button type="button" disabled={!!busy} onClick={cancel}>Cancel</button>
                  <button className="primary" disabled={!!busy}>
                    {busy === "create" ? "Creating…" : createId ? "Retry creation" : "Create agent"}
                  </button>
                </div>
              </form>
            </dialog>
          )}
          {!sessions.length && (
            <div className="empty">
              <Terminal size={32} />
              <strong>No agents yet</strong>Create an agent to start working in this space.
            </div>
          )}
          {sessions.map((session) => (
            <div
              key={session.id}
              className="row"
              draggable={!busy && !editing && sessions.length > 1}
              data-dragging={drag === session.id}
              data-insert={drop?.id === session.id ? (drop.after ? "after" : "before") : undefined}
              onDragStart={(e) => {
                setDrag(session.id);
                e.dataTransfer.setData("application/x-tabcoach-agent", session.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!drag || drag === session.id) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setDrop({ id: session.id, after: e.clientY >= rect.top + rect.height / 2 });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
              }}
              onDragEnd={() => {
                setDrag("");
                setDrop(undefined);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (
                  !drag ||
                  drop?.id !== session.id ||
                  e.dataTransfer.getData("application/x-tabcoach-agent") !== drag
                )
                  return;
                const order = moveProject(
                  sessions.map((s) => s.id),
                  drag,
                  session.id,
                  drop.after,
                );
                setDrop(undefined);
                setDrag("");
                void edit({ action: "reorder", order });
              }}
            >
              {sessions.length > 1 ? (
                <GripVertical className="grip" aria-label="Drag to reorder" />
              ) : (
                <Terminal />
              )}
              {editing?.id === session.id ? (
                <form
                  className="rename-task"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void edit({ action: "rename", id: session.id, title: editing.title.trim() });
                  }}
                >
                  <input
                    autoFocus
                    autoComplete="off"
                    aria-label="New agent name"
                    maxLength={160}
                    value={editing.title}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setEditing(undefined);
                    }}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  />
                  <button disabled={!!busy || !editing.title.trim()} title="Save name">
                    <Check />
                  </button>
                  <button type="button" title="Cancel" onClick={() => setEditing(undefined)}>
                    <X />
                  </button>
                </form>
              ) : (
                <>
                  <span className="site">
                    <b>{session.title}</b>
                    <small title={session.directory}>
                      {session.profile && session.profile + " · "}{session.directory}
                    </small>
                  </span>
                  <span className="agent-status" data-status={session.status}>
                    {busy === session.id ? "Opening…" : labels[session.status ?? "starting"]}
                  </span>
                  <time>{new Date(session.created).toLocaleString()}</time>
                  <button
                    title="View last reply"
                    aria-label={"View last reply from " + session.title}
                    onClick={() => setPreview(session)}
                  >
                    <Eye size={16} />
                  </button>
                  <button
                    title="Open agent"
                    aria-label={"Open " + session.title}
                    disabled={!!busy}
                    onClick={() => void launch(session)}
                  >
                    <ExternalLink size={16} />
                  </button>
                  <button
                    title="Rename agent"
                    aria-label={"Rename " + session.title}
                    disabled={!!busy}
                    onClick={() => setEditing({ id: session.id, title: session.title })}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    className="close-tab"
                    title="Remove from space"
                    aria-label={"Remove " + session.title}
                    disabled={!!busy}
                    onClick={() => {
                      if (
                        confirm(
                          "Remove “" +
                            session.title +
                            "” from this space? The agent session, Herdr tab and project files will be kept.",
                        )
                      )
                        void edit({ action: "remove", id: session.id });
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

type Statuses = Record<string, string[]>;

export function useAgentStatuses(spaceIds: string) {
  const [statuses, setStatuses] = useState<Statuses>({});
  useEffect(() => {
    if (!spaceIds) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      let next: Statuses = {};
      try {
        const result = await chrome.runtime.sendMessage({
          type: "tabcoach:agent",
          request: { action: "statuses", spaces: spaceIds.split(" ") },
        });
        if (result?.ok && result.statuses) next = result.statuses;
      } catch {
        // Do not leave stale activity on screen when the server is unreachable.
      } finally {
        if (active)
          setStatuses((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [spaceIds]);
  return statuses;
}

export function AgentBadge({ statuses }: { statuses?: string[] }) {
  if (!statuses) return null;
  const groups = agentActivity(statuses);
  const first = groups[0];
  if (!first) return null;
  const summary = groups.map(({ status, count }) => labels[status] + " (" + count + ")").join(" · ");
  return (
    <span
      className="agent-status"
      data-status={first.status}
      title={summary}
      aria-label={"Agents · " + summary}
    >
      {labels[first.status]}
      {first.count > 1 ? " ×" + first.count : ""}
    </span>
  );
}

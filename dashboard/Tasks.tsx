import { useEffect, useRef, useState, type DragEvent } from "react";
import { Play, RotateCcw, GripVertical, Plus, Trash2, Undo2 } from "lucide-react";
import { runTask, useRunStates } from "./taskRuns.ts";
import { noteDate, type Link } from "./model.ts";
import { listAssignees, request } from "./Agents.tsx";
import { key, tasksKey, type Page } from "./browser.ts";
import { Workflow } from "./Workflow.tsx";
import { NoteBody } from "./Notes.tsx";
import { newTask, toggleTask, newAgentProfile, moveTask, readBoard, type Board, type Task } from "./taskModel.ts";

type Loaded = { field: string; value?: Board; error?: string };
export function useBoard(name?: string) {
  const field = name ? tasksKey(name) : "";
  const [loaded, setLoaded] = useState<Loaded>({ field: "" });
  useEffect(() => {
    if (!field) return;
    let active = true;
    let changed = false;
    function load(raw: unknown) {
      try {
        setLoaded({ field, value: readBoard(raw) });
      } catch (e) {
        setLoaded({ field, error: String(e) });
      }
    }
    function update(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === "local" && changes[field]) {
        changed = true;
        load(changes[field].newValue);
      }
    }
    chrome.storage.onChanged.addListener(update);
    void chrome.storage.local.get(field).then(
      (data) => {
        if (active && !changed) load(data[field]);
      },
      (e) => {
        if (active && !changed) setLoaded({ field, error: String(e) });
      },
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(update);
    };
  }, [field]);
  return loaded.field === field ? loaded : { field };
}

type Person = { id: string; title: string; profile?: string };
type Editor = { revision: string; task: Task };
type Destination = { target?: string; after: boolean };
const dragType = "application/x-tabcoach-task";

export function Tasks({
  name,
  board,
  space,
  query,
  tabs,
  resources,
}: {
  name: string;
  board: Loaded;
  space?: string;
  query: string;
  tabs: Page[];
  resources: Link[];
}) {
  const [agents, setAgents] = useState<Person[]>([]);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [undo, setUndo] = useState<{ tasks: Task[]; revision: string; message: string }>();
  const [drag, setDrag] = useState("");
  const [drop, setDrop] = useState<Destination>();
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const { field, value } = board;
  const [starting, setStarting] = useState("");
  const [refresh, reload] = useState(0);
  const runIds =
    value?.tasks
      .flatMap((t) => (t.run ? [t.run.id] : []))
      .sort()
      .join(" ") ?? "";
  const { states, timings } = useRunStates(space, runIds, refresh);
  function active(t: Task) {
    const state = t.run && states[t.run.id];
    return starting === t.id || state === "working" || state === "blocked";
  }
  async function launch(t: Task, retry = false) {
    if (!value || starting || busy) return;
    setStarting(t.id);
    setError("");
    setUndo(undefined);
    try {
      await runTask(name, value.revision, t, tabs, resources, retry);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      reload((n) => n + 1);
      setStarting("");
    }
  }
  async function open(id: string, runId?: string) {
    if (!space) return;
    setError("");
    try {
      await request(space, { action: "open", spaceName: name, id, runId });
      if (runId) reload((n) => n + 1);
    } catch (e) {
      setError(String(e));
    }
  }
  function controls(t: Task) {
    if (t.done) return null;
    const selected = t.assignee;
    const state = t.run && states[t.run.id];
    if (starting === t.id)
      return (
        <span className="agent-status" data-status="starting">
          Starting…
        </span>
      );
    if (t.run && state !== "missing") {
      const labels = {
        working: "Working",
        blocked: "Needs input",
        review: "New result",
        finished: "Finished",
        unknown: "Check Herdr",
      };
      return (
        <>
          <button
            className="agent-status"
            data-status={state}
            title={state === "review" ? "Open in Herdr and mark as seen" : "Open in Herdr"}
            disabled={!space}
            onClick={() => void open(t.run!.sessionId, state === "review" ? t.run!.id : undefined)}
          >
            {state ? labels[state] : "Checking…"}
          </button>
          {(state === "review" || state === "finished" || state === "unknown") && selected !== "me" && (
            <button
              title="Run again"
              aria-label={"Run again " + t.title}
              disabled={busy || !!starting}
              onClick={() => {
                if (confirm("Send this task again? Check Herdr first to avoid duplicate work."))
                  void launch(t);
              }}
            >
              <RotateCcw size={16} />
            </button>
          )}
        </>
      );
    }
    if (selected === "me") return null;
    return (
      <button
        className="outline task-run"
        disabled={busy || !!starting}
        aria-label={"Run " + t.title}
        onClick={() => void launch(t, state === "missing")}
      >
        <Play size={14} />
        {state === "missing" ? "Retry" : "Run"}
      </button>
    );
  }
  useEffect(() => {
    if (!space) return;
    let active = true;
    const refresh = () =>
      listAssignees(space).then(
        (items) => {
          if (active) {
            setAgents(items);
            setOffline(false);
          }
        },
        () => {
          if (active) setOffline(true);
        },
      );
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [space, refresh]);
  useEffect(() => {
    if (editor) {
      dirty.current = false;
      dialog.current?.showModal();
    }
  }, [editor]);

  if (!value) return <p role={board.error ? "alert" : "status"}>{board.error || "Loading tasks…"}</p>;
  const { tasks, revision } = value;
  const filter = query.toLowerCase().trim();
  const visible = tasks.filter((t) =>
    [t.source, t.title, t.description].join(" ").toLowerCase().includes(filter),
  );
  const pending = visible.filter((t) => !t.done);
  const completed = visible.filter((t) => t.done);

  async function save(next: Task[], message: string, expected = revision) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await navigator.locks.request(field, async () => {
        const data = await chrome.storage.local.get([field, key(name)]);
        if (!data[key(name)]) throw new Error("This space has been renamed or deleted.");
        if (readBoard(data[field]).revision !== expected)
          throw new Error("Tasks changed in another window. Reopen the editor and try again.");
        const updated = readBoard({ revision: crypto.randomUUID(), tasks: next });
        await chrome.storage.local.set({ [field]: updated });
        setUndo(message ? { tasks, revision: updated.revision, message } : undefined);
      });
      setEditor(undefined);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function change(task: Task) {
    return tasks.map((item) => item.id === task.id ? task : item);
  }
  function assign(task: Task, id: string) {
    if (task.assignee === id) return task;
    return { ...task, assignee: id, agentSeed: newAgentProfile(id) ? crypto.randomUUID() : undefined };
  }
  function assignee(t: Task, inDialog = false) {
    const selected = t.assignee;
    const options = [
      { id: "me", title: "Me" },
      { id: "new", title: "New codex" },
      { id: "new:codex2", title: "New codex2" },
      { id: "new:claude", title: "New claude" },
      ...agents.map(({ id, title, profile }) => ({ id, title: profile ? title + " · " + profile : title })),
    ];
    if (!options.some((a) => a.id === selected))
      options.push({ id: selected, title: offline ? "Agent offline" : "Agent unavailable" });
    const label = options.find((a) => a.id === selected)!.title;
    return (
      <select
        aria-label={inDialog ? "Assignee" : "Assign " + t.title}
        name={inDialog ? "assignee" : undefined}
        disabled={busy || !!starting || active(t)}
        {...(inDialog ? { defaultValue: selected } : { value: selected })}
        title={inDialog ? undefined : label}
        onChange={(e) => {
          if (inDialog) return;
          const id = e.target.value;
          void save(change(assign(t, id)), newAgentProfile(id) ? "New agent will be created on Run." : "Assignment changed");
        }}
      >
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </select>
    );
  }
  function clearDrag() {
    setDrag("");
    setDrop(undefined);
  }
  function destination(t?: Task) {
    const active = drop && drop.target === t?.id;
    return {
      "data-insert": active ? (drop.after ? "after" : "before") : undefined,
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag || drag === t?.id) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        setDrop({ target: t?.id, after: !!t && e.clientY >= rect.top + rect.height / 2 });
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        if (!drag || !active || e.dataTransfer.getData(dragType) !== drag) return;
        const next = moveTask(tasks, drag, t?.id, drop.after);
        clearDrag();
        if (next !== tasks) void save(next, "Task moved");
      },
    };
  }
  const today = new Date();
  function stamp(label: string, timestamp?: number) {
    if (timestamp === undefined) return null;
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return null;
    return (
      <time dateTime={date.toISOString()} title={label + " · " + date.toLocaleString()}>
        {label} {noteDate(date, today)}
      </time>
    );
  }
  function row(t: Task) {
    const timing = t.run && timings[t.run.id];
    return (
      <div
        key={t.id}
        className="row task-row"
        data-done={t.done}
        draggable={!busy && !starting && !active(t) && !t.done && !filter}
        data-dragging={drag === t.id}
        onDragStart={(e) => {
          setDrag(t.id);
          e.dataTransfer.setData(dragType, t.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={clearDrag}
        {...(!t.done ? destination(t) : {})}
      >
        {!t.done && !filter && <GripVertical className="grip" size={16} />}
        <input
          type="checkbox"
          aria-label={(t.done ? "Restore " : "Complete ") + t.title}
          checked={t.done}
          disabled={busy || active(t)}
          onChange={() =>
            void save(change(toggleTask(t)), t.done ? "Task restored" : "Task completed")
          }
        />
        <div className="task-copy">
          <button
            className="task-title"
            title="Edit task"
            aria-disabled={active(t)}
            onClick={() => !active(t) && setEditor({ revision, task: t })}
          >
            {t.title}
          </button>
          {t.source && !t.description.startsWith(t.source) && <small>{t.source}</small>}
          {t.description && <NoteBody body={t.description} />}
          {(timing?.startedAt || timing?.repliedAt || timing?.observedAt || t.completedAt) && (
            <div className="task-times">
              {stamp("Started", timing?.startedAt)}
              {timing?.repliedAt ? stamp("Replied", timing.repliedAt) : stamp("Ended by", timing?.observedAt)}
              {stamp("Completed", t.completedAt)}
            </div>
          )}
        </div>
        {assignee(t)}
        {controls(t)}
        <button
          title="Delete task"
          aria-label={"Delete " + t.title}
          className="close-tab"
          disabled={busy || active(t)}
          onClick={() => {
            if (confirm("Delete “" + t.title + "”?"))
              void save(tasks.filter((item) => item.id !== t.id), "Task deleted");
          }}
        >
          <Trash2 size={16} />
        </button>
      </div>
    );
  }
  function cancel() {
    if (!busy && (!dirty.current || confirm("Discard unsaved changes?"))) {
      setEditor(undefined);
      setError("");
    }
  }
  return (
    <div className="notes tasks">
      {!filter && (
        <Workflow
          tabs={tabs}
          disabled={busy || !!starting}
          apply={(steps) => save([...steps, ...tasks], "Workflow added")}
        />
      )}
      {error && !editor && <p role="alert">{error}</p>}
      {offline && <p>Agent list unavailable. You can still manage tasks locally.</p>}
      {undo && revision === undo.revision && (
        <div className="note-undo">
          {undo.message}
          <button disabled={busy} onClick={() => void save(undo.tasks, "", undo.revision)}>
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {!visible.length && filter && <p>No matching tasks.</p>}
      {(!filter || pending.length > 0) && (
        <div className="note-list">
          {pending.map(row)}
          {!filter && (
            <div className="task-drop" {...destination()}>
              <button
                className="add-note"
                disabled={busy}
                onClick={() => setEditor({ revision, task: newTask() })}
              >
                <Plus /> Add task
              </button>
            </div>
          )}
        </div>
      )}
      {completed.length > 0 && (
        <details
          className="task-completed"
          key={filter ? "filtered" : "all"}
          open={filter ? true : undefined}
        >
          <summary>Completed ({completed.length})</summary>
          <div className="note-list">{completed.map(row)}</div>
        </details>
      )}
      {editor && (
        <dialog
          ref={dialog}
          aria-labelledby="task-heading"
          onCancel={(e) => {
            e.preventDefault();
            cancel();
          }}
        >
          <form
            autoComplete="off"
            onInput={() => {
              dirty.current = true;
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const title = String(data.get("title")).trim();
              const { task } = editor;
              if (!title) {
                setError("Enter a task title.");
                return;
              }
              const selected = data.get("assignee");
              const updated = {
                ...assign(task, typeof selected === "string" ? selected : task.assignee),
                title,
                description: String(data.get("description")),
              };
              void save(
                task.title ? change(updated) : [...tasks, updated],
                task.title ? "Task updated" : "Task added",
                editor.revision,
              );
            }}
          >
            <h2 id="task-heading">{editor.task.title ? "Edit task" : "New task"}</h2>
            <input
              autoFocus
              name="title"
              defaultValue={editor.task.title}
              aria-label="Task title"
              placeholder="Task title"
              maxLength={240}
              required
            />
            <label className="task-assignee">
              Assignee
              {assignee(editor.task, true)}
            </label>
            <textarea
              name="description"
              aria-label="Description and links"
              placeholder="Description and links…"
              defaultValue={editor.task.description}
            />
            {error && <p role="alert">{error}</p>}
            <div>
              <button type="button" onClick={cancel}>
                Cancel
              </button>
              <button disabled={busy} className="primary">
                Save
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}

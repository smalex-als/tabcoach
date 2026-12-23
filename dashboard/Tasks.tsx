import { useEffect, useRef, useState, type DragEvent } from "react";
import { Play, RotateCcw, ListChecks, GripVertical, Plus, Trash2, Pencil, Undo2 } from "lucide-react";
import { runTask, useRunStates } from "./taskRuns.ts";
import type { Link } from "./model.ts";
import { listAssignees, request } from "./Agents.tsx";
import { key, tasksKey, type Page } from "./browser.ts";
import { Workflow } from "./Workflow.tsx";
import { NoteBody } from "./Notes.tsx";
import { assignment, newAgentProfile, moveTask, readBoard, type Board, type Task, type TaskSection } from "./taskModel.ts";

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
type Editor = { revision: string; section?: TaskSection; task?: Task };
type Destination = { section: string; target?: string; after: boolean };
function newTask(): Task {
  return { id: crypto.randomUUID(), title: "", description: "", done: false, assignee: null };
}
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
  const [undo, setUndo] = useState<{ sections: TaskSection[]; revision: string; message: string }>();
  const [drag, setDrag] = useState("");
  const [drop, setDrop] = useState<Destination>();
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const { field, value } = board;
  const [starting, setStarting] = useState("");
  const [refresh, reload] = useState(0);
  const runIds =
    value?.sections
      .flatMap((s) => s.tasks.flatMap((t) => (t.run && !t.done ? [t.run.id] : [])))
      .sort()
      .join(" ") ?? "";
  const states = useRunStates(space, runIds, refresh);
  function active(t: Task) {
    const state = t.run && states[t.run.id];
    return starting === t.id || state === "working" || state === "blocked";
  }
  async function launch(s: TaskSection, t: Task, retry = false) {
    if (!value || starting || busy) return;
    setStarting(t.id);
    setError("");
    setUndo(undefined);
    try {
      await runTask(name, value.revision, s, t, tabs, resources, retry);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      reload((n) => n + 1);
      setStarting("");
    }
  }
  async function open(id: string) {
    if (!space) return;
    setError("");
    try {
      await request(space, { action: "open", spaceName: name, id });
    } catch (e) {
      setError(String(e));
    }
  }
  function controls(s: TaskSection, t: Task) {
    if (t.done) return null;
    const selected = assignment(s, t).value;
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
        review: "Needs review",
        unknown: "Check Herdr",
      };
      return (
        <>
          <button
            className="agent-status"
            data-status={state}
            title="Open in Herdr"
            disabled={!space}
            onClick={() => void open(t.run!.sessionId)}
          >
            {state ? labels[state] : "Checking…"}
          </button>
          {(state === "review" || state === "unknown") && selected !== "me" && (
            <button
              title="Run again"
              aria-label={"Run again " + t.title}
              disabled={busy || !!starting}
              onClick={() => {
                if (confirm("Send this task again? Check Herdr first to avoid duplicate work."))
                  void launch(s, t);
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
        onClick={() => void launch(s, t, state === "missing")}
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
  const { sections, revision } = value;
  const filter = query.toLowerCase().trim();
  const matches = (s: TaskSection, t: Task) =>
    [s.title, t.title, t.description].join(" ").toLowerCase().includes(filter);
  const visible = sections.filter((s) => !filter || s.tasks.some((t) => matches(s, t)));
  const completed = sections.flatMap((s) =>
    s.tasks.filter((t) => t.done && matches(s, t)).map((t) => ({ s, t })),
  );

  async function save(next: TaskSection[], message: string, expected = revision) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await navigator.locks.request(field, async () => {
        const data = await chrome.storage.local.get([field, key(name)]);
        if (!data[key(name)]) throw new Error("This space has been renamed or deleted.");
        if (readBoard(data[field]).revision !== expected)
          throw new Error("Tasks changed in another window. Reopen the editor and try again.");
        const updated = readBoard({ revision: crypto.randomUUID(), sections: next });
        await chrome.storage.local.set({ [field]: updated });
        setUndo(message ? { sections, revision: updated.revision, message } : undefined);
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
  function replace(s: TaskSection) {
    return sections.map((item) => (item.id === s.id ? s : item));
  }
  function change(s: TaskSection, t: Task) {
    return replace({ ...s, tasks: s.tasks.map((item) => (item.id === t.id ? t : item)) });
  }
  function assignee(s: TaskSection, t?: Task) {
    const selected = t ? (t.assignee ?? "") : s.assignee;
    const effective = t ? assignment(s, t).value : s.assignee;
    const options = [
      { id: "me", title: "Me" },
      { id: "new", title: "New codex" },
      { id: "new:codex2", title: "New codex2" },
      ...agents.map(({ id, title, profile }) => ({ id, title: profile ? title + " · " + profile : title })),
    ];
    if (!options.some((a) => a.id === effective))
      options.push({ id: effective, title: offline ? "Agent offline" : "Agent unavailable" });
    const label = options.find((a) => a.id === effective)!.title;
    return (
      <select
        aria-label={"Assign " + (t?.title ?? s.title)}
        disabled={
          busy ||
          !!starting ||
          (t ? active(t) : s.tasks.some((item) => item.assignee === null && active(item)))
        }
        value={selected}
        title={
          selected === ""
            ? "From section · " + label
            : newAgentProfile(effective)
              ? t
                ? "New agent for this task"
                : "Shared new agent for this section"
              : label
        }
        onChange={(e) => {
          const id = e.target.value;
          const agentSeed = newAgentProfile(id) ? crypto.randomUUID() : undefined;
          void save(
            t
              ? change(s, { ...t, assignee: id || null, agentSeed })
              : replace({ ...s, assignee: id, agentSeed }),
            newAgentProfile(id) ? "New agent will be created on Run." : "Assignment changed",
          );
        }}
      >
        {t && (
          <option value="">
            Section · {newAgentProfile(s.assignee) ?? options.find((a) => a.id === s.assignee)?.title ?? "Unavailable"}
          </option>
        )}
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
  function destination(s: TaskSection, t?: Task) {
    const active = drop?.section === s.id && drop.target === t?.id;
    return {
      "data-insert": active ? (drop.after ? "after" : "before") : undefined,
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag || drag === t?.id) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        setDrop({ section: s.id, target: t?.id, after: !!t && e.clientY >= rect.top + rect.height / 2 });
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        if (!drag || !active || e.dataTransfer.getData(dragType) !== drag) return;
        const next = moveTask(sections, drag, s.id, t?.id, drop.after);
        clearDrag();
        if (next !== sections) void save(next, "Task moved");
      },
    };
  }
  function row(s: TaskSection, t: Task) {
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
        {...(!t.done ? destination(s, t) : {})}
      >
        {!t.done && !filter && <GripVertical className="grip" size={16} />}
        <input
          type="checkbox"
          aria-label={(t.done ? "Restore " : "Complete ") + t.title}
          checked={t.done}
          disabled={busy || active(t)}
          onChange={() =>
            void save(change(s, { ...t, done: !t.done }), t.done ? "Task restored" : "Task completed")
          }
        />
        <div className="task-copy">
          <button
            className="task-title"
            title="Edit task"
            aria-disabled={active(t)}
            onClick={() => !active(t) && setEditor({ revision, section: s, task: t })}
          >
            {t.title}
          </button>
          {t.done && <small>{s.title}</small>}
          {t.description && <NoteBody body={t.description} />}
        </div>
        {assignee(s, t)}
        {controls(s, t)}
        <button
          title="Delete task"
          aria-label={"Delete " + t.title}
          className="close-tab"
          disabled={busy || active(t)}
          onClick={() => {
            if (confirm("Delete “" + t.title + "”?"))
              void save(replace({ ...s, tasks: s.tasks.filter((item) => item.id !== t.id) }), "Task deleted");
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
          sections={sections}
          disabled={busy || !!starting}
          apply={(section) => save([section, ...sections], "Workflow added")}
        />
      )}
      {error && !editor && <p role="alert">{error}</p>}
      {offline && <p>Agent list unavailable. You can still manage tasks locally.</p>}
      {undo && revision === undo.revision && (
        <div className="note-undo">
          {undo.message}
          <button disabled={busy} onClick={() => void save(undo.sections, "", undo.revision)}>
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {!visible.length && filter && <p>No matching tasks.</p>}
      {visible.map((s) => (
        <div className="note-section" key={s.id}>
          <div className="note-heading">
            <ListChecks />
            <h2>{s.title}</h2>
            {assignee(s)}
            <button
              title="Rename section"
              aria-label={"Rename section " + s.title}
              onClick={() => setEditor({ revision, section: s })}
            >
              <Pencil size={16} />
            </button>
            <button
              title="Delete section"
              aria-label={"Delete section " + s.title}
              disabled={busy || s.tasks.some(active)}
              onClick={() => {
                if (confirm("Delete “" + s.title + "” and all its tasks, including completed ones?"))
                  void save(
                    sections.filter((item) => item.id !== s.id),
                    "Section deleted",
                  );
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
          <div className="note-list">
            {s.tasks.filter((t) => !t.done && matches(s, t)).map((t) => row(s, t))}
            {!filter && (
              <div className="task-drop" {...destination(s)}>
                <button
                  className="add-note"
                  aria-label={"Add task to " + s.title}
                  disabled={busy}
                  onClick={() => setEditor({ revision, section: s, task: newTask() })}
                >
                  <Plus /> Add task
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
      {!filter && (
        <button className="add-section" onClick={() => setEditor({ revision })}>
          <Plus />
          Add section
        </button>
      )}
      {completed.length > 0 && (
        <details
          className="task-completed"
          key={filter ? "filtered" : "all"}
          open={filter ? true : undefined}
        >
          <summary>Completed ({completed.length})</summary>
          <div className="note-list">{completed.map(({ s, t }) => row(s, t))}</div>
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
              const { section, task } = editor;
              if (!title) {
                setError("Enter a name.");
                return;
              }
              if (section && task) {
                const updated = { ...task, title, description: String(data.get("description")) };
                void save(
                  task.title
                    ? change(section, updated)
                    : replace({ ...section, tasks: [...section.tasks, updated] }),
                  task.title ? "Task updated" : "Task added",
                  editor.revision,
                );
              } else {
                if (
                  sections.some((s) => s.id !== section?.id && s.title.toLowerCase() === title.toLowerCase())
                ) {
                  setError("Choose a different section name.");
                  return;
                }
                void save(
                  section
                    ? replace({ ...section, title })
                    : [...sections, { id: crypto.randomUUID(), title, assignee: "me", tasks: [] }],
                  section ? "Section renamed" : "Section added",
                  editor.revision,
                );
              }
            }}
          >
            <h2 id="task-heading">
              {editor.task
                ? editor.task.title
                  ? "Edit task"
                  : "New task"
                : editor.section
                  ? "Rename section"
                  : "New section"}
            </h2>
            <input
              autoFocus
              name="title"
              defaultValue={editor.task?.title ?? editor.section?.title}
              aria-label={editor.task ? "Task title" : "Section name"}
              placeholder={editor.task ? "Task title" : "Section name"}
              maxLength={editor.task ? 240 : 100}
              required
            />
            {editor.task && (
              <textarea
                name="description"
                aria-label="Description and links"
                placeholder="Description and links…"
                defaultValue={editor.task.description}
              />
            )}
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

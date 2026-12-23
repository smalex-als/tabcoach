import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileText, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { key, notesKey } from "./browser.ts";
import { changeNote, noteDate, noteTitle, noteMatches, readNotes, type Note } from "./model.ts";

export function NoteBody({ body }: { body: string }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { index, label, href } of noteMatches(body)) {
    parts.push(
      body.slice(cursor, index),
      <a key={index} href={href} target="_blank" rel="noreferrer">
        {label}
      </a>,
    );
    cursor = index + label.length;
  }
  return (
    <div className="note-body">
      {parts}
      {body.slice(cursor)}
    </div>
  );
}

function localDateInput(timestamp?: number) {
  if (typeof timestamp !== "number") return "";
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

type Editor = { original: Note | null; section: string };
type Undo = { before: Note[]; after: Note[]; message: string };

export function Notes({ name, query }: { name: string; query: string }) {
  const field = notesKey(name);
  const [notes, setNotes] = useState<Note[]>();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setToday(new Date()), midnight.getTime() - Date.now());
    return () => window.clearTimeout(timer);
  }, [today]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    function load(value: unknown) {
      try {
        setNotes(readNotes(value));
      } catch (e) {
        setError(String(e));
      }
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === "local" && changes[field]) load(changes[field].newValue);
    }
    chrome.storage.onChanged.addListener(changed);
    chrome.storage.local.get(field).then(
      (records) => {
        if (active) load(records[field]);
      },
      (e) => setError(String(e)),
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [field]);
  useEffect(() => {
    if (editor) dialog.current?.showModal();
  }, [editor]);

  async function update(transform: (current: Note[]) => Note[], message = "") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await navigator.locks.request(field, async () => {
        const data = await chrome.storage.local.get([key(name), field]);
        if (!data[key(name)]) throw new Error("This space no longer exists.");
        const before = readNotes(data[field]);
        const after = transform(before);
        await chrome.storage.local.set({ [field]: after });
        setNotes(after);
        setUndo(message ? { before, after, message } : null);
      });
      setEditor(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function start(section: string, original: Note | null = null) {
    setError("");
    setEditor({ section, original });
  }
  function cancel() {
    const form = dialog.current?.querySelector("form");
    if (!form || busy) return;
    const dirty = Array.from(
      form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
    ).some((el) => el.value !== el.defaultValue);
    if (dirty && !confirm("Discard unsaved changes?")) return;
    setError("");
    setEditor(null);
  }
  if (!notes) return error ? <p role="alert">{error}</p> : <p>Loading notes…</p>;
  const filter = query.trim().toLowerCase();
  const sections = new Map<string, Note[]>();
  if (!filter) sections.set("Notes", []);
  for (const note of notes) {
    if (filter && ![note.section, note.title, note.body].some((t) => t.toLowerCase().includes(filter)))
      continue;
    if (!sections.has(note.section)) sections.set(note.section, []);
    sections.get(note.section)!.push(note);
  }
  return (
    <div className="notes">
      {error && !editor && <p role="alert">{error}</p>}
      {undo && (
        <div className="note-undo" role="status">
          {undo.message}
          <button
            disabled={busy}
            onClick={() =>
              void update((current) => {
                if (
                  current.length !== undo.after.length ||
                  current.some((n, i) => {
                    const old = undo.after[i];
                    return (
                      !old ||
                      n.id !== old.id ||
                      n.section !== old.section ||
                      n.title !== old.title ||
                      n.createdAt !== old.createdAt ||
                      n.body !== old.body
                    );
                  })
                )
                  throw new Error("Notes changed in another window. Cannot undo safely.");
                return undo.before;
              })
            }
          >
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {!sections.size && <p>No matching notes.</p>}
      {[...sections].map(([section, items]) => (
        <div className="note-section" key={section}>
          <div className="note-heading">
            <FileText />
            <h2>{section}</h2>
            <button
              title="Add note"
              aria-label={"Add note to " + section}
              disabled={busy}
              onClick={() => start(section)}
            >
              <Plus />
            </button>
          </div>
          <div className="note-list">
            {items.map((note) => {
              const title = noteTitle(note);
              const label = title || note.body.trim().slice(0, 80);
              const created = typeof note.createdAt === "number" ? new Date(note.createdAt) : null;
              return (
                <div key={note.id} className="note-entry">
                  <div>
                    {title && <strong>{title}</strong>}
                    <NoteBody body={note.body} />
                    {created && Number.isFinite(created.getTime()) ? (
                      <time dateTime={created.toISOString()} title={created.toLocaleString()}>
                        {noteDate(created, today)}
                      </time>
                    ) : (
                      <button
                        className="set-note-date"
                        disabled={busy}
                        title="Creation date unknown"
                        onClick={() => start(section, note)}
                      >
                        Set date
                      </button>
                    )}
                  </div>
                  <button
                    title="Edit note"
                    aria-label={"Edit " + label}
                    disabled={busy}
                    onClick={() => start(section, note)}
                  >
                    <Pencil />
                  </button>
                  <button
                    title="Delete note"
                    aria-label={"Delete " + label}
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Delete “${label}” from ${name}?`))
                        void update((current) => changeNote(current, note, null), "Note deleted");
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              );
            })}
            <button className="add-note" disabled={busy} onClick={() => start(section)}>
              <Plus /> Add note
            </button>
          </div>
        </div>
      ))}
      {!filter && (
        <button className="add-section" disabled={busy} onClick={() => start("")}>
          <Plus />
          Note section
        </button>
      )}
      {editor && (
        <dialog
          ref={dialog}
          aria-labelledby="note-heading"
          onCancel={(e) => {
            e.preventDefault();
            cancel();
          }}
        >
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const section = String(data.get("section")).trim();
              const body = String(data.get("body"));
              const title = String(data.get("title")).trim();
              if (!section || !body.trim()) {
                setError("Enter a section and note text.");
                return;
              }
              const next: Note = { section, title, body, id: editor.original?.id ?? crypto.randomUUID() };
              const created = data.get("created");
              if (typeof created === "string" && created && created !== localDateInput(editor.original?.createdAt))
                next.createdAt = new Date(created).getTime();
              void update(
                (current) => changeNote(current, editor.original, next),
                editor.original ? "Note updated" : "",
              );
            }}
          >
            <h2 id="note-heading">
              {editor.original ? "Edit note" : editor.section ? "New note" : "New section and first note"}
            </h2>
            <input
              name="section"
              aria-label="Section"
              placeholder="Section name"
              defaultValue={editor.section}
              required
              maxLength={100}
            />
            <input
              name="title"
              aria-label="Note title"
              placeholder="Note title (optional)"
              defaultValue={editor.original ? noteTitle(editor.original) : ""}
              maxLength={160}
            />
            <textarea
              autoFocus={!!editor.section}
              name="body"
              aria-label="Note text"
              placeholder="Write a note…"
              defaultValue={editor.original?.body}
              required
            />
            {editor.original && (
              <label className="note-created">
                Created
                <input
                  type="datetime-local"
                  name="created"
                  defaultValue={localDateInput(editor.original.createdAt)}
                  required={!!localDateInput(editor.original.createdAt)}
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div>
              <button type="button" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                Save note
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}

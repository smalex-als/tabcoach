import { useEffect, useRef, useState } from "react";
import { ChevronRight, RotateCcw, X } from "lucide-react";
import { notesKey, tasksKey } from "./browser.ts";
import { noteTitle, readNotes, type Link, type Note, type Project } from "./model.ts";
import { readBoard, type Task } from "./taskModel.ts";
import { NoteBody } from "./Notes.tsx";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function Links({ links }: { links: Link[] }) {
  return links.map(({ title, url }, i) => (
    <div className="archive-item" key={i}>
      <strong>{title || url}</strong>
      {title && title !== url && <small>{url}</small>}
    </div>
  ));
}

export function ArchivePreview({
  project,
  resources,
  close,
  restore,
}: {
  project: Project;
  resources: Link[];
  close: () => void;
  restore: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, report] = useState("");
  const [view, select] = useState("Tabs");
  const { name, archive, history } = project;
  useEffect(() => {
    dialog.current?.showModal();
    const n = notesKey(name);
    const t = tasksKey(name);
    chrome.storage.local
      .get([n, t])
      .then((records) => {
        setNotes(readNotes(records[n]));
        setTasks(readBoard(records[t]).tasks);
      })
      .catch((e) => report(String(e)));
  }, [name]);
  if (!archive) return null;
  const counts = {
    Tabs: archive.links.length,
    Tasks: tasks.length,
    Notes: notes.length,
    Resources: resources.length,
    History: history.length,
  };
  return (
    <dialog className="archive-preview" ref={dialog} aria-label="Archived space" onCancel={close}>
      <div className="heading">
        <h2>{name}</h2>
        <button title="Close preview" onClick={close}>
          <X />
        </button>
      </div>
      <time>Archived {date.format(archive.when)}</time>
      <div className="views">
        {Object.entries(counts).map(([label, count]) => (
          <button key={label} className={view === label ? "chosen" : ""} onClick={() => select(label)}>
            {label}
            <small>{count}</small>
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <section key={view}>
        {view === "Tabs" && <Links links={archive.links} />}
        {view === "Resources" && <Links links={resources} />}
        {view === "Tasks" &&
          tasks.map((task) => (
            <div className="archive-item" key={task.id}>
              <small>{task.done ? "Completed" : "Open"}</small>
              <strong>{task.title}</strong>
              {task.description && <NoteBody body={task.description} />}
            </div>
          ))}
        {view === "Notes" &&
          notes.map((note) => (
            <div className="archive-item" key={note.id}>
              <small>
                {note.section}
                {note.createdAt && Number.isFinite(note.createdAt)
                  ? " · " + date.format(note.createdAt)
                  : ""}
              </small>
              {noteTitle(note) && <strong>{noteTitle(note)}</strong>}
              <NoteBody body={note.body} />
            </div>
          ))}
        {view === "History" &&
          history.map((session, i) => (
            <details key={i}>
              <summary>
                <ChevronRight />
                {date.format(session.when)} · {session.links.length} tabs
              </summary>
              <Links links={session.links} />
            </details>
          ))}
        {!counts[view as keyof typeof counts] && <p>Nothing saved here.</p>}
      </section>
      <div className="heading">
        <button className="primary" onClick={restore}>
          <RotateCcw />
          Restore space
        </button>
      </div>
    </dialog>
  );
}

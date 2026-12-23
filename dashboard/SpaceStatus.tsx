import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { key, save } from "./browser.ts";
import type { Project, SpaceStatus } from "./model.ts";

const labels = { active: "In progress", waiting: "Waiting", paused: "On hold", done: "Done" };
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function localTime(ms: number) {
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function summary(status: SpaceStatus) {
  const when = status.reminder?.when;
  const due = when && when <= Date.now();
  return [due ? "Follow-up due" : labels[status.state], status.reason, when && date.format(when)]
    .filter(Boolean)
    .join(" · ");
}

export function SpaceSummary({ status }: { status?: SpaceStatus }) {
  if (!status || status.state === "active") return null;
  const text = summary(status);
  const due = status.reminder && status.reminder.when <= Date.now();
  return (
    <small className="space-summary" data-state={due ? "due" : status.state} title={text}>
      {text}
    </small>
  );
}

export function SpaceStatusButton({ project }: { project: Project }) {
  const [editing, edit] = useState(false);
  const status = project.status ?? { state: "active" };
  const due = status.reminder && status.reminder.when <= Date.now();
  return (
    <>
      <button
        className="outline space-status"
        data-state={due ? "due" : status.state}
        aria-haspopup="dialog"
        title={summary(status)}
        onClick={() => edit(true)}
      >
        {due ? "Follow-up due" : labels[status.state]} <ChevronDown size={14} />
      </button>
      {editing && <StatusDialog project={project} close={() => edit(false)} />}
    </>
  );
}

function StatusDialog({ project, close }: { project: Project; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [initial] = useState(project.status);
  const [state, setState] = useState<SpaceStatus["state"]>(initial?.state ?? "active");
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [time, setTime] = useState(initial?.reminder ? localTime(initial.reminder.when) : "");
  const [error, report] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit() {
    const status: SpaceStatus = { state };
    if (state === "waiting") {
      status.reason = reason.trim();
      if (time) {
        const when = new Date(time).getTime();
        if (initial?.reminder && time === localTime(initial.reminder.when)) {
          status.reminder = initial.reminder;
        } else {
          if (!(when > Date.now())) return report("Choose a future time or clear the reminder.");
          status.reminder = { when, id: crypto.randomUUID() };
        }
      }
    }
    const k = key(project.name);
    const current = (await chrome.storage.local.get(k))[k] as Project | undefined;
    if (!current || current.archive) return report("This space is no longer active.");
    await save({ ...current, status });
    close();
  }

  return (
    <dialog ref={dialog} className="status-dialog" onCancel={close} aria-label="Space status">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit().catch((e) => report(String(e)));
        }}
      >
        <h2>Space status</h2>
        <p>{project.name}</p>
        <label>
          Status
          <select
            value={state}
            onChange={(e) => {
              setState(e.target.value as SpaceStatus["state"]);
              report("");
            }}
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {state === "waiting" && (
          <>
            <label>
              Waiting for
              <input
                placeholder="Code review from Alex"
                maxLength={180}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label>
              Remind me (optional)
              <input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <div className="reminder-options">
              <button type="button" onClick={() => setTime(localTime(Date.now() + 3600000))}>
                In 1 hour
              </button>
              {[1, 2, 7].map((days) => (
                <button
                  type="button"
                  key={days}
                  onClick={() => {
                    const d = new Date();
                    d.setDate(d.getDate() + days);
                    d.setHours(9, 0);
                    setTime(localTime(d.getTime()));
                  }}
                >
                  {days === 1 ? "Tomorrow" : "+" + days + "d"}
                </button>
              ))}
              <button type="button" onClick={() => setTime("")}>
                Clear
              </button>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary">Save</button>
        </div>
      </form>
    </dialog>
  );
}

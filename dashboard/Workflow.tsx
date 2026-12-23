import { useEffect, useRef, useState } from "react";
import { ListPlus } from "lucide-react";
import type { Page } from "./browser.ts";
import { jiraTicket } from "./context.ts";
import { ticketWorkflow, type TaskSection } from "./taskModel.ts";

export function Workflow({
  tabs,
  sections,
  disabled,
  apply,
}: {
  tabs: Page[];
  sections: TaskSection[];
  disabled: boolean;
  apply: (section: TaskSection) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const [selection, setSource] = useState<string>();
  const [subject, setSubject] = useState("");
  const [plan, setPlan] = useState(true);
  const tickets = new Map<string, string>();
  for (const tab of tabs) {
    const ticket = !tab.incognito && jiraTicket(tab.url);
    if (ticket) tickets.set(ticket.url, ticket.key);
  }
  const source =
    selection === undefined
      ? tickets.size === 1
        ? [...tickets.keys()][0]!
        : ""
      : tickets.has(selection)
        ? selection
        : "";
  const title = (source ? (tickets.get(source) ?? "") : subject).trim();
  const duplicate = sections.some((s) => s.title.toLowerCase() === title.toLowerCase());
  return (
    <>
      <button
        className="outline workflow-button"
        disabled={disabled}
        onClick={() => {
          setSource(undefined);
          setSubject("");
          setPlan(true);
          setOpen(true);
        }}
      >
        <ListPlus />
        Apply workflow
      </button>
      {open && (
        <dialog
          ref={dialog}
          onClose={() => setOpen(false)}
          className="workflow"
          aria-labelledby="workflow-title"
        >
          <form
            autoComplete="off"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!title || title.length > 100 || duplicate || disabled) return;
              await apply(ticketWorkflow(title, source, plan));
              dialog.current?.close();
            }}
          >
            <h2 id="workflow-title">Apply workflow</h2>
            {tickets.size > 0 && (
              <select
                aria-label="Open Jira ticket"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              >
                <option value="">Custom task or ticket</option>
                {[...tickets].map(([url, key]) => (
                  <option key={url} value={url}>
                    {key} · {new URL(url).hostname}
                  </option>
                ))}
              </select>
            )}
            {!source && (
              <input
                aria-label="Task or ticket"
                placeholder="Task or ticket, e.g. NEX-123"
                maxLength={100}
                value={subject}
                onChange={(e) => {
                  setSource("");
                  setSubject(e.target.value);
                }}
                required
              />
            )}
            {duplicate && <p role="alert">A section with this name already exists.</p>}
            <ol>
              {plan && (
                <li>
                  Plan the change <small>Agent</small>
                </li>
              )}
              <li>
                Implement the change <small>Agent</small>
              </li>
              <li>
                Review the result <small>Me</small>
              </li>
            </ol>
            <label>
              <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />
              Include planning
            </label>
            <p>Use Run to start each agent step. The steps share one session.</p>
            <div>
              <button type="button" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button className="primary" disabled={!title || title.length > 100 || duplicate || disabled}>
                Add {plan ? 3 : 2} tasks
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

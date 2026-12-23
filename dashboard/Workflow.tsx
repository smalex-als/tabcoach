import { useEffect, useRef, useState } from "react";
import { ListPlus, Pencil } from "lucide-react";
import type { Page } from "./browser.ts";
import { jiraTicket } from "./context.ts";
import { parseWorkflow, ticketWorkflow, type Task } from "./taskModel.ts";

type Template = { file: string; text?: string; error?: string };
async function workflowRequest(request: Record<string, string>) {
  const result = await chrome.runtime.sendMessage({ type: "tabcoach:agent", request });
  if (!result?.ok) throw new Error(result?.error || "Cannot reach the local server.");
  return result as { workflows: Template[] };
}
function inspect(text: string) {
  try {
    return { ...parseWorkflow(text), error: "" };
  } catch (e) {
    return { name: "", steps: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export function Workflow({
  tabs,
  disabled,
  apply,
}: {
  tabs: Page[];
  disabled: boolean;
  apply: (tasks: Task[]) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const [selection, setSource] = useState<string>();
  const [subject, setSubject] = useState("");
  const [plan, setPlan] = useState(true);
  const [files, setFiles] = useState<Template[]>([]);
  const [file, setFile] = useState("");
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    async function load() {
      try {
        let items: Template[];
        try {
          items = (await workflowRequest({ action: "workflows" })).workflows;
          if (!Array.isArray(items)) throw new Error("Update the local server.");
        } catch {
          if (!active) return;
          setOffline(true);
          const response = await fetch(chrome.runtime.getURL("workflows/feature.md"));
          if (!response.ok) throw new Error("Cannot load the default workflow.");
          items = [{ file: "feature.md", text: await response.text() }];
        }
        if (!active) return;
        setFiles(items);
        setFile(items.find((w) => w.file === "feature.md")?.file ?? items[0]?.file ?? "");
      } catch (e) {
        if (active) setError(String(e));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [open]);
  const current = files.find((item) => item.file === file);
  const template = inspect(draft ?? current?.text ?? "");
  const steps = template.steps.filter((step) => plan || step.role !== "plan");
  function discard() {
    return draft === undefined || draft === current?.text || confirm("Discard unsaved prompt changes?");
  }
  async function save() {
    if (draft === undefined || current?.text === undefined || saving || template.error) return;
    setSaving(true);
    setError("");
    try {
      await workflowRequest({ action: "saveWorkflow", file, text: draft, previous: current.text });
      setFiles(files.map((item) => (item.file === file ? { file, text: draft } : item)));
      setDraft(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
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
  return (
    <>
      <button
        className="outline workflow-button"
        disabled={disabled}
        onClick={() => {
          setSource(undefined);
          setSubject("");
          setPlan(true);
          setFiles([]);
          setFile("");
          setDraft(undefined);
          setLoading(true);
          setOffline(false);
          setError("");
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
          onCancel={(e) => {
            if (saving || !discard()) e.preventDefault();
          }}
          className="workflow"
          data-editing={draft !== undefined}
          aria-labelledby="workflow-title"
        >
          <form
            autoComplete="off"
            onSubmit={async (e) => {
              e.preventDefault();
              if (draft !== undefined) {
                await save();
                return;
              }
              if (!steps.length || loading) return;
              if (!title || title.length > 100 || disabled) return;
              if (await apply(ticketWorkflow(title, source, steps).tasks)) dialog.current?.close();
              else setError("Could not apply the workflow. Close this dialog to see the error.");
            }}
          >
            <h2 id="workflow-title">{draft !== undefined ? "Edit prompts" : "Apply workflow"}</h2>
            {error && <p role="alert">{error}</p>}
            {loading ? (
              <p>Loading workflows…</p>
            ) : draft !== undefined ? (
              <>
                <p className="workflow-file">~/.tabcoach/workflows/{file}</p>
                <textarea
                  aria-label="Workflow Markdown"
                  spellCheck={false}
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <p>
                  Use [plan] for optional planning, [agent] for the shared agent and [me] for manual steps.
                  Changes apply to future tasks in all spaces.
                </p>
                {template.error && <p role="alert">{template.error}</p>}
                <div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      if (discard()) {
                        setDraft(undefined);
                        setError("");
                      }
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="primary"
                    disabled={saving || !!template.error || draft === current?.text}
                  >
                    Save prompts
                  </button>
                </div>
              </>
            ) : !current ? (
              <p>No templates found in ~/.tabcoach/workflows/.</p>
            ) : (
              <>
                <div className="workflow-picker">
                  <select
                    aria-label="Workflow template"
                    value={file}
                    onChange={(e) => {
                      setFile(e.target.value);
                      setPlan(true);
                      setError("");
                    }}
                  >
                    {files.map((item) => (
                      <option key={item.file} value={item.file}>
                        {inspect(item.text ?? "").name || item.file}
                      </option>
                    ))}
                  </select>
                  {!offline && current.text !== undefined && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(current.text);
                        setError("");
                      }}
                    >
                      <Pencil size={15} />
                      Edit prompts
                    </button>
                  )}
                </div>
                {offline && (
                  <p>Using the built-in template. Connect to the local server to edit workflows.</p>
                )}
                {(current.error || template.error) && <p role="alert">{current.error || template.error}</p>}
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
                <ol>
                  {steps.map((step, i) => (
                    <li key={i} title={step.prompt}>
                      {step.title} <small>{step.role === "me" ? "Me" : "Agent"}</small>
                    </li>
                  ))}
                </ol>
                {template.steps.some((s) => s.role === "plan") && (
                  <label>
                    <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />
                    Include planning
                  </label>
                )}
                {steps.some((s) => s.role !== "me") && (
                  <p>Use Run to start each agent step. The steps share one session.</p>
                )}
                <div>
                  <button type="button" onClick={() => dialog.current?.close()}>
                    Cancel
                  </button>
                  <button
                    className="primary"
                    disabled={!steps.length || !title || title.length > 100 || disabled}
                  >
                    Add {steps.length} {steps.length === 1 ? "task" : "tasks"}
                  </button>
                </div>
              </>
            )}
          </form>
        </dialog>
      )}
    </>
  );
}

export type Task = {
  id: string;
  title: string;
  description: string;
  done: boolean;
  completedAt?: number;
  run?: { id: string; sessionId: string };
  assignee: string;
  agentSeed?: string;
  source?: string;
};
export type Board = { revision: string; tasks: Task[] };

export function newTask(): Task {
  return { id: crypto.randomUUID(), title: "", description: "", done: false, assignee: "me" };
}

export function toggleTask(task: Task): Task {
  return { ...task, done: !task.done, completedAt: task.done ? undefined : Date.now() };
}

export function newAgentProfile(value: string) {
  if (value === "new:claude") return "claude";
  return value === "new" ? "codex" : value === "new:codex2" ? "codex2" : undefined;
}

export function readBoard(value: unknown): Board {
  if (value === undefined) return { revision: "", tasks: [] };
  const invalid = new Error("Cannot read saved tasks. Stored data was left untouched.");
  const ids = new Set<string>();
  function check(item: { id: string; title: string; agentSeed?: string }) {
    if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id) ||
        typeof item.title !== "string" || !item.title.trim() ||
        (item.agentSeed !== undefined && typeof item.agentSeed !== "string")) throw invalid;
    ids.add(item.id);
  }
  const board = value as Board & { sections?: unknown };
  if (typeof board?.revision !== "string") throw invalid;
  let tasks = board.tasks;
  // Resolve legacy assignments once, without writing anything until the next save.
  if (board.sections !== undefined) {
    if (!Array.isArray(board.sections) || tasks !== undefined) throw invalid;
    tasks = board.sections.flatMap((section) => {
      check(section);
      if (typeof section.assignee !== "string" || !Array.isArray(section.tasks)) throw invalid;
      return section.tasks.map((task: Task) => {
        if (!task) throw invalid;
        const copy = { ...task };
        if (section.title !== "Tasks") copy.source = section.title;
        if (task.assignee === null) {
          copy.assignee = section.assignee;
          if (newAgentProfile(copy.assignee))
            copy.agentSeed = section.agentSeed ?? (section.id === "default" ? board.revision : section.id);
        }
        return copy;
      });
    });
  }
  if (!Array.isArray(tasks)) throw invalid;
  for (const task of tasks) {
    check(task);
    if (typeof task.description !== "string" || typeof task.done !== "boolean" ||
        (task.completedAt !== undefined && !Number.isFinite(task.completedAt)) ||
        typeof task.assignee !== "string" || !task.assignee ||
        (task.source !== undefined && typeof task.source !== "string") ||
        (task.run !== undefined && (typeof task.run?.id !== "string" || typeof task.run?.sessionId !== "string")))
      throw invalid;
  }
  return { revision: board.revision, tasks };
}

export function taskCount(board: Board) {
  return board.tasks.filter((task) => !task.done).length;
}

export function moveTask(tasks: Task[], id: string, target?: string, after = false) {
  const task = tasks.find((t) => t.id === id);
  if (!task || task.done || target === id) return tasks;
  const items = tasks.filter((t) => t.id !== id);
  const index = target ? items.findIndex((t) => t.id === target && !t.done) : items.length;
  if (index < 0) return tasks;
  items.splice(index + Number(!!target && after), 0, task);
  return items;
}

export function bindAgent(tasks: Task[], task: Task, sessionId: string) {
  const { id, agentSeed, assignee } = task;
  for (const item of tasks) {
    if (item.id === id || (agentSeed && item.agentSeed === agentSeed && item.assignee === assignee))
      item.assignee = sessionId;
  }
}

export type WorkflowStep = { role: "plan" | "agent" | "me"; title: string; prompt: string };

export function parseWorkflow(markdown: string) {
  const lines = markdown
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  const name = lines
    .shift()
    ?.match(/^#\s+(.+)/)?.[1]
    ?.trim();
  if (!name) throw new Error("Start the file with # Workflow name.");
  const steps: WorkflowStep[] = [];
  let body: string[] = [];
  let fence = "";
  for (const line of lines) {
    const heading = !fence && line.match(/^##\s+\[([^\]]*)\]\s*(.*)$/);
    if (heading) {
      const role = heading[1];
      const title = heading[2]?.trim();
      if (role !== "plan" && role !== "agent" && role !== "me")
        throw new Error("Use [plan], [agent] or [me] for each step.");
      if (!title || title.length > 240) throw new Error("Each step needs a title up to 240 characters.");
      if (steps.length) steps.at(-1)!.prompt = body.join("\n").trim();
      body = [];
      steps.push({ role, title, prompt: "" });
    } else {
      if (!steps.length && line.trim())
        throw new Error("Add a step heading such as ## [agent] Implement the change.");
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (marker) fence = fence ? (line.trim() === fence ? "" : fence) : marker;
      body.push(line);
    }
  }
  if (!steps.length) throw new Error("Add at least one step.");
  steps.at(-1)!.prompt = body.join("\n").trim();
  return { name, steps };
}

export function ticketWorkflow(subject: string, url: string, steps: WorkflowStep[]) {
  const title = subject.trim();
  if (!title || title.length > 100) throw new Error("Enter a task or ticket name (up to 100 characters).");
  if (!steps.length) throw new Error("Select at least one step.");
  const target = url ? title + " · " + url : title;
  const agentSeed = crypto.randomUUID();
  const tasks = steps.map(({ role, title: label, prompt }) => ({
    id: crypto.randomUUID(),
    title: label,
    done: false,
    source: title,
    assignee: role === "me" ? "me" : "new",
    agentSeed: role === "me" ? undefined : agentSeed,
    description: [target, prompt].filter(Boolean).join("\n"),
  }));
  return { title, tasks };
}

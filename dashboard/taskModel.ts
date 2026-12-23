export type Task = {
  id: string;
  title: string;
  description: string;
  done: boolean;
  run?: { id: string; sessionId: string };
  // null follows the current section. Other values are "me", "new", "new:codex2" or a saved session ID.
  assignee: string | null;
  agentSeed?: string;
};
export type TaskSection = {
  id: string;
  title: string;
  assignee: string;
  agentSeed?: string;
  tasks: Task[];
};
export type Board = { revision: string; sections: TaskSection[] };

export function readBoard(value: unknown): Board {
  if (value === undefined)
    return { revision: "", sections: [{ id: "default", title: "Tasks", assignee: "me", tasks: [] }] };
  const board = value as Board;
  const ids = new Set<string>();
  function valid(item: Task | TaskSection) {
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id ||
      ids.has(item.id) ||
      typeof item.title !== "string" ||
      !item.title.trim()
    )
      return false;
    ids.add(item.id);
    return true;
  }
  if (
    typeof board?.revision !== "string" ||
    !Array.isArray(board.sections) ||
    !board.sections.every(
      (section: TaskSection) =>
        valid(section) &&
        typeof section.assignee === "string" &&
        Array.isArray(section.tasks) &&
        section.tasks.every(
          (task: Task) =>
            valid(task) &&
            typeof task.description === "string" &&
            typeof task.done === "boolean" &&
            (task.run === undefined ||
              (typeof task.run?.id === "string" && typeof task.run?.sessionId === "string")) &&
            (task.assignee === null || typeof task.assignee === "string"),
        ),
    )
  )
    throw new Error("Cannot read saved tasks. Stored data was left untouched.");
  return board;
}

export function taskCount(board: Board) {
  return board.sections.reduce((total, s) => total + s.tasks.filter((t) => !t.done).length, 0);
}

export function newAgentProfile(value: string) {
  return value === "new" ? "codex" : value === "new:codex2" ? "codex2" : undefined;
}

export function assignment(section: TaskSection, task: Task) {
  const value = task.assignee ?? section.assignee;
  // A new agent for a section will be shared, a task override gets its own.
  return newAgentProfile(value) ? { value, owner: task.assignee === null ? section.id : task.id } : { value };
}

export function moveTask(sections: TaskSection[], id: string, to: string, target?: string, after = false) {
  const destination = sections.find((s) => s.id === to);
  const task = sections.flatMap((s) => s.tasks).find((t) => t.id === id);
  if (!destination || !task || task.done || target === id) return sections;
  const items = destination.tasks.filter((t) => t.id !== id);
  const index = target ? items.findIndex((t) => t.id === target && !t.done) : items.length;
  if (index < 0) return sections;
  items.splice(index + Number(!!target && after), 0, task);
  return sections.map((s) =>
    s === destination ? { ...s, tasks: items } : { ...s, tasks: s.tasks.filter((t) => t.id !== id) },
  );
}

export function ticketWorkflow(subject: string, url: string, plan: boolean): TaskSection {
  const title = subject.trim();
  if (!title || title.length > 100) throw new Error("Enter a task or ticket name (up to 100 characters).");
  const target = url ? title + " · " + url : title;
  function step(label: string, description: string, assignee: Task["assignee"] = null): Task {
    return { id: crypto.randomUUID(), title: label, description, done: false, assignee };
  }
  const tasks: Task[] = [];
  if (plan)
    tasks.push(
      step("Plan the change", target + "\nPropose a short plan and stop. Leave the code unchanged."),
    );
  tasks.push(
    step(
      "Implement the change",
      target + "\nImplement and verify the change. Report the result and any remaining risks.",
    ),
    step("Review the result", target, "me"),
  );
  return { id: crypto.randomUUID(), title, assignee: "new", tasks };
}

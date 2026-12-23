import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { readBoard, taskCount, moveTask, newTask, bindAgent, newAgentProfile } = await tsImport(
  "../dashboard/taskModel.ts",
  import.meta.url,
);
function example() {
  const task = (id, assignee = null) => ({ id, title: id, done: false, description: "", assignee });
  return readBoard({
    revision: "r1",
    sections: [
      {
        id: "a",
        title: "API",
        assignee: "backend",
        tasks: [task("design"), task("test", "me"), { ...task("closed"), done: true }],
      },
      { id: "b", title: "Review", assignee: "new", tasks: [] },
    ],
  });
}

test("each space starts with an independent checklist assigned to Me", () => {
  const first = readBoard(undefined);
  assert.equal(newTask().assignee, "me");
  first.tasks.push(...example().tasks);
  assert.equal(taskCount(first), 2);
  assert.equal(taskCount(readBoard(undefined)), 0);
});

test("legacy tasks retain order, assignments, completion and run IDs in one list", () => {
  const run = { id: "run", sessionId: "backend" };
  const task = { ...newTask(), title: "Work", assignee: null, run };
  const legacy = { revision: "r", sections: [
    { id: "a", title: "API", assignee: "backend", tasks: [task] },
    { id: "b", title: "UI", assignee: "new:codex2", agentSeed: "seed", tasks: [
      { ...task, id: "2", run: undefined }, { ...task, id: "3", assignee: "me", done: true },
    ] },
  ] };
  const board = readBoard(legacy);
  assert.deepEqual(board.tasks.map(t => t.assignee), ["backend", "new:codex2", "me"]);
  assert.deepEqual(board.tasks[0].run, run);
  assert.equal(board.tasks[1].agentSeed, "seed");
  assert.equal(board.tasks[2].done, true);
  assert.equal(task.assignee, null);
  assert.deepEqual(readBoard(board), board);
  assert.deepEqual(readBoard({ revision: "", sections: [] }).tasks, []);
});

test("moving tasks preserves assignments and skips completed or stale targets", () => {
  const { tasks } = example();
  const moved = moveTask(tasks, "test", "design");
  assert.deepEqual(moved.map(t => t.id), ["test", "design", "closed"]);
  assert.deepEqual(moved.map(t => t.assignee), ["me", "backend", "backend"]);
  assert.deepEqual(moveTask(tasks, "design", "test", true), moved);
  assert.equal(moveTask(tasks, "closed"), tasks);
  assert.equal(moveTask(tasks, "design", "missing"), tasks);
  assert.equal(moveTask(tasks, "design", "closed"), tasks);
  assert.deepEqual(tasks, example().tasks);
});

test("invalid stored tasks or duplicate IDs cannot overwrite a checklist", () => {
  const board = example();
  board.tasks.push(board.tasks[0]);
  assert.throws(() => readBoard(board), /untouched/);
  assert.throws(() => readBoard(null), /untouched/);
  assert.throws(() => readBoard({ revision: "x", sections: [{}] }), /untouched/);
  assert.throws(() => readBoard({ revision: "x", tasks: [null] }), /untouched/);
});

test("a workflow shares a fresh agent for planning and implementation and reserves review for me", async () => {
  const { ticketWorkflow, parseWorkflow } = await tsImport("../dashboard/taskModel.ts", import.meta.url);
  const url = "https://demo.atlassian.net/browse/DEV-42";
  const { steps } = parseWorkflow(
    await readFile(new URL("../extension/workflows/feature.md", import.meta.url), "utf8"),
  );
  const first = ticketWorkflow("DEV-42", url, steps);
  const next = ticketWorkflow(
    "Fix search",
    "",
    steps.filter((s) => s.role !== "plan"),
  );
  const board = readBoard({ revision: "workflow", tasks: [...first.tasks, ...next.tasks] });
  assert.equal(taskCount(board), 5);
  assert.deepEqual(first.tasks.map(t => t.assignee), ["new", "new", "me"]);
  assert.ok(first.tasks.every(t => !t.run && t.description.includes(url)));
  assert.deepEqual(next.tasks.map(t => t.title), ["Implement the change", "Review the result"]);
  assert.ok(next.tasks[0].description.includes("Fix search"));
  bindAgent(board.tasks, first.tasks[0], "developer");
  assert.deepEqual(board.tasks.map(t => t.assignee), ["developer", "developer", "me", "new", "me"]);
  assert.throws(() => ticketWorkflow("  ", "", steps), /Enter/);
});

test("manual tasks receive independent agents", () => {
  const tasks = [newTask(), newTask()].map(t => ({ ...t, assignee: "new:codex2" }));
  bindAgent(tasks, tasks[0], "worker");
  assert.deepEqual(tasks.map(t => t.assignee), ["worker", "new:codex2"]);
  assert.equal(newAgentProfile("new:codex2"), "codex2");
  assert.equal(newAgentProfile("new"), "codex");
  assert.equal(newAgentProfile("saved-session"), undefined);
});

test("only checking a task sets its completion date and restoring it clears that date", async () => {
  const { toggleTask } = await tsImport("../dashboard/taskModel.ts", import.meta.url);
  const task = { ...newTask(), title: "Review", run: { id: "r", sessionId: "s" } };
  const done = toggleTask(task);
  assert.equal(done.done, true);
  assert.ok(Number.isFinite(done.completedAt));
  assert.equal(toggleTask(done).completedAt, undefined);
  assert.deepEqual(done.run, task.run);
  assert.equal(task.completedAt, undefined);
});

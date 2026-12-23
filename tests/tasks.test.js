import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { readBoard, taskCount, moveTask, assignment, newAgentProfile } = await tsImport(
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
  assert.equal(first.sections[0].assignee, "me");
  first.sections.push(...example().sections);
  assert.equal(taskCount(first), 2);
  assert.equal(taskCount(readBoard(undefined)), 0);
});

test("moves inherit the destination agent and retain explicit choices", () => {
  const { sections } = example();
  const [design, testTask] = sections[0].tasks;
  assert.deepEqual(assignment(sections[0], design), { value: "backend" });
  const next = moveTask(moveTask(sections, "design", "b"), "test", "b", "design", true);
  assert.deepEqual(next[1].tasks, [design, testTask]);
  assert.deepEqual(assignment(next[1], design), { value: "new", owner: "b" });
  assert.deepEqual(assignment(next[1], testTask), { value: "me" });
  assert.deepEqual(assignment(next[1], { ...testTask, assignee: "new" }), { value: "new", owner: "test" });
  assert.deepEqual(assignment(next[1], { ...testTask, assignee: "backend" }), { value: "backend" });
  assert.deepEqual(sections, example().sections);
});

test("reordering skips completed tasks and rejects stale drag targets", () => {
  const { sections } = example();
  assert.deepEqual(
    moveTask(sections, "test", "a", "design")[0].tasks.map((t) => t.id),
    ["test", "design", "closed"],
  );
  assert.deepEqual(
    moveTask(sections, "design", "a", "test", true)[0].tasks.map((t) => t.id),
    ["test", "design", "closed"],
  );
  assert.equal(moveTask(sections, "closed", "b"), sections);
  assert.equal(moveTask(sections, "design", "a", "missing"), sections);
  assert.equal(moveTask(sections, "design", "deleted"), sections);
});

test("invalid stored tasks or duplicate IDs cannot overwrite a checklist", () => {
  const board = example();
  board.sections[1].tasks.push(board.sections[0].tasks[0]);
  assert.throws(() => readBoard(board), /untouched/);
  assert.throws(() => readBoard(null), /untouched/);
  assert.throws(() => readBoard({ revision: "x", sections: [{}] }), /untouched/);
});

test("a workflow shares a fresh agent for planning and implementation and reserves review for me", async () => {
  const { ticketWorkflow } = await tsImport("../dashboard/taskModel.ts", import.meta.url);
  const url = "https://demo.atlassian.net/browse/DEV-42";
  const section = ticketWorkflow("DEV-42", url, true);
  const next = ticketWorkflow("Fix search", "", false);
  const board = readBoard({ revision: "workflow", sections: [section, next] });
  assert.equal(taskCount(board), 5);
  assert.deepEqual(
    section.tasks.map((t) => assignment(section, t)),
    [{ value: "new", owner: section.id }, { value: "new", owner: section.id }, { value: "me" }],
  );
  assert.ok(section.tasks.every((t) => !t.run && t.description.includes(url)));
  assert.deepEqual(
    next.tasks.map((t) => t.title),
    ["Implement the change", "Review the result"],
  );
  assert.ok(next.tasks[0].description.includes("Fix search"));
  section.assignee = "developer";
  assert.deepEqual(
    section.tasks.map((t) => assignment(section, t).value),
    ["developer", "developer", "me"],
  );
  assert.throws(() => ticketWorkflow("  ", "", true), /Enter/);
});

test("codex2 can be shared by a section or chosen for an individual task", () => {
  const [section] = example().sections;
  section.assignee = "new:codex2";
  const [task] = section.tasks;
  assert.deepEqual(assignment(section, task), { value: "new:codex2", owner: section.id });
  task.assignee = "new:codex2";
  assert.deepEqual(assignment(section, task), { value: "new:codex2", owner: task.id });
  assert.equal(newAgentProfile("new:codex2"), "codex2");
  assert.equal(newAgentProfile("new"), "codex");
  assert.equal(newAgentProfile("saved-session"), undefined);
});

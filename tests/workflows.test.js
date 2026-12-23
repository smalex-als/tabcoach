import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tsImport } from "tsx/esm/api";

const { agentAction } = await tsImport("../src/agents.ts", import.meta.url);
const { parseWorkflow, ticketWorkflow } = await tsImport("../dashboard/taskModel.ts", import.meta.url);

test("Markdown prompts retain paragraphs and code, and validate step roles", () => {
  const { name, steps } = parseWorkflow(
    "# My template\r\n\r\n## [agent] Test\r\n\r\nCheck these\r\n\r\n~~~\r\n## [me] Example\r\n~~~\r\n## [me] Check",
  );
  assert.equal(name, "My template");
  assert.deepEqual(steps, [
    { role: "agent", title: "Test", prompt: "Check these\n\n~~~\n## [me] Example\n~~~" },
    { role: "me", title: "Check", prompt: "" },
  ]);
  assert.throws(() => parseWorkflow("# Empty"), /step/);
  assert.throws(() => parseWorkflow("# Demo\n## [invalid] Test"), /agent/);
});

test("local templates are seeded once, edited safely and copied into independent tasks", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "tc-workflows-"));
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  t.after(async () => {
    process.env.HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });
  const folder = join(home, ".tabcoach", "workflows");
  const list = async () => (await agentAction({ action: "workflows" })).workflows;
  const files = await list();
  assert.deepEqual(
    files.map((f) => f.file),
    ["bugfix.md", "code-review.md", "feature.md", "research.md"],
  );
  for (const item of files) assert.ok(parseWorkflow(item.text).steps.length);
  const { file, text: previous } = files[2];
  const original = ticketWorkflow("Demo", "", parseWorkflow(previous).steps);
  const text = previous.replace("Implement and verify the change.", "Измени код.");
  const save = { action: "saveWorkflow", file, text, previous };
  await agentAction(save);
  assert.equal(await readFile(join(folder, file), "utf8"), text);
  await assert.rejects(agentAction(save), /changed on disk/);
  const updated = ticketWorkflow("Demo", "", parseWorkflow((await list())[2].text).steps);
  assert.match(updated.tasks[1].description, /Измени код/);
  assert.doesNotMatch(original.tasks[1].description, /Измени код/);
  await writeFile(join(folder, "Мой шаблон.md"), text);
  await rm(join(folder, "bugfix.md"));
  assert.ok((await list()).some((w) => w.file === "Мой шаблон.md"));
  assert.ok(!(await list()).some((w) => w.file === "bugfix.md"));
  await assert.rejects(agentAction({ ...save, file: "../outside.md" }), /Invalid/);
  const outside = join(home, "outside.md");
  await writeFile(outside, previous);
  await symlink(outside, join(folder, "linked.md"));
  assert.ok(!(await list()).some((w) => w.file === "linked.md"));
  await assert.rejects(agentAction({ ...save, file: "linked.md" }));
  assert.equal(await readFile(outside, "utf8"), previous);
});

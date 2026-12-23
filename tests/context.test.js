import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { renderContext } = await tsImport("../src/jira.ts", import.meta.url);
const { collectContext, jiraTicket } = await tsImport("../dashboard/context.ts", import.meta.url);
const { projectDirectory, saveContext } = await tsImport("../src/agents.ts", import.meta.url);

test("Jira issue and board links resolve to the same issue without tracking parameters", () => {
  const direct = jiraTicket("https://project.atlassian.net/browse/DEV-42?token=private");
  assert.equal(direct.url, "https://project.atlassian.net/browse/DEV-42");
  assert.deepEqual(direct, jiraTicket("https://project.atlassian.net/boards/7?selectedIssue=DEV-42"));
  assert.equal(jiraTicket("https://project.atlassian.net/boards/7"), undefined);
  assert.equal(jiraTicket("https://jira.example.org/jira/browse/DEV-42").origin, undefined);
});

test("context includes scoped notes, resources and unique tickets, with optional Jira access", async (t) => {
  let allowed = false;
  globalThis.chrome = {
    storage: { local: { get: async () => ({ "space.notes.A": "Plan A", "space.notes.B": "Private B" }) } },
    permissions: { contains: async () => allowed },
    scripting: {
      executeScript: async ({ target }) => {
        assert.equal(target.tabId, 1);
        return [{ result: { summary: "New summary", status: "In progress", description: "Ticket details" } }];
      },
    },
  };
  t.after(() => delete globalThis.chrome);
  const ticket = { id: 1, title: "Fallback", url: "https://jira.atlassian.net/browse/DEV-42?token=private" };
  const tabs = [
    ticket,
    ticket,
    { ...ticket, id: 3, incognito: true, url: "https://private.test" },
    { title: "Other", url: "https://test.example/docs?q=private#secret" },
  ];
  const resources = [{ title: "Project", url: "https://user:password@example.test/project" }];
  const plain = await renderContext(await collectContext("A", tabs, resources), async () => []);
  assert.match(plain, /Plan A/);
  assert.match(plain, /Project — https:\/\/example.test\/project/);
  assert.match(plain, /Other — https:\/\/test.example\/docs/);
  assert.equal(plain.match(/### DEV-42 — Fallback/g).length, 1);
  assert.doesNotMatch(plain, /private|secret|password|Ticket details/i);
  allowed = true;
  const full = await renderContext(await collectContext("A", tabs, resources), async () => []);
  assert.match(full, /Ticket details/);
  assert.match(full, /In progress/);
  assert.match(full, /New summary/);
});

test("context files stay separate, refresh atomically and never replace other files", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "tc-context-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = await projectDirectory(join(root, "new", "nested"));
  const task = { directory, title: "One", id: randomUUID() };
  const path = join(directory, ".tabcoach", task.id + ".md");
  const other = { ...task, id: randomUUID() };
  await saveContext(task, "before");
  await saveContext(other, "untouched");
  await saveContext(task, "after");
  assert.match(await readFile(path, "utf8"), /after/);
  assert.match(await readFile(join(directory, ".tabcoach", other.id + ".md"), "utf8"), /untouched/);
  await writeFile(path, "unrelated project file");
  await assert.rejects(saveContext(task, "overwrite"), /different file/);
  assert.equal(await readFile(path, "utf8"), "unrelated project file");
  await symlink(root, join(root, ".tabcoach"));
  await assert.rejects(saveContext({ ...task, directory: root }, "overwrite"), /symbolic link/);
});

test("TWG single and batch results support Jira document format and partial failures", async () => {
  const { parseIssues } = await tsImport("../src/jira.ts", import.meta.url);
  const issue = {
    key: "TEST-1",
    summary: "Summary",
    status: { name: "Review" },
    description: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hello " },
            { type: "text", text: "world" },
          ],
        },
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "text", text: "Check this" }] }],
        },
      ],
    },
  };
  assert.deepEqual(parseIssues({ data: [issue] }), [issue]);
  const issues = parseIssues({ data: { items: [{ ok: true, data: issue }, { ok: false }] } });
  const tickets = ["TEST-1", "TEST-2"].map((key) => ({
    key,
    summary: "Fallback",
    url: "https://one.atlassian.net/browse/" + key,
    description: "Page description",
  }));
  const context = await renderContext({ name: "Test", tickets, body: "Other" }, async () => issues);
  assert.match(context, /TEST-1 — Summary/);
  assert.match(context, /Status: Review/);
  assert.match(context, /Hello world\n- Check this/);
  assert.match(context, /TEST-2 — Fallback[^]*Page description/);
});

test("TWG batches keys by site, skips unrelated origins and keeps links after a CLI failure", async () => {
  const calls = [];
  const ticket = (key, site) => ({ key, summary: "Title", url: "https://" + site + "/browse/" + key });
  const tickets = [
    ...Array.from({ length: 21 }, (_, i) => ticket("ABC-" + i, "one.atlassian.net")),
    ticket("ABC-1", "two.atlassian.net"),
    ticket("ABC-2", "example.org"),
    ticket("ABC-3 --help", "one.atlassian.net"),
  ];
  const context = await renderContext({ name: "Space", tickets, body: "Notes" }, async (site, keys) => {
    calls.push([site, keys.length]);
    if (site === "two.atlassian.net") throw new Error("CLI failed");
    return [];
  });
  assert.deepEqual(calls, [
    ["one.atlassian.net", 20],
    ["one.atlassian.net", 1],
    ["two.atlassian.net", 1],
  ]);
  assert.match(context, /two.atlassian.net\/browse\/ABC-1/);
  assert.match(context, /Notes/);
});

test("agent context contains every saved note with its section and title", async (t) => {
  const notes = [
    { id: "1", section: "Notes", title: "Plan", body: "Next step" },
    { id: "2", section: "Contacts", title: "Owner", body: "Alex" },
  ];
  globalThis.chrome = { storage: { local: { get: async () => ({ "space.notes.A": notes }) } } };
  t.after(() => delete globalThis.chrome);
  const { body } = await collectContext("A", [], []);
  assert.match(body, /Notes \/ Plan\n\nNext step/);
  assert.match(body, /Contacts \/ Owner\n\nAlex/);
});

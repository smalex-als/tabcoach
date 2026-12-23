import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { tsImport } from "tsx/esm/api";

const { agentAction } = await tsImport("../src/agents.ts", import.meta.url);

for (const profile of ["codex", "codex2", "claude"]) {
  test(profile + " only opens marked links in new final answers from the registered session", async (t) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "tc-tabs-")));
    const previous = { HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.HOME = home;
    process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
    t.after(async () => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(home, { recursive: true, force: true });
    });
    const id = randomUUID(),
      space = randomUUID();
    const folder = join(home, ".tabcoach", "agents", space);
    await mkdir(folder, { recursive: true });
    const session = join(folder, id + ".json");
    const created = Date.parse("2026-01-01T00:01:00Z");
    const record = { id, directory: home, profile, created };
    await writeFile(session, JSON.stringify(record));
    const claude = profile === "claude";
    const root = claude
      ? join(home, ".claude", "projects", "demo")
      : join(home, profile === "codex2" ? ".codex-second" : ".codex", "sessions", "2025", "12", "31");
    await mkdir(root, { recursive: true });
    const path = join(root, (claude ? "" : "rollout-2025-12-31T19-01-00-") + id + ".jsonl");
    const poll = async (extra = {}) =>
      (
        await agentAction({
          action: "agentTabs",
          sessions: [{ id, space, since: created, ...extra }],
        })
      ).batches;
    const preview = (extra = {}) => agentAction({ action: "preview", space, id, ...extra });
    assert.deepEqual(await preview(), { reply: null });
    await assert.rejects(preview({ id: "../other" }), /Invalid session/);
    await assert.rejects(preview({ space: randomUUID() }), /ENOENT/);
    const url = "https://docs.example.org/api#methods";
    const marker = "TabCoach: open " + url;
    const answer = (text, patch = {}, top = {}) => {
      const message = {
        type: "message",
        role: "assistant",
        content: [{ type: claude ? "text" : "output_text", text }],
        ...patch,
      };
      const row = claude
        ? { type: "assistant", sessionId: id, message: { stop_reason: "end_turn", ...message } }
        : { type: "response_item", payload: { phase: "final_answer", ...message } };
      return JSON.stringify({ timestamp: new Date(created + 1000).toISOString(), ...row, ...top }) + "\n";
    };
    await writeFile(join(home, ".tabcoach", id + ".tabs.json"), JSON.stringify([url]));
    assert.deepEqual(await poll(), []);
    const ignored = [
      answer(marker, { role: "user" }),
      answer(marker, claude ? { stop_reason: "tool_use" } : { phase: "commentary" }),
      answer(marker, {}, claude ? { isSidechain: true } : { type: "event_msg" }),
      answer("Reference: " + url),
      answer("```\n" + marker + "\n```"),
      answer(marker, {}, { timestamp: new Date(created).toISOString() }),
    ];
    if (claude) ignored.push(answer(marker, {}, { sessionId: randomUUID() }));
    await writeFile(path, ignored.join(""));
    assert.deepEqual(await poll(), []);
    const valid = answer("Found it.\n" + marker + "\n" + marker);
    await writeFile(path, valid.slice(0, -4));
    assert.deepEqual(await poll(), []);
    await writeFile(path, ignored.join("") + valid);
    assert.deepEqual((await preview()).reply, {
      text: "Found it.\n" + marker + "\n" + marker,
      when: created + 1000,
      urls: [url],
    });
    const [batch] = await poll();
    assert.deepEqual(batch, { id, space, when: created + 1000, urls: [url] });
    assert.deepEqual(await poll({ since: batch.when }), []);
    assert.deepEqual(await poll({ space: randomUUID() }), []);
    await writeFile(
      path,
      valid +
        answer("A newer reply") +
        answer("Private input", { role: "user" }) +
        answer("In progress", claude ? { stop_reason: "tool_use" } : { phase: "commentary" }),
    );
    assert.deepEqual((await preview()).reply, { text: "A newer reply", when: created + 1000, urls: [] });
    assert.deepEqual(await poll(), [batch]);
    await assert.rejects(poll({ id: "../other" }), /Invalid session/);
    for (const bad of [
      "javascript:alert(1)",
      "file:///tmp/x",
      "https://user:pass@test.org",
      "https://localhost",
      "https://127.0.0.1",
      "https://[::1]",
      "http://docs.example.org",
    ]) {
      await writeFile(path, answer(marker + "\nTabCoach: open " + bad));
      assert.deepEqual(await poll(), []);
    }
    await writeFile(path, answer(Array.from({ length: 9 }, (_, i) => marker + i).join("\n")));
    assert.deepEqual(await poll(), []);
    await rm(path);
    await writeFile(join(home, "other"), valid);
    await symlink(join(home, "other"), path);
    assert.deepEqual(await poll(), []);
    await rm(path);
    await writeFile(path, valid);
    await writeFile(session, JSON.stringify({ ...record, removed: true }));
    await assert.rejects(preview(), /removed/);
    assert.deepEqual(await poll(), []);
  });
}

test("links follow a renamed space into its parked group without activating or duplicating tabs", async () => {
  const local = { "dashboard.project.Renamed": { name: "Renamed" }, "space.agents.Renamed": "space" };
  const calls = [];
  const chrome = {
    storage: { local: { get: async () => local } },
    windows: { get: async () => ({ type: "normal" }) },
    tabGroups: { query: async () => [{ id: 7, title: "Renamed", windowId: 2 }] },
    tabs: {
      query: async () => [{ url: "https://docs.test/a" }],
      create: async (opts) => {
        calls.push([opts.windowId, opts.active]);
        return { id: 5 };
      },
      group: async ({ groupId }) => calls.push(groupId),
      update: async (id, opts) => calls.push([id, opts.url, opts.active]),
    },
  };
  const context = vm.createContext({ chrome, recoverWorkspace: async () => ({ name: "Other", parked: 2 }) });
  vm.runInContext(await readFile(new URL("../extension/agent-tabs.js", import.meta.url), "utf8"), context);
  const urls = ["https://docs.test/a", "https://docs.test/b", "https://docs.test/b"];
  const target = { space: "space", home: 1 };
  assert.ok(await context.placeAgentTabs(target, urls));
  local["dashboard.project.Renamed"].archive = {};
  assert.equal(await context.placeAgentTabs(target, urls), false);
  assert.deepEqual(calls, [[2, false], 7, [5, urls[1], false]]);
});

for (const profile of ["codex", "codex2", "claude"]) {
  test(profile + " matches the first final answer to each run and ignores later conversations", async (t) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "tc-time-")));
    const previous = {
      HOME: process.env.HOME,
      CODEX_HOME: process.env.CODEX_HOME,
      CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    };
    process.env.HOME = home;
    process.env.CODEX_HOME = join(home, ".codex-second");
    process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
    t.after(async () => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(home, { recursive: true, force: true });
    });
    const space = randomUUID(),
      id = randomUUID();
    const folder = join(home, ".tabcoach", "agents", space);
    const claude = profile === "claude";
    const created = Date.parse("2026-01-01T00:01:00Z");
    const session = { id, profile: profile === "codex" ? undefined : profile, created, directory: home };
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, id + ".json"), JSON.stringify(session));
    const runs = [randomUUID(), randomUUID(), randomUUID()];
    for (const token of runs)
      await writeFile(
        join(folder, "run-" + token + ".json"),
        JSON.stringify({ sessionId: id, state: "review" }),
      );
    const root = claude
      ? join(home, ".claude", "projects", "demo")
      : join(home, profile === "codex" ? ".codex" : ".codex-second", "sessions", "2026", "01", "01");
    await mkdir(root, { recursive: true });
    const path = join(root, (claude ? "" : "rollout-2026-01-01-") + id + ".jsonl");
    const prompt = (token) => "Execute the user's task in .tabcoach/" + token + ".md in this project.";
    function message(n, role, text, final = true) {
      const timestamp = new Date(created + n * 1000).toISOString();
      const content = [{ type: claude ? "text" : role === "user" ? "input_text" : "output_text", text }];
      const msg = { type: "message", role, content };
      return JSON.stringify(
        claude
          ? {
              timestamp,
              type: role,
              sessionId: id,
              message: { ...msg, stop_reason: final ? "end_turn" : "tool_use" },
            }
          : {
              timestamp,
              type: "response_item",
              payload: { ...msg, phase: final ? "final_answer" : "commentary" },
            },
      );
    }
    const lines = [
      message(1, "user", prompt(runs[0])),
      message(2, "assistant", "progress", false),
      message(3, "assistant", "Which project?"),
      message(4, "user", "The first one"),
      message(5, "assistant", "Follow-up"),
      message(6, "user", prompt(runs[1])),
      message(7, "assistant", "Result"),
      message(8, "user", prompt(runs[2])),
      message(9, "user", "Different question"),
      message(10, "assistant", "Unrelated answer"),
    ];
    await writeFile(path, lines.join("\n"));
    const check = () => agentAction({ action: "runs", space, runIds: runs });
    const { timings } = await check();
    assert.equal(timings[runs[0]].startedAt, created + 1000);
    assert.equal(timings[runs[0]].repliedAt, created + 3000);
    assert.equal(timings[runs[1]].repliedAt, created + 7000);
    assert.equal(timings[runs[2]].repliedAt, undefined);
    await rm(path);
    assert.deepEqual((await check()).timings, timings);
  });
}

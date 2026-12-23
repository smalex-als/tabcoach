import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { agentAction, agentRequestAllowed, projectDirectory } = await tsImport(
  "../src/agents.ts",
  import.meta.url,
);

test("the agent endpoint accepts local extension JSON requests only", () => {
  const request = {
    socket: { remoteAddress: "127.0.0.1" },
    headers: {
      origin: "chrome-extension://" + "a".repeat(32),
      "content-type": "application/json",
    },
  };
  assert.ok(agentRequestAllowed(request));
  assert.ok(!agentRequestAllowed({ ...request, socket: { remoteAddress: "192.0.2.1" } }));
  assert.ok(
    !agentRequestAllowed({ ...request, headers: { ...request.headers, origin: "https://example.org" } }),
  );
  assert.ok(
    !agentRequestAllowed({ ...request, headers: { ...request.headers, "content-type": "text/plain" } }),
  );
});

test("session IDs and project paths are validated before launching Codex", async () => {
  await assert.rejects(projectDirectory("project"), /absolute/);
  await assert.rejects(projectDirectory("/tmp/\n"), /Invalid/);
  await assert.rejects(projectDirectory(process.execPath), /not found/);
  await assert.rejects(agentAction({ action: "list", space: "../outside" }), /Invalid space/);
  await assert.rejects(agentAction({ action: "open", space: randomUUID(), id: "../other" }), /Invalid agent/);
});

test("creating sessions preserves previous IDs and isolates spaces sharing the same folder", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "tabcoach-test-")));
  const previous = { HOME: process.env.HOME, PATH: process.env.PATH };
  t.after(async () => {
    Object.assign(process.env, previous);
    await rm(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  process.env.PATH = home;
  const script = `#!${process.execPath}
const thread = {id:require("node:crypto").randomUUID()};
require("node:fs").writeFileSync(thread.id + ".home",process.env.CODEX_HOME);
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,id,params}=JSON.parse(line);
 if(method==="initialized")return;
 if(method==="thread/name/set" && params.threadId!==thread.id)process.exit(1);
 console.log(JSON.stringify({id,result:method==="thread/start"?{thread}:{}}));
});
`;
  await writeFile(join(home, "codex"), script, { mode: 0o700 });
  const space = randomUUID();
  const other = randomUUID();
  const create = (title) => agentAction({ action: "create", space, title, directory: "~" });
  const a = await create("Design");
  const b = await agentAction({ action: "create", space, title: "Tests", directory: "~", profile: "codex2" });
  assert.equal(a.session.profile, "codex");
  assert.equal(b.session.profile, "codex2");
  for (const [result, dir] of [[a, ".codex"], [b, ".codex-second"]]) {
    assert.equal(await readFile(join(home, result.session.id + ".home"), "utf8"), join(home, dir));
  }
  await assert.rejects(agentAction({ action: "create", space, profile: "/tmp" }), /Invalid agent profile/);
  assert.notEqual(a.session.id, b.session.id);
  assert.equal(a.session.directory, home);
  assert.deepEqual((await agentAction({ action: "list", space })).sessions, [
    { ...b.session, status: "offline" },
    { ...a.session, status: "offline" },
  ]);
  assert.deepEqual((await agentAction({ action: "list", space: other })).sessions, []);
  await assert.rejects(agentAction({ action: "open", space: other, id: a.session.id }), /ENOENT/);
  const order = [a.session.id, b.session.id];
  await agentAction({ action: "reorder", space, order });
  await assert.rejects(agentAction({ action: "reorder", space, order: [order[0], order[0]] }), /changed/);
  await agentAction({ action: "rename", space, id: order[0], title: "Updated" });
  const list = async () => (await agentAction({ action: "list", space })).sessions;
  assert.deepEqual(
    (await list()).map((s) => s.title),
    ["Updated", "Tests"],
  );
  await agentAction({ action: "remove", space, id: order[0] });
  assert.deepEqual(
    (await list()).map((s) => s.title),
    ["Tests"],
  );
  await assert.rejects(agentAction({ action: "open", space, id: order[0] }), /removed/);
  const input = { action: "create", space, title: "Retry", directory: "~", requestId: randomUUID() };
  const [one, two] = await Promise.all([agentAction(input), agentAction(input)]);
  assert.equal(one.session.id, two.session.id);
  await assert.rejects(agentAction({ ...input, profile: "codex2" }), /changed profile/);
  assert.deepEqual(
    (await list()).map((s) => s.title),
    ["Retry", "Tests"],
  );
  await assert.rejects(agentAction({ action: "statuses", spaces: [space, "../invalid"] }), /Invalid spaces/);
  const third = await agentAction({ action: "create", space: other, title: "Other", directory: "~" });
  const log = join(home, "queries");
  await writeFile(
    join(home, "herdr"),
    `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(log)},"query ");
console.log(JSON.stringify({result:{agents:[
  {agent_session:{value:"${a.session.id}"},agent_status:"working"},
  {agent_session:{value:"${third.session.id}"},agent_status:"blocked"},
  {agent_session:{value:"${b.session.id}"},agent_status:"done"}
]}}));
`,
    { mode: 0o700 },
  );
  const { statuses } = await agentAction({ action: "statuses", spaces: [space, other, space] });
  assert.deepEqual(statuses[space].sort(), ["done", "stopped"]);
  assert.deepEqual(statuses[other], ["blocked"]);
  assert.equal(await readFile(log, "utf8"), "query ");
});

test("Herdr matches the saved thread or the unique TabCoach agent, never another task in the same folder", async () => {
  const { findAgent } = await tsImport("../src/herdr.ts", import.meta.url);
  const id = randomUUID();
  const name = "tc-" + id.replaceAll("-", "").slice(-28);
  const pending = { name, launch_pending: true, pane_id: "w1:p1" };
  const running = { name, agent: "codex", pane_id: "w1:p2", agent_status: "working" };
  const renamed = { ...running, name: "renamed", agent_session: { value: id } };
  const changed = { ...running, agent_session: { value: randomUUID() } };
  assert.equal(findAgent([pending], id), pending);
  assert.equal(findAgent([changed, running], id), running);
  assert.equal(findAgent([changed, renamed], id), renamed);
  assert.equal(findAgent([changed], id), undefined);
  assert.equal(findAgent([running], randomUUID()), undefined);
});

test("Herdr waits for the shell and retries only if no agent occupies the pane", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tc-launch-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.PATH = dir;
  const log = join(dir, "log");
  await writeFile(
    join(dir, "herdr"),
    `#!${process.execPath}
const fs=require("node:fs");
const log=${JSON.stringify(log)};
const cmd=process.argv[3];
if(cmd==="start")fs.writeFileSync(log+".args",JSON.stringify(process.argv.slice(process.argv.indexOf("--")+1)));
fs.appendFileSync(log,cmd+" ");
const calls=fs.readFileSync(log,"utf8").trim().split(" ");
let result={};
if(cmd==="process-info")result.process_info={shell_pid:1,foreground_process_group_id:calls.length===1?2:1};
if(cmd==="list")result.agents=fs.existsSync(log+".busy")?[{pane_id:"p1",agent:"other"}]:[];
if(cmd==="start" && calls.filter(c=>c==="start").length===1)
console.log(JSON.stringify({error:{message:"Wait for shell prompt"}}));
else console.log(JSON.stringify({result}));
`,
    { mode: 0o700 },
  );
  const { startAgent } = await tsImport("../src/herdr.ts", import.meta.url);
  const session = { id: randomUUID(), title: "test", directory: dir };
  await startAgent("p1", session);
  assert.deepEqual(JSON.parse(await readFile(log + ".args", "utf8")), [
    "resume", "--approve-for-me", session.id, "--cd", session.directory,
  ]);
  assert.equal(
    (await readFile(log, "utf8")).trim(),
    "process-info process-info process-info start list start",
  );
  await writeFile(log, "");
  await writeFile(log + ".busy", "");
  await assert.rejects(startAgent("p1", session), /shell prompt/);
  assert.equal((await readFile(log, "utf8")).trim(), "process-info process-info process-info start list");
});

test("run tracking requires a confirmed prompt and new completion in the same terminal", async () => {
  const { receiptState } = await tsImport("../src/herdr.ts", import.meta.url);
  const receipt = { state: "accepted", sessionId: randomUUID(), terminal: "T", baseline: 10 };
  const agent = {
    terminal_id: "T",
    agent_session: { value: receipt.sessionId },
    agent_status: "idle",
    completion_seq: 10,
  };
  assert.equal(receiptState(receipt, [agent]), "unknown");
  assert.equal(receiptState(receipt, [{ ...agent, agent_status: "working" }]), "working");
  assert.equal(receiptState(receipt, [{ ...agent, agent_status: "blocked" }]), "blocked");
  const complete = { ...agent, completion_seq: 12 };
  assert.equal(receiptState(receipt, [complete]), "review");
  assert.equal(receiptState(receipt, [{ ...complete, agent_status: "blocked" }]), "review");
  assert.equal(receiptState(receipt, [{ ...complete, agent_status: "blocked" }], true), "blocked");
  assert.equal(receiptState(receipt, [{ ...complete, agent_status: "working" }], true), "working");
  assert.equal(receiptState(receipt, [{ ...complete, terminal_id: "another" }]), "unknown");
  assert.equal(receiptState({ ...receipt, state: "uncertain" }, [complete]), "unknown");
  assert.equal(receiptState({ ...receipt, state: "review" }, []), "review");
});

test("a ready Codex agent receives one prompt per run, with no resubmission on ambiguous delivery", async (t) => {
  const { sendAssignment } = await tsImport("../src/herdr.ts", import.meta.url);
  const dir = await mkdtemp(join(tmpdir(), "tc-submit-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.PATH = dir;
  const id = randomUUID(),
    runId = randomUUID();
  const log = join(dir, "log");
  await writeFile(
    join(dir, "herdr"),
    `#!${process.execPath}
const fs=require("node:fs"),log=${JSON.stringify(log)};
const a={agent:"codex",agent_session:{value:"${id}"},interactive_ready:true,terminal_id:"term",pane_id:"pane",agent_status:fs.existsSync(log+".busy")?"working":"idle"};
if(process.argv[3]==="prompt"){
 fs.appendFileSync(log,JSON.stringify(process.argv.slice(4))+"\\n");
 if(fs.existsSync(log+".fail")){console.log(JSON.stringify({error:{message:"timeout"}}));process.exit(0)}
}
console.log(JSON.stringify({result:{agents:[a]}}));
`,
    { mode: 0o700 },
  );
  const receipts = [];
  const record = async (r) => {
    receipts.push(r.state);
  };
  await sendAssignment(id, runId, record);
  assert.deepEqual(receipts, ["sending", "accepted"]);
  const args = JSON.parse(await readFile(log, "utf8"));
  assert.equal(args[0], "pane");
  assert.ok(args[1].includes(".tabcoach/" + runId + ".md"));
  assert.ok(args.includes("--wait"));
  await writeFile(log + ".fail", "");
  await assert.rejects(sendAssignment(id, randomUUID(), record), /confirm delivery/);
  assert.equal(receipts.at(-1), "uncertain");
  await writeFile(log + ".busy", "");
  await assert.rejects(sendAssignment(id, randomUUID(), record), /busy/);
  assert.equal((await readFile(log, "utf8")).trim().split("\n").length, 2);
});

test("Run writes an isolated task snapshot and persists delivery and review across subsequent requests", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "tc-run-")));
  const previous = { HOME: process.env.HOME, PATH: process.env.PATH };
  t.after(async () => {
    Object.assign(process.env, previous);
    await rm(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  process.env.PATH = home;
  const space = randomUUID(),
    id = randomUUID(),
    runId = randomUUID();
  const folder = join(home, ".tabcoach", "agents", space);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, id + ".json"),
    JSON.stringify({ id, directory: home, title: "Agent", created: 1 }),
  );
  const log = join(home, "sent");
  await writeFile(
    join(home, "herdr"),
    `#!${process.execPath}
 const fs=require("node:fs"),log=${JSON.stringify(log)};
 const agents=[{agent:"codex",agent_session:{value:"${id}"},interactive_ready:true,terminal_id:"T",pane_id:"P",agent_status:"idle",completion_seq:fs.existsSync(log)?fs.readFileSync(log,"utf8").split("submitted").length:1}];
 if(process.argv[3]==="prompt")fs.appendFileSync(log,"submitted");
 console.log(JSON.stringify({result:{snapshot:{agents},agents}}));
 `,
    { mode: 0o700 },
  );
  const input = {
    action: "run",
    space,
    id,
    runId,
    title: "Draft tests",
    description: "Cover empty values",
    context: { name: "Demo", tickets: [], body: "Context A" },
  };
  await agentAction(input);
  await agentAction({ ...input, description: "must not overwrite" });
  const text = await readFile(join(home, ".tabcoach", runId + ".md"), "utf8");
  assert.match(text, /Draft tests.*Cover empty values.*Context A/s);
  assert.equal(await readFile(log, "utf8"), "submitted");
  const check = () => agentAction({ action: "runs", space, runIds: [runId] });
  const initial = await check();
  assert.equal(initial.states[runId], "review");
  assert.ok(initial.timings[runId].startedAt <= initial.timings[runId].observedAt);
  assert.equal(initial.timings[runId].repliedAt, undefined);
  assert.deepEqual((await check()).timings, initial.timings);
  const second = randomUUID();
  await agentAction({ ...input, runId: second, title: "Next task" });
  const both = async () => (await agentAction({ action: "runs", space, runIds: [second, runId] })).states;
  assert.deepEqual(await both(), { [runId]: "finished", [second]: "review" });
  assert.equal((await check()).states[runId], "finished");
  // Avoid activating a real terminal on macOS during this mock Herdr test.
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  try {
    const open = (token) => agentAction({ action: "open", space, id, runId: token });
    await open(runId);
    assert.equal((await both())[second], "review");
    await open(second);
    assert.deepEqual(await both(), { [runId]: "finished", [second]: "finished" });
    await agentAction({ ...input, runId: second });
    assert.equal((await both())[second], "finished");
    const third = randomUUID();
    await agentAction({ ...input, runId: third });
    const latest = async () => (await agentAction({ action: "runs", space, runIds: [third] })).states[third];
    assert.equal(await latest(), "review");
    await rm(join(home, "herdr"));
    await assert.rejects(open(third), /Herdr/);
    assert.equal(await latest(), "review");
    assert.deepEqual(await both(), { [runId]: "finished", [second]: "finished" });
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  await assert.rejects(agentAction({ ...input, runId: "../invalid" }), /Invalid task/);
});

test("Claude launches through Herdr, resumes a persisted conversation and receives its own task", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "tc-claude-")));
  const previous = { HOME: process.env.HOME, PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
  });
  process.env.HOME = process.env.PATH = process.env.CLAUDE_CONFIG_DIR = home;
  const space = randomUUID();
  const input = { action: "create", profile: "claude", space, directory: home, title: "Research", requestId: randomUUID() };
  const { session } = await agentAction(input);
  assert.equal(session.profile, "claude");
  assert.equal((await agentAction(input)).session.id, session.id);
  const log = join(home, "calls");
  await writeFile(join(home, "herdr"), `#!${process.execPath}
const fs=require("node:fs");
const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(args)+"\\n");
const agents=[{agent:"claude",agent_session:{value:"${session.id}"},interactive_ready:true,terminal_id:"term",pane_id:"pane",agent_status:"idle"}];
console.log(JSON.stringify({result:{agents}}));
`, { mode: 0o700 });
  const { startAgent, sendAssignment } = await tsImport("../src/herdr.ts", import.meta.url);
  await startAgent("pane", session);
  const { mkdir } = await import("node:fs/promises");
  const project = join(home, "projects", "demo");
  await mkdir(project, { recursive: true });
  await writeFile(join(project, session.id + ".jsonl"), "{}\n");
  await startAgent("pane", session);
  const run = randomUUID();
  const receipts = [];
  await sendAssignment(session.id, run, async (r) => receipts.push(r.state), "claude");
  assert.deepEqual(receipts, ["sending", "accepted"]);
  const calls = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const starts = calls.filter(args => args.includes("start"));
  for (const [i, mode] of ["--session-id", "--resume"].entries()) {
    const args = starts[i];
    assert.equal(args[args.indexOf("--kind") + 1], "claude");
    assert.equal(args[args.indexOf(mode) + 1], session.id);
    assert.ok(args.at(-1).includes("TabCoach: open https://"));
    assert.ok(!args.includes("--approve-for-me"));
  }
  const prompt = calls.find(args => args.includes("prompt")).join(" ");
  assert.ok(prompt.includes(run + ".md"));
  assert.ok(prompt.includes("TabCoach: open https://"));
});

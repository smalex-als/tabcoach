import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { noteLinks, tabDropIndex, orderedProjects, moveProject, missingLinks, snapshot, nameOf } =
  await tsImport("../dashboard/model.ts", import.meta.url);
const link = (url) => ({ title: "Page", url });

test("restoring a session skips existing URLs, repeats and unsupported protocols", () => {
  const links = [
    "https://a.test",
    "chrome://settings",
    "https://b.test",
    "https://b.test",
    "javascript:alert(1)",
    "https://b.test/#page",
  ].map(link);
  assert.deepEqual(missingLinks(links, ["https://a.test"]), [links[2], links[5]]);
});

test("snapshots retain the latest 20 sessions and never overwrite history with an empty session", () => {
  let project = { name: "Review", color: "blue", history: [] };
  for (let i = 1; i <= 21; i++) {
    project = snapshot(project, [link("https://example.org"), link("chrome://newtab")], i);
  }
  assert.equal(project.history.length, 20);
  assert.equal(project.history.at(-1).when, 2);
  assert.deepEqual(project.history[0], { when: 21, links: [link("https://example.org")] });
  assert.throws(() => snapshot(project, []));
});

test("group names follow the existing bookmark folder convention", () => {
  assert.equal(nameOf("  Code  Review  "), "Code Review");
  assert.equal(nameOf(undefined), "");
});

test("moving a workspace inserts before or after a neighbor without mutating the current list", () => {
  const names = ["A", "B", "C"];
  assert.deepEqual(moveProject(names, "A", "C", true), ["B", "C", "A"]);
  assert.deepEqual(moveProject(names, "C", "A", false), ["C", "A", "B"]);
  assert.deepEqual(moveProject(names, "A", "B", false), names);
  assert.equal(moveProject(names, "missing", "B", true), names);
  assert.deepEqual(names, ["A", "B", "C"]);
});

test("custom workspace order ignores deleted entries and places new projects last", () => {
  const projects = ["B", "A", "C"].map((name) => ({ name }));
  assert.deepEqual(
    orderedProjects(projects).map((p) => p.name),
    ["A", "B", "C"],
  );
  assert.deepEqual(
    orderedProjects(projects, ["C", "deleted", "B"]).map((p) => p.name),
    ["C", "B", "A"],
  );
});

test("tab drop positions account for source removal and the group's window offset", () => {
  assert.equal(tabDropIndex(3, 6, true), 6);
  assert.equal(tabDropIndex(3, 6, false), 5);
  assert.equal(tabDropIndex(6, 3, true), 4);
  assert.equal(tabDropIndex(6, 3, false), 3);
  assert.equal(tabDropIndex(3, 4, false), 3);
  assert.equal(tabDropIndex(4, 3, true), 4);
  assert.equal(tabDropIndex(4, 4, true), 4);
});

test("notes list web links and email addresses once in reading order", () => {
  const text =
    "Проект (https://docs.test/spec?a=1&b=2).\nAlex <alex+dev@example.test>\nhttps://docs.test/spec?a=1&b=2";
  assert.deepEqual(noteLinks(text), [
    { href: "https://docs.test/spec?a=1&b=2", label: "https://docs.test/spec?a=1&b=2" },
    { href: "mailto:alex+dev@example.test", label: "alex+dev@example.test" },
  ]);
});

test("notes never link executable or local schemes", () => {
  assert.deepEqual(noteLinks("javascript:alert(1) file:///tmp/test chrome://settings https://?"), []);
});

test("a legacy note survives adding, editing and deleting a second note", async () => {
  const { readNotes, changeNote } = await tsImport("../dashboard/model.ts", import.meta.url);
  const legacy = "Original\nhttps://example.test";
  const notes = readNotes(legacy);
  const second = { id: "2", section: "Plan", title: "Next", body: "Review" };
  const added = changeNote(notes, null, second);
  assert.equal(added[0].body, legacy);
  const edited = changeNote(added, added[1], { ...second, body: "Ready" });
  assert.equal(edited[1].body, "Ready");
  assert.deepEqual(changeNote(edited, edited[1], null), notes);
  assert.throws(() => changeNote(edited, added[1], null), /changed/);
  assert.throws(() => changeNote(added, second, { ...second, body: "   " }), /text/);
  assert.throws(() => readNotes([{ body: "unexpected" }]), /untouched/);
});

test("sidebar groups agent activity by urgency and hides inactive tasks", async () => {
  const { agentActivity } = await tsImport("../dashboard/model.ts", import.meta.url);
  assert.deepEqual(agentActivity(["offline", "stopped"]), []);
  assert.deepEqual(agentActivity(["idle", "done", "working", "starting", "blocked", "working", "blocked"]), [
    { status: "blocked", count: 2 },
    { status: "working", count: 2 },
    { status: "starting", count: 1 },
    { status: "done", count: 1 },
    { status: "idle", count: 1 },
  ]);
});

test("notes hide repeated first lines and legacy automatic titles", async () => {
  const { noteTitle } = await tsImport("../dashboard/model.ts", import.meta.url);
  assert.equal(noteTitle({ title: "Test", body: "Test" }), "");
  const body = "Длинная строка ".repeat(10) + "\nMore";
  assert.equal(noteTitle({ title: body.slice(0, 80), body }), "");
  assert.equal(noteTitle({ title: "Review", body }), "Review");
});

test("editing keeps the creation time and leaves undated notes undated", async () => {
  const { changeNote } = await tsImport("../dashboard/model.ts", import.meta.url);
  const note = { id: "1", section: "Notes", title: "", body: "Test" };
  const [added] = changeNote([], null, note);
  assert.ok(Number.isFinite(added.createdAt));
  const edit = { ...note, body: "Updated" };
  assert.equal(changeNote([added], added, edit)[0].createdAt, added.createdAt);
  assert.equal(changeNote([note], note, edit)[0].createdAt, undefined);
  const dated = changeNote([note], note, { ...note, createdAt: 123456789 });
  assert.equal(dated[0].createdAt, 123456789);
  assert.throws(() => changeNote(dated, note, edit), /changed/);
});

test("note dates use local calendar days across midnight and New Year", async () => {
  const { noteDate } = await tsImport("../dashboard/model.ts", import.meta.url);
  const now = new Date(2026, 0, 1, 0, 5);
  assert.equal(noteDate(now, now, "ru"), "сегодня, 00:05");
  assert.equal(noteDate(new Date(2025, 11, 31, 23, 59), now, "ru"), "вчера, 23:59");
  assert.equal(noteDate(new Date(2025, 11, 30, 9, 3), now, "en-US"), "Dec 30, 2025, 09:03");
});

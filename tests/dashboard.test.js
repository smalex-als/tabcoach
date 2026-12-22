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

import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { archiveSpace, storedProjects, key } = await tsImport("../dashboard/browser.ts", import.meta.url);

function setup(t) {
  const project = { name: "Design", color: "blue", history: [{ when: 123, links: [] }] };
  const records = { [key(project.name)]: project };
  const tabs = [
    { id: 1, url: "https://example.org/", title: "Example" },
    { id: 2, url: "chrome://newtab/" },
  ];
  const calls = [];
  globalThis.confirm = () => true;
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => records,
        set: async (values) => {
          calls.push("save");
          Object.assign(records, values);
        },
      },
    },
    windows: { getCurrent: async () => ({ id: 4 }) },
    tabGroups: { query: async () => [{ windowId: 4, id: 8, title: project.name }] },
    tabs: { query: async () => tabs, remove: async (ids) => calls.push(ids) },
  };
  t.after(() => {
    delete globalThis.confirm;
    delete globalThis.chrome;
  });
  return { project, records, calls, tabs };
}

test("archiving saves all URLs before closing and hides the space without replacing session history", async (t) => {
  const { project, records, calls, tabs } = setup(t);
  await archiveSpace(project.name);
  assert.deepEqual(calls, ["save", [1, 2]]);
  assert.deepEqual(storedProjects(records), []);
  const [stored] = storedProjects(records, true);
  assert.deepEqual(stored.history, project.history);
  assert.deepEqual(
    stored.archive.links.map((t) => t.url),
    tabs.map((t) => t.url),
  );
});

test("cancel, unsupported tabs and storage failure never close tabs", async (t) => {
  const { project, tabs, calls } = setup(t);
  tabs.push({ id: 3, url: "chrome://settings/" });
  await assert.rejects(archiveSpace(project.name), /Only web pages/);
  tabs.pop();
  globalThis.confirm = () => false;
  assert.equal(await archiveSpace(project.name), false);
  globalThis.confirm = () => true;
  chrome.storage.local.set = async () => {
    throw new Error("storage full");
  };
  await assert.rejects(archiveSpace(project.name), /storage full/);
  assert.deepEqual(calls, []);
});

test("a partial Chrome close failure keeps the complete archive", async (t) => {
  const { project, records } = setup(t);
  chrome.tabs.remove = async () => {
    throw new Error("closed elsewhere");
  };
  await assert.rejects(archiveSpace(project.name), /Space archived/);
  assert.equal(storedProjects(records, true)[0].archive.links.length, 2);
});

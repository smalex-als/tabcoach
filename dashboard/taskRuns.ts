import { useEffect, useState } from "react";
import { request, spaceId, type RunState } from "./Agents.tsx";
import { key, tasksKey, type Page } from "./browser.ts";
import { collectContext } from "./context.ts";
import type { Link } from "./model.ts";
import { assignment, newAgentProfile, readBoard, type Task, type TaskSection } from "./taskModel.ts";

export function useRunStates(space: string | undefined, runIds: string, refresh: number) {
  const [states, setStates] = useState<Record<string, RunState | "missing">>({});
  useEffect(() => {
    if (!space || !runIds) return;
    const ids = runIds.split(" ");
    let active = true;
    let pending = false;
    async function load() {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const result = await request(space!, { action: "runs", runIds: ids });
        if (active) setStates(Object.fromEntries(ids.map((id) => [id, result.states[id] ?? "missing"])));
      } catch {
        if (active) setStates(Object.fromEntries(ids.map((id) => [id, "unknown"])));
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(load, 5000);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [space, runIds, refresh]);
  return states;
}

export async function runTask(
  name: string,
  revision: string,
  section: TaskSection,
  task: Task,
  tabs: Page[],
  resources: Link[],
  retry: boolean,
) {
  const selected = assignment(section, task);
  if (task.done || selected.value === "me") throw new Error("Choose an agent for an open task.");
  const space = await spaceId(name);
  const field = tasksKey(name);
  const context = await collectContext(name, tabs, resources);
  const run = await navigator.locks.request(field, async () => {
    async function current() {
      const data = await chrome.storage.local.get([field, key(name)]);
      const board = readBoard(data[field]);
      if (!data[key(name)] || board.revision !== revision)
        throw new Error("Tasks changed. Check the assignment and try again.");
      return board;
    }
    await current();
    let id = selected.value;
    const profile = newAgentProfile(id);
    if (profile) {
      const owner = selected.owner === section.id ? section : task;
      const { sessions } = await request(space, { action: "list" });
      const latest = sessions.sort((a, b) => b.created - a.created)[0];
      const result = await request(space, {
        action: "create",
        profile,
        spaceName: name,
        title: owner.title.slice(0, 160),
        directory: latest?.directory ?? "",
        requestId: owner.agentSeed ?? (owner.id === "default" ? revision : owner.id),
        context,
      });
      id = result.session.id;
    }
    const board = await current();
    const target = board.sections.find((s) => s.id === section.id)!;
    const item = target.tasks.find((t) => t.id === task.id)!;
    if (profile) {
      if (selected.owner === section.id) target.assignee = id;
      else item.assignee = id;
    }
    // Persist before submission so a lost response or a Dashboard reload cannot cause a second prompt.
    item.run = retry && task.run?.sessionId === id ? task.run : { id: crypto.randomUUID(), sessionId: id };
    await chrome.storage.local.set({ [field]: { ...board, revision: crypto.randomUUID() } });
    return item.run;
  });
  await request(space, {
    action: "run",
    runId: run.id,
    id: run.sessionId,
    spaceName: name,
    title: task.title,
    description: task.description,
    context,
  });
}

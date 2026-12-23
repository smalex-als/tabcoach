import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type AgentProfile = "codex" | "codex2" | "claude";
export type HistorySession = { id: string; profile?: AgentProfile; created: number };

export function codexHome(profile?: Exclude<AgentProfile, "claude">) {
  // Sessions saved before profile selection inherited the server's environment.
  if (!profile && process.env.CODEX_HOME) return process.env.CODEX_HOME;
  return join(homedir(), profile === "codex2" ? ".codex-second" : ".codex");
}

const locations = new Map<string, string>();
async function locate(root: string, id: string, find: () => Promise<string | undefined>) {
  const key = join(root, id);
  const cached = locations.get(key);
  if (cached && (await lstat(cached).catch(() => undefined))?.isFile()) return cached;
  const path = await find();
  if (path) locations.set(key, path);
  return path;
}

export function claudeTranscript(id: string) {
  const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  return locate(root, id, async () => {
    const projects = await readdir(root, { withFileTypes: true }).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const path = join(root, project.name, id + ".jsonl");
      const file = await lstat(path).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (file?.isFile() && file.size) return path;
    }
  });
}

export function transcript({ id, profile, created }: HistorySession) {
  if (profile === "claude") return claudeTranscript(id);
  const root = join(codexHome(profile), "sessions");
  return locate(root, id, async () => {
    // The CLI creates the rollout just before TabCoach saves the session.
    // Include adjacent dates for timezone differences and midnight.
    for (const offset of [0, -1, 1]) {
      const day = new Date(created + offset * 86400000).toISOString().slice(0, 10);
      const folder = join(root, ...day.split("-"));
      const files = await readdir(folder, { withFileTypes: true }).catch((e) => {
        if (e.code === "ENOENT") return [];
        throw e;
      });
      const file = files.find(
        (f) => f.isFile() && f.name.startsWith("rollout-") && f.name.endsWith("-" + id + ".jsonl"),
      );
      if (file) return join(folder, file.name);
    }
  });
}

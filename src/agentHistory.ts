import { constants } from "node:fs";
import { createInterface } from "node:readline";
import { lstat, open, readdir } from "node:fs/promises";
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

export async function transcript({ id, profile, created }: HistorySession): Promise<string | undefined> {
  if (profile === "claude") return claudeTranscript(id);
  const root = join(codexHome(profile), "sessions");
  const path = await locate(root, id, async () => {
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
  if (!path && !profile && codexHome() !== codexHome("codex"))
    return transcript({ id, profile: "codex", created });
  return path;
}

export function finalReply(line: string, session: HistorySession, since = 0) {
  const row = JSON.parse(line);
  const when = Date.parse(row.timestamp);
  if (!Number.isFinite(when) || when <= since || when > Date.now() + 1000) return;
  const claude = session.profile === "claude";
  const message = claude ? row.message : row.payload;
  if (message?.role !== "assistant" || message.type !== "message" || !Array.isArray(message.content)) return;
  if (claude) {
    if (
      row.type !== "assistant" ||
      row.sessionId !== session.id ||
      row.isSidechain ||
      message.stop_reason !== "end_turn"
    )
      return;
  } else if (row.type !== "response_item" || message.phase !== "final_answer") return;
  const text = message.content
    .filter((block: { type: string }) => block.type === (claude ? "text" : "output_text"))
    .map((block: { text: string }) => block.text)
    .join("\n");
  if (text.trim()) return { when, text };
}

export type RunTiming = { startedAt?: number; repliedAt?: number; observedAt?: number };
type HistoryIndex = { version: string; times: Map<string, RunTiming> };
const historyIndexes = new Map<string, HistoryIndex>();

// Keep only timestamps. A later question, manual message or second task in
// the same conversation must never move an earlier run's first reply.
export async function runTimings(session: HistorySession) {
  const path = await transcript(session);
  if (!path) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size) return;
    const version = [info.ino, info.size, info.mtimeMs].join(":");
    const cached = historyIndexes.get(path);
    if (cached?.version === version) return cached.times;
    const times = new Map<string, RunTiming>();
    let current: RunTiming | undefined;
    const stream = file.createReadStream({ autoClose: false, end: info.size - 1 });
    const claude = session.profile === "claude";
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line.includes('"user"') && !(current && line.includes(claude ? '"end_turn"' : '"final_answer"')))
        continue;
      try {
        const row = JSON.parse(line);
        if (claude ? row.sessionId !== session.id || row.isSidechain : row.type !== "response_item") continue;
        const message = claude ? row.message : row.payload;
        if (message?.role === "user" && (!claude || row.type === "user")) {
          const text =
            typeof message.content === "string"
              ? message.content
              : message.content?.find((b: { type: string }) => b.type === (claude ? "text" : "input_text"))
                  ?.text;
          if (!text || row.isMeta) continue; // Tool results are part of the same turn.
          current = undefined;
          const token = /^Execute the user's task in \.tabcoach\/([a-f0-9-]{36})\.md\b/i.exec(
            text.trim(),
          )?.[1];
          const startedAt = Date.parse(row.timestamp);
          if (token && !times.has(token) && Number.isFinite(startedAt) && startedAt <= Date.now() + 1000) {
            current = { startedAt };
            times.set(token, current);
          }
        } else if (current) {
          const reply = finalReply(line, session);
          if (reply && reply.when >= current.startedAt!) {
            current.repliedAt = reply.when;
            current = undefined;
          }
        }
      } catch {
        // A partial last line will be retried when the transcript grows.
      }
    }
    historyIndexes.set(path, { version, times });
    return times;
  } finally {
    await file.close();
  }
}

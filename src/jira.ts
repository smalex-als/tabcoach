import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
type Ticket = { key: string; url: string; summary: string; status?: string; description?: string };
type Issue = { key: string; summary?: string; status?: { name?: string }; description?: unknown };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// Jira Cloud descriptions are Atlassian Document Format. Keep paragraph breaks,
// list items and links, without embedding the whole API response in the prompt.
export function jiraText(value: unknown): string {
  if (!value || typeof value !== "object") return text(value);
  const node = value as {
    type: string;
    text?: string;
    content?: unknown[];
    attrs?: Record<string, unknown>;
    marks?: { type: string; attrs?: { href?: string } }[];
  };
  if (node.type === "text") {
    const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
    return href && href !== node.text ? `[${node.text}](${href})` : text(node.text);
  }
  if (node.type === "hardBreak") return "\n";
  if (node.type === "inlineCard" || node.type === "blockCard") return text(node.attrs?.url);
  if (!Array.isArray(node.content)) return text(node.attrs?.text) || text(node.attrs?.shortName);
  const body = node.content.map(jiraText).join("");
  switch (node.type) {
    case "listItem":
      return "- " + body.trim() + "\n";
    case "tableCell":
    case "tableHeader":
      return body.trim() + " | ";
    case "paragraph":
    case "heading":
    case "codeBlock":
    case "tableRow":
      return body + "\n";
    default:
      return body;
  }
}

async function getIssues(site: string, keys: string[], timeout: number): Promise<Issue[]> {
  const args = [
    "jira",
    "workitem",
    "get",
    ...keys,
    "--site",
    site,
    "--fields",
    "summary,description,status",
    "-o",
    "json",
    "--output-summary",
    "none",
  ];
  const options = { timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, TWG_AGENT_DEFAULTS: "1" } };
  const { stdout } = await exec("twg", args, options).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return exec(join(homedir(), ".local", "bin", "twg"), args, options);
  });
  return parseIssues(JSON.parse(stdout));
}

export function parseIssues(payload: {
  data?: Issue[] | { items?: { ok: boolean; data: Issue }[] };
}): Issue[] {
  const data = payload.data;
  if (Array.isArray(data)) return data;
  return data?.items?.flatMap((item) => (item.ok && item.data ? [item.data] : [])) || [];
}

export async function renderContext(input: unknown, lookup = getIssues) {
  // Accept snapshots sent by an older Dashboard until it has been reloaded.
  if (typeof input === "string") return input;
  const { name, tickets, body } = (input ?? {}) as { name: string; tickets: Ticket[]; body: string };
  if (!Array.isArray(tickets) || typeof name !== "string" || typeof body !== "string")
    throw new Error("Invalid space context.");
  const groups = new Map<string, Map<string, Ticket>>();
  for (const t of tickets) {
    if (typeof t?.url !== "string" || typeof t.key !== "string" || typeof t.summary !== "string")
      throw new Error("Invalid ticket.");
    const match = /^https:\/\/([a-z0-9-]+\.atlassian\.net)\/browse\/([A-Z][A-Z0-9_]*-\d+)$/.exec(t.url);
    if (!match || match[2] !== t.key) continue;
    const site = match[1]!;
    const group = groups.get(site) ?? new Map<string, Ticket>();
    group.set(t.key, t);
    groups.set(site, group);
  }
  const deadline = Date.now() + 9000;
  for (const [site, group] of groups) {
    const keys = [...group.keys()];
    for (let i = 0; i < keys.length; i += 20) {
      const remaining = deadline - Date.now();
      if (remaining < 200) break;
      try {
        const issues = await lookup(site, keys.slice(i, i + 20), remaining);
        for (const issue of issues) {
          const ticket = group.get(issue.key);
          if (!ticket) continue;
          ticket.summary = text(issue.summary) || ticket.summary;
          ticket.status = text(issue.status?.name) || ticket.status;
          const description = jiraText(issue.description).trim();
          if (description)
            ticket.description =
              description.length > 12000 ? description.slice(0, 12000) + "\n[Truncated]" : description;
          else if (issue.description === null) ticket.description = "No description.";
        }
      } catch {
        // Never log private CLI output or block launching a task on a Jira failure.
        break;
      }
    }
  }
  const sections = tickets.map((t) =>
    [
      "### " + t.key + " — " + t.summary.replace(/[\r\n]+/g, " "),
      t.url,
      t.status && "Status: " + t.status,
      t.description || "Description unavailable. Open the link for details.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  return ["# Space: " + name, "## Open Jira tickets", sections.join("\n\n") || "None", body].join("\n\n");
}

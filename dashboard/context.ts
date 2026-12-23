import { noteTitle, readNotes, type Link } from "./model.ts";
import type { Page } from "./browser.ts";
import { notesKey } from "./browser.ts";

type Ticket = { key: string; url: string; origin?: string };
type Details = { summary: string; status: string; description: string };

export function jiraTicket(raw: string): Ticket | undefined {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return;
    const cloud = url.protocol === "https:" && url.hostname.endsWith(".atlassian.net");
    const selected = url.searchParams.get("selectedIssue") || url.searchParams.get("focusedIssue");
    const path = url.pathname.match(/^(.*)\/(browse|issues)\/([a-z][a-z0-9_]*-\d+)(?:\/|$)/i);
    const key = ((cloud && selected) || path?.[3])?.toUpperCase();
    if (!key || !/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return;
    const prefix = !cloud && path?.[2] === "browse" ? path[1] : "";
    return {
      key,
      url: url.origin + prefix + "/browse/" + key,
      origin: cloud ? url.origin + "/*" : undefined,
    };
  } catch {
    return;
  }
}

// This function runs in the isolated world of a single Jira tab.
function readIssue(expectedUrl: string, key: string): Details | undefined {
  if (location.href !== expectedUrl) return;
  const text = (selector: string) => document.querySelector<HTMLElement>(selector)?.innerText?.trim() || "";
  const displayed = text(
    '[data-testid="issue.views.issue-base.foundation.breadcrumbs.current-issue.item"], #key-val',
  );
  if (displayed && !displayed.split(/[^A-Z0-9_-]+/i).includes(key)) return;
  if (!displayed && !location.pathname.endsWith("/" + key) && !document.title.includes(key)) return;
  return {
    summary: text('[data-testid="issue.views.issue-base.foundation.summary.heading"], #summary-val').slice(
      0,
      500,
    ),
    status: text(
      '[data-testid="issue.views.issue-base.foundation.status.status-field-wrapper"] button, #status-val',
    ).slice(0, 100),
    description: text('[data-testid="issue.views.field.rich-text.description"], #description-val').slice(
      0,
      12000,
    ),
  };
}

export function safeLink(link: Link) {
  try {
    const url = new URL(link.url);
    if (!["https:", "http:"].includes(url.protocol)) return "";
    return "- " + link.title.replace(/[\r\n]+/g, " ").slice(0, 500) + " — " + url.origin + url.pathname;
  } catch {
    return "";
  }
}

export async function collectContext(name: string, tabs: Page[], resources: Link[]) {
  const field = notesKey(name);
  const notes = readNotes((await chrome.storage.local.get(field))[field]);
  const tickets = new Map<
    string,
    { key: string; url: string; summary: string; status?: string; description?: string }
  >();
  const other: string[] = [];
  for (const tab of tabs) {
    if (tab.incognito) continue;
    const ticket = jiraTicket(tab.url);
    if (!ticket) {
      const row = safeLink(tab);
      if (row) other.push(row);
      continue;
    }
    if (tickets.has(ticket.url)) continue;
    let details: Details | undefined;
    if (
      ticket.origin &&
      !tab.discarded &&
      (await chrome.permissions.contains({ origins: [ticket.origin] }))
    ) {
      const results = await chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: readIssue, args: [tab.url, ticket.key] })
        .catch(() => []);
      details = results[0]?.result;
    }
    tickets.set(ticket.url, {
      key: ticket.key,
      url: ticket.url,
      summary: details?.summary || tab.title,
      status: details?.status,
      description: details?.description,
    });
  }
  const body = [
    "## Notes",
    notes.map((n) => `### ${[n.section, noteTitle(n)].filter(Boolean).join(" / ")}\n\n${n.body}`).join("\n\n") || "None",
    "## Other open tabs",
    other.join("\n") || "None",
    "## Resources",
    resources.map(safeLink).filter(Boolean).join("\n") || "None",
  ].join("\n\n");
  return { name, tickets: [...tickets.values()], body };
}

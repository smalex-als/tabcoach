export type Link = { title: string; url: string };
export type Snapshot = { when: number; links: Link[] };
export type SpaceStatus = {
  state: "active" | "waiting" | "paused" | "done";
  reason?: string;
  reminder?: { when: number; id: string };
};
export type Project = { status?: SpaceStatus; name: string; color: string; history: Snapshot[]; archive?: Snapshot };

export function nameOf(title?: string) {
  return title?.trim().replace(/\s+/g, " ") || "";
}

export function canOpen(url: string) {
  return /^https?:\/\//i.test(url);
}

export function snapshot(project: Project, links: Link[], when = Date.now()): Project {
  const restorable = links.filter((link) => canOpen(link.url));
  if (!restorable.length) throw new Error("Only HTTP and HTTPS pages can be saved.");
  return { ...project, history: [{ when, links: restorable }, ...project.history].slice(0, 20) };
}

export function missingLinks(links: Link[], existing: string[]) {
  const seen = new Set(existing);
  return links.filter(({ url }) => {
    if (!canOpen(url) || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

export function orderedProjects(projects: Project[], order: string[] = []) {
  const rank = new Map(order.map((name, i) => [name, i]));
  return [...projects].sort(
    (a, b) =>
      (rank.get(a.name) ?? order.length) - (rank.get(b.name) ?? order.length) || a.name.localeCompare(b.name),
  );
}

export function moveProject(names: string[], source: string, target: string, after: boolean) {
  if (source === target || !names.includes(source) || !names.includes(target)) return names;
  const next = names.filter((name) => name !== source);
  next.splice(next.indexOf(target) + Number(after), 0, source);
  return next;
}

// Chrome removes the source before inserting it at the destination index.
export function tabDropIndex(source: number, target: number, after: boolean) {
  if (source === target) return source;
  return target + Number(after) - Number(source < target);
}

export type Note = { id: string; title: string; body: string; section: string; createdAt?: number };

// Older versions copied up to 80 characters of the first line into empty titles.
export function noteTitle({ title, body }: Note) {
  const firstLine = body.trim().split("\n", 1)[0]!;
  return title === firstLine.trimEnd() || title === firstLine.slice(0, 80) ? "" : title;
}

export function noteDate(date: Date, today: Date, locale?: string) {
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day = date.toDateString();
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  if (day === today.toDateString() || day === yesterday.toDateString()) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    return relative.format(day === today.toDateString() ? 0 : -1, "day") + ", " + time;
  }
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  }) + ", " + time;
}

// A plain string is the original single note. Keep it intact until the first explicit save.
export function readNotes(value: unknown): Note[] {
  if (value == null || value === "") return [];
  if (typeof value === "string")
    return [{ id: "original", title: "Space notes", body: value, section: "Notes" }];
  if (
    !Array.isArray(value) ||
    !value.every((n) => n && ["id", "title", "body", "section"].every((k) => typeof n[k] === "string"))
  )
    throw new Error("Cannot read saved notes. Your data has been left untouched.");
  return value;
}

export function changeNote(notes: Note[], original: Note | null, next: Note | null): Note[] {
  if (next && !next.body.trim()) throw new Error("Enter some text before saving.");
  if (!original) return next ? [...notes, { ...next, createdAt: Date.now() }] : notes;
  const current = notes.find((n) => n.id === original.id);
  if (
    !current ||
    current.createdAt !== original.createdAt ||
    current.body !== original.body ||
    current.title !== original.title ||
    current.section !== original.section
  )
    throw new Error("This note changed in another window. Copy your edits and reopen it.");
  return next
    ? notes.map((n) => (n.id === original.id ? { ...current, ...next } : n))
    : notes.filter((n) => n.id !== original.id);
}

export function* noteMatches(text: string) {
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'\x60]+|\b[\w.+-]{1,64}@[\w.-]+\.[a-z]{2,}\b/gi)) {
    let label = match[0].replace(/[.,;:!?»\]}]+$/, "");
    if (label.endsWith(")") && !label.includes("(")) label = label.slice(0, -1);
    if (canOpen(label)) {
      if (URL.canParse(label)) yield { index: match.index, href: label, label };
    } else {
      yield { index: match.index, href: "mailto:" + label, label };
    }
  }
}

export function noteLinks(text: string) {
  const links = new Map<string, string>();
  for (const { href, label } of noteMatches(text)) links.set(href, label);
  return Array.from(links, ([href, label]) => ({ href, label }));
}

export function agentActivity(statuses: string[]) {
  return (["blocked", "working", "starting", "done", "idle"] as const)
    .map((status) => ({ status, count: statuses.filter((value) => value === status).length }))
    .filter((group) => group.count > 0);
}

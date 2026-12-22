export type Link = { title: string; url: string };
export type Snapshot = { when: number; links: Link[] };
export type Project = { name: string; color: string; history: Snapshot[]; archive?: Snapshot };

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

export function noteLinks(text: string) {
  const links = new Map<string, string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'\x60]+|\b[\w.+-]{1,64}@[\w.-]+\.[a-z]{2,}\b/gi)) {
    let label = match[0].replace(/[.,;:!?»\]}]+$/, "");
    if (label.endsWith(")") && !label.includes("(")) label = label.slice(0, -1);
    if (canOpen(label)) {
      if (URL.canParse(label)) links.set(label, label);
    } else {
      links.set("mailto:" + label, label);
    }
  }
  return Array.from(links, ([href, label]) => ({ href, label }));
}

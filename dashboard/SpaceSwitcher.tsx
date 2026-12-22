import { useEffect, useRef, useState } from "react";
import { Check, LayoutGrid, Search, X } from "lucide-react";
import { storedProjects } from "./browser.ts";
import type { Project } from "./model.ts";

export const colors: Record<string, string> = {
  grey: "#9ca3af",
  blue: "#60a5fa",
  red: "#f87171",
  yellow: "#facc15",
  green: "#4ade80",
  pink: "#f472b6",
  purple: "#c084fc",
  cyan: "#22d3ee",
  orange: "#fb923c",
};

const params = new URLSearchParams(location.search);
const home = Number(params.get("windowId"));
const stateKey = "workspace.window." + home;

export function SpaceSwitcher() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [active, setActive] = useState("");
  const [query, setQuery] = useState("");
  const [index, select] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const visible = projects.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = Math.min(index, visible.length - 1);

  useEffect(() => {
    async function refresh() {
      const records = await chrome.storage.local.get(null);
      setProjects(storedProjects(records));
      setActive((records[stateKey] as { name?: string })?.name || "");
    }
    function focus() {
      search.current?.focus();
      search.current?.select();
    }
    function onMessage(message: { type: string; windowId: number }) {
      if (message.type === "tabcoach:focus-spaces" && message.windowId === home) focus();
    }
    function onChange(changes: Record<string, unknown>) {
      if (Object.keys(changes).some((k) => k.startsWith("dashboard.") || k === stateKey)) void refresh();
    }
    void refresh().catch((e) => report(String(e)));
    chrome.storage.local.onChanged.addListener(onChange);
    chrome.runtime.onMessage.addListener(onMessage);
    window.addEventListener("focus", focus);
    focus();
    return () => {
      chrome.storage.local.onChanged.removeListener(onChange);
      chrome.runtime.onMessage.removeListener(onMessage);
      window.removeEventListener("focus", focus);
    };
  }, []);
  useEffect(() => {
    document.getElementById("space-" + selected)?.scrollIntoView({ block: "nearest" });
  }, [selected, query]);

  async function choose(name?: string) {
    if (busy) return;
    report("");
    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: "tabcoach:choose-space", name });
      if (!response?.ok) throw new Error(response?.error || "Could not open the space.");
      if (!params.has("left")) window.close();
      setQuery("");
      select(0);
    } catch (e) {
      report(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="picker"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          window.close();
        }
      }}
    >
      <div className="bar">
        <label>
          <Search />
          <input
            ref={search}
            placeholder="Search spaces"
            role="combobox"
            aria-label="Search spaces"
            aria-expanded="true"
            aria-controls="spaces"
            aria-activedescendant={selected < 0 ? undefined : "space-" + selected}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              select(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !visible.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                select((selected + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length);
              }
              if (e.key === "Enter") {
                e.preventDefault();
                void choose(visible[selected]!.name);
              }
            }}
          />
        </label>
        <button title="Dashboard" aria-label="Dashboard" disabled={busy} onClick={() => choose()}>
          <LayoutGrid />
        </button>
        <button title="Close" aria-label="Close" onClick={() => window.close()}>
          <X />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div id="spaces" role="listbox" aria-label="Spaces">
        {visible.map((project, i) => (
          <button
            key={project.name}
            id={"space-" + i}
            role="option"
            aria-selected={i === selected}
            aria-current={active === project.name}
            tabIndex={-1}
            disabled={busy}
            onClick={() => choose(project.name)}
          >
            <em style={{ background: colors[project.color] }} />
            <span>{project.name}</span>
            {project.name === active && <Check aria-label="Current space" />}
          </button>
        ))}
      </div>
      {!visible.length && (
        <p>{projects.length ? "No matching spaces" : "Create a space in Dashboard to get started."}</p>
      )}
      <footer>↑ ↓ Navigate　 ↵ Open　 Esc Close</footer>
    </div>
  );
}

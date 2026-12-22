import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Mail } from "lucide-react";
import { notesKey } from "./browser.ts";
import { noteLinks } from "./model.ts";

export function Notes({ name }: { name: string }) {
  const key = notesKey(name);
  const [text, setText] = useState<string>();
  const [status, setStatus] = useState("Loading…");
  const [error, setError] = useState("");
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[key] && !revision.current) {
        setText(String(changes[key].newValue ?? ""));
        setStatus("Saved locally");
      }
    };
    chrome.storage.onChanged.addListener(changed);
    chrome.storage.local.get(key).then(
      (records) => {
        if (!active || revision.current) return;
        setText(String(records[key] ?? ""));
        setStatus(records[key] ? "Saved locally" : "Autosaves locally");
      },
      (reason) => setError(String(reason)),
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [key]);

  async function save(value: string) {
    setText(value);
    setStatus("Saving…");
    setError("");
    const current = ++revision.current;
    try {
      if (value) await chrome.storage.local.set({ [key]: value });
      else await chrome.storage.local.remove(key);
      if (current === revision.current) {
        revision.current = 0;
        setStatus("Saved locally");
      }
    } catch (reason) {
      if (current === revision.current) setError(String(reason));
    }
  }

  const links = noteLinks(text ?? "");
  return (
    <div className="notes">
      <div className="caption">
        <label htmlFor="space-notes">Space notes</label>
        <span role="status">{error ? "Not saved" : status}</span>
      </div>
      {error && (
        <p role="alert">
          {error}
          {text !== undefined && <button onClick={() => void save(text)}>Retry</button>}
        </p>
      )}
      <textarea
        id="space-notes"
        placeholder="Write down next steps, project links, documentation or contacts…"
        value={text ?? ""}
        disabled={text === undefined}
        onChange={(event) => void save(event.currentTarget.value)}
      />
      {links.length > 0 && (
        <nav aria-label="Links and contacts">
          <div className="caption">Links and contacts</div>
          {links.map(({ href, label }) => (
            <a key={href} href={href} target="_blank" rel="noreferrer">
              {href.startsWith("mailto:") ? <Mail /> : <ArrowUpRight />}
              <span>{label}</span>
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}

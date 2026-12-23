import { useLayoutEffect, useRef, useState } from "react";
import { Archive, Check, Palette, Pencil, Trash2 } from "lucide-react";
import type { Project } from "./model.ts";
import { nameOf } from "./model.ts";
import { colors } from "./SpaceSwitcher.tsx";

export type MenuTarget = { project: Project; x: number; y: number };

export function SpaceMenu({
  target,
  close,
  remove,
  archive,
  edit,
}: {
  target: MenuTarget;
  close: () => void;
  remove: () => void;
  archive: () => void;
  edit: (title: string, color: string) => void;
}) {
  const { project, x, y } = target;
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"menu" | "rename" | "color">("menu");
  useLayoutEffect(() => {
    const menu = dialog.current!;
    menu.showModal();
    function position() {
      menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + "px";
      menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + "px";
    }
    position();
    if (mode === "rename") menu.querySelector("input")?.select();
    else menu.querySelector("button")?.focus();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [mode, x, y]);
  return (
    <dialog
      className="space-menu"
      ref={dialog}
      aria-label={project.name}
      onClose={close}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <strong>{project.name}</strong>
        {mode === "menu" && (
          <>
            {!project.archive && (
              <>
                <button onClick={() => setMode("rename")}>
                  <Pencil />
                  Rename
                </button>
                <button onClick={() => setMode("color")}>
                  <Palette />
                  Change color
                </button>
                <button
                  onClick={() => {
                    close();
                    archive();
                  }}
                >
                  <Archive />
                  Archive
                </button>
              </>
            )}
            <button
              className="danger"
              onClick={() => {
                close();
                remove();
              }}
            >
              <Trash2 />
              Delete
            </button>
          </>
        )}
        {mode === "rename" && (
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const title = nameOf(String(new FormData(e.currentTarget).get("spaceName")));
              if (!title) return;
              close();
              if (title !== project.name) edit(title, project.color);
            }}
          >
            <input
              aria-label="Space name"
              name="spaceName"
              autoComplete="off"
              required
              maxLength={100}
              defaultValue={project.name}
            />
            <div>
              <button type="button" onClick={close}>
                Cancel
              </button>
              <button className="primary">Save</button>
            </div>
          </form>
        )}
        {mode === "color" && (
          <div className="swatches">
            {Object.entries(colors).map(([color, hex]) => (
              <button
                key={color}
                title={color}
                aria-label={color}
                aria-pressed={project.color === color}
                style={{ background: hex }}
                onClick={() => {
                  close();
                  edit(project.name, color);
                }}
              >
                {project.color === color && <Check />}
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}

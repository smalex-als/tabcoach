import { useLayoutEffect, useRef, useState } from "react";

const storageKey = "tabcoach.sidebarWidth";
const defaultWidth = 288;

function bounds() {
  const max = Math.min(600, innerWidth <= 760 ? innerWidth - 12 : innerWidth - 470);
  return { min: Math.min(220, max), max };
}

export function SidebarResize() {
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem(storageKey)) || defaultWidth);
  const [{ min, max }, setBounds] = useState(bounds);
  const drag = useRef<{ offset: number; original: number } | null>(null);
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  const width = clamp(preferred);

  useLayoutEffect(() => {
    const resize = () => setBounds(bounds());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--sidebar-width", width + "px");
  }, [width]);

  function save(value: number) {
    setPreferred(value);
    localStorage.setItem(storageKey, String(value));
  }

  return (
    <div
      className="sidebar-resize"
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { offset: e.clientX - width, original: preferred };
      }}
      onPointerMove={(e) => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
          setPreferred(clamp(e.clientX - drag.current.offset));
      }}
      onPointerUp={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const next = clamp(e.clientX - drag.current.offset);
        drag.current = null;
        save(next);
      }}
      onLostPointerCapture={() => {
        if (drag.current) setPreferred(drag.current.original);
        drag.current = null;
      }}
      onDoubleClick={() => save(defaultWidth)}
      onKeyDown={(e) => {
        const values: Record<string, number> = {
          ArrowLeft: width - 16,
          ArrowRight: width + 16,
          Home: min,
          End: max,
        };
        const value = values[e.key];
        if (value === undefined) return;
        e.preventDefault();
        save(clamp(value));
      }}
    />
  );
}

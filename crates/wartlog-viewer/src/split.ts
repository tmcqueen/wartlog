import { useCallback, useRef, useState } from "react";

/**
 * A draggable split. `axis` x drags a vertical divider (a width), y a horizontal one (a height).
 * `invert` grows the size when dragging left or up (a pane after the divider).
 */
export function useSplit(axis: "x" | "y", initial: number, min: number, max: number, invert = false) {
  const key = `wartlog.split.${axis}.${invert ? "after" : "before"}`;
  const [size, setSize] = useState(() => Number(localStorage.getItem(key)) || initial);
  const drag = useRef<{ from: number; size: number } | null>(null);
  const start = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      drag.current = { from: axis === "x" ? e.clientX : e.clientY, size };
      document.body.classList.add(axis === "x" ? "dragx" : "dragy");
      const move = (m: MouseEvent) => {
        if (!drag.current) return;
        const d = (axis === "x" ? m.clientX : m.clientY) - drag.current.from;
        const next = Math.max(min, Math.min(max, drag.current.size + (invert ? -d : d)));
        setSize(next);
        localStorage.setItem(key, String(next));
      };
      const up = () => {
        drag.current = null;
        document.body.classList.remove("dragx", "dragy");
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    },
    [axis, size, min, max, invert, key],
  );
  return { size, start };
}

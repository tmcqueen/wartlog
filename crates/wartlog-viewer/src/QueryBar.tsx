import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import * as api from "./api";
import { QueryError } from "./api";

export type QueryBarHandle = { focus: () => void };

type Props = { text: string; setText: (s: string) => void; error: QueryError | null; onRun: (q: string) => void };

/** The KQL input with completion (as you type, Ctrl+Space; Tab or Enter accepts). */
export const QueryBar = forwardRef<QueryBarHandle, Props>(function QueryBar(p, ref) {
  const input = useRef<HTMLInputElement>(null);
  const [comp, setComp] = useState<api.Completion | null>(null);
  const [ci, setCi] = useState(0);
  useImperativeHandle(ref, () => ({
    focus: () => {
      input.current?.focus();
      input.current?.select();
    },
  }));

  const refresh = async (text: string, cursor: number) => {
    const c = await api.complete(text, cursor);
    setComp(c.items.length ? c : null);
    setCi(0);
  };
  const accept = (i: number) => {
    if (!comp) return;
    const t = comp.items[i].text;
    const next = p.text.slice(0, comp.start) + t + p.text.slice(comp.end);
    p.setText(next);
    setComp(null);
    const pos = comp.start + t.length;
    requestAnimationFrame(() => input.current?.setSelectionRange(pos, pos));
  };

  const err = p.error;
  return (
    <div className="querybar">
      <input
        ref={input}
        className={err ? "bad" : ""}
        value={p.text}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder='logs | where Level == "error"'
        onChange={(e) => {
          p.setText(e.target.value);
          refresh(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onBlur={() => setTimeout(() => setComp(null), 150)}
        onKeyDown={(e) => {
          if (comp && e.key === "ArrowDown") (e.preventDefault(), setCi((ci + 1) % comp.items.length));
          else if (comp && e.key === "ArrowUp") (e.preventDefault(), setCi((ci - 1 + comp.items.length) % comp.items.length));
          else if (comp && e.key === "Tab") (e.preventDefault(), accept(ci));
          else if (e.key === "Escape") {
            if (comp) (e.stopPropagation(), setComp(null));
          } else if (e.key === " " && e.ctrlKey) (e.preventDefault(), refresh(p.text, e.currentTarget.selectionStart ?? p.text.length));
          else if (e.key === "Enter") {
            if (comp && p.text.slice(comp.start, comp.end) !== "") (e.preventDefault(), accept(ci));
            else {
              setComp(null);
              p.onRun(p.text);
            }
          }
        }}
      />
      {err && err.start >= 0 && (
        <div className="errmark" aria-hidden>
          <span className="pre">{p.text.slice(0, err.start)}</span>
          <mark>{p.text.slice(err.start, err.end) || " "}</mark>
        </div>
      )}
      {comp && (
        <ul className="completion">
          {comp.items.map((it, i) => (
            <li key={it.text + it.kind} className={i === ci ? "cur" : ""} onMouseDown={() => accept(i)}>
              <span>{it.text}</span>
              <span className="kind">{it.kind}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

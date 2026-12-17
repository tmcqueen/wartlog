import { useVirtualizer } from "@tanstack/react-virtual";
import { RefObject, useEffect, useImperativeHandle, useState } from "react";
import { Row } from "./api";
import { Menu, MenuItem } from "./Menu";
import { RowSource } from "./rows";

export const ROW_H = 24;

export type ListHandle = { scrollToIndex: (i: number) => void };

type Props = {
  source: RowSource;
  version: number;
  log: boolean;
  columns: string[];
  selected: number;
  onSelect: (i: number, row: Row) => void;
  onFilter: (column: string, value: unknown, exclude: boolean) => void;
  onOnlySource: (display: string, kind: string) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  handle: RefObject<ListHandle | null>;
  onAtTop: (atTop: boolean) => void;
  live: boolean;
  pending: number;
  dim: boolean;
};

/** The result list: log lines newest first, or a plain table for other results. */
export function LogList(p: Props) {
  const { source, scrollRef } = p;
  const v = useVirtualizer({
    count: source.total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 20,
  });
  useImperativeHandle(p.handle, () => ({ scrollToIndex: (i: number) => v.scrollToIndex(i, { align: "auto" }) }), [v]);
  const items = v.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (source.total > 0) source.ensure(first, last);
  }, [source, first, last, p.version]);
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null);

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? 20 : e.key === "PageUp" ? -20 : 0;
    if (step === 0 || source.total === 0) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(source.total - 1, (p.selected < 0 ? -1 : p.selected) + step));
    const row = source.get(i);
    v.scrollToIndex(i, { align: "auto" });
    if (row) p.onSelect(i, row);
  };

  const cols = p.columns.length;
  const cellW = `minmax(90px, ${Math.max(1, Math.floor(100 / Math.max(1, cols)))}%)`;
  return (
    <div className={"listwrap" + (p.dim ? " dim" : "")}>
      {!p.log && cols > 0 && (
        <div className="thead">
          {p.columns.map((c) => (
            <span key={c} className="cell" style={{ flexBasis: cellW }}>
              {c}
            </span>
          ))}
        </div>
      )}
      <div
        className="list"
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onKey}
        onScroll={(e) => p.onAtTop(e.currentTarget.scrollTop <= 4)}
      >
        <div style={{ height: v.getTotalSize(), position: "relative" }}>
          {items.map((it) => {
            const row = source.get(it.index);
            const sel = it.index === p.selected;
            const cls = "row" + (sel ? " sel" : "") + (it.index % 2 ? " odd" : "");
            return (
              <div
                key={it.key}
                className={cls}
                style={{ transform: `translateY(${it.start}px)`, height: ROW_H }}
                onMouseDown={() => row && p.onSelect(it.index, row)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (row && p.log) {
                    p.onSelect(it.index, row);
                    setMenu({ x: e.clientX, y: e.clientY, row });
                  }
                }}
              >
                {!row ? (
                  <span className="loading">…</span>
                ) : p.log ? (
                  <>
                    <span className="ts">{row.ts}</span>
                    <span className={"lvl lvl-" + row.level}>{row.level}</span>
                    <span className="src" title={`${row.source} (${row.kind})`}>
                      {row.source}
                    </span>
                    {/* body_html escapes the text and only adds <font> around template arguments */}
                    <span className="body" dangerouslySetInnerHTML={{ __html: row.html ?? "" }} />
                    {row.trace ? <span className="chain" title="Has a trace">⛓</span> : null}
                  </>
                ) : (
                  (JSON.parse(row.cellsJson ?? "[]") as string[]).map((c, j) => (
                    <span key={j} className="cell" style={{ flexBasis: cellW }} title={c}>
                      {c}
                    </span>
                  ))
                )}
              </div>
            );
          })}
        </div>
      </div>
      {p.live && p.pending > 0 && (
        <button className="chip" onClick={() => scrollRef.current && (scrollRef.current.scrollTop = 0)}>
          ● Live paused: {p.pending} new ▲
        </button>
      )}
      {source.total === 0 && <div className="empty">{p.live ? "Waiting for matching records…" : "No matching records in this time range."}</div>}
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuItem onClick={() => p.onOnlySource(menu.row.source ?? "", menu.row.kind ?? "")}>Only {menu.row.source}</MenuItem>
          <MenuItem onClick={() => p.onFilter("Source", menu.row.source, true)}>Exclude {menu.row.source}</MenuItem>
          <MenuItem onClick={() => p.onFilter("Level", menu.row.level, false)}>Only level {menu.row.level}</MenuItem>
          <MenuItem onClick={() => p.onFilter("Level", menu.row.level, true)}>Exclude level {menu.row.level}</MenuItem>
        </Menu>
      )}
    </div>
  );
}

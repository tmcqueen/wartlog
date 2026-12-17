import { useVirtualizer } from "@tanstack/react-virtual";
import { RefObject, useEffect } from "react";
import { Row } from "./api";
import { RowSource } from "./rows";

export const ROW_H = 24;

type Props = {
  source: RowSource;
  version: number;
  log: boolean;
  columns: string[];
  selected: number;
  onSelect: (i: number, row: Row) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
};

export function LogList({ source, version, log, columns, selected, onSelect, scrollRef }: Props) {
  const v = useVirtualizer({
    count: source.total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 20,
  });
  const items = v.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (source.total > 0) source.ensure(first, last);
  }, [source, first, last]);

  return (
    <div className="listwrap">
      {!log && columns.length > 0 && (
        <div className="row head">
          {columns.map((c) => (
            <span key={c} className="cell">
              {c}
            </span>
          ))}
        </div>
      )}
      <div className="list" ref={scrollRef} tabIndex={0} data-version={version}>
      <div style={{ height: v.getTotalSize(), position: "relative" }}>
        {items.map((it) => {
          const row = source.get(it.index);
          const cls = "row" + (it.index === selected ? " sel" : "") + (it.index % 2 ? " odd" : "");
          return (
            <div
              key={it.key}
              className={cls}
              style={{ transform: `translateY(${it.start}px)`, height: ROW_H }}
              onClick={() => row && onSelect(it.index, row)}
            >
              {!row ? (
                <span className="loading">…</span>
              ) : log ? (
                <>
                  <span className="ts">{row.ts}</span>
                  <span className={"lvl lvl-" + row.level}>{row.level}</span>
                  <span className="src" title={row.kind}>
                    {row.source}
                  </span>
                  {/* body_html in logic.rs escapes the text and only adds <font> for template args */}
                  <span className="body" dangerouslySetInnerHTML={{ __html: row.html ?? "" }} />
                </>
              ) : (
                (JSON.parse(row.cellsJson ?? "[]") as string[]).map((c, j) => (
                  <span key={j} className="cell">
                    {c}
                  </span>
                ))
              )}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}

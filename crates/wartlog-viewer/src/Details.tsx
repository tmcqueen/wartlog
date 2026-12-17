import { useEffect, useRef } from "react";
import { Context, Details as Rec, Trace } from "./api";

export type Tab = "details" | "context" | "trace";

type Props = {
  tab: Tab;
  setTab: (t: Tab) => void;
  rec: Rec | null;
  ctx: Context | null;
  trace: Trace | null;
  onFilter: (column: string, value: unknown, exclude: boolean) => void;
  onContext: (id: number, scope: string) => void;
  onTrace: (id: string) => void;
  onShow: (rid: number) => void;
};

/** Bottom pane: the selected record (every field with only-this / exclude), its context, its trace. */
export function DetailsPane(p: Props) {
  return (
    <div className="details">
      <div className="tabs">
        <button className={p.tab === "details" ? "tab active" : "tab"} onClick={() => p.setTab("details")}>
          Details
        </button>
        <button className={p.tab === "context" ? "tab active" : "tab"} disabled={!p.ctx} onClick={() => p.setTab("context")}>
          Context
        </button>
        <button className={p.tab === "trace" ? "tab active" : "tab"} disabled={!p.trace} onClick={() => p.setTab("trace")}>
          Trace
        </button>
      </div>
      <div className="tabbody">
        {p.tab === "details" && <RecordView {...p} />}
        {p.tab === "context" && p.ctx && <ContextView ctx={p.ctx} onShow={p.onShow} />}
        {p.tab === "trace" && p.trace && <TraceView t={p.trace} onShow={p.onShow} />}
      </div>
    </div>
  );
}

function RecordView({ rec, onFilter, onContext, onTrace }: Props) {
  if (!rec) return <p className="muted pad">Select a record.</p>;
  return (
    <div className="record">
      <div className="ractions">
        <button onClick={() => onContext(rec.id, "source")}>Show context ±50</button>
        {rec.hasThread && <button onClick={() => onContext(rec.id, "thread")}>Same thread</button>}
        {rec.trace && <button onClick={() => onTrace(rec.trace)}>Open trace</button>}
        <span className="grow" />
        <span className="muted">#{rec.id}</span>
      </div>
      <div className="rtime">{rec.time}</div>
      <pre className="rbody">{rec.body}</pre>
      {rec.catalog && <pre className="catalog">{rec.catalog}</pre>}
      <table className="fields">
        <tbody>
          {rec.fields.map((f) => (
            <tr key={f.key} className={f.resource ? "res" : ""}>
              <td className="k" title={f.key}>
                {f.key}
              </td>
              <td className="v">{f.value}</td>
              <td className="act">
                {f.filter && (
                  <>
                    <button className="flat" title="Only this" onClick={() => onFilter(f.filter, f.typed ?? f.value, false)}>
                      ＝
                    </button>
                    <button className="flat" title="Exclude" onClick={() => onFilter(f.filter, f.typed ?? f.value, true)}>
                      ≠
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LogLines({ rows, center, onShow }: { rows: Context["rows"]; center: number; onShow: (rid: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (center >= 0) ref.current?.children[center]?.scrollIntoView({ block: "center" });
  }, [rows, center]);
  return (
    <div className="lines" ref={ref}>
      {rows.map((r, i) => (
        <div key={i} className={"line" + (i === center ? " sel" : "")} onDoubleClick={() => r.rid >= 0 && onShow(r.rid)} title="Double-click for details">
          <span className="ts">{r.ts}</span>
          <span className={"lvl lvl-" + r.level}>{r.level}</span>
          <span className="src">{r.source}</span>
          <span className="body" dangerouslySetInnerHTML={{ __html: r.html ?? "" }} />
        </div>
      ))}
    </div>
  );
}

function ContextView({ ctx, onShow }: { ctx: Context; onShow: (rid: number) => void }) {
  return (
    <div className="ctx">
      <div className="muted pad">
        ±50 records from the same {ctx.scope}. Double-click one to see its details.
      </div>
      <LogLines rows={ctx.rows} center={ctx.center} onShow={onShow} />
    </div>
  );
}

/** A trace: spans as a waterfall (name indented by depth, bar by start and duration), then its logs. */
function TraceView({ t, onShow }: { t: Trace; onShow: (rid: number) => void }) {
  return (
    <div className="trace">
      <div className="thead2">
        <b>Trace {t.id}</b> · {t.spans.items.length} spans, {t.logs.rows.length} logs, {t.spans.total}
      </div>
      <div className="spans">
        {t.spans.items.map((s, i) => (
          <div key={i} className={"span" + (s.status === "error" ? " err" : "")} title={`${s.name} · ${s.kind} · starts ${s.start} · ${s.duration}`}>
            <span className="sname" style={{ paddingLeft: s.depth * 14 }}>
              {s.name}
            </span>
            <span className="ssrc">{s.source}</span>
            <span className="sbar">
              <span style={{ left: `${s.offset * 100}%`, width: `max(2px, ${s.width * 100}%)` }} />
            </span>
            <span className="sdur">{s.duration}</span>
          </div>
        ))}
      </div>
      <LogLines rows={t.logs.rows} center={-1} onShow={onShow} />
    </div>
  );
}

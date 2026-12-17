import { Template } from "./api";

/**
 * The query's results grouped by template (or by body when a record has none), with a count and
 * a sparkline. Click to keep only that template, right click to exclude it.
 */
export function TemplatesView({ items, onPick }: { items: Template[] | null; onPick: (t: string, exclude: boolean) => void }) {
  if (items === null) return <div className="empty">Grouping…</div>;
  if (items.length === 0) return <div className="empty">No templates for this query.</div>;
  return (
    <div className="templates">
      <div className="trow thead">
        <span className="tcount">Count</span>
        <span className="tspark">Over time</span>
        <span className="ttext">Template</span>
        <span className="tlast">Last seen</span>
      </div>
      <div className="tscroll">
        {items.map((t) => {
          const peak = Math.max(1, ...t.spark);
          return (
            <div
              key={t.template}
              className="trow"
              title="Click: only this template · right click: exclude it"
              onClick={() => onPick(t.template, false)}
              onContextMenu={(e) => {
                e.preventDefault();
                onPick(t.template, true);
              }}
            >
              <span className="tcount">{t.count.toLocaleString()}</span>
              <span className="tspark">
                {t.spark.map((v, i) => (
                  <i key={i} style={{ height: v === 0 ? 0 : Math.max(2, (16 * v) / peak) }} />
                ))}
              </span>
              <span className="ttext">{t.template}</span>
              <span className="tlast">{t.last}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

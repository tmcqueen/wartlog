import { useState } from "react";
import { Configured, Refresh, View } from "./api";
import { copyText, Menu, MenuItem } from "./Menu";

type Props = {
  data: Refresh | null;
  views: View[];
  onSource: (display: string, kind: string) => void;
  onView: (v: View) => void;
  onDeleteView: (name: string) => void;
  onAdd: () => void;
  onRemove: (name: string) => void;
  notice: (s: string) => void;
};

/** Sources seen in the data (grouped by kind), saved views, and wartlogd's configured sources. */
export function Sidebar({ data, views, onSource, onView, onDeleteView, onAdd, onRemove, notice }: Props) {
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; c: Configured } | null>(null);
  const groups = data?.sources.groups ?? [];
  const configured = data?.sources.configured ?? [];
  const daemon = data?.daemon ?? false;
  const q = search.toLowerCase();
  return (
    <div className="sidebar">
      <input className="sfilter" placeholder="Filter sources" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="sscroll">
        {groups.map((g) => (
          <div key={g.kind}>
            <div className="sgroup" onClick={() => setClosed({ ...closed, [g.kind]: !closed[g.kind] })}>
              {closed[g.kind] ? "▸" : "▾"} {g.label} <span className="muted">({g.items.length})</span>
            </div>
            {!closed[g.kind] &&
              g.items
                .filter((it) => q === "" || it.display.toLowerCase().includes(q))
                .map((it) => (
                  <div key={it.display} className="sitem" title={`Show only ${it.display} (live)`} onClick={() => onSource(it.display, it.kind)}>
                    {it.display}
                  </div>
                ))}
          </div>
        ))}
        {groups.length === 0 && <p className="muted pad">No data yet. Sources appear here once they send something.</p>}

        <div className="shead">Saved views</div>
        {views.map((v) => (
          <div key={v.name} className="sitem view" title={`${v.query}  (${v.range})`} onClick={() => onView(v)}>
            <span className="grow">{v.name}</span>
            <button
              className="flat x"
              title="Delete this view"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteView(v.name);
              }}
            >
              ✕
            </button>
          </div>
        ))}
        {views.length === 0 && <p className="muted pad">none yet</p>}

        <div className="shead">
          <span className="grow">Configured</span>
          <button className="flat" disabled={!daemon} onClick={onAdd}>
            + Add
          </button>
        </div>
        {configured.map((c) => (
          <div
            key={c.name}
            className="sitem cfg"
            title={`${c.kind}: ${c.state}${c.error ? "\n" + c.error : ""}\n${c.hint}`}
            onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, c })}
          >
            <span className={"dot " + (c.state === "running" ? "ok" : c.state === "disabled" ? "off" : "bad")} />
            <span className="grow">{c.name}</span>
            <span className="muted">{c.received.toLocaleString()}</span>
          </div>
        ))}
        {!daemon && <p className="muted pad">Start wartlogd to see and change sources.</p>}
      </div>
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuItem onClick={() => copyText(menu.c.hint).then(() => notice("Copied how to send to " + menu.c.name))}>Copy how to send</MenuItem>
          <MenuItem onClick={() => onRemove(menu.c.name)}>Remove</MenuItem>
        </Menu>
      )}
    </div>
  );
}

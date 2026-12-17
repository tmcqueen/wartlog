import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import { Details, Info, IpcMode, QueryError, QueryResult, Row } from "./api";
import { fullSweep, idleFrames, ipcThroughput, pageFetchStats, plainScroll, randomJumps, scrollSweep, stats } from "./bench";
import { LogList, ROW_H } from "./LogList";
import { QuerySource, RowSource, TailSource } from "./rows";

const RANGES = ["15m", "1h", "6h", "1d", "7d", "all"];
const LIMITS = [5_000, 50_000, 200_000, 1_000_000];

const empty: RowSource = { total: 0, get: () => undefined, ensure: () => {} };

export function App() {
  const [info, setInfo] = useState<Info | null>(null);
  const [query, setQuery] = useState("logs");
  const [range, setRange] = useState("all");
  const [limit, setLimit] = useState(200_000);
  const [mode, setMode] = useState<IpcMode>("raw");
  const modeRef = useRef<IpcMode>(mode);
  modeRef.current = mode;
  const [source, setSource] = useState<RowSource>(empty);
  const [meta, setMeta] = useState<QueryResult | null>(null);
  const [error, setError] = useState<QueryError | null>(null);
  const [status, setStatus] = useState("Ready");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState(-1);
  const [det, setDet] = useState<Details | null>(null);
  const [live, setLive] = useState(false);
  const [benchOpen, setBenchOpen] = useState(false);
  const [benchLog, setBenchLog] = useState<string[]>([]);
  const [report, setReport] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tailLat = useRef<number[]>([]);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const doQuery = useCallback(
    async (q: string, r: string, lim: number): Promise<QuerySource | null> => {
      setBusy(true);
      setStatus("Running…");
      try {
        const res = await api.runQuery(q, r, lim);
        const src = new QuerySource(res.qid, res.total, () => modeRef.current, bump, (e) => setStatus("Page fetch failed: " + JSON.stringify(e)));
        setError(null);
        setMeta(res);
        setSource((old) => {
          if (old instanceof QuerySource) old.dispose();
          return src;
        });
        setSelected(-1);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        setStatus(
          `${res.total.toLocaleString()} rows in ${res.queryMs.toFixed(0)} ms (wall ${res.wallMs.toFixed(0)} ms)` +
            (res.truncated ? " · truncated at the limit" : "") +
            ` · ${res.blocksScanned} of ${res.blocks} blocks scanned`,
        );
        return src;
      } catch (e) {
        setError(e as QueryError);
        setStatus("Query error");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [bump],
  );

  useEffect(() => {
    api.info().then((i) => {
      setInfo(i);
      doQuery("logs", "all", 200_000).then((src) => {
        if (i.autobench && src) setTimeout(() => runBench(src, i, i.autobench === "quit"), 500);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const select = async (i: number, row: Row) => {
    setSelected(i);
    if (row.rid < 0) return setDet(null);
    try {
      setDet(await api.details(row.rid));
    } catch (e) {
      setStatus((e as QueryError).message);
    }
  };

  const filter = async (column: string, value: unknown, exclude: boolean) => {
    const q = await api.addFilter(query, column, value, exclude);
    setQuery(q);
    doQuery(q, range, limit);
  };

  const toggleLive = async () => {
    if (live) {
      await api.tailStop();
      setLive(false);
      return;
    }
    const tail = new TailSource();
    tailLat.current = [];
    try {
      await api.tailStart(query, (m) => {
        if (m.error) {
          setStatus("Live tail stopped: " + m.error);
          setLive(false);
          return;
        }
        if (m.lagged) return setStatus(`Live tail fell behind; skipped ${m.lagged} records`);
        tail.push(m.rows);
        bump();
        requestAnimationFrame(() => {
          if (m.sentAt) tailLat.current.push(Date.now() - m.sentAt);
          const el = scrollRef.current;
          if (el) el.scrollTop = el.scrollHeight;
          const s = stats(tailLat.current) as { p50?: number; p95?: number };
          setStatus(`Live: ${tail.total.toLocaleString()} rows · Rust→painted p50 ${s.p50 ?? "-"} ms, p95 ${s.p95 ?? "-"} ms`);
        });
      });
      setSource(tail);
      setMeta(null);
      setLive(true);
      setStatus("Live: waiting for records…");
    } catch (e) {
      setStatus((e as QueryError).message ?? String(e));
    }
  };

  const runBench = async (start: QuerySource | null, inf: Info | null, quitAfter: boolean) => {
    const lines: string[] = [];
    const log = (s: string) => {
      lines.push(s);
      setBenchLog([...lines]);
      console.log("[bench]", s);
    };
    setBenchOpen(true);
    setReport("");
    const el = scrollRef.current!;
    const results: Record<string, unknown> = {};
    try {
      let src = start;
      if (!src || src.total < 10_000) src = await doQuery("logs", "all", 200_000);
      if (!src || src.total === 0) throw new Error("the store has no rows to scroll; make one with --gen");
      log(`rows: ${src.total}`);
      results.idle = await idleFrames(3, log);
      results.plainScroll3000 = await plainScroll(3000, 5, log);
      results.ipc = await ipcThroughput(log);
      for (const m of ["json", "raw"] as const) {
        setMode(m);
        modeRef.current = m;
        const fresh = await doQuery("logs", "all", src.total);
        await new Promise((r) => setTimeout(r, 300));
        const r: Record<string, unknown> = {};
        r.coldFullSweep3s = await fullSweep(el, fresh!, 3, log);
        const fresh2 = await doQuery("logs", "all", src.total);
        await new Promise((r) => setTimeout(r, 300));
        r.coldFullSweep10s = await fullSweep(el, fresh2!, 10, log);
        r.warmFullSweep3s = await fullSweep(el, fresh2!, 3, log);
        r.warmSweep3000 = await scrollSweep(el, fresh2!, 3000, 6, log);
        r.fling20000 = await scrollSweep(el, fresh2!, 20000, 4, log);
        r.jumps = await randomJumps(el, fresh2!, 20, log);
        results[m] = r;
      }
      results.pageFetch = pageFetchStats();
    } catch (e) {
      log("failed: " + (e instanceof Error ? e.message : JSON.stringify(e)));
      results.error = String(e);
    }
    const rep = {
      when: new Date().toISOString(),
      info: inf ?? info,
      userAgent: navigator.userAgent,
      devicePixelRatio: window.devicePixelRatio,
      window: { w: window.innerWidth, h: window.innerHeight, visibleRows: Math.floor(el.clientHeight / ROW_H) },
      results,
    };
    try {
      const path = await api.saveReport(rep);
      log("report saved to " + path);
    } catch (e) {
      log("could not save the report: " + JSON.stringify(e));
    }
    setReport(JSON.stringify(rep, null, 2));
    if (quitAfter) await api.quit();
  };

  return (
    <div className="app">
      <QueryBar
        query={query}
        setQuery={setQuery}
        error={error}
        onRun={() => doQuery(query, range, limit)}
        busy={busy}
      />
      <div className="toolbar">
        <label>
          Range{" "}
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Limit{" "}
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {LIMITS.map((l) => (
              <option key={l} value={l}>
                {l.toLocaleString()}
              </option>
            ))}
          </select>
        </label>
        <label title="How a page of rows crosses from Rust to the webview">
          IPC{" "}
          <select value={mode} onChange={(e) => setMode(e.target.value as IpcMode)}>
            <option value="raw">raw bytes</option>
            <option value="json">serde JSON</option>
          </select>
        </label>
        <button onClick={() => doQuery(query, range, limit)} disabled={busy}>
          Run (F5)
        </button>
        <button className={live ? "on" : ""} onClick={toggleLive} disabled={!info?.daemon && !live} title={info?.daemon ? "" : "needs wartlogd"}>
          {live ? "Stop live" : "Live tail"}
        </button>
        <span className="grow" />
        <button onClick={() => api.openGpuInfo().catch((e) => setStatus(String(e?.message ?? e)))} title="WebKitGTK's own report: is rendering hardware accelerated?">
          webkit://gpu
        </button>
        <button onClick={() => setBenchOpen(!benchOpen)}>Bench</button>
      </div>
      <div className="main">
        <LogList
          source={source}
          version={version}
          log={meta?.log ?? true}
          columns={meta?.columns ?? []}
          selected={selected}
          onSelect={select}
          scrollRef={scrollRef}
        />
        {det && <DetailsPane d={det} onFilter={filter} onClose={() => setDet(null)} />}
        {benchOpen && (
          <div className="bench">
            <h3>Measurements</h3>
            <p>Runs IPC throughput, then for each IPC mode: a cold and a warm scroll at 3000 px/s, a 20000 px/s fling, and 20 random jumps. Takes about a minute; don't touch the window while it runs.</p>
            <button onClick={() => runBench(source instanceof QuerySource ? source : null, info, false)}>Run all</button>
            <pre className="benchlog">{benchLog.join("\n")}</pre>
            {report && (
              <>
                <button onClick={() => navigator.clipboard.writeText(report)}>Copy report</button>
                <pre className="report">{report}</pre>
              </>
            )}
          </div>
        )}
      </div>
      <div className="status">
        <span>{status}</span>
        <span className="grow" />
        <span>
          {info ? `${info.host} · ${info.gpus.join(", ") || "no GPU info"} · Tauri ${info.tauri}${info.debugBuild ? " (debug build!)" : ""}` : ""}
        </span>
        <span>{info ? ` · ${info.store} · ${info.records?.toLocaleString() ?? "no store"} records · daemon ${info.daemon ? "up" : "down"}` : ""}</span>
      </div>
    </div>
  );
}

function QueryBar(p: { query: string; setQuery: (s: string) => void; error: QueryError | null; onRun: () => void; busy: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [comp, setComp] = useState<api.Completion | null>(null);
  const [ci, setCi] = useState(0);

  const refresh = async (text: string, cursor: number) => {
    const c = await api.complete(text, cursor);
    setComp(c.items.length ? c : null);
    setCi(0);
  };
  const accept = (i: number) => {
    if (!comp) return;
    const t = comp.items[i].text;
    const next = p.query.slice(0, comp.start) + t + p.query.slice(comp.end);
    p.setQuery(next);
    setComp(null);
    const pos = comp.start + t.length;
    requestAnimationFrame(() => ref.current?.setSelectionRange(pos, pos));
  };

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === "F5") {
        e.preventDefault();
        p.onRun();
      } else if (e.key === "k" && e.ctrlKey) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [p]);

  const err = p.error;
  return (
    <div className="querybar">
      <input
        ref={ref}
        className={err ? "bad" : ""}
        value={p.query}
        spellCheck={false}
        placeholder='logs | where Level == "error"'
        onChange={(e) => {
          p.setQuery(e.target.value);
          refresh(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onBlur={() => setTimeout(() => setComp(null), 150)}
        onKeyDown={(e) => {
          if (comp && e.key === "ArrowDown") (e.preventDefault(), setCi((ci + 1) % comp.items.length));
          else if (comp && e.key === "ArrowUp") (e.preventDefault(), setCi((ci - 1 + comp.items.length) % comp.items.length));
          else if (comp && e.key === "Tab") (e.preventDefault(), accept(ci));
          else if (comp && e.key === "Escape") setComp(null);
          else if (e.key === " " && e.ctrlKey) (e.preventDefault(), refresh(p.query, e.currentTarget.selectionStart ?? p.query.length));
          else if (e.key === "Enter") comp && p.query.slice(comp.start, comp.end) !== "" ? (e.preventDefault(), accept(ci)) : p.onRun();
        }}
      />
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
      {err && (
        <div className="error">
          {err.message}
          {err.start >= 0 && (
            <code>
              {p.query.slice(0, err.start)}
              <mark>{p.query.slice(err.start, err.end)}</mark>
              {p.query.slice(err.end)}
            </code>
          )}
        </div>
      )}
    </div>
  );
}

function DetailsPane({ d, onFilter, onClose }: { d: Details; onFilter: (c: string, v: unknown, ex: boolean) => void; onClose: () => void }) {
  return (
    <div className="details">
      <div className="dhead">
        <b>{d.time}</b>
        <span className="grow" />
        <button onClick={onClose}>×</button>
      </div>
      <pre className="dbody">{d.body}</pre>
      {d.catalog && <pre className="catalog">{d.catalog}</pre>}
      <table>
        <tbody>
          {d.fields.map((f) => (
            <tr key={f.key} className={f.resource ? "res" : ""}>
              <td className="k">{f.key}</td>
              <td className="v">{f.value}</td>
              <td className="act">
                {f.filter && (
                  <>
                    <button title="only this value" onClick={() => onFilter(f.filter, f.typed ?? f.value, false)}>
                      +
                    </button>
                    <button title="exclude this value" onClick={() => onFilter(f.filter, f.typed ?? f.value, true)}>
                      −
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="dfoot">record {d.id} · observed {d.observed}</div>
    </div>
  );
}

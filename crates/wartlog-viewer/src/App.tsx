import { useCallback, useEffect, useRef, useState } from "react";
import { AddSourceDialog } from "./AddSourceDialog";
import * as api from "./api";
import { Context, Details, Info, IpcMode, QueryError, QueryResult, Refresh, Row, Template, Trace, View } from "./api";
import { BenchPanel, runBench } from "./Bench";
import { DetailsPane, Tab } from "./Details";
import { ListHandle, LogList } from "./LogList";
import { Dialog } from "./Menu";
import { QueryBar, QueryBarHandle } from "./QueryBar";
import { QuerySource, ResultView } from "./rows";
import { Sidebar } from "./Sidebar";
import { useSplit } from "./split";
import { TemplatesView } from "./TemplatesView";

const RANGES = [
  { value: "5m", text: "Last 5 min" },
  { value: "15m", text: "Last 15 min" },
  { value: "1h", text: "Last hour" },
  { value: "6h", text: "Last 6 hours" },
  { value: "24h", text: "Last 24 hours" },
  { value: "7d", text: "Last 7 days" },
  { value: "30d", text: "Last 30 days" },
  { value: "all", text: "All time" },
];
/** Rows a query keeps in memory; the list pages through them. */
const LIMIT = 200_000;

export function App() {
  const [info, setInfo] = useState<Info | null>(null);
  const [data, setData] = useState<Refresh | null>(null);
  const [views, setViews] = useState<View[]>([]);
  const [text, setText] = useState("logs");
  const [query, setQuery] = useState("logs");
  const [range, setRange] = useState("1h");
  const [view, setView] = useState<ResultView>(() => new ResultView(null));
  const [meta, setMeta] = useState<QueryResult | null>(null);
  const [error, setError] = useState<QueryError | null>(null);
  const [status, setStatus] = useState("Ready");
  const [notice, setNoticeText] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [sel, setSel] = useState(-1);
  const [rec, setRec] = useState<Details | null>(null);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [wantLive, setWantLive] = useState(true);
  const [live, setLive] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [benchOpen, setBenchOpen] = useState(false);
  const [mode, setModeState] = useState<IpcMode>("raw");
  const modeRef = useRef<IpcMode>("raw");
  const setMode = (m: IpcMode) => {
    modeRef.current = m;
    setModeState(m);
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<ListHandle | null>(null);
  const barRef = useRef<QueryBarHandle | null>(null);
  const findRef = useRef<HTMLInputElement | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const selRef = useRef(sel);
  selRef.current = sel;
  const atTop = useRef(true);
  const tailGen = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const side = useSplit("x", 260, 160, 520);
  const bottom = useSplit("y", 300, 80, 900, true);

  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const say = useCallback((s: string) => {
    setNoticeText(s);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNoticeText(""), 6000);
  }, []);

  // ---- live tail: rows go above the query result; while scrolled away they wait ----
  const stopTail = useCallback(async () => {
    tailGen.current++;
    setLive(false);
    await api.tailStop().catch(() => {});
  }, []);

  const startTail = useCallback(
    async (q: string) => {
      const gen = ++tailGen.current;
      try {
        await api.tailStart(q, (m) => {
          if (gen !== tailGen.current) return;
          if (m.error) {
            setLive(false);
            say("Live tail stopped: " + m.error);
            return;
          }
          if (m.lagged) return say(`Live tail fell behind; skipped ${m.lagged} records`);
          if (!m.log || !(metaRef.current?.log ?? true) || m.rows.length === 0) return;
          const n = viewRef.current.add(m.rows, atTop.current);
          if (n > 0) setSel((s) => (s >= 0 ? s + n : s));
          bump();
        });
        if (gen === tailGen.current) setLive(true);
      } catch (e) {
        if (gen === tailGen.current) {
          setLive(false);
          say(api.errText(e));
        }
      }
    },
    [bump, say],
  );

  // ---- queries ----
  const runQuery = useCallback(
    async (q: string, r: string, limit = LIMIT): Promise<QuerySource | null> => {
      setBusy(true);
      setStatus("Running…");
      try {
        const res = await api.runQuery(q, r, limit);
        const src = new QuerySource(res.qid, res.total, () => modeRef.current, bump, (e) => say("Could not load rows: " + api.errText(e)));
        const v = new ResultView(src);
        setError(null);
        setMeta(res);
        setView((old) => {
          old.dispose();
          return v;
        });
        viewRef.current = v;
        metaRef.current = res;
        setSel(-1);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        atTop.current = true;
        setStatus(
          `${res.total.toLocaleString()} rows in ${res.queryMs.toFixed(0)} ms` +
            (res.truncated ? ` (newest ${res.total.toLocaleString()}; add take or narrow the range for more)` : "") +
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
    [bump, say],
  );

  const run = useCallback(
    async (q = text, r = range, opts: { live?: boolean } = {}) => {
      setText(q);
      setQuery(q);
      setRange(r);
      const ok = await runQuery(q, r);
      if (showTemplates) {
        setTemplates(null);
        api.templates(q, r).then(setTemplates, (e) => say(api.errText(e)));
      }
      const goLive = opts.live ?? wantLive;
      if (ok && goLive && data?.daemon) startTail(q);
      else stopTail();
    },
    [text, range, runQuery, showTemplates, wantLive, data, startTail, stopTail, say],
  );

  const filter = async (column: string, value: unknown, exclude: boolean) => run(await api.addFilter(query, column, value, exclude));
  const openSource = async (display: string, kind: string) => {
    setWantLive(true);
    run(await api.onlySource(query, display, kind), range, { live: true });
  };
  const toggleLive = () => {
    if (live) {
      setWantLive(false);
      stopTail();
    } else {
      setWantLive(true);
      startTail(query);
    }
  };
  const toggleTemplates = () => {
    const on = !showTemplates;
    setShowTemplates(on);
    if (on) {
      setTemplates(null);
      api.templates(query, range).then(setTemplates, (e) => say(api.errText(e)));
    }
  };

  // ---- selection, details, context, trace ----
  const showDetails = useCallback(
    async (rid: number) => {
      if (rid < 0) return setRec(null);
      try {
        setRec(await api.details(rid));
      } catch (e) {
        say(api.errText(e));
      }
    },
    [say],
  );
  const select = (i: number, row: Row) => {
    setSel(i);
    setTab("details");
    showDetails(row.rid);
  };
  const loadContext = async (id: number, scope: string) => {
    try {
      setCtx(await api.context(id, scope));
      setTab("context");
    } catch (e) {
      say(api.errText(e));
    }
  };
  const loadTrace = async (id: string) => {
    try {
      setTrace(await api.trace(id));
      setTab("trace");
    } catch (e) {
      say(api.errText(e));
    }
  };

  // ---- find in results ("/") ----
  const findNext = async (what = findText) => {
    const t = what.toLowerCase();
    if (!t) return;
    const v = viewRef.current;
    const n = v.liveCount;
    const hay = (r: Row) => (r.html ?? r.text ?? "").replace(/<[^>]*>/g, "").toLowerCase();
    const cur = selRef.current;
    for (let i = Math.max(0, cur + 1); i < n; i++) {
      const r = v.get(i);
      if (r && hay(r).includes(t)) return jumpTo(i);
    }
    const m = metaRef.current;
    if (!v.query || !m) return;
    const from = Math.max(-1, cur - n);
    const hit = await api.findRow(m.qid, from, what, 1);
    if (hit === null) return say(`"${what}" not found`);
    jumpTo(hit + n);
  };
  const jumpTo = (i: number) => {
    listRef.current?.scrollToIndex(i);
    setSel(i);
    // the row may not be loaded yet; details come from the record id once it is
    const tryDetails = (k: number) => {
      const r = viewRef.current.get(i);
      if (r) showDetails(r.rid);
      else if (k < 50) setTimeout(() => tryDetails(k + 1), 40);
    };
    tryDetails(0);
  };

  // ---- sources and daemon ----
  const doRefresh = useCallback(async (): Promise<Refresh | null> => {
    try {
      const d = await api.refresh();
      setData(d);
      return d;
    } catch (e) {
      say(api.errText(e));
      return null;
    }
  }, [say]);
  const daemonCall = async (p: Promise<unknown>, ok: string) => {
    try {
      await p;
      say(ok);
    } catch (e) {
      say(api.errText(e));
    }
    setTimeout(doRefresh, 400);
  };
  const startDaemon = async () => {
    say(await api.startDaemon());
    setTimeout(doRefresh, 500);
  };

  // live tail follows the daemon: off when it goes away, back on when it returns
  useEffect(() => {
    if (!data) return;
    if (!data.daemon && live) stopTail();
    else if (data.daemon && wantLive && !live && !error && metaRef.current) startTail(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.daemon]);

  // ---- start ----
  useEffect(() => {
    api.info().then(async (i) => {
      setInfo(i);
      setViews(i.views);
      if (i.dev) setBenchOpen(true);
      const d = await doRefresh();
      if (i.autobench) {
        runBench({ info: i, scrollRef, query: runQuery, mode: modeRef.current, setMode }, (s) => console.log("[bench]", s), i.autobench === "quit");
        return;
      }
      const ok = await runQuery("logs", "1h");
      if (ok && d?.daemon) startTail("logs");
      if (i.step) screenshotStep(i.step);
    });
    const t = setInterval(doRefresh, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // WARTLOG_SCREENSHOT_STEP drives the UI into one state, for checks (details, context, trace,
  // templates, error, add, find, menu, pause).
  const screenshotStep = async (s: string) => {
    await new Promise((r) => setTimeout(r, 600));
    const v = viewRef.current;
    if (s === "details" || s === "context") {
      const r = v.get(5);
      if (r) select(5, r);
      if (s === "context" && r) loadContext(r.rid, "source");
    }
    if (s === "trace") {
      for (let i = 0; i < Math.min(v.total, 200); i++) {
        const r = v.get(i);
        if (r?.trace) {
          select(i, r);
          loadTrace(r.trace);
          break;
        }
      }
    }
    if (s === "templates") toggleTemplates();
    if (s === "pause" && scrollRef.current) scrollRef.current.scrollTop = 240;
    if (s === "error") run('logs | where Level = "error"');
    if (s === "add") setAddOpen(true);
    if (s === "find") {
      setFindOpen(true);
      setFindText("timed out");
      await findNext("timed out");
    }
    if (s === "menu") {
      const el = scrollRef.current?.querySelectorAll(".row")[3];
      el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 500, clientY: 200 }));
    }
  };

  // ---- keys ----
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.key === "F5") {
        e.preventDefault();
        run();
      } else if (e.key === "k" && e.ctrlKey) {
        e.preventDefault();
        barRef.current?.focus();
      } else if (e.key === "l" && e.ctrlKey) {
        e.preventDefault();
        if (data?.daemon) toggleLive();
      } else if (e.key === "B" && e.ctrlKey && e.shiftKey) {
        e.preventDefault();
        setBenchOpen((b) => !b);
      } else if (e.key === "/" && !inField) {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findRef.current?.focus(), 0);
      } else if (e.key === "Escape" && !inField) {
        setSel(-1);
        setRec(null);
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });

  const onAtTop = (top: boolean) => {
    atTop.current = top;
    if (top && view.pending.length > 0) {
      const n = view.flush();
      setSel((s) => (s >= 0 ? s + n : s));
      bump();
    }
  };

  const daemon = data?.daemon ?? false;
  return (
    <div className="app">
      <div className="toolbar">
        <select value={range} onChange={(e) => run(text, e.target.value)} title="Time range">
          {RANGES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.text}
            </option>
          ))}
        </select>
        <QueryBar ref={barRef} text={text} setText={setText} error={error} onRun={(q) => run(q)} />
        <button onClick={() => run()} title="Run the query (Enter, F5)">
          Run
        </button>
        <button className={live ? "on" : ""} onClick={toggleLive} disabled={!daemon} title={daemon ? "Live tail (Ctrl+L)" : "Live tail needs wartlogd"}>
          {live ? "● Live" : "○ Live"}
        </button>
        <button className={showTemplates ? "on" : ""} onClick={toggleTemplates} title="Group the results by message template">
          Templates
        </button>
        <button onClick={() => setSaveOpen(true)}>Save view</button>
      </div>
      {!daemon && data && (
        <div className="banner">
          <span className="grow">wartlogd is not running. Search, context, templates and traces work from the files; live tail and source changes are off.</span>
          <button onClick={startDaemon}>Start wartlogd</button>
        </div>
      )}
      {error && <div className="qerror">⚠ {error.message}</div>}
      <div className="main">
        <div style={{ width: side.size, flex: "none", display: "flex" }}>
          <Sidebar
            data={data}
            views={views}
            onSource={openSource}
            onView={(v) => run(v.query, v.range)}
            onDeleteView={(n) => api.deleteView(n).then(setViews, (e) => say(api.errText(e)))}
            onAdd={() => setAddOpen(true)}
            onRemove={(n) => daemonCall(api.removeSource(n), "Source removed")}
            notice={say}
          />
        </div>
        <div className="splitter x" onMouseDown={side.start} />
        <div className="center">
          <div className="upper">
            {showTemplates ? (
              <TemplatesView items={templates} onPick={(t, ex) => filter("Template", t, ex)} />
            ) : (
              <LogList
                source={view}
                version={version}
                log={meta?.log ?? true}
                columns={meta?.columns ?? []}
                selected={sel}
                onSelect={select}
                onFilter={filter}
                onOnlySource={openSource}
                scrollRef={scrollRef}
                handle={listRef}
                onAtTop={onAtTop}
                live={live}
                pending={view.pending.length}
                dim={error !== null}
              />
            )}
            {findOpen && (
              <div className="findbar">
                Find:
                <input
                  ref={findRef}
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") findNext();
                    if (e.key === "Escape") {
                      setFindOpen(false);
                      scrollRef.current?.focus();
                    }
                  }}
                />
                <button onClick={() => findNext()}>Next</button>
                <button className="flat" onClick={() => setFindOpen(false)}>
                  ✕
                </button>
              </div>
            )}
          </div>
          <div className="splitter y" onMouseDown={bottom.start} />
          <div style={{ height: bottom.size, flex: "none", display: "flex", minHeight: 0 }}>
            <DetailsPane
              tab={tab}
              setTab={setTab}
              rec={rec}
              ctx={ctx}
              trace={trace}
              onFilter={filter}
              onContext={loadContext}
              onTrace={loadTrace}
              onShow={(rid) => {
                setTab("details");
                showDetails(rid);
              }}
            />
          </div>
        </div>
        {benchOpen && <BenchPanel info={info} scrollRef={scrollRef} query={runQuery} mode={mode} setMode={setMode} onClose={() => setBenchOpen(false)} />}
      </div>
      <div className="status">
        {busy && <span className="spinner" />}
        <span className="grow ell">{status}</span>
        {notice && <span className="notice ell">{notice}</span>}
        <span className="muted ell store" title={info?.store}>
          {info?.store}
        </span>
      </div>
      {addOpen && <AddSourceDialog onClose={() => setAddOpen(false)} onAdd={(role, toml) => daemonCall(api.addSource(role, toml), "Source added; wartlogd is starting it")} />}
      {saveOpen && <SaveView query={query} range={range} onClose={() => setSaveOpen(false)} onSave={(n) => api.saveView(n, query, range).then(setViews, (e) => say(api.errText(e)))} />}
    </div>
  );
}

function SaveView({ query, range, onSave, onClose }: { query: string; range: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const save = () => {
    if (name.trim() !== "") onSave(name.trim());
    onClose();
  };
  return (
    <Dialog title="Save view" onClose={onClose} width={420}>
      <p>Name for this query and time range</p>
      <input autoFocus value={name} placeholder="foo errors" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} style={{ width: "100%" }} />
      <p className="muted ell">
        {query} · {range}
      </p>
      <div className="dbuttons">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={save}>
          Save
        </button>
      </div>
    </Dialog>
  );
}

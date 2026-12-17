import { RefObject, useState } from "react";
import * as api from "./api";
import { Info, IpcMode } from "./api";
import { fullSweep, idleFrames, ipcThroughput, pageFetchStats, plainScroll, randomJumps, scrollSweep } from "./bench";
import { ROW_H } from "./LogList";
import { QuerySource } from "./rows";

type Props = {
  info: Info | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  query: (q: string, range: string, limit: number) => Promise<QuerySource | null>;
  mode: IpcMode;
  setMode: (m: IpcMode) => void;
};

/**
 * Developer panel (Ctrl+Shift+B, or WARTLOG_DEV=1): the rendering and IPC measurements from the
 * spike, so a WebKitGTK or driver regression can be measured the same way. WARTLOG_AUTOBENCH=quit
 * runs it at start, saves the report under ~/.cache/wartlog-viewer and quits.
 */
export async function runBench(p: Props, log: (s: string) => void, quitAfter: boolean): Promise<string> {
  const el = p.scrollRef.current!;
  const results: Record<string, unknown> = {};
  try {
    const first = await p.query("logs", "all", 200_000);
    if (!first || first.total === 0) throw new Error("the store has no rows to scroll; make one with --gen");
    const total = first.total;
    log(`rows: ${total}`);
    results.idle = await idleFrames(3, log);
    results.plainScroll3000 = await plainScroll(3000, 5, log);
    results.ipc = await ipcThroughput(log);
    for (const m of ["json", "raw"] as const) {
      p.setMode(m);
      const fresh = await p.query("logs", "all", total);
      await new Promise((r) => setTimeout(r, 300));
      const r: Record<string, unknown> = {};
      r.coldFullSweep3s = await fullSweep(el, fresh!, 3, log);
      const src = await p.query("logs", "all", total);
      await new Promise((r) => setTimeout(r, 300));
      r.coldFullSweep10s = await fullSweep(el, src!, 10, log);
      r.warmFullSweep3s = await fullSweep(el, src!, 3, log);
      r.warmSweep3000 = await scrollSweep(el, src!, 3000, 6, log);
      r.fling20000 = await scrollSweep(el, src!, 20000, 4, log);
      r.jumps = await randomJumps(el, src!, 20, log);
      results[m] = r;
    }
    p.setMode("raw");
    results.pageFetch = pageFetchStats();
  } catch (e) {
    log("failed: " + (e instanceof Error ? e.message : JSON.stringify(e)));
    results.error = String(e);
  }
  const rep = {
    when: new Date().toISOString(),
    info: p.info,
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    window: { w: window.innerWidth, h: window.innerHeight, visibleRows: Math.floor(el.clientHeight / ROW_H) },
    results,
  };
  try {
    log("report saved to " + (await api.saveReport(rep)));
  } catch (e) {
    log("could not save the report: " + api.errText(e));
  }
  if (quitAfter) await api.quit();
  return JSON.stringify(rep, null, 2);
}

export function BenchPanel(p: Props & { onClose: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  const [report, setReport] = useState("");
  const [running, setRunning] = useState(false);
  const go = async () => {
    const acc: string[] = [];
    setRunning(true);
    setReport("");
    const rep = await runBench(
      p,
      (s) => {
        acc.push(s);
        setLines([...acc]);
      },
      false,
    );
    setReport(rep);
    setRunning(false);
  };
  return (
    <div className="bench">
      <div className="dhead">
        <b>Measurements</b>
        <span className="grow" />
        <button className="flat" onClick={p.onClose}>
          ✕
        </button>
      </div>
      <p className="muted">
        Idle frame rate, plain HTML scroll, IPC throughput, then for each IPC mode full-length and steady scrolls and random jumps. About two minutes; don't touch the window while it runs. Runs the query <code>logs</code> over all time.
      </p>
      <label>
        IPC for pages{" "}
        <select value={p.mode} onChange={(e) => p.setMode(e.target.value as IpcMode)}>
          <option value="raw">raw bytes</option>
          <option value="json">serde JSON</option>
        </select>
      </label>{" "}
      <button onClick={go} disabled={running}>
        Run all
      </button>{" "}
      <button onClick={() => api.openGpuInfo().catch(() => {})}>webkit://gpu</button>
      <pre className="benchlog">{lines.join("\n")}</pre>
      {report && <pre className="report">{report}</pre>}
    </div>
  );
}

// Thin wrappers over the Tauri commands in src-tauri/src/lib.rs, with timing.
import { Channel, invoke } from "@tauri-apps/api/core";

export type Row = {
  rid: number;
  ts?: string;
  level?: string;
  source?: string;
  kind?: string;
  html?: string;
  trace?: string;
  cellsJson?: string;
  text?: string;
};

export type Page = { log: boolean; columns: string[]; rows: Row[]; offset: number; rustMs: number };

export type QueryResult = {
  qid: number;
  total: number;
  log: boolean;
  columns: string[];
  truncated: boolean;
  queryMs: number;
  wallMs: number;
  blocks: number;
  blocksScanned: number;
};

export type QueryError = { message: string; start: number; end: number };

export type View = { name: string; query: string; range: string };

export type Info = {
  store: string;
  views: View[];
  dev: boolean;
  step: string | null;
  records: number | null;
  daemon: boolean;
  host: string;
  cpu: string;
  gpus: string[];
  env: Record<string, string>;
  autobench: string | null;
  tauri: string;
  debugBuild: boolean;
};

export type Field = { key: string; value: string; typed?: unknown; filter: string; resource?: boolean };
export type Details = {
  id: number;
  hasThread: boolean;
  time: string;
  observed: string;
  body: string;
  trace: string;
  catalog: string;
  fields: Field[];
};

export type Completion = { start: number; end: number; items: { text: string; kind: string }[] };

export type IpcMode = "json" | "raw";

/** Every page fetch, for the report: ms is the JS round trip, rustMs the Rust share of it. */
export const fetchLog: { ms: number; rustMs: number; rows: number; mode: IpcMode }[] = [];

export const info = () => invoke<Info>("info");

export const runQuery = (kql: string, range: string, limit: number) => invoke<QueryResult>("run_query", { kql, range, limit });

export async function fetchPage(qid: number, offset: number, count: number, mode: IpcMode): Promise<Page> {
  const t0 = performance.now();
  let page: Page;
  if (mode === "raw") {
    const buf = await invoke<ArrayBuffer>("fetch_rows_raw", { qid, offset, count });
    page = JSON.parse(new TextDecoder().decode(buf));
  } else {
    page = await invoke<Page>("fetch_rows", { qid, offset, count });
  }
  fetchLog.push({ ms: performance.now() - t0, rustMs: page.rustMs, rows: page.rows.length, mode });
  return page;
}

export const details = (id: number) => invoke<Details>("details", { id });
export const complete = (text: string, cursor: number) => invoke<Completion>("complete", { text, cursor });
export const addFilter = (query: string, column: string, value: unknown, exclude: boolean) =>
  invoke<string>("add_filter", { query, column, value, exclude });

export type TailMsg = Page & { sentAt?: number; lagged?: number; error?: string };
export function tailStart(kql: string, onRows: (m: TailMsg) => void) {
  const ch = new Channel<TailMsg>();
  ch.onmessage = onRows;
  return invoke<void>("tail_start", { kql, onRows: ch });
}
export const tailStop = () => invoke<void>("tail_stop");

export const ipcPayload = (bytes: number, raw: boolean) => invoke<ArrayBuffer>("ipc_payload", { bytes, raw });
export const ipcPayloadJson = (bytes: number) => invoke<string>("ipc_payload_json", { bytes });
export const saveReport = (report: unknown) => invoke<string>("save_report", { report });
export const quit = () => invoke<void>("quit");
export const openGpuInfo = () => invoke<void>("open_gpu_info");

export type SourceGroup = { kind: string; label: string; items: { display: string; kind: string }[] };
export type Configured = { name: string; kind: string; role: string; state: string; received: number; error: string; hint: string; enabled: boolean };
export type Refresh = { daemon: boolean; sources: { groups: SourceGroup[]; configured: Configured[] } };
export type Context = Page & { center: number; scope: string };
export type Span = { name: string; source: string; status: string; kind: string; start: string; duration: string; offset: number; width: number; depth: number; rid: number };
export type Trace = { id: string; spans: { total: string; items: Span[] }; logs: Page };
export type Template = { template: string; count: number; spark: number[]; first: string; last: string };

export const onlySource = (query: string, display: string, kind: string) => invoke<string>("only_source", { query, display, kind });
export const refresh = () => invoke<Refresh>("refresh");
export const saveView = (name: string, query: string, range: string) => invoke<View[]>("save_view", { name, query, range });
export const deleteView = (name: string) => invoke<View[]>("delete_view", { name });
export const context = (id: number, scope: string) => invoke<Context>("context", { id, scope });
export const trace = (traceId: string) => invoke<Trace>("trace", { traceId });
export const templates = (query: string, range: string) => invoke<Template[]>("templates", { query, range });
export const findRow = (qid: number, from: number, text: string, dir: number) => invoke<number | null>("find_row", { qid, from, text, dir });
export const startDaemon = () => invoke<string>("start_daemon");
export const addSource = (role: string, config: string) => invoke<void>("add_source", { role, config });
export const removeSource = (name: string) => invoke<void>("remove_source", { name });

/** The message of a command error (commands reject with { message, start, end }). */
export function errText(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

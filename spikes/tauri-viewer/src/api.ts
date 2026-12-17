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

export type Info = {
  store: string;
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

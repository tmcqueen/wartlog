//! Throwaway spike: the WartLog viewer as Tauri 2 + React.
//!
//! The question it answers is whether WebKitGTK on KDE Wayland is smooth enough for a log viewer,
//! so the backend keeps a whole query result in memory and the UI pulls pages of rows on demand
//! (a virtualized list), instead of pushing every row as JSON like the Qt viewer does today.
//!
//! The Qt viewer's `logic.rs` has no Qt in it, so it is compiled in here unchanged.

#[allow(dead_code)]
#[path = "../../../../crates/wartlog-viewer/src/logic.rs"]
mod logic;

pub mod gen;

use serde_json::{json, Value as J};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::ipc::{Channel, Response as RawResponse};
use tauri::{Manager, State};
use wartlog_api::proto::{Request, Response, Schema, Table};
use wartlog_api::{ops, Client};
use wartlog_store::Snapshot;

const ACCENT: &str = "#3daee9";

struct Current {
    qid: u64,
    table: Arc<Table>,
}

pub struct AppState {
    root: PathBuf,
    socket: PathBuf,
    schema: Arc<Mutex<Schema>>,
    current: Mutex<Option<Current>>,
    next_qid: AtomicU64,
    tail_stop: Mutex<Option<Arc<AtomicBool>>>,
}

fn snapshot(root: &Path) -> anyhow::Result<Snapshot> {
    if !root.exists() {
        anyhow::bail!("no store at {}: set WARTLOG_STORE, or make one with --gen", root.display());
    }
    Snapshot::open(root)
}

fn err(e: impl std::fmt::Display) -> J {
    json!({ "message": format!("{e:#}"), "start": -1, "end": -1 })
}

fn webkit_env() -> J {
    let keys = [
        "WEBKIT_DISABLE_DMABUF_RENDERER",
        "WEBKIT_DISABLE_COMPOSITING_MODE",
        "__NV_DISABLE_EXPLICIT_SYNC",
        "GDK_BACKEND",
        "WAYLAND_DISPLAY",
        "XDG_SESSION_TYPE",
        "XDG_CURRENT_DESKTOP",
    ];
    let mut m = serde_json::Map::new();
    for k in keys {
        if let Ok(v) = std::env::var(k) {
            m.insert(k.to_string(), J::String(v));
        }
    }
    J::Object(m)
}

fn hostname() -> String {
    std::fs::read_to_string("/proc/sys/kernel/hostname").map(|s| s.trim().to_string()).unwrap_or_else(|_| "unknown".into())
}

fn cpu_model() -> String {
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("model name")).and_then(|l| l.split(':').nth(1)).map(|s| s.trim().to_string()))
        .unwrap_or_default()
}

/// GPU vendor/driver from /sys, so a report says whether it ran on NVIDIA.
fn gpus() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir("/sys/class/drm") {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.starts_with("card") || name.contains('-') {
                continue;
            }
            let dev = e.path().join("device");
            let vendor = std::fs::read_to_string(dev.join("vendor")).unwrap_or_default().trim().to_string();
            let driver = std::fs::read_link(dev.join("driver")).ok().and_then(|p| p.file_name().map(|f| f.to_string_lossy().to_string())).unwrap_or_default();
            let vname = match vendor.as_str() {
                "0x10de" => "NVIDIA",
                "0x8086" => "Intel",
                "0x1002" => "AMD",
                _ => vendor.as_str(),
            };
            out.push(format!("{name}: {vname} ({driver})"));
        }
    }
    out.sort();
    out
}

#[tauri::command]
async fn info(state: State<'_, AppState>) -> Result<J, J> {
    let root = state.root.clone();
    let socket = state.socket.clone();
    let records = tauri::async_runtime::spawn_blocking(move || snapshot(&root).map(|s| s.record_count()).ok()).await.ok().flatten();
    let daemon = tokio::time::timeout(std::time::Duration::from_millis(300), Client::connect(&socket, "wartlog-tauri-spike")).await.map(|r| r.is_ok()).unwrap_or(false);
    Ok(json!({
        "store": state.root.display().to_string(),
        "records": records,
        "daemon": daemon,
        "host": hostname(),
        "cpu": cpu_model(),
        "gpus": gpus(),
        "env": webkit_env(),
        "autobench": std::env::var("WARTLOG_SPIKE_AUTOBENCH").ok(),
        "tauri": tauri::VERSION,
        "debugBuild": cfg!(debug_assertions),
    }))
}

/// Runs a query and keeps its result; the UI then pages through it with `fetch_rows`.
#[tauri::command]
async fn run_query(state: State<'_, AppState>, kql: String, range: String, limit: u64) -> Result<J, J> {
    let root = state.root.clone();
    let t0 = Instant::now();
    let res = tauri::async_runtime::spawn_blocking(move || snapshot(&root).and_then(|s| ops::query(&s, &kql, logic::range_ns(&range), Some(limit)).map_err(anyhow::Error::new)))
        .await
        .map_err(err)?;
    let (table, st) = match res {
        Ok(x) => x,
        Err(e) => {
            let (s, en) = match e.downcast_ref::<wartlog_query::QueryError>() {
                Some(qe) if qe.end > qe.start => (qe.start as i64, qe.end as i64),
                _ => (-1, -1),
            };
            return Err(json!({ "message": format!("{e:#}"), "start": s, "end": en }));
        }
    };
    let qid = state.next_qid.fetch_add(1, Ordering::SeqCst) + 1;
    let total = table.rows.len();
    let log = logic::is_log_shape(&table);
    let columns = table.columns.clone();
    *state.current.lock().unwrap() = Some(Current { qid, table: Arc::new(table) });
    Ok(json!({
        "qid": qid,
        "total": total,
        "log": log,
        "columns": columns,
        "truncated": st.truncated,
        "queryMs": st.elapsed_ms,
        "wallMs": t0.elapsed().as_secs_f64() * 1e3,
        "blocks": st.blocks,
        "blocksScanned": st.blocks_scanned,
    }))
}

fn page(state: &AppState, qid: u64, offset: usize, count: usize) -> Result<J, J> {
    let table = {
        let cur = state.current.lock().unwrap();
        match cur.as_ref() {
            Some(c) if c.qid == qid => c.table.clone(),
            _ => return Err(err("that query result is gone (a newer query replaced it)")),
        }
    };
    let end = (offset + count).min(table.rows.len());
    let start = offset.min(end);
    let slice = Table { columns: table.columns.clone(), rows: table.rows[start..end].to_vec(), ids: table.ids[start..end].to_vec() };
    let mut j = logic::rows_json(&slice, ACCENT);
    j["offset"] = start.into();
    Ok(j)
}

/// A page of rows as a serde value (Tauri serializes it to JSON for the IPC).
#[tauri::command]
async fn fetch_rows(state: State<'_, AppState>, qid: u64, offset: usize, count: usize) -> Result<J, J> {
    let t0 = Instant::now();
    let mut j = page(&state, qid, offset, count)?;
    j["rustMs"] = (t0.elapsed().as_secs_f64() * 1e3).into();
    Ok(j)
}

/// The same page, pre-serialized and sent as raw bytes (Tauri 2's binary IPC path).
#[tauri::command]
async fn fetch_rows_raw(state: State<'_, AppState>, qid: u64, offset: usize, count: usize) -> Result<RawResponse, J> {
    let t0 = Instant::now();
    let mut j = page(&state, qid, offset, count)?;
    j["rustMs"] = (t0.elapsed().as_secs_f64() * 1e3).into();
    Ok(RawResponse::new(serde_json::to_vec(&j).map_err(err)?))
}

/// A payload of `bytes` bytes, to measure IPC throughput on its own.
#[tauri::command]
async fn ipc_payload(bytes: usize, raw: bool) -> Result<RawResponse, J> {
    if raw {
        Ok(RawResponse::new(vec![b'x'; bytes]))
    } else {
        // a JSON string of that size goes through the JSON path in the webview
        Ok(RawResponse::new(serde_json::to_vec(&"x".repeat(bytes)).map_err(err)?))
    }
}

/// `ipc_payload` with raw = false still answers bytes; this one answers a serde value.
#[tauri::command]
async fn ipc_payload_json(bytes: usize) -> Result<String, J> {
    Ok("x".repeat(bytes))
}

#[tauri::command]
async fn details(state: State<'_, AppState>, id: f64) -> Result<J, J> {
    let root = state.root.clone();
    let r = tauri::async_runtime::spawn_blocking(move || snapshot(&root).and_then(|s| s.get(id as u64))).await.map_err(err)?.map_err(err)?;
    match r {
        Some(rec) => Ok(logic::details_json(&rec)),
        None => Err(err("that record is gone (aged out by retention)")),
    }
}

#[tauri::command]
fn complete(state: State<'_, AppState>, text: String, cursor: usize) -> J {
    logic::complete(&state.schema.lock().unwrap(), &text, cursor)
}

#[tauri::command]
fn add_filter(query: String, column: String, value: J, exclude: bool) -> String {
    let v = match value {
        J::Number(n) if n.is_i64() => wartlog_model::Value::I64(n.as_i64().unwrap()),
        J::Number(n) => wartlog_model::Value::F64(n.as_f64().unwrap_or(0.0)),
        J::Bool(b) => wartlog_model::Value::Bool(b),
        J::String(s) => wartlog_model::Value::Str(s),
        other => wartlog_model::Value::Str(other.to_string()),
    };
    logic::add_filter(&query, &column, &v, exclude)
}

/// Live tail through wartlogd: rows arrive on `on_rows` as they are ingested.
#[tauri::command]
async fn tail_start(state: State<'_, AppState>, kql: String, on_rows: Channel<J>) -> Result<(), J> {
    if let Some(stop) = state.tail_stop.lock().unwrap().take() {
        stop.store(true, Ordering::SeqCst);
    }
    let stop = Arc::new(AtomicBool::new(false));
    *state.tail_stop.lock().unwrap() = Some(stop.clone());
    let socket = state.socket.clone();
    let mut c = Client::connect(&socket, "wartlog-tauri-spike").await.map_err(|e| err(format!("live tail needs wartlogd: {e:#}")))?;
    c.send(&Request::Tail { kql, backfill: 0 }).await.map_err(err)?;
    tauri::async_runtime::spawn(async move {
        let res: anyhow::Result<()> = async {
            loop {
                let next = tokio::time::timeout(std::time::Duration::from_millis(250), c.recv()).await;
                if stop.load(Ordering::SeqCst) {
                    return Ok(());
                }
                let m = match next {
                    Err(_) => continue,
                    Ok(m) => m?,
                };
                match m {
                    Some(Response::Rows { table }) if !table.rows.is_empty() => {
                        let mut j = logic::rows_json(&table, ACCENT);
                        j["sentAt"] = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64() * 1e3).into();
                        on_rows.send(j)?;
                    }
                    Some(Response::Lagged { missed }) => on_rows.send(json!({ "lagged": missed }))?,
                    Some(Response::Error { message, .. }) => anyhow::bail!("{message}"),
                    Some(_) => {}
                    None => anyhow::bail!("wartlogd closed the connection"),
                }
            }
        }
        .await;
        if let Err(e) = res {
            let _ = on_rows.send(json!({ "error": format!("{e:#}") }));
        }
    });
    Ok(())
}

#[tauri::command]
fn tail_stop(state: State<'_, AppState>) {
    if let Some(stop) = state.tail_stop.lock().unwrap().take() {
        stop.store(true, Ordering::SeqCst);
    }
}

/// Saves a benchmark report under ~/.cache/wartlog-spike and prints it.
#[tauri::command]
fn save_report(report: J) -> Result<String, J> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
    let dir = std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".cache")).join("wartlog-spike");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let path = dir.join(format!("report-{}-{secs}.json", hostname()));
    let text = serde_json::to_string_pretty(&report).map_err(err)?;
    std::fs::write(&path, &text).map_err(err)?;
    println!("{text}");
    eprintln!("report saved to {}", path.display());
    Ok(path.display().to_string())
}

/// Opens WebKitGTK's diagnostics page, which says whether compositing is hardware accelerated
/// and through which path (DMABUF, GL, software).
#[tauri::command]
fn open_gpu_info(app: tauri::AppHandle) -> Result<(), J> {
    if let Some(w) = app.get_webview_window("gpu") {
        return w.set_focus().map_err(err);
    }
    let url = "webkit://gpu".parse().map_err(err)?;
    tauri::WebviewWindowBuilder::new(&app, "gpu", tauri::WebviewUrl::External(url)).title("webkit://gpu").inner_size(900.0, 900.0).build().map_err(err)?;
    Ok(())
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

/// WebKitGTK's DMABUF renderer falls back to shared-memory buffers on NVIDIA (seen on nagatha:
/// GTX 1650, driver 615, KDE Wayland, everything configured right), which costs a GPU readback and
/// CPU copy per frame: 38-48 fps. The older path runs at a steady 60 there. Tauri's docs suggest
/// the same switch. Set WARTLOG_SPIKE_KEEP_DMABUF=1 to measure the DMABUF path anyway.
fn nvidia_workaround() {
    let nvidia = gpus().iter().any(|g| g.contains("NVIDIA"));
    if nvidia && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() && std::env::var_os("WARTLOG_SPIKE_KEEP_DMABUF").is_none() {
        // before any other thread starts
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        eprintln!("NVIDIA GPU: set WEBKIT_DISABLE_DMABUF_RENDERER=1 (WARTLOG_SPIKE_KEEP_DMABUF=1 to keep DMABUF)");
    }
}

pub fn run() {
    nvidia_workaround();
    let root = std::env::var_os("WARTLOG_STORE").map(PathBuf::from).unwrap_or_else(wartlog_store::default_root);
    let socket = std::env::var_os("WARTLOG_SOCKET").map(PathBuf::from).unwrap_or_else(wartlog_api::api_socket_path);
    let schema = Arc::new(Mutex::new(Schema { tables: vec!["logs".into(), "spans".into()], ..Default::default() }));
    {
        // load the completion schema in the background, as the Qt viewer's refresh does
        let (root, schema) = (root.clone(), schema.clone());
        std::thread::spawn(move || {
            if let Ok(s) = snapshot(&root) {
                *schema.lock().unwrap() = ops::schema(&s, None);
            }
        });
    }
    let state = AppState { root, socket, schema, current: Mutex::new(None), next_qid: AtomicU64::new(0), tail_stop: Mutex::new(None) };
    tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title(&format!("WartLog (Tauri spike) · {}", app.state::<AppState>().root.display()));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            info,
            run_query,
            fetch_rows,
            fetch_rows_raw,
            ipc_payload,
            ipc_payload_json,
            details,
            complete,
            add_filter,
            tail_start,
            tail_stop,
            save_report,
            open_gpu_info,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running the spike");
}

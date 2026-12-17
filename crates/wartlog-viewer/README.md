# wartlog-viewer

The WartLog desktop viewer: a Tauri 2 window with a React UI (`src/`) over a Rust backend
(`src-tauri/`). History queries, details, context, templates and traces read the store files
directly, so they work without the daemon. Live tail and source changes need `wartlogd`.

It replaced the Qt viewer in December 2026. Why, and the measurements behind it, are in
[docs/viewer-tauri-spike.md](../../docs/viewer-tauri-spike.md).

## Build

It isn't a workspace member, because it needs WebKitGTK development files. The built UI is
committed in `dist/`, so a plain cargo build is enough. Node is only needed to change the UI.

```sh
# Ubuntu / Debian: libwebkit2gtk-4.1-dev build-essential libssl-dev librsvg2-dev
# Fedora:          webkit2gtk4.1-devel
# Arch:            webkit2gtk-4.1 base-devel
cd crates/wartlog-viewer/src-tauri
cargo build --release
./target/release/wartlog-viewer
```

Copy `wartlog-viewer` next to `wl`, and `wl setup` will install a `.desktop` entry for it.

## Changing the UI

Use Node 20 or newer. Run `npm install` in `crates/wartlog-viewer`, then `npm run tauri dev` for
hot reload. It starts Vite and builds with `--no-default-features`, which turns off
`custom-protocol` so the window loads from Vite instead of `dist/`. Before committing, run
`npm run build` to refresh `dist/`.

## Layout

| Path | What it holds |
|---|---|
| `src-tauri/src/lib.rs` | the Tauri commands: query and paged rows, details, context, trace, templates, find, completion, sources, saved views, live tail (a `Channel`) |
| `src-tauri/src/logic.rs` | everything that doesn't touch the UI: completion, click-to-filter, the JSON rows and details (unit tested) |
| `src/App.tsx` | the window: toolbar, sidebar, result list, details pane, status bar, keys |
| `src/rows.ts` | where rows come from: pages of a result kept in Rust (at most two requests in flight, the visible page first) plus live rows above them |
| `src/LogList.tsx` | the virtualized list (TanStack Virtual) |
| `src/Bench.tsx`, `src/bench.ts` | the developer measurement panel |

A query keeps up to 200k rows in Rust. The list only fetches the pages around what's on screen,
as pre-serialized bytes over the IPC.

## Environment

| Variable | Meaning |
|---|---|
| `WARTLOG_STORE` | store directory (default `$XDG_DATA_HOME/wartlog`) |
| `WARTLOG_SOCKET` | daemon API socket (default `$XDG_RUNTIME_DIR/wartlog/api.sock`) |
| `WARTLOG_KEEP_DMABUF` | keep WebKitGTK's DMABUF renderer on NVIDIA (by default it's turned off there, see below) |
| `WARTLOG_DEV` | open the measurement panel at start (Ctrl+Shift+B toggles it anyway) |
| `WARTLOG_AUTOBENCH` | run the measurements at start and save a report to `~/.cache/wartlog-viewer/`; `quit` exits afterwards |
| `WARTLOG_SCREENSHOT_STEP` | for checks: drive the UI into one state (`details`, `context`, `trace`, `templates`, `error`, `add`, `find`, `menu`, `pause`) |

`wartlog-viewer --gen DIR N` writes a synthetic store of N records, for trying the viewer or
measuring it without real data.

**NVIDIA.** WebKitGTK's DMABUF renderer falls back to shared-memory buffers on the NVIDIA driver,
even when everything is set up right, and then scrolls at about 40 fps. The older path runs at a
steady 60. So when the viewer finds an NVIDIA GPU, it sets `WEBKIT_DISABLE_DMABUF_RENDERER=1`
for itself. If you ever see a blank window or Wayland `Error 71`, see
[Tauri's Linux graphics notes](https://v2.tauri.app/develop/debug/linux-graphics/).

## Keys

`Ctrl+K` query bar, `Enter` or `F5` run, `Ctrl+L` live tail, `/` find in results, `Esc` clear the
selection, `↑`/`↓`/`PgUp`/`PgDn` move through rows, `Tab` or `Enter` accept a completion,
`Ctrl+Space` show completions, `Ctrl+Shift+B` measurements. Right-click a row to filter by its
source or level. Click a template to keep only it, and right-click it to exclude it.

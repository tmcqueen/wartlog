# Tauri + React viewer spike

> **History.** This spike decided the move from the Qt viewer to Tauri 2 + React (December 2026).
> The code became [crates/wartlog-viewer](../crates/wartlog-viewer/README.md). Paths and names
> below are as they were during the spike: `spikes/tauri-viewer`, the binary
> `wartlog-tauri-spike`, `WARTLOG_SPIKE_AUTOBENCH` (now `WARTLOG_AUTOBENCH`) and reports in
> `~/.cache/wartlog-spike` (now `~/.cache/wartlog-viewer`).

Throwaway. It answers one question before we decide whether to replace the Qt viewer with
Tauri 2 + React: **is WebKitGTK on KDE Wayland smooth enough for a log viewer?** Tauri's own docs
list blank windows, flicker and Wayland protocol errors on Linux (mostly NVIDIA), and WebKitGTK
scrolls less smoothly than Chromium. The answer depends on the GPU, driver and compositor, so it
has to run on valkyrie and nagatha. The cloud can't settle it.

## What's in it

- **Rust** (`src-tauri/src/lib.rs`): Tauri commands over the store and query crates. It compiles
  the Qt viewer's `logic.rs` in unchanged (completion, click-to-filter, row and details JSON),
  because that file has no Qt in it.
- **Paged rows instead of pushed rows.** A query keeps its whole result in Rust. The React list
  (TanStack Virtual) asks for 200-row pages only around what's on screen. The Qt viewer pushes
  every row as JSON and caps at 20k. Here 200k to 1M rows is fine.
- **Two IPC paths** you can switch between: a serde value (`fetch_rows`) and pre-serialized
  raw bytes (`fetch_rows_raw`, Tauri 2's binary IPC).
- UI: query bar with the existing completion (Tab, Ctrl+Space), range, limit, virtualized log
  list, details pane with +/− filters, live tail through wartlogd (a Tauri `Channel`).
- **Bench panel**: two baselines first (idle `requestAnimationFrame` cadence, and scrolling a
  plain static DOM list with no React, virtualization or IPC), then IPC throughput (1 KB to 10 MB), then for each IPC mode a cold and a warm
  scroll at 3000 px/s, a 20000 px/s fling, and 20 random jumps. It records every frame
  interval and writes a JSON report to `~/.cache/wartlog-spike/report-<host>-<time>.json`.
  The report names the host, CPU, GPUs and driver (from `/sys`), and any WebKit env overrides.
- `--gen DIR N` writes a synthetic store of N records (a private `.wartlogx` store) so you can
  measure without real data.

## Build and run (no Node needed)

The built UI is committed in `dist/`, so a plain cargo build works:

```sh
# Arch / Manjaro: webkit2gtk-4.1 base-devel
# Fedora:         webkit2gtk4.1-devel
# Debian/Ubuntu:  libwebkit2gtk-4.1-dev build-essential libssl-dev librsvg2-dev
cd spikes/tauri-viewer/src-tauri
cargo build --release          # Rust 1.93 or newer
B=./target/release/wartlog-tauri-spike

# a synthetic store (300k records takes a few seconds)
$B --gen /tmp/spike.wartlogx 300000

# open it and look around
WARTLOG_STORE=/tmp/spike.wartlogx $B

# or a real store, read-only, e.g. the 1.9 GB bench store on nagatha
WARTLOG_STORE=~/.cache/wl-bench/store-rides $B
```

## The measurement run

Please run it on both machines, on the normal KDE Wayland session, with the window on the
main screen. Don't touch the window during the run, which takes about a minute:

```sh
WARTLOG_STORE=/tmp/spike.wartlogx WARTLOG_SPIKE_AUTOBENCH=quit $B
```

It runs the bench, saves the report, prints it to stdout, and quits. Also run it once by hand.
Scroll with the wheel and touchpad, drag the scrollbar, and type in the query bar. Numbers
miss things like tearing, and a log viewer is mostly scrolling.

If the window is blank, flickers, or dies with `Error 71`, that's the known WebKitGTK problem
and a result in itself. Write down what happened, then try these fixes in order. Each one gives
up more GPU acceleration than the one before:

```sh
__NV_DISABLE_EXPLICIT_SYNC=1 $B          # NVIDIA + Wayland Error 71, no cost
WEBKIT_DISABLE_DMABUF_RENDERER=1 $B      # DMABUF errors, slower path
WEBKIT_DISABLE_COMPOSITING_MODE=1 $B     # last resort, no accelerated compositing
```

## nagatha results (2026-12-17)

GTX 1650, driver 615.71, Ubuntu 26.10, KDE Wayland, 1920x1011 window, 60 Hz:

| run | plain HTML scroll | list scroll 3000 px/s | fling 20000 px/s | random jump |
|---|---|---|---|---|
| default (DMABUF renderer) | not measured | 38-48 fps | 30-36 fps | ~85 ms |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | **61 fps** | **61 fps, 0 janky frames** | **61 fps** | **41-51 ms** |
| `GDK_BACKEND=x11` | 60 fps | 49-57 fps | 44-46 fps | 69-79 ms |

`webkit://gpu` showed why the default is slow: the page renders on the GPU, but the GTK3 UI
process gets "Supported buffers: Shared Memory", so every frame is read back and copied through
the CPU. modeset, the render node and NVIDIA's GBM library were all in place, so it isn't a
setup problem. The spike now sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` on NVIDIA by itself
(`WARTLOG_SPIKE_KEEP_DMABUF=1` to opt out).

## Reading the report

- `idle.impliedHz` is the webview's own frame rate with nothing to draw; it should match the
  display. `plainScroll3000` is WebKitGTK scrolling plain HTML. If that one is already slow, the
  cost is WebKitGTK's painting (often software rendering), not React or the IPC.
- The **webkit://gpu** toolbar button opens WebKitGTK's diagnostics page, which says whether
  compositing is hardware accelerated and by which path.
- `frameMs.p50` should sit at the display's refresh interval: 16.7 ms at 60 Hz, 6.9 ms at
  144 Hz. `jankOver33ms` counts dropped frames, and `stallsOver100ms` counts frames anyone
  would notice.
- `framesWithUnloadedRows` counts frames that showed a `…` placeholder row, meaning the IPC
  fell behind the scroll. Expect a few on the cold sweep and the fling, and none on the warm
  sweep.
- `coldFullSweep3s` drags from top to bottom of the whole result in 3 s on rows that aren't
  loaded yet, like pulling the scrollbar. Every frame lands on rows nobody has fetched, so
  placeholders during the drag are expected; what matters is that rows appear as soon as it
  stops. `warmFullSweep3s` repeats it after the background fill and should show none.
- `jumps.msUntilPainted` is how long a jump (a scrollbar drag or Ctrl+End) takes to show
  real rows. Under about 100 ms feels instant.
- `pageFetch.roundTripMs` vs `rustMs`: the gap between them is IPC and JS parse overhead.

## Cloud smoke run (Xvfb, software rendering, so the frame numbers mean nothing)

On a 2.3 GHz Xeon VM with 300k synthetic records and Tauri 2.13.1:

| | p50 | note |
|---|---|---|
| 200-row page round trip | 15 ms | Rust share 0.9 ms, so the rest is IPC and JS. Same for both modes |
| IPC 1 MB | 9 ms | about 110 MB/s, raw and JSON alike |
| IPC 10 MB | 65 ms raw, 80 ms JSON | |
| random jump until painted | 58 ms | p95 74 to 80 ms |
| `logs` with limit 200k | 968 ms | the query itself (the known many-row cost), not the UI |

Frames were capped around 38 fps by software rendering, and no frame showed an unloaded row.
These numbers only show that the pipeline works. The ones that matter come from your machines.

## Iterating on the UI

Needs Node 20+. `npm install`, then `npm run tauri dev` for hot reload. It starts Vite and builds
with `--no-default-features`, which turns off `custom-protocol`, so the window loads from Vite
instead of `dist/`. Run `npm run build` to refresh `dist/` before committing.

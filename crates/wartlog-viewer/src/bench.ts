// The measurements the spike exists for. Each test returns plain numbers for the report.
import { fetchLog, ipcPayload, ipcPayloadJson } from "./api";
import { ROW_H } from "./LogList";
import { RowSource } from "./rows";

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function stats(xs: number[]) {
  if (xs.length === 0) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const r = (x: number) => Math.round(x * 100) / 100;
  return { n: xs.length, mean: r(mean), p50: r(q(0.5)), p95: r(q(0.95)), p99: r(q(0.99)), max: r(s[s.length - 1]) };
}

function visibleMissing(el: HTMLElement, src: RowSource) {
  const a = Math.floor(el.scrollTop / ROW_H);
  const b = Math.min(src.total - 1, Math.ceil((el.scrollTop + el.clientHeight) / ROW_H));
  let missing = 0;
  for (let i = a; i <= b; i++) if (!src.get(i)) missing++;
  return missing;
}

/** Scrolls at a steady speed and records every frame interval. */
export async function scrollSweep(el: HTMLElement, src: RowSource, pxPerSec: number, seconds: number, log: (s: string) => void) {
  log(`scroll sweep: ${pxPerSec} px/s for ${seconds} s`);
  el.scrollTop = 0;
  await frame();
  await frame();
  const deltas: number[] = [];
  let blankFrames = 0;
  let frames = 0;
  let prev = await frame();
  const start = prev;
  const maxTop = el.scrollHeight - el.clientHeight;
  while (prev - start < seconds * 1000) {
    const now = await frame();
    deltas.push(now - prev);
    prev = now;
    el.scrollTop = Math.min(maxTop, ((now - start) / 1000) * pxPerSec);
    frames++;
    if (visibleMissing(el, src) > 0) blankFrames++;
    if (el.scrollTop >= maxTop) break;
  }
  const elapsed = prev - start;
  return {
    pxPerSec,
    seconds: Math.round(elapsed) / 1000,
    rowsScrolled: Math.round(el.scrollTop / ROW_H),
    fps: Math.round((frames / elapsed) * 1000 * 10) / 10,
    frameMs: stats(deltas),
    jankOver33ms: deltas.filter((d) => d > 33.4).length,
    stallsOver100ms: deltas.filter((d) => d > 100).length,
    framesWithUnloadedRows: blankFrames,
    frames,
  };
}

/**
 * Drags from the top to the bottom of the whole result in `seconds`, like pulling the scrollbar,
 * on rows that are not loaded yet. Counts the frames that showed placeholders and the longest
 * run of them: the "everything blanks out on the first scroll" case.
 */
export async function fullSweep(el: HTMLElement, src: RowSource, seconds: number, log: (s: string) => void) {
  log(`full sweep: top to bottom in ${seconds} s`);
  el.scrollTop = 0;
  await frame();
  const maxTop = el.scrollHeight - el.clientHeight;
  const deltas: number[] = [];
  let blank = 0;
  let streak = 0;
  let longest = 0;
  let missingRows = 0;
  let prev = await frame();
  const start = prev;
  for (;;) {
    const now = await frame();
    deltas.push(now - prev);
    const miss = visibleMissing(el, src);
    missingRows += miss;
    if (miss > 0) {
      blank++;
      streak += now - prev;
      longest = Math.max(longest, streak);
    } else streak = 0;
    prev = now;
    if (el.scrollTop >= maxTop) break;
    el.scrollTop = Math.min(maxTop, ((now - start) / 1000 / seconds) * maxTop);
  }
  const visible = Math.ceil(el.clientHeight / ROW_H);
  return {
    seconds,
    rows: src.total,
    frames: deltas.length,
    frameMs: stats(deltas),
    framesWithUnloadedRows: blank,
    unloadedShare: Math.round((missingRows / (deltas.length * visible)) * 1000) / 1000,
    longestBlankMs: Math.round(longest),
  };
}

/** Jumps to random places and measures until every visible row is drawn with data. */
export async function randomJumps(el: HTMLElement, src: RowSource, n: number, log: (s: string) => void) {
  log(`random jumps: ${n}`);
  const times: number[] = [];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < n; k++) {
    const t0 = performance.now();
    el.scrollTop = Math.floor(rnd() * Math.max(0, el.scrollHeight - el.clientHeight));
    for (;;) {
      await frame();
      if (visibleMissing(el, src) === 0) break;
      if (performance.now() - t0 > 10_000) break;
    }
    // one more frame so the loaded rows are actually painted
    await frame();
    times.push(performance.now() - t0);
    await sleep(30);
  }
  return { jumps: n, msUntilPainted: stats(times) };
}

/** rAF with nothing to draw: the webview's own frame cadence (should match the display). */
export async function idleFrames(seconds: number, log: (s: string) => void) {
  log(`idle frames: ${seconds} s`);
  const deltas: number[] = [];
  let prev = await frame();
  const start = prev;
  while (prev - start < seconds * 1000) {
    const now = await frame();
    deltas.push(now - prev);
    prev = now;
  }
  const st = stats(deltas) as { p50: number };
  return { frameMs: st, impliedHz: Math.round(1000 / st.p50), jankOver33ms: deltas.filter((d) => d > 33.4).length };
}

/** Scrolls a plain, static DOM list (no React, no virtualization, no IPC): WebKitGTK's own scroll cost. */
export async function plainScroll(pxPerSec: number, seconds: number, log: (s: string) => void) {
  log(`plain DOM scroll: ${pxPerSec} px/s for ${seconds} s`);
  const box = document.createElement("div");
  box.className = "plainbench";
  const rows: string[] = [];
  for (let i = 0; i < 3000; i++) rows.push(`<div class="prow">12-17 13:23:15.078 <b>INFO</b> orders plain row ${i} connection to db-3 timed out after 1259 ms, retry 1 of 5</div>`);
  box.innerHTML = rows.join("");
  document.body.appendChild(box);
  await frame();
  await frame();
  const deltas: number[] = [];
  let prev = await frame();
  const start = prev;
  const maxTop = box.scrollHeight - box.clientHeight;
  while (prev - start < seconds * 1000) {
    const now = await frame();
    deltas.push(now - prev);
    prev = now;
    box.scrollTop = Math.min(maxTop, ((now - start) / 1000) * pxPerSec);
  }
  box.remove();
  return { pxPerSec, frameMs: stats(deltas), fps: Math.round((deltas.length / (prev - start)) * 10000) / 10, jankOver33ms: deltas.filter((d) => d > 33.4).length };
}

/** Raw IPC: payloads of several sizes, as bytes and as a JSON string. */
export async function ipcThroughput(log: (s: string) => void) {
  const sizes = [1_000, 64_000, 1_000_000, 10_000_000];
  const out: Record<string, unknown>[] = [];
  for (const bytes of sizes) {
    for (const kind of ["raw", "json"] as const) {
      const ms: number[] = [];
      const reps = bytes >= 10_000_000 ? 3 : 7;
      for (let i = 0; i < reps; i++) {
        const t0 = performance.now();
        if (kind === "raw") await ipcPayload(bytes, true);
        else await ipcPayloadJson(bytes);
        ms.push(performance.now() - t0);
      }
      const st = stats(ms) as { p50: number };
      out.push({ bytes, kind, ms: st, mbPerSec: Math.round((bytes / 1e6 / (st.p50 / 1000)) * 10) / 10 });
      log(`ipc ${kind} ${bytes} B: p50 ${st.p50} ms`);
    }
  }
  return out;
}

export function pageFetchStats() {
  const by = (m: string) => fetchLog.filter((f) => f.mode === m);
  const sum = (m: string) => {
    const xs = by(m);
    return xs.length ? { roundTripMs: stats(xs.map((x) => x.ms)), rustMs: stats(xs.map((x) => x.rustMs)) } : null;
  };
  return { json: sum("json"), raw: sum("raw") };
}

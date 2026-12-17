// Where the list's rows come from: a page cache over a query result held in Rust, or the
// in-memory rows of a live tail. The list only ever asks for the rows it is about to draw.
import { fetchPage, IpcMode, Row } from "./api";

export const PAGE = 200;

export interface RowSource {
  readonly total: number;
  get(i: number): Row | undefined;
  /** Make sure rows [a, b] are loaded or loading. */
  ensure(a: number, b: number): void;
}

/**
 * Pages of a query result held in Rust. Only two requests are ever in flight, and each time one
 * finishes the next page is chosen fresh: first whatever is on screen now, then the pages ahead in
 * the scroll direction, then one behind. A fast scroll therefore never queues up requests for rows
 * that have already gone by (the first version fired them all, and a fast first scroll showed
 * nothing but placeholders until the backlog drained). When nothing is needed, it fills in the
 * rest of a result of up to BACKGROUND_MAX rows, so later scrolling never waits.
 */
export class QuerySource implements RowSource {
  private pages = new Map<number, Row[]>();
  private inflight = new Set<number>();
  private visA = 0;
  private visB = 0;
  private dir = 1;
  private fillNext = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  static MAX_INFLIGHT = 2;
  static AHEAD = 3;
  static BACKGROUND_MAX = 250_000;
  constructor(
    readonly qid: number,
    readonly total: number,
    private mode: () => IpcMode,
    private changed: () => void,
    private failed: (e: unknown) => void,
  ) {}

  get(i: number): Row | undefined {
    const p = this.pages.get(Math.floor(i / PAGE));
    return p?.[i % PAGE];
  }

  ensure(a: number, b: number) {
    if (a !== this.visA) this.dir = a > this.visA ? 1 : -1;
    this.visA = a;
    this.visB = b;
    this.pump();
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.idleTimer);
  }

  private lastPage() {
    return Math.floor((this.total - 1) / PAGE);
  }

  private missing(p: number) {
    return p >= 0 && p <= this.lastPage() && !this.pages.has(p) && !this.inflight.has(p);
  }

  /** The most urgent page not loaded or loading, or -1. */
  private nextWanted(): number {
    const a = Math.floor(this.visA / PAGE);
    const b = Math.floor(this.visB / PAGE);
    for (let p = a; p <= b; p++) if (this.missing(p)) return p;
    for (let k = 1; k <= QuerySource.AHEAD; k++) {
      const p = this.dir > 0 ? b + k : a - k;
      if (this.missing(p)) return p;
    }
    const behind = this.dir > 0 ? a - 1 : b + 1;
    return this.missing(behind) ? behind : -1;
  }

  private pump() {
    if (this.disposed || this.total === 0) return;
    while (this.inflight.size < QuerySource.MAX_INFLIGHT) {
      const p = this.nextWanted();
      if (p < 0) break;
      this.load(p);
    }
    if (this.inflight.size === 0) this.scheduleFill();
  }

  private scheduleFill() {
    clearTimeout(this.idleTimer);
    if (this.total > QuerySource.BACKGROUND_MAX) return;
    this.idleTimer = setTimeout(() => {
      if (this.disposed || this.inflight.size > 0) return;
      while (this.fillNext <= this.lastPage() && !this.missing(this.fillNext)) this.fillNext++;
      if (this.fillNext <= this.lastPage()) this.load(this.fillNext);
    }, 50);
  }

  private load(p: number) {
    this.inflight.add(p);
    fetchPage(this.qid, p * PAGE, PAGE, this.mode())
      .then((page) => {
        if (this.disposed) return;
        this.pages.set(p, page.rows);
        this.changed();
      })
      .catch(this.failed)
      .finally(() => {
        this.inflight.delete(p);
        this.pump();
      });
  }

  loadedPages() {
    return this.pages.size;
  }
}

/**
 * What the list shows: live rows (newest first) above the query result (also newest first).
 * Live rows that arrive while the user is scrolled away wait in `pending`, so the rows under the
 * cursor don't move; they are shown on the way back to the top.
 */
export class ResultView implements RowSource {
  live: Row[] = []; // arrival order: oldest first
  pending: Row[] = [];
  constructor(readonly query: QuerySource | null, private cap = 50_000) {}

  get total() {
    return this.live.length + (this.query?.total ?? 0);
  }
  get liveCount() {
    return this.live.length;
  }
  get(i: number): Row | undefined {
    const n = this.live.length;
    if (i < n) return this.live[n - 1 - i];
    return this.query?.get(i - n);
  }
  ensure(a: number, b: number) {
    const n = this.live.length;
    if (this.query && b >= n) this.query.ensure(Math.max(0, a - n), b - n);
  }
  /** Returns how many rows were inserted above the existing ones. */
  add(rows: Row[], atTop: boolean): number {
    if (!atTop) {
      this.pending.push(...rows);
      return 0;
    }
    return this.push(rows);
  }
  flush(): number {
    const p = this.pending;
    this.pending = [];
    return this.push(p);
  }
  private push(rows: Row[]) {
    this.live.push(...rows);
    if (this.live.length > this.cap) this.live.splice(0, this.live.length - this.cap);
    return rows.length;
  }
  dispose() {
    this.query?.dispose();
  }
}

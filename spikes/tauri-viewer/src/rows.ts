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

export class QuerySource implements RowSource {
  private pages = new Map<number, Row[]>();
  private inflight = new Set<number>();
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
    const lo = Math.max(0, Math.floor((a - PAGE / 2) / PAGE));
    const hi = Math.min(Math.floor((this.total - 1) / PAGE), Math.floor((b + PAGE / 2) / PAGE));
    for (let p = lo; p <= hi; p++) {
      if (this.pages.has(p) || this.inflight.has(p)) continue;
      this.inflight.add(p);
      fetchPage(this.qid, p * PAGE, PAGE, this.mode())
        .then((page) => {
          this.pages.set(p, page.rows);
          this.changed();
        })
        .catch(this.failed)
        .finally(() => this.inflight.delete(p));
    }
  }

  loadedPages() {
    return this.pages.size;
  }
}

/** Live tail: rows appended as they arrive, capped. */
export class TailSource implements RowSource {
  rows: Row[] = [];
  constructor(private cap = 100_000) {}
  get total() {
    return this.rows.length;
  }
  get(i: number) {
    return this.rows[i];
  }
  ensure() {}
  push(rows: Row[]) {
    this.rows.push(...rows);
    if (this.rows.length > this.cap) this.rows.splice(0, this.rows.length - this.cap);
  }
}

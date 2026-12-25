// 画面の通し対戦（`npm run play:ui`）で `supabaseClient.ts` の代わりに使う、メモリ上のデータベース。
// 本番のデータベースには一切つながらない。行の実体は親ページ（`match.tsx`）が1つだけ持ち、2つの席が共有する。
type Row = Record<string, unknown>;
export interface FakeDb {
  tables: Record<string, Row[]>;
  /** 行が変わった（席の画面への通知）。 */
  listeners: Set<(table: string, event: 'UPDATE' | 'DELETE', row: Row) => void>;
  /** 処理中の要求の数（0 なら落ち着いている）。 */
  inflight: number;
  tick: number;
}
export const newFakeDb = (): FakeDb => ({ tables: { rooms: [], battle_states: [], decks: [] }, listeners: new Set(), inflight: 0, tick: 0 });
const db = () => (window.parent as unknown as { __db: FakeDb }).__db;
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
/** 本物と同じマイクロ秒つきの時刻。更新のたびに必ず進む。 */
const stamp = (d: FakeDb) => { d.tick += 1; return new Date(Date.UTC(2026, 0, 1) + d.tick * 10).toISOString().replace('Z', '000+00:00'); };
const notify = (d: FakeDb, table: string, event: 'UPDATE' | 'DELETE', row: Row) => {
  d.inflight += 1;
  setTimeout(() => { d.inflight -= 1; for (const l of [...d.listeners]) l(table, event, copy(row)); }, 1);
};

class Query implements PromiseLike<{ data: unknown; error: null | { message: string; code?: string } }> {
  private filters: ((r: Row) => boolean)[] = [];
  private op: 'select' | 'update' | 'delete' | 'insert' = 'select';
  private patch: Row = {};
  private one: false | 'single' | 'maybe' = false;
  private table: string;
  constructor(table: string) { this.table = table; }
  select() { return this; }
  order() { return this; }
  limit() { return this; }
  update(p: Row) { this.op = 'update'; this.patch = p; return this; }
  insert(p: Row | Row[]) { this.op = 'insert'; this.patch = Array.isArray(p) ? p[0] : p; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(k: string, v: unknown) { this.filters.push(r => r[k] === v); return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  private run() {
    const d = db();
    const rows = (d.tables[this.table] ??= []);
    let hit = rows.filter(r => this.filters.every(f => f(r)));
    if (this.op === 'insert') { hit = [copy(this.patch)]; rows.push(hit[0]); }
    if (this.op === 'update') for (const r of hit) { Object.assign(r, copy(this.patch), { updated_at: stamp(d) }); notify(d, this.table, 'UPDATE', r); }
    if (this.op === 'delete') { d.tables[this.table] = rows.filter(r => !hit.includes(r)); for (const r of hit) notify(d, this.table, 'DELETE', r); }
    if (this.one === 'single' && hit.length !== 1) return { data: null, error: { message: '0 rows', code: 'PGRST116' } };
    return { data: copy(this.one ? hit[0] ?? null : hit), error: null };
  }
  then<A, B>(ok?: ((v: { data: unknown; error: null | { message: string; code?: string } }) => A | PromiseLike<A>) | null, ng?: ((e: unknown) => B | PromiseLike<B>) | null) {
    const d = db();
    d.inflight += 1;
    return new Promise<{ data: unknown; error: null | { message: string; code?: string } }>(res => {
      setTimeout(() => { const v = this.run(); res(v); d.inflight -= 1; }, 1);
    }).then(ok, ng);
  }
}

interface Handler { event: string; table: string; cb: (p: { new: Row; old: Row }) => void }
export const supabase = {
  from: (table: string) => new Query(table),
  rpc: async (name: string, a: { p_room_id?: string; p_logs?: unknown[] }) => {
    if (name === 'append_battle_logs') {
      const r = db().tables.battle_states.find(x => x.room_id === a.p_room_id);
      if (r) { r.game_logs = [...(r.game_logs as unknown[] ?? []), ...copy(a.p_logs ?? [])]; r.updated_at = stamp(db()); notify(db(), 'battle_states', 'UPDATE', r); }
    }
    return { data: null, error: null };
  },
  channel: () => {
    const hs: Handler[] = [];
    const on = (table: string, event: string, row: Row) => { for (const h of hs) if (h.table === table && (h.event === event || h.event === '*')) h.cb({ new: row, old: row }); };
    const ch = {
      on: (_: string, f: { event: string; table: string }, cb: Handler['cb']) => { hs.push({ event: f.event, table: f.table, cb }); return ch; },
      subscribe: (cb?: (s: string) => void) => { db().listeners.add(on); setTimeout(() => cb?.('SUBSCRIBED'), 1); return ch; },
      off: () => { db().listeners.delete(on); },
    };
    return ch;
  },
  removeChannel: (ch: { off: () => void }) => { ch.off(); },
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() { /* 何もしない */ } } } }) },
};

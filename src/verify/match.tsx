// 画面の通し対戦（`npm run play:ui` が verify.html?match で開く）。
// **本物の `BattleScreen`** を2つ（対人戦の両席。CPU 戦なら1つ）並べ、押せるものを乱数で押して対戦を最後まで通す。
// データベースはメモリ上の代用品（`fakeSupabase.ts`）＝本番には触れない。画面の待ち時間は縮める。
// 調べること＝途中で止まらないか・例外・押しても何も起きないボタン・画面外のボタン・読めない文字・内部の文字・カードの消滅と重複。
import { exclusionPileOf } from '../utils/cardType';
import '../index.css';
import { createRoot } from 'react-dom/client';
import Papa from 'papaparse';
import type { User } from '@supabase/supabase-js';
import BattleScreen from '../screens/BattleScreen';
import type { BattleStateRow, CardData, PlayerState } from '../types';
import type { CardEffect } from '../types/effects';
import { fetchCardCsvTexts } from '../data/cardDataFetch';
import { cardImageUrl } from '../utils/cardImageUrl';
import { CPU_PLAYER_ID } from '../screens/battle/battleUtils';
import { buildHeadlessSide } from '../screens/battle/controller/headlessSetup';
import { lrigRolesOfRow } from '../utils/deckLrigSetup';
import { setRng } from '../engine/rng';
import { newFakeDb, type FakeDb } from './fakeSupabase';
import { findPaths, locate, numOf, shapeIssues } from './rowInvariants';
import { migrateMergedCardNums } from '../utils/mergedCardNums';
import { contrast } from './uiChecks';
import { SCENES } from './scenes';
import { setTokenCatalog } from '../utils/cardTokens';
import { applyActionButtonSize, readBattleSettings } from '../utils/battleSettings';

applyActionButtonSize(readBattleSettings());   // 起動時の `main.tsx` と同じ

export interface PlayFinding { kind: string; key: string; detail: string; turn: number; phase: string; trail: string[]; logs: string[] }
export interface PlayResult { end: string; turns: number; clicks: number; ms: number; findings: PlayFinding[]; used: Record<string, number>; screens: Record<string, number>; cost: Record<string, number>; trail: string[]; scene?: { open: boolean; moves: string[]; logs: string[] } }
interface MatchOpts { decks: [Record<string, unknown>, Record<string, unknown>]; cpu: boolean; seed: number; secs: number; mid: boolean; /** めったに出ない窓を開く盤面（`scenes.ts`） */ scene?: string }

export const HOST = 'ui-host', GUEST = 'ui-guest', ROOM = 'ui-room';
export const rng = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export interface Shared { __db: FakeDb; __cards: CardData[]; __variants: CardData[]; __tokens: CardData[]; __opts: MatchOpts; __left: string[] }
const shared = () => window.parent as unknown as Shared;

// ── 席（iframe の中）＝本物の対戦画面を1つ置くだけ ──────────────────────────
export interface SeatWin extends Window { __timers: Set<number>; __errors: string[]; __mut: number }
/** 席の窓の下ごしらえ（乱数・待ち時間の短縮・例外と描画の記録）。`useCost.tsx` も使う。 */
export function prepareSeat(side: 'host' | 'guest') {
  const w = window as unknown as SeatWin;
  w.__errors = []; w.__timers = new Set(); w.__mut = 0;
  // 画面とエンジンの乱数を種で決める（同じ種なら同じ山になる）
  setRng(rng(shared().__opts.seed * 7 + (side === 'host' ? 1 : 2)));
  // 待ち時間を縮める（見張りの setInterval はそのまま＝実時間で判定しているため）
  const real = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window);
  window.setTimeout = ((f: () => void, ms = 0) => {
    const id = real(() => { w.__timers.delete(id); f(); }, ms / 30);
    if (ms <= 5000) w.__timers.add(id);
    return id;
  }) as unknown as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => { if (id !== undefined) w.__timers.delete(id); clear(id); }) as typeof window.clearTimeout;
  window.addEventListener('error', e => w.__errors.push(`例外 ${e.message}`));
  window.addEventListener('unhandledrejection', e => w.__errors.push(`例外（非同期） ${String((e.reason as Error)?.stack ?? e.reason).slice(0, 300)}`));
  const err = console.error.bind(console);
  console.error = (...a: unknown[]) => { if (!/^(%s a style property|Each child in a list)/.test(String(a[0]))) w.__errors.push(a.map(String).join(' ').slice(0, 300)); err(...a); };
  new MutationObserver(() => { w.__mut += 1; }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
}
export function runSeat(side: 'host' | 'guest') {
  prepareSeat(side);
  const id = side === 'host' ? HOST : GUEST;
  document.body.innerHTML = '<div id="seat"></div>';
  const tokens = new Set(shared().__tokens ?? []);
  setTokenCatalog(shared().__cards.filter(c => !tokens.has(c)), [...tokens]);   // 本番は App が設定する
  createRoot(document.getElementById('seat')!).render(
    <BattleScreen user={{ id, email: `${id}@example.invalid`, user_metadata: {} } as unknown as User} roomId={ROOM}
      myDeckId={side === 'host' ? 'deck0' : 'deck1'} cards={shared().__cards} variantCards={shared().__variants}
      onBack={() => { shared().__left.push(side); }} />);
}

// ── 親＝カードを1回だけ読み、席を並べて押す ───────────────────────────────
export async function loadCards() {
  const [{ packs, tokens, variants }, ...effs] = await Promise.all([fetchCardCsvTexts(),
    ...['WX', 'WXDi', 'WX24_26', 'WXK', 'misc'].map(f => fetch(`/data/effects_${f}.json`).then(r => r.json() as Promise<Record<string, CardEffect[]>>))]);
  const eff = Object.assign({}, ...effs) as Record<string, CardEffect[]>;
  const rows = (t: string | null) => (t ? Papa.parse<CardData>(t, { header: true, skipEmptyLines: true }).data : [])
    .map(r => ({ ...r, ImgURL: cardImageUrl(import.meta.env.VITE_CARD_IMAGE_BASE, r.CardNum), effects: eff[r.CardNum] ?? [] }));
  const s = window as unknown as Shared;
  s.__tokens = rows(tokens);
  s.__cards = [...packs.flatMap(rows), ...s.__tokens];
  s.__variants = rows(variants);
}

const PHASE = /(フェイズへ|アーツ終了|ルリグアタックへ|ターン終了)/;
const NEVER = /(^終了$|^終了する$|↺|⟳|🔄|⚙|🚪|🐛|投了|リタイア|対戦終了|退出|部屋を|バグ|報告|設定|何手目|戻す手|デバッグ|ログアウト|公式ページ|リロード|再読み込み|ルームを|ログ|拡大|全文|さらに表示|もっと見る)/;
const CANCEL = /^(×|✕|キャンセル|戻る|閉じる|やめる|やり直す|選び直す)|タップ.{0,4}閉じる/;
const DECLINE = /(しない|スキップ|選ばない|いいえ|断る|払わない)/;
export interface Cand { win: SeatWin; side: string; el: HTMLElement; label: string; weight: number; cls: 'cancel' | 'phase' | 'view' | 'act' }

/** 押せる要素＝React の onClick を持ち、実際にその場所を押したとき自分が反応するもの */
export function candidates(win: SeatWin, side: string, active: boolean, tired: number, phase: string): Cand[] {
  let pay = 0;
  const out: Cand[] = [], doc = win.document;
  const inOverlay = (el: HTMLElement) => { for (let e: HTMLElement | null = el; e; e = e.parentElement) if (win.getComputedStyle(e).position === 'fixed') return true; return false; };
  const mid = doc.elementFromPoint(win.innerWidth / 2, win.innerHeight / 2) as HTMLElement | null, overlayOpen = !!mid && inOverlay(mid);
  for (const el of doc.querySelectorAll<HTMLElement>('button, [data-testid], div, img, span')) {
    const key = Object.keys(el).find(k => k.startsWith('__reactProps$'));
    const props = key ? (el as unknown as Record<string, { onClick?: unknown; disabled?: boolean }>)[key] : null;
    if (!props?.onClick || props.disabled) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const x = Math.min(Math.max(r.left + r.width / 2, 1), win.innerWidth - 2), y = Math.min(Math.max(r.top + r.height / 2, 1), win.innerHeight - 2);
    const top = doc.elementFromPoint(x, y);
    const onScreen = r.top >= -1 && r.left >= -1 && r.bottom <= win.innerHeight + 1 && r.right <= win.innerWidth + 1;
    if (!(onScreen && top && el.contains(top))) {
      // 画面の外、または窓の端で切れている＝巻いて届くなら候補にする（押す直前に巻く）。前に何か重なっているなら候補にしない
      let p: HTMLElement | null = el.parentElement;
      while (p && !(/(auto|scroll)/.test(win.getComputedStyle(p).overflowY + win.getComputedStyle(p).overflowX) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1))) p = p.parentElement;
      const box = p?.getBoundingClientRect();
      if (onScreen && (!box || (y > box.top + 4 && y < box.bottom - 4 && x > box.left + 4 && x < box.right - 4))) continue;   // 見えている場所にあるのに何かに覆われている
      const t2 = box && doc.elementFromPoint(Math.min(Math.max(box.left + box.width / 2, 1), win.innerWidth - 2), Math.min(Math.max(box.top + box.height / 2, 1), win.innerHeight - 2));
      // ページごと巻ける（盤面の手札など）＝上に窓が重なっていなければ届く
      const pageScroll = !p && !inOverlay(el) && doc.documentElement.scrollHeight > win.innerHeight + 1 && !overlayOpen;
      if (!pageScroll && (!p || !t2 || !p.contains(t2))) continue;
    }
    const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
    // 押す部品の外側に印がある作りもある（手札・場のカード）
    const tid = el.dataset.testid ?? el.closest<HTMLElement>('[data-testid*="-hand-card-"], [data-testid*="-signi-zone-"], [data-testid*="-slot-"], [data-testid*="-cheer-zone"], [data-testid^="pick-"]')?.dataset.testid ?? '';
    const label = (el.dataset.actionLabel ?? (tid && !/^button$/i.test(el.tagName) ? tid : text || tid)).slice(0, 40);
    if (NEVER.test(label) || /rewind|bug|setting|debug|log|official-page/.test(tid)) continue;
    const isBtn = el.tagName === 'BUTTON', overlay = inOverlay(el);
    let weight: number, cls: Cand['cls'] = 'view';
    if (text === '盤面を見る') weight = 0.1;            // 選択を隠して盤面を見るだけ。隠している間は他を押しても反応しない
    else if (text === '選択に戻る') return [{ win, side, el, label, weight: 5, cls: 'view' }];
    else if (/^card-action-/.test(tid)) { weight = 12; cls = 'act'; }
    else if (/^op-/.test(tid)) weight = 0.02;
    else if (/^card-detail-modal|^stack-detail-modal/.test(tid)) weight = 2;   // 拡大表示を閉じる
    else if (/^pick-/.test(tid) && /出せない/.test(el.parentElement?.textContent ?? '') && !/✓/.test(el.parentElement?.textContent ?? '')) weight = 0.05;   // 選んでも決定できない札
    else if (/^stack-dot/.test(tid)) weight = 0.2;
    else if (/^zone-card|^my-(lrig-)?trash/.test(tid)) weight = 0.3;
    else if (/(energy|ena|discard|hand|trash)[a-z]*-\d+$/.test(tid) && overlay && !/^enddiscard/.test(tid)) { weight = 1; cls = 'act'; pay += 1; }
    else if (!label) weight = overlay ? 0.5 : 0.05;
    else if (text === 'リムーブ') weight = 0.15;
    else if (text === 'グロウ' && !overlay) { weight = 25; cls = 'act'; }
    else if (CANCEL.test(text)) { weight = 0.7 + tired / 20; cls = 'cancel'; }
    else if (PHASE.test(text) && isBtn) { weight = 0.8 + tired / 10; cls = 'phase'; }
    else if (DECLINE.test(text) && isBtn) { weight = 1.5; cls = 'act'; }
    else if (isBtn) { weight = overlay ? 7 : 3; cls = 'act'; }
    else if (overlay) { weight = tid ? 3 : 0.8; cls = 'act'; }
    else if (/^my-hand-card/.test(tid)) weight = phase === 'ENERGY' ? 8 : phase === 'MAIN' ? 4 : 0.3;
    else if (/^my-(signi-zone|cheer-zone)/.test(tid)) weight = phase === 'ATTACK_SIGNI' ? 10 : phase === 'MAIN' ? 1.5 : 0.2;
    else if (/^my-lrig-slot/.test(tid)) weight = phase === 'ATTACK_LRIG' ? 12 : 0.6;
    else if (/^my-lrig-dk/.test(tid)) weight = /ARTS|MAIN/.test(phase) ? 3 : 0.1;
    else weight = active ? 0.15 : 0.02;
    out.push({ win, side, el, label, weight, cls });
  }
  // 支払いの候補は合わせて1つ分の重さ＝枚数がそろったら確定、だめなら断るほうへ進む
  for (const c of out) if (c.weight === 1 && c.cls === 'act') c.weight = 6 / Math.max(pay, 1);
  return out;
}

/** いま押せる要素を描いている窓の部品名（`GrowModal` など）。効果の選択は対話の種類も付ける。⚠検査用のビルドは名前を縮めない（`uiHarness.mjs`）。 */
export function screensOf(pool: Cand[], interaction: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const c of pool) {
    const key = Object.keys(c.el).find(k => k.startsWith('__reactFiber$'));
    type Fiber = { return: Fiber | null; type?: { name?: string } };
    for (let f = key ? (c.el as unknown as Record<string, Fiber>)[key] : null; f; f = f.return) {
      const n = typeof f.type === 'function' ? (f.type as { name?: string }).name ?? '' : '';
      if (/(Modal|Dialogs?|Popup|Overlays?|Picker|Panel)$/.test(n)) out.add(n === 'EffectInteractionModal' ? `${n}:${interaction ?? '-'}` : n);
    }
  }
  return out;
}

/** 自分の番か（相手のアーツステップは手番でない人の番） */
const acts = (side: string, r: BattleStateRow) => (r.active_user_id === (side === 'host' ? HOST : GUEST)) !== (r.turn_phase === 'ATTACK_ARTS_OP');
const visibleText = (win: SeatWin) => (win.document.body.innerText || '').replace(/\s+/g, ' ');

/** 中盤の席＝センタールリグを Lv2〜4 まで重ね、エナ・手札・場のシグニ・コインを持たせる（大型カードとアーツをすぐ使える） */
function midSide(guest: boolean, saved: Record<string, unknown>, cardMap: Map<string, CardData>, rand: () => number): PlayerState {
  const d = migrateMergedCardNums(saved);
  const s = buildHeadlessSide(guest, { lrigDeck: d.lrig_deck as string[], mainDeck: d.main_deck as string[],
    roles: lrigRolesOfRow(d as Parameters<typeof lrigRolesOfRow>[0]), plan: {} as never }, cardMap).state;
  const card = (id: string) => cardMap.get(numOf(id)), lv = (id: string) => Number(card(id)?.Level) || 0;
  const goal = 2 + Math.floor(rand() * 3), classes = new Set((card(s.field.lrig.at(-1)!)?.CardClass ?? '').split(/[／/]/));
  for (let k = lv(s.field.lrig.at(-1)!) + 1; k <= goal; k++) {
    const up = s.lrig_deck.find(id => card(id)?.Type === 'ルリグ' && lv(id) === k && (card(id)!.CardClass ?? '').split(/[／/]/).some(c => classes.has(c)));
    if (!up) break;
    s.lrig_deck = s.lrig_deck.filter(x => x !== up); s.field.lrig = [...s.field.lrig, up];
  }
  const top = lv(s.field.lrig.at(-1)!), draw = (n: number) => s.deck.splice(0, n);
  s.energy = draw(9); s.trash = draw(5); s.excluded = [...draw(2), ...s.lrig_deck.splice(0, 1)]; s.hand = [...s.hand, ...draw(2)]; s.coins = 3;
  s.life_cloth = s.life_cloth.slice(0, 3 + Math.floor(rand() * 5)).concat([]);
  for (let z = 0; z < 2; z++) {
    const i = s.deck.findIndex(id => card(id)?.Type === 'シグニ' && lv(id) <= Math.min(top, 3) && lv(id) > 0);
    if (i >= 0) s.field.signi[z] = s.deck.splice(i, 1);
  }
  return s;
}

async function playMatch(o: MatchOpts): Promise<PlayResult> {
  const s = window as unknown as Shared;
  const cardMap = new Map(s.__cards.map(c => [c.CardNum, c]));
  s.__opts = o; s.__db = newFakeDb(); s.__left = [];
  const empty = () => ({ deck: [], lrig_deck: [], hand: [], life_cloth: [], trash: [], lrig_trash: [], energy: [], coins: 0,
    field: { lrig: [], signi: [null, null, null], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null, free_zone: [] } }) as unknown as PlayerState;
  const guest = o.cpu ? CPU_PLAYER_ID : GUEST;
  // デッキは保存されている行のまま渡す（古い番号の付け替えも画面の仕事）
  s.__db.tables.decks = o.decks.map((d, i) => ({ ...d, id: `deck${i}` }));
  s.__db.tables.rooms = [{ id: ROOM, host_id: HOST, guest_id: guest, host_deck_id: 'deck0', guest_deck_id: 'deck1', status: 'PLAYING', is_cpu_battle: o.cpu }];
  s.__db.tables.battle_states = [{ room_id: ROOM, host_id: HOST, guest_id: guest, global_phase: 'SETUP', setup_phase: 'JAN_KEN', turn_phase: 'UP',
    active_user_id: null, turn_count: 1, host_state: empty(), guest_state: empty(), game_logs: [], updated_at: '2026-01-01T00:00:00.000000+00:00' }];
  if (o.mid) {
    const r0 = rng(o.seed + 5000), all = new Map([...s.__variants, ...s.__cards].map(c => [c.CardNum, c]));
    setRng(r0);
    Object.assign(s.__db.tables.battle_states[0], { global_phase: 'PLAYING', setup_phase: null, active_user_id: r0() < 0.5 || o.cpu ? HOST : guest, turn_count: 5,
      host_state: midSide(false, o.decks[0], all, r0), guest_state: midSide(true, o.decks[1], all, r0), host_mulligan_done: true, guest_mulligan_done: true, first_player_id: HOST,
      host_lrig_selected: o.decks[0].center_lrig, guest_lrig_selected: o.decks[1].center_lrig });
  }
  const scene = o.scene ? SCENES[o.scene] : undefined;
  if (scene) {
    const r = s.__db.tables.battle_states[0] as unknown as BattleStateRow, r1 = rng(o.seed + 9000); let n = 900;
    const id = (num: string) => `${num}#${n++}`;
    const kit = { id, find: (f: (c: CardData) => boolean, k = 1) => { const l = s.__cards.filter(c => !/^TK|-TK/.test(c.CardNum) && f(c)); return Array.from({ length: k }, () => id(l.splice(Math.floor(r1() * l.length), 1)[0].CardNum)); } };
    r.active_user_id = HOST; r.turn_phase = scene.phase as BattleStateRow['turn_phase'];
    for (const x of [r.host_state, r.guest_state]) x.lrig_deck = [];   // 狙った窓だけを見る
    scene.set(r.host_state, r.guest_state, kit, r);
  }
  let sceneAt: { loc: Map<string, string>; logs: number } | null = null, sceneGone = 0;
  const row = () => s.__db.tables.battle_states[0] as unknown as BattleStateRow | undefined;

  const sides = o.cpu ? ['host'] as const : ['host', 'guest'] as const;
  document.body.innerHTML = sides.map(x => `<iframe id="${x}" src="verify.html?match=${x}" style="width:375px;height:667px;border:0;float:left"></iframe>`).join('');
  const wins = await Promise.all(sides.map(async x => {
    const f = document.getElementById(x) as HTMLIFrameElement;
    for (;;) { const w = f.contentWindow as unknown as SeatWin | null; if (w?.__timers && w.document.querySelector('button')) return w; await sleep(30); }
  }));

  const t0 = performance.now();   // 読み込みの時間は数えない
  const rand = rng(o.seed), trail: string[] = [], findings: PlayFinding[] = [], seen = new Set<string>(), used: Record<string, number> = {}, screens: Record<string, number> = {};
  const add = (kind: string, key: string, detail: string) => {
    if (seen.has(`${kind}:${key}`)) return;
    seen.add(`${kind}:${key}`);
    const r = row();
    findings.push({ kind, key, detail, turn: r?.turn_count ?? 0, phase: r?.turn_phase ?? '-', trail: trail.slice(-14),
      logs: ((r?.game_logs ?? []) as { action?: string }[]).slice(-8).map(l => l.action ?? '') });
  };
  const settle = async () => {
    // 書き込み・タイマー・描画が落ち着くまで待つ（上限 4 秒＝CPU の思考待ちはその後も続けて待つ）
    const until = performance.now() + 4000; let calm = 0, last = -1;
    while (performance.now() < until && calm < 3) {
      const m = wins.reduce((n, w) => n + w.__mut, 0);
      calm = s.__db.inflight === 0 && wins.every(w => w.__timers.size === 0) && m === last ? calm + 1 : 0;
      last = m; await sleep(4);
    }
  };
  let known: Set<string> | null = null, lastTick = -1, lastMove = performance.now(), idle = 0, tired = 0, clicks = 0, phaseKey = '';
  const shownOff: number[] = [];
  const repeat = new Map<string, number>();
  const missing = new Map<string, number>();
  let end = 'TIME';
  const cost = { settle: 0, scan: 0, text: 0 };
  let mark = 0;
  const lap = (k: keyof typeof cost) => { const n = performance.now(); cost[k] += n - mark; mark = n; };
  while (performance.now() - t0 < o.secs * 1000) {
    mark = performance.now();
    await settle();
    lap('settle');
    const r = row();
    for (const w of wins) for (const e of w.__errors.splice(0)) add('ERR', e.replace(/#\d+/g, '').slice(0, 90), e);
    if (!r || r.global_phase === 'FINISHED') { end = r?.winner_id ? 'WIN' : 'CLOSED'; break; }
    if (s.__left.length) { add('LEFT', 'left', `対戦中に画面が閉じた（${s.__left}）`); end = 'LEFT'; break; }
    // ── 盤面 ──
    if (s.__db.tick !== lastTick) {
      lastTick = s.__db.tick; lastMove = performance.now(); idle = 0; repeat.clear();
      if (r.global_phase === 'PLAYING') {
        const { loc, dup } = locate(r);
        known ??= new Set(loc.keys());
        for (const [id, at] of dup) add('DUP', numOf(id), `${id} が2か所にある: ${at}`);
        for (const id of known) {
          if (loc.has(id)) { missing.delete(id); continue; }
          if (/^(TK|.*-TK)/.test(id)) continue;
          const n = (missing.get(id) ?? 0) + 1; missing.set(id, n);
          if (n === 25) add('VANISH', numOf(id), `${id}（${cardMap.get(numOf(id))?.CardName}）がどこにもない paths=${findPaths(r, id).join(',') || 'なし'}`);
        }
        for (const id of loc.keys()) known.add(id);
        for (const x of shapeIssues(r, cardMap)) add('SHAPE', x.replace(/#\d+/g, ''), x);
      }
    }
    // ── 画面 ──
    for (const [i, w] of wins.entries()) {
      const t = visibleText(w);
      // 画面に出ている枚数が盤面と合っているか（上が相手、下が自分）
      const shown = [...t.matchAll(/(\d+) 手札 (\d+) デッキ (\d+) ルリグDK (\d+) ライフ (\d+) エナ (?:除外(\d+) )?(\d+) トラッシュ (?:除外(\d+) )?(\d+) Lトラッシュ (\d+) コイン/g)].map(m => m.slice(1).map(x => x ?? '0').join(','));
      if (shown.length === 2 && s.__db.inflight === 0 && r.global_phase === 'PLAYING') {
        const exIn = (p: PlayerState, pile: string) => (p.excluded ?? []).filter(id => exclusionPileOf(cardMap.get(numOf(id))?.Type) === pile);
        const nums = (p: PlayerState) => [p.hand, p.deck, p.lrig_deck, p.life_cloth, p.energy, exIn(p, 'trash'), p.trash, exIn(p, 'lrig_trash'), p.lrig_trash].map(l => l.length).concat(p.coins ?? 0).join(',');
        const [me, op] = sides[i] === 'host' ? [r.host_state, r.guest_state] : [r.guest_state, r.host_state];
        shownOff[i] = shown[0] === nums(op) && shown[1] === nums(me) ? 0 : (shownOff[i] ?? 0) + 1;
        if (shownOff[i] === 8) add('COUNT', sides[i], `画面の枚数が盤面と違う（手札,デッキ,ルリグDK,ライフ,エナ,除外,トラッシュ,L除外,Lトラッシュ,コイン）\n   画面: 相手 ${shown[0]} ／ 自分 ${shown[1]}\n   盤面: 相手 ${nums(op)} ／ 自分 ${nums(me)}`);
      }
      const raw = /\bundefined\b|\bNaN\b|\[object |\bnull\b|(?<![A-Za-z0-9-])[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+(?![A-Za-z0-9])/.exec(t);
      if (raw) add('TEXT', raw[0], `内部の文字「${t.slice(Math.max(0, raw.index - 40), raw.index + 50)}」`);
    }
    const pk = `${r.turn_count}/${r.turn_phase}`;
    if (pk !== phaseKey) { phaseKey = pk; tired = 0; }
    lap('text');
    const pool = wins.flatMap((w, i) => candidates(w, sides[i], r.global_phase !== 'PLAYING' || acts(sides[i], r), tired, r.global_phase === 'PLAYING' ? r.turn_phase : 'SETUP'));
    for (const n of screensOf(pool, r.pending_effect?.interaction?.type)) screens[n] = (screens[n] ?? 0) + 1;
    if (scene) {
      const on = !!screensOf(pool, undefined).has(scene.window);
      if (on && !sceneAt) sceneAt = { loc: new Map(locate(r).loc), logs: (r.game_logs ?? []).length };
      sceneGone = on || !sceneAt ? 0 : sceneGone + 1;
      if (sceneGone > 3 || (!sceneAt && clicks > 90)) { end = sceneAt ? 'SCENE' : 'UNSEEN'; break; }
      if (!sceneAt && scene.phase !== 'UP') for (const c of pool) if (c.cls === 'phase') c.weight *= 0.05;
      for (const c of pool) if (c.el.tagName !== 'BUTTON' && c.win.getComputedStyle(c.el).position === 'fixed') c.weight = 0.05;   // 窓の外側（押すと閉じる幕）
      if (scene.tap) for (const c of pool) if (scene.tap.test(c.label)) c.weight = 8;
      if (o.seed % 2) for (const c of pool) if (c.cls === 'cancel' || /^(支払わ|捨てず|置換しない)/.test(c.label)) c.weight *= 0.05;   // 半分は払う・使うほうへ寄せる
    }
    for (const c of pool) {
      if (c.el.tagName !== 'BUTTON') continue;
      for (const e of [c.el, ...c.el.querySelectorAll<HTMLElement>('*')]) {
        if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())) continue;
        const ratio = contrast(e);
        if (ratio < 1.6) { add('CONTRAST', c.label.replace(/\d+/g, 'N'), `「${e.textContent?.trim().slice(0, 30)}」が背景に溶けている（${ratio.toFixed(2)}）`); break; }
      }
    }
    lap('scan');
    // 止まった＝盤面が動かないまま、押しても押しても進まない／押せるものが無い
    const still = performance.now() - lastMove;
    if ((idle > 220 && still > 6000) || still > 25000) {
      add('STUCK', `${r.turn_phase}/${r.pending_effect?.interaction?.type ?? '-'}`, `盤面が ${idle} 回押しても動かない。効果=${r.pending_effect?.effectId ?? '-'} 積み=${JSON.stringify(r.effect_stack ?? null).slice(0, 160)}\n` +
        wins.map((w, i) => `[${sides[i]}] ${visibleText(w).slice(-500)}\n   押せる: ${pool.filter(c => c.win === w).map(c => c.label).slice(0, 25).join(' ｜ ')}`).join('\n'));
      end = 'STUCK'; break;
    }
    // 数字・カード名の入力欄（宣言）
    for (const w of wins) for (const box of w.document.querySelectorAll<HTMLInputElement>('input')) {
      if (box.value || box.type === 'checkbox') continue;
      const v = box.inputMode === 'numeric' ? String(Math.floor(rand() * 6)) : ['サ', 'コ', '羅', 'の'][Math.floor(rand() * 4)];
      Object.getOwnPropertyDescriptor((w as unknown as typeof window).HTMLInputElement.prototype, 'value')!.set!.call(box, v);
      box.dispatchEvent(new (w as unknown as typeof window).Event('input', { bubbles: true }));
    }
    if (!pool.length) { await sleep(20); continue; }
    // どちらの席を動かすか＝手番の人が中心。もう一方は答えを求められているときだけ（たまに見て回る）
    if (r.global_phase === 'PLAYING') {
      for (let i = 0; i < wins.length; i++) {
        if (acts(sides[i], r)) continue;
        const mine = pool.filter(c => c.win === wins[i]), asked = mine.some(c => c.cls === 'act' && c.weight >= 1.4 && c.el.tagName === 'BUTTON') || mine.some(c => c.cls === 'phase');
        if (!asked) for (const c of mine) c.weight *= 0.05;
      }
    }
    // 盤面が動かないうちに同じ物を押し直さない（選ぶ→外すの往復を避ける）
    for (const c of pool) if (c.cls !== 'phase') c.weight /= 1 + 3 * (repeat.get(`${c.side}:${c.label}`) ?? 0);
    let pick = rand() * pool.reduce((n, c) => n + c.weight, 0);
    const c = pool.find(x => (pick -= x.weight) <= 0) ?? pool[0];
    c.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (c.el.tagName === 'BUTTON') {
      const b = c.el.getBoundingClientRect();
      if (b.top < -1 || b.left < -1 || b.bottom > c.win.innerHeight + 1 || b.right > c.win.innerWidth + 1) add('OFFSCREEN', c.label, `「${c.label}」が画面の外（上${Math.round(b.top)} 左${Math.round(b.left)} 下${Math.round(b.bottom)} 右${Math.round(b.right)}）`);
    }
    trail.push(`${c.side}:${c.label}`);
    repeat.set(`${c.side}:${c.label}`, (repeat.get(`${c.side}:${c.label}`) ?? 0) + 1);
    if (repeat.size > 25) repeat.clear();
    const mut = c.win.__mut, tick = s.__db.tick;
    c.el.click();
    clicks += 1; idle += 1; tired += 1;
    if (c.cls === 'act' && c.el.tagName === 'BUTTON') {
      const k = c.label.replace(/\d+/g, 'N'); used[k] = (used[k] ?? 0) + 1;
      // 押せるのに何も起きないボタン（画面も盤面も動かない）。⚠コストの選択は「必要数を選んだら、外すまで他は選べない」が決まり＝除く
      await sleep(12);
      if (c.win.__mut === mut && s.__db.tick === tick && s.__db.inflight === 0) { await sleep(1200); if (c.win.__mut === mut && s.__db.tick === tick && !/^OFF/.test(c.label) && !/^(resona-payment|opp-virus|rise-)/.test(c.el.dataset.testid ?? '')) add('DEADBTN', k, `「${c.label}」を押しても何も起きない`); }
    }
    if (c.cls === 'cancel') {
      await settle();
      const a = row();
      if (!o.cpu && a && s.__db.tick !== tick && a.pending_effect?.effectId === r.pending_effect?.effectId) add('CANCEL', c.label, `「${c.label}」を押したら盤面が書き換わった`);
    }
  }
  const fin = row();
  const sceneOut = scene && fin ? { open: !!sceneAt, logs: ((fin.game_logs ?? []) as { action?: string }[]).slice(sceneAt?.logs ?? 0).map(l => l.action ?? ''),
    moves: [...locate(fin).loc].flatMap(([id, at]) => { const was = sceneAt?.loc.get(id); return was && was !== at ? [`${cardMap.get(numOf(id))?.CardName ?? id}: ${was}→${at}`] : []; }) } : undefined;
  return { scene: sceneOut, end, turns: row()?.turn_count ?? 0, clicks, ms: Math.round(performance.now() - t0), findings, used, screens, cost, trail };
}
export const sleep = (ms: number) => new Promise<void>(r => { window.setTimeout(r, ms); });

export async function runMatch() {
  await loadCards();
  (window as unknown as { __playMatch: typeof playMatch }).__playMatch = playMatch;
}

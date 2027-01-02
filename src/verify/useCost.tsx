// コストと使用条件の検査（`npm run census:usecost -- --play` が verify.html?use で開く）。
// **本物の `BattleScreen`** に1効果ずつ盤面を置き、札を押す → ボタンが出るか → 支払いの窓で押せるものを押す → 盤面から何が減ったか、を記録する。
// 盤面の作り方は `costBoards.ts`。判定（減ったものが原文・データどおりか）は `scripts/census/censusUsePlay.mjs`。
import '../index.css';
import { createRoot, type Root } from 'react-dom/client';
import type { User } from '@supabase/supabase-js';
import BattleScreen from '../screens/BattleScreen';
import type { BattleStateRow, CardData } from '../types';
import type { CardEffect } from '../types/effects';
import { CPU_PLAYER_ID } from '../screens/battle/battleUtils';
import { evalUseCondition } from '../engine/effectExecutor';
import { condAll } from '../engine/effectConditions';
import { buildBaseEffectsMap } from '../screens/battle/controller/battleMaterials';
import { newFakeDb } from './fakeSupabase';
import { locate } from './rowInvariants';
import { candidates, HOST, loadCards, prepareSeat, rng, sleep, type SeatWin, type Shared } from './match';
import { build, Maker, shortKeys, type Job } from './costBoards';

export interface UseResult { job: Job; end: 'PAID' | 'NOOFFER' | 'BLOCKED' | 'OTHER' | 'NOCOND' | 'ERR'; offers: string[]; moves: Record<string, string[]>; nums: Record<string, number>; clicks: string[]; errors: string[]; notes: string[]; text: string; ms: number }

interface UseWin extends SeatWin { __mount: () => void; __unmount: () => void }
export function runUseSeat() {
  const w = window as unknown as UseWin;
  prepareSeat('host');
  let root: Root | null = null;
  const sh = () => window.parent as unknown as Shared;
  w.__unmount = () => { root?.unmount(); root = null; w.__timers.clear(); };
  w.__mount = () => {
    w.__unmount(); w.__errors.length = 0;
    document.body.innerHTML = '<div id="seat"></div>';
    root = createRoot(document.getElementById('seat')!);
    root.render(<BattleScreen user={{ id: HOST, email: 'host@example.invalid', user_metadata: {} } as unknown as User} roomId="ui-room" myDeckId="deck0" cards={sh().__cards} variantCards={[]} onBack={() => { /* 使わない */ }} />);
  };
  document.body.innerHTML = '<div id="ready"></div>';
}

const norm = (w: string) => w.replace(/^H/, '').replace(/^G/, '相手').replace(/シグニ\d\(上\)/, '場').replace(/シグニ\d\(下\)/, '下').replace(/\d$/, '');
let base: CardData[] = [], maker: Maker;
/** 画面と同じ作り方（手書き定義を含む）の効果表。全カード分を作ると約50秒かかるので、使う札の分だけ作る。 */
const effCache = new Map<string, CardEffect[]>();
const effectsOf = (num: string) => { let l = effCache.get(num); if (!l) { const c = maker.byNum.get(num)!; l = buildBaseEffectsMap([c]).get(num) ?? []; effCache.set(num, l); } return l; };

/** 効果の中に入っている能力（「以下の能力を得る」）。 */
const nestedOf = (l: CardEffect[]): CardEffect[] => {
  const out: CardEffect[] = [], walk = (o: unknown) => { if (!o || typeof o !== 'object') return; const e = o as CardEffect; if (e.effectId && e.effectType && !l.includes(e)) out.push(e); Object.values(o).forEach(walk); };
  l.forEach(walk); return out;
};
async function runJob(job: Job & { own?: string }): Promise<UseResult> {
  const t0 = performance.now(), s = window as unknown as Shared, w = (document.getElementById('seat') as HTMLIFrameElement).contentWindow as unknown as UseWin;
  const res: UseResult = { job, end: 'BLOCKED', offers: [], moves: {}, nums: {}, clicks: [], errors: [], notes: [], text: '', ms: 0 };
  const nested = nestedOf(effectsOf(job.card)), out0 = effectsOf(job.card).find(e => e.appearanceCondition), eff0 = [...effectsOf(job.card), ...nested].find(e => e.effectId === job.effectId) ?? ({ ...effectsOf(job.card).find(e => e.appearanceCondition), effectId: job.effectId, effectType: 'ACTIVATED', cost: {}, timing: effectsOf(job.card).find(e => e.appearanceCondition)?.appearanceCondition?.timings, condition: undefined, usageLimit: undefined } as unknown as CardEffect);
  const resonaPlay = job.route === 'resonaout' && !job.effectId.endsWith('-OUT'), eff = resonaPlay ? { ...eff0, timing: out0!.appearanceCondition!.timings, appearanceCondition: out0!.appearanceCondition } as unknown as CardEffect : job.when === 'opp' && eff0.altCostOppTurn ? { ...eff0, cost: { ...eff0.cost, energy: eff0.altCostOppTurn } } as CardEffect : eff0;
  const b = build(maker, job, eff);
  // many＝払える盤面に同じ札をもう1枚ずつ足す（余りがあるときの並び方を見る。「1枚選んだら残りが消える」は余りが無いと映らない）
  if (job.variant === 'many') for (const k of ['hand', 'energy', 'trash'] as const) b.my[k] = [...b.my[k], ...b.my[k].filter(id => id !== b.self).map((id, i) => `${id.split('#')[0]}#9${i}`)];
  res.notes = b.notes;
  s.__cards = [...b.cards, ...base];
  const all = new Map(s.__cards.map(c => [c.CardNum, c]));
  // 狙った効果だけを出す（同じ札の別の【起】はボタンに出さない）
  b.my.blocked_actions = [...(b.my.blocked_actions ?? []), ...[...effectsOf(job.card), ...nested].filter(e => e.effectType === 'ACTIVATED' && e.effectId !== job.effectId).map(e => e.effectId)] as never;
  const cond = condAll(eff);
  if (cond) {
    const map = new Map<string, CardData>(); const loc0 = locate({ host_state: b.my, guest_state: b.op } as unknown as BattleStateRow).loc;
    for (const id of loc0.keys()) { const c = all.get(id.split('#')[0]); if (c) { map.set(id, c); map.set(c.CardNum, c); } }
    let ok = false; try { ok = evalUseCondition(cond, b.my, b.op, map, b.self, b.phase as never); } catch { /* 盤面が足りない */ }
    res.notes.push(`条件=${ok}`);
  }
  const db = s.__db = newFakeDb();
  db.tables.decks = [{ id: 'deck0', main_deck: [], lrig_deck: [] }];
  db.tables.rooms = [{ id: 'ui-room', host_id: HOST, guest_id: CPU_PLAYER_ID, host_deck_id: 'deck0', guest_deck_id: 'deck0', status: 'PLAYING', is_cpu_battle: false }];
  db.tables.battle_states = [{ room_id: 'ui-room', host_id: HOST, guest_id: CPU_PLAYER_ID, global_phase: 'PLAYING', setup_phase: null, turn_phase: b.phase, active_user_id: b.myTurn ? HOST : CPU_PLAYER_ID, turn_count: 5,
    host_state: b.my, guest_state: b.op, game_logs: [], updated_at: '2026-01-01T00:00:00.000000+00:00', host_mulligan_done: true, guest_mulligan_done: true, first_player_id: HOST, pending_spell: b.spell ? { caster_id: CPU_PLAYER_ID, card_num: b.spell } : null, pending_effect: null, effect_stack: null }];
  const before = JSON.parse(JSON.stringify(db.tables.battle_states[0])) as BattleStateRow;
  // アシストルリグの【出】は、効果の解決の中でコストを払う（他の【出】は載せる前に払う）＝終わりまで進めた盤面を見る
  const assist = job.route === 'assistgrow' || job.route === 'keyset';
  let paid: BattleStateRow | null = null, changed = 0, placed: BattleStateRow | null = null, done = false;
  const spell = job.route === 'spell' || job.route === 'craftspell', cutin = !!job.cut, openAtOnce = cutin || b.tap.zone === 'grow';
  /** カットインは解決まで一気に進むことがある＝自分の札とコインが動いたら「使えた」 */
  const ownKey = (r: BattleStateRow) => { const h = r.host_state; return JSON.stringify([h.hand.length, h.energy.length, h.trash.length, h.lrig_deck.length, h.lrig_trash.length, h.coins, h.field.lrig.length, h.field.key_piece, (h.actions_done ?? []).length]); };
  db.listeners.add((t, _e, row) => {
    if (t !== 'battle_states') return; changed += 1;
    const r = row as unknown as BattleStateRow;
    const txt = JSON.stringify([r.effect_stack, r.pending_effect]);
    if (!paid && (txt.includes(`"effectId":"${job.effectId}`) || (spell && r.pending_spell) || (job.route === 'resonaout' && !resonaPlay && r.host_state.field.signi.some(z => z?.at(-1) === b.self)) || (cutin && ownKey(r) !== ownKey(before)))) paid = r;
    if (assist && paid) { placed ??= paid; if (!r.effect_stack && !r.pending_effect) { paid = r; done = true; } }
  });
  w.__mount();
  const settle = async (max = 1500) => { const until = performance.now() + max; let calm = 0, last = -1; while (performance.now() < until && calm < 3) { calm = db.inflight === 0 && w.__timers.size === 0 && w.__mut === last ? calm + 1 : 0; last = w.__mut; await sleep(3); } };
  const d = () => w.document;
  const q = (sel: string) => d().querySelector<HTMLElement>(sel);
  const tapInner = (el: HTMLElement | null, inside = false) => {
    if (!el) return false;
    for (const e of [...(inside ? [] : [el]), ...el.querySelectorAll<HTMLElement>('*')]) { const k = Object.keys(e).find(x => x.startsWith('__reactProps$')); if (k && (e as unknown as Record<string, { onClick?: unknown }>)[k]?.onClick) { e.click(); return true; } }
    return false;
  };
  const until = performance.now() + 5000;
  while (performance.now() < until && !q('[data-testid="my-lrig-slot-center"]') && !w.__errors.length) await sleep(5);
  await settle();
  const notice = q('[data-testid="arts-step-notice-ok"]');   // 相手のアーツステップのお知らせは閉じてから始める
  if (notice) { notice.click(); await settle(); }
  const actions = () => [...d().querySelectorAll<HTMLElement>('[data-testid^="card-action-"]')];
  const open = async () => {
    const { zone, id } = b.tap;
    if (openAtOnce) return true;
    if (zone === 'my-energy' && eff.action?.type === 'ATTACH_ACCE') {   // エナのアクセは専用のボタン
      const btn = [...d().querySelectorAll<HTMLButtonElement>('button')].find(x => /【アクセ】$/.test(x.innerText) && !x.disabled);
      if (btn) { btn.click(); await settle(400); } return !!btn;
    }
    if (zone === 'hand') { const i = (db.tables.battle_states[0] as unknown as BattleStateRow).host_state.hand.indexOf(id!); tapInner(q(`[data-testid="my-hand-card-${i}"]`)); }
    else if (id) {
      if (!q('[data-testid^="zone-card-"]')) { q(`[data-testid="${zone}"]`)?.click(); await settle(400); }
      const cards = [...d().querySelectorAll<HTMLElement>('[data-testid^="zone-card-"]')], num = id.split('#')[0];
      tapInner(cards.reverse().find(c => c.dataset.cardNum === num) ?? null, true);
    } else tapInner(q(`[data-testid="${zone}"]`));
    await settle(400);
    return actions().length > 0;
  };
  const want = { signi: /^【起】/, resona: /^【起】/, lrig: /^【起】/, assist: /【起】/, key: /【起】|起動/, hand: /^【起】/, trash: /【起】/, energy: /【起】|アクセ/, summon: /召喚/, spell: /発動/, craftspell: /使用/, resonaout: /出現条件/, arts: /使用/, piece: /使用/, keyset: /セット/, assistgrow: /グロウ/, grow: /./ }[job.route];
  const rand = rng(job.seed);
  let payPressed = false;
  let opened = false;
  if (!openAtOnce) {
    opened = await open(); res.offers = opened && eff.action?.type === 'ATTACH_ACCE' && b.tap.zone === 'my-energy' ? ['アクセ'] : actions().map(a => a.dataset.actionLabel ?? '');
    if (!res.offers.some(x => want.test(x))) { res.end = 'NOOFFER'; res.text = (d().body.innerText || '').replace(/\s+/g, ' ').slice(-260); res.errors = [...w.__errors]; w.__unmount(); res.ms = performance.now() - t0; return res; }
  }
  void opened;
  const own1 = (job.own ?? '').replace(/\s+/g, '');
  const tight = /^(short|nocond|used|wrong)/.test(job.variant), maxClicks = tight ? 45 : 220;
  const onPlay = /^(summon|grow|assistgrow|keyset)$/.test(job.route) || resonaPlay, pressed = new Map<HTMLElement, number>();
  const press = async (c: { el: HTMLElement; label: string }) => { pressed.set(c.el, (pressed.get(c.el) ?? 0) + 1); const row = c.el.querySelector('img') ? c.el.parentElement : null, shownTiles = row?.children.length ?? 0; c.el.scrollIntoView({ block: 'nearest' }); c.el.click(); res.clicks.push(c.label || '（絵）'); if (/^支払う/.test(c.label)) payPressed = true; await settle(600);
    // 1枚選んだら残りの札が画面から消える形（報告 b281f7dd）と、壊れた説明文
    if (row?.isConnected && row.children.length < shownTiles && c.el.isConnected) res.notes.push(`札が消えた:${shownTiles}→${row.children.length}`);
    const broken = /undefined|NaN|\[object|シグニシグニ|カードカード|のの(?!み)|（のみ）/.exec(d().body.innerText || ''); if (broken) res.notes.push(`文が壊れている:${(d().body.innerText || '').slice(Math.max(0, broken.index - 20), broken.index + 20).replace(/\s+/g, ' ')}`); };
  let idle = 0;
  for (let i = 0; i < maxClicks && !(assist ? done : paid); i++) {
    const all = candidates(w, 'host', true, 0, b.phase), act = all.find(c => c.el.dataset.actionLabel && want.test(c.el.dataset.actionLabel));
    if (act) { await press(act); continue; }
    // 支払いの窓の中の部品だけ。窓の外側（押すと閉じる幕）・「盤面を見る」・フェイズ送りは押さない
    let pool = all.filter(c => (c.cls === 'act' || (c.cls === 'cancel' && rand() < 0.1) || !c.label || /^(pick|zone)/.test(c.label))
      && !/フェイズへ|ターン終了|盤面を見る|公式ページ/.test(c.label) && !(w.getComputedStyle(c.el).position === 'fixed' && (c.label.length > 20 || !c.label)));
    pool = pool.filter(c => !/trashact-modal|カットインしない/.test(c.label) && !(c.label.length > 25 && /^【出】効果を発動しますか/.test(c.label)));
    if (b.tap.zone !== 'grow') pool = pool.filter(c => { for (let e: HTMLElement | null = c.el; e; e = e.parentElement) if (w.getComputedStyle(e).position === 'fixed') return true; return false; });
    const shown = (d().body.innerText || '').replace(/\s+/g, '');
    if (onPlay) {   // 【出】が2つ以上ある札＝狙っていない【出】の窓はスキップし、狙った窓では断らない
      const skip = pool.find(c => /^(スキップ|支払わない|発動しない|いいえ)/.test(c.label) && c.el.tagName === 'BUTTON');
      if (skip && own1 && /【[^】]{0,2}出】/.test(shown)) { if (!shown.includes(own1) || (tight && i > 25)) { await press(skip); continue; } pool = pool.filter(c => c !== skip); }
    }
    if (!pool.length) {
      if ((onPlay && changed) || openAtOnce) { await settle(150); if (++idle > 6) break; continue; }
      if (changed) break;
      if (!(await open())) { if (++idle > 4) break; }
      continue;
    }
    idle = 0;
    const w8 = (c: { el: HTMLElement; label: string; weight: number }) => (c.label ? c.weight : 2) / (1 + 4 * (pressed.get(c.el) ?? 0)) ** 2;
    let k = rand() * pool.reduce((n, c) => n + w8(c), 0);
    await press(pool.find(x => (k -= w8(x)) <= 0) ?? pool[0]);
    if (i % 40 === 39) pressed.clear();
  }
  if (cutin && !paid && !res.clicks.length) { res.end = 'NOOFFER'; res.text = (d().body.innerText || '').replace(/\s+/g, ' ').slice(-260); w.__unmount(); return res; }
  if (!paid) { await settle(800); await sleep(20); }
  if (assist && !done) paid = null;
  const now = (paid ?? db.tables.battle_states[0]) as unknown as BattleStateRow;
  if (assist && placed && done) {
    const slim = (r: BattleStateRow) => JSON.stringify([r.host_state, r.guest_state], (k, v) => (/^(actions_done|just_|last_|.*_just|.*_this_turn)/.test(k) ? undefined : v));
    if (slim(placed) === slim(now)) res.notes.push('何も起きていない');
  }
  if (assist && done && !payPressed) res.notes.push('支払っていない');
  if (job.when && ((placed ?? paid ?? (db.tables.battle_states[0] as unknown as BattleStateRow))).turn_phase !== b.phase) res.notes.push('フェイズが進んだ');   // 相手が自分で進めた
  if (paid) res.end = 'PAID'; else if (changed && !assist) res.end = 'OTHER';
  if (paid || changed) {
    const a = locate(before).loc, z = locate(now).loc;
    for (const id of new Set([...a.keys(), ...z.keys()])) {
      const x = norm(a.get(id) ?? '無'), y = norm(z.get(id) ?? '消滅');
      if (x !== y) (res.moves[`${x}→${y}`] ??= []).push(`${id === b.self ? '★' : ''}${all.get(id.split('#')[0])?.CardName ?? id}`);
    }
    const m0 = before.host_state, m1 = now.host_state, num = (k: string, x: number) => { if (x) res.nums[k] = x; };
    num('コイン', (m1.coins ?? 0) - (m0.coins ?? 0)); num('ライバー', (m1.liver_tokens ?? 0) - (m0.liver_tokens ?? 0));
    const cnt = (l?: (boolean | null)[]) => (l ?? []).filter(Boolean).length;
    num('ダウン', cnt(m1.field.signi_down) - cnt(m0.field.signi_down));
    num('ルリグダウン', cnt([m1.field.lrig_down ?? false, m1.field.assist_lrig_l_down ?? false, m1.field.assist_lrig_r_down ?? false]) - cnt([m0.field.lrig_down ?? false, m0.field.assist_lrig_l_down ?? false, m0.field.assist_lrig_r_down ?? false]));
    const sum = (l?: number[]) => (l ?? []).reduce((n, x) => n + (x ?? 0), 0);
    num('ウィルス', sum(now.guest_state.field.signi_virus as never) - sum(before.guest_state.field.signi_virus as never));
    num('貯菌', sum(m1.field.signi_chokkin as never) - sum(m0.field.signi_chokkin as never));
    num('パワー', (m1.temp_power_mods ?? []).reduce((n, x) => n + x.delta, 0) - (m0.temp_power_mods ?? []).reduce((n, x) => n + x.delta, 0));
  }
  if (res.end !== 'PAID') res.text = (d().body.innerText || '').replace(/\s+/g, ' ').slice(-260);
  res.errors = [...w.__errors];
  w.__unmount();
  res.ms = Math.round(performance.now() - t0);
  return res;
}

export async function runUse() {
  await loadCards();
  const s = window as unknown as Shared;
  base = s.__cards; maker = new Maker(base);
  (s as unknown as { __opts: unknown }).__opts = { seed: 1 };
  document.body.innerHTML = '<iframe id="seat" src="verify.html?use=seat" style="width:375px;height:667px;border:0"></iframe>';
  for (;;) { const w = (document.getElementById('seat') as HTMLIFrameElement).contentWindow as unknown as UseWin | null; if (w?.__mount) break; await sleep(20); }
  const out = window as unknown as { __runJob: unknown; __shortKeys: unknown };
  out.__shortKeys = (l: [string, string][]) => l.map(([num, id]) => shortKeys([...effectsOf(num), ...nestedOf(effectsOf(num))].find(e => e.effectId === id) ?? ({} as CardEffect)));
  out.__runJob = async (j: Job) => { try { return await runJob(j); } catch (e) { return { job: j, end: 'ERR', offers: [], moves: {}, nums: {}, clicks: [], errors: [String((e as Error).stack ?? e).slice(0, 400)], notes: [], text: '', ms: 0 }; } };
}

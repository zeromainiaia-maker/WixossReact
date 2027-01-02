/**
 * 狙い撃ちの自己対戦（2026-12-26新設・`selfPlayInvariants.ts --target <効果IDのファイル>`）の部品。
 *
 * 普通の自己対戦は「CPU が得だと思った手」しか打たないので、条件の重い効果は何百戦しても発動しない。ここでは
 *   ①開始盤面＝ルリグを育て、エナ・コインを持たせ、狙った札を手札・ライフ・トラッシュに寄せる（`rigSide`）
 *   ②打つ手＝打てる手の一覧に狙った効果の手があれば、CPU の損得を見ずに打つ（`makePicker`）
 *   ③記録＝本当に実行された効果だけを、直後のログと盤面の変化つきで残す（`createFireRecorder`・CPU の先読みは数えない）
 * ⚠開始盤面は作りものだが、そこから先は人間と同じ `perform*`・ルール処理・対話を通る。
 */
import type { BattleStateRow, CardData, PlayerState } from '../../src/types';
import type { CpuMove, CpuMoveCtx } from '../../src/screens/battle/cpu/cpuMoves';
import type { HeadlessMatch } from '../../src/screens/battle/controller/headlessMatch';
import { setEffectWatch } from '../../src/engine/routeProbe';
import { selectOptionalCostEnergy } from '../../src/engine/execUtils';

const numOf = (id: string) => id.split('#')[0];
type Rand = () => number;
export interface TargetSet { effects: Set<string>; cards: Set<string>; bursts: Set<string>; /** 引き金を引く相方（狙った手が無いときに打つ）。 */ helpers?: Set<string> }

/** ルリグを育て、狙った札を手札・ライフ・トラッシュへ寄せた開始盤面（カードの総数は変えない）。 */
export function rigSide(s0: PlayerState, t: TargetSet, cardMap: Map<string, CardData>, rand: Rand): PlayerState {
  const s = structuredClone(s0);
  const card = (id: string) => cardMap.get(numOf(id)), lv = (id: string) => Number(card(id)?.Level) || 0;
  const isT = (id: string) => t.cards.has(numOf(id));
  const shuffled = <T,>(xs: T[]) => { const o = [...xs]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
  // センターを育てる。狙ったルリグの1つ手前で止める（次のグロウで【出】が発動する）か、いちばん上まで。
  const classes = new Set((card(s.field.lrig.at(-1)!)?.CardClass ?? '').split(/[／/]/));
  const line = s.lrig_deck.filter(id => card(id)?.Type === 'ルリグ' && (card(id)!.CardClass ?? '').split(/[／/]/).some(c => classes.has(c)));
  const max = Math.max(0, ...line.map(lv)), tl = shuffled(line.filter(isT))[0];
  const goal = tl && rand() < 0.6 ? lv(tl) - 1 : Math.max(0, max - (rand() < 0.4 ? 1 : 0));
  for (let k = lv(s.field.lrig.at(-1)!) + 1; k <= goal; k++) {
    const at = line.filter(id => lv(id) === k && s.lrig_deck.includes(id));
    const up = at.find(isT) ?? at[0];
    if (!up) break;
    s.lrig_deck = s.lrig_deck.filter(x => x !== up); s.field.lrig = [...s.field.lrig, up];
  }
  const top = lv(s.field.lrig.at(-1)!);
  // メインの札を全部集めて配り直す
  const pool = shuffled([...s.deck, ...s.hand, ...s.life_cloth]);
  const take = (pred: (id: string) => boolean, n: number) => { const out: string[] = []; for (let i = 0; i < pool.length && out.length < n;) { if (pred(pool[i])) out.push(...pool.splice(i, 1)); else i++; } return out; };
  const uniqTake = (pred: (id: string) => boolean, n: number) => { const seen = new Set<string>(); return take(id => pred(id) && !seen.has(numOf(id)) && !!seen.add(numOf(id)), n); };
  const life = uniqTake(id => t.bursts.has(numOf(id)), 4);
  const hand = [...uniqTake(id => isT(id) && lv(id) <= Math.max(top, 1), 5), ...uniqTake(isT, 1)];
  const trash = uniqTake(id => isT(id), 2);
  const field = [take(id => card(id)?.Type === 'シグニ' && lv(id) > 0 && lv(id) <= Math.min(2, Math.max(1, top)) && !isT(id), 1)[0]];
  s.energy = take(id => !isT(id), 9);
  s.hand = [...hand, ...take(id => card(id)?.Type === 'シグニ' && lv(id) <= Math.max(1, top), 2)];
  s.life_cloth = [...life, ...take(() => true, Math.max(0, 5 - life.length))];
  s.trash = [...s.trash, ...trash, ...take(id => !isT(id), 6)];
  if (field[0]) s.field.signi[1] = [field[0]];
  s.coins = Math.max(s.coins ?? 0, 5);
  s.deck = pool;
  return s;
}

const moveEffect = (m: CpuMove): { card?: string; effectId?: string } => {
  switch (m.kind) {
    case 'activate': case 'lrigActivate': case 'offFieldActivate': case 'keyActivate': return { effectId: m.choice.effect.effectId };
    case 'arts': return { card: m.choice.card.CardNum };
    case 'piece': return { card: m.choice.card.CardNum };
    case 'spell': return { card: m.choice.card.CardNum };
    case 'assistGrow': case 'resona': case 'rise': return { card: m.card.CardNum };
    case 'deploy': return { card: numOf(m.id) };
    default: return {};
  }
};
/** 打てる手の中に狙った効果の手があれば返す（同じ手は1ターンに1回まで・全体の回数にも上限＝終わらない試合を作らない）。 */
export function makePicker(t: TargetSet, rand: Rand) {
  const used = new Map<string, number>();
  return (e: { phase: string; moves: CpuMove[]; ctx: CpuMoveCtx }): CpuMove | null => {
    const left = e.moves.filter(m => {
      const k = moveEffect(m), key = k.effectId ?? k.card;
      if (!key || (used.get(key) ?? 0) >= 3) return false;
      return k.effectId ? t.effects.has(k.effectId) : t.cards.has(k.card!);
    });
    if (left.length === 0) {
      const help = t.helpers?.size ? e.moves.filter(m => { const k = moveEffect(m), c = k.card ?? k.effectId?.replace(/-[A-Z]+\d*$/, ''); return !!c && t.helpers!.has(c) && (used.get(k.effectId ?? c) ?? 0) < 3; }) : [];
      if (help.length === 0) return null;
      const m = help[Math.floor(rand() * help.length)], k = moveEffect(m), key = k.effectId ?? k.card!;
      used.set(key, (used.get(key) ?? 0) + 1);
      return m;
    }
    // 場に出す手は、起動・使用の手より先（場が埋まらないと使えない効果が多い）
    const act = left.filter(m => m.kind !== 'deploy'), dep = left.filter(m => m.kind === 'deploy');
    const from = dep.length > 0 && (act.length === 0 || rand() < 0.5) ? dep : act;
    const pick = from[Math.floor(rand() * from.length)], k = moveEffect(pick), key = k.effectId ?? k.card!;
    used.set(key, (used.get(key) ?? 0) + 1);
    return pick;
  };
}

/** 狙った効果の対話では「する・払う」を選び、選べる枚数いっぱいまで選ぶ（断った回は本体を確かめたことにならない）。 */
export function targetAnswer(t: TargetSet, rand: Rand, pe: { effectId?: string; interaction: unknown }, res: { kind: string; selected?: string[]; logs?: string[] },
  payer: PlayerState, cardMap: Map<string, CardData>): typeof res {
  if (res.kind !== 'effect' || !pe.effectId || !t.effects.has(pe.effectId)) return res;
  const it = pe.interaction as Record<string, unknown> & { type: string };
  const some = (xs: string[], n: number) => { const o = [...xs]; const out: string[] = []; while (o.length && out.length < n) out.push(...o.splice(Math.floor(rand() * o.length), 1)); return out; };
  if (it.type === 'CHOOSE' && !it.multiSelect && !it.namePool) {
    const opts = it.options as { id: string; label: string; available: boolean; costColors?: string[] }[];
    const no = (o: { id: string; label: string }) => /^(skip|no|decline|cancel|pass)/.test(o.id) || /しない|スキップ|断る|支払わない/.test(o.label);
    const yes = opts.filter(o => o.available && !no(o)), cur = opts.find(o => o.id === res.selected?.[0]);
    if (yes.length > 0 && (!cur || no(cur) || rand() < 0.5)) {
      const pick = yes[Math.floor(rand() * yes.length)];
      // 支払いのある肢は、払うエナも一緒に答える（ID だけだと「エナ不足」で空振りする）。
      const paid = pick.costColors?.length ? selectOptionalCostEnergy(pick.costColors, payer, cardMap) : [];
      if (!paid) return res;
      const logs = (res.logs ?? []).filter(l => !l.startsWith('[CPU] 選択: '));
      return { ...res, selected: [pick.id, ...paid], logs: [...logs, `[CPU] 選択: ${pick.label}`] };
    }
  } else if (it.type === 'SELECT_TARGET' && it.optional && !it.selectionConstraint && it.totalPowerMax === undefined && it.totalLevelMax === undefined && !(res.selected?.length)) {
    const bad = (it.unplaceableCards as string[] | undefined) ?? [];
    return { ...res, selected: some((it.candidates as string[]).filter(n => !bad.includes(n)), typeof it.count === 'number' ? it.count : 1) };
  } else if (it.type === 'SEARCH' && !it.selectionConstraint && !(res.selected?.length)) {
    const bad = (it.unplaceableCards as string[] | undefined) ?? [];
    return { ...res, selected: some((it.visibleCards as string[]).filter(n => !bad.includes(n)), Number(it.maxPick) || 1) };
  }
  return res;
}

export interface FireRecord { effectId: string; card: string; game: string; turn: number; changed: string[]; logs: string[] }
/** 本体が何かをしたか（断った・条件を満たさなかった回と、コストや時刻の印しか変わらない回を除く）。 */
const NOISE = new Set(['last_cost_energy_trash_count', 'last_cost_energy_trash_colors', 'last_cost_trashed_cards', 'entered_at', 'ability_clock', 'ability_stamps', 'moved_card_refs',
  'spell_in_check_zone', 'using_cards', 'last_used_in_check', 'last_activation', 'declared_spell_targets', 'lingering_notes', 'last_cost_discarded', 'declared_modes', 'last_effect_draw_source']);
export function didSomething(r: FireRecord): boolean {
  if (/（断る）|コスト支払いエラー|条件を満たしていない|選択: (?:スキップ|.{0,12}しない)/.test(r.logs.join(' '))) return false;
  const spell = r.logs.slice(0, 2).some(l => l.includes('を使用'));
  return r.changed.some(x => { const k = x.slice(2).split(':')[0]; return !NOISE.has(k) && !(spell && k === 'trash'); });
}
const VOLATILE = new Set(['actions_done', 'cpu_used_card_nums_this_turn', 'cpu_activated_effect_ids_this_turn']);
const boardDiff = (a: BattleStateRow, b: BattleStateRow): string[] => {
  const out: string[] = [];
  for (const [side, ja] of [['host_state', 'H'], ['guest_state', 'G']] as const) {
    const x = a[side] as unknown as Record<string, unknown>, y = b[side] as unknown as Record<string, unknown>;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (VOLATILE.has(k) || JSON.stringify(x[k]) === JSON.stringify(y[k])) continue;
      const n = (v: unknown) => (Array.isArray(v) ? v.length : null);
      out.push(n(x[k]) !== null && n(y[k]) !== null && n(x[k]) !== n(y[k]) ? `${ja}.${k}:${n(x[k])}→${n(y[k])}` : `${ja}.${k}`);
    }
  }
  return out;
};
/** 本当に実行された効果の記録係。`before()` → `step()` → `after()` の順に呼ぶ。 */
export function createFireRecorder(t: TargetSet | null, game: string, m: () => HeadlessMatch) {
  const best = new Map<string, FireRecord>();
  let started: { effectId: string; card: string }[] = [];
  const open: { rec: FireRecord; row: BattleStateRow; at: number }[] = [];
  let row0: BattleStateRow, log0 = 0;
  setEffectWatch((effectId, src) => {
    if (t && !t.effects.has(effectId)) return;
    // 先読み（`cpuLookahead`）ではなく、盤面に書く3つの入口から来たものだけ
    if (!/stackResolve|cutinPass|performCutinUse/.test(new Error().stack ?? '')) return;
    started.push({ effectId, card: numOf(src ?? '') });
  });
  const close = (o: typeof open[number]) => {
    o.rec.logs = m().logs.slice(o.at, o.at + 14); o.rec.changed = boardDiff(o.row, m().row());
    const b = best.get(o.rec.effectId);
    if (!b || (!didSomething(b) && didSomething(o.rec)) || (didSomething(b) === didSomething(o.rec) && o.rec.changed.length > b.changed.length)) best.set(o.rec.effectId, o.rec);
  };
  return {
    before: () => { row0 = m().row(); log0 = m().logs.length; started = []; },
    after: () => {
      for (const s of started) open.push({ rec: { ...s, game, turn: row0.turn_count, changed: [], logs: [] }, row: row0, at: Math.max(0, log0 - 1) });
      if (!m().row().pending_effect) { for (const o of open) close(o); open.length = 0; }
    },
    done: (effectId: string) => { const b = best.get(effectId); return !!b && didSomething(b); },
    finish: () => { for (const o of open) close(o); setEffectWatch(null); return [...best.values()]; },
  };
}

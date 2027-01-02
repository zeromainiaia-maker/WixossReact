/**
 * 🆕2026-12-25（docs/cpu/CPU_PLAN.md CP-08）＝**CPU がスペル・アーツを「なぜ使わなかったか」を札ごとに数える**。
 * `scripts/selfplay/selfPlayInvariants.ts --use-out <f.jsonl>` が1戦に1つ作り、CPU が手を選ぶ直前の盤面（計測専用のフック）で判定する。
 *
 * 分類（1判断ごとに1つ）：
 *   - `条件`＝使用条件・タイミング・限定で使えない（タイミング違いの窓は数えない）／`エナ`＝条件は良いがコストを払えない
 *   - `候補外`＝人間なら使えるのに CPU の候補に出ない（＝CPU 側の足切り・グロウ用エナの予約）
 *   - `解けない`＝先読みが効果を最後まで解決できない（探索はその手を捨てる）
 *   - `得なし`＝使った直後の盤面の点数が増えない／`得あり`＝増える（それでも使わなければ、ほかの手に負けている）
 *   - `脅威なし`＝相手のアーツステップで、守る必要が無いと見ている
 * ⚠数えているのは CPU の見立て＝「得なし」が正しいかは盤面を読んで決める。
 */
import type { CardData, TurnPhase } from '../../src/types';
import type { CpuMove, CpuMoveCtx } from '../../src/screens/battle/cpu/cpuMoves';
import { applyCpuMoveSim, cpuArtsInput, cpuSpellInput, describeCpuMove } from '../../src/screens/battle/cpu/cpuMoves';
import type { CpuSearchResult } from '../../src/screens/battle/cpu/cpuSearch';
import { evaluateBoard } from '../../src/screens/battle/cpu/cpuLookahead';
import { defenseArtsGain, hasIncomingThreat, listCpuArts } from '../../src/screens/battle/cpu/cpuArts';
import { checkArtsUse } from '../../src/screens/battle/gate/artsUseGate';
import { checkSpellUse } from '../../src/screens/battle/gate/spellUseGate';

const numOf = (id: string) => id.split('#')[0];
type Row = { side: string; num: string; name: string; type: string; turns: Set<number>; n: Record<string, number>; best: number | null; bestAt: string };

export function createUseProbe(cardMap: Map<string, CardData>, sideOf: (ctx: CpuMoveCtx) => string, turnOf: () => number) {
  const rows = new Map<string, Row>();
  const add = (ctx: CpuMoveCtx, card: CardData, window: string, kind: string, gain?: number) => {
    const side = sideOf(ctx); const key = `${side}|${card.CardNum}`;
    const r = rows.get(key) ?? { side, num: card.CardNum, name: card.CardName, type: card.Type, turns: new Set<number>(), n: {}, best: null, bestAt: '' };
    rows.set(key, r);
    r.turns.add(turnOf());
    const k = `${window}:${kind}`; r.n[k] = (r.n[k] ?? 0) + 1;
    if (gain !== undefined && (r.best === null || gain > r.best)) { r.best = Math.round(gain); r.bestAt = `T${turnOf()} ${window}`; }
  };
  const uniq = (ids: readonly string[], type: string) => [...new Set(ids.map(numOf))].map(n => cardMap.get(n)).filter((c): c is CardData => !!c && c.Type.startsWith(type));

  /**
   * 🆕2026-12-26（CP-12）＝**手札とエナを余らせたままメインを終えたターン**（エナ7枚以上・手札4枚以上）に、残っていた候補と点数。
   * 候補が空＝打てる手が無い（デッキ側）／候補があって全部マイナス＝CPU の採点が止めている、を分けて読む。
   */
  const surplus = new Map<string, Record<string, unknown>>();
  const noteSurplus = (ctx: CpuMoveCtx, r: CpuSearchResult) => {
    const key = `${sideOf(ctx)}|${turnOf()}`;
    if (r.move !== null || ctx.actor.energy.length < 7 || ctx.actor.hand.length < 4) { surplus.delete(key); return; }
    const nm = (id: string | undefined) => (id ? cardMap.get(numOf(id))?.CardName ?? id : '―');
    surplus.set(key, {
      side: sideOf(ctx), turn: turnOf(), energy: ctx.actor.energy.length, life: ctx.actor.life_cloth.length, deck: ctx.actor.deck.length,
      hand: ctx.actor.hand.map(nm), field: ctx.actor.field.signi.map(z => nm(z?.at(-1))), arts: ctx.actor.lrig_deck.map(nm),
      moves: [...r.roots].map(x => ({ kind: x.move.kind, move: describeCpuMove(x.move), gain: x.score === null ? null : Math.round(x.score - r.baseline), energy: (() => {
        const a = applyCpuMoveSim(ctx, x.move); return a ? a.cpu.energy.length - ctx.actor.energy.length : null; })() }))
        .sort((x, y) => (y.gain ?? -1e9) - (x.gain ?? -1e9)).slice(0, 8),
    });
  };

  /** 自分のメインフェイズの探索（⚠アタックフェイズの探索は【起】だけ＝アーツは候補に入らないので数えない）。 */
  const onSearch = (e: { phase: TurnPhase; result: CpuSearchResult; ctx: CpuMoveCtx }) => {
    if (e.phase !== 'MAIN') return;
    noteSurplus(e.ctx, e.result);
    const { ctx } = e; const w = 'メイン';
    const gainOf = (m: CpuMove) => { const a = applyCpuMoveSim(ctx, m); return a ? evaluateBoard(a.cpu, a.opp, ctx.lookahead) - e.result.baseline : null; };
    const judge = (card: CardData, moves: CpuMove[], usable: boolean, affordable: boolean) => {
      if (moves.length === 0) return add(ctx, card, w, !usable ? '条件' : !affordable ? 'エナ' : '候補外');
      const gains = moves.map(gainOf).filter((g): g is number => g !== null);
      if (gains.length === 0) return add(ctx, card, w, '解けない');
      const g = Math.max(...gains); add(ctx, card, w, g > 0 ? '得あり' : '得なし', g);
    };
    const roots = e.result.roots.map(r => r.move);
    const si = cpuSpellInput(ctx, false), ai = cpuArtsInput(ctx, e.phase);
    for (const card of uniq(ctx.actor.hand, 'スペル')) {
      const c = checkSpellUse({ card, my: ctx.actor, op: ctx.opponent, isMyTurn: true, turnPhase: 'MAIN', pendingSpell: false, cards: si.cards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, payer: si.payer, effectivePowers: si.effectivePowers });
      judge(card, roots.filter(m => m.kind === 'spell' && m.choice.card.CardNum === card.CardNum), c.usable, c.affordable);
    }
    for (const card of uniq(ctx.actor.lrig_deck, 'アーツ')) {
      if (!card.Timing.includes('メインフェイズ')) continue;
      const c = checkArtsUse({ card, my: ctx.actor, op: ctx.opponent, isMyTurn: true, turnPhase: e.phase, cards: ai.cards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, payer: ai.payer, effectivePowers: ai.effectivePowers });
      judge(card, roots.filter(m => m.kind === 'arts' && m.choice.card.CardNum === card.CardNum), c.usable || !c.affordable, c.affordable);
    }
  };
  /** 🆕2026-12-26（CP-12）＝席ごとの**最後の守りの場面**（相手のアーツステップ）と、残っていたアーツを使わなかった理由。 */
  const lastDefense = new Map<string, { side: string; turn: number; life: number; energy: string[]; hand: string[]; field: string[]; opp: string[]; oppArts: number; arts: string[] }>();
  /** 相手のアーツステップ。 */
  const onDefense = ({ ctx }: { ctx: CpuMoveCtx }) => {
    const p = cpuArtsInput(ctx, 'ATTACK_ARTS_OP');
    const threat = hasIncomingThreat(p.actor, p.opponent, p.defenseLookahead);
    const cands = listCpuArts(p, false);
    const nm = (id: string | undefined) => (id ? cardMap.get(numOf(id))?.CardName ?? id : '―');
    const pw = ctx.lookahead.powersOf?.(ctx.actor, ctx.opponent);
    const zone = (st: typeof ctx.actor) => st.field.signi.map((z, i) => (z?.at(-1) ? `${nm(z.at(-1))}${pw?.get(z.at(-1)!) ?? ''}${st.field.signi_down?.[i] ? '↓' : ''}` : '―'));
    const note = { side: sideOf(ctx), turn: turnOf(), life: ctx.actor.life_cloth.length, energy: ctx.actor.energy.map(nm), hand: ctx.actor.hand.map(nm), field: zone(ctx.actor), opp: zone(ctx.opponent), oppArts: ctx.opponent.lrig_deck.length, arts: [`脅威=${threat}`] as string[] };
    lastDefense.set(note.side, note);
    for (const card of uniq(ctx.actor.lrig_deck, 'アーツ')) {
      if (!card.Timing.includes('アタックフェイズ')) continue;
      const mine = cands.filter(c => c.card.CardNum === card.CardNum);
      if (mine.length === 0) {
        const c = checkArtsUse({ card, my: ctx.actor, op: ctx.opponent, isMyTurn: false, turnPhase: 'ATTACK_ARTS_OP', cards: p.cards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, payer: p.payer, effectivePowers: p.effectivePowers });
        note.arts.push(`${card.CardName}:${c.usable ? '候補外' : !c.affordable ? 'エナ' : '条件'}`);
        add(ctx, card, '守り', c.usable ? '候補外' : !c.affordable ? 'エナ' : '条件'); continue;
      }
      if (!threat) { note.arts.push(`${card.CardName}:脅威なし`); add(ctx, card, '守り', '脅威なし'); continue; }
      const gains = mine.map(c => defenseArtsGain(p, c)).filter((g): g is number => g !== null);
      if (gains.length === 0) { note.arts.push(`${card.CardName}:解けない`); add(ctx, card, '守り', '解けない'); continue; }
      const g = Math.max(...gains); note.arts.push(`${card.CardName}:${Math.round(g)}`); add(ctx, card, '守り', g > 0 ? '得あり' : '得なし', g);
    }
  };
  return { onSearch, onDefense, surplus: () => [...surplus.values()], lastDefense: () => [...lastDefense.values()], rows: () => [...rows.values()].map(r => ({ ...r, turns: r.turns.size })) };
}

// 🆕2026-12-23＝**効果でスペル・アーツを使うとき**（「コストを支払わずに使用する」ほか）の使用可否と、使用時の追加コスト。
//
// 公式FAQ `WX04-015`「相手の手札が２枚ある状態で…《ＢＡＤ　ＣＯＮＤＩＴＩＯＮ》が捲れました。…使用出来ません」
//   （「〜場合にしか使用できない」はカード自身の条件＝コストや限定条件を無視しても残る）、
//   同「支払いが不要となるコストはスペルの左上に記載されているコスト分だけ」（自身の効果で追加で求められる分は払う）。
// 🔴旧＝効果で使う経路はどれも使用条件・「スペルを使用できない」を見ておらず、使用時の追加コストは払えなかった。
// ⚠手札から使うときの判定（`spellUseGate`／`artsUseGate`）と**同じ関数**を通す＝判定を割らない。
import type { CardEffect, EffectAction, StubAction } from '../types/effects';
import type { PlayerState, TargetScope, TurnPhase } from '../types';
import type { ExecCtx, ExecResult } from './execUtils';
import { addLog, addVirusJust, canPayOptionalCost, effectUsePaidOf, cardOf, done, evalUseCondition, getCardNum, handDiscardedMark, logCardLabel, needsInteraction } from './execUtils';
import { keySlotCardNums, calcContinuousBlockedActions, collectBlockLowCostSpellCount } from './effectEngine';
import { condAll } from './effectConditions';
import { isSpellUseBlockedFor } from '../screens/battle/gate/spellUseGate';
import { buildArtsPayerCtx, isArtsUseBlockedFor } from '../screens/battle/gate/artsUseGate';
import { cardNameUseBlocked } from '../screens/battle/gate/cardNameUseBlock';
import { useCostOf, type UseCostInput } from '../screens/battle/cost/useCost';
import {
  additionalUseCostCandidates, additionalUseCostOf, additionalUseCostPayable, additionalUseCostRange,
  additionalUseCostSelectionValid, cpuAdditionalUseCostPicks, payAdditionalUseCost,
} from '../screens/battle/cost/additionalUseCost';
import { applyUseTimeCostReduction, payUseTimeCost, resolveUseTimeCost, useTimeCostCandidates, type UseTimeCostSpec } from '../screens/battle/cost/useTimeCost';
import { matchesOptionalDiscardGroup, optionalDiscardCostOf, optionalDiscardSatisfied, wildCostSlotVariants, type OptionalDiscardGroup } from '../screens/battle/cost/costs';
import { ignoreArtsCostColors, betOptionsOf, centerLrigUnderPoolOf, coinPayableFor, encoreCostOf, parseGrowCost } from '../screens/battle/cost/costs';
import { encoreHandCandidate, encorePayable, payEncoreZones } from '../screens/battle/cost/encoreCost';

/** 効果の持ち主（`ctx.ownerState`）が、そのスペル・アーツを効果で使えるか。 */
export function canUseByEffect(ctx: ExecCtx, cardNum: string): boolean {
  const card = cardOf(ctx.cardMap, cardNum);
  if (!card || (card.Type !== 'スペル' && card.Type !== 'アーツ')) return true;
  const { ownerState: my, otherState: op, effectsMap } = ctx;
  if (cardNameUseBlocked(my, card.CardName, card.Type)) return false;
  const blockedSelf = effectsMap
    ? calcContinuousBlockedActions(my, op, ctx.isOwnerTurn ?? true, effectsMap, ctx.cardMap, ctx.effectivePowers).forSelf : new Set<string>();
  if (card.Type === 'アーツ' ? isArtsUseBlockedFor(my, blockedSelf, card) : isSpellUseBlockedFor(my, blockedSelf, card)) return false;
  const effs = effectsMap?.get(cardNum) ?? effectsMap?.get(getCardNum(cardNum)) ?? card.effects ?? [];
  if (card.Type === 'スペル') {
    if (my.dissona_only_spells_this_turn && card.Story !== 'Dissona') return false;
    if (effectsMap) {
      const low = collectBlockLowCostSpellCount(op, ctx.cardMap, effectsMap);
      if (low > 0 && parseGrowCost(card.Cost ?? '').reduce((s, c) => s + c.count, 0) <= low) return false;
      const spec = additionalUseCostOf(cardNum, effectsMap);
      if (spec?.mandatory && !additionalUseCostPayable(spec, my, my.hand.indexOf(cardNum))) return false;
    }
  }
  const main = effs.find(e => e.effectType === 'ACTIVATED');
  return !main?.condition
    || evalUseCondition(condAll(main)!, my, op, ctx.cardMap, cardNum, ctx.currentPhase ?? 'MAIN', ctx.effectivePowers, effectsMap);
}

/** 使えないカードを使おうとしたときの結果（カードは動かさない）。 */
export function cannotUseByEffect(ctx: ExecCtx, cardNum: string): ExecResult {
  return done({ ...addLog(ctx, `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}は使用条件を満たさないため使用できない`), lastProcessedCards: [] });
}

/**
 * 効果で使うスペルの「使用する際、使用コストとして追加で〜」を選ばせる（`queued_effect_spell` に積んだ直後・モードと対象の宣言より前）。
 * 追加コストが無い／もう決めた／払えない（任意）なら null。【ウィルス】を取り除く形は解決時に選ぶ（`CHOOSE_BY_REMOVED_VIRUS`）。
 */
export function askQueuedAdditionalCost(ctx: ExecCtx): ExecResult | null {
  const q = ctx.ownerState.queued_effect_spell;
  if (!q || !ctx.effectsMap || ctx.ownerState.spell_pre_use_cost?.cardNum === q.card_num) return null;
  const spec = additionalUseCostOf(q.card_num, ctx.effectsMap);
  if (!spec || spec.kind === 'oppVirusRemove' || !additionalUseCostPayable(spec, ctx.ownerState, -1)) return null;
  const candidates = additionalUseCostCandidates(spec, ctx.ownerState, -1);
  const { min, max } = additionalUseCostRange(spec, candidates.length);
  const name = cardOf(ctx.cardMap, q.card_num)?.CardName ?? q.card_num;
  const what = max === min ? `${min}枚` : `${min}〜${max}枚`;
  return needsInteraction(addLog(ctx, `${name}の使用時の追加コスト（${what}${spec.mandatory ? '' : '・選ばなければ払わない'}）`), {
    type: 'SELECT_TARGET', candidates, count: max, optional: !spec.mandatory || max !== min,
    targetScope: spec.kind === 'handDiscard' ? 'self_hand' : spec.kind === 'energyTrash' ? 'self_energy' : 'self_trash',
    // 選んだカードをまとめて受け取る形（1枚ずつ `thenAction` を行わず、続きで払う）。
    thenAction: { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction,
    continuation: { type: 'STUB', id: 'INTERNAL_PAY_QUEUED_ADDITIONAL' } as StubAction as EffectAction,
  });
}

/** 上の選択を支払う。枚数が足りない選び方は「払わない」（必須の札は足りる枚数まで補う）。 */
export function payQueuedAdditionalCost(ctx: ExecCtx, picksIn: string[]): ExecCtx {
  const q = ctx.ownerState.queued_effect_spell;
  const spec = q && ctx.effectsMap ? additionalUseCostOf(q.card_num, ctx.effectsMap) : null;
  if (!q || !spec) return ctx;
  const cands = additionalUseCostCandidates(spec, ctx.ownerState, -1);
  const picks = additionalUseCostSelectionValid(spec, picksIn, cands) ? picksIn
    : spec.mandatory ? cpuAdditionalUseCostPicks(spec, ctx.ownerState, -1, ctx.cardMap) : [];
  const paid = payAdditionalUseCost(ctx.ownerState, spec, picks, -1, ctx.cardMap);
  if (!paid) return ctx;
  let st = paid.state;
  if (paid.handDiscardPicks.length > 0) st = discardForCost(st, ctx.otherState, paid.handDiscardPicks);
  st = { ...st, spell_pre_use_cost: { cardNum: q.card_num, paid: picks.length > 0, count: picks.length, cards: [...picks] } };
  return { ...(paid.log ? addLog(ctx, paid.log) : ctx), ownerState: st, lastProcessedCards: [] };
}

/** コストとして手札を捨てる（捨てた記録つき）。 */
function discardForCost(st: PlayerState, other: PlayerState, picks: string[]): PlayerState {
  const set = new Set(picks);
  return { ...st, hand: st.hand.filter(n => !set.has(n)), trash: [...st.trash, ...picks],
    ...handDiscardedMark(st, other, picks),
    turn_hand_discarded_count: (st.turn_hand_discarded_count ?? 0) + set.size,
    turn_hand_discarded_cards: [...(st.turn_hand_discarded_cards ?? []), ...picks] };
}

const slotsOf = (cost: string): string[] => parseGrowCost(cost).flatMap(p => Array<string>(p.count).fill(p.color));

/**
 * 効果で使うカードの**支払いと宣言**を聞く（聞くことが無ければ null＝そのまま使う）。
 *
 * 公式FAQ＝`WX04-033`・`WX09-Re05`「コストを支払うことなく使用する事が出来ますが、それとは別に…無×1（×3）を支払う必要があります」／
 *   `WX19-002`「４つ選んで使用した場合、《無》×４は支払う必要があります」「アンコールのコストやベットのコイン…どちらも支払うことができます」。
 * 🔴旧＝払っていたのはカード自身の「〜につき増える」ぶんだけ＝**相手が増やしたコストを払わず**、選ぶ数で増えるアーツは無料、
 *   【アンコール】【ベット】は宣言できなかった。
 *
 * 🆕2026-12-26＝コストは手から使うときと同じ `useCostOf`（増やしてから減らす）で決める。
 * `base`＝印刷コストから払うぶん（「コストを支払わずに」なら `setCost:'なし'`・「２倍支払って」なら2倍の額・印刷どおりなら空）と、この使用だけの軽減。`resume(encore)`＝支払ったあとの使用本体。
 */
export function askEffectUsePayment(
  ctx: ExecCtx, cardNum: string, base: Pick<UseCostInput, 'setCost' | 'extraReductions'>, resume: (encore: boolean) => EffectAction, skip: EffectAction, ignoreColors = false,
): ExecResult | null {
  const card = cardOf(ctx.cardMap, cardNum);
  const map = ctx.effectsMap;
  if (!card || (card.Type !== 'スペル' && card.Type !== 'アーツ')) return null;
  const { ownerState: my, otherState: op } = ctx;
  const isArts = card.Type === 'アーツ';
  const own = new Map([[getCardNum(cardNum), map?.get(cardNum) ?? map?.get(getCardNum(cardNum)) ?? card.effects ?? []]]);
  // ⚠`costScalingOf` は選ぶ数の宣言で増える項を除いて返す＝ここではそれも払うので payload を直接読む。
  const terms = [...own.values()].flat().flatMap(e => e.cost?.costScaling ?? []);
  const payer = map ? buildArtsPayerCtx({ actor: my, opponent: op, isActorTurn: ctx.isOwnerTurn ?? true, turnPhase: (ctx.currentPhase ?? 'MAIN') as TurnPhase,
    cardMap: ctx.cardMap, effectsMap: map, effectivePowers: ctx.effectivePowers }) : {};
  const costMap = map?.has(getCardNum(cardNum)) ? map : own;
  const costOf = (declaredChooseCount: number | undefined, isBetting: boolean, extra: Pick<UseCostInput, 'paidOptionalDiscard' | 'virusRemovalByZone'> = {}): string =>
    useCostOf({ card, my, op, cardMap: ctx.cardMap, effectsMap: costMap, payer, ...base, declaredChooseCount, isBetting, ...extra });
  const forms = useForms(ctx, cardNum, costMap, base.setCost === 'なし', costOf);
  // 選ぶ数の宣言（「選んだ数が３つ以上の場合…増える」）。0は「使用しない」と同じ＝1から。
  const declares = terms.some(t => t.counts.some(c => c.kind === 'declaredChooseCount'));
  const chooseMax = declares ? Math.max(1, maxChooseOf([...own.values()].flat().map(e => e.action))) : 0;
  const counts: (number | undefined)[] = declares ? Array.from({ length: chooseMax }, (_, i) => chooseMax - i) : [undefined];
  // ベットのコイン枚数（0＝ベットしない）。
  const bet = betOptionsOf(cardNum, own);
  const coinOk = coinPayableFor(my, isArts ? 'arts' : 'spell') && !my.blocked_actions?.includes('BET');
  const bets = [0, ...(coinOk ? (bet.variable ? Array.from({ length: my.coins }, (_, i) => i + 1) : bet.options.filter(n => n <= my.coins)) : [])];
  const enc = isArts ? encoreCostOf(cardNum, own) : null;

  const options: { id: string; label: string; costColors?: string[]; useCostFor?: string; action: EffectAction; available: boolean }[] = [];
  for (const n of counts) for (const b of bets) for (const e of enc && encorePayable(my, enc, ctx.cardMap, b) ? [false, true] : [false]) for (const f of forms) for (const wild of f.costs(n, b > 0)) {
    const encE = e ? enc!.energy.flatMap(x => Array<string>(x.count).fill(x.color)) : [];
    const colors = [...slotsOf(ignoreColors ? ignoreArtsCostColors(wild) : wild), ...encE];
    const parts = [
      ...(f.label ? [`${f.label}・`] : []),
      ...(n !== undefined ? [`${n}つ選ぶ`] : []), ...colors.map(c => `《${c}》`), ...(b > 0 ? [`ベット《コイン》×${b}`] : []),
      ...(e ? [`アンコール${enc!.coins ? `《コイン》×${enc!.coins}` : ''}${enc!.exceed ? `ルリグの下から${enc!.exceed}枚` : ''}${enc!.trashOwnKey ? 'キー１枚' : ''}${enc!.handDiscardSigni ? `手札を${enc!.handDiscardSigni.count}枚捨てる` : ''}`] : []),
    ];
    const declare: StubAction = { type: 'STUB', id: 'INTERNAL_EFFECT_USE_DECLARE', carriedCardNum: cardNum,
      effectUseDeclare: { ...(n !== undefined ? { choose: n } : {}), ...(bets.length > 1 || bet.variable || bet.options.length ? { bet: b } : {}), ...(e ? { encore: true } : {}) } };
    const steps: EffectAction[] = [
      ...(f.pay ? [{ type: 'STUB', id: 'INTERNAL_EFFECT_USE_PAY', carriedCardNum: cardNum, effectUsePay: f.pay } as StubAction as EffectAction] : []),
      ...(Object.keys(declare.effectUseDeclare!).length > 0 ? [declare as EffectAction] : []), resume(e),
    ];
    const plain = `pay_${n ?? ''}_${b}_${e ? 'e' : ''}`;
    options.push({
      id: options.length === 0 ? 'pay' : options.some(o => o.id === plain) || f.pay || wild !== f.costs(n, b > 0)[0] ? `${plain}_${options.length}` : plain,
      label: `使用する${parts.length ? `（${parts.join('')}）` : ''}`,
      ...(colors.length ? { costColors: colors, useCostFor: cardNum } : {}),
      action: steps.length > 1 ? { type: 'SEQUENCE', steps } as EffectAction : steps[0],
      available: colors.length === 0 || canPayOptionalCost(colors, my, ctx.cardMap, ctx.currentPhase),
    });
  }
  if (options.length === 1 && !options[0].costColors) return null;
  return needsInteraction(addLog(ctx, `${logCardLabel(ctx, cardNum, '選んだカード')}の使用コストを支払いますか？`), {
    type: 'CHOOSE', count: 1, options: [...options, { id: 'skip', label: '使用しない', action: skip, available: true }],
  });
}

/** 効果で使うときの払い方1つ（`costs`＝請求額。先頭が普通の払い方、続きは「エナコスト1つを《無》として払う」形）。 */
interface UseForm { label?: string; pay?: StubAction['effectUsePay']; costs: (choose: number | undefined, betting: boolean) => string[] }

const USE_TIME_LABELS: Record<UseTimeCostSpec['source'], (n: number) => string> = {
  hand: n => `手札を${n}枚捨てる`, signi_down: n => `シグニ${n}体をダウン`, signi_trash: n => `シグニ${n}体を場からトラッシュに置く`,
  lrig_deck_arts: n => `ルリグデッキのアーツ${n}枚をルリグトラッシュに置く`, life_cloth: n => `ライフクロス${n}枚をトラッシュに置く`, key: n => `キー${n}枚をルリグトラッシュに置く`,
};

/** 使用時の任意支払いの候補（ルリグデッキのアーツ自身を使うときだけ、そのアーツを除く）。 */
const useTimeCandidatesOf = (spec: UseTimeCostSpec, ctx: ExecCtx, cardNum: string) => useTimeCostCandidates(
  spec, ctx.ownerState, ctx.cardMap, ctx.ownerState.hand.indexOf(cardNum), ctx.ownerState.lrig_deck.includes(cardNum) ? getCardNum(cardNum) : undefined);

/**
 * 効果で使うときの払い方の一覧。🔴旧＝印刷コストの形しか無く、手札から使うときに選べる「使用する際、〜してもよい。そうした場合、使用コストは減る」・
 * 「〜になる」・`WX15-067` の【ウィルス】除去・「エナコスト1つを《無》として支払ってもよい」（公式FAQ `WXDi-P06-066`）が選べなかった。
 * ⚠コストが下がらない払い方（無償で使うときなど）は出さない。
 */
function useForms(
  ctx: ExecCtx, cardNum: string, map: Map<string, CardEffect[]>, free: boolean,
  costOf: (n: number | undefined, b: boolean, extra?: Pick<UseCostInput, 'paidOptionalDiscard' | 'virusRemovalByZone'>) => string,
): UseForm[] {
  const { ownerState: my, otherState: op, cardMap } = ctx;
  const wild = (cost: string) => cardOf(cardMap, cardNum)?.Type === 'スペル' && my.next_spell_wild_cost_slot ? [cost, ...wildCostSlotVariants(cost)] : [cost];
  const out: UseForm[] = [{ costs: (n, b) => wild(costOf(n, b)) }];
  const spec = resolveUseTimeCost(cardNum, map);
  if (spec) {
    const max = Math.min(spec.max, useTimeCandidatesOf(spec, ctx, cardNum).length);
    for (const k of spec.perUnit ? Array.from({ length: max }, (_, i) => i + 1) : max >= spec.max ? [spec.max] : []) {
      const size = (c: number) => slotsOf(applyUseTimeCostReduction(costOf(undefined, false), spec, c)).length;
      if (size(k) >= size(spec.perUnit ? k - 1 : 0)) break;
      out.push({ label: USE_TIME_LABELS[spec.source](k), pay: { useTime: k }, costs: (n, b) => wild(applyUseTimeCostReduction(costOf(n, b), spec, k)) });
    }
  }
  const discard = free ? null : optionalDiscardCostOf(cardNum, map);
  if (discard && optionalDiscardPicks(discard.groups, my.hand.filter(h => h !== cardNum), cardMap)) {
    out.push({ label: `${discard.groups.map(g => `${g.color}の＜${g.story}＞${g.count}枚`).join('と')}を捨てる`, pay: { discard: true },
      costs: (n, b) => wild(costOf(n, b, { paidOptionalDiscard: true })) });
  }
  if (getCardNum(cardNum) === 'WX15-067') {
    // 取り除いた数（1つ以上＝コストが減る・2つ以上＝2つまで選べる）で変わるので、無償で使うときも選べる。
    const virus = [0, 1, 2].map(z => op.field.signi_virus?.[z] ?? 0);
    const picks = virus.reduce<number[][]>((acc, max) => acc.flatMap(v => Array.from({ length: max + 1 }, (_, i) => [...v, i])), [[]]);
    for (const v of picks.filter(x => x.some(c => c > 0))) {
      out.push({ label: `【ウィルス】を取り除く（${v.flatMap((c, z) => c > 0 ? [`ゾーン${z + 1}から${c}つ`] : []).join('・')}）`, pay: { virus: v },
        costs: (n, b) => wild(costOf(n, b, { virusRemovalByZone: v })) });
    }
  }
  return out;
}

/** コストを置き換える手札捨ての組み合わせを1つ探す（無ければ null）。 */
function optionalDiscardPicks(groups: OptionalDiscardGroup[], hand: string[], cardMap: ExecCtx['cardMap']): string[] | null {
  const need = groups.reduce((s, g) => s + g.count, 0);
  const cands = hand.filter(h => groups.some(g => matchesOptionalDiscardGroup(h, g, cardMap)));
  const search = (from: number, picked: string[]): string[] | null => {
    if (picked.length === need) return optionalDiscardSatisfied(groups, picked, cardMap) ? picked : null;
    for (let i = from; i < cands.length; i++) { const r = search(i + 1, [...picked, cands[i]]); if (r) return r; }
    return null;
  };
  return search(0, []);
}

/** `INTERNAL_EFFECT_USE_PAY`＝効果で使うときの、エナ以外の任意支払い。何を払うかは持ち主が選ぶ。 */
export function applyEffectUsePay(stub: StubAction, ctx: ExecCtx): ExecResult {
  const pay = stub.effectUsePay ?? {};
  const cardNum = stub.carriedCardNum ?? '';
  const my = ctx.ownerState;
  const map = ctx.effectsMap ?? new Map<string, CardEffect[]>();
  const picked = stub.value === 'picked' ? ctx.lastProcessedCards ?? [] : null;
  const ask = (candidates: string[], count: number, targetScope: TargetScope, more: object = {}): ExecResult =>
    needsInteraction(addLog(ctx, `使用時の任意支払いを選ぶ（${count}枚）`), {
      type: 'SELECT_TARGET', candidates, count, optional: false, targetScope, ...more,
      thenAction: { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction,
      continuation: { ...stub, value: 'picked' } as StubAction as EffectAction,
    });
  if (pay.virus) {
    const now = [0, 1, 2].map(z => ctx.otherState.field.signi_virus?.[z] ?? 0);
    const take = now.map((n, z) => Math.min(n, pay.virus![z] ?? 0));
    const removed = take.reduce((s, n) => s + n, 0);
    return done(addLog({ ...ctx,
      otherState: { ...ctx.otherState, field: { ...ctx.otherState.field, signi_virus: now.map((n, z) => n - take[z]) } },
      ownerState: { ...my, opp_virus_removed_just: addVirusJust(my.opp_virus_removed_just, removed),
        effect_use_paid: { ...effectUsePaidOf(my, cardNum), cardNum, virusRemoved: removed } },
    }, `対戦相手の【ウィルス】を${removed}つ取り除いた`));
  }
  if (pay.discard) {
    const groups = optionalDiscardCostOf(cardNum, map)?.groups ?? [];
    const hand = my.hand.filter(h => h !== cardNum);
    const auto = optionalDiscardPicks(groups, hand, ctx.cardMap);
    if (!auto) return done(ctx);
    const cands = hand.filter(h => groups.some(g => matchesOptionalDiscardGroup(h, g, ctx.cardMap)));
    if (!picked && cands.length > auto.length) return ask(cands, auto.length, 'self_hand',
      { selectionConstraint: { groups: groups.map(g => ({ filter: { cardType: 'シグニ', color: g.color, story: g.story }, count: g.count })) } });
    const use = picked && optionalDiscardSatisfied(groups, picked, ctx.cardMap) ? picked : auto;
    return done(addLog({ ...ctx, ownerState: discardForCost(my, ctx.otherState, use), lastProcessedCards: [] },
      `使用時の任意支払い：${use.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}を捨てて使用コストを変更`));
  }
  const spec = resolveUseTimeCost(cardNum, map);
  const count = pay.useTime ?? 0;
  if (!spec || count <= 0) return done(ctx);
  const cands = useTimeCandidatesOf(spec, ctx, cardNum);
  // ライフクロスは裏向き＝どれでも同じ。
  if (!picked && cands.length > count && spec.source !== 'life_cloth') {
    return ask(cands.map(c => c.cardNum), count, spec.source === 'hand' ? 'self_hand' : spec.source === 'lrig_deck_arts' ? 'self_lrig_deck' : spec.source === 'key' ? 'self_key' : 'self_field');
  }
  const chosen = picked ? cands.filter(c => picked.includes(c.cardNum)) : cands;
  const use = (chosen.length >= count ? chosen : cands).slice(0, count);
  const nums = use.map(c => c.cardNum);
  const paid = payUseTimeCost(my, spec, new Set(use.map(c => c.key)), ctx.cardMap);
  const fieldTrash = spec.source === 'signi_trash' ? { fieldTrashCostCards: [...(ctx.fieldTrashCostCards ?? []), ...nums] } : {};
  return done(addLog({ ...ctx, ...fieldTrash, lastProcessedCards: [],
    ownerState: spec.source === 'hand' ? { ...paid.state, ...handDiscardedMark(my, ctx.otherState, nums) } : paid.state }, paid.label));
}

/** 効果木の「選ぶ数を宣言する」選択の最大数。 */
function maxChooseOf(node: unknown): number {
  if (!node || typeof node !== 'object') return 0;
  if (Array.isArray(node)) return Math.max(0, ...node.map(maxChooseOf));
  const o = node as Record<string, unknown>;
  const self = o.type === 'CHOOSE' && o.declaredCountChoose && typeof o.choose_count === 'number' ? o.choose_count : 0;
  return Math.max(self, ...Object.values(o).map(maxChooseOf));
}

/** `INTERNAL_EFFECT_USE_DECLARE`＝宣言した数・ベット・アンコール（エナ以外）を払って記録する。 */
export function applyEffectUseDeclare(stub: StubAction, ctx: ExecCtx): ExecResult {
  const d = stub.effectUseDeclare ?? {};
  const cardNum = stub.carriedCardNum ?? '';
  const enc = d.encore && ctx.effectsMap ? encoreCostOf(cardNum, ctx.effectsMap) : null;
  const my = ctx.ownerState;
  // 手札・ルリグの下から払うカードは持ち主が選ぶ。
  const hand = enc?.handDiscardSigni ? my.hand.filter(n => n !== cardNum && encoreHandCandidate(enc, n, ctx.cardMap)) : [];
  const under = enc?.exceed ? centerLrigUnderPoolOf(my) : [];
  const [pool, need] = enc?.handDiscardSigni ? [hand, enc.handDiscardSigni.count] : [under, enc?.exceed ?? 0];
  if (need > 0 && pool.length > need && stub.value !== 'picked') {
    return needsInteraction(addLog(ctx, `アンコールの支払いを選ぶ（${need}枚）`), {
      type: 'SELECT_TARGET', candidates: pool, count: need, optional: false, targetScope: enc?.handDiscardSigni ? 'self_hand' : 'self_trash',
      thenAction: { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction,
      continuation: { ...stub, value: 'picked' } as StubAction as EffectAction,
    });
  }
  // 「キー１枚を」＝場に2枚以上あれば持ち主が選ぶ。
  const keys = enc?.trashOwnKey ? keySlotCardNums(my) : [];
  if (keys.length > 1 && !stub.pickedKey) {
    return needsInteraction(addLog(ctx, 'アンコールで場からルリグトラッシュに置くキーを選ぶ'), {
      type: 'CHOOSE', count: 1,
      options: keys.map((k, i) => ({ id: `key${i}`, label: `${cardOf(ctx.cardMap, k)?.CardName ?? k}をルリグトラッシュに置く`,
        action: { ...stub, pickedKey: k } as StubAction as EffectAction, available: true })),
    });
  }
  const picks = need > 0 ? (stub.value === 'picked' ? ctx.lastProcessedCards ?? [] : pool.slice(0, need)) : [];
  let st: PlayerState = my;
  let cur = ctx;
  if (enc) {
    if (enc.handDiscardSigni) st = discardForCost(st, ctx.otherState, picks);
    const paid = payEncoreZones(st, enc, ctx.cardMap, enc.exceed ? new Set(picks.map(n => under.indexOf(n))) : undefined, stub.pickedKey);
    if (paid) { st = paid.state; for (const l of paid.logs) cur = addLog(cur, l); }
    cur = addLog(cur, `アンコール：${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をルリグデッキに戻す`);
  }
  const coins = (d.bet ?? 0) + (enc?.coins ?? 0);
  if (d.bet) cur = addLog(cur, `ベット：コイン${d.bet}枚消費`);
  st = {
    ...st,
    coins: Math.max(0, st.coins - coins),
    ...(coins > 0 ? { coins_paid_this_turn: (st.coins_paid_this_turn ?? 0) + coins, actions_done: [...(st.actions_done ?? []), 'COIN_SPENT'] } : {}),
    ...(d.bet !== undefined ? { is_betting_this_effect: d.bet > 0 ? true : undefined, bet_coins_paid: d.bet > 0 ? d.bet : undefined } : {}),
    ...(d.choose !== undefined ? { declared_choose_count: d.choose } : {}),
  };
  return done({ ...cur, ownerState: st, lastProcessedCards: [cardNum] });
}

/** `INTERNAL_EFFECT_USE_SKIP`＝使わなかった。どの領域にも無い札（チェックゾーンから外した札）は持ち主のトラッシュへ、ライフから取った札は元の位置へ。 */
export function skipEffectUse(stub: StubAction, ctx: ExecCtx): ExecResult {
  const n = stub.carriedCardNum;
  if (!n) return done(ctx);
  const has = (s: PlayerState) => [s.deck, s.hand, s.energy, s.trash, s.life_cloth, s.lrig_deck, s.lrig_trash, s.excluded ?? [], s.field.check_rest ?? []].some(z => z.includes(n))
    || s.field.check === n;
  if (has(ctx.ownerState) || has(ctx.otherState)) return done({ ...ctx, lastProcessedCards: [] });
  const st = stub.value2 === 'life' ? { ...ctx.ownerState, life_cloth: [...ctx.ownerState.life_cloth, n] } : { ...ctx.ownerState, trash: [...ctx.ownerState.trash, n] };
  return done({ ...ctx, ownerState: st, lastProcessedCards: [] });
}

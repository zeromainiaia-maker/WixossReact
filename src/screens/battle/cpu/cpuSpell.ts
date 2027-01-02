import type { CardData, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import type { ArtsPayerCtx } from '../gate/artsUseGate';
import { selectEnergyIndicesForCost, type CpuEnergyReserve } from './cpuActivate';
import { cardUseEffects } from '../play/cardUseEffects';
import { cpuCanPayArtsWithEnergyOnly, defensiveKindOf, hasBlockedAttacker, hasCpuUnsupportedAction } from './cpuArts';
import { energyPoolCardNums } from '../cost/energyPaySource';
import { planForbidsUse, type CpuDeckPlan } from './cpuDeckPlan';
import { wildCostSlotVariants } from '../cost/costs';
import type { GrantedTrashSpell } from '../play/grantedTrashSpell';
import { type SpellUseCheck, computeSpellEffectiveCost, listCastableSpells } from '../gate/spellUseGate';
import { scoreCardUseGain, SPELL_GAIN_MIN, type LookaheadCtx } from './cpuLookahead';
import { cpuOptionalDiscard, cpuUseTimePays, withCpuHandDiscard, withCpuUseTimePay } from './cpuUseTimeCost';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { gainAfterBet } from './cpuCoins';
import { cpuBetCoinsFor, withCpuBet } from './cpuBet';

/**
 * CPU が**メインフェイズに手札・ルリグデッキのスペルを使う**ための選択ロジック（§8／§6.4 `O-1` (b)）。
 *
 * ■ 設計（`cpuArts.ts` と同じ規律）
 *   - **「発動できるか」の判定は `spellUseGate.checkSpellUse`（人間のボタン生成と同じ関数）**。
 *     ここは「発動できるもののうち **CPU が使うべき1枚**を選ぶ」だけを担う。
 *   - 実行は `performSpell`（人間のスペル使用と同じ関数）。**CPU 専用の実行経路は作らない**。
 *
 * ■ v1 の意図的な限界（honest defer）
 *   - **除去スペルだけ**（`cpuArts.defensiveKindOf` の `'removal'`）＝目的は「アタックを通す」の1点。
 *     ドロー・エナチャージ・サーチ・強化は**盤面評価が要る**ので使わない（撃たない＝現状と同じ安全側）。
 *   - **正面が塞がれているときだけ**（`hasBlockedAttacker`）＝相手の場が空なら除去は無価値。
 *   - **任意支払い（手札を捨ててのコスト置換・使用時の任意支払い）は宣言しない**＝
 *     `checkSpellUse.effectiveCost`（基本コスト）がそのまま請求額になる。⚠だから CPU 側は
 *     `usable` だけでなく **`affordable` も見る**（`listCastableSpells` が両方で絞っている）。
 *   - 🆕**ベットは `cpuBet.ts` が判断する**（2026-09-22・スペルはベットでコストが変わらない）。
 */

export interface CpuSpellChoice {
  card: CardData;
  /** 使う札の個体（手札・ルリグデッキのどちらでも）。 */
  instId: string;
  /** `performSpell` に渡す手札 index（ルリグデッキの札は -1）。 */
  handIndex: number;
  /** 🆕2026-12-24 §5.3 `O-615`＝ルリグデッキのスペル/クラフト（フェゾーネマジック）＝`performSpell` の `fromLrigDeck`。 */
  fromLrigDeck?: true;
  /** 「このターン使用してもよい」で許可されたトラッシュのスペル＝支払いは解決のときに聞かれる（`performSpell` を通らない）。 */
  granted?: GrantedTrashSpell;
  check: SpellUseCheck;
  /** `performSpell` に渡すエナ pool index。 */
  costIndices: Set<number>;
  /** 🆕ベットするコインの枚数（省略＝0＝宣言しない・`cpuBet.ts`）。 */
  betCoins?: number;
  /** 🆕2026-12-14＝使用時の任意支払い（`cpuUseTimeCost.ts`・`performSpell` の `useCostPayKeys`）。 */
  useCostPayKeys?: Set<string>;
  /** 🆕2026-12-14＝コストを置き換える任意の手札捨て（`WX21-035`／`WX21-071`・`performSpell` の `discardIndices`）。 */
  discardIndices?: Set<number>;
}

/** 使用時の任意支払いを盤面へ写す（探索・先読み用）。⚠手札の位置は使うスペルを抜く前のもの。 */
export function paySpellExtras(
  st: PlayerState, c: CpuSpellChoice, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]> | undefined,
): PlayerState {
  const paid = withCpuUseTimePay(st, c.card.CardNum, c.useCostPayKeys, cardMap, effectsMap);
  return c.discardIndices ? withCpuHandDiscard(paid, c.discardIndices) : paid;
}

export interface CpuMainSpellPickInput {
  actor: PlayerState;
  opponent: PlayerState;
  cards: CardData[];
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  payer: ArtsPayerCtx;
  turnPhase: TurnPhase;
  /** スペル解決待ちの窓が開いていないか（開いていれば新しいスペルは使えない）。 */
  pendingSpell: boolean;
  /** このターン CPU が既に使ったアーツ／スペルの CardNum（同じ札を選び直さない安全弁）。 */
  alreadyUsedNums: readonly string[];
  /** 可否の権威＝人間の支払いUIと同じ `canAffordWithExtraCost`。 */
  isAffordable: (selectedNums: string[], costStr: string) => boolean;
  effectivePowers?: Map<string, number>;
  /**
   * 🆕§5.7 `S-4c`＝先読み。渡すと**除去に限らず**「使った結果の盤面が `SPELL_GAIN_MIN` 以上良くなる」スペルのうち
   * 一番得なものを使う（正面が塞がれているかも問わない）。渡さなければ旧挙動（塞がれているときの除去だけ・手札順）。
   */
  lookahead?: LookaheadCtx;
  /** 🆕グロウ用エナの予約（`cpuGrowReserve.ts`）。 */
  energyReserve?: CpuEnergyReserve;
  /**
   * 🆕§5.7 `S-31` ③＝デッキの作戦データ。使うのは **「使わない」の指定（`never`）だけ**
   * （守り／攻めの窓を持つのはアーツだけ）。省略可＝渡さなければ従来どおり。
   */
  plan?: CpuDeckPlan;
}

/**
 * 🆕§5.7 `S-15`＝CPU が**いま使える**スペルを全部（手札順）。分類で絞らない＝除去だけに絞るのは選ぶ側（旧挙動）。
 * ⚠CPU が払いきれない札（エナ以外の宣言コスト・未対応アクション）はここで外す＝列挙に出た札は実行できる。
 */
export function listCpuMainSpells(p: CpuMainSpellPickInput): CpuSpellChoice[] {
  const { actor, opponent, cards, cardMap, effectsMap, payer } = p;
  const poolNums = energyPoolCardNums(payer.energyPayPool);
  const candidates: CpuSpellChoice[] = [];
  for (const { card, check, ...from } of listCastableSpells({
    my: actor, op: opponent, isMyTurn: true, turnPhase: p.turnPhase, pendingSpell: p.pendingSpell,
    cards, cardMap, effectsMap, payer, effectivePowers: p.effectivePowers,
  }, id => p.alreadyUsedNums.includes(id))) {
    // 🆕2026-12-19（報告 041e3b53／8af29e90）＝**スペルは1枚ごと**（手札の個体）に見る＝同じ名前の2枚目は使える。
    //   🔴旧＝カード番号で見ていたので、《ＳＥＡＲＣＨＥＲ》で2枚目を持ってきても1ターンに1回しか使えず「スペル3回」に届かなかった。
    //   ⚠安全弁の役目（実行側が黙って return した**その札**を選び直さない）は個体の印で足りる。
    // 🆕§5.7 `S-31` ③＝作戦データが「使わない」と書いた札は列挙にも出さない。
    if (planForbidsUse(p.plan, card.CardNum)) continue;
    const { handIndex } = from;
    const acts = cardUseEffects(effectsMap.get(card.CardNum) ?? []);
    // ⚠アーツと同じ保険＝**`performSpell` はエナ以外の宣言コストを払わない**（手札捨てコストは
    //   支払いUI の任意支払いとは別物）。実測では live のスペル427枚すべて `cost` が `energy` のみ
    //   だが、増えたときに**宣言だけして踏み倒す**側へ倒れないようにここで切る。
    if (!cpuCanPayArtsWithEnergyOnly(acts)) continue;
    if (acts.some(e => hasCpuUnsupportedAction(e.action))) continue;
    const paidForms: CpuSpellChoice[] = [];
    const selectOne = (cost: string) => selectEnergyIndicesForCost({
      poolNums, cards, costStr: cost,
      isAffordable: (selectedNums, costStr) => p.isAffordable(selectedNums, costStr),
      wholeSubstitutes: payer.wholeEnergySubstitutes,
      reserve: p.energyReserve,
    });
    // 「次のスペルのエナコスト1つを《無》として払える」なら、そのままでは払えないときに《無》へ置き換えた形も試す。
    const selectFor = (cost: string) => [cost, ...(actor.next_spell_wild_cost_slot ? wildCostSlotVariants(cost) : [])]
      .reduce<Set<number> | null>((found, c) => found ?? selectOne(c), null);
    // 🆕2026-12-14（ユーザー指摘）＝使用時の任意支払い（手札を捨てる・シグニをダウンする…）で安くする形も候補にする。
    const policy = p.lookahead?.policy ?? DEFAULT_CPU_POLICY;
    if (policy.useTimePay > 0 && p.lookahead && !from.granted) {
      const payable = cpuUseTimePays({
        card, my: actor, cardMap, effectsMap, baseCost: check.effectiveCost, selfHandIdx: handIndex,
        keepBonus: p.lookahead.planBonus, isSpare: num => planForbidsUse(p.plan, num), policy,
      }).map(pay => ({ pay, idx: selectFor(pay.cost) })).filter(x => x.idx !== null);
      for (const { pay, idx } of payable.filter((_, i) => i === 0 || i === payable.length - 1)) {
        paidForms.push({ card, ...from, check, costIndices: idx!, betCoins: 0, useCostPayKeys: pay.keys });
      }
      const discardIndices = cpuOptionalDiscard({ card, my: actor, cardMap, effectsMap, selfHandIdx: handIndex, keepBonus: p.lookahead.planBonus, policy });
      const idx = discardIndices
        ? selectFor(computeSpellEffectiveCost({ card, my: actor, op: opponent, cardMap, effectsMap, payer, paidOptionalDiscard: true })) : null;
      if (discardIndices && idx) paidForms.push({ card, ...from, check, costIndices: idx, betCoins: 0, discardIndices });
    }
    const costIndices = check.affordable ? selectFor(check.effectiveCost) : null;
    if (!costIndices) { candidates.push(...paidForms); continue; }
    const betCoins = from.granted ? 0 : cpuBetCoinsFor({
      cardId: from.instId, effects: acts, actor, opponent, cardMap, blockedSelf: payer.blockedSelf,
      kind: 'spell', from: from.fromLrigDeck ? 'lrig_deck' : 'hand', costCount: costIndices.size, betCostCount: costIndices.size,
      effectivePowers: p.effectivePowers, lookahead: p.lookahead,
    });
    candidates.push({ card, ...from, check, costIndices, betCoins }, ...paidForms);
  }
  return candidates;
}

/**
 * CPU がいま使うスペルを1枚選ぶ（無ければ `null`）。**1回の呼び出しで1枚だけ**＝
 * 実行後は `pending_spell`（人間のカットイン応答）の解決を待って CPU ループが再入する。
 */
export function pickCpuMainSpell(p: CpuMainSpellPickInput): CpuSpellChoice | null {
  const { actor, opponent, effectsMap } = p;
  if (!p.lookahead && !hasBlockedAttacker(actor, opponent)) return null;
  const candidates = listCpuMainSpells(p).filter(c => p.lookahead
    || cardUseEffects(effectsMap.get(c.card.CardNum) ?? []).some(e => defensiveKindOf(e.action) === 'removal'));
  if (candidates.length === 0) return null;
  if (p.lookahead) {
    // §5.7 `S-4c`＝結果の盤面で比べる（増分が下限に届かないスペルは使わない＝撃ち損をしない）。
    const scored = candidates
      .map(c => ({ c, gain: gainAfterBet(scoreCardUseGain(c.instId, c.costIndices.size, withCpuBet(actor, c.betCoins ?? 0), opponent, p.lookahead!, c.fromLrigDeck ? 'lrig_deck' : 'hand',
        c.useCostPayKeys || c.discardIndices ? st => paySpellExtras(st, c, p.cardMap, p.effectsMap) : undefined), actor, c.betCoins ?? 0, p.lookahead!) }))
      // 🆕§5.7 `S-9`＝下限は席ごとのポリシー（無ければ既定）。
      .filter((x): x is { c: CpuSpellChoice; gain: number } => x.gain !== null && x.gain >= (p.lookahead!.policy?.spellGainMin ?? SPELL_GAIN_MIN))
      .sort((a, b) => (b.gain - a.gain) || (a.c.handIndex - b.c.handIndex));
    return scored[0]?.c ?? null;
  }
  // 手札順の決定論（盤面評価はしない）。⚠`handIndex` は `performSpell` の手札 index と同じ空間。
  candidates.sort((a, b) => a.handIndex - b.handIndex);
  return candidates[0];
}

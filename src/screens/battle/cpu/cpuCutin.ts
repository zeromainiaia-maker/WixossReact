import { coinSpendCost } from './cpuCoins';
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';
import { collectCutinCandidates, type CutinCandidateInput } from '../play/cutinCandidates';
import { selectEnergyIndicesForCost, type CpuEnergyReserve } from './cpuActivate';
import { encoreCostOf, energyCostToString, ignoreArtsCostColors, parseGrowCost } from '../cost/costs';
import { encorePayable, payEncoreZones } from '../cost/encoreCost';
import { cardUseEffects } from '../play/cardUseEffects';
import { CPU_ARTS_DECLINABLE_COST_KEYS, CPU_ARTS_PAYABLE_COST_KEYS } from './cpuArts';
import { evaluateBoard, simulateEffect, type LookaheadCtx } from './cpuLookahead';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { signiLimitCost } from '../../../engine/signiLimitCost';
import { paidFieldLevels, pickCpuResonaSelection, pickCpuResonaZone } from './cpuSummon';
import type { ResonaPaymentSelection } from '../play/resonaSummon';
import type { CutinCandidate, EffectCutinCandidate, ResonaCutinCandidate } from '../modals/types';

/**
 * 🆕**CPU のスペルカットイン応答**（§5.6 `C-10` 第2段・2026-09-22）。
 *
 * 🔴**旧＝「人間のスペルに対してCPUは常にパス」**（`cpuTurn.ts` にそう書いてあった）＝
 *   **カットイン窓ごと使えていなかった**。📏母集団＝カットインできる札 **61カード**／
 *   **ユーザー作27デッキ中 7デッキ**（A/B に入る `WD13`・`ケトッシー軸` を含む）。
 *
 * ■ 規律（§5.6.3）＝**候補は人間と同じ関数**（`collectCutinCandidates`）／**実行も人間と同じ関数**
 *   （`performCutinUse`／レゾナは `performSummonSigni`）。ここは「通った候補から選ぶ」だけ。
 *
 * ■ 選び方
 *   1. 🆕**§5.6 `C-11`（2026-09-22）＝打ち消す価値があるときだけ打ち消す**＝
 *      **打ち消さずに解決させた盤面**と**打ち消してその札を失った盤面**を `evaluateBoard` で採点し、
 *      差が `policy.cutinGainMin` に届かないなら撃たない（`cutinCounterGain`）。
 *      ⚠**先読み（`lookahead`）を渡さない／解けない効果は従来どおり打ち消す**（判断の材料が無い）。
 *   2. 残った候補は**打ち消せるものを優先**→**得の大きい順**→**エナコストの軽い順**（同点は候補の並び順＝決定論）。
 *   3. **払えない候補は選ばない**（エナの選び方は人間の支払いと同じ `selectEnergyIndicesForCost`・
 *      グロウの予約 `cpuGrowReserve` も守る）。
 *   ⚠**支払い内訳を人間が選ぶ形（エクシード・下のカード・ベット）は撃たない**＝
 *      `performArts` / `cpuActivate` と同じ allowlist の規律（宣言だけして踏み倒す側へ倒さない）。
 *   4. 🆕**§5.6 `C-13`（2026-09-22）＝レゾナのカットインも使う**＝出す先は `pickCpuResonaZone`
 *      （人間の `ResonaSummonModal` と同じ `pickCpuResonaSelection` で支払いを組む）。
 *      ⚠**打ち消しではない**（`SPELL_CUTIN` レゾナはスペルを打ち消さず先に【出】を解決する）＝
 *      **効果のカットインが1つでも選ばれたらそちらが優先**。
 */
export interface CpuCutinPickInput extends Omit<CutinCandidateInput, 'responderId'> {
  /** CPU の user id。 */
  cpuId: string;
  /** `buildEnergyPayPool(actor, ...)` の各エントリの cardNum（pool index 順）。 */
  energyPoolNums: string[];
  /** 全カード（エナ支払いの権威関数に渡す）。 */
  cards: CardData[];
  /** 🆕2026-12-04＝`card`＝使う札（《無》の許可色＝`colorlessPayableColorsOf` に要る）。 */
  isAffordable: (selectedNums: string[], costStr: string, card?: CardData) => boolean;
  /** 🆕2026-12-04＝ルリグデッキのアーツの実効コスト（`useCostOf`）。省略時は印刷コスト。 */
  artsCostOf?: (card: CardData, extraColorless: number) => string;
  /** グロウ用エナの予約（`cpuGrowReserve.ts`）。 */
  energyReserve?: CpuEnergyReserve;
  /**
   * 🆕§5.6 `C-11`＝**打ち消す価値の判断**に使う先読み（`cpuLookahead`）。
   * ⚠**渡さなければ従来どおり**（打ち消せるなら打ち消す）＝判断の材料が無いまま撃たない側へ倒さない。
   */
  lookahead?: LookaheadCtx;
  /** 🆕§5.6 `C-11`＝閾値の在処（省略時は既定＝`DEFAULT_CPU_POLICY`）。 */
  policy?: CpuPolicy;
  /**
   * 🆕🔴§5.6 `C-12`＝**ピース応答窓の候補を出してよいか**（既定 `false`）。
   * 🔴**なぜ既定が false か**＝ピース窓の実行（`performCutinUse` の `kind==='piece'` 枝）は
   *   **支払い→効果→最新盤面の読み直し→応答完了フラグ**の順に進む（`completePieceCutinResponseAfterEffects`）＝
   *   **最新盤面を取り直す口（`fetchLatest`）が無いと窓を閉じられず、盤面がそこで止まる**。
   *   ⇒ **その口を持っている呼び出し元だけが `true` を渡す**（`cpuTurn.ts` の `d.fetchLatest`）。
   */
  allowPieceWindow?: boolean;
  /**
   * 🆕§5.6 `C-13`＝レゾナのカットインを出せるかの枠（`cpuSummonBudget` の結果）。
   * ⚠**渡さなければレゾナは撃たない**（枠を数え直すと人間とズレる＝honest defer）。
   */
  resonaBudget?: CpuResonaBudget;
}

/**
 * 🆕§5.6 `C-13`＝レゾナを出せるかの枠（**実体は `cpuMoves.cpuSummonBudget`**）。
 * ⚠**この3つを自分で数え直さない**＝リミットは付与で動く（`computeEffectiveLrigLimit`）ので、写経すると人間とズレる。
 */
export interface CpuResonaBudget {
  lrigLevel: number;
  lrigLimit: number;
  fieldSigniTotal: number;
}

export interface CpuCutinChoice {
  candidate: CutinCandidate;
  /** `performCutinUse` に渡すエナ pool index（レゾナでは空）。 */
  costIndices: Set<number>;
  /** 🆕2026-12-15＝【アンコール】を宣言する（`costIndices` はそのエナを含む）。 */
  encore?: boolean;
  /**
   * 🆕§5.6 `C-13`＝レゾナのカットインのときだけ（出現条件の支払いと配置先）。
   * ⚠実行は `performCutinUse` ではなく**人間と同じ `performSummonSigni`**（`tryCpuResona` と同じ形）。
   */
  resona?: { selection: ResonaPaymentSelection; zone: number };
}

/** CPU が**支払い内訳を自動で決められる**カットインのコストキー（⚠allowlist＝載っていないキーがあれば撃たない）。 */
const CPU_CUTIN_AUTO_PAYABLE_COST_KEYS: ReadonlySet<string> = new Set([
  'energy', 'none',
]);

/** このカットインのコストを CPU が自動で払いきれるか。 */
export function cpuCanAutoPayCutin(effect: CardEffect | undefined, source?: EffectCutinCandidate['source']): boolean {
  const cost = effect?.cost;
  if (!cost) return true;
  return Object.entries(cost).every(([k, v]) =>
    (Array.isArray(v) ? v.length === 0 : !v) || CPU_CUTIN_AUTO_PAYABLE_COST_KEYS.has(k)
    // 🆕2026-12-15＝ルリグデッキのアーツ＝実効コスト（`artsCostOf`）に入っている項と、宣言しなければ払わないもの（アンコール・ベット等）は妨げない。
    //   🔴旧＝アンコール持ち8枚・ベット持ちのカットインのアーツを CPU が一度も使わなかった。
    || (source === 'lrig_deck' && (CPU_ARTS_PAYABLE_COST_KEYS.has(k) || CPU_ARTS_DECLINABLE_COST_KEYS.has(k))));
}

/**
 * 候補のエナコスト（文字列表現＝支払いモーダル `CutinModal` と同じ形）。
 * 🆕2026-12-04＝ルリグデッキのアーツは**実効コスト**（`useCostOf`＝軽減・【チェイン】）＋打ち消すスペルぶんの《無》
 *   （`additionalColorlessCost`）。🔴旧＝印刷コストのまま＝打ち消すスペルぶんの《無》を払わずに使えた。
 */
const cutinCostStr = (c: CutinCandidate, artsCostOf?: (card: CardData, extraColorless: number) => string): string => {
  if (c.kind !== 'effect') return '';
  const extra = c.additionalColorlessCost ?? 0;
  if (c.source !== 'lrig_deck' || !artsCostOf) return energyCostToString(c.effect.cost?.energy ?? []) + (extra ? `《無》×${extra}` : '');
  // 🆕§5.3 `O-586`＝借りた相手のアーツは色を無視して払える（`CutinModal` の `colorsFor` と同じ）。
  const cost = artsCostOf(c.card, extra);
  return c.borrowedIgnoreCostColors ? ignoreArtsCostColors(cost) : cost;
};

/** 候補のエナコストの合計（軽い順に並べるための鍵）。 */
const cutinCostTotal = (c: CutinCandidate, artsCostOf?: (card: CardData, extraColorless: number) => string): number =>
  parseGrowCost(cutinCostStr(c, artsCostOf)).reduce((sum, e) => sum + e.count, 0);

/** 🆕§5.6 `C-11`＝打ち消す／打ち消さないの点差（どちらも CPU 視点の盤面の点数）。 */
export interface CutinCounterScore {
  /** 打ち消さずに相手のスペルを解決させた盤面の点数。 */
  resolve: number;
  /** 打ち消した盤面の点数（カットイン札とエナを失い、そのカットインの効果を解決した後）。 */
  counter: number;
  /** `counter - resolve`＝**打ち消して得られる差**（これが閾値に届かないなら撃たない）。 */
  gain: number;
}

/**
 * 相手のカード（いま窓を開けているスペル）が**解決した後**の盤面を CPU 視点で採点する。
 * ⚠**持ち主は相手**＝`simulateEffect` の第1引数（`ownerState`）に相手を渡し、結果を入れ替えて採点する。
 * ⚠使ったスペルは既に相手の手札を離れている（`pending_spell`）＝ここでは手札を触らない。
 */
function scoreAfterOpponentCard(
  spellCardNum: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx,
): number | null {
  const acts = cardUseEffects(lctx.effectsOf(spellCardNum));
  if (acts.length === 0) return null;
  let owner = opp, other = cpu;
  for (const e of acts) {
    const after = simulateEffect(e, spellCardNum, owner, other, lctx);
    if (!after) return null;
    owner = after.cpu;
    other = after.opp;
  }
  return evaluateBoard(other, owner, lctx);
}

/**
 * カットインを撃った後の盤面を CPU 視点で採点する（＝スペルは解決しない）。
 * ⚠**コスト（エナ・出どころの札）を先に引いてから**効果を解決する（`scoreCardUseGain` と同じ順）。
 * ⚠効果を解決しきれなくても**コストだけ引いた盤面で採点する**＝打ち消し自体は必ず起きるため。
 */
function scoreAfterCutin(
  candidate: EffectCutinCandidate, costCount: number, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx,
  /** 🆕2026-12-20＝打ち消さないカットイン＝このあと相手のスペルも解決した盤面で採点する。 */
  thenSpell?: string,
): number {
  const handIdx = candidate.source === 'hand'
    ? (candidate.handIdx ?? cpu.hand.indexOf(candidate.instanceId)) : -1;
  let actor: PlayerState = {
    ...cpu,
    energy: cpu.energy.slice(0, Math.max(0, cpu.energy.length - costCount)),
    // ⚠**同名の札を全部消さない**＝手札は index で1枚だけ抜く（`filter` だと複数枚持っていると多く失う）。
    ...(handIdx >= 0 ? { hand: [...cpu.hand.slice(0, handIdx), ...cpu.hand.slice(handIdx + 1)] } : {}),
    ...(candidate.source === 'lrig_deck'
      ? { lrig_deck: cpu.lrig_deck.filter(id => id !== candidate.instanceId) } : {}),
  };
  let other = opp;
  const after = simulateEffect(candidate.effect, candidate.instanceId, actor, other, lctx);
  if (after) { actor = after.cpu; other = after.opp; }
  const afterSpell = thenSpell ? scoreAfterOpponentCard(thenSpell, actor, other, lctx) : null;
  return afterSpell ?? evaluateBoard(actor, other, lctx);
}

/**
 * 🆕§5.6 `C-11`＝**その打ち消しに価値があるか**を測る（先読みが解けなければ `null`＝従来どおり打ち消す）。
 * 🔑**呼び出し側の閾値は `policy.cutinGainMin`**＝`evaluateBoard` は `lrig_deck` の札を1点も数えないので、
 *   「使い切りの札1枚ぶん」はこの閾値で表す（盤面の点数には現れない）。
 */
export function cutinCounterGain(p: {
  candidate: EffectCutinCandidate;
  /** 支払うエナの枚数（`selectEnergyIndicesForCost` の結果の枚数）。 */
  costCount: number;
  cpu: PlayerState;
  opp: PlayerState;
  /** いま窓を開けているスペルのカード番号（`pending_spell.card_num`）。 */
  spellCardNum: string;
  lookahead: LookaheadCtx;
}): CutinCounterScore | null {
  const resolve = scoreAfterOpponentCard(p.spellCardNum, p.cpu, p.opp, p.lookahead);
  if (resolve === null) return null;
  const counter = scoreAfterCutin(p.candidate, p.costCount, p.cpu, p.opp, p.lookahead);
  // 🆕2026-09-22＝`evaluateBoard` が**ルリグデッキのアーツを数えるようになった**（`artsKept`・バグ報告 `aa903772`）。
  //   🔴**`cutinGainMin` は「使い切りの札1枚の値段込み」で測った閾値**なので、アーツの値段が差に入ったままだと**二重に引く**
  //   （実測＝「自分のシグニが消えるスペル」の得 6000 → 3500 で閾値 4000 を割り、打ち消さなくなった＝golden `§5.6 C-11`）。
  //   ⇒ アーツを使う候補のときだけ、盤面の点数から消えたアーツの値段を足し戻す（閾値の意味と判断は変えない）。
  const artsRefund = p.candidate.source === 'lrig_deck' && p.candidate.card.Type === 'アーツ'
    ? (p.lookahead.policy?.boardWeights ?? DEFAULT_CPU_POLICY.boardWeights).artsKept ?? 0
    : 0;
  return { resolve, counter, gain: counter - resolve + artsRefund };
}

/**
 * 🆕2026-12-16（バグ報告 `d89c5d5b`＝「CPU が無闇にスペルカットインをしている・相手のパワーを上げている」）＝
 *   **打ち消さないカットインの得**＝使った盤面 − 使わない盤面（スペルはどちらでも解決されるので差に出ない）。
 * 🔴旧＝打ち消さない候補は点数を付けず**必ず使っていた**（2026-12-04 に打ち消しを持たないアーツが「打ち消さない候補」に
 *   分かれてから、相手がスペルを使うたびに《奇奇怪怪》（シグニ１体のパワー＋5000）などを撃ち、自分の場が空なら相手のシグニを上げていた）。
 * 🔴2026-12-20（CPU観戦の報告 e734dffb）＝「スペルはどちらでも解決されるので差に出ない」は誤り＝《ドーピング》で上げた自分のシグニが
 *   そのスペルでバニッシュされる。⇒ どちらも**スペルを解決した後**の盤面で比べる（`spellCardNum`・先読みで解けなければ従来どおり）。
 * 閾値は打ち消しと同じ `cutinGainMin`（使い切りの札1枚の値段込み）＝アーツの値段は足し戻す（`cutinCounterGain` と同じ）。
 */
export function cutinEffectGain(p: {
  candidate: EffectCutinCandidate; costCount: number; cpu: PlayerState; opp: PlayerState; lookahead: LookaheadCtx;
  spellCardNum?: string;
}): CutinCounterScore {
  const spellFirst = p.spellCardNum ? scoreAfterOpponentCard(p.spellCardNum, p.cpu, p.opp, p.lookahead) : null;
  const resolve = spellFirst ?? evaluateBoard(p.cpu, p.opp, p.lookahead);
  const counter = scoreAfterCutin(p.candidate, p.costCount, p.cpu, p.opp, p.lookahead, spellFirst !== null ? p.spellCardNum : undefined);
  const artsRefund = p.candidate.source === 'lrig_deck' && p.candidate.card.Type === 'アーツ'
    ? (p.lookahead.policy?.boardWeights ?? DEFAULT_CPU_POLICY.boardWeights).artsKept ?? 0
    : 0;
  return { resolve, counter, gain: counter - resolve + artsRefund };
}

/**
 * 🆕§5.6 `C-13`＝レゾナのカットイン候補に、支払いと配置先を組んで返す（組めなければ `null`）。
 * ⚠**リミットの式は人間のモーダル（`ResonaSummonModal`）と同じ**＝`fieldSigniTotal - 払って空く枠 + Lv > lrigLimit` なら出せない。
 *   🔑材料（`budget`）は `cpuSummonBudget` の1本＝**ここで写経しない**（`listCpuResonas` と同じ数字を使う）。
 */
function planResonaCutin(
  candidate: ResonaCutinCandidate, cpu: PlayerState, cardMap: Map<string, CardData>, budget: CpuResonaBudget,
): { selection: ResonaPaymentSelection; zone: number } | null {
  const level = parseInt(candidate.card.Level ?? '0', 10) || 0;
  if (level > budget.lrigLevel) return null;
  const selection = pickCpuResonaSelection(cpu, candidate.resona.payment, cardMap);
  if (!selection) return null;
  if (budget.fieldSigniTotal - paidFieldLevels(cpu, selection, cardMap) + signiLimitCost(candidate.card, level) > budget.lrigLimit) return null;
  const zone = pickCpuResonaZone(cpu, selection);
  if (zone === null) return null;
  return { selection, zone };
}

/**
 * 🆕2026-12-15（`O-592`）＝カットインで使うアーツに【アンコール】を宣言するか。
 * 効果は宣言してもしなくても同じ＝**払うもの（エナ・コイン・キー）と手元に残るアーツの値段**だけを比べる。宣言しないなら `null`。
 */
function planCutinEncore(p: CpuCutinPickInput, candidate: EffectCutinCandidate, plainCost: Set<number>): CpuCutinChoice | null {
  const policy = p.policy ?? DEFAULT_CPU_POLICY;
  if (policy.artsDeclare <= 0 || !p.lookahead || candidate.source !== 'lrig_deck' || candidate.borrowedFromOppLrigTrash) return null;
  const spec = encoreCostOf(candidate.card.CardNum, p.effectsMap);
  if (!spec || p.my.blocked_actions?.includes('ENCORE') || !encorePayable(p.my, spec, p.cardMap)) return null;
  const costIndices = selectEnergyIndicesForCost({
    poolNums: p.energyPoolNums, cards: p.cards, costStr: cutinCostStr(candidate, p.artsCostOf) + energyCostToString(spec.energy),
    isAffordable: (selectedNums, costStr) => p.isAffordable(selectedNums, costStr, candidate.card), reserve: p.energyReserve,
  });
  const zones = payEncoreZones(p.my, spec, p.cardMap);
  if (!costIndices || !zones) return null;
  const board = (st: PlayerState, energy: number, keep: boolean) => evaluateBoard({
    ...st, energy: st.energy.slice(0, Math.max(0, st.energy.length - energy)),
    lrig_deck: keep ? st.lrig_deck : st.lrig_deck.filter(id => id !== candidate.instanceId),
  }, p.op, p.lookahead!);
  const coinCost = coinSpendCost(p.my, spec.coins, p.lookahead);
  return board(zones.state, costIndices.size, true) - coinCost > board(p.my, plainCost.size, false)
    ? { candidate, costIndices, encore: true } : null;
}

/**
 * CPU が**いま使うカットイン**を1つ選ぶ（使わないなら `null`＝呼び出し元はパスする）。
 * ⚠**1回の呼び出しで1つだけ**（窓は1回で閉じる）。
 */
export function pickCpuCutin(p: CpuCutinPickInput): CpuCutinChoice | null {
  const isPieceWindow = p.pendingSpell?.kind === 'piece';
  // 🔴§5.6 `C-12`＝**窓を閉じる口を持たない呼び出し元ではピース窓に応答しない**（応答したまま止まる）。
  if (isPieceWindow && !p.allowPieceWindow) return null;
  const all = collectCutinCandidates({ ...p, responderId: p.cpuId });
  const candidates = all
    .filter((c): c is EffectCutinCandidate => c.kind === 'effect' && !c.counterFails)
    .filter(c => cpuCanAutoPayCutin(c.effect, c.source));
  const gainMin = (p.policy ?? DEFAULT_CPU_POLICY).cutinGainMin;
  const spellCardNum = p.pendingSpell?.card_num;
  /** その候補を撃つと決めたときの手（払えなければ `null`）。 */
  const planEffect = (candidate: EffectCutinCandidate) => {
    const costIndices = selectEnergyIndicesForCost({
      poolNums: p.energyPoolNums, cards: p.cards, costStr: cutinCostStr(candidate, p.artsCostOf),
      isAffordable: (selectedNums, costStr) => p.isAffordable(selectedNums, costStr, candidate.card), reserve: p.energyReserve,
    });
    return costIndices ? { candidate, costIndices } : null;
  };
  const planned = candidates.map(planEffect).filter((x): x is { candidate: EffectCutinCandidate; costIndices: Set<number> } => x !== null);
  // ── 🆕§5.6 `C-11`＝**打ち消す価値**で絞る（先読みが無い／解けない候補は従来どおり残す）──
  const scored = planned.map(x => ({
    ...x,
    // ⚠**打ち消さない候補（ピース窓・`SPELL_CUTIN` レゾナ相当）には掛けない**＝
    //   この判定は「スペルを止める価値」の判定であって、効果そのものの価値ではない。
    score: (p.lookahead && spellCardNum && (x.candidate.countersSpell ?? true))
      ? cutinCounterGain({
        candidate: x.candidate, costCount: x.costIndices.size,
        cpu: p.my, opp: p.op, spellCardNum, lookahead: p.lookahead,
      })
      // 🆕2026-12-16＝打ち消さない候補も**使う得**を測る（旧＝点数なし＝必ず使っていた）。⚠ピース窓は従来どおり（窓の意味が違う）。
      : (p.lookahead && !isPieceWindow)
      ? cutinEffectGain({ candidate: x.candidate, costCount: x.costIndices.size, cpu: p.my, opp: p.op, lookahead: p.lookahead, spellCardNum })
      : null,
  })).filter(x => x.score === null || x.score.gain >= gainMin);
  if (scored.length > 0) {
    // 🔑**打ち消せる候補を先に**（この窓の本来の役割）＝次に**得の大きい順**→エナの軽い順→候補の並び順。
    const ordered = [...scored].sort((a, b) =>
      (Number(b.candidate.countersSpell ?? true) - Number(a.candidate.countersSpell ?? true))
      || ((b.score?.gain ?? 0) - (a.score?.gain ?? 0))
      || (cutinCostTotal(a.candidate, p.artsCostOf) - cutinCostTotal(b.candidate, p.artsCostOf)));
    const best = ordered[0];
    return planCutinEncore(p, best.candidate, best.costIndices) ?? { candidate: best.candidate, costIndices: best.costIndices };
  }
  // ── 🆕§5.6 `C-13`＝レゾナのカットイン（出す先の選択が要るのでここで組む）──
  if (p.resonaBudget) for (const candidate of all) {
    if (candidate.kind !== 'resona') continue;
    const plan = planResonaCutin(candidate, p.my, p.cardMap, p.resonaBudget);
    if (plan) return { candidate, costIndices: new Set<number>(), resona: plan };
  }
  return null;
}

/** ログ・計器用のカード名（`census:play` の anchor は呼び出し元が持つ）。 */
export const cutinCardName = (c: CutinCandidate, cardMap: Map<string, CardData>): string =>
  cardOf(cardMap, c.instanceId)?.CardName ?? c.card.CardName;

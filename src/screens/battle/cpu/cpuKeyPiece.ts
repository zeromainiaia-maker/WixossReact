import type { CardData, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect, EffectAction } from '../../../types/effects';
import { evaluateBoard, simulateEffect, type LookaheadCtx } from './cpuLookahead';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { wrapOptionalOnPlay } from '../../../engine/triggerCollect';
import { isPieceType } from '../../../utils/cardType';
import type { ArtsPayerCtx } from '../gate/artsUseGate';
import { hasCpuUnsupportedAction } from './cpuArts';
import { selectEnergyIndicesForCost, type CpuEnergyReserve } from './cpuActivate';
import { energyPoolCardNums } from '../cost/energyPaySource';
import { cpuUseWindowOf, planAllowsUseIn, type CpuDeckPlan } from './cpuDeckPlan';
import { type KeyPieceUseCheck, fieldWithKeyPlaced, listUsableKeyPieces } from '../gate/keyPieceUseGate';
import { MAYU_ENCOUNTER_A } from '../mayuEncounter';
import { canFlipGrowTo } from '../play/growLogic';
import { evalUseCondition, getCardNum } from '../../../engine/effectExecutor';

/**
 * CPU が**キーを場に出す／ピースを使う**ための選択ロジック（§5.6 `C-7`・2026-09-17）。
 *
 * ■ 設計（`cpuArts.ts` と同じ規律＝§5.6.3）
 *   - **「使えるか」は `keyPieceUseGate.checkKeyPieceUse`**（人間のルリグデッキのカードアクションと同じ関数）。
 *     【使用条件】【チーム】・「ルリグが3体いる」・キーの枠・`SELF_PLAY_RESTRICT`・コインの使用制限はすべてそこ。
 *   - 実行は `performKeyPiece`（人間の `KeyUseModal` と同じ関数）。**CPU 専用の実行経路は作らない。**
 *   - ここが担うのは「通った候補から1枚選ぶ」＋「CPU が支払い内訳を自動で決められない札を外す」だけ。
 *
 * ■ v1 の意図的な限界（honest defer）
 *   - 🆕2026-12-25（CP-25）＝**【出】を持つキーは探索が比べる**（`cpuMoves` の `case 'piece'`）。【出】が空振りする・後で無料で出るキーは待つ。
 *   - それ以外の**使える札は使う**（盤面評価はしない）＝目的は発見（§5.6.4「CPU が強くなったら」を止め時にしない）。
 *     順は**キー → ピース**（キーは場に残り、以後の【常】【起】も踏まれる）、同種はルリグデッキ順＝決定論。
 *   - **効果側のコストは allowlist**（`CPU_KEY_PIECE_PAYABLE_COST_KEYS`）＝`queueCardEffects` はピースの `ACTIVATED` の
 *     `cost` を**徴収しない**（印刷 Cost の1回払いだけ）ので、`energy` 以外のキー（手札を捨てる等）が付いた札は
 *     人間の UI 経路でも払われない＝CPU が選ぶと**宣言だけして踏み倒す**側へ倒れる。
 *   - 🆕2026-12-27＝**コストつきの【出】を持つキーも使う**（`WXK01-028`・`WXK07-004`）＝積むときに「支払いますか？」で包まれ
 *     （`queueCardEffects`）、払うかはシグニの【出】と同じ先読みが決める。包めないコストの札は使わない。旧挙動＝`legacy-onplaycost`。
 *   - **マユのエンカウント（`WXDi-P13-003A`）は使わない**＝解決がグロウ経路（`executeGrow`）で、人間の盤面が前提。
 */

/** CPU が扱える効果側コストのキー（allowlist・denylist にしない＝新しいキーが増えたとき使わない側へ倒れる）。 */
export const CPU_KEY_PIECE_PAYABLE_COST_KEYS: ReadonlySet<string> = new Set(['energy']);

/** CPU がこの札を使ってよいか（可否ではなく「CPU が扱いきれるか」だけ）。 */
export function cpuCanHandleKeyPiece(card: CardData, effects: readonly CardEffect[], policy: CpuPolicy = DEFAULT_CPU_POLICY): boolean {
  if (card.CardNum === MAYU_ENCOUNTER_A) return false;
  for (const e of effects) {
    if (hasCpuUnsupportedAction(e.action)) return false;
    const costKeys = Object.entries(e.cost ?? {}).filter(([, v]) => v !== undefined).map(([k]) => k);
    if (e.effectType === 'ACTIVATED' && !costKeys.every(k => CPU_KEY_PIECE_PAYABLE_COST_KEYS.has(k))) {
      // ⚠キーの【起】（場に出た後に起動する能力）は置く時点では払わない＝ピースの本体だけを絞る。
      if (card.Type !== 'キー') return false;
    }
    if (e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY') && costKeys.length > 0
      && (policy.onPlayCostPay <= 0 || !e.onPlayIcon || !wrapOptionalOnPlay(e))) return false;
  }
  return true;
}

/**
 * 🆕2026-12-24＝いま使っても何も起きないピースか（効果が全部「〜の場合、…」だけで、その条件を満たしていない）。
 * 「使える札は使う」CPU が、ライフクロスが残っているのに `WXDi-P01-004` を使うような無駄撃ちをしないため（人間は使える）。
 */
export function pieceWouldDoNothing(card: CardData, effects: readonly CardEffect[], p: Pick<CpuKeyPiecePickInput, 'actor' | 'opponent' | 'cardMap' | 'turnPhase' | 'effectivePowers' | 'effectsMap'>): boolean {
  if (!isPieceType(card.Type) || effects.length === 0) return false;
  // 裏返してグロウするピース＝グロウの条件（レベル・ルリグタイプ）を満たさなければ除外されるだけ。
  const flipFails = (a: unknown): boolean => {
    const s = a as { type?: string; id?: string; value?: unknown };
    if (s.type !== 'STUB' || s.id !== 'CHECK_ZONE_FLIP_FREE_GROW') return false;
    const back = [...p.cardMap.values()].find(c => c.Type === 'ルリグ' && c.CardName === s.value);
    return !back || !canFlipGrowTo(p.actor, back.CardNum, p.cardMap, p.effectsMap);
  };
  return effects.every(e => e.effectType === 'ACTIVATED' && e.action.type === 'CONDITIONAL' && !e.action.else
    && (flipFails(e.action.then) || !evalUseCondition(e.action.condition, p.actor, p.opponent, p.cardMap, card.CardNum, p.turnPhase, p.effectivePowers, p.effectsMap)));
}

export interface CpuKeyPieceChoice {
  card: CardData;
  check: KeyPieceUseCheck;
  /** `performKeyPiece` に渡すエナ pool index。 */
  costIndices: Set<number>;
}

export interface CpuKeyPiecePickInput {
  actor: PlayerState;
  opponent: PlayerState;
  cards: CardData[];
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  payer: ArtsPayerCtx;
  /** 自ターンの窓（`'MAIN'` か `'ATTACK_ARTS'`）／🆕相手ターンの相手のアーツステップ（`'ATTACK_ARTS_OP'`＝ピースだけ）。 */
  turnPhase: TurnPhase;
  /** このターン CPU が既に使った札（同じ札を選び直さない安全弁）。 */
  alreadyUsedNums: readonly string[];
  /** 可否の権威＝人間の `KeyUseModal` と同じ `isEnergyPaymentSelectionValid`。 */
  isAffordable: (selectedNums: string[], costStr: string, card: CardData) => boolean;
  effectivePowers?: Map<string, number>;
  /** 🆕グロウ用エナの予約（`cpuGrowReserve.ts`）。 */
  energyReserve?: CpuEnergyReserve;
  /**
   * 🆕§5.7 `S-31` ③＝デッキの作戦データ（**使いどころ**＝`planAllowsUseIn`・🆕`S-37` で「攻め」＝自分のアタックフェイズだけ）。
   * 省略可＝渡さなければ従来どおり。
   */
  plan?: CpuDeckPlan;
  /** 🆕2026-12-25（CP-25）＝先読みの文脈。あれば【出】が空振りするキーを後に回す（`keyOnPlayWasted`）。 */
  lookahead?: LookaheadCtx;
}

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-25）＝**これからグロウするルリグの【出】が、このキーをルリグデッキから無料で出すか**
 *   （《エマ　レベル４》の【出】＝《ＧＦ　ノーマン＆レイ》）。
 * 🔴旧＝その前のターンにコスト（《コイン》1＋《白》2）を払って出し、後の【出】が不発になっていた。同名が2枚以上あれば1枚は出してよい。
 */
export function keyComesFree(card: CardData, p: Pick<CpuKeyPiecePickInput, 'actor' | 'cardMap' | 'effectsMap'>): boolean {
  const lvOf = (id: string | undefined) => parseInt(p.cardMap.get(id ?? '')?.Level ?? '', 10) || 0;
  if (p.actor.lrig_deck.filter(id => p.cardMap.get(id)?.CardName === card.CardName).length !== 1) return false;
  const now = lvOf(p.actor.field.lrig.at(-1));
  const places = (a: EffectAction): boolean => a.type === 'SEQUENCE' ? a.steps.some(places)
    : a.type === 'PLACE_KEY_FROM_LRIG_DECK' && a.owner === 'self' && a.cardName === card.CardName && !a.payPrintedCost;
  return p.actor.lrig_deck.some(id => p.cardMap.get(id)?.Type === 'ルリグ' && lvOf(id) > now
    && keyOnPlayEffects(id, p.effectsMap).some(e => !e.cost && places(e.action)));
}

/** これから場に出すカード（ルリグデッキのキー・ルリグ）の【出】。場の外のカード＝能力の喪失は関係しない。 */
export function keyOnPlayEffects(id: string, effectsMap: Map<string, CardEffect[]>): CardEffect[] {
  return (effectsMap.get(id) ?? []).filter(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY'));
}

/**
 * キーを出して【出】を解決した盤面（`null`＝解けない）。キー自体の支払いは呼び出し元が済ませる。`placed`＝【出】の前。
 * 🆕2026-12-27＝コストつきの【出】は本番（`queueCardEffects`）と同じ「支払いますか？」の包みで解く＝払えなければ払わない・払うなら盤面からコストが減る。
 */
export function simulateKeyPlaced(instanceId: string, cpu: PlayerState, opp: PlayerState, effectsMap: Map<string, CardEffect[]>, lctx: LookaheadCtx):
  { cpu: PlayerState; opp: PlayerState; placed: PlayerState } | null {
  const placed: PlayerState = { ...cpu, lrig_deck: cpu.lrig_deck.filter(id => id !== instanceId), field: fieldWithKeyPlaced(cpu, instanceId, effectsMap) };
  let board = { cpu: placed, opp };
  for (const raw of keyOnPlayEffects(instanceId, effectsMap)) {
    const e = raw.onPlayIcon && raw.cost ? wrapOptionalOnPlay(raw) : raw;
    if (!e) continue;
    const after = simulateEffect(e, instanceId, board.cpu, board.opp, lctx);
    if (!after) return null;
    board = after;
  }
  return { ...board, placed };
}

/**
 * 🆕2026-12-25（CP-25）＝**いま出しても【出】で何も起きず、置くだけの得も無いキーか**。
 * 🔴旧＝相手の場を空にした後に《ＧＦ　ノーマン＆レイ》（相手のシグニを2体まで戻す）を出していた。次のターンに出せばよい。
 */
export function keyOnPlayWasted(card: CardData, p: CpuKeyPiecePickInput): boolean {
  if (!p.lookahead || (p.lookahead.policy ?? DEFAULT_CPU_POLICY).keyHold <= 0) return false;
  if (keyOnPlayEffects(card.CardNum, p.effectsMap).length === 0) return false;
  const inst = p.actor.lrig_deck.find(id => getCardNum(id) === card.CardNum);
  const lctx: LookaheadCtx = { ...p.lookahead, turnPhase: p.turnPhase };
  const sim = inst ? simulateKeyPlaced(inst, p.actor, p.opponent, p.effectsMap, lctx) : null;
  if (!sim) return false;   // 読めないなら従来どおり出す
  // ⚠先読みは見えない置き場（山札・ライフ・手札）を混ぜて配り直す＝枚数と全体の中身で比べる。山やライフを見て並べ替える【出】は盤面に出ない得がある。
  if (keyOnPlayEffects(card.CardNum, p.effectsMap).some(e => /"type":"(LOOK|REARRANGE)_/.test(JSON.stringify(e.action)))) return false;
  const shape = (st: PlayerState) => [{ ...st, deck: st.deck.length, life_cloth: st.life_cloth.length, hand: st.hand.length }, [...st.deck, ...st.life_cloth, ...st.hand].sort()];
  if (JSON.stringify([shape(sim.cpu), shape(sim.opp)]) !== JSON.stringify([shape(sim.placed), shape(p.opponent)])) return false;
  return evaluateBoard(sim.placed, p.opponent, lctx) <= evaluateBoard({ ...p.actor, lrig_deck: sim.placed.lrig_deck }, p.opponent, lctx);
}

/** 🆕§5.7 `S-15`＝CPU がいま使えるキー／ピースを全部（ルリグデッキ順）。`pickCpuKeyPiece` はこれに順序を当てるだけ。 */
export function listCpuKeyPieces(p: CpuKeyPiecePickInput): CpuKeyPieceChoice[] {
  const poolNums = energyPoolCardNums(p.payer.energyPayPool);
  const candidates: CpuKeyPieceChoice[] = [];
  for (const { card, check } of listUsableKeyPieces({
    my: p.actor, op: p.opponent, isMyTurn: p.turnPhase !== 'ATTACK_ARTS_OP', turnPhase: p.turnPhase,
    cards: p.cards, cardMap: p.cardMap, effectsMap: p.effectsMap, payer: p.payer, effectivePowers: p.effectivePowers,
  })) {
    if (p.alreadyUsedNums.includes(card.CardNum)) continue;
    // 🆕§5.7 `S-31` ③＝作戦データが「使わない」と書いた札は列挙にも出さない。
    if (!planAllowsUseIn(p.plan, card.CardNum, cpuUseWindowOf(p.turnPhase), p.turnPhase === 'ATTACK_ARTS_OP')) continue;
    if (!check.isPiece && (p.lookahead?.policy ?? DEFAULT_CPU_POLICY).keyHold > 0 && keyComesFree(card, p)) continue;
    if (!cpuCanHandleKeyPiece(card, p.effectsMap.get(card.CardNum) ?? [], p.lookahead?.policy)) continue;
    if (pieceWouldDoNothing(card, p.effectsMap.get(card.CardNum) ?? [], p)) continue;
    const costIndices = selectEnergyIndicesForCost({
      poolNums, cards: p.cards, costStr: check.effectiveCost,
      isAffordable: (selectedNums, costStr) => p.isAffordable(selectedNums, costStr, card),
      wholeSubstitutes: p.payer.wholeEnergySubstitutes,
      reserve: p.energyReserve,
    });
    if (!costIndices) continue;
    candidates.push({ card, check, costIndices });
  }
  return candidates;
}

/** CPU がいま使うキー／ピースを1枚選ぶ（無ければ `null`）。1回の呼び出しで1枚だけ。 */
export function pickCpuKeyPiece(p: CpuKeyPiecePickInput): CpuKeyPieceChoice | null {
  const candidates = listCpuKeyPieces(p).filter(c => c.check.isPiece || !keyOnPlayWasted(c.card, p));
  // キー → ピース（`listUsableKeyPieces` はルリグデッキ順＝同種内の順はそのまま＝安定ソート）。
  candidates.sort((a, b) => Number(a.check.isPiece) - Number(b.check.isPiece));
  return candidates[0] ?? null;
}

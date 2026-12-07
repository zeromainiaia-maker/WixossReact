// アーツモーダルのドメイン state（Stage2: BattleScreen.tsx の useState 7本を useReducer へ純移動）。
// ⚠ betAmount はアーツのベットに加えスペル（SpellCastModal）のベットでも共有される（従来と同じ1状態）。
import type { CardData } from '../../../types';
import { useDomainState } from './useDomainState';

export interface ArtsModalState {
  showArtsModal: boolean;
  pendingArtsCard: CardData | null;
  pendingArtsEffectiveCost: string | null;
  selectedArtsCost: Set<number>;
  selectedArtsDiscard: Set<number>;
  /** 使用時の任意支払いによるコスト**軽減**で選んだ支払い（`useTimeCost.ts` の候補 key）。タスク12(lxxxv) */
  selectedArtsUseCostPay: Set<string>;
  /** 🆕2026-12-07＝アンコールで「センタールリグの下から」置くカード（`centerLrigUnderPoolOf` の添字）。 */
  selectedArtsEncoreUnder: Set<number>;
  /**
   * 🆕§5.3 `O-251`＝「以下のNつから選ぶ」で**いくつ選ぶと宣言したか**。
   * 🔴使用コストがこの数に比例して増えるので、**支払いより先に**決める必要がある。
   */
  declaredArtsChooseCount: number;
  // ベットで支払うコイン枚数（0=ベットしない）。固定/段階(or)/可変(好きな枚数)を統一表現
  betAmount: number;
  isBoosting: boolean;
  isEncore: boolean;
  /** 🆕§5.3 `O-586`＝相手のルリグトラッシュから借りて使うアーツの個体番号（`PR-433`）。自分のルリグデッキのアーツなら `null`。 */
  pendingArtsFromOppLrigTrash: string | null;
}

const initialState: ArtsModalState = {
  showArtsModal: false,
  pendingArtsCard: null,
  pendingArtsEffectiveCost: null,
  selectedArtsCost: new Set(),
  selectedArtsDiscard: new Set(),
  selectedArtsUseCostPay: new Set(),
  selectedArtsEncoreUnder: new Set(),
  declaredArtsChooseCount: 0,
  betAmount: 0,
  isBoosting: false,
  isEncore: false,
  pendingArtsFromOppLrigTrash: null,
};

export function useArtsModal() {
  const [state, set, patch] = useDomainState<ArtsModalState>(initialState);
  return {
    ...state,
    setShowArtsModal: set.showArtsModal,
    setPendingArtsCard: set.pendingArtsCard,
    setPendingArtsEffectiveCost: set.pendingArtsEffectiveCost,
    setSelectedArtsCost: set.selectedArtsCost,
    setSelectedArtsDiscard: set.selectedArtsDiscard,
    setSelectedArtsUseCostPay: set.selectedArtsUseCostPay,
    setSelectedArtsEncoreUnder: set.selectedArtsEncoreUnder,
    setDeclaredArtsChooseCount: set.declaredArtsChooseCount,
    setBetAmount: set.betAmount,
    setIsBoosting: set.isBoosting,
    setIsEncore: set.isEncore,
    /** アーツ詳細（Phase2）を開く：対象カード＋減額後実効コストをセットし選択を白紙化 */
    openArtsModal: (card: CardData, effectiveCost: string | null, fromOppLrigTrash: string | null = null) =>
      patch({ pendingArtsCard: card, pendingArtsEffectiveCost: effectiveCost, selectedArtsCost: new Set(), selectedArtsUseCostPay: new Set(), selectedArtsEncoreUnder: new Set(), declaredArtsChooseCount: 0, isBoosting: false, showArtsModal: true, pendingArtsFromOppLrigTrash: fromOppLrigTrash }),
    /** モーダルを閉じて選択・ベット・アンコールを全リセット（keySubstituteEnabled はキー側で別途） */
    closeArtsModal: () =>
      patch({
        showArtsModal: false, pendingArtsCard: null, selectedArtsCost: new Set(),
        selectedArtsDiscard: new Set(), selectedArtsUseCostPay: new Set(), selectedArtsEncoreUnder: new Set(), declaredArtsChooseCount: 0,
        betAmount: 0, isBoosting: false, isEncore: false, pendingArtsFromOppLrigTrash: null,
      }),
    /** コスト支払いエナの選択トグル */
    toggleArtsCost: (idx: number) =>
      set.selectedArtsCost((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) next.delete(idx); else next.add(idx);
        return next;
      }),
  };
}

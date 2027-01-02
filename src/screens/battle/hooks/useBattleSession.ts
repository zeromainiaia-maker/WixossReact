// Stage2: BattleScreen 本体に散っていたセッション/構成レベルの useState を1ドメインへ集約。
// 「どのデッキで・CPU戦か・読み込み中か」＝1試合のライフサイクル状態。ゲーム盤面（bs）とは別。
import { useDomainState } from './useDomainState';

/** `decks` の行のうち対戦で使う列（最初に場に出すルリグの指定を含む＝`utils/deckLrigSetup.ts`）。 */
export const DECK_DATA_COLUMNS = 'name, main_deck, lrig_deck, center_lrig, assist_lrig_l, assist_lrig_r, deck_format, cpu_plan, art_overrides';
type DeckData = {
  /** 🆕2026-12-07＝デッキ名（バグ報告に載せる CPU の山の名前）。 */
  name?: string;
  main_deck: string[]; lrig_deck: string[];
  center_lrig: string | null; assist_lrig_l: string | null; assist_lrig_r: string | null;
  /** デッキフォーマット（null＝自動）。アシスト左右を置くかの判定に使う（`utils/deckAssistFormat.ts`）。 */
  deck_format?: string | null;
  /** §5.7 `S-2`＝CPU デッキの作戦データ（`normalizeCpuDeckPlan` で読む）。 */
  cpu_plan?: unknown;
  /** 選んだ絵柄（使うトークンの表示に使う）。 */
  art_overrides?: Record<string, string> | null;
} | null;

export interface BattleSessionState {
  /** 非同期処理中ガード（読み込み・アクション送信中） */
  loading: boolean;
  /** 自分のデッキ（main/lrig の cardNum 配列） */
  myDeckData: DeckData;
  /** CPU 対戦か */
  isCpuBattle: boolean;
  /** CPU 側デッキ（CPU 戦のときのみ） */
  cpuDeckData: DeckData;
}

/** 試合セッション/構成レベルの state（読み込み・自/CPU デッキ・CPU 戦フラグ）。 */
export function useBattleSession() {
  const [state, set] = useDomainState<BattleSessionState>({
    loading: false,
    myDeckData: null,
    isCpuBattle: false,
    cpuDeckData: null,
  });
  return {
    ...state,
    setLoading: set.loading,
    setMyDeckData: set.myDeckData,
    setIsCpuBattle: set.isCpuBattle,
    setCpuDeckData: set.cpuDeckData,
  };
}

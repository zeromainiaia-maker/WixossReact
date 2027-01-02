// モーダル群が共有する BattleScreen 由来のコンテキスト束（Stage 1 抽出）。
// ほぼ全モーダルが参照する値をまとめ、モーダル固有の state/handler は各コンポーネントの props で渡す。
import type { User } from '@supabase/supabase-js';
import type { BattleStateRow, PlayerState, CardData } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import type { ActiveCostMod } from '../../../engine/effectEngine';
import type { ResonaSummonCandidate } from '../play/resonaSummon';
import type { EnergyPayEntry } from '../cost/energyPaySource';
import type { ArtsPayerCtx } from '../gate/artsUseGate';
import type { WholeEnergyCostSubstituteOption } from '../cost/costs';

// カットイン候補（スペルカットイン/カットイン起動効果の出所つきカード）
export interface EffectCutinCandidate {
  kind: 'effect';
  card: CardData;
  instanceId: string;
  source: 'lrig_deck' | 'lrig_field' | 'signi_field' | 'hand';
  effect: CardEffect;
  zoneIdx?: number;
  handIdx?: number;
  /** Pending spell cost total paid as additional colorless energy for this cut-in mode. */
  additionalColorlessCost?: number;
  /** Explicit opt-in; legacy cut-ins retain their historical always-counter behavior. */
  countersSpell?: boolean;
  /** 🆕2026-12-24＝1枚のアーツの選択肢ごとに候補を分けたとき（`WX24-P3-036`）の、その選択肢の説明。 */
  choiceLabel?: string;
  /** 🆕2026-12-04＝打ち消しが選択肢の中にだけある＝打ち消しの肢を選んだときだけ打ち消す（`counterable_spell_this_turn`）。 */
  counterInChoice?: boolean;
  /** 🆕2026-12-23（公式FAQ `WX17-031`）＝使えるが打ち消せない（上限コストを超えるスペル・打ち消しの条件を満たさない）。CPU は選ばない。 */
  counterFails?: boolean;
  /**
   * 🆕§5.3 `O-586`＝`PR-433` で借りた**相手のルリグトラッシュのアーツ**（`instanceId` は相手のルリグトラッシュの個体）。
   * 支払い画面は印刷コストの色を無視する（許可が `ignoreCostColors` のとき）・使ったら持ち主（相手）のルリグトラッシュへ。
   */
  borrowedFromOppLrigTrash?: boolean;
  /** 🆕`O-586`＝借りたアーツの許可が「コストの色を無視して支払ってもよい」（支払い画面・CPU のコスト計算が読む）。 */
  borrowedIgnoreCostColors?: boolean;
}

export interface ResonaCutinCandidate {
  kind: 'resona';
  card: CardData;
  instanceId: string;
  source: 'lrig_deck';
  resona: ResonaSummonCandidate;
}

export type CutinCandidate = EffectCutinCandidate | ResonaCutinCandidate;

export interface BattleModalCtx {
  bs: BattleStateRow;
  user: User;
  my: PlayerState;
  op: PlayerState;
  isMyTurn: boolean;
  loading: boolean;
  battleCards: CardData[];
  battleCardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  myEnaAllMulti: boolean;
  myEnaMultiStripped: import('../../../engine/enaMulti').EnaMultiStrip;
  myColorlessOverrides: string[];
  myColorSubs: { from: string[]; to: string }[];
  activeCostMods: { forMy: ActiveCostMod[]; forOp: ActiveCostMod[] };
  myEnergyExtraColors: Map<string, string>;
  /**
   * エナコストの支払い元プール（§6.4「エナ支払い元の一本化」）。**先頭 `my.energy.length` 件が
   * エナゾーンそのもの・同じ順**なので、既存の `Set<number>` 選択はそのまま通る。
   * ⚠**候補描画も `canAfford*` への受け渡しも必ずこれを使う**（`my.energy` を直読みしない）。
   * 片方だけ pool にすると「払えるのに候補に出ない／出るのに払えない」になる。
   */
  myEnergyPayPool: EnergyPayEntry[];
  myEnergyTrashSubInfo: { wildcardInstIds: Set<string>; colorOverrideMap: Map<string, string>; keySubInstId: string | null };
  /** 指定色N個をエナの指定名カード1枚でまとめて置換する常在宣言（§5.3 `O-338`）。 */
  myWholeEnergySubstitutes: WholeEnergyCostSubstituteOption[];
  myLrigNameAliases: string[];
  myArtsThresholdReductions: { minTotalCost: number; color: string; reduction: number }[];
  isActionBlocked: (actionId: string) => boolean;
  specificCardCostReductions: { targetCardName: string; colorlessReduction: number; color?: string }[];
  /**
   * アーツ／スペルの使用可否・実効コストを判定する funnel（`artsUseGate.buildArtsPayerCtx`）。
   * ⚠**支払いUI もコスト計算はこの ctx を通した gate 関数を呼ぶ**＝入口を増やさない（PLAN §4 教訓 (d)）。
   */
  myArtsPayerCtx: ArtsPayerCtx | null;
}

import { sweepBorrowedCards } from './usingCards';
import { isColorlessPayBanned, isEnergyPayBlocked, payableEnergy } from './energyPayLimit';
import { probeCondition } from './routeProbe';
import { isSigniZoneErased, openSigniZones, resolveSigniZonePlacement } from '../screens/battle/gate/signiZoneBlock';
import { askQueuedAdditionalCost } from './effectUseGate';
import { isSelfTrashBanned, movedRefCardMap } from './zoneColors';
import { clearSigniMarks } from './signiZoneMove';
import { hasFrameIcon, hasRiseIcon } from '../utils/riseIcon';
import { noPairSharesColor } from '../utils/pairwiseColors';
import { cardTypeMatches, isSigniCard, isSigniType, sameCardName } from '../utils/cardType';
import { centerLrigAbilitiesLost, grantSurvives, keywordGrantAt, keywordSurvives, losesEveryPrinted, NON_ABILITY_STAMP, perCardLossOf } from './abilityStamps';
import { selfRestrictBlocksPlacement } from './deployLimit';
import { hasPrintedMultiEna } from './enaMulti';
import { cardHasAbilityIcon, filterIconGated, gainedStubsOf, gainsEnergyToDeckBottom, isCrossZone, isEffectDamagePreventedByOpp, keySlotCardNums } from './effectEngine';
import { allZoneBurstGrantMatches } from '../screens/battle/attack/allZoneBurst';
import type { AbilitySource, BanishDestination, PlayerState, CardData, PendingInteractionDef, TargetScope, TurnPhase } from '../types';
import { grantedEffectsOf } from './grantedStore';
import { cardClassMatches, signiClassesOf } from './cardClasses';
import { fieldSigniStacks, cheerCardOf, isZoneFrozen, signiDownOf, placeUnderFieldSigni } from './cheerZoneView';
import { privateLine, isInPublicZone } from './hiddenInfo';
import { hasShadowLrig, getShadowScopes, getFieldGrantedShadowScopes, evaluateShadowScope, decodeShadowKeyword, textHasKeyword, isKeywordAbilityRemoved, normalizeKeywordName } from '../utils/keywords';
import { settleTrapUnder } from './trapUnder';
import { enforceResonaZoneRule, lrigDeckCardsOf, resonaLeaveDestination } from './resonaZone';
import { collectContinuousGrantedKeywords, activeFieldGrantKeywordsForSigni, nonAbilityFieldKeywords, checkBeatCondition, checkActiveCondition, withPlacingCardLevelOverride, lrigTeamMatches, fieldEffectBanishRedirectToTrash, computeBanishedAttrs, matchesStateFilter, matchesLrigStateFilter, calcSigniLevels, collectForcePlaceFrontZones, leaveToTrashWindowApplies, gainsKeywordAbilityContinuously, type BanishedCardAttrs } from './effectEngine';
import type {
  CardEffect,
  EffectAction,
  StubAction,
  TargetFilter,
  Owner,
  NumberOrRef,
  CountFromZone,
  Condition,
  ActiveCondition,
  SelectionConstraint,
  BeatSigniCost,
} from '../types/effects';
import { lrigDownCandidates, payLrigDownCost } from '../screens/battle/cost/lrigDownCost';
import { computeEffectiveLrigLimit } from '../screens/battle/rules/lrigLimit';
import { matchesTrashArtsFromLrigDeckCost } from '../screens/battle/cost/artsTrashCost';
import { fieldTrashGroupsAffordable } from '../screens/battle/gate/fieldLimit';
import { underAnySigniCostCandidates } from '../screens/battle/cost/underAnySigniCost';
import { clearLeftFieldMarks } from './leftFieldMarks';
import { acceCardsAt, charmsOnField, cloneAcceSlots, leavingCharmHits, facedownCardCount, hasAcceAt, signiZoneCards } from '../utils/acce';
import { countEnergyPlacedThisTurn } from './energyPlacement';
import { signiPlaceableByLevel } from './placeLevelGate';
import { signiPlaceableByLimit } from './placeLimitGate';
import { abilityBlockTextOf, parseCardEffects } from '../data/effectParser';

// ===== 実行コンテキスト & 結果型 =====

/**
 * 効果元シグニの正面（相手ゾーン 2-zi）にいる相手シグニを解決する。
 *
 * 🆕**§5.3 `O-272`（2026-09-08）＝場に居なければ「離場直前のゾーン添字」で解く。**
 * 原文の「このシグニの**正面にあった**シグニ」は `ON_BANISH` / `ON_LEAVE_FIELD` から解決されるので、
 * **効果元はもう場に居ない**＝場の位置だけを見る旧実装は**必ず `null`**（＝`frontOfSelf` を持つ効果は
 * 無言 no-op、持たない効果は「相手の任意1体」への過剰実行のどちらかに倒れていた）。
 * ⚠**優先順位は「いま場に居る位置」が先**＝離場していない通常の解決を変えない。
 * ⚠**どちらも取れなければ `null`（fail-closed）**＝「解決できないので無制限」に倒さない。
 */
export function resolveFrontOfSelfCardNum(
  ctx: Pick<ExecCtx, 'ownerState' | 'otherState' | 'sourceCardNum' | 'sourceLeftZoneIdx'>,
): string | null {
  const onField = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum);
  const zi = onField >= 0 ? onField : ctx.sourceLeftZoneIdx ?? -1;
  if (zi < 0 || zi > 2) return null;
  return ctx.otherState.field.signi[2 - zi]?.at(-1) ?? null;
}

export interface ExecCtx {
  ownerState: PlayerState;   // "self"：効果オーナー
  otherState: PlayerState;   // "opponent"：相手
  cardMap: Map<string, CardData>;
  effectsMap?: Map<string, CardEffect[]>;
  logs: string[];
  /** 対象の宣言・宣言した対象での解決の途中＝条件を満たさなくても対象の選択を省かない（`unmetTargetSequence`）。 */
  keepUnmetTarget?: boolean;
  effectivePowers?: Map<string, number>; // CONTINUOUS+temp_power_mods 適用済みパワー（powerRangeフィルタ用）
  sourceCardNum?: string;    // 効果発動元カード番号（「このシグニ」参照用）
  sourceEffectId?: string;   // 解決中の効果ID（カード内の別効果を区別する）
  /**
   * 🆕**§5.3 `O-350`（2026-09-12）＝`USE_OWN_LRIG_ABILITY_FREE` の再入チェーン。**
   * 「コストを支払わずに使用する」で**すでに使った能力の effectId**を積む。
   * 🔴**候補から外すために要る**＝A が B を無償使用し B が A を無償使用する相互再帰は
   *   自己除外（`sourceEffectId` 比較）だけでは止まらない（＝`Maximum call stack size exceeded`）。
   */
  freeLrigAbilityChain?: string[];
  sourcePlacementPending?: boolean; // 使用中スペルが未配置。自己除外を解決後配置の置換として扱う
  triggeringCardNum?: string; // 効果を引き起こしたカード番号（any_ally scope の「それ」参照用）
  triggeringKeyword?: string; // ON_KEYWORD_GAINED で得られたキーワード（COPY_ABILITY の「その能力」参照用・WXDi-P04-035）
  battleAttackerCardNum?: string; // ON_SIGNI_BANISH_OPPONENT/_BATTLE のバトルアタッカー自身（triggeringCardNum は被バニッシュ相手用に既に使用中のため別軸。「そのアタックしているシグニ」参照用・WX17-032）
  banishedSigniPower?: number; // ON_SIGNI_BANISH_BATTLE の被バニッシュシグニのバニッシュ直前実効パワー
  forceEndTurn?: boolean;    // FORCE_END_TURN でセット → BattleScreen がターン終了処理を行う
  currentPhase?: string;     // 現在のターンフェイズ（DURING_PHASE条件チェック用）
  isOwnerTurn?: boolean;     // 効果オーナーのターンか。未設定なら TURN_OWNER は後方互換で成立扱い
  lastProcessedCards?: string[]; // 直前ステップで処理されたカード番号（POWER_MOD_PER_COUNT等で参照）
  /**
   * 🆕2026-09-19＝**移動の保護（`opp_move_immunity` 等）で、この1枚が動かなかった**印。
   * 選択後の per-card ループ（`resumeSelectTarget`）がこれを見て「処理した札」から除く＝「そうした場合」を成立させない。
   */
  zoneMoveBlocked?: boolean;
  /**
   * 🆕2026-12-24（報告 8f044d11）＝**対象を選ぶ候補だけを作る実行**（`withProtectedTargets`）＝「効果を受けない」「バニッシュされない」等で候補を減らさない。
   * 保護は選んだあと（`resumeSelectTarget`）に見る。ここでの結果は選択の pending しか使わない。
   */
  openTargeting?: boolean;
  /** カードでない処理個数（ウィルス等）。lastProcessedCards を偽カードで水増しせず後段へ渡す。 */
  lastProcessedCount?: number;
  lastLookTrashedCards?: string[]; // 直前の LOOK_AND_REORDER で実際にトラッシュへ置いたカード
  /**
   * 🆕**§5.3 `O-537`（2026-09-22）＝この解決の中で「公開した」札**（§5.1 `V-286` の一部）。
   * 🔴**共有ログに名前を書いてよいかの判定に使う**＝デッキやライフのような非公開ゾーンに居ても、
   *   原文が「公開し」と書いていて実際に公開したのなら**相手は見ている**ので名前を出してよい。
   * 書き手＝`applyDirectAction` の `SEQUENCE`（`REVEAL` ステップの直後）と `resumeSearch` の `revealPicked`。
   * 読み手＝`logCardLabel` の1本だけ。
   * ⚠**盤面ではなくこの解決だけの印**＝`PlayerState` へ持たせない（次の効果へ持ち越さない）。
   */
  publiclyRevealedCards?: string[];
  /** まとめてバニッシュする間だけ＝バニッシュする前の両者の場（行き先の置換は同時に見る＝公式FAQ《大剣デュランダ》）。 */
  banishFieldsAtStart?: { self: PlayerState['field']; opponent: PlayerState['field'] };
  storedTargetCards?: string[]; // 任意コスト支払い前に固定した対象（支払いTRASHでlastProcessedCardsが上書きされても保持）
  leftFieldUnderCards?: string[]; // ON_LEAVE_FIELD 発火元の離場直前の下カード
  // 🆕§5.3 `O-272`＝離場直前のシグニゾーン添字（0〜2）。「正面にあった」の解決に使う（`StackEntry` と同義）。
  sourceLeftZoneIdx?: number;
  /** 🆕2026-12-22＝いま解決している能力の持ち主（効果元と違うときだけ）。`withAbilitySource` が入れる。 */
  abilitySource?: AbilitySource;
  /** この解決で最後に発動した別カードの能力（完了時に発動中の効果欄へ渡す）。 */
  lastAbilitySource?: AbilitySource;
  autoTargetedCards?: string[]; // 選択UIを経ずに自動対象化したシグニ（targetsTriggerSource/targetsLastProcessed）＝ON_TARGETED 収集用（続き137・タスク12(xx)）
  fieldTrashCostCards?: string[]; // この解決ラウンドでコストとして場→トラッシュへ置いたinstanceId（ON_TRASH byEffect 原因弁別用）
  trapActivated?: boolean; // この解決中に《トラップアイコン》が実際に発動した（BattleScreen が完了解決後に watcher を収集）
  trapSetOwners?: Owner[]; // この解決中に【トラップ】を設置した側（効果主から見た owner。設置1回につき1要素）
  // CONTINUOUS保護効果（effectEngine動的計算）: 相手の効果でトラッシュに移動できないゾーン
  // ownerProtected = 効果オーナーの保護, otherProtected = 相手の保護
  otherProtectedZones?: import('../types/effects').OppMoveImmunityZone[];
  /** §5.3 O-341: 移動先・位相を失わない【常】ゾーン保護規則。 */
  otherProtectedZoneRules?: import('../types/effects').OppMoveImmunityRule[];
  // PREVENT_SIGNI_ABILITY_LOSS_BY_OPP: 相手の効果で能力を失えないシグニ（otherState のカード番号）
  otherProtectedSigniNums?: string[];
  /**
   * §5.3 `O-334`：対戦相手の効果によるアタック無効化を受けない otherState のシグニ。
   * 能力の activeCondition を BattleScreen 側で評価した保護集合を渡す。
   */
  otherAttackNegationProtectedNums?: Set<string>;
  // PREVENT_SELF_DOWN_BY_OPP / PREVENT_SIGNI_DOWN_BY_OPP_ALL / PREVENT_BOUNCE_AND_DOWN_BY_OPP
  otherDownProtectedNums?: string[];
  // SIGNI_CANT_BOUNCE_FROM_FIELD: 相手シグニのバウンス保護（場→手札に戻せないシグニ）
  otherBounceProtectedNums?: string[];
  // GRANT_PROTECTION from=['BANISH'/'any']: 相手効果でバニッシュされないシグニ
  otherBanishProtectedNums?: Set<string>;
  // sourceOwner:any のバニッシュ耐性。効果主自身のシグニを効果でバニッシュする経路だけで使う。
  ownBanishProtectedNums?: Set<string>;
  // GRANT_PROTECTION from=['ルリグ'/'シグニ'…] 完全効果耐性（「対戦相手の、ルリグとシグニの効果を受けない」）:
  // 解決中効果のソース種別が耐性対象に該当する相手(otherState)シグニ。FREEZE/POWER_MODIFY等の対象から除外する。
  // （バニッシュ/バウンス/ダウン/トラッシュ/能力消失/能力付与は各専用保護セットへ別途 union 済み）
  otherEffectImmuneNums?: Set<string>;
  /**
   * 🆕2026-12-26（公式FAQ `WX09-016`）＝**ダウンしたら「効果を受けない」になる**相手のシグニ（「ダウン状態のシグニは～を受けない」）。
   *   効果の途中でダウンしたら、その効果の続き（「ダウンして凍結する」の凍結）から受けなくなる（`withDownStateImmunity`）。
   */
  otherImmuneWhenDownNums?: Set<string>;
  /**
   * 🆕**自分側の完全効果耐性**（2026-09-08・§5.3 `O-284`）＝`sourceOwner:'any'` の耐性は
   * **自分の効果が自分の場を侵す経路**にも効く（`WX17-001-E1`「自身以外の効果を受けない」）。
   * 🔴`otherEffectImmuneNums` は「対戦相手の効果が自分側を侵すか」だけを毎回計算する**片側専用**で、
   *   `sourceOwner:'any'` と書いても実際には相手側しか判定されていなかった。
   * 🔑先例は `ownBanishProtectedNums`（`collectBanishEffectProtectedSigni` の対の呼び出し）。
   */
  ownEffectImmuneNums?: Set<string>;
  // BLOCK_OPP_DECK_TO_ENERGY: 相手CONTにより自分のデッキ→エナ効果がブロックされている
  deckToEnergyBlocked?: boolean;
  // BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT: 相手CONTにより自分はシグニ効果でシグニを出せない
  signiFieldPlaceByEffectBlocked?: boolean;
  // DEPLOY_RESTRICT（CONTINUOUS 版・WX07-006 レゾナ等）の配置数上限を**事前計算して**渡す。
  // ⚠`ctx.effectsMap` は BattleScreen の一部経路（スタック解決の1箇所）でしか代入されないため、
  //   effectsMap 依存だけにすると「engine は正しいのに実UIでは丸ごと効かない」dead flag になる（続き296 と同じ罠）。
  //   AUTO フラグ版（`PlayerState.signi_deploy_count_limit`）は state に載るのでこの経路は不要。
  deployCountCapSelf?: number;      // ownerState が場に出すときの上限
  /**
   * 🆕§5.3 `O-582`＝効果で使うスペルをその場で解決せず、カットイン窓へ回す（`queueEffectSpellUse`）。
   *   実戦の経路（`makeFillDeployCaps` を通る8か所）だけが立てる＝golden・トレース計器・先読みは従来どおりその場で解決する。
   */
  deferEffectSpellUse?: boolean;
  deployCountCapOpponent?: number;  // otherState が場に出すときの上限
  // 🆕2026-10-01 報告 131184e7＝**リミット**も同じ理由で事前計算して渡す（`placeLimitGate` の `LIMIT_OVER`）。
  lrigLimitSelf?: number;           // ownerState のリミット
  lrigLimitOpponent?: number;       // otherState のリミット
  // LIFE_CRASH_PREVENTION（§5.3 O-66）＝「ライフクロスは〜クラッシュされない／N枚までしか
  // クラッシュされない」の宣言を、**クラッシュされる側ごとに**事前計算して渡す。
  // ⚠**上の `deployCountCap*` と同じ理由でここへ置く**＝`ctx.effectsMap` は BattleScreen の一部経路でしか
  //   代入されないので、盤面走査を engine 側で直接やると「engine は正しいのに実UIでは丸ごと効かない」
  //   dead flag になる。合成は `engine/lifeCrashGate.ts` の `collectLifeCrashPreventions`。
  lifeCrashPreventionsSelf?: import('../types').LifeCrashPreventionSpec[];
  lifeCrashPreventionsOpponent?: import('../types').LifeCrashPreventionSpec[];
  // PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH / PREVENT_NON_FIELD_MOVE_BY_OPP / SIGNI_PROTECT_MOVE_EXCEPT_ENERGY:
  // 相手効果でフィールドから移動（バウンス/トラッシュ）できないシグニ番号
  otherTrashFieldProtectedNums?: string[];
  /** 対戦相手の効果でエナゾーンへも移動しないシグニ（バニッシュは別＝`otherBanishProtectedNums`）。 */
  otherEnergyMoveProtectedNums?: string[];
  // SELF_TRASH_PREVENT（WX07-033）: 効果オーナー自身の効果/コストで場からトラッシュに置けない自シグニ番号
  ownSelfTrashPreventNums?: Set<string>;
  // PREVENT_OPP_SIGNI_ABILITY_GAIN / PREVENT_ABILITY_CHANGE_BY_OPP:
  // 相手効果でキーワード能力を付与できないシグニ番号
  otherAbilityGainProtectedNums?: string[];
  // ALL_COLOR / ALL_ZONE_BLACK / ACCE_SIGNI_ALL_COLOR など: すべての色を持つシグニ番号
  allColorSigniNums?: Set<string>;
  // ALL_ZONE_BLACK / GAIN_LRIG_COLOR / INHERIT_UNDER_SIGNI_COLOR など: 追加色を持つシグニ番号→色配列
  fieldSigniExtraColors?: Map<string, string[]>;
  // OPP_TRASH_LOSE_COLOR_AND_CLASS: 自分（ownerState）のトラッシュのカードが色/クラスを失う
  oppTrashColorLoss?: boolean;
  // TREAT_AS_CLASS_ALL_ZONES: カードNum→クラス名のマップ（全ゾーンでクラスとして扱う）
  treatAsClassAllZones?: Record<string, string>;
  // COST_COLOR_SELECT（WX04-063）: スペル使用コストとして実際に支払われたエナ1枚ごとの色配列。
  // マルチエナは全5色、無色エナは空配列。これを基に「支払った色の種類」分のシグニを探す。
  paidEnergyColorSets?: string[][];
  /** 使用前処理でこのスペル自身が実際に取り除いたウィルス数。 */
  preUseVirusRemoved?: number;
  // SEQUENCE内で動的に決まる値（ステップ間の受け渡し用、最上位効果呼び出し単位でリセット）
  seqVars?: { lastDownedLrigLevel?: number; lastDownedLrigLevelSum?: number; declaredNumber?: number;
    /** 🆕2026-12-30（公式FAQ `WX08-032`）＝使用時に対象にしたが、解決までに場を離れた対戦相手のシグニが居たゾーン（「それがあったシグニゾーン」）。 */
    lostTargetZones?: number[] };
}

export type ExecResult =
  | { done: true;  ownerState: PlayerState; otherState: PlayerState; logs: string[]; forceEndTurn?: boolean; didItFailed?: boolean; zoneMoveBlocked?: boolean; lastProcessedCards?: string[]; lastProcessedCount?: number; lastLookTrashedCards?: string[]; storedTargetCards?: string[]; autoTargetedCards?: string[]; fieldTrashCostCards?: string[]; trapActivated?: boolean; trapSetOwners?: Owner[]; abilitySource?: AbilitySource; lastAbilitySource?: AbilitySource }
  | { done: false; ownerState: PlayerState; otherState: PlayerState; logs: string[]; pending: PendingInteractionDef; lastProcessedCards?: string[]; lastProcessedCount?: number; lastLookTrashedCards?: string[]; storedTargetCards?: string[]; fieldTrashCostCards?: string[]; trapActivated?: boolean; trapSetOwners?: Owner[]; abilitySource?: AbilitySource; lastAbilitySource?: AbilitySource };

// ===== ユーティリティ =====

// 🆕**§5.6 `C-1`（2026-09-16）＝実体は `engine/rng.ts` の1本**（名前は据置＝呼び出し元100箇所超は無変更）。
export { shuffle } from './rng';

export function resolveNum(n: NumberOrRef): number {
  return typeof n === 'number' ? n : 0;
}

/**
 * 解決中の効果を生んだ**能力ブロックの原文**を返す（§6.4 O-20 の source 配線）。
 *
 * ハンドラが `cardMap.get(sourceCardNum).EffectText` の**カード全文**を regex で読むと、
 * 同じカードの**別の能力の文**に一致して枚数・対象・行き先が決まってしまう
 * （例＝`WXDi-P10-006-E3` が E2 の「２枚引く」を拾って余分にドローする）。
 * この層の事故は golden も census も緑のまま素通りするので、**全文ではなくブロックを読む**。
 *
 * ブロックを特定できない場合（合成 effectId・付与展開・`sourceEffectId` 未設定の経路）は
 * 従来どおりカード全文を返す＝**フォールバックは現行動作そのまま**で退化しない。
 */
export function sourceAbilityText(ctx: ExecCtx): string {
  const card = ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum) : undefined;
  if (!card) return '';
  return abilityBlockTextOf(card, ctx.sourceEffectId);
}

/**
 * 🆕2026-12-24（公式FAQ `WX26-P1-005`）＝直前に場から動かしたシグニのうち、**実際にその領域へ移ったもの**。
 * クラフトは除外され、レゾナはルリグデッキに戻る（`resonaLeaveDestination`）＝「この方法で〜に置いたカード1枚につき」に数えない。
 */
function arrivedCards(ctx: ExecCtx): string[] {
  return (ctx.lastProcessedCards ?? []).filter(n => resonaLeaveDestination(n, ctx.cardMap) === null);
}

export function resolveCountRef(n: NumberOrRef, ctx: ExecCtx, fromZone?: CountFromZone): number {
  // 🆕2026-12-15＝「〜N枚につき」＝参照値を N で割って切り捨てる（`per`）。
  if (typeof n === 'object' && n.per && n.per > 0) {
    const { per, ...whole } = n;
    return Math.floor(resolveCountRef(whole, ctx, fromZone) / per);
  }
  if (fromZone) {
    return countFromZone(fromZone, ctx.ownerState, ctx.otherState, ctx.cardMap, ctx.sourceCardNum);
  }
  if (typeof n === 'number') return n;
  if (n.$ref === 'seven_minus_self_life_count') return Math.max(0, 7 - ctx.ownerState.life_cloth.length);
  // 🆕2026-11-27（`O-548`）＝この効果で宣言した数字（`DECLARE_NUMBER*` が刻む）。未宣言は 0。`times` は倍率。
  if (n.$ref === 'declared_number') return (ctx.ownerState.declared_number ?? 0) * (n.times ?? 1);
  // 🆕§5.3 `O-543`（`WX26-P1-048-E1`②「このターンに対戦相手の効果によって他の領域に移動したあなたのライフクロス１枚につき」）。
  if (n.$ref === 'self_life_crashed_by_opp_effect_this_turn') return ctx.ownerState.life_crashed_by_opp_effect_this_turn ?? 0;
  //   🆕`O-555`(n)＝クラッシュ以外（トラッシュ・手札・デッキ・エナ）への移動も数える台帳（`bumpLifeMovedByOppEffect`）。
  if (n.$ref === 'self_life_moved_by_opp_effect_this_turn') return ctx.ownerState.life_moved_by_opp_effect_this_turn ?? 0;
  // 「あなたの手札が５枚より多い場合、**その差の分だけ**手札からカードをエナゾーンに置く」（`WDK08-Y08-E1`・§6.4 O-11）。
  // 原文の括弧書きが「７枚になった場合は２枚」と明示している＝手札枚数−5（下限0）。
  if (n.$ref === 'self_hand_over_five') return Math.max(0, ctx.ownerState.hand.length - 5);
  // 「あなたがベットする《コインアイコン》**１枚につき**」（`WX22-016`・§6.4 O-11）。
  // ⚠**ベットしなかった場合は 0**＝`countChoose` 側が 0 のとき選ばせずに次のステップへ進む
  //   （ベットは任意なので、選ばなくても本体は走るのが原文どおり）。
  if (n.$ref === 'bet_coins_paid') return Math.max(0, ctx.ownerState.bet_coins_paid ?? 0);
  // 🆕**ベットしたコインのうち「宣言しなかった側」の枚数**（§5.3 `O-259` 第11バッチ・`WX22-016-E1`）。
  //   原文「あなたがベットする《コイン》1枚につき①（使用コストが《黒×3》減る）か②（効果をもう一度繰り返す）を選ぶ」＝
  //   ①の枚数は**支払いの前に**宣言する（`declared_choose_count`）ので、②の回数はその残り。
  // ⚠**0未満にはしない**（宣言 UI は `betAmount` を上限に出すが、状態は独立に書きうる）。
  if (n.$ref === 'bet_coins_minus_declared_choose') {
    return Math.max(0, (ctx.ownerState.bet_coins_paid ?? 0) - (ctx.ownerState.declared_choose_count ?? 0));
  }
  // 「対戦相手のセンタールリグの**ルリグタイプ１つにつき**」（`PR-471`・§6.4 O-11）。
  // ルリグタイプは `CardClass` の `/` 区切り（例＝`タマ/イオナ` は2種）。ルリグ不在は0。
  // 🆕**2026-08-31 続き752**＝対戦相手のセンタールリグの**レベル**（`WXDi-P00-012-E1`
  //   「レベルの合計が対戦相手のセンタールリグのレベル以下になるように好きな数対象とし」）。
  // ⚠**fail-closed**＝センタールリグが引けない／`Level` が数値でないときは **0**（＝1体も選べない）。
  //   上限が消えて盤面全部をバニッシュできる fail-open のほうが原文より強いので、0 側へ倒す。
  // 🆕`assist_lrig_level_sum`＝「あなたの場にいる**アシストルリグのレベルの合計**」
  //   （2026-08-31・`WXDi-P05-008-E1`「レベルの合計１につき【エナチャージ１】をする」）。
  //   🔴旧 live は比例が落ちて**常に1枚**だった。⚠センタールリグは数えない。
  if (n.$ref === 'assist_lrig_level_sum') {
    const lvOf = (arr: string[] | undefined): number => {
      const top = arr?.at(-1);
      const lv = top ? parseInt(cardOf(ctx.cardMap, top)?.Level ?? '', 10) : NaN;
      return Number.isFinite(lv) ? lv : 0;
    };
    return lvOf(ctx.ownerState.field.assist_lrig_l) + lvOf(ctx.ownerState.field.assist_lrig_r);
  }
  // 🆕`self_energy_count`／`opp_energy_count`＝**エナゾーンにある `filter` 一致カードの枚数**
  //   （§5.3 `O-60` 第40バッチ・`WXK11-040-E1`「レベルの合計が**あなたのエナゾーンにあるカード名に
  //   《トレット》を含むシグニの枚数**以下になるように好きな数対象とし」）。
  // ⚠`filter` 省略＝ゾーン全体の枚数。`CountFromZone` と重複して見えるが、こちらは
  //   `NumberOrRef`（`selectionConstraint.totalLevelMaxRef` 等の**動的しきい値**）用の口。
  if (n.$ref === 'self_energy_count' || n.$ref === 'opp_energy_count') {
    const st = n.$ref === 'self_energy_count' ? ctx.ownerState : ctx.otherState;
    return st.energy.filter(cardNum =>
      !n.filter || matchesFilter(cardOf(ctx.cardMap, cardNum), n.filter)).length;
  }
  if (n.$ref === 'opp_lrig_level') {
    const oppCenter = ctx.otherState.field.lrig.at(-1);
    if (!oppCenter) return 0;
    const lv = Number.parseInt(cardOf(ctx.cardMap, oppCenter)?.Level ?? '', 10);
    return Number.isFinite(lv) ? lv : 0;
  }
  if (n.$ref === 'opp_center_lrig_type_count' || n.$ref === 'self_center_lrig_type_count') {
    const st = n.$ref === 'opp_center_lrig_type_count' ? ctx.otherState : ctx.ownerState;
    const center = st.field.lrig.at(-1);
    if (!center) return 0;
    return (cardOf(ctx.cardMap, center)?.CardClass ?? '')
      .split('/').map(s => s.trim()).filter(Boolean).length;
  }
  if (n.$ref === 'last_processed_count') {
    const cards = n.arrivedOnly ? arrivedCards(ctx) : ctx.lastProcessedCards ?? [];
    if (!n.filter && !n.arrivedOnly && ctx.lastProcessedCount !== undefined) return ctx.lastProcessedCount;
    return n.filter
      ? cards.filter(cardNum => matchesFilter(cardOf(ctx.cardMap, cardNum), n.filter)).length
      : cards.length;
  }
  // 🆕**コストで場からトラッシュした体数**（2026-09-07・§5.3 `O-271`・`SPDi44-16-E2` /`WX25-P1-030-E2`）＝
  //   「この方法でトラッシュに置いたシグニ1体につき」。
  // 🔴**`last_processed_count` では取れない**＝あれは `ExecCtx.lastProcessedCards`（engine 内部の直前ステップ）
  //   を読むので、**コスト支払いは1件も残らず必ず 0**＝帰結が丸ごと空振りする。
  if (n.$ref === 'last_cost_field_trash_count') {
    return Math.max(0, ctx.ownerState.last_cost_field_trash_count ?? 0);
  }
  if (n.$ref === 'last_processed_level_sum') {
    return (ctx.lastProcessedCards ?? []).reduce((sum, cardNum) => {
      const level = processedLevelOf(cardNum, ctx.ownerState, ctx.otherState, ctx.cardMap);
      return sum + (Number.isFinite(level) ? level : 0);
    }, 0);
  }
  if (n.$ref === 'cards_drawn_this_attack_phase') {
    return Math.max(0, ctx.ownerState.cards_drawn_this_attack_phase ?? 0);
  }
  // 🆕「このターンに**あなたの〈filter〉のシグニが**クラッシュした対戦相手のライフクロス1枚につき」
  //   （2026-08-31 続き748・`WX25-CP1-042-E2`）。実体は `life_crashed_by_signi_this_turn`
  //   （**クラッシュした側＝攻撃側の state** に「どのシグニが何枚」で載る既存フィールド）。
  //   ⚠`filter` 省略時は全シグニぶんの合計＝`life_crashed_this_turn`（被クラッシュ側）とは**別の軸**。
  if (n.$ref === 'life_crashed_by_signi_this_turn') {
    const ledger = ctx.ownerState.life_crashed_by_signi_this_turn ?? {};
    return Object.entries(ledger).reduce((sum, [cardNum, cnt]) =>
      (!n.filter || matchesFilter(cardOf(ctx.cardMap, cardNum), n.filter)) ? sum + (cnt ?? 0) : sum, 0);
  }
  // 🆕「**このシグニの下にあったカード**1枚につき」（2026-08-31 続き748・`WXDi-P11-042-E2`）。
  //   実体は `ctx.leftFieldUnderCards`＝collector が**離場/バニッシュ直前**に撮ったスナップショット
  //   （場を離れたあとの盤面には下カードが残っていないので、これ以外に数える術が無い）。
  if (n.$ref === 'left_field_under_count') {
    const under = ctx.leftFieldUnderCards ?? [];
    return n.filter
      ? under.filter(cardNum => matchesFilter(cardOf(ctx.cardMap, cardNum), n.filter)).length
      : under.length;
  }
  if (n.$ref === 'last_processed_level') return maxCardLevel(ctx.lastProcessedCards, ctx);
  if (n.$ref === 'stored_target_level') return maxCardLevel(ctx.storedTargetCards, ctx);
  if (n.$ref === 'center_lrig_level') {
    const center = ctx.ownerState.field.lrig.at(-1);
    return center ? (Number.parseInt(cardOf(ctx.cardMap, center)?.Level ?? '0', 10) || 0) : 0;
  }
  // 🆕`source_effective_power`＝**効果元シグニの実効パワー**（§5.3 `O-212`・2026-09-01
  //   `WXEX2-52-E3`「パワーの合計が**このシグニのパワー**以下になるように」）。
  // ⚠効果元が特定できない／盤面に居ない経路は**印刷パワー**へ落ち、それも読めなければ 0（fail-closed
  //   ＝1体も選べない）。旧 live は制約ごと落ちていた（どの2体でも蘇生できた）ので退化はしない。
  if (n.$ref === 'source_effective_power') {
    const src = ctx.sourceCardNum;
    if (!src) return 0;
    const effective = ctx.effectivePowers?.get(src);
    if (effective !== undefined) return effective;
    return parseInt(cardOf(ctx.cardMap, src)?.Power ?? '', 10) || 0;
  }
  console.warn(`[effectExecutor] unknown numeric ref: ${n.$ref}`);
  return 0;
}

/**
 * `CountFromZone` が指すゾーンのカード（filter 適用前）。
 * 🆕§5.3 `O-214` で `countFromZone` から切り出した＝**複数ゾーンを合流させてから distinct する**
 * `ZONE_SUM_COUNT{distinctAcrossZones}` が同じゾーン定義を再利用するため。
 */
export function zoneCardsOf(
  fromZone: CountFromZone,
  ownerSt: PlayerState,
  otherSt: PlayerState,
  sourceCardNum?: string,
): string[] {
  // `any`＝持ち主を書いていない「【トラップ】の数」等＝両者ぶん（効果元の下・出現条件は持ち主を見ないので1回だけ）。
  if (fromZone.owner === 'any' && fromZone.zone !== 'under' && fromZone.zone !== 'appearance_cost') {
    return (['self', 'opponent'] as const).flatMap(o => zoneCardsOf({ ...fromZone, owner: o }, ownerSt, otherSt, sourceCardNum));
  }
  const state = fromZone.owner === 'self' ? ownerSt : otherSt;
  return fromZone.zone === 'under'
    ? underCardsOfSource(ownerSt, sourceCardNum)
    // 🆕`appearance_cost`＝直近のレゾナ出現条件で支払ったカード（§5.3 `O-60` 第38バッチ）。
    //   ⚠`owner` は見ない（出現条件を払うのは常にそのレゾナを出した側）。記録が無ければ空＝0 へ fail-closed。
    : fromZone.zone === 'appearance_cost'
    ? (ownerSt.last_appearance_cost_cards ?? [])
    : fromZone.zone === 'field'
    ? [
        ...fieldSigniStacks(state).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []),
        ...(state.field.lrig.at(-1) ? [state.field.lrig.at(-1)!] : []),
      ]
    // `lrig_field`＝センター＋左右アシストの現在の最上面。`field` は歴史的に
    // センターだけを含むため、意味を変えず別の CountFromZone として扱う。
    : fromZone.zone === 'lrig_field'
    ? lrigZoneTops(state.field).filter((n): n is string => !!n)
    // 🆕`signi_zone_all`＝シグニゾーンの**スタック全カード**（下段も含む・ルリグは含まない）。
    //   §5.3 `O-60` 第50バッチ＝原文「あなたのシグニゾーンにあるカード１枚につき」。
    //   ⚠`field` と取り違えない（あちらは最上面＋センタールリグ）。
    : fromZone.zone === 'signi_zone_all'
    ? signiZoneCards(state.field)
    : fromZone.zone === 'hand' ? state.hand
    : fromZone.zone === 'energy' ? state.energy
    : fromZone.zone === 'trash' ? state.trash
    : fromZone.zone === 'lrig_trash' ? state.lrig_trash ?? []
    : fromZone.zone === 'deck' ? state.deck
    : fromZone.zone === 'acce' ? (state.field.signi_acce ?? []).flatMap(slot => slot ?? [])
    : fromZone.zone === 'charm' ? charmsOnField(state)
    : fromZone.zone === 'check' ? checkZoneCards(state)
    : (state.field.signi_traps ?? []).filter((n): n is string => !!n);
}

/**
 * 🆕**シグニゾーン1つの中身のうち「シグニではないカード」**（2026-09-12・§5.3 `O-313`）。
 *
 * 🔴**この軸は既存の受け皿に無かった**＝engine は**種類ごとの専用アクション**
 *   （`REMOVE_CHARM` / `TAKE_FROM_UNDER_SIGNI` / `OPEN_MAGIC_BOX`）に割れており、原文
 *   「対戦相手のシグニゾーン１つにある、**シグニではないすべてのカード**をトラッシュに置く
 *   （裏向きのカードとシグニに付いているカードと下にあるカードをトラッシュに置く）」（`WXK07-003-E1`）を
 *   1つの処理として書けなかった。
 *
 * 拾うのは原文の括弧書きどおりの3系統＝
 *   **裏向き**（`facedown_signi` / `signi_traps` / `signi_magic_boxes` / `signi_seeds` / `signi_facedown_attached`）／
 *   **付いている**（`signi_charms` / `signi_acce` / `signi_facedown_attached`）／
 *   **下にある**（`field.signi[zone]` の最上面より下）。
 * ⚠**`signi_soul` は含めない**＝【ソウル】はルリグ札で行き先が**ルリグトラッシュ**（トラッシュではない）＝
 *   同じ処理に混ぜると行き先を間違える。
 */
export function signiZoneNonSigniCards(state: PlayerState, zoneIdx: number): string[] {
  const f = state.field;
  const stack = f.signi[zoneIdx] ?? [];
  const under = stack.length > 1 ? stack.slice(0, -1) : [];
  const slot = (arr: (string | null)[] | undefined): string[] => {
    const v = arr?.[zoneIdx];
    return v ? [v] : [];
  };
  const slots = (arr: (string[] | null)[] | undefined): string[] => [...(arr?.[zoneIdx] ?? [])];
  return [
    ...slot(f.facedown_signi), ...slot(f.signi_traps), ...slot(f.signi_magic_boxes), ...slot(f.signi_seeds),
    ...slot(f.signi_charms), ...slots(f.signi_acce), ...slots(f.signi_facedown_attached), ...slots(f.facedown_under),
    ...((f.signi_traps?.[zoneIdx] && f.trap_under?.[f.signi_traps[zoneIdx]!]) || []),
    ...under,
  ];
}

/**
 * `signiZoneNonSigniCards` で拾ったカードを**そのゾーンから抜いた** `PlayerState` を返す
 * （行き先は呼び出し側が決める＝`WXK07-003-E1` はトラッシュ）。
 * ⚠`field.signi[zone]` は**最上面だけを残す**（下敷きを抜く）＝スタックが空になることはない。
 */
export function stripSigniZoneNonSigniCards(state: PlayerState, zoneIdx: number): { state: PlayerState; removed: string[] } {
  const removed = signiZoneNonSigniCards(state, zoneIdx);
  if (removed.length === 0) return { state, removed };
  const f = state.field;
  const clearSlot = <T>(arr: T[] | undefined, empty: T): T[] | undefined => {
    if (!arr) return arr;
    const next = [...arr];
    next[zoneIdx] = empty;
    return next;
  };
  const stack = f.signi[zoneIdx] ?? [];
  const { [f.signi_traps?.[zoneIdx] ?? '']: _trapUnder, ...restTrapUnder } = f.trap_under ?? {};
  const nextSigni = [...f.signi];
  if (stack.length > 1) nextSigni[zoneIdx] = [stack[stack.length - 1]];
  return {
    state: {
      ...state,
      field: {
        ...f,
        signi: nextSigni,
        facedown_signi: clearSlot(f.facedown_signi, null),
        facedown_under: clearSlot(f.facedown_under, null),
        signi_traps: clearSlot(f.signi_traps, null),
        ...(_trapUnder ? { trap_under: Object.keys(restTrapUnder).length ? restTrapUnder : undefined } : {}),
        signi_magic_boxes: clearSlot(f.signi_magic_boxes, null),
        signi_seeds: clearSlot(f.signi_seeds, null),
        signi_charms: clearSlot(f.signi_charms, null),
        signi_acce: clearSlot(f.signi_acce, null),
        signi_facedown_attached: clearSlot(f.signi_facedown_attached, null),
      },
    },
    removed,
  };
}

/**
 * 🆕**シグニゾーンの「シグニではないカード」1枚だけを抜く**（2026-09-12・§5.3 `O-313`・`WXK08-024-E2`）。
 * どのスロットに居るかを自分で探す（呼び出し側はカード instanceId だけを持てばよい）。
 * ⚠見つからなければ `ok:false` で state を変えない（fail-closed）。
 */
/** 選択肢に出すシグニゾーンの「シグニではないカード」の名前＝相手の裏向きのカードは中身を見せない（【チャーム】は誰でも見てよい＝公式FAQ `WXDi-P11-009`）。 */
export function signiZoneCardLabel(cardNum: string, state: PlayerState, owner: Owner, ctx: ExecCtx): string {
  const f = state.field;
  const facedown = [f.facedown_signi, f.signi_traps, f.signi_magic_boxes, f.signi_seeds].map(a => a?.indexOf(cardNum) ?? -1).find(i => i >= 0)
    ?? f.signi_facedown_attached?.findIndex(s => s?.includes(cardNum)) ?? -1;
  if (facedown >= 0 && owner === 'opponent') return `裏向きのカード（${['左', '中央', '右'][facedown]}のシグニゾーン）`;
  return `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}（付いているカード・下にあるカード等）`;
}
export function pluckSigniZoneNonSigniCard(state: PlayerState, cardNum: string): { state: PlayerState; ok: boolean } {
  const f = state.field;
  const single = (['facedown_signi', 'signi_traps', 'signi_magic_boxes', 'signi_seeds', 'signi_charms'] as const);
  for (const key of single) {
    const arr = f[key];
    const idx = arr?.findIndex(v => v === cardNum) ?? -1;
    if (arr && idx >= 0) {
      const next = [...arr]; next[idx] = null;
      // 裏向きのカードが離れたら、その下のカードはルール処理でトラッシュへ。
      const left = key === 'facedown_signi' ? f.facedown_under?.[idx] : undefined;
      if (left?.length) return { ok: true, state: { ...state, trash: [...state.trash, ...left],
        field: { ...f, [key]: next, facedown_under: f.facedown_under!.map((u, i) => (i === idx ? null : u)) } } };
      return { state: { ...state, field: { ...f, [key]: next } }, ok: true };
    }
  }
  const multi = (['signi_acce', 'signi_facedown_attached', 'facedown_under'] as const);
  for (const key of multi) {
    const arr = f[key];
    const idx = arr?.findIndex(slot => (slot ?? []).includes(cardNum)) ?? -1;
    if (arr && idx >= 0) {
      const next = [...arr];
      const rest = (next[idx] ?? []).filter(v => v !== cardNum);
      next[idx] = rest.length > 0 ? rest : null;
      return { state: { ...state, field: { ...f, [key]: next } }, ok: true };
    }
  }
  const trapKey = Object.keys(f.trap_under ?? {}).find(k => f.trap_under![k].includes(cardNum));
  if (trapKey) return { state: { ...state, field: { ...f, trap_under: { ...f.trap_under, [trapKey]: f.trap_under![trapKey].filter(n => n !== cardNum) } } }, ok: true };
  // 下敷き（最上面より下）。最上面は「シグニ」なので対象外＝BOUNCE へ委譲する側が扱う。
  const zIdx = f.signi.findIndex(stack => (stack ?? []).slice(0, -1).includes(cardNum));
  if (zIdx >= 0) {
    const nextSigni = [...f.signi];
    nextSigni[zIdx] = (f.signi[zIdx] ?? []).filter((v, i, a) => !(v === cardNum && i < a.length - 1));
    return { state: { ...state, field: { ...f, signi: nextSigni } }, ok: true };
  }
  return { state, ok: false };
}

/** CountFromZone の唯一の解決器。動的対象上限と動的 action 枚数の双方が同じ盤面定義を使う。 */
/**
 * 🆕**「そのゾーンの状態」を指す `TargetFilter` の語彙**（§5.3 `O-280`・2026-09-08）。
 * 🔴これらは `matchesFilter`（CardData 単体）では判定できず、**ゾーン添字を知っている
 *   `fieldCandidates` の中でしか評価されない**。`countFromZone` のように `matchesFilter` だけで
 *   絞る経路に紛れ込むと**黙って素通りして数え過ぎる**。
 * ⚠**新しい盤面状態フィルタを `fieldCandidates` に足したら、ここにも足す**（片方だけだと同じ穴が再発する）。
 */
const ZONE_STATE_FILTER_KEYS = [
  'isFrozen', 'isDown', 'isUp', 'crossState', 'isArmored', 'isAttacking', 'attackedThisTurn',
  'hasCharm', 'hasAcce', 'hasSoul', 'hasUnderCards', 'hasAttachedOrUnder',
  'isPuppet', 'isDrive', 'inGateZone', 'inPlacedGateZone', 'centerZoneOnly', 'zoneSide', 'noAbilities',
] as const satisfies readonly (keyof TargetFilter)[];

export function countFromZone(
  fromZone: CountFromZone,
  ownerSt: PlayerState,
  otherSt: PlayerState,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
): number {
  const state = fromZone.owner === 'self' ? ownerSt : otherSt;
  void state;
  // 🆕`under`＝効果元シグニのスタックのうち**その位置より下**（§5.3 `O-141`）。
  // ⚠`owner` は見ない（効果元は常にその効果を出したプレイヤーの場にいる）＝`ownerSt` を使う。
  // ⚠効果元が特定できない／場にいない経路は **0**（fail-closed）。旧 `STUB{POWER_MOD_PER_COUNT}` も
  //   `ctx.sourceCardNum` が無ければ何もしなかったので退化しない。
  // 🆕`center_lrig_types`＝**カードを数えるゾーンではない**（センタールリグのルリグタイプ数）。
  //   §5.3 `O-60` 第50バッチ。`$ref:'self_center_lrig_type_count'` と同じ数え方（`CardClass` の `/` 区切り）。
  //   ⚠`filter` / `sumBy` / `distinctBy` は意味を持たないので通さない。`unitSize` / `maxCount` / `per` は下で効く。
  if (fromZone.zone === 'center_lrig_types') {
    const centerCLT = (fromZone.owner === 'opponent' ? otherSt : ownerSt).field.lrig.at(-1);
    const typesCLT = centerCLT
      ? (cardOf(cardMap, centerCLT)?.CardClass ?? '').split(/[/／]/).map(x => x.trim()).filter(Boolean).length
      : 0;
    const cappedCLT = fromZone.maxCount === undefined ? typesCLT : Math.min(typesCLT, Math.max(0, fromZone.maxCount));
    if (fromZone.unitSize !== undefined && (!Number.isFinite(fromZone.unitSize) || fromZone.unitSize <= 0)) return 0;
    const unitsCLT = fromZone.unitSize === undefined ? cappedCLT : Math.floor(cappedCLT / fromZone.unitSize);
    return unitsCLT * (fromZone.per ?? 1);
  }
  const cards = zoneCardsOf(fromZone, ownerSt, otherSt, sourceCardNum);
  // 🔴**§5.3 `O-280`（2026-09-08）＝盤面状態のフィルタは `matchesFilter` では判定できない。**
  //   `matchesFilter` は **CardData 単体**しか見ないので、`isFrozen` / `isDown` / `crossState` のような
  //   「**そのゾーンの状態**」を指す語彙は**黙って素通りする**（未知キーは true 扱い）＝
  //   `PR-195-E3`「対戦相手の**凍結状態の**シグニ１体につき」が**相手シグニの総数**を返していた。
  //   ⇒ 場のゾーン状態を見る語彙が1つでも入っていたら、判定を持っている `fieldCandidates` に任せる。
  // ⚠**入っていないときは1バイトも経路を変えない**（既存の `countFromZone` 利用箇所は全部そちら）＝
  //   `fieldCandidates` は中央ルリグを含まない等の差があるので、無条件の切り替えは退化になる。
  const zoneStateCards = ZONE_STATE_FILTER_KEYS.some(k => fromZone.filter?.[k] !== undefined)
      && (fromZone.zone === 'field' || fromZone.zone === 'signi_zone_all')
    ? fieldCandidates(fromZone.owner === 'self' ? ownerSt : otherSt, fromZone.filter, cardMap)
    : null;
  // 🆕2026-12-26＝「**他の**〜１体につき」（`excludeSelf`）も `matchesFilter` では見えない＝ここで効果元を外す
  //   （旧＝自分自身まで数えて1多かった＝`WXEX2-34-E1`・`WXDi-CP01-048-E2`）。
  const matchedCards = (zoneStateCards
    ?? cards.filter(cardNum => !fromZone.filter || matchesFilter(cardOf(cardMap, cardNum), fromZone.filter)))
    .filter(cardNum => !(fromZone.filter?.excludeSelf && sourceCardNum && cardNum === sourceCardNum));
  const rawMatched = fromZone.sumBy === 'power'
    // 「パワーの合計と同じだけ」＝枚数ではなく Power の総和を単位量にする（§5.3 `O-141`）。
    // スタック下段のカードは場に出ていない＝実効パワー（`effectivePowers`）を持たないので印刷値で数える。
    ? matchedCards.reduce((sum, cardNum) =>
        sum + (Number.parseInt(cardOf(cardMap, cardNum)?.Power ?? '', 10) || 0), 0)
    // 🆕`sumBy:'level'`＝「レベルを合計した数だけ」（§5.3 `O-60` 第38バッチ）。
    //   ⚠`distinctBy:'level'`（レベルの種類数）と取り違えない。Level が数値でないカードは 0 として足す。
    : fromZone.sumBy === 'level'
    ? matchedCards.reduce((sum, cardNum) =>
        sum + (Number.parseInt(cardOf(cardMap, cardNum)?.Level ?? '', 10) || 0), 0)
    // 🆕`sumBy:'layerIcons'`＝§5.3 `O-404`（2026-09-16 **ユーザー判断＝読みB**）＝「シグニが持つ《レイヤーアイコン》１つにつき」は
    //   **印刷された**アイコンの個数を足す（【レイヤー】で**得た**能力のアイコンは数えない）。1枚に2〜3個あるシグニが19枚。
    //   ⚠【レイヤー】の付与文「《レイヤーアイコン》**の能力を得る**」は数えない＝能力の見出し（`《レイヤーアイコン》【`）だけを数える。
    : fromZone.sumBy === 'layerIcons'
    ? matchedCards.reduce((sum, cardNum) =>
        sum + ((cardOf(cardMap, cardNum)?.EffectText ?? '').match(/《レイヤーアイコン》\s*【/g) ?? []).length, 0)
    : fromZone.distinctBy === 'level'
    ? maxDistinctLevels(matchedCards.map(cardNum => cardOf(cardMap, cardNum)))
    // 🆕`'name'`＝**カード名の種類数**（「＜X＞のシグニが合計N種類ある場合」`WXDi-CP01-031-E1`）。
    : fromZone.distinctBy === 'name'
    ? new Set(matchedCards.map(cardNum => cardOf(cardMap, cardNum)?.CardName ?? '')
      .filter(name => name !== '')).size
    // 🆕`'color'`＝**持つ色の種類数**（§5.3 `O-312`・`WXEX2-81-E2`「＜天使＞のシグニが持つ色の種類」）。
    //   多色カードは全色を数える（`splitColors`）＝`無`（無色）は色として数えない。
    : fromZone.distinctBy === 'color'
    ? new Set(matchedCards.flatMap(cardNum => splitColors(cardOf(cardMap, cardNum)?.Color ?? ''))
      .filter(color => color !== '' && color !== '無')).size
    : matchedCards.length;
  const matched = fromZone.maxCount === undefined ? rawMatched : Math.min(rawMatched, Math.max(0, fromZone.maxCount));
  // unitSize<=0 は無制限・既定1へ倒さず fail-closed。既存 per は乗数のまま維持する。
  if (fromZone.unitSize !== undefined && (!Number.isFinite(fromZone.unitSize) || fromZone.unitSize <= 0)) return 0;
  const units = fromZone.unitSize === undefined ? matched : Math.floor(matched / fromZone.unitSize);
  // units（枚数）は常に非負。per は POWER_MODIFY.deltaFromZone の単価にも使うため負符号を潰さない。
  return units * (fromZone.per ?? 1);
}

/**
 * 🆕**チェックゾーンにあるカード**（§5.3 `O-143`・2026-08-29）＝`field.check`（ライフバースト確認中の1枚）と
 * `field.check_rest`（効果で置かれてターン終了まで留まる分）の**合計**。
 * 🔴**片方だけを見ない**＝原文「チェックゾーンにあるカード１枚につき」「４枚以下の場合」はゾーン全体を数える。
 */
export function checkZoneCards(state: PlayerState): string[] {
  // 🆕§5.3 `O-138`（2026-09-02）＝**解決待ちのスペル**もチェックゾーンに居る（`spell_in_check_zone`）。
  //   解決待ちのスペルは `pending_spell` が保持していて `field` のどこにも属さない実装なので、
  //   ここで足さないと「対戦相手のチェックゾーンにスペルがある場合」が永久に偽になる。
  return [
    ...(state.field.check ? [state.field.check] : []),
    ...(state.field.check_rest ?? []),
    ...(state.spell_in_check_zone ? [state.spell_in_check_zone] : []),
  ];
}

/**
 * 効果元シグニの**下にあるカード**（`CountFromZone.zone:'under'`・§5.3 `O-141`）。
 * ⚠**「最上面を除く」ではなく「効果元の位置より下」**＝効果元がライズの下段に潜っている盤面でも
 *   原文（「このシグニの下にあるカード」）どおりに数える。
 * ⚠instanceId（`CardNum#N`）で持つ経路があるので、完全一致→素の番号一致の順で探す。
 */
function underCardsOfSource(ownerSt: PlayerState, sourceCardNum?: string): string[] {
  if (!sourceCardNum) return [];
  const bare = getCardNum(sourceCardNum);
  const stacks = fieldSigniStacks(ownerSt).filter((s): s is string[] => !!s?.length);
  // 🔴2026-12-27＝**完全一致を全ゾーンで先に探す**（旧＝ゾーンごとに番号一致へ落ちて、左にいる同名の別の1体の下を数えた）。
  const exact = stacks.find(s => s.includes(sourceCardNum));
  if (exact) return exact.slice(0, exact.indexOf(sourceCardNum));
  for (const stack of stacks) {
    const idx = stack.findIndex(cardNum => getCardNum(cardNum) === bare);
    if (idx >= 0) return stack.slice(0, idx);
  }
  return [];
}

// 「それのレベル１につき」族（タスク12(liii)）の倍率。対象は常に単数なので最大値＝そのカードのレベル。
// instanceId（`CardNum#N`）で来ることがあるため getCardNum で素の番号に戻してから引く。
export function maxCardLevel(cardNums: string[] | undefined, ctx: ExecCtx): number {
  if (!cardNums || cardNums.length === 0) return 0;
  return Math.max(0, ...cardNums.map(n =>
    processedLevelOf(n, ctx.ownerState, ctx.otherState, ctx.cardMap) || 0));
}

/** 🆕2026-12-22＝CHOOSE の選択肢に「どちらの場の何番目のゾーンか」を付ける（画面が盤面と同じ並びで出すため）。 */
export function zoneAt(side: 'self' | 'opponent', index: number): { zone?: { side: 'self' | 'opponent'; index: number } } {
  return { zone: { side, index } };
}

/** 「それらのレベルの合計」族。0／欠損レベルは呼び出し側の levelUnavailable で fail-closed にする。 */
export function sumCardLevels(cardNums: string[] | undefined, ctx: ExecCtx): { sum: number; unavailable: boolean } {
  if (!cardNums || cardNums.length === 0) return { sum: 0, unavailable: true };
  const levels = cardNums.map(n => processedLevelOf(n, ctx.ownerState, ctx.otherState, ctx.cardMap) || 0);
  return { sum: levels.reduce((total, level) => total + level, 0), unavailable: levels.some(level => level <= 0) };
}

// ===== OPTIONAL_COST の支払い仕様 =====

// OPTIONAL_COST の「何をいくつ払うか」を1本にまとめて解決する。Pattern ③/④/⑤ の3サイトで
// 同じ算出が写経されていたため（handDiscardCountFromTargetLevel だけで既に3重）ここへ集約した。
//
// タスク12(liii)「それのレベル１につき〈コスト単位〉を支払ってもよい」族＝支払い量が
// **対象シグニのレベル** で決まる。対象は SELECT_TARGET_ONLY→STORE_LAST_PROCESSED_TARGETS で
// storedTargetCards に固定済みなので、そのレベルを単位コストに掛ける。
// 対象が取れなかった（level=0）ときは「0個払って発動」ではなく **支払い不可** に倒す。
export interface OptionalCostSpec {
  costColors: string[];
  handDiscard?: { count: number | 'ALL'; upToCount?: boolean; filter?: TargetFilter; selectionConstraint?: SelectionConstraint };
  handReveal?: { count: number | 'ALL'; upToCount?: boolean; filter?: TargetFilter; selectionConstraint?: SelectionConstraint };
  handToEnergy?: { count: number; filter?: TargetFilter };
  handToUnderSelf?: { count: number; filter?: TargetFilter; selectionConstraint?: SelectionConstraint };
  // ⚠これは**解決後**の runtime 型＝`src/types/effects.ts` の JSON payload 型とは**別物**。
  //   片方にキーを足しただけでは `resolveOptionalCostSpec` が落として黙って無視される（続き422 で実際に踏んだ）。
  underAnySigniTrash?: { count: number; upTo?: boolean; fromThis?: boolean; filter?: TargetFilter; selectionConstraint?: SelectionConstraint };
  /** トラッシュから条件一致カードを除外する。owner:'any' は両プレイヤーを単一候補プールにする。 */
  trashExile?: { count: number; owner: Owner; filter?: TargetFilter };
  /**
   * 🆕トラッシュから条件一致カードN枚を**デッキの一番下**へ置く（§5.3 `O-201`・`WXDi-CP02-100-E1`）。
   * ⚠`trashExile`（ゲームから除外）とは**行き先が違う**＝デッキへ戻るので後で引ける。流用禁止。
   */
  trashToDeckBottom?: { count: number; filter?: TargetFilter };
  // 🆕`atLeast`（「N枚**以上**」・§5.3 `O-286`）は宣言側（`StubAction.energyTrash`）から素通しする。
  energyTrash?: { count: number | 'ALL'; atLeast?: boolean; upToCount?: boolean; filter?: TargetFilter; selectionConstraint?: SelectionConstraint };
  /** 異なるフィルタの組でエナから置く（「《A》1枚と《B》1枚と…」）。支払いはグループごとに1ステップへ分解する。 */
  energyTrashGroups?: { count: number; filter?: TargetFilter }[];
  /** `count:'ALL'`＝「すべてのシグニを場からトラッシュに置く」（§5.3 `O-68`①・`EffectCost.fieldTrashAll`）。 */
  /** `bySelf`＝「：」の左の使用コスト（自分で場からトラッシュに置けないシグニでは払えない）。 */
  fieldTrash?: { count: number | 'ALL'; filter?: TargetFilter; excludeSelf?: boolean; bySelf?: true };
  /** field.signi_traps はシグニゾーンと別領域なので fieldTrash と分ける。 */
  fieldTrapTrash?: { count: number; excludeSource?: boolean };
  fieldToDeckBottom?: { count: number; filter?: TargetFilter; excludeSelf?: boolean };
  /** 🆕場のシグニをデッキの**一番上**へ（§5.3 `O-256`）。`fieldToDeckBottom` と行き先が違う。 */
  fieldToDeckTop?: { count: number; filter?: TargetFilter; excludeSelf?: boolean };
  fieldTrashGroups?: { count: number; filter?: TargetFilter }[];
  fieldToLrigTrash?: { count: number; filter?: TargetFilter };
  /**
   * 「このキーを場からルリグトラッシュに置く」（§6.4 O-3・`WDK06-R09-E1`）。
   * ⚠**キーゾーンはシグニゾーンと別**なので `fieldToLrigTrash`（シグニ／レゾナ用）では払えない。
   */
  trashOwnKey?: boolean;
  fieldDown?: { count: number; filter?: TargetFilter; excludeSelf?: boolean };
  triggeringSigniTrash?: boolean;
  lrigDown?: { count: number; centerOnly?: boolean; level?: number; color?: string };
  down_self?: boolean;
  /** 効果元シグニ自身を場からエナゾーンへ置く任意コスト（§6.4 O-7）。 */
  selfToEnergy?: boolean;
  /** 効果元シグニ自身を場からトラッシュへ置く任意コスト（§6.4 O-11）。`selfToEnergy` の行き先違い。 */
  selfTrash?: boolean;
  /**
   * 効果元カード自身を**エナゾーンから**デッキの一番下へ置く任意コスト（§5.3 `O-55`）。
   * ⚠払う場所が**場ではなくエナゾーン**＝`selfToEnergy`／`selfTrash` と成立条件が違う
   *   （バニッシュで既にエナへ行った自分自身が対価なので、場に居たら**払えない**）。
   */
  selfEnergyToDeckBottom?: boolean;
  /** 🆕2026-12-14（PLAN §5.3 `O-589`・`WX13-040-E1`）＝**トラッシュにある**効果元カード自身をゲームから除外する任意コスト（「《白》を支払い、トラッシュにあるこのカードをゲームから除外してもよい」）。⚠払う場所はトラッシュ（場ではない）。 */
  selfExileFromTrash?: boolean;
  beat_signi?: BeatSigniCost;
  beat_signi_from_trash?: { count: number; filter?: TargetFilter };
  life_crash?: number;
  lifeTrash?: number;
  lifeToHand?: number;
  deckTrash?: number;
  charmTrash?: number;
  trashArtsFromLrigDeck?: { color?: string; count: number; excludeCraft?: boolean };
  removeOppVirus?: number;
  /**
   * 🔴「（使用コストとして）追加でエクシードNを支払ってもよい」（§6.4 O-11・2026-08-16）。
   * ⚠**`StubAction.exceed` は前からあり live に9効果いたのに、この runtime spec に無かった**＝
   *   `resolveOptionalCostSpec` が黙って落とし、pay を選んでも**エクシードがタダ**になっていた
   *   （上の「片方にキーを足しただけでは無視される」注記＝続き422 の罠を実際にもう一度踏んでいた）。
   */
  exceed?: number;
  /** レベル倍率が要るのに対象レベルが 0＝支払い自体が成立しない */
  levelUnavailable: boolean;
}

export function resolveOptionalCostSpec(a: StubAction, ctx: ExecCtx): OptionalCostSpec {
  // 🆕**§5.3 `O-463`（2026-09-16）＝倍率の元は「焼き込み済みの対象」も見る。**
  //   🔴`storedTargetCards` は対話の resume を跨いで生存しない＝「〈対象を宣言〉→ **二択** →
  //     それのレベル１につき〈コスト〉」の形（`WX24-P2-058-E1`）は、枝を選んだ時点で倍率が 0 になり
  //     `levelUnavailable` で**支払いを一生提示できない**（無言の過少実行）。
  //   🔑`freezeStoredTargets` が枝へ降りるときに同じ集合を `fixedCardNums` へ焼き込むので、そちらを優先する。
  const levelTargets = a.fixedCardNums?.length ? a.fixedCardNums : ctx.storedTargetCards;
  const level = maxCardLevel(levelTargets, ctx);
  const levelSum = sumCardLevels(levelTargets, ctx);
  const perLevel = !!(a.costColorsPerTargetLevel || a.costColorsPerTargetLevelSum
    || a.handDiscardCountFromTargetLevel || a.energyTrashCountFromTargetLevel);
  const baseCostColors = a.costColorsPerTargetLevelSum
    ? Array.from({ length: levelSum.sum }, () => a.costColorsPerTargetLevelSum!).flat()
    : a.costColorsPerTargetLevel
      ? Array.from({ length: level }, () => a.costColorsPerTargetLevel!).flat()
    : (a.costColors ?? []);
  const revealedLevel1Count = a.costColorsMinusRevealedLevel1
    ? (ctx.lastProcessedCards ?? []).filter(cardNum => {
        const card = cardOf(ctx.cardMap, cardNum);
        return matchesFilter(card, { cardType: 'シグニ', level: 1 });
      }).length
    : 0;
  const costColors = a.costColorsMinusRevealedLevel1
    ? baseCostColors.slice(0, Math.max(0, baseCostColors.length - revealedLevel1Count))
    : baseCostColors;
  const handDiscardRaw = a.handDiscardCountFromTargetLevel
    ? { count: level, filter: a.handDiscardFilter }
    : a.handDiscard;
  // 第245バッチ：任意コストの手札候補にも、トリガー元基準の既存フィルタを具体値へ解決する。
  // `matchesFilter` は `levelEqTrigger` を解釈しないため、この枝が無いと同レベル限定が無条件になる。
  const handDiscard = handDiscardRaw?.filter?.levelEqTrigger
    ? (() => {
        const { levelEqTrigger: _levelEqTrigger, ...rest } = handDiscardRaw.filter!;
        const triggerLevel = Number.parseInt(
          cardOf(ctx.cardMap, ctx.triggeringCardNum ?? '')?.Level ?? '', 10);
        return {
          ...handDiscardRaw,
          filter: { ...rest, level: Number.isFinite(triggerLevel) ? triggerLevel : -1 },
        };
      })()
    : handDiscardRaw;
  // 🔴2026-12-24（§5.8）＝札同士の関係で決まる限定も、支払えるかを見る前に具体値へ直す（`matchesFilter` は知らないキーを素通しする＝
  //   旧＝条件に合う札が1枚も無くても「払う」を選べて、何も起きなかった）。参照先が無ければ候補0。
  //   「それと共通するクラスを持つ」（対象＝`WX25-P1-093-E1`）／「そのシグニと共通する色を持つ」（誘発元＝`WX14-003-E3`）。
  const NO_REF = '__cost_reference_unavailable__';
  const bakeRef = (f: TargetFilter | undefined): TargetFilter | undefined => {
    if (!f?.classMatchesLastProcessed && !f?.colorMatchesTriggerSource) return f;
    const { classMatchesLastProcessed, colorMatchesTriggerSource, ...rest } = f;
    const out: TargetFilter = { ...rest };
    if (classMatchesLastProcessed) {
      const classes = [...new Set((levelTargets?.length ? levelTargets : ctx.lastProcessedCards ?? []).flatMap(n => signiClassesOf(cardOf(ctx.cardMap, n)?.CardClass)))];
      if (classes.length > 0) out.story = classes; else out.cardNum = NO_REF;
    }
    if (colorMatchesTriggerSource) {
      const colors = splitCardColors(cardOf(ctx.cardMap, ctx.triggeringCardNum ?? '')?.Color);
      if (colors?.length) out.color = colors; else out.cardNum = NO_REF;
    }
    return out;
  };
  // 🆕§5.3 `O-280`④（2026-09-08）＝「対象**1体につき**1枚」＝宣言済み対象の**体数**で払う。
  //   ⚠レベル軸（`energyTrashCountFromTargetLevel`）と取り違えない。
  const targetCount = (levelTargets ?? []).length;
  const energyTrash = a.energyTrash
    ? {
        count: a.energyTrashCountFromTargetCount ? targetCount
          : a.energyTrashCountFromTargetLevel ? level : a.energyTrash.count,
        // 🆕§5.3 `O-286`＝「N枚以上」（上限なし）。`upToCount`（0〜N）とは向きが逆。
        atLeast: a.energyTrash.atLeast,
        upToCount: a.energyTrash.upToCount,
        // 「それと同じレベルの緑のシグニ」＝候補側にも対象のレベルを課す（翠英　マキトミ）
        filter: a.energyTrashSameLevelAsTarget ? { ...a.energyTrash.filter, level } : bakeRef(a.energyTrash.filter),
        selectionConstraint: a.energyTrash.selectionConstraint,
      }
    : undefined;
  return {
    costColors, handDiscard: handDiscard && { ...handDiscard, filter: bakeRef(handDiscard.filter) }, handReveal: a.handReveal, handToEnergy: a.handToEnergy, handToUnderSelf: a.handToUnderSelf,
    // ⚠JSON payload と runtime spec は別型。spread で `upTo` も明示的に運ぶ。
    underAnySigniTrash: a.underAnySigniTrash ? { ...a.underAnySigniTrash } : undefined,
    trashExile: a.trashExile, trashToDeckBottom: a.trashToDeckBottom,
    energyTrash, energyTrashGroups: a.energyTrashGroups,
    fieldTrash: a.fieldTrash, fieldTrapTrash: a.fieldTrapTrash,
    fieldToDeckBottom: a.fieldToDeckBottom, fieldToDeckTop: a.fieldToDeckTop, fieldTrashGroups: a.fieldTrashGroups,
    fieldToLrigTrash: a.fieldToLrigTrash, trashOwnKey: a.trashOwnKey, fieldDown: a.fieldDown,
    triggeringSigniTrash: a.triggeringSigniTrash,
    lrigDown: a.lrigDown, down_self: a.down_self, selfToEnergy: a.selfToEnergy, selfTrash: a.selfTrash,
    selfEnergyToDeckBottom: a.selfEnergyToDeckBottom, selfExileFromTrash: a.selfExileFromTrash,
    beat_signi: a.beat_signi, beat_signi_from_trash: a.beat_signi_from_trash,
    life_crash: a.life_crash, lifeTrash: a.lifeTrash, lifeToHand: a.lifeToHand,
    deckTrash: a.deckTrash, charmTrash: a.charmTrash, exceed: a.exceed,
    trashArtsFromLrigDeck: a.trashArtsFromLrigDeck, removeOppVirus: a.removeOppVirus,
    levelUnavailable: perLevel && (a.costColorsPerTargetLevelSum ? levelSum.unavailable : level <= 0),
  };
}

function hasValidConstrainedSelection(
  candidates: string[],
  count: number | 'ALL',
  constraint: SelectionConstraint | undefined,
  cardMap: Map<string, CardData>,
): boolean {
  const minCount = count === 'ALL' ? 0 : count;
  const maxCount = count === 'ALL' ? candidates.length : count;
  if (!constraint) return candidates.length >= minCount;
  return findValidConstrainedSelection(candidates, minCount, maxCount, constraint, cardMap) !== null;
}

/** 選択集合制約を満たす組み合わせを探す。候補提示前 fail-closed と CPU 選択で共用する。 */
export function findValidConstrainedSelection(
  candidates: string[],
  minCount: number,
  maxCount: number,
  constraint: SelectionConstraint | undefined,
  cardMap: Map<string, CardData>,
): string[] | null {
  if (!constraint) return candidates.length >= minCount ? candidates.slice(0, Math.min(maxCount, candidates.length)) : null;
  const selected: string[] = [];
  const find = (start: number): boolean => {
    if (selected.length >= minCount && satisfiesSelectionConstraint(selected, constraint, cardMap)) return true;
    if (selected.length >= maxCount) return false;
    for (let i = start; i < candidates.length; i++) {
      if (!canAddToSelection(selected, candidates[i], constraint, cardMap)) continue;
      selected.push(candidates[i]);
      if (find(i + 1)) return true;
      selected.pop();
    }
    return false;
  };
  return find(0) ? [...selected] : null;
}

/**
 * 🆕🔴**§5.3 `O-530`（2026-09-16）＝集合制約のもとで実際に選べる最大枚数**（0〜`maxCount`）。
 *
 * 🔑**なぜ要るか**＝「それぞれレベルの異なるシグニ４枚を〜」で**トラッシュに4種類のレベルが無い**とき、
 *   UI の確定条件は「`count` 枚ちょうど ∧ 制約を満たす」なので**決定ボタンが永久に押せない**（実機は詰み）。
 *   engine 側（`resumeSelectTarget`）は `canAddToSelection` で黙って間引くので**3枚だけ動いて成功扱い**になり、
 *   直後の「そうした場合」が走っていた（`census:traceinv` I3 で観測＝`WX15-Re15-E1` ほか10効果）。
 * ⇒ **「可能な限り実行する」＝ここが返す枚数まで選ばせる**。足りない回は `resumeSelectTarget` が
 *   「そうした場合」を落とす（＝原文どおり部分実行はするが後続は起きない）。
 * ⚠`maxCount` は小さい（実測 3〜4）ので k を降順に総当たりしてよい。
 */
export function maxConstrainedSelectionSize(
  candidates: string[],
  maxCount: number,
  constraint: SelectionConstraint | undefined,
  cardMap: Map<string, CardData>,
): number {
  const cap = Math.min(maxCount, candidates.length);
  if (!constraint) return Math.max(0, cap);
  for (let k = cap; k > 0; k--) {
    if (findValidConstrainedSelection(candidates, k, k, constraint, cardMap) !== null) return k;
  }
  return 0;
}

// 支払い可能か（エナ色・手札・エナゾーンの在庫）。handDiscardGroups は呼び出し側の既存判定に残す。
export function canAffordOptionalCostSpec(spec: OptionalCostSpec, ctx: ExecCtx): boolean {
  if (spec.levelUnavailable) return false;
  if (spec.costColors.length > 0 && !canPayOptionalCost(spec.costColors, ctx.ownerState, ctx.cardMap, ctx.currentPhase)) return false;
  if (spec.exceed !== undefined) {
    // エクシード＝**ルリグの下**のカード（センター＋アシスト左右。各ゾーンの最上段＝ルリグ本体は除く）。
    const underCount = [ctx.ownerState.field.lrig, ctx.ownerState.field.assist_lrig_l, ctx.ownerState.field.assist_lrig_r]
      .reduce((n, zone) => n + Math.max(0, (zone?.length ?? 0) - 1), 0);
    if (underCount < spec.exceed) return false;
  }
  if (spec.handDiscard) {
    const matching = ctx.ownerState.hand.filter(n =>
      !spec.handDiscard!.filter || matchesFilter(cardOf(ctx.cardMap, n), spec.handDiscard!.filter));
    if (spec.handDiscard.count !== 'ALL' && matching.length < spec.handDiscard.count) return false;
    if (!hasValidConstrainedSelection(matching, spec.handDiscard.count, spec.handDiscard.selectionConstraint, ctx.cardMap)) return false;
  }
  if (spec.handReveal) {
    const matching = ctx.ownerState.hand.filter(n =>
      !spec.handReveal!.filter || matchesFilter(cardOf(ctx.cardMap, n), spec.handReveal!.filter));
    // 🆕2026-12-04＝「N枚**まで**公開してもよい」（`upToCount`）は1枚あれば払える（`WX25-CP1-061`「＜ブルアカ＞のカードを３枚まで」）。
    //   旧＝N枚そろわないと「支払う」を選べなかった。
    if (spec.handReveal.upToCount ? matching.length === 0
      : spec.handReveal.count !== 'ALL' && matching.length < spec.handReveal.count) return false;
    if (!spec.handReveal.upToCount && !hasValidConstrainedSelection(matching, spec.handReveal.count, spec.handReveal.selectionConstraint, ctx.cardMap)) return false;
  }
  if (spec.energyTrash) {
    const matching = ctx.ownerState.energy.filter(n =>
      !spec.energyTrash!.filter || matchesFilter(cardOf(ctx.cardMap, n), spec.energyTrash!.filter));
    if (spec.energyTrash.count !== 'ALL' && matching.length < spec.energyTrash.count) return false;
    if (!hasValidConstrainedSelection(matching, spec.energyTrash.count, spec.energyTrash.selectionConstraint, ctx.cardMap)) return false;
  }
  if (spec.energyTrashGroups?.length) {
    // 🔴**グループごとに別カードが要る**＝合計枚数だけを見ると同名3枚でも払えてしまう（割り当ては `matchSelectionGroups`）。
    const groupsETG = spec.energyTrashGroups;
    const energyETG = ctx.ownerState.energy;
    if (!matchSelectionGroups(energyETG.length, groupsETG,
      (i, gi) => !groupsETG[gi].filter || matchesFilter(cardOf(ctx.cardMap, energyETG[i]), groupsETG[gi].filter))) return false;
  }
  if (spec.handToEnergy) {
    const matching = ctx.ownerState.hand.filter(n =>
      !spec.handToEnergy!.filter || matchesFilter(cardOf(ctx.cardMap, n), spec.handToEnergy!.filter));
    if (matching.length < spec.handToEnergy.count) return false;
  }
  if (spec.handToUnderSelf) {
    const matching = ctx.ownerState.hand.filter(n =>
      !spec.handToUnderSelf!.filter || matchesFilter(cardOf(ctx.cardMap, n), spec.handToUnderSelf!.filter));
    if (matching.length < spec.handToUnderSelf.count) return false;
    if (!hasValidConstrainedSelection(matching, spec.handToUnderSelf.count, spec.handToUnderSelf.selectionConstraint, ctx.cardMap)) return false;
    if (!ctx.sourceCardNum || !fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(ctx.sourceCardNum!))) return false;
  }
  if (spec.underAnySigniTrash) {
    // fromThis＝「このシグニの下から」＝効果元スタックの下だけを数える（全シグニで数えると
    // **他のシグニの下のカードで払えてしまう**＝原文より緩い）。
    // ⚠filter 指定時は**一致する下カードだけ**を数える（数えないと払えない盤面で「支払う」が出る）
    const uFil = spec.underAnySigniTrash.filter;
    const uMatch = (cn: string) => !uFil || matchesFilter(cardOf(ctx.cardMap, cn), uFil);
    const underCount = spec.underAnySigniTrash.fromThis
      ? ((fieldSigniStacks(ctx.ownerState).find(st => st?.includes(ctx.sourceCardNum ?? '')) ?? []).slice(0, -1).filter(uMatch).length)
      : underAnySigniCostCandidates(ctx.ownerState).filter(c => uMatch(c.cardNum)).length;
    // 「N枚まで」は0枚も合法＝在庫不足で pay 選択肢を閉じない。固定N枚だけ従来の不足判定を保つ。
    if (!spec.underAnySigniTrash.upTo && underCount < spec.underAnySigniTrash.count) return false;
    // 🆕`selectionConstraint.distinct`（2026-09-14・§5.3 `O-372` 第4バッチ）＝
    //   「それぞれレベルの異なる」は**枚数が足りていても払えないことがある**（同レベルばかりのとき）。
    //   ⚠数えないと「支払う」が押せるのに選び切れないソフトロックになる。
    const uConst = spec.underAnySigniTrash.selectionConstraint;
    if (uConst?.distinct && !spec.underAnySigniTrash.upTo) {
      const pool = spec.underAnySigniTrash.fromThis
        ? ((fieldSigniStacks(ctx.ownerState).find(st => st?.includes(ctx.sourceCardNum ?? '')) ?? []).slice(0, -1).filter(uMatch))
        : underAnySigniCostCandidates(ctx.ownerState).filter(c => uMatch(c.cardNum)).map(c => c.cardNum);
      const keyOf = (cn: string): string => {
        const card = cardOf(ctx.cardMap, cn);
        return uConst.distinct === 'level' ? (card?.Level ?? '') : (card?.CardName ?? '');
      };
      if (new Set(pool.map(keyOf)).size < spec.underAnySigniTrash.count) return false;
    }
  }
  if (spec.trashExile) {
    // 🆕**`thisCardOnly`＝「トラッシュにある**このカード**を除外する」**（2026-09-07・`WX12-035-E1`）。
    // 🔴`matchesFilter` は `thisCardOnly` を**黙って無視する**（`effectExecutor.ts:1878` に同じ注意書き）ので、
    //   ここで剥がして候補を絞らないと**トラッシュの何でも1枚**が支払い候補になる。
    //   ⚠支払い可否（ここ）と実際の除外（`execExile` の TRASH_CARD 分岐）の**両方**で同じ絞りが要る。
    const owners: Owner[] = spec.trashExile.owner === 'any'
      ? ['self', 'opponent'] : [spec.trashExile.owner];
    const matching = spec.trashExile.filter?.thisCardOnly
      ? owners.filter(owner => !!ctx.sourceCardNum && ownerState(owner, ctx).trash.includes(ctx.sourceCardNum))
        .map(() => ctx.sourceCardNum!)
      : owners.flatMap(owner => movableTrashCandidates(
        owner, ownerState(owner, ctx), spec.trashExile!.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'exile',
      ));
    if (matching.length < spec.trashExile.count) return false;
  }
  if (spec.trashToDeckBottom) {
    const matching = movableTrashCandidates(
      'self', ctx.ownerState, spec.trashToDeckBottom.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'deck');
    if (matching.length < spec.trashToDeckBottom.count) return false;
  }
  if (spec.fieldTrash) {
    const filter = {
      ...(spec.fieldTrash.filter ?? {}),
      ...(spec.fieldTrash.excludeSelf ? { excludeSelf: true } : {}),
    };
    const matching = fieldCandidates(ctx.ownerState, filter, ctx.cardMap)
      .filter(n => !spec.fieldTrash!.excludeSelf || !ctx.sourceCardNum || n !== ctx.sourceCardNum);
    // 🔴2026-12-26（公式FAQ `WX04-046`・`WX07-033`）＝自分で置けないシグニは数えない。「すべて」は1体でも置けなければ払えない。
    const stuck = matching.filter(n => ctx.ownSelfTrashPreventNums?.has(n) || (spec.fieldTrash!.bySelf && isSelfTrashBanned(ctx.cardMap, n))).length;
    if (stuck > 0 && (spec.fieldTrash.count === 'ALL' || matching.length - stuck < spec.fieldTrash.count)) return false;
    // 'ALL'＝「すべて」＝在庫が何枚でも払える（`handDiscard`／`energyTrash` の 'ALL' と同じ規約）。
    if (spec.fieldTrash.count !== 'ALL' && matching.length < spec.fieldTrash.count) return false;
  }
  if (spec.fieldTrapTrash) {
    const matching = (ctx.ownerState.field.signi_traps ?? [])
      .filter((n): n is string => !!n)
      .filter(n => !spec.fieldTrapTrash!.excludeSource || !ctx.sourceCardNum || n !== ctx.sourceCardNum);
    if (matching.length < spec.fieldTrapTrash.count) return false;
  }
  if (spec.fieldToDeckBottom) {
    const matching = fieldCandidates(ctx.ownerState, spec.fieldToDeckBottom.filter, ctx.cardMap)
      .filter(n => !spec.fieldToDeckBottom!.excludeSelf || !ctx.sourceCardNum || n !== ctx.sourceCardNum);
    if (matching.length < spec.fieldToDeckBottom.count) return false;
  }
  if (spec.fieldToDeckTop) {
    const matching = fieldCandidates(ctx.ownerState, spec.fieldToDeckTop.filter, ctx.cardMap)
      .filter(n => !spec.fieldToDeckTop!.excludeSelf || !ctx.sourceCardNum || n !== ctx.sourceCardNum);
    if (matching.length < spec.fieldToDeckTop.count) return false;
  }
  if (spec.fieldTrashGroups
    && !fieldTrashGroupsAffordable(spec.fieldTrashGroups, ctx.ownerState.field.signi, ctx.cardMap)) return false;
  if (spec.fieldToLrigTrash) {
    const matching = fieldCandidates(ctx.ownerState, spec.fieldToLrigTrash.filter, ctx.cardMap);
    if (matching.length < spec.fieldToLrigTrash.count) return false;
  }
  // キーを場に持っていなければ払えない（＝「そうした場合」の帰結も起きない）
  // 🔴2026-12-12＝増設枠（`key_piece_extra`）のキーでも払える（旧＝メイン枠だけ）。
  // 「**この**キーを」＝効果元のキーが場に残っていること（ほかのキーでは払えない）。
  if (spec.trashOwnKey && !(ctx.sourceCardNum && keySlotCardNums(ctx.ownerState).includes(ctx.sourceCardNum))) return false;
  if (spec.fieldDown) {
    // アップ状態の自分シグニがN体そろっているか（`isUp` はフィルタ側で判定される）
    // 🆕`excludeSelf`＝「アップ状態の**他の**シグニ1体をダウンする」（2026-09-10・`SPDi43-06-E2`）。
    // 🔴**UI 側2箇所（`signiActivateGate.ts` / `BattleScreen.tsx`）だけが honor していて、
    //   engine の支払い経路（ここと下の payment action）が読んでいなかった**＝
    //   自分しかアップしていない盤面で「払える」と誤判定し、支払いで**効果元自身をダウン**しうる。
    //   `fieldTrash`／`fieldToDeckBottom` には同じ処理が既に在る＝**この1族だけ抜けていた。**
    const matching = fieldCandidates(ctx.ownerState,
      { ...(spec.fieldDown.filter ?? {}), isUp: true, ...(spec.fieldDown.excludeSelf ? { excludeSelf: true } : {}) }, ctx.cardMap)
      .filter(n => !spec.fieldDown!.excludeSelf || !ctx.sourceCardNum || n !== ctx.sourceCardNum);
    if (matching.length < spec.fieldDown.count) return false;
  }
  if (spec.triggeringSigniTrash) {
    const triggerNum = ctx.triggeringCardNum;
    if (!triggerNum || !fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === triggerNum)) return false;
  }
  if (spec.lrigDown) {
    if (!payLrigDownCost(ctx.ownerState, spec.lrigDown, ctx.cardMap)) return false;
  }
  if (spec.down_self) {
    if (!ctx.sourceCardNum) return false;
    const zoneIdx = ctx.ownerState.field.signi.findIndex(stack => stack?.at(-1) === ctx.sourceCardNum);
    if (zoneIdx < 0 || (ctx.ownerState.field.signi_down?.[zoneIdx] ?? false)) return false;
  }
  if (spec.selfToEnergy || spec.selfTrash) {
    // 場を離れることが対価＝効果元シグニが場に居ないと払えない（アタック後に既に落ちている等）。
    if (!ctx.sourceCardNum) return false;
    if (!fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === ctx.sourceCardNum)) return false;
  }
  if (spec.selfExileFromTrash) {
    // ⚠**トラッシュに居ることが条件**（`WX13-040-E1`＝トラッシュから誘発する【自】）。
    if (!ctx.sourceCardNum || !ctx.ownerState.trash.includes(ctx.sourceCardNum)) return false;
  }
  if (spec.selfEnergyToDeckBottom) {
    // ⚠**エナゾーンに居ることが条件**（場ではない）＝上の selfToEnergy 系と成立条件が逆。
    if (!ctx.sourceCardNum) return false;
    if (!ctx.ownerState.energy.includes(ctx.sourceCardNum)) return false;
  }
  if (spec.beat_signi) {
    if (!ctx.sourceCardNum) return false;
    const analysis = analyzeBeatSigniCost(
      ctx.ownerState, ctx.sourceCardNum, ctx.cardMap, spec.beat_signi,
    );
    if ((analysis.includeSelf && analysis.selfZone < 0)
      || analysis.eligibleOtherZones.length < analysis.otherPart) return false;
  }
  if (spec.beat_signi_from_trash) {
    const paid = payBeatSigniFromTrashCost(
      ctx.ownerState, ctx.cardMap,
      spec.beat_signi_from_trash.count, spec.beat_signi_from_trash.filter,
    );
    if (!paid.ok) return false;
  }
  const lifeCount = (spec.life_crash ?? 0) + (spec.lifeTrash ?? 0) + (spec.lifeToHand ?? 0);
  if (ctx.ownerState.life_cloth.length < lifeCount) return false;
  if (spec.deckTrash && ctx.ownerState.deck.length < spec.deckTrash) return false;
  if (spec.charmTrash
    && (ctx.ownerState.field.signi_charms ?? []).filter(Boolean).length < spec.charmTrash) return false;
  if (spec.trashArtsFromLrigDeck) {
    const matching = ctx.ownerState.lrig_deck.filter(n =>
      matchesTrashArtsFromLrigDeckCost(cardOf(ctx.cardMap, n), spec.trashArtsFromLrigDeck!)
      && !isImmovableArtsFromLrigDeck(n, ctx.cardMap));
    if (matching.length < spec.trashArtsFromLrigDeck.count) return false;
  }
  if (spec.removeOppVirus
    && (ctx.otherState.field.signi_virus ?? []).reduce((sum, n) => sum + n, 0) < spec.removeOppVirus) return false;
  return true;
}

/**
 * 支払いボタンのラベルに**エナ色以外で足すべき対価**（§6.4 O-26・続き535）。
 *
 * 🔴任意コストのラベルは長らく `costColors` だけを並べており、**「このシグニ自身を失う」対価が
 *   一言も出ないまま pay/skip を選ばせていた**（＝「《無》を1つ払うだけ」に見える）。支払い自体は
 *   `optionalCostPaySteps` が行うので挙動バグではないが、実機で判断できない表示だった。
 * ⚠ラベル生成は pay 枝が4サイトに分かれている（Pattern ③/④/⑤ ＋ `execStubPart1` のエッジ）ので
 *   **ここに集約する**＝1サイトだけ直すと他が古いままになる。
 * ⚠**エナ色・コイン・エクシードは含めない**（サイトごとに書式が違うため呼び出し側の領分）。
 */
export function optionalCostExtraLabels(spec: OptionalCostSpec): string[] {
  return [
    ...(spec.selfTrash ? ['このシグニをトラッシュ'] : []),
    ...(spec.selfToEnergy ? ['このシグニをエナゾーンへ'] : []),
    ...(spec.trashOwnKey ? ['このキーをルリグトラッシュへ'] : []),
    ...(spec.selfEnergyToDeckBottom ? ['このシグニをエナゾーンからデッキの一番下へ'] : []),
    ...(spec.selfExileFromTrash ? ['トラッシュにあるこのカードをゲームから除外'] : []),
    ...(spec.trashExile ? [`${spec.trashExile.owner === 'any' ? 'いずれかの' : '自分の'}トラッシュから${spec.trashExile.count}枚を除外`] : []),
    // 🆕2026-12-24＝エナ以外の対価がラベルに出ず「《赤》だけ」に見えていた（`WX25-P3-019-E1`＝＜天使＞2体のダウン）。
    ...(spec.fieldDown ? [`アップ状態の${spec.fieldDown.excludeSelf ? '他の' : ''}シグニ${spec.fieldDown.count}体をダウン`] : []),
    ...(spec.fieldTrapTrash ? [`${spec.fieldTrapTrash.excludeSource ? '他の' : ''}【トラップ】${spec.fieldTrapTrash.count}枚をトラッシュ`] : []),
    ...(spec.trashToDeckBottom ? [`トラッシュから${spec.trashToDeckBottom.count}枚をデッキの一番下へ`] : []),
    // 🆕§5.3 `O-257`（2026-09-05）＝ルリグのダウンはラベルが無いと**何を払うのか画面に出ない**
    //   （【ハーモニー】は「払わなければ自分がダウンする」形なので、払う内容が読めないと判断できない）。
    ...(spec.lrigDown ? [`${spec.lrigDown.color ? `${spec.lrigDown.color}の` : ''}${spec.lrigDown.centerOnly ? 'センター' : ''}ルリグ${spec.lrigDown.count}体をダウン`] : []),
  ];
}

// 支払いそのものを表す前置ステップ（エナ色は pending の costColors で UI が徴収するためここには含めない）。
export function optionalCostPaySteps(spec: OptionalCostSpec): EffectAction[] {
  return [
    ...(spec.handDiscard ? [{
      type: 'TRASH', asCost: true,
      target: { type: 'HAND_CARD', owner: 'self', count: spec.handDiscard.count,
        ...(spec.handDiscard.upToCount ? { upToCount: true } : {}),
        filter: spec.handDiscard.filter, selectionConstraint: spec.handDiscard.selectionConstraint },
    } as EffectAction] : []),
    ...(spec.handReveal ? [{
      type: 'REVEAL',
      source: {
        type: 'HAND_CARD', owner: 'self', count: spec.handReveal.count,
        ...(spec.handReveal.upToCount ? { upToCount: true } : {}),
        filter: spec.handReveal.filter, selectionConstraint: spec.handReveal.selectionConstraint,
      },
    } as EffectAction] : []),
    // 🆕**§5.3 `O-286`（2026-09-08）＝`atLeast`（「N枚**以上**」）を engine 側でも払えるようにした。**
    //   🔴従来 `atLeast` は UI のコスト層（`costs.ts`）にしか無く、engine の任意コスト経路では
    //     **`count` ちょうど**に潰れていた＝「２枚以上」が常に2枚固定になり、
    //     `WX21-Re18-E1` のように**払った枚数と色で分岐が変わる**札を表せなかった。
    //   🔑上限なし＝`count:'ALL' + upToCount`（0〜全部）に、下限は `selectionConstraint.minCount` で課す。
    ...(spec.energyTrash ? [{
      type: 'TRASH', asCost: true,
      target: spec.energyTrash.atLeast
        ? { type: 'ENERGY_CARD', owner: 'self', count: 'ALL', upToCount: true,
            filter: spec.energyTrash.filter,
            selectionConstraint: { ...(spec.energyTrash.selectionConstraint ?? {}), minCount: spec.energyTrash.count } }
        : { type: 'ENERGY_CARD', owner: 'self', count: spec.energyTrash.count,
            ...(spec.energyTrash.upToCount ? { upToCount: true } : {}),
            filter: spec.energyTrash.filter, selectionConstraint: spec.energyTrash.selectionConstraint },
    } as EffectAction] : []),
    // 🔑`energyTrashGroups` は**グループごとに1ステップ**へ分解する＝
    //   1本の TRASH に潰すと「《A》1枚と《B》1枚と…」の「各1枚ずつ」が消えて同名3枚でも払えてしまう。
    ...((spec.energyTrashGroups ?? []).map(g => ({
      type: 'TRASH', asCost: true,
      target: { type: 'ENERGY_CARD', owner: 'self', count: g.count, filter: g.filter },
    } as EffectAction))),
    ...(spec.handToEnergy ? [{
      type: 'ENERGY_CHARGE', asCost: true,
      target: { type: 'HAND_CARD', owner: 'self', count: spec.handToEnergy.count, filter: spec.handToEnergy.filter },
    } as EffectAction] : []),
    // エクシードは既存の `INTERNAL_PAY_EXCEED`（ルリグの下→ルリグトラッシュ）で払う＝新機構は要らない。
    ...(spec.exceed !== undefined ? [{
      type: 'STUB', id: 'INTERNAL_PAY_EXCEED', value: spec.exceed,
    } as EffectAction] : []),
    ...(spec.handToUnderSelf ? [{
      type: 'PLACE_UNDER_SIGNI', source: 'hand', count: spec.handToUnderSelf.count, filter: spec.handToUnderSelf.filter,
      selectionConstraint: spec.handToUnderSelf.selectionConstraint,
    } as EffectAction] : []),
    ...(spec.underAnySigniTrash ? [{
      type: 'TAKE_FROM_UNDER_SIGNI', destination: 'trash',
      count: spec.underAnySigniTrash.count,
      upToCount: spec.underAnySigniTrash.upTo ?? false,
      asCost: true,
      ...(spec.underAnySigniTrash.fromThis ? { fromThis: true } : {}),
      // ⚠filter を渡さないと `execTakeFromUnderSigni` が**下のどのカードでも払える**（原文より緩い）。
      //   続き421 で「赤のシグニ1枚」等の絞り込みを parser が載せ始めたので、ここで受ける（続き422）。
      ...(spec.underAnySigniTrash.filter ? { filter: spec.underAnySigniTrash.filter } : {}),
      // 🆕「それぞれレベルの異なる」等（2026-09-14・§5.3 `O-372` 第4バッチ）。
      ...(spec.underAnySigniTrash.selectionConstraint
        ? { selectionConstraint: spec.underAnySigniTrash.selectionConstraint } : {}),
    } as EffectAction] : []),
    ...(spec.trashExile ? [{
      type: 'EXILE',
      target: {
        type: 'TRASH_CARD', owner: spec.trashExile.owner, count: spec.trashExile.count,
        filter: spec.trashExile.filter,
      },
    } as EffectAction] : []),
    // 🆕トラッシュ → デッキの一番下（§5.3 `O-201`）。既存 `TRANSFER_TO_DECK{TRASH_CARD, position:'bottom'}` に載る。
    ...(spec.trashToDeckBottom ? [{
      type: 'TRANSFER_TO_DECK', position: 'bottom', shuffle: false,
      source: {
        type: 'TRASH_CARD', owner: 'self', count: spec.trashToDeckBottom.count,
        filter: spec.trashToDeckBottom.filter,
      },
    } as EffectAction] : []),
    ...(spec.fieldTrash ? [{
      type: 'TRASH', asCost: true, ...(spec.fieldTrash.bySelf ? { bySelf: true } : {}),
      target: {
        type: 'SIGNI', owner: 'self', count: spec.fieldTrash.count,
        filter: {
          ...(spec.fieldTrash.filter ?? {}),
          ...(spec.fieldTrash.excludeSelf ? { excludeSelf: true } : {}),
        },
      },
    } as EffectAction] : []),
    ...(spec.fieldTrapTrash ? [{
      type: 'STUB', id: 'INTERNAL_TRASH_FIELD_TRAP_COST', fieldTrapTrash: spec.fieldTrapTrash,
    } as EffectAction] : []),
    ...(spec.fieldToDeckBottom ? [{
      type: 'TRANSFER_TO_DECK', shuffle: false, position: 'bottom',
      source: {
        type: 'SIGNI', owner: 'self', count: spec.fieldToDeckBottom.count,
        filter: {
          ...(spec.fieldToDeckBottom.filter ?? {}),
          ...(spec.fieldToDeckBottom.excludeSelf ? { excludeSelf: true } : {}),
        },
      },
    } as EffectAction] : []),
    ...(spec.fieldToDeckTop ? [{
      // 🆕§5.3 `O-256`＝行き先は `position:'top'`（次に引く位置）。`bottom` と取り違えない。
      type: 'TRANSFER_TO_DECK', shuffle: false, position: 'top',
      source: {
        type: 'SIGNI', owner: 'self', count: spec.fieldToDeckTop.count,
        filter: {
          ...(spec.fieldToDeckTop.filter ?? {}),
          ...(spec.fieldToDeckTop.excludeSelf ? { excludeSelf: true } : {}),
        },
      },
    } as EffectAction] : []),
    ...(spec.fieldTrashGroups ?? []).map(group => ({
      type: 'TRASH', asCost: true,
      target: { type: 'SIGNI', owner: 'self', count: group.count, filter: group.filter },
    } as EffectAction)),
    ...(spec.fieldToLrigTrash ? [{
      type: 'TRASH', asCost: true, destination: 'lrig_trash',
      target: { type: 'SIGNI', owner: 'self', count: spec.fieldToLrigTrash.count, filter: spec.fieldToLrigTrash.filter },
    } as EffectAction] : []),
    // キーは既存の内部ハンドラ（`INTERNAL_TRASH_OWN_KEY`）で場→ルリグトラッシュへ移す。
    ...(spec.trashOwnKey ? [{ type: 'STUB', id: 'INTERNAL_TRASH_OWN_KEY', value: 'self' } as EffectAction] : []),
    ...(spec.fieldDown ? [{
      type: 'DOWN',
      // ⚠`excludeSelf` は候補集めの側の責務（`fieldCandidatesByOwner` の `dropSelf`）＝filter へ載せる。
      target: { type: 'SIGNI', owner: 'self', count: spec.fieldDown.count, upToCount: false,
        filter: { ...(spec.fieldDown.filter ?? {}), isUp: true,
          ...(spec.fieldDown.excludeSelf ? { excludeSelf: true } : {}) } },
    } as EffectAction] : []),
    ...(spec.triggeringSigniTrash ? [{
      type: 'TRASH', asCost: true, targetsTriggerSource: true,
      target: { type: 'SIGNI', owner: 'self', count: 1, upToCount: false, filter: { cardType: 'シグニ' } },
    } as EffectAction] : []),
    ...(spec.lrigDown ? [{
      type: 'STUB', id: 'INTERNAL_PAY_LRIG_DOWN', lrigDown: spec.lrigDown,
    } as EffectAction] : []),
    // 🆕🔴**2026-09-11（§5.3 `O-325`）＝`isUp: true` を足した。**
    //   《ダウン》コストは**アップ状態でしか払えない**（ダウン中のものはダウンできない）のに、
    //   ここは状態を見ておらず**ダウン状態でも「払えた」ことになっていた**（live 14効果すべて）。
    //   ⚠原文に「アップ状態の」と明記があるのは2件だけだが、残る12件も原文は《ダウン》コスト＝
    //     ルール上アップ限定なので同じ（`fieldDown` 側は最初から `isUp: true` を立てている）。
    ...(spec.down_self ? [{
      type: 'DOWN',
      target: { type: 'SIGNI', owner: 'self', count: 1, filter: { thisCardOnly: true, isUp: true } },
    } as EffectAction] : []),
    ...(spec.selfToEnergy ? [{
      type: 'SEND_TO_ENERGY',
      target: { type: 'SIGNI', owner: 'self', count: 1, upToCount: false, filter: { cardType: 'シグニ', thisCardOnly: true } },
    } as EffectAction] : []),
    ...(spec.selfTrash ? [{
      type: 'TRASH', asCost: true,
      target: { type: 'SIGNI', owner: 'self', count: 1, upToCount: false, filter: { cardType: 'シグニ', thisCardOnly: true } },
    } as EffectAction] : []),
    // `INTERNAL_BANISH_FROM_GAME_DO`＝トラッシュの効果元を `excluded` へ（`BANISH_FROM_GAME` の「する」側と同じ部品）。
    ...(spec.selfExileFromTrash ? [{ type: 'STUB', id: 'INTERNAL_BANISH_FROM_GAME_DO' } as EffectAction] : []),
    ...(spec.selfEnergyToDeckBottom ? [{
      type: 'TRANSFER_TO_DECK',
      source: { type: 'ENERGY_CARD', owner: 'self', count: 1, upToCount: false, filter: { thisCardOnly: true } },
      shuffle: false, position: 'bottom',
    } as EffectAction] : []),
    ...((spec.beat_signi || spec.beat_signi_from_trash) ? [{
      type: 'STUB', id: 'INTERNAL_PAY_BEAT_SIGNI',
      beat_signi: spec.beat_signi,
      beat_signi_from_trash: spec.beat_signi_from_trash,
    } as EffectAction] : []),
    ...(spec.life_crash ? [{
      type: 'LIFE_CRASH', owner: 'self', count: spec.life_crash, triggerBurst: true,
    } as EffectAction] : []),
    ...(spec.lifeTrash ? [{
      type: 'TRASH', asCost: true,
      target: { type: 'LIFE_CLOTH_CARD', owner: 'self', count: spec.lifeTrash },
    } as EffectAction] : []),
    ...(spec.lifeToHand ? [{
      type: 'TRANSFER_TO_HAND',
      source: { type: 'LIFE_CLOTH_CARD', owner: 'self', count: spec.lifeToHand },
    } as EffectAction] : []),
    ...(spec.deckTrash ? [{
      type: 'MILL', owner: 'self', count: spec.deckTrash,
    } as EffectAction] : []),
    ...(spec.charmTrash ? [{
      type: 'STUB', id: 'INTERNAL_PAY_CHARM_TRASH', charmTrash: spec.charmTrash,
    } as EffectAction] : []),
    ...(spec.trashArtsFromLrigDeck ? [{
      type: 'STUB', id: 'INTERNAL_PAY_TRASH_ARTS_FROM_LRIG_DECK',
      trashArtsFromLrigDeck: spec.trashArtsFromLrigDeck,
    } as EffectAction] : []),
    ...(spec.removeOppVirus ? [{
      type: 'STUB', id: 'INTERNAL_PAY_REMOVE_OPP_VIRUS', removeOppVirus: spec.removeOppVirus,
    } as EffectAction] : []),
  ];
}

// バニッシュされたシグニの行き先を決定する（BattleScreenのバトルバニッシュと同一の優先順）。
// - 相手側の banish_redirect: エナの代わりにトラッシュへ
// - 相手側の banish_redirect_to_hand: エナの代わりに手札へ
// - そのシグニが得た「エナゾーンに置かれる場合、代わりにデッキの一番下」(WX25-CP1-003・`opts.energyToDeckBottom`)
//
// opts（タスク12(xliv)(a2)）＝効果経路の 【常】 BANISH_REDIRECT 走査用。cardMap を渡すと、ターン内フラグが
// 立っていなくても opponent（＝置換能力の持ち主）の場にある CONTINUOUS BANISH_REDIRECT を on-the-fly で
// 評価してトラッシュ送りにする（バトル/パワー0経路が既に行っている走査の効果経路版）。省略＝従来どおりフラグのみ。
export function banishDestination(
  removed: PlayerState, opponent: PlayerState, num: string, opts?: Parameters<typeof resolveBanishDestination>[3],
): ReturnType<typeof resolveBanishDestination> {
  const r = resolveBanishDestination(removed, opponent, num, opts);
  // 🔴2026-12-23＝**行き先がエナでなくても「バニッシュされた」**（レゾナ→ルリグデッキ／「代わりにトラッシュに置かれる」ほか）。
  //   旧＝盤面差分が「場→エナ」だけを数え、公式FAQ `WX09-014`（自身を含む同時バニッシュ）でも誰の【自】も誘発しなかった。
  return { ...r, state: { ...r.state, signi_banished_log_this_turn: [...(r.state.signi_banished_log_this_turn ?? []), num] } };
}

function resolveBanishDestination(
  removed: PlayerState,   // バニッシュされた側の状態（removeFromField適用済み）
  opponent: PlayerState,  // バニッシュされた側から見た対戦相手の状態（＝置換能力の持ち主候補）
  num: string,
  opts?: {
    cardMap?: Map<string, CardData>;
    banished?: BanishedCardAttrs;       // 除去前盤面から取った被バニッシュ属性（computeBanishedAttrs）
    turnPhase?: TurnPhase;
    effectivePowers?: Map<string, number>;
    effectSourceNum?: string;
    /** そのシグニが「エナゾーンに置かれる場合、代わりにデッキの一番下に置かれる」を得ている（場を離れる前に調べた値）。 */
    energyToDeckBottom?: boolean;
    /** 期間つきの「場を離れる場合、代わりにトラッシュ」が掛かるか（場を離れる前に調べた値＝【常】で得た能力も見る）。 */
    leaveToTrashWindow?: boolean;
    /** 🆕`O-607`＝行き先の置換が重なったときに持ち主が選んだ行き先（`banish_destination_choices`）。成立していなければ無視する。 */
    destChoice?: BanishDestination;
  },
): { state: PlayerState; log: string; consumedOnceSource?: string } {
  // 🔴**§5.6 `C-9` `R-45`（2026-09-17）＝レゾナの行き先はルール処理**（JP-085／JP-094）＝
  //   ルリグデッキ・ルリグトラッシュ・シグニゾーン**以外**へ行くなら代わりにルリグデッキへ戻る。
  //   ⇒ **カード側のどの置換（トラッシュ／手札／デッキ下／除外）よりも先に見る**＝規則が上書きする側。
  //   ⚠旧実装はこの規則を持っておらず、**レゾナがバニッシュされるとエナゾーンへ行っていた**。
  if (opts?.cardMap) {
    const resonaDest = resonaLeaveDestination(num, opts.cardMap, undefined, { banish: true, abilitiesRemoved: removed.abilities_removed });
    if (resonaDest === 'lrig_deck') {
      return { state: { ...removed, lrig_deck: [...removed.lrig_deck, num] }, log: 'をバニッシュ（ルリグデッキへ）' };
    }
    if (resonaDest === 'lrig_trash') {
      return { state: { ...removed, lrig_trash: [...removed.lrig_trash, num] }, log: 'をバニッシュ（ルリグトラッシュへ）' };
    }
    // 🆕`R-45b`＝**クラフトは場を離れるとゲームから取り除かれる**（2026-09-17 ユーザー裁定）。
    //   ⚠**`excluded` へ積む**＝どこにも置かずに捨てると `census:traceinv` I1（カード保存則）に「(消滅)」で出る。
    if (resonaDest === 'exile') {
      return { state: { ...removed, excluded: [...(removed.excluded ?? []), num] }, log: 'をバニッシュ（ゲームから除外＝クラフト）' };
    }
  }
  // 🆕**「このシグニの効果によって〜バニッシュされる場合」**（§5.3 `O-210`・`WX24-P4-050-E2`）＝
  //   置換元は**いま解決中の効果の発生源**（`opts.effectSourceNum`）。
  // 🔴`banish_redirect_by_source_nums`（従来）は**バトル経路だけが読む**配列なので、
  //   効果経路をここへ足さないと「効果によって」の札は一度も置換されない（向きが真逆だった）。
  // ⚠**`consumedOnceSource` を返すだけ**＝置換元の state を書き換えるのは呼び出し側
  //   （この関数は被バニッシュ側の state しか返せないため）。**呼び出し側が無視すると一回性が消える。**
  // 🆕2026-12-22（§5.3 `O-607`）＝持ち主がトラッシュ以外の行き先を選んでいれば（成立しているなら）それを適用する。
  //   トラッシュを選んだなら、下の梯子のトラッシュ以外（手札・除外・デッキの一番下）を飛ばす。
  const choice = opts?.destChoice;
  if (choice === 'hand' && opponent.banish_redirect_to_hand === true) return { state: { ...removed, hand: [...removed.hand, num] }, log: 'をバニッシュ（手札へ）' };
  if (choice === 'exile' && opponent.banish_redirect_to_exile === true) return { state: { ...removed, excluded: [...(removed.excluded ?? []), num] }, log: 'をバニッシュ（ゲームから除外）' };
  if (choice === 'deck_bottom' && opts?.energyToDeckBottom) return { state: { ...removed, deck: [...removed.deck, num] }, log: '→デッキ下' };
  const trashChosen = choice === 'trash';
  if (opts?.effectSourceNum && opponent.banish_redirect_by_source_effect_nums?.includes(opts.effectSourceNum)) {
    const once = opponent.banish_redirect_once_source_nums?.includes(opts.effectSourceNum);
    return {
      state: { ...removed, trash: [...removed.trash, num] },
      log: 'をバニッシュ（トラッシュへ）',
      ...(once ? { consumedOnceSource: opts.effectSourceNum } : {}),
    };
  }
  if (opponent.banish_redirect_target_nums?.includes(num)) {
    return { state: { ...removed, trash: [...removed.trash, num] }, log: 'をバニッシュ（トラッシュへ）' };
  }
  if (opponent.banish_redirect === true) {
    return { state: { ...removed, trash: [...removed.trash, num] }, log: 'をバニッシュ（トラッシュへ）' };
  }
  // 🆕§5.3 `O-299` 第262バッチ（2026-09-11）＝**期間＋フィルタつきの行き先変更**（`WX24-P4-002-E1`③）。
  //   ⚠`banish_redirect`（無期限フラグ）とは別物＝**同じ述語をバトル経路も読む**（`leaveToTrashWindowApplies`）。
  if (opts?.leaveToTrashWindow ?? (opts?.cardMap && leaveToTrashWindowApplies(opponent, removed, num, opts.cardMap))) {
    return { state: { ...removed, trash: [...removed.trash, num] }, log: 'をバニッシュ（トラッシュへ）' };
  }
  if (opponent.banish_redirect_to_hand === true && !trashChosen) {
    return { state: { ...removed, hand: [...removed.hand, num] }, log: 'をバニッシュ（手札へ）' };
  }
  // BANISH_REDIRECT redirectTo:'exile'（SPDi47-05）: エナの代わりにゲームから除外＝除外の置き場へ
  // 🔴2026-12-14＝旧は「どのゾーンにも置かない」＝カードが消えていた（効果・バトル・パワー0の3経路とも）。
  if (opponent.banish_redirect_to_exile === true && !trashChosen) {
    return { state: { ...removed, excluded: [...(removed.excluded ?? []), num] }, log: 'をバニッシュ（ゲームから除外）' };
  }
  // 効果経路の 【常】 BANISH_REDIRECT（redirectTo:'trash'）走査（タスク12(xliv)(a2)）。
  // ターン内フラグに載らない常在置換をここで拾う。redirectBanish はデッキ下より優先（バトル経路と同順）。
  if (opts?.cardMap && fieldEffectBanishRedirectToTrash(opponent, removed, opts.cardMap, opts.banished, opts.turnPhase, opts.effectivePowers, opts.effectSourceNum)) {
    return { state: { ...removed, trash: [...removed.trash, num] }, log: 'をバニッシュ（トラッシュへ）' };
  }
  if (opts?.energyToDeckBottom && !trashChosen) {
    return { state: { ...removed, deck: [...removed.deck, num] }, log: '→デッキ下' };
  }
  return { state: { ...removed, energy: [...removed.energy, num] }, log: 'をバニッシュ' };
}

/**
 * 🆕2026-12-22（§5.3 `O-607`・公式FAQ `WX25-CP1-003`）＝効果でバニッシュされるシグニの行き先の置換のうち、成立しているもの（`banishDestination` の梯子と同じ条件）。
 *   2つ以上なら持ち主が選ぶ（`leaveSubstituteAskQueue` が移動の前に問う）。レゾナ・クラフト（ルール処理）は置換より強い＝空。
 *   `victimState` は場を離れる前の状態、`opts` は `banishRedirectOpts` の値。
 */
export function banishDestinationOptions(
  victimState: PlayerState, opponent: PlayerState, num: string, opts: Parameters<typeof banishDestination>[3],
): BanishDestination[] {
  if (opts?.cardMap && resonaLeaveDestination(num, opts.cardMap, undefined, { banish: true, abilitiesRemoved: victimState.abilities_removed })) return [];
  // 「場を離れる場合、代わりにトラッシュ」（期間つき）はどちらを先に選んでも最後に適用される＝選ばせない。
  if (opts?.leaveToTrashWindow) return [];
  const trash = !!(opts?.effectSourceNum && opponent.banish_redirect_by_source_effect_nums?.includes(opts.effectSourceNum))
    || !!opponent.banish_redirect_target_nums?.includes(num) || opponent.banish_redirect === true
    || !!(opts?.cardMap && fieldEffectBanishRedirectToTrash(opponent, victimState, opts.cardMap, opts.banished, opts.turnPhase, opts.effectivePowers, opts.effectSourceNum));
  const c: Record<BanishDestination, boolean> = {
    trash, hand: opponent.banish_redirect_to_hand === true, exile: opponent.banish_redirect_to_exile === true, deck_bottom: !!opts?.energyToDeckBottom,
  };
  return (['trash', 'deck_bottom', 'hand', 'exile'] as const).filter(d => c[d]);
}

/**
 * banishDestination の効果経路 opts を ExecCtx から組み立てるヘルパー（タスク12(xliv)(a2)）。
 * `victimState` は removeFromField 適用**前**の被バニッシュ側の状態を渡すこと（属性取得のため）。
 */
/** `leaveToTrashWindowApplies` に渡す材料（効果の解決中の盤面から）。 */
export function leaveWindowEnv(victimState: PlayerState, ctx: ExecCtx) {
  const kw = kwCtxFor(victimState, ctx);
  return kw ? { isOwnerTurn: kw.isOwnerTurn, effectsMap: kw.effectsMap, effectivePowers: ctx.effectivePowers } : undefined;
}

/**
 * 🆕2026-12-22（§5.3 `O-605`）＝**場にあるシグニ**が「能力を持たない」か＝`hasNoAbility`＋【常】で得ているキーワード能力。
 *   場のシグニの「能力を持たない」は必ずこれか `fieldCandidates` を通す。
 */
export function fieldSigniHasNoAbility(num: string, holder: PlayerState, ctx: ExecCtx): boolean {
  if (!hasNoAbility(num, ctx.cardMap, holder, ctx.effectsMap?.get(getCardNum(num)))) return false;
  const kw = kwCtxFor(holder, ctx);
  return !(kw && fieldSigniStacks(holder).some(s => s?.at(-1) === num)
    && gainsKeywordAbilityContinuously(holder, kw.other, kw.isOwnerTurn, num, kw.effectsMap, ctx.cardMap, ctx.effectivePowers));
}

export function banishRedirectOpts(ctx: ExecCtx, victimState: PlayerState, num: string) {
  return {
    cardMap: ctx.cardMap,
    banished: computeBanishedAttrs(victimState, num, ctx.cardMap),
    turnPhase: ctx.currentPhase as TurnPhase | undefined,
    effectivePowers: ctx.effectivePowers,
    effectSourceNum: ctx.sourceCardNum,
    energyToDeckBottom: gainsEnergyToDeckBottom(victimState, victimState === ctx.ownerState ? ctx.otherState : ctx.ownerState,
      victimState === ctx.ownerState ? !!ctx.isOwnerTurn : !ctx.isOwnerTurn, num, ctx.cardMap, ctx.effectsMap),
    leaveToTrashWindow: leaveToTrashWindowApplies(victimState === ctx.ownerState ? ctx.otherState : ctx.ownerState, victimState, num, ctx.cardMap,
      leaveWindowEnv(victimState, ctx)),
    destChoice: victimState.banish_destination_choices?.[num],
  };
}

// 傀儡（puppet）の離場回収: fieldOwner の場の puppet_signi のうち、もう場にないものを
// fieldOwner の各ゾーン（エナ/トラッシュ/手札/デッキ）から取り除き、持ち主（trueOwner）のトラッシュへ移す。
// 「傀儡状態のシグニが場を離れる場合、代わりに持ち主のトラッシュに置かれる」（WDK17-007）の近似（移動後に回収）。
function relocateLeftPuppets(fieldOwner: PlayerState, trueOwner: PlayerState): { fieldOwner: PlayerState; trueOwner: PlayerState } {
  const puppets = fieldOwner.field.puppet_signi ?? [];
  if (puppets.length === 0) return { fieldOwner, trueOwner };
  const onField = new Set<string>();
  for (const z of fieldSigniStacks(fieldOwner)) for (const id of (z ?? [])) onField.add(id);
  const left = puppets.filter(p => !onField.has(p));
  if (left.length === 0) return { fieldOwner, trueOwner };
  const leftSet = new Set(left);
  const fo: PlayerState = {
    ...fieldOwner,
    energy: fieldOwner.energy.filter(n => !leftSet.has(n)),
    trash: fieldOwner.trash.filter(n => !leftSet.has(n)),
    hand: fieldOwner.hand.filter(n => !leftSet.has(n)),
    deck: fieldOwner.deck.filter(n => !leftSet.has(n)),
    field: { ...fieldOwner.field, puppet_signi: puppets.filter(p => !leftSet.has(p)) },
  };
  const to: PlayerState = { ...trueOwner, trash: [...trueOwner.trash, ...left] };
  return { fieldOwner: fo, trueOwner: to };
}

/**
 * §5.3 `O-81`＝**裏向きで付けられたカード**（`field.signi_facedown_attached`）のうち、
 * ホストが場からいなくなったものを**公開して持ち主の手札へ戻す**（`WX16-003-E2` の
 * 「そのシグニが場を離れる場合、追加でこれによって付けたカードを公開し手札に戻す」）。
 *
 * 🔴**`removeFromField` だけでは足りない**（2026-08-26 の実機検証で判明）＝
 *   **バトル解決は funnel を通らず `field` を手で組み直す**ので、そこを通ると付いたカードが
 *   場からも手札からも消えて**行方不明になる**（実測）。⇒ `sweepPuppets` と同じ
 *   「**盤面から導出する掃除**」にして、funnel を通らない経路もまとめて拾う。
 *
 * ⚠**何も公開しないときは `facedown_revealed_just` に触らない**＝
 *   `removeFromField` が同じ解決内で立てたマーカーを消してしまうため（消すのは funnel の役目）。
 */
/** 外れた裏向きのカードを「公開して手札へ」と「イノセンスで効果を失っていてトラッシュへ」に分ける（公式FAQ `WX16-003`）。 */
function splitNegatedFacedown(state: PlayerState, cards: string[]): { back: string[]; trashed: string[] } {
  const negated = new Set(state.innocence_facedown_negated_this_turn ?? []);
  return { back: cards.filter(n => !negated.has(n)), trashed: cards.filter(n => negated.has(n)) };
}

export function sweepFacedownAttached(state: PlayerState): PlayerState {
  const slots = state.field.signi_facedown_attached;
  if (!slots?.some(v => v?.length)) return state;
  const next = [...slots] as (string[] | null)[];
  const revealed: string[] = [];
  slots.forEach((cards, zi) => {
    if (!cards?.length) return;
    if ((state.field.signi[zi] ?? []).length > 0) return;   // ホストが健在＝まだ付いている
    revealed.push(...cards);
    next[zi] = null;
  });
  if (revealed.length === 0) return state;
  const { back, trashed } = splitNegatedFacedown(state, revealed);
  return {
    ...state,
    hand: [...state.hand, ...back],
    trash: [...state.trash, ...trashed],
    ...(back.length > 0 ? { facedown_revealed_just: back } : {}),
    field: { ...state.field, signi_facedown_attached: next },
  };
}

// 両プレイヤーの場から離れた傀儡を持ち主のトラッシュへ回収する（効果/バトル解決後に呼ぶ）。
// 使った相手のスペルをシグニの下・【チャーム】などにしたもの（`borrowed_cards`）も、ここで持ち主の領域へ返す。
export function sweepPuppets(a0: PlayerState, b0: PlayerState): { a: PlayerState; b: PlayerState } {
  const { a, b } = sweepBorrowedCards(a0, b0);
  if ((a.field.puppet_signi?.length ?? 0) === 0 && (b.field.puppet_signi?.length ?? 0) === 0) return { a, b };
  const r1 = relocateLeftPuppets(a, b); // a の場の傀儡（持ち主=b）が離場 → b.trash
  let aS = r1.fieldOwner, bS = r1.trueOwner;
  const r2 = relocateLeftPuppets(bS, aS); // b の場の傀儡（持ち主=a）が離場 → a.trash
  bS = r2.fieldOwner; aS = r2.trueOwner;
  return { a: aS, b: bS };
}

// Color列は「黒青」のような連結形式（'/'区切りではない）。単色文字に分解する（「無」は色を持たないため含まない）
export function splitColors(col: string | undefined): string[] {
  if (!col) return [];
  return [...col].filter(c => '白赤青緑黒'.includes(c));
}

// 「精武：アーム」で1つ（上位と下位の組）＝数え方は `cardClasses.ts` の1本。
export function splitClasses(col: string | undefined): string[] {
  return signiClassesOf(col);
}

/**
 * 🆕§5.3 `O-194`＝**センタールリグのルリグタイプ数**（`CardClass` の `/`／`／` 区切り。例＝`タマ/イオナ` は2）。
 * `LRIG_TYPE_COUNT`（`ActiveCondition` / `Condition` の両方）が使う唯一の式。
 * ⚠**fail-closed**＝ルリグ不在／`CardClass` 空は **0**（閾値 `gte` は成立しない）。
 * ⚠STUB `POWER_BY_CENTER_LRIG_TYPE_COUNT` も同じ数え方をする（両者で式がズレると同じカードの
 *   パワー修正と条件が食い違う）。
 */
export function countCenterLrigTypes(
  state: PlayerState,
  cardMap: Map<string, CardData>,
): number {
  const top = state.field.lrig.at(-1);
  const cls = top ? cardOf(cardMap, top)?.CardClass : undefined;
  return cls ? cls.split(/[/／]/).map(v => v.trim()).filter(Boolean).length : 0;
}

// センタールリグ＋左右アシストルリグの各グロウスタック頂点（現在のルリグ）を返す。
// HAS_CARD_IN_FIELD の「場に《X》がいる」でルリグ名を照合するために使う。
export function lrigZoneTops(field: PlayerState['field']): (string | undefined)[] {
  return [field.lrig?.at(-1), field.assist_lrig_l?.at(-1), field.assist_lrig_r?.at(-1)];
}

/**
 * 🆕2026-12-05（レガシーのルリグ確認・`WX22-014`）＝場の**キー**（1枚目＋2枚目以降）。
 * 「あなたの場に《差し伸べし者　タウィル》がいる」の《差し伸べし者　タウィル》はキー（`WX22-006`）。
 * 🔴旧＝`HAS_CARD_IN_FIELD` の3つの評価器のうち、キーを見ていたのは `evalCondition` の1枚目（`key_piece`）だけ＝
 *   【常】の条件（`checkActiveCondition`／`evalConditionForContinuous`）は一度も成立しなかった（live 7効果）。
 */
export function keyZoneCards(field: PlayerState['field']): string[] {
  return [field.key_piece, ...(field.key_piece_extra ?? [])].filter((x): x is string => !!x);
}

/**
 * `{type:'LRIG'}` 対象に付いたカード属性フィルタ（クラス／色／レベル等）を判定する（続き742）。
 * 🔴**「候補に入るか」ではなく「書き込み先を誰が読むか」で受け皿を判定する**（PLAN §5.2）＝
 *   parser は前から `LRIG` 対象に filter を載せられたが、`execGrantKeyword` / `execGrantEffect` の
 *   LRIG 分岐は filter を**一切読まず**センタールリグへ無条件付与していた。
 * ⚠盤面ステート語彙（`isUp` 等）はここでは扱わない＝`matchesFilter` はカード属性だけを見る。
 *   ルリグのアップ/ダウンは `execUp` / `execDown` 側の管轄で、そちらは別に判定している。
 * ⚠`thisCardOnly` は呼び出し側が別途処理するのでここでは無視する。
 * 🆕§5.3 `O-557`＝`effectExecutor.ts` から移した（対象宣言 `SELECT_TARGET_ONLY` からも使うため）。
 */
export function lrigLikeFilterOk(lrigNum: string, filter: TargetFilter | undefined, ctx: ExecCtx): boolean {
  if (!filter) return true;
  const keys = Object.keys(filter).filter(k => k !== 'thisCardOnly' && k !== 'isUp' && k !== 'isDown');
  if (keys.length === 0) return true;
  const card = cardOf(ctx.cardMap, lrigNum);
  // 🔴🔑**ルリグの ＜X＞ は `CardClass` ではなく `Team` に入っている**（続き742 の実測）。
  //   `matchesFilter` の `story` は `CardClass` 照合なので、ルリグに素で当てると**必ず不一致**。
  //   ⇒ ルリグ相手のときだけ `story` を **CardClass または Team** で判定する。
  const { story, ...rest } = filter as Record<string, unknown> & { story?: string };
  if (story !== undefined) {
    const cls = card?.CardClass ?? '';
    const team = (card as { Team?: string } | undefined)?.Team ?? '';
    if (!cls.includes(story) && !team.includes(story)) return false;
  }
  const restKeys = Object.keys(rest).filter(k => k !== 'thisCardOnly' && k !== 'isUp' && k !== 'isDown');
  if (restKeys.length === 0) return true;
  const attrOnly = Object.fromEntries(restKeys.map(k => [k, rest[k]])) as TargetFilter;
  return matchesFilter(card, attrOnly);
}

/**
 * 🆕§5.3 `O-553`/`O-557`＝「〈プレイヤー〉の**ルリグ**１体を対象とし」の候補＝センター＋左右アシスト。
 * 🔑直接当てる形（`execAssistInclusiveLrig`）と対象を先に選ぶ形（`SELECT_TARGET_ONLY{LRIG,includeAssistLrig}`）で
 *   **同じ関数**を通す＝宣言と実行で候補がずれない。`filter` は呼び出し側で動的参照を解決済みのもの。
 */
export function assistInclusiveLrigCandidates(owner: Owner, filter: TargetFilter | undefined, ctx: ExecCtx): string[] {
  const st = ownerState(owner, ctx);
  const immune = owner === 'opponent' ? ctx.otherEffectImmuneNums : ctx.ownEffectImmuneNums;
  return lrigZoneTops(st.field)
    .map((n, idx) => ({ n, idx }))
    .filter(x => !!x.n && lrigLikeFilterOk(x.n, filter, ctx) && matchesLrigStateFilter(st, x.idx, filter) && !immune?.has(x.n))
    .map(x => x.n!);
}

/**
 * 🆕§5.3 `O-557`＝対象を先に選んだ形（`targetsStored`／焼き込み済みの `fixedCardNums`）で、選ばれたのが**アシストルリグ**なら
 * そのカード番号を返す。センターや未確定なら `undefined`（従来の経路のまま）。
 */
export function storedAssistLrigOf(
  a: { target?: { type?: string; owner?: string }; targetsStored?: boolean; fixedCardNums?: string[] }, ctx: ExecCtx,
): string | undefined {
  if (a.target?.type !== 'LRIG') return undefined;
  const stored = a.fixedCardNums?.length ? a.fixedCardNums : a.targetsStored ? (ctx.storedTargetCards ?? []) : [];
  if (stored.length !== 1) return undefined;
  const st = ownerState(a.target.owner === 'self' ? 'self' : 'opponent', ctx);
  const n = stored[0];
  return st.field.assist_lrig_l?.at(-1) === n || st.field.assist_lrig_r?.at(-1) === n ? n : undefined;
}

/**
 * `DESIGNATE_SIGNI_ZONE` で指定されたゾーン番号（§6.4 O-16）。
 * **読みはこの1本に集約する**＝複数対応の `designated_zones` と、進行中セーブに残る旧 `designated_zone`
 * （単一）の両方をここで吸収する。片方だけ見る読み手を作ると、2ゾーン指定の札で片方が無言で落ちる。
 */
export function designatedZones(state: PlayerState): number[] {
  if (state.designated_zones?.length) return state.designated_zones;
  return state.designated_zone === undefined ? [] : [state.designated_zone];
}

/**
 * 🆕§5.3 `O-555`(n)＝「このターンに**対戦相手の効果によって他の領域に移動した**あなたのライフクロス」の台帳へ加算する。
 *   `owner === 'opponent'`＝効果元から見た相手のライフが動いた＝被害側から見れば「相手の効果」。
 *   ⚠クラッシュだけを数える `life_crashed_by_opp_effect_this_turn`（`WX11-021`「クラッシュされていた場合」）とは別の台帳。
 */
export function bumpLifeMovedByOppEffect(owner: Owner, s: PlayerState, n: number): PlayerState {
  if (owner !== 'opponent' || n <= 0) return s;
  return { ...s, life_moved_by_opp_effect_this_turn: (s.life_moved_by_opp_effect_this_turn ?? 0) + n };
}

/** 解決中の効果ではなく、コストの支払い（`source` なし）か自分のカードの置き換え（`source`＝宣言元）で動いた印（`self_moved_just`）。 */
export function markSelfMoved(s: PlayerState, cards: readonly string[], source?: string): PlayerState {
  if (cards.length === 0) return s;
  return { ...s, self_moved_just: [...(s.self_moved_just ?? []), ...cards.map(num => ({ num, ...(source ? { source } : {}) }))] };
}

/** 自分のカードの「代わりに手札を捨ててもよい」で捨てる（手札→トラッシュと、捨てた記録・原因の印）。 */
export function discardByOwnReplacement(s: PlayerState, other: PlayerState | undefined, cards: readonly string[], source: string): PlayerState {
  if (cards.length === 0) return s;
  const set = new Set(cards);
  return markSelfMoved({
    ...s, hand: s.hand.filter(n => !set.has(n)), trash: [...s.trash, ...cards],
    hand_discarded_just: [...(s.hand_discarded_just ?? []), ...cards],
    hand_discarded_just_boards: [...(s.hand_discarded_just_boards ?? []),
      { cards: [...cards], self: s.field, ...(other ? { opp: other.field } : {}), ownCause: source }],
    turn_hand_discarded_count: (s.turn_hand_discarded_count ?? 0) + cards.length,
    turn_hand_discarded_cards: [...(s.turn_hand_discarded_cards ?? []), ...cards],
  }, cards, source);
}

/**
 * 🆕2026-12-23＝**効果で手札を捨てた印**（`hand_discarded_just`＋捨てた瞬間の場）。捨てる処理は必ずこれを通す。
 * 🔴場を残すのは、同じ効果の続きで能力元が場を離れても「手札を捨てたとき」は誘発するから（`WD02-007`＝3枚捨てて全バニッシュ）。
 * @param s 捨てた側（捨てる前後どちらでもよい＝場は変わらない） @param other その相手
 */
export function handDiscardedMark(
  s: PlayerState, other: PlayerState, cards: string[],
): Pick<PlayerState, 'hand_discarded_just' | 'hand_discarded_just_boards'> {
  if (cards.length === 0) return { hand_discarded_just: s.hand_discarded_just, hand_discarded_just_boards: s.hand_discarded_just_boards };
  const boards = s.hand_discarded_just_boards ?? [];
  const last = boards.at(-1);
  // 1枚ずつ捨てる経路でも、場が変わっていなければ1回にまとめる（「N枚以上捨てたとき」の枚数を割らない）。
  const same = last && !last.ownCause && last.self === s.field && last.opp === other.field;
  return {
    hand_discarded_just: [...(s.hand_discarded_just ?? []), ...cards],
    hand_discarded_just_boards: same
      ? [...boards.slice(0, -1), { ...last, cards: [...last.cards, ...cards] }]
      : [...boards, { cards: [...cards], self: s.field, opp: other.field }],
  };
}

export function ownerState(owner: Owner, ctx: ExecCtx): PlayerState {
  return owner === 'self' ? ctx.ownerState : ctx.otherState;
}

export function setOwnerState(owner: Owner, s: PlayerState, ctx: ExecCtx): ExecCtx {
  return owner === 'self'
    ? { ...ctx, ownerState: s }
    : { ...ctx, otherState: s };
}

export function addLog(ctx: ExecCtx, msg: string): ExecCtx {
  return { ...ctx, logs: [...ctx.logs, msg] };
}

/**
 * **共有ログに書いてよい札の表記**（§5.1 `V-286`）。
 * 🔴`game_logs` は部屋で1本＝**相手の画面にそのまま出る**ので、
 *   **いま公開領域（場・エナ・トラッシュ・ルリグトラッシュ・チェックゾーン・除外）に居る札だけ**名前を出し、
 *   手札・デッキ・ルリグデッキ・ライフクロス・裏向きの置き場に居る札は伏せる。
 * 🔑**両側を見る**＝相手の札を動かす効果（「対戦相手のデッキの一番上を…」）でも同じ規約で判定する。
 * ⚠**「場に出せなかった」系のログで特に効く**＝デッキから探した札が出せずデッキに残るのに
 *   名前だけログに出ていた（実測 109効果）。
 */
export function logCardLabel(ctx: ExecCtx, cardNum: string, fallback = 'カード１枚'): string {
  // 🔑**この解決の中で公開した札も「公開領域」と同じ扱い**（`O-537`）＝
  //   「デッキから探して**公開し**手札に加える」は相手も見ているので名前を出す。
  if (ctx.publiclyRevealedCards?.includes(cardNum)
    || isInPublicZone(ctx.ownerState, cardNum) || isInPublicZone(ctx.otherState, cardNum)) {
    return cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum;
  }
  return fallback;
}

/**
 * **自分だけに見える1行**を積む（§5.1 `V-286`・印と配送は `hiddenInfo.ts` / `appendBattleLogs`）。
 * 🔑「デッキの一番上を**見る**」のように**見た本人しか知らないはずの札**をログで配るときに使う。
 * ⚠共有ログ側には「見た」という事実だけを `addLog` で別に書く（相手にも進行が見える必要がある）。
 */
export function addPrivateLog(ctx: ExecCtx, msg: string): ExecCtx {
  return { ...ctx, logs: [...ctx.logs, privateLine(msg)] };
}

const namesOf = (ctx: ExecCtx, cards: string[]): string => cards.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・');

/**
 * 🆕2026-12-28＝原文「**見る**」のログ＝共有ログは枚数だけ・札名は**見た本人だけ**の行へ（「公開する」は `logRevealed`）。
 * @param where 「デッキの上からN枚」など。`viewer:'opponent'`＝見るのが対戦相手（「対戦相手は自分のデッキを見て」）＝
 *   自分だけの行は効果を解決している側の画面に出るので、名前は書かない（相手には選択画面が出る）。
 */
export function logLooked(ctx: ExecCtx, where: string, cards: string[], o: { note?: string; viewer?: 'self' | 'opponent' } = {}): ExecCtx {
  const shared = addLog(ctx, `${where}を見る${o.note ?? ''}`);
  return cards.length === 0 || o.viewer === 'opponent' ? shared : addPrivateLog(shared, `${where}を見た：${namesOf(ctx, cards)}`);
}

/** 🆕2026-12-28＝原文「**公開する**」のログ＝両者に札名が見える。以降のログでも名前を出してよい（`logCardLabel`）。 */
export function logRevealed(ctx: ExecCtx, where: string, cards: string[]): ExecCtx {
  return { ...addLog(ctx, `${where}を公開：${namesOf(ctx, cards)}`), publiclyRevealedCards: [...(ctx.publiclyRevealedCards ?? []), ...cards] };
}

// 任意コストが支払えるかチェック（色の一致を検証）
// コストスロットは「青」「無」のほか、選択肢を表す「青|黒」（青か黒のいずれか1エナ）形式を許容する。
export const costSlotIsAny = (slot: string): boolean => slot.split('|').some(c => c === '無');
export const energyMatchesCostSlot = (color: string, slot: string): boolean =>
  slot.split('|').some(c => color.includes(c));
/** 【マルチエナ】＝好きな色1つのエナとして支払える。 */
const WILD_ENA_COLOR = '白赤青緑黒';
/** そのエナがコストの支払いで出せる色（公式FAQ `WX26-P2-063`・`WXDi-P10-041`）。🔴2026-12-24＝任意コストだけは印刷色しか見ず、【マルチエナ】で《色》を払えなかった。 */
export const enaCostColor = (card: CardData | undefined): string =>
  !card ? '無' : (card.multiEna ?? hasPrintedMultiEna(card)) ? WILD_ENA_COLOR : (card.Color || '無');
/**
 * 選んだエナ（出せる色）をコストの枠へ過不足なく割り当てる。戻り値＝エナごとの枠の位置。割り当てられなければ null。
 * 🔴多色のエナがあるので先着順では決められない（「白赤」を《白》に使うと残りの「白」が《赤》を払えない）。
 */
export function assignEnergyToSlots(colors: readonly string[], slots: readonly string[]): number[] | null {
  if (colors.length !== slots.length) return null;
  const at: number[] = colors.map(() => -1);
  const place = (e: number, seen: Set<number>): boolean => slots.some((slot, i) => {
    if (seen.has(i) || !(costSlotIsAny(slot) || energyMatchesCostSlot(colors[e], slot))) return false;
    seen.add(i);
    const holder = at.indexOf(i);
    if (holder >= 0 && !place(holder, seen)) return false;
    at[e] = i;
    return true;
  });
  for (let e = 0; e < colors.length; e++) if (!place(e, new Set())) return null;
  return at;
}
/** コストスロットを表示用に整形（"青|黒" → "《青》か《黒》"） */
export const formatCostSlot = (slot: string): string => slot.split('|').map(c => `《${c}》`).join('か');

/**
 * 任意コストを満たすエナカード（instanceId）を実際に選び出す。支払えなければ null。
 * ⚠**「支払えるか」と「何で払うか」は必ずこの1本から出すこと**（タスク12(cii)）。
 *   判定と選出を別々に書くと「available なのに払えない／払えるのに available でない」がすれ違う。
 *   CPU 自動応答はこの戻り値をそのまま `resumeOpponentPayOptional`／`resumeOptionalCost` へ渡す。
 */
export function selectOptionalCostEnergy(
  costColors: string[], state: PlayerState, cardMap: Map<string, CardData>, turnPhase?: string,
): string[] | null {
  // 🔴「エナコストを支払えない」「無色のカードでエナコストを支払えない」もここで見る（旧＝`state.energy` をそのまま使い、効果の途中の支払いには効かなかった）。
  const energy = payableEnergy(state, cardMap, turnPhase);
  // 色つきの枠を先に割り当てる（【マルチエナ】は最後に使う）。残りの《無》はエナの並び順に取る。
  const colored = costColors.filter(c => !costSlotIsAny(c));
  const colorOf = (n: string) => enaCostColor(cardOf(cardMap, n));
  const pool = [...energy].map((n, i) => ({ n, i, wild: colorOf(n) === WILD_ENA_COLOR ? 1 : 0 })).sort((x, y) => x.wild - y.wild || x.i - y.i).map(x => x.n);
  const takenBy: number[] = colored.map(() => -1); // 枠 → pool の位置
  const place = (slot: number, seen: Set<number>): boolean => pool.some((n, i) => {
    if (seen.has(i) || !energyMatchesCostSlot(colorOf(n), colored[slot])) return false;
    seen.add(i);
    const holder = takenBy.indexOf(i);
    if (holder >= 0 && !place(holder, seen)) return false;
    takenBy[slot] = i;
    return true;
  });
  for (let k = 0; k < colored.length; k++) if (!place(k, new Set())) return null;
  const picked = takenBy.map(i => pool[i]);
  const rest = energy.filter(n => !picked.includes(n));
  const anyCount = costColors.length - colored.length;
  return rest.length >= anyCount ? [...picked, ...rest.slice(0, anyCount)] : null;
}

export function canPayOptionalCost(costColors: string[], state: PlayerState, cardMap: Map<string, CardData>, turnPhase?: string): boolean {
  return selectOptionalCostEnergy(costColors, state, cardMap, turnPhase) !== null;
}

/** 選んだエナでそのコストを払えるか（払えるならエナごとの枠の位置）。画面の確定ボタンと解決側の検算が同じこれを見る。 */
export function optionalCostSlotsOf(
  costColors: readonly string[], energyNums: readonly string[], state: PlayerState, cardMap: Map<string, CardData>, turnPhase?: string,
): number[] | null {
  if (energyNums.length > 0 && isEnergyPayBlocked(state, turnPhase)) return null;
  if (energyNums.some(n => isColorlessPayBanned(state, cardOf(cardMap, n)))) return null;
  return assignEnergyToSlots(energyNums.map(n => enaCostColor(cardOf(cardMap, n))), costColors);
}

/**
 * 🆕§5.3 `O-527`（2026-09-16）＝**「原文の行動が起きなかった」を後段へ伝える `done`**。
 * `execSequence` は直後の「そうした場合」（`CONDITIONAL{IS_MY_TURN}`）を消費する。
 * 🔑`lastProcessedCards` で空振りを判定できない STUB（成功しても記録しない＝`TRAP_OP` 等）のための印。
 * ⚠**本当に何もしなかった経路だけ**で使う（部分的に成功した経路で立てると正しい後続を殺す）。
 */
export function doneFailed(ctx: ExecCtx): ExecResult {
  return { ...done(ctx), didItFailed: true } as ExecResult;
}

/** 🆕2026-12-22＝後で解決する効果（「次の〜のターン終了時、〜」など）を予約するときに残す発動元。 */
export function reservationSource(ctx: ExecCtx): { sourceCardNum?: string; sourceEffectId?: string } {
  return { ...(ctx.sourceCardNum ? { sourceCardNum: ctx.sourceCardNum } : {}), ...(ctx.sourceEffectId ? { sourceEffectId: ctx.sourceEffectId } : {}) };
}

/** 予約した効果を解決するときの発動元（`reservationSource` の対）。 */
export function reservedSource(ctx: ExecCtx, r: { sourceCardNum?: string; sourceEffectId?: string }): Partial<ExecCtx> {
  if (!r.sourceCardNum) return {};
  return { sourceCardNum: r.sourceCardNum,
    ...(r.sourceEffectId ? { sourceEffectId: r.sourceEffectId, abilitySource: { cardNum: r.sourceCardNum, effectId: r.sourceEffectId, asSource: true } } : { sourceEffectId: ctx.sourceEffectId }) };
}

/**
 * 🆕2026-12-22＝「対戦相手の手札を見て、〜を捨てさせる」で**捨てさせる札が無くても手札は見せる**。
 * 🔴旧＝候補が無いと画面を出さずに終わった＝見られるはずの手札が見られなかった（探す・見て選ぶの「候補0」と同じ形）。
 */
export function showOppHand(ctx: ExecCtx): ExecResult {
  const cards = ctx.otherState.hand;
  const next = { ...ctx, lastProcessedCards: [] };
  return cards.length === 0 ? done(next) : needsInteraction(logLooked(next, `対戦相手の手札${cards.length}枚`, cards), { type: 'REVEAL_CARDS', cards, title: '対戦相手の手札' });
}

/** 🆕2026-12-22＝別のカードの能力を発動するときの ctx（`AbilitySource` の説明を参照）。 */
export function withAbilitySource(ctx: ExecCtx, src: AbilitySource): ExecCtx {
  return { ...ctx, abilitySource: src,
    ...(src.asSource ? { sourceCardNum: src.cardNum, sourceEffectId: src.effectId ?? ctx.sourceEffectId } : {}) };
}

/**
 * 🆕2026-12-22＝対話で止まった結果に**外側の残りの手順**をつなぐとき、止まったのが別カードの能力の途中なら、
 *   残りの手順の前で発動元を元へ戻す（戻さないと後続までそのカードの能力として表示・解決される）。
 */
export function restoreAbilitySource(result: ExecResult, ctx: ExecCtx, rest: EffectAction): EffectAction {
  const a = result.abilitySource, b = ctx.abilitySource;
  if (a?.cardNum === b?.cardNum && a?.effectId === b?.effectId) return rest;
  return { type: 'STUB', id: 'INTERNAL_RESTORE_ABILITY_SOURCE', restoreSource: {
    inner: rest, sourceCardNum: ctx.sourceCardNum, sourceEffectId: ctx.sourceEffectId, abilitySource: b,
  } } as unknown as EffectAction;
}

export function done(ctx: ExecCtx): ExecResult {
  // 🆕🔴**§5.6 `C-9` `R-45`（2026-09-17 ユーザー裁定）＝レゾナは場を離れたら必ずルリグデッキへ。**
  //   ここは engine の**全アクションの終端1箇所**＝場を離れる書き込み（約70箇所）を個別に直さずに済む。
  //   ⚠SEQUENCE の途中の `done` でも掛かるので「手札に戻してから手札を捨てる」型の連鎖も塞がる。
  //   ⚠正すだけ（`lrig_deck`/`lrig_trash`/`excluded` は走査しない）＝詳細は `enforceResonaZoneRule`。
  const ownerState = enforceResonaZoneRule(settleTrapUnder(ctx.ownerState), ctx.cardMap);
  const otherState = enforceResonaZoneRule(settleTrapUnder(ctx.otherState), ctx.cardMap);
  return { done: true, ownerState, otherState, logs: ctx.logs, forceEndTurn: ctx.forceEndTurn, zoneMoveBlocked: ctx.zoneMoveBlocked, lastProcessedCards: ctx.lastProcessedCards, lastProcessedCount: ctx.lastProcessedCount, lastLookTrashedCards: ctx.lastLookTrashedCards, storedTargetCards: ctx.storedTargetCards, autoTargetedCards: ctx.autoTargetedCards, fieldTrashCostCards: ctx.fieldTrashCostCards, trapActivated: ctx.trapActivated, trapSetOwners: ctx.trapSetOwners, abilitySource: ctx.abilitySource, lastAbilitySource: ctx.abilitySource ?? ctx.lastAbilitySource };
}

/**
 * 🆕🔴**「場に出す」対象選択に “選んでも出せない候補” の印を付ける**（§5.3 `O-534`・`R-48`①・2026-09-18）。
 *
 * 🔑**`needsInteraction`（＝対話を作る唯一の口）に置く理由**＝`SELECT_TARGET` / `SEARCH` を組み立てる地点は
 *   engine の各所に散っているので、**生成地点ごとに印を付けると必ず付け忘れが出る**。ここなら1本で覆える。
 * ⚠**候補からは外さない**＝原文が対象に取れる札は見せる（UI は「選べるが決定できない」で表現し、CPU は避ける）。
 * ⚠`handOrField` / `handOrEnergy`（場に出すとは限らない）には付けない＝**塞ぎすぎない側**に倒す。
 * ⚠**出す先の場の持ち主**は `thenAction.owner`（効果のコントローラー基準）＝`ctx.ownerState` が効果の実行者。
 */
export function unplaceableCardsFor(pending: PendingInteractionDef, ctx: ExecCtx): string[] {
  if (pending.type !== 'SELECT_TARGET' && pending.type !== 'SEARCH') return [];
  if (pending.thenAction?.type !== 'ADD_TO_FIELD') return [];
  if (pending.type === 'SEARCH' && (pending.handOrField || pending.handOrEnergy)) return [];
  const owner = (pending.thenAction as { owner?: string }).owner;
  const placing = owner === 'opponent' ? ctx.otherState : ctx.ownerState;
  const cands = pending.type === 'SELECT_TARGET' ? pending.candidates : pending.visibleCards;
  // 🆕2026-10-01 報告 131184e7＝**リミットを超えるシグニも「出せない」**（配置ゲートの `LIMIT_OVER` と同じ判定）。
  const opponent = owner === 'opponent' ? ctx.ownerState : ctx.otherState;
  const placingTurn = ctx.isOwnerTurn === undefined ? undefined : (owner === 'opponent' ? !ctx.isOwnerTurn : ctx.isOwnerTurn);
  const placingLimit = owner === 'opponent' ? ctx.lrigLimitOpponent : ctx.lrigLimitSelf;
  // 🆕§5.3 `O-543`＝「自分の効果によってシグニを場に出せない」（`blocked_actions:'PLACE_SIGNI'`）＝全候補が出せない。
  if ((placing.blocked_actions ?? []).includes('PLACE_SIGNI')) return [...cands];
  return cands.filter(n => !signiPlaceableByLevel(n, placing, withPlacingCardLevelOverride(ctx.cardMap, placing, n))
    || selfRestrictBlocksPlacement({ cardNum: n, placingState: placing, opponentState: opponent, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap })
    || !signiPlaceableByLimit({ cardId: n, placing, opponent, cardMap: withPlacingCardLevelOverride(ctx.cardMap, placing, n), effectsMap: ctx.effectsMap, isPlacingOwnerTurn: placingTurn, limit: placingLimit,
      ignoreRise: (pending.thenAction as { ignoreRise?: boolean }).ignoreRise }));
}

/** シグニゾーンへ置くときの支払い（「《無》×５を支払わないかぎり配置できない」）を済ませ、払ったらログに残す。 */
export function payZoneEntry(ctx: ExecCtx, owner: 'self' | 'opponent', zoneIndex: number): ExecCtx {
  const key = owner === 'opponent' ? 'otherState' : 'ownerState';
  const paid = resolveSigniZonePlacement(ctx[key], zoneIndex, ctx.cardMap);
  return paid.paidColorless > 0
    ? addLog({ ...ctx, [key]: paid.state }, `シグニゾーン${zoneIndex + 1}に配置するため《無》×${paid.paidColorless}を支払う`)
    : ctx;
}

export function needsInteraction(ctx: ExecCtx, pendingIn: PendingInteractionDef): ExecResult {
  const unplaceable = unplaceableCardsFor(pendingIn, ctx);
  let pending: PendingInteractionDef = unplaceable.length > 0
    ? { ...pendingIn, unplaceableCards: unplaceable } as PendingInteractionDef
    : pendingIn;
  if ('selectionConstraint' in pending && pending.selectionConstraint && !pending.selectionConstraint.levelsOf) {
    const shown = pending.type === 'SEARCH' ? pending.visibleCards : pending.type === 'SELECT_TARGET' ? pending.candidates : [];
    const levelsOf = Object.fromEntries(shown.flatMap(n => { const c = cardOf(ctx.cardMap, n); return c?.levelAliases?.length || c?.treatAs ? [[n, levelOptionsOf(c)]] : []; }));
    if (Object.keys(levelsOf).length > 0) pending = { ...pending, selectionConstraint: { ...pending.selectionConstraint, levelsOf } } as PendingInteractionDef;
  }
  // 🆕2026-12-21（公式FAQ `WXDi-P03-043`）＝効果で場に出すゾーンの選択も、相手の《ギロッポン》の正面が空いていればそこだけ。
  if ((pending.type === 'SELECT_ZONE' || (pending.type === 'SELECT_SIGNI_ZONE' && !pending.riseOnto)) && !pending.allowedZones && ctx.effectsMap) {
    const placing = pending.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
    const facing = pending.owner === 'opponent' ? ctx.ownerState : ctx.otherState;
    const placingTurn = pending.owner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);
    const forced = collectForcePlaceFrontZones(facing, placing, ctx.cardMap, ctx.effectsMap, !placingTurn);
    if (forced.size > 0) pending = { ...pending, allowedZones: [...forced].sort() };
  }
  // 🔴2026-12-26（公式FAQ `WX08-032`・`WXK03-005`）＝消えた／配置を禁止されたシグニゾーンは選べない。
  if ((pending.type === 'SELECT_ZONE' || (pending.type === 'SELECT_SIGNI_ZONE' && !pending.riseOnto))) {
    const placing = pending.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
    if (placing.signi_zone_blocks?.length) {
      const open = openSigniZones(placing, ctx.cardMap);
      const base = pending.allowedZones ?? [0, 1, 2];
      pending = { ...pending, allowedZones: base.filter(zi => open.includes(zi)) };
    }
  }
  if (pending.type === 'SELECT_VIRUS_ZONE') {
    const side = pending.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
    if (side.signi_zone_blocks?.some(b => b.erased)) pending = { ...pending, allowedZones: [0, 1, 2].filter(zi => !isSigniZoneErased(side, zi)) };
  }
  return { done: false, ownerState: ctx.ownerState, otherState: ctx.otherState, logs: ctx.logs, pending, lastProcessedCards: ctx.lastProcessedCards, lastProcessedCount: ctx.lastProcessedCount, lastLookTrashedCards: ctx.lastLookTrashedCards, storedTargetCards: ctx.storedTargetCards, fieldTrashCostCards: ctx.fieldTrashCostCards, trapActivated: ctx.trapActivated, trapSetOwners: ctx.trapSetOwners, abilitySource: ctx.abilitySource, lastAbilitySource: ctx.abilitySource ?? ctx.lastAbilitySource };
}

export function matchesFilter(
  card: CardData | undefined,
  filter: TargetFilter | undefined,
  effectivePower?: number,  // 実効パワー（未指定時はcard.Powerを使用）
  classOverride?: string,   // card_class_overridesによるクラス上書き
  allZoneClassOverrides?: Record<string, string>, // TREAT_AS_CLASS_ALL_ZONES: 全ゾーン適用
  effectiveLevel?: number,  // 実効レベル（temp_level_mods 適用済み。未指定時は card.Level を使用。LEVEL_MODIFY用）
): boolean {
  if (!card) return false;
  if (!filter) return true;
  // 🆕2026-12-28＝「レベル１のシグニとして扱ってもよい」スペル＝元の姿かシグニの姿のどちらかで全部の条件に当てる（同時に両方にはならない・公式FAQ）。
  if (card.treatAs) {
    const { treatAs, ...self } = card;
    return [self, treatAs].some(c => matchesFilter(c, filter, effectivePower, classOverride, allZoneClassOverrides, effectiveLevel));
  }
  // レベルを読む条件は、読んでよいレベルのどれかで満たせばよい（全部の条件を同じレベルで見る＝効果1つで読めるレベルは1つ）。
  if (card.levelAliases?.length && (effectiveLevel === undefined || card.levelAliasesOnField)
    && (filter.level !== undefined || filter.levelRange || filter.levelParity !== undefined)) {
    const { levelAliases, levelAliasesOnField: _f, ...self } = card;
    return [effectiveLevel ?? parseInt(card.Level ?? '', 10), ...levelAliases]
      .some(lv => matchesFilter(self, filter, effectivePower, classOverride, allZoneClassOverrides, lv));
  }
  // anyOf: 下位フィルタのいずれかに一致（OR）。他キーとは AND。空配列は「候補なし」＝false。
  if (filter.anyOf) {
    if (!filter.anyOf.some(sub => matchesFilter(card, sub, effectivePower, classOverride, allZoneClassOverrides, effectiveLevel))) return false;
  }
  if (filter.cardType) {
    // レゾナ・クラフトは「シグニの一種」（「レゾナ」はレゾナだけ＝非対称）。判定は `cardTypeMatches` の1本。
    if (!cardTypeMatches(card.Type, filter.cardType)) return false;
  }
  if (filter.excludeResona && card.Type?.includes('レゾナ')) return false;
  if (filter.color) {
    const colors = Array.isArray(filter.color) ? filter.color : [filter.color];
    if (!colors.some(c => card.Color?.includes(c))) return false;
  }
  if (filter.colorExclude) {
    const excl = Array.isArray(filter.colorExclude) ? filter.colorExclude : [filter.colorExclude];
    if (excl.some(c => card.Color?.includes(c))) return false;
  }
  if (filter.level !== undefined) {
    const lv = effectiveLevel ?? parseInt(card.Level ?? '', 10);
    const fl = filter.level;
    const okLv = (v: number) => typeof fl === 'number' ? v === fl
      : !((fl.min !== undefined && v < fl.min) || (fl.max !== undefined && v > fl.max));
    if (!okLv(lv)) return false;
  }
  if (filter.levelParity !== undefined) {
    const lv = effectiveLevel ?? parseInt(card.Level ?? '', 10);
    if (isNaN(lv)) return false;
    if (filter.levelParity === 'even' && lv % 2 !== 0) return false;
    if (filter.levelParity === 'odd'  && lv % 2 !== 1) return false;
  }
  // 《クロスアイコン》を持つ（EffectText が《クロスアイコン》で始まる。cardHasCrossIcon と同基準・循環import回避のため inline）
  if (filter.hasCrossIcon && !(card.EffectText?.startsWith('《クロスアイコン》'))) return false;
  // 《ライズアイコン》を持つ（判定は `utils/riseIcon.ts`）
  if (filter.hasRiseIcon && !hasRiseIcon(card)) return false;
  // 《ライズアイコン》を持たない（hasRiseIcon の否定）
  if (filter.noRiseIcon && hasRiseIcon(card)) return false;
  // 🆕《リコレクトアイコン》を持たない（`noRiseIcon` と同じ印字判定の近似）。
  if (filter.noRecollectIcon && (card.EffectText?.includes('《リコレクトアイコン》'))) return false;
  // 【　　】アイコンを持たない（`WXDi-P07-041-E2`）＝ライズ・ハーモニー・レゾナのどれでもない（`PR-470B` は選べる）。
  if (filter.noDeployConditionIcon && hasFrameIcon(card)) return false;
  if (filter.story) {
    const stories = Array.isArray(filter.story) ? filter.story : [filter.story];
    // card_class_overridesによるクラス上書き、次にTREAT_AS_CLASS_ALL_ZONESオーバーライドを考慮
    const effectiveClass = classOverride ?? allZoneClassOverrides?.[card.CardNum ?? ''] ?? card.CardClass ?? '';
    if (!stories.some(s => cardClassMatches(effectiveClass, s))) return false;
  }
  if (filter.cardClass) {
    const classes = Array.isArray(filter.cardClass) ? filter.cardClass : [filter.cardClass];
    const effectiveClass = classOverride ?? allZoneClassOverrides?.[card.CardNum ?? ''] ?? card.CardClass ?? '';
    if (!classes.some(c => cardClassMatches(effectiveClass, c))) return false;
  }
  if (filter.cardClassExclude) {
    const exClasses = Array.isArray(filter.cardClassExclude) ? filter.cardClassExclude : [filter.cardClassExclude];
    const effectiveClass = classOverride ?? allZoneClassOverrides?.[card.CardNum ?? ''] ?? card.CardClass ?? '';
    if (exClasses.some(c => effectiveClass.includes(c))) return false;
  }
  // 🔴2026-10-24＝**カード名は全角・半角を揃えて比べる**（NFKC）。名前は原文から取るので全角（《羅星　人生さんＲ》）、カードデータは
  //   表記ゆれの統合（2026-10-23）で半角に揃った本体がある（「羅星　人生さんR」）＝「《X》がある場合」が永久に成立しなかった（4効果）。
  if (filter.cardName && !(card.CardName ?? '').normalize('NFKC').includes(filter.cardName.normalize('NFKC'))) return false;
  if (filter.cardNames && !filter.cardNames.some(n => sameCardName(n, card.CardName))) return false;
  if (filter.excludeCardName && sameCardName(filter.excludeCardName, card.CardName)) return false;
  // 🆕§5.3 `O-459`（2026-09-16）＝「【チーム】を持つシグニ」（`WXDi-P16-094-E1`）。
  // 🔴**シグニの【チーム】は CSV の `Team` 列ではなく能力の見出し**（`【チーム自】`／`【チーム常】`…）に入っている
  //   （実測＝シグニ3,763枚で `Team` 列が埋まっているのは 0枚）。本文中の言及「【チーム】を持つ」は見出しではないので拾わない。
  if (filter.hasTeam && !/【チーム[自常起出]】/.test(card.EffectText ?? '')) return false;
  if (filter.cardNum && card.CardNum !== filter.cardNum) return false;
  if (filter.powerRange) {
    // CONTINUOUS効果・temp_power_mods適用済みの実効パワーを優先して使用する
    // Power「∞」はInfinity扱い（parseIntだとNaNになり「パワーX以下」フィルタを誤って通過してしまう）
    const basePw = card.Power === '∞' ? Infinity : parseInt(card.Power ?? '', 10);
    const pw = effectivePower !== undefined ? Math.max(0, effectivePower) : basePw;
    if (isNaN(pw)) return false; // Power「-」等の非数値はパワー条件を満たさない
    if (filter.powerRange.min !== undefined && pw < filter.powerRange.min) return false;
    if (filter.powerRange.max !== undefined && pw > filter.powerRange.max) return false;
  }
  if (filter.levelRange) {
    const lv = effectiveLevel ?? parseInt(card.Level ?? '', 10);
    if (filter.levelRange.min !== undefined && lv < filter.levelRange.min) return false;
    if (filter.levelRange.max !== undefined && lv > filter.levelRange.max) return false;
  }
  if (filter.hasGuard !== undefined) {
    // Guard列は '1'/'0' 形式（空文字判定だと全カードがガード持ち扱いになる）
    const hasGuard = card.Guard === '1';
    if (filter.hasGuard !== hasGuard) return false;
  }
  if (filter.noGuard && card.Guard === '1') return false;
  // 「能力を持たないシグニ」（§5d パターンA・14効果）。判定は hasNoAbility と同基準＝
  //   ①解析済み効果が1件でもあれば能力あり ②0件は根拠にならないので原文で判定（CSV は素のシグニを `-` で持つ）。
  // ⚠場のシグニの `abilities_removed`（効果で能力を失った）は state が要るので fieldCandidates 側で加算する。
  if (filter.noAbilities !== undefined) {
    const blankTxt = (s?: string) => { const t = (s ?? '').trim(); return t === '' || t === '-'; };
    const noAb = (card.effects?.length ?? 0) === 0 && blankTxt(card.EffectText) && blankTxt(card.BurstText) && card.gainedLifeBurstAt === undefined;
    if (filter.noAbilities !== noAb) return false;
  }
  if (filter.nonColorless) {
    const col = card.Color ?? '';
    // 無色のColorはデータ上「無」（36枚）。空/「無色」表記も保険で除外する。
    if (col === '' || col === '無' || col === '無色') return false;
  }
  if (filter.isDisona && (card.Story ?? '') !== 'Dissona') return false;
  if (filter.levelParity) {
    const lvP = effectiveLevel ?? parseInt(card.Level ?? '', 10);
    if (isNaN(lvP)) return false;
    if (filter.levelParity === 'odd' && lvP % 2 !== 1) return false;
    if (filter.levelParity === 'even' && lvP % 2 !== 0) return false;
  }
  if (filter.hasIcon !== undefined && !cardHasAbilityIcon(card, filter.hasIcon)) return false;
  if (filter.hasLifeBurst !== undefined) {
    const hasLB = (!!card.BurstText && card.BurstText !== '-') || card.gainedLifeBurstAt !== undefined;   // 効果で得た【ライフバースト】も「持つ」（公式FAQ WX02-002）
    if (filter.hasLifeBurst !== hasLB) return false;
  }
  // 🆕限定条件（`Restriction` 列＝「ユヅキ限定」等）にこの語を含むか（`SP15-001-E1`）。
  // ⚠**`restrictionMatchesCenterLrig` は動的形**＝`resolveDynamicFilter` がここへ解決してから来る。
  if (filter.restrictionContains !== undefined) {
    if (!(card.Restriction ?? '').includes(filter.restrictionContains)) return false;
  }
  if (filter.costMax !== undefined || filter.costMin !== undefined) {
    // 使用コストの合計（《色×N》の合計、コインは除く）
    let total = 0;
    for (const m of (card.Cost ?? '').matchAll(/《([^》]+)》×([０-９\d]+)/g)) {
      if (m[1] === 'コイン') continue;
      const n = parseInt(m[2].replace(/[０-９]/g, d => String('０１２３４５６７８９'.indexOf(d))), 10);
      if (!isNaN(n)) total += n;
    }
    if (filter.costMax !== undefined && total > filter.costMax) return false;
    if (filter.costMin !== undefined && total < filter.costMin) return false;
  }
  if (filter.keyword) {
    // 【キーワード能力】を持つカードの判定（フィールド全体の付与効果は考慮しない印字ベース近似）
    if (filter.keyword === 'マルチエナ') {
      // `multiEna`＝エナ全体へ与える・失わせる効果を当てた今の状態（`engine/enaMulti.ts`・盤面のカード表に載る）。
      if (!(card.multiEna ?? hasPrintedMultiEna(card))) return false;
    } else {
      const txt = card.EffectText ?? '';
      const kws = Array.isArray(filter.keyword) ? filter.keyword : [filter.keyword];
      // いずれかのキーワードを持てばマッチ（OR）。【ランサー（条件）】等の括弧付き変種も含める（公式ルール）。
      // ⚠**綴りズレ（全角Ｓ／半角S）を吸収する**（§6.4 O-28）＝ここは**原文照合**なので
      //   原文の全角【Ｓランサー】が正、`GRANT_KEYWORD.keyword`（state 照合）は半角が正、と**軸ごとに正が逆**。
      //   どちらの綴りで書かれていても当たるように `textHasKeyword` を通す。
      const hasAny = kws.some(kw =>
        textHasKeyword(txt, `【${kw}】`) || textHasKeyword(txt, `《${kw}》`) || textHasKeyword(txt, `【${kw}（`));
      if (!hasAny) return false;
    }
  }
  return true;
}



/**
 * 混合手札捨てコスト（discardGroups）の充足判定:
 * 選択されたカードを全グループの必要枚数に過不足なく割当できるか（バックトラック。コストは数枚規模が前提）。
 */
export function canSatisfyDiscardGroups(
  cards: (CardData | undefined)[],
  groups: { count: number; filter?: TargetFilter }[],
): boolean {
  const slots: (TargetFilter | undefined)[] = [];
  for (const g of groups) for (let i = 0; i < g.count; i++) slots.push(g.filter);
  if (cards.length !== slots.length) return false;
  const used = new Array<boolean>(cards.length).fill(false);
  const assign = (slot: number): boolean => {
    if (slot === slots.length) return true;
    for (let i = 0; i < cards.length; i++) {
      if (used[i] || !matchesFilter(cards[i], slots[slot])) continue;
      used[i] = true;
      if (assign(slot + 1)) return true;
      used[i] = false;
    }
    return false;
  };
  return assign(0);
}

/**
 * インスタンスID（CardNum#N）からCardNumを取り出す。
 * #N がない場合はそのまま返す（後方互換）。
 */
/**
 * 🆕**§5.3 `O-240`（2026-09-04）＝「あなたのすべての領域にある《トラップアイコン》を持たない〈filter〉の
 * カードは《トラップアイコン》「…」を得る」**（`WXEX2-66-E1`）の付与を1本に集める funnel。
 *
 * 🔴**【ライフバースト】側だけが実装されていた**（`GRANT_ALL_ZONE_LIFEBURST` ＋ `allZoneBurst.ts`）＝
 *   トラップ側は付与そのものが無く、`WXEX2-66-E1` は無言 no-op だった。
 * 🔑**「トラップ能力を持つか」と「発動する能力」は必ず対で解決する**＝片方だけを付与側にすると
 *   「候補には出るのに発動しない」／「発動はするが候補に出ない」の無言のズレになる。
 * ⚠**原文は「持た**ない**カードは」**＝native の `TRAP_ICON` を持つカードには付与しない（上書きしない）。
 */
export function allZoneTrapGrantOf(state: PlayerState, effectsMap?: Map<string, CardEffect[]>): StubAction | null {
  if (!effectsMap) return null;
  const hosts: string[] = [];
  for (const stack of fieldSigniStacks(state)) { const top = stack?.at(-1); if (top) hosts.push(top); }
  for (const top of [state.field.lrig.at(-1), (state.field.assist_lrig_l ?? []).at(-1), (state.field.assist_lrig_r ?? []).at(-1)]) {
    if (top) hosts.push(top);
  }
  for (const num of hosts) {
    for (const eff of effectsMap.get(num) ?? []) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as StubAction;
      if (act.type === 'STUB' && act.id === 'GRANT_ALL_ZONE_TRAP_ICON') return act;
    }
  }
  return null;
}

/**
 * カードの【トラップ】能力（`TRAP_ICON` 効果）を返す。native が無ければ `O-240` の全領域付与を見る。
 * ⚠**トラップ発動の入口は engine に4本ある**（`ACTIVATE_TRAP` / `trapOp:'activate'` / `gain_trap_ability` /
 *   `hasTrapAbilityCard`）＝**必ずこの1本を通す**（写経すると付与が効く経路と効かない経路が割れる）。
 */
export function trapIconEffectOf(cardNum: string, ctx: ExecCtx): CardEffect | null {
  const cd = cardOf(ctx.cardMap, cardNum);
  // 🆕2026-12-23（報告 26044bca）＝効果データは `liveEffectsOf` の1本（effectsMap → card.effects → 原文の読み直し）。
  //   旧＝effectsMap を見ない＝カードに効果を載せていない経路では原文の読み直しになり、手書きの定義が効かなかった。
  const native = liveEffectsOf(ctx, cardNum).find(e => e.effectType === 'TRAP_ICON');
  if (native) return native;
  const grant = allZoneTrapGrantOf(ctx.ownerState, ctx.effectsMap);
  if (!grant) return null;
  if (grant.trapGrantFilter && !matchesFilter(cd, grant.trapGrantFilter)) return null;
  if (!grant.trapGrantAction) return null;
  return {
    effectId: `${getCardNum(cardNum)}-GRANTED-TRAP`, effectType: 'TRAP_ICON',
    timing: ['ON_TRAP_ACTIVATE'], action: grant.trapGrantAction,
    duration: 'INSTANT', mandatory: true,
  } as CardEffect;
}


/** カードの `Color`（多色は「赤緑」のように連結）を1色ずつの配列へ割る。色が1つも無ければ undefined。 */
/**
 * 「〜と共通する色」の比較に使う色（1色ずつ）。🔴2026-12-04＝**無色は色ではない**＝「無」を返さない
 * （公式FAQ `WX06-015`＝無色のルリグ（《虚無の閻魔　ウリス》）のとき、無色のスペルは「共通する色を持つ」に当たらない）。
 * 効果元・下のカード・支払ったカードとの比較は前から有色だけを見ていた＝ルリグ側だけ「無」を色として数えていた。
 */
export function splitCardColors(color: string | undefined): string[] | undefined {
  const cols = [...(color ?? '')].filter(c => '白赤青緑黒'.includes(c));
  return cols.length > 0 ? cols : undefined;
}
/**
 * 🆕2026-12-06（§5.8 `WX19-024`）＝**個体のカード表を引く**＝個体番号（`WX..#3`）に上書きがあればそれ、無ければ元のカード。
 *   🔴旧＝`cardOf(cardMap, id)` が約1,000か所＝個体ごとの上書き（変身・《ウラヌス》の白・《サーバント》の＜精元＞・
 *     レベル参照の別名・《レゾネーター》の写し）が**そこでは全部見えなかった**。
 */
/** 【ウィルス】増減の印の個数（`true` は旧形＝1つ）。 */
export function virusJustCount(v: boolean | number | null | undefined): number { return typeof v === 'number' ? v : v ? 1 : 0; }
/** 【ウィルス】増減の印に k 個を足す（同じ解決の中で複数回動いたぶんを数える）。 */
export function addVirusJust(v: boolean | number | null | undefined, k: number): number { return virusJustCount(v) + k; }
export function cardOf<V>(cardMap: Map<string, V>, id: string): V | undefined {
  return cardMap.get(id) ?? cardMap.get(getCardNum(id));
}
export function getCardNum(id: string): string {
  const h = id.indexOf('#');
  return h > 0 ? id.slice(0, h) : id;
}

/**
 * 原文語彙「能力を持たない（シグニ）」の**唯一の判定**（タスク12(xcv)）。
 *
 * ⚠🔴**CSV は素のシグニ（能力なし）を空文字ではなく `-` で持つ**（実測158枚・空文字は0枚）。
 *   したがって `!!card.EffectText` / `!!card.EffectText?.trim()` 系の判定は**1枚も「能力なし」に当たらない**＝
 *   その分岐は永久に不発になる。判定を増やすときは必ずこの関数を使うこと（`costs.ts` も同じ関数を参照している）。
 *
 * `holder` を渡すと `abilities_removed`（効果でこのターン能力を消されたシグニ）も「能力を持たない」に数える。
 * ⚠CONTINUOUS の `REMOVE_ABILITIES`（「凍結状態のシグニは能力を失う」等）は `effectsMap` と両プレイヤー状態が
 *   要る（`collectRemovedAbilities`）ため**ここでは見ない**＝数え漏らす側＝「能力あり」に倒れる（安全側）。
 *
 * ⚠**「JSON の effects が0件＝能力なし」と読んではいけない**（旧 `LAST_PROCESSED_HAS_NO_ABILITIES` の実装）。
 *   実測すると原文判定159枚に対し effects 判定は211枚で、差の**52枚はすべてマルチエナ持ち**
 *   （原文が「（エナコストを支払う際、このカードは青か緑１つとして支払える）」だけ＝parser が効果を作らない）。
 *   マルチエナは常時能力なので**能力あり**が正＝0件を根拠にすると過剰発火する。
 *   **1件以上あれば能力あり**（＝片側だけが根拠になる非対称な判定）という向きでだけ使う。
 */
// 🆕2026-12-06＝`isAbilityKeywordGrant`／`hasGainedAbility` は `grantedStore.ts` へ移した（effectEngine からも使うため・循環回避）。
export { isAbilityKeywordGrant, hasGainedAbility } from './grantedStore';
import { hasGainedAbility, isAbilityKeywordGrant } from './grantedStore';
import { acAll } from './effectConditions';

export function hasNoAbility(
  cardNum: string,
  cardMap: Map<string, CardData>,
  holder?: Pick<PlayerState, 'abilities_removed' | 'keyword_grants' | 'keyword_grants_until_opp_turn' | 'granted_effects' | 'granted_effects_until_opp_turn'>
    & Partial<Pick<PlayerState, 'abilities_removed_info' | 'ability_stamps'>>,
  effects?: CardEffect[],
): boolean {
  // 能力を失っている＝印刷の能力は無い（🆕2026-12-06＝失った後に得た能力があれば「能力を持つ」）。
  // 🆕2026-12-26（公式FAQ `WXEX1-11`）＝「すべての領域にある…カードは【ライフバースト】を持つ」で得たものも能力。能力を失った後に出た効果なら残る。
  const burstAt = cardOf(cardMap, cardNum)?.gainedLifeBurstAt;
  if (holder?.abilities_removed?.includes(cardNum) && losesEveryPrinted(perCardLossOf(holder, cardNum), effects ?? cardOf(cardMap, cardNum)?.effects)) {
    return !hasGainedAbility(cardNum, holder) && !(burstAt !== undefined && grantSurvives(perCardLossOf(holder, cardNum), burstAt));
  }
  if (burstAt !== undefined) return false;
  // 🆕2026-12-06（§5.8 `WX14-023-E3`・公式FAQ⑤）＝**他のカードの効果で得た能力も「能力を持つ」**。
  //   🔴旧＝印刷の能力だけで判定＝能力を得たバニラも「能力を持たない」になっていた。
  if (hasGainedAbility(cardNum, holder)) return false;
  const card = cardOf(cardMap, cardNum);
  if (!card) return false;
  // ① 解析済み効果が1件でもあれば**明確に能力あり**（呼び出し側が effectsMap を持つならそれを優先）
  const effs = effects ?? card.effects;
  if (effs && effs.length > 0) return false;
  // ② 効果0件は「能力なし」の**根拠にならない**（下のコメント参照）＝原文で判定する
  const blank = (s?: string) => { const t = (s ?? '').trim(); return t === '' || t === '-'; };
  return blank(card.EffectText) && blank(card.BurstText);
}

// カード（instanceId/cardNum）を両プレイヤーの場から探し、所属 state とゾーン index を返す。
// LAST_PROCESSED_MATCHES のゾーン状態フィルタ（hasCharm 等）が直前対象のゾーンを引くのに使う。
function findFieldZoneState(cn: string, ctx: ExecCtx): { state: PlayerState; zoneIdx: number } | null {
  for (const s of [ctx.ownerState, ctx.otherState]) {
    const zoneIdx = s.field.signi.findIndex(stack => stack && stack.length > 0 && stack[stack.length - 1] === cn);
    if (zoneIdx >= 0) return { state: s, zoneIdx };
  }
  return null;
}

// ─── 【ビート】化の共通ヘルパ（MAKE_BEAT 正規化）──────────────────────────
// カードを beat_zone へ加え、beat_became_just に積む（ON_BECOME_BEAT 発火用）。**配置のみ**を担い、
// 元の場所（場/トラッシュ/デッキ等）からの除去は呼び出し側が行う。従来は5箇所で
// `beat_zone:[...], beat_became_just:[...]` をコピペしていたのを集約（payBeatSigniCost/
// payBeatSigniFromTrashCost/INTERNAL_MOVE_TO_BEAT/TRASH_SIGNI_TO_BEAT/ADD_TO_BEAT）。
export function addToBeatZone(state: PlayerState, cards: string[]): PlayerState {
  if (cards.length === 0) return state;
  return {
    ...state,
    field: { ...state.field, beat_zone: [...(state.field.beat_zone ?? []), ...cards] },
    beat_became_just: [...(state.beat_became_just ?? []), ...cards],
  };
}

// ─── 【ビート】コスト支払い（cost.beat_signi）───────────────────────────────
// 「シグニを【ビート】にする」コストを支払う＝対象シグニを場から beat_zone へ移し beat_became_just に積む
//（ON_BECOME_BEAT 発火用）。🆕**対象の意味（このシグニ／他の／裸／同名除外）は JSON payload だけを読む**
//（`O-60` 第73バッチで原文 regex を撤去。数値形は「自身以外を N 体」の後方互換）。
// **近似：「他の」シグニはレベルが低い順に自動選択**（プレイヤー選択は未実装）。
// 【ビート】コストの構造を解析（UIのプレイヤー選択／payBeatSigniCost の自動近似の双方が参照）。
// includeSelf=自身も【ビート】に／otherPart=「他の/任意」で選ぶ枚数／eligibleOtherZones=その選択候補ゾーン。
export function beatSigniCostCount(cost: BeatSigniCost | undefined): number {
  return typeof cost === 'number' ? cost : (cost?.count ?? 0);
}

export function analyzeBeatSigniCost(
  state: PlayerState,
  sourceCardNum: string,
  cardMap: Map<string, CardData>,
  cost: BeatSigniCost,
): { includeSelf: boolean; selfZone: number; otherPart: number; eligibleOtherZones: number[] } {
  const srcNum = getCardNum(sourceCardNum);
  const sourceCard = cardMap.get(srcNum);
  const count = beatSigniCostCount(cost);
  // 🆕**§5.3 `O-60` 第73バッチ（2026-09-05）＝対象の意味は payload だけを読む（原文は読まない）。**
  // 🔴旧実装は `sourceCard.EffectText`（**カード全文**）に `/このシグニ(を|と他のシグニN体)…【ビート】に/`
  //   を当てて `includeSelf` を決めていた＝①同じカードの別能力の文に当たりうる
  //   ②「シグニ１体を【ビート】にする」（裸の形）はどの分岐にも当たらず、**自身が無条件で候補外**
  //   になっていた。⚠live の唯一の標本 `WDK14-001-E2` は**ルリグ**でシグニゾーンに居ないため実害は
  //   まだ出ていない（効果元がシグニの同型が来た日に過小実行になる）＝payload で先に塞いだ。
  // ⚠数値形（`beat_signi: N`）は後方互換＝**自身以外を N 体**（旧既定と同じ）。
  const spec = typeof cost === 'object' ? cost : undefined;
  const includeSelf = spec?.includeSelf ?? false;
  const otherPart = spec?.otherCount ?? (includeSelf ? 0 : Math.max(1, count));
  const selfEligible = spec?.selfEligible ?? false;
  // `excludeSelf` はインスタンス1体ではなく「効果元と同じカード名」を除外する。
  // 原文が効果元自身のカード名を《〜》以外と印字する文型なので、同名の別コピーも支払えない。
  const excludedName = spec?.excludeSelf ? sourceCard?.CardName : undefined;
  const signi = state.field.signi;
  // 🔴2026-12-27＝効果元そのものを先に探す（旧＝左にいる同名の別の1体を「このシグニ」として【ビート】にした）。
  const exactZone = signi.findIndex(s => s?.at(-1) === sourceCardNum);
  const selfZone = exactZone >= 0 ? exactZone : signi.findIndex(s => getCardNum(s?.at(-1) ?? '') === srcNum && (s?.length ?? 0) > 0);
  const eligibleOtherZones = signi
    .map((s, zi) => ({ zi, cn: s?.at(-1) }))
    .filter(z => z.cn && (selfEligible || z.zi !== selfZone)
      && (!excludedName || cardOf(cardMap, z.cn)?.CardName !== excludedName))
    .map(z => z.zi);
  return { includeSelf, selfZone, otherPart, eligibleOtherZones };
}

// 返り値 ok=false は対象不足で支払い不能（呼び出し側で発動を無効化する）。
// selectedOtherZones を渡すとプレイヤー選択（ゾーン番号）でそのシグニを beat に。省略時はレベル低い順の自動近似。
export function payBeatSigniCost(
  state: PlayerState,
  sourceCardNum: string,
  cardMap: Map<string, CardData>,
  cost: BeatSigniCost,
  selectedOtherZones?: number[],
): { state: PlayerState; moved: string[]; ok: boolean; log: string } {
  const { includeSelf, selfZone, otherPart, eligibleOtherZones } =
    analyzeBeatSigniCost(state, sourceCardNum, cardMap, cost);

  const signi = [...state.field.signi] as (string[] | null)[];
  const moved: string[] = [];
  const movedZones = new Set<number>();

  // 自身を含む
  if (includeSelf && selfZone >= 0) { moved.push(signi[selfZone]!.at(-1)!); movedZones.add(selfZone); }

  // 「他の」候補＝場のシグニ（自身ゾーンは除外）。プレイヤー選択（selectedOtherZones）があればそれを、
  // なければレベル低い順の自動近似で otherPart 枚選ぶ。
  const otherCandZones = signi
    .map((s, zi) => ({ zi, cn: s?.at(-1) }))
    .filter(z => z.cn && !movedZones.has(z.zi) && eligibleOtherZones.includes(z.zi));
  const chosenZones: number[] = (selectedOtherZones && selectedOtherZones.length > 0)
    ? selectedOtherZones.filter(zi => otherCandZones.some(z => z.zi === zi)).slice(0, otherPart)
    : otherCandZones
        .slice()
        .sort((a, b) => (parseInt(cardOf(cardMap, a.cn!)?.Level ?? '0', 10) || 0) - (parseInt(cardOf(cardMap, b.cn!)?.Level ?? '0', 10) || 0))
        .slice(0, otherPart)
        .map(z => z.zi);
  for (const zi of chosenZones) { moved.push(signi[zi]!.at(-1)!); movedZones.add(zi); }

  // 支払い不能判定：自身を含むのに自身が場にいない／「他の」が必要数に満たない
  // ⚠**`selfEligible`（裸の「シグニN体」）では自身も「N体」の1体として数える**＝
  //   ここで自身ゾーンを一律に引くと、自身を選んだときだけ支払い不能へ落ちる（第73バッチで実測）。
  const gotOthers = movedZones.size - (includeSelf && selfZone >= 0 ? 1 : 0);
  if ((includeSelf && selfZone < 0) || gotOthers < otherPart) {
    return { state, moved: [], ok: false, log: '【ビート】コスト支払い不能（対象シグニ不足）' };
  }

  // 場から除去 → addToBeatZone で beat_zone へ（beat_became_just＝ON_BECOME_BEAT 用）
  // 🔴2026-10-21＝**場を離れる処理の共通の1本（`removeFromField`）を通す**＝下に重なっていたカードはトラッシュ・【チャーム】【アクセ】はトラッシュ・
  //   【ソウル】はルリグトラッシュ・ダウン／凍結の解除。旧＝ゾーンを丸ごと null にしていた＝**下のカードが消えた**（自己対戦の VANISH で発見）。
  const removed: PlayerState = moved.reduce((st, cn) => removeFromField(cn, st), state);
  const newState = addToBeatZone(removed, moved);
  const names = moved.map(cn => cardOf(cardMap, cn)?.CardName ?? cn).join('・');
  return { state: newState, moved, ok: true, log: `${names}を【ビート】にする（コスト）` };
}

// cost.beat_signi_from_trash の支払い：トラッシュから filter 一致のシグニ count 枚を beat_zone へ移す
// （WDK14-013「トラッシュから＜悪魔＞のシグニ1枚を【ビート】にする」）。beat_became_just に積み ON_BECOME_BEAT 連鎖を発火。
export function beatSigniFromTrashCandidates(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  filter?: import('../types/effects').TargetFilter,
): number[] {
  const eff = filter ?? { cardType: 'シグニ' };
  return state.trash.flatMap((n, i) => {
    const c = cardOf(cardMap, n);
    return c && isSigniCard(c) && matchesFilter(c, eff) ? [i] : [];
  });
}

// 候補超過時は selectedIndices をUIから受け取る。省略時は従来どおり先頭から自動選択。
export function payBeatSigniFromTrashCost(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  count: number,
  filter?: import('../types/effects').TargetFilter,
  selectedIndices?: number[],
): { state: PlayerState; moved: string[]; ok: boolean; log: string } {
  const matchIdx = beatSigniFromTrashCandidates(state, cardMap, filter);
  if (matchIdx.length < count) {
    return { state, moved: [], ok: false, log: '【ビート】コスト支払い不能（トラッシュにシグニ不足）' };
  }
  const selected = selectedIndices && selectedIndices.length > 0 ? selectedIndices : matchIdx.slice(0, count);
  if (selected.length !== count || selected.some(i => !matchIdx.includes(i)) || new Set(selected).size !== count) {
    return { state, moved: [], ok: false, log: '【ビート】コスト支払い不能（選択不正）' };
  }
  const take = new Set(selected);
  const moved = [...take].map(i => state.trash[i]);
  const newTrash = state.trash.filter((_, i) => !take.has(i));
  const newState = addToBeatZone({ ...state, trash: newTrash }, moved);
  const names = moved.map(cn => cardOf(cardMap, cn)?.CardName ?? cn).join('・');
  return { state: newState, moved, ok: true, log: `${names}をトラッシュから【ビート】にする（コスト）` };
}

// ─── ゲーム外トークン生成ヘルパー ───────────────────────────────
// クラフト/レゾナ/トークンは盤外から生成される。CardName を CardNum に解決し、
// 既存インスタンスと衝突しない新規 instanceId（CardNum#N）を返す。
// cardMap にトークンの CardData が載っている必要がある（BattleScreen の battleCardNums で常時ロード）。
const normTokenName = (s: string) =>
  (s ?? '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');

export function resolveTokenBase(cardMap: Map<string, CardData>, cardName: string): string | undefined {
  const want = normTokenName(cardName);
  // クラフト/レゾナ/トークン型を優先解決（同名の通常カードより先に）
  for (const [num, cd] of cardMap) {
    if (normTokenName(cd.CardName ?? '') === want && /クラフト|レゾナ|トークン/.test(cd.Type ?? '')) return getCardNum(num);
  }
  for (const [num, cd] of cardMap) {
    if (normTokenName(cd.CardName ?? '') === want) return getCardNum(num);
  }
  return undefined;
}

/**
 * 新しいトークン（クラフト・バリアほか）の個体番号＝**両者の盤面のどこにも無い** `<base>#<N>`。
 * 🔴2026-10-24＝**盤面の文字列を全部たどって最大の番号を探す**（置き場を列挙しない）。
 *   旧＝置き場を手で並べており、**除外ゾーンを見ていなかった**（場を離れたクラフトは除外される）＝
 *   雷ちゃん（`WX25-CP1-TK1A`）の #1 が除外にある間に次の雷ちゃんも #1 で作られ、**同じ個体番号が場と除外に並んだ**
 *   （ディーバの総当たり 1,512戦で二重存在の所見 99件中 約80件）。置き場を足すたびに漏れる書き方だった。
 */
export function freshTokenInstanceId(base: string, ...states: PlayerState[]): string {
  return `${base}#${maxTokenIndex(base, states) + 1}`;
}

/** 盤面（参照を含む）に現れる `<base>#<N>` の最大の N（無ければ 0）。 */
export function maxTokenIndex(base: string, states: readonly unknown[]): number {
  let maxIdx = 0;
  const prefix = `${base}#`;
  const walk = (o: unknown): void => {
    if (typeof o === 'string') {
      if (o.startsWith(prefix)) { const i = parseInt(o.slice(prefix.length), 10) || 0; if (i > maxIdx) maxIdx = i; }
    } else if (Array.isArray(o)) { for (const x of o) walk(x); }
    else if (o && typeof o === 'object') { for (const x of Object.values(o)) walk(x); }
  };
  for (const s of states) walk(s);
  return maxIdx;
}

// CardName から新規トークンインスタンスIDを生成（解決不可なら undefined）
export function createTokenInstanceId(
  cardMap: Map<string, CardData>, cardName: string, ...states: PlayerState[]
): string | undefined {
  const base = resolveTokenBase(cardMap, cardName);
  return base ? freshTokenInstanceId(base, ...states) : undefined;
}

// ─── バリアトークン（フリーゾーンにカードとして設置する） ───────────────
// 【ルリグバリア】【シグニバリア】はトークンカード。数値カウンタではなく
// field.free_zone にトークンカードのインスタンス（CardNum#N）として置く。
export const LRIG_BARRIER_CARD = 'WX24-P1-TK2A';   // 【ルリグバリア】
export const SIGNI_BARRIER_CARD = 'WX26-CP1-TK01'; // 【シグニバリア】
// 🆕§5.3 `O-543`＝【ホログラフ】（`WX26-P1-026-E2` で得る）。持ち主のフリーゾーンに置き、自身の【自】
//   （対戦相手のルリグがアタックしたとき）は `collectLrigAttackDefenderTriggers` が拾う。
export const HOLOGRAPH_TOKEN_CARD = 'WX26-P1-TK01B';

export function countBarrierTokens(freeZone: string[] | undefined, base: string): number {
  return (freeZone ?? []).filter(n => getCardNum(n) === base).length;
}

// フリーゾーンにバリアトークンを count 個追加する（既存の最大連番+1から採番）。
/**
 * ⚠🆕2026-10-24＝`otherState`（相手の盤面）を渡すと相手側の番号も避ける＝旧は自分のフリーゾーンだけを見ており、
 *   両者とも `WX24-P1-TK2A#1` を持つ＝**同じ個体番号が両者のフリーゾーンに並んだ**（総当たりの二重存在 14件＋2件）。
 */
export function addBarrierTokens(freeZone: string[] | undefined, base: string, count = 1, otherState?: unknown): string[] {
  const fz = [...(freeZone ?? [])];
  const maxIdx = maxTokenIndex(base, otherState === undefined ? [fz] : [fz, otherState]);
  for (let k = 0; k < count; k++) fz.push(`${base}#${maxIdx + 1 + k}`);
  return fz;
}

export { deckSigniOverrideLevel } from './effectEngine';

// フリーゾーンからバリアトークンを1個取り除く（先頭の該当インスタンス）。
export function removeOneBarrierToken(freeZone: string[] | undefined, base: string): string[] {
  const fz = [...(freeZone ?? [])];
  const idx = fz.findIndex(n => getCardNum(n) === base);
  if (idx >= 0) fz.splice(idx, 1);
  return fz;
}

// owner:'any'（修飾語なし「シグニ1体を対象とし」＝どちらのプレイヤーのシグニでもよい）を含む
// 場シグニの候補集合とスコープを一括で解決する（タスク12(lii)）。
//
// 'any' は engine の多くの経路で `ownerState(owner)` に素通しされ、**片側だけ**（多くは相手側）に
// 潰れていた＝原文が「どちらでもよい」と言っている対象が半分しか選べない。候補を両フィールドから
// 集めて scope='both_field' を返す。適用側は選ばれたカードがどちらの場にあるかで所属を決める
// （execPowerModify が先行実装していた規約を共通化したもの）。
//
// 🔴**`filter.excludeSelf`（「（あなたの）**他の**シグニ」）はここで落とす**（§5.2 Sheet3 バッチ6・2026-08-29）。
//   `matchesFilter` は `card` 単体しか見ないので `sourceCardNum` を知らず、`fieldCandidates` にも渡っていない。
//   そのため各 executor が**自前で1行書く**規約になっていたが、実際に書いていたのは
//   `execBanish` / `execPowerModify` / `execGrantKeyword` / `execGrantProtection` だけで、
//   **`UP` 5・`DOWN` 2・`BOUNCE` 2・`FREEZE` 1・`POWER_SET` 1（live 実測）は黙って自分自身も選べていた**。
//   ⇒ **ctx を持つこの合流点1箇所に集約する**（executor 側の既存1行は冪等なのでそのまま残る）。
//   ⚠**ゾーン外の候補（トラッシュ／エナ／手札）はここを通らない**＝`execTrash` 等が別途扱う。
export function fieldCandidatesByOwner(
  owner: Owner,
  filter: TargetFilter | undefined,
  ctx: ExecCtx,
): { cands: string[]; scope: TargetScope; isAny: boolean } {
  const dropSelf = (cands: string[]): string[] =>
    filter?.excludeSelf && ctx.sourceCardNum ? cands.filter(n => n !== ctx.sourceCardNum) : cands;
  /**
   * 🆕`adjacentToSelf`＝「**このシグニと隣接する**あなたのシグニ」（§5.3 `O-60` 第50バッチ・2026-09-03）。
   * 🔴**それまで消費地点は `calcFieldPowers` の CONTINUOUS 経路だけ**で、実行経路（対象選択）には
   *   何も無かった＝【出】【自】の効果に付けると**フィルタが素通りして自分の全シグニが候補になる**
   *   （`WXK01-060-E1`「このシグニと隣接するあなたのシグニを２体まで対象とし」）。
   *   golden のトリップワイヤ「adjacentToSelf は CONTINUOUS の POWER_MODIFY にしか付いていない」が
   *   まさにこの穴を守っていた＝**実行経路で使うならここを通す**。
   * ⚠ゾーン隣接は `matchesFilter` / `matchesStateFilter` では判定できない（どちらもゾーン番号を受け取らない）＝
   *   `ctx.sourceCardNum` を持つこの関数が唯一の口。
   * ⚠**効果元自身は「隣」ではない**／効果元が場にいなければ候補ゼロ（fail-closed）。
   * ⚠語彙は「**あなたの**シグニ」限定＝自分の場でだけ絞る（相手側に来たら候補ゼロへ倒す）。
   */
  const keepAdjacent = (cands: string[], state: PlayerState, isSelfSide: boolean): string[] => {
    if (!filter?.adjacentToSelf) return cands;
    if (!isSelfSide) return [];
    const zi = state.field.signi.findIndex(st => st?.at(-1) === ctx.sourceCardNum);
    if (zi < 0) return [];
    const zones = [zi - 1, zi + 1].filter(z => z >= 0 && z < state.field.signi.length);
    const adjacentNums = new Set(zones.map(z => state.field.signi[z]?.at(-1)).filter((n): n is string => !!n));
    return cands.filter(cn => adjacentNums.has(cn));
  };
  if (owner !== 'any') {
    const state = ownerState(owner, ctx);
    return {
      cands: dropSelf(keepAdjacent(
        fieldCandidates(state, filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx)),
        state, owner === 'self')),
      scope: owner === 'self' ? 'self_field' : 'opp_field',
      isAny: false,
    };
  }
  const self = keepAdjacent(
    fieldCandidates(ctx.ownerState, filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.ownerState, ctx)),
    ctx.ownerState, true);
  const opp = keepAdjacent(
    fieldCandidates(ctx.otherState, filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.otherState, ctx)),
    ctx.otherState, false);
  return { cands: dropSelf([...self, ...opp]), scope: 'both_field', isAny: true };
}

// owner:'any' で選ばれた1枚が「どちらの場のシグニか」を判定する。どちらにも無ければ opponent 扱い
// （従来の素通し挙動と同じ側へ倒す＝呼び出し側の zoneIdx 探索が空振りして no-op になる）。
export function sideOfFieldCard(cardNum: string, ctx: ExecCtx): Owner {
  // 🆕2026-12-23＝ルリグも見る（「センタールリグかシグニ１体を対象とし」`WX20-026` のバーストは自分のルリグも選べる）。
  return fieldSigniStacks(ctx.ownerState).some(st => st?.at(-1) === cardNum)
    || lrigZoneTops(ctx.ownerState.field).includes(cardNum) ? 'self' : 'opponent';
}

/** 🆕2026-12-04＝`fieldCandidates` の「【K】を持つ」の材料（`state` の相手・手番・効果データ）。 */
export interface KeywordCtx { other: PlayerState; isOwnerTurn: boolean; effectsMap: Map<string, CardEffect[]> }
/** `state` が `ctx` のどちら側かで `KeywordCtx` を組む（効果データが無ければ undefined＝従来の判定）。 */
export function kwCtxFor(state: PlayerState, ctx: ExecCtx): KeywordCtx | undefined {
  if (!ctx.effectsMap) return undefined;
  const isOther = state === ctx.otherState;
  return { other: isOther ? ctx.ownerState : ctx.otherState, isOwnerTurn: isOther ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true), effectsMap: ctx.effectsMap };
}

export function fieldCandidates(
  state: PlayerState,
  filter: TargetFilter | undefined,
  cardMap: Map<string, CardData>,
  effectivePowers?: Map<string, number>,
  allColorSigniNums?: Set<string>,
  fieldSigniExtraColors?: Map<string, string[]>,
  /**
   * 🆕2026-12-04＝「【K】を持つ」を**いま持っているキーワード**で判定する材料（`kwCtxFor(state, ctx)`）。
   *   常在の付与（印字の【常】・場への付与・条件つき）＝`collectContinuousGrantedKeywords`／一時付与＝`keyword_grants`／
   *   能力を失ったシグニは持たない。🔴旧（渡さないとき）＝本文の文字列に【K】があるか＝「【ランサー】によってクラッシュしたとき」
   *   のような言及だけのシグニも数え、常在の付与・能力の喪失を見ていなかった。
   */
  kwCtx?: KeywordCtx,
): string[] {
  let contKw: Record<string, string[]> | undefined;
  // 🆕§5.3 `O-538` 段階5（2026-10-01）＝**チアゾーンのシグニも「場のシグニ」の候補**（ルール＝チアゾーンは「場」に含まれる）。
  //   `fieldSigniStacks` はチアゾーンを添字3で末尾に足す＝ゾーンに付く状態（感染・チャーム・アクセ・ソウル…）は添字3に無い＝「無し」、
  //   中央／左右・ゲートのゾーン限定には当たらない（どれもルールどおり）。ダウン状態だけは `cheer_down` を読む（下）。
  const cheerNum = cheerCardOf(state);
  const baseCands = fieldSigniStacks(state).flatMap((stack, zoneIdx) => {
    if (!stack || stack.length === 0) return [];
    const cardNum = stack[stack.length - 1];
    const zoneDown = zoneIdx === 3 && cardNum === cheerNum ? !!state.field.cheer_down : (state.field.signi_down?.[zoneIdx] ?? false);
    // 「能力を持たない」＝場では **abilities_removed（効果で能力を失った）も含む**（§5d パターンA）。
    // matchesFilter は card 単体しか見られないので、state を持つここで hasNoAbility に委ねて判定し、
    // 下の matchesFilter へは noAbilities を**外した filter** を渡す（二重判定で食い違わせない）。
    if (filter?.noAbilities !== undefined) {
      let noAb = hasNoAbility(cardNum, cardMap, state);
      // 🆕2026-12-06（§5.8 `WX14-023-E3`・公式FAQ⑤）＝【常】で得ているキーワード能力も「能力を持つ」
      // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っていても、失った後に得た【常】のキーワードは数える（`collectContinuousGrantedKeywords` が時点で絞る）。
      if (noAb && kwCtx) {
        contKw ??= collectContinuousGrantedKeywords(state, kwCtx.other, kwCtx.isOwnerTurn, kwCtx.effectsMap, cardMap, effectivePowers);
        const notAb = nonAbilityFieldKeywords(state, kwCtx.other, cardNum, cardMap);
        if ((contKw[cardNum] ?? []).some(kw => isAbilityKeywordGrant(kw) && !notAb.has(kw))) noAb = false;
      }
      if (filter.noAbilities !== noAb) return [];
    }
    // 対象の「【K】を持つ」は印字だけでなく、解決済みの一時付与ストアも現在の所持として扱う。
    const wantedKeywords = filter?.keyword
      ? (Array.isArray(filter.keyword) ? filter.keyword : [filter.keyword])
      : [];
    // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っているなら、失った後に得たものだけ。
    const lossKw = perCardLossOf(state, cardNum);
    const dynamicKeywords = [
      ...(state.keyword_grants?.[cardNum] ?? []).filter(kw => keywordSurvives(lossKw, keywordGrantAt(state, 'keyword_grants', cardNum, kw), kw)),
      ...(state.keyword_grants_until_opp_turn?.[cardNum] ?? []).filter(kw => keywordSurvives(lossKw, keywordGrantAt(state, 'keyword_grants_until_opp_turn', cardNum, kw), kw)),
    ];
    let dynamicKeywordMatch = wantedKeywords.length > 0 && wantedKeywords.some(keyword => dynamicKeywords.includes(keyword));
    if (kwCtx && wantedKeywords.length > 0 && !wantedKeywords.includes('マルチエナ')) {
      contKw ??= collectContinuousGrantedKeywords(state, kwCtx.other, kwCtx.isOwnerTurn, kwCtx.effectsMap, cardMap, effectivePowers);
      const has = wantedKeywords.some(kw =>
        !isKeywordAbilityRemoved(cardNum, kw, state.keyword_abilities_removed)
        && [...dynamicKeywords, ...(contKw![cardNum] ?? [])].some(v => {
          const n = normalizeKeywordName(v), w = normalizeKeywordName(kw);
          return n === w || n.startsWith(`${w}:`);
        }));
      if (!has) return [];
      dynamicKeywordMatch = true;   // 下の matchesFilter（本文の文字列）では判定しない
    }
    const filterForCard = filter?.noAbilities !== undefined || dynamicKeywordMatch
      ? { ...filter, ...(filter?.noAbilities !== undefined ? { noAbilities: undefined } : {}),
          ...(dynamicKeywordMatch ? { keyword: undefined } : {}) }
      : filter;
    // ゾーン状態に依存するフィルター（infected / hasAcce / hasCharm）
    if (filter?.infected !== undefined) {
      const infected = (state.field.signi_virus?.[zoneIdx] ?? 0) > 0;
      if (filter.infected !== infected) return [];
    }
    if (filter?.hasAcce !== undefined) {
      const acceExists = hasAcceAt(state.field, zoneIdx);
      if (filter.hasAcce !== acceExists) return [];
    }
    if (filter?.hasCharm !== undefined) {
      const hasCharm = (state.field.signi_charms?.[zoneIdx] ?? null) !== null;
      if (filter.hasCharm !== hasCharm) return [];
    }
    if (filter?.hasSoul !== undefined) {
      const soulExists = (state.field.signi_soul?.[zoneIdx] ?? null) !== null;
      if (filter.hasSoul !== soulExists) return [];
    }
    // 🆕下にカードがある（2026-08-31 §5.2）＝スタックの高さで判定。⚠charm/acce/soul は別配列。
    if (filter?.hasUnderCards !== undefined) {
      const underExists = (state.field.signi?.[zoneIdx]?.length ?? 0) > 1;
      if (filter.hasUnderCards !== underExists) return [];
    }
    // 🆕「カードが付いているか下にカードがある」＝charm/acce/soul/下カードの OR（2026-08-31 §5.2）。
    if (filter?.hasAttachedOrUnder !== undefined) {
      const attachedOrUnder = (state.field.signi_charms?.[zoneIdx] ?? null) !== null
        || hasAcceAt(state.field, zoneIdx)
        || (state.field.signi_soul?.[zoneIdx] ?? null) !== null
        || (state.field.signi?.[zoneIdx]?.length ?? 0) > 1;
      if (filter.hasAttachedOrUnder !== attachedOrUnder) return [];
    }
    if (filter?.isDown !== undefined) {
      if (filter.isDown !== zoneDown) return [];
    }
    if (filter?.isUp !== undefined) {
      if (filter.isUp !== !zoneDown) return [];
    }
    if (filter?.isFrozen !== undefined) {
      const isFrozen = isZoneFrozen(state, zoneIdx);
      if (filter.isFrozen !== isFrozen) return [];
    }
    if (filter?.isPuppet !== undefined) {
      const isPuppet = (state.field.puppet_signi ?? []).includes(cardNum);
      if (filter.isPuppet !== isPuppet) return [];
    }
    if (filter?.isDrive !== undefined) {
      const isDrive = (state.lrig_riding_signi ?? []).includes(cardNum);
      if (filter.isDrive !== isDrive) return [];
    }
    // 「このターンにアタックしたシグニ」（§6.4 O-3・`WDK06-R09-E1`）。
    // ⚠`attacked_signi_ids` は**アタックした側の state** に積まれる＝候補を作る `state` と同じ側なので
    //   ここで判定できる（`matchesFilter` は card 単体しか見られないので state を持つこの層で扱う）。
    if (filter?.attackedThisTurn !== undefined) {
      const attacked = (state.attacked_signi_ids ?? []).includes(cardNum);
      if (filter.attackedThisTurn !== attacked) return [];
    }
    // 「このターンに場に出たシグニ」＝配置元に関係なく、候補側stateの既存履歴に個体IDがあるか。
    if (filter?.placedThisTurn !== undefined) {
      const placed = (state.signi_placed_origin_this_turn ?? []).some(entry => entry.startsWith(`${cardNum}:`));
      if (filter.placedThisTurn !== placed) return [];
    }
    // 🆕「**アタックしている**シグニ」＝いま宣言中のアタッカー1体（`pending_signi_battle` のゾーン）。
    if (filter?.isAttacking !== undefined) {
      const attacking = state.pending_signi_battle?.zoneIndex === zoneIdx;
      if (filter.isAttacking !== attacking) return [];
    }
    if (filter?.crossState !== undefined) {
      // 🆕2026-12-14＝盤面から判定する（`field.cross_state` は対戦の流れで書かれない＝常に偽だった）。
      const isCross = isCrossZone(state, zoneIdx, cardMap);
      if (filter.crossState !== isCross) return [];
    }
    if (filter?.isArmored !== undefined) {
      const isArmored = state.field.signi_armor?.[zoneIdx] ?? false;
      if (filter.isArmored !== isArmored) return [];
    }
    if (filter?.inGateZone !== undefined) {
      const inGate = (state.own_gate_zones ?? []).includes(zoneIdx);
      if (filter.inGateZone !== inGate) return [];
    }
    if (filter?.inPlacedGateZone !== undefined) {
      if (filter.inPlacedGateZone !== (state.signi_gate_zones ?? []).includes(zoneIdx)) return [];
    }
    if (filter?.centerZoneOnly !== undefined) {
      if (filter.centerZoneOnly !== (zoneIdx === 1)) return [];
    }
    // 左／右のシグニゾーン限定（所有者から見た表示順＝left=0 / right=2）
    if (filter?.zoneSide !== undefined) {
      if (zoneIdx !== (filter.zoneSide === 'left' ? 0 : 2)) return [];
    }
    // 表記パワー比較（per-candidate）: 実効パワー vs 自身の表記パワー。低い=低下中／高い=増強中。
    // 表記が数値でない（∞等）シグニは比較不能＝対象外。
    if (filter?.powerLtPrinted || filter?.powerGtPrinted || filter?.powerDiffersFromPrinted) {
      const printed = parseInt(cardMap.get(cardNum)?.Power ?? '', 10);
      if (Number.isNaN(printed)) return [];
      const eff = effectivePowers?.get(cardNum) ?? printed;
      if (filter.powerLtPrinted && !(eff < printed)) return [];
      if (filter.powerGtPrinted && !(eff > printed)) return [];
      // 🆕「表記されているパワーと**異なる**パワーの」＝増強中でも低下中でもよい（上2本の OR）。
      if (filter.powerDiffersFromPrinted && eff === printed) return [];
    }
    // card_class_overridesによるクラス上書きを考慮してフィルター適用
    const classOverride = state.card_class_overrides?.[cardNum];
    // 🆕**「レゾナとしても扱う」**（§5.3 `O-203`・`WX25-P2-052-E2`）＝参照側で `Type` を差し替える。
    // 🔑**`matchesFilter` は `Type==='レゾナ'` を `cardType:'シグニ'` にも一致させる**（非対称の緩和が既存）
    //   ので、差し替えるだけで原文の「**としても**」＝シグニかつレゾナ、が成立する。
    // ⚠**近似**＝ここは「誰の効果が参照しているか」を知らないので、原文の「あなたの効果1つによって」は
    //   絞れない（相手の「レゾナ1体を対象とし」にも当たる）。1効果のための意図的な近似。
    // 🆕2026-12-22（§5.3 `O-605`）＝得た能力（付与の表）。【常】による喪失は `kwCtx` があるときだけ見える。
    const asResona = gainedStubsOf(state, kwCtx?.other, kwCtx?.isOwnerTurn ?? true, cardNum, 'TREATED_AS_RESONA', cardMap, kwCtx?.effectsMap).length > 0;
    const viewCard = (n: string): CardData | undefined => {
      const c = cardMap.get(n);
      return (c && asResona && n === cardNum) ? { ...c, Type: 'レゾナ' } : c;
    };
    // ACCE_SIGNI_ALL_COLOR / ALL_COLOR / ALL_ZONE_BLACK: 全色を持つシグニは色フィルターをバイパス
    const isAllColor = state.story_overrides?.[cardNum] === 'ALL_COLOR' || allColorSigniNums?.has(cardNum);
    const extraColors = fieldSigniExtraColors?.get(cardNum);
    // 実効レベル（temp_level_mods 適用済み）＝LEVEL_MODIFY 効果。mod が無ければ undefined（従来挙動）。
    const lvMods = state.temp_level_mods;
    const effLevel = lvMods && lvMods.length
      ? Math.max(0, parseInt(cardMap.get(cardNum)?.Level ?? '', 10) + lvMods.filter(m => m.cardNum === cardNum).reduce((s, m) => s + m.delta, 0))
      : undefined;
    if (!isAllColor && !matchesFilter(viewCard(cardNum), filterForCard, effectivePowers?.get(cardNum), classOverride, undefined, effLevel)) {
      // 追加色がある場合: 色フィルターだけ追加色でも再チェック
      if (!extraColors || !filter?.color) return [];
      const filterColors = Array.isArray(filter.color) ? filter.color : [filter.color];
      if (!filterColors.some(c => extraColors.includes(c))) return [];
      // 色フィルター以外のフィルターを通常チェック
      const filterNoColor = { ...filterForCard, color: undefined };
      if (!matchesFilter(viewCard(cardNum), filterNoColor, effectivePowers?.get(cardNum), classOverride, undefined, effLevel)) return [];
    }
    if (isAllColor) {
      // 色フィルター以外のフィルターは通常通りチェック
      const filterNoColor = filter ? { ...filter, color: undefined } : undefined;
      if (!matchesFilter(viewCard(cardNum), filterNoColor, effectivePowers?.get(cardNum), classOverride, undefined, effLevel)) return [];
    }
    return [cardNum];
  });
  // superlative: 候補集合のうち最大/最小のパワー/レベルを持つもののみ残す（同値は全て＝「すべて」対応）。
  //   パワーは実効値（effectivePowers）優先→表記値。レベルは temp_level_mods 適用済み実効レベル。
  if (!filter?.superlative || baseCands.length <= 1) return baseCands;
  const { key, dir } = filter.superlative;
  const metric = (num: string): number => {
    if (key === 'power') {
      const ep = effectivePowers?.get(num);
      if (ep !== undefined) return ep;
      const p = parseInt(cardMap.get(num)?.Power ?? '', 10);
      return Number.isNaN(p) ? 0 : p;
    }
    const base = parseInt(cardMap.get(num)?.Level ?? '', 10);
    const lvBase = Number.isNaN(base) ? 0 : base;
    const mods = (state.temp_level_mods ?? []).filter(m => m.cardNum === num).reduce((s, m) => s + m.delta, 0);
    return Math.max(0, lvBase + mods);
  };
  const vals = baseCands.map(metric);
  const ext = dir === 'max' ? Math.max(...vals) : Math.min(...vals);
  return baseCands.filter((_, i) => vals[i] === ext);
}

export function handCandidates(state: PlayerState, filter: TargetFilter | undefined, cardMap: Map<string, CardData>, allZoneClassOverrides?: Record<string, string>): string[] {
  return state.hand.filter(n => matchesFilter(cardMap.get(n), filter, undefined, undefined, allZoneClassOverrides));
}

/**
 * LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）＝「（次の）対戦相手のメインフェイズとアタックフェイズの間、
 * 対戦相手のトラッシュにあるカードは対戦相手の効果によって他の領域に移動しない」。
 *
 * 判定は2条件の AND：
 *  ① 動かそうとしているのが**効果のコントローラー自身**のトラッシュであること（`owner === 'self'`。
 *     ctx.ownerState がコントローラーという engine 共通規約。相手の効果でそのトラッシュを動かすのは
 *     原文が禁じていないので通す＝`STEAL_OPP_TRASH_PUPPET` 等は素通り）。
 *  ② そのコントローラーにロックが立っていて、いまがメイン／アタックフェイズであること。
 *     `currentPhase` 不明時は**ロックしない**（permissive＝機構導入で既存挙動を変えない側に倒す）。
 *
 * ⚠**この述語がロックの唯一の真実**。トラッシュを発生源にする経路（`trashCandidates` の7地点＋
 *   `PLACE_UNDER_SIGNI`／`ATTACH_CHARM`／トラッシュ直操作 STUB 5種）はすべてここを通すこと。
 *   母集団は `scripts/` の走査で「自分のトラッシュからカードが出る効果 330件」→ 本述語適用で 0件を実測。
 */
const TRASH_LOCK_PHASES = ['MAIN', 'ATTACK_ARTS', 'ATTACK_ARTS_OP', 'ATTACK_SIGNI', 'ATTACK_LRIG'];
export function isOwnTrashMoveLocked(owner: Owner, ctx: ExecCtx): boolean {
  if (owner !== 'self') return false;
  if (!ctx.ownerState?.lock_trash_move_this_turn) return false;
  return TRASH_LOCK_PHASES.includes(ctx.currentPhase ?? '');
}

/**
 * 🆕**§5.3 `O-423`（2026-09-16）＝「このアーツはあなたの、コストや効果でルリグデッキから他の領域に移動しない」**
 * （`WX25-P1-TK1`〜`TK5` のクラフト・アーツ5枚）の唯一の述語。
 *
 * 🔴**旧実装は死んだ枝だった**＝唯一の消費地点（`ARTS_USE_DISCARD_LRIG_DECK`）が
 *   「`effectType==='CONTINUOUS'` の**トップレベル** `STUB{ARTS_IMMOVABLE}`」しか探しておらず、
 *   live 5効果は**全部 `ACTIVATED` の `SEQUENCE` の中**に居た＝**1枚も当たらない**（実測 5/5）。
 * ⇒ 宣言の置き場所を問わず、そのカードの効果 JSON を**深さ優先で全走査**して有無だけを見る。
 *
 * 🔑**向きは「あなたの」＝自分のコスト／効果だけ**（`owner==='self'` の経路にだけ掛ける）。
 * ⚠**UI 側のコスト支払い（`screens/battle/cost/artsTrashCost.ts`）はまだこの述語を通していない**＝
 *   engine の経路（任意コスト・除外・アーツ徴収）だけを塞いである。
 */
export function isImmovableArtsFromLrigDeck(
  cardNum: string | undefined, cardMap: Map<string, CardData>,
): boolean {
  if (!cardNum) return false;
  const cd = cardOf(cardMap, cardNum);
  // ⚠**`Type` は完全一致で見ない**＝この5枚は `'アーツ/クラフト'`（クラフトのアーツ）。
  //   完全一致にすると判定が1枚も当たらない（`matchesTrashArtsFromLrigDeckCost` が踏んでいるのと同じ罠）。
  if (!cd || !cd.Type?.includes('アーツ')) return false;
  const effs = cd.effects?.length ? cd.effects : parseCardEffects(cd);
  const walk = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(walk);
    if (!node || typeof node !== 'object') return false;
    const rec = node as Record<string, unknown>;
    if (rec.type === 'STUB' && rec.id === 'ARTS_IMMOVABLE') return true;
    return Object.values(rec).some(walk);
  };
  return walk(effs);
}

/**
 * `TRASH_ABILITY_LOSS_AND_IMMUNITY`（§6.4 O-10・続き514・`WX12-023`）＝
 * 「【常】：対戦相手のトラッシュとルリグトラッシュにあるカードは能力を失い、効果を受けない。」
 *
 * `holderState` の**トラッシュが免疫を受けているか**＝`declarerState`（対面）の場に宣言があるか。
 * 🔑**「効果を受けない」は主語を問わない**＝原文は「効果を受けない」としか書いていないので、
 *   宣言者の効果でも持ち主自身の効果でも、そのトラッシュのカードは対象にできない（ロック札）。
 * ⚠`effectsMap` は engine の一部経路でしか代入されない（続き296 の罠）＝
 *   `cardMap.get(...).effects`（実アプリの live JSON）へフォールバックする。
 */
export function isTrashImmuneByOpponent(
  declarerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap?: Map<string, CardEffect[]>,
): boolean {
  // 🔴2026-12-06（§5.8 `WX12-023`）＝**能力を失った宣言者は宣言しない**（`abilities_removed` は個体番号・ルリグは `lrig_abilities_disabled`）。
  const lost = new Set(declarerState.abilities_removed ?? []);
  const lrigTop = centerLrigAbilitiesLost(declarerState) ? undefined : declarerState.field.lrig.at(-1);
  const sources = [
    ...fieldSigniStacks(declarerState).flatMap(st => (st?.at(-1) ? [st.at(-1)!] : [])),
    ...(lrigTop ? [lrigTop] : []),
  ].filter(n => !lost.has(n) && !lost.has(getCardNum(n)));
  for (const num of sources) {
    const base = getCardNum(num);
    const effs = effectsMap?.get(num) ?? effectsMap?.get(base) ?? cardMap.get(base)?.effects ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as { type?: string; id?: string };
      if (act.type === 'STUB' && act.id === 'TRASH_ABILITY_LOSS_AND_IMMUNITY') return true;
    }
  }
  return false;
}

export function trashCandidates(state: PlayerState, filter: TargetFilter | undefined, cardMap: Map<string, CardData>, allZoneClassOverrides?: Record<string, string>): string[] {
  // 🆕`discardedFromHandThisTurn`＝「**このターンに捨てた**シグニ」（2026-08-31 続き759・`WXK05-016-E2`）。
  // ⚠**カード属性ではなくインスタンス履歴**なので `matchesFilter` では表せない＝トラッシュ候補の
  //   唯一の funnel であるここで絞る（executor ごとに1行書くと必ず片側だけ穴が空く）。
  const historyGate = filter?.discardedFromHandThisTurn
    ? new Set(state.turn_hand_discarded_cards ?? [])
    : undefined;
  // 🔴2026-12-26（公式FAQ `WX19-006`）＝場を離れたシグニの下のカードや付いていたカードがトラッシュに置かれるのは
  //   ルール処理＝いまの効果の処理が終わってから。それまでは効果でトラッシュから選べない。
  const notYet = state.rule_trashed_in_effect;
  return state.trash.filter(n =>
    !notYet?.includes(n) && (!historyGate || historyGate.has(n))
    && matchesFilter(cardMap.get(n), filter, undefined, undefined, allZoneClassOverrides));
}

/**
 * トラッシュを発生源にする候補列。`trashCandidates` にロック判定（`isOwnTrashMoveLocked`）を被せたもの。
 * ロック中は候補0＝アクションは「対象がない」で自然に no-op する（盤面を巻き戻す必要がない）。
 */
/**
 * 🆕**「（このターンと次のターンの間、）対戦相手の効果によって〈領域〉のカードは他の領域に移動しない」**
 * が、いまその移動を止めるか（2026-09-07・意味照合 段2・`WXK10-004-E1` / `WXEX2-22-E1`）。
 *
 * 🔑**`tgtOwner === 'opponent'` のときだけ効く**＝保護は「**対戦相手の**効果によって」なので、
 * 自分の効果で自分のカードを動かすぶんには関係ない（`hand`/`energy` の既存2地点と同じ向き）。
 * 🔑**読み元は2つ**＝呼び出し側が組んだ `ctx.otherProtectedZones`（【常】版の動的計算）と、
 * `state` から直接読める `opp_move_immunity`（期間つき予約）。**ctx を組まない経路があるので両方見る。**
 */
export function oppZoneMoveBlocked(
  zone: import('../types/effects').OppMoveImmunityZone, tgtOwner: Owner, ctx: ExecCtx,
  destination?: import('../types/effects').OppMoveDestination,
): boolean {
  if (tgtOwner !== 'opponent') return false;
  // 🔴2026-12-23（公式FAQ `WX19-046`）＝「対戦相手の効果によって…ライフクロスは他の領域に移動しない」（場の【常】）は入れ替え・手札／エナへの移動も止める
  //   （旧＝クラッシュする効果しか止めていなかった）。
  if (zone === 'life' && ctx.effectsMap && isEffectDamagePreventedByOpp({
    defender: ctx.otherState, attacker: ctx.ownerState, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
    isDefenderTurn: ctx.isOwnerTurn === undefined ? undefined : !ctx.isOwnerTurn, crashOnly: true,
  })) return true;
  const applies = (entry: import('../types/effects').OppMoveImmunityRule): boolean => {
    if (!entry.zones.includes(zone)) return false;
    if (entry.exceptPhases?.length) {
      if (!ctx.currentPhase || entry.exceptPhases.includes(ctx.currentPhase as TurnPhase)) return false;
    }
    if (destination && entry.destinations?.length && !entry.destinations.includes(destination)) return false;
    return true;
  };
  if (ctx.otherProtectedZoneRules?.some(applies)) return true;
  // 旧 ctx は規則を持たず集合だけを渡す。新規則があるときは集合へ二重に潰さない。
  if (!ctx.otherProtectedZoneRules && ctx.otherProtectedZones?.includes(zone)) return true;
  for (const entry of ctx.otherState?.opp_move_immunity ?? []) {
    if (entry.turnsRemaining <= 0) continue;
    if (applies(entry)) return true;
  }
  return false;
}

export function movableTrashCandidates(
  owner: Owner, state: PlayerState, filter: TargetFilter | undefined,
  cardMap: Map<string, CardData>, ctx: ExecCtx, allZoneClassOverrides?: Record<string, string>,
  destination?: import('../types/effects').OppMoveDestination,
): string[] {
  if (isOwnTrashMoveLocked(owner, ctx)) return [];
  // 🆕**「対戦相手の効果によって〈トラッシュ〉のカードは他の領域に移動しない」**（2026-09-07・意味照合 段2
  //   `WXK10-004-E1`＝「場以外のあなたの領域」）。🔴従来この保護は `hand`/`energy` の2つしか無く、
  //   **トラッシュは1件も守られていなかった**。⚠ここは**トラッシュから動かす全経路の funnel**
  //   （除外／手札へ／エナへ／デッキへ）＝1点で塞ぐ。ロックと同じく**候補0**で表す。
  if (oppZoneMoveBlocked('trash', owner, ctx, destination)) return [];
  // §6.4 O-10（続き514）＝「対戦相手のトラッシュ…にあるカードは…効果を受けない」（`WX12-023`）。
  // 🔑**宣言者は `owner` の対面**＝`owner==='self'` なら相手の場、`'opponent'` なら効果主の場を見る。
  // ⚠ロックと同じく候補0で表す＝アクションは「対象がない」で自然に no-op する（盤面を巻き戻さない）。
  const declarerState = owner === 'self' ? ctx.otherState : ctx.ownerState;
  if (declarerState && isTrashImmuneByOpponent(declarerState, cardMap, ctx.effectsMap)) return [];
  return trashCandidates(state, filter, cardMap, allZoneClassOverrides);
}

/**
 * 🆕**「対戦相手のエナゾーンにあるカードは対戦相手の効果を受けない」**（2026-09-11・§5.3 `O-291`・`WXK11-020-E1`）。
 * `isTrashImmuneByOpponent`（§6.4 `O-10`・`WX12-023` のトラッシュ版）と**完全に同じ形**の兄弟。
 *
 * 🔴**向きを間違えると真逆になる**＝宣言するのは `WXK11-020` のコントローラーで、守られるのは
 * **その対戦相手のエナ**、止めるのは**その対戦相手自身の効果**。だから「対象の持ち主 `owner` の**対面**の場」に
 * この【常】があるかを見る（`trashCandidatesForOwner` の `declarerState` と同じ式）。
 * ⇒ 相手が自分のエナを操作しようとした瞬間に候補0になる。自分（宣言者）がその相手エナを触るのは自由。
 *
 * 🔑**旧実装は前半（【マルチエナ】剥奪）しか無かった**＝消費地点は `costs.ts:1233` と `artsUseGate.ts:71` の
 * 2箇所だけで、**後半の「効果を受けない」は engine のどこにも無かった**（`STUB` が宣言だけして誰も読まない形）。
 */
export function isEnergyImmuneByOpponent(
  declarerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap?: Map<string, CardEffect[]>,
): boolean {
  // 🔴2026-12-06（§5.8 `WX12-023`）＝**能力を失った宣言者は宣言しない**（`abilities_removed` は個体番号・ルリグは `lrig_abilities_disabled`）。
  const lost = new Set(declarerState.abilities_removed ?? []);
  const lrigTop = centerLrigAbilitiesLost(declarerState) ? undefined : declarerState.field.lrig.at(-1);
  const sources = [
    ...fieldSigniStacks(declarerState).flatMap(st => (st?.at(-1) ? [st.at(-1)!] : [])),
    ...(lrigTop ? [lrigTop] : []),
  ].filter(n => !lost.has(n) && !lost.has(getCardNum(n)));
  for (const num of sources) {
    const base = getCardNum(num);
    const effs = effectsMap?.get(num) ?? effectsMap?.get(base) ?? cardMap.get(base)?.effects ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as { type?: string; id?: string; oppEnaMultiStrip?: { effectImmunity?: boolean } };
      if (act.type === 'STUB' && act.id === 'STRIP_OPP_ENA_MULTI_ENA'
        && act.oppEnaMultiStrip?.effectImmunity === true) return true;
    }
  }
  return false;
}

/**
 * エナ候補の funnel（`trashCandidatesForOwner` と同じ役割）。
 * 🔑**エナから何かを動かす経路はすべてここを通す**＝executor ごとに1行書くと必ず片側だけ穴が空く。
 * ⚠**条件の判定（`ENERGY_HAS_CARD` 等）では使わない**＝「エナに〈X〉がある場合」は
 *   「効果を受けない」とは無関係で、保護を掛けると条件が偽に化ける。
 */
export function energyCandidatesForOwner(
  owner: Owner, state: PlayerState, filter: TargetFilter | undefined,
  cardMap: Map<string, CardData>, ctx: ExecCtx, allZoneClassOverrides?: Record<string, string>,
): string[] {
  // 🔴🔑**止まるのは `owner === 'self'` のときだけ**＝**いま効果を撃っている本人が自分のエナを触る**場面。
  //   原文は「対戦相手のエナゾーンにあるカードは**対戦相手の**効果を受けない」＝宣言者から見た相手の、
  //   **その相手自身の**効果だけを止める。⚠`owner === 'opponent'` まで止めると
  //   **宣言者自身が相手エナを触れなくなる**（自分で自分の札を無力化する真逆の実装）＝golden で両方向に固定した。
  if (owner === 'self' && ctx.otherState && isEnergyImmuneByOpponent(ctx.otherState, cardMap, ctx.effectsMap)) return [];
  return energyCandidates(state, filter, cardMap, allZoneClassOverrides);
}

export function energyCandidates(state: PlayerState, filter: TargetFilter | undefined, cardMap: Map<string, CardData>, allZoneClassOverrides?: Record<string, string>): string[] {
  return state.energy.filter(n => matchesFilter(cardMap.get(n), filter, undefined, undefined, allZoneClassOverrides));
}

/**
 * 引用付与の内側にある「〜であるかぎり／〜の間、【KW】を得る」の**ゲート条件**を読み、
 * **条件つきの** CONTINUOUS `GRANT_KEYWORD` を1本組み立てて返す（Opusタスク12(cxiv)＋§6.4 O-25(d)）。
 *
 * なぜ必要か＝`keyword_grants`（`Record<cardNum, string[]>`）は**条件を持てない**ので、
 * 引用付与の STUB ハンドラ（`GRANT_QUOTED_ABILITY` / `SIGNI_GRANT_QUOTED_CONSTANT_ABILITY`）が
 * 原文からキーワードだけ抜いてそこへ入れると、**ゲート条件が丸ごと落ちて常時発動**になる（＝過剰実行）。
 * `granted_effects` は `BattleScreen` の augmented effectsMap 経由で **付与先シグニ自身を発生源として**
 * CONTINUOUS 収集に載る（`collectContinuousGrantedKeywords` が `activeCondition` を毎回評価し、
 * その結果が `getSigniAttackKeywordState` の `continuousKeywords` としてアタック解決まで届く）ので、
 * 条件つき付与はそちらへ回す。
 *
 * 🆕**2026-08-17（§6.4 O-25(d)）＝読めるゲートを1形から5形へ広げた**。従来は「正面のシグニのパワーが」
 * 1形しか読めず、他の綴りは `null` を返して**無条件 `keyword_grants` へフォールバック**していた＝実測で
 * `WXDi-P12-078-E2`（正面がレベル1）／`WXDi-P13-079-E1`（正面がレベル2以下）／`WXDi-P13-069-E2`
 * （正面が凍結かつパワー5000以下）／`WX24-P1-042-E2`（自分の手札2枚以下）／`WXDi-P06-032-E2`・
 * `WXDi-P13-044-E2`（対戦相手のターンの間）の**6効果が常時【ランサー】【アサシン】【ダブルクラッシュ】
 * 【シャドウ】を持っていた**。
 *
 * ⚠**パワーは `FRONT_SIGNI_POWER`（実効パワー）／レベル・状態は `FRONT_SIGNI{filter}`（表記＋盤面状態）**と
 *   評価器が別なので、「凍結状態でパワーがN以下」は **`AND` で2本に割る**（`FRONT_SIGNI{powerRange}` に
 *   まとめると `matchesFilter` が**表記パワー**で判定してバフ／デバフを無視する）。
 * ⚠`FRONT_SIGNI` 系は**正面が空なら不成立**（`checkActiveCondition`）＝原文どおり。
 * ⚠条件節が見つからなければ `null`＝呼び出し元は従来の無条件 `keyword_grants` を続ける（退化させない）。
 */
export function buildGatedKeywordGrant(
  quotedText: string,
  keyword: string,
  duration: 'UNTIL_END_OF_TURN' | 'PERMANENT' = 'UNTIL_END_OF_TURN',
): CardEffect | null {
  const hw = quotedText.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const mk = (tag: string, activeCondition: ActiveCondition): CardEffect => ({
    effectId: `granted-gated-${keyword}-${tag}`,
    effectType: 'CONTINUOUS',
    duration,
    mandatory: true,
    activeCondition,
    // count:1 かつ filter:thisCardOnly ＝ collectContinuousGrantedKeywords は発生源自身にだけ付ける。
    // ここでの「発生源」は granted_effects のキー＝**付与された側のシグニ**なので原文どおり。
    action: {
      type: 'GRANT_KEYWORD',
      target: { type: 'SIGNI', owner: 'self', count: 1, filter: { thisCardOnly: true } },
      keyword,
      duration,
    },
  } as CardEffect);

  // ①「正面のシグニが、凍結状態でパワーがN以下であるかぎり」（`WXDi-P13-069-E2`）。
  //   ⚠**②より先に置く**＝②の regex は「パワーが…」だけを見るので、凍結の条件を落として先取りしてしまう。
  {
    const m = hw.match(/正面のシグニが[、,]?\s*凍結状態でパワーが([\d,]+)(以上|以下)であるかぎり/);
    if (m) {
      return mk(`frontFrozenPower-${m[1]}-${m[2]}`, {
        type: 'AND',
        conditions: [
          { type: 'FRONT_SIGNI', filter: { cardType: 'シグニ', isFrozen: true } },
          { type: 'FRONT_SIGNI_POWER', operator: m[2] === '以上' ? 'gte' : 'lte', value: parseInt(m[1].replace(/,/g, ''), 10) },
        ],
      } as ActiveCondition);
    }
  }
  // ②「正面のシグニのパワーがN{以上|以下}であるかぎり」（従来からの1形）。
  {
    const m = hw.match(/正面のシグニのパワーが([\d,]+)(以上|以下)であるかぎり/);
    if (m) {
      return mk(`frontPower-${m[1]}-${m[2]}`, {
        type: 'FRONT_SIGNI_POWER',
        operator: m[2] === '以上' ? 'gte' : 'lte',
        value: parseInt(m[1].replace(/,/g, ''), 10),
      });
    }
  }
  // ③「正面のシグニがレベルN{以上|以下}であるかぎり」（`WXDi-P12-078-E2`＝丁度／`WXDi-P13-079-E1`＝以下）。
  //   ⚠比較語が無ければ**丁度N**（原文「レベル１であるかぎり」）＝`{max:N}` に倒すと過剰になる。
  {
    const m = hw.match(/正面のシグニがレベル(\d+)(以上|以下)?であるかぎり/);
    if (m) {
      const level = m[2] === '以上' ? { min: parseInt(m[1], 10) }
        : m[2] === '以下' ? { max: parseInt(m[1], 10) }
        : parseInt(m[1], 10);
      return mk(`frontLevel-${m[1]}-${m[2] ?? 'eq'}`, {
        type: 'FRONT_SIGNI', filter: { cardType: 'シグニ', level },
      });
    }
  }
  // ④「あなたの手札がN枚{以上|以下}であるかぎり」（`WX24-P1-042-E2`）。
  {
    const m = hw.match(/あなたの手札が(\d+)枚(以上|以下)であるかぎり/);
    if (m) {
      return mk(`selfHand-${m[1]}-${m[2]}`, {
        type: 'COUNT_THRESHOLD', location: 'hand', owner: 'self',
        operator: m[2] === '以上' ? 'gte' : 'lte', value: parseInt(m[1], 10),
      });
    }
  }
  // ⑤「{対戦相手|あなた}のターンの間、〜を得る」（`WXDi-P06-032-E2`／`WXDi-P13-044-E2`）。
  //   ⚠「かぎり」ではなく期間句だが、**得ている間ずっと評価される条件**という点では同じ形。
  {
    const m = hw.match(/(対戦相手|あなた)のターンの間/);
    if (m) return mk(`turnOwner-${m[1]}`, { type: 'TURN_OWNER', owner: m[1] === 'あなた' ? 'self' : 'opponent' });
  }
  return null;
}

/** 指定した札を「レベルN」として読む cardMap に差し替えた ctx（《羅星　≡チドウ≡》のレベルの読み替え）。 */
export function withLevelAs(cards: (string | undefined)[], level: number, ctx: ExecCtx): ExecCtx {
  const MapCtor = ctx.cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>;
  const cardMap = new MapCtor(ctx.cardMap);
  for (const n of cards) {
    const c = n ? ctx.cardMap.get(n) : undefined;
    if (n && c) cardMap.set(n, { ...c, Level: String(level), levelAliases: undefined, levelPinned: true } as CardData);
  }
  return { ...ctx, cardMap };
}

/**
 * いまの実効パワー（読めなければ NaN＝どの比較も成り立たない）。`ctx.effectivePowers` は**一時修正を含み**、効果の途中で変わった分も
 *   `withNewTempPowerMods`（`effectExecutor.ts`）が足す。
 * 🔴2026-12-25＝旧は「含まない」と思い込んで `temp_power_mods` をもう一度足していた＝－8000した12000のシグニを「0以下になった」と判定していた（`WX21-071` ほか）。
 */
function currentPowerOf(num: string, ctx: ExecCtx): number {
  const known = ctx.effectivePowers?.get(num);
  if (known !== undefined) return known;
  return parseInt(cardOf(ctx.cardMap, num)?.Power ?? '', 10)
    + [...(ctx.ownerState.temp_power_mods ?? []), ...(ctx.otherState.temp_power_mods ?? [])]
      .filter(m => m.cardNum === num).reduce((sum, m) => sum + m.delta, 0);
}

/** 「この方法で〜したカード」「それ」を見る条件（公開領域から動いたカードは、動く前の色とクラスで見る）。 */
const MOVED_REF_CONDITION = /^(LAST_PROCESSED|TRASHED_)|COST_TRASHED/;
export function evalCondition(cond: Condition, ctxIn: ExecCtx): boolean {
  return probeCondition(cond, evalConditionBase(cond, ctxIn));
}
function evalConditionBase(cond: Condition, ctxIn: ExecCtx): boolean {
  const ctx = (ctxIn.ownerState.moved_card_refs || ctxIn.otherState.moved_card_refs) && MOVED_REF_CONDITION.test(cond.type)
    ? { ...ctxIn, cardMap: movedRefCardMap(ctxIn.cardMap, [...(ctxIn.lastProcessedCards ?? []), ...(ctxIn.storedTargetCards ?? []),
        ...((cond as { fixedCardNums?: string[] }).fixedCardNums ?? []), ...(ctxIn.ownerState.last_cost_trashed_cards ?? [])], ctxIn.ownerState, ctxIn.otherState) }
    : ctxIn;
  const s = ctx.ownerState;
  const o = ctx.otherState;
  function st(owner: Owner) { return owner === 'self' ? s : o; }
  function cmp(a: number, op: string, b: number): boolean {
    switch (op) {
      case 'gte': return a >= b; case 'lte': return a <= b;
      case 'gt':  return a > b;  case 'lt':  return a < b;
      case 'eq':  return a === b; case 'neq': return a !== b;
      default: return true;
    }
  }
  switch (cond.type) {
    case 'CENTER_LRIG_NOT_GROWN_THIS_TURN':
      return !(st(cond.owner).actions_done ?? []).includes('GROW');
    case 'FIELD_LRIGS_SHARE_COLOR': {
      const f = st(cond.owner).field;
      const nums = [f.lrig.at(-1), f.assist_lrig_l?.at(-1), f.assist_lrig_r?.at(-1)].filter((n): n is string => !!n);
      const sets = nums.map(n => new Set(splitColors(cardOf(ctx.cardMap, n)?.Color)));
      const choose = (start: number, picked: Set<string>[]): boolean => {
        if (picked.length === cond.minCount) {
          const common = new Set(picked[0] ?? []);
          for (const colors of picked.slice(1)) for (const c of common) if (!colors.has(c)) common.delete(c);
          return common.size > 0;
        }
        for (let i = start; i < sets.length; i++) if (choose(i + 1, [...picked, sets[i]])) return true;
        return false;
      };
      return cond.minCount > 0 && sets.length >= cond.minCount && choose(0, []);
    }
    case 'FIELD_LRIGS_HAVE_COLORS': {
      const f = st(cond.owner).field;
      const nums = [f.lrig.at(-1), f.assist_lrig_l?.at(-1), f.assist_lrig_r?.at(-1)]
        .filter((n): n is string => !!n);
      if (nums.length < (cond.minLrigs ?? 0)) return false;
      return cond.colors.every(color =>
        nums.some(n => splitColors(cardOf(ctx.cardMap, n)?.Color).includes(color)));
    }
    case 'FIELD_LRIG_COLOR_COUNT': {
      const f = st(cond.owner).field;
      const nums = [f.lrig.at(-1), f.assist_lrig_l?.at(-1), f.assist_lrig_r?.at(-1)]
        .filter((n): n is string => !!n);
      if (nums.length < (cond.minLrigs ?? 0)) return false;
      const colors = new Set(nums.flatMap(n => splitColors(cardOf(ctx.cardMap, n)?.Color)));
      return cmp(colors.size, cond.operator, cond.value);
    }
    case 'FIELD_COUNT': {
      const fieldStates = cond.owner === 'any' ? [s, o] : [st(cond.owner)];
      const filter = { ...(cond.cardType ? { cardType: cond.cardType } : {}), ...(cond.filter ?? {}) };
      const count = fieldStates.reduce((total, fst) => total + fieldSigniStacks(fst).reduce((n, stack, zoneIdx) => {
        const top = stack?.at(-1);
        if (!top) return n;
        if (filter.isDown !== undefined && (fst.field.signi_down?.[zoneIdx] ?? false) !== filter.isDown) return n;
        return n + (matchesFilter(cardOf(ctx.cardMap, top), filter, ctx.effectivePowers?.get(top)) ? 1 : 0);
      }, 0), 0);
      return cmp(count, cond.operator, resolveNum(cond.value));
    }
    case 'DECK_COUNT':
      return cmp(st(cond.owner).deck.length, cond.operator, resolveNum(cond.value));
    case 'DECK_COUNT_FILTER': {
      const matched = st(cond.owner).deck.filter(cn =>
        matchesFilter(cardOf(ctx.cardMap, cn), cond.filter));
      return cmp(matched.length, cond.operator, resolveNum(cond.value));
    }
    case 'HAND_COUNT':
      if (cond.owner === 'any') {
        return cmp(s.hand.length, cond.operator, resolveNum(cond.value)) ||
          cmp(o.hand.length, cond.operator, resolveNum(cond.value));
      }
      return cmp(st(cond.owner).hand.length, cond.operator, resolveNum(cond.value));
    case 'HAND_COUNT_FILTER': {
      const matched = handCandidates(st(cond.owner), cond.filter, ctx.cardMap);
      const n = cond.distinctName
        ? new Set(matched.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn)).size
        : matched.length;
      return cmp(n, cond.operator, resolveNum(cond.value));
    }
    case 'HAND_DIFF':
      return cmp(s.hand.length - o.hand.length, cond.operator, cond.value);
    case 'LIFE_COUNT':
      return cmp(st(cond.owner).life_cloth.length, cond.operator, resolveNum(cond.value));
    case 'TURN_OWNER':
      return ctx.isOwnerTurn == null || (cond.owner === 'self' ? ctx.isOwnerTurn : !ctx.isOwnerTurn);
    case 'LIFE_CRASHED_THIS_TURN': {
      // 🆕§5.3 `O-275`＝`byOpponentEffect` は**対戦相手の効果による分だけ**を数える別カウンタを読む。
      const crashed = cond.byOpponentEffect
        ? (st(cond.owner).life_crashed_by_opp_effect_this_turn ?? 0)
        : (st(cond.owner).life_crashed_this_turn ?? 0);
      return cmp(crashed, cond.operator, resolveNum(cond.value));
    }
    case 'LIFE_CRASHED_LAST_TURN':
      return cmp(st(cond.owner).life_crashed_last_turn ?? 0, cond.operator, resolveNum(cond.value));
    case 'ENERGY_COUNT':
      return cmp(st(cond.owner).energy.length, cond.operator, resolveNum(cond.value));
    case 'ENERGY_COUNT_FILTER': {
      // 「〈そのプレイヤーの〉センタールリグと共通する色を(持つ|持たない)カード」＝**条件の owner のルリグ基準**で
      // 解決する（§5d パターンA・続き375）。`matchesFilter` はこの2キーを知らないので、解決せずに渡すと
      // **黙って無視され「エナに何かあるか」だけの過剰な条件**になる（`WD15-018-E1`）。
      // 解決先は `resolveDynamicFilter`（effectExecutor）と同じ＝色一致→`color` ／色不一致→`colorExclude`。
      let condFilter = cond.filter;
      if (condFilter?.colorMatchesLrig || condFilter?.colorNotMatchesLrig) {
        const lrigTop = st(cond.owner).field.lrig.at(-1);
        // 多色ルリグは1色ずつに割る（`splitCardColors`＝effectExecutor の resolveDynamicFilter と同じ）。
        const lrigColor = lrigTop ? splitCardColors(cardOf(ctx.cardMap, lrigTop)?.Color) : undefined;
        const { colorMatchesLrig: _m, colorNotMatchesLrig: _n, ...rest } = condFilter;
        // ⚠ルリグが無色なら「共通する色を持つ」は誰も満たさない（不在は従来どおり制限なし）（2026-12-04・`R-66`）。
        condFilter = !lrigColor ? (condFilter.colorMatchesLrig && lrigTop ? { ...rest, color: '__none__' } : rest)
          : condFilter.colorMatchesLrig ? { ...rest, color: lrigColor }
          : { ...rest, colorExclude: lrigColor };
      }
      const matched = energyCandidates(st(cond.owner), condFilter, ctx.cardMap, ctx.treatAsClassAllZones);
      // 🆕§5.3 `O-480`（2026-09-16）＝「共通するクラスを持つシグニがN種類」＝クラスごとの名前の種類数の最大値（effectEngine 側と同じ式）。
      const sharedClassNamesEU = (): number => {
        const byClass = new Map<string, Set<string>>();
        for (const cn of matched) {
          const card = ctx.cardMap.get(cn);
          for (const cls of splitClasses(card?.CardClass)) {
            if (!byClass.has(cls)) byClass.set(cls, new Set());
            byClass.get(cls)!.add(card?.CardName ?? cn);
          }
        }
        return Math.max(0, ...[...byClass.values()].map(s => s.size));
      };
      const n = cond.sharedClassDistinctNames ? sharedClassNamesEU()
        : cond.distinctClasses
        ? new Set(matched.flatMap(cn => splitClasses(ctx.cardMap.get(cn)?.CardClass)).filter(c => !(cond.excludeClasses ?? []).includes(c))).size
        : cond.distinctColor
        ? new Set(matched.flatMap(cn => splitColors(ctx.cardMap.get(cn)?.Color))).size
        : cond.distinctName
        ? new Set(matched.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn)).size
        : matched.length;
      return cmp(n, cond.operator, resolveNum(cond.value));
    }
    case 'ENERGY_EACH_LEVEL_FILTER_GTE': {
      const matched = energyCandidates(st(cond.owner), cond.filter, ctx.cardMap, ctx.treatAsClassAllZones);
      return cond.levels.every(level =>
        matched.filter(cn => levelOptionsOf(cardOf(ctx.cardMap, cn)).includes(level)).length >= cond.minEach);
    }
    case 'LAST_PROCESSED_HAS_NO_ABILITIES': {
      const last = ctx.lastProcessedCards?.[0];
      if (!last) return false;
      // ⚠🔴**旧実装は「JSON の effects が0件なら能力なし」**としており、**マルチエナ持ちシグニ52枚**
      //   （原文が「（エナコストを支払う際、このカードは青か緑１つとして支払える）」だけのカード）を
      //   「能力を持たない」と誤判定していた＝マルチエナは常時能力なので**能力あり**が正。
      //   判定は `hasNoAbility` 1本に統一する（タスク12(xcv)）。
      // ⚠🔴**`abilities_removed` は「能力を消されたカードの持ち主」側の PlayerState に載る**
      //   （`applyAbilitiesRemoval` は target owner の state へ書く）。この条件の対象は
      //   **対戦相手のシグニ**なので、`ownerState('self')` 固定で引くと相手側の能力喪失を
      //   一度も見られない＝「代わりにトラッシュ」枝が永久に外れる。`LAST_PROCESSED_MATCHES`
      //   の `noAbilities` と同じく **カードが実際に居る場から holder を引く**（§6.4 O-6）。
      const holder = findFieldZoneState(last, ctx)?.state ?? ownerState('self', ctx);
      return fieldSigniHasNoAbility(last, holder, ctx);
    }
    case 'ENERGY_HAS_COLOR': {
      const ez = st(cond.owner).energy;
      return cond.colors.every(color => ez.some(n => ctx.cardMap.get(n)?.Color?.includes(color)));
    }
    case 'CARDS_DRAWN_BY_EFFECT':
      return cmp(st(cond.owner).cards_drawn_by_effect_this_turn ?? 0, cond.operator, cond.value);
    // このターンに支払った《コイン》の累計（支払いのみ・獲得は数えない）。Opusタスク12(cxvi)
    case 'COINS_PAID_THIS_TURN':
      return cmp(st(cond.owner).coins_paid_this_turn ?? 0, cond.operator, cond.value);
    // 🆕§5.3 `O-318`＝「このゲームの間にあなたが《コイン》を得ていない場合」（`WXDi-P07-006-E1`）。
    // ⚠**`coins === 0` で代用しない**＝得て払った後と、最初から得ていない場合を区別できない。
    case 'NO_COIN_GAINED_THIS_GAME':
      return st(cond.owner).coins_gained_this_game !== true;
    case 'SIGNI_DOWNED_COUNT_THIS_TURN': {
      // 台帳（`signi_downed_this_turn`）を filter で絞って数える。記録は `recordSigniDownedThisTurn` の1本。
      const downed = st(cond.owner).signi_downed_this_turn ?? [];
      const n = cond.filter
        ? downed.filter(num => matchesFilter(cardOf(ctx.cardMap, num), cond.filter!)).length
        : downed.length;
      return cmp(n, cond.operator, cond.value);
    }
    case 'OPP_SIGNI_BANISHED_COUNT_THIS_TURN': {
      // §5.3 O-121: 台帳（`opp_signi_banished_this_turn`）を「バニッシュした側のカード」で絞って数える。
      // ⚠`filter` は**被バニッシュ側ではなくバニッシュを行った側**に当てる（原文の主語がそちら）。
      const led = st(cond.owner).opp_signi_banished_this_turn ?? [];
      const n = led.filter(r => {
        if (cond.byEffect && !r.byEffect) return false;
        if (!cond.filter) return true;
        return !!r.by && matchesFilter(cardOf(ctx.cardMap, r.by), cond.filter);
      }).length;
      return cmp(n, cond.operator, cond.value);
    }
    // §5.3 O-117: この効果の使用コストで、指定色が**すべて**支払われているか。
    // 🔴**1枚のエナは1色にしか数えない**＝色集合の二部マッチング（`COST_COLOR_SELECT` と同じ考え方）。
    //   単純な「union に全色が含まれる」判定だと、**マルチエナ1枚で5色すべて成立**してしまう。
    // 🔴**記録が無いときは false（fail-closed）**＝推定で倒すと過剰実行になる（`COST_COLOR_SELECT` の
    //   フォールバック推定はここでは使わない）。
    // 🆕§5.3 `O-286`（2026-09-08）＝**追加コストで**エナからトラッシュへ置いた色に this color が在るか。
    //   ⚠`PAID_COLORS_INCLUDE_ALL`（基本コストで払ったエナの色）と読み元が別。
    //   ⚠記録が無ければ false（fail-closed）＝5分岐が全部走るのを止めるためのゲート。
    case 'COST_ENERGY_TRASHED_COLOR':
      return (ctx.ownerState.last_cost_energy_trash_colors ?? []).includes(cond.color);
    // 🆕§5.3 `O-555`(i)＝支払ったエナの色の種類数（無色は数えない）。
    case 'COST_ENERGY_TRASHED_COLOR_COUNT': {
      const kinds = new Set((ctx.ownerState.last_cost_energy_trash_colors ?? []).filter(c => '白赤青緑黒'.includes(c))).size;
      // 【マルチエナ】で《無》を払った分（'*'）は、まだ出ていない色1つとして支払ったことにできる（公式FAQ `WX26-P2-063`）。
      const wild = (ctx.ownerState.last_cost_energy_trash_colors ?? []).filter(c => c === '*').length;
      return cmp(Math.min(5, kinds + wild), cond.operator, cond.value);
    }
    case 'PAID_COLORS_INCLUDE_ALL': {
      const need = cond.colors;
      const sets = (ctx.ownerState.last_paid_energy_colors ?? []).map(cs => cs.filter(c => need.includes(c)));
      if (sets.length === 0) return false;
      const matchByColor: Record<string, number> = {};
      const tryAssign = (ei: number, seen: Set<string>): boolean => {
        for (const col of sets[ei]) {
          if (seen.has(col)) continue;
          seen.add(col);
          if (matchByColor[col] === undefined || tryAssign(matchByColor[col], seen)) { matchByColor[col] = ei; return true; }
        }
        return false;
      };
      for (let ei = 0; ei < sets.length; ei++) tryAssign(ei, new Set());
      return need.every(c => matchByColor[c] !== undefined);
    }
    case 'APPEARANCE_COST_SAME_NAME': {
      // §5.3 O-122: 直近のレゾナ出現条件の支払いに**同名がN枚以上**あるか。
      // ⚠名前が引けないカードは数えない（fail-closed）＝`cardMap` に載っていない番号で成立させない。
      const paid = ctx.ownerState.last_appearance_cost_cards ?? [];
      const tally = new Map<string, number>();
      for (const num of paid) {
        const nm = cardOf(ctx.cardMap, num)?.CardName;
        if (!nm) continue;
        tally.set(nm, (tally.get(nm) ?? 0) + 1);
      }
      return [...tally.values()].some(n => n >= cond.count);
    }
    case 'HAND_TRASHED_BY_OPP':
      return cmp(st(cond.owner).hand_trashed_by_opp_this_turn ?? 0, cond.operator, cond.value);
    case 'ENERGY_TRASHED_BY_OPP':
      return cmp(st(cond.owner).energy_trashed_by_opp_this_turn ?? 0, cond.operator, cond.value);
    // 🆕§5.3 `O-233`＝「このターンに対戦相手の効果によってあなたのシグニが場を離れていた場合」。
    case 'SIGNI_LEFT_BY_OPP_EFFECT':
      return cmp(st(cond.owner).signi_left_by_opp_effect_this_turn ?? 0, cond.operator, cond.value);
    case 'ARTS_USED_THIS_TURN': {
      const artsSt = st(cond.owner);
      // 🆕🔴**§5.3 `O-321`①（2026-09-11 第276）＝`filter` つきのときだけ「使用したピース」も母集団に入れる。**
      //   原文「このターンにあなたが**ピース**を使用していた場合」（`WXDi-P11-046-E2`）は
      //   `ARTS_USED_THIS_TURN{filter:{cardType:[ピース…]}}` として live に在ったが、
      //   🔴**読む先の `turn_arts_used_names` にピースは1件も積まれない**（`executeArts` だけが積む）＝恒久 no-op だった。
      //   ⚠**無条件版・`minCount`/`exactCount`・`color` へは混ぜない**＝アーツとピースは別のカード種別で、
      //     「このターンに使用した**2枚目のアーツ**」（`WXK01-042-E1`）にピースを数えさせると過剰実行になる。
      //   🔑**`filter` を持つ live 効果はこの1件だけ**（2026-09-11 実測＝21件中1件）なので、
      //     母集団を広げても他の効果の意味は変わらない。
      const usedNames = artsSt.turn_arts_used_names ?? [];
      const filterPool = cond.filter
        ? [...usedNames, ...(artsSt.turn_pieces_used_names ?? [])]
        : usedNames;
      const filteredNames = cond.filter
        ? filterPool.filter(name => [...ctx.cardMap.values()].some(card => card.CardName === name && matchesFilter(card, cond.filter)))
        : usedNames;
      // exactCount＝「それがこのターンにあなたが使用したN枚目のアーツだった場合」（WXK01-042）。
      // ⚠minCount（N以上）で近似すると **N+1枚目以降でも発火する過剰実行**になるので別軸にしてある。
      if (cond.exactCount !== undefined) return filteredNames.length === cond.exactCount;
      if (cond.minCount !== undefined) return filteredNames.length >= cond.minCount;
      // color 指定時は当該色のアーツを使用していた場合のみ（turn_arts_used_colors）
      if (cond.color) return (artsSt.turn_arts_used_colors ?? []).includes(cond.color);
      if (cond.filter) return filteredNames.length > 0;
      return artsSt.turn_arts_used === true;
    }
    case 'ARTS_USED_COUNT_NE_DECLARED': {
      // 🆕§5.3 `O-314`（2026-09-12・`WXK02-002-E3`）＝アーツ使用回数 ≠ 宣言値。
      // ⚠**宣言が無ければ false**（fail-closed）＝宣言を経ていない経路で相手を敗北させない。
      const declared = ctx.ownerState.declared_number;
      if (typeof declared !== 'number' || !Number.isFinite(declared)) return false;
      return (st(cond.owner).turn_arts_used_names ?? []).length !== declared;
    }
    case 'NO_OTHER_ARTS_USED_THIS_TURN':
      return (ctx.ownerState.turn_arts_used_names ?? []).filter(name => name !== cond.exceptCardName).length === 0;
    case 'SPELL_USED_THIS_TURN': {
      // handleUseSpell が actions_done に積む 'USE_SPELL' マーカー（ターン開始時リセット）＝
      // firstSpellExtra 等の既存機能と同じ判定源を参照する
      const spellUsed = (st(cond.owner).actions_done ?? []).filter(a => a === 'USE_SPELL').length;
      // exactCount＝「それがこのターンにあなたが使用したN枚目のスペルだった場合」（WXDi-P09-038）。
      // ⚠minCount（N以上）で近似すると **N+1枚目以降でも発火する過剰実行**になるので別軸にしてある。
      if (cond.exactCount !== undefined) return spellUsed === cond.exactCount;
      // 🆕**色指定**（「このターンにあなたが**赤の**スペルを使用していた場合」＝§5.3 `O-269`・2026-09-06）。
      // 🔑**判定源は上と同じ `actions_done`**＝スペル使用時に `'USE_SPELL'` と並べて
      //   `'USE_SPELL_COLOR:<色>'` を色ぶん積む（`BattleScreen` の2箇所）。専用キーを作らないので
      //   ターンリセットが `actions_done` と自動的に揃う。⚠多色スペルは色ぶん積まれる（どの色でも成立）。
      // ⚠**枚数系（minCount/exactCount）とは併用しない**＝原文に「N枚目の赤のスペル」の形が無い。
      if (cond.color) return (st(cond.owner).actions_done ?? []).includes(`USE_SPELL_COLOR:${cond.color}`);
      return spellUsed >= (cond.minCount ?? 1);
    }
    case 'HAS_CARD_IN_FIELD': {
      const srcNum = ctx.sourceCardNum;
      // 🆕`colorNotMatchesSource`（2026-08-31 続き748・`WX21-032-E1`「このシグニと共通する色を持たない他の
      //   ＜天使＞のシグニ」）は**動的フィルタ**なので `matchesFilter` は解けない＝ここで `colorExclude` へ潰す。
      //   🔴潰さないと未知キーとして**黙って素通り＝無条件成立**する（PLAN §4.2 の穴）。
      //   ⚠効果元が特定できないときは**到達不能名**で空ヒットへ倒す（過剰実行を作らない）。
      let hcifFilter = cond.filter;
      if (hcifFilter?.colorNotMatchesSource) {
        const { colorNotMatchesSource: _cnms, ...restCNMS } = hcifFilter;
        // 🆕§5.3 `O-183`（2026-09-01）＝効果元が「すべての色を得る」を受けていたら
        //   **どの有色カードとも共通色を持つ**＝この条件は誰も満たさない。
        //   ⚠`effectExecutor.resolveDynamicFilter` 側と**必ず対で直す**（片方だけだと
        //   同じ盤面で「共通色を持つ」と「共通色を持たない」が同時に成立する矛盾が出る）。
        const srcColorStr = srcNum && ctx.allColorSigniNums?.has(getCardNum(srcNum))
          ? '白赤青緑黒'
          : (srcNum ? (cardOf(ctx.cardMap, srcNum)?.Color ?? '') : '');
        // 🔴`colorExclude` は**配列で渡す**＝文字列のままだと `[「白赤青緑黒」]` の1要素になり
        //   `card.Color.includes(...)` が常に false ＝**1色も除外されない**（複数色の効果元でも同じ穴）。
        hcifFilter = [...srcColorStr].some(c => '白赤青緑黒'.includes(c))
          ? { ...restCNMS, colorExclude: [...srcColorStr].filter(c => '白赤青緑黒'.includes(c)) }
          : { ...restCNMS, cardNames: ['__NO_SUCH_CARD__'] };
      }
      const fieldStates = cond.owner === 'any' ? [ctx.ownerState, ctx.otherState] : [st(cond.owner)];
      const leavingHits = fieldStates.reduce((n, s) => n + leavingCharmHits(s, cond.filter), 0);   // 公式FAQ `WX11-034`
      if (leavingHits > 0 && leavingHits >= (cond.minCount ?? 1)) return !cond.negate;
      // distinctNames:true は「N種類以上」＝カード名の異なる数を数える（「＜ブルアカ＞のシグニが３種類以上
      // ある場合」WX25-CP1-041/045・「それぞれ名前の異なる＜原子＞のシグニが３体あるかぎり」WX12-Re01）。
      // 一致したカード番号を集めてから数える（従来は件数だけ数えて distinctNames を黙って無視していた＝
      // 同名3体でも成立する過剰効果になっていた）。effectEngine の CONTINUOUS 収集と同じく CardName で寄せ、
      // CardData が引けない場合はカード番号にフォールバックする。
      // 🆕§5.3 `O-538` 段階5＝「場に〜がいる」はチアゾーンも数える（添字3）。
      const matchedNums = fieldStates.flatMap(fst => fieldSigniStacks(fst).filter((stack, zoneIdx) => {
          if (!stack || stack.length === 0) return false;
          const top = stack[stack.length - 1];
          if (cond.excludeSelf && srcNum && top === srcNum) return false;
          // ゾーン状態（クロス/凍結/ダウン/アクセ/ドライブ…）は CardData に無いので matchesFilter と別に判定する。
          // 🆕§5.3 `O-308`②（2026-09-11）＝**`checkActiveCondition` と同じ `matchesStateFilter` へ寄せた**。
          //   🔴旧実装は crossState/isFrozen/isAwakened/isPuppet/hasCharm の5キーだけを手書きしており、
          //   `isDown`／`hasAcce`／`isDrive` などは**黙って素通り＝無条件成立**だった（live＝`PR-384-E2`
          //   「アクセされているシグニがある場合」／`WXK01-051-E1`・`WXK01-072-E1`「ドライブ状態のシグニがある場合」）。
          if (!matchesStateFilter(fst, zoneIdx, cond.filter, ctx.cardMap)) return false;
          // 🆕`adjacentToSelf`＝「このシグニの左か右に」（`WXDi-P11-060-E1/E2`）。効果元が同じ側の場に居なければ不成立（fail-closed）。
          if (cond.filter?.adjacentToSelf) {
            const srcZiAdj = srcNum ? fst.field.signi.findIndex(z => z?.at(-1) === srcNum) : -1;
            if (srcZiAdj < 0 || zoneIdx === 3 || Math.abs(zoneIdx - srcZiAdj) !== 1) return false;   // チアゾーンは隣接しない
          }
          // 「場にパワーN以上のシグニ」＝印字値ではなく CONTINUOUS/一時修整込みの実効パワーで判定する。
          return matchesFilter(ctx.cardMap.get(top), hcifFilter, ctx.effectivePowers?.get(top));
        }).map(stack => stack![stack!.length - 1]));
      // ルリグゾーン走査：「あなたの場に《X》がいる場合」で X がルリグ名の場合（census文型バッチ・
      // センタールリグ＋アシスト2枚の各グロウスタック頂点を見る）。crossState/isFrozen はシグニゾーン
      // 専用状態フィルタのため、それらが指定された条件ではルリグを走査しない（偽陽性防止）。
      // 🆕`includeLrigs`＝**ゾーン状態つきでもルリグを数える**（2026-09-11・§5.3 `O-319`・
      //   `WXDi-P14-040-E1`「凍結状態のルリグとシグニが合計3体以上」）。状態は `matchesLrigStateFilter` が見る。
      //   ⚠3つの評価器（`checkActiveCondition` / `evalConditionForContinuous` / ここ）で必ず揃える。
      if (cond.includeLrigs
        || (!cond.filter?.crossState && !cond.filter?.isFrozen && !cond.filter?.isAwakened && !cond.filter?.isPuppet && !cond.filter?.adjacentToSelf)) {
        for (const fst of fieldStates) {
          lrigZoneTops(fst.field).forEach((ln, li) => {
            if (!ln || !matchesFilter(ctx.cardMap.get(ln), hcifFilter)) return;
            if (cond.includeLrigs && !matchesLrigStateFilter(fst, li, cond.filter)) return;
            matchedNums.push(ln);
          });
          // キーゾーン走査：「対戦相手の場にキーがある場合」。cardType:'キー' を
          // matchesFilter で照合するため、既存のシグニ／ルリグ条件には影響しない。
          // 🆕2026-12-05＝2枚目以降のキー（`key_piece_extra`）も（`keyZoneCards`）。
          for (const key of keyZoneCards(fst.field)) {
            if (!(cond.excludeSelf && srcNum && key === srcNum)
                && matchesFilter(ctx.cardMap.get(key), hcifFilter)) matchedNums.push(key);
          }
        }
      }
      // 🆕2026-12-04＝「対象に取れるシグニ」だけ数える（【シャドウ】で取れないものを外す＝対象選択と同じ判定）。
      if (cond.onlyTargetable) {
        const keepOT = new Set(dropShadowedTargets(matchedNums, cond.owner === 'self' ? 'self_field' : cond.owner === 'any' ? 'both_field' : 'opp_field', ctx));
        for (let i = matchedNums.length - 1; i >= 0; i--) if (!keepOT.has(matchedNums[i])) matchedNums.splice(i, 1);
      }
      const matched = cond.distinctClasses
        ? new Set(matchedNums.flatMap(n => splitClasses(ctx.cardMap.get(n)?.CardClass)).filter(c => !(cond.excludeClasses ?? []).includes(c))).size
        : cond.distinctColors
        ? new Set(matchedNums.flatMap(n => splitColors(ctx.cardMap.get(n)?.Color))).size
        : cond.distinctLevels ? maxDistinctLevels(matchedNums.map(n => ctx.cardMap.get(n)))
        : cond.distinctNames ? new Set(matchedNums.map(n => ctx.cardMap.get(n)?.CardName ?? n)).size
        // 🆕2026-12-04（`WX13-013`）＝「同じパワーを持つシグニN体」＝**実効パワーが同じ**ものの一番大きい組の数。
        : cond.samePower ? Math.max(0, ...[...matchedNums.reduce((m, n) => {
            const p = ctx.effectivePowers?.get(n) ?? parseInt(cardOf(ctx.cardMap, n)?.Power ?? '', 10);
            if (Number.isFinite(p)) m.set(p, (m.get(p) ?? 0) + 1);
            return m;
          }, new Map<number, number>()).values()])
        : matchedNums.length;
      // negate: 「あなたの場に〈X〉が**ない**場合」（§6.4 O-11・`CONDITIONAL_POWER_BONUS` の解体）。
      // ⚠この条件には NOT ラッパが無いので否定はここで表す。minCount と併用すると「N枚以上ではない」。
      const hasEnough = matched >= (cond.minCount ?? 1);
      return cond.negate ? !hasEnough : hasEnough;
    }
    case 'HAS_TRAP_IN_FIELD': {
      // 🆕minCount＝「【トラップ】がN枚以上ある場合」（2026-08-31・`WX20-040-E2`）。省略=1＝従来の存在判定。
      //   ⚠`any` のときは**両者の合計**ではなく「どちらかが N 枚以上」（従来の some と同じ向き）。
      const trapStates = cond.owner === 'any' ? [s, o] : [st(cond.owner)];
      const need = cond.minCount ?? 1;
      const hasTrap = trapStates.some(state => (cond.anyFacedown ? facedownCardCount(state.field) : (state.field.signi_traps ?? []).filter(Boolean).length) >= need);
      return cond.negate ? !hasTrap : hasTrap;
    }
    case 'HAS_KEY_IN_FIELD': {
      const f = st(cond.owner).field;
      return f.key_piece != null || (f.key_piece_extra?.length ?? 0) > 0;
    }
    case 'ALL_FIELD_SIGNI_MATCH': {
      // 「あなたの場にあるすべてのシグニが＜C＞/《X》の場合」＝場の全シグニ（各スタック頂点）が filter 一致。
      // 空盤面は false（1体以上を要求＝軍勢が居ないのに空振り発火しない）。ルリグは対象外（シグニのみ）。
      const fst2 = st(cond.owner);
      const tops = fst2.field.signi
        .map((stack, zoneIdx) => stack && stack.length ? { cardNum: stack[stack.length - 1], zoneIdx } : null)
        .filter((n): n is { cardNum: string; zoneIdx: number } => n !== null);
      if (tops.length === 0) return false;
      return tops.every(({ cardNum, zoneIdx }) => {
        if (cond.filter.isFrozen !== undefined && cond.filter.isFrozen !== (isZoneFrozen(fst2, zoneIdx))) return false;
        if (cond.filter.isAwakened !== undefined && cond.filter.isAwakened !== (fst2.awakened_signi ?? []).includes(cardNum)) return false;
        if (cond.filter.isPuppet !== undefined && cond.filter.isPuppet !== (fst2.field.puppet_signi ?? []).includes(cardNum)) return false;
        return matchesFilter(ctx.cardMap.get(cardNum), cond.filter);
      });
    }
    case 'ALL_SELF_SIGNI_DOWN': {
      const occupied = ctx.ownerState.field.signi
        .map((stack, zoneIdx) => ({ stack, zoneIdx }))
        .filter(({ stack }) => !!stack?.at(-1));
      return occupied.length > 0 && occupied.every(({ zoneIdx }) => ctx.ownerState.field.signi_down?.[zoneIdx] === true);
    }
    case 'TRASH_HAS_CARD': {
      const stripCC = ctx.oppTrashColorLoss && cond.owner === 'self';
      // minCount: フィルタ一致カードがN枚以上（省略=1。「トラッシュに＜武勇＞のシグニが10枚以上ある場合」等）
      const matchedCards = st(cond.owner).trash.filter(n => {
        const c = ctx.cardMap.get(n);
        if (!c) return false;
        return matchesFilter(stripCC ? { ...c, Color: '', CardClass: '' } : c, cond.filter);
      });
      const matched = cond.distinctClasses
        ? new Set(matchedCards.flatMap(n => splitClasses(ctx.cardMap.get(n)?.CardClass)).filter(c => !(cond.excludeClasses ?? []).includes(c))).size
        : cond.distinctName
        ? new Set(matchedCards.map(n => ctx.cardMap.get(n)?.CardName ?? getCardNum(n))).size
        : matchedCards.length;
      return matched >= (cond.minCount ?? 1);
    }
    case 'DECK_TOP_MATCHES': {
      if (cond.levelAs !== undefined) { const { levelAs, ...c } = cond; return evalCondition(c as import('../types/effects').Condition, withLevelAs([st(cond.owner).deck[0]], levelAs, ctx)); }
      const topNum = st(cond.owner).deck[0];
      if (!topNum) return false;
      // 「一番上を公開する」を1枚多く公開していれば、どちらかが当てはまればよい（公式FAQ `WX06-033`）。
      const pairDTM = st(cond.owner).reveal_plus_pair_this_turn;
      if (pairDTM?.[0] === topNum && pairDTM[1] === st(cond.owner).deck[1] && matchesFilter(ctx.cardMap.get(pairDTM[1]), cond.filter)) return true;
      const topCard = ctx.cardMap.get(topNum);
      if (matchesFilter(topCard, cond.filter)) return true;
      return false;
    }
    case 'LRIG_LEVEL': {
      const field = st(cond.owner).field;
      const tops = cond.allFieldLrigs
        ? lrigZoneTops(field).filter((n): n is string => !!n)
        : [field.lrig.at(-1)].filter((n): n is string => !!n);
      if (tops.length === 0) return false;
      // 🆕2026-11-27（`O-548`）＝比較値を実行時に決める（宣言した数字／対象のレベル）。
      const lrigCmpValue = cond.valueRef !== undefined ? resolveCountRef(cond.valueRef, ctx) : cond.value;
      return tops.every(n => {
        const lv = parseInt(cardOf(ctx.cardMap, n)?.Level ?? '-1', 10);
        return cmp(lv, cond.operator, lrigCmpValue);
      });
    }
    case 'LRIG_STORY': {
      const lrig = st(cond.owner).field.lrig;
      const topLrig = lrig[lrig.length - 1];
      // ⚠ルリグ不在は「＜X＞である」も「＜X＞でない」も false（`negate` を掛けると不在で真になり、
      //   盤面が無いのに発火する）。両評価器で同じ扱いにそろえる。
      if (!topLrig) return false;
      const card = ctx.cardMap.get(topLrig);
      // 🔴2026-10-24＝全角・半角を揃えて比べる（条件は全角「ＬｏＶ」・ルリグのクラスは半角「LoV」＝成立しなかった）。effectEngine と同じ。
      const isStory = card?.CardClass?.normalize('NFKC').includes(cond.story.normalize('NFKC')) ?? false;
      return cond.negate ? !isStory : isStory;
    }
    case 'LRIG_TEAM_COUNT': {
      // 場のルリグ（センター＋アシストL/R）のうち Team が一致する数（「＜うちゅうのはじまり＞のルリグが3体」。WXDi-D05-021）
      const fLTC = st(cond.owner).field;
      const lrigNumsLTC = [fLTC.lrig.at(-1), fLTC.assist_lrig_l?.at(-1), fLTC.assist_lrig_r?.at(-1)].filter((n): n is string => !!n);
      // 🆕§5.3 `O-344`＝照合式は `effectEngine.lrigTeamMatches` 1本に寄せた（両評価器の食い違いを解消）。
      const cntLTC = lrigNumsLTC.filter(n => lrigTeamMatches(cardOf(ctx.cardMap, n)?.Team, cond.team)).length;
      return cmp(cntLTC, cond.operator, cond.value);
    }
    case 'FIELD_LEVEL_SUM': {
      const sum = (state: PlayerState): number => {
        const nums = cond.target === 'signi'
          ? state.field.signi.map(stack => stack?.at(-1)).filter((n): n is string => !!n)
            // 🆕§5.3 `O-308`④＝「あなたの場にある＜天使＞のシグニのパワーの合計」＝合計に数えるシグニを filter で絞る。
            .filter(n => !cond.filter || matchesFilter(cardOf(ctx.cardMap, n), cond.filter, ctx.effectivePowers?.get(n)))
          : cond.lrigRole === 'assist'
            ? [state.field.assist_lrig_l?.at(-1), state.field.assist_lrig_r?.at(-1)].filter((n): n is string => !!n)
            : cond.lrigRole === 'center'
              ? [state.field.lrig.at(-1)].filter((n): n is string => !!n)
              : lrigZoneTops(state.field).filter((n): n is string => !!n);
        if (cond.metric === 'power') {
          return nums.reduce((total, n) => total + (ctx.effectivePowers?.get(n)
            ?? (parseInt((cardOf(ctx.cardMap, n)?.Power ?? '').replace(/[^0-9]/g, ''), 10) || 0)), 0);
        }
        return nums.reduce((total, n) => total + (parseInt(cardOf(ctx.cardMap, n)?.Level ?? '0', 10) || 0), 0);
      };
      const lhsState = st(cond.owner);
      const lhs = sum(lhsState);
      if (cond.parity) return Math.abs(lhs % 2) === (cond.parity === 'odd' ? 1 : 0);
      const rhs = cond.compareTo === 'opponent'
        ? (cond.owner === 'self' ? sum(ctx.otherState) : sum(ctx.ownerState))
        : cond.value;
      return cond.operator !== undefined && rhs !== undefined && cmp(lhs, cond.operator, rhs);
    }
    case 'LRIG_ANY_TEAM_COUNT': {
      // 【使用条件】【チーム】いずれかのチーム＝場のルリグ（センター＋アシストL/R）のうち
      // **同じ1つのチーム**に属する体数が value 以上。⚠`Team` は「A・B」のような複数所属表記が
      // あるため、チーム名ごとに数えて最大値を見る（`LRIG_TEAM_COUNT` の名指し版と同じ照合基準）。
      const fLATC = st(cond.owner).field;
      const teamsLATC = [fLATC.lrig.at(-1), fLATC.assist_lrig_l?.at(-1), fLATC.assist_lrig_r?.at(-1)]
        .filter((n): n is string => !!n)
        .map(n => (cardOf(ctx.cardMap, n)?.Team ?? '').split(/[・･]/).map(s => s.trim()).filter(Boolean));
      const tallyLATC = new Map<string, number>();
      for (const ts of teamsLATC) for (const t of new Set(ts)) tallyLATC.set(t, (tallyLATC.get(t) ?? 0) + 1);
      return Math.max(0, ...tallyLATC.values()) >= cond.value;
    }
    case 'THIS_CARD_IN_LOCATION': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const loc = cond.location;
      if (loc === 'trash') return ctx.ownerState.trash.includes(src);
      if (loc === 'energy') return ctx.ownerState.energy.includes(src);
      if (loc === 'lrig_trash') return ctx.ownerState.lrig_trash.includes(src);
      return false;
    }
    case 'THIS_CARD_IN_CENTER_ZONE': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      if (!fieldSigniStacks(ctx.ownerState).some(z => z?.includes(src))) return ctx.ownerState.left_field_attrs?.[src]?.zone === 1;
      return ctx.ownerState.field.signi[1]?.includes(src) ?? false;
    }
    case 'THIS_CARD_IS_DOWN': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(z => z?.includes(src));
      if (zoneIdx < 0) return false;
      return ctx.ownerState.field.signi_down?.[zoneIdx] ?? false;
    }
    case 'THIS_CARD_IS_UP': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(z => z?.includes(src));
      if (zoneIdx < 0) return ctx.ownerState.left_field_attrs?.[src]?.up ?? false;
      return !(ctx.ownerState.field.signi_down?.[zoneIdx] ?? false);
    }
    case 'CENTER_LRIG_IS_UP':
      return !(ctx.ownerState.field.lrig_down ?? false);
    case 'THIS_CARD_IS_ARMORED': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(z => z?.at(-1) === src);
      if (zoneIdx < 0) return false;
      return ctx.ownerState.field.signi_armor?.[zoneIdx] ?? false;
    }
    case 'THIS_CARD_IS_AWAKENED': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      return ctx.ownerState.awakened_signi?.includes(src) ?? false;
    }
    case 'THIS_CARD_IS_ACCED': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(z => z?.at(-1) === src);
      if (zoneIdx < 0) return false;
      return acceCardsAt(ctx.ownerState.field, zoneIdx).length >= (cond.minCount ?? 1);
    }
    // 「このシグニに【チャーム】が付いている場合」（§6.4 O-25(d)）。
    // ⚠`ActiveCondition` の `IS_SELF_CHARMED`（`effectEngine.checkActiveCondition`）と同実装＝両方揃えること。
    case 'THIS_CARD_IS_CHARMED': {
      const srcCh = ctx.sourceCardNum;
      if (!srcCh) return false;
      const zoneCh = ctx.ownerState.field.signi.findIndex(z => z?.at(-1) === srcCh);
      if (zoneCh < 0) return false;
      return (ctx.ownerState.field.signi_charms?.[zoneCh] ?? null) !== null;
    }
    // 「そのアタックがこのターンN度目の場合」（§6.4 O-25(d)）。
    // 🔑序数は**アタックしたプレイヤーのターン内通算**（シグニ1体あたりではない）＝
    //   `attacked_signi_ids` の件数＋ルリグアタック済み分。**解決中のアタック自身を含む**
    //   （`BattleScreen` は追記後の state で ON_ATTACK_SIGNI を収集する）。
    // ⚠アタックフェイズを追加するカードがあるので上限は決め打ちしない。
    case 'ATTACK_ORDINAL_THIS_TURN': {
      const stAO = st(cond.owner);
      const nAO = (stAO.attacked_signi_ids ?? []).length + (cond.signiOnly ? 0 : stAO.lrig_has_attacked ? 1 : 0);
      return cmp(nAO, cond.operator, cond.value);
    }
    case 'SIGNI_LEFT_FIELD_THIS_ATTACK_PHASE': {
      // 「そのアタックフェイズの間に〈owner〉のシグニ（filter一致）が場を離れていた場合」（§6.3 J-4・WX24-P2-075-E1）。
      // 記録は instanceId なので cardMap 照合には getCardNum を通す。⚠行き先は問わない。
      const st = cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
      // 🆕**`destination:'trash'` は行き先つきの履歴を読む**（§5.4 (b)・2026-09-06 第189バッチ）。
      //   🔴省略時は従来どおり行き先を問わない（既定を変えない＝`WX24-P2-075-E1` はこちら）。
      const left = cond.destination === 'trash'
        ? (st.signi_left_field_to_trash_this_attack_phase ?? [])
        : (st.signi_left_field_this_attack_phase ?? []);
      const n = left.filter(id => !cond.filter || matchesFilter(cardOf(ctx.cardMap, id), cond.filter)).length;
      return n >= (cond.minCount ?? 1);
    }
    case 'THIS_CARD_HAS_SOUL': {
      // 「このシグニに【ソウル】が付いている場合」（2026-08-27 Sheet1 B5・WXDi-P16-089-E1）。
      // ⚠`THIS_CARD_HAS_ATTACHED`（チャーム/アクセ/ソウルの合計）とは別物＝ソウル限定。
      const srcSoul = ctx.sourceCardNum;
      if (!srcSoul) return false;
      const zoneSoul = ctx.ownerState.field.signi.findIndex(z => z?.at(-1) === srcSoul);
      if (zoneSoul < 0) return false;
      return (ctx.ownerState.field.signi_soul?.[zoneSoul] ?? null) !== null;
    }
    case 'THIS_CARD_HAS_ATTACHED': {
      // 「このシグニにカードが付いている場合」＝【チャーム】/【アクセ】/【ソウル】の合計枚数（WXK10-049-E2）。
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(z => z?.at(-1) === src);
      if (zoneIdx < 0) return false;
      const f = ctx.ownerState.field;
      const n = (f.signi_charms?.[zoneIdx] ? 1 : 0)
        + acceCardsAt(f, zoneIdx).length
        + (f.signi_soul?.[zoneIdx] ? 1 : 0);
      return n >= (cond.minCount ?? 1);
    }
    case 'IS_DRIVE_STATE': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      return ctx.ownerState.lrig_riding_signi?.includes(src) ?? false;
    }
    case 'TURN_HAND_DISCARD_GTE':
      // owner 省略＝self（従来挙動）。'opponent' は「このターンに対戦相手が手札を捨てていた場合」（WD16-016）。
      return ((cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState).turn_hand_discarded_count ?? 0) >= cond.value;
    case 'SIGNI_BANISHED_THIS_TURN':
      // このターンに owner のシグニがN体以上バニッシュされていた場合（WXDi-P15-088 / WXK04-029）。
      // ⚠`signi_banished_this_turn` は **バニッシュされた側**の state に積まれる（BattleScreen の中央 diff）
      //   ＝「対戦相手のシグニがバニッシュされていた」は otherState を見る。
      return ((cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState).signi_banished_this_turn ?? 0) >= (cond.minCount ?? 1);
    case 'SELF_DECK_TO_TRASH_THIS_TURN': {
      // このターンに owner のデッキからカードがN枚以上トラッシュに置かれていた場合（WXDi-P03-065）。
      // 🆕`filter` 指定時は実体（`deck_to_trash_cards_this_turn`）を絞って数える（2026-08-31 続き748）。
      const stDT = cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
      const nDT = cond.filter
        ? (stDT.deck_to_trash_cards_this_turn ?? []).filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter)).length
        : (stDT.deck_to_trash_count_this_turn ?? 0);
      return nDT >= (cond.minCount ?? 1);
    }
      case 'HAND_DISCARDED_THIS_TURN': {
      // 🆕「このターンに owner が手札から〈filter〉のカードをN枚以上捨てていた場合」（2026-08-31 続き748）。
      //   ⚠実体（`turn_hand_discarded_cards`）を絞って数える＝**枚数カウンタでは filter を表せない**。
      //   filter 省略時も実体側だけを見て一本化する（両者は同じ地点で更新される）。
        const discardedHD = (cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState).turn_hand_discarded_cards ?? [];
        const nHD = cond.filter
          ? discardedHD.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter)).length
          : discardedHD.length;
        return nHD >= (cond.minCount ?? 1);
      }
    case 'SIGNI_RETURNED_TO_HAND_THIS_TURN': {
      // このターンにシグニがN体以上場から手札に戻っていた場合（WXK02-040/042/065）。
      // ⚠原文が「シグニが」と持ち主を言わない形は owner:'any'＝**両者の合算**で数える。
      // ⚠minCount 省略（＝1体以上）は**既存の boolean フラグも見る**＝カウンタ導入前に立った
      //   フラグだけの state でも従来どおり成立させる（過小実行への裏返りを避ける）。
      const rthStates = cond.owner === 'any' ? [ctx.ownerState, ctx.otherState]
        : [cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState];
      const rthMin = cond.minCount ?? 1;
      const rthCount = rthStates.reduce((n, st) => n + (st.signi_returned_to_hand_count_this_turn ?? 0), 0);
      if (rthMin <= 1) return rthStates.some(st => st.turn_signi_returned_to_hand === true) || rthCount >= 1;
      return rthCount >= rthMin;
    }
    case 'SAME_ZONE_HAS_GATE': {
      // このシグニ（sourceCardNum）と同じシグニゾーンに THE DOOR【ゲート】がある場合
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zi = s.field.signi.findIndex(z => z?.at(-1) === src);
      if (zi < 0) return false;
      return (s.own_gate_zones ?? []).includes(zi);
    }
    case 'SAME_ZONE_HAS_SEED': {
      // このシグニ（sourceCardNum）と同じシグニゾーンに【シード】がある場合。
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zi = s.field.signi.findIndex(z => z?.at(-1) === src);
      if (zi < 0) return false;
      return (s.field.signi_seeds?.[zi] ?? null) !== null;
    }
    case 'SAME_ZONE_HAS_TRAP': {
      // 🆕§5.3 `O-194`＝このシグニ（sourceCardNum）と同じシグニゾーンに【トラップ】がある場合。
      // ⚠場全体を見る `HAS_TRAP_IN_FIELD` とは別軸（`checkActiveCondition` 側と同じ式）。
      const srcTrap = ctx.sourceCardNum;
      if (!srcTrap) return false;
      const ziTrap = s.field.signi.findIndex(z => z?.at(-1) === srcTrap);
      if (ziTrap < 0) return false;
      return (s.field.signi_traps?.[ziTrap] ?? null) != null;
    }
    case 'SAME_ZONE_HAS_MAGIC_BOX': {
      // 🆕§5.3 `O-308`⑤＝このシグニと同じシグニゾーンに【マジックボックス】がある場合（`checkActiveCondition` 側と同じ式）。
      const srcMB = ctx.sourceCardNum;
      if (!srcMB) return false;
      const ziMB = s.field.signi.findIndex(z => z?.at(-1) === srcMB);
      if (ziMB < 0) return false;
      return (s.field.signi_magic_boxes?.[ziMB] ?? null) != null;
    }
    case 'FRONT_SIGNI': {
      // 🆕§5.3 `O-308`①＝このシグニの正面（相手ゾーン 2-zi）のシグニが filter を満たす場合（`checkActiveCondition` 側と同じ式）。
      //   🔴`ActiveCondition` にしか無かったので、【自】の発動条件「正面のシグニが凍結状態の場合」が書けず**無条件発動**だった。
      const srcFS = ctx.sourceCardNum;
      if (!srcFS) return false;
      const ziFS = s.field.signi.findIndex(z => z?.at(-1) === srcFS);
      if (ziFS < 0) return false;
      const frontZiFS = 2 - ziFS;
      const frontNumFS = o.field.signi[frontZiFS]?.at(-1);
      if (!frontNumFS) return false; // 正面が空＝不成立
      if (cond.filter && (!matchesFilter(cardOf(ctx.cardMap, frontNumFS), cond.filter, ctx.effectivePowers?.get(frontNumFS))
          || !matchesStateFilter(o, frontZiFS, cond.filter, ctx.cardMap))) return false;
      if (cond.compareToSelf) {
        const valFS = (num: string): number => cond.compareToSelf!.key === 'level'
          ? (parseInt(cardOf(ctx.cardMap, num)?.Level ?? '', 10) || 0)
          : (ctx.effectivePowers?.get(num) ?? (parseInt((cardOf(ctx.cardMap, num)?.Power ?? '').replace(/[^0-9]/g, ''), 10) || 0));
        if (!cmp(valFS(frontNumFS), cond.compareToSelf.operator, valFS(srcFS))) return false;
      }
      return true;
    }
    case 'LRIG_TYPE_COUNT':
      // 🆕§5.3 `O-194`＝センタールリグのルリグタイプ数（`checkActiveCondition` 側と同じ式）。
      return cmp(countCenterLrigTypes(st(cond.owner), ctx.cardMap), cond.operator, cond.value);
    case 'FIELD_HAS_GATE':
      return (st(cond.owner).own_gate_zones ?? []).length > 0;
    case 'THIS_CARD_HAS_UNDER': {
      // filter 指定時は下カードのいずれかがフィルタ一致（「下にレベルNのシグニがあるかぎり」等。WX24-P1-043）
      // subject:'lrig'＝**このルリグの下**＝グロウで積んだ `field.lrig` スタック（センター＋アシスト）。
      // ⚠既定（signi）は `field.signi` しか見ないので、ルリグ札で使うと常に false になる。
      const src = ctx.sourceCardNum;
      // 🆕2026-12-12 subject:'center_lrig'＝効果元によらず**あなたのセンタールリグの下**（`SPK06-05`「使用コストとして追加で、センタールリグの下から4枚」の払えるか）。
      if (cond.subject === 'center_lrig') {
        const n = Math.max(0, ctx.ownerState.field.lrig.length - 1);
        const ok = n >= (cond.minCount ?? 1);
        return cond.negate ? !ok : ok;
      }
      if (!src) return false;
      const stack = cond.subject === 'lrig'
        ? [ctx.ownerState.field.lrig, ctx.ownerState.field.assist_lrig_l, ctx.ownerState.field.assist_lrig_r]
            .find(z => z?.at(-1) === src)
        : fieldSigniStacks(ctx.ownerState).find(s => s?.at(-1) === src);
      // minCount は「下にカードがN枚以上ある場合」（省略=1）。filter 併用時は filter 一致だけを数える。
      const unders = (stack ?? []).slice(0, -1).filter(cn => {
        if (!cond.filter) return true;
        return matchesFilter(cardOf(ctx.cardMap, cn), cond.filter);
      });
      const hasMatch = unders.length >= (cond.minCount ?? 1) && unders.length <= (cond.maxCount ?? Infinity);
      return cond.negate ? !hasMatch : hasMatch;
    }
    case 'LRIG_LEVEL_EQ_OPP': {
      const myLrig = s.field.lrig.at(-1);
      const opLrig = o.field.lrig.at(-1);
      if (!myLrig || !opLrig) return false;
      const myLv = parseInt(ctx.cardMap.get(myLrig)?.Level ?? '-1', 10);
      const opLv = parseInt(ctx.cardMap.get(opLrig)?.Level ?? '-2', 10);
      return myLv === opLv;
    }
    case 'LRIG_LEVEL_CMP_OPP': {
      // 自分のセンタールリグのレベルが対戦相手のセンタールリグ より低い/以下/より高い/以上 の場合
      const myLrig = s.field.lrig.at(-1);
      const opLrig = o.field.lrig.at(-1);
      if (!myLrig || !opLrig) return false;
      const myLv = parseInt(ctx.cardMap.get(myLrig)?.Level ?? '', 10);
      const opLv = parseInt(ctx.cardMap.get(opLrig)?.Level ?? '', 10);
      if (isNaN(myLv) || isNaN(opLv)) return false;
      return cond.operator === 'lt' ? myLv < opLv
        : cond.operator === 'lte' ? myLv <= opLv
        : cond.operator === 'gt' ? myLv > opLv
        : myLv >= opLv;
    }
    case 'LRIG_NAME_CONTAINS': {
      const lrig = st(cond.owner).field.lrig.at(-1);
      if (!lrig) return false;
      return ctx.cardMap.get(lrig)?.CardName?.includes(cond.name) ?? false;
    }
    case 'LRIG_COLOR': {
      const lrig = st(cond.owner).field.lrig.at(-1);
      if (!lrig) return false;
      return ctx.cardMap.get(lrig)?.Color?.includes(cond.color) ?? false;
    }
    case 'LRIG_DECK_COUNT':
      return cmp(lrigDeckCardsOf(st(cond.owner), ctx.cardMap).length, cond.operator, cond.value);   // クラフトは「カード」に数えない
    case 'LRIG_TRASH_COUNT': {
      // ⚠使ったピースは除外される＝ここには入らない（「ピースを使用している」は `GAME_PIECE_USED`）。
      const types = cond.cardType
        ? (Array.isArray(cond.cardType) ? cond.cardType : [cond.cardType])
        : null;
      const cnt = ctx.ownerState.lrig_trash.filter(n => {
        // excludeSource: 使用中のカード自身（sourceCardNum）はまだルリグトラッシュに置かれていない扱い＝リコレクト判定
        if (cond.excludeSource && n === ctx.sourceCardNum) return false;
        const c = ctx.cardMap.get(n);
        if (!c) return false;
        if (types && !types.includes(c.Type as typeof types[number])) return false;
        return !cond.filter || matchesFilter(c, cond.filter);
      }).length;
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'GAME_PIECE_USED':
      // §5.3 `O-614`＝使用の記録だけを見る（ルリグトラッシュの枚数では数えない＝使わずに置かれた／除外された札で狂う）。
      return (ctx.ownerState.game_pieces_used_nums ?? []).some(n => {
        const c = ctx.cardMap.get(n);
        return !!c && (!cond.filter || matchesFilter(c, cond.filter));
      });
    case 'FIELD_CLASS_COUNT': {
      const cnt = fieldSigniStacks(st(cond.owner)).reduce((n, stack) => {
        const top = stack?.at(-1);
        if (!top) return n;
        return ctx.cardMap.get(top)?.CardClass?.includes(cond.story) ? n + 1 : n;
      }, 0);
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'SUBSCRIBER_COUNT':
      return cmp(ctx.ownerState.subscriber_count ?? 0, cond.operator, cond.value);
    // 場に付いている【チャーム】の枚数（signi_charms は「ゾーンごとに1枚 or null」）。
    case 'CHARM_COUNT':
      return cmp(charmsOnField(st(cond.owner)).length, cond.operator, cond.value);
    case 'ZONE_SUM_COUNT': {
      // 「〈ゾーンA〉と〈ゾーンB〉に〈filter〉のカードが合計N枚以上ある場合」。
      // ⚠数え方は `countFromZone` に一本化（filter/unitSize/per/distinctBy を共有）＝AND 近似では表せない軸。
      // 🆕§5.3 `O-214`＝`distinctAcrossZones` は**全ゾーンを合流させてから1度だけ distinct する**。
      //   🔴既定（ゾーンごとの `distinctBy` を足す形）は**同名が場とエナに1枚ずつあると 2 と数える**＝
      //   原文「場とエナに合計N**種類**」に対して過剰成立だった（`WXDi-CP01-031-E1`）。
      if (cond.distinctAcrossZones) {
        const key = cond.distinctAcrossZones;
        const keys = new Set<string>();
        const levelCards: CardData[] = [];
        for (const z of cond.zones) {
          for (const cardNum of zoneCardsOf(z, s, o, ctx.sourceCardNum)) {
            const card = cardOf(ctx.cardMap, cardNum);
            if (!card || (z.filter && !matchesFilter(card, z.filter))) continue;
            if (key !== 'name') { levelCards.push(card); continue; }
            if (card.CardName) keys.add(card.CardName);
          }
        }
        return cmp(key === 'name' ? keys.size : maxDistinctLevels(levelCards), cond.operator, cond.value);
      }
      const total = cond.zones.reduce(
        (n, z) => n + countFromZone(z, s, o, ctx.cardMap, ctx.sourceCardNum), 0);
      return cmp(total, cond.operator, cond.value);
    }
    case 'CENTER_LRIG_ATTACKED_THIS_TURN': {
      // このターンに owner のセンタールリグがアタックしていたか（`lrig_has_attacked` はターン開始時リセット）。
      const attacked = st(cond.owner).lrig_has_attacked ?? false;
      return cond.negate ? !attacked : attacked;
    }
    case 'FIELD_ATTACHED_COUNT': {
      // 「場のシグニに付いているカード／下に置かれているカード」の枚数（owner:'any' は両者を合算）。
      // ⚠付いているカード＝【チャーム】/【アクセ】/【ソウル】/裏向き付け（`THIS_CARD_HAS_ATTACHED` と同じ集合）。
      // include: 'attached'＝付いているカード／'under'＝下のカード／'both'＝合計／
      //          'soul'＝【ソウル】だけ／'zone'＝シグニゾーンにあるカード全部（場のシグニ本体も数える）
      const kind = cond.include ?? 'both';
      const countIn = (ps: typeof s): number => {
        const f = ps.field;
        if (kind === 'zone' && !cond.filter) return signiZoneCards(f).length;   // 🆕2026-12-13 公式FAQ `WXK11-017`
        let n = 0;
        for (let zi = 0; zi < 3; zi++) {
          // 🆕§5.3 `O-105`（2026-09-02）＝`filter` があるゾーンだけ数える（ホスト側の絞り）。
          //   ⚠**親シグニ（スタック最上段）で判定する**＝下に敷かれたカードの属性ではない。
          //   ⚠空ゾーンは filter の有無にかかわらず0なので、判定前に弾いても結果は変わらない。
          if (cond.filter) {
            const hostNum = f.signi[zi]?.[f.signi[zi]!.length - 1];
            if (!hostNum || !matchesFilter(cardOf(ctx.cardMap, hostNum), cond.filter)) continue;
          }
          if (kind === 'soul') { n += f.signi_soul?.[zi] ? 1 : 0; continue; }
          // 🆕'acce'＝【アクセ】だけ（2026-08-31 続き747・`WX18-075-E1`「【アクセ】が合計2枚以上ある場合」）。
          if (kind === 'acce') { n += acceCardsAt(f, zi).length; continue; }
          if (kind !== 'under') {
            n += (f.signi_charms?.[zi] ? 1 : 0)
              + acceCardsAt(f, zi).length
              + (f.signi_soul?.[zi] ? 1 : 0)
              + (f.signi_facedown_attached?.[zi]?.length ?? 0);
          }
          if (kind !== 'attached') n += Math.max(0, (f.signi[zi]?.length ?? 0) - (kind === 'zone' ? 0 : 1));
        }
        return n;
      };
      const total = cond.owner === 'any' ? countIn(s) + countIn(o) : countIn(st(cond.owner));
      return cmp(total, cond.operator, cond.value);
    }
    case 'VIRUS_COUNT':
      return cmp((st(cond.owner).field.signi_virus ?? []).reduce((sum, count) => sum + count, 0), cond.operator, cond.value);
    // 「この方法で（シグニを）公開したとき」（§5.3 `O-81`・`WX16-003-E3`）。
    // ⚠**効果オーナー自身の**使い捨てマーカーを読む（裏向き付けは自分のシグニにしか行われない）。
    case 'FACEDOWN_REVEALED_JUST':
      return (ctx.ownerState.facedown_revealed_just ?? [])
        .some(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter));
    case 'SELF_POWER_GTE': {
      const src = ctx.sourceCardNum;
      if (!src) return false;
      // 🆕2026-12-24＝解決時に確かめるので（RULES `R-80`）、その前に場を離れていたら離れる直前のパワーで見る。
      const pw = ctx.effectivePowers?.get(src) ?? ctx.ownerState.left_field_attrs?.[src]?.power ?? parseInt(ctx.cardMap.get(src)?.Power ?? '0', 10);
      return cmp(pw, cond.operator ?? 'gte', cond.value);
    }
    // タスク12(cxvii)：このシグニ自身の**実効レベル**。`ctx.effectivePowers` に相当するレベルの箱は
    // ExecCtx に無いので、`effectsMap` があれば `calcSigniLevels` でその場で計算する
    // （`DYNAMIC_LEVEL_BY_ENERGY` 等の動的レベルを拾う唯一の経路。表記レベルへ落とすと
    //  `WX20-Re18`＝表記2・閾値4/5 が一生 false になる）。
    case 'SELF_LEVEL_THRESHOLD': {
      const srcLv = ctx.sourceCardNum;
      if (!srcLv) return false;
      // 🔴2026-09-19＝**`calcSigniLevels` は instanceId（`WX20-Re18#1`）でキーを張る**（場のスタックの先頭をそのまま使う）。
      //   旧実装は `getCardNum(srcLv)`＝**素のカード番号**で引いていたので**必ず miss** し、
      //   `??` の右側＝**印字レベル**へ落ちていた＝`DYNAMIC_LEVEL_BY_ENERGY` 等の動的レベルが**一度も効かなかった**。
      //   実例＝`WX20-Re18`（幻獣　アカズキン）は印字 Lv2・エナ5枚につき+1 で、閾値4の【自】が**恒久 no-op**
      //   （実機 `wx20re18DynamicLevelAttackBanish` が恒久 FAIL だった真因）。
      //   ⚠**返り値の Map は素の `Map`**（`InstanceMap` ではない）＝`#` を落とすと引けない。
      //   ⚠`effectEngine.ts` 側の同名 case は `effectiveLevels?.get(sourceCardNum)`＝instanceId で引いていて正しい＝**両者を揃える**。
      const lvMap = ctx.effectsMap
        ? calcSigniLevels(ctx.ownerState, ctx.otherState, ctx.effectsMap, ctx.cardMap)
        : undefined;
      const lv = lvMap?.get(srcLv) ?? lvMap?.get(getCardNum(srcLv))
        ?? parseInt(cardOf(ctx.cardMap, srcLv)?.Level ?? '', 10);
      if (isNaN(lv)) return false;
      return cmp(lv, cond.operator, cond.value);
    }
    case 'IS_SELF_IN_SIDE_ZONE': {
      // このシグニが左（index 0）／右（index 2）／左か右（中央以外）のシグニゾーンにある場合。
      // ActiveCondition 版（effectEngine の checkActiveCondition）と同じ判定＝両方揃えて更新すること。
      const src = ctx.sourceCardNum;
      if (!src) return false;
      const zi = ctx.ownerState.field.signi.findIndex(s => s?.includes(src));
      if (zi < 0) return false;
      return cond.side === 'either' ? zi !== 1 : zi === (cond.side === 'left' ? 0 : 2);
    }
    case 'THIS_CARD_FROM_TRASH':
      // このシグニがトラッシュから場に出た場合（execAddToField で signi_played_from_trash に記録）
      return !!ctx.sourceCardNum && (ctx.ownerState.signi_played_from_trash?.includes(ctx.sourceCardNum) ?? false);
    case 'THIS_CARD_FROM_NON_HAND_THIS_TURN':
      return !!ctx.sourceCardNum && (ctx.ownerState.signi_played_from_non_hand_this_turn?.includes(ctx.sourceCardNum) ?? false);
    // 🆕「このターンにこのシグニが〈zone〉から場に出ていた場合」（2026-08-31 続き748・`WXDi-P06-070-E1`）。
    case 'THIS_CARD_FROM_ZONE_THIS_TURN': {
      const origins = ctx.ownerState.signi_placed_origin_this_turn ?? [];
      // 🆕`anySigni`＝「あなたのシグニが**1体以上**〈zone〉から場に出ていた場合」（§5.3 `O-319`・第273バッチ）。
      //   ⚠entry は `"<instanceId>:<zone>"` なので**末尾一致**で読む（instanceId には `#N` が付く）。
      if (cond.anySigni) return cond.zones.some(z => origins.some(e => e.endsWith(`:${z}`)));
      if (!ctx.sourceCardNum) return false;
      return cond.zones.some(z => origins.includes(`${ctx.sourceCardNum}:${z}`));
    }
    // 🆕トリガー元カードの属性で分岐する（2026-08-31 続き748・`WXK05-065-E1`）。
    case 'TRIGGER_SOURCE_MATCHES': {
      const trg = ctx.triggeringCardNum;
      if (!trg) return false;                      // 参照不能は不成立（fail-closed）
      return matchesFilter(cardOf(ctx.cardMap, trg), cond.filter);
    }
    // 🆕**公開領域**の集合条件（2026-08-31 続き748）。場（シグニ頂点＋ルリグ）／エナ／トラッシュ／
    //   ルリグトラッシュ／チェックゾーン。⚠デッキ・手札・ライフクロス（裏向き）は数えない。
    case 'PUBLIC_ZONE_MATCH': {
      const stPZ = cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
      const cardsPZ = [
        ...stPZ.field.signi.map(stack => stack?.at(-1)).filter((n): n is string => !!n),
        ...[stPZ.field.lrig?.at(-1), stPZ.field.assist_lrig_l?.at(-1), stPZ.field.assist_lrig_r?.at(-1)]
          .filter((n): n is string => !!n),
        ...stPZ.energy, ...stPZ.trash, ...stPZ.lrig_trash, ...checkZoneCards(stPZ),
      ];
      const subjectsPZ = cardsPZ.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.subjectFilter));
      if (cond.mode === 'all') {
        // ⚠subject が0枚なら**不成立**（空集合を真にすると「盤面が空なら常に発動」へ裏返る）。
        return subjectsPZ.length >= (cond.minCount ?? 1)
          && subjectsPZ.every(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter));
      }
      return subjectsPZ.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter)).length >= (cond.minCount ?? 1);
    }
    case 'THIS_CARD_FROM_DECK':
      return !!ctx.sourceCardNum && (ctx.ownerState.signi_played_from_deck?.includes(ctx.sourceCardNum) ?? false);
    case 'THIS_CARD_PLACED_BY_CLASS': {
      // このシグニが＜X＞のシグニの効果によって場に出ていた場合（出自条件・WX26-CP1-048）。
      // signi_placed_by_source に記録された発生源カードの Type / CardClass を照合する。
      // 🔑cardClass 指定時だけ従来どおりシグニ限定。Type 指定だけの条件でスペル／アーツ／ルリグを
      //   早期 return すると、条件が永久に成立しない。
      if (!ctx.sourceCardNum) return false;
      const srcPBC = ctx.ownerState.signi_placed_by_source?.[ctx.sourceCardNum];
      if (!srcPBC) return false;
      if (!cond.cardClass && !cond.sourceCardTypes) return true;
      const srcCardPBC = cardOf(ctx.cardMap, srcPBC);
      if (!srcCardPBC) return false;
      if (cond.sourceCardTypes && !cond.sourceCardTypes.includes(srcCardPBC.Type)) return false;
      if (!cond.cardClass) return true;
      if (!isSigniCard(srcCardPBC)) return false;
      const wantedClass = cond.cardClass;
      return (srcCardPBC.CardClass ?? '').split(/[/／]/).map(s => s.trim()).some(c => c.includes(wantedClass));
    }
    case 'LAST_PROCESSED_SHARES_COLOR_WITH_LRIG': {
      // 直前に処理したカード（lastProcessed）が指定プレイヤーのセンタールリグと共通する色を持つ場合（WX26-CP1-048）。
      const lpSC = ctx.lastProcessedCards?.[0];
      if (!lpSC) return false;
      const lpColors = (cardOf(ctx.cardMap, lpSC)?.Color ?? '').split(/[/／、,]/).map(c => c.trim()).filter(Boolean);
      if (lpColors.length === 0) return false;
      const lrigTopSC = st(cond.owner).field.lrig.at(-1);
      if (!lrigTopSC) return false;
      const lrigColorSC = cardOf(ctx.cardMap, lrigTopSC)?.Color ?? '';
      return lpColors.some(c => lrigColorSC.includes(c));
    }
    case 'FIELD_SIGNI_POWER_COUNT': {
      const cnt = fieldSigniStacks(st(cond.owner)).reduce((n, stack) => {
        const top = stack?.at(-1);
        if (!top) return n;
        const pw = ctx.effectivePowers?.get(top) ?? parseInt(ctx.cardMap.get(top)?.Power ?? '0', 10);
        return pw >= cond.minPower ? n + 1 : n;
      }, 0);
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'LIFE_COMPARE_OPP':
      return cmp(s.life_cloth.length - o.life_cloth.length, cond.operator, cond.value ?? 0);
    // 手札/エナの両プレイヤー比較（LIFE_COMPARE_OPP と同じ向き＝cmp(自分, op, 相手)）。タスク12(lxiii)
    case 'HAND_COMPARE_OPP':
      return cmp(s.hand.length, cond.operator, o.hand.length);
    case 'ENERGY_COMPARE_OPP':
      return cmp(s.energy.length, cond.operator, o.energy.length);
    // 🆕**同一プレイヤーの2ゾーンの枚数比較**（2026-08-30 §5.2 カード単位バッチ第3回・`WX24-P4-053-E1`）。
    // ⚠上の2本（HAND/ENERGY_COMPARE_OPP）は「同じゾーンを両プレイヤーで」比較する別軸＝代用にならない。
    // ⚠**`HAND_COUNT{value:{$ref:…}}` では書けない**＝条件側の `value` は `resolveNum` が `$ref` を
    //   黙って 0 にするので「手札0枚以下」に化ける。ゾーン数え上げは `countFromZone` 1本へ寄せる。
    case 'ZONE_COUNT_COMPARE':
      // 🆕`offset`＝右辺に足す下駄（「対戦相手より2体以上少ない」＝ left <= right - 2）。
      return cmp(
        countFromZone(cond.left, s, o, ctx.cardMap, ctx.sourceCardNum),
        cond.operator,
        countFromZone(cond.right, s, o, ctx.cardMap, ctx.sourceCardNum) + (cond.offset ?? 0),
      );
    case 'EFFECTIVE_LRIG_LIMIT_GTE':
      return !!ctx.effectsMap && computeEffectiveLrigLimit(
        s, o, ctx.cardMap, ctx.effectsMap, ctx.isOwnerTurn ?? true,
      ) >= cond.value;
    case 'DURING_PHASE':
      return cond.phases.includes(ctx.currentPhase ?? '');
    // 対戦相手のシグニがアタックしている最中か（アタック宣言済み・バトル未解決＝pending_signi_battle）。
    // turn_phase は所有者を持たない単一値なので「相手のアタックステップ」はフェイズ名では表せない（Opusタスク12(cx)）。
    case 'OPP_SIGNI_ATTACKING':
      return !!ctx.otherState.pending_signi_battle;
    case 'AND':
      return cond.conditions.every(c => evalCondition(c, ctx));
    case 'OR':
      return cond.conditions.some(c => evalCondition(c, ctx));
    // IS_MY_TURN / IS_OPPONENT_TURN は実行時には判定できない（executor は常にオーナー視点）ため、
    // どちらもプレースホルダとして true を返す。実際のターン判定は収集側（BattleScreen）が condHas で行う。
    case 'IS_MY_TURN':            return true;
    case 'IS_OPPONENT_TURN':      return true;
    // IS_BETTING: このアーツ/スペルでベットを宣言していたか（is_betting_this_effect）。
    // 「あなたがベットしていた場合、代わりに」の択一に使う（CONDITIONAL then=強化 / else=基本）。
    case 'IS_BETTING': {
      // negate=true は「ベットしていなかった場合」（`WD20-006-E1` の「次のあなたのターンをスキップする」）。
      const betting = !!ctx.ownerState.is_betting_this_effect &&
        (cond.minCoins == null || (ctx.ownerState.bet_coins_paid ?? 0) >= cond.minCoins);
      return cond.negate ? !betting : betting;
    }
    case 'IS_BOOSTING':           return !!ctx.ownerState.is_boosting_this_effect;
    // 🆕このターンの owner のリフレッシュ回数（`PR-205-E1`「このターンであなたの最初のリフレッシュである場合」）。
    // ⚠`refresh.ts` が**リフレッシュ処理の中で先に加算**するので、ON_REFRESH 収集時点で 1回目＝1。
    case 'REFRESH_COUNT_THIS_TURN':
      return cmp(st(cond.owner).refresh_count_this_turn ?? 0, cond.operator, cond.value);
    case 'ANY_PLAYER_REFRESHED_THIS_TURN':
      return (ctx.ownerState.refresh_count_this_turn ?? 0) > 0
        || (ctx.otherState.refresh_count_this_turn ?? 0) > 0;
    case 'BEAT_CONDITION': {
      const beatZone = ctx.ownerState.field.beat_zone ?? [];
      return checkBeatCondition(beatZone, cond.condText, ctx.cardMap);
    }
    case 'LAST_PROCESSED_SHARE_COLOR': {
      // lastProcessedCards 全てに共通する色が1つ以上あるか（「それらがそれぞれ共通する色を持つ場合」。WDK10-008）
      const lst = ctx.lastProcessedCards ?? [];
      if (lst.length === 0) return false;
      const colorSets = lst.map(n => splitColors(cardOf(ctx.cardMap, n)?.Color));
      const common = colorSets.reduce((acc, cols) => acc.filter(c => cols.includes(c)), colorSets[0]);
      return common.length > 0;
    }
    case 'PAID_ADDITIONAL_COST':  return false; // execSequence の look-ahead で処理済みのため通常到達しない
    case 'COND_STUB':             return true;
    case 'OPPONENT_NOT_PAID':            return ctx.ownerState.opponent_paid_optional_cost !== true;
    case 'SELF_OPTIONAL_EFFECT_TAKEN':  return ctx.ownerState.self_optional_effect_taken === true;
    case 'PRE_USE_COST_PAID': {
      const pu = ctx.ownerState.spell_pre_use_cost;
      return !!pu && pu.paid && pu.cardNum === ctx.sourceCardNum && pu.count >= (cond.minCount ?? 1);
    }
    case 'HAS_BOND': {
      const name = cond.cardName ?? (ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum)?.CardName : undefined);
      if (!name) return false;
      return ctx.ownerState.bonds?.includes(name) ?? false;
    }
    case 'ACTIVATED_DISCARD_COUNT_GTE':
      return (ctx.ownerState.last_activated_discard_count ?? 0) >= cond.value;
    // ── §3 タスク6「代わりに」B1残（per-target 値すり替えの置換ゲート）
    case 'OPP_CARDS_MOVED_TO_DECK_THIS_TURN':
      return cmp(ctx.ownerState.opp_cards_moved_to_deck_this_turn ?? 0, cond.operator, cond.value);
    case 'SELF_DECK_TO_ENERGY_THIS_TURN':
      return cmp(ctx.ownerState.self_deck_to_energy_this_turn ?? 0, cond.operator, cond.value);
    // 🆕§5.3 `O-321`/`O-315`/`O-308`③（2026-09-11 第275）＝「このターンにエナゾーンへ置かれた」台帳を読む。
    //   ⚠**`causes` 省略＝全部数える**（原文が由来を書いていないときはルール処理も含む）。
    //   ⚠**`filter` を渡すのに判定材料（cardMap）が無ければ数えない**（fail-closed）＝
    //     素通りさせると「＜植物＞が置かれていた場合」が**何を置いても成立**する条件に化ける。
    case 'ENERGY_PLACED_THIS_TURN': {
      const stEP = cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
      const nEP = countEnergyPlacedThisTurn(stEP, {
        causes: cond.causes, filter: cond.filter,
        cardMap: ctx.cardMap, matches: matchesFilter, getCardNum,
      });
      return nEP >= (cond.minCount ?? 1);
    }
    case 'SELECTED_COLOR':
      return (ctx.ownerState.story_overrides?.['__selected_colors__']?.split(',') ?? []).includes(cond.color);
    case 'BEAT_ZONE_COUNT':
      return cmp(ctx.ownerState.field.beat_zone?.length ?? 0, cond.operator, cond.value);
    // 🆕「あなたのチェックゾーンにあるカードがN枚以下の場合」（§5.3 `O-143`）。
    //   ⚠**`check` と `check_rest` の両方**を数える（`checkZoneCards`）＝片方だけだと原文と合わない。
    case 'CHECK_ZONE_COUNT': {
      // 🆕`filter` 指定時は**一致するカードだけ**を数える（`WX13-005B-E1`＝「チェックゾーンにスペルがある場合」）。
      const czCards = checkZoneCards(cond.owner === 'opponent' ? ctx.otherState : ctx.ownerState);
      const czCount = cond.filter
        ? czCards.filter(n => matchesFilter(cardOf(ctx.cardMap, n), cond.filter)).length
        : czCards.length;
      return cmp(czCount, cond.operator, cond.value);
    }
    case 'THIS_CARD_UPPED_FROM_DOWN_THIS_TURN':
      return !!ctx.sourceCardNum && (ctx.ownerState.upped_from_down_this_turn ?? []).includes(ctx.sourceCardNum);
    case 'COST_TRASHED_PUPPET':
      return ctx.ownerState.last_cost_trashed_puppet === true;
    case 'COST_DISCARDED_SIGNI_LEVEL':
      return (ctx.ownerState.last_discarded_signi_level ?? -1) === cond.level;
    case 'COST_TRASHED_MATCHES': {
      // 直前のコスト支払いでトラッシュへ送ったカードに filter 一致が1枚以上あるか（§3タスク6 C）。
      // minCount 指定時は**枚数閾値**（§6.4 O-35・続き530）＝「この方法でカードをN枚以上トラッシュに置いた場合」。
      const costMatched = (ctx.ownerState.last_cost_trashed_cards ?? [])
        .filter(n => matchesFilter(cardOf(ctx.cardMap, n), cond.filter));
      const count = cond.distinctColors
        ? new Set(costMatched.flatMap(n => splitColors(cardOf(ctx.cardMap, n)?.Color))).size
        : costMatched.length;
      return count >= (cond.minCount ?? 1);
    }
    case 'ENERGY_TRASH_COLOR_COUNT_GTE':
      return (ctx.ownerState.last_energy_trash_color_count ?? 0) >= cond.value;
    case 'NOT_PLAYED_NON_DISSONA_SPELL_THIS_TURN':
      return !ctx.ownerState.non_dissona_spell_played_this_turn;
    case 'DECK_TOP_SHARES_COLOR_WITH_LRIG': {
      // デッキの一番上のカードと共通する色を持つルリグ（センター＋アシスト）が場にいるか（G157）
      const ps = st(cond.owner);
      const topNum = ps.deck[0];
      if (!topNum) return false;
      const topColors = (ctx.cardMap.get(topNum)?.Color ?? '').split(/[/／、,]/).map(c => c.trim()).filter(Boolean);
      if (topColors.length === 0) return false;
      const lrigNums = [ps.field.lrig.at(-1), ps.field.assist_lrig_l?.at(-1), ps.field.assist_lrig_r?.at(-1)].filter((n): n is string => !!n);
      return lrigNums.some(ln => {
        const lc = ctx.cardMap.get(ln)?.Color ?? '';
        return topColors.some(c => lc.includes(c));
      });
    }
    case 'FIELD_SIGNI_ALL_DISTINCT_CLASS': {
      // 場のシグニが互いに共通するクラス（CardClass）を持たない場合（プライマル系。G158）
      const ps = st(cond.owner);
      const classSets = ps.field.signi
        .map(stack => stack?.at(-1))
        .filter((n): n is string => !!n)
        .map(n => new Set(signiClassesOf(ctx.cardMap.get(n)?.CardClass)));
      if (classSets.length === 0) return false;   // 公式FAQ `WX25-P1-026`＝シグニが0体なら条件を満たさない（1体なら満たす）
      for (let i = 0; i < classSets.length; i++) {
        for (let j = i + 1; j < classSets.length; j++) {
          for (const cl of classSets[i]) if (classSets[j].has(cl)) return false;
        }
      }
      return true;
    }
    case 'FIELD_SIGNI_SHARE_CLASS': {
      // 「あなたの場に〈色〉のシグニが N 体あり、**それらが共通するクラスを持つ**場合」（`WX09` の5色サイクル）。
      // 🔑**クラスの刻み方は `splitClasses` に一本化**（「精武：アーム」＝上位「精武」＋下位「アーム」の2トークン）。
      //   公式解釈が変わってもあの1箇所を直せば全ゾーンの判定が揃う、というのがこのコードベースの規約。
      // ⚠**上の `FIELD_SIGNI_ALL_DISTINCT_CLASS` の否定ではない**＝あちらは「場の**全**シグニが互いに異クラス」。
      //   こちらは「**色で絞った**シグニが**全員で1つ以上のクラスを共有**」＝別物（§5-5e＝似た語彙を流用しない）。
      // ⚠**色が一致するシグニが `count` 未満なら false**（fail-closed）。原文は3体＝盤面全埋まりが前提で、
      //   ここを緩めると「2体しかいないのに成立」＝過剰実行に倒れる。
      const psSC = st(cond.owner);
      const nums = psSC.field.signi
        .map(stack => stack?.at(-1))
        .filter((n): n is string => !!n);
      const matched = cond.color
        ? nums.filter(n => splitColors(ctx.cardMap.get(n)?.Color).includes(cond.color!))
        : nums;
      if (matched.length < cond.count) return false;
      const classSets = matched.map(n => new Set(splitClasses(ctx.cardMap.get(n)?.CardClass)));
      if (classSets.some(set => set.size === 0)) return false;   // クラスを持たないカードが混ざれば共有できない
      const [head, ...rest] = classSets;
      for (const cl of head) if (rest.every(set => set.has(cl))) return true;
      return false;
    }
    case 'LAST_PROCESSED_COUNT_GTE': {
      const matched = (cond.arrivedOnly ? arrivedCards(ctx) : ctx.lastProcessedCards ?? []).length >= cond.value;
      return cond.negate ? !matched : matched;
    }
    case 'LAST_PROCESSED_SIGNI_LEVEL_PARITY_DIFFERS_FROM_DECLARED': {
      const signi = (ctx.lastProcessedCards ?? [])
        .map(cn => ctx.cardMap.get(cn))
        .find(card => isSigniCard(card));
      const declared = ctx.ownerState.declared_number;
      if (!signi || (declared !== 0 && declared !== 1)) return false;
      return levelOptionsOf(signi).some(level => Math.abs(level % 2) !== declared);
    }
    case 'LAST_PROCESSED_LEVEL_SUM': {
      // 多段分岐は前枝の処理で lastProcessedCards が上書きされるため、明示退避した対象も参照できる。
      const processed = cond.source === 'stored_targets'
        ? (ctx.storedTargetCards ?? [])
        : cond.source === 'cost_deck_trashed' ? (ctx.ownerState.last_cost_deck_trashed ?? [])
        : (ctx.lastProcessedCards ?? []);
      // 🔴2026-12-23（公式FAQ `WD21-012`・`WX18-006`）＝レベルの読み替えができる札は1枚ずつ好きなレベルで数える
      //   （「それらのレベルが１，１，２であったとしても３，３，４として扱い」）＝作れる合計のどれかが条件に合えばよい。旧＝印刷のレベルだけ。
      let sums = new Set<number>([0]);
      for (const cn of processed) {
        const c: CardData | undefined = cardOf(ctx.cardMap, cn);
        // スペルを「レベル１のシグニとして扱ってもよい」札＝数えない（0）か1。
        const lvs = isSigniType(c?.Type) ? levelOptionsOf(c) : c?.treatAs ? [0, ...levelOptionsOf(c.treatAs)] : [];
        if (lvs.length === 0) continue;
        sums = new Set([...sums].flatMap(x => lvs.map(l => x + l)));
      }
      return [...sums].some(sum => cmp(sum, cond.operator, cond.value));
    }
    case 'TRASHED_DISTINCT_LEVELS_GTE': {
      // この方法でトラッシュしたシグニ(lastProcessedCards)のうち、相異なるレベルが cond.count 種以上か（WX03-015）
      const processedTDL = ctx.lastProcessedCards ?? [];
      const signiTDL = processedTDL.map(cn => ctx.cardMap.get(cn)).filter(c => isSigniCard(c));
      // 読み替えできる札は、1枚ずつ別のレベルに割り当てられる（公式FAQ `WD21-012`）。
      if (cond.allSameLevel) return signiTDL.length > 0 && hasCommonLevel(signiTDL);
      if (cond.allSigniDistinct) return maxDistinctLevels(signiTDL) === signiTDL.length;
      return maxDistinctLevels(processedTDL.map(cn => { const c: CardData | undefined = ctx.cardMap.get(cn); return isSigniType(c?.Type) ? c : c?.treatAs; })) >= cond.count;
    }
    case 'TRASHED_STORY_COUNT_GTE': {
      // この方法でトラッシュしたシグニ(lastProcessedCards)のうち、＜story＞クラスが cond.count 体以上か（WX03-021）
      const processedTS = ctx.lastProcessedCards ?? [];
      let nTS = 0;
      for (const cn of processedTS) {
        const c = ctx.cardMap.get(cn);
        if (!isSigniCard(c)) continue;
        if (c.CardClass?.includes(cond.story)) nTS++;
      }
      return nTS >= cond.count;
    }
    case 'TRASH_COUNT':
      return cmp(st(cond.owner).trash.length, cond.operator, cond.value);
    case 'LAST_PROCESSED_HAS_BURST': {
      const proc = ctx.lastProcessedCards ?? [];
      if (proc.length === 0) return false;
      const c = ctx.cardMap.get(proc[0]);
      const printedBurst = !!c?.LifeBurst
        && c.LifeBurst !== '-'
        && c.LifeBurst !== ''
        && c.LifeBurst !== '0';
      // 🆕2026-12-04＝**効果で得たライフバーストも「持つ」**（公式FAQ `WD06-006`＝《火鳥風月　遊月・肆》の【常】で
      //   すべてのカードが【ライフバースト】を持つなら、《クロス・クラッシュ・フラッシュ》はトラッシュに置けない）。
      //   付与はそのカードの持ち主の場から読む（`allZoneBurstGrantMatches`＝ライフクラッシュの処理と同じ判定）。
      const holderLPB = ctx.otherState.life_cloth.includes(proc[0]) ? ctx.otherState : ctx.ownerState;
      const hasBurst = printedBurst || (!!ctx.effectsMap
        && allZoneBurstGrantMatches(proc[0], holderLPB, ctx.cardMap, ctx.effectsMap, true));
      return cond.negate ? !hasBurst : hasBurst;
    }
    case 'LAST_PROCESSED_HAS_TYPE': {
      // この方法で直前に処理した（トラッシュ等）カードの中に指定Type（'スペル'等）が含まれるか（G164）
      const proc = ctx.lastProcessedCards ?? [];
      return proc.some(cn => ctx.cardMap.get(cn)?.Type === cond.cardType);
    }
    case 'LAST_PROCESSED_LEVEL_EQ_FRONT_SIGNI': {
      const processed = ctx.lastProcessedCards?.[0];
      const source = ctx.sourceCardNum;
      if (!processed || !source) return false;
      // 正面の解決は effectExecutor の resolveFrontOfSelfCardNum と同規約（発生源はスタックのトップに限る）。
      // ⚠execUtils → effectExecutor は循環 import になるため、ここでは同じ式を保つ形で揃える。
      const sourceZi = ctx.ownerState.field.signi.findIndex(stack => stack?.at(-1) === source);
      if (sourceZi < 0) return false;
      const front = ctx.otherState.field.signi[2 - sourceZi]?.at(-1);
      if (!front) return false;
      const frontLevel = fieldLevelOf(front, ctx.ownerState, ctx.otherState, ctx.cardMap);
      return levelOptionsOf(cardOf(ctx.cardMap, processed)).includes(frontLevel);
    }
    case 'LAST_PROCESSED_MATCHES': {
      if (cond.levelAs !== undefined) { const { levelAs, ...c } = cond; return evalCondition(c as import('../types/effects').Condition, withLevelAs(ctx.lastProcessedCards ?? [], levelAs, ctx)); }
      // 直前に処理/公開/選択したカード(lastProcessedCards)のフィルタ付き件数・種類数・集合条件。
      // 旧 minCount は gte のまま互換維持し、operator/value で eq/lte 等も表す。
      const procM = cond.fixedCardNums ?? (cond.targetsStored ? ctx.storedTargetCards : ctx.lastProcessedCards) ?? [];
      const centerLevel = cond.levelLteCenterLrig
        ? (() => {
            const lrig = st(cond.levelLteCenterLrig!).field.lrig.at(-1);
            if (!lrig) return undefined;
            const n = parseInt(cardOf(ctx.cardMap, lrig)?.Level ?? '', 10);
            return Number.isFinite(n) ? n : undefined;
          })()
        : undefined;
      // ゾーン状態フィルタ（hasCharm/isFrozen/infected 等）が指定された場合は、直前に処理したカードを
      // 場から探してゾーン状態も照合する（「それに【チャーム】が付いている場合」WX25-P2-102/107/109。
      // matchesFilter は CardData のみで hasCharm 等を黙って無視するため、この補助照合が要る）。
      const ZONE_STATE_KEYS = ['hasCharm', 'hasAcce', 'hasSoul', 'hasUnderCards', 'hasAttachedOrUnder', 'infected', 'isDown', 'isFrozen', 'isAwakened', 'isUp', 'isArmored', 'inGateZone', 'inPlacedGateZone', 'centerZoneOnly', 'zoneSide', 'noAbilities'] as const;
      const needsZoneState = !!cond.filter && ZONE_STATE_KEYS.some(k => (cond.filter as Record<string, unknown>)[k] !== undefined);
      // 🔴🆕**§5.0（2026-09-08・`WX13-048-E1`）＝`nameEqDeclaredName` は `matchesFilter` が読まないキー。**
      //   契約は「`resolveDynamicFilter` が `cardNames`（完全一致）へ解決してから使う」（`effectExecutor.ts:3021`）で、
      //   その解決を通らないこの条件型に素で載せると **`matchesFilter` が黙って無視して無条件成立**する
      //   ＝「宣言していないカードでも『宣言したカードの場合』の枝が通る」過剰実行になる。
      //   ⇒ **ここで明示的に解決する**（未宣言なら不成立＝fail-closed）。
      const declaredNameLPM = ctx.ownerState.declared_card_name;
      // §5.0 第233バッチ＝levelEqDeclaredNumber も matchesFilter が直接は読まない動的キー。
      // DECLARE_NUMBER の保存先をここで解決し、未宣言時は name と同じく fail-closed にする。
      const declaredLevelLPM = ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level;
      const matchedCards = procM.filter(cn => {
        const card = cardOf(ctx.cardMap, cn);
        if (cond.filter?.nameEqDeclaredName
            && (!declaredNameLPM || card?.CardName !== declaredNameLPM)) return false;
        if (cond.filter?.levelEqDeclaredNumber) {
          if (declaredLevelLPM === undefined || !levelOptionsOf(card).includes(declaredLevelLPM)) return false;
        }
        // noAbilities は CardData 単体ではなく場の `abilities_removed` も見るため、静的判定から外す。
        // ZONE_STATE_KEYS が findFieldZoneState を起動し、唯一の判定 hasNoAbility へ渡す。
        // ⚠`nameEqDeclaredName` も同じ理由で `matchesFilter` へ渡さない（上で解決済み）。
        // 🆕§5.3 `O-555`(c)（2026-12-01）＝`levelEqTrigger`（「そのシグニと同じレベルの」＝トリガー元と同じレベル）も
        //   `matchesFilter` が読まない動的キー＝旧は無視されて**どのレベルでも成立**していた（`WX26-P2-027-E2`）。
        //   トリガー元が無ければ不成立（fail-closed）。
        if (cond.filter?.levelEqTrigger) {
          const trig = ctx.triggeringCardNum ? cardOf(ctx.cardMap, ctx.triggeringCardNum) : undefined;
          const trigLevel = parseInt(trig?.Level ?? '', 10);
          if (!Number.isFinite(trigLevel) || !levelOptionsOf(card).includes(trigLevel)) return false;
        }
        // 🆕2026-12-26（`WX24-P4-105-E1`）＝「あなたの場にそのカードと共通する色を持つルリグがいる場合」も `matchesFilter` が読まない動的キー。
        if (cond.filter?.colorMatchesAnyLrig) {
          const f = ctx.ownerState.field;
          const lrigColors = [f.lrig.at(-1), f.assist_lrig_l?.at(-1), f.assist_lrig_r?.at(-1)].flatMap(n => (n ? splitCardColors(cardOf(ctx.cardMap, n)?.Color) : undefined) ?? []);
          if (!(splitCardColors(card?.Color) ?? []).some(c => lrigColors.includes(c))) return false;
        }
        const cardFilter = (cond.filter?.noAbilities !== undefined
          || cond.filter?.nameEqDeclaredName || cond.filter?.levelEqDeclaredNumber || cond.filter?.levelEqTrigger)
          ? { ...cond.filter, noAbilities: undefined, nameEqDeclaredName: undefined, levelEqDeclaredNumber: undefined, levelEqTrigger: undefined }
          : cond.filter;
        // 🔴2026-12-30（`WXDi-CP02-035-E1`「それのパワーが15000以上の場合」）＝場にいれば実効パワー、離れたなら離れる直前のパワー（旧＝印刷値）。
        const powerLPM = cardFilter?.powerRange === undefined ? undefined
          : fieldSigniStacks(ctx.ownerState).concat(fieldSigniStacks(ctx.otherState)).some(z => z?.at(-1) === cn) ? ctx.effectivePowers?.get(cn)
            : (ctx.ownerState.left_field_attrs?.[cn] ?? ctx.otherState.left_field_attrs?.[cn])?.power;
        if (!matchesFilter(card, cardFilter, powerLPM)) return false;
        if (cond.levelLteCenterLrig) {
          if (centerLevel === undefined || !isSigniCard(card)) return false;
          if (!levelOptionsOf(card).some(level => level <= centerLevel)) return false;
        }
        if (needsZoneState) {
          const loc = findFieldZoneState(cn, ctx);
          if (!loc) return false;
          if (cond.filter?.noAbilities !== undefined
              && cond.filter.noAbilities !== fieldSigniHasNoAbility(cn, loc.state, ctx)) return false;
          if (!matchesStateFilter(loc.state, loc.zoneIdx, cardFilter, ctx.cardMap)) return false;
        }
        return true;
      });
      if (cond.requiredCardNames && !cond.requiredCardNames.every(name =>
        matchedCards.some(cn => cardOf(ctx.cardMap, cn)?.CardName === name))) return false;
      if (cond.requiredDistinctColors) {
        // 「1枚が青で、もう1枚が黒」などは、各色を別カードへ割り当てる必要がある。
        // 単純な色条件のANDだと青黒の多色1枚が両方を満たすため、少数集合の完全マッチングで判定する。
        const assign = (colorIndex: number, used: Set<string>): boolean => {
          if (colorIndex >= cond.requiredDistinctColors!.length) return true;
          const colorSlot = cond.requiredDistinctColors![colorIndex];
          const acceptedColors = Array.isArray(colorSlot) ? colorSlot : [colorSlot];
          for (const cn of matchedCards) {
            if (used.has(cn)) continue;
            const colors = [...(cardOf(ctx.cardMap, cn)?.Color ?? '')].filter(c => '白赤青緑黒'.includes(c));
            if (!acceptedColors.some(color => colors.includes(color))) continue;
            used.add(cn);
            if (assign(colorIndex + 1, used)) return true;
            used.delete(cn);
          }
          return false;
        };
        if (!assign(0, new Set<string>())) return false;
      }
      // 🆕§5.3 `O-555`(k)（2026-12-01）＝「この方法で**それぞれ共通する色を持たない**カードN枚を〜した場合」（`WX26-P2-046-E1`）。
      //   どの2枚も共通の色を持たないこと（無色は色を持たない＝どれとも共通しない）。満たさなければ不成立。
      if (cond.noSharedColor) {
        const colorsOf = (cn: string) => new Set([...(cardOf(ctx.cardMap, cn)?.Color ?? '')].filter(c => '白赤青緑黒'.includes(c)));
        for (let i = 0; i < matchedCards.length; i++) {
          const ci = colorsOf(matchedCards[i]);
          for (let j = i + 1; j < matchedCards.length; j++) {
            if ([...colorsOf(matchedCards[j])].some(c => ci.has(c))) return false;
          }
        }
      }
      let sharedCount: number | undefined;
      if (cond.shareClass) {
        const counts = new Map<string, number>();
        for (const cn of matchedCards) {
          const classes = new Set(signiClassesOf(cardOf(ctx.cardMap, cn)?.CardClass));
          for (const cl of classes) counts.set(cl, (counts.get(cl) ?? 0) + 1);
        }
        sharedCount = Math.max(0, ...counts.values());
      }
      if (cond.shareLevel) {
        const counts = new Map<number, number>();
        for (const cn of matchedCards) {
          for (const level of levelOptionsOf(cardOf(ctx.cardMap, cn))) counts.set(level, (counts.get(level) ?? 0) + 1);
        }
        sharedCount = Math.max(0, ...counts.values());
      }
      const count = sharedCount ?? (cond.distinctName
        ? new Set(matchedCards.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? getCardNum(cn))).size
        : matchedCards.length);
      return cmp(count, cond.operator ?? 'gte', cond.value ?? cond.minCount ?? 1);
    }
    case 'LAST_LOOK_TRASHED_MATCHES': {
      const count = (ctx.lastLookTrashedCards ?? [])
        .filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), cond.filter)).length;
      return count >= (cond.minCount ?? 1);
    }
    case 'LAST_PROCESSED_ALL_MATCH': {
      // 直前に処理した（トラッシュ/公開）カード(lastProcessedCards)が **すべて** filter 一致か
      //（「この方法でトラッシュに置かれたカードがすべて黒の場合」WXK09-097／「すべてのカードがレベル１のシグニの場合」
      //  WXDi-P05-042）。空集合は false（1枚も処理していなければ条件不成立）。minCount 系（≥N一致）とは別意味。
      const procA = ctx.lastProcessedCards ?? [];
      if (procA.length === 0) return false;
      return procA.every(cn => matchesFilter(ctx.cardMap.get(cn), cond.filter));
    }
    case 'LAST_PROCESSED_POWER_GTE': {
      // 直前に選択/処理したシグニ(lastProcessedCards[0])のパワー判定（WX03-046「それのパワーが15000以上」）。
      const lp = ctx.lastProcessedCards?.[0];
      return !!lp && currentPowerOf(lp, ctx) >= cond.value;
    }
    case 'POWER_MULTIPLE_OF': {
      // 🆕2026-11-27（`O-548`）＝「パワー（の合計）が N の倍数の場合」。
      // ⚠参照不能・0体は **false（fail-closed）**。
      let nums: string[];
      if (cond.of === 'stored_target') {
        nums = (ctx.storedTargetCards ?? []).slice(0, 1);
      } else {
        nums = fieldSigniStacks(st(cond.owner ?? 'self'))
          .map(stack => stack?.at(-1))
          .filter((n): n is string => !!n && matchesFilter(cardOf(ctx.cardMap, n), cond.filter));
      }
      if (nums.length === 0 || cond.multiple <= 0) return false;
      const total = nums.reduce((sum, n) => sum + currentPowerOf(n, ctx), 0);
      return Number.isFinite(total) && total % cond.multiple === 0;
    }
    case 'LAST_PROCESSED_POWER_LTE': {
      // 「この効果によってそれのパワーが０以下になった場合」＝**パワー減少の did-it ゲート**（§5.3 `O-166`）。
      // ⚠参照不能なら **false（fail-closed）**＝「0以下になっていない」に倒す方が過剰効果にならない。
      const lpL = ctx.lastProcessedCards?.[0];
      return !!lpL && currentPowerOf(lpL, ctx) <= cond.value;
    }
    // ActiveCondition 側（`checkActiveCondition`）にだけ実装があり、こちらには case が無く
    // **無条件 true へフォールスルー**していた（live 使用0件の潜在穴・タスク12(cxv)）。
    case 'NO_COMMON_COLOR_AMONG_FIELD_SIGNI': {
      // count 省略＝現在場にいる全シグニ。指定時は従来どおりの体数条件。
      // filter 指定時は「〈filter〉のシグニが count 体以上あり、その全員に共通する色が無い」（§6.4 O-11）。
      // ⚠シグニゾーンは3つなので「＜X＞が3体」は実質「ちょうど3体」＝両解釈は一致する。
      const nccAll = fieldSigniStacks(st(cond.owner))
        .map(stack => stack?.at(-1))
        .filter((n): n is string => !!n);
      const nccSigni = cond.filter
        ? nccAll.filter(n => matchesFilter(cardOf(ctx.cardMap, n), cond.filter))
        : nccAll;
      if (nccSigni.length === 0) return false;
      if (cond.count !== undefined
          && (cond.filter ? nccSigni.length < cond.count : nccSigni.length !== cond.count)) return false;
      return noPairSharesColor(nccSigni.map(n => splitColors(cardOf(ctx.cardMap, n)?.Color)));
    }
    // ⚠**汎用評価では素通りさせる（設計どおり）**＝「同時に何枚クラッシュされたイベントか」は
    // ExecCtx に無い情報で、実ゲートは収集時のインライン評価（`BattleScreen.tsx` の `oppCrashEventSize`）。
    // 網羅性ガードのために case を明示しておく（従来の `default: return true` と同じ挙動）。
    case 'OPP_LIFE_CRASH_EVENT_GTE': return true;
    // §6.4 O-10（続き517）＝「対戦相手が【チーム】ピースを使用する際、カットインして使用できる」。
    // ⚠**ピース使用への応答窓が engine/UI に無い**ので常に false＝この札は使えない（宣言済みの過少）。
    //   窓（`pending_piece`）が出来たらここでその state を読む。**false に倒す判断が本体**＝
    //   条件を落とすと「いつでも無条件に使えるピース」になる（続き517 以前は実際そうだった）。
    // 窓（`pending_spell.kind==='piece'`）が開いている間だけ true。窓を開くのは
    // `executeArts` のピース枝で、**応答側に使える打ち消しピースが実在するとき**に限る。
    case 'OPP_USING_TEAM_PIECE': return ctx.ownerState.team_piece_cutin_window === true;
  }
  // ⚠**網羅性ガード（タスク12(cxv)）**＝この switch を抜ける＝未実装の Condition 型がある、ということ。
  // 抜けた先は `return true`（＝無条件成立）なので、**未実装型を JSON に書くと過剰実行になるのに
  // 全ゲート緑のまま素通りする**。`Condition` に型を足したら**必ずここに case を足す**
  // ＝足し忘れは下の `never` 代入が typecheck を落として教える。
  const _condExhaustive: never = cond;
  void _condExhaustive;
  return true;
}

// ===== 使用条件チェック（BattleScreen から呼び出す） =====
export function evalUseCondition(
  condition: import('../types/effects').Condition,
  ownerState: PlayerState,
  oppState: PlayerState,
  cardMap: Map<string, CardData>,
  sourceCardNum: string,
  currentPhase: string,
  effectivePowers?: Map<string, number>,
  effectsMap?: Map<string, CardEffect[]>,
): boolean {
  const ctx: ExecCtx = {
    ownerState, otherState: oppState, cardMap,
    effectsMap, effectivePowers, sourceCardNum, currentPhase, logs: [],
  };
  return evalCondition(condition, ctx);
}

// ===== フィールドからカードを除去する（バニッシュ/バウンス共通） =====

/**
 * 🆕**「場を離れて出直した」シグニから、場に居たあいだに得た per-card の状態を落とす**
 * （2026-09-12・§5.3 `O-330`・`FIELD_SIGNI_TO_CHECK_ZONE`）。
 *
 * 🔴**なぜ要るか**＝これらのストアは**instanceId で引く**ので、同じ instanceId が場へ戻ると
 *   パワー修整も付与キーワードも能力喪失も**そのまま復活する**。往復を1アクションに畳んだ実装は
 *   ダウン／凍結／アタック済みしか落としておらず、原文の「新しいシグニとして出る」になっていなかった。
 * ⚠**付属札（チャーム・アクセ・下のカード・ソウル・裏向き付け）は `removeFromField` が落とす**＝
 *   ここでは触らない（二重に処理すると行き先が2回積まれる）。
 * ⚠**ゾーンに属する状態（ウィルス・`field_grants_*`）は落とさない**＝あれはシグニではなくゾーンの持ち物。
 */
export function clearOnFieldAcquiredState(state: PlayerState, cardNum: string, opts?: { keepAbilityLoss?: boolean }): PlayerState {
  // ⚠**空になっても `undefined` へ潰さない**＝既存の読み手・golden が `[]`（長さ0）を見ている。
  const dropArr = (a: string[] | undefined): string[] | undefined =>
    a?.length ? a.filter(n => n !== cardNum) : a;
  const dropMods = <T extends { cardNum: string }>(a: T[] | undefined): T[] | undefined => {
    if (!a?.length) return a;
    const next = a.filter(m => m.cardNum !== cardNum);
    return next.length > 0 ? next : undefined;
  };
  const dropKey = <V>(r: Record<string, V> | undefined): Record<string, V> | undefined => {
    if (!r || !(cardNum in r)) return r;
    const next = { ...r };
    delete next[cardNum];
    return Object.keys(next).length > 0 ? next : undefined;
  };
  return {
    ...state,
    temp_power_mods: dropMods(state.temp_power_mods),
    power_mods_until_opp_turn: dropMods(state.power_mods_until_opp_turn),
    power_mods_until_next_own_turn: dropMods(state.power_mods_until_next_own_turn),
    keyword_grants: dropKey(state.keyword_grants),
    keyword_grants_until_opp_turn: dropKey(state.keyword_grants_until_opp_turn),
    ...(state.keyword_grants_until_turn_of ? { keyword_grants_until_turn_of: dropMods(state.keyword_grants_until_turn_of) } : {}),
    ...(state.keyword_grants_suspended_this_turn ? { keyword_grants_suspended_this_turn: dropKey(state.keyword_grants_suspended_this_turn) } : {}),
    keyword_abilities_removed: dropKey(state.keyword_abilities_removed),
    // 🆕2026-12-14＝「このシグニの【出】能力で（対戦相手が）宣言された色」は場を離れたら消える（`WXK09-037`）。
    opp_declared_color_by_source: dropKey(state.opp_declared_color_by_source),
    declared_color_by_source: dropKey(state.declared_color_by_source),
    // 🆕2026-12-23＝色の変化（「色を失う」「〜色になる」「追加で色を得る」）も場を離れたら消える。
    signi_color_overrides: dropKey(state.signi_color_overrides),
    signi_extra_colors_this_turn: dropKey(state.signi_extra_colors_this_turn),
    signi_extra_colors_until_opp_turn: dropKey(state.signi_extra_colors_until_opp_turn),
    // ⚠`keepAbilityLoss`＝能力喪失は場以外の置き場にも掛かる（「手札と場とエナゾーンとトラッシュにあるシグニは能力を失う」
    //   → 続けてシグニを手札に戻す＝`SPDi47-01-E2`）＝場を離れただけでは落とさない。
    ...(opts?.keepAbilityLoss ? {} : {
      abilities_removed: dropArr(state.abilities_removed),
      abilities_removed_next_turn: dropArr(state.abilities_removed_next_turn),
      abilities_removed_until_next_own_turn: dropKey(state.abilities_removed_until_next_own_turn),
      granted_abilities_removed: dropArr(state.granted_abilities_removed),
      abilities_gain_blocked: dropKey(state.abilities_gain_blocked),
    }),
    attack_phase_level_overrides: dropKey(state.attack_phase_level_overrides),
    base_level_overrides_until_opp_turn: dropKey(state.base_level_overrides_until_opp_turn),
    base_level_overrides_until_next_own_turn: dropKey(state.base_level_overrides_until_next_own_turn),
    // 場を離れて出直したので「このターンにアタックした」記録も落ちる（＝再びアタックできる）。
    attacked_signi_ids: dropArr(state.attacked_signi_ids),
  };
}

/**
 * 🆕2026-12-23＝**場のシグニが別のカードになった**（《サーバント　ＺＥＲＯ》にする・同じカードになる）ときの後始末。
 * 公式FAQ `WX17-005`・`WXDi-P11-031`＝それまでに受けていたパワーの修正・得ていた能力・色の変化は引き継がない。
 *   ダウン・凍結・アタック済みはそのまま。「アタックできない」のような能力ではない制限も残す。
 * 🔴旧＝どれも残っていた（-8000 を受けたシグニを ZERO にするとパワー -7000 でバニッシュされた）。
 */
export function clearForIdentityChange(state: PlayerState, cardNums: readonly string[]): PlayerState {
  let next = state;
  for (const n of cardNums) {
    const cleared = clearOnFieldAcquiredState(next, n, { keepAbilityLoss: true });
    const keepBans = (store: 'keyword_grants' | 'keyword_grants_until_opp_turn') => {
      const kept = (next[store]?.[n] ?? []).filter(kw => next.ability_stamps?.[`kw:${store}:${n}:${kw}`] === NON_ABILITY_STAMP);
      return kept.length > 0 ? { ...(cleared[store] ?? {}), [n]: kept } : cleared[store];
    };
    const without = <V>(r: Record<string, V> | undefined): Record<string, V> | undefined =>
      r && n in r ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== n)) : r;
    next = {
      ...cleared,
      keyword_grants: keepBans('keyword_grants'),
      keyword_grants_until_opp_turn: keepBans('keyword_grants_until_opp_turn'),
      ...(next.keyword_grants_until_turn_of ? { keyword_grants_until_turn_of: next.keyword_grants_until_turn_of } : {}),   // 残した制限の期限（失った語は `keepSourceTurnLongGrants` が戻さない）
      granted_effects: without(next.granted_effects),
      granted_effects_until_opp_turn: without(next.granted_effects_until_opp_turn),
      attacked_signi_ids: next.attacked_signi_ids,
    };
  }
  return next;
}

/**
 * 場（シグニゾーン・チアゾーン）からカードを離す唯一の funnel。
 * 🔴2026-10-22＝**場に居たあいだに得た per-card の状態（パワー修正・付与キーワード・レベルの上書き・アタック済み）もここで落とす**
 *   （`clearOnFieldAcquiredState`）。旧＝落としていなかったため、同じターンに同じ個体（instance ID）が場へ戻ると
 *   修正がそのまま復活し、パワー-8000 を受けて消えたシグニが戻った瞬間からパワー0以下のまま居座った（自己対戦で STALL）。
 * ⚠`keepAcquired`＝場の中での移動（シグニゾーン→チアゾーン）は同じシグニのまま＝落とさない。
 */
/**
 * 場のシグニ（一番上）を、別の場のシグニ `host` の下へ置く。🆕2026-12-26（公式FAQ `WDK15-013`）＝**元の下にあったカードもすべて一緒に host の下へ移る**
 *   （旧＝下のカードはトラッシュへ落ちていた）。付いていた【チャーム】【アクセ】【ソウル】は従来どおりルール処理の置き場へ（`removeFromField`）。
 * host が場にいなければ `null`。
 */
export function moveFieldSigniUnder(state: PlayerState, cardNum: string, host: string): PlayerState | null {
  const stack = fieldSigniStacks(state).find(s => s?.at(-1) === cardNum);
  if (!stack || host === cardNum) return null;
  const unders = stack.slice(0, -1);
  const bare: PlayerState = unders.length === 0 ? state : { ...state, field: {
    ...state.field,
    signi: state.field.signi.map(s => (s?.at(-1) === cardNum ? [cardNum] : s)) as (string[] | null)[],
    ...(cheerCardOf(state) === cardNum ? { cheer_under: [] } : {}),
  } };
  return placeUnderFieldSigni(removeFromField(cardNum, bare), host, [...unders, cardNum]);
}

export function removeFromField(cardNum: string, state: PlayerState, opts?: { keepAcquired?: boolean }): PlayerState {
  const zoneIdx = state.field.signi.findIndex(s => s?.at(-1) === cardNum);
  const newSigni = state.field.signi.map((stack, i) => {
    if (!stack) return null;
    if (stack[stack.length - 1] !== cardNum) return stack;
    // 血晶武装状態: 下に置かれたカードはルール処理でトラッシュへ（このゾーンを空にする）
    // 血晶武装でなくても複数枚あれば下カードをトラッシュへ（PLACE_UNDER_SIGNI等）
    if (i === zoneIdx) return null;
    return stack.length > 1 ? stack.slice(0, -1) : null;
  }) as (string[] | null)[];
  const newDown   = [...(state.field.signi_down   ?? [false, false, false])];
  const newFrozen = [...(state.field.signi_frozen  ?? [false, false, false])];
  const newCharms = [...(state.field.signi_charms  ?? [null, null, null])];
  const newAcce   = cloneAcceSlots(state.field);
  const newSoul   = [...(state.field.signi_soul    ?? [null, null, null])];
  // §5.3 `O-81`＝**裏向きで付けられたカード**（【チャーム】ではない）。ホストが場を離れると
  // 「公開し**手札に戻す**」＝トラッシュ行きの charm/acce とは行き先が違うので別配列で持つ。
  const newFacedown = state.field.signi_facedown_attached
    ? [...state.field.signi_facedown_attached] : undefined;
  const revealedFacedown: string[] = [];
  const extraTrash: string[] = [];
  const leavingCharms: string[] = [];
  const extraLrigTrash: string[] = [];
  // 🆕§5.3 `O-540`＝**チアゾーンのシグニが場を離れる**ときも、付いていた【チャーム】【アクセ】はトラッシュ（`R-41`）。
  //   置き場は添字3（`signi_charms[3]`／`signi_acce[3]`）。
  if (state.field.cheer === cardNum) {
    if (newCharms[3]) { extraTrash.push(newCharms[3]!); leavingCharms.push(newCharms[3]!); newCharms[3] = null; }
    if (newAcce[3])   { extraTrash.push(...newAcce[3]!); newAcce[3] = null; }
    // 🆕§5.3 `O-542`(b)＝下のカード（`cheer_under`）もルール処理でトラッシュ（シグニゾーンの重なりと同じ）。
    extraTrash.push(...(state.field.cheer_under ?? []));
  }
  if (zoneIdx >= 0) {
    newDown[zoneIdx]   = false;
    newFrozen[zoneIdx] = false;
    if (newCharms[zoneIdx]) { extraTrash.push(newCharms[zoneIdx]!); leavingCharms.push(newCharms[zoneIdx]!); newCharms[zoneIdx] = null; }
    if (newAcce[zoneIdx])   { extraTrash.push(...newAcce[zoneIdx]!); newAcce[zoneIdx] = null; }
    // ソウルはシグニが場を離れるとルリグトラッシュへ
    if (newSoul[zoneIdx])   { extraLrigTrash.push(newSoul[zoneIdx]!); newSoul[zoneIdx] = null; }
    // 裏向き付けカードは**公開して持ち主の手札へ**（`WX16-003-E2`「追加でこれによって付けたカードを
    // 公開し手札に戻す」）。⚠この funnel は全離脱経路（効果バニッシュ／バトル／バウンス／ルール処理）が通る。
    if (newFacedown?.[zoneIdx]?.length) {
      const { back, trashed } = splitNegatedFacedown(state, newFacedown[zoneIdx]!);
      revealedFacedown.push(...back); extraTrash.push(...trashed);
      newFacedown[zoneIdx] = null;
    }
    // 血晶武装の下カード（スタックの先頭からシグニ直前まで）をトラッシュへ
    const oldStack = state.field.signi[zoneIdx] ?? [];
    if (oldStack.length > 1) {
      extraTrash.push(...oldStack.slice(0, -1));
    }
    // ウィルスはゾーンに属するため、シグニが離れても除去しない
  }
  // 場を離れたカードの card_identity_overrides エントリをクリア
  let newIdentityOverrides = state.card_identity_overrides;
  if (zoneIdx >= 0 && state.card_identity_overrides) {
    const removedCards = (state.field.signi[zoneIdx] ?? []);
    const hasEntry = removedCards.some(cn => state.card_identity_overrides![cn]);
    if (hasEntry) {
      newIdentityOverrides = { ...state.card_identity_overrides };
      for (const cn of removedCards) delete newIdentityOverrides[cn];
    }
  }
  // 🆕§5.3 `O-372`＝ターン限定の差し替えも同じ規約で掃除する（場を離れたカードは別のオブジェクト）。
  let newIdentityOverridesThisTurn = state.card_identity_overrides_this_turn;
  if (zoneIdx >= 0 && newIdentityOverridesThisTurn) {
    const removedTT = state.field.signi[zoneIdx] ?? [];
    if (removedTT.some(cn => newIdentityOverridesThisTurn![cn])) {
      newIdentityOverridesThisTurn = { ...newIdentityOverridesThisTurn };
      for (const cn of removedTT) delete newIdentityOverridesThisTurn[cn];
    }
  }
  // ドライブ状態クリーンアップ：乗られていたシグニが場を離れた場合
  let newLrigRiding = state.lrig_riding_signi;
  if (newLrigRiding?.includes(cardNum)) {
    const filtered = newLrigRiding.filter(cn => cn !== cardNum);
    newLrigRiding = filtered.length > 0 ? filtered : undefined;
  }
  const out: PlayerState = {
    ...state,
    card_identity_overrides: newIdentityOverrides,
    card_identity_overrides_this_turn: newIdentityOverridesThisTurn,
    lrig_riding_signi: newLrigRiding,
    // 「**それがあった**シグニゾーン」の解決用マーカー（タスク12(lxxvi)・`WX08-032-E1`）。
    // 場を離れた直後にしか読まれない使い捨て（`hand_discarded_just` 等と同種）。⚠**上書き**なので
    // 複数体を続けて場から離すと最後の1ゾーンだけが残る（原文側の母集団は単体対象のみ）。
    signi_zone_vacated_just: zoneIdx >= 0 ? [zoneIdx] : state.signi_zone_vacated_just,
    // §5.3 `O-81`＝「いま起きた離脱で公開されたもの」だけを指す使い捨てマーカー。⚠**毎回 set/クリアする**
    // （残すと次の無関係な離脱で `FACEDOWN_REVEALED_JUST` watcher が再発火する）。
    facedown_revealed_just: revealedFacedown.length > 0 ? revealedFacedown : undefined,
    hand: revealedFacedown.length > 0 ? [...state.hand, ...revealedFacedown] : state.hand,
    trash: extraTrash.length > 0 ? [...state.trash, ...extraTrash] : state.trash,
    ...(extraTrash.length > 0 ? { rule_trashed_in_effect: [...(state.rule_trashed_in_effect ?? []), ...extraTrash] } : {}),
    ...(leavingCharms.length > 0 ? { charms_leaving_in_effect: [...(state.charms_leaving_in_effect ?? []), ...leavingCharms] } : {}),
    lrig_trash: extraLrigTrash.length > 0 ? [...state.lrig_trash, ...extraLrigTrash] : state.lrig_trash,
    field: {
      ...(zoneIdx >= 0 ? clearSigniMarks(state.field, zoneIdx) : state.field),
      signi: newSigni,
      signi_down:   newDown   as boolean[],
      signi_frozen: newFrozen as boolean[],
      signi_charms: newCharms,
      signi_acce:   newAcce,
      signi_soul:   newSoul   as (string | null)[],
      ...(newFacedown ? { signi_facedown_attached: newFacedown } : {}),
      // 🆕§5.3 `O-538`＝チアゾーンのシグニも「場」＝場を離れる処理はここを通る。
      ...(state.field.cheer === cardNum ? { cheer: null, cheer_down: false, cheer_frozen: false, cheer_under: [] } : {}),
    },
  };
  const wasOnField = zoneIdx >= 0 || state.field.cheer === cardNum;
  // ⚠能力喪失は残す（場以外の置き場にも掛かる効果がある＝`clearOnFieldAcquiredState` の `keepAbilityLoss`）。
  return wasOnField && !opts?.keepAcquired ? clearLeftFieldMarks(clearOnFieldAcquiredState(out, cardNum, { keepAbilityLoss: true }), cardNum) : out;
}

/**
 * 🆕2026-10-24＝**場のシグニを全部（チアゾーンも）場から離す**＝1体ずつ `removeFromField` を通す。
 * 下のカード・【チャーム】【アクセ】はトラッシュ、【ソウル】はルリグトラッシュ、裏向きで付けたカードは手札へ、ダウン・凍結の印も消える（`R-41`）。
 * 🔑**離れたシグニ本体（`tops`）の行き先は呼び出し側が決める**（トラッシュ／エナ など）。
 * 🔴旧＝全体トラッシュ（`TRASH_ALL_SIGNI_AND_KEY`／`MASS_TRASH`）はゾーンを直接空にしていた＝付いていたカードがゾーンに残った
 *   （自己対戦で《台風一過》の後に【アクセ】だけが空のゾーンに残った）。
 */
export function removeAllFieldSigni(state: PlayerState, stays: (n: string) => boolean = () => false): { state: PlayerState; tops: string[] } {
  const tops = fieldSigniStacks(state).map(stack => stack?.at(-1)).filter((n): n is string => !!n && !stays(n));
  let next = state;
  for (const top of tops) next = removeFromField(top, next);
  return { state: next, tops };
}

/** 遅延除外マークを、場を離れた直後またはターン終了時に専用ゾーンへ移す。 */
export function resolvePendingExiles(state: PlayerState, forceTurnEnd = false): PlayerState {
  const pending = state.pending_exile_nums ?? [];
  // 🆕2026-11-30＝「場を離れる場合だけ」の印（`exile_on_leave_nums`）＝**ターン終了でも場に居れば残す**。
  const onLeave = state.exile_on_leave_nums ?? [];
  if (pending.length === 0 && onLeave.length === 0) return state;
  let next = state;
  const remaining: string[] = [];
  const remainingOnLeave = onLeave.filter(num => fieldSigniStacks(state).some(stack => stack?.includes(num)));
  // 場を離れた分だけ除外へ（場に居る分は上で残した＝ここには来ない）。
  const leftOnLeave = onLeave.filter(num => !remainingOnLeave.includes(num) && !pending.includes(num));
  for (const num of [...pending, ...leftOnLeave]) {
    const onField = fieldSigniStacks(next).some(stack => stack?.includes(num));
    if (onField && !forceTurnEnd) { remaining.push(num); continue; }
    if (onField) {
      next = removeFromField(num, next);
    } else {
      // 同名カードの別コピー（エナ・デッキ等）を巻き込まないよう、最初の1枚だけ取り除く
      for (const zone of ['deck', 'hand', 'trash', 'energy', 'life_cloth', 'lrig_deck', 'lrig_trash'] as const) {
        const idx = next[zone].indexOf(num);
        if (idx >= 0) {
          const arr = [...next[zone]]; arr.splice(idx, 1);
          next = { ...next, [zone]: arr };
          break;
        }
      }
    }
    next = { ...next, excluded: [...(next.excluded ?? []), num] };
  }
  return {
    ...next,
    pending_exile_nums: remaining.length ? remaining : undefined,
    exile_on_leave_nums: remainingOnLeave.length ? remainingOnLeave : undefined,
  };
}

// SELECT_TARGET ヘルパー：候補数によって自動実行か要インタラクションかを決める
/**
 * 🆕**「手札から〈条件〉のカードを N枚」の payload を候補・枚数・任意性へ解く**
 * （§5.3 `O-60` 第51バッチ・2026-09-03）。**手札を読む family 7ハンドラの共通入口**。
 *
 * 🔴**payload が無ければ `null`**（fail-closed）＝呼び出し側は「何もしない」で終わる。
 *   旧実装は7ハンドラがそれぞれ `EffectText + BurstText`（カード全文）へ regex を当てており、
 *   外れると**絞り込み無し・1枚**という既定へ落ちて原文にないカードまで触れた。
 * ⚠**`anyCount` は「候補全部」**＝候補が0件のときは `count:0` になるので、
 *   呼び出し側は `cands.length === 0` を先に見て空振りを記録する。
 */
export function resolveHandCardPick(
  pick: StubAction['handCardPick'],
  ctx: ExecCtx,
): { cands: string[]; count: number; optional: boolean } | null {
  if (!pick) return null;
  const cands = ctx.ownerState.hand.filter(cn => !pick.filter || matchesFilter(cardOf(ctx.cardMap, cn), pick.filter));
  const count = pick.anyCount ? cands.length : Math.max(1, pick.count ?? 1);
  return { cands, count, optional: !!pick.anyCount || !!pick.upTo };
}

/** `resolveHandCardPick` の絞り込みを日本語ラベルへ（ログ・選択肢の表示用）。 */
export function handCardPickLabel(pick: StubAction['handCardPick']): string {
  const f = pick?.filter;
  if (!f) return 'カード';
  const story = Array.isArray(f.story) ? f.story.join('か') : f.story;
  return `${story ? `＜${story}＞の` : ''}${f.cardType ?? 'カード'}`;
}

/**
 * 【シャドウ】で効果元から対象に取れないシグニを候補から外す（`selectOrInteract` から切り出し・2026-12-04）。
 * 🆕使用条件「対象にできるシグニが N 体以上」（`HAS_CARD_IN_FIELD.onlyTargetable`）も同じ判定を使う。
 */
/**
 * 🆕2026-12-06（§5.8 `WX02-021`・公式FAQ④）＝「〜の効果を受けない」シグニが**受けない**処理の種類
 * （状態の変化・数値とテキストの変化・効果による移動）。【チャーム】を付けるのは含まない（FAQ④）。
 * 旧＝バニッシュ・バウンス・ダウン・トラッシュ・凍結・パワー減少・キーワード付与だけが各ハンドラで耐性を見ており、
 * エナ送り・除外・デッキ戻し・ライフへ・チェックゾーン・パワー増加・パワーの固定・レベル変更・能力を失う が素通りだった。
 */
export const EFFECT_IMMUNE_ACTION_TYPES: ReadonlySet<string> = new Set([
  'BANISH', 'BOUNCE', 'DOWN', 'UP', 'TRASH', 'FREEZE', 'SEND_TO_ENERGY', 'EXILE', 'TRANSFER_TO_DECK', 'ADD_TO_LIFE',
  'FIELD_SIGNI_TO_CHECK_ZONE', 'POWER_MODIFY', 'POWER_SET', 'POWER_FLIP', 'LEVEL_MODIFY', 'SET_BASE_LEVEL',
  'REMOVE_ABILITIES', 'GRANT_KEYWORD', 'POWER_MODIFY_PER_HAND_COUNT', 'POWER_MODIFY_PER_TRASH_COUNT', 'POWER_MODIFY_PER_FIELD',
  'POWER_MODIFY_PER_LRIG_LEVEL', 'POWER_MODIFY_BY_SOURCE', 'POWER_MODIFY_BY_TARGET_LEVEL', 'POWER_MODIFY_PER_LEVEL_SUM',
  'POWER_MODIFY_PER_TRASHED_LEVEL', 'POWER_MODIFY_PER_CHARM',
]);

/** そのシグニがいまの効果を受けないか（相手側＝`otherEffectImmuneNums`／自分側＝`ownEffectImmuneNums`）。 */
/** 「ターン終了時まで、能力を失い、新たに得られない」（場のシグニを名指す形）。 */
export function blocksGainOfImmune(action: { type: string }): boolean {
  const a = action as { type: string; noNewGain?: boolean; until?: string; keywords?: string[]; grantedOnly?: boolean };
  return a.type === 'REMOVE_ABILITIES' && !!a.noNewGain && a.until === 'UNTIL_END_OF_TURN' && !a.keywords?.length && !a.grantedOnly;
}

/** 効果の途中でダウンしたシグニに「ダウン状態のシグニは効果を受けない」を効かせる（`otherImmuneWhenDownNums`）。 */
export function withDownStateImmunity(ctx: ExecCtx): ExecCtx {
  if (!ctx.otherImmuneWhenDownNums?.size) return ctx;
  const now = [...ctx.otherImmuneWhenDownNums].filter(n => !ctx.otherEffectImmuneNums?.has(n) && signiDownOf(ctx.otherState, n) === true);
  if (now.length === 0) return ctx;
  const list = (cur?: string[]) => [...(cur ?? []), ...now];
  return {
    ...ctx,
    otherEffectImmuneNums: new Set([...(ctx.otherEffectImmuneNums ?? []), ...now]),
    otherBanishProtectedNums: new Set([...(ctx.otherBanishProtectedNums ?? []), ...now]),
    otherDownProtectedNums: list(ctx.otherDownProtectedNums), otherBounceProtectedNums: list(ctx.otherBounceProtectedNums),
    otherTrashFieldProtectedNums: list(ctx.otherTrashFieldProtectedNums), otherProtectedSigniNums: list(ctx.otherProtectedSigniNums),
    otherAbilityGainProtectedNums: list(ctx.otherAbilityGainProtectedNums),
  };
}

/**
 * 🔴2026-12-26（`census:combos` D3〜D5）＝「対戦相手の効果によって場から移動しない」「能力を失わない」（公式FAQ `WXK11-026`＝手札・デッキ・エナゾーン・
 *   トラッシュ・除外のどれへも動かない）。旧＝手札・トラッシュ・バニッシュだけが見ており、デッキ・エナ・除外・ライフクロスへの移動と、
 *   能力を失わせる処理（`REMOVE_ABILITIES` の本体）は素通りだった。
 */
function isLeaveOrLossProtected(type: string, cardNum: string, ctx: ExecCtx): boolean {
  const nums = type === 'REMOVE_ABILITIES' ? ctx.otherProtectedSigniNums
    : type === 'SEND_TO_ENERGY' ? ctx.otherEnergyMoveProtectedNums
    : type === 'EXILE' || type === 'TRANSFER_TO_DECK' || type === 'ADD_TO_LIFE' || type === 'FIELD_SIGNI_TO_CHECK_ZONE' ? ctx.otherTrashFieldProtectedNums
    : undefined;
  return !!nums?.includes(cardNum) && fieldSigniStacks(ctx.otherState).some(z => z?.at(-1) === cardNum);
}

/** 場のシグニを場の外へ動かす処理で、そのシグニが動かないか（`isImmovableByEffect`＋「場から移動しない」）。場の中の配置替えには使わない。 */
export function cannotLeaveFieldByEffect(cardNum: string, ctx: ExecCtx): boolean {
  return isImmovableByEffect(cardNum, ctx) || isEffectImmuneTarget({ type: 'TRANSFER_TO_DECK' }, cardNum, ctx);
}

export function isEffectImmuneTarget(action: { type: string }, cardNum: string, ctx: ExecCtx): boolean {
  if (ctx.openTargeting) return false;
  if (!EFFECT_IMMUNE_ACTION_TYPES.has(action.type)) return false;
  // 🔴2026-12-26（公式FAQ `WX18-042`）＝「能力を失い、**新たに得られない**」の後半は「効果を受けない」シグニにも効く＝対象にして処理する
  //   （失わせるかは `removeAbilitiesFrom` が1体ずつ決める）。
  if (blocksGainOfImmune(action)) return false;
  if (isLeaveOrLossProtected(action.type, cardNum, ctx)) return true;
  if (ctx.otherEffectImmuneNums?.has(cardNum) && fieldSigniStacks(ctx.otherState).some(z => z?.at(-1) === cardNum)) return true;
  return !!ctx.ownEffectImmuneNums?.has(cardNum) && fieldSigniStacks(ctx.ownerState).some(z => z?.at(-1) === cardNum);
}

/**
 * 🆕2026-12-26（公式FAQ `WXEX1-28`・`WX03-049`・`WX11-002`）＝場のシグニを**動かす**処理（トラッシュ・デッキ・裏向き・配置替え・
 *   【チャーム】にする ほか）で、そのシグニが「効果を受けない」ために動かないか。対戦相手が自分で選んだときも動かない。
 * ⚠体数の上限（`WXK11-074` のFAQ）とシグニゾーンを消すのはルールの処理＝ここを通さない。
 */
export function isImmovableByEffect(cardNum: string, ctx: ExecCtx): boolean {
  return isEffectImmuneTarget({ type: 'BOUNCE' }, cardNum, ctx);
}

export function dropShadowedTargets(candidates: string[], scope: TargetScope, ctx: ExecCtx): string[] {
  // シャドウ：相手フィールドを対象とする効果からシャドウ持ちシグニを除外
  // both_field（owner:'any'）でも相手側の候補にはシャドウを適用する（自分側候補は対象外）
  let filteredCands = candidates;
  // 🆕§5.3 `O-310`＝`opp_field_energy`（相手のシグニゾーン＋エナゾーンの単一プール）も**場にいる候補だけ**シャドウ判定する。
  if (scope === 'opp_field' || scope === 'both_field' || scope === 'opp_field_energy') {
    // sourceCardNumがルリグの場合はシャドウ(ルリグ)も除外
    const sourceIsLrig = ctx.sourceCardNum
      ? ctx.cardMap.get(ctx.sourceCardNum)?.Type === 'ルリグ'
      : false;
    // 🆕2026-12-21（参考記事「シャドウ」・運営回答）＝効果元が**場のシグニ**なら、いまのパワー・レベルで条件を見る
    //   （パワー8000のシグニが＋4000されて12000なら【シャドウ（パワー8000以下のシグニ）】を対象に取れる）。
    //   場に居ない効果元（ライフバースト・使ったスペル等）は印刷値のまま。
    const printedSource = ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum) : undefined;
    const srcIsMyFieldSigni = !!ctx.sourceCardNum && fieldSigniStacks(ctx.ownerState).some(z => z?.at(-1) === ctx.sourceCardNum);
    const sourceCardForShadow = printedSource && srcIsMyFieldSigni
      ? {
        ...printedSource,
        Power: String(ctx.effectivePowers?.get(ctx.sourceCardNum!) ?? printedSource.Power),
        Level: String(calcSigniLevels(ctx.ownerState, ctx.otherState, ctx.effectsMap ?? new Map(), ctx.cardMap).get(ctx.sourceCardNum!) ?? (parseInt(printedSource.Level ?? '', 10) || 0)),
      }
      : printedSource;
    const protectedPower = (n: string) => ctx.effectivePowers?.get(n);
    // 🔴2026-12-21（§5.3 `O-603`）＝【常】で得ている【シャドウ】は、画面の印と同じ収集器で読む。
    //   旧＝**そのシグニ自身の能力が `GRANT_KEYWORD` 1つだけのとき**しか見ていなかった＝①「パワーは＋Nされ、【シャドウ】を得る」・【シャドウ】2つ（9枚）が効かない
    //   ②「あなたのシグニは【シャドウ】を得る」（`WXDi-P09-043` ほか）が**味方を守らない**。どちらも画面には印が出ていた。
    //   ⚠持ち主のターンか＝効果オーナーの逆（旧＝常に「相手のターン」扱い）。
    let contShadow: Record<string, string[]> | undefined;
    const contShadowOf = (n: string): string[] => ctx.effectsMap
      ? (contShadow ??= collectContinuousGrantedKeywords(ctx.otherState, ctx.ownerState, !(ctx.isOwnerTurn ?? true), ctx.effectsMap, ctx.cardMap, ctx.effectivePowers))[n] ?? []
      : [];
    filteredCands = candidates.filter(n => {
      // both_field: 相手フィールドにあるシグニのみシャドウ判定（自分のシグニは常に選択可）
      // opp_field_energy: エナゾーンの札はシャドウの対象外（場にいないので対象に取れる）
      if ((scope === 'both_field' || scope === 'opp_field_energy') && !fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === n)) return true;
      if (sourceIsLrig && hasShadowLrig(n, ctx.cardMap, ctx.otherState.keyword_grants, ctx.otherState.keyword_grants_until_opp_turn)) return false;
      // シャドウ（スコープなし＝無条件、スコープ付き＝発生源カードの属性で判定。activeCondition無しのもの）
      const scopes = getShadowScopes(
        n, ctx.cardMap, ctx.otherState.keyword_grants, ctx.otherState.bonds,
        ctx.otherState.keyword_grants_until_opp_turn,
        [...activeFieldGrantKeywordsForSigni(ctx.otherState, ctx.ownerState, n, ctx.cardMap), ...contShadowOf(n)],
      );
      if (scopes.some(scope => evaluateShadowScope(scope, sourceCardForShadow, n, ctx.otherState, ctx.cardMap, protectedPower(n)))) return false;
      // 場全体への継続シャドウ付与（GRANT_FIELD_SHADOW・同ゾーンゲート等）も評価
      const fieldScopes = getFieldGrantedShadowScopes(n, ctx.otherState, ctx.cardMap);
      if (fieldScopes.some(scope => evaluateShadowScope(scope, sourceCardForShadow, n, ctx.otherState, ctx.cardMap, protectedPower(n)))) return false;
      // activeCondition 付きシャドウ（TURN_OWNER等）を評価:
      // n は ctx.otherState のシグニ。ownerState=otherState, isOwnerTurn=false（ctx.ownerState のターン中に効果実行）
      // 🆕**付与ストア（`granted_effects*`）も走査軸に入れる**（§6.4 O-25(d)・2026-08-17）＝
      //   引用付与「【常】：対戦相手のターンの間、【シャドウ】を得る」（`WXDi-P06-032-E2`／`WXDi-P13-044-E2`）は
      //   条件を持つため `keyword_grants`（条件を持てない）ではなく `granted_effects` へ入る。
      //   ⚠**この行を足さないと「常時シャドウ（過剰）」が「シャドウが一切効かない（過少）」へ裏返る**
      //     ＝条件を付けた瞬間に走査軸から外れる。印字能力とまったく同じ規則で評価する。
      const condShadowSources = [
        // 🔴2026-12-19（ユーザー指摘）＝【絆常】《相手ターン》のシャドウ6枚が、絆を得ていなくても効いていた。
        ...filterIconGated(ctx.cardMap.get(n)?.effects ?? [], ctx.otherState, n, ctx.cardMap),
        ...grantedEffectsOf(ctx.otherState, n),   // 🆕2026-10-24＝付与ぶんは `grantedEffectsOf` で読む（「能力を失う」「効果で得た能力を失う」を反映する唯一の入口）
      ];
      const hasCondShadow = condShadowSources.some(eff => {
        if (eff.effectType !== 'CONTINUOUS' || !acAll(eff)) return false;
        if (eff.action.type !== 'GRANT_KEYWORD') return false;
        const scope = decodeShadowKeyword((eff.action as { keyword: string }).keyword);
        if (scope === null) return false;
        if (!checkActiveCondition(acAll(eff)!, ctx.otherState, ctx.ownerState, !(ctx.isOwnerTurn ?? true), ctx.cardMap, n, ctx.effectivePowers)) return false;
        return evaluateShadowScope(scope, sourceCardForShadow, n, ctx.otherState, ctx.cardMap, protectedPower(n));
      });
      if (hasCondShadow) return false;
      return true;
    });
  }
  return filteredCands;
}

export function selectOrInteract(
  candidates: string[],
  count: number,
  optional: boolean,
  scope: TargetScope,
  thenAction: EffectAction,
  continuation: EffectAction | undefined,
  ctx: ExecCtx,
  opponentResponds = false,
  extra?: { totalPowerMax?: number; candidatePowers?: Record<string, number>; totalLevelMax?: number; candidateLevels?: Record<string, number>; selectionConstraint?: SelectionConstraint;
    /** 🆕2026-12-06（§5.8 `WX14-025-E1`）＝**対象を取らない**（「そのシグニを〜」＝誘発元の1体に決まっている）＝【シャドウ】で外さない。 */
    notTargeted?: boolean },
): ExecResult {
  // 動的な合計制約は pending を作る前に固定値へ解決する。これにより field/trash/hand の
  // どの選択経路でも UI・CPU・resume が同じ SelectionConstraint を検証する。
  const rawConstraint = extra?.selectionConstraint;
  let resolvedExtra = extra;
  // 🆕`levelMultisetFromLastProcessed`＝「この方法で捨てたシグニ1枚につき**そのシグニと同じレベルの**〜」。
  //   pending を作る前に**具体的なレベルの並び**へ焼き込む（UI・CPU・resume が同じ制約を検証できる）。
  if (rawConstraint?.levelMultisetFromLastProcessed) {
    const { levelMultisetFromLastProcessed: _lm, ...staticLM } = rawConstraint;
    const levels = (ctx.lastProcessedCards ?? [])
      .map(cn => processedLevelOf(cn, ctx.ownerState, ctx.otherState, ctx.cardMap))
      .filter(n => Number.isFinite(n));
    resolvedExtra = { ...extra, selectionConstraint: { ...staticLM, levelMultiset: levels } };
  }
  const rawConstraint2 = resolvedExtra?.selectionConstraint;
  if (rawConstraint2?.totalLevelExactRef !== undefined || rawConstraint2?.totalLevelMaxRef !== undefined
      || rawConstraint2?.totalPowerMaxRef !== undefined || rawConstraint2?.totalPowerExactRef !== undefined) {
    const { totalLevelExactRef, totalLevelMaxRef, totalPowerMaxRef, totalPowerExactRef, ...staticConstraint } = rawConstraint2;
    const selectionConstraint: SelectionConstraint = {
      ...staticConstraint,
      ...(totalLevelExactRef !== undefined ? { totalLevelExact: resolveCountRef(totalLevelExactRef, ctx) } : {}),
      ...(totalLevelMaxRef !== undefined ? { totalLevelMax: resolveCountRef(totalLevelMaxRef, ctx) } : {}),
      // 🆕§5.3 `O-212`＝「パワーの合計が**このシグニのパワー**以下になるように」。
      ...(totalPowerMaxRef !== undefined ? { totalPowerMax: resolveCountRef(totalPowerMaxRef, ctx) } : {}),
      // 🆕2026-11-27（`O-548`・`WX26-P2-062`）＝「パワーの合計がこのシグニのパワーと同じ値になるように」。
      ...(totalPowerExactRef !== undefined ? { totalPowerExact: resolveCountRef(totalPowerExactRef, ctx) } : {}),
    };
    resolvedExtra = { ...resolvedExtra, selectionConstraint };
  }
  // 🆕2026-12-04＝「同じパワーを持つ」（`same:'power'`）は**選ぶ時点の実効パワー**で比べる＝候補のパワーを制約へ焼き込む
  //   （UI・CPU・resume が同じ値で検証する）。🔴旧＝印刷パワーで比べていた（強化中のシグニで卓と食い違う）。
  // 🔴2026-12-25（公式FAQ `WX02-022`＝「パワーの合計が8000以下になるように」は、いまのパワー5000＋5000 なら選べない）＝合計も同じ。
  const usesPower = (c?: SelectionConstraint) => !!c && (c.same === 'power' || c.totalPowerMax !== undefined || c.totalPowerExact !== undefined
    || !!c.groups?.some(g => g.filter?.powerRange));   // 🔴2026-12-26＝「パワー12000以下のシグニ1体とパワー10000以下のシグニ1体」（`WX06-028`）も実効パワー
  if (usesPower(resolvedExtra?.selectionConstraint) && !resolvedExtra!.selectionConstraint!.powerOf && ctx.effectivePowers) {
    const powerOf: Record<string, number> = {};
    for (const n of candidates) { const p = ctx.effectivePowers.get(n); if (p !== undefined) powerOf[n] = p; }
    resolvedExtra = { ...resolvedExtra, selectionConstraint: { ...resolvedExtra!.selectionConstraint, powerOf } };
  }
  // 🆕2026-12-25＝レベルを数える制約（合計・同じ・異なる）も、ターン中に変わっているレベルで見る。
  if (resolvedExtra?.selectionConstraint) {
    const levelOf: Record<string, number> = {};
    for (const n of candidates) {
      const lv = fieldLevelOf(n, ctx.ownerState, ctx.otherState, ctx.cardMap);
      if (Number.isFinite(lv) && `${lv}` !== cardOf(ctx.cardMap, n)?.Level) levelOf[n] = lv;
    }
    if (Object.keys(levelOf).length > 0) resolvedExtra = { ...resolvedExtra, selectionConstraint: { ...resolvedExtra.selectionConstraint, levelOf } };
  }
  // シャドウ：相手フィールドを対象とする効果からシャドウ持ちシグニを除外（本体は `dropShadowedTargets`）
  // 🆕2026-12-24（報告 8f044d11・RULES `R-134`）＝効果を受けないシグニも**対象にはできる**（対象にできないのは【シャドウ】だけ）。
  //   選んだうえで適用のとき（`resumeSelectTarget`）に何も起きない。対象を取らない形（`notTargeted`）だけは候補から外す。
  const filteredCands = extra?.notTargeted
    ? (opponentResponds ? candidates : candidates.filter(n => !isEffectImmuneTarget(thenAction, n, ctx)))
    : dropShadowedTargets(candidates, scope, ctx);
  const protectedCards = filteredCands.filter(n => isEffectImmuneTarget(thenAction, n, ctx));
  // 候補0件＝このステップは何も処理しなかった。lastProcessedCards を空に倒して「空振り」を記録する
  // （従来は done(ctx) で**直前ステップの残留値をそのまま持ち越して**いたため、後続の
  //  CONDITIONAL{IS_MY_TURN}＝「そうした場合」ゲートがすり抜けて過剰発火していた＝タスク12(xxix)③）。
  if (filteredCands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
  // 🆕2026-12-24＝「この方法で〜1枚につき」が0枚だった＝選ぶものが無い（旧＝「0枚選択」の画面を相手に出していた＝`WXDi-P13-007-E3`）。
  if (count <= 0 && !continuation) return done({ ...ctx, lastProcessedCards: [] });
  // exact 合計制約は、成立する組み合わせが無い盤面で選択UIを出すと決定不能になる。
  // optional（「まで／好きな枚数」）でも exact>0 は0枚を成立扱いにせず、空処理へ fail-closed。
  // 🆕2026-12-04＝「同じ〜を持つN体」も、成立する組が無い盤面では選べない（確定ボタンが押せず止まる）＝何もしない。
  if ((resolvedExtra?.selectionConstraint?.totalLevelExact !== undefined || (resolvedExtra?.selectionConstraint?.same && !optional))
      && findValidConstrainedSelection(filteredCands, optional ? 0 : count, count,
        resolvedExtra.selectionConstraint, ctx.cardMap) === null) {
    return done({ ...ctx, lastProcessedCards: [] });
  }
  // 🆕**§5.3 `O-519`（2026-09-16）＝`minCount` の下限を満たせない盤面も fail-closed へ倒す。**
  // 🔴上の `totalLevelExact` と同じ理由＝候補が下限に届かないと**確定ボタンが永久に押せない**
  //   （`「２枚以上」` の強制追加コストをエナ1枚で払おうとすると UI が止まる）。
  // ⚠「払えない→何も起きない」が正しい倒し方（`lastProcessedCards` を空にして後続の「そうした場合」を止める）。
  if ((resolvedExtra?.selectionConstraint?.minCount ?? 0) > filteredCands.length) {
    return done({ ...ctx, lastProcessedCards: [] });
  }
  // 🆕2026-12-27＝「N体〜してもよい」（N体そろえるか、しないか）で、そろう選び方が無い＝できない（旧＝1体でも通っていた）。
  const allOrNone = resolvedExtra?.selectionConstraint?.minCountUnlessNone;
  if (allOrNone !== undefined && findValidConstrainedSelection(filteredCands, allOrNone, count, resolvedExtra!.selectionConstraint, ctx.cardMap) === null) {
    return done({ ...ctx, lastProcessedCards: [] });
  }
  return needsInteraction(ctx, {
    type: 'SELECT_TARGET',
    candidates: filteredCands,
    count,
    optional,
    targetScope: scope,
    thenAction,
    continuation,
    ...(opponentResponds ? { opponentResponds: true } : {}),
    ...(resolvedExtra?.totalPowerMax !== undefined ? { totalPowerMax: resolvedExtra.totalPowerMax } : {}),
    ...(resolvedExtra?.candidatePowers ? { candidatePowers: resolvedExtra.candidatePowers } : {}),
    ...(resolvedExtra?.totalLevelMax !== undefined ? { totalLevelMax: resolvedExtra.totalLevelMax } : {}),
    ...(resolvedExtra?.candidateLevels ? { candidateLevels: resolvedExtra.candidateLevels } : {}),
    ...(resolvedExtra?.selectionConstraint ? { selectionConstraint: resolvedExtra.selectionConstraint } : {}),
    ...(protectedCards.length > 0 ? { protectedCards } : {}),
  });
}

/**
 * カードの「コストの合計」＝`Cost` 列の `《色×N》`（`×N` 省略時は1）の総和。
 * 原文の注記どおり「カードの左上のエナコストの数字の合計」。読めなければ null（fail-closed の材料）。
 */
function costSumOf(cost: string | undefined): number | null {
  const raw = `${cost ?? ''}`.trim();
  if (!raw || raw === '-') return null;
  let sum = 0;
  let seen = false;
  for (const m of raw.matchAll(/《([^》]+)》(?:×([０-９\d]+))?/g)) {
    if (!'白赤青緑黒無'.includes(m[1])) continue;
    seen = true;
    sum += m[2] ? parseInt(m[2].replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)), 10) : 1;
  }
  return seen ? sum : null;
}

function cardClasses(card: CardData | undefined): Set<string> {
  return new Set(signiClassesOf(card?.CardClass));
}

function cardColors(card: CardData | undefined): Set<string> {
  // 🔴2026-12-04＝1色ずつに割る（旧＝区切り文字で割るだけ＝CSV の「赤緑」が1要素のままで、単色の「赤」と共通色にならなかった）。
  return new Set(splitCardColors(card?.Color) ?? []);
}

/**
 * 🆕2026-12-06（§5.8 `WX04-040`）＝「＜A＞N枚と＜B＞M枚」の**組を満たす選び方**を探す（二部マッチング）。
 * 各群の枠（count）に、`fits(item, group)` を満たす別々の item を1つずつ割り当てる。成立すれば `item→群` の対応、
 * しなければ null。🔴旧＝候補の少ない群から順に先頭を取る貪欲＝両方の群に当たる札（＜アーム/ウェポン＞）が
 *   あると、払えるのに「払えない」と判定する形があった。
 */
export function matchSelectionGroups(
  itemCount: number,
  groups: ReadonlyArray<{ count: number }>,
  fits: (item: number, group: number) => boolean,
): Map<number, number> | null {
  const slots: number[] = [];
  groups.forEach((g, gi) => { for (let k = 0; k < g.count; k++) slots.push(gi); });
  const slotOwner = new Array<number>(slots.length).fill(-1);
  const tryItem = (item: number, seen: boolean[]): boolean => {
    for (let si = 0; si < slots.length; si++) {
      if (seen[si] || !fits(item, slots[si])) continue;
      seen[si] = true;
      if (slotOwner[si] < 0 || tryItem(slotOwner[si], seen)) { slotOwner[si] = item; return true; }
    }
    return false;
  };
  let filled = 0;
  for (let item = 0; item < itemCount && filled < slots.length; item++) {
    if (tryItem(item, new Array<boolean>(slots.length).fill(false))) filled++;
  }
  if (filled < slots.length) return null;
  const out = new Map<number, number>();
  slotOwner.forEach((item, si) => out.set(item, slots[si]));
  return out;
}

/**
 * 選択カードを groups の容量へ1枚ずつ割り当てられるか。
 * 1枚が複数 filter に一致する場合があるため、先頭一致の貪欲法ではなく小規模バックトラックで判定する。
 */
export function canAssignSelectionGroups(
  nums: string[],
  groups: NonNullable<SelectionConstraint['groups']>,
  cardMap: Map<string, CardData>,
  /** 選ぶ時点の実効パワー・レベルに読み替えたカード（`constraintCards`）。省略＝表記の値。 */
  cards?: (CardData | undefined)[],
): boolean {
  if (nums.length === 0) return true;
  if (groups.length === 0 || nums.length > groups.reduce((sum, group) => sum + group.count, 0)) return false;
  const remaining = groups.map(group => group.count);
  const candidates = nums.map((num, i) => groups
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => matchesFilter(cards ? cards[i] : cardOf(cardMap, num), group.filter))
    .map(({ index }) => index));
  if (candidates.some(indices => indices.length === 0)) return false;
  // 制約の強いカードから割り当てると分岐数を抑えられる。
  candidates.sort((a, b) => a.length - b.length);
  const assign = (cardIndex: number): boolean => {
    if (cardIndex >= candidates.length) return true;
    for (const groupIndex of candidates[cardIndex]) {
      if (remaining[groupIndex] <= 0) continue;
      remaining[groupIndex]--;
      if (assign(cardIndex + 1)) return true;
      remaining[groupIndex]++;
    }
    return false;
  };
  return assign(0);
}

/** 選択の制約が見るカード＝場のシグニは選ぶ時点の実効パワー（`powerOf`）・変わっているレベル（`levelOf`）で読む。 */
function constraintCards(nums: string[], c: SelectionConstraint, cardMap: Map<string, CardData>): (CardData | undefined)[] {
  return nums.map(n => {
    const card = cardOf(cardMap, n);
    const power = c.powerOf?.[n], level = c.levelOf?.[n], levels = c.levelsOf?.[n];
    if (card && levels) return { ...card, ...(power !== undefined ? { Power: `${power}` } : {}), Level: `${levels[0]}`, levelAliases: levels.slice(1) };
    if (!card || (power === undefined && level === undefined)) return card;
    return { ...card, ...(power !== undefined ? { Power: `${power}` } : {}), ...(level !== undefined ? { Level: `${level}`, levelAliases: undefined } : {}) };
  });
}

/** そのレベルのシグニとして読めるか（読み替え・「シグニとして扱う」スペルも含む）。 */
export const isSigniOfLevel = (card: CardData | undefined, level: number | undefined): boolean =>
  level !== undefined && matchesFilter(card, { cardType: 'シグニ', level });

/** 読んでよいレベル（元のレベルと読み替え・`engine/deckLevels.ts`）。レベルが無い札は空。 */
export function levelOptionsOf(card: CardData | undefined): number[] {
  if (card?.treatAs) return levelOptionsOf(card.treatAs);
  return [...new Set([parseInt(card?.Level ?? '', 10), ...(card?.levelAliases ?? [])])].filter(Number.isFinite);
}
/** その札をシグニとして読むときのレベルの候補（1つなら選ぶまでもない）。 */
export const levelChoicesOf = (card: CardData | undefined): number[] =>
  levelOptionsOf(isSigniType(card?.Type) ? card : card?.treatAs).sort((x, y) => x - y);
/** 「この札をどのレベルとして扱うか」を選ぶ窓。 */
export function askLevelAs(num: string, ctx: ExecCtx, rebuild: (level: number) => EffectAction): ExecResult {
  const card = cardOf(ctx.cardMap, num);
  return needsInteraction(addLog(ctx, `${card?.CardName ?? num}をどのレベルとして扱うか選ぶ`), {
    type: 'CHOOSE', count: 1,
    options: levelChoicesOf(card).map(lv => ({ id: `level_as_${lv}`, label: `レベル${lv}として扱う`, available: true, action: rebuild(lv) })),
  });
}
/** 1枚に1つずつ、重ならないように割り当てられる最大の枚数（二部マッチング）。 */
function matchLevels(options: number[][]): number {
  const owner = new Map<number, number>();
  const assign = (i: number, seen: Set<number>): boolean => options[i].some(v => {
    if (seen.has(v)) return false;
    seen.add(v);
    const cur = owner.get(v);
    if (cur !== undefined && !assign(cur, seen)) return false;
    owner.set(v, i);
    return true;
  });
  return options.filter((_, i) => assign(i, new Set())).length;
}
const maxDistinctLevels = (cards: (CardData | undefined)[]): number => matchLevels(cards.map(levelOptionsOf));
const hasCommonLevel = (cards: (CardData | undefined)[]): boolean => levelOptionsOf(cards[0]).some(v => cards.every(c => levelOptionsOf(c).includes(v)));
/** 作れるレベルの合計（読み替えできる札は1枚ずつ好きなレベルで数える）。 */
const levelSumsOf = (cards: (CardData | undefined)[]): Set<number> => cards.reduce((sums, c) => {
  const opts = levelOptionsOf(c);
  return opts.length === 0 ? sums : new Set([...sums].flatMap(x => opts.map(l => x + l)));
}, new Set([0]));

export function satisfiesSelectionConstraint(
  nums: string[],
  constraint: SelectionConstraint | undefined,
  cardMap: Map<string, CardData>,
): boolean {
  if (!constraint) return true;
  // 🆕§5.3 `O-286`＝下限枚数（「２枚以上」）。上限は `count` 側が担う。
  if (constraint.minCount !== undefined && nums.length < constraint.minCount) return false;
  // 🆕2026-12-04＝0枚か N枚以上（`WX17-003` ほか「レベルの異なる…２枚を探して」）。
  if (constraint.minCountUnlessNone !== undefined && nums.length > 0 && nums.length < constraint.minCountUnlessNone) return false;
  const cards = constraintCards(nums, constraint, cardMap);
  // 🆕§5.3 `O-244`＝コスト合計の上限（印刷コストの `《色》×N` を足す）。
  //   ⚠**コストが読めないカードは不成立**（fail-closed）＝読めない札を混ぜて上限を素通りさせない。
  if (constraint.totalCostMax !== undefined) {
    let costSum = 0;
    for (const card of cards) {
      if (!card) return false;
      const raw = card.Cost ?? '';
      if (raw === '' || raw === '-') { costSum += 0; continue; }
      for (const m of raw.matchAll(/《([^》]+)》×([０-９\d]+)/g)) {
        if (m[1] === 'コイン') continue;
        costSum += parseInt(m[2].replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)), 10);
      }
    }
    if (costSum > constraint.totalCostMax) return false;
  }
  if (constraint.totalLevelExact !== undefined && !levelSumsOf(cards).has(constraint.totalLevelExact)) return false;
  if (constraint.totalLevelMax !== undefined && Math.min(...levelSumsOf(cards)) > constraint.totalLevelMax) return false;
  // 🆕§5.3 `O-212`＝パワー合計の上限／一致。⚠場のシグニは実効パワー（`constraintCards`）、**パワー不明は不成立**（fail-closed）。
  if (constraint.totalPowerMax !== undefined || constraint.totalPowerExact !== undefined) {
    let powerSum = 0;
    for (const card of cards) {
      const power = parseInt(card?.Power ?? '', 10);
      if (!Number.isFinite(power)) return false;
      powerSum += power;
    }
    if (constraint.totalPowerMax !== undefined && powerSum > constraint.totalPowerMax) return false;
    if (constraint.totalPowerExact !== undefined && powerSum !== constraint.totalPowerExact) return false;
  }
  if (constraint.groups && !canAssignSelectionGroups(nums, constraint.groups, cardMap, cards)) return false;
  // 🆕`levelMultiset`＝選んだ集合のレベルを**1対1で**参照リストへ割り当てられること（2026-08-31 続き749）。
  //   ⚠「どれかに一致」ではない＝同じレベルを重複して取れないので、まとめてN体の過剰実行にならない。
  //   ⚠レベル不明は不成立（fail-closed）。空選択は常に成立（0体は原文どおり許す形がある）。
  if (constraint.levelMultiset !== undefined) {
    const pool = constraint.levelMultiset;
    if (matchLevels(cards.map(c => pool.flatMap((lv, i) => (levelOptionsOf(c).includes(lv) ? [i] : [])))) !== cards.length) return false;
  }
  if (nums.length < 2) return true;
  if (constraint.same === 'name') {
    const values = cards.map(c => `${c?.CardName ?? ''}`);
    if (new Set(values).size !== 1) return false;
  }
  // 🆕`same:'level'`＝「それぞれ**同じ**レベルの」（2026-08-27・Sheet1 B11）。
  // ⚠**レベル不明（`Level` が数値でない）は不成立**にする＝fail-closed（曖昧なまま通すと
  //   「同じレベル」条件が実質消えて過剰実行に倒れる）。
  if (constraint.same === 'level') {
    if (!hasCommonLevel(cards)) return false;
  }
  // 🆕`same:'power'`＝「同じパワーを持つシグニN体」。⚠印刷パワーで比較する近似（型定義のコメント参照）＝
  //   パワー不明（`Power` が数値でない）は**不成立**へ倒す（fail-closed）。
  if (constraint.same === 'power') {
    // 🆕2026-12-04＝選ぶ時点の実効パワー（`powerOf`＝`selectOrInteract` が焼き込む）を優先する。無ければ印刷パワー。
    const values = nums.map((n, i) => constraint.powerOf?.[n] !== undefined ? `${constraint.powerOf[n]}` : `${cards[i]?.Power ?? ''}`);
    if (values.some(v => !/^-?\d+$/.test(v))) return false;
    if (new Set(values).size !== 1) return false;
  }
  // 🆕`same:'ability'`＝「**能力が同じ**シグニN枚」（§5.3 `O-312`・`WXK05-029-E3`）。
  // 比較は `EffectText`＋`LifeBurst`＋`BurstText` の正規化文字列（空白と全角空白を落とす）。
  // ⚠**能力を持たない札（空／`-`）は不成立**へ倒す（fail-closed）＝バニラ4枚を通さない。
  if (constraint.same === 'ability') {
    const norm = (c: CardData | undefined): string => {
      const parts = [c?.EffectText ?? '', c?.LifeBurst ?? '', c?.BurstText ?? '']
        .map(t => t.replace(/[\s　]/g, '')).map(t => (t === '-' ? '' : t));
      return parts.join('');
    };
    const values = cards.map(norm);
    if (values.some(v => v.replace(//g, '') === '')) return false;
    if (new Set(values).size !== 1) return false;
  }
  if (constraint.distinct === 'level') {
    // 🆕2026-12-06（§5.8 `WX19-024`）＝レベル参照の別名（`levelAliases`）を持つカードは、選べるレベルのどれかに割り当てる
    //   （「それぞれレベルの異なる」＝全員に別々のレベルを割り当てられれば成立＝二部マッチング）。
    const opts = cards.map(c => [...new Set([`${c?.Level ?? ''}`, ...(c?.levelAliases ?? []).map(String)])]);
    const owner = new Map<string, number>();
    const tryAssign = (i: number, seen: Set<string>): boolean => {
      for (const v of opts[i]) {
        if (seen.has(v)) continue;
        seen.add(v);
        const cur = owner.get(v);
        if (cur === undefined || tryAssign(cur, seen)) { owner.set(v, i); return true; }
      }
      return false;
    };
    for (let i = 0; i < opts.length; i++) if (!tryAssign(i, new Set())) return false;
  } else if (constraint.distinct === 'name') {
    const values = cards.map(c => `${c?.CardName ?? ''}`);
    if (new Set(values).size !== values.length) return false;
  } else if (constraint.distinct === 'costSum') {
    // 🆕「それぞれ**コストの合計が異なる**スペルN枚」（`WX21-046-E1`）。
    //   コストの合計＝`Cost` 列の `《色×N》`（`×N` 省略時は1）の総和。
    //   🔴読めない札（`Cost` が空/`-`）は**不成立**へ倒す（fail-closed）＝制約を素通りさせない。
    const sums = cards.map(c => costSumOf(c?.Cost));
    if (sums.some(v => v === null)) return false;
    if (new Set(sums).size !== sums.length) return false;
  } else if (constraint.distinct === 'class') {
    const sets = cards.map(cardClasses);
    for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++) {
      if ([...sets[i]].some(v => sets[j].has(v))) return false;
    }
  } else if (constraint.distinct === 'classDiffers') {
    // 🆕2026-12-21＝「それぞれ**異なるクラスを持つ**」＝互いに、自分に無いクラスを相手が持っていればよい（一部の共有は可・公式FAQ `WXDi-D01-017`）。
    const sets = cards.map(cardClasses);
    for (let i = 0; i < sets.length; i++) for (let j = 0; j < sets.length; j++) {
      if (i !== j && ![...sets[j]].some(v => !sets[i].has(v))) return false;
    }
  }
  // 🆕§5.3 `O-287`（2026-09-10）＝「共通するクラスを持つN枚」。
  // 🔴**旧実装は `filter.commonClass` という真偽値で engine の消費地点が0**＝宣言だけ立って
  //   どの2枚でも取れていた（`census:deadstate` と同型の真 no-op）。
  // ⚠**1枚でもクラスが読めなければ不成立**（fail-closed）＝読めない札を混ぜて制約を素通りさせない。
  // ⚠「持たない」側は `distinct:'class'`（上）が担当＝ここには `'none'` を作らない。
  if (constraint.sharedClass === 'all') {
    const classSets = cards.map(cardClasses);
    if (classSets.some(set => set.size === 0)) return false;
    if (classSets.length > 0 && ![...classSets[0]].some(v => classSets.every(s2 => s2.has(v)))) return false;
  }
  const colors = cards.map(cardColors);
  if (constraint.sharedColor === 'all') {
    if (colors.length > 0 && ![...colors[0]].some(v => colors.every(s => s.has(v)))) return false;
  } else if (constraint.sharedColor === 'none') {
    for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
      if ([...colors[i]].some(v => colors[j].has(v))) return false;
    }
  }
  return true;
}

/**
 * この対話に応答する（＝UIをクリックする）のは**効果オーナーの対戦相手**か。§6.4 O-2。
 *
 * ⚠従来 `BattleScreen` は `SELECT_TARGET` と `CHOOSE` の2つだけを直接見ており、
 *   **`SEARCH` を相手へ回す経路が無かった**（「対戦相手はデッキの上からN枚公開し、その中から選ぶ」が
 *   defer されていた根本原因）。判定を1箇所に集約して、対応 pending 型を増やしたときに
 *   **配線し忘れ（＝黙って効果オーナーが相手の代わりに選ぶ）**が起きないようにする。
 * ⚠これは「誰がクリックするか」だけを決める＝engine の ExecCtx 視点は反転しない（続き411 の教訓）。
 *   誰のデッキ／誰の場かは各 pending の `deckOwner` / `owner` が持つ。
 */
export function pendingRespondsOpponent(p: PendingInteractionDef | null | undefined): boolean {
  if (!p) return false;
  switch (p.type) {
    case 'SELECT_TARGET':
    case 'CHOOSE':
    case 'SEARCH':
    case 'SELECT_SIGNI_ZONE':
      return p.opponentResponds === true;
    default:
      return false;
  }
}

export function canAddToSelection(
  selected: string[],
  candidate: string,
  constraint: SelectionConstraint | undefined,
  cardMap: Map<string, CardData>,
): boolean {
  if (!constraint) return true;
  const next = [...selected, candidate];
  // 🆕`totalPowerExact` も「積み上げの途中」は超過だけを弾く（一致は確定時に
  //    `satisfiesSelectionConstraint` が要求する）＝`totalLevelExact` と同じ規約（§5.3 `O-212`）。
  // 🔴`minCount`（下限）も途中では見ない（2026-12-04）＝確定時に `satisfiesSelectionConstraint` が要求する。
  //   旧は1枚目の時点で「まだ N 枚に届かない」と弾き、**何枚選んでも選択が空**になっていた
  //   （`WX21-Re18-E1`「エナを２枚以上トラッシュ」＝コストも5分岐も1つも起きない無言 no-op。UI でも1枚目がクリックできない）。
  const { totalLevelExact, totalLevelMax, totalPowerExact, totalPowerMax, minCount: _minCount, minCountUnlessNone: _minUnlessNone, ...setConstraint } = constraint;
  if (!satisfiesSelectionConstraint(next, setConstraint, cardMap)) return false;
  const nextCards = constraintCards(next, constraint, cardMap);
  const sum = Math.min(...levelSumsOf(nextCards));   // 読み替えできる札は一番低いレベルで数える（まだ足せるかの判定）
  if (totalLevelExact !== undefined && sum > totalLevelExact) return false;
  if (totalLevelMax !== undefined && sum > totalLevelMax) return false;
  if (totalPowerExact !== undefined || totalPowerMax !== undefined) {
    let powerSum = 0;
    for (const card of nextCards) {
      const power = parseInt(card?.Power ?? '', 10);
      if (!Number.isFinite(power)) return false;
      powerSum += power;
    }
    if (totalPowerExact !== undefined && powerSum > totalPowerExact) return false;
    if (totalPowerMax !== undefined && powerSum > totalPowerMax) return false;
  }
  return true;
}

/**
 * 【ライズ】の**配置要求**（配置先＋下に重ねる材料）。
 *
 * 🆕**2026-09-05・§5.3 `O-147`（下位family B）で「1枚のフィルタ」から拡張した。**
 * 旧 `getRiseFilter` は **「場のシグニ1体の上に置く」しか表せず**、
 * 「トラッシュ／エナのカードを下に重ねて出す」4枚（`WXEX1-35` `WXK05-035`
 * `WXDi-P06-034` `WXDi-P15-048`）を `null` で落としていた＝
 * **材料を1枚も払わずに空きシグニゾーンへ普通に召喚できる過剰実行**だった。
 *
 * ⚠**残る下位family A（場のシグニを2〜3体消費して1ゾーンへ積む9枚）は依然 `null`**＝
 * 多ゾーン消費UI（`SigniSummonZoneModal` の複数ゾーン選択）が要る。§5.3 `O-147` に据置。
 */
export interface RiseMaterialSpec {
  /** 材料を引く領域 */
  from: 'trash' | 'energy';
  /** その領域から引く枚数 */
  count: number;
  /** 材料カードの条件 */
  filter: TargetFilter;
  /** 「それぞれレベルの異なる」＝選んだ材料どうしのレベルが互いに異なること */
  distinctLevel?: boolean;
}

/**
 * 配置先で消費する場のシグニ1枠（`count` 体ぶん）。
 * 🆕**2026-09-05・§5.3 `O-147`（下位family A）で「1枚のフィルタ」から枠のリストへ広げた。**
 * `WX17-026`「《ライズアイコン》を持つシグニ**1体**と＜武勇＞のシグニ**2体**の上に出す」／
 * `WX20-038`「《A》1体と《B》1体と《C》1体の上に置く」のように**異なる条件の枠が並ぶ**形がある。
 */
export interface RiseFieldGroup {
  /** この枠で消費する体数 */
  count: number;
  /** 消費するシグニ（各シグニゾーンのトップ）の条件 */
  filter: TargetFilter;
}

/** 配置先＝場のシグニ N体の上（各枠のトップが要る）／空いているシグニゾーン。 */
export type RiseBase =
  | {
    kind: 'field';
    /** 消費する枠。単体ライズは `[{count:1, filter}]`。 */
    groups: RiseFieldGroup[];
    /** 「（それぞれ）レベルの異なる」＝選んだ全シグニのレベルが互いに異なること */
    distinctLevel?: boolean;
    /** 「共通する色を持たない」＝選んだ全シグニが互いに色を1つも共有しないこと */
    distinctColor?: boolean;
  }
  | { kind: 'empty' };

/** 配置先で消費する体数の合計（単体ライズなら 1）。 */
export function riseFieldTotal(base: RiseBase): number {
  return base.kind === 'field' ? base.groups.reduce((n, g) => n + g.count, 0) : 0;
}

export interface RiseRequirement {
  base: RiseBase;
  /** 下に重ねる追加材料（場以外の領域から引く）。単体ライズでは空配列。 */
  materials: RiseMaterialSpec[];
  /** 【ライズ】直後の条件節そのまま（UI 表示用） */
  rawText: string;
}

const riseToHalfWidth = (v: string) => v.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));

/**
 * ライズ条件節の名詞句（「あなたのレベル２以下の赤のシグニ」等）を `TargetFilter` へ落とす。
 * ⚠**配置先にも材料にも同じ規則を使う**（別々に書くと片方だけ直る事故になる）。
 */
function parseRiseCardFilter(cond: string): TargetFilter {
  const filter: TargetFilter = { cardType: 'シグニ' };

  // ＜クラス＞フィルター
  const classM = cond.match(/＜([^＞]+)＞/);
  if (classM) filter.story = classM[1];

  // 《ディソナアイコン》→ CSVの Story==='Dissona'（filter.story は CardClass 照合なのでここでは使えない）
  if (cond.includes('《ディソナアイコン》')) filter.isDisona = true;

  // 色フィルター（「赤の」「青の」等）。
  // ⚠**「あなたの」直後に限定しない**＝「あなたの**レベル２以下の**赤のシグニ１体の上に置く」（`WX15-041` ほか）で
  //   色が落ちて**どの色のシグニにも乗れる**過剰許可になっていた（2026-08-29・`V-89` の切り分けで発見）。
  const colorM = cond.match(/(白|赤|青|緑|黒)の(?:シグニ|＜)/);
  if (colorM) filter.color = colorM[1];

  // レベルフィルター（「レベルN以上の」／「レベルN以下の」／「レベルNの」）。
  // ⚠旧実装は**「以上」だけ**だった＝実データの主流である「レベル２以下の」「レベル１の」が全部落ちて
  //   **レベル無制限**になっていた（`WX15-041`/`WX15-073`/`WX16-038`/`WX16-059`/`WX17-055`/`WX18-061`/
  //   `WX21-Re05`/`WXEX2-61` の8枚）。
  // ⚠**「レベルの異なる」に数字は無い**ので `lvEq` には当たらない（`distinctLevel` 側で読む）。
  const lvGe = cond.match(/レベル([０-９\d])以上/);
  const lvLe = cond.match(/レベル([０-９\d])以下/);
  const lvEq = cond.match(/レベル([０-９\d])の/);
  if (lvGe) filter.level = { min: parseInt(riseToHalfWidth(lvGe[1])) };
  else if (lvLe) filter.level = { max: parseInt(riseToHalfWidth(lvLe[1])) };
  else if (lvEq) { const n = parseInt(riseToHalfWidth(lvEq[1])); filter.level = { min: n, max: n }; }

  // カード名指定（`WXK09-060`＝「あなたの《楽隊の童話　ロバン》１体の上に置く」）。
  // ⚠**《…アイコン》はカード名ではない**（《ライズアイコン》《ディソナアイコン》＝上で別扱い）ので除外する。
  const nameM = cond.match(/《([^》]{3,})》/);
  if (nameM && !nameM[1].endsWith('アイコン')) filter.cardName = nameM[1];

  // 《ライズアイコン》を持つ → hasRiseIcon フラグ（matchesFilter拡張なしでは使えないので特殊扱い）
  if (cond.includes('《ライズアイコン》')) {
    // 特別フラグ: matchesFilter では処理不可→呼び出し側でカードテキストを直接確認する必要あり
    (filter as Record<string, unknown>).__requiresRiseIcon = true;
  }

  return filter;
}

/**
 * 材料句（「エナゾーンとトラッシュにある＜アーム＞のシグニ１枚ずつ」）を `RiseMaterialSpec[]` へ落とす。
 * 表せない形は `null`（＝ライズ条件ごと落とす＝**半分だけ実装した嘘を作らない**）。
 */
function parseRiseMaterials(phrase: string): RiseMaterialSpec[] | null {
  const zm = phrase.match(/^(エナゾーンとトラッシュ|トラッシュとエナゾーン|トラッシュ|エナゾーン)にある(.+)$/);
  if (!zm) return null;
  const zones: ('trash' | 'energy')[] = zm[1] === 'エナゾーンとトラッシュ' ? ['energy', 'trash']
    : zm[1] === 'トラッシュとエナゾーン' ? ['trash', 'energy']
      : zm[1] === 'トラッシュ' ? ['trash'] : ['energy'];
  const body = zm[2];
  const cm = body.match(/([０-９\d]+)枚(ずつ)?$/);
  if (!cm) return null;
  const count = parseInt(riseToHalfWidth(cm[1]), 10);
  if (!(count > 0)) return null;
  // 「ずつ」＝各領域から count 枚。無いのに領域が2つある形（「AとBにある〜N枚」）は
  // どちらから何枚かが決まらない＝表せないので落とす。
  if (zones.length > 1 && !cm[2]) return null;
  const desc = body.slice(0, cm.index);
  const filter = parseRiseCardFilter(desc);
  const distinctLevel = /レベルの異なる/.test(desc);
  return zones.map(from => ({ from, count, filter, ...(distinctLevel ? { distinctLevel: true } : {}) }));
}

/**
 * 「あなたの＜武勇＞のシグニ**２体**の上に置く」形（下位family A）の配置先を枠のリストへ落とす。
 * 表せない形は `null`（＝ライズ条件ごと落とす＝**半分だけ実装した嘘を作らない**）。
 *
 * ⚠**呼ぶのは「体」が2回以上出るか「N体（N≥2）」があるときだけ**＝単体ライズ28枚の解釈は
 *   従来どおり `parseRiseCardFilter(cond)` に任せる（ここを通すと母集団が黙って動く）。
 */
function parseRiseFieldBase(cond: string): RiseBase | null {
  // 「〜の上に置く（…）」「〜の上に出す」の手前までが配置先の記述。
  const m = cond.match(/^(.+?)の上に(?:置く|出す)/);
  if (!m) return null;
  const body = m[1];

  // 選んだシグニどうしにかかる制約（先頭の修飾）。⚠**枠ごとではなく選択全体にかかる。**
  const distinctLevel = /レベルの異なる/.test(body);
  const distinctColor = /共通する色を持たない/.test(body);

  // 🔴**「と」で枠を割るのは《》／＜＞の外だけ**（カード名やクラス名に「と」が入りうる）。
  const parts: string[] = [];
  let depthName = 0, depthClass = 0, cur = '';
  for (const ch of body) {
    if (ch === '《') depthName++;
    else if (ch === '》') depthName--;
    else if (ch === '＜') depthClass++;
    else if (ch === '＞') depthClass--;
    if (ch === 'と' && depthName === 0 && depthClass === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);

  const groups: RiseFieldGroup[] = [];
  for (const part of parts) {
    const cm = part.match(/([０-９\d]+)体/);
    if (!cm) return null;                       // 体数の書いていない枠は解釈しない
    const count = parseInt(riseToHalfWidth(cm[1]), 10);
    if (!(count > 0)) return null;
    groups.push({ count, filter: parseRiseCardFilter(part) });
  }
  const total = groups.reduce((n, g) => n + g.count, 0);
  // シグニゾーンは3つしかない＝4体以上を要求する形は表せない（実データにも無い）。
  if (total < 2 || total > 3) return null;
  return {
    kind: 'field',
    groups,
    ...(distinctLevel ? { distinctLevel: true } : {}),
    ...(distinctColor ? { distinctColor: true } : {}),
  };
}

/**
 * カードの EffectText から【ライズ】の配置要求を取得する。
 * ライズカードでない／今の受け皿では表せない形は null を返す。
 */
export function getRiseRequirement(effectText: string): RiseRequirement | null {
  // 🔴**終端は「（この条件」だけではない**（2026-08-29・§5.1 `V-89` の切り分けで発見）。
  //   旧実装は `/【ライズ】(.+?)（この条件/` ＝**「（この条件を満たさない場合…）」を書いている新しめのカードにしか
  //   当たらず、41枚中31枚で null を返していた**＝**ライズ条件がまったく効かず、空きシグニゾーンへ
  //   普通に召喚できていた**（下にカードが1枚も無いので「このシグニの下から〜」のコスト・パワー参照も死ぬ）。
  //   ⇒ 終端を「（この条件」か**次の能力マーカー `【`** か**文末**にした。
  const m = effectText.match(/【ライズ】(.+?)(?=（この条件|【|$)/s);
  if (!m) return null;
  const cond = m[1];

  // ── (B1) 場のシグニを使わず、他領域のカードを下に重ねて**空きシグニゾーン**へ出す ──
  //   `WXDi-P06-034`「あなたのトラッシュにある＜武勇＞のシグニ２枚を下に重ねて場に出す（空いているシグニゾーンに出す）」
  //   `WXDi-P15-048`「あなたのトラッシュにある＜解放派＞のシグニ１枚を下に重ねて場に出す（空いているシグニゾーンに出す）」
  const b1 = cond.match(/^あなたの((?:エナゾーンと|トラッシュと)?(?:トラッシュ|エナゾーン)にある.+?)を下に重ねて場に出す/);
  if (b1) {
    const materials = parseRiseMaterials(b1[1]);
    return materials ? { base: { kind: 'empty' }, materials, rawText: cond } : null;
  }

  // ── (B2) 場のシグニ**1体**に、他領域のカードを重ねてその上に置く ──
  //   `WXEX1-35`「あなたのレベル３以下の赤のシグニ１体にトラッシュにあるそれぞれレベルの異なる赤のシグニ３枚を重ね、その上に置く」
  //   `WXK05-035`「あなたの＜アーム＞のシグニ１体にエナゾーンとトラッシュにある＜アーム＞のシグニ１枚ずつを重ね、その上に置く」
  const b2 = cond.match(/^(.+?)に((?:エナゾーンと|トラッシュと)?(?:トラッシュ|エナゾーン)にある.+?)を重ね、その上に置く/);
  if (b2) {
    const baseText = b2[1];
    // 配置先は「場のシグニ**1体**」に限る（2体以上は下位family A＝多ゾーン消費UI待ち）。
    if ((baseText.match(/体/g) ?? []).length !== 1 || !/[１1]体/.test(baseText)) return null;
    const materials = parseRiseMaterials(b2[2]);
    return materials
      ? { base: { kind: 'field', groups: [{ count: 1, filter: parseRiseCardFilter(baseText) }] }, materials, rawText: cond }
      : null;
  }

  // ── (A) 場のシグニを**2〜3体消費して1ゾーンへ積む**（2026-09-05 に実装） ──
  //   `WX16-027`／`WX20-037`／`WXK08-031`（N体）・`WXK03-021`／`WXK11-053`（レベル相異）・
  //   `WXK11-038`（共通する色を持たない）・`WX17-026`／`WX20-038`（異なる条件の枠が並ぶ）・`WX24-P1-043`。
  //   ⚠**「N枚」「重ね」は他領域の材料**（(B) で処理済み）＝ここへ来たら解釈しない。
  if (/[２-９2-9]枚|重ね/.test(cond)) return null;
  if (/[２-９2-9]体/.test(cond) || (cond.match(/体/g) ?? []).length >= 2) {
    const base = parseRiseFieldBase(cond);
    return base ? { base, materials: [], rawText: cond } : null;
  }

  return { base: { kind: 'field', groups: [{ count: 1, filter: parseRiseCardFilter(cond) }] }, materials: [], rawText: cond };
}

/**
 * 🆕2026-12-04＝【ライズ】のシグニをゾーン `zi` のシグニの上に置く（手札からのライズ＝`performSummonSigni` と同じ後始末）。
 * 新たに場に出たシグニ＝ダウン・凍結は引き継がない／チャーム・アクセはトラッシュ／【ソウル】はルリグトラッシュ。
 */
export function placeRiseOnto(state: PlayerState, zi: number, cardNum: string): PlayerState {
  const signi = [...state.field.signi] as (string[] | null)[];
  signi[zi] = [...(signi[zi] ?? []), cardNum];
  const down = [...(state.field.signi_down ?? [false, false, false])]; down[zi] = false;
  const frozen = [...(state.field.signi_frozen ?? [false, false, false])]; frozen[zi] = false;
  const charms = [...(state.field.signi_charms ?? [null, null, null])];
  const acce = cloneAcceSlots(state.field);
  const soul = [...(state.field.signi_soul ?? [null, null, null])];
  const toTrash: string[] = [];
  const toLrigTrash: string[] = [];
  if (charms[zi]) { toTrash.push(charms[zi]!); charms[zi] = null; }
  if (acce[zi]) { toTrash.push(...acce[zi]!); acce[zi] = null; }
  if (soul[zi]) { toLrigTrash.push(soul[zi]!); soul[zi] = null; }
  return {
    ...state,
    field: { ...clearSigniMarks(state.field, zi), signi, signi_down: down, signi_frozen: frozen, signi_charms: charms, signi_acce: acce, signi_soul: soul },
    trash: toTrash.length ? [...state.trash, ...toTrash] : state.trash,
    lrig_trash: toLrigTrash.length ? [...(state.lrig_trash ?? []), ...toLrigTrash] : state.lrig_trash,
  };
}

/**
 * ライズ条件フィルターに対して既存シグニがRISE配置先として有効かチェック。
 */
export function matchesRiseFilter(
  existingCardNum: string,
  filter: TargetFilter,
  cardMap: Map<string, CardData>,
): boolean {
  const card = cardOf(cardMap, existingCardNum);
  if (!card) return false;
  // 《ライズアイコン》 → EffectText に【ライズ】があるか確認
  if ((filter as Record<string, unknown>).__requiresRiseIcon) {
    return hasRiseIcon(card);
  }
  return matchesFilter(card, filter);
}

/**
 * 🆕2026-10-21＝**パワー修正の差分を有限の値に収める**（パワー「∞」の札は Infinity で数えるので、合計やコピーに混ざると
 *   ±Infinity の差分になる）。🔴盤面データは JSON＝Infinity／NaN は保存で `null` に化けて壊れる
 *   （自己対戦の SHAPE＝《翠英姫　ダーウィン》「他のシグニのパワーの合計と同じだけ－」で、場に ∞ のシグニがいた）。
 * 🔑「∞」は 1,000,000 として扱う（CPU の評価 `cardStrength` と同じ）＝どのパワーと比べても結果は同じ。
 */
export const POWER_INFINITY_STAND_IN = 1_000_000;
export function finitePowerDelta(d: number): number {
  if (Number.isNaN(d)) return 0;
  return Math.max(-POWER_INFINITY_STAND_IN, Math.min(POWER_INFINITY_STAND_IN, d));
}

/** 効果で使うカードの支払いの記録（`effect_use_paid`）。別のカードの記録なら読まない。 */
export function effectUsePaidOf(st: PlayerState, cardNum: string): PlayerState['effect_use_paid'] {
  return st.effect_use_paid?.cardNum === cardNum ? st.effect_use_paid : undefined;
}

/** 効果でスペルを使ったときに書く印＝手札から使ったとき（`performSpell`）と同じものを消す・立てる。 */
function effectSpellUsedMarks(card: CardData): Partial<PlayerState> {
  return {
    next_spell_cost_reduction: undefined,   // 「次に使用するスペル」はこの1枚（公式FAQ `WXK11-035`）
    next_spell_wild_cost_slot: undefined,   // 同（公式FAQ `WXDi-P06-066`＝起動能力で使ったスペルでも使い切る）
    effect_use_paid: undefined,
    ...(card.Story !== 'Dissona' ? { non_dissona_spell_played_this_turn: true } : {}),
  };
}

/**
 * 🆕§5.3 `O-582`（2026-12-04）＝**効果で使うスペルをカットイン窓へ回す**（実戦の経路＝`ctx.deferEffectSpellUse` のときだけ）。
 * 公式FAQ `WX21-038`「このスペルで使用された他のスペルにも【スペルカットイン】できる」・`WX07-014`・`WX14-027`。
 * - カードを今の置き場（手札・トラッシュ・ライフクロスほか）から外し、使用者の `queued_effect_spell` に積む
 *   ＝`reduceBattle` が窓が空いたときに `pending_spell{effect_use}` へ載せ替え、通常の使用と同じ窓・解決（`cutinPass`）を通る。
 * - 使用回数（`USE_SPELL`・色の印）はここで記録する。「スペルを使用したとき」は解決時に `cutinPass` が集める（印は積まない）。
 * - 返り値 null＝その場で解決する（旗が無い・スペルでない・既に1枚積んでいる）＝呼び出し側は従来の処理へ進む。
 * ⚠live で効果によるスペルの使用は**どれも効果の最後の手順**（34効果を実測・続きがあるのは「このターン使用してよい」だけ）
 *   ＝元の効果が解決し終わってから窓を開いても、効果の中の順番は変わらない。
 */
export function queueEffectSpellUse(
  ctx: ExecCtx, spellNum: string, oppOwned: boolean, opts: { exile?: boolean } = {},
): ExecCtx | null {
  if (!ctx.deferEffectSpellUse) return null;
  const card = cardOf(ctx.cardMap, spellNum);
  if (card?.Type !== 'スペル') return null;
  if (ctx.ownerState.queued_effect_spell) return null;
  const strip = (st: PlayerState): PlayerState => ({
    ...st,
    hand: st.hand.filter(n => n !== spellNum),
    trash: st.trash.filter(n => n !== spellNum),
    life_cloth: st.life_cloth.filter(n => n !== spellNum),
    deck: st.deck.filter(n => n !== spellNum),
    energy: st.energy.filter(n => n !== spellNum),
  });
  const owner = strip(ctx.ownerState);
  const paid = effectUsePaidOf(ctx.ownerState, spellNum);
  const other = oppOwned ? strip(ctx.otherState) : ctx.otherState;
  const colorMarks = ((card.Color || '').match(/白|赤|青|緑|黒/g) ?? []).map(c => `USE_SPELL_COLOR:${c}`);
  return {
    ...ctx,
    logs: [...ctx.logs, `${card.CardName}を使用（スペルカットイン待ち）`],
    otherState: other,
    ownerState: {
      ...owner,
      actions_done: [...(owner.actions_done ?? []), 'USE_SPELL', ...colorMarks],
      last_effect_used_card: spellNum,
      spell_pre_use_cost: undefined,
      ...effectSpellUsedMarks(card),
      queued_effect_spell: { card_num: spellNum, owner: oppOwned ? 'opponent' : 'self', ...(opts.exile ? { exile: true } : {}),
        ...(paid?.colors ? { paid_energy_colors: paid.colors } : {}), ...(paid?.virusRemoved ? { pre_use_virus_removed: paid.virusRemoved } : {}) },
    },
  };
}

/**
 * 🆕2026-12-05 §5.3 `O-581`（RULES `R-67`）＝**効果で使うスペルのモードも使用宣言時に選ぶ**。
 * `queueEffectSpellUse` が積んだスペルの先頭が「以下のNつから選ぶ」なら、その場で選ばせて `queued_effect_spell.declared_modes` に残す
 * （窓へ載せ替えると `pending_spell.declared_modes`＝解決の `CHOOSE` がそれで固定する）。
 * ⚠選べる肢・数は解決時と同じ＝その `CHOOSE` をいまの盤面で走らせて提示を読む（手から使う `declareModeChoice` と同じやり方）。
 */
export function declareQueuedSpellModes(ctx: ExecCtx, exec: (a: EffectAction, c: ExecCtx) => ExecResult): ExecResult {
  const q = ctx.ownerState.queued_effect_spell;
  const eff = q ? liveEffectsOf(ctx, q.card_num).find(e => e.effectType === 'ACTIVATED') : undefined;
  if (!q) return done(ctx);
  const askAdd = askQueuedAdditionalCost(ctx);   // 🆕2026-12-23＝使用時の追加コストが先
  if (askAdd) return askAdd;
  // 🆕2026-12-21 §5.3 `O-602`＝モードを決めたら（モードが無ければすぐ）対象も使用時に選ぶ。
  const declareTargets = { type: 'STUB', id: 'INTERNAL_DECLARE_SPELL', spellNum: q.card_num } as unknown as EffectAction;
  const a = eff?.action;
  const ch = a?.type === 'CHOOSE' ? a : a?.type === 'SEQUENCE' ? a.steps.find(x => x.type !== 'STUB') : null;
  if (ch?.type !== 'CHOOSE') return exec(declareTargets, ctx);
  const probe = exec(ch, { ...ctx, logs: [], lastProcessedCards: [], sourceCardNum: q.card_num,
    ownerState: { ...ctx.ownerState, queued_effect_spell: null, declared_modes: undefined } });
  if (probe.done || probe.pending.type !== 'CHOOSE' || probe.pending.namePool || probe.pending.opponentResponds) return done(ctx);
  const p = probe.pending;
  const name = cardOf(ctx.cardMap, q.card_num)?.CardName ?? q.card_num;
  return needsInteraction(addLog(ctx, `${name}のモードを選ぶ（使用時に決める）`), {
    ...p, continuation: declareTargets,
    options: p.options.map(o => ({ ...o, action: { type: 'STUB', id: 'INTERNAL_DECLARE_SPELL_MODE', value: o.id } as EffectAction })),
  });
}

/**
 * 🆕2026-12-04＝**効果でスペルを使ったときの記録**（使用した側＝`ctx.ownerState`）。
 * - `actions_done` に `USE_SPELL`（＋色の印）＝通常の使用（`performSpell`）と同じ＝「このターンにスペルを N 回使用していた場合」に数える
 *   （公式FAQ `WX21-038`「これ自身と他のスペルを使用していますので、回数は２回」）。
 * - 「スペルを使用したとき」の見張り用の印＝持ち主が相手なら `opp_spell_used_just`、自分なら `effect_spell_used_just`
 *   （公式FAQ `WX14-027`＝効果で相手のスペルを使っても「対戦相手のスペルを使用したとき」が誘発する）。
 * 🔴旧＝効果でスペルを実行する4か所はどれも記録しておらず、相手のスペルを使う `CAST_FROM_OPP_TRASH` だけが印を積んでいた。
 */
export function recordEffectSpellUse(ctx: ExecCtx, spellNum: string, oppOwned: boolean): ExecCtx {
  const card = cardOf(ctx.cardMap, spellNum);
  if (card?.Type !== 'スペル') return ctx;
  const st = ctx.ownerState;
  const paid = effectUsePaidOf(st, spellNum);
  const colorMarks = ((card.Color || '').match(/白|赤|青|緑|黒/g) ?? []).map(c => `USE_SPELL_COLOR:${c}`);
  return {
    ...ctx,
    ...(paid?.colors ? { paidEnergyColorSets: paid.colors } : {}),
    ...(paid?.virusRemoved ? { preUseVirusRemoved: paid.virusRemoved } : {}),
    ownerState: {
      ...st,
      actions_done: [...(st.actions_done ?? []), 'USE_SPELL', ...colorMarks],
      ...effectSpellUsedMarks(card),
      ...(oppOwned
        ? { opp_spell_used_just: [...(st.opp_spell_used_just ?? []), spellNum] }
        : { effect_spell_used_just: [...(st.effect_spell_used_just ?? []), spellNum] }),
    },
  };
}

/**
 * 🆕2026-12-04（カード1枚ずつの確認・`WX04-015`）＝**別のカードの効果をその場で実行するときに使う効果一覧**。
 * 🔴旧＝「めくれたスペルを使う」「トラッシュのスペルをコストなしで使う」「能力をコピーする」などの9か所が
 *   `parseCardEffects(card)` で**原文を実行時に読み直していた**＝live JSON の手修正（`MANUAL`）が届かない。
 *   実測＝スペル437枚のうち121枚（28%）で読み直しと live が食い違う。
 * ⚠順番＝`ctx.effectsMap`（実機の効果マップ）→ `card.effects`（アプリが CSV に載せた live）→ 読み直し（テスト経路の安全網）。
 */
export function liveEffectsOf(ctx: Pick<ExecCtx, 'cardMap' | 'effectsMap'>, cardNumOrInst: string): CardEffect[] {
  const base = getCardNum(cardNumOrInst);
  const fromMap = ctx.effectsMap?.get(cardNumOrInst) ?? ctx.effectsMap?.get(base);
  if (fromMap?.length) return fromMap;
  const card = ctx.cardMap.get(cardNumOrInst) ?? ctx.cardMap.get(base);
  if (!card) return [];
  return card.effects?.length ? card.effects : parseCardEffects(card);
}

/** ダウンするルリグを選ぶ必要があれば問いを返す（候補が必要数以下・選択済みなら null）。 */
export function askLrigDown(
  ctx: ExecCtx, action: EffectAction & { lrigDownPicks?: string[] }, cost: Parameters<typeof lrigDownCandidates>[1],
): ExecResult | null {
  if (action.lrigDownPicks || cost.count <= 0) return null;
  const cands = lrigDownCandidates(ctx.ownerState, cost, ctx.cardMap);
  if (cands.length <= cost.count) return null;
  return needsInteraction(addLog(ctx, `ダウンするルリグを${cost.count}体選ぶ`), {
    type: 'SELECT_TARGET', candidates: cands, count: cost.count, optional: false, targetScope: 'self_lrig',
    thenAction: { type: 'SEQUENCE', steps: [], pickVerb: 'ダウンする' } as EffectAction,
    continuation: { type: 'STUB', id: 'INTERNAL_LRIG_DOWN_PICKED', inner: action } as unknown as EffectAction,
  });
}

/** シグニのレベル（印刷値＋そのシグニが居る側の `temp_level_mods`）。数値でなければ NaN。 */
export function fieldLevelOf(cardNum: string, a: PlayerState, b: PlayerState | undefined, cardMap: Map<string, CardData>): number {
  const base = parseInt(cardOf(cardMap, cardNum)?.Level ?? '', 10);
  if (!Number.isFinite(base)) return NaN;
  const side = [a, b].find(st => st && fieldSigniStacks(st).some(x => x?.at(-1) === cardNum));
  return side ? Math.max(0, base + (side.temp_level_mods ?? []).filter(m => m.cardNum === cardNum).reduce((s, m) => s + m.delta, 0)) : base;
}

/**
 * 「この方法で〜したシグニ」のレベル（2026-12-26・公式FAQ `WXEX2-22`「そのシグニが場にあったときのレベルを参照」）＝
 * 場にいれば実効レベル、場を離れていれば離れる直前のレベル（`left_field_attrs`）、場にいたことが無ければ印刷値。
 */
export function processedLevelOf(cardNum: string, a: PlayerState, b: PlayerState | undefined, cardMap: Map<string, CardData>): number {
  const onField = [a, b].some(st => st && fieldSigniStacks(st).some(x => x?.at(-1) === cardNum));
  const left = onField ? undefined : (a.left_field_attrs?.[cardNum] ?? b?.left_field_attrs?.[cardNum])?.level;
  // 🆕2026-12-27＝「めくれるまで公開」した札は公開したときのレベル（デッキにあるシグニのレベルの上書き・`deckLevels.ts`）。
  const revealed = onField ? undefined : (a.moved_card_refs?.[cardNum] ?? b?.moved_card_refs?.[cardNum])?.Level;
  return revealed !== undefined ? parseInt(revealed, 10) : left ?? fieldLevelOf(cardNum, a, b, cardMap);
}

/**
 * 🆕2026-12-24（公式FAQ `WX24-P4-022`「シグニゾーンにあるカードであればシグニの下にあるカードや【ソウル】【アクセ】なども選ぶことができます」）
 * ＝シグニに付いているカード（下のカード・【チャーム】【アクセ】【ソウル】）。
 * ⚠裏向きで中身の分からないカード（裏向き付け・【トラップ】【シード】）は色が分からない＝含めない。
 */
export function attachedToSigniCards(st: PlayerState): string[] {
  const f = st.field;
  return f.signi.flatMap((stack, zi) => [
    ...(stack ?? []).slice(0, -1),
    ...[f.signi_charms?.[zi], f.signi_soul?.[zi]].filter((n): n is string => !!n),
    ...acceCardsAt(f, zi),
  ]);
}

/** `attachedToSigniCards` のカードを外して持ち主の手札へ（ルリグ等の【ソウル】は手札に入れない＝ルリグデッキへ・RULES `R-45` と同じ扱い）。 */
export function detachToHand(st: PlayerState, cards: string[], cardMap: ExecCtx['cardMap']): PlayerState {
  const has = (n: string | null | undefined) => !!n && cards.includes(n);
  const f = st.field;
  const field: PlayerState['field'] = {
    ...f,
    signi: f.signi.map(stack => stack && stack.length > 1 ? [...stack.slice(0, -1).filter(n => !has(n)), stack[stack.length - 1]] : stack),
    ...(f.signi_charms ? { signi_charms: f.signi_charms.map(n => has(n) ? null : n) } : {}),
    ...(f.signi_soul ? { signi_soul: f.signi_soul.map(n => has(n) ? null : n) } : {}),
    ...(f.signi_acce ? { signi_acce: f.signi_acce.map((_, zi) => { const rest = acceCardsAt(f, zi).filter(n => !has(n)); return rest.length ? rest : null; }) } : {}),
  };
  const lrigSide = cards.filter(n => { const t = cardOf(cardMap, n)?.Type ?? ''; return !t.startsWith('シグニ') && t !== 'スペル'; });
  return { ...st, field, hand: [...st.hand, ...cards.filter(n => !lrigSide.includes(n))], lrig_deck: [...st.lrig_deck, ...lrigSide] };
}

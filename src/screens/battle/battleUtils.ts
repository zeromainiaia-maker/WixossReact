// バトル画面の汎用ヘルパー（ID採番・シャッフル・リフレッシュ/ドロー・じゃんけん等）。BattleScreen.tsx から Stage 0 で抽出。
import type { ZoneColoredMap, ZoneColorFn } from '../../engine/zoneColors';
import { fieldSigniStacks } from '../../engine/cheerZoneView';
import type { CardData, PlayerState } from '../../types';
import type { CardEffect, Condition } from '../../types/effects';
import { getCardNum } from '../../engine/effectExecutor';
import { evalUseCondition } from '../../engine/execUtils';
import { applyRefreshState } from '../../engine/refresh';
import { condAll } from '../../engine/effectConditions';
import { isPieceType } from '../../utils/cardType';

/**
 * カードの `Type` が「ピース」かどうか（**完全一致で判定しない**）。
 * 🔴**2026-09-05・`V-158` の実機で発覚**＝CSV の `Type` にはピースの派生がある
 *   （`'ピース'` 116枚 ／ **`'ピース/クラフト'` 1枚**＝`WXDi-P16-TK01`）のに、
 *   使用の提示ゲートも実行経路も `=== 'ピース'` の**完全一致**だった＝**その札は一度も
 *   「ピースを使用」を提示されない恒久 no-op**（`WXDi-P16-009/010/011` の【起】が生成する
 *   クラフトのピースがまさにこれで、**生成はできるが永久に使えない**）。
 * 🔑**アーツ側は最初から `'アーツ/クラフト'` を並記していた**（`BattleScreen.tsx` の提示ゲート・
 *   `artsUseGate.ts`）＝**同じ穴の片側だけが塞がっていた**。派生型を増やすときはここ1箇所を直す。
 */
export const isPieceCardType = (type?: string | null): boolean =>
  isPieceType(type);   // 🆕2026-12-24＝チームピースも含む（`utils/cardType.ts`）

// CPU専用プレイヤーID（MatchmakingScreenと共有）
export const CPU_PLAYER_ID = '00000000-0000-0000-0000-000000000001';
/**
 * 条件ツリーに `IS_MY_TURN` / `IS_OPPONENT_TURN` が含まれるか。
 *
 * 🔴**`evalCondition` はこの2つを `return true`（プレースホルダ）にしている**（`execUtils.ts:3236-3239`）＝
 *   「実行時はオーナー視点しか無いので、ターン判定は**収集側**が行う」という約束。
 * ⚠**`AND` の中だけを辿る**（`triggerCollect.ts` の同名ヘルパと同じ規約）＝`OR` の枝に入っていたら
 *   「そのターンでなくても別の枝で成立しうる」ので**ゲートしない**（fail-open 側に倒す）。
 */
const condHasTurnGate = (c: Condition | undefined, t: 'IS_MY_TURN' | 'IS_OPPONENT_TURN'): boolean =>
  !!c && (c.type === t || (c.type === 'AND' && (c.conditions ?? []).some(cc => condHasTurnGate(cc, t))));

/**
 * Evaluate an ARTS ACTIVATED use condition identically at discovery and execution time.
 *
 * 🆕🔴**§5.3 `O-329`（2026-09-11 第274バッチ）＝`isOwnerTurn` を必須にした。**
 *   原文「このアーツは**対戦相手のターンにしか使用できない**」は live 5効果あるのに、
 *   **1つも効いていなかった**＝`evalUseCondition` が `IS_OPPONENT_TURN` を常時 true にしており、
 *   その代わりの `condHas` 判定が**アーツの提示ゲートには無かった**
 *   （収集側＝`triggerCollect` / `BattleScreen` の【自】収集にはある）。
 * ⚠**引数を任意にしない**＝既定値を置くと新しい呼び出し元が黙って素通りする（この穴の再発）。
 */
export function canUseArtsCondition(
  effects: readonly CardEffect[],
  ownerState: PlayerState,
  oppState: PlayerState,
  cardMap: Map<string, CardData>,
  sourceCardNum: string,
  currentPhase: string,
  isOwnerTurn: boolean,
  effectivePowers?: Map<string, number>,
): boolean {
  const effect = effects.find(e => e.effectType === 'ACTIVATED');
  if (!effect?.condition) return true;
  if (condHasTurnGate(effect.condition, 'IS_OPPONENT_TURN') && isOwnerTurn) return false;
  if (condHasTurnGate(effect.condition, 'IS_MY_TURN') && !isOwnerTurn) return false;
  return evalUseCondition(condAll(effect)!, ownerState, oppState, cardMap, sourceCardNum, currentPhase, effectivePowers);
}
export const CPU_ACTION_DELAY = 900; // CPU行動の遅延ms（オンライン感を出す）

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // HTTP環境など crypto.randomUUID が使えない場合のフォールバック
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return [...bytes].map((b, i) =>
    ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')
  ).join('');
}

// 🆕**§5.6 `C-1`（2026-09-16）＝実体は `engine/rng.ts` の1本**（`execUtils.shuffle` と同じ実装が2つあった）。
export { shuffle } from '../../engine/rng';

// インスタンスIDを意識したMap：CardNum#N のキーに対して自動的にCardNum部分で検索する
export class InstanceMap<V> extends Map<string, V> {
  /** 領域で決まる色の計算（`engine/zoneColors.ts`・カード表だけ）。写しにも引き継ぐ。 */
  zoneColors?: ZoneColorFn;
  coloredFor?: ZoneColoredMap['coloredFor'];
  selfTrashBanned?: ZoneColoredMap['selfTrashBanned'];
  /** レベルが変わる・読み替えられる札の番号（`engine/deckLevels.ts`）。 */
  offFieldLevels?: ReadonlySet<string>;
  constructor(src?: Iterable<readonly [string, V]> | null) {
    super(src);
    if (src instanceof InstanceMap && src.selfTrashBanned) this.selfTrashBanned = src.selfTrashBanned;
    if (src instanceof InstanceMap && src.offFieldLevels) this.offFieldLevels = src.offFieldLevels;
    if (src instanceof InstanceMap && src.zoneColors) { this.zoneColors = src.zoneColors; this.coloredFor = src.coloredFor; }
  }
  // instanceId キーが存在すれば優先（付与能力用）、なければ CardNum にフォールバック
  override get(id: string): V | undefined {
    if (super.has(id)) return super.get(id);
    return super.get(getCardNum(id));
  }
  override has(id: string): boolean { return super.has(id) || super.has(getCardNum(id)); }
}

// デッキのカード配列にインスタンスIDを付与する（WD03-009 → WD03-009#1, WD03-009#2, ...）
// Power「∞」はInfinity扱い（parseIntだとNaN→0になり∞シグニがパワー0として扱われてしまう）
export function parsePowerVal(s: string | undefined): number {
  return s === '∞' ? Infinity : (parseInt(s ?? '0', 10) || 0);
}

/**
 * キー【起】能力（getKeyPieceActions）の timing↔phase 照合（Opusタスク12 (li)）。
 * 従来 getKeyPieceActions は timing を無視して「アクションが撃てる phase なら全 ACTIVATED を surface」していた過剰な緩さで、
 * MAIN 専用（timing:['MAIN']）がアタックフェイズにも、《アタックフェイズアイコン》専用（timing:['ATTACK_ARTS']）がメインにも
 * 出ていた。シグニ【起】(getMySigniZoneActions) と同型の照合に揃える：
 *  - MAIN フェイズ → timing に 'MAIN' を含む
 *  - アタックフェイズ各ステップ（ATTACK_ARTS / ATTACK_ARTS_OP / ATTACK_SIGNI / ATTACK_LRIG）→ timing に 'ATTACK_ARTS'（or 'ATTACK'）を含む
 * 🆕2026-12-12＝'SPELL_CUTIN' だけの効果は**通常の phase では出さない**（スペルカットインの窓＝`collectCutinCandidates` が
 *   キー・付与の【起】を拾う）。旧＝カットインの窓が無かった頃の permissive が残り、スペルが無いのにメインフェイズで
 *   コストを払って空打ちできた（`WXK01-021-E4`・`WXK08-005-E2-G`）。
 * timing 未設定（キー ACTIVATED では実データ0件）は保守的に許容する。
 */
export function keyActivatedTimingMatchesPhase(
  timing: readonly string[] | undefined,
  phase: string,
): boolean {
  if (!timing || timing.length === 0) return true;
  if (phase === 'MAIN') return timing.includes('MAIN');
  return timing.includes('ATTACK_ARTS') || timing.includes('ATTACK');
}

export function assignInstanceIds(cards: string[]): string[] {
  const counts: Record<string, number> = {};
  return cards.map(cn => {
    counts[cn] = (counts[cn] ?? 0) + 1;
    return `${cn}#${counts[cn]}`;
  });
}

// CPUゲスト側用：ホストと衝突しないよう #g1, #g2... で採番
export function assignGuestInstanceIds(cards: string[]): string[] {
  const counts: Record<string, number> = {};
  return cards.map(cn => {
    counts[cn] = (counts[cn] ?? 0) + 1;
    return `${cn}#g${counts[cn]}`;
  });
}

// リフレッシュ: トラッシュ全枚数をデッキに加えシャッフル。ライフがあれば一番上をトラッシュへ（バーストなし）。
// ルール：トラッシュが空の場合はリフレッシュしない（保留）。発動時はリフレッシュ回数を加算する。
export function applyRefresh(state: PlayerState, preventLifeToTrash = false): PlayerState {
  return applyRefreshState(state, preventLifeToTrash);
}

/**
 * その効果が【ライド】そのものか（`effectParser.ts` が生成する `<CardNum>-RIDE`）。
 * 🔑**id の綴りではなく `STUB{RIDE_ON}` で見る**＝生成側の命名規約が変わっても壊れない。
 */
const isRideAbility = (eff: CardEffect): boolean => {
  const act = eff.action as { type?: string; id?: string } | undefined;
  return act?.type === 'STUB' && act.id === 'RIDE_ON';
};

/**
 * 🆕**【ライド】をアタックフェイズにも使えるか**（2026-09-07・意味照合 段2・`WXK03-059-E1`）＝
 * 「【常】：あなたは【ライド】を《メインフェイズアイコン》と《アタックフェイズアイコン》を
 * 持つかのように使用できる。」を宣言している自分のシグニが場に居るか。
 *
 * ⚠**ライドの `timing` 自体は書き換えない**＝`<CardNum>-RIDE` は全ルリグ共通の生成物なので、
 *   `timing` に `ATTACK_ARTS` を足すと**このシグニが場に居ない盤面でも撃てる**過剰実行になる。
 * ⚠シグニゾーンの頂点は instanceId のことがあるので `getCardNum` を噛ませる。
 */
export function rideUsableInAttackPhase(
  state: PlayerState, effectsMap: Map<string, CardEffect[]>,
): boolean {
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    const effs = effectsMap.get(top) ?? effectsMap.get(getCardNum(top)) ?? [];
    if (effs.some(e => e.effectType === 'CONTINUOUS'
      && (e.action as { type?: string; id?: string } | undefined)?.type === 'STUB'
      && (e.action as { type?: string; id?: string } | undefined)?.id === 'RIDE_USABLE_IN_ATTACK_PHASE')) return true;
  }
  return false;
}

/** センタールリグ本来の【起】だけを、実際のルリグゾーンから拾う。 */
export function collectCenterLrigActivatedEffects(
  state: PlayerState,
  effectsMap: Map<string, CardEffect[]>,
  timing: 'MAIN' | 'ATTACK_ARTS',
): CardEffect[] {
  const centerLrig = state.field.lrig.at(-1);
  if (!centerLrig) return [];
  // 【ライド】の使用タイミング拡張（`WXK03-059-E1`）＝ATTACK_ARTS 窓のときだけ追加で許す。
  const rideInAttack = timing === 'ATTACK_ARTS' && rideUsableInAttackPhase(state, effectsMap);
  // 🆕2026-12-14＝【ライド】は「このルリグがドライブ状態でない場合に使用できる」（注記）＝乗っている間は出さない。
  const driving = (state.lrig_riding_signi?.length ?? 0) > 0;
  return (effectsMap.get(centerLrig) ?? []).filter(effect =>
    effect.effectType === 'ACTIVATED'
    && !(driving && isRideAbility(effect))
    && (effect.timing?.includes(timing) || (rideInAttack && isRideAbility(effect))),
  );
}

// ドロー処理（リフレッシュ対応）。
// デッキ枚数が不足、またはドローでデッキがちょうど0枚になった場合: リフレッシュする（トラッシュが空なら保留）。
export function drawCards(state: PlayerState, count: number, preventLifeToTrash = false): PlayerState {
  if (count <= 0) return state;
  const canDraw = Math.min(count, state.deck.length);
  const drew: PlayerState = {
    ...state,
    hand: [...state.hand, ...state.deck.slice(0, canDraw)],
    deck: state.deck.slice(canDraw),
  };
  // デッキが0枚になったらリフレッシュ（過剰ドロー時も、ちょうど0枚になった時も）
  return drew.deck.length === 0 ? applyRefresh(drew, preventLifeToTrash) : drew;
}

/** じゃんけんの結果を見せてから次へ進むまでの時間（ms）。対人戦は、通知が遅れて届く相手にも読めるように長めに取る。 */
export const jankenResultMs = (guestId: string): number => (guestId === CPU_PLAYER_ID ? 800 : 1800);

export function jankenWinner(h: string, g: string, hostId: string, guestId: string): string | null {
  if (h === g) return null;
  if (
    (h === 'GU' && g === 'CHOKI') ||
    (h === 'CHOKI' && g === 'PA') ||
    (h === 'PA' && g === 'GU')
  ) return hostId;
  return guestId;
}


export const toHalfWidth = (s: string) =>
  s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 0x30));


// PREVENT_DAMAGE ウィンドウのグローバルターン境界処理（両 PlayerState に適用）。
// NEXT_TURN_START は発動ターン中は消費側が無視する予約。境界で NEXT_TURN_END へ昇格し、
// 続く1ターンを丸ごとカバーした次の境界で消滅する。MY_TURN_END は「このターン」なので消滅する。
export function advancePreventDamageWindows(
  windows: PlayerState['prevent_damage_windows'],
): PlayerState['prevent_damage_windows'] {
  const next = (windows ?? [])
    .filter(w => w.expires === 'NEXT_TURN_START' || w.expires === 'MY_NEXT_MAIN_PHASE')
    // ⚠`MY_NEXT_MAIN_PHASE` は**ターン境界では消えない**（失効は自分が次にメインフェイズへ入る1点）＝
    //   ここで昇格させず、そのまま持ち越す（§6.4 O-3 続き492）。
    .map(w => w.expires === 'NEXT_TURN_START' ? { ...w, expires: 'NEXT_TURN_END' as const } : w);
  return next.length > 0 ? next : undefined;
}

/** Reserved NEXT_TURN_START windows are inert until the turn boundary promotes them. */
export function hasActivePreventDamageWindow(
  state: PlayerState,
  scope: 'ALL' | 'LRIG',
  /**
   * 🆕**ダメージ源のパワー**（§5.3 `O-317`・2026-09-12・`WX25-P2-008-E1`）。
   * `sourcePowerGte` を持つ window は、**この値が渡っていて**かつ閾値以上のときだけ当たる。
   * ⚠**渡らない経路（ルリグアタック・効果ダメージ）では当たらない**＝fail-closed
   *   （原文は「シグニによって」なので、パワーの分からないダメージまで止めたら過剰実行）。
   */
  sourcePower?: number,
  /**
   * 🆕**ダメージ源のシグニのレベル**（§5.3 `O-383`・2026-09-15・`WXDi-P03-077-BURST`
   * 「このターン、あなたは対戦相手の**レベル３以下の**シグニによってダメージを受けない」）。
   * `sourcePower` と同じく **渡ってきたときだけ当たる**（fail-closed）。
   */
  sourceLevel?: number,
): boolean {
  return (state.prevent_damage_windows ?? []).some(w => {
    if (w.expires === 'NEXT_TURN_START') return false;
    if (w.scope !== 'ALL' && w.scope !== scope) return false;
    if (w.sourcePowerGte !== undefined) return sourcePower !== undefined && sourcePower >= w.sourcePowerGte;
    // 🆕§5.3 `O-383`＝上限側。`Gte` と同じ fail-closed（値が渡らない経路では当たらない）。
    if (w.sourcePowerLte !== undefined) return sourcePower !== undefined && sourcePower <= w.sourcePowerLte;
    if (w.sourceLevelLte !== undefined) return sourceLevel !== undefined && sourceLevel <= w.sourceLevelLte;
    return true;
  });
}

/** 単体選択されたシグニに対する「パワー0以下による消滅だけ」バニッシュ先変更。 */
export function isSelectedPowerZeroBanishRedirect(opponent: PlayerState, cardNum: string): boolean {
  return opponent.banish_redirect_power0_target_nums?.includes(cardNum) === true;
}

/** 単体対象の BANISH_REDIRECT が、いまバニッシュされる個体に適用されるか。 */
export function isSelectedBanishRedirect(opponent: PlayerState, cardNum: string): boolean {
  return opponent.banish_redirect_target_nums?.includes(cardNum) === true;
}

/** 単体対象かつ「バトルによって」限定の BANISH_REDIRECT。効果経路では使用しない。 */
export function isSelectedBattleBanishRedirect(opponent: PlayerState, cardNum: string): boolean {
  return opponent.banish_redirect_battle_target_nums?.includes(cardNum) === true;
}

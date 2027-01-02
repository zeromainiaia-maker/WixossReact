import { acceCardsAt, cloneAcceSlots } from '../../../utils/acce';
import { CHEER_ZONE, cheerCardOf } from '../../../engine/cheerZone';
import type { BattleStateRow, CardData, PlayerState } from '../../../types';
import { isReadyToResolve } from '../../../engine/effectStack';
import type { CardEffect } from '../../../types/effects';
import { applyTimedBaseLevelOverrides, calcContinuousBlockedActions, calcSigniLevels, gainedRestrictionsFromUnder } from '../../../engine/effectEngine';
import { resonaLeaveDestination } from '../../../engine/resonaZone';
import { computeEffectiveLrigLimit } from './lrigLimit';
import { declaredSigniOverride, effectiveLrigClass, meetsRestriction } from '../play/growLogic';
import { hasIgnoreLrigRestriction } from '../gate/artsUseGate';
import { clearZoneOnSigniLeave } from './leaveFieldZone';
import { deployCountCap } from '../../../engine/deployLimit';
import { signiLimitCost } from '../../../engine/signiLimitCost';
import { acceExcessOf } from './acceExcess';
import { lrigTypeClashOf } from '../attack/lrigTypeClash';

const baseNum = (id: string): string => { const h = id.indexOf('#'); return h > 0 ? id.slice(0, h) : id; };

export interface LimitExcessPlan {
  /**
   * **効果でレベルが上がってセンタールリグのレベルを超えた**シグニのゾーン（`R-48`）＝**選択の余地なく**トラッシュ。
   * ⚠印字レベルのまま超過している盤面は含めない（＝配置制限が止める状態）。詳細は `planLimitExcess` の 🔑。
   */
  levelOverZones: number[];
  /** 持ち主が**1体ずつ**選ぶ候補ゾーン（リミットを超えているときだけ）。 */
  candidateZones: number[];
  /** 実効リミット（`∞` は `Infinity`）。 */
  limit: number;
  /** 場のシグニのリミット消費の合計（ふつうはレベルの合計・`signiLimitCost`）。 */
  total: number;
  /** `max(0, total - limit)`＝まだ落とさなければならないレベル。 */
  excess: number;
  /** ゾーン → 実効レベル（判定に使った値。UI とテストが同じ数字を見る）。 */
  levels: Map<number, number>;
  /** 🆕2026-12-20＝ゾーン → リミット消費（注記のあるシグニだけレベルと違う）。 */
  costs: Map<number, number>;
  /**
   * 🆕2026-12-05＝**場に出せるシグニの体数の上限**（`deployCountCap`＝《白羅星　サタン》`WX07-006`・`WX04-005`・【出】の「このターン」）と、
   * それを超えている体数。**持ち主が1体ずつ選ぶ**（公式 FAQ `WX07-006`「対戦相手が選びます」・「シグニの効果を受けない」でも防げない）。
   * 🔴旧＝【常】の上限は**配置のときにしか見ておらず**、上限が効き始めた時点で場が超えていても何も起きなかった。
   */
  countCap?: number;
  countExcess: number;
  /**
   * 🆕2026-12-05（レガシーのレゾナ確認）＝**場に居られなくなったシグニ**のゾーン＝**選択の余地なく**トラッシュ。
   * いまは《緑羅植　ユグドラ》`WX14-017-E2`「あなたは無色のシグニを場に出せず…（**すでに場に出ている無色のシグニはトラッシュに置かれる**）」だけ。
   * 🔴旧＝封じ（`PLAY_COLORLESS`）は手札からの召喚とスペルにしか効かず、場にいる無色のシグニは残り続けた。
   * 色は実効の色（個体のカード表）で見る。チアゾーンは `CHEER_ZONE`。
   */
  forbiddenZones: number[];
}

/** ルール処理で落とすものが何も無い盤面か。 */
export const isLimitSettled = (plan: LimitExcessPlan): boolean =>
  plan.levelOverZones.length === 0 && plan.forbiddenZones.length === 0 && plan.excess <= 0 && plan.countExcess <= 0;

/**
 * 🆕2026-12-23＝**誘発した【自】より先に、超過のルール処理をする**（公式FAQ `WX07-006`＝《白羅星　サタン》が場に出たら
 * まず2体になるようにトラッシュに置き、そのあと《博愛の使者　サシェ・プレンヌ》の【自】が発動する）。
 * 🔴旧＝スタックが空になるまで待っていた＝【自】で1体戻してから数えたので、減らずに済んでいた。
 * 戻り値＝スタックの次の1件を解決する前に、どちらかの場を片付ける必要があるか。
 * ⚠順番選びの途中・対話の途中・スペルやチェックゾーンの処理中は効果の途中なので待つ。
 */
export function limitRuleBeforeStack(
  bs: BattleStateRow, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
  settledLevels: { host_state?: ReadonlyMap<string, number>; guest_state?: ReadonlyMap<string, number> },
): boolean {
  const stack = bs.effect_stack;
  if (!stack || !isReadyToResolve(stack) || stack.queue.length === 0) return false;
  if (bs.global_phase !== 'PLAYING' || bs.pending_effect || bs.pending_spell || cardMap.size === 0) return false;
  if (bs.host_state.field?.check || bs.guest_state.field?.check) return false;
  const hostTurn = bs.active_user_id === bs.host_id;
  if (acceExcessOf({ owner: bs.host_state, opponent: bs.guest_state, cardMap, effectsMap, isOwnerTurn: hostTurn })
    || acceExcessOf({ owner: bs.guest_state, opponent: bs.host_state, cardMap, effectsMap, isOwnerTurn: !hostTurn })) return true;
  if (lrigTypeClashOf(bs.host_state, cardMap) || lrigTypeClashOf(bs.guest_state, cardMap)) return true;
  return !isLimitSettled(planLimitExcess({ owner: bs.host_state, opponent: bs.guest_state, cardMap, effectsMap, isOwnerTurn: hostTurn, prevLevels: settledLevels.host_state }))
    || !isLimitSettled(planLimitExcess({ owner: bs.guest_state, opponent: bs.host_state, cardMap, effectsMap, isOwnerTurn: !hostTurn, prevLevels: settledLevels.guest_state }));
}

/** 次のチェックの `prevLevels`＝この盤面のシグニ（instanceId）→ レベル。 */
export const settledLevelsOf = (plan: LimitExcessPlan, owner: PlayerState): Map<string, number> =>
  new Map([...plan.levels].map(([zi, lv]) => [owner.field.signi[zi]!.at(-1)!, lv]));

/** 持ち主に選ばせる超過（リミット or 体数）が残っているか。 */
/** 🆕2026-12-05＝落とす理由のログの言葉（リミット超過が先＝窓の見出しと同じ規則）。 */
export function limitExcessReason(plan: LimitExcessPlan): string {
  return plan.excess > 0 ? 'リミット超過' : '場に出せるシグニの数を超過';
}

export function limitExcessNeedsChoice(plan: LimitExcessPlan): boolean {
  return plan.levelOverZones.length === 0 && plan.forbiddenZones.length === 0 && (plan.excess > 0 || plan.countExcess > 0);
}

const EMPTY_PLAN: LimitExcessPlan = {
  levelOverZones: [], candidateZones: [], limit: Infinity, total: 0, excess: 0, levels: new Map(), costs: new Map(), countExcess: 0, forbiddenZones: [],
};

/** 🆕2026-12-05＝場に居られなくなったシグニ（いまは「無色のシグニを場に出せない」の下の無色のシグニ）のゾーン。 */
function forbiddenSigniZones(owner: PlayerState, opponent: PlayerState, cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]>, isOwnerTurn: boolean): number[] {
  if (!calcContinuousBlockedActions(owner, opponent, isOwnerTurn, effectsMap, cardMap).forSelf.has('PLAY_COLORLESS')) return [];
  const isColorless = (id: string | undefined) => !!id && ((cardMap.get(id) ?? cardMap.get(baseNum(id)))?.Color ?? '') === '無';
  const zones = owner.field.signi.flatMap((stack, zi) => isColorless(stack?.at(-1)) ? [zi] : []);
  if (isColorless(cheerCardOf(owner) ?? undefined)) zones.push(CHEER_ZONE);
  return zones;
}

/**
 * **レベル超過／リミット超過のルール処理**（§5.3 `O-532`・台帳 [RULES.md](../../../docs/RULES.md) `R-44`／`R-48`）。
 *
 * 公式ルール（EN Level・Limit／Rule-based action 2）＝**シグニのレベルはセンタールリグのレベル以下**、
 * **場のシグニのレベル合計はリミット以下**。超えたら **A（レベル超過）→ B（直前に変化したもの）→ C（持ち主が選ぶ）**
 * の順に1体ずつトラッシュに置く。
 *
 * 🔴**2026-09-17 の棚卸しで見つけた穴**＝リミットもレベルも**配置時のゲートでしか見ていなかった**
 *   （`SigniSummonZoneModal` の `overLimit` ／ 手札召喚の `levelOk`）。**置いたあとにリミットやレベルが変わっても
 *   場は減らない**＝リミット超過の盤面がそのまま維持される。`fieldLimit.reduceFieldSigniToLimit` は
 *   別物（`LIMIT_ALL_FIELD_N`＝体数上限用）で、しかもどこからも呼ばれていなかった。
 *
 * 🔑**B（直前のルール処理のチェック以降にレベルが変化したシグニ）が先**（2026-12-21・公式用語集「ルール処理」・公式Q&A《給食推進車両》）＝
 *   `prevLevels`（超過していなかった最後のチェックのレベル＝`RuleCheckMemo.settledLevelsRef`）と比べ、変わったシグニがいればそれだけを候補にする。
 *   ⚠前回値が無い（読み込み直し直後）ときは絞らず持ち主に選ばせる。
 *
 * 🔑**「シグニのレベル ≦ センタールリグのレベル」の読み（2026-09-17 ユーザー裁定・RULES.md `R-48`）**＝
 *   **①基本は「配置制限」**（＝置くときのゲート。`levelOk`／`SigniSummonZoneModal`）
 *   **②レベルが「変動」して超過したら、そのシグニはトラッシュに置かれる**（ルール処理）。
 *   ⇒ `levelOverZones` は **`実効レベル > センターのレベル` かつ `実効レベル > 印字レベル`** のゾーンだけ＝
 *     「効果でレベルが上がって超えた」ものに限る（例＝`WX20-Re18`「このシグニのレベルはあなたのエナゾーンに
 *     あるカード５枚につき＋１される」）。
 *   🔴**印字レベルのまま超過している盤面は落とさない**＝それは①の配置制限が止める状態であって、
 *     ルール処理で掃除する対象ではない（実機シナリオが注入する illegal な盤面もここに入る）。
 *   🆕**ルリグ側のレベルが下がって超過した場合も落とす**（2026-09-17 追加裁定）＝
 *     `SP38-005`「対戦相手のルリグ１体を対象とし、ターン終了時まで、それのレベルを－１する」。
 *     ⚠この上書きは**効果を撃った側の state**（`attack_phase_level_overrides`）に載るので、
 *     **両者の store を読む `applyTimedBaseLevelOverrides` を通してからレベルを引く**（片側だけ見ると届かない）。
 *
 * ⚠**fail-closed**＝センタールリグが読めない／リミットが `∞` のときは**何も落とさない**（盤面からカードを消す側なので）。
 */
export function planLimitExcess(p: {
  owner: PlayerState;
  opponent: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  isOwnerTurn: boolean;
  /** 超過していなかった最後のチェックでの、シグニ（instanceId）→ レベル。 */
  prevLevels?: ReadonlyMap<string, number>;
}): LimitExcessPlan {
  const { owner, opponent, cardMap, effectsMap } = p;
  const centerInstance = owner.field.lrig.at(-1);
  if (!centerInstance) return EMPTY_PLAN;
  // 🔑**期間つきの基本レベル上書きを先に重ねる**＝ルリグにもシグニにも効く（両者の store を読む）。
  //   ⚠**冪等**＝`battleCardMap` は既にこれを当てて渡ってくる（`BattleScreen` の `useMemo`）。
  // 🔴🔑**「印字レベル」は必ず base の CardNum キーから引く**＝上書きは **instance キー**に書かれるので、
  //   `cardMap.get(instance)` は**上書き後の値**（`battleCardMap` は当てた写しで渡ってくる）。
  //   instance 優先で引くと印字と実効が同じ値になり、「レベルが変動した」を**一度も検出できない**
  //   （実機 `c9lriglevellowered` がこれで落ちた。golden は素の Map を渡していたので通っていた）。
  const printedLevelOf = (id: string): number => {
    const lv = parseInt(cardMap.get(baseNum(id))?.Level ?? '', 10);
    return Number.isFinite(lv) ? lv : NaN;
  };
  const leveledMap = applyTimedBaseLevelOverrides(cardMap, owner, opponent);
  const centerCard = leveledMap.get(centerInstance) ?? leveledMap.get(baseNum(centerInstance));
  const centerLevel = parseInt(centerCard?.Level ?? '', 10);
  const printedCenterLevel = printedLevelOf(centerInstance);
  if (!Number.isFinite(centerLevel)) return EMPTY_PLAN;
  /** センタールリグのレベルが**下がっている**＝この盤面の超過は「変動によるもの」。 */
  //   写していた基本レベル（`WXK03-003A`）がイノセンスで止まったときも下がった扱い（公式FAQ＝超過したシグニはトラッシュ）。
  const centerLowered = (Number.isFinite(printedCenterLevel) && centerLevel < printedCenterLevel)
    || !!owner.innocence_suspended?.some(s => s.key === 'lrig_copied_level_limit');
  const limit = computeEffectiveLrigLimit(owner, opponent, cardMap, effectsMap, p.isOwnerTurn);
  const signiLevels = calcSigniLevels(owner, opponent, effectsMap, leveledMap);
  const levels = new Map<number, number>();
  /** 印字レベル（＝配置ゲートが見た値）。実効レベルとの差が「レベルが変動した」の判定材料。 */
  const printedLevels = new Map<number, number>();
  for (const [zi, stack] of owner.field.signi.entries()) {
    const top = stack?.at(-1);
    if (!top) continue;
    const card = leveledMap.get(top) ?? leveledMap.get(baseNum(top));
    // 🔑**配置ゲートと同じ式で数える**＝ズレると「置けたのにルール処理が落とす」形の理不尽になる。
    //   宣言名のレベル0上書き（§5.3 `O-226`）は `calcSigniLevels` が知らないのでここで重ねる。
    if (declaredSigniOverride(owner, card?.CardName).levelZero) { levels.set(zi, 0); printedLevels.set(zi, 0); continue; }
    const printed = printedLevelOf(top);
    const printedLv = Number.isFinite(printed) ? printed : 0;
    printedLevels.set(zi, printedLv);
    levels.set(zi, signiLevels.get(top) ?? printedLv);
  }
  const levelOverZones = [...levels.entries()]
    // ⚠**超過が「変動」で生じたときだけ落とす**＝シグニのレベルが上がった／センタールリグのレベルが下がった。
    //   印字レベルのまま超過している盤面は**配置制限**の領分（`planLimitExcess` の 🔑）。
    .filter(([zi, lv]) => lv > centerLevel && (centerLowered || lv > (printedLevels.get(zi) ?? lv)))
    .map(([zi]) => zi);
  // 🆕§5.3 `O-538` 段階5＝**チアゾーンのシグニもルリグのレベルに合わなくなったらトラッシュ**（ルール処理・同じ「変動」条件）。
  //   ⚠**リミットは消費しない**＝`levels`（合計）・`candidateZones` には入れない。添字は `CHEER_ZONE`。
  const cheerTop = cheerCardOf(owner);
  if (cheerTop) {
    const cheerCard = leveledMap.get(cheerTop) ?? leveledMap.get(baseNum(cheerTop));
    if (!declaredSigniOverride(owner, cheerCard?.CardName).levelZero) {
      const printedCheer = printedLevelOf(cheerTop);
      const printedCheerLv = Number.isFinite(printedCheer) ? printedCheer : 0;
      const cheerLv = signiLevels.get(cheerTop) ?? printedCheerLv;
      if (cheerLv > centerLevel && (centerLowered || cheerLv > printedCheerLv)) levelOverZones.push(CHEER_ZONE);
    }
  }
  const costs = new Map([...levels].map(([zi, lv]) => {
    const top = owner.field.signi[zi]!.at(-1)!;
    return [zi, signiLimitCost(leveledMap.get(top) ?? leveledMap.get(baseNum(top)), lv)] as const;
  }));
  const total = [...costs.values()].reduce((sum, c) => sum + c, 0);
  // 🆕2027-01-02＝リミットは0より小さいと数えない（レベル0のルリグ＋《因果の均衡　ウルトゥムＶＳリワト》の－1）。
  //   🔴旧＝シグニが1体もいなくても「1超過」＝落とす札が無いまま片付けを待ち、効果の解決も選択の窓も先へ進めなかった。
  const excess = Number.isFinite(limit) ? Math.max(0, total - Math.max(0, limit)) : 0;
  // ⚠体数はシグニゾーンだけで数える（配置ゲート `deployLimitBlockReason` の COUNT_LIMIT と同じ式）。
  const countCap = deployCountCap({ placingState: owner, opponentState: opponent, cardMap, effectsMap, isPlacingOwnerTurn: p.isOwnerTurn });
  const countExcess = countCap === undefined ? 0 : Math.max(0, levels.size - countCap);
  const changed = [...levels].filter(([zi, lv]) => {
    const before = p.prevLevels?.get(owner.field.signi[zi]!.at(-1)!);
    return before !== undefined && before !== lv;
  }).map(([zi]) => zi);
  return {
    levelOverZones,
    candidateZones: excess > 0 && changed.length > 0 ? changed : excess > 0 || countExcess > 0 ? [...levels.keys()] : [],
    limit, total, excess, levels, costs, countCap, countExcess,
    forbiddenZones: forbiddenSigniZones(owner, opponent, cardMap, effectsMap, p.isOwnerTurn),
  };
}

/**
 * 持ち主に選ばせられないとき（CPU の盤面）に、**落とす1体**を自動で決める。
 *
 * 🔑**方針＝失うカードを最小にする**＝リミット消費が**一番大きい**ゾーンを落とす（同値はゾーン順）。
 *   ⚠レベル0のシグニしか残っていないのに超過が消えないなら `null`（＝これ以上減らせない）を返す
 *   ＝**無限ループを作らない**ための fail-closed。
 */
export function pickLimitExcessZone(plan: LimitExcessPlan): number | null {
  // 🆕体数の超過＝レベルは関係ない＝**一番レベルの低い**1体を落とす（失う札を軽くする）。
  if (plan.excess <= 0 && plan.countExcess > 0 && plan.candidateZones.length > 0) {
    return plan.candidateZones.reduce((best, zi) =>
      (plan.levels.get(zi) ?? 0) < (plan.levels.get(best) ?? 0) ? zi : best, plan.candidateZones[0]);
  }
  if (plan.excess <= 0) return null;
  const usable = plan.candidateZones.filter(zi => (plan.costs.get(zi) ?? 0) > 0);
  if (usable.length === 0) return null;
  return usable.reduce((best, zi) =>
    (plan.costs.get(zi) ?? 0) > (plan.costs.get(best) ?? 0) ? zi : best, usable[0]);
}

/**
 * ルール処理でシグニを場からトラッシュへ置く（複数ゾーンをまとめて）。
 *
 * ⚠**行き先はレゾナ規則（`R-45`）を通す**＝レゾナは**ルリグデッキ**（宣言があればルリグトラッシュ）へ戻る。
 *   下に敷かれていたカードは通常どおりトラッシュ。
 * ⚠**ゾーンの後始末は `clearZoneOnSigniLeave`（`R-41`）**＝【チャーム】【アクセ】はトラッシュ、【ソウル】はルリグトラッシュ。
 */
export function applyLimitExcessTrash(
  state: PlayerState,
  zones: Iterable<number>,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]>,
): { state: PlayerState; trashedTops: string[] } {
  let field = state.field;
  let trash = [...state.trash];
  let lrigTrash = [...state.lrig_trash];
  let lrigDeck = [...state.lrig_deck];
  let excluded = [...(state.excluded ?? [])];
  const signi = [...state.field.signi] as (string[] | null)[];
  const trashedTops: string[] = [];
  for (const zi of zones) {
    // 🆕§5.3 `O-538` 段階5＝チアゾーン（`CHEER_ZONE`）＝1枚だけ・ゾーンに付くものは無い（後始末は不要）。
    if (zi === CHEER_ZONE) {
      const top = cheerCardOf(state);
      if (!top) continue;
      trashedTops.push(top);
      const resonaDest = resonaLeaveDestination(top, cardMap, effectsMap);
      if (resonaDest === 'lrig_deck') lrigDeck = [...lrigDeck, top];
      else if (resonaDest === 'lrig_trash') lrigTrash = [...lrigTrash, top];
      else if (resonaDest === 'exile') excluded = [...excluded, top];
      else trash = [...trash, top];
      // 🆕§5.3 `O-540`＝付いていた【チャーム】【アクセ】もトラッシュ（添字3）。
      const charm3 = field.signi_charms?.[3] ?? null;
      const acce3 = acceCardsAt(field, 3);
      if (charm3) trash = [...trash, charm3];
      if (acce3.length) trash = [...trash, ...acce3];
      trash = [...trash, ...(field.cheer_under ?? [])];   // 🆕§5.3 `O-542`(b)＝下のカードも
      const charmsC = [...(field.signi_charms ?? [null, null, null])]; if (charmsC.length > 3) charmsC[3] = null;
      const acceC = cloneAcceSlots(field); if (acceC.length > 3) acceC[3] = null;
      field = { ...field, cheer: null, cheer_down: false, cheer_frozen: false, cheer_under: [], signi_charms: charmsC, signi_acce: acceC };
      continue;
    }
    const stack = state.field.signi[zi] ?? [];
    if (stack.length === 0) continue;
    const top = stack[stack.length - 1];
    trashedTops.push(top);
    const resonaDest = resonaLeaveDestination(top, cardMap, effectsMap);
    if (resonaDest === 'lrig_deck') lrigDeck = [...lrigDeck, top];
    else if (resonaDest === 'lrig_trash') lrigTrash = [...lrigTrash, top];
    else if (resonaDest === 'exile') excluded = [...excluded, top];   // `R-45b`＝クラフトは除外
    else trash = [...trash, top];
    trash = [...trash, ...stack.slice(0, -1)];
    signi[zi] = null;
    const cleaned = clearZoneOnSigniLeave(field, zi);
    field = cleaned.field;
    trash = [...trash, ...cleaned.trash];
    lrigTrash = [...lrigTrash, ...cleaned.lrigTrash];
  }
  return {
    state: { ...state, field: { ...field, signi }, trash, lrig_trash: lrigTrash, lrig_deck: lrigDeck, excluded },
    trashedTops,
  };
}

/**
 * 🆕**§5.3 `O-539`（2026-10-01）＝シグニの限定条件（`Restriction`）が合わなくなったらトラッシュ**（ルール処理）。
 *
 * 🔑**ユーザー裁定（2026-10-01）＝`R-48`（レベル）と同じ「変動したときだけ」**＝
 *   **前回のルール処理で満たしていて、今回は満たさない**シグニだけを落とす（グロウで別タイプのルリグになった／
 *   効果でルリグタイプを失った／限定を無視する効果が終わった）。
 *   ⚠**初めて見たシグニは落とさない**（`prev` に無い）＝限定を無視して出したシグニ・検証の注入盤面を守る。
 * 🔑**判定は配置ゲートと同じ式**＝センタールリグの実効ルリグタイプ（`effectiveLrigClass`）に `meetsRestriction`、
 *   限定を無視する宣言（`hasIgnoreLrigRestriction(…,'signi')`・宣言名の上書き）を加味する
 *   （`BattleScreen` の召喚ボタン・CPU の `cpuMoves` と同じ）。ズレると「置けたのにルール処理が落とす」になる。
 * ⚠対象はシグニゾーンとチアゾーン（`CHEER_ZONE`）。センタールリグがいなければ判定しない。
 *
 * @param prev 前回の結果（シグニのインスタンス → 満たしていたか）。呼び出し側が覚えておく（画面は ref・DB には書かない）。
 * @returns zones＝落とすゾーン／now＝今回の結果（次回の `prev`）
 */
export function planRestrictionLoss(
  owner: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]>,
  prev?: ReadonlyMap<string, boolean>,
  /**
   * いまのレベル（シグニゾーン → 実効レベル＝`planLimitExcess().levels`）。
   * 🔴2026-12-23（公式FAQ `WX14-003`）＝「レベル５のシグニの限定条件を無視」で出したシグニのレベルが下がったら、限定条件に合わない
   *   ＝ルール処理でトラッシュ。旧＝印刷のレベルで見ていたので残っていた。
   */
  levels?: ReadonlyMap<number, number>,
): { zones: number[]; now: Map<string, boolean> } {
  const now = new Map<string, boolean>();
  const center = owner.field.lrig.at(-1);
  if (!center) return { zones: [], now };
  const lrigClass = effectiveLrigClass(owner, (cardMap.get(center) ?? cardMap.get(baseNum(center)))?.CardClass);
  const zones: number[] = [];
  const judge = (stack: readonly string[], zone: number) => {
    const top = stack[stack.length - 1];
    const printed = cardMap.get(top) ?? cardMap.get(baseNum(top));
    if (!printed) return;
    const level = levels?.get(zone);
    const card = level === undefined ? printed : { ...printed, Level: String(level) };
    const ignore = hasIgnoreLrigRestriction(owner, effectsMap, 'signi', card)
      || declaredSigniOverride(owner, card.CardName).ignoreRestriction;
    const ownOk = meetsRestriction(card.Restriction, lrigClass, ignore);
    // 🔴2026-12-14＝下のカードの限定条件を得るシグニ（`WX21-024`・公式FAQ）。得たのは必ず場に出た後＝「変動」なので、
    //   前回値が無くても（場に出す処理と下に置く処理が1回の書き込みにまとまっても）落とす。
    const gainedOk = gainedRestrictionsFromUnder(stack, effectsMap, cardMap).every(r => meetsRestriction(r, lrigClass, ignore));
    const ok = ownOk && gainedOk;
    now.set(top, ok);
    // 🔴2026-12-30（公式FAQ `WX17-001`・`WXK04-005`）＝「それと同じカードになる」で限定条件の合わないカードになったシグニも落とす
    //   （前回値に頼らない＝その効果の解決の中で変わったので必ず「変動」）。
    const becameOther = owner.card_identity_overrides_this_turn?.[top] !== undefined;
    if (!ok && (prev?.get(top) === true || (ownOk && !gainedOk) || becameOther)) zones.push(zone);
  };
  owner.field.signi.forEach((stack, zi) => { if (stack?.length) judge(stack, zi); });
  const cheer = cheerCardOf(owner);
  if (cheer) judge([cheer], CHEER_ZONE);
  return { zones, now };
}

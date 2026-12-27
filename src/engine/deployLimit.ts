import type { CardData, PlayerState, SigniDeployBan } from '../types';
import { fieldSigniStacks } from './cheerZoneView';
import type { CardEffect } from '../types/effects';
import { calcContinuousBlockedActions, canSelfPlay, collectDeployCountLimit, collectForcePlaceFrontZones, withPlacingCardLevelOverride } from './effectEngine';
import { signiPlaceableByLevel } from './placeLevelGate';
import { signiPlaceableByLimit } from './placeLimitGate';

/**
 * 配置制限（「シグニをN体までしか場に出すことができない」「パワーN以上のシグニを新たに場に出せない」）の
 * 実効判定を1か所に集約した純関数。
 *
 * ⚠**通常召喚UIだけでなく engine の効果配置からも必ず呼ぶこと**。
 * かつてこの判定は **通常召喚UI（人間ボタン／召喚ゾーンモーダル）と CPU 召喚の3箇所にしか無く**、
 * `execAddToField` ほか engine 側の効果配置は cap も power limit も一切見ずにすり抜けていた
 * （＝「対戦相手はシグニを2体までしか場に出せない」を掛けても、効果で出す分は無制限だった。該当7効果）。
 *
 * ⚠**ライズ（既存シグニへの上乗せ）が外れるのは count 制限だけ**（`onExistingStack: true`）。
 * 数制限の原文は「（すでに場に3体ある場合は2体になるようにトラッシュ）」＝**場のシグニの体数**を縛るもので、
 * 上乗せでは体数が増えないため対象外。一方パワー制限は「パワーN以上のシグニを**新たに場に出せない**」＝
 * ライズも場に出す行為なので**適用する**（旧・通常召喚UIの分岐と同じ非対称）。
 */
export type DeployBlockReason =
  | 'NOT_SIGNI'    // 「レベル１のシグニとして扱ってもよい」スペル＝選んでも場に出ず、元の領域に留まる（公式FAQ `WXDi-P05-086`）
  | 'COUNT_LIMIT'  // 「シグニをN体までしか場に出すことができない」（AUTO フラグ or CONTINUOUS）
  | 'POWER_LIMIT'  // 「パワーN以上のシグニを新たに場に出せない」
  | 'NAME_BAN'     // 「それと同じ名前のシグニを新たに場に出せない」（signi_deploy_bans）
  | 'ZONE_MOVE_LOCK'   // 「場以外のあなたの領域にあるカードは、対戦相手の効果によって他の領域に移動しない」
  | 'SOURCE_BAN'   // 「自分の、シグニとスペルの効果によってシグニを新たに場に出せない」（同上）
  | 'ALL_BAN'      // 「このターン、あなたは他のシグニを場に出せない」＝絞り込みキー無しの ban（同上）
  | 'ONLY_BY_NAMED_EFFECT' // 「《X》の効果以外によっては／によってしか新たに場に出せない」（SELF_PLAY_RESTRICT.exceptSourceCardNames）
  | 'SELF_RESTRICT' // 🆕2026-12-23「このシグニは〜場合にしか新たに場に出すことができない」（SELF_PLAY_RESTRICT.condition / never）＝効果で出す場合も出せない
  | 'ZONE_LEVEL_RESTRICT' // 「対戦相手は中央のシグニゾーンにレベルN以上のシグニを新たに配置できない」（STUB.zonePlacementRestrict）
  | 'LEVEL_OVER'   // 🆕**シグニのレベル > センタールリグのレベル**（`R-48`①・`O-534`）＝ルールの配置制限
  | 'NOT_FROM_HAND_BAN' // 🆕2026-12-06「対戦相手は、自身の効果によって手札以外からシグニを場に出せない」（`WX22-024-E1`＝`PLAY_SIGNI_NOT_FROM_HAND`）
  | 'COLORLESS_BAN' // 🆕2026-12-05「あなたは無色のシグニを場に出せず」（`WX14-017-E2`＝`PLAY_COLORLESS`）＝効果で出す場合も出せない
  | 'FORCE_FRONT'  // 🆕2026-12-21「対戦相手がシグニを配置する場合、可能ならばこのシグニの正面に配置しなければならない」（`WXDi-P03-043`）
  | 'LIMIT_OVER';  // 🆕**場のレベル合計＋このシグニ > リミット**（`R-48`・2026-10-01 報告 131184e7）＝効果で出す場合も出せない

/**
 * その配置が「どうやって場に出されるか」。`signi_deploy_bans.bySource` の判定だけに使う。
 *
 * ⚠**すべての呼び出し元が明示する**（省略＝出自不明＝ bySource つき ban は掛からない＝過少側に倒す）。
 * ⚠`'signi_or_spell_effect'` は**効果元カードの Type がシグニ／スペル**のときだけ＝アーツ／ルリグ／キーの
 *   効果による配置は原文の対象外（`WX25-P3-009`）。
 */
export type DeployPlacementSource = 'normal_summon' | 'signi_or_spell_effect' | 'other_effect';

/** 効果元カード番号から `DeployPlacementSource` を決める（engine 側の共通ヘルパー）。 */
export function effectPlacementSource(
  sourceCardNum: string | undefined,
  cardMap: Map<string, CardData>,
): DeployPlacementSource {
  const type = cardMap.get(sourceCardNum ?? '')?.Type
    ?? cardMap.get((sourceCardNum ?? '').split('#')[0])?.Type
    ?? '';
  return /シグニ|スペル/.test(type) ? 'signi_or_spell_effect' : 'other_effect';
}

export interface DeployLimitInput {
  /** シグニを場に出す側。 */
  placingState: PlayerState;
  /** その対戦相手（CONTINUOUS 版の配置制限を持つ側）。 */
  opponentState: PlayerState;
  /** 出そうとしているシグニ（instanceId 可）。パワー制限の判定に使う。 */
  cardNum: string;
  cardMap: Map<string, CardData>;
  /** CONTINUOUS 版（`WX07-006` レゾナ等）の走査に要る。無い場合は**フラグ版だけ**で判定する。 */
  effectsMap?: Map<string, CardEffect[]>;
  /** 🆕事前計算した配置側のリミット（`ExecCtx.lrigLimitSelf/Opponent`）。`effectsMap` が無い経路の `LIMIT_OVER` 判定に使う。 */
  lrigLimit?: number;
  /** 事前計算済みの CONTINUOUS 版 cap。`effectsMap` を渡せない経路（ExecCtx）はこちらを使う。 */
  contCountCap?: number;
  /** 配置する側のターンか（CONTINUOUS 側の `activeCondition` 評価に使う）。不明なら相手ターン扱いにしない。 */
  isPlacingOwnerTurn?: boolean;
  /** ライズ＝既存スタックへの上乗せ。**count 制限だけ**を外す（パワー制限は外さない）。 */
  onExistingStack?: boolean;
  /** 「【ライズ】を無視して場に出す」＝リミットの計算で下敷きを差し引かない。 */
  ignoreRise?: boolean;
  /** 場のシグニ数から差し引く枚数（レゾナの出現条件で場から払う分など、この配置と同時に場を空ける数）。 */
  fieldCountAdjust?: number;
  /** どうやって場に出すか。`signi_deploy_bans.bySource` の判定にだけ使う（省略＝出自不明）。 */
  placementSource?: DeployPlacementSource;
  /**
   * 配置の出所となった**効果元カード番号**（`SELF_PLAY_RESTRICT.exceptSourceCardNames` の照合にだけ使う）。
   * ⚠`placementSource` は種別（シグニ/スペル か それ以外）しか運ばないので**カード名までは分からない**＝別口で受ける。
   * 省略＝出自不明＝名前限定の出撃制限は掛けない（この funnel の既存規約どおり過少側へ倒す）。
   */
  placementSourceCardNum?: string;
  /**
   * 置こうとしているシグニゾーンの index（0=左 1=中央 2=右）。
   * `STUB{OPP_ZONE_PLACEMENT_RESTRICT}`（「中央のシグニゾーンにレベルN以上を配置できない」）の判定にだけ使う。
   * ⚠**省略＝ゾーン未確定＝掛けない**（この funnel の既存規約どおり過少側）。
   */
  zoneIndex?: number;
  /**
   * 🆕2026-12-06＝**置く側のプレイヤー自身の効果**による配置か（`NOT_FROM_HAND_BAN` の「自身の効果によって」）。
   * 省略＝自身の効果として扱う（効果で場に出すのはほぼ自分の場）。相手の場へ出す効果は `false` を渡す。
   */
  placedByOwnEffect?: boolean;
  /** 🆕2026-12-14＝いまのフェイズ（`bySource:'from_hand'` の「メインフェイズの間」だけに使う・省略＝メイン扱い）。 */
  currentPhase?: string;
}

/** 出そうとしているシグニの表記パワー（∞は Infinity）。 */
function deployPower(p: DeployLimitInput): number {
  const raw = p.cardMap.get(p.cardNum)?.Power ?? p.cardMap.get(p.cardNum.split('#')[0])?.Power;
  return raw === '∞' ? Infinity : (parseInt(raw ?? '', 10) || 0);
}

/** いまの配置に掛かっている `signi_deploy_bans` の1件（無ければ null）。 */
function matchedDeployBan(p: DeployLimitInput): SigniDeployBan | null {
  const bans = p.placingState.signi_deploy_bans ?? [];
  if (bans.length === 0) return null;
  const name = p.cardMap.get(p.cardNum)?.CardName
    ?? p.cardMap.get(p.cardNum.split('#')[0])?.CardName;
  return bans.find(ban => {
    if (ban.turnsRemaining <= 0) return false;
    // 🆕§5.3 `O-314`＝「次のターンから」の予約はこのターンは効かない（`advanceSigniDeployBans` が落とす）。
    if (ban.fromNextTurn) return false;
    if (ban.cardNames && !(name && ban.cardNames.includes(name))) return false;
    // 🆕2026-12-14＝`from_hand`＝手札から（通常召喚か、いま手札にあるカードを効果で出す）・メインフェイズの間だけ（`WXK05-001-E2`）。
    if (ban.bySource === 'from_hand') {
      if (p.currentPhase && p.currentPhase !== 'MAIN') return false;
      if (p.placementSource !== 'normal_summon' && !p.placingState.hand.includes(p.cardNum)) return false;
    } else if (ban.bySource && p.placementSource !== ban.bySource) return false;
    if (ban.powerGte !== undefined && deployPower(p) < ban.powerGte) return false;
    return true;
  }) ?? null;
}

/**
 * 🆕2026-12-05（レガシーのルリグ確認・`WX04-005-E3`）＝「すべてのプレイヤーはシグニを１体しか場に出すことができない」
 * （`STUB{LIMIT_ALL_FIELD_N}`・どちらかのセンタールリグの【常】）。両者に効くので**両方のセンタールリグ**を見る。
 * 🔴旧＝読むのは手札からの召喚（`BattleScreen`／CPU）とグロウ時の後始末だけで、**効果で場に出す経路は素通り**だった。
 */
export function allFieldSigniLimit(
  states: readonly PlayerState[],
  effectsMap: Map<string, CardEffect[]>,
): number | undefined {
  let lim: number | undefined;
  for (const st of states) {
    const top = st.field.lrig?.at(-1);
    if (!top) continue;
    for (const e of effectsMap.get(top) ?? effectsMap.get(top.split('#')[0]) ?? []) {
      if (e.effectType !== 'CONTINUOUS') continue;
      const a = e.action as { type?: string; id?: string };
      const m = a?.type === 'STUB' ? /^LIMIT_ALL_FIELD_([0-9]+)$/.exec(a.id ?? '') : null;
      if (m) lim = Math.min(lim ?? Infinity, parseInt(m[1], 10));
    }
  }
  return lim;
}

/** 配置数上限（AUTO フラグと CONTINUOUS の小さい方）。undefined なら制限なし。 */
export function deployCountCap(p: {
  placingState: PlayerState;
  opponentState: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap?: Map<string, CardEffect[]>;
  contCountCap?: number;
  isPlacingOwnerTurn?: boolean;
}): number | undefined {
  const cont = p.effectsMap
    ? collectDeployCountLimit(
        p.opponentState, p.placingState, p.cardMap, p.effectsMap,
        p.isPlacingOwnerTurn === undefined ? false : !p.isPlacingOwnerTurn,
      )
    : p.contCountCap;
  const all = p.effectsMap ? allFieldSigniLimit([p.placingState, p.opponentState], p.effectsMap) : undefined;
  const caps = [cont, p.placingState.signi_deploy_count_limit, all].filter((x): x is number => x !== undefined);
  return caps.length ? Math.min(...caps) : undefined;
}

/**
 * 出そうとしているカード自身の `SELF_PLAY_RESTRICT.exceptSourceCardNames`（配置元の効果を名前で限定する）に
 * 引っかかるか。掛からない／判定できないときは false（過少側）。
 *
 * 🔑**「置く側のプレイヤー」ではなく「置かれるカード自身」の【常】能力**なので、`signi_deploy_bans` とは別の器から読む。
 * 効果は印刷能力なので `effectsMap`（付与ぶんを含む）が無い経路でも `cardMap` の live 効果で足りる。
 */
function blockedByOnlyByNamedEffect(p: DeployLimitInput): boolean {
  if (!p.placementSource) return false; // 出自不明＝掛けない
  const base = p.cardNum.split('#')[0];
  const effects = p.effectsMap?.get(p.cardNum) ?? p.effectsMap?.get(base)
    ?? p.cardMap.get(p.cardNum)?.effects ?? p.cardMap.get(base)?.effects;
  if (!effects) return false;
  for (const eff of effects) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const a = eff.action;
    if (!a || a.type !== 'SELF_PLAY_RESTRICT') continue;
    const names = a.exceptSourceCardNames;
    if (!names || names.length === 0) continue;
    if (p.placementSource === 'normal_summon') return true; // 通常召喚は「効果によって」ではない
    const srcNum = p.placementSourceCardNum;
    if (!srcNum) return true; // 効果配置なのに出所が分からない＝原文は名前限定なので掛ける
    const srcName = p.cardMap.get(srcNum)?.CardName ?? p.cardMap.get(srcNum.split('#')[0])?.CardName;
    if (!srcName || !names.includes(srcName)) return true;
  }
  return false;
}

/**
 * 🔴2026-12-23（公式FAQ `WD16-016`・`WX14-033`）＝「このシグニは〜場合にしか新たに場に出すことができない」は**効果で場に出すときも**掛かる。
 *   旧＝手札からの召喚（`performSummonSigni` の `canSelfPlay`）だけが見ていて、効果では条件を無視して出せた（7枚）。
 * ⚠条件は**場に出す直前の盤面**で見る＝同時に出す他のシグニは数えない（《カンフー・キック》）＝選ぶ時点の印（`unplaceableCardsFor`）もここを通る。
 * ⚠効果元の名前で限定する形（`exceptSourceCardNames`）は `blockedByOnlyByNamedEffect` の担当。
 */
export function selfRestrictBlocksPlacement(p: Pick<DeployLimitInput, 'cardNum' | 'placingState' | 'opponentState' | 'cardMap' | 'effectsMap'>): boolean {
  const base = p.cardNum.split('#')[0];
  const effects = p.effectsMap?.get(p.cardNum) ?? p.effectsMap?.get(base)
    ?? p.cardMap.get(p.cardNum)?.effects ?? p.cardMap.get(base)?.effects;
  const own = effects?.filter(e => e.action?.type === 'SELF_PLAY_RESTRICT' && !e.action.exceptSourceCardNames?.length);
  return !!own?.length && !canSelfPlay(own, p.placingState, p.opponentState, p.cardMap);
}

/**
 * 相手の【常】「対戦相手は中央のシグニゾーンにレベルN以上のシグニを新たに配置できない」に引っかかるか。
 *
 * 🔑**旧はここが funnel の外にあった**＝判定は `effectEngine.collectCenterZoneDeployRestrict` にあり、
 *   呼び出しは **`BattleScreen` の通常召喚1箇所だけ**＝**CPU 配置も engine の効果配置も素通り**していた（§5.3 `O-94`②）。
 * ⚠**制限を持つのは「置く側の相手」**＝`opponentState` を走査する（`signi_deploy_bans` は置く側の state）。
 * ⚠ライズ（上乗せ）も「新たに配置」なので対象にする。
 */
function blockedByZoneLevelRestrict(p: DeployLimitInput): boolean {
  const zi = p.zoneIndex;
  if (zi === undefined) return false; // ゾーン未確定＝掛けない
  const lv = p.cardMap.get(p.cardNum)?.Level ?? p.cardMap.get(p.cardNum.split('#')[0])?.Level;
  const level = parseInt(lv ?? '', 10) || 0;
  return zoneLevelRestrictsBy(p.opponentState, p.cardMap, p.effectsMap).some(r => r.zones.includes(zi) && level >= r.minLevel);
}

/** `holder` の【常】「対戦相手は〈ゾーン〉にレベルN以上のシグニを新たに配置できない」を全部集める（盤面の「配置不可」の印もこれを読む）。 */
export function zoneLevelRestrictsBy(
  holder: PlayerState, cardMap: Map<string, CardData>, effectsMap?: Map<string, CardEffect[]>,
): { zones: number[]; minLevel: number }[] {
  const out: { zones: number[]; minLevel: number }[] = [];
  const holders = [
    ...fieldSigniStacks(holder).map(st => st?.at(-1)).filter((n): n is string => !!n),
    ...(holder.field.lrig?.at(-1) ? [holder.field.lrig.at(-1)!] : []),
  ];
  for (const cn of holders) {
    const base = cn.split('#')[0];
    const effects = effectsMap?.get(cn) ?? effectsMap?.get(base)
      ?? cardMap.get(cn)?.effects ?? cardMap.get(base)?.effects ?? [];
    for (const eff of effects) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as { type?: string; id?: string; zonePlacementRestrict?: { zones: number[]; minLevel: number } };
      if (act?.type !== 'STUB' || act.id !== 'OPP_ZONE_PLACEMENT_RESTRICT') continue;
      if (act.zonePlacementRestrict) out.push(act.zonePlacementRestrict); // ペイロードが無い宣言では何もしない（fail-closed）
    }
  }
  return out;
}

/** 配置できない理由。null なら配置可能。 */
export function deployLimitBlockReason(p: DeployLimitInput): DeployBlockReason | null {
  if ((p.cardMap.get(p.cardNum) ?? p.cardMap.get(p.cardNum.split('#')[0]))?.treatAs) return 'NOT_SIGNI';
  // 🆕2026-12-12＝「レベル１のシグニとして場に出す」（`WXK08-002-E1` ①）＝場に出す**前**に書いた基本レベルの上書きで数える。
  //   🔴旧＝印刷レベルで数えた＝レベル5の札はセンタールリグのレベル・リミットに弾かれて出せなかった。
  p = { ...p, cardMap: withPlacingCardLevelOverride(p.cardMap, p.placingState, p.cardNum) };
  // 🆕🔴**配置レベル制限**（`R-48`①・`O-534`・2026-09-18 バグ報告）＝**シグニのレベルはセンタールリグのレベル以下**。
  //   🔑**ここに置く理由**＝engine の配置は `applyDirectAction(ADD_TO_FIELD)`／`execAddToField` の即時配置／
  //     トークン生成のどれも**既にこの funnel を通っている**＝1か所足すだけで「選択が起きない経路」も CPU も塞がる。
  //   ⚠**fail-open**（センタールリグが読めない／シグニでない札は通す）は `placeLevelGate` 側の規約。
  if (!signiPlaceableByLevel(p.cardNum, p.placingState, p.cardMap)) return 'LEVEL_OVER';
  // 🆕🔴**配置リミット制限**（`R-48`・2026-10-01 バグ報告 131184e7＝ユーザー指摘「リミットを超える場合は場に出すときに選択できないはず」）。
  //   ⚠**効果で出すときだけ**＝通常の召喚（手札・レゾナ）は UI／CPU が独自にリミットを数えている（レゾナは場から払う分を差し引く）。
  //   ⚠ライズ（既存スタックへの上乗せ）は数が増えない＝ここでは見ない。
  if (p.placementSource !== 'normal_summon' && !p.onExistingStack && !signiPlaceableByLimit({
    cardId: p.cardNum, placing: p.placingState, opponent: p.opponentState, cardMap: p.cardMap,
    effectsMap: p.effectsMap, isPlacingOwnerTurn: p.isPlacingOwnerTurn, limit: p.lrigLimit, ignoreRise: p.ignoreRise,
  })) return 'LIMIT_OVER';
  // 🆕§5.3 `O-543`＝「このターン、あなたは**自分の効果によって**シグニを場に出せない」（`WX26-P1-010-E1` ②）／
  //   「対戦相手は自分の効果によってシグニを新たに場に出せない」（`WXK10-013-E1` ①）＝`blocked_actions:'PLACE_SIGNI'`。
  //   🔴旧＝フラグを書くだけで**読み手が無く**、どちらも無言 no-op だった。
  //   ⚠効果で出すときだけ（通常の召喚は塞がない）＝`LIMIT_OVER` と同じ判定。
  if (p.placementSource !== 'normal_summon' && (p.placingState.blocked_actions ?? []).includes('PLACE_SIGNI')) return 'SOURCE_BAN';
  // 🆕2026-12-06（§5.8 `WX22-024` †ブラジャック†）＝「【常】：対戦相手は、**自身の効果によって手札以外から**シグニを場に出せない」。
  //   🔴旧＝封じ（`PLAY_SIGNI_NOT_FROM_HAND`）は宣言されるだけで**読み手が無く**、相手はトラッシュ・デッキ・エナから自由に出せていた。
  //   ⚠出所は「いま手札にあるか」で見る＝効果の配置はカードを動かす**前**にこの関所を通る（`applyToField` ほか）。
  //   ⚠効果で出すときだけ（通常の召喚は手札から＝対象外）・相手の場へ出す効果は「自身の効果」ではない。
  if (p.placementSource !== 'normal_summon' && p.placedByOwnEffect !== false
      && !p.placingState.hand.includes(p.cardNum)
      && ((p.placingState.blocked_actions ?? []).includes('PLAY_SIGNI_NOT_FROM_HAND')
        || (!!p.effectsMap && calcContinuousBlockedActions(p.placingState, p.opponentState, p.isPlacingOwnerTurn ?? true, p.effectsMap, p.cardMap).forSelf.has('PLAY_SIGNI_NOT_FROM_HAND')))) {
    return 'NOT_FROM_HAND_BAN';
  }
  // 🆕2026-12-05（レガシーのレゾナ確認）＝「あなたは**無色のシグニを場に出せず**」（《緑羅植　ユグドラ》`WX14-017-E2`）。
  //   🔴旧＝封じ（`PLAY_COLORLESS`）は手札からの召喚とスペルにしか効かず、**効果では無色のシグニを出せていた**。
  //   色は実効の色（個体のカード表）で見る。⚠無色のときだけ【常】を走査する（重いので）。
  if (((p.cardMap.get(p.cardNum) ?? p.cardMap.get(p.cardNum.split('#')[0]))?.Color ?? '') === '無'
      && ((p.placingState.blocked_actions ?? []).includes('PLAY_COLORLESS')
        || (!!p.effectsMap && calcContinuousBlockedActions(p.placingState, p.opponentState, p.isPlacingOwnerTurn ?? true, p.effectsMap, p.cardMap).forSelf.has('PLAY_COLORLESS')))) {
    return 'COLORLESS_BAN';
  }
  // 出撃元の効果を名前で限定する自身出撃制限（`O-74`/`O-79`）。ライズ（上乗せ）も「場に出す」なので対象にする。
  if (blockedByOnlyByNamedEffect(p)) return 'ONLY_BY_NAMED_EFFECT';
  // 🆕2026-12-26＝手札からの召喚もここで見る（旧＝実行側だけが見ていて、召喚画面と CPU は出せると思っていた）。
  if (selfRestrictBlocksPlacement(p)) return 'SELF_RESTRICT';
  // ゾーン＋レベル指定の配置禁止（`O-94`②）。`zoneIndex` を渡した呼び出し元だけが受ける。
  if (blockedByZoneLevelRestrict(p)) return 'ZONE_LEVEL_RESTRICT';
  // 🆕2026-12-21（公式FAQ `WXDi-P03-043`・参考記事）＝《コードラビリンス　ギロッポン》の正面が空いていれば、**効果で場に出すときも**そこへ置く。
  //   🔴旧＝手札からの召喚（`performSummonSigni`・CPU の召喚・召喚のゾーン選択）だけが見ていた。⚠通常の召喚は従来どおり呼び出し側が見る。
  //   ⚠ライズ（上乗せ）は「配置」ではない・ゾーン未確定（`zoneIndex` なし）は掛けない。
  if (p.placementSource !== 'normal_summon' && !p.onExistingStack && p.zoneIndex !== undefined && p.effectsMap) {
    const forced = collectForcePlaceFrontZones(p.opponentState, p.placingState, p.cardMap, p.effectsMap, !(p.isPlacingOwnerTurn ?? true));
    if (forced.size > 0 && !forced.has(p.zoneIndex)) return 'FORCE_FRONT';
  }

  // 名前／出自／パワーによる配置禁止（「このターンと次のターンの間、〜を新たに場に出せない」）。
  // ⚠**ライズ（上乗せ）も「場に出す」**なので対象にする（数制限だけが非対称）。
  const ban = matchedDeployBan(p);
  if (ban) {
    if (ban.cardNames) return 'NAME_BAN';
    if (ban.bySource) return 'SOURCE_BAN';
    return ban.powerGte !== undefined ? 'POWER_LIMIT' : 'ALL_BAN';
  }

  if (p.onExistingStack) return null; // ライズは新規配置でないので数制限の対象外

  const cap = deployCountCap(p);
  if (cap === undefined) return null;
  const fieldCount = p.placingState.field.signi.filter(s => s && s.length > 0).length
    - (p.fieldCountAdjust ?? 0);
  return fieldCount >= cap ? 'COUNT_LIMIT' : null;
}

/** ログ用の理由文（engine のログ・逆翻訳と語彙を揃える）。 */
export function deployLimitLogMessage(reason: DeployBlockReason, cardLabel: string): string {
  if (reason === 'NOT_SIGNI') return `シグニではないため${cardLabel}は場に出ない（元の領域に留まる）`;
  if (reason === 'COUNT_LIMIT') return `配置数制限のため${cardLabel}を場に出せない`;
  if (reason === 'NAME_BAN') return `同じ名前のシグニを新たに場に出せないため${cardLabel}を場に出せない`;
  if (reason === 'ZONE_MOVE_LOCK') return `対戦相手の効果では他の領域に移動しないため${cardLabel}を場に出せない`;
  if (reason === 'SOURCE_BAN') return `シグニとスペルの効果では新たに場に出せないため${cardLabel}を場に出せない`;
  if (reason === 'ALL_BAN') return `このターンは他のシグニを場に出せないため${cardLabel}を場に出せない`;
  if (reason === 'ONLY_BY_NAMED_EFFECT') return `特定のカードの効果によってしか場に出せないため${cardLabel}を場に出せない`;
  if (reason === 'SELF_RESTRICT') return `場に出す条件を満たさないため${cardLabel}を場に出せない`;
  if (reason === 'ZONE_LEVEL_RESTRICT') return `そのシグニゾーンにはそのレベルのシグニを配置できないため${cardLabel}を場に出せない`;
  if (reason === 'FORCE_FRONT') return `可能ならば《コードラビリンス　ギロッポン》の正面に配置しなければならないため${cardLabel}をそのゾーンに出せない`;
  if (reason === 'LEVEL_OVER') return `センタールリグのレベルを超えるため${cardLabel}を場に出せない`;
  if (reason === 'LIMIT_OVER') return `リミットを超えるため${cardLabel}を場に出せない`;
  if (reason === 'NOT_FROM_HAND_BAN') return `効果によって手札以外からシグニを場に出せないため${cardLabel}を場に出せない`;
  if (reason === 'COLORLESS_BAN') return `無色のシグニは場に出せないため${cardLabel}を場に出せない`;
  return `配置パワー制限のため${cardLabel}を場に出せない`;
}

import { isSigniCard } from './cardType';
import { keywordGrantAt, keywordSurvives, type LossStamp } from '../engine/abilityStamps';
import { isZoneFrozen } from '../engine/cheerZoneView';
import type { CardData, PlayerState } from '../types';

/**
 * キーワード名の綴りを正準化する（§6.4 O-28）。
 *
 * 🔴**原文（CSV）は全角の【Ｓランサー】、engine コードは半角の `'Sランサー'`** という綴りズレがあり、
 *   `hasKeyword` は完全一致でしか照合しないので **live 27効果の `GRANT_KEYWORD{'Ｓランサー'}` が
 *   一度も効かない無言 no-op** だった。さらに原文を `includes('Sランサー')` で嗅ぐ実行時ハンドラ群は
 *   全角原文に当たらず、**「Ｓランサー」に含まれる「ランサー」へフォールバック**して
 *   **弱い方（通常ランサー）へ勝手に格下げ**していた。
 *
 * ⚠**全角英数を半角へ寄せるだけ**（かな・漢字・記号は触らない）＝キーワード名の同一性判定にだけ使う。
 *   カード全文へ掛けると《サーバントＺＥＲＯ》等の別 regex を壊すので、**照合の直前でだけ**通すこと。
 */
export function normalizeKeywordName(keyword: string): string {
  return keyword.replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
}

/**
 * 原文テキストにキーワード名が現れるか（綴りズレを吸収した `includes`）。
 * ⚠実行時にカード全文からキーワードを嗅ぐハンドラは**必ずこれを通す**（素の `includes` は全角原文に当たらない）。
 */
export function textHasKeyword(text: string, keyword: string): boolean {
  return normalizeKeywordName(text).includes(normalizeKeywordName(keyword));
}

/** 指定キーワードだけを失う効果。plain 名はスコープ付き表現（例: アサシン:{...}）も止める。 */
export function isKeywordAbilityRemoved(
  cardNum: string,
  keyword: string,
  removals?: Record<string, string[]>,
): boolean {
  return removals?.[cardNum]?.some(removed => keyword === removed || keyword.startsWith(`${removed}:`)) ?? false;
}

/**
 * 🔴2026-12-14＝印刷の【常】の `GRANT_KEYWORD` を**そのカード自身の所持**と数えてよいか。
 *   盤面しだいの条件（アーマー・左右のゾーン・実効パワー・キーワード所持）つきの**全体付与**（`count:'ALL'`）は自分も条件を満たすとは限らない
 *   ＝`collectContinuousGrantedKeywords`（盤面で判定）に任せる。旧＝《ヅチグモ》（`WXK10-027`）が条件なしで【Ｓランサー】を持っていた
 *   （同型＝`WDK08-L13-E1`・`WXK10-078-E2`）。
 */
export function isSelfOwnedKeywordGrant(action: { target?: { count?: unknown; filter?: object } }): boolean {
  if (action.target?.count !== 'ALL' || !action.target.filter) return true;
  const f = action.target.filter as Record<string, unknown>;
  return !['excludeSelf', 'isArmored', 'zoneSide', 'powerRange', 'keyword'].some(k => f[k] !== undefined);
}

/**
 * シグニがキーワード能力を持つかチェックする。
 * - card.effects の CONTINUOUS GRANT_KEYWORD（先天的 / 恒久付与）
 * - keywordGrants[cardNum]（ターン内の動的付与）
 * の両方を確認する。
 * 「シャドウ」はスコープ付き表現（例: "シャドウ:level_lte:2"）を許容するため、
 * 完全一致だけでなく `keyword + ':'` のプレフィックス一致も見る。
 */
export function hasKeyword(
  cardNum: string,
  keyword: string,
  cardMap: Map<string, CardData>,
  keywordGrants?: Record<string, string[]>,
  bonds?: string[], // 絆アイコン効果チェック用（プレイヤーが絆獲得済みのカード名一覧）
  extraGrants?: Record<string, string[]>, // UNTIL_OPP_TURN_END で付与されたキーワード
  fieldKeywords?: string[], // 自ターン中に全自シグニが得ているキーワード（field_keyword_grants_active）
  abilitiesRemoved?: string[], // REMOVE_ABILITIES で能力を失っているシグニ（印字・付与いずれのキーワードも持たない）
  keywordAbilitiesRemoved?: Record<string, string[]>, // 指定キーワードだけを失い、新たに得られない
  /**
   * 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪）＝能力を失っているときの喪失の時点と、付与キーワードの時点の持ち主。
   *   渡すと**失った後に得たキーワード**は残す（`fieldKeywords` は呼び出し側で喪失の後のものだけに絞ってある＝
   *   `activeFieldGrantKeywordsForSigni`）。省略＝従来どおり何も持たない。
   */
  lossCtx?: { state: Pick<PlayerState, 'ability_stamps'>; loss: LossStamp | undefined },
): boolean {
  if (isKeywordAbilityRemoved(cardNum, keyword, keywordAbilitiesRemoved)) return false;
  // 能力を失っているシグニはいかなるキーワードも持たない（「能力を失い、新たに得られない」。G085 等）
  if (abilitiesRemoved?.includes(cardNum)) {
    if (!lossCtx) return false;
    const wantedL = normalizeKeywordName(keyword);
    const m = (kw: string) => { const n = normalizeKeywordName(kw); return n === wantedL || n.startsWith(wantedL + ':'); };
    const keep = (store: string, kws: string[] | undefined) => (kws ?? []).some(kw => m(kw)
      && keywordSurvives(lossCtx.loss, keywordGrantAt(lossCtx.state, store, cardNum, kw), kw));
    return keep('keyword_grants', keywordGrants?.[cardNum]) || keep('keyword_grants_until_opp_turn', extraGrants?.[cardNum])
      || (!lossCtx.loss?.ng && (fieldKeywords?.some(m) ?? false));
  }
  const card = cardMap.get(cardNum);
  // ⚠**綴りズレ（全角Ｓ／半角S）を吸収する**＝ここが全キーワード照合の funnel（§6.4 O-28）。
  //   素の完全一致に戻すと `GRANT_KEYWORD{'Ｓランサー'}` が丸ごと無言 no-op へ戻る。
  const wanted = normalizeKeywordName(keyword);
  const matches = (kw: string) => {
    const n = normalizeKeywordName(kw);
    return n === wanted || n.startsWith(wanted + ':');
  };
  if (card?.effects?.some(e => {
    if (e.effectType !== 'CONTINUOUS') return false;
    if (e.action.type !== 'GRANT_KEYWORD') return false;
    if (!matches((e.action as { keyword: string }).keyword)) return false;
    if (!isSelfOwnedKeywordGrant(e.action as { target?: { count?: unknown; filter?: object } })) return false;
    if (e.activeCondition) return false; // 条件付き付与は呼び出し元で checkActiveCondition により動的評価
    if (e.kizunaIcon) {
      if (!bonds) return false;
      if (!bonds.includes(card?.CardName ?? '')) return false;
    }
    return true;
  })) return true;
  if (keywordGrants?.[cardNum]?.some(matches)) return true;
  if (extraGrants?.[cardNum]?.some(matches)) return true;
  return fieldKeywords?.some(matches) ?? false;
}

export interface AssassinScope {
  isFrozen?: boolean;
  powerLte?: number;
  powerGte?: number;
  levelLte?: number;
  /**
   * 「あなたの手札がN枚以下であるかぎり、このシグニは【アサシン】を得る」（`WX24-P1-064-E1`・§6.4 O-28）。
   * ⚠**相手盤面ではなくアタック側の状態**を見る唯一のスコープ＝`hasApplicableAssassin` の
   *   `attackerState` を渡さない呼び出し元では**判定できないので掛からない**（過少側に倒す）。
   * 🔴従来はこの節が丸ごと `GRANT_KEYWORD.keyword` に文字列として入り、一度も効かなかった。
   */
  selfHandLte?: number;
  /**
   * 🆕§5.3 `O-543`（`WX26-P1-063-E2`）＝【アサシン（このシグニと同じパワーのシグニ）】＝
   * 正面のシグニのパワーがアタックしたシグニ自身のパワーと等しい。
   * ⚠アタック側の番号（`attackerNum`）を渡さない呼び出し元では判定できない＝掛からない（過少側）。
   */
  selfPowerEq?: true;
}

const ASSASSIN_PREFIX = 'アサシン:';

export function encodeAssassinKeyword(scope: AssassinScope | null): string {
  if (!scope || Object.keys(scope).length === 0) return 'アサシン';
  return ASSASSIN_PREFIX + JSON.stringify(scope);
}

export function decodeAssassinKeyword(keyword: string): AssassinScope | null {
  if (keyword === 'アサシン') return {};
  if (!keyword.startsWith(ASSASSIN_PREFIX)) return null;
  try {
    return JSON.parse(keyword.slice(ASSASSIN_PREFIX.length)) as AssassinScope;
  } catch {
    return null; // 壊れたパラメータを plain アサシンへフォールバックさせない
  }
}

/** パラメータ付きアサシンが、現在の相手盤面に対して有効かを判定する。 */
export function hasApplicableAssassin(
  keywords: Iterable<string>,
  opponentState: PlayerState,
  cardMap: Map<string, CardData>,
  effectivePowers?: Map<string, number>,
  attackerState?: PlayerState,
  /**
   * 🆕§5.3 `O-543`＝**正面のシグニ**（注釈文「正面のシグニがパワーN以下の場合」）。
   * 🔴旧実装は相手の場の**どれか1体**が条件に合えば成立していた（正面が 12000 でも側面に 3000 がいれば
   *   【アサシン（パワー5000以下）】が通った＝過剰）。`null`＝正面が空（条件付きは成立しない）。
   *   省略（`undefined`）だけは従来どおり場全体を見る（正面を知らない呼び出し元の互換）。
   */
  frontCardNum?: string | null,
  /** 🆕§5.3 `O-543`＝アタックしたシグニ（`selfPowerEq` の基準）。 */
  attackerNum?: string,
): boolean {
  const baseCardNum = (cardNum: string) => cardNum.includes('#') ? cardNum.slice(0, cardNum.indexOf('#')) : cardNum;
  for (const keyword of keywords) {
    const scope = decodeAssassinKeyword(keyword);
    if (scope === null) continue;
    // 「あなたの手札がN枚以下であるかぎり」＝**アタック側**の状態条件（§6.4 O-28）。
    // ⚠`attackerState` を渡さない呼び出し元では判定できない＝掛からない（過少側）。
    if (scope.selfHandLte !== undefined) {
      if (!attackerState || attackerState.hand.length > scope.selfHandLte) continue;
      if (Object.keys(scope).length === 1) return true;
    }
    if (Object.keys(scope).length === 0) return true;
    const matches = opponentState.field.signi.some((stack, zoneIdx) => {
      const cardNum = stack?.at(-1);
      if (!cardNum) return false;
      if (frontCardNum !== undefined && cardNum !== frontCardNum) return false;
      if (scope.isFrozen && !(isZoneFrozen(opponentState, zoneIdx))) return false;
      const power = effectivePowers?.get(cardNum) ?? parseInt((cardMap.get(cardNum) ?? cardMap.get(baseCardNum(cardNum)))?.Power ?? '', 10);
      if (scope.powerLte !== undefined && (!Number.isFinite(power) || power > scope.powerLte)) return false;
      if (scope.powerGte !== undefined && (!Number.isFinite(power) || power < scope.powerGte)) return false;
      if (scope.levelLte !== undefined) {
        const level = parseInt((cardMap.get(cardNum) ?? cardMap.get(baseCardNum(cardNum)))?.Level ?? '', 10);
        if (!Number.isFinite(level) || level > scope.levelLte) return false;
      }
      if (scope.selfPowerEq) {
        if (!attackerNum) return false;
        const own = effectivePowers?.get(attackerNum) ?? parseInt((cardMap.get(attackerNum) ?? cardMap.get(baseCardNum(attackerNum)))?.Power ?? '', 10);
        if (!Number.isFinite(power) || !Number.isFinite(own) || power !== own) return false;
      }
      return true;
    });
    if (matches) return true;
  }
  return false;
}

/** 「【アサシン（X）】」の括弧内テキスト X を AssassinScope に変換する。 */
export function parseAssassinScopeText(inner: string): AssassinScope | null {
  const s = inner.trim();
  const half = (x: string) => x.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  let m: RegExpMatchArray | null;
  const isFrozen = s.startsWith('凍結状態の');
  const rest = isFrozen ? s.slice('凍結状態の'.length) : s;
  if (rest === 'シグニ' && isFrozen) return { isFrozen: true };
  if ((m = rest.match(/^パワー([０-９\d]+)以下のシグニ$/))) {
    return { ...(isFrozen ? { isFrozen: true } : {}), powerLte: parseInt(half(m[1]), 10) };
  }
  if ((m = rest.match(/^パワー([０-９\d]+)以上のシグニ$/))) {
    return { ...(isFrozen ? { isFrozen: true } : {}), powerGte: parseInt(half(m[1]), 10) };
  }
  if (!isFrozen && (m = rest.match(/^レベル([０-９\d]+)以下のシグニ$/))) {
    return { levelLte: parseInt(half(m[1]), 10) };
  }
  if (!isFrozen && rest === 'このシグニと同じパワーのシグニ') return { selfPowerEq: true };
  return null;
}

/** stripRuleParens より前に、本文中の対象限定アサシンを既存の keyword JSON 形式へ符号化する。 */
export function encodeAssassinScopesInText(text: string): string {
  return text.replace(/【アサシン（([^）]*)）】/g, (_full, inner: string) => {
    const scope = parseAssassinScopeText(inner);
    return `【${encodeAssassinKeyword(scope)}】`;
  });
}

export interface LancerScope {
  powerLte?: number;
  /**
   * 🆕§5.3 `O-543`（`WX26-P1-105-E2`）＝【ランサー（このシグニの下にあるシグニと同じパワーのシグニ）】。
   * 下のシグニの**印刷パワー**（下のカードは場のシグニではない）のどれかと等しい。
   */
  underSigniPowerEq?: true;
}

const LANCER_PREFIX = 'ランサー:';

export function encodeLancerKeyword(scope: LancerScope | null): string {
  if (!scope || Object.keys(scope).length === 0) return 'ランサー';
  return LANCER_PREFIX + JSON.stringify(scope);
}

export function decodeLancerKeyword(keyword: string): LancerScope | null {
  if (keyword === 'ランサー') return {};
  if (!keyword.startsWith(LANCER_PREFIX)) return null;
  // 初期の手修正2枚（WX26-CP1-088/091）が持つ旧形式も同じ制限として読む。
  const legacyPower = keyword.slice(LANCER_PREFIX.length).match(/^\d+$/)?.[0];
  if (legacyPower) return { powerLte: parseInt(legacyPower, 10) };
  try {
    return JSON.parse(keyword.slice(LANCER_PREFIX.length)) as LancerScope;
  } catch {
    return null;
  }
}

/**
 * 表示用ラベル＝符号化キーワード（`シャドウ:{…}` / `アサシン:{…}` / `ランサー:{…}`）を原文の括弧表記へ戻す。
 * 🔴**人が読む場所は全部ここを通す**（engine の対戦ログ・トリガー選択肢・逆翻訳シート）＝
 *   2026-09-12 第290 まで `addLog` が符号化文字列を素通しし、**対戦ログに
 *   `シャドウ:{"levelLte":2}：<カード名>` と生 JSON が出ていた**（live 54効果／51枚）。
 * ⚠**符号化されていない素の名前はそのまま返す**（'シャドウ' / 'ランサー' / 'ダブルクラッシュ' …）＝
 *   `:` を含まない文字列は即返しなので、キーワード以外のログ文言に掛けても安全。
 * 🔑**出力は `parseShadowScopeText` / `parseAssassinScopeText` が読み戻せる表記にする**
 *   （golden が live 全件で往復を assert している＝新しいスコープキーを足したらここも足す）。
 */
export function keywordDisplayLabel(kw: string): string {
  if (!kw.includes(':')) return kw;
  if (kw.startsWith(SHADOW_PREFIX)) {
    const scope = decodeShadowKeyword(kw);
    const inner = scope ? describeShadowScope(scope) : '';
    return inner ? `シャドウ（${inner}）` : 'シャドウ';
  }
  if (kw.startsWith(ASSASSIN_PREFIX)) {
    const scope = decodeAssassinKeyword(kw);
    const inner = scope ? describeAssassinScope(scope) : '';
    return inner ? `アサシン（${inner}）` : 'アサシン';
  }
  if (kw.startsWith(LANCER_PREFIX)) {
    const scope = decodeLancerKeyword(kw);
    const inner = scope?.powerLte !== undefined ? `パワー${scope.powerLte}以下のシグニ`
      : scope?.underSigniPowerEq ? 'このシグニの下にあるシグニと同じパワーのシグニ' : '';
    return inner ? `ランサー（${inner}）` : 'ランサー';
  }
  return kw;
}

/** ShadowScope → 「【シャドウ（X）】」の X（`parseShadowScopeText` の逆写像）。 */
function describeShadowScope(s: ShadowScope): string {
  const parts: string[] = [];
  if (s.levelLte !== undefined) parts.push(`レベル${s.levelLte}以下`);
  if (s.levelGte !== undefined) parts.push(`レベル${s.levelGte}以上`);
  if (s.levelEq !== undefined) parts.push(`レベル${s.levelEq}`);
  // パワー系は原文が排他（自分基準を先に見る＝parse 側と同じ順序）。
  if (s.selfPowerHalfLte) parts.push('パワーがこのシグニのパワーの半分以下');
  else if (s.selfPowerLte) parts.push('このシグニのパワー以下');
  else if (s.powerLte !== undefined) parts.push(`パワー${s.powerLte}以下`);
  if (s.powerEq !== undefined) parts.push(`パワー${s.powerEq}`);
  if (s.artsCostLte !== undefined) parts.push(`コストの合計が${s.artsCostLte}以下のアーツ`);
  if (s.declaredColor) parts.push('宣言された色');
  if (s.selfColor) parts.push('このシグニが持つ色');
  if (s.lrigTrashArtsColor) parts.push('あなたのルリグトラッシュにあるアーツが持つ色');
  if (s.color) parts.push(s.color);
  if (s.downerLrigLevel) parts.push('この方法でダウンしたルリグと同じレベル');
  if (s.declaredNumberPowerEq) parts.push('この方法で宣言した数字と同じパワー');
  if (s.declaredCardName) parts.push('この方法で宣言したカード名');
  if (s.cardNames?.length) parts.push(`カード名《${s.cardNames.join('》か《')}》`);
  if (s.underSigniLevelEq) parts.push('このシグニの下にあるシグニと同じレベル');
  // ⚠`cardType` は独立した語ではなく他条件の修飾（「宣言された色の**シグニ**」）。
  //   単独のときだけ語になり、`selfPowerHalfLte` のときは parse 側が補った値なので付け足さない。
  if (s.cardType) {
    if (parts.length === 0) return s.cardType;
    if (!s.selfPowerHalfLte) return `${parts.join('かつ')}の${s.cardType}`;
  }
  return parts.join('かつ');
}

/** AssassinScope → 「【アサシン（X）】」の X（`parseAssassinScopeText` の逆写像）。 */
function describeAssassinScope(s: AssassinScope): string {
  const frozen = s.isFrozen ? '凍結状態の' : '';
  if (s.powerLte !== undefined) return `${frozen}パワー${s.powerLte}以下のシグニ`;
  if (s.powerGte !== undefined) return `${frozen}パワー${s.powerGte}以上のシグニ`;
  if (s.levelLte !== undefined) return `${frozen}レベル${s.levelLte}以下のシグニ`;
  // ⚠`selfHandLte` は**アタック側の状態条件**（原文「あなたの手札がN枚以下であるかぎり」）＝
  //   相手シグニの絞り込みではないので `parseAssassinScopeText` には逆向きの規則が無い。
  if (s.selfHandLte !== undefined) return `あなたの手札が${s.selfHandLte}枚以下`;
  if (s.selfPowerEq) return 'このシグニと同じパワーのシグニ';
  return s.isFrozen ? '凍結状態のシグニ' : '';
}

/** バトルでバニッシュした相手シグニに対して、いずれかのランサー制限が適用されるか。 */
export function hasApplicableLancer(
  keywords: Iterable<string>,
  defenderPower: number,
  /** 🆕§5.3 `O-543`＝アタックしたシグニの下にあるシグニの印刷パワー（`underSigniPowerEq` の基準）。 */
  underSigniPowers: number[] = [],
): boolean {
  for (const keyword of keywords) {
    const scope = decodeLancerKeyword(keyword);
    if (scope === null) continue;
    if (Object.keys(scope).length === 0) return true;
    if (scope.powerLte !== undefined && Number.isFinite(defenderPower) && defenderPower <= scope.powerLte) return true;
    if (scope.underSigniPowerEq && Number.isFinite(defenderPower) && underSigniPowers.includes(defenderPower)) return true;
  }
  return false;
}

/**
 * 🆕§5.3 `O-543`＝アタックしたシグニの**下にあるシグニ**の印刷パワー（`LancerScope.underSigniPowerEq` の基準）。
 * ⚠下のカードは場のシグニではない＝修正は掛からないので印刷値を読む。シグニ以外（スペル等）は除く。
 */
export function underSigniPrintedPowers(state: PlayerState, topNum: string, cardMap: Map<string, CardData>): number[] {
  const base = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const stack = state.field.signi.find(st => st?.at(-1) === topNum);
  if (!stack) return [];
  return stack.slice(0, -1).flatMap(n => {
    const card = cardMap.get(n) ?? cardMap.get(base(n));
    if (!isSigniCard(card)) return [];
    const p = parseInt(card.Power ?? '', 10);
    return Number.isFinite(p) ? [p] : [];
  });
}

/** 「【ランサー（X）】」の括弧内テキスト X を LancerScope に変換する。 */
export function parseLancerScopeText(inner: string): LancerScope | null {
  const half = (x: string) => x.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  if (inner.trim() === 'このシグニの下にあるシグニと同じパワーのシグニ') return { underSigniPowerEq: true };
  const match = inner.trim().match(/^パワー([０-９\d]+)以下のシグニ$/);
  return match ? { powerLte: parseInt(half(match[1]), 10) } : null;
}

/** stripRuleParens より前に、本文中の対象限定ランサーを keyword JSON 形式へ符号化する。 */
export function encodeLancerScopesInText(text: string): string {
  return text.replace(/【ランサー（([^）]*)）】/g, (_full, inner: string) => {
    const scope = parseLancerScopeText(inner);
    return `【${encodeLancerKeyword(scope)}】`;
  });
}

/**
 * シグニがシャドウを持つかチェックする（hasKeyword の糖衣構文）。
 */
export function hasShadow(
  cardNum: string,
  cardMap: Map<string, CardData>,
  keywordGrants?: Record<string, string[]>,
  bonds?: string[],
  extraGrants?: Record<string, string[]>,
): boolean {
  return hasKeyword(cardNum, 'シャドウ', cardMap, keywordGrants, bonds, extraGrants);
}

// ===== シャドウのスコープ（対象限定）=====
// 「【シャドウ（条件）】」の括弧内条件。条件省略時（'シャドウ'単体）は無条件（常に保護）。
// keyword文字列は "シャドウ:" + JSON.stringify(scope) で符号化する（hasKeyword側はプレフィックス一致で検出）。
export interface ShadowScope {
  levelLte?: number;          // レベルX以下
  levelGte?: number;          // レベルX以上
  levelEq?: number;           // レベルX
  powerLte?: number;          // パワーX以下
  powerEq?: number;           // パワーがちょうどX（宣言した数字と同じパワー等）
  color?: string;             // 特定の色
  cardType?: 'シグニ' | 'スペル'; // 特定のカードタイプ（他条件とのAND）
  declaredColor?: true;       // 保護対象のコントローラーが宣言した色と一致
  selfColor?: true;           // 保護対象自身の色と一致
  selfPowerLte?: true;        // 保護対象自身のパワー以下
  selfPowerHalfLte?: true;    // 保護対象自身のパワーの半分以下
  underSigniLevelEq?: true;   // 保護対象の下にあるシグニと同じレベル
  lrigTrashArtsColor?: true;  // 保護対象コントローラーのルリグトラッシュにあるアーツが持つ色と一致
  artsCostLte?: number;       // 発生源がアーツでコスト合計がX以下
  // ===== 動的スコープマーカー（GRANT時にのみ使用、keyword_grantsへの保存前に解決済みになる） =====
  downerLrigLevel?: true;      // 同一SEQUENCE内でダウンしたルリグのレベルと等しいシグニ（WX24-P1-040）
  declaredNumberPowerEq?: true; // 同一SEQUENCE内で宣言した数字と等しいパワーのシグニ（SPDi43-27）
  declaredCardName?: true;      // 🆕2026-11-27＝この方法で宣言したカード名のシグニ（WX26-P2-067）＝付与時に cardNames へ解決
  /** 🆕2026-11-27＝発生源のカード名がこのどれかと完全一致（`declaredCardName` の解決先）。 */
  cardNames?: string[];
}

const SHADOW_PREFIX = 'シャドウ:';

/** ShadowScopeをkeyword_grants/GrantKeywordAction.keyword用の文字列に符号化する */
export function encodeShadowKeyword(scope: ShadowScope | null): string {
  if (!scope || Object.keys(scope).length === 0) return 'シャドウ';
  return SHADOW_PREFIX + JSON.stringify(scope);
}

/** keyword文字列（"シャドウ" or "シャドウ:{...}"）からShadowScopeを復元する。シャドウでなければnull、無条件ならundefinedスコープ（{}）を返す */
export function decodeShadowKeyword(kw: string): ShadowScope | null {
  if (kw === 'シャドウ') return {};
  if (!kw.startsWith(SHADOW_PREFIX)) return null;
  try {
    return JSON.parse(kw.slice(SHADOW_PREFIX.length)) as ShadowScope;
  } catch {
    return {};
  }
}

/**
 * 「【シャドウ（X）】」の括弧内テキスト X を ShadowScope に変換する。
 * 未対応の表現（例:「このシグニの【出】能力で指定した色」）は null を返す（無条件シャドウにフォールバック）。
 */
/**
 * 🔴2026-12-06（§5.8 で発見）＝**「〜のシグニ」で終わる範囲は発生源をシグニに限る**。
 *   旧＝「レベル２以下のシグニ」を `{levelLte:2}` と読んで「のシグニ」を落とし、**レベル２のアシストルリグ・
 *   レベルを持つ他の種別の効果まで**遮っていた（《聖将　チョウウン》が《イオナ・フルムーン》の対象にならなかった）。
 *   「レベル２以下」（種別なし）とは別物＝原文に「のシグニ」があるときだけ添える。
 */
export function parseShadowScopeText(inner: string): ShadowScope | null {
  const scope = parseShadowScopeTextCore(inner);
  if (scope && !scope.cardType && /のシグニ$/.test(inner.trim())) return { ...scope, cardType: 'シグニ' };
  return scope;
}

function parseShadowScopeTextCore(inner: string): ShadowScope | null {
  const s = inner.trim();
  const half = (x: string) => x.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  let m: RegExpMatchArray | null;
  // レベル（以下／以上／ちょうど）
  if ((m = s.match(/^レベル([０-９\d]+)以下/))) return { levelLte: parseInt(half(m[1]), 10) };
  if ((m = s.match(/^レベル([０-９\d]+)以上/))) return { levelGte: parseInt(half(m[1]), 10) };
  // 「レベルN」（以下/以上の明示なし）は、そのレベルとちょうど一致する発生源だけを遮る。
  if ((m = s.match(/^レベル([０-９\d]+)/)))     return { levelEq: parseInt(half(m[1]), 10) };
  // パワー（自分基準を先に判定）
  if (/^パワーがこのシグニのパワーの半分以下/.test(s)) return { selfPowerHalfLte: true, cardType: 'シグニ' };
  if (/^このシグニのパワー以下/.test(s))               return { selfPowerLte: true };
  if ((m = s.match(/^パワー([０-９\d]+)以下/)))         return { powerLte: parseInt(half(m[1]), 10) };
  // カードタイプ単独
  if (s === 'シグニ') return { cardType: 'シグニ' };
  if (s === 'スペル') return { cardType: 'スペル' };
  // アーツコスト
  if ((m = s.match(/^コストの合計が([０-９\d]+)以下のアーツ/))) return { artsCostLte: parseInt(half(m[1]), 10) };
  // 色系
  if (/^(宣言された色|宣言した色)/.test(s)) return s.includes('シグニ') ? { declaredColor: true, cardType: 'シグニ' } : { declaredColor: true };
  // 「（このシグニの【出】能力で指定した色）」（`WXDi-P13-051-E2`）。🔴旧＝読めず無条件のシャドウになっていた。
  if (/^このシグニの【出】能力で(?:指定|宣言)した色/.test(s)) return s.includes('色のシグニ') ? { declaredColor: true, cardType: 'シグニ' } : { declaredColor: true };
  if (/^このシグニが持つ色/.test(s))                       return { selfColor: true };
  if (/^あなたのルリグトラッシュにあるアーツが持つ色/.test(s)) return { lrigTrashArtsColor: true };
  if ((m = s.match(/^([白赤青緑黒])$/)))                    return { color: m[1] };
  // 動的スコープ（同一SEQUENCE内で解決されるマーカー）
  if (/^この方法でダウンしたルリグと同じレベル/.test(s))   return { downerLrigLevel: true };
  if (/^この方法で宣言した数字と同じパワー/.test(s))       return { declaredNumberPowerEq: true };
  // 🆕2026-11-27＝【シャドウ（この方法で宣言したカード名のシグニ）】（WX26-P2-067/070/074）。
  if (/^この方法で宣言したカード名/.test(s)) return s.includes('シグニ') ? { declaredCardName: true, cardType: 'シグニ' } : { declaredCardName: true };
  if (/^このシグニの下にあるシグニと同じレベル/.test(s))   return { underSigniLevelEq: true };
  return null;
}

/**
 * 効果テキスト中の「【シャドウ（X）】」を「【シャドウ:{json}】」へ符号化する。
 * stripRuleParens で括弧内テキストが除去される前に呼ぶことで、スコープ条件が失われないようにする。
 * 未対応スコープは無条件シャドウ「【シャドウ】」に縮退させる。
 */
export function encodeShadowScopesInText(text: string): string {
  return text.replace(/【シャドウ（([^）]*)）】/g, (_full, inner: string) => {
    const scope = parseShadowScopeText(inner);
    return `【${encodeShadowKeyword(scope)}】`;
  });
}

/**
 * cardNumが持つすべてのシャドウのスコープを集める（CONTINUOUS静的付与＋動的keywordGrants＋extraGrants）。
 * activeCondition付きの静的付与は呼び出し元で別途 checkActiveCondition により判定すること（このリストには含めない）。
 */
export function getShadowScopes(
  cardNum: string,
  cardMap: Map<string, CardData>,
  keywordGrants?: Record<string, string[]>,
  bonds?: string[],
  extraGrants?: Record<string, string[]>,
  fieldKeywords?: string[],
): ShadowScope[] {
  const card = cardMap.get(cardNum);
  const scopes: ShadowScope[] = [];
  card?.effects?.forEach(e => {
    if (e.effectType !== 'CONTINUOUS' || e.action.type !== 'GRANT_KEYWORD') return;
    const kw = (e.action as { keyword: string }).keyword;
    const scope = decodeShadowKeyword(kw);
    if (scope === null) return;
    if (e.activeCondition) return; // 呼び出し元でcheckActiveCondition評価
    if (e.kizunaIcon && !bonds?.includes(card?.CardName ?? '')) return;
    scopes.push(scope);
  });
  for (const kw of keywordGrants?.[cardNum] ?? []) {
    const scope = decodeShadowKeyword(kw);
    if (scope) scopes.push(scope);
  }
  for (const kw of extraGrants?.[cardNum] ?? []) {
    const scope = decodeShadowKeyword(kw);
    if (scope) scopes.push(scope);
  }
  for (const kw of fieldKeywords ?? []) {
    const scope = decodeShadowKeyword(kw);
    if (scope) scopes.push(scope);
  }
  return scopes;
}

/**
 * protectedCardNum（ownerState の場のシグニ）が、同じ場の他カードの CONTINUOUS GRANT_FIELD_SHADOW
 * 宣言によって得るシャドウのスコープを集める（場全体への継続シャドウ付与）。
 * getShadowScopes は各カード自身の effects しか読まないため、場全体付与はこの経路で補う。
 * 現状フィルタは inGateZone（own_gate_zones）のみ対応。activeCondition 付き宣言は未対応（保護しない）。
 */
export function getFieldGrantedShadowScopes(
  protectedCardNum: string,
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
): ShadowScope[] {
  const scopes: ShadowScope[] = [];
  const baseNum = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const signi = ownerState.field.signi;
  const zi = signi.findIndex(stack => stack?.at(-1) === protectedCardNum);
  if (zi < 0) return scopes;
  for (let z = 0; z < signi.length; z++) {
    const top = signi[z]?.at(-1);
    if (!top) continue;
    const card = cardMap.get(top) ?? cardMap.get(baseNum(top));
    card?.effects?.forEach(e => {
      if (e.effectType !== 'CONTINUOUS' || e.action.type !== 'GRANT_FIELD_SHADOW') return;
      if (e.activeCondition) return; // activeCondition 付きは未対応（呼び出し元で評価していない）
      const a = e.action as { keyword: string; filter?: { inGateZone?: boolean; cardType?: string }; targetOwner?: string };
      if (a.targetOwner === 'opponent') return; // 自場付与のみ対応
      if (a.filter?.inGateZone !== undefined) {
        const inGate = (ownerState.own_gate_zones ?? []).includes(zi);
        if (a.filter.inGateZone !== inGate) return;
      }
      const scope = decodeShadowKeyword(a.keyword);
      if (scope) scopes.push(scope);
    });
  }
  return scopes;
}

/**
 * 効果の発生源カード（sourceCard）がShadowScopeの条件を満たすか（＝保護されて対象にできないか）を判定する。
 * scopeが{}（条件キー無し）の場合は無条件で常に保護する。
 * protectedOwnerState: シャドウ保持カードのコントローラーのPlayerState（宣言色・ルリグトラッシュ・場の参照に使用）
 */
export function evaluateShadowScope(
  scope: ShadowScope,
  sourceCard: CardData | undefined,
  protectedCardNum: string,
  protectedOwnerState: PlayerState,
  cardMap: Map<string, CardData>,
  /** 守られる側のシグニのいまのパワー（「このシグニのパワー以下」の比較用・省略時は印刷値）。 */
  protectedPower?: number,
): boolean {
  const keys = Object.keys(scope) as (keyof ShadowScope)[];
  if (keys.length === 0) return true; // 無条件シャドウ
  if (!sourceCard) return false; // 発生源不明なら保護しない（安全側のフォールバック）
  const srcLevel = parseInt(sourceCard.Level ?? '', 10);
  const srcPower = sourceCard.Power === '∞' || sourceCard.Power === 'Infinity' ? Infinity : parseInt(sourceCard.Power ?? '', 10);

  if (scope.cardType !== undefined && sourceCard.Type !== scope.cardType) return false;
  if (scope.levelLte !== undefined && !(srcLevel <= scope.levelLte)) return false;
  if (scope.levelGte !== undefined && !(srcLevel >= scope.levelGte)) return false;
  if (scope.levelEq !== undefined && srcLevel !== scope.levelEq) return false;
  if (scope.powerLte !== undefined && !(srcPower <= scope.powerLte)) return false;
  if (scope.powerEq !== undefined && srcPower !== scope.powerEq) return false;
  if (scope.color !== undefined && !(sourceCard.Color?.includes(scope.color) ?? false)) return false;
  if (scope.cardNames !== undefined && !scope.cardNames.includes(sourceCard.CardName)) return false;
  if (scope.declaredColor) {
    // 付与するときに色へ固定される（`resolveDynamicShadowKeyword`）ので、ここへ来るのは常在能力だけ＝そのシグニ自身の宣言を見る。
    const dc = protectedOwnerState.declared_color_by_source?.[protectedCardNum];
    if (!dc || !(sourceCard.Color?.includes(dc) ?? false)) return false;
  }
  if (scope.selfColor) {
    const protectedCard = cardMap.get(protectedCardNum);
    const pc = protectedCard?.Color ?? '';
    if (!pc || !(sourceCard.Color?.split('').some(c => pc.includes(c)) ?? false)) return false;
  }
  if (scope.selfPowerLte) {
    const protectedCard = cardMap.get(protectedCardNum);
    const pp = protectedPower ?? (protectedCard?.Power === '∞' ? Infinity : parseInt(protectedCard?.Power ?? '', 10));
    if (isNaN(srcPower) || isNaN(pp) || !(srcPower <= pp)) return false;
  }
  if (scope.selfPowerHalfLte) {
    const protectedCard = cardMap.get(protectedCardNum);
    const pp = protectedPower ?? (protectedCard?.Power === '∞' ? Infinity : parseInt(protectedCard?.Power ?? '', 10));
    if (isNaN(srcPower) || isNaN(pp) || !(srcPower <= pp / 2)) return false;
  }
  if (scope.underSigniLevelEq) {
    const zoneIdx = protectedOwnerState.field.signi.findIndex(stack => stack?.at(-1) === protectedCardNum);
    const stack = zoneIdx >= 0 ? protectedOwnerState.field.signi[zoneIdx] : undefined;
    const underNum = stack && stack.length > 1 ? stack[stack.length - 2] : undefined;
    const underLevel = underNum ? parseInt(cardMap.get(underNum)?.Level ?? '', 10) : NaN;
    if (isNaN(underLevel) || srcLevel !== underLevel) return false;
  }
  if (scope.lrigTrashArtsColor) {
    const artsColors = (protectedOwnerState.lrig_trash ?? [])
      .map(n => cardMap.get(n))
      .filter(c => c?.Type === 'アーツ')
      .flatMap(c => [...(c?.Color ?? '')].filter(ch => '白赤青緑黒'.includes(ch)));
    // 🆕2026-12-21（公式FAQ `WX24-P4-044`）＝無色は色ではない＝無色のアーツは「アーツが持つ色」にならない（無色の効果元も守られない）。
    if (artsColors.length === 0 || !([...(sourceCard.Color ?? '')].some(c => artsColors.includes(c))) ) return false;
  }
  if (scope.artsCostLte !== undefined) {
    if (!sourceCard.Type?.startsWith('アーツ')) return false;   // クラフトのアーツもアーツ
    const costTotal = (sourceCard.Cost ?? '').match(/×([０-９\d]+)/g)
      ?.reduce((sum, m) => sum + parseInt(m.replace(/[×０-９]/g, c => (c === '×' ? '' : String.fromCharCode(c.charCodeAt(0) - 0xFEE0))), 10), 0) ?? 0;
    if (!(costTotal <= scope.artsCostLte)) return false;
  }
  return true;
}

/**
 * シグニがシャドウ(ルリグ)を持つかチェックする。
 * 「ルリグの効果によっては対象にされない」キーワード。
 */
export function hasShadowLrig(
  cardNum: string,
  cardMap: Map<string, CardData>,
  keywordGrants?: Record<string, string[]>,
  extraGrants?: Record<string, string[]>,
): boolean {
  return hasKeyword(cardNum, 'シャドウ（ルリグ）', cardMap, keywordGrants, undefined, extraGrants);
}

/** 効果で得た「バニッシュされない」（発生源を問わない＝バトル・効果・ルール処理のすべてを防ぐ）か。「対戦相手の効果によって」は含まない。 */
export function isUnlimitedBanishGrant(kw: string): boolean {
  return kw === 'バニッシュされない' || /^PROTECTION:(?:[^:]*,)?BANISH(?:,[^:]*)?:any$/.test(kw);
}

/**
 * シグニがバニッシュ耐性（バニッシュされない）を持つかチェックする。
 * effects.json 未登録カードは EffectText の直接検索でフォールバックする。
 */
export function hasBanishResist(
  cardNum: string,
  cardMap: Map<string, CardData>,
  keywordGrants?: Record<string, string[]>,
  extraGrants?: Record<string, string[]>,
  /** 能力を失っている＝印刷の「バニッシュされない」は見ない（付与は呼び出し側が残るものだけ渡す＝`aliveKeywordGrants`）。 */
  lostPrinted?: boolean,
): boolean {
  // 🔴2026-12-28＝効果で得た「バニッシュされない」は書き方が2つある（キーワードと `GRANT_PROTECTION`）＝どちらも発生源を問わない守り。
  //   旧＝キーワードのほうしか見ず、`GRANT_PROTECTION` で得た10枚（`WX08-029`・`WXEX1-04` ほか）がパワー0以下でバニッシュされていた。
  if ([keywordGrants, extraGrants].some(g => g?.[cardNum]?.some(isUnlimitedBanishGrant))) return true;
  if (lostPrinted) return false;
  if (hasKeyword(cardNum, 'バニッシュされない', cardMap, keywordGrants, undefined, extraGrants)) return true;
  // effects.json 未登録カード用フォールバック（『』内の引用テキストは除外：条件付き付与の誤検知防止）
  const card = cardMap.get(cardNum);
  // 発生源制約つきの登録済み保護は collectBanishBySourceProtectedSigni が種別・レベルを評価する。
  // 原文だけで true にすると、その不成立を上書きして全発生源から守ってしまう。
  if (card?.effects?.some(e => e.action.type === 'GRANT_PROTECTION'
    && (!!e.action.bySourceType || e.action.bySourceLevel !== undefined))) return false;
  // 🆕**§5.3 `O-65`（2026-08-25）＝`activeCondition` つきの登録済み保護も、原文フォールバックで true にしない。**
  // 🔴この原文フォールバックは **`activeCondition` を一切見ない**ので、
  //   「〜のかぎり／〜の間だけバニッシュされない」を**恒久バニッシュ耐性**へ広げていた（実測21カード＝
  //   `WXEX2-44`「対戦相手のメインフェイズの間」／`WXK01-039`「手札が0枚であるかぎり」／
  //   `WXEX1-01`「あなたのターンの間」／`WXK01-099`「センターゾーンにあるかぎり」ほか）。
  //   ⇒ **条件つきの保護は JSON 側（`collectBanishEffectProtectedSigni`＝`checkActiveCondition` を評価する）に委ねる。**
  // ⚠**委ねられる根拠を確認済み**＝`hasBanishResist` の呼び出し元5箇所はいずれも
  //   `collectBanishEffectProtectedSigni`（BattleScreen 3箇所）か `ctx.*BanishProtectedNums`
  //   （`effectExecutor.ts:478/1153`）を**併用**しているので、過小実行にはならない。
  //   ⚠**`O-64` で `turnPhase` を配線したのが前提**（渡さないと `checkActiveCondition` が true を返す）。
  // 🆕2026-12-21＝`SEQUENCE` の中の保護も見る（`WX12-037`「トラッシュに25枚以上あるかぎり、基本パワーは12000になり、バニッシュされない」）。
  //   🔴旧＝一番外の型しか見ず、条件つきの保護が原文の一致で**いつでもバニッシュされない**になっていた（golden の POOL がこの札を引いて発覚）。
  const hasProtect = (a: { type?: string; steps?: unknown[] } | undefined): boolean =>
    !!a && (a.type === 'GRANT_PROTECTION' || (a.type === 'SEQUENCE' && (a.steps ?? []).some(st => hasProtect(st as { type?: string; steps?: unknown[] }))));
  if (card?.effects?.some(e => e.activeCondition && hasProtect(e.action as { type?: string; steps?: unknown[] }))) return false;
  const text = (card?.EffectText ?? '').replace(/『[^』]*』|「[^」]*」/g, '');
  // 🔴2026-12-28（報告 `b9b341ae`）＝**このシグニ自身が無条件に守られる文だけ**。旧＝文字が含まれるだけで守っていた＝
  //   《タランチュラ》「あなたの**レゾナは対戦相手の効果によって**バニッシュされない」が、パワー0以下でも自分がバニッシュされなかった。
  //   ほかのシグニ・発生源つき・選択肢の文は JSON 側（`collectBanishEffectProtectedSigni`・付与）が見る。
  return /(?:^|[：。])このシグニはバニッシュされない/.test(text);
}

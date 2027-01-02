import type { CardData, LifeCrashReplacement, LifeCrashReplaceOptionState, PlayerState } from '../../../types';
import type { CardEffect, StubAction } from '../../../types/effects';
import { discardByOwnReplacement, formatCostSlot, markSelfMoved, removeFromField, selectOptionalCostEnergy } from '../../../engine/execUtils';
import { perCardLossOf } from '../../../engine/abilityStamps';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { collectContinuousAbilitiesRemovedSigni } from '../../../engine/effectEngine';
import { lrigStoreEffects } from '../../../engine/grantedStore';

/**
 * 「あなたのライフクロスがクラッシュされる場合、**代わりに**〜する」＝**ライフクラッシュの置換**（§6.4）。
 *
 * ■ なぜ funnel が要るか
 *   宣言（アーツ／【出】／ルリグ付与の【常】）と消費（シグニアタックのダメージ／ルリグアタックのダメージ）が
 *   別々の場所にあり、**限定（誰のどんな攻撃か）を消費側が見ていなかった**。実測した壊れ方は3種類：
 *   - `WX24-P4-009-E1` は「クラッシュされる場合、代わりにデッキ上10枚トラッシュ」なのに
 *     **その場で無条件に自分のデッキを10枚削っていた**（置換ではなく即時実行＝自傷）。
 *   - `WX25-P3-004-E1` は「代わりに対戦相手のライフクロス1枚をクラッシュ」なのに
 *     **使った瞬間にタダで相手のライフを1枚割っていた**（置換ではなく即時実行＝過剰効果）。
 *   - `WXDi-CP01-023-E1` は CONTINUOUS の中身が素の `TRASH{DECK_CARD}` ＝**CONTINUOUS は
 *     `executeAction` を通らない**ので恒久 no-op（続き424 の `FORCE_SIGNI_ATTACK` と同型）。
 *   さらに既存の `REPLACE_NEXT_DAMAGE_WITH_MILL`（8カード）は `damageSource` を**宣言はしていたのに
 *   捨てていた**＝`WX25-P1-010`「次にあなたが**シグニによって**ダメージを受ける場合」が
 *   **ルリグアタックのダメージまで置換**していた。
 *
 * ■ 規約
 *   - **宣言も消費もこの1本を通す**。消費地点は2つ（シグニアタックの `crashOneLife` ／ ルリグアタック）で、
 *     片方だけ限定を見ると「シグニには効くがルリグには効かない」型の無言の不整合になる。
 *   - **「デッキがN-1枚以下の場合は置き換えられない」は原文の注記**（`WX24-P4-009`／`WX25-P1-106` 等）＝
 *     枚数が足りないエントリは選ばない＝ダメージがそのまま通る。**デッキアウトの自傷が構造的に起きない。**
 *   - 🆕**「〜してもよい」（`optional`）は被害側が選ぶ**（§5.3 `O-414`・2026-09-16）＝
 *     `lifeCrashReplaceAskOptions` で**ライフを1枚も割る前に**問い、決定を
 *     `PlayerState.life_crash_replace_choice` へ刻んでから同期的に適用する（離場置換の
 *     `hoistLeaveSubstituteAsks` と同じ設計＝解決ループの途中で中断する機構を作らない）。
 *     ⚠**決定が無いとき（CPU・直接呼び出し）は従来どおり自動適用**＝先に成立した1本を採る。
 *     ⚠**辞退しても `optional` でない置換は適用する**（原文に「してもよい」が無い宣言は断れない）。
 *   - 🆕`kind:'pay_cost'`（§6.4 O-37(a)・続き543）＝「あなたがダメージを受ける場合、代わりに〈コスト〉を
 *     支払ってもよい」。**宣言の在庫はルリグ付与ストア**（`grantedPayCostReplacements` が走査のたびに合成）で、
 *     `life_crash_replacements` にはコピーしない＝「そうした場合、このルリグはこの能力を失う」を
 *     ストアからの削除1点で表せるようにするため。払えない盤面では**選ばれない**＝ダメージがそのまま通る。
 */

/** ルリグ付与ストア2本（通常付与／次の相手ターン終了時まで）。合成と消費で同じ順に見る。 */
const LRIG_GRANT_STORES = [
  'lrig_granted_auto_effects',
  'lrig_granted_auto_effects_until_opp_turn',
] as const;

/**
 * ルリグ付与ストアの `STUB{DAMAGE_REPLACE_BY_COST}`（§6.4 O-37(a)）を置換宣言へ合成する。
 *
 * ⚠**`life_crash_replacements` へコピーしない**＝「そうした場合、このルリグはこの能力を失う」の
 *   在庫は付与ストアだけにしておく。コピーすると能力を失ったのに置換だけ残る（無限に払える）。
 * ⚠`lrig_abilities_disabled`（ルリグの能力を失う効果）で丸ごと落ちるのは他の付与走査と同じ。
 */
function grantedPayCostReplacements(state: PlayerState): LifeCrashReplacement[] {
  const out: LifeCrashReplacement[] = [];
  const alive = new Set(lrigStoreEffects(state));   // 🆕`O-606`＝【常】による喪失も見る（失った後に得たものは残す）
  for (const key of LRIG_GRANT_STORES) {
    for (const effect of (state[key] ?? []).filter(e => alive.has(e))) {
      const action = effect.action as StubAction;
      if (effect.effectType !== 'CONTINUOUS' || action?.type !== 'STUB') continue;
      if (action.id !== 'DAMAGE_REPLACE_BY_COST') continue;
      const spec = action.damageReplaceByCost;
      if (!spec || spec.options.length === 0) continue;
      out.push({
        kind: 'pay_cost', count: 1, optional: true, payOptions: spec.options,
        ...(spec.loseAbility ? { loseGrantedEffectId: effect.effectId } : {}),
        // 表示用＝付与ストアの effectId はカード番号＋`-E<n>`（例 `WX24-P3-043-E1`）。
        ...(/^(.+?)-E\d/.test(effect.effectId) ? { sourceCardNum: effect.effectId.replace(/-E\d.*$/, '') } : {}),
      });
    }
  }
  return out;
}

/**
 * 🆕**場のキーの【常】「代わりにこのキーを場からルリグトラッシュに置いてもよい」**（§5.3 `O-551`・`PR-K085-E1`）。
 * CONTINUOUS は state に積めないので、`effectsMap` から**走査のたびに合成**する（付与ストアと同じ作法）。
 * ⚠`effectsMap` が無い呼び出しでは合成しない＝ダメージがそのまま通る（過剰にしない側）。
 * ⚠**必ず最後尾**＝`consumeLifeCrashReplacement` は `effectsMap` 無しで添字を引くので、ここより前の添字を変えない。
 */
function fieldKeyPayCostReplacements(state: PlayerState, effectsMap: Map<string, CardEffect[]> | undefined): LifeCrashReplacement[] {
  if (!effectsMap) return [];
  const keys = [state.field.key_piece, ...(state.field.key_piece_extra ?? [])].filter((k): k is string => !!k);
  const out: LifeCrashReplacement[] = [];
  for (const inst of keys) {
    const cardNum = inst.replace(/#.*$/, '');
    for (const effect of effectsMap.get(cardNum) ?? []) {
      const action = effect.action as StubAction;
      if (effect.effectType !== 'CONTINUOUS' || action?.type !== 'STUB' || action.id !== 'DAMAGE_REPLACE_TRASH_SELF_KEY') continue;
      out.push({ kind: 'pay_cost', count: 1, optional: true, payOptions: [{ selfKeyToLrigTrash: inst }], sourceCardNum: cardNum });
    }
  }
  return out;
}

/**
 * 🆕2026-12-30（公式FAQ `WXDi-P08-054`）＝**場のシグニの【常】「対戦相手のシグニかルリグのアタックによってダメージを受ける場合、
 * 代わりにこのシグニを場からトラッシュに置いてもよい」**。🔴旧＝この宣言をダメージの処理がどこからも読まず、一度も働かなかった。
 * 能力を失ったシグニは宣言しない（【常】による喪失は `opponent` があるときだけ見られる）。
 */
function fieldSigniPayCostReplacements(state: PlayerState, effectsMap: Map<string, CardEffect[]> | undefined, ctx?: LifeCrashReplaceContext): LifeCrashReplacement[] {
  if (!effectsMap) return [];
  const out: LifeCrashReplacement[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const inst = stack?.at(-1);
    if (!inst || perCardLossOf(state, inst)) continue;
    const effs = effectsMap.get(inst) ?? effectsMap.get(inst.split('#')[0]) ?? [];
    if (!effs.some(e => e.effectType === 'CONTINUOUS' && (e.action as StubAction)?.type === 'STUB' && (e.action as StubAction).id === 'SUBSTITUTE_DAMAGE_WITH_SELF_TRASH')) continue;
    // アタックのダメージ＝対戦相手のターン。
    if (ctx?.opponent && ctx.cardMap && collectContinuousAbilitiesRemovedSigni(state, ctx.opponent, false, effectsMap, ctx.cardMap, '常').has(inst)) continue;
    out.push({ kind: 'pay_cost', count: 1, optional: true, byAttack: true, payOptions: [{ selfSigniToTrash: inst }], sourceCardNum: inst.split('#')[0] });
  }
  return out;
}

/** legacy `damage_replace_mill: number[]`（続行中の対戦の state）も含めて正規化する。 */
export function lifeCrashReplacements(state: PlayerState, effectsMap?: Map<string, CardEffect[]>, ctx?: LifeCrashReplaceContext): LifeCrashReplacement[] {
  const legacy = (state.damage_replace_mill ?? []).map((count): LifeCrashReplacement =>
    ({ kind: 'mill', count, once: true }));
  // 付与ストア由来（コスト支払い型）は**必ず末尾**＝タダで済む宣言を先に使い切る。場のキー由来はさらにその後ろ。
  return [...(state.life_crash_replacements ?? []), ...legacy, ...grantedPayCostReplacements(state),
    ...fieldKeyPayCostReplacements(state, effectsMap), ...fieldSigniPayCostReplacements(state, effectsMap, ctx)];
}

/**
 * 🆕アップ状態のアシストルリグのうち、`minLevel` を満たすゾーンを列挙する（§5.3 `O-202`）。
 * ⚠**センタールリグは含めない**（原文は「アシストルリグ」）＝含めると別のカードになる。
 */
export function upAssistLrigZones(
  state: PlayerState, cardMap: Map<string, CardData> | undefined, minLevel?: number,
): ('l' | 'r')[] {
  const out: ('l' | 'r')[] = [];
  const check = (stack: string[] | undefined, down: boolean | undefined, side: 'l' | 'r') => {
    const top = stack?.at(-1);
    if (!top || down === true) return;
    if (minLevel !== undefined) {
      const lv = parseInt(cardMap?.get(top.replace(/#.*$/, ''))?.Level ?? '', 10);
      if (!Number.isFinite(lv) || lv < minLevel) return;
    }
    out.push(side);
  };
  check(state.field.assist_lrig_l, state.field.assist_lrig_l_down, 'l');
  check(state.field.assist_lrig_r, state.field.assist_lrig_r_down, 'r');
  return out;
}

type PayOption = NonNullable<LifeCrashReplacement['payOptions']>[number];

/** その支払い方 1つが**いま払えるか**（払えるなら色コストで取り除くエナも返す）。 */
function payableOption(
  option: PayOption, state: PlayerState, cardMap: Map<string, CardData>,
): { option: PayOption; energyPicked: string[] } | null {
  if (option.costColors && option.costColors.length > 0) {
    const picked = selectOptionalCostEnergy(option.costColors, state, cardMap);
    return picked ? { option, energyPicked: picked } : null;
  }
  if (option.handDiscard) return state.hand.length >= option.handDiscard ? { option, energyPicked: [] } : null;
  if (option.energyTrash) return state.energy.length >= option.energyTrash ? { option, energyPicked: [] } : null;
  // 🆕場のこのキーをルリグトラッシュへ（§5.3 `O-551`）＝まだ場に居るときだけ払える。
  if (option.selfKeyToLrigTrash) {
    const inst = option.selfKeyToLrigTrash;
    return state.field.key_piece === inst || (state.field.key_piece_extra ?? []).includes(inst) ? { option, energyPicked: [] } : null;
  }
  if (option.selfSigniToTrash) {
    return fieldSigniStacks(state).some(s => s?.at(-1) === option.selfSigniToTrash) ? { option, energyPicked: [] } : null;
  }
  // 🆕アシストルリグのダウン払い（§5.3 `O-202`）。⚠アップの枠が足りなければ**成立しない**。
  if (option.assistLrigDown) {
    return upAssistLrigZones(state, cardMap, option.assistLrigDown.minLevel).length >= option.assistLrigDown.count
      ? { option, energyPicked: [] } : null;
  }
  return null;
}

/**
 * `pay_cost` のうち**いま払える支払い方の添字**を全部返す（原文の並び順）。
 * 🔑対話では**支払い方も被害側が選ぶ**（`WX25-P1-014-E2`「手札を1枚捨てる**か**エナゾーンから1枚トラッシュ」）
 *   ので、置換1件を選択肢1つに畳まない。
 */
function payableOptionIndices(
  repl: LifeCrashReplacement, state: PlayerState, cardMap: Map<string, CardData>,
): number[] {
  const out: number[] = [];
  (repl.payOptions ?? []).forEach((option, i) => { if (payableOption(option, state, cardMap)) out.push(i); });
  return out;
}

/**
 * `pay_cost` の支払い方を1つ選ぶ。`payIndex` 指定＝被害側が選んだ方（払えなければ null）／
 * 未指定＝**原文の並び順**で最初に払えるもの（決定が無いときの自動 policy）。
 */
function pickPayOption(
  repl: LifeCrashReplacement, state: PlayerState, cardMap: Map<string, CardData>, payIndex?: number,
): { option: PayOption; energyPicked: string[] } | null {
  const options = repl.payOptions ?? [];
  if (payIndex !== undefined) {
    const option = options[payIndex];
    return option ? payableOption(option, state, cardMap) : null;
  }
  for (const option of options) {
    const ok = payableOption(option, state, cardMap);
    if (ok) return ok;
  }
  return null;
}

/**
 * 🆕§5.3 `O-559`（2026-12-02）＝その支払い方で**どのカードを払うか**を被害側に選ばせる必要があるか。
 * 返すのは選ぶ置き場・枚数・候補（`null`＝選ぶものが無い＝支払い方を押した時点で決まる）。
 * ⚠候補が枚数ちょうどしか無いときも選ばせない（選択の余地が無い）。
 */
export function lifeCrashPayPicker(
  state: PlayerState, option: LifeCrashReplaceOptionState, effectsMap?: Map<string, CardEffect[]>,
): { zone: 'hand' | 'energy'; count: number; candidates: string[] } | null {
  if (option.payIndex === undefined) return null;
  const repl = lifeCrashReplacements(state, effectsMap)[option.index];
  const pay = repl?.payOptions?.[option.payIndex];
  if (!pay) return null;
  const pick = (zone: 'hand' | 'energy', count: number) =>
    state[zone].length > count ? { zone, count, candidates: [...state[zone]] } : null;
  if (pay.costColors && pay.costColors.length > 0) return pick('energy', pay.costColors.length);
  if (pay.handDiscard) return pick('hand', pay.handDiscard);
  if (pay.energyTrash) return pick('energy', pay.energyTrash);
  return null;
}

/**
 * 🆕§5.3 `O-559`＝被害側が選んだカードで、その支払い方が払えるか（枚数・置き場・色）。
 * 色コストは**選んだエナだけ**を盤面に見立てて自動選択を走らせ、全部使い切れれば払える（色の当て方を二重に書かない）。
 */
export function lifeCrashPaidCardsValid(
  pay: PayOption, state: PlayerState, cardMap: Map<string, CardData>, paid: readonly string[],
): boolean {
  if (new Set(paid).size !== paid.length) return false;
  if (pay.costColors && pay.costColors.length > 0) {
    if (paid.length !== pay.costColors.length || !paid.every(n => state.energy.includes(n))) return false;
    const picked = selectOptionalCostEnergy(pay.costColors, { ...state, energy: [...paid] }, cardMap);
    return !!picked && picked.length === paid.length;
  }
  if (pay.handDiscard) return paid.length === pay.handDiscard && paid.every(n => state.hand.includes(n));
  if (pay.energyTrash) return paid.length === pay.energyTrash && paid.every(n => state.energy.includes(n));
  return false;
}

/** 🆕§5.3 `O-559`＝画面用＝選択肢（`LifeCrashReplaceOptionState`）から支払い方を引いて `lifeCrashPaidCardsValid` を当てる。 */
export function lifeCrashOptionPaidCardsValid(
  state: PlayerState, option: LifeCrashReplaceOptionState, cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]> | undefined, paid: readonly string[],
): boolean {
  if (option.payIndex === undefined) return false;
  const pay = lifeCrashReplacements(state, effectsMap)[option.index]?.payOptions?.[option.payIndex];
  return !!pay && lifeCrashPaidCardsValid(pay, state, cardMap, paid);
}

/**
 * 対話UI／ログに出す一行説明（⚠**原文の言い回しで書く**＝内部の識別子を出さない）。
 * `payIndex` 未指定の `pay_cost` は支払い方が決まっていないので総称で書く。
 */
export function lifeCrashReplaceOptionLabel(repl: LifeCrashReplacement, payIndex?: number): string {
  if (repl.kind === 'mill') return `代わりにデッキの上から${repl.count}枚をトラッシュに置く`;
  if (repl.kind === 'crash_opponent') return `代わりに対戦相手のライフクロス${repl.count}枚をクラッシュする`;
  const option = payIndex !== undefined ? (repl.payOptions ?? [])[payIndex] : undefined;
  const lose = repl.loseGrantedEffectId ? '（このルリグはこの能力を失う）' : '';
  if (!option) return `代わりにコストを支払う${lose}`;
  if (option.costColors && option.costColors.length > 0) {
    return `代わりに${option.costColors.map(formatCostSlot).join('')}を支払う${lose}`;
  }
  if (option.handDiscard) return `代わりに手札を${option.handDiscard}枚捨てる${lose}`;
  if (option.energyTrash) return `代わりにエナゾーンからカードを${option.energyTrash}枚トラッシュに置く${lose}`;
  if (option.selfKeyToLrigTrash) return '代わりにこのキーを場からルリグトラッシュに置く';
  if (option.selfSigniToTrash) return '代わりにこのシグニを場からトラッシュに置く';
  if (option.assistLrigDown) {
    const lv = option.assistLrigDown.minLevel !== undefined ? `レベル${option.assistLrigDown.minLevel}以上の` : '';
    return `代わりに${lv}アップ状態のアシストルリグ${option.assistLrigDown.count}体をダウンする${lose}`;
  }
  return `代わりにコストを支払う${lose}`;
}

export interface LifeCrashReplaceContext {
  /** ダメージ源。**未指定＝効果によるクラッシュ**（アタックではない）＝`byAttack` 限定は成立しない。 */
  damageSource?: 'lrig' | 'signi';
  /**
   * `kind:'pay_cost'` の支払い可否（色つきエナコスト）を見るために要る。
   * 未指定のときはコスト支払い型の置換を**選ばない**（＝ダメージがそのまま通る＝過剰にならない側）。
   */
  cardMap?: Map<string, CardData>;
  /**
   * 🆕被害側が下した決定（`PlayerState.life_crash_replace_choice`・§5.3 `O-414`）。
   * **未指定＝従来の自動 policy**（先に成立した1本を採る）＝CPU・直接呼び出しはこちら。
   * ⚠呼び出し側は**読んだら `consumeLifeCrashReplaceDecision` で必ず消す**（次のクラッシュへ持ち越さない）。
   */
  decision?: { option: LifeCrashReplaceOptionState | null };
  /** 🆕場のキーの【常】の置換（§5.3 `O-551`）を見るために要る。未指定＝場のキー由来は選ばない。 */
  effectsMap?: Map<string, CardEffect[]>;
  /**
   * 🆕2026-12-04（`O-585`・RULES `R-71`）＝このクラッシュは**ダメージではない**（【ランサー】／【Ｓランサー】）。
   * 立っていれば「ダメージを受ける場合、代わりに〜」は乗らず、「クラッシュされる場合」（`onCrash`）だけが乗る。
   */
  notDamage?: boolean;
  /** 🆕2026-12-21＝効果のダメージ／クラッシュ（アタックではない）＝「アタックによって」（`byAttack`）の置換は乗らない。 */
  byEffect?: boolean;
  /** 🆕2026-12-21＝置換する側から見た対戦相手のライフ枚数。0なら「代わりに対戦相手のライフクロスをクラッシュ」は成立しない（公式FAQ `WX25-P3-004`）。 */
  opponentLife?: number;
  /** 🆕2026-12-30＝ダメージを与える側（場のシグニの【常】の置換が、相手の【常】で能力を失っていないかを見る）。 */
  opponent?: PlayerState;
  /** 🆕2026-12-21＝同時にクラッシュされる枚数（【ダブルクラッシュ】＝2）。「１枚が」の置換（`perCard`）を何枚ぶん使えるか。省略＝1。 */
  crashCount?: number;
}

/** 「ライフクロス１枚がクラッシュされる場合」の置換を、このクラッシュで最大何枚ぶん使えるか（`perCard` 以外は1）。 */
function maxReplaceTimes(state: PlayerState, r: LifeCrashReplacement, ctx: LifeCrashReplaceContext): number {
  if (!r.perCard || r.once || r.kind !== 'mill') return 1;
  return Math.max(1, Math.min(ctx.crashCount ?? 1, state.life_cloth.length, Math.floor(state.deck.length / r.count)));
}

/**
 * このクラッシュで**いま成立している置換を全部**列挙する（適用はしない・宣言順）。
 * ⚠`pay_cost` は「払える支払い方が1つ以上ある」ことが成立条件（払えない盤面ではダメージがそのまま通る）。
 */
export function viableLifeCrashReplacements(
  state: PlayerState,
  ctx: LifeCrashReplaceContext,
): { index: number; repl: LifeCrashReplacement; payIndices: number[] }[] {
  const all = lifeCrashReplacements(state, ctx.effectsMap, ctx);
  const out: { index: number; repl: LifeCrashReplacement; payIndices: number[] }[] = [];
  for (let i = 0; i < all.length; i++) {
    const r = all[i];
    // 🆕`O-585`＝【ランサー】のクラッシュはダメージではない＝「クラッシュされる場合」の置換だけ。
    if (ctx.notDamage && !r.onCrash) continue;
    // 🆕2026-12-21（公式FAQ `WX25-P3-004`）＝割られるライフが無ければ「クラッシュされる場合」は起きない／割る相手のライフが無ければ置き換えられない。
    if (r.onCrash && state.life_cloth.length === 0) continue;
    if (r.kind === 'crash_opponent' && ctx.opponentLife === 0) continue;
    // 「対戦相手の〈シグニ／ルリグ〉によって」限定
    if (r.damageSource && r.damageSource !== ctx.damageSource) continue;
    // 「〈シグニ〉の**アタック**によって」限定＝効果によるクラッシュには乗らない
    if (r.byAttack && (ctx.damageSource === undefined || ctx.byEffect)) continue;
    // 「デッキがN-1枚以下の場合は置き換えられない」（原文の注記）
    if (r.kind === 'mill' && state.deck.length < r.count) continue;
    // 「代わりに〈コスト〉を支払ってもよい」＝払えないなら置換は成立しない（ダメージがそのまま通る）。
    let payIndices: number[] = [];
    if (r.kind === 'pay_cost') {
      if (!ctx.cardMap) continue;
      payIndices = payableOptionIndices(r, state, ctx.cardMap);
      if (payIndices.length === 0) continue;
    }
    out.push({ index: i, repl: r, payIndices });
  }
  return out;
}

/**
 * 🆕**被害側に問うべき任意置換**を列挙する（§5.3 `O-414`）。空なら問わない＝従来の同期パス。
 *
 * - **強制置換が先に成立するなら問わない**＝選択の余地が無い（`leaveSubstituteAskOptions` と同じ規約）。
 * - `pay_cost` は**支払い方ごとに1つの選択肢**にする（原文「AするかBしてもよい」）。
 */
export function lifeCrashReplaceAskOptions(
  state: PlayerState,
  ctx: LifeCrashReplaceContext,
): LifeCrashReplaceOptionState[] {
  const all = viableLifeCrashReplacements(state, ctx);
  if (all.length === 0) return [];
  if (!all[0].repl.optional) {
    // 🆕§5.3 `O-559`＝強制の置換でも、**払うカードを選ぶ余地**があれば問う（支払い方ごと・「置換しない」は無い）。
    const m = all[0];
    if (m.repl.kind !== 'pay_cost') return [];
    const opts = m.payIndices.map((payIndex): LifeCrashReplaceOptionState => ({ index: m.index, payIndex, mandatory: true,
      label: lifeCrashReplaceOptionLabel(m.repl, payIndex), ...(m.repl.sourceCardNum ? { sourceCardNum: m.repl.sourceCardNum } : {}) }));
    return opts.length > 1 || opts.some(o => lifeCrashPayPicker(state, o, ctx.effectsMap)) ? opts : [];
  }
  const out: LifeCrashReplaceOptionState[] = [];
  for (const e of all) {
    if (!e.repl.optional) continue;
    if (e.repl.kind === 'pay_cost') {
      for (const payIndex of e.payIndices) {
        out.push({ index: e.index, payIndex, label: lifeCrashReplaceOptionLabel(e.repl, payIndex), ...(e.repl.sourceCardNum ? { sourceCardNum: e.repl.sourceCardNum } : {}) });
      }
    } else {
      const src = e.repl.sourceCardNum ? { sourceCardNum: e.repl.sourceCardNum } : {};
      const max = maxReplaceTimes(state, e.repl, ctx);
      const cards = Math.min(ctx.crashCount ?? 1, state.life_cloth.length);
      for (let times = max; times >= 1; times--) {
        out.push({ index: e.index, ...src, ...(times > 1 ? { times } : {}),
          label: cards > 1 && e.repl.perCard ? `クラッシュ${times}枚ぶん：${lifeCrashReplaceOptionLabel(times > 1 ? { ...e.repl, count: e.repl.count * times } : e.repl)}`
            : lifeCrashReplaceOptionLabel(e.repl) });
      }
    }
  }
  return out;
}

/**
 * このクラッシュに使う置換を1つ決める（**適用はしない**）。
 *
 * - `ctx.decision` **あり**＝被害側の決定を採る。⚠**再検証する**＝中断中に盤面が変わって
 *   その (index, payIndex) がもう成立しないなら、黙って「置換しない」に倒す。
 *   ⚠**辞退しても `optional` でない置換（強制置換）は適用する**（原文に「してもよい」が無い）。
 * - `ctx.decision` **なし**＝従来の自動 policy＝宣言順で最初に成立したもの。
 */
export function pickLifeCrashReplacement(
  state: PlayerState,
  ctx: LifeCrashReplaceContext,
): { index: number; repl: LifeCrashReplacement; payIndex?: number; paidCards?: string[]; times?: number } | null {
  const all = viableLifeCrashReplacements(state, ctx);
  if (ctx.decision !== undefined) {
    const chosen = ctx.decision.option;
    if (chosen) {
      const hit = all.find(e => e.index === chosen.index && (e.repl.optional || chosen.mandatory)
        && (chosen.payIndex === undefined || e.payIndices.includes(chosen.payIndex)));
      if (hit) return { index: hit.index, repl: hit.repl, times: Math.min(chosen.times ?? 1, maxReplaceTimes(state, hit.repl, ctx)), ...(chosen.payIndex !== undefined ? { payIndex: chosen.payIndex } : {}),
        ...(chosen.paidCards?.length ? { paidCards: chosen.paidCards } : {}) };
    }
    const mandatory = all.find(e => !e.repl.optional);
    return mandatory ? { index: mandatory.index, repl: mandatory.repl } : null;
  }
  const first = all[0];
  return first ? { index: first.index, repl: first.repl, times: maxReplaceTimes(state, first.repl, ctx) } : null;
}

/**
 * 🆕被害側の決定を1件消費する（§5.3 `O-414`）＝**実体は `turnScopedState.ts`**。
 * 🔴ターン限定フィールドのリセットは funnel（`turnScopedState`）1本に集める規約なので
 *   （golden `turn-scoped T2` が検出する）、ここでは**消費地点から見える名前で再エクスポート**する。
 */
export { consumeLifeCrashReplaceDecision } from '../phase/turnScopedState';

/**
 * 🆕2026-12-24（RULES `R-143`・公式FAQ `WX24-P1-010`／`WX26-P1-010`／`WX26-P1-006`）＝
 * **「次にダメージを受ける場合、代わりに〜」は、置き換えられずにダメージを受けたときもその1回で終わる**
 * （デッキ2枚以下・手札0枚。旧＝残り続け、あとのダメージを置き換えていた）。
 *
 * 呼ぶのは**ダメージ／クラッシュが実際に通った地点**だけ（バリアなどで受けなかったときは呼ばない）。
 * - 当てはまる条件（発生源・アタック・クラッシュ）が合わない宣言は「次」がまだ来ていない＝残す。
 * - 「〜してもよい」（`optional`＝`WX26-P1-008`）は残す（断った／払えなかったあとの扱いを原文・FAQ が決めていない）。
 * - 「次とその次」（`nextPair`）の2件は、1回のダメージで1件だけ終わる。
 */
export function expireMissedNextReplacements(state: PlayerState, ctx: LifeCrashReplaceContext): PlayerState {
  const declared = state.life_crash_replacements;
  if (!declared?.length) return state;
  const pairDone = new Set<string>();
  const kept = declared.filter(r => {
    if (!r.once || r.optional) return true;
    if (ctx.notDamage && !r.onCrash) return true;
    if (r.onCrash && state.life_cloth.length === 0) return true;
    if (r.damageSource && r.damageSource !== ctx.damageSource) return true;
    if (r.byAttack && (ctx.damageSource === undefined || ctx.byEffect)) return true;
    if (r.nextPair) {
      const key = r.sourceCardNum ?? '';
      if (pairDone.has(key)) return true;
      pairDone.add(key);
    }
    return false;
  });
  if (kept.length === declared.length) return state;
  return { ...state, life_crash_replacements: kept.length > 0 ? kept : undefined };
}

/** 使った置換を state から消費する（`once` でないものはそのまま残る＝ターン中は何度でも）。 */
export function consumeLifeCrashReplacement(state: PlayerState, index: number): PlayerState {
  const all = lifeCrashReplacements(state);
  const target = all[index];
  if (!target) return state;
  // 「そうした場合、このルリグはこの能力を失う」＝在庫はルリグ付与ストアなので、そこから1件だけ消す。
  if (target.loseGrantedEffectId) {
    for (const key of LRIG_GRANT_STORES) {
      const effects = state[key] ?? [];
      const idx = effects.findIndex(e => e.effectId === target.loseGrantedEffectId);
      if (idx < 0) continue;
      const kept = effects.filter((_, i) => i !== idx);
      return { ...state, [key]: kept.length > 0 ? kept : undefined };
    }
    return state;
  }
  if (!target.once) return state;
  // legacy と新形式を1本に畳んでから消す（以後 legacy 側は書かない）。
  // ⚠付与ストア由来（末尾）は畳み込みの対象外＝`life_crash_replacements` へ移してはいけない。
  const declared = [...(state.life_crash_replacements ?? []),
    ...(state.damage_replace_mill ?? []).map((count): LifeCrashReplacement => ({ kind: 'mill', count, once: true }))];
  const next = declared.filter((_, i) => i !== index);
  return {
    ...state,
    life_crash_replacements: next.length > 0 ? next : undefined,
    damage_replace_mill: undefined,
  };
}

/**
 * `kind:'pay_cost'` の置換を適用する（コストを払い、必要なら付与能力を1つ失う）。
 *
 * 🆕`payIndex` **指定＝被害側が選んだ支払い方**（§5.3 `O-414`）。未指定＝**原文の並び順**で
 *   最初に払えるものを選ぶ自動 policy（CPU・直接呼び出し）＝恣意的な優先順位を作らない。
 * 🆕§5.3 `O-559`＝`paidCards`（被害側が選んだカード）があればそれで払う。無ければ捨てる手札／トラッシュに置くエナは
 *   **末尾から**取る（CPU・直接呼び出し＝決定論・ファズ再現性のため）。
 */
export function applyPayCostReplacement(
  state: PlayerState,
  index: number,
  repl: LifeCrashReplacement,
  cardMap: Map<string, CardData>,
  payIndex?: number,
  /** 🆕§5.3 `O-559`＝被害側が選んだ支払いのカード。払えない組なら無視して自動。 */
  paidCards?: readonly string[],
): { state: PlayerState; paidJa: string } | null {
  const source = repl.sourceCardNum ?? state.field.lrig.at(-1) ?? '';
  const picked = pickPayOption(repl, state, cardMap, payIndex);
  if (!picked) return null;
  const { option } = picked;
  const chosen = paidCards?.length && lifeCrashPaidCardsValid(option, state, cardMap, paidCards) ? [...paidCards] : null;
  const energyPicked = chosen && option.costColors?.length ? chosen : picked.energyPicked;
  let paid = state;
  let paidJa = '';
  if (energyPicked.length > 0) {
    paid = markSelfMoved({
      ...paid,
      energy: paid.energy.filter(n => !energyPicked.includes(n)),
      trash: [...paid.trash, ...energyPicked],
    }, energyPicked);
    paidJa = (option.costColors ?? []).map(formatCostSlot).join('');
  } else if (option.handDiscard) {
    const spent = chosen ?? paid.hand.slice(-option.handDiscard);
    paid = discardByOwnReplacement(paid, undefined, spent, source);
    paidJa = `手札${spent.length}枚を捨てる`;
  } else if (option.energyTrash) {
    const spent = chosen ?? paid.energy.slice(-option.energyTrash);
    paid = markSelfMoved({ ...paid, energy: paid.energy.filter(n => !spent.includes(n)), trash: [...paid.trash, ...spent] }, spent, source);
    paidJa = `エナゾーンから${spent.length}枚をトラッシュに置く`;
  } else if (option.selfKeyToLrigTrash) {
    // 🆕§5.3 `O-551`＝場のこのキーをルリグトラッシュへ。
    const inst = option.selfKeyToLrigTrash;
    const inMain = paid.field.key_piece === inst;
    const extra = (paid.field.key_piece_extra ?? []).filter(k => k !== inst);
    if (!inMain && extra.length === (paid.field.key_piece_extra ?? []).length) return null;
    paid = {
      ...paid,
      field: { ...paid.field, ...(inMain ? { key_piece: null } : { key_piece_extra: extra.length > 0 ? extra : undefined }) },
      lrig_trash: [...(paid.lrig_trash ?? []), inst],
    };
    paidJa = `《${cardMap.get(inst.replace(/#.*$/, ''))?.CardName ?? 'キー'}》を場からルリグトラッシュに置く`;
  } else if (option.selfSigniToTrash) {
    const inst = option.selfSigniToTrash;
    if (!fieldSigniStacks(paid).some(s => s?.at(-1) === inst)) return null;
    const left = removeFromField(inst, paid);
    // 離れたことの誘発は呼び手がその場で集める（`replacedByOwnFieldTrash`）＝動いた印は残さない。
    paid = { ...left, trash: [...left.trash, inst] };
    paidJa = `《${cardMap.get(inst.split('#')[0])?.CardName ?? 'シグニ'}》を場からトラッシュに置く`;
  } else if (option.assistLrigDown) {
    // 🆕アップ状態のアシストルリグを N 体ダウンする（§5.3 `O-202`）。
    // ⚠**左→右の決定論**（ファズ再現性）。本来は払う側が選ぶ＝funnel 冒頭の `optional` と同じ近似。
    const zones = upAssistLrigZones(paid, cardMap, option.assistLrigDown.minLevel)
      .slice(0, option.assistLrigDown.count);
    if (zones.length < option.assistLrigDown.count) return null;
    paid = {
      ...paid,
      field: {
        ...paid.field,
        ...(zones.includes('l') ? { assist_lrig_l_down: true } : {}),
        ...(zones.includes('r') ? { assist_lrig_r_down: true } : {}),
      },
    };
    paidJa = `アシストルリグ${zones.length}体をダウンする`;
  }
  return { state: consumeLifeCrashReplacement(paid, index), paidJa };
}

/** 🆕2026-12-30＝このダメージの置換で、場のシグニがトラッシュへ行ったか（呼び手は `withLeaveTriggers` で「場を離れたとき」等を集める）。 */
export function replacedByOwnFieldTrash(before: PlayerState, after: PlayerState): boolean {
  const now = new Set(fieldSigniStacks(after).map(s => s?.at(-1)));
  return fieldSigniStacks(before).some(s => { const n = s?.at(-1); return !!n && !now.has(n) && after.trash.includes(n); });
}

/** `kind:'mill'` の置換を適用する（デッキ上 N 枚をトラッシュへ）。 */
export function applyMillReplacement(
  state: PlayerState,
  index: number,
  count: number,
  sourceCardNum?: string,
): { state: PlayerState; milled: string[] } {
  const milled = state.deck.slice(0, count);
  return {
    state: consumeLifeCrashReplacement(
      markSelfMoved({ ...state, deck: state.deck.slice(count), trash: [...state.trash, ...milled] }, milled, sourceCardNum ?? state.field.lrig.at(-1)), index),
    milled,
  };
}

/** 置換のログ文（消費地点2つで同じ文言を出すため funnel 側に置く）。 */
export function lifeCrashReplaceLog(repl: LifeCrashReplacement, paidJa?: string): string {
  if (repl.kind === 'pay_cost' && repl.payOptions?.[0]?.selfKeyToLrigTrash) return `ダメージ置換：代わりに${paidJa ?? 'このキーを場からルリグトラッシュに置く'}`;
  if (repl.kind === 'pay_cost' && repl.payOptions?.[0]?.selfSigniToTrash) return `ダメージ置換：代わりに${paidJa ?? 'このシグニを場からトラッシュに置く'}`;
  if (repl.kind === 'pay_cost') {
    return `ダメージ置換：代わりに${paidJa ?? 'コスト'}を支払う${repl.loseGrantedEffectId ? '（このルリグはこの能力を失う）' : ''}`;
  }
  return repl.kind === 'mill'
    ? `ライフクラッシュ置換：代わりにデッキの上から${repl.count}枚をトラッシュに置く`
    : `ライフクラッシュ置換：代わりに対戦相手のライフクロス${repl.count}枚をクラッシュする`;
}

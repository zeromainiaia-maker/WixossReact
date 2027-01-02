import type { CardData, PlayerState } from '../../../types';
import { cardOf, matchesFilter } from '../../../engine/execUtils';
import { cardHasCrossIcon, namesAsCrossPartner } from '../../../engine/effectEngine';
import type { CardEffect, TargetFilter } from '../../../types/effects';
import { isMultiEna } from '../cost/costs';
import { cardStrength } from './cpuCardStrength';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';

/**
 * CPU の**マリガンで戻す札**と**手札上限で捨てる札**（§5.6 `C-4`・2026-09-17）。
 *
 * ■ 規律（§5.6.3）＝ここは「どれを選ぶか」だけ。実行は人間と同じ `applyMulligan`（`mulligan.ts`）／
 *   エンドフェイズの手札上限は人間の `confirmEndDiscard` と同じ規則（捨てた札の「手札からトラッシュに置かれたとき」を収集）。
 *
 * ■ なぜ要るか＝旧実装は CPU が**引き直さず**、**手札上限の処理自体が無かった**（§5.6.1）＝
 *   CPU の手札は無限に増え、エンドフェイズの捨て札で誘発する能力が CPU 側で一度も踏まれていなかった。
 *
 * ■ 方針（決定論・強さではなく経路を踏むための最小線）
 *   - 【ガード】を持つ札は残す（C-2 で CPU がガードするようになったので、手放すと守れない）。
 *   - それ以外は**レベルの高い札から**手放す（序盤に出せない札）。同レベルは手札の後ろから。
 */
const levelOf = (num: string, cardMap: Map<string, CardData>): number => {
  const lv = parseInt(cardOf(cardMap, num)?.Level ?? '');
  return Number.isFinite(lv) ? lv : -1;
};
const isGuard = (num: string, cardMap: Map<string, CardData>): boolean => cardOf(cardMap, num)?.Guard === '1';

/** いまのセンタールリグのレベル（ルリグが無ければ 0）。 */
export function cpuLrigLevelOf(st: PlayerState, cardMap: Map<string, CardData>): number {
  const top = st.field.lrig.at(-1);
  return top ? parseInt(cardOf(cardMap, top)?.Level ?? '', 10) || 0 : 0;
}

/**
 * 🆕2026-12-06（要望 `26dfee4e`）＝**いまのルリグレベルとその次のレベルのシグニを手元に残す加点**（`levelKeep`）。
 * ルリグ Lv1 なら Lv1・2、Lv2 なら Lv2・3、Lv3 なら Lv3・4、Lv4 なら Lv4・5（Lv0 は Lv1 と同じ）。
 * 🔑**エナチャージ・手札上限・【起】のコスト・効果で選ぶ捨て札**の全部がこの1本を通る（2か所に書かない）。
 * ⚠`lrigLevel` を渡さなければ 0（旧挙動）。
 */
export function cpuLevelKeep(num: string, cardMap: Map<string, CardData>, lrigLevel: number | undefined, policy?: CpuPolicy): number {
  if (lrigLevel === undefined) return 0;
  if (cardOf(cardMap, num)?.Type !== 'シグニ') return 0;
  const base = Math.max(lrigLevel, 1);
  const lv = levelOf(num, cardMap);
  return lv === base || lv === base + 1 ? (policy ?? DEFAULT_CPU_POLICY).levelKeep : 0;
}

/**
 * 🆕2026-12-14（CPU観戦の報告 014a8307／5af7b64c）＝**クロスの相方が手札か場にあるシグニを手元に残す加点**（`crossPairKeep`）。
 *   手札どうし＝相方と**両方が次のターンまでに出せる**（レベル ≦ ルリグレベル+1）ときだけ。場の相方＝自分のシグニゾーンの一番上。
 *   🔑同じ名前の札が余っているときは、相方の枚数ぶんだけ残す（手札の前から）＝余りは手放してよい。
 * 🔑`cpuLevelKeep` と同じく、エナチャージ・手札上限・【起】のコスト・効果で選ぶ捨て札の全部がこの1本を通る。
 */
export function cpuCrossKeep(
  num: string, hand: readonly string[], cardMap: Map<string, CardData>, lrigLevel: number | undefined,
  policy?: CpuPolicy, field?: PlayerState['field'],
): number {
  const bonus = (policy ?? DEFAULT_CPU_POLICY).crossPairKeep;
  const me = cardOf(cardMap, num);
  if (bonus <= 0 || lrigLevel === undefined || !cardHasCrossIcon(me)) return 0;
  const soon = (id: string) => levelOf(id, cardMap) <= lrigLevel + 1;
  if (!soon(num)) return 0;
  const isPartner = (id: string) => {
    const c = cardOf(cardMap, id);
    return namesAsCrossPartner(me, c) || namesAsCrossPartner(c, me);
  };
  const partners = hand.filter(id => id !== num && soon(id) && isPartner(id)).length
    + (field?.signi ?? []).filter(z => { const top = z?.at(-1); return !!top && isPartner(top); }).length;
  if (partners === 0) return 0;
  const sameNameBefore = hand.slice(0, Math.max(0, hand.indexOf(num))).filter(id => cardOf(cardMap, id)?.CardName === me?.CardName).length;
  return sameNameBefore < partners ? bonus : 0;
}

/** 「あなたの場に〜がある」の要求（効果元の札ごと）。 */
interface FieldNeed { filter: TargetFilter; minCount: number; excludeSelf: boolean; otherColor: boolean }
/** 札の印刷情報だけで判定できる絞り込み（クロス中・チャームつき等の盤面の状態は手札の札では判定できない＝数えない）。 */
const PRINTED_FILTER_KEYS = new Set(['cardType', 'story', 'cardName', 'cardNames', 'color', 'colorExclude', 'level', 'levelRange', 'hasIcon', 'hasRiseIcon', 'colorNotMatchesSource']);
const fieldNeedMemo = new WeakMap<CardEffect, FieldNeed[]>();
function fieldNeedsOf(e: CardEffect): FieldNeed[] {
  const known = fieldNeedMemo.get(e);
  if (known) return known;
  const out: FieldNeed[] = [];
  const visit = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    const c = o as { type?: string; owner?: string; filter?: TargetFilter; minCount?: number; excludeSelf?: boolean; negate?: boolean };
    if (c.type === 'HAS_CARD_IN_FIELD') {
      const types = ([] as unknown[]).concat(c.filter?.cardType ?? []);
      if (c.owner === 'self' && !c.negate && c.filter && !types.some(t => String(t).includes('ルリグ'))
        && Object.keys(c.filter).every(k => PRINTED_FILTER_KEYS.has(k))) {
        out.push({ filter: c.filter, minCount: c.minCount ?? 1, excludeSelf: !!c.excludeSelf, otherColor: !!(c.filter as Record<string, unknown>).colorNotMatchesSource });
      }
      return;
    }
    Object.values(o).forEach(visit);
  };
  if (e.effectType !== 'LIFE_BURST') visit(e);
  fieldNeedMemo.set(e, out);
  return out;
}

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-15・ユーザー要望「条件を満たすと強くなるカードもうまく使う」）＝
 *   **「あなたの場に〜があるかぎり／ある場合」の札と、その条件を満たす相方を手元に残す加点**（`condPairKeep`）。
 *   - 条件を持つ札＝手札（次のターンまでに出せる）と場の札で条件が揃うなら残す。
 *   - 相方＝まだ条件を満たしていない札が手札か場にあり、相方が必要な枚数しか無いときだけ残す（余っている相方は手放してよい）。
 * 🔴旧＝相方を見るのはクロスだけ＝条件の相方を先にエナへ置き、出した札が弱いままだった。
 */
export function cpuCondKeep(
  num: string, hand: readonly string[], cardMap: Map<string, CardData>, effectsOf: ((id: string) => readonly CardEffect[]) | undefined,
  lrigLevel: number | undefined, policy?: CpuPolicy, field?: PlayerState['field'],
): number {
  const bonus = (policy ?? DEFAULT_CPU_POLICY).condPairKeep;
  if (bonus <= 0 || !effectsOf || lrigLevel === undefined || cardOf(cardMap, num)?.Type !== 'シグニ') return 0;
  const soon = (id: string) => cardOf(cardMap, id)?.Type === 'シグニ' && levelOf(id, cardMap) <= lrigLevel + 1;
  if (!soon(num)) return 0;
  const onField = (field?.signi ?? []).flatMap(z => z?.at(-1) ?? []);
  const inHand = hand.filter(soon);
  const fits = (n: FieldNeed, src: string, id: string) => id !== src && matchesFilter(cardOf(cardMap, id), n.filter)
    && (!n.otherColor || !(cardOf(cardMap, id)?.Color ?? '').split('').some(c => (cardOf(cardMap, src)?.Color ?? '').includes(c)));
  /** 場に出したときの残り必要枚数（自分も数える条件なら自分の1枚を引く）。 */
  const missing = (n: FieldNeed, src: string) => n.minCount - onField.filter(id => fits(n, src, id)).length
    - (!n.excludeSelf && !n.otherColor && matchesFilter(cardOf(cardMap, src), n.filter) ? 1 : 0);
  for (const e of effectsOf(num)) for (const n of fieldNeedsOf(e)) {
    if (inHand.filter(id => fits(n, num, id)).length >= missing(n, num)) return bonus;
  }
  for (const src of [...inHand, ...onField]) {
    if (src === num) continue;
    for (const e of effectsOf(src)) for (const n of fieldNeedsOf(e)) {
      const need = missing(n, src);
      const have = inHand.filter(id => fits(n, src, id));
      if (need > 0 && have.length === need && have.includes(num)) return bonus;
    }
  }
  return 0;
}

/**
 * 手放す優先順（先頭ほど手放す）の添字列。
 * 🆕§5.7 `S-1`＝効果の一覧（`effectsOf`）があれば**強さ（パワー＋効果の点数）の低い札から**手放す。無ければ旧挙動（レベルの高い札から）。
 * 【ガード】は常に最後まで残す。
 */
/**
 * 🆕**手札を手放す順**（弱い札から・【ガード】は最後）＝§5.7 `S-31` ②（2026-09-21）で export した。
 * 🔑**手札上限の捨て札と【起】のコスト支払いで同じ順を使う**（2か所に書かない）。
 */
export function cpuHandDiscardOrder(
  hand: string[], cardMap: Map<string, CardData>, effectsOf?: (id: string) => readonly CardEffect[],
  keepBonus?: (id: string) => number, policy?: CpuPolicy, lrigLevel?: number, field?: PlayerState['field'],
): number[] {
  return discardOrder(hand, cardMap, effectsOf, keepBonus, policy, lrigLevel, field);
}

function discardOrder(
  hand: string[], cardMap: Map<string, CardData>, effectsOf?: (id: string) => readonly CardEffect[], keepBonus?: (id: string) => number,
  policy?: CpuPolicy, lrigLevel?: number, field?: PlayerState['field'],
): number[] {
  const keep = (num: string) => cpuLevelKeep(num, cardMap, lrigLevel, policy) + cpuCrossKeep(num, hand, cardMap, lrigLevel, policy, field)
    + cpuCondKeep(num, hand, cardMap, effectsOf, lrigLevel, policy, field);
  const strength = (num: string) => cardStrength(cardOf(cardMap, num), effectsOf?.(num) ?? [], 'deploy', undefined, policy) + (keepBonus?.(num) ?? 0) + keep(num);
  return hand.map((_, i) => i).sort((a, b) =>
    Number(isGuard(hand[a], cardMap)) - Number(isGuard(hand[b], cardMap))
    || (effectsOf ? strength(hand[a]) - strength(hand[b])
      : (keep(hand[a]) - keep(hand[b])) || levelOf(hand[b], cardMap) - levelOf(hand[a], cardMap))
    || b - a);
}

/**
 * マリガンで戻す手札の添字。
 *
 * 🆕🔴**規則（2026-09-21 ユーザー決定・§5.7 `S-24`）＝「レベル1を優先して持っておきたい」**
 *   - **レベル3以上のシグニ**は常に戻す（【ガード】持ちは除く＝サーバントは Lv3 でも残す）。
 *   - 🆕**手札のレベル1シグニが `mulliganLv1Target` 枚に満たなければ、レベル2のシグニも戻して掘りに行く。**
 *   - **レベル1のシグニ・シグニ以外（スペル等）は戻さない。**
 * 📏**実測（本物のデッキ6つ × 400手札）**＝引き直す 87%→90%／平均の戻し 1.83→2.42枚／
 *   手札のレベル1 1.95→2.10枚／**レベル1が0枚の手札 6.1%→4.1%**。
 *   ⚠**レベル1は山に12枚しかない**ので、全部掘っても平均2.2枚が上限（`mulliganLv1Target` を上げても届かない）。
 * ⚠「戻さない」も正しい選択なので、該当が無ければ空配列（引き直さない）。
 * 🔴旧規則（レベル2を戻さない）は `CPU_POLICIES['legacy-mulligan']`（`mulliganLv1Target: 0`）。
 */
export function pickCpuMulliganIndices(
  hand: string[], cardMap: Map<string, CardData>, keeps?: (id: string) => boolean, policy?: CpuPolicy,
): number[] {
  const isSigni = (num: string) => cardOf(cardMap, num)?.Type === 'シグニ';
  const target = policy?.mulliganLv1Target ?? DEFAULT_CPU_POLICY.mulliganLv1Target;
  // 🔑**「足りているか」は引き直す前の手札で測る**（引いた後は分からない＝掘る判断が消える）。
  const lv1InHand = hand.filter(num => isSigni(num) && levelOf(num, cardMap) === 1).length;
  const minLevel = lv1InHand < target ? 2 : 3;
  return hand.map((num, i) => ({ num, i }))
    // §5.7 `S-2`＝作戦データのキーカード・コンボのパーツは戻さない。
    .filter(({ num }) => isSigni(num) && levelOf(num, cardMap) >= minLevel && !isGuard(num, cardMap) && !keeps?.(num))
    .map(({ i }) => i);
}

/** 手札上限で捨てる手札の添字（ちょうど `count` 枚。`count` が手札を超えるなら全部）。 */
export function pickCpuHandLimitDiscards(
  hand: string[], count: number, cardMap: Map<string, CardData>, effectsOf?: (id: string) => readonly CardEffect[],
  keepBonus?: (id: string) => number, policy?: CpuPolicy, lrigLevel?: number, field?: PlayerState['field'],
): number[] {
  if (count <= 0) return [];
  return discardOrder(hand, cardMap, effectsOf, keepBonus, policy, lrigLevel, field).slice(0, count).sort((a, b) => a - b);
}

/**
 * 🆕§5.7 `S-26`＝エナチャージの「どれを置くか」に要る**ターンをまたいだ情報**。
 * ⚠**省略できる**＝渡さなければ `S-1` のときの挙動（強さだけ）に戻る。
 */
export interface CpuChargeCtx {
  /**
   * 🔴**次のグロウでまだ足りない色**（`cpuGrowReserve.growShortColors`）＝**この色の札はエナへ置きに行く**。
   * 実測（2026-09-21）＝グロウ機会 214 のうち 15（7%）が払えず、**うち7件は色の問題**。
   */
  needColors?: readonly string[];
  /**
   * 🔴**空いているシグニゾーンの数**＝**いま出せる札が足りているか**を測るのに要る。
   * 実測＝ターン1（ルリグ Lv0〜1）でレベル1のシグニをエナへ置いた結果、
   * **MAIN で空きゾーンがあるのに出せる札が手札に無い盤面が 22/98（22%）**（ケトッシー軸）。
   */
  emptyZones?: number;
  /** 🆕2026-12-14＝自分の場（クロスの相方が場にいる札を残す＝`cpuCrossKeep`）。 */
  field?: PlayerState['field'];
  /** 🆕2026-12-19＝エナに置くとこのターンに出せるシグニの数が減る札／限定で出せない札（`cpuMoves.cpuChargeDeployInfo`）。 */
  deploy?: { needed: ReadonlySet<string>; useless: ReadonlySet<string> };
}

/**
 * 🆕2026-09-26＝**スペルをエナへ置かない加点**（`chargeSpellKeep`）。
 * 🔑**手札どうしの比較（`pickCpuEnergyChargeIndex`）と、手札 vs 場のシグニの比較（`pickCpuEnergyCharge`）で同じ1本を使う**
 *   （片方だけに足すと「手札の中では残すのに、場のシグニとの比較では安く見える」ずれが出る）。
 */
export function spellChargeKeep(card: CardData | undefined, policy?: CpuPolicy): number {
  return (card?.Type ?? '').startsWith('スペル') ? (policy ?? DEFAULT_CPU_POLICY).chargeSpellKeep : 0;
}

/**
 * 🆕2026-12-19（CPU観戦の報告 `bccce011`）＝**無色で【マルチエナ】を持たない札をエナへ置かない加点**（`chargeColorlessKeep`）。
 * エナに置いても《無》しか払えない＝色のコストが払えなくなる。手札どうしと、手札 vs 場のシグニの比較で同じ1本を使う。
 */
export function colorlessChargeKeep(card: CardData | undefined, policy?: CpuPolicy): number {
  return card?.Color === '無' && !isMultiEna(card.CardNum, [card]) ? (policy ?? DEFAULT_CPU_POLICY).chargeColorlessKeep : 0;
}

/**
 * 🆕§5.7 `S-1`／`S-26`＝**エナチャージする手札**の添字（【ガード】は最後）。
 *
 * ■ キープ値＝**強さ（パワー＋効果の点数）**に、**ターンをまたいだ3つの補正**を足したもの。低いものからエナへ置く。
 *   ① **当分出せない**（レベル ≧ ルリグレベル＋2）＝`chargeFarLevelScale` 倍に割り引く（旧実装の 0.6）。
 *   ② 🆕**いま出せる札が足りない**（レベル ≦ ルリグレベルのシグニが空きゾーン数以下）＝`chargeKeepPlayable` を加点して温存する。
 *      🔑**終盤にレベル1を置くのは正しい**（実測＝`Lv1-ルリグLv4` は5回＝ただ弱い札）＝**ルリグレベル相対**で決める。
 *   ③ 🆕**次のグロウに要る色**を持つ札＝`chargeGrowColor` を減点して**エナへ置きに行く**。
 *   ④ 🆕**スペル**＝`chargeSpellKeep` を加点して**手札に残す**（2026-09-26 ユーザー指摘＝パワーが無いので真っ先にエナへ行っていた。
 *      エナに置いたスペルはほとんど再利用できない）。
 * ■ 🔑**②と③は逆を向くことがある**（要る色の札が、いま出せる唯一の札）＝**数値の大小で決める**（既定は同額＝引き分けなら①の割引と強さで決まる）。
 * @returns 手札が空なら -1
 */
export function pickCpuEnergyChargeIndex(
  hand: string[], cardMap: Map<string, CardData>, effectsOf: (id: string) => readonly CardEffect[], lrigLevel: number,
  keepBonus?: (id: string) => number, policy?: CpuPolicy, charge?: CpuChargeCtx,
): number {
  if (hand.length === 0) return -1;
  const W = policy ?? DEFAULT_CPU_POLICY;
  const isSigni = (num: string) => cardOf(cardMap, num)?.Type === 'シグニ';
  /** いま出せるシグニ（レベル ≦ ルリグレベル）。⚠**リミットは見ない**（見るならコストの判定ごと要る＝ここでは枚数の目安）。 */
  const playableNow = (num: string) => isSigni(num) && levelOf(num, cardMap) <= lrigLevel;
  const playableCount = hand.filter(playableNow).length;
  // 🔴**「足りない」の定義**＝空きゾーンを埋めるぶんに余りが無い（1枚も余らない）。
  //   ⚠`emptyZones` を渡さなければこの補正は効かない（旧挙動）。
  const scarce = charge?.emptyZones !== undefined && playableCount <= charge.emptyZones;
  const needColors = new Set(charge?.needColors ?? []);
  const keepValue = (num: string) => {
    const card = cardOf(cardMap, num);
    const base = cardStrength(card, effectsOf(num), 'deploy', undefined, policy);
    // 🆕2026-12-19（報告 6f8a8605）＝限定で場に出せないシグニは手元に残す理由がない（`chargeDeployKeep`）。
    if (W.chargeDeployKeep > 0 && charge?.deploy?.useless.has(num)) {
      return base * W.chargeFarLevelScale - (card?.Color && needColors.has(card.Color) ? W.chargeGrowColor : 0)
        + colorlessChargeKeep(card, policy) + (keepBonus?.(num) ?? 0);
    }
    // ① 当分出せない札は割り引く（エナへ回しやすくする）。
    let v = isSigni(num) && levelOf(num, cardMap) >= lrigLevel + 2 ? base * W.chargeFarLevelScale : base;
    // ② いま出せる札が足りないなら温存する。
    if (scarce && playableNow(num)) v += W.chargeKeepPlayable;
    // ②' 🆕2026-12-19（報告 761c08af）＝置くとこのターンに出せるシグニの数が減る札は残す。
    if (charge?.deploy?.needed.has(num)) v += W.chargeDeployKeep;
    // ③ 次のグロウに要る色なら置きに行く。⚠シグニ以外（スペル等）も色を持つので対象にする。
    if (card?.Color && needColors.has(card.Color)) v -= W.chargeGrowColor;
    // ④ スペルは手札に残す（`chargeSpellKeep`）。
    v += spellChargeKeep(card, policy);
    // ④' 無色で【マルチエナ】を持たない札は残す（`chargeColorlessKeep`）。
    v += colorlessChargeKeep(card, policy);
    // ⑤ 🆕2026-12-06（要望 26dfee4e）＝いまのルリグレベルと次のレベルのシグニは残す（`levelKeep`）。
    v += cpuLevelKeep(num, cardMap, lrigLevel, policy);
    // ⑥ 🆕2026-12-14（報告 014a8307）＝クロスの相方が手札か場にあるシグニは残す（`crossPairKeep`）。
    v += cpuCrossKeep(num, hand, cardMap, lrigLevel, policy, charge?.field);
    // ⑦ 🆕2026-12-25（CP-15）＝「場に〜があるかぎり」の札と相方は残す（`condPairKeep`）。
    v += cpuCondKeep(num, hand, cardMap, effectsOf, lrigLevel, policy, charge?.field);
    // §5.7 `S-2`＝作戦データのキーカード・コンボのパーツは残す（加点）。
    return v + (keepBonus?.(num) ?? 0);
  };
  const order = hand.map((_, i) => i).sort((a, b) =>
    Number(isGuard(hand[a], cardMap)) - Number(isGuard(hand[b], cardMap))
    || keepValue(hand[a]) - keepValue(hand[b])
    || a - b);
  // 🆕2026-12-29（報告 79764cd0「スペルをチャージするより、レベル4のシグニをチャージした方がいい」）＝スペルを置く番なら、
  //   3レベル以上先のシグニ（出せるのは何ターンも後＝それまでに引き直せる）を先に置く。スペルはこのあとすぐ使える。
  //   ⚠次のグロウに要る色をスペルだけが持つなら、色が先。作戦データで残す札（`keepBonus`）は置かない。
  if (W.chargeFarOverSpell > 0 && (cardOf(cardMap, hand[order[0]])?.Type ?? '').startsWith('スペル')) {
    const supplies = (num: string) => needColors.has(cardOf(cardMap, num)?.Color ?? '');
    const far = order.find(i => isSigni(hand[i]) && levelOf(hand[i], cardMap) >= lrigLevel + 3 && !isGuard(hand[i], cardMap)
      && !((keepBonus?.(hand[i]) ?? 0) > 0) && (supplies(hand[i]) || !supplies(hand[order[0]])));
    if (far !== undefined) return far;
  }
  return order[0];
}

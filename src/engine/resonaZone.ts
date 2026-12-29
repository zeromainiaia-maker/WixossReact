import type { BattleStateRow, CardData, PlayerState } from '../types';
import { isPieceType } from '../utils/cardType';
import type { CardEffect, StubAction } from '../types/effects';
import { pairedFaceOf } from '../utils/deckBuildLimits';

/**
 * 🆕2026-11-30＝**両面レゾナ**（`WX13-005`／`WX13-006`／`WX14-006`／`PR-470`＝表と裏が1枚のカード）は、
 * **もう片方の面がルリグデッキに無い（＝場などに出ている）なら、この面は出せない**。
 * 🔴旧＝表と裏を別々のカードとして扱っていた＝表が場にいても裏をスペルカットインで出せ、
 *   WX13-007 の「＜宇宙＞のレゾナを好きな枚数」では表と裏を同時に出せた（1枚のカードが場に2体）。
 * ⚠出現条件で出す道（`resonaSummon.ts`）と効果で出す道（`SUMMON_RESONA_FROM_LRIG_DECK`）の両方がこれを通る。
 * ⚠`PR-470A` の「このシグニをルリグデッキに戻し、《紗倉ひびき》を場に出す」は表を戻してから裏を出す＝通る。
 */
export function pairedFaceBlocksSummon(state: PlayerState, cardNum: string): boolean {
  const partner = pairedFaceOf(cardNum.split('#')[0]);
  if (!partner) return false;
  return !(state.lrig_deck ?? []).some(n => n.split('#')[0] === partner);
}

/**
 * レゾナが**シグニゾーンを離れるときの行き先**（§5.6 `C-9`・台帳 [RULES.md](../../docs/RULES.md) `R-45`）。
 *
 * 公式ルール（JP-085／JP-094）＝**レゾナがルリグデッキ・ルリグトラッシュ・シグニゾーン以外のゾーンへ
 * 置かれる場合、代わりにルリグデッキに戻る**。⇒ これは**カード効果ではなくルール処理**なので、
 * 「代わりにルリグトラッシュに置かれる」と印刷された5枚（`BANISH_TO_LRIG_TRASH_INSTEAD`）**以外の
 * 全レゾナ**に掛かる。
 *
 * 🔴**2026-09-17 の棚卸しで発見した不一致**＝実装はこの規則をどこにも持っておらず、
 *   **レゾナはバニッシュされるとエナゾーンへ行っていた**（live 実測＝Type が `レゾナ` の46枚のうち
 *   宣言を持つ5枚を除く41枚）。結果は二重に壊れる＝①相手にエナを1枚献上する
 *   ②レゾナが**ルリグデッキへ戻らないので二度と出せない**（`resonaSummon.ts` は `lrig_deck` から出す）。
 *
 * 🆕**クラフトは「場を離れる場合ゲームから取り除かれる」**（2026-09-17 ユーザー裁定・RULES.md `R-45b`）＝
 *   `シグニ/レゾナクラフト`（live 10枚）は**ルリグデッキへ戻さず除外**する。⚠戻すとルリグデッキに溜まって
 *   **同じクラフトを何度でも出し直せる**（レゾナ規則をそのまま当てると必ずこちら側に倒れる）。
 *
 * @returns `'lrig_deck'` / `'lrig_trash'` / `'exile'`＝規則がこのカードの行き先を決める
 *          （呼び出し側は他の置換より優先する）。`null`＝レゾナでもクラフトでもない＝通常の行き先（エナ等）。
 */
export function resonaLeaveDestination(
  num: string,
  cardMap: Map<string, CardData>,
  effectsMap?: Map<string, CardEffect[]>,
  /**
   * 🆕2026-12-05（レガシーのレゾナ確認）＝離れ方。印刷の置換「このシグニが**バニッシュされる場合**、ルリグデッキに戻る代わりに
   * ルリグトラッシュに置かれる」（`BANISH_TO_LRIG_TRASH_INSTEAD`・5枚）は**バニッシュのときだけ**・**能力を失っていないときだけ**効く。
   * 🔴旧＝離れ方を問わず（手札へ戻す・トラッシュに置く・リミット超過）ルリグトラッシュへ行き、能力を失っていても効いていた。
   */
  leave?: { banish?: boolean; abilitiesRemoved?: readonly string[] },
): 'lrig_deck' | 'lrig_trash' | 'exile' | null {
  if (!num) return null;
  const hash = num.indexOf('#');
  const base = hash > 0 ? num.slice(0, hash) : num;
  const card = cardMap.get(num) ?? cardMap.get(base);
  // ⚠**クラフトを先に見る**＝`シグニ/レゾナクラフト` は「レゾナ」を含むので、後に置くとレゾナ規則に食われる。
  if ((card?.Type ?? '').includes('クラフト')) return 'exile';
  // 🆕§5.3 `O-550`＝両面カードの裏のシグニ（《レゾネーター》＝`PR-K065B`）は表の【起】で「レゾナとして」場に出て、
  //   「それが場を離れる場合、代わりにルリグトラッシュに置かれる」。ルリグデッキに入る面なので手札・トラッシュ等にも居られない。
  if (card?.Type === 'シグニ' && pairedFaceOf(base)) return 'lrig_trash';
  if (card?.Type !== 'レゾナ') return null;
  // ⚠**効果は2経路から来る**＝`cardMap` に畳み込まれた `effects`（engine の走査が使う形）と
  //   `effectsMap`（BattleScreen が別に持つ形）。片方だけ見ると宣言持ちの5枚が経路によって取りこぼれる。
  const effects = [
    ...(card.effects ?? []),
    ...(effectsMap?.get(num) ?? effectsMap?.get(base) ?? []),
  ];
  if (!leave?.banish || leave.abilitiesRemoved?.includes(num)) return 'lrig_deck';
  const toLrigTrash = effects.some(effect =>
    effect.effectType === 'CONTINUOUS'
    && effect.action.type === 'STUB'
    && (effect.action as StubAction).id === 'BANISH_TO_LRIG_TRASH_INSTEAD');
  return toLrigTrash ? 'lrig_trash' : 'lrig_deck';
}

/**
 * 🆕**レゾナ／クラフトが「居てはいけない領域」に居たら規則の行き先へ戻す**
 * （§5.6 `C-9` `R-45`／`R-45b`・2026-09-17 ユーザー裁定）。
 *
 * 🔑**裁定**＝「**ルリグトラッシュに行くと明示されている場合以外、レゾナが場を離れるときは必ずルリグデッキに戻る。
 *   手札やトラッシュには行かない。**」⇒ レゾナが手札・トラッシュ・デッキ・エナゾーンに居る盤面は**存在しない**。
 *
 * 🔴**なぜ「行き先ごとに直す」ではなく「後から正す」形なのか**＝場を離れる書き込みは
 *   `removeFromField` の呼び出し**約70箇所**に散っており（手札へ／トラッシュへ／デッキへ／エナへ）、
 *   1つずつ直すと**必ず取りこぼす**（バニッシュ経路だけ直した第394バッチの続きがこれ）。
 *   ⇒ **`done()`（engine の全アクションの終端・1箇所）**でまとめて正す＝新しい経路が増えても自動で掛かる。
 *   ⚠SEQUENCE の**途中の done でも掛かる**ので、「手札に戻してから手札を捨てる」型の連鎖でも
 *     レゾナが手札に居る瞬間が生まれない。
 *
 * ⚠**`lrig_deck` / `lrig_trash` は走査しない**＝どちらも正しい置き場（効果が明示して置いた分を戻さない）。
 * ⚠**`excluded`（ゲームから除外）も走査しない**＝除外からカードを引き戻さない（クラフトの行き先でもある）。
 * ⚠**場（`field.signi`）は当然対象外**＝出ているレゾナを回収しない。
 */
const RESONA_ILLEGAL_ZONES = ['hand', 'trash', 'deck', 'energy'] as const;

/**
 * クラフト（＝カードとして扱わないもの）か。「**カード**１枚を選ぶ」効果では選べず、「カードがN枚」にも数えない
 * （公式Q&A《フェゾーネマジック・ホワイト》・公式用語集「クラフト」）。⚠「シグニ」「アーツ」を選ぶ効果では選べる。
 */
export function isCraftNum(num: string, cardMap: Map<string, CardData>): boolean {
  const h = num.indexOf('#');
  return ((cardMap.get(num) ?? cardMap.get(h > 0 ? num.slice(0, h) : num))?.Type ?? '').includes('クラフト');
}
/**
 * 使い終わったら（ルリグトラッシュではなく）ゲームから除外されるカードか＝ピースとクラフト。
 * 🆕2026-12-28（ユーザー決定・公式FAQ `WXDi-P04-053`「ピースは使用後はゲームから除外されます。ルリグトラッシュには置かれません」・RULES `R-50`）。
 */
export function isExiledAfterUse(num: string, cardMap: Map<string, CardData>): boolean {
  const h = num.indexOf('#');
  return isCraftNum(num, cardMap) || isPieceType((cardMap.get(num) ?? cardMap.get(h > 0 ? num.slice(0, h) : num))?.Type);
}
/** ルリグデッキの中の「カード」（クラフトを除く）。 */
export const lrigDeckCardsOf = (state: PlayerState, cardMap: Map<string, CardData>): string[] =>
  (state.lrig_deck ?? []).filter(n => !isCraftNum(n, cardMap));

export function enforceResonaZoneRule(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap?: Map<string, CardEffect[]>,
  /** シグニ（レゾナ・シグニのクラフト）だけを戻す＝使用中のアーツ・スペルのクラフトには触らない（`settleSigniZones`）。 */
  signiOnly = false,
): PlayerState {
  let moved = false;
  // 🔴2026-12-23（公式FAQ `WX19-002`）＝場で別のシグニになっていたレゾナ（《サーバント　ＺＥＲＯ》ほか）は、場を離れたら**元のレゾナに戻り**ルリグデッキへ。
  //   旧＝解決中の `cardMap` が場での姿のままなのでエナに残っていた（逆に、レゾナのコピーになっていたふつうのシグニはルリグデッキへ行っていた）。
  //   ⚠「すべての領域にある」変身規則が掛かっている名前だけは、場の外でも変身後のまま。
  const allZoneNames = new Set([...(state.name_identity_rules ?? []), ...(state.name_identity_rules_this_turn ?? [])]
    .filter(r => r.zones === 'all').map(r => r.cardName));
  const outOfFieldNum = (num: string): string => {
    const base = num.split('#')[0];
    const printed = cardMap.get(base);
    return printed && /シグニ|レゾナ/.test(printed.Type) && !allZoneNames.has(printed.CardName) ? base : num;
  };
  const toLrigDeck: string[] = [];
  const toLrigTrash: string[] = [];
  const toExcluded: string[] = [];
  const next: Record<string, string[]> = {};
  for (const zone of RESONA_ILLEGAL_ZONES) {
    const cards = state[zone];
    if (!cards?.length) continue;
    const kept: string[] = [];
    for (const num of cards) {
      const real = outOfFieldNum(num);
      const dest = signiOnly && !/シグニ|レゾナ/.test((cardMap.get(real) ?? cardMap.get(real.split('#')[0]))?.Type ?? '') ? null
        : resonaLeaveDestination(real, cardMap, effectsMap);
      if (dest === 'lrig_deck') { toLrigDeck.push(num); moved = true; continue; }
      if (dest === 'lrig_trash') { toLrigTrash.push(num); moved = true; continue; }
      if (dest === 'exile') { toExcluded.push(num); moved = true; continue; }
      kept.push(num);
    }
    if (kept.length !== cards.length) next[zone] = kept;
  }
  // 🔴2026-12-21（公式用語集「クラフト」）＝クラフトはルリグデッキとチェックゾーン（と場）にしか居られない＝**アーツ・ピース・スペルの
  //   クラフトも、ルリグトラッシュほかへ置かれる代わりに除外**される（旧＝シグニだけ見ており、使ったあとのアーツ／クラフトがルリグトラッシュに残った）。
  if (!signiOnly) for (const zone of ['lrig_trash', ...RESONA_ILLEGAL_ZONES] as const) {
    const cards = next[zone] ?? state[zone] ?? [];
    const crafts = cards.filter(n => isCraftNum(outOfFieldNum(n), cardMap));
    if (!crafts.length) continue;
    next[zone] = cards.filter(n => !crafts.includes(n));
    toExcluded.push(...crafts);
    moved = true;
  }
  if (!moved) return state;
  return {
    ...state,
    ...next,
    lrig_deck: toLrigDeck.length ? [...state.lrig_deck, ...toLrigDeck] : state.lrig_deck,
    lrig_trash: toLrigTrash.length ? [...(next.lrig_trash ?? state.lrig_trash), ...toLrigTrash] : (next.lrig_trash ?? state.lrig_trash),
    excluded: toExcluded.length ? [...(state.excluded ?? []), ...toExcluded] : state.excluded,
  };
}

/**
 * 🆕2026-12-30（報告 `7d166a5c`・公式FAQ `WX10-024`「エナゾーンに置かれる代わりにルリグデッキに戻ります」）＝
 * **効果の解決以外（エナチャージ・リムーブ・コスト・出現条件・ターン終了時）で動いたレゾナ／シグニのクラフトを戻す**。
 * 🔴旧＝戻すのは効果の解決・バトル・一部のルール処理の終わりだけ＝エナチャージしたレゾナはエナに残り、支払いにも使えた。
 *
 * - 誘発を集める処理は、**集める前に**これを通す（戻った札は「エナに置かれた」「トラッシュに置かれた」ではない）。
 * - それ以外の書き込みは、盤面を書く口（`useBattleSync`／`createHeadlessMatch`）が `settleSigniZonesPatch` で必ず通す。
 */
export function settleSigniZones(state: PlayerState, cardMap: Map<string, CardData>): PlayerState {
  return enforceResonaZoneRule(state, cardMap, undefined, true);
}

/** 盤面の書き込み（両者の state）に上の1本を通す。変わらなければ同じパッチを返す。 */
export function settleSigniZonesPatch(patch: Partial<BattleStateRow>, cardMap: Map<string, CardData>): Partial<BattleStateRow> {
  const host = patch.host_state && settleSigniZones(patch.host_state, cardMap);
  const guest = patch.guest_state && settleSigniZones(patch.guest_state, cardMap);
  if (host === patch.host_state && guest === patch.guest_state) return patch;
  return { ...patch, ...(host ? { host_state: host } : {}), ...(guest ? { guest_state: guest } : {}) };
}

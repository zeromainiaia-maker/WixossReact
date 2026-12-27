// 🆕2026-12-23（`O-608`）＝**領域で決まる色とクラスを、効果の途中でも見直す。**
//
// 《黒点の巫女　タマヨリヒメ》（エナゾーン以外は黒）・《サーバント　∞》（指定した領域は色とクラスを失う）などがいると、
// 同じカードでも領域によって色が違う。カード表は効果の解決が始まる前の盤面で作るので、解決の途中で動いたカードは古い色のままだった。
//
// 基準は公式FAQ `WX14-032`：
//   ・公開領域から動かしたカードを「この方法で〜したカード」「それ」と参照する＝**動かす前**の状態
//   ・非公開領域から動かしたカードを参照する＝**動かした後**の状態
//   ・動いた先の領域から選び直す＝いまの領域の状態
// ⇒ カード表は処理の1段ごとにいまの領域で作り直し、公開領域から動いたカードの前の状態だけを `PlayerState.moved_card_refs` に残す。
//
// 🔑色を変えるカードがいない盤面では `zoneColors.active` が偽＝何もしない。
import type { CardData, PlayerState } from '../types';
import { fieldSigniStacks } from './cheerZoneView';

export interface ZoneColorFn {
  (owner: PlayerState, other: PlayerState, ownerTurn: boolean): Map<string, CardData>;
  /** その盤面に色を変えるカード・状態があるか（無ければ計算も記録もしない）。 */
  active(owner: PlayerState, other: PlayerState): boolean;
}
export interface ZoneColoredMap extends Map<string, CardData> {
  /** 渡した盤面で色とクラスを計算し直す（`buildBattleCardMap` が付ける）。 */
  zoneColors?: ZoneColorFn;
  /** この表の色を計算した盤面。 */
  coloredFor?: readonly [PlayerState, PlayerState];
  /**
   * 🆕2026-12-26（公式FAQ `WX04-046`・`WX07-033`）＝**持ち主が自分で場からトラッシュに置けないシグニ**（個体番号）。
   * 止まるのは、リムーブ・「：」の左のコスト・レゾナの出現条件・アタック制限の解除コスト。
   * 《コードアート　Ａ・Ｃ・Ｇ》は「カードの効果を除き」＝効果で置くのは可。《羅星　アルファード》は効果でも不可（engine の `ownSelfTrashPreventNums`）。
   */
  selfTrashBanned?: ReadonlySet<string>;
}
/** 持ち主がコストやリムーブで場からトラッシュに置けないシグニか（カード表に載せた集合を読む）。 */
export const isSelfTrashBanned = (cardMap: Map<string, CardData>, id: string | undefined): boolean =>
  !!id && ((cardMap as ZoneColoredMap).selfTrashBanned?.has(id) ?? false);
type RefState = Pick<PlayerState, 'moved_card_refs'> | undefined;
const baseNum = (id: string): string => id.split('#')[0];

const HIDDEN = ['deck', 'hand', 'life_cloth', 'lrig_deck'] as const;
const PUBLIC = ['energy', 'trash', 'lrig_trash', 'excluded'] as const;
const WATCHED = [...HIDDEN, ...PUBLIC, 'field', 'declared_class_zones', 'signi_color_overrides', 'signi_extra_colors_this_turn', 'signi_extra_colors_until_opp_turn', 'abilities_removed'] as const;
const sameZones = (a: PlayerState, b: PlayerState): boolean => a === b || WATCHED.every(k => a[k] === b[k]);

function publicPlaces(st: PlayerState): Map<string, string> {
  const out = new Map<string, string>();
  for (const z of PUBLIC) for (const n of st[z] ?? []) out.set(n, z);
  for (const s of fieldSigniStacks(st)) for (const n of s ?? []) out.set(n, 'signi');
  for (const s of [st.field.lrig, st.field.assist_lrig_l, st.field.assist_lrig_r]) for (const n of s ?? []) out.set(n, 'lrig');
  return out;
}

/** 前後の盤面を比べ、公開領域から動いたカードの「動く前の色とクラス」を残す（非公開領域から動いたカードの古い記録は消す）。 */
export function recordMovedCardRefs(before: PlayerState, after: PlayerState, cardMap: Map<string, CardData>): PlayerState {
  if (sameZones(before, after)) return after;
  const was = publicPlaces(before), now = publicPlaces(after);
  const refs = { ...(after.moved_card_refs ?? {}) };
  let changed = false;
  for (const [n, z] of was) {
    if (now.get(n) === z) continue;
    const written = refs[n];
    if (written && written !== before.moved_card_refs?.[n]) continue;   // この書き込みの中で記録済み
    const c = cardMap.get(n);
    if (!c) continue;
    refs[n] = { Color: c.Color, CardClass: c.CardClass };
    changed = true;
  }
  for (const n of Object.keys(refs)) {
    if (was.has(n) || !now.has(n) || refs[n] !== before.moved_card_refs?.[n]) continue;
    delete refs[n];
    changed = true;
  }
  return changed ? { ...after, moved_card_refs: Object.keys(refs).length > 0 ? refs : undefined } : after;
}

/** いまの盤面の領域に合わせて、カード表の色とクラスを作り直す（レベルなど、ほかの上書きはそのまま）。 */
export function refreshZoneColors<T extends { ownerState: PlayerState; otherState: PlayerState; cardMap: Map<string, CardData>; isOwnerTurn?: boolean }>(ctx: T): T {
  const cur = ctx.cardMap as ZoneColoredMap;
  if (!cur.zoneColors) return ctx;
  const [a, b] = cur.coloredFor ?? [];
  if (a && b && ((sameZones(a, ctx.ownerState) && sameZones(b, ctx.otherState)) || (sameZones(a, ctx.otherState) && sameZones(b, ctx.ownerState)))) return ctx;
  if (!cur.zoneColors.active(ctx.ownerState, ctx.otherState) && !(a && b && cur.zoneColors.active(a, b))) return ctx;
  const fresh = cur.zoneColors(ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true);
  const next = new (cur.constructor as new (src: Map<string, CardData>) => ZoneColoredMap)(cur);
  for (const id of new Set([...cur.keys(), ...fresh.keys()])) {
    if (!id.includes('#')) continue;
    const f = fresh.get(id), c = cur.get(id);
    if (f && c && (f.Color !== c.Color || f.CardClass !== c.CardClass)) next.set(id, { ...c, Color: f.Color, CardClass: f.CardClass });
  }
  next.coloredFor = [ctx.ownerState, ctx.otherState];
  return { ...ctx, cardMap: next };
}

/** 「この方法で〜したカード」「それ」を見るときのカード表＝公開領域から動いたカードは動く前の色とクラスにする。 */
export function movedRefCardMap(cardMap: Map<string, CardData>, nums: readonly string[] | undefined, a: RefState, b?: RefState): Map<string, CardData> {
  if (!nums?.length || (!a?.moved_card_refs && !b?.moved_card_refs)) return cardMap;
  const refs = { ...(b?.moved_card_refs ?? {}), ...(a?.moved_card_refs ?? {}) };
  let out = cardMap;
  for (const n of nums) {
    // コストの記録は番号だけのことがある＝同じ番号の、いちばん新しい記録を使う。
    const ref = refs[n] ?? (n.includes('#') ? undefined : Object.entries(refs).filter(([k]) => baseNum(k) === n).at(-1)?.[1]);
    const card = cardMap.get(n) ?? cardMap.get(baseNum(n));
    if (!ref || !card || (card.Color === ref.Color && card.CardClass === ref.CardClass && (ref.Level === undefined || (card.Level === ref.Level && !card.levelAliases?.length && !ref.levelAliases?.length)))) continue;
    if (out === cardMap) out = new (cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>)(cardMap);
    out.set(n, { ...card, ...ref });
  }
  return out;
}

/** 処理の前後で動いたカードの色を残す盤面か。 */
export const zoneColorsActive = (cardMap: Map<string, CardData>, a: PlayerState, b: PlayerState): boolean =>
  (cardMap as ZoneColoredMap).zoneColors?.active(a, b) ?? false;

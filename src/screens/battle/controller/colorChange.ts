// 🆕2026-12-23＝**色の変化を1か所で当てる**（個体ごとの色の唯一の funnel＝`buildBattleCardMap` から呼ぶ）。
//
// 🔴旧＝効果ごとに届く先がばらばらだった：
//   ・《黒点の巫女　タマヨリヒメ》（WX05-005）＝場のシグニに黒を**足す**だけ（元の色が残り、手札・デッキ・トラッシュには届かない）
//   ・《黒鍵の巫女　タマヨリヒメ》（WXK07-005）＝効果元を場のシグニからしか探さず、キーである自分を見つけられない（恒久 no-op）
//   ・「色を失う／〜色になる」（`signi_color_overrides`）＝**書くだけで誰も読まない**（5効果が恒久 no-op）
//   ・「すべての領域で色を失う」＝エナの支払いにしか届かない／「追加で色を得る」＝対象選択にしか届かない（条件・常時効果は元の色）
// 🔑カード表の `Color` を書き換えれば、対象・条件・耐性・常時効果・表示が同じ色を見る。
//
// 公式FAQ：WX05-005「黒色として上書きされ、本来持っていた色は失われる」／WX08-005「後から適用される能力が上書きする」
//   （順番は `PlayerState.color_change_seq`）／どちらも《コンテンポラ》（効果を受けない）で場のシグニは防げる。
import { activeKeyAbilitySources, checkActiveCondition, collectAllColorSigniForField, collectContinuousAbilitiesRemovedSigni, collectEffectImmuneSigni, collectFieldEnergySigniColorGains, collectFieldSigniExtraColors } from '../../../engine/effectEngine';
import { centerLrigAbilitiesLost, enteredAt, perCardLossOf } from '../../../engine/abilityStamps';
import { isTrashImmuneByOpponent, matchesFilter } from '../../../engine/execUtils';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { acceCardsAt } from '../../../utils/acce';
import { ALL_SIGNI_CLASSES, signiClassesOf } from '../../../engine/cardClasses';
import { acAll } from '../../../engine/effectConditions';
import { buildEffectsMap } from '../../../data/effectParser';
import type { BattleStateRow, CardData, PlayerState } from '../../../types';
import type { CardEffect, StubAction } from '../../../types/effects';
import { recordMovedCardRefs, type ZoneColorFn, type ZoneColoredMap } from '../../../engine/zoneColors';
import { ENA_MULTI_CARDS, enaMultiGrantKeys, enaMultiOverrides } from '../../../engine/enaMulti';
import { InstanceMap } from '../battleUtils';

const COLORS = ['白', '赤', '青', '緑', '黒'] as const;
const baseNum = (id: string): string => id.split('#')[0];
const isSigni = (c: CardData | undefined): boolean => !!c && (c.Type.includes('シグニ') || c.Type.includes('レゾナ'));
const isLrig = (c: CardData | undefined): boolean => !!c && c.Type.includes('ルリグ');
const addColors = (color: string | undefined, add: readonly string[]): string => {
  const now = [...(color ?? '')].filter(c => (COLORS as readonly string[]).includes(c));
  for (const c of add) if (!now.includes(c)) now.push(c);
  return now.length > 0 ? now.join('') : '無';
};

/** 場にいる間、色を変える宣言（`STUB` の id）。 */
export const COLOR_SOURCE_STUBS = [
  'CHANGE_ALL_SIGNI_COLOR_TO_BLACK', 'CARDS_OUTSIDE_ENERGY_BECOME_WHITE', 'ALL_CARDS_COLOR_CHANGE_BLACK',
  'CENTER_LRIG_COLOR_CHANGE_BLACK', 'LRIG_LIMIT_UP_AND_COLOR_GAIN', 'OPP_TRASH_LOSE_COLOR_AND_CLASS',
] as const;

/** 場にいる間、色を**足す**宣言（`COLOR_INHERIT` だけは STUB ではなくアクション型）。 */
export const COLOR_GAIN_STUBS = [
  'ALL_COLOR', 'ACCE_SIGNI_ALL_COLOR', 'GAIN_LRIG_COLOR', 'INHERIT_UNDER_SIGNI_COLOR', 'FIELD_ENERGY_SIGNI_GAIN_COLOR', 'ENERGY_NON_COLORLESS_ALL_COLORS',
  /** 色ではなくクラス＝「このシグニはすべてのクラスを持つ」。同じ仕組み（順番・能力喪失・効果の途中の作り直し）に乗せる。 */ 'ALL_CLASS', 'GRANT_SIGNI_CLASS',
] as const;

/**
 * 場に出た順を記録するカード（上の宣言を持つカード）。書き込みの後処理はカード表を持たないので番号で持つ。
 * ⚠live JSON の宣言と一致することを golden が検査する＝カードを足したらここにも足す。
 */
export const COLOR_SOURCE_CARDS: ReadonlySet<string> = new Set([
  'WX05-005', 'WX08-005', 'WX22-014', 'WXK03-006', 'WXK07-005', 'WXK11-026',
  // 「色を得る」
  'WX11-032', 'WX14-017', 'WX22-025', 'WX22-043', 'WXEX2-81', 'WXDi-P06-040', 'WXDi-P12-010', 'WXDi-P16-058', 'WXK05-029',
  // 「すべてのクラスを持つ」
  'WX21-021',
  // 「＜X＞を持つ」
  'WX21-Re03',
]);

/** そのプレイヤーの「色の変化」の発生源の鍵（場の発生源＝個体番号／1回きりの変化＝`o:`・`x:` ＋個体番号）。 */
function colorSourceKeys(st: PlayerState): string[] {
  const all = [
    ...fieldSigniStacks(st).map(s => s?.at(-1)), st.field.lrig?.at(-1), st.field.key_piece, ...(st.field.key_piece_extra ?? []),
    ...(st.field.signi_acce ?? []).flat(),
  ].filter((n): n is string => typeof n === 'string');
  const isOneOf = (set: ReadonlySet<string>) => (n: string): boolean =>
    set.has(st.card_identity_overrides_this_turn?.[n] ?? st.card_identity_overrides?.[n] ?? baseNum(n));   // ほかのカードと同じカードになったものも
  return [
    ...all.filter(isOneOf(COLOR_SOURCE_CARDS)),
    // エナの【マルチエナ】を与える／失わせる効果も「後から適用されたほうが勝つ」（`engine/enaMulti.ts`）。
    ...all.filter(isOneOf(ENA_MULTI_CARDS)).map(n => `m:${n}`), ...enaMultiGrantKeys(st),
    ...(st.declared_class_zones ?? []).filter(d => fieldSigniStacks(st).some(s => s?.at(-1) === d.sourceCardNum)).map(d => `d:${d.sourceCardNum}:${d.zone}`),
    ...Object.entries(st.signi_color_overrides ?? {}).map(([n, c]) => `o:${n}:${c}`),
    ...Object.keys({ ...(st.signi_extra_colors_this_turn ?? {}), ...(st.signi_extra_colors_until_opp_turn ?? {}) }).map(n => `x:${n}`),
  ];
}

/** 領域で色が変わる盤面のカード表（コストで動いたカードの「動く前の色」を、書き込みの後処理が読む）。 */
const boardMaps = new WeakMap<BattleStateRow, Map<string, CardData>>();
/** いちばん新しく作った表と部屋＝表を作っていない行（DB から読み直した行など）への書き込みは、これで計算し直す。 */
let latestBoard: { roomId: string | undefined; zoneColors: ZoneColorFn } | null = null;
const boardMapOf = (bs: BattleStateRow): Map<string, CardData> | undefined =>
  boardMaps.get(bs) ?? (latestBoard && latestBoard.roomId === bs.room_id
    ? latestBoard.zoneColors(bs.host_state, bs.guest_state, bs.active_user_id === bs.host_id) : undefined);

/**
 * 盤面のカード表に色の変化を当てる。効果の途中でも領域に合わせて作り直せるように計算を付けて返す（`engine/zoneColors.ts`）。
 */
export function withColorChanges(
  bs: BattleStateRow, m: Map<string, CardData>, myState: PlayerState, opState: PlayerState, myTurn: boolean,
): Map<string, CardData> {
  const out = applyColorChanges(m, myState, opState, myTurn);
  // ⚠まだ1枚も色が変わっていなくても付ける（エナゾーンにしかカードが無い・これから場に出る）。効くかどうかは盤面の発生源で決める。
  const zoneColors: ZoneColorFn = Object.assign(
    (a: PlayerState, b: PlayerState, aTurn: boolean) => applyColorChanges(m, a, b, aTurn),
    { active: (a: PlayerState, b: PlayerState) => colorSourceKeys(a).length > 0 || colorSourceKeys(b).length > 0 });
  const colored = out as ZoneColoredMap;
  colored.zoneColors = zoneColors;
  colored.coloredFor = [myState, opState];
  colored.selfTrashBanned = selfTrashBannedNums(m, myState, opState, myTurn);
  boardMaps.set(bs, out);
  latestBoard = { roomId: bs.room_id, zoneColors };
  return out;
}

/** 持ち主が自分で場からトラッシュに置けないシグニ（読み手は `isSelfTrashBanned`）。能力を失ったカードは数えない。 */
function selfTrashBannedNums(m: Map<string, CardData>, myState: PlayerState, opState: PlayerState, myTurn: boolean): Set<string> {
  const out = new Set<string>();
  const topsOf = (st: PlayerState) => fieldSigniStacks(st).map(s => s?.at(-1)).filter((n): n is string => !!n);
  for (const [st, other, turn] of [[myState, opState, myTurn], [opState, myState, !myTurn]] as const) {
    if (st.blocked_actions?.includes('SELF_SIGNI_TRASH')) for (const n of topsOf(st)) out.add(n);
    for (const n of topsOf(st)) {
      if (perCardLossOf(st, n)) continue;
      for (const e of printedEffects(m.get(n))) {
        if (e.effectType !== 'CONTINUOUS') continue;
        const a = e.action as { type: string; actionId?: string };
        const own = a.type === 'SELF_TRASH_PREVENT', opp = a.type === 'BLOCK_ACTION' && a.actionId === 'SELF_SIGNI_TRASH';
        if ((!own && !opp) || !checkActiveCondition(acAll(e), st, other, turn, m, n)) continue;
        if (own) out.add(n); else for (const x of topsOf(other)) out.add(x);
      }
    }
  }
  return out;
}

/** 盤面の書き込みごとに、新しく現れた発生源へ順番を振る（後から適用された変化が勝つ）。変化が無ければ同じパッチを返す。 */
export function settleColorChangeSeq(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  if (!('host_state' in patch) && !('guest_state' in patch)) return patch;
  const after = { host_state: patch.host_state ?? bs.host_state, guest_state: patch.guest_state ?? bs.guest_state };
  if (!after.host_state?.field || !after.guest_state?.field) return patch;
  const busy = !!(('effect_stack' in patch ? patch.effect_stack : bs.effect_stack) || ('pending_effect' in patch ? patch.pending_effect : bs.pending_effect)
    || ('pending_spell' in patch ? patch.pending_spell : bs.pending_spell));
  const board = busy && (colorSourceKeys(bs.host_state).length > 0 || colorSourceKeys(bs.guest_state).length > 0) ? boardMapOf(bs) : undefined;
  let out = patch;
  for (const key of ['host_state', 'guest_state'] as const) {
    // 公開領域から動いたカード（コストで払ったカードなど）の、動く前の色とクラス。処理が全部終わったら消す。
    const st = busy ? (board ? recordMovedCardRefs(bs[key], after[key], board) : after[key])
      : after[key].moved_card_refs ? { ...after[key], moved_card_refs: undefined } : after[key];
    if (st !== after[key]) { after[key] = st; out = { ...out, [key]: st }; }
  }
  let clock = Math.max(0, ...[bs.host_state, bs.guest_state, after.host_state, after.guest_state]
    .flatMap(s => Object.values(s?.color_change_seq ?? {})));
  for (const key of ['host_state', 'guest_state'] as const) {
    const st = after[key];
    const prev = st.color_change_seq ?? {};
    const keys = colorSourceKeys(st);
    if (keys.length === Object.keys(prev).length && keys.every(k => k in prev)) continue;
    const seq: Record<string, number> = {};
    for (const k of keys) seq[k] = prev[k] ?? ++clock;
    out = { ...out, [key]: { ...st, color_change_seq: keys.length > 0 ? seq : undefined } };
  }
  return out;
}

/** そのプレイヤーのすべての領域にあるカード（個体番号）。 */
function ownedCards(st: PlayerState): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
  };
  [st.deck, st.hand, st.trash, st.energy, st.life_cloth, st.lrig_deck, st.lrig_trash, st.excluded].forEach(walk);
  Object.values(st.field).forEach(walk);
  return out;
}

/** 印刷された効果（カードの実体ごとに1度だけ作る）。 */
const effectsCache = new WeakMap<CardData, { src: CardData['effects']; effs: CardEffect[] }>();
function printedEffects(card: CardData | undefined): CardEffect[] {
  if (!card) return [];
  const hit = effectsCache.get(card);
  if (hit && hit.src === card.effects) return hit.effs;
  const effs = buildEffectsMap([card]).get(card.CardNum) ?? [];
  effectsCache.set(card, { src: card.effects, effs });
  return effs;
}
const continuousStub = (e: CardEffect): StubAction | null =>
  e.effectType === 'CONTINUOUS' && e.action.type === 'STUB' ? e.action as StubAction : null;

export function applyColorChanges(
  m: Map<string, CardData>, myState: PlayerState, opState: PlayerState, myTurn: boolean,
): Map<string, CardData> {
  const sides = [
    { st: myState, other: opState, turn: myTurn }, { st: opState, other: myState, turn: !myTurn },
  ];
  const effOf = (id: string): CardEffect[] => printedEffects(m.get(id));

  // 場のカードの効果（印刷＋付与）＝条件・耐性・「色を得る」の判定に使う。
  const fe = new InstanceMap<CardEffect[]>();
  for (const { st } of sides) {
    const acce = (st.field.signi_acce ?? []).flat().filter((n): n is string => typeof n === 'string');
    const ids = [...fieldSigniStacks(st).map(s => s?.at(-1)), st.field.lrig?.at(-1), st.field.key_piece, ...(st.field.key_piece_extra ?? []), ...acce];
    for (const id of ids) {
      if (!id) continue;
      fe.set(id, [...effOf(id), ...(st.granted_effects?.[id] ?? []), ...(st.granted_effects_until_opp_turn?.[id] ?? [])]);
    }
  }

  const out = new InstanceMap<CardData>(m);
  let touched = false;
  const setCard = (id: string, patch: Partial<CardData>): void => {
    const card = out.get(id);
    if (!card || (Object.keys(patch) as (keyof CardData)[]).every(k => card[k] === patch[k])) return;
    out.set(id, { ...card, ...patch });
    touched = true;
  };

  // ⓪ 「あなたのすべての領域にある…カードは【ライフバースト】を持つ」（公式FAQ `WXEX1-11`・`WX02-002`）＝「能力を持たない」
  //   「【ライフバースト】を持つ／持たない」がカード表だけで読めるように印を付ける。発動の中身は `allZoneBurst.ts`。
  for (const { st } of sides) {
    const grants: { stub: StubAction; at: number }[] = [];
    for (const id of [...st.field.signi.map(s => s?.at(-1)), st.field.lrig?.at(-1), st.field.assist_lrig_l?.at(-1), st.field.assist_lrig_r?.at(-1)]) {
      if (!id || st.abilities_removed?.includes(id) || (id === st.field.lrig?.at(-1) && centerLrigAbilitiesLost(st))) continue;
      for (const e of effOf(id)) {
        const stub = continuousStub(e);
        if (stub?.id === 'GRANT_ALL_ZONE_LIFEBURST') grants.push({ stub, at: enteredAt(st, id) });
      }
    }
    for (const stub of [st.allzone_burst_grant_this_turn, st.allzone_burst_grant_until_opp_turn]) if (stub) grants.push({ stub, at: 0 });
    for (const { stub, at } of grants) {
      const ids = stub.burstScope === 'lifeAndCheck' ? [...st.life_cloth, ...(st.field.check ? [st.field.check] : [])] : ownedCards(st);
      for (const id of ids) {
        const card = out.get(id);
        if (!card || (stub.burstFilter && !matchesFilter(card, stub.burstFilter))) continue;
        setCard(id, { gainedLifeBurstAt: Math.max(at, card.gainedLifeBurstAt ?? at) });
      }
    }
  }

  // ① カード自身の性質（どの領域でも）＝場の状況で決まるので毎回見る。
  for (const { st, other, turn } of sides) {
    for (const id of ownedCards(st)) {
      for (const e of effOf(id)) {
        const stub = continuousStub(e);
        if (stub?.id !== 'LOSE_COLOR_ALL_ZONES' && stub?.id !== 'ALL_ZONE_BLACK') continue;
        if (!checkActiveCondition(acAll(e), st, other, turn, m, id)) continue;
        setCard(id, { Color: stub.id === 'ALL_ZONE_BLACK' ? addColors(out.get(id)?.Color, ['黒']) : '無' });
      }
    }
  }

  // ② 発生源のある変化＝適用された順に当てる（後のものが上書き）。
  const changes: { t: number; apply: () => void }[] = [];
  for (const { st, other, turn } of sides) {
    const seq = st.color_change_seq ?? {};
    // 記録が無い盤面（以前の保存データ）＝ルリグ→キー→シグニ→1回きりの順とみなす。
    const push = (key: string, fallback: number, apply: () => void) => changes.push({ t: seq[key] ?? fallback - 10, apply });

    // 《コードアンシエンツ　ヘルボロス》＝対戦相手のトラッシュにあるカードは効果を受けない（公式FAQ `WX14-032`＝元のクラスと色に戻る）。
    const immuneTrash = (victim: PlayerState): string[] =>
      isTrashImmuneByOpponent(victim === st ? other : st, m, fe) ? [...victim.trash, ...victim.lrig_trash] : [];

    const lost = new Set<string>(fieldSigniStacks(st).map(s => s?.at(-1)).filter((n): n is string => !!n && !!perCardLossOf(st, n)));
    const signi = fieldSigniStacks(st).map(s => s?.at(-1)).filter((n): n is string => !!n);
    if (signi.some(n => (fe.get(n) ?? []).some(e => (COLOR_SOURCE_STUBS as readonly string[]).includes(continuousStub(e)?.id ?? '') || ['ALL_CLASS', 'GRANT_SIGNI_CLASS'].includes(continuousStub(e)?.id ?? '')))) {
      for (const n of collectContinuousAbilitiesRemovedSigni(st, other, turn, fe, m, '常')) lost.add(n);
    }
    const center = st.field.lrig?.at(-1);
    const sources = [
      ...(center && !centerLrigAbilitiesLost(st) && !perCardLossOf(st, center) ? [{ id: center, rank: 0, type: 'ルリグ' }] : []),
      ...activeKeyAbilitySources(st).map(id => ({ id, rank: 1, type: 'キー' })),
      ...signi.filter(n => !lost.has(n)).map(id => ({ id, rank: 2, type: 'シグニ' })),
    ];
    for (const { id, rank, type } of sources) for (const e of fe.get(id) ?? []) {
      const stub = continuousStub(e);
      if (!stub || !(COLOR_SOURCE_STUBS as readonly string[]).includes(stub.id)) continue;
      if (!checkActiveCondition(acAll(e), st, other, turn, m, id)) continue;
      push(id, rank, () => {
        if (stub.id === 'CHANGE_ALL_SIGNI_COLOR_TO_BLACK' || stub.id === 'CARDS_OUTSIDE_ENERGY_BECOME_WHITE') {
          // 両プレイヤーの、エナゾーン以外のすべての領域。エナゾーンと「対戦相手の効果を受けない」場のシグニは元の色のまま。
          const immune = collectEffectImmuneSigni(other, st, out, fe, !turn, type, id, 'CONTINUOUS');
          const keep = new Set([...myState.energy, ...opState.energy, ...immune, ...immuneTrash(other), ...immuneTrash(st)]);
          const black = stub.id === 'CHANGE_ALL_SIGNI_COLOR_TO_BLACK';
          // 🔴変えるのは領域にある**個体**だけ＝番号だけの行（印刷のカード）を変えると、番号で色を引くエナの支払い
          //   （画面の `battleCards`）まで変わり、エナゾーンの緑のシグニで《緑》を払えなくなる（実機 `colorOsakiTama` で発覚）。
          for (const n of [...ownedCards(myState), ...ownedCards(opState)]) {
            if (!keep.has(n) && (!black || isSigni(out.get(n)))) setCard(n, { Color: black ? '黒' : '白' });
          }
        } else if (stub.id === 'ALL_CARDS_COLOR_CHANGE_BLACK') {
          for (const n of ownedCards(st)) if (isSigni(out.get(n)) || isLrig(out.get(n))) setCard(n, { Color: '黒' });
        } else if (stub.id === 'CENTER_LRIG_COLOR_CHANGE_BLACK') {
          if (center) setCard(center, { Color: '黒' });
        } else if (stub.id === 'LRIG_LIMIT_UP_AND_COLOR_GAIN') {
          if (center) setCard(center, { Color: addColors(out.get(center)?.Color, stub.lrigTypeGain?.colors ?? []) });
        } else {
          if (immuneTrash(other).length === 0) for (const n of other.trash) setCard(n, { Color: '無', CardClass: '' });
        }
      });
    }
    // 《サーバント　∞》＝指定した領域にある対戦相手のシグニは、クラスと色を失い＜精元＞になる。「効果を受けない」場のシグニは変わらない（公式FAQ `WX14-032`）。
    for (const d of st.declared_class_zones ?? []) {
      if (!signi.includes(d.sourceCardNum) || lost.has(d.sourceCardNum) || st.abilities_removed?.includes(d.sourceCardNum)) continue;
      push(`d:${d.sourceCardNum}:${d.zone}`, 5, () => {
        const pool = d.zone === 'signi' ? fieldSigniStacks(other).flatMap(s => s ?? []) : d.zone === 'trash' && immuneTrash(other).length > 0 ? [] : other[d.zone] ?? [];
        const immune = d.zone === 'signi' ? collectEffectImmuneSigni(other, st, out, fe, !turn, 'シグニ', d.sourceCardNum, 'CONTINUOUS') : null;
        for (const n of pool) if (isSigni(out.get(n)) && ![...(immune ?? [])].includes(n)) setCard(n, { CardClass: '精元', Color: '' });
      });
    }
    for (const n of signi) {
      const over = st.signi_color_overrides?.[n];
      if (over) push(`o:${n}:${over}`, 3, () => setCard(n, { Color: over }));
    }
    // 🔴2026-12-25＝「このシグニはすべてのクラスを持つ」（旧＝集める関数はあったが誰も呼んでおらず、効いていなかった）。
    //   公式FAQ `WX21-021`＝シグニゾーンにシグニとして出ているときだけ（デッキ・手札・シグニの下では元のクラスのまま）。
    for (const n of signi) {
      if (lost.has(n) || st.abilities_removed?.includes(n)) continue;
      if ((fe.get(n) ?? []).some(e => continuousStub(e)?.id === 'ALL_CLASS' && checkActiveCondition(acAll(e), st, other, turn, m, n))) {
        push(n, 2, () => setCard(n, { CardClass: ALL_SIGNI_CLASSES }));
      }
    }
    // 🆕2026-12-30＝「このシグニは＜X＞を持つ。（場にあるかぎり有効である）」（`WX21-Re03`・旧＝宣言をどこも読まず効いていなかった）。
    for (const n of signi) {
      if (lost.has(n) || st.abilities_removed?.includes(n)) continue;
      for (const e of fe.get(n) ?? []) {
        const name = continuousStub(e)?.id === 'GRANT_SIGNI_CLASS' ? continuousStub(e)?.grantSigniClass?.cardClass : undefined;
        const add = name && (signiClassesOf(ALL_SIGNI_CLASSES).find(c => c.endsWith(`：${name}`)) ?? name);
        if (!add || !checkActiveCondition(acAll(e), st, other, turn, m, n)) continue;
        push(n, 2, () => {
          const now = out.get(n)?.CardClass ?? '';
          if (!now.includes(add)) setCard(n, { CardClass: now && now !== '-' ? `${now}/${add}` : add });
        });
      }
    }
    // 「色を得る」＝宣言した色・ルリグの色・下のシグニの色・すべての色。
    const gained = new Set([
      ...collectFieldSigniExtraColors(st, m, fe, other, turn).keys(), ...collectAllColorSigniForField(st, m, fe, other, turn),
    ]);
    for (const n of gained) {
      // 自分の【常】で得る色は、そのシグニが場に出た時点（まわりのカードから得る分は記録が無い＝最後）。
      // 🔴2026-12-26（公式FAQ `WX22-043`）＝【アクセ】から得る「すべての色」は、付いた時点（あとから《白羅星　ウラヌス》が出れば白だけ）。
      const acce = acceCardsAt(st.field, fieldSigniStacks(st).findIndex(s => s?.at(-1) === n))
        .find(a => a in seq && (fe.get(a) ?? []).some(e => continuousStub(e)?.id === 'ACCE_SIGNI_ALL_COLOR'));
      push(`x:${n}` in seq ? `x:${n}` : n in seq ? n : acce ?? `x:${n}`, 1e9, () => {
        const all = collectAllColorSigniForField(st, out, fe, other, turn).has(n);
        setCard(n, { Color: addColors(out.get(n)?.Color, all ? COLORS : collectFieldSigniExtraColors(st, out, fe, other, turn).get(n) ?? []) });
      });
    }
  }
  for (const { st } of sides) {
    // 「場とエナゾーンにあるシグニは追加で〜色を得る」のエナ側／「エナゾーンの無色ではないカードはすべての色を持つ」。
    const seqOf = (stubId: string): number => Math.max(-6, ...[...fe].filter(([, es]) => es.some(e => continuousStub(e)?.id === stubId))
      .map(([n]) => st.color_change_seq?.[n] ?? -6));
    if (collectFieldEnergySigniColorGains(st, m, fe).length > 0) {
      changes.push({ t: seqOf('FIELD_ENERGY_SIGNI_GAIN_COLOR'), apply: () => {
        for (const g of collectFieldEnergySigniColorGains(st, out, fe)) for (const n of g.instIds) setCard(n, { Color: addColors(out.get(n)?.Color, [g.gainColor]) });
      } });
    }
    const allEnergy = [...fieldSigniStacks(st).map(s => s?.at(-1)), ...activeKeyAbilitySources(st)].some(n => !!n && !perCardLossOf(st, n)
      && (fe.get(n) ?? []).some(e => continuousStub(e)?.id === 'ENERGY_NON_COLORLESS_ALL_COLORS'));
    if (allEnergy) {
      changes.push({ t: seqOf('ENERGY_NON_COLORLESS_ALL_COLORS'), apply: () => {
        for (const n of st.energy) if (addColors(out.get(n)?.Color, []) !== '無') setCard(n, { Color: COLORS.join('') });
      } });
    }
  }
  changes.sort((a, b) => a.t - b.t);
  for (const c of changes) c.apply();
  // エナのカードがいま【マルチエナ】を持つか（「【マルチエナ】を持つカード」を選ぶ効果が読む）。
  for (const { st, other, turn } of sides) for (const [n, multiEna] of enaMultiOverrides(st, other, turn, fe, m)) setCard(n, { multiEna });
  return touched ? out : m;
}

// 🆕2026-12-15（ユーザー要望）＝デバッグ対戦の「デバッグ用」ボタンから使う盤面操作（純関数＝golden から直接呼べる）。
//   ⚠ルール処理（パワー0のバニッシュ等）はここではしない＝書き込んだあとの盤面に画面側のルール処理がいつもどおり走る。
//   ⚠トリガー（「手札から捨てられたとき」等）は起こさない＝デバッグ操作はゲームの外からの書き換え。
import type { CardData, PlayerState } from '../../../types';
import { getCardNum, removeFromField } from '../../../engine/execUtils';
import { applyCoinGain } from '../../../engine/coinGain';

export type DebugActionId =
  | 'DECK_TO_HAND' | 'DRAW' | 'HAND_TO_TRASH' | 'HAND_TO_LIFE' | 'LIFE_TO_HAND' | 'HAND_TO_DECK_TOP'
  | 'TRASH_TO_HAND' | 'SIGNI_TO_HAND' | 'HAND_TO_ENERGY' | 'ENERGY_TO_HAND' | 'SIGNI_TO_ENERGY' | 'SIGNI_TO_TRASH'
  | 'LRIG_TRASH_TO_LRIG_DECK' | 'GAIN_COIN' | 'DECLARE_NAME' | 'DECLARE_TO_LRIG_DECK';

/** カードを選ぶ置き場（null＝選ばずに実行）。 */
export type DebugPickSource = 'deck' | 'hand' | 'life' | 'trash' | 'energy' | 'signi' | 'lrig_trash' | null;

/** 宣言するカードの範囲＝`main`（シグニ・スペル）／`lrig`（それ以外＝ルリグデッキに入るカード）。 */
export type DebugDeclareKind = 'main' | 'lrig';

export const DEBUG_ACTIONS: { id: DebugActionId; label: string; source: DebugPickSource; declare?: DebugDeclareKind }[] = [
  { id: 'DECK_TO_HAND', label: '好きなカードをデッキから手札に加える', source: 'deck' },
  { id: 'DRAW', label: 'カードを１枚引く', source: null },
  { id: 'HAND_TO_TRASH', label: '手札のカード１枚を捨てる', source: 'hand' },
  { id: 'HAND_TO_LIFE', label: '手札のカード１枚をライフクロスに加える', source: 'hand' },
  { id: 'LIFE_TO_HAND', label: 'ライフクロスから１枚を手札に加える', source: 'life' },
  { id: 'HAND_TO_DECK_TOP', label: '手札のカードをデッキの１番上に戻す', source: 'hand' },
  { id: 'TRASH_TO_HAND', label: 'トラッシュから好きなカードを１枚手札に加える', source: 'trash' },
  { id: 'SIGNI_TO_HAND', label: '自分の場のシグニ１体を手札に戻す', source: 'signi' },
  { id: 'HAND_TO_ENERGY', label: '手札のカード１枚をエナゾーンに置く', source: 'hand' },
  { id: 'ENERGY_TO_HAND', label: 'エナゾーンのカード１枚を手札に加える', source: 'energy' },
  { id: 'SIGNI_TO_ENERGY', label: '自分のシグニ１体をエナゾーンに置く', source: 'signi' },
  { id: 'SIGNI_TO_TRASH', label: '自分の場のシグニ１体をトラッシュに置く', source: 'signi' },
  { id: 'LRIG_TRASH_TO_LRIG_DECK', label: 'ルリグトラッシュからカード１枚をルリグデッキに戻す', source: 'lrig_trash' },
  { id: 'GAIN_COIN', label: 'コインを１枚得る', source: null },
  { id: 'DECLARE_NAME', label: '手札の１枚を好きなカード名のカードにする', source: 'hand', declare: 'main' },
  { id: 'DECLARE_TO_LRIG_DECK', label: '好きなカード名を宣言し、そのカードをルリグデッキに加える', source: null, declare: 'lrig' },
];

/**
 * 宣言できるカード＝`main` はシグニ・スペル、`lrig` はそれ以外（ルリグ・アシストルリグ・アーツ・キー・ピース・レゾナ ほか）。
 * ⚠`pool` にトークンを入れない（呼び手がパックのカードだけを渡す）。同じ番号は1回だけ。
 */
export function debugDeclarePool(pool: readonly CardData[], kind: DebugDeclareKind): CardData[] {
  const isMain = (c: CardData) => c.Type === 'シグニ' || c.Type === 'スペル';
  const seen = new Set<string>();
  return pool.filter(c => {
    if (!c.CardNum || seen.has(c.CardNum) || (kind === 'main') !== isMain(c)) return false;
    seen.add(c.CardNum);
    return true;
  });
}

/** 選べるカード（個体番号つき）。シグニは各シグニゾーンの一番上。 */
export function debugCandidates(state: PlayerState, source: DebugPickSource): string[] {
  switch (source) {
    case 'deck': return [...state.deck];
    case 'hand': return [...state.hand];
    case 'life': return [...state.life_cloth];
    case 'trash': return [...state.trash];
    case 'energy': return [...state.energy];
    case 'lrig_trash': return [...state.lrig_trash];
    case 'signi': return state.field.signi.map(s => s?.at(-1)).filter((c): c is string => !!c);
    default: return [];
  }
}

const without = (arr: string[], id: string): string[] | null => {
  const i = arr.indexOf(id);
  return i < 0 ? null : [...arr.slice(0, i), ...arr.slice(i + 1)];
};

export interface DebugActionResult { state: PlayerState; log: string }

/**
 * デバッグ操作を1つ適用する。選んだカードが置き場に無い・何も起きないときは null。
 * @param pick 選んだカード（個体番号つき）
 * @param declaredCardNum `DECLARE_NAME` で宣言したカードの番号
 * @param newInstanceId `DECLARE_NAME` で付け直す個体番号（同じ番号のカードと被らない値を呼び手が渡す）
 */
export function applyDebugAction(
  state: PlayerState, id: DebugActionId,
  opts: { pick?: string; declaredCardNum?: string; newInstanceId?: string; nameOf?: (cardId: string) => string } = {},
): DebugActionResult | null {
  const { pick } = opts;
  const name = (c: string) => opts.nameOf?.(c) ?? getCardNum(c);
  const fromHand = (to: (hand: string[], card: string) => PlayerState, verb: string): DebugActionResult | null => {
    if (!pick) return null;
    const hand = without(state.hand, pick);
    return hand ? { state: to(hand, pick), log: `《${name(pick)}》を${verb}` } : null;
  };
  const toHandFrom = (key: 'deck' | 'life_cloth' | 'trash' | 'energy', zone: string): DebugActionResult | null => {
    if (!pick) return null;
    const rest = without(state[key], pick);
    return rest ? { state: { ...state, [key]: rest, hand: [...state.hand, pick] }, log: `${zone}の《${name(pick)}》を手札に加えた` } : null;
  };
  const fromSigni = (place: (s: PlayerState, card: string) => PlayerState, verb: string): DebugActionResult | null => {
    if (!pick || !state.field.signi.some(s => s?.at(-1) === pick)) return null;
    return { state: place(removeFromField(pick, state), pick), log: `場の《${name(pick)}》を${verb}` };
  };
  switch (id) {
    case 'DECK_TO_HAND': return toHandFrom('deck', 'デッキ');
    case 'DRAW': {
      const [top, ...rest] = state.deck;
      return top ? { state: { ...state, deck: rest, hand: [...state.hand, top] }, log: 'カードを１枚引いた' } : null;
    }
    case 'HAND_TO_TRASH': return fromHand((hand, c) => ({ ...state, hand, trash: [...state.trash, c] }), '捨てた');
    // ライフクロスの一番上＝配列の末尾（クラッシュ・リフレッシュと同じ向き）
    case 'HAND_TO_LIFE': return fromHand((hand, c) => ({ ...state, hand, life_cloth: [...state.life_cloth, c] }), 'ライフクロスの一番上に加えた');
    case 'LIFE_TO_HAND': return toHandFrom('life_cloth', 'ライフクロス');
    // デッキの一番上＝配列の先頭（ドローと同じ向き）
    case 'HAND_TO_DECK_TOP': return fromHand((hand, c) => ({ ...state, hand, deck: [c, ...state.deck] }), 'デッキの一番上に置いた');
    case 'TRASH_TO_HAND': return toHandFrom('trash', 'トラッシュ');
    case 'SIGNI_TO_HAND': return fromSigni((s, c) => ({ ...s, hand: [...s.hand, c] }), '手札に戻した');
    case 'HAND_TO_ENERGY': return fromHand((hand, c) => ({ ...state, hand, energy: [...state.energy, c] }), 'エナゾーンに置いた');
    case 'ENERGY_TO_HAND': return toHandFrom('energy', 'エナゾーン');
    case 'SIGNI_TO_ENERGY': return fromSigni((s, c) => ({ ...s, energy: [...s.energy, c] }), 'エナゾーンに置いた');
    case 'SIGNI_TO_TRASH': return fromSigni((s, c) => ({ ...s, trash: [...s.trash, c] }), 'トラッシュに置いた');
    case 'LRIG_TRASH_TO_LRIG_DECK': {
      if (!pick) return null;
      const rest = without(state.lrig_trash, pick);
      return rest ? { state: { ...state, lrig_trash: rest, lrig_deck: [...state.lrig_deck, pick] }, log: `ルリグトラッシュの《${name(pick)}》をルリグデッキに戻した` } : null;
    }
    case 'GAIN_COIN': {
      const r = applyCoinGain(state, 1);
      return r.gained > 0 ? { state: r.state, log: 'コインを１枚得た' } : null;
    }
    case 'DECLARE_NAME': {
      // 🔑**カードそのものを差し替える**（個体番号ごと別のカードにする）＝どの置き場へ移っても宣言したカードのまま
      //   （`card_identity_overrides` は場を離れると消える一時的な差し替えなので使わない）。
      const { declaredCardNum, newInstanceId } = opts;
      if (!pick || !declaredCardNum || !newInstanceId) return null;
      const i = state.hand.indexOf(pick);
      if (i < 0) return null;
      const hand = [...state.hand];
      hand[i] = newInstanceId;
      return { state: { ...state, hand }, log: `手札の《${name(pick)}》を《${name(newInstanceId)}》にした` };
    }
    case 'DECLARE_TO_LRIG_DECK': {
      const { declaredCardNum, newInstanceId } = opts;
      if (!declaredCardNum || !newInstanceId) return null;
      return { state: { ...state, lrig_deck: [...state.lrig_deck, newInstanceId] }, log: `《${name(newInstanceId)}》をルリグデッキに加えた` };
    }
  }
}

/** `DECLARE_NAME`・`DECLARE_TO_LRIG_DECK` で付け直す個体番号（同じ番号の既存カード `#1`… `#g1`… と被らない）。 */
export function debugInstanceId(cardNum: string, isHost: boolean, seed: number): string {
  return `${cardNum}#${isHost ? 'd' : 'gd'}${seed.toString(36)}`;
}

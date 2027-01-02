import type { CardData, PlayerState, TurnPhase } from '../../../types';
import { cardOf } from '../../../engine/execUtils';
import { growForbidden, lrigClassesCompatible } from './growLogic';

/**
 * アシストルリグのグロウ候補（§5.6 `C-5`・2026-09-17）。
 *
 * 🔑**公式ルール**（English Rule Guide ver.1.0.0「Assist LRIG」）＝
 *   ①センタールリグのレベルを超えてグロウできない ②グロウフェイズではなく**カードの使用タイミング**でグロウする
 *   ③グロウ前後で共通のルリグタイプ ④レベルちょうど+1 ⑤同じターンに何回でもグロウできる。
 *
 * 🔴**なぜ切り出したか**＝この判定は `BattleScreen` の人間専用クロージャ（`getAssistGrowCandidates`）にあり、
 *   **CPU はアシストグロウを一度もしなかった**（§5.6.1）。⇒ **人間のボタンと CPU が同じ関数を見る**（§5.6.3 規律1）。
 *
 * ⚠**コストの支払い可否は含めない**（人間 UI は払えない候補もグレーで出す）＝CPU は支払いを選べた候補だけを使う。
 */
/**
 * 🆕2026-11-28（§5.3 `O-548`・`WX26-P2-049`）＝「あなたがアシストルリグのグロウコストを支払う際、《無×1》を支払う代わりに
 * あなたのルリグの下からカード1枚をルリグトラッシュに置いてもよい」（このゲームの間）。
 * 使えるのは ①宣言を得ている ②コストに《無》がある ③どれかのルリグ（センター・アシスト）の下にカードがある とき。
 */
export function assistGrowUnderLrigSubAvailable(state: PlayerState, growCost: string): boolean {
  if (!state.game_assist_grow_under_lrig_sub) return false;
  if (!/《無》/.test(growCost)) return false;
  return [state.field.lrig, state.field.assist_lrig_l ?? [], state.field.assist_lrig_r ?? []].some(st => st.length >= 2);
}

/** 上の代替で置けるカード（センター・アシストの下のカード全部）。 */
export function assistGrowUnderLrigSubCandidates(state: PlayerState): string[] {
  return [state.field.lrig, state.field.assist_lrig_l ?? [], state.field.assist_lrig_r ?? []].flatMap(st => st.slice(0, -1));
}

/**
 * 上の代替を払う＝ルリグの下のカード1枚をルリグトラッシュへ。
 * `pick`＝置くカード（持ち主の選択）。省略（CPU）はセンタールリグの一番下 → 左アシスト → 右アシストの順に1枚。
 * 払えなければ `null`。
 */
export function payAssistGrowUnderLrigSub(state: PlayerState, pick?: string): { state: PlayerState; paid: string } | null {
  const order: Array<'lrig' | 'assist_lrig_l' | 'assist_lrig_r'> = ['lrig', 'assist_lrig_l', 'assist_lrig_r'];
  for (const key of order) {
    const stack = (state.field[key] ?? []) as string[];
    if (stack.length < 2) continue;
    if (pick !== undefined && !stack.slice(0, -1).includes(pick)) continue;
    const paid = pick ?? stack[0];
    return {
      state: { ...state, field: { ...state.field, [key]: stack.filter(n => n !== paid) }, lrig_trash: [...(state.lrig_trash ?? []), paid] },
      paid,
    };
  }
  return null;
}

export function listAssistGrowCandidates(p: {
  state: PlayerState;
  side: 'l' | 'r';
  phase: TurnPhase | null | undefined;
  /** グロウする側のターンか。 */
  isOwnerTurn: boolean;
  cardMap: Map<string, CardData>;
}): CardData[] {
  const { state, side, phase, isOwnerTurn, cardMap } = p;
  const stack = (side === 'l' ? state.field.assist_lrig_l : state.field.assist_lrig_r) ?? [];
  const topInstanceId = stack.length > 0 ? stack[stack.length - 1] : null;
  const topCard = topInstanceId ? cardOf(cardMap, topInstanceId) : null;
  const topLevel = topCard != null ? (parseInt(topCard.Level ?? '-1') || 0) : -1;
  const topClass = topCard?.CardClass ?? '';
  const centerNum = state.field.lrig.at(-1);
  const centerCard = centerNum ? cardOf(cardMap, centerNum) : null;
  const centerLevel = centerCard ? parseInt(centerCard.Level) || 0 : 0;
  const canGrowPhase =
    (phase === 'MAIN' && isOwnerTurn) ||
    (phase === 'ATTACK_ARTS' && isOwnerTurn) ||
    (phase === 'ATTACK_ARTS_OP' && !isOwnerTurn);
  if (!canGrowPhase || growForbidden(state)) return [];
  return state.lrig_deck
    .map(num => cardOf(cardMap, num))
    .filter((c): c is CardData => {
      if (!c || c.Type !== 'アシストルリグ') return false;
      const level = parseInt(c.Level) || 0;
      if (level !== topLevel + 1) return false;
      if (level > centerLevel) return false;
      // 🆕**「このターン、次にアシストルリグにグロウする場合、ルリグタイプは無視され」**（§5.3 `O-180`・`WX24-P2-043`）。
      if (topClass && !state.next_assist_grow_mods?.ignoreLrigType
          && !lrigClassesCompatible(topClass, c.CardClass)) return false;
      return (phase === 'MAIN' && c.Timing.includes('メインフェイズ'))
        || ((phase === 'ATTACK_ARTS' || phase === 'ATTACK_ARTS_OP') && c.Timing.includes('アタックフェイズ'));
    });
}

import type { CardData, PlayerState } from '../../types';
import type { TargetFilter } from '../../types/effects';
import { matchesFilter } from '../../engine/execUtils';
import { fieldSigniStacks } from '../../engine/cheerZoneView';

/** カード名の宣言の候補1件＝名前と、その名前の画像を出すカード番号。 */
export interface DeclareNameCard { name: string; cardNum: string }

/**
 * カード名の検索に使う正規化（2026-12-15）。
 * - NFKC＝全角英数・半角カナ・全角スペースを揃える
 * - ひらがな → カタカナ（「たまよりひめ」で「タマヨリヒメ」に当たる）
 * - 空白と中黒を落とす（「甲冑　ローメイル」を「甲冑ローメイル」で探せる）
 * - 英字は小文字に揃える
 */
export function normalizeCardNameQuery(s: string): string {
  return s.normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・]/g, '')
    .toLowerCase();
}

/** 正規化した名前に、正規化した query が含まれるか（空の query は全件に当たる）。 */
export function cardNameMatchesQuery(name: string, query: string): boolean {
  const q = normalizeCardNameQuery(query);
  return q.length === 0 || normalizeCardNameQuery(name).includes(q);
}

/**
 * 宣言の画面で先頭に並べる名前＝**画面を見ている人に見えているカード**の名前。
 * 自分の手札・場・エナ・トラッシュ・ルリグデッキ・ルリグトラッシュと、
 * 相手の場・エナ・トラッシュ・ルリグトラッシュ（公開領域）だけ。相手の手札・デッキ・ルリグデッキは見ない。
 */
export function visibleCardNames(
  cardMap: Map<string, CardData>,
  viewer: PlayerState | undefined,
  other: PlayerState | undefined,
): Set<string> {
  const nums: string[] = [];
  const fieldOf = (st: PlayerState) => [
    ...st.field.lrig,
    ...(st.field.assist_lrig_l ?? []),
    ...(st.field.assist_lrig_r ?? []),
    ...fieldSigniStacks(st).flatMap(s => s ?? []),
  ];
  if (viewer) nums.push(...viewer.hand, ...fieldOf(viewer), ...viewer.energy, ...viewer.trash,
    ...(viewer.lrig_deck ?? []), ...viewer.lrig_trash);
  if (other) nums.push(...fieldOf(other), ...other.energy, ...other.trash, ...other.lrig_trash);
  const names = new Set<string>();
  for (const n of nums) {
    const h = n.indexOf('#');
    const name = (cardMap.get(n) ?? cardMap.get(h > 0 ? n.slice(0, h) : n))?.CardName;
    if (name) names.add(name);
  }
  return names;
}

/** 見えている名前を先に、残りを名前順に並べる（同じ群の中は名前順＝決定論）。 */
function byPriorityThenName<T>(items: T[], nameOf: (t: T) => string, priority?: ReadonlySet<string>): T[] {
  const cmp = (a: T, b: T) => { const x = nameOf(a), y = nameOf(b); return x < y ? -1 : x > y ? 1 : 0; };
  if (!priority || priority.size === 0) return [...items].sort(cmp);
  const head = items.filter(t => priority.has(nameOf(t))).sort(cmp);
  const tail = items.filter(t => !priority.has(nameOf(t))).sort(cmp);
  return [...head, ...tail];
}

/**
 * `DECLARE_CARD_NAME`（全カードから）の候補を組み立てる React 非依存の純関数。
 * pending には候補を積まず、表示時だけ全カードデータから決定論的に生成する。
 * 名前ごとに1件（収録違いの同名カードは畳む）。画像は最初に見つかったカードの番号を使う。
 */
export function declareNameCards(
  cardMap: Map<string, CardData>,
  pool: { source: 'all_cards'; filter?: TargetFilter },
  query: string,
  limit: number,
  priority?: ReadonlySet<string>,
): { cards: DeclareNameCard[]; total: number } {
  if (pool.source !== 'all_cards' || limit <= 0) return { cards: [], total: 0 };
  const byName = new Map<string, string>();
  for (const card of cardMap.values()) {
    if (!card.CardName || byName.has(card.CardName) || !matchesFilter(card, pool.filter)) continue;
    if (!cardNameMatchesQuery(card.CardName, query)) continue;
    byName.set(card.CardName, card.CardNum);
  }
  const all = byPriorityThenName([...byName].map(([name, cardNum]) => ({ name, cardNum })), c => c.name, priority);
  return { cards: all.slice(0, limit), total: all.length };
}

/** 名前だけが要る呼び手（CPU・golden）向け。見えている名前の優先は付けない＝名前順。 */
export function declareNameCandidates(
  cardMap: Map<string, CardData>,
  pool: { source: 'all_cards'; filter?: TargetFilter },
  query: string,
  limit: number,
): string[] {
  return declareNameCards(cardMap, pool, query, limit).cards.map(c => c.name);
}

/**
 * engine が選択肢を作った名前の宣言（`CHOOSE{nameDeclare}`）を、検索と並べ替えに通す。
 * 選択肢の並びは見えている名前を先に、残りを名前順。
 */
export function filterNameOptions<T extends { label: string }>(
  options: readonly T[],
  query: string,
  priority?: ReadonlySet<string>,
): T[] {
  return byPriorityThenName(options.filter(o => cardNameMatchesQuery(o.label, query)), o => o.label, priority);
}

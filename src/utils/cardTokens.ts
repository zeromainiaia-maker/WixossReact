import type { CardData } from '../types';
import { buildDoubleFacedIndex } from './doubleFaced';

/**
 * 🆕2026-12-02（ユーザー要望）＝**そのカードが使うトークン**（カード一覧・デッキ編成・対戦の拡大表示で下に並べる）。
 *
 * トークン（`_TK.csv`）は原文に名前で出てくる＝**原文の《名前》／【名前】／「名前」でトークンの名前を探す**。
 * ⚠表記の揺れ（全角英数 `ＺＥＲＯ` と半角 `ZERO`）は NFKC で揃えて比べる。
 * ⚠パックにも同じ名前のカードがあるトークン（`落華流粋`）は「クラフトの《名前》」と書いてあるときだけ。
 * ⚠両面カードの裏（`WXDi-P16-001B` など）はトークンではなく裏面＝ここには出さない（拡大表示の「裏面を見る」で見る）。
 * ⚠原文に個々の名前が出ない束（「フェゾーネマジックのクラフトから…」）は束の名前で引く
 *   （束 → トークンの対応は engine の `CRAFT_TO_LRIG_DECK` の `TOKEN_SETS` と同じ）。
 */
const TOKEN_SETS: { keyword: string; nums: string[] }[] = [
  { keyword: 'フェゾーネマジックのクラフト', nums: ['WXDi-P14-TK01', 'WXDi-P14-TK02', 'WXDi-P14-TK03', 'WXDi-P14-TK04', 'WXDi-P14-TK05'] },
  { keyword: 'ヤミノアーツのクラフト', nums: ['WX25-P1-TK1', 'WX25-P1-TK2', 'WX25-P1-TK3', 'WX25-P1-TK4', 'WX25-P1-TK5'] },
];

const norm = (s: string) => s.normalize('NFKC');

export interface TokenIndex {
  tokensOf: (card: CardData) => CardData[];
}

export function buildTokenIndex(packCards: readonly CardData[], tokenCards: readonly CardData[]): TokenIndex {
  const { tokenBackNums } = buildDoubleFacedIndex(packCards, tokenCards);
  const packNames = new Set(packCards.map(c => norm(c.CardName)));
  const tokens: { card: CardData; patterns: string[] }[] = [];
  const seenName = new Set<string>();
  for (const t of tokenCards) {
    if (tokenBackNums.has(t.CardNum)) continue;
    const name = norm(t.CardName);
    if (seenName.has(name)) continue;
    seenName.add(name);
    const bare = name.startsWith('【') && name.endsWith('】') ? name.slice(1, -1) : name;
    const patterns = packNames.has(name)
      ? [`クラフトの《${bare}》`]
      : [`《${bare}》`, `【${bare}】`, `「${bare}」`];
    tokens.push({ card: t, patterns });
  }
  const byNum = new Map(tokenCards.map(t => [t.CardNum, t]));
  // 🆕2026-12-15＝絆のトークン（生徒の名前＝ルリグは副題「[…]」を外す）とコラボライバーのトークン。
  //   原文はトークンの名前を《》で書かない（「〈生徒〉との絆を獲得」「コラボライバーN人を呼ぶ」）＝名前で直接結ぶ。
  const tokenByName = new Map<string, CardData>();
  for (const t of tokenCards) if (!tokenBackNums.has(t.CardNum) && !tokenByName.has(norm(t.CardName))) tokenByName.set(norm(t.CardName), t);
  const cache = new Map<string, CardData[]>();
  const tokensOf = (card: CardData): CardData[] => {
    const hit = cache.get(card.CardNum);
    if (hit) return hit;
    const text = norm(`${card.EffectText ?? ''} ${card.BurstText ?? ''}`);
    const self = norm(card.CardName);
    const out: CardData[] = [];
    const add = (t: CardData | undefined) => { if (t && !out.some(o => o.CardNum === t.CardNum)) out.push(t); };
    for (const t of tokens) {
      if (norm(t.card.CardName) === self) continue;
      if (t.patterns.some(p => text.includes(p))) add(t.card);
    }
    for (const s of TOKEN_SETS) if (text.includes(s.keyword)) s.nums.forEach(n => add(byNum.get(n)));
    if (text.includes('【絆') && card.Type !== 'トークン') add(tokenByName.get(norm(card.CardName.replace(/\[[^\]]*\]\s*$/, '').trim())));
    if (text.includes('コラボライバー')) add(tokenByName.get(norm('コラボライバー')));
    cache.set(card.CardNum, out);
    return out;
  };
  return { tokensOf };
}

/** 絆のトークン（生徒の名前のトークン）。数が多く、どの生徒と絆を結ぶかは対戦で決まる。 */
const isBondToken = (t: CardData) => /-TKR\d/.test(t.CardNum);

/**
 * 🆕2027-01-03（ユーザー要望）＝**デッキのカードが使うトークン**（デッキ内容・対戦のルリグデッキの下に並べる）。
 * 渡した順に引いて重複を除く。トークンが使うトークン（《インビンシブル・ストーリー》→【ルリグバリア】）も入れる。
 * ⚠ブルアカの**絆のトークンは出さない**（ユーザー指定）。ブルアカでも《雷ちゃん》などのクラフトは出す。
 */
export function deckTokensOf(
  cardNums: readonly string[], cardOf: (num: string) => CardData | undefined,
  tokensOf: (card: CardData | undefined) => readonly CardData[] = tokensUsedBy,
): CardData[] {
  const out = new Map<string, CardData>();
  const visit = (card: CardData | undefined) => {
    for (const t of tokensOf(card)) {
      if (isBondToken(t) || out.has(t.CardNum)) continue;
      out.set(t.CardNum, t);
      visit(t);
    }
  };
  for (const n of new Set(cardNums)) visit(cardOf(n));
  return [...out.values()];
}

// ── 画面のどこからでも引けるように（対戦の拡大表示は全カードを持っていない）。App.tsx が読み込み後に1回だけ設定する。
let catalog: TokenIndex | null = null;
export function setTokenCatalog(packCards: readonly CardData[], tokenCards: readonly CardData[]): void {
  catalog = buildTokenIndex(packCards, tokenCards);
}
/** そのカードが使うトークン（読み込み前・トークンを使わないカードは空）。 */
export function tokensUsedBy(card: CardData | null | undefined): CardData[] {
  return card && catalog ? catalog.tokensOf(card) : [];
}

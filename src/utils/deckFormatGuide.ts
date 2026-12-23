import type { CardData } from '../types';
import {
  cardAllowedInFormat, FORMAT_POOLS, KEY_EXCEPTION_NUMS, isKeyLegacyOnlyCardNum, officialFormatIconsOf, poolsOfCardNum,
  type DeckFormat,
} from './deckFormat';
import { MAYU_ROOM_BANNED, MAYU_ROOM_DEFERRED_LOW_RES } from './mayuRoom';
import keyReprintCards from '../data/keyReprintCards.json';

/**
 * 🆕2026-12-23（ユーザー要望）＝スタート画面のメニュー「デッキフォーマット」の説明の中身。
 * 🔑**例外のカードは書き写さず、判定（`cardAllowedInFormat`）から毎回作る**＝判定を直せば説明も変わる。
 */

/** 見出しの後ろに付ける呼び名（ユーザー指定）。 */
export const FORMAT_ALIAS: Partial<Record<DeckFormat, string>> = {
  divakey: '現キーセレクション',
  keylegacy: '旧オールスター',
};

const PACKS = {
  diva: ['WXDi のパック・構築済みデッキ（WXDi-P・WXDi-D・WXDi-CP）', 'WX24 以降のパック', 'PR-Di（プロモーションカード）', 'SPDi'],
  key: ['WXK01～WXK11', 'WDK01～WDK17・WDK-F', 'PR-K（プロモーションカード）', 'SPK'],
  legacy: ['WX01～WX22', 'WD01～WD23', 'PR（PR-Di・PR-K 以外のプロモーションカード）'],
} as const;

/** 使用できるパック。 */
export const FORMAT_PACKS: Record<DeckFormat, readonly string[]> = {
  diva: [...PACKS.diva, 'SP の一部'],
  divakey: [...PACKS.diva, ...PACKS.key, 'SP・WDA の一部'],
  key: [...PACKS.key, 'SP・WDA の一部'],
  keylegacy: ['WXEX1・WXEX2', ...PACKS.key, ...PACKS.legacy, 'SP（SP38-007・SP38-008 を除く）', 'WDA'],
  legacy: [...PACKS.legacy, 'SP・WDA の一部'],
  allstar: ['すべてのパック'],
};

/** フォーマットごとに目立たせて伝えること（2026-12-23 ユーザー指定）。 */
export const FORMAT_HIGHLIGHT: Partial<Record<DeckFormat, string>> = {
  keylegacy: 'WXEX1・WXEX2 のカードが使えます。キーセレクションの時代に、旧オールスター向けに発売されたカードのため、このフォーマットで使えます。',
};

export interface FormatExceptionGroup { id: string; usable: boolean; title?: string; note: string; nums: string[] }

/**
 * キーセレクションで再録されたカード（公式の一覧＝`keyReprintCards.json`）の本体の番号。一覧の順・カード名で突き合わせる。
 * ⚠一覧の番号には画像が小さくてカードデータに入れていない印刷（`SP01-010`・`SP02-010`）もある＝その名前は見送りの一覧から引く。
 */
export function keyReprintCardNums(cards: readonly CardData[], variantNumIndex: Map<string, string[]>): string[] {
  const nameOf = new Map<string, string>(MAYU_ROOM_DEFERRED_LOW_RES.map(c => [c.num, c.name] as const));
  for (const [name, nums] of variantNumIndex) for (const n of nums) nameOf.set(n, name);
  for (const c of cards) nameOf.set(c.CardNum, c.CardName);
  const bodyOf = new Map(cards.map(c => [c.CardName, c.CardNum] as const));
  return [...new Set(keyReprintCards.nums.flatMap(n => bodyOf.get(nameOf.get(n) ?? '') ?? []))];
}

/** SP などで採録されたルリグを、一覧のどのカードの後ろに並べるか（2026-12-23 ユーザー指定・上から順に差し込む）。 */
const REPRINT_LRIG_AFTER: readonly (readonly [after: string, nums: readonly string[]])[] = [
  ['WD01-003', ['WD01-004', 'WX06-008', 'WX06-009', 'WD09-004']],
  ['WDK01-009', ['WD02-003', 'WD02-004']],
  ['WX17-017', ['WD03-003', 'WD03-004', 'WX02-011', 'WX02-012', 'WX04-013', 'WX04-014']],
  ['WD20-007', ['WD04-003', 'WD04-004', 'WX04-018', 'WX04-019', 'WD12-004']],
  ['WD05-003', ['WD05-004', 'WD08-003', 'WD08-004', 'WD11-004', 'WX13-022', 'WX13-024']],
];
/** 並べる場所の指定が無いルリグは末尾。 */
function withReprintLrigs(list: readonly string[], lrigs: readonly string[]): string[] {
  const after = new Map(REPRINT_LRIG_AFTER);
  const out = list.flatMap(n => [n, ...(after.get(n) ?? []).filter(x => lrigs.includes(x))]);
  return [...out, ...lrigs.filter(n => !out.includes(n))];
}

/** 《創鍵の巫女　マユ》＝SP のカードのうち、キーのカードとして1枚だけ別に載せるもの。 */
const KEY_ONLY_SP = 'SP38-006';

/** パックの番号だけを見たときに、このフォーマットで使えるはずの番号か（SP・WDA は1枚ずつ決まっているので false）。 */
function usableByPack(num: string, format: DeckFormat): boolean {
  if (officialFormatIconsOf(num.toUpperCase())) return false;
  const pools = KEY_EXCEPTION_NUMS.includes(num) ? ['legacy'] : poolsOfCardNum(num);
  return FORMAT_POOLS[format].some(p => pools.includes(p));
}

/**
 * 「使用できるパック」の一覧からは分からないカード（使える例外・使えない例外）。
 * 🆕2026-12-23（ユーザー訂正）＝キー＋レガシーに例外は無い／レガシーは「キーでも使える4枚」と SP・WDA の一覧を載せない（どちらもレガシーのカード）。
 * ⚠禁止カード（繭の部屋）はどのフォーマットでも使えないので載せない。
 * @param cards デッキに入れられるカードの本体（トークンを除く）
 */
export function formatExceptionGroups(
  format: DeckFormat, cards: readonly CardData[], variantNumIndex: Map<string, string[]>,
): FormatExceptionGroup[] {
  if (format === 'allstar' || format === 'keylegacy') return [];
  const pools = FORMAT_POOLS[format];
  const hasLegacy = pools.includes('legacy');
  const keyException: string[] = [], wxex: string[] = [], sp: string[] = [], spLrigs: string[] = [], unusable: string[] = [];
  for (const c of cards) {
    if (MAYU_ROOM_BANNED.includes(c.CardNum)) continue;
    const nums = [c.CardNum, ...(variantNumIndex.get(c.CardName) ?? [])];
    const allowed = cardAllowedInFormat(c, format, variantNumIndex);
    const byPack = nums.some(n => usableByPack(n, format));
    // 🆕2026-12-23（ユーザー指定）＝レガシーの「使えない」には SP のうちキーだけの SP38-006 も載せる。
    if (!allowed) { if (byPack || (format === 'legacy' && c.CardNum === KEY_ONLY_SP)) unusable.push(c.CardNum); continue; }
    if (KEY_EXCEPTION_NUMS.includes(c.CardNum)) { if (!hasLegacy) keyException.push(c.CardNum); }
    else if (isKeyLegacyOnlyCardNum(c.CardNum)) wxex.push(c.CardNum);
    else if (!byPack && !hasLegacy) {
      // 🆕2026-12-23（ユーザー指定）＝キーでは、SP などで再録されたルリグは再録カードの一覧に合わせ、レベル０のルリグは載せない。
      if (format !== 'key' || c.Type !== 'ルリグ') sp.push(c.CardNum);
      else if (Number(c.Level) !== 0) spLrigs.push(c.CardNum);
    }
  }
  return [
    { id: 'unusable', usable: false, note: 'WX22・SP のカードですが、キーのカードとして扱うため使えません。', nums: unusable },
    { id: 'key-exception', usable: true, note: 'WX22 のカードですが、キーのカードとして扱うため使えます。', nums: keyException },
    { id: 'wxex', usable: true, note: 'WXEX のカードですが、使用できるパックなどにも収録されているので使えます。', nums: wxex },
    { id: 'sp', usable: true, note: 'SP は使えるフォーマットが1枚ずつ決まっています。SP に収録されていることで使えるカードです。', nums: sp },
    { id: 'key-reprint', usable: true, title: '採録されたカード', note: 'キーセレクションで採録されて使用可能なカードです。', nums: format === 'key' ? withReprintLrigs(keyReprintCardNums(cards, variantNumIndex), spLrigs) : [] },
  ].filter(g => g.nums.length > 0);
}

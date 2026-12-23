import type { CardData } from '../types';
import {
  cardAllowedInFormat, FORMAT_POOLS, KEY_EXCEPTION_NUMS, LEGACY_ALSO, isKeyLegacyOnlyCardNum, officialFormatIconsOf, poolsOfCardNum,
  type DeckFormat,
} from './deckFormat';
import { MAYU_ROOM_BANNED } from './mayuRoom';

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
  mixed: 'SP・WDA の一部',
} as const;

/** 使用できるパック。 */
export const FORMAT_PACKS: Record<DeckFormat, readonly string[]> = {
  diva: [...PACKS.diva, PACKS.mixed],
  divakey: [...PACKS.diva, ...PACKS.key, PACKS.mixed],
  key: [...PACKS.key, PACKS.mixed],
  keylegacy: [...PACKS.key, ...PACKS.legacy, 'WXEX1・WXEX2', PACKS.mixed],
  legacy: [...PACKS.legacy, PACKS.mixed],
  allstar: ['すべてのパック'],
};

export interface FormatExceptionGroup { id: string; usable: boolean; note: string; nums: string[] }

/** パックの番号だけを見たときに、このフォーマットで使えるはずの番号か（SP・WDA は1枚ずつ決まっているので false）。 */
function usableByPack(num: string, format: DeckFormat): boolean {
  if (officialFormatIconsOf(num.toUpperCase())) return false;
  const pools = KEY_EXCEPTION_NUMS.includes(num) ? ['legacy'] : poolsOfCardNum(num);
  return FORMAT_POOLS[format].some(p => pools.includes(p));
}

/**
 * 「使用できるパック」の一覧からは分からないカード（使える例外・使えない例外）。
 * ⚠禁止カード（繭の部屋）はどのフォーマットでも使えないので載せない。
 * @param cards デッキに入れられるカードの本体（トークンを除く）
 */
export function formatExceptionGroups(
  format: DeckFormat, cards: readonly CardData[], variantNumIndex: Map<string, string[]>,
): FormatExceptionGroup[] {
  if (format === 'allstar') return [];
  const pools = FORMAT_POOLS[format];
  const hasKey = pools.includes('key'), hasLegacy = pools.includes('legacy');
  const keyException: string[] = [], wxex: string[] = [], legacyAlso: string[] = [], mixed: string[] = [], unusable: string[] = [];
  for (const c of cards) {
    if (MAYU_ROOM_BANNED.includes(c.CardNum)) continue;
    const nums = [c.CardNum, ...(variantNumIndex.get(c.CardName) ?? [])];
    const allowed = cardAllowedInFormat(c, format, variantNumIndex);
    const byPack = nums.some(n => usableByPack(n, format));
    if (!allowed) { if (byPack) unusable.push(c.CardNum); continue; }
    if (KEY_EXCEPTION_NUMS.includes(c.CardNum)) { if (!hasLegacy) keyException.push(c.CardNum); }
    else if (isKeyLegacyOnlyCardNum(c.CardNum)) { if (!pools.includes('keylegacy')) wxex.push(c.CardNum); }
    else if (!byPack) {
      if (!hasKey && nums.some(n => LEGACY_ALSO.has(n))) legacyAlso.push(c.CardNum);
      else mixed.push(c.CardNum);
    }
  }
  return [
    { id: 'unusable', usable: false, note: 'WX22 のカードですが、キーのカードとして扱うため使えません。', nums: unusable },
    { id: 'key-exception', usable: true, note: 'WX22 のカードですが、キーのカードとして扱うため使えます。', nums: keyException },
    { id: 'legacy-also', usable: true, note: 'キーのカードですが、レガシーでも使えます。', nums: legacyAlso },
    { id: 'wxex', usable: true, note: 'WXEX のカードですが、使用できるパックなどにも収録されているので使えます。', nums: wxex },
    { id: 'mixed', usable: true, note: 'SP・WDA は使えるフォーマットが1枚ずつ決まっています。上のパックには収録されていませんが、SP・WDA に収録されていることで使えるカードです。', nums: mixed },
  ].filter(g => g.nums.length > 0);
}

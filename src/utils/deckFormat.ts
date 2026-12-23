import type { CardData, Deck } from '../types';
import officialFormatIcons from '../data/officialFormatIcons.json';

// 🆕**デッキフォーマット（カードプール）**（2026-09-20 ユーザー決定）。
//   **なぜ要るか**＝プールごとにカードの強さが違うので、混ぜると対戦が成立しない。
//   CPU デッキにも設定を持たせ、ランダム選出をフォーマットで絞れるようにする。
//
// - **ディーバ**＝`WXDi*` / `PR-Di*` / `SPDi*` と **`WX24` 以降**。🔑**WX は数値で判定する**＝`WX27` 以降が出ても自動で入る。
// - 🆕**キー**（2026-12-04 ユーザー決定）＝`WXK*` / `WDK*` / `PR-K*` / `SPK*` と `WX22-006`（《差し伸べし者　タウィル》）・
//   `WX22-020`（《コードアクセル　ファイトラ》・2026-12-23 ユーザー指摘）だけ。
// - 🆕**WDA・SP** は混ざる＝公式のフォーマット表示で1枚ずつ（`src/data/officialFormatIcons.json`）。
// - **レガシー**＝ディーバとキー以外（2026-12-04 にキーを外した）。
// - 🆕**キー＋レガシー**／**ディーバ＋キー**（2026-12-15 ユーザー決定）＝2つのプールの和＝どちらかで使える札なら入る。
// - **オールスター**＝すべて（制限なし）。
// - 🆕**`WXEX` の番号の札**（2026-12-18 ユーザー決定）＝**キー＋レガシー**（とオールスター）だけ＝キーにもレガシーにも入らない
//   （専用のプール `keylegacy`）。🔴**ほかのパックの再録があればそのプールでも使える**（2026-12-18 ユーザー指摘＝
//   《真名の巫女　マユ》は本体 `WXEX2-84`・再録 `WD13-001`＝レガシーに入る。初版は本体が WXEX なら再録を見ず、レガシーに入らなかった）。
//
// 🔴🔑**判定は「本体の番号」だけでは足りない**（2026-09-20 実測）＝再録・別絵柄は
//   `CardData_Variants.csv` へ退避してあり、本体は**最初に収録されたパックの番号しか持たない**。
//   **本体がレガシー番号なのにディーバ期の再録がある札が 91枚**あり（`WD03-005 コード・ピルルク` →
//   `WXDi-D09-P01` など、ディーバのセンタールリグ群がここに入る）、本体だけで判定すると
//   **ディーバのデッキに自分のルリグを入れられなくなる**。⇒ **本体と避難先のどれか1つが
//   その期の番号なら、そのフォーマットで使える**（逆向き＝ディーバ番号にレガシー期の再録は 0枚）。

export type DeckFormat = 'diva' | 'legacy' | 'key' | 'keylegacy' | 'divakey' | 'allstar';

/** カードの使えるプール（フォーマットの部品）。 */
type CardPool = 'diva' | 'key' | 'legacy' | 'keylegacy';

// 並び＝デッキ一覧の見出し・フォーマット設定・CPU デッキの選び方の順（2026-12-04 ユーザー指定＝ディーバ・キー・レガシー・オールスター。
//   2026-12-15 ユーザー指定＝ディーバ・ディーバ＋キー・キー・キー＋レガシー・レガシー・オールスター）。
export const DECK_FORMATS: readonly DeckFormat[] = ['diva', 'divakey', 'key', 'keylegacy', 'legacy', 'allstar'] as const;

export const DECK_FORMAT_JA: Record<DeckFormat, string> = {
  diva: 'ディーバ',
  legacy: 'レガシー',
  key: 'キー',
  keylegacy: 'キー＋レガシー',
  divakey: 'ディーバ＋キー',
  allstar: 'オールスター',
};

/**
 * ルリグの色の同時使用制限（`lrigColorClash`）を掛けるフォーマット。
 * 🆕2026-12-20（ユーザー報告 `a3c15151`）＝**ディーバとディーバ＋キーだけ**（2026-12-15 はオールスターにも掛けていた）。
 */
export function formatChecksLrigColor(format: DeckFormat): boolean {
  return format === 'diva' || format === 'divakey';
}

/**
 * 🆕2026-12-20（ユーザー報告 `a3c15151`）＝**アシスト左右のルリグを使えるフォーマットか**。
 * キー・キー＋レガシー・レガシーでは場に出せない（センターだけ）＝編成で指定できない・ボタンも出さない。
 */
export function formatUsesAssistLrig(format: DeckFormat): boolean {
  return format !== 'key' && format !== 'keylegacy' && format !== 'legacy';
}

/** フォーマットが入れてよいプール（オールスターは全部）。 */
export const FORMAT_POOLS: Record<DeckFormat, readonly CardPool[]> = {
  diva: ['diva'],
  key: ['key'],
  legacy: ['legacy'],
  keylegacy: ['key', 'legacy', 'keylegacy'],
  divakey: ['diva', 'key'],
  allstar: ['diva', 'key', 'legacy', 'keylegacy'],
};

/**
 * 対戦の部屋の「相手が使えるフォーマット」（`rooms.guest_format`）＝**選んだものだけが使える**（オールスターを選んでもディーバは含まない）。
 * DB には `diva,key` の形で並べて入れる。⚠読めない・空は `[]`＝**制限なし**。
 */
export function parseFormatList(v: string | null | undefined): DeckFormat[] {
  const parts = (v ?? '').split(',');
  return DECK_FORMATS.filter(f => parts.includes(f));
}
export const formatListToText = (formats: readonly DeckFormat[]): string => DECK_FORMATS.filter(f => formats.includes(f)).join(',');

/** ディーバ期に含める `WX` の最小番号。⚠**上限は設けない**＝新しい弾は自動でディーバになる。 */
export const DIVA_WX_FROM = 24;

/**
 * 🆕2026-12-04（ユーザー指摘）＝**WDA と SP はキー／ディーバ／レガシーが混ざっている**＝パック番号では決まらない。
 * 公式のカード詳細ページのフォーマット欄（キーのアイコン／ディーヴァのアイコン）を本体と絵柄違いの全部で読み取った表
 * （`src/data/officialFormatIcons.json`）で1枚ずつ判定する。**表の家族に当たる番号でアイコンが無い札はレガシー**。
 * ⚠その家族のカードを足したら公式ページで測り直す（`scripts/archive/fetchOfficialFormats.mjs`）。
 */
const OFFICIAL_FAMILIES = Object.values(officialFormatIcons.families).map(src => new RegExp(src));
const OFFICIAL_ICONS: Record<string, string> = officialFormatIcons.icons;
export const LEGACY_ALSO: ReadonlySet<string> = new Set(officialFormatIcons.legacyAlso);
/** 公式の表示で判定する番号なら、その札のアイコン（'key'／'diva' の並び。無ければ空）。表の外の番号は null。 */
export function officialFormatIconsOf(n: string): string[] | null {
  if (!OFFICIAL_FAMILIES.some(re => re.test(n))) return null;
  return (OFFICIAL_ICONS[n] ?? '').split('+').filter(Boolean);
}

/** カード番号1つがディーバ期のものか。 */
export function isDivaCardNum(cardNum: string): boolean {
  const n = cardNum.toUpperCase();
  const official = officialFormatIconsOf(n);
  if (official) return official.includes('diva');
  if (n.startsWith('WXDI')) return true;
  if (n.startsWith('PR-DI')) return true;
  if (n.startsWith('SPDI')) return true;
  // ⚠`WXK01` `WXEX1` は `WX` で始まるが直後が数字2桁でない＝ここには入らない。
  const m = /^WX(\d{2})/.exec(n);
  return !!m && Number(m[1]) >= DIVA_WX_FROM;
}

/** 番号は `WX22` だがキーのカードとして扱う番号（2026-12-04・2026-12-23 ユーザー決定）。 */
export const KEY_EXCEPTION_NUMS: readonly string[] = ['WX22-006', 'WX22-020'];

/** カード番号1つがキーのものか（`WXK`・`WDK`・`PR-K`・`SPK` と `WX22-006`・`WX22-020`）。 */
export function isKeyCardNum(cardNum: string): boolean {
  const n = cardNum.toUpperCase();
  const official = officialFormatIconsOf(n);
  if (official) return official.includes('key');
  if (/^(WXK|WDK|SPK)\d/.test(n)) return true;
  // 🔴2026-12-04（ユーザー指摘）＝`WDK-F01-02` の形（100枚・公式は全部キーのアイコン）を取りこぼしてレガシーに数えていた。
  if (/^WDK-F\d/.test(n)) return true;
  if (/^PR-K\d/.test(n)) return true;
  // ⚠`WX22-0060` のような別番号を拾わない（直後が数字でない）。
  return KEY_EXCEPTION_NUMS.some(x => n.startsWith(x) && !/^\d/.test(n.slice(x.length)));
}

/** カード番号1つが使えるプール（ふつうは1つ。WDA にはキーとディーバの両方の札がある）。ディーバにもキーにも入らない番号はレガシー。 */
/** `WXEX` の番号か（キー＋レガシーにだけ入る札）。⚠`WXK` などを拾わない。 */
export function isKeyLegacyOnlyCardNum(cardNum: string): boolean {
  return /^WXEX\d/.test(cardNum.toUpperCase());
}

export function poolsOfCardNum(cardNum: string): CardPool[] {
  if (isKeyLegacyOnlyCardNum(cardNum)) return ['keylegacy'];
  const pools: CardPool[] = [];
  if (isDivaCardNum(cardNum)) pools.push('diva');
  if (isKeyCardNum(cardNum)) pools.push('key');
  // 🆕2026-12-06（ユーザー決定）＝キーのアイコンでもレガシーで使える札（`officialFormatIcons.json` の `legacyAlso`）。
  if (pools.length && LEGACY_ALSO.has(cardNum.toUpperCase())) pools.push('legacy');
  return pools.length ? pools : ['legacy'];
}

/** そのカードが**どのプールに存在するか**（本体＋避難先の全印刷を見る）。両方 true になる札がある（再録）。 */
export function cardPoolsOf(
  card: Pick<CardData, 'CardNum' | 'CardName'>,
  variantNumIndex: Map<string, string[]>,
): { diva: boolean; legacy: boolean; key: boolean; keylegacy: boolean } {
  // 🔑再録・別絵柄があれば、そのどれかの番号のプールで使える（例＝キーの札がレガシー期にも再録されていれば両方）。
  const pools = [card.CardNum, ...(variantNumIndex.get(card.CardName) ?? [])].flatMap(poolsOfCardNum);
  return { diva: pools.includes('diva'), legacy: pools.includes('legacy'), key: pools.includes('key'), keylegacy: pools.includes('keylegacy') };
}

/** このカードをこのフォーマットのデッキに入れられるか。 */
export function cardAllowedInFormat(
  card: Pick<CardData, 'CardNum' | 'CardName'>,
  format: DeckFormat,
  variantNumIndex: Map<string, string[]>,
): boolean {
  if (format === 'allstar') return true;
  const pools = cardPoolsOf(card, variantNumIndex);
  return FORMAT_POOLS[format].some(p => pools[p]);
}

/**
 * デッキの中身からフォーマットを推定する（**明示設定が無いデッキの既定値**）。
 * 🔑**「そのプールにしか無い札」で決める**＝両プールに在る再録（サーバント等）だけのデッキは決め手が無いので
 *   `allstar`（＝制限なし）に倒す。両方の専用札が居るデッキも `allstar`（そこでしか組めない）。
 */
export function detectDeckFormat(
  cardNums: string[],
  cardMap: Map<string, CardData>,
  variantNumIndex: Map<string, string[]>,
): DeckFormat {
  // 🆕2026-12-04＝3つのプール＝**全カードが使えるプールの共通部分**が1つに決まればそれ、それ以外（0個＝混在／2個以上＝決め手なし）は `allstar`。
  //   （2プールのときの「専用札で決める」と同じ答えになる。）
  // 🆕2026-12-15＝共通部分が空（専用札が混ざる）なら、2つのプールの和のフォーマット（キー＋レガシー／ディーバ＋キー）に全部入るかを見る。
  // 🆕2026-12-18＝`WXEX` の札はプール `keylegacy` だけ＝`WXEX` だけのデッキは共通部分が {keylegacy} ＝キー＋レガシー。
  let common: Set<CardPool> = new Set(['diva', 'legacy', 'key', 'keylegacy']);
  const cardPools: ReturnType<typeof cardPoolsOf>[] = [];
  for (const num of cardNums) {
    const card = cardMap.get(num);
    if (!card) continue;
    const pools = cardPoolsOf(card, variantNumIndex);
    cardPools.push(pools);
    common = new Set([...common].filter(p => pools[p]));
  }
  // ⚠キーにもレガシーにも居る札（再録）は keylegacy を持たない＝共通部分が {key, legacy} のときは決め手なし（従来どおり）。
  if (common.size === 1) return [...common][0];
  if (common.size === 0) {
    for (const f of ['keylegacy', 'divakey'] as const) {
      if (cardPools.every(pools => FORMAT_POOLS[f].some(p => pools[p]))) return f;
    }
  }
  return 'allstar';
}

/**
 * **実効フォーマット**＝明示設定があればそれ、無ければ中身からの推定。
 * 🔑**`format` が無いのは「このフォーマット機能より前に作られたデッキ」**＝DB を書き戻さずに分類できるようにしてある
 *   （新しく作るデッキは作成時に選んだフォーマットを持つ＝2026-12-20）。
 */
export function effectiveDeckFormat(
  deck: Pick<Deck, 'format' | 'mainDeck' | 'lrigDeck'>,
  cardMap: Map<string, CardData>,
  variantNumIndex: Map<string, string[]>,
): DeckFormat {
  return deck.format ?? detectDeckFormat([...deck.lrigDeck, ...deck.mainDeck], cardMap, variantNumIndex);
}

/** デッキに入っている「いまのフォーマットでは使えない」カード番号（重複はそのまま）。 */
export function outOfFormatCardNums(
  deck: Pick<Deck, 'format' | 'mainDeck' | 'lrigDeck'>,
  cardMap: Map<string, CardData>,
  variantNumIndex: Map<string, string[]>,
): string[] {
  const format = effectiveDeckFormat(deck, cardMap, variantNumIndex);
  if (format === 'allstar') return [];
  return [...deck.lrigDeck, ...deck.mainDeck].filter(num => {
    const card = cardMap.get(num);
    return !!card && !cardAllowedInFormat(card, format, variantNumIndex);
  });
}

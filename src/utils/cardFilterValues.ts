/**
 * デッキ編成の絞り込み（タイプ・クラス）で、**「/」（全角「／」も）で区切られた値を1つずつの選択肢にする**（2026-10-23 ユーザー要望）。
 *
 * 🔴旧＝カードデータの値をそのまま並べていた＝「精像：悪魔/精械：電機」「シグニ/クラフト」が**それぞれ1つの選択肢**になり、
 *   クラスの欄が 218 種まで伸びていた（うち「/」入り 71 種）。しかもそれを選ぶと、その組み合わせのカードしか出なかった。
 * 🔑**後ろ側が頭を省いた形がある**＝「精武：アーム/ウェポン」は 精武：アーム と 精武：ウェポン。
 *   ⚠ただし頭を補うのは**補った形が他のカードに実在するときだけ**＝「奏械：バーチャル/世怜音女学院」の 世怜音女学院 は単独のクラス。
 */
import type { CardData } from '../types';

const SPLIT = /[/／]/;

/** 「：」を含む部分（＝頭つきの正式な形）の集合。頭を補ってよいかの判定に使う。 */
export function knownPrefixedClasses(cards: readonly CardData[]): Set<string> {
  const known = new Set<string>();
  for (const c of cards) for (const p of (c.CardClass ?? '').split(SPLIT)) if (p.includes('：')) known.add(p.trim());
  return known;
}

/** カードのクラスを1つずつに分ける。 */
export function splitCardClasses(raw: string | undefined, known: ReadonlySet<string>): string[] {
  let prefix = '';
  const out: string[] = [];
  for (const part of (raw ?? '').split(SPLIT).map(s => s.trim()).filter(Boolean)) {
    const m = /^(.+?)：/.exec(part);
    if (m) { prefix = m[1]; out.push(part); continue; }
    const withPrefix = prefix ? `${prefix}：${part}` : '';
    out.push(withPrefix && known.has(withPrefix) ? withPrefix : part);
  }
  return [...new Set(out)];
}

/** カードのタイプを1つずつに分ける（「シグニ/クラフト」→ シグニ・クラフト）。 */
export function splitCardTypes(raw: string | undefined): string[] {
  return [...new Set((raw ?? '').split(SPLIT).map(s => s.trim()).filter(Boolean))];
}

/**
 * 🆕2026-12-02（ユーザー要望）＝クラスの絞り込みを「ルリグタイプ」と「種族」に分ける。
 * 🔑**カードのタイプで分ける**＝ルリグ・アシストルリグの CardClass はルリグタイプ（タマ・LION・夢限 …）、
 *   それ以外（シグニ・レゾナ・クラフト）の CardClass は種族（精像：天使・精元・闘争派 …）。値の字面では分けられない（チーム名がどちらにもある）。
 */
export function isLrigTypeCard(card: Pick<CardData, 'Type'>): boolean {
  return splitCardTypes(card.Type).some(t => t.includes('ルリグ'));
}

/** カードのルリグタイプ（ルリグ・アシストルリグだけ。それ以外は空）。 */
export function cardLrigTypes(card: CardData, known: ReadonlySet<string>): string[] {
  return isLrigTypeCard(card) ? splitCardClasses(card.CardClass, known).filter(v => v !== '-') : [];
}

/**
 * 🆕2026-12-02（ユーザー要望）＝カードの「限定」欄のルリグタイプ（「ウリス限定」→ ウリス／「ウリス/グズ子限定」→ ウリス・グズ子）。限定なし（空・「-」）は空。
 * ⚠表記をそろえて返す（NFKC＝「ＬｏＶ限定」と ルリグの「LoV」を同じにする）。
 */
export function cardRestrictionLrigTypes(card: Pick<CardData, 'Restriction'>): string[] {
  const r = (card.Restriction ?? '').trim();
  if (!r || r === '-') return [];
  return r.replace(/限定$/, '').split(SPLIT).map(s => s.trim().normalize('NFKC')).filter(Boolean);
}

/** 🆕2026-12-02＝「限定」欄があるか（限定あり／なしの絞り込み）。 */
export const hasLrigRestriction = (card: Pick<CardData, 'Restriction'>): boolean => cardRestrictionLrigTypes(card).length > 0;

/**
 * 🆕2026-12-02（ユーザー要望）＝ルリグタイプの絞り込み＝ルリグ・アシストルリグはそのルリグタイプ、
 * **それ以外（シグニ・スペル・アーツ …）はそのルリグタイプ限定のカード**（限定なしのカードは出さない）。
 * ⚠部分一致にしない＝「タマ」で「タマゴ限定」を拾わない。
 */
export function matchesLrigTypeFilter(card: CardData, lrigType: string, known: ReadonlySet<string>): boolean {
  if (!lrigType) return true;
  if (isLrigTypeCard(card)) return cardLrigTypes(card, known).includes(lrigType);
  return cardRestrictionLrigTypes(card).includes(lrigType.normalize('NFKC'));
}

/**
 * 🆕2026-12-06（ユーザー要望＝バグ報告 `c9cb939a`）＝「限定」（あり／なし）とルリグタイプの絞り込みを合わせた判定。
 * 🔑**「限定なし」とルリグタイプ「タマ」を一緒に選ぶと、限定のないカードとタマ限定のカードの両方を出す**
 *   （デッキを組むときに使えるカード全部）。旧＝2つを AND で掛けていたので、限定なしのカードはタマ限定に当たらず
 *   **ルリグ以外が1枚も出なかった**。
 * それ以外の組み合わせは従来どおり（どちらか一方だけ／「限定あり」＋タマ＝タマ限定だけ）。
 */
export function matchesRestrictionAndLrigType(
  card: CardData, restriction: ReadonlySet<'yes' | 'no'>, lrigType: string, known: ReadonlySet<string>,
): boolean {
  const restricted = hasLrigRestriction(card);
  // 「限定なし」＋ルリグタイプ＝限定のないカード（ルリグ以外）か、そのルリグタイプに当たるカード（＝その限定・そのルリグ）。
  if (lrigType && restriction.has('no')) return (!restricted && !isLrigTypeCard(card)) || matchesLrigTypeFilter(card, lrigType, known);
  if (restriction.size && !restriction.has(restricted ? 'yes' : 'no')) return false;
  return matchesLrigTypeFilter(card, lrigType, known);
}

/** カードの種族（ルリグ・アシストルリグ以外。ルリグは空）。 */
export function cardSigniClasses(card: CardData, known: ReadonlySet<string>): string[] {
  return isLrigTypeCard(card) ? [] : splitCardClasses(card.CardClass, known).filter(v => v !== '-');
}

/** 🆕2026-12-02＝種族の絞り込みの「ディソナ」（値はクラス名と重ならない番兵）。ディソナ＝CSV の Story が 'Dissona'（`TargetFilter.isDisona` と同じ判定）。 */
export const DISONA_CLASS_FILTER = '__disona__';
export const isDisonaCard = (card: Pick<CardData, 'Story'>): boolean => card.Story === 'Dissona';

/**
 * 🆕2026-12-02（ユーザー要望）＝種族の絞り込みは「：」の前と後を別々の選択肢にする（同じ名前は1つ）。
 * 例＝「精像：天使」は 精像 と 天使 ＝「天使」を選ぶと 精像：天使 も 奏像：天使 も出る／「精像」を選ぶと 精像：〜 が全部出る。
 * 「：」の無い種族（精元・闘争派 …）はそのまま。
 */
export function cardSigniClassParts(card: CardData, known: ReadonlySet<string>): string[] {
  return [...new Set(cardSigniClasses(card, known).flatMap(cl => cl.split('：').map(p => p.trim()).filter(Boolean)))];
}

/** 🆕2026-12-27（ユーザー要望）＝2つの種族をまとめた選択肢（どちらかの種族を持つカードが出る）。 */
export const SIGNI_CLASS_PAIRS: readonly string[] = ['アーム/ウェポン', '鉱石/宝石', '空獣/地獣'];

/**
 * 🆕2026-12-02（ユーザー指定）＝種族の選択肢の並び。ここに無い種族（新しいパックなど）は、書いた分の後ろに五十音順で並ぶ（ディソナはさらにその後ろ＝画面側）。
 */
export const SIGNI_CLASS_ORDER: readonly string[] = [
  '天使', '悪魔', '美巧', 'アーム', 'ウェポン', 'アーム/ウェポン', '遊具', '毒牙', '鉱石', '宝石', '鉱石/宝石', '植物', '原子', '宇宙', '電機', '古代兵器', '迷宮',
  '水獣', '空獣', '地獣', '空獣/地獣', '龍獣', '凶蟲', '武勇', '調理', '怪異', 'トリック', '英知', '微菌', '乗機', '紅蓮', 'バーチャル',
  '世怜音女学院', '精元', '奏元', 'プリパラ', '電音部', 'ブルアカ', '解放派', '闘争派', '防衛派', 'プリオケ',
];

/** 種族の選択肢＝「：」の前（大分類）と、それ以外（「：」の後ろ・「：」の無い種族）。 */
export function signiClassOptions(cards: readonly CardData[], known: ReadonlySet<string>): { categories: string[]; names: string[] } {
  const categories = new Set<string>();
  const names = new Set<string>();
  for (const c of cards) for (const cl of cardSigniClasses(c, known)) {
    const i = cl.indexOf('：');
    if (i >= 0) { categories.add(cl.slice(0, i).trim()); names.add(cl.slice(i + 1).trim()); } else names.add(cl);
  }
  for (const pair of SIGNI_CLASS_PAIRS) if (pair.split('/').every(n => names.has(n))) names.add(pair);
  const ja = (a: string, b: string) => a.localeCompare(b, 'ja');
  const rank = (n: string) => { const i = SIGNI_CLASS_ORDER.indexOf(n); return i >= 0 ? i : SIGNI_CLASS_ORDER.length; };
  return {
    categories: [...categories].sort(ja),
    names: [...names].filter(n => !categories.has(n)).sort((a, b) => rank(a) - rank(b) || ja(a, b)),
  };
}

/**
 * 🆕2026-12-24（ユーザー要望）＝種族で絞っているときに「シグニ」「レゾナ」以外のタイプ（アーツ・スペル・ルリグ …）のボタンを押したら、
 *   そのタイプのカードは**種族の絞り込みを無視して**出す（種族を持たないので、旧＝1枚も出なかった）。シグニも一緒に選んでいれば、シグニは種族で絞ったまま。
 * ⚠「ディソナ」は種族ではなく、アーツやスペルにもある印＝無視しない。
 */
export function matchesClassFilterForTypes(card: CardData, filter: string, known: ReadonlySet<string>, types: ReadonlySet<string>): boolean {
  if (filter !== DISONA_CLASS_FILTER && splitCardTypes(card.Type).some(t => types.has(t) && t !== 'シグニ' && t !== 'レゾナ')) return true;
  return matchesSigniClassFilter(card, filter, known);
}

/** 種族の絞り込みに当たるか（`filter` は `cardSigniClassParts` の1つか `SIGNI_CLASS_PAIRS` の1つか `DISONA_CLASS_FILTER`）。 */
export function matchesSigniClassFilter(card: CardData, filter: string, known: ReadonlySet<string>): boolean {
  if (!filter) return true;
  if (filter === DISONA_CLASS_FILTER) return isDisonaCard(card);
  const wanted = SIGNI_CLASS_PAIRS.includes(filter) ? filter.split('/') : [filter];
  return cardSigniClassParts(card, known).some(p => wanted.includes(p));
}

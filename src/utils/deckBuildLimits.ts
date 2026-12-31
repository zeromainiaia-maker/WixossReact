import type { CardData } from '../types';
import { isLrigCard } from '../types';
import type { StubAction } from '../types/effects';
import { cardAllowedInFormat, effectiveDeckFormat, formatChecksLrigColor, type DeckFormat } from './deckFormat';
import { cardWithinPackLimit } from './packLimit';
import { mayuRoomBlock } from './mayuRoom';

/** 構築ルールの枚数上限（表示にも使うので `DeckEditorScreen` から import する）。 */
export const MAIN_MAX = 40;
export const LB_MAX = 20;
export const LRIG_MAX = 10;
export const LRIG_EXTRA_MAX = 2;
export const COPY_MAX = 4;
export const LRIG_COPY_MAX = 1;
export const TEAM_PIECE_MAX = 1;

/** ルリグデッキの「＋2枠」に入る札（ピース／チームピース）。 */
export const isExtraLrigCard = (card: CardData) =>
  card.Type === 'ピース' || card.Type === 'チームピース';

/**
 * 🆕2026-11-30（ユーザー要望）＝**表と裏をまとめて入れる両面レゾナ**（表＝A・裏＝B。どちらもパックの CSV にある）。
 * どちらかを入れると**両方が入り**、外すと両方外れる（`DeckEditorScreen` の addCard／removeCard）。
 * **2枚で10枠の1枚分**＝裏は枠に数えない（`countsAsLrigSlot`）。
 * 🔴旧＝裏だけを `SPECIAL_EXTRA_CARD_NUMS` で「＋2枠」（ピースと同じ枠）に入れていた＝表と裏を別々に入れる形で、
 *   2組入れるとピースが1枚も入らなかった。
 * ⚠対戦では表と裏は別々のカードとしてルリグデッキに居る（`PR-470A` の効果がルリグデッキから《紗倉ひびき》を出す等）。
 * ⚠組が増えたら golden「両面レゾナ」が落ちる（パックにある両面の組と突き合わせている）。
 */
const PAIRED_FACES: [string, string][] = [
  ['WX13-005A', 'WX13-005B'], ['WX13-006A', 'WX13-006B'], ['WX14-006A', 'WX14-006B'], ['PR-470A', 'PR-470B'],
  // 🆕2026-11-30（ユーザー確認＝両面カード）＝キー《Ｓｔｉｒｒｅｄ　Ｈｅｒｏｉｎｅｓ》と裏の《レゾネーター》（種類はシグニ）。
  ['PR-K065A', 'PR-K065B'],
];
const PAIRED_FACE_OF = new Map(PAIRED_FACES.flatMap(([a, b]) => [[a, b], [b, a]] as [string, string][]));
export const PAIRED_FACE_NUMS: readonly (readonly [string, string])[] = PAIRED_FACES;
/** 両面レゾナのもう片方の面の番号（両面レゾナでなければ undefined）。 */
export const pairedFaceOf = (cardNum: string) => PAIRED_FACE_OF.get(cardNum);
/**
 * ルリグデッキに入る札か＝ルリグ系の種類、または**両面の組の面**（`PR-K065B`《レゾネーター》は種類がシグニでも
 * 表のキーと一緒にルリグデッキへ入る）。⚠デッキの追加と上限の判定はこの1本で振り分ける。
 */
export const goesToLrigDeck = (card: CardData) => isLrigCard(card) || pairedFaceOf(card.CardNum) !== undefined;
/** ルリグデッキの10枠に数える札か（＋2枠の札と、両面レゾナの裏は数えない）。 */
export const countsAsLrigSlot = (card: CardData) =>
  !isExtraLrigCard(card) && !(pairedFaceOf(card.CardNum) && /B$/.test(card.CardNum));
/** ルリグデッキの10枠の使用数。 */
export const lrigSlotCount = (lrigDeck: readonly string[], cardMap: Map<string, CardData>) =>
  lrigDeck.filter(n => { const c = cardMap.get(n); return c && countsAsLrigSlot(c); }).length;

/**
 * チームピースか＝ルリグデッキに合計1枚まで（`TEAM_PIECE_MAX`）。CSV の `Type` で判定する（2026-12-24 ユーザー決定）。
 * 🔴旧＝原文が【使用条件】【チーム】で始まるかを見ており、先頭に「合計１枚までしか入れられない」の注釈が付く
 *   2枚（`WXDi-D09-H11`・`WXDi-P14-001`）を数えていなかった。
 */
export const isTeamPieceCard = (card: CardData) => card.Type === 'チームピース';

/**
 * 🆕**カードが課す「構築時」の制限**（2026-09-12・§5.3 `O-317`・`WXK03-003A`
 * 「このカードをルリグデッキに入れる場合、あなたのルリグデッキにはアーツを**３枚まで**しか入れられない」）。
 *
 * 🔴**これは実行時の制限ではない**＝engine のどの funnel にも乗らず、デッキ編集の枚数判定でしか効かない。
 *   旧 live はこの第1文を効果として1つも出していなかった＝**デッキに何枚でもアーツを入れられた**。
 * 🔑**原文 regex をここで書かない**＝判定は JSON の宣言（`STUB{LRIG_DECK_ARTS_LIMIT}` の `value`）だけを読む
 *   （`census:costtext` の「UI 層で原文を読む」型を増やさないため）。
 * ⚠**母集団は実測1カード**（`grep "ルリグデッキに入れる場合" public/data/CardData_*.csv`・2026-09-12）。
 *   他2枚の「しか入れられない」は【チーム】ピースのルール文で、既存の `TEAM_PIECE_MAX` が担当する。
 */
export function lrigDeckArtsCap(
  lrigDeck: string[],
  cardMap: Map<string, CardData>,
): number | undefined {
  let cap: number | undefined;
  for (const num of lrigDeck) {
    for (const eff of cardMap.get(num)?.effects ?? []) {
      if (eff.action?.type !== 'STUB') continue;
      const stub = eff.action as StubAction;
      if (stub.id !== 'LRIG_DECK_ARTS_LIMIT') continue;
      const max = typeof stub.value === 'number' ? stub.value : Number.parseInt(String(stub.value ?? ''), 10);
      if (!Number.isFinite(max)) continue;
      cap = cap === undefined ? max : Math.min(cap, max);
    }
  }
  return cap;
}

/** ルリグデッキ内のアーツ枚数（`lrigDeckArtsCap` と同じ数え方＝`Type` が「アーツ」の札だけ）。 */
export function lrigDeckArtsCount(lrigDeck: string[], cardMap: Map<string, CardData>): number {
  return lrigDeck.filter(num => cardMap.get(num)?.Type === 'アーツ').length;
}

/**
 * 🆕**ルリグの「ルリグタイプ」の集合**（`花代/ユヅキ` のような複合タイプがあるので必ず割って比べる）。
 * ⚠**`CardClass` がそのままルリグタイプ**（実測＝センター89種・アシスト57種で、アシストの57種は全部センター側にもある）。
 */
const lrigTypesOf = (card: CardData): string[] =>
  (card.CardClass ?? '').split(/[/／]/).map(s => s.trim()).filter(Boolean);

/** 2枚のルリグがルリグタイプを1つでも共有するか。 */
export function sharesLrigType(a: CardData, b: CardData): boolean {
  const bt = new Set(lrigTypesOf(b));
  return lrigTypesOf(a).some(t => bt.has(t));
}

/** カードの色（白赤青緑黒）の集合。無色は空集合。⚠`Color` 列は「白黒」のような連結形式。 */
const lrigColorsOf = (card: CardData): Set<string> =>
  new Set((card.Color ?? '').match(/[白赤青緑黒]/g) ?? []);

/**
 * 🆕2026-11-30（ユーザー決定）＝**ディーヴァセレクションの「色の異なるルリグの同時使用制限」**
 * （タカラトミー 2023-01-13 告知・2023-02-11 施行）。
 *   ①「色を持つレベル0のルリグ」と「同じルリグタイプを持ち、そのルリグと共通する色を持たないルリグ」は同時に使えない
 *     （白タマ Lv0 ＋ 赤タマ／赤カーニバルのアシスト ＋ 緑カーニバル Lv0 など）。
 *   ②「無色のレベル0のルリグ」と「同じルリグタイプを持ち、色を持つルリグ」は同時に使えない
 *     （実在2枚＝`WXK03-019`《夢限》／`SP35-028`《閉ざされし使　リワト＝ノル》。無色どうし＝夢限 -J- 等とは使える）。
 * ⇒ まとめると「**Lv0 のルリグ L と同じルリグタイプの他のルリグ X が共通する色を持たない（両方無色を除く）**」。
 * 🔑**判定に入るのはルリグデッキの「ルリグ」「アシストルリグ」だけ**＝両面ピースの裏面（《扉の俯瞰者　ウトゥルス》
 *   《未知の巫女　マユ》）はデッキに入らずピースとして扱う（記事の Q&A どおり構築時に参照されない）。
 * ⚠**レベル0 を軸にした規則**＝同タイプの Lv0 が無ければ Lv1 以上どうしは比べない。
 * @param involving 指定したときは、このカード番号が片側に入る組だけを見る（追加時の判定用）。
 * @returns 最初に見つかった食い違いの組（Lv0 側, 相手側）。無ければ null。
 */
export function lrigColorClash(
  lrigDeck: readonly string[],
  cardMap: Map<string, CardData>,
  involving?: string,
): [CardData, CardData] | null {
  const lrigs = lrigDeck.map(n => cardMap.get(n))
    .filter((c): c is CardData => !!c && (c.Type === 'ルリグ' || c.Type === 'アシストルリグ'));
  for (const lv0 of lrigs) {
    if (lv0.Type !== 'ルリグ' || lv0.Level !== '0') continue;
    const c0 = lrigColorsOf(lv0);
    for (const other of lrigs) {
      if (other === lv0 || !sharesLrigType(lv0, other)) continue;
      if (involving && lv0.CardNum !== involving && other.CardNum !== involving) continue;
      const c1 = lrigColorsOf(other);
      if (c0.size === 0 && c1.size === 0) continue;
      if (![...c0].some(col => c1.has(col))) return [lv0, other];
    }
  }
  return null;
}

/** `deckAddBlockReason` が返す「入れられない理由」。`null` なら入れられる。 */
export type DeckAddBlockReason =
  | 'COPY_MAX'            // 同名の上限（メイン4枚／ルリグ1枚）
  | 'LRIG_ARTS_CAP'       // `LRIG_DECK_ARTS_LIMIT` の上限にアーツが達している
  | 'LRIG_ARTS_OVER_CAP'  // 上限を課す札を後から入れようとしたが、既にアーツが超過している
  | 'TEAM_PIECE_MAX'      // 【チーム】ピースは1枚まで
  | 'LRIG_TYPE_CLASH'     // センタールリグと同じルリグタイプのアシストルリグ（§5.6 `C-9` `R-47`）
  | 'LRIG_COLOR_CLASH'    // 🆕ディーバ＝同じルリグタイプで共通する色を持たないルリグ（`lrigColorClash`）
  | 'LRIG_EXTRA_MAX'     // ＋2枠が満杯
  | 'LRIG_MAX'            // ルリグデッキ10枠が満杯
  | 'MAIN_MAX'            // メインデッキ40枚
  | 'LB_MAX'              // ライフバースト20枚
  | 'FORMAT'              // 🆕デッキフォーマット外のカードプール（`utils/deckFormat.ts`）
  | 'PACK_LIMIT'          // パック制限より後に登場したカード（`utils/packLimit.ts`）
  | 'MAYU_BANNED'         // 🆕繭の部屋＝禁止カード（`utils/mayuRoom.ts`）
  | 'MAYU_LIMITED'        // 🆕繭の部屋＝制限カードの上限
  | 'MAYU_EXCLUSIVE';     // 🆕繭の部屋＝同時に使えない札が入っている

/**
 * 🆕**「このカードをいま1枚足せるか」の唯一の判定**（2026-09-12・§5.1 `V-204`）。
 *
 * 🔴**なぜ1本にまとめたか**＝以前は同じ規則が**3箇所**に写経されていた
 * （`addCard` の早期 return／検索行の `canAdd`／デッキ行の `canAdd`）。
 * `O-317` のアーツ上限は `addCard` にしか足されておらず、**＋ボタンは押せるのに何も起きない**
 * （`addCard` は無言 `return`）＝理由も出ない無反応になっていた。デッキ行の `canAdd` は
 * **【チーム】ピースの上限も見ていなかった**。⇒ **`V-205` の `SigniSummonZoneModal` と同じ契約**
 * （「null でなければ置けない」）に揃え、**列挙式のコピーに戻さない**。
 *
 * ⚠**判定は JSON の宣言と CSV の列だけを読む**（原文 regex を増やさない）。
 */
export function deckAddBlockReason(
  card: CardData,
  deck: { mainDeck: string[]; lrigDeck: string[]; centerLrig?: string | null; format?: DeckFormat; packLimit?: string },
  cardMap: Map<string, CardData>,
  /**
   * 🆕`CardName` → 避難先（variant）番号（`utils/cardSearch.ts` の `buildVariantNumIndex`）。
   * 🔴**フォーマット判定に必須**＝本体の番号だけで見ると、ディーバ期に再録された 91枚
   *   （`WD03-005 コード・ピルルク` 等のセンタールリグ群）がディーバのデッキに入らなくなる。
   * ⚠テストなどで持っていないときは空の `Map` を渡す（**引数を省けるようにしない**＝
   *   省けると「渡し忘れ＝制限が黙って消える」事故が起きる）。
   */
  variantNumIndex: Map<string, string[]>,
): DeckAddBlockReason | null {
  const countByName = (list: string[]) =>
    list.filter(n => cardMap.get(n)?.CardName === card.CardName).length;

  // 🆕**フォーマットが最初**＝ほかの上限より根本的な「そのプールに無い札」なので、理由もこれを返す。
  const format = effectiveDeckFormat(deck, cardMap, variantNumIndex);
  if (!cardAllowedInFormat(card, format, variantNumIndex)) return 'FORMAT';
  if (!cardWithinPackLimit(card, deck.packLimit)) return 'PACK_LIMIT';
  // 🆕繭の部屋（禁止・制限・同時使用不可）＝フォーマットを問わず全デッキ。理由の詳細は画面が `mayuRoomBlock` を直接引く。
  const mayu = mayuRoomBlock(card, [...deck.mainDeck, ...deck.lrigDeck], cardMap);
  if (mayu) return mayu.kind === 'BANNED' ? 'MAYU_BANNED' : mayu.kind === 'LIMITED' ? 'MAYU_LIMITED' : 'MAYU_EXCLUSIVE';

  if (goesToLrigDeck(card)) {
    if (countByName(deck.lrigDeck) >= LRIG_COPY_MAX) return 'COPY_MAX';
    // 両面レゾナ＝もう片方の面が入っていれば、この面も入っている（表と裏はいつも一緒に入る）。
    const pairedNum = pairedFaceOf(card.CardNum);
    if (pairedNum && deck.lrigDeck.includes(pairedNum)) return 'COPY_MAX';
    // §5.3 `O-317`＝カードが課す構築時のアーツ上限。
    if (card.Type === 'アーツ') {
      const cap = lrigDeckArtsCap(deck.lrigDeck, cardMap);
      if (cap !== undefined && lrigDeckArtsCount(deck.lrigDeck, cardMap) >= cap) return 'LRIG_ARTS_CAP';
    } else {
      // 上限を課す札を**後から**入れる場合も、既に上限を超えていたら入れられない。
      const capAfter = lrigDeckArtsCap([...deck.lrigDeck, card.CardNum], cardMap);
      if (capAfter !== undefined && lrigDeckArtsCount(deck.lrigDeck, cardMap) > capAfter) return 'LRIG_ARTS_OVER_CAP';
    }
    if (isTeamPieceCard(card) && deck.lrigDeck.filter(n => { const c = cardMap.get(n); return c && isTeamPieceCard(c); }).length >= TEAM_PIECE_MAX) {
      return 'TEAM_PIECE_MAX';
    }
    // 🆕🔴**§5.6 `C-9` `R-47`（2026-09-17 ユーザー裁定）＝センタールリグと同じルリグタイプの
    //   アシストルリグは入れられない。** ⇒ 「同じルリグタイプのルリグが場に複数並ぶ」状態は
    //   **構築で作れない**ので、場のルール処理（EN Rule-based action 5）は要らない。
    // 🔴**センターは「デッキで指定した Lv0」だけ**（`utils/deckLrigSetup.ts`）＝旧実装はルリグデッキの「ルリグ」全部を
    //   センター扱いしており、**アシスト系統の Lv0（ウムル＝ノル等・種別は「ルリグ」）と同タイプのアシストが入らなかった**
    //   ＝普通の3ルリグデッキが組めなかった。
    // ⚠**逆向き（センター／アシストの指定側）は `lrigRoleBlockReason`** が止める。
    // ⚠アシスト同士の同タイプは、アシストに**指定した Lv0 どうし**で決まる＝`deckLrigSetup.ts`（`ASSIST_TYPE_CLASH`）が止める。
    if (card.Type === 'アシストルリグ' && deck.centerLrig) {
      const center = cardMap.get(deck.centerLrig);
      if (center && sharesLrigType(card, center)) return 'LRIG_TYPE_CLASH';
    }
    // 🆕ディーバ＝色の異なるルリグの同時使用制限。⚠入れる前から食い違っているデッキ（フォーマットを後から
    //   ディーバにした等）で無関係の札まで止めないよう、**この札が絡む食い違い**だけを見る。
    // 掛けるのはディーバとディーバ＋キーだけ（`formatChecksLrigColor`）。
    if (formatChecksLrigColor(format) && lrigColorClash([...deck.lrigDeck, card.CardNum], cardMap, card.CardNum)) return 'LRIG_COLOR_CLASH';
    const extraCount = deck.lrigDeck.filter(n => { const c = cardMap.get(n); return c && isExtraLrigCard(c); }).length;
    if (isExtraLrigCard(card)) {
      if (extraCount >= LRIG_EXTRA_MAX) return 'LRIG_EXTRA_MAX';
    } else if (lrigSlotCount(deck.lrigDeck, cardMap) >= LRIG_MAX) {   // 両面レゾナは表と裏で1枠
      return 'LRIG_MAX';
    }
    return null;
  }

  if (deck.mainDeck.length >= MAIN_MAX) return 'MAIN_MAX';
  if (countByName(deck.mainDeck) >= COPY_MAX) return 'COPY_MAX';
  if (card.LifeBurst === '1'
      && deck.mainDeck.filter(n => cardMap.get(n)?.LifeBurst === '1').length >= LB_MAX) return 'LB_MAX';
  return null;
}

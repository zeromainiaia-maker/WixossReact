import type { CardData, Deck } from '../../types';
import { artImageUrl, withArt } from '../../utils/cardArtVariants';
import { flipSideNum } from '../../utils/doubleFaced';
import { deckDisplayCardNums } from './deckDisplayOrder';

/** サムネイルの左下・右下を「出さない」と指定したときの値（`Deck.thumbnailSubL/R`・DB の `thumbnail_sub_l/r`）。 */
export const THUMB_SUB_NONE = '-';

type ThumbDeck = Pick<Deck, 'thumbnailCardNum' | 'thumbnailSubL' | 'thumbnailSubR' | 'centerLrig' | 'assistLrigL' | 'assistLrigR' | 'lrigDeck'>
  & Partial<Pick<Deck, 'artOverrides'>>;

/**
 * 🆕2026-12-05（ユーザー要望）＝サムネイルに選んだカード。
 * ①**デッキで絵柄を変えていればその絵柄**（`artOverrides`）。
 * ②**両面カードの裏面**（`WXDi-P16-001B` ほか）も選べる＝裏面が `_TK.csv` にあって `cardMap` に無い画面
 *   （デッキ一覧・CPU デッキの選択）でも、表のカードから画像だけ作る（画像の置き場はカード番号で決まる＝`artImageUrl`）。
 */
export function thumbCardOf(cardNum: string | null | undefined, deck: Partial<Pick<Deck, 'artOverrides'>>, cardMap: Map<string, CardData>): CardData | undefined {
  if (!cardNum) return undefined;
  const direct = cardMap.get(cardNum);
  if (direct) return withArt(direct, deck.artOverrides?.[cardNum]);
  const otherNum = flipSideNum(cardNum);
  const front = otherNum ? cardMap.get(otherNum) : undefined;
  return front ? { ...front, CardNum: cardNum, ImgURL: artImageUrl(front.ImgURL, cardNum) } : undefined;
}

/**
 * 🆕**デッキのサムネイルに並べるカード**（2026-11-29 ユーザー要望）＝**[左下, 中央, 右下]**（左下・右下が両方無ければ [中央] の1枚）。
 * - 中央＝デッキのサムネイル（未設定ならセンタールリグ）。
 * - 左下・右下＝**指定したカード**（`thumbnailSubL/R`）／`'-'`＝出さない／**未指定＝自動**
 *   （アシスト左右が両方あるデッキはそのアシストの最上位・無ければ出さない）。1枚・2枚・3枚のどれにもできる。
 * 自動の最上位＝ルリグデッキの中で、その最初のアシストと同じルリグタイプのいちばんレベルの高いカード
 * （同じ高さならデッキの並びで先・左右が同じタイプなら右は左と別のカードを優先）。純関数＝golden から直接呼べる。
 */
export function deckThumbnailCards(deck: ThumbDeck, cardMap: Map<string, CardData>): (CardData | undefined)[] {
  const center = thumbCardOf(deck.thumbnailCardNum, deck, cardMap) ?? thumbCardOf(deck.centerLrig, deck, cardMap);
  const [autoL, autoR] = autoAssistThumbs(deck, cardMap);
  const pick = (chosen: string | null | undefined, auto: CardData | undefined) =>
    chosen === THUMB_SUB_NONE ? undefined : chosen ? thumbCardOf(chosen, deck, cardMap)
      : auto && withArt(auto, deck.artOverrides?.[auto.CardNum]);
  const left = pick(deck.thumbnailSubL, autoL);
  const right = pick(deck.thumbnailSubR, autoR);
  return left || right ? [left, center, right] : [center];
}

/**
 * 🆕2026-12-05（ユーザー要望）＝**サムネイルに選べるカード**の並び＝**ルリグデッキ → メインデッキ**（デッキの並び・重複なし）。
 * 両面カードは表のすぐ後ろに**裏面**も並べる（`otherFace`＝`utils/doubleFaced.ts`）。画像は**デッキで選んだ絵柄**（`artOverrides`）。
 * ⚠番号（`CardNum`）は元のまま＝選んだ番号をそのまま `thumbnailCardNum` などに保存する。
 */
export function deckThumbnailChoices(
  deck: Pick<Deck, 'lrigDeck' | 'mainDeck'> & Partial<Pick<Deck, 'artOverrides'>>,
  cardMap: Map<string, CardData>, otherFace: Map<string, string>,
): CardData[] {
  const nums: string[] = [];
  const seen = new Set<string>();
  const push = (n: string) => { if (!seen.has(n)) { seen.add(n); nums.push(n); } };
  // 🆕2026-12-06＝デッキ編集画面と同じ並び（`deckDisplayOrder.ts`・バグ報告 `f214401b`）。旧＝追加した順。
  for (const n of deckDisplayCardNums(deck, cardMap)) {
    push(n);
    const back = otherFace.get(n);
    if (back && /B$/.test(back)) push(back);
  }
  return nums.map(n => thumbCardOf(n, deck, cardMap)).filter((c): c is CardData => !!c);
}

/** 自動のときの左下・右下＝アシスト左右の最上位（アシストが左右そろっていなければ両方 undefined）。 */
export function autoAssistThumbs(deck: ThumbDeck, cardMap: Map<string, CardData>): [CardData | undefined, CardData | undefined] {
  if (!deck.assistLrigL || !deck.assistLrigR) return [undefined, undefined];
  const typesOf = (c: CardData | undefined) => new Set((c?.CardClass ?? '').split(/[/／]/).map(s => s.trim()).filter(Boolean));
  const lvl = (c: CardData) => Number(c.Level) || 0;
  const topOf = (startNum: string, avoid?: string): CardData | undefined => {
    const start = cardMap.get(startNum);
    const want = typesOf(start);
    const line = [...new Set(deck.lrigDeck)].map(n => cardMap.get(n)).filter((c): c is CardData =>
      !!c && (c.CardNum === startNum || (c.Type === 'アシストルリグ' && [...typesOf(c)].some(t => want.has(t)))));
    const ranked = [...line].sort((a, b) => lvl(b) - lvl(a));
    return ranked.find(c => c.CardNum !== avoid) ?? ranked[0] ?? start;
  };
  const left = topOf(deck.assistLrigL);
  const right = topOf(deck.assistLrigR, left?.CardNum);
  return [left, right];
}

const onImgError = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const img = e.currentTarget;
  if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp';
};

/**
 * デッキのサムネイル。枠は従来どおり 3:4（デッキは1行3つ）。
 * 🆕2026-11-29（ユーザー要望）＝アシスト左右があるデッキは**中央のカードを大きく、左下と右下にアシストを小さく重ねる**
 * （3等分の横並び・1行2デッキの横長の枠は「細い／1列1個になる」で取りやめ）。
 */
export function DeckThumbnail({ deck, cardMap, marginBottom, unusableReasons = [] }: {
  deck: ThumbDeck;
  cardMap: Map<string, CardData>;
  marginBottom: number | string;
  /** 対戦に使用できない理由（`deckUnusableReasons`）。あれば暗くして「使用不可」を重ね、すぐ下に理由を並べる（枠の中だと長い理由がはみ出す）。 */
  unusableReasons?: readonly string[];
}) {
  const cards = deckThumbnailCards(deck, cardMap);
  const [left, center, right] = cards.length > 1 ? cards : [undefined, cards[0], undefined];
  const assist = (card: CardData | undefined, side: 'left' | 'right') => card && (
    <img src={card.ImgURL} alt={card.CardName} loading="lazy" onError={onImgError}
      data-testid={`deck-thumbnail-assist-${side}`}
      style={{
        position: 'absolute', bottom: '4%', [side]: '4%', width: '45%', aspectRatio: '63 / 88', objectFit: 'cover',
        borderRadius: 3, boxShadow: '0 2px 6px rgba(0,0,0,0.7)',
      }} />
  );
  const unusable = unusableReasons.length > 0;
  return (<>
    <div data-testid="deck-thumbnail" data-thumb-count={cards.length}
      style={{ width: '100%', aspectRatio: '3/4', backgroundColor: '#1a1a2e', borderRadius: 4, overflow: 'hidden', marginBottom: unusable ? 6 : marginBottom, position: 'relative' }}>
      {center ? (
        <img src={center.ImgURL} alt={center.CardName} loading="lazy" onError={onImgError}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 12 }}>NO IMAGE</div>
      )}
      {assist(left, 'left')}
      {assist(right, 'right')}
      {unusable && (
        <div data-testid="deck-unusable" style={{
          position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: '#ff4444', fontSize: 16, fontWeight: 'bold', whiteSpace: 'nowrap',
        }}>使用不可</div>
      )}
    </div>
    {unusable && (
      <div data-testid="deck-unusable-reasons" style={{ marginBottom, color: '#ff6b6b', fontSize: 11, lineHeight: 1.35, overflowWrap: 'anywhere' }}>
        {unusableReasons.map(r => <div key={r}>・{r}</div>)}
      </div>
    )}
  </>);
}

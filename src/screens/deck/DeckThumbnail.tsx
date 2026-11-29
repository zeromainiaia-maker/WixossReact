import type { CardData, Deck } from '../../types';

/**
 * 🆕**デッキのサムネイルに並べるカード**（2026-11-29 ユーザー要望「アシスト左右がある場合はデッキのサムネを3枚に」）。
 * - アシストルリグ左・右が両方あるデッキ＝**[左の最上位, 中央, 右の最上位]**。
 * - それ以外＝[中央] の1枚。
 * 中央＝デッキのサムネイル（未設定ならセンタールリグ）。左右＝ルリグデッキの中で、その最初のアシストと同じルリグタイプの
 * いちばんレベルの高いカード（同じ高さならデッキの並びで先）。左右が同じタイプなら右は左と別のカードを優先する。
 * 純関数＝golden から直接呼べる。
 */
export function deckThumbnailCards(
  deck: Pick<Deck, 'thumbnailCardNum' | 'centerLrig' | 'assistLrigL' | 'assistLrigR' | 'lrigDeck'>,
  cardMap: Map<string, CardData>,
): (CardData | undefined)[] {
  const center = (deck.thumbnailCardNum ? cardMap.get(deck.thumbnailCardNum) : undefined)
    ?? (deck.centerLrig ? cardMap.get(deck.centerLrig) : undefined);
  if (!deck.assistLrigL || !deck.assistLrigR) return [center];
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
  return [left, center, right];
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
export function DeckThumbnail({ deck, cardMap, marginBottom }: {
  deck: Pick<Deck, 'thumbnailCardNum' | 'centerLrig' | 'assistLrigL' | 'assistLrigR' | 'lrigDeck'>;
  cardMap: Map<string, CardData>;
  marginBottom: number | string;
}) {
  const cards = deckThumbnailCards(deck, cardMap);
  const [left, center, right] = cards.length > 1 ? cards : [undefined, cards[0], undefined];
  const assist = (card: CardData | undefined, side: 'left' | 'right') => card && (
    <img src={card.ImgURL} alt={card.CardName} loading="lazy" onError={onImgError}
      data-testid={`deck-thumbnail-assist-${side}`}
      style={{
        position: 'absolute', bottom: '4%', [side]: '4%', width: '37.4%', aspectRatio: '63 / 88', objectFit: 'cover',
        borderRadius: 3, border: '1.5px solid rgba(255,255,255,0.85)', boxShadow: '0 2px 6px rgba(0,0,0,0.7)',
      }} />
  );
  return (
    <div data-testid="deck-thumbnail" data-thumb-count={cards.length}
      style={{ width: '100%', aspectRatio: '3/4', backgroundColor: '#1a1a2e', borderRadius: 4, overflow: 'hidden', marginBottom, position: 'relative' }}>
      {center ? (
        <img src={center.ImgURL} alt={center.CardName} loading="lazy" onError={onImgError}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 12 }}>NO IMAGE</div>
      )}
      {assist(left, 'left')}
      {assist(right, 'right')}
    </div>
  );
}

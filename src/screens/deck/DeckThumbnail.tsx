import type { CardData, Deck } from '../../types';

/**
 * 🆕**デッキのタイルの並び**（2026-11-29 ユーザー要望「1列に2デッキずつ並べてカードを太く」）＝広い画面は2列、
 * スマホ幅（1列が 300px 未満になる）は1列。🔴列の最小幅を固定する（`1fr` だけだと、1枚のデッキの画像の元の大きさに枠が引っ張られてはみ出した＝実機で実測）。
 */
export const DECK_TILE_COLUMNS = 'repeat(auto-fill, minmax(max(300px, calc(50% - 16px)), 1fr))';

/**
 * 🆕**デッキのサムネイルに並べるカード**（2026-11-29 ユーザー要望「アシスト左右がある場合はデッキのサムネを3枚に」）。
 * - アシストルリグ左・右が両方あるデッキ＝**[左の最上位, 中央, 右の最上位]**（3枚を同じ大きさで横並び＝ユーザー選択）。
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

/** デッキのサムネイル（1枚 or 3枚横並び）。枠の比率は従来どおり 3:4。 */
export function DeckThumbnail({ deck, cardMap, marginBottom }: {
  deck: Pick<Deck, 'thumbnailCardNum' | 'centerLrig' | 'assistLrigL' | 'assistLrigR' | 'lrigDeck'>;
  cardMap: Map<string, CardData>;
  marginBottom: number | string;
}) {
  const cards = deckThumbnailCards(deck, cardMap);
  const multi = cards.length > 1;
  const onError = (e: React.SyntheticEvent<HTMLImageElement>) => { const img = e.currentTarget; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; };
  const single = cards[0];
  // 🆕2026-11-29（ユーザー要望「3等分だと細くて見づらい」）＝デッキを1列2つにし、枠を横長にした＝
  //   カード3枚（63:88）がほぼ切れずに並ぶ比率。1枚のデッキは同じ枠の中央にカード全体を置き、左右はその絵をぼかして埋める
  //   （行の高さを揃えるため）。
  return (
    <div data-testid="deck-thumbnail" data-thumb-count={cards.length}
      style={{ width: '100%', aspectRatio: '195 / 88', backgroundColor: '#1a1a2e', borderRadius: 4, overflow: 'hidden', marginBottom, display: 'flex', gap: 3, position: 'relative', justifyContent: 'center' }}>
      {multi ? cards.map((card, i) => (
        <div key={i} style={{ flex: 1, minWidth: 0, height: '100%' }}>
          {card ? (
            <img src={card.ImgURL} alt={card.CardName} loading="lazy" onError={onError}
              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center top' }} />
          ) : (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 12 }}>NO IMAGE</div>
          )}
        </div>
      )) : single ? (<>
        <img src={single.ImgURL} alt="" aria-hidden loading="lazy" onError={onError}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(14px) brightness(0.45)', transform: 'scale(1.15)' }} />
        <img src={single.ImgURL} alt={single.CardName} loading="lazy" onError={onError}
          style={{ position: 'relative', height: '100%', aspectRatio: '63 / 88', objectFit: 'cover' }} />
      </>) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#333', fontSize: 12 }}>NO IMAGE</div>
      )}
    </div>
  );
}

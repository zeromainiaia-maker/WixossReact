// 拡大表示に出すフリガナとフレーバーテキスト（2026-12-21 ユーザー要望）。いま表示している絵柄のものを出す。
import { shownCardText } from '../utils/cardTexts';

type ShownCard = { CardNum?: string; ImgURL?: string };

/** カード名の上に小さく出すフリガナ。 */
export function CardFurigana({ card }: { card: ShownCard }) {
  const furigana = shownCardText(card)?.furigana;
  if (!furigana) return null;
  return <p data-testid="card-furigana" style={{ fontSize: 10, color: '#aaa', textAlign: 'center', margin: 0 }}>{furigana}</p>;
}

export function CardFlavor({ card }: { card: ShownCard }) {
  const flavor = shownCardText(card)?.flavor;
  if (!flavor) return null;
  return <p data-testid="card-flavor" style={{ fontSize: 11, color: '#bbb', fontStyle: 'italic', textAlign: 'center', lineHeight: 1.6, margin: '6px 0 0', maxWidth: 'min(90vw, 360px)' }}>{flavor}</p>;
}

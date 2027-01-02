// 🆕2026-11-30＝カードの検索一覧（`CardSearchPanel`）とデッキ編成が共有する見た目の定義。
import landscapeCards from '../../data/landscapeCards.json';
import { cardImageFileName } from '../../utils/cardImageUrl';

// ImageKit URLにサムネイル変換パラメータを挿入する
// 例: https://ik.imagekit.io/xxxx/WX01-001.webp → https://ik.imagekit.io/xxxx/tr:w-72,h-100,q-40/WX01-001.webp
export const getThumbUrl = (imgUrl: string) =>
  imgUrl.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, '$1tr:w-72,h-100,q-40/');

// 🆕2026-11-30＝画像だけ並べる表示用。表示幅の約2倍（高精細の画面でもぼやけない）を2段階で取り分ける。
export const getGridImgUrl = (imgUrl: string, displayWidth = 104, landscape = false) => {
  // 🆕2026-12-18（ユーザー要望）＝横長の画像（キー・ピース）は左端から縦のカード分を切り取る（`fo-left`）。
  //   ImageKit は w と h を両方指定すると**サーバー側で中央から切り取る**＝画面側の object-position では直らない。
  // 🆕2026-12-19（ユーザー要望）＝横長のカードは2枠分の幅で全体を出す（`landscape`＝7:5 の画像をそのまま取る）。
  const [w, h] = displayWidth > 112
    ? (landscape ? [840, 600] : [420, 588])
    : (landscape ? [480, 343] : [240, 336]);
  return imgUrl.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, `$1tr:w-${w},h-${h},fo-left,q-60/`);
};

/**
 * 🆕2026-12-19（ユーザー要望）＝画像が横長（7:5）のカード。画像の並びではこのカードだけ2枠分（`gridColumn: 'span 2'`）の幅で全体を出す。
 * 🔑Type では決められない（キー・ピースのほか、トークン135枚・アーツ47枚も横長）＝**画像を実測した一覧**
 *   （`src/data/landscapeCards.json`＝`node scripts/cards/genLandscapeCards.mjs` が作る・画像ファイル名で引く）。
 *   見ているのは**表示している画像**（`ImgURL` のファイル名）＝デッキで絵柄を変えていればその絵柄。
 */
const LANDSCAPE_IMAGES: ReadonlySet<string> = new Set(landscapeCards as string[]);
export const isLandscapeCard = (card: { CardNum: string; ImgURL?: string }) => {
  const file = card.ImgURL?.split('/').pop()?.replace(/\.webp(\?.*)?$/, '');
  return LANDSCAPE_IMAGES.has(file ? decodeURIComponent(file) : cardImageFileName(card.CardNum).replace(/\.webp$/, ''));
};

const COLOR_BG: Record<string, string> = {
  '赤': '#ffcccc',
  '青': '#cce0ff',
  '緑': '#ccf5d8',
  '黒': '#e8d0ff',
  '白': '#fffacc',
  '無': '#efefef',
};
// 🆕2026-12-02（ユーザー指示）＝無色と多色（「白黒」など＝2文字以上）はグレー。色なしは白と同じ地。
export const getCardBg = (color: string) =>
  COLOR_BG[color] ?? ([...(color ?? '')].filter(ch => ch in COLOR_BG).length >= 2 ? COLOR_BG['無'] : COLOR_BG['白']);

/** デッキフォルダの左端の線＝ルリグの色（暗い地で見える濃さ・黒は紫で表す）。多色は上から順に分ける。 */
const COLOR_BAR: Record<string, string> = { '白': '#f3ecc8', '赤': '#e5484d', '青': '#3b82f6', '緑': '#30a46c', '黒': '#8b5cf6' };
export const lrigColorBar = (color: string | undefined): string => {
  const cs = [...(color ?? '')].map(ch => COLOR_BAR[ch]).filter(Boolean);
  if (cs.length === 0) return '#666';
  if (cs.length === 1) return cs[0];
  return `linear-gradient(${cs.map((c, i) => `${c} ${(i * 100) / cs.length}% ${((i + 1) * 100) / cs.length}%`).join(', ')})`;
};

export const inputStyle: React.CSSProperties = {
  padding: '8px 10px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: '#fff', color: '#333', fontSize: '13px',
};
export const selectStyle: React.CSSProperties = {
  padding: '8px 10px', borderRadius: '6px', border: '1px solid #c8bce8',
  backgroundColor: '#fff', color: '#333', fontSize: '13px',
};
// 🆕折り畳み／展開の記号ボタン（簡素・小さく＝ユーザー要望）
export const chevronStyle: React.CSSProperties = { background: 'none', border: 'none', padding: '0 8px', lineHeight: '30px', fontSize: '24px', color: '#7a6aa8', cursor: 'pointer' };   // 2026-10-01＝当初の約2倍（ユーザー要望）

export const effectTextStyle: React.CSSProperties = {
  fontSize: '9px', color: '#444', margin: '3px 0 0',
  lineHeight: 1.5, borderLeft: '2px solid #7755dd',
  paddingLeft: '5px', display: '-webkit-box',
  WebkitLineClamp: 3, WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
} as React.CSSProperties;

export const effectLabelStyle: React.CSSProperties = {
  display: 'inline-block', fontSize: '8px', fontWeight: 'bold',
  backgroundColor: '#7755dd', color: '#fff',
  borderRadius: '2px', padding: '0 3px', marginRight: '4px',
  verticalAlign: 'middle', flexShrink: 0,
};

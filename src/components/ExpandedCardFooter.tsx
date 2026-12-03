// カード拡大表示の下端＝「公式ページ」＋「閉じる」（2026-12-03 ユーザー要望）。
// カード一覧・デッキ編集（本体／トークン）の拡大表示で共通に使う。
import type { MouseEvent } from 'react';

/** 公式サイトのカード詳細ページ（カード番号を差し替えるだけで開ける）。 */
export function officialCardUrl(cardNum: string): string {
  return `https://www.takaratomy.co.jp/products/wixoss/card_list.php?card=card_detail&card_no=${encodeURIComponent(cardNum)}`;
}

/**
 * 拡大表示の中身の列の onClick に渡す＝**列の余白（カードや文字の無いところ）を押しても閉じる**。
 * 列は `stopPropagation` で背景へのクリックを止めているので、余白を押しても閉じなかった（2026-12-03 ユーザー指摘）。
 * 画像・ボタン・文字の上を押したときは閉じない（target が列そのものでない）。
 */
export function closeOnBlank(onClose: () => void) {
  return (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (e.target === e.currentTarget) onClose();
  };
}

const btnStyle = { padding: '8px 18px', border: 'none', borderRadius: '6px', backgroundColor: 'rgba(255,255,255,0.15)', color: '#fff', fontSize: '13px', cursor: 'pointer', textDecoration: 'none', display: 'inline-block' } as const;

export function ExpandedCardFooter({ cardNum, onClose }: { cardNum: string; onClose: () => void }) {
  return (
    <div onClick={closeOnBlank(onClose)} style={{ display: 'flex', gap: '10px', marginTop: '4px', justifyContent: 'center' }}>
      <a data-testid="expanded-official-page" href={officialCardUrl(cardNum)} target="_blank" rel="noopener noreferrer"
        onClick={e => e.stopPropagation()}
        style={{ ...btnStyle, backgroundColor: '#2e2650', border: '1px solid #7755dd' }}>公式ページ</a>
      <button data-testid="expanded-close" onClick={onClose} style={btnStyle}>閉じる</button>
    </div>
  );
}

// カード名の宣言の画面（2026-12-15）＝検索欄つきのカード画像の一覧。タップで選び、「決定」で宣言する。
// 全カードからの宣言（`CHOOSE{namePool}`）と、engine が候補を作った宣言（`CHOOSE{nameDeclare}`）の両方がこれを使う。
import { createPortal } from 'react-dom';
import { useState, type MutableRefObject, type ReactNode } from 'react';
import { C } from '../../../components/BoardComponents';
import type { CardData } from '../../../types';

export interface DeclareNameItem {
  /** 「決定」で送る値（namePool はカード名そのもの・選択肢は選択肢の id）。 */
  submitId: string;
  name: string;
  cardNum?: string;
  /** 画面を見ている人に見えているカード（自分の手札・場・トラッシュ、相手の場・トラッシュなど）。 */
  visible: boolean;
}

interface Props {
  header: ReactNode;
  title: string;
  /** query を受けて、出す候補と一致した総数を返す。 */
  search: (query: string) => { items: DeclareNameItem[]; total: number };
  cardMap: Map<string, CardData>;
  loading: boolean;
  onConfirm: (submitId: string) => void;
  pickLongPressTimer: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  setExpandedPickImgUrl: (url: string | null) => void;
}

export function DeclareNamePicker(p: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const { items, total } = p.search(query);
  const selectedItem = items.find(i => i.submitId === selected) ?? null;
  const visibleItems = items.filter(i => i.visible);
  const otherItems = items.filter(i => !i.visible);
  const clearTimer = () => {
    if (p.pickLongPressTimer.current) { clearTimeout(p.pickLongPressTimer.current); p.pickLongPressTimer.current = null; }
  };

  const tile = (item: DeclareNameItem) => {
    const card = item.cardNum ? p.cardMap.get(item.cardNum) : undefined;
    const isSel = item.submitId === selected;
    return (
      <div key={item.submitId} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, width: 64 }}>
        <div
          data-testid={`declare-name-opt-${item.name}`}
          data-card-num={item.cardNum}
          onPointerDown={() => {
            p.pickLongPressTimer.current = setTimeout(() => p.setExpandedPickImgUrl(card?.ImgURL ?? null), 500);
          }}
          onPointerUp={clearTimer}
          onPointerLeave={clearTimer}
          onContextMenu={e => e.preventDefault()}
          onClick={() => setSelected(prev => prev === item.submitId ? null : item.submitId)}
          style={{ position: 'relative', width: 60, height: 84, borderRadius: 4, overflow: 'hidden', flexShrink: 0,
            border: isSel ? '2px solid #f44336' : C.borderCard, cursor: 'pointer' }}>
          {card?.ImgURL ? (
            <img src={card.ImgURL} alt={item.name} draggable={false} loading="lazy"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
          ) : (
            <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 2 }}>
              <span style={{ fontSize: 8, color: C.textFaint, textAlign: 'center' }}>{item.name}</span>
            </div>
          )}
          {isSel && (
            <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>✓</span>
            </div>
          )}
        </div>
        <span style={{ fontSize: 9, color: C.textSub, lineHeight: 1.15, textAlign: 'center', wordBreak: 'break-all',
          display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {item.name}
        </span>
      </div>
    );
  };

  const section = (label: string, list: DeclareNameItem[]) => list.length === 0 ? null : (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 10, color: C.textDim }}>{label}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>{list.map(tile)}</div>
    </div>
  );

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '16px',
          width: 'min(95vw, 460px)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {p.header}
        <p style={{ color: C.text, fontSize: 15, fontWeight: 'bold', margin: 0, textAlign: 'center',
          padding: '6px 8px', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 6 }}>{p.title}</p>
        <input
          data-testid="declare-name-search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="カード名で検索（ひらがな・カタカナどちらでも）"
          style={{ padding: '10px 12px', borderRadius: 8, border: C.borderUI,
            backgroundColor: C.bgApp, color: C.text, fontSize: 14 }}
        />
        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 90 }}>
          {items.length === 0
            ? <p style={{ color: C.textFaint, fontSize: 12, textAlign: 'center' }}>一致するカード名がありません</p>
            : <>
                {section(otherItems.length > 0 ? '場・手札・トラッシュなどにあるカード' : '', visibleItems)}
                {section(visibleItems.length > 0 ? 'その他のカード' : '', otherItems)}
                {total > items.length && (
                  <p style={{ color: C.textDim, fontSize: 10, textAlign: 'center', margin: 0 }}>
                    {total}件中{items.length}件を表示しています（名前で検索すると絞り込めます）
                  </p>
                )}
              </>}
        </div>
        <button data-testid="declare-name-confirm"
          disabled={p.loading || !selectedItem}
          onClick={() => { if (selectedItem) p.onConfirm(selectedItem.submitId); }}
          style={{ padding: '10px 0', borderRadius: 8, border: 'none',
            backgroundColor: selectedItem ? C.success : C.disabled, color: C.text, fontSize: 14, fontWeight: 'bold',
            cursor: (p.loading || !selectedItem) ? 'default' : 'pointer' }}>
          {selectedItem ? `「${selectedItem.name}」を宣言` : 'カードを選んでください'}
        </button>
      </div>
    </div>,
    document.body,
  );
}

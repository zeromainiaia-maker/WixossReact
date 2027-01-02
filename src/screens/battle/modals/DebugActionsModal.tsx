// 🆕2026-12-15（ユーザー要望）＝デバッグ対戦の「デバッグ用」ボタンで開く操作パネル。
//   操作の一覧 → （要るなら）カードを選ぶ → （名前の宣言なら）宣言するカードを検索して選ぶ、の3段。
//   盤面の書き換え本体は `battle/ui/debugActions.ts`（純関数）。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { CardData, PlayerState } from '../../../types';
import { PEEK_UI_ATTR } from '../ChoicePeek';
import { cardNameMatchesQuery } from '../../../utils/cardTexts';
import { DEBUG_ACTIONS, debugCandidates, debugDeclarePool, type DebugActionId } from '../ui/debugActions';

interface Props {
  open: boolean;
  onClose: () => void;
  my: PlayerState;
  cardMap: Map<string, CardData>;
  /** 名前の宣言の候補（パックのカード＝トークンを除く）。範囲は操作ごとに `debugDeclarePool` で絞る。 */
  allCards: CardData[];
  busy: boolean;
  onApply: (id: DebugActionId, pick?: string, declaredCardNum?: string) => void;
}

const panel: React.CSSProperties = {
  backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '14px 12px',
  width: 'min(95vw, 560px)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', gap: 8, boxSizing: 'border-box',
};
const btn = (bg: string = C.bgButton): React.CSSProperties => ({
  padding: '9px 10px', borderRadius: 6, border: C.borderUI, backgroundColor: bg, color: C.textSub,
  fontSize: 13, textAlign: 'left', cursor: 'pointer',
});

function CardGrid({ ids, cardMap, onPick }: { ids: string[]; cardMap: Map<string, CardData>; onPick: (id: string) => void }) {
  if (ids.length === 0) return <p style={{ color: C.textDim, fontSize: 13, margin: 0, textAlign: 'center' }}>選べるカードがありません</p>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))', gap: 6, overflowY: 'auto' }}>
      {ids.map((id, i) => {
        const c = cardMap.get(id);
        return (
          <button key={`${id}-${i}`} data-testid="debug-pick" onClick={() => onPick(id)}
            style={{ padding: 2, border: C.borderUI, borderRadius: 4, backgroundColor: C.bgButtonDark, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            <img src={c?.ImgURL} alt={c?.CardName} draggable={false} style={{ width: '100%', aspectRatio: '63 / 88', objectFit: 'cover', borderRadius: 3 }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
            <span style={{ color: C.textAlt, fontSize: 10, lineHeight: 1.2, wordBreak: 'break-all' }}>{c?.CardName ?? id}</span>
          </button>
        );
      })}
    </div>
  );
}

export function DebugActionsModal({ open, onClose, my, cardMap, allCards, busy, onApply }: Props) {
  const [actionId, setActionId] = useState<DebugActionId | null>(null);
  const [declarePick, setDeclarePick] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const action = DEBUG_ACTIONS.find(a => a.id === actionId) ?? null;

  const declareKind = action?.declare;
  // 検索のたびに数千枚を絞るだけ＝メモ化しない。
  const q = query.trim();
  const nameHits = q && declareKind ? debugDeclarePool(allCards, declareKind).filter(c => cardNameMatchesQuery(c.CardName ?? '', q, c.CardNum)).slice(0, 80) : [];

  if (!open) return null;
  const close = () => { setActionId(null); setDeclarePick(null); setQuery(''); onClose(); };
  const back = () => { setQuery(''); if (declarePick) setDeclarePick(null); else setActionId(null); };
  const run = (id: DebugActionId, pick?: string, declared?: string) => { onApply(id, pick, declared); close(); };

  let body: React.ReactNode;
  let title = 'デバッグ用';
  if (!action) {
    body = (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6, overflowY: 'auto' }}>
        {DEBUG_ACTIONS.map(a => (
          <button key={a.id} data-testid={`debug-action-${a.id}`} disabled={busy} style={btn()}
            onClick={() => { if (a.source === null && !a.declare) run(a.id); else setActionId(a.id); }}>
            {a.label}
          </button>
        ))}
      </div>
    );
  } else if (action.declare && (declarePick || action.source === null)) {
    title = declarePick ? `《${cardMap.get(declarePick)?.CardName ?? declarePick}》を何にする？` : action.label;
    body = (
      <>
        <p style={{ margin: 0, color: C.textDim, fontSize: 12, textAlign: 'center' }}>
          {action.declare === 'main' ? 'シグニ・スペルから選びます' : 'シグニ・スペル以外（ルリグ・アシストルリグ・アーツ・キー・ピース・レゾナ など）から選びます'}
        </p>
        <input data-testid="debug-declare-query" autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="カード名で検索"
          style={{ padding: '8px 10px', borderRadius: 6, border: C.borderUIMid, backgroundColor: '#000', color: C.text, fontSize: 14 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto' }}>
          {nameHits.map(c => (
            <button key={c.CardNum} data-testid="debug-declare-hit" style={btn(C.bgButtonDark)} onClick={() => run(action.id, declarePick ?? undefined, c.CardNum)}>
              {c.CardName}<span style={{ color: C.textDimmer, fontSize: 11, marginLeft: 6 }}>{c.CardNum}・{c.Type}</span>
            </button>
          ))}
          {query.trim() && nameHits.length === 0 && <p style={{ color: C.textDim, fontSize: 13, margin: 0 }}>見つかりません</p>}
        </div>
      </>
    );
  } else {
    title = action.label;
    const ids = debugCandidates(my, action.source);
    body = <CardGrid ids={ids} cardMap={cardMap} onPick={id => {
      if (action.id === 'DECLARE_NAME') setDeclarePick(id); else run(action.id, id);
    }} />;
  }

  return createPortal(
    // ⚠選択画面としては数えない（「盤面を見る」の対象にしない）＝`PEEK_UI_ATTR`。
    <div {...{ [PEEK_UI_ATTR]: '' }} onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 9500, backgroundColor: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-testid="debug-actions-modal" onClick={e => e.stopPropagation()} style={panel}>
        <p style={{ margin: 0, color: '#ffcf6b', fontSize: 14, fontWeight: 'bold', textAlign: 'center' }}>{title}</p>
        {body}
        <div style={{ display: 'flex', gap: 8 }}>
          {action && <button onClick={back} style={{ ...btn('transparent'), flex: 1, textAlign: 'center' }}>戻る</button>}
          <button onClick={close} style={{ ...btn('transparent'), flex: 1, textAlign: 'center' }}>閉じる</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

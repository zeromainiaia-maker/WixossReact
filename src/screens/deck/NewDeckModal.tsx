import { useMemo, useState } from 'react';
import type { CardData } from '../../types';
import { DECK_FORMATS, DECK_FORMAT_JA, type DeckFormat } from '../../utils/deckFormat';
import { deckAddBlockReason } from '../../utils/deckBuildLimits';
import { cardWithinPackLimit } from '../../utils/packLimit';
import { PackLimitSelect } from './PackLimitModal';
import { isStartingLrig } from '../../utils/deckLrigSetup';
import { compareDeckFolders, deckFolderOf } from '../../utils/deckFolders';
import { shownCardNum } from '../../utils/cardArtVariants';
import { getGridImgUrl } from './cardListStyles';

interface Props {
  isCpuKind: boolean;
  accent: string;
  cards: CardData[];
  variantNumIndex: Map<string, string[]>;
  /** 開いているフォルダ（ルリグタイプ）＝センタールリグの選択の初期値。 */
  initialLrigType: string | null;
  onCreate: (name: string, format: DeckFormat, centerLrig: string, packLimit?: string) => void;
  onClose: () => void;
}

/**
 * 🆕**新しいデッキの作成**（2026-12-20 ユーザー要望 `d63134b1`）＝名前 → デッキフォーマット → センタールリグ の順に決めてから編成画面へ。
 * センタールリグ＝最初に場に出すレベル0のルリグ。候補は**選んだフォーマットのデッキに入れられる札だけ**（`deckAddBlockReason`）。
 */
export function NewDeckModal({ isCpuKind, accent, cards, variantNumIndex, initialLrigType, onCreate, onClose }: Props) {
  const [name, setName] = useState('');
  const [format, setFormat] = useState<DeckFormat | null>(null);
  const [packLimit, setPackLimit] = useState<string | undefined>(undefined);
  const [lrigType, setLrigType] = useState(initialLrigType ?? '');
  const [pickedNum, setPickedNum] = useState<string | null>(null);

  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c] as const)), [cards]);
  const typeOf = (c: CardData) => deckFolderOf({ centerLrig: c.CardNum }, cardMap);
  const candidates = useMemo(() => (format === null ? [] : cards.filter(c => isStartingLrig(c) && cardWithinPackLimit(c, packLimit)
    && deckAddBlockReason(c, { format, mainDeck: [], lrigDeck: [] }, cardMap, variantNumIndex) === null)), [cards, cardMap, format, packLimit, variantNumIndex]);
  const types = [...new Set(candidates.map(typeOf))].sort(compareDeckFolders);
  // フォーマットを変えて無くなったルリグタイプは未選択として扱う（戻せば選び直さなくてよい）。
  const type = types.includes(lrigType) ? lrigType : '';
  const lrigs = candidates.filter(c => typeOf(c) === type);
  const center = lrigs.find(c => c.CardNum === pickedNum) ?? lrigs[0];
  const ready = name.trim() !== '' && format !== null && !!center;
  const create = () => { if (ready && format) onCreate(name.trim(), format, center.CardNum, packLimit); };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
      <div data-testid="new-deck-modal" onClick={e => e.stopPropagation()}
        style={{ backgroundColor: '#1a1a2e', borderRadius: 12, padding: 20, width: 'min(92vw, 420px)', maxHeight: '86vh', overflowY: 'auto', boxSizing: 'border-box', border: '1px solid #333' }}>
        <h3 style={{ margin: '0 0 14px', fontSize: 16 }}>{isCpuKind ? 'CPUデッキを作成' : 'デッキを作成'}</h3>

        <p style={labelStyle}>デッキ名</p>
        <input data-testid="new-deck-name" value={name} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) create(); }}
          placeholder="デッキ名" autoFocus style={fieldStyle} />

        <p style={labelStyle}>デッキフォーマット</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {DECK_FORMATS.map(f => (
            <button key={f} data-testid={`new-deck-format-${f}`} aria-pressed={format === f} onClick={() => setFormat(f)}
              style={{
                padding: '9px 6px', borderRadius: 6, fontSize: 13, cursor: 'pointer', color: '#fff',
                border: `1px solid ${format === f ? accent : '#444'}`, backgroundColor: format === f ? accent : '#26263a',
                fontWeight: format === f ? 'bold' : 'normal',
              }}>{DECK_FORMAT_JA[f]}</button>
          ))}
        </div>

        <p style={labelStyle}>パック上限（使えるパックの範囲）</p>
        <PackLimitSelect value={packLimit} onChange={setPackLimit} />

        <p style={labelStyle}>センタールリグ</p>
        <select data-testid="new-deck-lrig-type" value={type} disabled={format === null} onChange={e => setLrigType(e.target.value)}
          style={{ ...fieldStyle, opacity: format === null ? 0.5 : 1 }}>
          <option value="">{format === null ? '先にフォーマットを選んでください' : 'ルリグタイプを選んでください'}</option>
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        {lrigs.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8, marginTop: 10 }}>
            {lrigs.map(c => {
              const on = c.CardNum === center?.CardNum;
              return (
                <button key={c.CardNum} data-testid={`new-deck-center-${c.CardNum}`} aria-pressed={on} onClick={() => setPickedNum(c.CardNum)}
                  style={{ padding: 4, borderRadius: 8, cursor: 'pointer', backgroundColor: '#111', color: '#fff', border: `2px solid ${on ? accent : '#333'}`, minWidth: 0 }}>
                  <img src={getGridImgUrl(c.ImgURL, 84)} alt={c.CardName} loading="lazy"
                    style={{ width: '100%', aspectRatio: '5 / 7', objectFit: 'cover', borderRadius: 5, display: 'block' }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                  <div style={{ fontSize: 10, marginTop: 4, lineHeight: 1.3 }}>{c.CardName}</div>
                  <div style={{ fontSize: 9, color: '#888' }}>{shownCardNum(c.CardNum)}</div>
                </button>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 18, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: '#888', fontSize: 13, cursor: 'pointer' }}>キャンセル</button>
          <button data-testid="new-deck-create" onClick={create} disabled={!ready}
            style={{ padding: '8px 16px', borderRadius: 6, border: 'none', backgroundColor: accent, color: '#fff', fontSize: 13, fontWeight: 'bold', cursor: ready ? 'pointer' : 'default', opacity: ready ? 1 : 0.4 }}>作成</button>
        </div>
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = { fontSize: 12, color: '#aaa', margin: '14px 0 6px' };
const fieldStyle: React.CSSProperties = {
  width: '100%', padding: 10, borderRadius: 6, border: '1px solid #444', backgroundColor: '#0a0a0f', color: '#fff', fontSize: 14, boxSizing: 'border-box',
};

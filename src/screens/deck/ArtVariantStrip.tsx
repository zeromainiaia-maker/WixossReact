import type { CardData } from '../../types';
import { getThumbUrl } from './cardListStyles';
import { MisprintBadge } from '../../components/Misprint';

/**
 * 🆕2026-12-02（ユーザー要望）＝**カードを拡大表示したときの絵柄の切り替え**（カード一覧・カード追加・デッキ内容で共用）。
 * 大きい画像の下に、選べる絵柄を小さく並べる。押した絵柄が選ばれる（何をするかは呼び出し側の `onSelect`）。
 * 絵柄が1種しか無いカードには何も出さない。
 */
export function ArtVariantStrip({ choices, selectedNum, onSelect, label }: {
  choices: CardData[];
  selectedNum: string;
  onSelect: (cardNum: string) => void;
  label: string;
}) {
  if (choices.length < 2) return null;
  return (
    <div data-testid="art-variant-strip" style={{ width: '100%' }}>
      <p style={{ fontSize: '11px', color: '#bbb', margin: '0 0 4px', textAlign: 'center' }}>{label}（{choices.length}種）</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center', maxHeight: '160px', overflowY: 'auto' }}>
        {choices.map(v => {
          const selected = v.CardNum === selectedNum;
          return (
            <button
              key={v.CardNum}
              data-testid={`art-variant-${v.CardNum}`}
              aria-pressed={selected}
              title={v.CardNum}
              onClick={() => onSelect(v.CardNum)}
              style={{ padding: 0, border: selected ? '2px solid #9977ff' : '2px solid transparent', borderRadius: '4px', background: 'none', cursor: 'pointer', position: 'relative', lineHeight: 0 }}
            >
              <img
                src={getThumbUrl(v.ImgURL)}
                alt={v.CardNum}
                loading="lazy"
                style={{ width: '40px', height: '56px', objectFit: 'cover', borderRadius: '2px', display: 'block' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <MisprintBadge card={v} size={12} />
              {selected && (
                <span style={{ position: 'absolute', top: 1, left: 1, backgroundColor: '#7755dd', borderRadius: '50%', width: 12, height: 12, fontSize: 8, color: '#fff', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>✓</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

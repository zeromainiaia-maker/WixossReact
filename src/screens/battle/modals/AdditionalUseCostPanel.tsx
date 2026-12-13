// 🆕2026-12-13＝スペルの「使用する際、使用コストとして追加で〜（してもよい）」の支払い欄（`additionalUseCost.ts`）。
// ⚠候補・有効な選び方は純関数の1本（CPU・`performSpell` と同じ）＝ここは選ぶだけ。
import type { CardData } from '../../../types';
import type { AdditionalUseCostSpec } from '../../../types/effects';
import { cardOf } from '../../../engine/effectExecutor';
import { C } from '../../../components/BoardComponents';
import { additionalUseCostRange } from '../additionalUseCost';

const KIND_LABEL: Record<AdditionalUseCostSpec['kind'], string> = {
  exceed: 'エクシード（ルリグの下からルリグトラッシュへ）',
  handDiscard: '手札を捨てる',
  underSigniTrash: 'シグニの下からトラッシュへ',
  energyTrash: 'エナゾーンからトラッシュへ',
  oppVirusRemove: '相手の【ウィルス】を取り除く',
};

export function AdditionalUseCostPanel(p: {
  spec: AdditionalUseCostSpec; candidates: string[]; cardMap: Map<string, CardData>;
  value: string[]; onChange: (next: string[]) => void; valid: boolean;
}) {
  const { min, max } = additionalUseCostRange(p.spec, p.candidates.length);
  const need = p.spec.upTo ? `${p.spec.count}枚まで` : p.spec.atLeast ? `${p.spec.count}枚以上` : `${p.spec.count}枚`;
  return (
    <div data-testid="spell-addcost" style={{ padding: '8px 10px', borderRadius: 8,
      border: p.value.length > 0 && p.valid ? '2px solid #ff9800' : C.borderUI, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <p style={{ color: p.valid ? C.text : C.warn, fontSize: 12, margin: 0 }}>
        使用時の追加コスト{p.spec.mandatory ? '（必須）' : '（任意）'}：{KIND_LABEL[p.spec.kind]} {need}　選択 {p.value.length}
        {max < min && '（払えない）'}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 170 }}>
        {p.candidates.map((n, i) => {
          const c = cardOf(p.cardMap, n);
          const isSel = p.value.includes(n);
          return (
            <div key={n} data-testid={`spell-addcost-${i}`} title={c?.CardName ?? n}
              onClick={() => {
                if (isSel) { p.onChange(p.value.filter(x => x !== n)); return; }
                if (p.value.length < max) p.onChange([...p.value, n]);
              }}
              onContextMenu={e => e.preventDefault()}
              style={{ position: 'relative', width: 44, height: 62, borderRadius: 3, flexShrink: 0, cursor: 'pointer', overflow: 'hidden',
                border: isSel ? '2px solid #ff9800' : C.borderCard }}>
              {c ? <img src={c.ImgURL} alt={c.CardName} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, fontSize: 7, color: C.textFaint }}>{n}</div>}
              {isSel && <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(255,152,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ color: '#fff', fontSize: 16, fontWeight: 'bold' }}>✓</span></div>}
            </div>
          );
        })}
      </div>
      {!p.valid && <p style={{ color: C.warn, fontSize: 10, margin: 0 }}>{p.spec.mandatory ? `${need}選んでください` : `払うなら${need}選んでください（選ばなければ払わずに使う）`}</p>}
    </div>
  );
}

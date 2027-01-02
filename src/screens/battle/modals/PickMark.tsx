// 選んだカードに重ねる印。色の決まりは `../pickStyle.ts`。
import { PICK_VEIL, type PickKind } from '../ui/pickStyle';

export function PickMark({ kind = 'pay', label = '✓' }: { kind?: PickKind; label?: string }) {
  return (
    <div style={{ position: 'absolute', inset: 0, backgroundColor: PICK_VEIL[kind],
      display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span style={{ color: '#fff', fontSize: label.length > 1 ? 14 : 20, fontWeight: 'bold' }}>{label}</span>
    </div>
  );
}

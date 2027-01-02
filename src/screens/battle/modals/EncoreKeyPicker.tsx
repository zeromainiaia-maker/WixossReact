import type { CardData } from '../../../types';
import { C } from '../../../components/BoardComponents';
import { pickCardStyle } from '../ui/pickStyle';
import { CardThumb } from './CardThumb';
import { PickMark } from './PickMark';

/** アンコール「キー１枚を場からルリグトラッシュに置く」＝場にキーが2枚以上あるときに選ぶ欄。 */
export function EncoreKeyPicker({ keys, cardMap, picked, onPick }: {
  keys: readonly string[]; cardMap: Map<string, CardData>; picked: string; onPick: (id: string) => void;
}) {
  if (keys.length < 2) return null;
  return (
    <>
      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>アンコール：場からルリグトラッシュに置くキーを選択</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {keys.map(k => (
          <div key={k} data-testid={`encore-key-${k}`} onClick={() => onPick(k)} style={pickCardStyle({ selected: k === picked })}>
            <CardThumb card={cardMap.get(k)} style={{ width: '100%', height: '100%' }} />
            {k === picked && <PickMark />}
          </div>
        ))}
      </div>
    </>
  );
}

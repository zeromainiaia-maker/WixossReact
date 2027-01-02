import type { CardData } from '../../../types';
import { cardOf } from '../../../engine/effectExecutor';
import { C } from '../../../components/BoardComponents';
import { CardThumb } from './CardThumb';
import { pickCardStyle } from '../ui/pickStyle';
import { PickMark } from './PickMark';

/**
 * 🆕2026-09-29（報告 08499934 の同型）＝コストで「どの札を」置くかを選ぶ汎用の欄（【チャーム】／【アクセ】をトラッシュに置く）。
 * 旧実装は左のゾーン（先頭）から自動だった。`value` は選んだ cardNum の列（重複なし・`count` 枚ちょうどで確定）。
 * 表示は `ownCostChoiceNeeded` が真のときだけ＝候補が必要数以下なら選ぶ余地が無い。
 */
export function CostCardPicker(p: {
  label: string; candidates: string[]; count: number; cardMap: Map<string, CardData>;
  value: string[]; onChange: (next: string[]) => void; testIdPrefix: string;
}) {
  const ok = p.value.length === p.count;
  return (
    <>
      <p style={{ color: ok ? C.text : C.warn, fontSize: 12, margin: 0 }}>
        {p.label}: {p.value.length} / {p.count}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {p.candidates.map((n, i) => {
          const c = cardOf(p.cardMap, n);
          const isSel = p.value.includes(n);
          return (
            <div key={n} data-testid={`${p.testIdPrefix}-${i}`} title={c?.CardName ?? n}
              onClick={() => {
                if (isSel) { p.onChange(p.value.filter(x => x !== n)); return; }
                if (p.value.length < p.count) p.onChange([...p.value, n]);
              }}
              onContextMenu={e => e.preventDefault()}
              style={pickCardStyle({ selected: isSel })}>
              {c ? <CardThumb card={c} num={n} style={{ width: '100%', height: '100%' }} />
                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, fontSize: 7, color: C.textFaint }}>{n}</div>}
              {isSel && <PickMark />}
            </div>
          );
        })}
      </div>
    </>
  );
}

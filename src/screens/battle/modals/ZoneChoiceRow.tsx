// シグニゾーンを選ぶ選択肢を、盤面と同じ左・中央・右に横並びで出す（報告 bf3ebc3e）。並びは `../zoneChoiceLayout.ts`。
import { Fragment, type ReactNode } from 'react';
import { C } from '../../../components/BoardComponents';

export function ZoneChoiceRow<T extends { id: string }>({ layout, render }: {
  layout: { columns: (T | null)[]; rest: T[] };
  render: (opt: T) => ReactNode;
}) {
  return (
    <>
      <div data-testid="zone-choice-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {layout.columns.map((opt, i) => (opt
          ? <Fragment key={opt.id}>{render(opt)}</Fragment>
          : <div key={`empty-${i}`} style={{ borderRadius: 8, border: C.borderEmpty, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.textGhost, fontSize: 12, minHeight: 44 }}>－</div>))}
      </div>
      {layout.rest.map(render)}
    </>
  );
}

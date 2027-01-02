// 効果の選択肢（CHOOSE）のうち、シグニゾーンを選ぶものを盤面と同じ並びのタイルで出す（報告 bf3ebc3e）。
// 見た目は `ZoneTile.tsx`、並びと文は `../zoneChoiceLayout.ts`。
import { C } from '../../../components/BoardComponents';
import type { CardData, ChoiceZone, PlayerState } from '../../../types';
import type { zoneChoiceView } from '../ui/zoneChoiceLayout';
import { ZoneTileRow } from './ZoneTile';

type Option = { id: string; label: string; available: boolean; zone?: ChoiceZone };

export function ZoneChoiceRow<T extends Option>({ view, my, op, cardMap, loading, selectedIds, canPick, onPick, testId }: {
  view: NonNullable<ReturnType<typeof zoneChoiceView<T>>>;
  my: PlayerState; op: PlayerState;
  cardMap: Map<string, CardData>;
  loading: boolean;
  /** 複数選ぶ画面の選択中（選んだ順）。 */
  selectedIds?: string[];
  canPick: (opt: T) => boolean;
  onPick: (opt: T) => void;
  testId?: (opt: T) => string | undefined;
}) {
  const orderMark = (id: string) => ((selectedIds?.length ?? 0) > 1 ? `${selectedIds!.indexOf(id) + 1}番目` : '✓');
  return (
    <>
      <ZoneTileRow state={view.mine ? my : op} mine={view.mine} cardMap={cardMap} loading={loading}
        view={zone => {
          const hit = view.byZone.get(zone);
          if (!hit) return { disabled: true, note: '選べません' };
          const { opt, note } = hit;
          return { disabled: !canPick(opt), selected: selectedIds?.includes(opt.id), selectedMark: orderMark(opt.id),
            note: note || (opt.available ? undefined : '選べません'), ariaLabel: opt.label, testId: testId?.(opt), onPick: () => onPick(opt) };
        }} />
      {/* チアゾーン（ゾーンの選択肢）と「スキップ」など */}
      {view.rest.map(opt => {
        const off = loading || !canPick(opt);
        const selected = selectedIds?.includes(opt.id);
        return (
          <button key={opt.id} type="button" data-testid={testId?.(opt)} disabled={off} onClick={() => onPick(opt)}
            style={{ padding: '10px 8px', borderRadius: 8, fontSize: 13, cursor: off ? 'default' : 'pointer',
              border: selected ? `2px solid ${C.success}` : opt.zone && !off ? `2px solid ${C.accent}` : C.borderUI,
              backgroundColor: opt.zone ? (off ? C.bgCardEmpty : C.bgButton) : 'transparent',
              color: off ? C.textDim : opt.zone ? C.text : C.textSub }}>
            {selected ? `${orderMark(opt.id)} ` : ''}{opt.label}
          </button>
        );
      })}
    </>
  );
}

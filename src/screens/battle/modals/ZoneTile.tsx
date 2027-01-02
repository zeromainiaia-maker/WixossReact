// ゾーンを選ぶ画面の共通部品（2026-12-22 ユーザー要望＝ウィルスとトラップなどで選択画面の見た目が違っていた）。
// 🔑ゾーンを選ばせる画面はどれもこれを使う＝並び（盤面と同じ左・中央・右）・呼び名・色・カード画像を1か所で決める。
import type { ReactNode } from 'react';
import { C } from '../../../components/BoardComponents';
import { cardOf } from '../../../engine/effectExecutor';
import type { CardData, PlayerState } from '../../../types';
import { zoneMarks, zoneName, zoneOrder } from '../ui/zoneChoiceLayout';
import { PICK_COLOR, PICK_SIZE, type PickKind } from '../ui/pickStyle';
import { CardThumb } from './CardThumb';

export interface ZoneTileView {
  /** 選べない＝暗く出して押せない。 */
  disabled?: boolean;
  /** 複数選ぶ画面で選択中。 */
  selected?: boolean;
  /** 選択中の色（既定＝緑。払う・トラッシュに置くなら `pay`＝赤）。 */
  kind?: PickKind;
  /** 選択中の印（既定「✓」。順番があるときは「1番目」）。 */
  selectedMark?: string;
  /** ゾーン名の下に添える文（「使用中」など）。 */
  note?: ReactNode;
  /** 添える文を赤で出す（置けない理由）。 */
  danger?: boolean;
  testId?: string;
  /** 読み上げの名前（既定＝ログと同じ「ゾーン1」）。 */
  ariaLabel?: string;
  onPick?: () => void;
}

/** 3つのゾーンを盤面と同じ並びで出す。`view` がゾーンごとの状態を返す。 */
export function ZoneTileRow({ state, mine, cardMap, loading = false, view }: {
  state: PlayerState;
  /** 自分の場か（相手の場は左右が反転して並ぶ）。 */
  mine: boolean;
  cardMap: Map<string, CardData>;
  loading?: boolean;
  view: (zone: number) => ZoneTileView;
}) {
  return (
    <div data-testid="zone-choice-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
      {zoneOrder(mine).map(zone => {
        const v = view(zone);
        const off = !!v.disabled || loading;
        const top = state.field.signi[zone]?.at(-1);
        const card = top ? cardOf(cardMap, top) : undefined;
        const marks = zoneMarks(state, zone);
        return (
          <button key={zone} type="button" data-testid={v.testId ?? `zone-choice-${zone}`} disabled={off}
            aria-label={v.ariaLabel ?? `ゾーン${zone + 1}`} aria-pressed={v.selected}
            onClick={() => { if (!off) v.onPick?.(); }}
            style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
              padding: '8px 4px', borderRadius: 8, minWidth: 0,
              border: `2px solid ${v.selected ? PICK_COLOR[v.kind ?? 'pick'] : v.disabled ? '#2a2a2a' : C.accent}`,
              backgroundColor: v.disabled ? C.bgCardEmpty : C.bgButton,
              color: v.disabled ? C.textDim : C.text, cursor: off ? 'default' : 'pointer' }}>
            <span style={{ display: 'block', opacity: v.disabled ? 0.45 : 1 }}>
              {top
                ? <CardThumb card={card} num={top} alt={card?.CardName ?? top} style={{ ...PICK_SIZE, borderRadius: 4 }} />
                : <span style={{ ...PICK_SIZE, boxSizing: 'border-box', borderRadius: 4, border: C.borderEmpty,
                    backgroundColor: C.bgCardEmpty, color: C.textFaint, fontSize: 11,
                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>空き</span>}
            </span>
            <span style={{ fontSize: 13, fontWeight: 'bold' }}>{zoneName(zone, mine)}</span>
            {marks.map(m => <span key={m} style={{ fontSize: 10, color: C.textDim }}>{m}</span>)}
            {v.note && <span style={{ fontSize: 11, lineHeight: 1.35, overflowWrap: 'anywhere', color: v.danger ? C.danger : v.disabled ? C.textDim : C.textSub }}>{v.note}</span>}
            {v.selected && (
              <span style={{ position: 'absolute', top: 4, left: 4, padding: '1px 6px', borderRadius: 6, zIndex: 2,
                backgroundColor: PICK_COLOR[v.kind ?? 'pick'], color: '#fff', fontSize: 11, fontWeight: 'bold' }}>{v.selectedMark ?? '✓'}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

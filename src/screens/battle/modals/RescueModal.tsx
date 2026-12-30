// 🆕2026-12-30（ユーザー要望）＝「終了」のダイアログから開く**救済操作**。
//   操作を選ぶ →（カード・枚数・ゾーンを選ぶ）→ 予約に追加、を繰り返し、最後に「まとめて実行」で一度に盤面へ反映する。
//   盤面の書き換えと、相手の非公開領域を見せない決まりは `battle/rescueActions.ts`（純関数）。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { cardOf } from '../../../engine/execUtils';
import type { CardData } from '../../../types';
import { PEEK_UI_ATTR } from '../ChoicePeek';
import { backdropCancel } from '../modalBackdrop';
import { PICK_SIZE, confirmColor, pickCardStyle } from '../pickStyle';
import { RESCUE_ACTIONS, previewRescuePlan, rescueActionOf, rescueChoices, rescueFreeZones, rescueOpText, type RescueBoard, type RescueOp, type RescueSide } from '../rescueActions';
import { CardThumb } from './CardThumb';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalTitle } from './ModalParts';
import { PickMark } from './PickMark';
import { ZoneTileRow } from './ZoneTile';

interface Props {
  open: boolean;
  onClose: () => void;
  board: RescueBoard;
  cardMap: Map<string, CardData>;
  busy: boolean;
  /** 相手の同意が要るか（CPU 対戦は不要）。 */
  needsConsent: boolean;
  /** 予約をまとめて実行する（同意が要るなら申請を送る）。失敗したら理由を返す（盤面は変わっていない）。⚠実行が済むまで予約は消さない＝断られたら直して出し直せる（消すのは呼び手が `key` を変える）。 */
  onExecute: (ops: RescueOp[]) => Promise<string | null>;
}

const flat: React.CSSProperties = {
  padding: '9px 10px', borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButton, color: C.textSub, fontSize: 13, textAlign: 'left', cursor: 'pointer',
};
const note: React.CSSProperties = { margin: 0, color: C.textDim, fontSize: 12, textAlign: 'center' };

export function RescueModal({ open, onClose, board, cardMap, busy, needsConsent, onExecute }: Props) {
  const [side, setSide] = useState<RescueSide>('my');
  const [ops, setOps] = useState<RescueOp[]>([]);
  const [actionId, setActionId] = useState<string | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [count, setCount] = useState(1);
  const [zone, setZone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  if (!open) return null;

  const loading = busy || running;
  const preview = previewRescuePlan(board, ops, cardMap);
  const act = actionId ? rescueActionOf(actionId) : undefined;
  const reset = () => { setActionId(null); setPicks([]); setCount(1); setZone(null); };
  const close = () => { reset(); setError(null); onClose(); };
  const add = (op: RescueOp) => { setOps(o => [...o, op]); setError(null); reset(); };
  const execute = async () => {
    setRunning(true); setError(null);
    const err = await onExecute(ops);
    setRunning(false);
    if (err) { setError(err); return; }
    close();
  };

  let title = '救済操作';
  let body: React.ReactNode;
  let footer: React.ReactNode;
  if (!act) {
    const groups = [...new Set(RESCUE_ACTIONS.filter(a => a.side === side).map(a => a.group))];
    const failed = preview.failedAt;
    body = (
      <>
        <p style={note}>効果が正しく動かなかったときに、盤面を直して対戦を続けるための操作です。いくつでも予約して、一度に実行できます。{needsConsent && '相手が同意すると実行されます。動かした先が公開の場所なら、カードの名前は申請したときに相手に見えます。'}【出】やライフバーストは発動しません（「エナゾーンに置かれたとき」など、一部の【自】は発動します）。行った操作は相手のログにも出ます。</p>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          {(['my', 'op'] as const).map(s => (
            <button key={s} data-testid={`rescue-side-${s}`} aria-pressed={side === s} onClick={() => setSide(s)}
              style={{ ...flat, flex: 1, textAlign: 'center', fontWeight: 'bold', color: side === s ? C.text : C.textDim, borderColor: side === s ? C.accent : '#333' }}>
              {s === 'my' ? '自分' : '相手'}
            </button>
          ))}
        </div>
        <div style={{ overflowY: 'auto', minHeight: 80, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {side === 'op' && <p style={note}>相手の手札・デッキ・ライフクロスのカードは見えません（手札は無作為、ほかは上から）。相手がカードを選ぶ効果は、相手の画面の救済操作で選んでもらってください。</p>}
          {groups.map(g => (
            <div key={g}>
              <p style={{ margin: '0 0 4px', color: C.textSub, fontSize: 12, fontWeight: 'bold' }}>{side === 'my' ? '自分' : '相手'}の{g}</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 5 }}>
                {RESCUE_ACTIONS.filter(a => a.side === side && a.group === g).map(a => (
                  <button key={a.id} data-testid={`rescue-action-${a.id}`} disabled={loading} style={flat}
                    onClick={() => { if (a.kind === 'self') add({ action: a.id }); else setActionId(a.id); }}>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        {ops.length > 0 && (
          <div data-testid="rescue-plan" style={{ flexShrink: 0, maxHeight: '26vh', overflowY: 'auto', border: C.borderUI, borderRadius: 6, padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {ops.map((op, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: failed === i ? '#ff6b6b' : C.text }}>
                <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>{i + 1}. {rescueOpText(op, cardMap)}{failed === i && '（今の盤面では実行できません）'}</span>
                <button data-testid={`rescue-remove-${i}`} aria-label={`${i + 1}番目の予約を取り消す`} disabled={loading}
                  onClick={() => { setOps(o => o.filter((_, k) => k !== i)); setError(null); }}
                  style={{ ...flat, padding: '6px 10px', fontSize: 12, flexShrink: 0 }}>取り消す</button>
              </div>
            ))}
          </div>
        )}
        {error && <p data-testid="rescue-error" style={{ ...note, color: '#ff6b6b' }}>{error}</p>}
      </>
    );
    const ready = ops.length > 0 && failed === null && !loading;
    footer = (
      <>
        <CancelButton testId="rescue-close" onClick={close} loading={running} label="戻る" />
        <button data-testid="rescue-execute" disabled={!ready} onClick={() => { void execute(); }}
          style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none', fontWeight: 'bold', color: C.text, backgroundColor: confirmColor(ready), cursor: ready ? 'pointer' : 'default' }}>
          {running ? (needsConsent ? '送信中...' : '実行中...') : `${needsConsent ? '相手に確認' : 'まとめて実行'}${ops.length > 0 ? `（${ops.length}件）` : ''}`}
        </button>
      </>
    );
  } else {
    title = `${act.side === 'my' ? '自分' : '相手'}の${act.group}：${act.label}`;
    const ch = rescueChoices(preview, act, cardMap);
    const single = act.to === 'field';
    const needPick = act.kind === 'pick' || act.kind === 'signi' || act.kind === 'power';
    const needCount = act.kind === 'count' || act.kind === 'coin' || act.kind === 'power';
    const ready = !ch.blocked && (!needPick || picks.length > 0) && (!needCount || (count >= 1 && count <= ch.max)) && (!single || zone !== null);
    const free = rescueFreeZones(preview[act.side]);
    const stepBtn = (d: number, off: boolean) => (
      <button data-testid={d > 0 ? 'rescue-plus' : 'rescue-minus'} aria-label={d > 0 ? '増やす' : '減らす'} disabled={off} onClick={() => setCount(n => n + d)}
        style={{ ...flat, width: 48, textAlign: 'center', fontSize: 18, opacity: off ? 0.4 : 1 }}>{d > 0 ? '＋' : '－'}</button>
    );
    body = (
      <>
        {ch.blocked && <p style={note}>{ch.blocked}</p>}
        {ch.hidden > 0 && !ch.blocked && <p style={note}>ほかに{ch.hidden}枚、実行した後に選べるカードがあります</p>}
        {act.to === 'deckTop' && !ch.blocked && <p style={note}>選んだ順に置きます（最後に選んだカードが一番上）</p>}
        {act.to === 'deckBottom' && !ch.blocked && <p style={note}>選んだ順に置きます（最後に選んだカードが一番下）</p>}
        {needPick && !ch.blocked && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', overflowY: 'auto', minHeight: 90 }}>
            {ch.ids.map(id => {
              const i = picks.indexOf(id), card = cardOf(cardMap, id);
              return (
                <div key={id} role="button" aria-label={card?.CardName ?? id} aria-pressed={i >= 0} data-testid="rescue-pick"
                  onClick={() => setPicks(p => (i >= 0 ? p.filter(x => x !== id) : single ? [id] : [...p, id]))}
                  style={pickCardStyle({ selected: i >= 0, kind: 'pick' })}>
                  <CardThumb card={card} style={{ width: '100%', height: PICK_SIZE.height }} loading="lazy" />
                  {i >= 0 && <PickMark kind="pick" label={picks.length > 1 ? `${i + 1}番目` : '✓'} />}
                </div>
              );
            })}
          </div>
        )}
        {single && picks.length > 0 && (
          <ZoneTileRow state={preview[act.side]} mine={act.side === 'my'} cardMap={cardMap}
            view={z => ({ disabled: !free.includes(z), note: free.includes(z) ? undefined : '使用中', selected: zone === z, testId: `rescue-zone-${z}`, onPick: () => setZone(z) })} />
        )}
        {needCount && !ch.blocked && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            {stepBtn(-1, count <= 1)}
            <span data-testid="rescue-count" style={{ color: C.text, fontSize: 18, fontWeight: 'bold', minWidth: 80, textAlign: 'center' }}>
              {act.kind === 'power' ? count * 1000 : `${count}枚`}
            </span>
            {stepBtn(1, count >= ch.max)}
          </div>
        )}
      </>
    );
    footer = (
      <>
        <CancelButton testId="rescue-back" onClick={reset} label="戻る" />
        <button data-testid="rescue-add" disabled={!ready}
          onClick={() => add({ action: act.id, ...(needPick ? { picks } : {}), ...(needCount ? { count } : {}), ...(single && zone !== null ? { zone } : {}) })}
          style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none', fontWeight: 'bold', color: C.text, backgroundColor: confirmColor(ready), cursor: ready ? 'pointer' : 'default' }}>
          予約に追加
        </button>
      </>
    );
  }

  return createPortal(
    // ⚠選択画面としては数えない（「盤面を見る」の対象にしない）。z はカードの拡大表示（9000）より下。
    <div {...{ [PEEK_UI_ATTR]: '' }} {...backdropCancel(act ? reset : close, running)}
      style={{ position: 'fixed', inset: 0, zIndex: 8900, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-testid="rescue-modal" style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '14px 12px', width: 'min(95vw, 560px)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', gap: 8, boxSizing: 'border-box' }}>
        <ModalTitle>{title}</ModalTitle>
        {body}
        <div style={MODAL_BUTTONS}>{footer}</div>
      </div>
    </div>,
    document.body,
  );
}

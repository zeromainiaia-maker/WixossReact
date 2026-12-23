// 🆕2026-12-24（ユーザー要望）＝候補の名前の横に「ピン止め」がある選択欄（種族・ルリグタイプ・フォーマットの絞り込み）。
//   ピン止めした候補は「絞込リセット」で消えない（リセットするとその候補に戻る）。OS標準の選択欄には候補の横にボタンを置けないので自前で描く。
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { selectStyle } from './cardListStyles';

export interface PinOption { value: string; label: string }
export interface PinGroup { label?: string; options: readonly PinOption[] }

const LIST_W = 260;
// 欄の大きさは固定＝選んだ文字の長さやピンの有無で周りの並びが動かない（ユーザー要望）。「ルリグタイプ：すべて」が入り、スマホで横に2つ並ぶ幅。
const BOX_W = 178, BOX_H = 36;
const MARGIN = 8;

const Pin = ({ on }: { on: boolean }) => (
  <span aria-hidden="true" style={{ fontSize: 15, lineHeight: 1, filter: on ? undefined : 'grayscale(1)', opacity: on ? 1 : 0.35 }}>📌</span>
);

export function PinSelect({ testId, name, groups, value, pinned, onChange, onPin }: {
  testId: string;
  /** 欄の名前（「種族」など）。何も選んでいないときは「種族：すべて」。 */
  name: string;
  groups: readonly PinGroup[];
  value: string;
  /** ピン止めしている値（無ければ null）。 */
  pinned: string | null;
  onChange: (value: string) => void;
  onPin: (value: string | null) => void;
}) {
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = place !== null;
  const allLabel = `${name}：すべて`;
  const label = value === '' ? allLabel : groups.flatMap(g => g.options).find(o => o.value === value)?.label ?? value;

  const close = () => { setPlace(null); btnRef.current?.focus(); };
  const show = () => {
    const r = btnRef.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - MARGIN * 2, above = r.top - MARGIN * 2;
    const down = below >= 260 || below >= above;
    setPlace({
      left: Math.max(MARGIN, Math.min(r.left, window.innerWidth - LIST_W - MARGIN)),
      ...(down ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }), maxHeight: Math.min(460, down ? below : above),
    });
  };
  // 開いたら、いま選んでいる候補を見える位置に。
  useEffect(() => {
    if (!open) return;
    const cur = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    cur?.scrollIntoView({ block: 'center' });
    cur?.focus({ preventScroll: true });
    const onResize = () => setPlace(null);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const i = items.findIndex(x => x.parentElement?.contains(document.activeElement));
    items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  const row = (o: PinOption) => {
    const selected = o.value === value, on = pinned === o.value;
    return (
      <div key={o.value} style={{ display: 'flex', alignItems: 'stretch', backgroundColor: selected ? '#e4dbf7' : undefined, borderBottom: '1px solid #f0ebfa' }}>
        <button role="option" aria-selected={selected} data-testid={`${testId}-option-${o.value}`} onClick={() => { onChange(o.value); close(); }}
          style={{ flex: 1, minWidth: 0, minHeight: 38, padding: '6px 4px 6px 12px', border: 'none', background: 'none', textAlign: 'left', color: '#333', fontSize: 14, fontWeight: selected ? 'bold' : 'normal', cursor: 'pointer' }}>
          {o.label}
        </button>
        <button data-testid={`${testId}-pin-${o.value}`} aria-pressed={on} aria-label={on ? `${o.label}のピン止めを外す` : `${o.label}をピン止め`}
          title={on ? 'ピン止めを外す' : 'ピン止め（絞込リセットで消えない）'}
          // ピン止めする＝その候補で絞り込んで閉じる。外すときは絞り込みを変えない。
          onClick={() => { if (on) { onPin(null); return; } onPin(o.value); onChange(o.value); close(); }}
          style={{ flex: 'none', width: 44, border: 'none', background: 'none', cursor: 'pointer' }}>
          <Pin on={on} />
        </button>
      </div>
    );
  };

  return (
    <>
      <button ref={btnRef} data-testid={testId} data-value={value} data-pinned={pinned ?? undefined} aria-haspopup="listbox" aria-expanded={open} title={label} onClick={show}
        style={{ ...selectStyle, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, width: BOX_W, height: BOX_H, flex: 'none', boxSizing: 'border-box' }}>
        {pinned !== null && pinned === value && <Pin on />}
        <span style={{ flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span aria-hidden="true" style={{ fontSize: 9, color: '#7a6aa8' }}>▼</span>
      </button>
      {place && createPortal(
        <div onClick={close} onKeyDown={onKeyDown} style={{ position: 'fixed', inset: 0, zIndex: 300 }}>
          <div ref={listRef} role="listbox" aria-label={name} data-testid={`${testId}-list`} onClick={e => e.stopPropagation()}
            style={{ position: 'fixed', ...place, width: LIST_W, boxSizing: 'border-box', overflowY: 'auto', overscrollBehavior: 'contain', backgroundColor: '#fff', border: '1px solid #c8bce8', borderRadius: 8, boxShadow: '0 6px 24px rgba(0,0,0,0.35)' }}>
            {row({ value: '', label: allLabel })}
            {groups.map((g, i) => (
              <div key={g.label ?? i} role="group" aria-label={g.label}>
                {g.label && <div style={{ padding: '6px 12px 4px', fontSize: 11, fontWeight: 'bold', color: '#5a3fa0', backgroundColor: '#f5f1fc' }}>{g.label}</div>}
                {g.options.map(row)}
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

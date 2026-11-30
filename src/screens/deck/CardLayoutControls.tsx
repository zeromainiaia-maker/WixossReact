import { GRID_SIZES, type CardLayoutState } from '../../hooks/useCardLayout';

/**
 * 🆕2026-11-30＝並べ方（☰ リスト／▦ 画像）と画像の大きさ（－ n/7 ＋）の操作。各画面の一番上のヘッダーに置く（ユーザー要望）。
 * 状態は `useCardLayout`、表示は `CardSearchPanel`。
 */
const toolButtonStyle = (active: boolean, disabled = false): React.CSSProperties => ({
  padding: '4px 10px', border: 'none', fontSize: '13px', cursor: disabled ? 'default' : 'pointer', lineHeight: 1.4,
  backgroundColor: active ? '#7755dd' : '#fff', color: disabled ? '#bbb' : active ? '#fff' : '#555', fontWeight: active ? 'bold' : 'normal',
});
const groupStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', border: '1px solid #c8bce8', borderRadius: '6px', overflow: 'hidden', flexShrink: 0 };

export function CardLayoutControls({ state }: { state: CardLayoutState }) {
  const { layout, setLayout, gridSizeIdx, setGridSizeIdx } = state;
  const last = GRID_SIZES.length - 1;
  return (
    <div data-testid="search-layout-bar" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
      {layout === 'grid' && (
        <div style={groupStyle}>
          <button data-testid="search-grid-smaller" aria-label="画像を小さく" disabled={gridSizeIdx === 0} onClick={() => setGridSizeIdx(gridSizeIdx - 1)} style={toolButtonStyle(false, gridSizeIdx === 0)}>－</button>
          <span data-testid="search-grid-size" style={{ fontSize: '11px', color: '#7a6aa8', padding: '0 6px', minWidth: '28px', textAlign: 'center' }} title="画像の大きさ">{gridSizeIdx + 1}/{GRID_SIZES.length}</span>
          <button data-testid="search-grid-larger" aria-label="画像を大きく" disabled={gridSizeIdx === last} onClick={() => setGridSizeIdx(gridSizeIdx + 1)} style={toolButtonStyle(false, gridSizeIdx === last)}>＋</button>
        </div>
      )}
      <div style={groupStyle}>
        {(['list', 'grid'] as const).map(m => (
          <button key={m} data-testid={`search-layout-${m}`} aria-pressed={layout === m} onClick={() => setLayout(m)} style={toolButtonStyle(layout === m)}>
            {m === 'list' ? '☰ リスト' : '▦ 画像'}
          </button>
        ))}
      </div>
    </div>
  );
}

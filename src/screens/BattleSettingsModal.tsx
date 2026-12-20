// 🆕2026-12-21（ユーザー要望）＝スタート画面の右上のメニューから開く「対戦設定」。変えたらその場で保存する。
import { useState } from 'react';
import { LOG_LINES_MAX, LOG_LINES_MIN, readBattleSettings, writeBattleSettings, type BattleSettings } from '../utils/battleSettings';

const note: React.CSSProperties = { margin: 0, fontSize: 11, color: '#888', lineHeight: 1.6 };
const row: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, color: '#ddd', fontSize: 14 };

export function BattleSettingsModal({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState(readBattleSettings);
  const update = (patch: Partial<BattleSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    writeBattleSettings(next);
  };
  const flip = settings.flipOpponentCards;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 400, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-testid="battle-settings" onClick={e => e.stopPropagation()} style={{
        width: 'min(92vw, 380px)', maxHeight: '85vh', overflowY: 'auto', backgroundColor: '#13131c', border: '1px solid #333', borderRadius: 12,
        padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 20, boxSizing: 'border-box',
      }}>
        <div>
          <p style={{ margin: 0, color: '#fff', fontSize: 16, fontWeight: 'bold' }}>対戦設定</p>
          <p style={note}>この端末の表示だけが変わります。対戦相手の画面には影響しません。</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="setting-log-lines" style={row}>
            <span>閉じているときのログの行数</span>
            <span data-testid="setting-log-lines-value" style={{ fontWeight: 'bold', color: '#7ab8ff' }}>{settings.logLines}行</span>
          </label>
          <input id="setting-log-lines" data-testid="setting-log-lines" type="range" min={LOG_LINES_MIN} max={LOG_LINES_MAX} step={1}
            value={settings.logLines} onChange={e => update({ logLines: Number(e.target.value) })} style={{ width: '100%', accentColor: '#007bff' }} />
          <p style={note}>画面に入りきらないときは、盤面を優先してログの欄が縮みます。</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={row}>
            <span id="setting-flip-label">相手のカードの反転表示</span>
            <button data-testid="setting-flip-opponent" role="switch" aria-checked={flip} aria-labelledby="setting-flip-label" onClick={() => update({ flipOpponentCards: !flip })}
              style={{ width: 64, padding: '6px 0', borderRadius: 16, border: '1px solid #444', backgroundColor: flip ? '#007bff' : '#26262f', color: flip ? '#fff' : '#999', fontSize: 13, fontWeight: 'bold' }}>
              {flip ? 'ON' : 'OFF'}
            </button>
          </div>
          <p style={note}>相手の盤面のカードの画像を180度回して、向かい合って遊ぶときと同じ向きにします。パワーやアイコンの向きは変わりません。CPU観戦では上側の盤面が回ります。</p>
        </div>

        <button data-testid="battle-settings-close" onClick={onClose} style={{ padding: '10px 0', borderRadius: 8, border: '1px solid #333', backgroundColor: 'transparent', color: '#ccc', fontSize: 14 }}>閉じる</button>
      </div>
    </div>
  );
}

// 🆕2026-12-21（ユーザー要望）＝スタート画面の右上のメニューから開く「ゲーム設定」（2026-12-22 に「対戦設定」から改名）。
//   表示の設定は変えたらその場で端末に保存・プレイヤー名とパスワードだけはアカウントに保存（「変更」を押したとき）。
import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import { loginNameOf, normalizePlayerName, playerNameOf, PLAYER_NAME_MAX, renameData } from '../utils/accountName';
import { PasswordSetting } from './PasswordSetting';
import { DECK_FORMATS, DECK_FORMAT_JA } from '../utils/deckFormat';
import type { CardData } from '../types';
import { BattleLogPanel } from './battle/BattleLogPanel';
import { buildLogCardMatcher } from './battle/log/logCardLinks';
import { C, CardSlot, StackedSigniSlot, StackSlot } from '../components/BoardComponents';
import { IconLabelsContext, IconSizeContext } from '../components/iconLabels';
import { ACTION_BUTTON_SIZE_MAX, ACTION_BUTTON_SIZE_MIN, DEFAULT_ACTION_BUTTON_SIZE, DEFAULT_ICON_SIZE, ICON_LABEL_KEYS, ICON_LABEL_OPTIONS, ICON_SIZE_MAX, ICON_SIZE_MIN, LOG_LINES_MAX, LOG_LINES_MIN, moveFormat, RECENT_DECK_COUNT_MAX, RECENT_DECK_COUNT_MIN, readBattleSettings, writeBattleSettings, type BattleSettings, type IconLabelKey } from '../utils/battleSettings';

const note: React.CSSProperties = { margin: 0, fontSize: 11, color: '#888', lineHeight: 1.6 };
const row: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, color: '#ddd', fontSize: 14 };

// フレーバーテキストの設定の見本＝対戦と同じログ枠で描く（シグニ1枚とスペル1枚）。
const SAMPLE_MATCHER = buildLogCardMatcher([
  { CardNum: 'WD01-009', CardName: '甲冑　ローメイル', Type: 'シグニ' },
  { CardNum: 'WD01-015', CardName: 'ゲット・バイブル', Type: 'スペル' },
] as CardData[]);
const SAMPLE_ROWS = [
  { text: '[自分] 甲冑　ローメイルを召喚', no: 12, notes: ['自分の手札-1（5→4）'] },
  { text: '[自分] ゲット・バイブルを使用', no: 13, notes: [] },
];
const noop = () => {};

/** プレイヤー名の変更（2026-12-22 ユーザー要望）。ログイン用のユーザーネームは変わらない。 */
function PlayerNameSetting({ user }: { user: User }) {
  const current = playerNameOf(user);
  const [input, setInput] = useState(current);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const name = normalizePlayerName(input);

  const save = async () => {
    if (!name || name === current || saving) return;
    setSaving(true);
    setMessage(null);
    const { error } = await supabase.auth.updateUser({ data: renameData(user, name) });
    // ⚠オープンマッチの一覧の名前はサーバーがアクセストークンの中の名前から入れる ⇒ 取り直さないと古い名前のまま並ぶ。
    const refreshed = error ? null : await supabase.auth.refreshSession();
    setSaving(false);
    if (error) { setMessage({ ok: false, text: '変更できませんでした。通信状態を確認してもう一度お試しください。' }); return; }
    setInput(name);
    setMessage({ ok: true, text: refreshed?.error ? '変更しました。オープンマッチの一覧には、しばらくしてから反映されます。' : '変更しました。' });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label htmlFor="setting-player-name" style={{ color: '#ddd', fontSize: 14 }}>プレイヤー名</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input id="setting-player-name" data-testid="setting-player-name" type="text" autoComplete="off" value={input}
          onChange={e => { setInput(e.target.value); setMessage(null); }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save(); }}
          style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 6, border: '1px solid #444', backgroundColor: '#1a1a2e', color: '#fff', fontSize: 16 }} />
        <button data-testid="setting-player-name-save" disabled={!name || name === current || saving} onClick={() => void save()}
          style={{ padding: '0 16px', borderRadius: 6, border: '1px solid #444', backgroundColor: !name || name === current || saving ? '#26262f' : '#007bff', color: !name || name === current || saving ? '#777' : '#fff', fontSize: 13, fontWeight: 'bold' }}>
          {saving ? '...' : '変更'}
        </button>
      </div>
      {!name && <p style={{ ...note, color: '#ff9b9b' }}>1〜{PLAYER_NAME_MAX}文字で入力してください。</p>}
      {message && <p data-testid="setting-player-name-message" role="status" style={{ ...note, color: message.ok ? '#8fe08f' : '#ff9b9b' }}>{message.text}</p>}
      <p style={note}>スタート画面とオープンマッチの一覧に出る名前です。ログインに使うユーザーネームは「<span data-testid="setting-login-name" style={{ color: '#ccc' }}>{loginNameOf(user)}</span>」のまま変わりません。</p>
    </div>
  );
}

/** アイコンの大きさと文字の見本＝対戦の盤面と同じ部品で描く（押しても何も起きない）。 */
function IconSample({ settings, cards }: { settings: BattleSettings; cards: CardData[] }) {
  return (
    <IconLabelsContext.Provider value={settings.iconLabels}>
      <IconSizeContext.Provider value={settings.iconSize}>
        <div data-testid="setting-icon-sample" aria-hidden="true" style={{ display: 'flex', gap: 10, justifyContent: 'center', alignItems: 'flex-start', padding: '10px 0', borderRadius: 6, backgroundColor: '#0b0d12', pointerEvents: 'none' }}>
          <StackedSigniSlot stack={['WD01-009']} cards={cards} isFrozen statusKeywords={['ダブルクラッシュ']} virusCount={1} abilityMark={{ lost: false, gained: true, keywords: [] }} />
          <StackedSigniSlot stack={null} cards={cards} trapCardNum="WD01-010" virusCount={1} />
          <StackSlot stack={['WD01-005', 'WD01-001']} cards={cards} width={70} height={70} isFrozen marks={[{ text: 'リミット12', up: true }]} />
        </div>
      </IconSizeContext.Provider>
    </IconLabelsContext.Provider>
  );
}

/** 操作ボタンの大きさの見本＝対戦の場・手札と同じ部品。押すと対戦中と同じ拡大表示が開き、ボタンを押しても閉じるだけ。 */
// 文言と色は、対戦中にそのカードで出るボタンと同じ（`cardActions.ts`）。
const FIELD_BUTTON_SAMPLES = [
  { stack: ['WX12-048'], actions: [{ label: 'アタック', color: C.danger, onClick: noop }] },
  { stack: ['WX01-072'], actions: [{ label: '【起】手札1枚トラッシュ・ダウン', color: C.coin, onClick: noop }] },
];
const HAND_BUTTON_SAMPLE = { cardNum: 'WX02-064', actions: [{ label: '召喚', color: C.success, onClick: noop }] };
function ActionButtonSample({ cards }: { cards: CardData[] }) {
  return (
    <div data-testid="setting-button-sample" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, padding: '10px 0', borderRadius: 6, backgroundColor: '#0b0d12' }}>
      {FIELD_BUTTON_SAMPLES.map(s => <StackedSigniSlot key={s.stack[0]} stack={s.stack} cards={cards} actions={s.actions} isMe />)}
      <CardSlot cardNum={HAND_BUTTON_SAMPLE.cardNum} cards={cards} actions={HAND_BUTTON_SAMPLE.actions} />
    </div>
  );
}

export function BattleSettingsModal({ user, cards, onClose }: { user: User; cards: CardData[]; onClose: () => void }) {
  const [settings, setSettings] = useState(readBattleSettings);
  const update = (patch: Partial<BattleSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    writeBattleSettings(next);
  };
  const order = settings.formatOrder;
  const isDefaultOrder = order.join() === DECK_FORMATS.join();
  const flip = settings.flipOpponentCards;
  // 🆕2026-12-21（ユーザー要望）＝カードに付くアイコンの文字。
  const iconRow = (k: IconLabelKey) => (
    <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span style={{ flex: '0 0 128px', color: '#ccc', fontSize: 12 }}>{ICON_LABEL_OPTIONS[k].name}</span>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {ICON_LABEL_OPTIONS[k].options.map(o => {
          const on = settings.iconLabels[k] === o;
          return (
            <button key={o} data-testid={`setting-icon-${k}-${o}`} aria-pressed={on} onClick={() => update({ iconLabels: { ...settings.iconLabels, [k]: o } })}
              style={{ padding: '4px 8px', borderRadius: 6, border: on ? '1px solid #007bff' : '1px solid #444', backgroundColor: on ? '#007bff' : '#26262f', color: on ? '#fff' : '#aaa', fontSize: 12, fontWeight: 'bold' }}>
              {o}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 400, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-testid="battle-settings" onClick={e => e.stopPropagation()} style={{
        width: 'min(92vw, 380px)', maxHeight: '85vh', overflowY: 'auto', backgroundColor: '#13131c', border: '1px solid #333', borderRadius: 12,
        padding: '20px 18px', display: 'flex', flexDirection: 'column', gap: 20, boxSizing: 'border-box',
      }}>
        {/* 🆕2026-12-22（ユーザー要望）＝見出しと閉じるボタンはスクロールしても上に残す（枠の上の余白20pxぶん上へずらして貼り付ける・繭の部屋と同じ）。 */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: -20, zIndex: 1, backgroundColor: '#13131c', margin: '-20px -18px -12px', padding: '14px 18px 10px' }}>
          <p style={{ margin: 0, color: '#fff', fontSize: 16, fontWeight: 'bold' }}>ゲーム設定</p>
          <button data-testid="battle-settings-close" onClick={onClose} style={{ padding: '6px 14px', fontSize: 12, background: 'transparent', color: '#aaa', border: '1px solid #444', borderRadius: 4, cursor: 'pointer' }}>閉じる</button>
        </div>
        <PlayerNameSetting user={user} />
        <PasswordSetting user={user} />

        <div style={{ borderTop: '1px solid #2a2a36', paddingTop: 14 }}>
          <p style={note}>ここから下は、この端末の表示だけが変わります。対戦相手の画面には影響しません。</p>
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
          <label htmlFor="setting-recent-decks" style={row}>
            <span>最近使用したデッキの表示数</span>
            <span data-testid="setting-recent-decks-value" style={{ fontWeight: 'bold', color: '#7ab8ff' }}>{settings.recentDeckCount}個</span>
          </label>
          <input id="setting-recent-decks" data-testid="setting-recent-decks" type="range" min={RECENT_DECK_COUNT_MIN} max={RECENT_DECK_COUNT_MAX} step={1}
            value={settings.recentDeckCount} onChange={e => update({ recentDeckCount: Number(e.target.value) })} style={{ width: '100%', accentColor: '#007bff' }} />
          <p style={note}>オンライン対戦の「使用デッキを選択」で、フォルダの上に並べる数です。</p>
        </div>

        {/* 🆕2026-12-22（ユーザー要望）＝ログにフレーバーテキストを添える。見本は ON/OFF で実際の見え方に変わる。 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={row}>
            <span id="setting-flavor-label">ログにフレーバーテキストを表示</span>
            <button data-testid="setting-log-flavor" role="switch" aria-checked={settings.logFlavor} aria-labelledby="setting-flavor-label" onClick={() => update({ logFlavor: !settings.logFlavor })}
              style={{ flex: 'none', width: 64, padding: '6px 0', borderRadius: 16, border: '1px solid #444', backgroundColor: settings.logFlavor ? '#007bff' : '#26262f', color: settings.logFlavor ? '#fff' : '#999', fontSize: 13, fontWeight: 'bold' }}>
              {settings.logFlavor ? 'ON' : 'OFF'}
            </button>
          </div>
          <p style={note}>ルリグがグロウしたとき、シグニやレゾナを場に出したとき、スペル・アーツ・キー・ピースを使用したときのログの下に、そのカードのフレーバーテキストを表示します。</p>
          <p style={{ ...note, color: '#e0b060' }}>ONにするとログが長くなります。閉じているときに見えるログが減るので、上の行数を増やすのがおすすめです。</p>
          <p style={note}>表示例</p>
          <BattleLogPanel testId="setting-log-sample" rows={SAMPLE_ROWS} expanded onToggle={noop} matcher={SAMPLE_MATCHER} onZoom={noop} collapsedLines={2} showFlavor={settings.logFlavor} />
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

        {/* 🆕2026-12-22（ユーザー要望）＝デッキフォルダの中のフォーマットの並び順。 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={row}>
            <span>デッキフォルダのフォーマットの並び順</span>
            <button data-testid="setting-format-reset" disabled={isDefaultOrder} onClick={() => update({ formatOrder: DECK_FORMATS })}
              style={{ flex: 'none', padding: '4px 10px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: isDefaultOrder ? '#555' : '#ccc', fontSize: 12 }}>
              初期の順に戻す
            </button>
          </div>
          {order.map((f, i) => (
            <div key={f} data-testid={`setting-format-${f}`} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 4px 4px 12px', borderRadius: 6, border: '1px solid #2a2a36', backgroundColor: '#1a1a24' }}>
              <span style={{ flex: 1, color: '#ddd', fontSize: 13 }}>{DECK_FORMAT_JA[f]}</span>
              {([-1, 1] as const).map(d => {
                const edge = d === -1 ? i === 0 : i === order.length - 1;
                return (
                  <button key={d} data-testid={`setting-format-${f}-${d === -1 ? 'up' : 'down'}`} aria-label={`${DECK_FORMAT_JA[f]}を${d === -1 ? '上' : '下'}へ`} disabled={edge}
                    onClick={() => update({ formatOrder: moveFormat(order, i, d) })}
                    style={{ width: 44, height: 34, borderRadius: 6, border: '1px solid #444', backgroundColor: '#26262f', color: edge ? '#444' : '#fff', fontSize: 13 }}>
                    {d === -1 ? '▲' : '▼'}
                  </button>
                );
              })}
            </div>
          ))}
          <p style={note}>デッキ編成と対戦のデッキ選択で、フォルダの中のデッキがこの順に並びます。</p>
        </div>

        {/* 🆕2026-12-30（ユーザー要望）＝対戦の操作ボタンの大きさ。見本を押すと対戦中と同じ拡大表示が開く。 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={row}>
            <label htmlFor="setting-button-size">対戦の操作ボタンの大きさ</label>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
              <span data-testid="setting-button-size-value" style={{ fontWeight: 'bold', color: '#7ab8ff' }}>{settings.actionButtonSize}px</span>
              <button data-testid="setting-button-size-reset" disabled={settings.actionButtonSize === DEFAULT_ACTION_BUTTON_SIZE} onClick={() => update({ actionButtonSize: DEFAULT_ACTION_BUTTON_SIZE })}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: settings.actionButtonSize === DEFAULT_ACTION_BUTTON_SIZE ? '#555' : '#ccc', fontSize: 12 }}>
                初期値に戻す
              </button>
            </span>
          </div>
          <input id="setting-button-size" data-testid="setting-button-size" type="range" min={ACTION_BUTTON_SIZE_MIN} max={ACTION_BUTTON_SIZE_MAX} step={1}
            value={settings.actionButtonSize} onChange={e => update({ actionButtonSize: Number(e.target.value) })} style={{ width: '100%', accentColor: '#007bff' }} />
          <ActionButtonSample cards={cards} />
          <p style={note}>見本のカードを押すと、対戦中と同じ拡大表示でボタンの大きさを確かめられます。召喚・アタック・【起】・発動・グロウなど、カードを押したときのボタンと、支払いや確認の画面の決定ボタンがまとめて変わります。</p>
        </div>

        {/* 🆕2026-12-24（ユーザー要望）＝カードに付くアイコンの大きさ（全部まとめて）。 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={row}>
            <label htmlFor="setting-icon-size">カードに付くアイコンの大きさ</label>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
              <span data-testid="setting-icon-size-value" style={{ fontWeight: 'bold', color: '#7ab8ff' }}>{settings.iconSize}px</span>
              <button data-testid="setting-icon-size-reset" disabled={settings.iconSize === DEFAULT_ICON_SIZE} onClick={() => update({ iconSize: DEFAULT_ICON_SIZE })}
                style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: settings.iconSize === DEFAULT_ICON_SIZE ? '#555' : '#ccc', fontSize: 12 }}>
                初期値に戻す
              </button>
            </span>
          </div>
          <input id="setting-icon-size" data-testid="setting-icon-size" type="range" min={ICON_SIZE_MIN} max={ICON_SIZE_MAX} step={1}
            value={settings.iconSize} onChange={e => update({ iconSize: Number(e.target.value) })} style={{ width: '100%', accentColor: '#007bff' }} />
          <IconSample settings={settings} cards={cards} />
          <p style={note}>盤面のカードに付くアイコンの大きさがまとめて変わります。入りきらないときや印どうしが重なるときは、全部が見える大きさまで縮みます。</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ color: '#ddd', fontSize: 14 }}>カードに付くアイコンの文字</span>
          <p style={note}>シグニ・ルリグに付く印</p>
          {ICON_LABEL_KEYS.filter(k => ICON_LABEL_OPTIONS[k].group === 'signi').map(iconRow)}
          <p style={{ ...note, marginTop: 6 }}>シグニがいないゾーンの印</p>
          {ICON_LABEL_KEYS.filter(k => ICON_LABEL_OPTIONS[k].group === 'zone').map(iconRow)}
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { supabase } from '../supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { CardData, ViewMode } from '../types';
import { APP_VERSION } from '../version';
import { MayuRoomModal } from './MayuRoomModal';
import { DeckFormatGuideModal } from './DeckFormatGuideModal';
import { BattleSettingsModal } from './BattleSettingsModal';
import { ScreenBugReportDialog } from './ScreenBugReportDialog';
import { playerNameOf } from '../utils/accountName';
import { bottomOffset } from '../utils/screenPadding';

interface Props {
  user: User;
  setViewMode: (mode: ViewMode) => void;
  onCpuBattle: () => void;
  /** 🆕2026-12-15＝デバッグ対戦（1P・2P を1人で操作）。 */
  onDebugBattle: () => void;
  /** 🆕「繭の部屋」の一覧に画像と名前を出すためのカード（読み込み中は空）。 */
  cards: CardData[];
  /** 繭の部屋の拡大表示で絵柄違いを出す（`_Variants.csv`）。 */
  variantCards?: CardData[];
  /** 🆕2026-12-22＝相手がルームを終了したので戻ってきた（ポップアップで知らせる）。 */
  roomClosedNotice?: boolean;
  onCloseRoomClosedNotice?: () => void;
}

const menuItem = (color: string): React.CSSProperties => ({
  padding: '12px 16px', fontSize: 14, textAlign: 'left', backgroundColor: 'transparent', color,
  border: 'none', borderBottom: '1px solid #262633', cursor: 'pointer', whiteSpace: 'nowrap',
});
const confirmBtn = (bg: string, color: string): React.CSSProperties => ({
  flex: 1, padding: '10px 0', borderRadius: 8, fontSize: 14, cursor: 'pointer', backgroundColor: bg, color, border: '1px solid #333',
});

export default function StartScreen({ user, setViewMode, onCpuBattle: _onCpuBattle, onDebugBattle, cards, variantCards, roomClosedNotice, onCloseRoomClosedNotice }: Props) {
  const [showMayuRoom, setShowMayuRoom] = useState(false);
  const [showFormatGuide, setShowFormatGuide] = useState(false);
  const [showBattleSettings, setShowBattleSettings] = useState(false);
  const [showBugReport, setShowBugReport] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const username = playerNameOf(user);

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  return (
    <div style={{
      height: '100vh',
      boxSizing: 'border-box',
      paddingBottom: bottomOffset(72),
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: '#0a0a0f',
      gap: '16px',
      position: 'relative',
    }}>
      <button onClick={() => window.location.reload()} style={{
        position: 'absolute',
        top: '20px',
        left: '20px',
        padding: '6px 14px',
        fontSize: '12px',
        backgroundColor: 'transparent',
        color: '#666',
        border: '1px solid #333',
        borderRadius: '4px',
        cursor: 'pointer',
      }}>
        ↺ リロード
      </button>

      {/* 🆕2026-12-06（ユーザー要望）＝右上のメニュー（≡）にまとめる。並びは 2026-12-26 のユーザー指定（バグ報告・要望 → ゲーム設定 → 繭の部屋 → デッキフォーマット → CPUデッキDL → デバッグ対戦 → ログアウト）。 */}
      <button data-testid="start-menu" aria-label="メニュー" onClick={() => setShowMenu(v => !v)} style={{
        position: 'absolute',
        top: '16px',
        right: '16px',
        width: 40,
        height: 36,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 4,
        backgroundColor: showMenu ? '#1a1a24' : 'transparent',
        border: '1px solid #333',
        borderRadius: '6px',
        cursor: 'pointer',
        zIndex: 31,
      }}>
        {[0, 1, 2].map(i => <span key={i} style={{ display: 'block', width: 18, height: 2, borderRadius: 1, backgroundColor: '#aaa' }} />)}
      </button>
      {showMenu && (
        <>
          {/* 外側を押したら閉じる */}
          <div onClick={() => setShowMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 30 }} />
          <div data-testid="start-menu-list" style={{
            position: 'absolute', top: '58px', right: '16px', zIndex: 31,
            display: 'flex', flexDirection: 'column', minWidth: 220,
            backgroundColor: '#13131c', border: '1px solid #333', borderRadius: 8, overflow: 'hidden',
            boxShadow: '0 6px 20px rgba(0,0,0,0.5)',
          }}>
            {/* 🆕2026-12-05（ユーザー要望）＝スタート画面からの報告（盤面の無い報告＝`ScreenBugReportDialog`）。2026-12-06＝要望も受け付ける。 */}
            <button data-testid="start-bug-report" onClick={() => { setShowMenu(false); setShowBugReport(true); }} style={menuItem('#ff9b9b')}>
              バグ報告・要望
            </button>
            <button data-testid="start-battle-settings" onClick={() => { setShowMenu(false); setShowBattleSettings(true); }} style={menuItem('#9fd0ff')}>
              ゲーム設定
            </button>
            <button data-testid="start-mayu-room" onClick={() => { setShowMenu(false); setShowMayuRoom(true); }} style={menuItem('#c9b8ff')}>
              繭の部屋
            </button>
            {/* 🆕2026-12-23（ユーザー要望）＝フォーマットごとの使用できるパックと例外のカード。 */}
            <button data-testid="start-format-guide" onClick={() => { setShowMenu(false); setShowFormatGuide(true); }} style={menuItem('#8fe0a8')}>
              デッキフォーマット
            </button>
            {/* 🆕2026-12-26（ユーザー要望）＝アップロードされた CPU デッキを自分の CPU デッキへ追加する。 */}
            <button data-testid="start-cpu-deck-dl" onClick={() => setViewMode('CPU_DECK_DL')} style={menuItem('#ff8fd8')}>
              CPUデッキDL
            </button>
            <button data-testid="start-debug-battle" onClick={() => { setShowMenu(false); onDebugBattle(); }} style={menuItem('#ffcf6b')}>
              デバッグ対戦
            </button>
            <button data-testid="start-logout" onClick={() => { setShowMenu(false); setShowLogoutConfirm(true); }} style={{ ...menuItem('#aaa'), borderBottom: 'none' }}>
              ログアウト
            </button>
          </div>
        </>
      )}
      {/* 🆕2026-12-06（ユーザー要望）＝ログアウトは確認を1回挟む。 */}
      {showLogoutConfirm && (
        <div onClick={() => setShowLogoutConfirm(false)} style={{ position: 'fixed', inset: 0, zIndex: 400, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div data-testid="start-logout-confirm" onClick={e => e.stopPropagation()} style={{
            width: 'min(88vw, 320px)', backgroundColor: '#13131c', border: '1px solid #333', borderRadius: 12,
            padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: 14, boxSizing: 'border-box',
          }}>
            <p style={{ margin: 0, color: '#fff', fontSize: 16, textAlign: 'center' }}>ログアウトしますか？</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setShowLogoutConfirm(false)} style={confirmBtn('transparent', '#aaa')}>キャンセル</button>
              <button data-testid="start-logout-ok" onClick={handleLogout} style={confirmBtn('#7a2e2e', '#fff')}>ログアウト</button>
            </div>
          </div>
        </div>
      )}
      {roomClosedNotice && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 400, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div data-testid="room-closed-notice" role="alertdialog" style={{
            width: 'min(88vw, 320px)', backgroundColor: '#13131c', border: '1px solid #333', borderRadius: 12,
            padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: 14, boxSizing: 'border-box',
          }}>
            <p style={{ margin: 0, color: '#fff', fontSize: 16, textAlign: 'center' }}>ルームが終了されました</p>
            <div style={{ display: 'flex' }}>
              <button data-testid="room-closed-ok" onClick={onCloseRoomClosedNotice} style={confirmBtn('#007bff', '#fff')}>OK</button>
            </div>
          </div>
        </div>
      )}
      {showBugReport && <ScreenBugReportDialog screen="START" onClose={() => setShowBugReport(false)} />}
      {showBattleSettings && <BattleSettingsModal user={user} cards={cards} onClose={() => setShowBattleSettings(false)} />}
      {showFormatGuide && <DeckFormatGuideModal cards={cards} variantCards={variantCards} onClose={() => setShowFormatGuide(false)} />}
      {showMayuRoom && <MayuRoomModal cards={cards} variantCards={variantCards} onClose={() => setShowMayuRoom(false)} />}

      <p style={{ position: 'absolute', bottom: bottomOffset(36), right: 20, fontSize: 12, color: '#555', margin: 0 }}>
        「{username}」でログイン中
      </p>

      <span style={{ position: 'absolute', bottom: bottomOffset(28), left: 16, fontSize: 11, color: '#333' }}>
        {APP_VERSION}
      </span>

      <h1 style={{ fontSize: '32px', letterSpacing: '6px', color: '#007bff' }}>
        WIXOSS ONLINE
      </h1>

      <button onClick={() => { sessionStorage.setItem('gotoMatchmaking', '1'); window.location.reload(); }} style={{
        width: '260px',
        padding: '16px',
        borderRadius: '8px',
        border: 'none',
        backgroundColor: '#007bff',
        color: '#fff',
        fontSize: '16px',
        fontWeight: 'bold',
      }}>
        オンライン対戦
      </button>

      <button onClick={() => setViewMode('DECK_LIST')} style={{
        width: '260px',
        padding: '16px',
        borderRadius: '8px',
        border: '1px solid #333',
        backgroundColor: 'transparent',
        color: '#ccc',
        fontSize: '16px',
      }}>
        デッキ編成
      </button>

      <button data-testid="start-card-list" onClick={() => setViewMode('CARD_LIST')} style={{
        width: '260px',
        padding: '16px',
        borderRadius: '8px',
        border: '1px solid #333',
        backgroundColor: 'transparent',
        color: '#ccc',
        fontSize: '16px',
      }}>
        カード一覧
      </button>

      <button data-testid="start-spectate" onClick={() => setViewMode('SPECTATE')} style={{
        width: '260px',
        padding: '16px',
        borderRadius: '8px',
        border: '1px solid #333',
        backgroundColor: 'transparent',
        color: '#ccc',
        fontSize: '16px',
      }}>
        CPU観戦
      </button>
    </div>
  );
}

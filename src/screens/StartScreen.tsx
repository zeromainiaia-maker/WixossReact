import { useState } from 'react';
import { supabase } from '../supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { CardData, ViewMode } from '../types';
import { APP_VERSION } from '../version';
import { MayuRoomModal } from './MayuRoomModal';
import { ScreenBugReportDialog } from './ScreenBugReportDialog';
import { bottomOffset } from '../utils/screenPadding';

interface Props {
  user: User;
  setViewMode: (mode: ViewMode) => void;
  onCpuBattle: () => void;
  /** 🆕「繭の部屋」の一覧に画像と名前を出すためのカード（読み込み中は空）。 */
  cards: CardData[];
  /** 繭の部屋の拡大表示で絵柄違いを出す（`_Variants.csv`）。 */
  variantCards?: CardData[];
}

export default function StartScreen({ user, setViewMode, onCpuBattle: _onCpuBattle, cards, variantCards }: Props) {
  const [showMayuRoom, setShowMayuRoom] = useState(false);
  const [showBugReport, setShowBugReport] = useState(false);
  const username = user.user_metadata?.username ?? user.email ?? 'プレイヤー';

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

      <button onClick={handleLogout} style={{
        position: 'absolute',
        top: '20px',
        right: '20px',
        padding: '6px 14px',
        fontSize: '12px',
        backgroundColor: 'transparent',
        color: '#666',
        border: '1px solid #333',
        borderRadius: '4px',
      }}>
        ログアウト
      </button>

      {/* 🆕繭の部屋（禁止・制限カード）＝右下から開く */}
      <button data-testid="start-mayu-room" onClick={() => setShowMayuRoom(true)} style={{
        position: 'absolute',
        bottom: bottomOffset(60),
        right: '20px',
        padding: '8px 16px',
        fontSize: '13px',
        backgroundColor: 'transparent',
        color: '#c9b8ff',
        border: '1px solid #5a4a8a',
        borderRadius: '6px',
        cursor: 'pointer',
      }}>
        繭の部屋（禁止・制限カード）
      </button>
      {/* 🆕2026-12-05（ユーザー要望）＝スタート画面からのバグ報告（盤面の無い報告＝`ScreenBugReportDialog`）。 */}
      <button data-testid="start-bug-report" onClick={() => setShowBugReport(true)} style={{
        position: 'absolute',
        bottom: bottomOffset(60),
        left: '16px',
        padding: '8px 16px',
        fontSize: '13px',
        backgroundColor: 'transparent',
        color: '#ff9b9b',
        border: '1px solid #6a3a3a',
        borderRadius: '6px',
        cursor: 'pointer',
      }}>
        バグ報告
      </button>
      {showBugReport && <ScreenBugReportDialog screen="START" onClose={() => setShowBugReport(false)} />}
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

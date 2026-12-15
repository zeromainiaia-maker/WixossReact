// 🆕2026-12-15（ユーザー要望）＝デバッグ対戦＝1P・2P のデッキを選び、通常のオンライン対戦の画面を縦に2つ並べて両方を操作する。
//   仕組みは `utils/debugBattle.ts`（部屋の形・フレームに分ける理由）。
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { CardData, Deck } from '../types';
import { deckLrigSetupProblem } from '../utils/deckLrigSetup';
import { deckKindOf, DECK_KIND_JA } from '../utils/deckFolders';
import { DeckTile } from './deck/CpuDeckPicker';
import { DEBUG_GUEST_ID, DEBUG_FRAME_EXIT_MESSAGE, debugFrameUrl } from '../utils/debugBattle';
import { screenBottomPad } from '../utils/screenPadding';

export interface DebugRoom { roomId: string; hostDeckId: string; guestDeckId: string }

interface Props {
  user: User;
  decks: Deck[];
  cards: CardData[];
  /** リロードで戻ってきたとき＝進行中のデバッグ対戦。 */
  resumeRoom?: DebugRoom | null;
  onBack: () => void;
}

const emptyPlayerState = () => ({
  deck: [], lrig_deck: [], hand: [], life_cloth: [], trash: [], lrig_trash: [],
  energy: [], coins: 0,
  field: { lrig: [], signi: [null, null, null], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null, free_zone: [] },
});

const btn = (primary: boolean, disabled = false): React.CSSProperties => ({
  padding: '12px 0', flex: 1, borderRadius: 8, fontSize: 15, fontWeight: 'bold',
  border: primary ? 'none' : '1px solid #333', backgroundColor: primary ? (disabled ? '#333' : '#b8860b') : 'transparent',
  color: primary ? '#fff' : '#aaa', cursor: disabled ? 'default' : 'pointer',
});

export default function DebugBattleScreen({ user, decks, cards, resumeRoom, onBack }: Props) {
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c])), [cards]);
  const playable = useMemo(() => decks.filter(d => d.mainDeck.length === 40 && deckLrigSetupProblem(d, cardMap) === null), [decks, cardMap]);
  const [step, setStep] = useState<'P1' | 'P2' | 'BATTLE'>(resumeRoom ? 'BATTLE' : 'P1');
  const [p1, setP1] = useState<string | null>(null);
  const [p2, setP2] = useState<string | null>(null);
  const [room, setRoom] = useState<DebugRoom | null>(resumeRoom ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // フレームの中の対戦画面が抜けた（終了・部屋の削除）→ スタート画面へ
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data === DEBUG_FRAME_EXIT_MESSAGE) onBack();
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [onBack]);

  const start = async () => {
    if (!p1 || !p2) return;
    setBusy(true); setError(null);
    const { data: roomData, error: roomErr } = await supabase.from('rooms').insert({
      host_id: user.id, host_deck_id: p1, guest_id: DEBUG_GUEST_ID, guest_deck_id: p2,
      status: 'PLAYING', is_cpu_battle: false, passcode: null,
    }).select().single();
    if (roomErr || !roomData) { setError(roomErr?.message ?? '作成失敗'); setBusy(false); return; }
    const { error: bsErr } = await supabase.from('battle_states').insert({
      room_id: roomData.id, host_id: user.id, guest_id: DEBUG_GUEST_ID,
      global_phase: 'SETUP', setup_phase: 'JAN_KEN', turn_phase: 'UP', active_user_id: null, turn_count: 1,
      host_state: emptyPlayerState(), guest_state: emptyPlayerState(), game_logs: [],
    });
    setBusy(false);
    if (bsErr) { setError(bsErr.message); await supabase.from('rooms').delete().eq('id', roomData.id); return; }
    setRoom({ roomId: roomData.id, hostDeckId: p1, guestDeckId: p2 });
    setStep('BATTLE');
  };

  if (step === 'BATTLE' && room) {
    const base = window.location.pathname;
    const frame = (side: 'host' | 'guest', deckId: string, label: string) => (
      <div style={{ position: 'relative' }}>
        <div style={{ position: 'absolute', top: 0, left: 0, zIndex: 1, padding: '1px 8px', fontSize: 11, fontWeight: 'bold',
          color: '#000', backgroundColor: side === 'host' ? '#4fa3ff' : '#ff8a65', borderBottomRightRadius: 6, pointerEvents: 'none' }}>
          {label}
        </div>
        <iframe data-testid={`debug-frame-${side}`} title={label}
          src={debugFrameUrl(base, { roomId: room.roomId, deckId, side })}
          style={{ display: 'block', width: '100%', height: '100vh', border: 'none', borderBottom: '3px solid #b8860b' }} />
      </div>
    );
    return (
      <div style={{ backgroundColor: '#000', minHeight: '100vh' }}>
        {frame('host', room.hostDeckId, '1P')}
        {frame('guest', room.guestDeckId, '2P')}
      </div>
    );
  }

  const selected = step === 'P1' ? p1 : p2;
  const setSelected = step === 'P1' ? setP1 : setP2;
  const groups = (['player', 'cpu'] as const).map(kind => ({ kind, list: playable.filter(d => deckKindOf(d) === kind) })).filter(g => g.list.length > 0);
  const color = step === 'P1' ? '#4fa3ff' : '#ff8a65';

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#0a0a0f', color: '#ccc', ...screenBottomPad }}>
      <div style={{ padding: '20px 20px 12px', borderBottom: '1px solid #222' }}>
        <h2 style={{ color: '#fff', margin: 0 }}>デバッグ対戦：{step === 'P1' ? '1P' : '2P'}のデッキを選択</h2>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
        {groups.length === 0 && <p style={{ color: '#888' }}>使用可能なデッキがありません（メインデッキ40枚・センタールリグ指定済みのデッキ）。</p>}
        {groups.map(g => (
          <div key={g.kind} style={{ marginBottom: 16 }}>
            <p style={{ margin: '0 0 8px', fontSize: 13, color: '#888' }}>{DECK_KIND_JA[g.kind]}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10 }}>
              {g.list.map(d => (
                <DeckTile key={d.id} deck={d} isSelected={selected === d.id} color={color} onClick={() => setSelected(d.id)}
                  cardMap={cardMap} myUserId={user.id} testId={`debug-deck-${d.name}`} />
              ))}
            </div>
          </div>
        ))}
        {error && <p style={{ color: '#f66' }}>{error}</p>}
      </div>
      <div style={{ display: 'flex', gap: 10, padding: 16, borderTop: '1px solid #222' }}>
        <button onClick={() => (step === 'P1' ? onBack() : setStep('P1'))} style={btn(false)}>戻る</button>
        {step === 'P1'
          ? <button data-testid="debug-next" disabled={!p1} onClick={() => setStep('P2')} style={btn(true, !p1)}>次へ（2P）</button>
          : <button data-testid="debug-start" disabled={!p2 || busy} onClick={() => { void start(); }} style={btn(true, !p2 || busy)}>{busy ? '準備中…' : '対戦開始'}</button>}
      </div>
    </div>
  );
}

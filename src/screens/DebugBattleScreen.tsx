// 🆕2026-12-15（ユーザー要望）＝デバッグ対戦＝1P・2P のデッキを選び、通常のオンライン対戦の画面を縦に2つ並べて両方を操作する。
//   仕組みは `utils/debugBattle.ts`（部屋の形・フレームに分ける理由）。
// 🆕2026-12-16（ユーザー要望）＝CPU デッキも選べる（左＝自分のデッキ／右＝CPUデッキのタブ）・1P と 2P を左右にも並べられる
//   （対戦中の「終了」から縦⇔横を切り替え）・どちらの並べ方でも手札まで枠に収まるように縮小する。
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { CardData, Deck } from '../types';
import { deckLrigSetupProblem } from '../utils/deckLrigSetup';
import { dropAssistRolesByFormat } from '../utils/deckAssistFormat';
import { DECK_KIND_JA, deckKindOf, type DeckKind } from '../utils/deckFolders';
import { deckFromRow, type DeckRow } from '../utils/deckRow';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { PlayerDeckPicker } from './deck/PlayerDeckPicker';
import {
  DEBUG_GUEST_ID, DEBUG_FRAME_EXIT_MESSAGE, DEBUG_FRAME_LAYOUT_MESSAGE, DEBUG_LAYOUT_STORAGE_KEY, debugFrameUrl,
  debugFrameFit, debugFrameSlot, initialDebugLayout, DEBUG_SIDE_TOP_PAD, measureBattleContentHeight, type DebugLayout,
} from '../utils/debugBattle';
import { screenBottomPad } from '../utils/screenPadding';

export interface DebugRoom { roomId: string; hostDeckId: string; guestDeckId: string }

interface Props {
  user: User;
  decks: Deck[];
  cards: CardData[];
  variantCards: CardData[];
  folderThumbnails: Record<string, string>;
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

export default function DebugBattleScreen({ user, decks, cards, variantCards, folderThumbnails, resumeRoom, onBack }: Props) {
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c])), [cards]);
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);
  const variantMap = useMemo(() => new Map(variantCards.map(c => [c.CardNum, c] as const)), [variantCards]);
  const isPlayable = (d: Deck) => d.mainDeck.length === 40 && deckLrigSetupProblem(d, cardMap) === null;
  // オンライン対戦と同じ＝自分のデッキ（`player`）のうち対戦に出せるもの（`MatchmakingScreen` と同じ判定）。
  const playable = useMemo(() => decks.filter(d => deckKindOf(d) === 'player' && isPlayable(d)), [decks, cardMap]); // eslint-disable-line react-hooks/exhaustive-deps
  // 🆕2026-12-16（ユーザー要望）＝CPU デッキも選べる（CPU対戦・CPU観戦と同じ引き方＝公開分も並ぶ）。
  //   ⚠CPU デッキで対戦しても CPU は動かない（2P の席は架空のゲスト＝人が操作する）。
  const [fetchedCpuDecks, setFetchedCpuDecks] = useState<Deck[]>([]);
  useEffect(() => {
    supabase.from('decks').select('*').eq('deck_kind', 'cpu').order('sort_order', { ascending: true })
      .then(({ data }) => { if (data) setFetchedCpuDecks((data as DeckRow[]).map(deckFromRow)); });
  }, []);
  const playableCpu = useMemo(() => {
    const byId = new Map<string, Deck>();
    for (const d of [...decks.filter(x => deckKindOf(x) === 'cpu'), ...fetchedCpuDecks]) byId.set(d.id, d);
    return [...byId.values()].map(d => dropAssistRolesByFormat(d, cardMap, variantNumIndex)).filter(isPlayable);
  }, [decks, fetchedCpuDecks, cardMap, variantNumIndex]); // eslint-disable-line react-hooks/exhaustive-deps
  /** いま開いているタブ（左＝自分のデッキ／右＝CPUデッキ）。1P と 2P で別々に持つ。 */
  const [kindTab, setKindTab] = useState<Record<'P1' | 'P2', DeckKind>>({ P1: 'player', P2: 'player' });
  const [step, setStep] = useState<'P1' | 'P2' | 'BATTLE'>(resumeRoom ? 'BATTLE' : 'P1');
  const [p1, setP1] = useState<string | null>(null);
  const [p2, setP2] = useState<string | null>(null);
  const [room, setRoom] = useState<DebugRoom | null>(resumeRoom ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── 🆕2026-12-16＝並べ方（縦／横）と、手札まで画面に収める縮小 ──
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [layout, setLayout] = useState<DebugLayout>(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(DEBUG_LAYOUT_STORAGE_KEY); } catch { /* 保存が読めなければ画面の向きで決める */ }
    return initialDebugLayout(stored, window.innerWidth, window.innerHeight);
  });
  /** 中の画面で測った「手札まで描くのに要る高さ」（席ごと。測れるまでは既定）。 */
  const [contentH, setContentH] = useState<Record<'host' | 'guest', number>>({ host: 780, guest: 780 });
  const frameRefs = useRef<Record<'host' | 'guest', HTMLIFrameElement | null>>({ host: null, guest: null });
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    if (step !== 'BATTLE') return;
    // 盤面の中身は対戦の進行で伸び縮みする（手札・ログ）＝少しずつ測り直す。⚠小さな揺れでは描き直さない。
    const timer = window.setInterval(() => {
      setContentH(prev => {
        let next = prev;
        for (const side of ['host', 'guest'] as const) {
          let h: number | null = null;
          try {
            const doc = frameRefs.current[side]?.contentDocument;
            if (doc) h = measureBattleContentHeight(doc);
          } catch { /* 読めないフレームは既定のまま */ }
          if (h !== null && Math.abs(h - prev[side]) > 6) next = { ...next, [side]: h };
        }
        return next;
      });
    }, 800);
    return () => window.clearInterval(timer);
  }, [step]);

  // フレームの中の対戦画面が抜けた（終了・部屋の削除）→ スタート画面へ
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data === DEBUG_FRAME_EXIT_MESSAGE) onBack();
      if (e.data === DEBUG_FRAME_LAYOUT_MESSAGE) {
        setLayout(prev => {
          const next: DebugLayout = prev === 'side' ? 'stack' : 'side';
          try { localStorage.setItem(DEBUG_LAYOUT_STORAGE_KEY, next); } catch { /* 保存できなくても切り替える */ }
          return next;
        });
      }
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
    const slot = debugFrameSlot(layout, viewport.w, viewport.h);
    // 🔑フレームの中は「縦に十分な大きさの画面」で描き、枠へ縮小する（対戦画面は高さ 100vh・はみ出しは切れる）。
    //   ⚠src は並べ方を変えても変えない＝フレームを読み直さない（対戦の画面の状態を保つ）。
    const frame = (side: 'host' | 'guest', deckId: string, label: string) => {
      const fit = debugFrameFit(slot.w, slot.h, contentH[side]);
      return (
        <div data-testid={`debug-slot-${side}`} style={{ position: 'relative', width: slot.w, height: slot.h, overflow: 'hidden', flexShrink: 0 }}>
          <div style={{ position: 'absolute', top: 0, left: 0, zIndex: 1, padding: '1px 8px', fontSize: 11, fontWeight: 'bold',
            color: '#000', backgroundColor: side === 'host' ? '#4fa3ff' : '#ff8a65', borderBottomRightRadius: 6, pointerEvents: 'none' }}>
            {label}
          </div>
          <iframe data-testid={`debug-frame-${side}`} title={label} ref={el => { frameRefs.current[side] = el; }}
            src={debugFrameUrl(base, { roomId: room.roomId, deckId, side })}
            style={{ display: 'block', width: fit.width, height: fit.height, border: 'none',
              transform: `scale(${fit.scale})`, transformOrigin: '0 0' }} />
        </div>
      );
    };
    const divider = <div style={{ flexShrink: 0, backgroundColor: '#b8860b', ...(layout === 'side' ? { width: 3 } : { height: 3 }) }} />;
    return (
      <div data-testid={`debug-layout-${layout}`} style={{
        backgroundColor: '#000', display: 'flex', flexDirection: layout === 'side' ? 'row' : 'column',
        ...(layout === 'side' ? { height: '100vh', overflow: 'hidden', paddingTop: DEBUG_SIDE_TOP_PAD, boxSizing: 'border-box' } : { minHeight: '100vh' }),
      }}>
        {frame('host', room.hostDeckId, '1P')}
        {divider}
        {frame('guest', room.guestDeckId, '2P')}
      </div>
    );
  }

  const selected = step === 'P1' ? p1 : p2;
  const setSelected = step === 'P1' ? setP1 : setP2;
  const color = step === 'P1' ? '#4fa3ff' : '#ff8a65';
  const tab = kindTab[step === 'P2' ? 'P2' : 'P1'];
  const setTab = (k: DeckKind) => setKindTab(prev => ({ ...prev, [step === 'P2' ? 'P2' : 'P1']: k }));
  // デッキ一覧と同じタブの見た目（左＝自分のデッキ／右＝CPUデッキ）。
  const tabStyle = (active: boolean, c: string): React.CSSProperties => ({
    flex: 1, padding: '10px', border: 'none', borderBottom: `3px solid ${active ? c : 'transparent'}`,
    backgroundColor: 'transparent', color: active ? c : '#666', fontSize: 14, fontWeight: active ? 'bold' : 'normal', cursor: 'pointer',
  });
  const selectedDeckName = [...playable, ...playableCpu].find(d => d.id === selected)?.name ?? null;

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#0a0a0f', color: '#ccc', ...screenBottomPad }}>
      <div style={{ padding: '20px 20px 12px', borderBottom: '1px solid #222' }}>
        <h2 style={{ color: '#fff', margin: 0 }}>デバッグ対戦：<span style={{ color }}>{step === 'P1' ? '1P' : '2P'}</span>の使用デッキを選択</h2>
      </div>
      <div style={{ display: 'flex', borderBottom: '1px solid #222' }}>
        {(['player', 'cpu'] as const).map(k => (
          <button key={k} data-testid={`debug-deck-kind-${k}`} onClick={() => setTab(k)} style={tabStyle(tab === k, color)}>
            {DECK_KIND_JA[k]}（{(k === 'cpu' ? playableCpu : playable).length}）
          </button>
        ))}
      </div>
      {selectedDeckName && <p style={{ margin: '8px 16px 0', fontSize: 12, color: '#888', overflowWrap: 'anywhere' }}>選択中：<span style={{ color }}>{selectedDeckName}</span></p>}
      {/* オンライン対戦と同じデッキ選択（`deck/PlayerDeckPicker.tsx`）。1P・2P・タブで開いているフォルダは持ち越さない（key）。 */}
      <PlayerDeckPicker key={`${step}-${tab}`} decks={tab === 'cpu' ? playableCpu : playable} kind={tab} cardMap={cardMap} variantMap={variantMap} variantNumIndex={variantNumIndex}
        folderThumbnails={folderThumbnails} selectedId={selected ?? ''} onSelect={setSelected} myUserId={user.id} accent={color}
        emptyNote={tab === 'cpu' ? '使用可能なCPUデッキがありません。デッキ編成の「CPUデッキ」タブで、メインデッキ40枚・センタールリグを指定したデッキを作成してください。' : undefined} />
      {error && <p style={{ color: '#f66', margin: '0 16px' }}>{error}</p>}
      <div style={{ display: 'flex', gap: 10, padding: 16, borderTop: '1px solid #222' }}>
        <button onClick={() => (step === 'P1' ? onBack() : setStep('P1'))} style={btn(false)}>戻る</button>
        {step === 'P1'
          ? <button data-testid="debug-next" disabled={!p1} onClick={() => setStep('P2')} style={btn(true, !p1)}>次へ（2P）</button>
          : <button data-testid="debug-start" disabled={!p2 || busy} onClick={() => { void start(); }} style={btn(true, !p2 || busy)}>{busy ? '準備中…' : '対戦開始'}</button>}
      </div>
    </div>
  );
}

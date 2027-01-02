import { screenBottomPad } from '../utils/screenPadding';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useOnResume } from '../utils/resumeSync';
import { supabase } from '../supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { CardData, Deck, Room } from '../types';
import { isDeckUsable } from '../utils/deckUsable';
import { dropAssistRolesByFormat } from '../utils/deckAssistFormat';
import { DECK_KIND_JA, deckKindOf, type DeckKind } from '../utils/deckFolders';
import { deckFromRow, normalizeDeckFormat, type DeckRow } from '../utils/deckRow';
import { DECK_FORMATS, DECK_FORMAT_JA, effectiveDeckFormat, formatListToText, parseFormatList, type DeckFormat } from '../utils/deckFormat';
import { deckFitsPackLimit, normalizePackLimit } from '../utils/packLimit';
import { PackLimitSelect } from './deck/PackLimitModal';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { CpuDeckPickerBody, CpuDeckPickerTabs, useCpuDeckPicker } from './deck/CpuDeckPicker';
import { PlayerDeckPicker } from './deck/PlayerDeckPicker';
import { readBattleSettings } from '../utils/battleSettings';
import { readRecentDeckIds, recentDecksOf, recordRecentDeck } from '../utils/recentDecks';

interface Props {
  user: User;
  decks: Deck[];
  cards: CardData[];
  /**
   * 🆕再録・別絵柄（`CardData_Variants.csv`）。**フォーマット判定に要る**
   * ＝本体がレガシー番号でもディーバ期の再録がある札が 91枚ある（`utils/deckFormat.ts`）。
   */
  variantCards?: CardData[];
  /** 自分のフォルダのサムネイル（キー＝`folderThumbKey(kind, name)`）。 */
  folderThumbnails: Record<string, string>;
  onBattleStart: (roomId: string, deckId: string, oppArtOverrides?: Record<string, string>) => void;
  onBack: () => void;
}

type Step = 'SELECT_MODE' | 'SELECT_DECK' | 'ROOM_FORMAT' | 'CPU_DECK_SELECT' | 'HOST_WAITING' | 'GUEST_WAITING';

/** 対戦モード選択で押したもの＝使用デッキを選んだあとに何をするか。 */
type Intent = { kind: 'cpu' | 'private-create' | 'open-create' } | { kind: 'join'; room: Room };

const INTENT_JA: Record<Exclude<Intent['kind'], 'join'>, string> = {
  cpu: 'CPU対戦', 'private-create': 'プライベートマッチ', 'open-create': 'オープンマッチ',
};

/** 対戦待ちの一覧を取り直す間隔／待っている間に部屋を確かめる間隔（オープンマッチは「待っている」の合図も兼ねる）。 */
const POLL_MS = 5000;

// CPU専用プレイヤーID（auth.usersに存在しない固定UUID）
export const CPU_PLAYER_ID = '00000000-0000-0000-0000-000000000001';

const primaryBtn: React.CSSProperties = {
  width: '100%', maxWidth: 280, padding: '14px 0', borderRadius: 8, border: 'none',
  backgroundColor: '#007bff', color: '#fff', fontSize: 15,
  fontWeight: 'bold', cursor: 'pointer', boxSizing: 'border-box',
};

const ghostBtn: React.CSSProperties = {
  ...primaryBtn,
  backgroundColor: 'transparent', border: '1px solid #333', color: '#aaa',
};

const wrap: React.CSSProperties = {
  height: '100vh', display: 'flex', flexDirection: 'column',
  justifyContent: 'center', alignItems: 'center',
  backgroundColor: '#0a0a0f', gap: 16, color: '#ccc', ...screenBottomPad,
};

const modeBox: React.CSSProperties = {
  width: '100%', maxWidth: 340, boxSizing: 'border-box', padding: 14, borderRadius: 10, border: '1px solid #2a2a35', backgroundColor: '#101018',
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, flexShrink: 0,
};
const modeTitle: React.CSSProperties = { margin: 0, color: '#fff', fontSize: 16 };

/** 部屋に書いてあるフォーマットの表示名。 */
const formatsJa = (formats: DeckFormat[]) => formats.map(f => DECK_FORMAT_JA[f]).join('・');
const packLimitSuffix = (v: string | null | undefined) => { const l = normalizePackLimit(v); return l ? `／パック上限:${l}` : ''; };
const guestDeckLabel = (r: Pick<Room, 'guest_format' | 'guest_pack_limit'>) => (formatsJa(parseFormatList(r.guest_format)) || '制限なし') + packLimitSuffix(r.guest_pack_limit);
const formatLabel = (v: string | null) => { const f = normalizeDeckFormat(v); return f ? DECK_FORMAT_JA[f] : '不明'; };
const hostDeckLabel = (r: Pick<Room, 'host_deck_format' | 'host_pack_limit'>) => formatLabel(r.host_deck_format) + packLimitSuffix(r.host_pack_limit);

export default function MatchmakingScreen({ user, decks, cards, variantCards = [], folderThumbnails, onBattleStart: startBattle, onBack }: Props) {
  // 🆕2026-12-27（ユーザー要望）＝対戦が始まったら、自分が使ったデッキを「最近使用したデッキ」に記録する（CPU・相手のデッキは記録しない）。
  const onBattleStart: Props['onBattleStart'] = (roomId, deckId, oppArt) => { recordRecentDeck(user.id, deckId); startBattle(roomId, deckId, oppArt); };
  const [recentIds] = useState(() => readRecentDeckIds(user.id));
  const [recentCount] = useState(() => readBattleSettings().recentDeckCount);
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c])), [cards]);
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);
  const variantMap = useMemo(() => new Map(variantCards.map(c => [c.CardNum, c] as const)), [variantCards]);

  // 🆕2026-12-27（ユーザー要望）＝対戦に使用できないデッキも並べる（暗く出して理由を添え、選べない＝`DeckTile`・判定は `utils/deckUsable.ts`）。
  //   カードデータを読み込むまでは判定できない＝何も並べない。
  const cardsReady = cardMap.size > 0;
  const ownDecks = useMemo(() => (cardsReady ? decks.filter(d => deckKindOf(d) === 'player') : []), [decks, cardsReady]);
  // 🆕2026-12-30（ユーザー要望）＝自分の CPU デッキも自分で使える（タブで分けて並べる・対戦中は人間が操作する＝作戦データは使わない）。
  const ownCpuDecks = useMemo(() => (cardsReady ? decks.filter(d => deckKindOf(d) === 'cpu') : []), [decks, cardsReady]);
  // 🆕CPU が使うのは `cpu` のデッキだけ。**`user_id` で絞らずに引く**＝いまは行ポリシーで自分の行だけが返り、
  //   リリース時に公開ポリシーを足すと他人（管理者）の CPU デッキも自動で並ぶ。
  const [cpuDecks, setCpuDecks] = useState<Deck[]>([]);
  useEffect(() => {
    supabase.from('decks').select('*').eq('deck_kind', 'cpu').order('sort_order', { ascending: true })
      .then(({ data }) => { if (data) setCpuDecks((data as DeckRow[]).map(deckFromRow)); });
  }, []);
  const shownCpuDecks = useMemo(() => (cardsReady ? cpuDecks.map(d => dropAssistRolesByFormat(d, cardMap, variantNumIndex)) : []), [cpuDecks, cardMap, variantNumIndex, cardsReady]);
  // 🆕2026-09-22＝CPU デッキの選び方は共有部品（CPU観戦と同じ画面＝`deck/CpuDeckPicker.tsx`）。
  const cpuPicker = useCpuDeckPicker(shownCpuDecks, cardMap, variantNumIndex);

  const [step, setStep] = useState<Step>('SELECT_MODE');
  const [intent, setIntent] = useState<Intent>({ kind: 'cpu' });
  const formatOf = (d: Deck) => effectiveDeckFormat(d, cardMap, variantNumIndex);
  // 部屋に入るときは、部屋が指定したフォーマットで使えるデッキだけから選ぶ。
  const joinLimit = intent.kind === 'join' ? parseFormatList(intent.room.guest_format) : [];
  const joinPackLimit = intent.kind === 'join' ? normalizePackLimit(intent.room.guest_pack_limit) : undefined;
  const joinLimited = joinLimit.length > 0 || !!joinPackLimit;
  const fitsRoom = (list: Deck[]) => list.filter(d => (joinLimit.length === 0 || joinLimit.includes(formatOf(d))) && deckFitsPackLimit(d, joinPackLimit, cardMap));
  const decksByKind: Record<DeckKind, Deck[]> = { player: fitsRoom(ownDecks), cpu: fitsRoom(ownCpuDecks) };
  /** 使用デッキの選択で開いているタブ（null＝まだ押していない＝最後に使ったデッキの側）。 */
  const [pickedKind, setPickedKind] = useState<DeckKind | null>(null);
  const lastUsed = recentDecksOf(recentIds, [...decksByKind.player, ...decksByKind.cpu]).find(d => isDeckUsable(d, cardMap, variantNumIndex));
  const deckKind = pickedKind ?? (lastUsed ? deckKindOf(lastUsed) : 'player');
  const shownDecks = decksByKind[deckKind];
  const pickableDecks = shownDecks.filter(d => isDeckUsable(d, cardMap, variantNumIndex));
  const [pickedDeckId, setSelectedDeckId] = useState<string>('');
  // 🆕2026-12-27（ユーザー要望）＝最初に選ばれているのは、いちばん最後に使ったデッキ（この部屋で使えるもののうち）。
  const recentDecks = recentDecksOf(recentIds, shownDecks);
  const selectedDeck = pickableDecks.find(d => d.id === pickedDeckId) ?? recentDecksOf(recentIds, pickableDecks)[0] ?? pickableDecks[0];
  const selectedDeckId = selectedDeck?.id ?? '';
  /** 部屋を作るときの、相手が使えるフォーマット（複数可・初期値＝自分の使用デッキと同じ）。 */
  const [guestFormats, setGuestFormats] = useState<DeckFormat[]>([]);
  /** 同じく、相手が使えるデッキのパック上限（undefined＝制限なし・初期値＝自分の使用デッキと同じ）。 */
  const [guestPackLimit, setGuestPackLimit] = useState<string | undefined>(undefined);
  /** 対戦待ちの部屋（null＝まだ読み込んでいない）。 */
  const [openRooms, setOpenRooms] = useState<Room[] | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 🆕2026-10-01＝前面に戻ったら部屋を取り直し、購読を張り直す（`utils/resumeSync.ts`）。
  //   🔴相手の入室待ちの間に裏へ回ると、入室（status → PLAYING）の通知を取りこぼして**待ち画面のまま進まなかった**。
  const [resumeTick, setResumeTick] = useState(0);
  useOnResume(() => setResumeTick(t => t + 1));

  // 部屋で待っている間＝定期的に部屋を取り直す（通知の取りこぼし・相手が部屋を消したときに待ち続けない）。
  useEffect(() => {
    if (!room) return;
    let alive = true;
    const check = async () => {
      // オープンマッチの作り手＝「まだ待っている」と知らせる（止まると一覧から消える）。
      if (room.is_open && room.host_id === user.id) await supabase.rpc('touch_open_room', { p_room_id: room.id });
      const { data, error: e } = await supabase.from('rooms').select('*').eq('id', room.id).maybeSingle();
      if (!alive || e) return;
      if (!data) { setRoom(null); setStep('SELECT_MODE'); setError('ルームが閉じられました'); return; }
      const fresh = data as Room;
      setRoom(fresh);
      if (fresh.status === 'PLAYING') onBattleStart(room.id, selectedDeckId, room.host_id === user.id ? fresh.guest_art_overrides : fresh.host_art_overrides);
    };
    void check();
    const timer = setInterval(check, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [room?.id, resumeTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // 対戦モード選択を開いている間＝対戦待ちの部屋の一覧を取り直す。
  useEffect(() => {
    if (step !== 'SELECT_MODE') return;
    let alive = true;
    const load = async () => {
      const { data, error: e } = await supabase.rpc('list_open_rooms');
      if (alive && !e) setOpenRooms((data ?? []) as Room[]);
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [step, resumeTick]);

  useEffect(() => {
    if (!room) return;
    const channel = supabase
      .channel(`room-${room.id}-${resumeTick}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${room.id}`,
      }, (payload) => {
        const updated = payload.new as Room;
        setRoom(updated);
        if (updated.status === 'PLAYING') onBattleStart(room.id, selectedDeckId, room.host_id === user.id ? updated.guest_art_overrides : updated.host_art_overrides);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [room?.id, resumeTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // CPU対戦：即時ルーム作成 → battle_states 生成 → 対戦開始
  const handleCpuBattle = async () => {
    // 🆕ランダムモード＝「対戦開始」を押した時点で、選んだルリグタイプのフォルダから1つ引く（デッキ名は見せない）。
    const cpuDeckChosen = cpuPicker.resolve()?.id ?? '';
    if (!selectedDeckId || !cpuDeckChosen) return;
    setLoading(true); setError(null);

    const { data: roomData, error: roomErr } = await supabase
      .from('rooms')
      .insert({
        host_id: user.id,
        host_deck_id: selectedDeckId,
        guest_id: CPU_PLAYER_ID,
        guest_deck_id: cpuDeckChosen,
        status: 'PLAYING',
        is_cpu_battle: true,
        passcode: null,
      })
      .select()
      .single();

    if (roomErr || !roomData) { setError(roomErr?.message ?? '作成失敗'); setLoading(false); return; }

    const emptyPlayerState = {
      deck: [], lrig_deck: [], hand: [], life_cloth: [], trash: [], lrig_trash: [],
      energy: [], coins: 0,
      field: { lrig: [], signi: [null, null, null], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null, free_zone: [] },
    };
    const { error: bsErr } = await supabase.from('battle_states').insert({
      room_id: roomData.id,
      host_id: user.id,
      guest_id: CPU_PLAYER_ID,
      global_phase: 'SETUP',
      setup_phase: 'JAN_KEN',
      turn_phase: 'UP',
      active_user_id: null,
      turn_count: 1,
      host_state: emptyPlayerState,
      guest_state: emptyPlayerState,
      game_logs: [],
    });

    setLoading(false);
    if (bsErr) { setError(bsErr.message); return; }

    onBattleStart(roomData.id, selectedDeckId);
  };

  const goSelectDeck = (next: Intent) => { setError(null); setIntent(next); setSelectedDeckId(''); setPickedKind(null); setStep('SELECT_DECK'); };

  /** 使用デッキの選択の「次へ」。 */
  const handleDeckChosen = () => {
    if (!selectedDeck) return;
    if (intent.kind === 'cpu') { cpuPicker.startWithFormat(formatOf(selectedDeck)); setStep('CPU_DECK_SELECT'); }
    else if (intent.kind === 'join') void handleJoinRoom(intent.room);
    else { setGuestFormats([formatOf(selectedDeck)]); setGuestPackLimit(selectedDeck.packLimit); setStep('ROOM_FORMAT'); }
  };

  const handleCreateRoom = async (open: boolean) => {
    if (!selectedDeck || guestFormats.length === 0) return;
    setLoading(true); setError(null);
    // 前に作ったまま残ったオープンマッチの部屋を片付ける（待っている間に画面を閉じると行が残る）。
    if (open) await supabase.from('rooms').delete().eq('host_id', user.id).eq('is_open', true).eq('status', 'WAITING');
    const base = { host_id: user.id, host_deck_id: selectedDeckId, host_art_overrides: selectedDeck.artOverrides ?? {},
      host_deck_format: formatOf(selectedDeck), guest_format: formatListToText(guestFormats),
      host_pack_limit: selectedDeck.packLimit ?? null, guest_pack_limit: guestPackLimit ?? null };
    const { data, error: e } = await supabase
      .from('rooms').insert(open
        ? { ...base, is_open: true }
        : { ...base, passcode: Math.floor(1000 + Math.random() * 9000).toString() })
      .select().single();
    setLoading(false);
    if (e || !data) { setError(e?.message ?? '作成失敗'); return; }
    setRoom(data as Room);
    setStep('HOST_WAITING');
  };

  /** プライベートマッチ＝パスコードの部屋を確かめてから使用デッキの選択へ。 */
  const handleFindRoom = async () => {
    if (passcodeInput.length !== 4) return;
    setLoading(true); setError(null);
    const { data: found } = await supabase
      .from('rooms').select('*')
      .eq('passcode', passcodeInput).eq('status', 'WAITING').maybeSingle();
    setLoading(false);
    if (!found) { setError('ルームが見つかりません'); return; }
    if ((found as Room).host_id === user.id) { setError('自分のルームには参加できません'); return; }
    goSelectDeck({ kind: 'join', room: found as Room });
  };

  const handleJoinRoom = async (target: Room) => {
    if (!selectedDeck) return;
    setLoading(true); setError(null);
    // 空いている待機中の部屋にだけ入る（デッキを選んでいる間に、ほかの人が入った・閉じられた部屋は0件になる）。
    const { data, error: e } = await supabase
      .from('rooms').update({ guest_id: user.id, guest_deck_id: selectedDeckId, guest_art_overrides: selectedDeck.artOverrides ?? {} })
      .eq('id', target.id).eq('status', 'WAITING').is('guest_id', null).select().maybeSingle();
    setLoading(false);
    if (e || !data) {
      setError(e?.message ?? 'このルームには参加できません（ほかの人が参加したか、閉じられました）');
      setStep('SELECT_MODE');
      return;
    }
    setRoom(data as Room);
    setStep('GUEST_WAITING');
  };

  const handleStartGame = async () => {
    if (!room?.guest_id) return;
    setLoading(true); setError(null);

    const { error: bsErr } = await supabase.from('battle_states').insert({
      room_id: room.id,
      host_id: room.host_id,
      guest_id: room.guest_id,
      global_phase: 'SETUP',
      setup_phase: 'JAN_KEN',
      turn_phase: 'UP',
      active_user_id: null,
      turn_count: 1,
      host_state: { deck: [], lrig_deck: [], hand: [], life_cloth: [], trash: [], lrig_trash: [], energy: [], coins: 0, field: { lrig: [], signi: [null, null, null], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null } },
      guest_state: { deck: [], lrig_deck: [], hand: [], life_cloth: [], trash: [], lrig_trash: [], energy: [], coins: 0, field: { lrig: [], signi: [null, null, null], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null } },
      game_logs: [],
    });
    if (bsErr) { setError(bsErr.message); setLoading(false); return; }

    // 相手がちょうど抜けた・別の人に替わったなら始めない（盤面を片付けて待ちに戻る）。
    const { data: started, error: startErr } = await supabase.from('rooms').update({ status: 'PLAYING' })
      .eq('id', room.id).eq('guest_id', room.guest_id).select('id').maybeSingle();
    setLoading(false);
    if (startErr || !started) {
      await supabase.from('battle_states').delete().eq('room_id', room.id);
      if (startErr) setError(startErr.message);
      return;
    }
    onBattleStart(room.id, selectedDeckId, (room as Room).guest_art_overrides);
  };

  // オープンマッチ＝相手が入ったら自動で始める（ゲストごとに1回。失敗したときは画面の「ゲーム開始」で押し直せる）。
  const autoStartedFor = useRef<string | null>(null);
  useEffect(() => {
    if (step !== 'HOST_WAITING' || !room?.is_open) return;
    if (!room.guest_id) { autoStartedFor.current = null; return; }
    if (autoStartedFor.current === room.guest_id) return;
    autoStartedFor.current = room.guest_id;
    void handleStartGame();
  }, [step, room?.is_open, room?.guest_id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (step === 'SELECT_DECK') return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#0a0a0f', color: '#ccc', ...screenBottomPad }}>
      <div style={{ padding: '20px 20px 12px', borderBottom: '1px solid #222' }}>
        <h2 style={{ color: '#fff', margin: 0 }}>使用デッキを選択</h2>
        <p data-testid="deck-select-for" style={{ color: '#888', margin: '6px 0 0', fontSize: 13 }}>
          {intent.kind !== 'join' ? INTENT_JA[intent.kind]
            : intent.room.is_open ? `オープンマッチ：${intent.room.host_name ?? 'プレイヤー'} のルームに参加` : 'プライベートマッチ：ルームに参加'}
          {intent.kind === 'join' && joinLimited && `（使えるデッキ：${guestDeckLabel(intent.room)}）`}
        </p>
      </div>
      <div style={{ display: 'flex', borderBottom: '1px solid #222' }}>
        {(['player', 'cpu'] as const).map(k => (
          <button key={k} data-testid={`own-deck-kind-${k}`} aria-pressed={deckKind === k} onClick={() => setPickedKind(k)} style={{
            flex: 1, padding: 10, border: 'none', borderBottom: `3px solid ${deckKind === k ? '#007bff' : 'transparent'}`, backgroundColor: 'transparent',
            color: deckKind === k ? '#7ab8ff' : '#888', fontSize: 14, fontWeight: deckKind === k ? 'bold' : 'normal', cursor: 'pointer',
          }}>{DECK_KIND_JA[k]}（{decksByKind[k].length}）</button>
        ))}
      </div>
      {/* 🆕2026-12-15＝デバッグ対戦と共有（`deck/PlayerDeckPicker.tsx`）。タブで開いているフォルダは持ち越さない（key）。 */}
      <PlayerDeckPicker key={deckKind} kind={deckKind} decks={shownDecks} cardMap={cardMap} variantMap={variantMap} variantNumIndex={variantNumIndex}
        folderThumbnails={folderThumbnails} selectedId={selectedDeckId} onSelect={setSelectedDeckId} myUserId={user.id} recentDecks={recentDecks.slice(0, recentCount)}
        emptyNote={intent.kind === 'join' && joinLimited && (deckKind === 'cpu' ? ownCpuDecks : ownDecks).length > 0 ? `このルームで使えるデッキ（${guestDeckLabel(intent.room)}）がありません。`
          : deckKind === 'cpu' ? 'CPUデッキがありません。デッキ編成の「CPUデッキ」タブで作成するか、「CPUデッキDL」から追加してください。' : undefined} />
      {error && <p style={{ color: '#ff4444', margin: '0 16px 8px' }}>{error}</p>}
      <div style={{ padding: '12px 16px', borderTop: '1px solid #222', display: 'flex', gap: 10 }}>
        <button style={{ ...ghostBtn, flex: 1, maxWidth: 'none' }} onClick={() => { setError(null); setStep('SELECT_MODE'); }} disabled={loading}>戻る</button>
        <button
          style={{ ...primaryBtn, flex: 1.2, maxWidth: 'none', opacity: selectedDeck && !loading ? 1 : 0.4 }}
          disabled={!selectedDeck || loading}
          onClick={handleDeckChosen}
        >
          {loading ? '準備中...' : intent.kind === 'join' ? 'このデッキで参加' : '次へ'}
        </button>
      </div>
    </div>
  );

  if (step === 'SELECT_MODE') return (
    // 一覧が長くなると画面に収まらない＝中央寄せではなく上から並べてスクロールする。
    <div style={{ ...wrap, justifyContent: 'flex-start', overflowY: 'auto', padding: '24px 16px', ...screenBottomPad }}>
      <h2 style={{ color: '#fff', margin: 0 }}>対戦モード選択</h2>
      {error && <p style={{ color: '#ff4444', margin: 0 }}>{error}</p>}
      <section style={modeBox}>
        <h3 style={modeTitle}>CPU対戦</h3>
        <button data-testid="mode-cpu" style={{ ...primaryBtn, backgroundColor: '#28a745' }} onClick={() => goSelectDeck({ kind: 'cpu' })} disabled={loading}>
          CPUと対戦する
        </button>
      </section>
      <section style={modeBox}>
        <h3 style={modeTitle}>オープンマッチ</h3>
        <button data-testid="mode-open-create" style={{ ...primaryBtn, backgroundColor: '#c2570c' }} onClick={() => goSelectDeck({ kind: 'open-create' })} disabled={loading}>
          ルームを作成する
        </button>
        <p style={{ margin: 0, fontSize: 13, color: '#888' }}>対戦待ちのルーム（タッチで対戦）</p>
        {openRooms === null ? <p style={{ margin: 0, fontSize: 13, color: '#666' }}>読み込み中...</p>
          : openRooms.length === 0 ? <p data-testid="open-rooms-empty" style={{ margin: 0, fontSize: 13, color: '#666' }}>いま対戦待ちのルームはありません</p>
          : openRooms.map(r => (
            <button key={r.id} data-testid="open-room" disabled={loading} onClick={() => goSelectDeck({ kind: 'join', room: r })} style={{
              width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #c2570c', backgroundColor: '#1a1410',
              color: '#fff', textAlign: 'left', cursor: 'pointer', boxSizing: 'border-box',
            }}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 'bold', overflowWrap: 'anywhere' }}>{r.host_name ?? 'プレイヤー'}</span>
              <span style={{ display: 'block', fontSize: 12, color: '#fdba74', marginTop: 4 }}>使用デッキ：{hostDeckLabel(r)}</span>
              <span style={{ display: 'block', fontSize: 12, color: '#aaa', marginTop: 2 }}>あなたが使えるデッキ：{guestDeckLabel(r)}</span>
            </button>
          ))}
      </section>
      <section style={modeBox}>
        <h3 style={modeTitle}>プライベートマッチ</h3>
        <button data-testid="mode-private-create" style={primaryBtn} onClick={() => goSelectDeck({ kind: 'private-create' })} disabled={loading}>
          ルームを作成する
        </button>
        <p style={{ margin: 0, fontSize: 13, color: '#666' }}>または</p>
        <input
          placeholder="パスコード（4桁）"
          value={passcodeInput}
          onChange={e => setPasscodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
          style={{
            width: 220, padding: '10px 0', borderRadius: 8, border: '1px solid #333',
            backgroundColor: '#111', color: '#fff', fontSize: 20,
            textAlign: 'center', letterSpacing: passcodeInput ? 8 : 0,
          }}
        />
        <button
          style={{ ...primaryBtn, opacity: passcodeInput.length === 4 ? 1 : 0.4 }}
          disabled={loading || passcodeInput.length !== 4}
          onClick={handleFindRoom}
        >
          ルームに参加
        </button>
      </section>
      <button style={{ ...ghostBtn, flexShrink: 0 }} onClick={onBack} disabled={loading}>戻る</button>
    </div>
  );

  if (step === 'ROOM_FORMAT') return (
    <div style={wrap}>
      <h2 style={{ color: '#fff', margin: 0 }}>相手が使えるデッキ</h2>
      <p style={{ color: '#888', margin: 0, fontSize: 13, maxWidth: '100%', overflowWrap: 'anywhere' }}>自分の使用デッキ：{selectedDeck?.name}（{selectedDeck && DECK_FORMAT_JA[formatOf(selectedDeck)] + packLimitSuffix(selectedDeck.packLimit)}）</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, width: '100%', maxWidth: 320 }}>
        {DECK_FORMATS.map(f => {
          const on = guestFormats.includes(f);
          return (
            <button key={f} data-testid={`open-format-${f}`} aria-pressed={on} disabled={loading}
              onClick={() => setGuestFormats(prev => (on ? prev.filter(x => x !== f) : [...prev, f]))} style={{
                padding: '12px 6px', borderRadius: 8, fontSize: 14, cursor: 'pointer', color: '#fff',
                border: `1px solid ${on ? '#c2570c' : '#444'}`, backgroundColor: on ? '#c2570c' : '#26263a',
                fontWeight: on ? 'bold' : 'normal',
              }}>{on ? '✓ ' : ''}{DECK_FORMAT_JA[f]}</button>
          );
        })}
        <button data-testid="open-format-all" disabled={loading} onClick={() => setGuestFormats([...DECK_FORMATS])}
          style={{ gridColumn: '1 / -1', padding: '10px 6px', borderRadius: 8, fontSize: 13, cursor: 'pointer', color: '#ccc', border: '1px solid #444', backgroundColor: 'transparent' }}>すべて選ぶ</button>
      </div>
      <p data-testid="open-format-fits" style={{ color: '#aaa', margin: 0, fontSize: 12, maxWidth: 320, textAlign: 'center' }}>
        {guestFormats.length === 0 ? '1つ以上選んでください' : '複数選べます。選んだフォーマットのデッキだけが参加できます。'}
      </p>
      <div style={{ width: '100%', maxWidth: 320 }}>
        <p style={{ color: '#ccc', margin: '0 0 6px', fontSize: 13 }}>パック上限（使えるパックの範囲）</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <PackLimitSelect value={guestPackLimit} onChange={setGuestPackLimit} style={{ flex: 1, minWidth: 0 }} />
          {/* すべて＝パックの範囲を問わない（上限なし） */}
          <button data-testid="open-pack-limit-all" aria-pressed={!guestPackLimit} disabled={loading} onClick={() => setGuestPackLimit(undefined)} style={{
            flexShrink: 0, padding: '10px 14px', borderRadius: 8, fontSize: 14, cursor: 'pointer', color: '#fff',
            border: `1px solid ${guestPackLimit ? '#444' : '#c2570c'}`, backgroundColor: guestPackLimit ? '#26263a' : '#c2570c', fontWeight: guestPackLimit ? 'normal' : 'bold',
          }}>{guestPackLimit ? '' : '✓ '}すべて</button>
        </div>
        <p style={{ color: '#aaa', margin: '6px 0 0', fontSize: 12 }}>{guestPackLimit ? `${guestPackLimit}のカードだけで組んだデッキが参加できます（レベル0のルリグは問いません）。` : 'パックの範囲は問いません。'}</p>
      </div>
      {error && <p style={{ color: '#ff4444', margin: 0 }}>{error}</p>}
      <button data-testid="open-create-go" style={{ ...primaryBtn, backgroundColor: '#c2570c' , opacity: guestFormats.length > 0 ? 1 : 0.4 }} onClick={() => handleCreateRoom(intent.kind === 'open-create')} disabled={loading || guestFormats.length === 0}>
        {loading ? '準備中...' : 'ルームを作成する'}
      </button>
      <button style={ghostBtn} onClick={() => setStep('SELECT_DECK')} disabled={loading}>戻る</button>
    </div>
  );

  if (step === 'CPU_DECK_SELECT') {
    return (
      <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#0a0a0f', color: '#ccc', ...screenBottomPad }}>
        <div style={{ padding: '20px 20px 0', borderBottom: '1px solid #222' }}>
          <h2 style={{ color: '#fff', margin: '0 0 8px' }}>CPUの使用デッキを選択</h2>
          <CpuDeckPickerTabs picker={cpuPicker} />
        </div>
        <CpuDeckPickerBody picker={cpuPicker} cardMap={cardMap} variantMap={variantMap} folderThumbnails={folderThumbnails} myUserId={user.id} />
        {error && <p style={{ color: '#ff4444', margin: '0 16px' }}>{error}</p>}
        {/* 🆕ランダムは「何から引くか」を押す前に読めるようにする（デッキ名は出さない＝引く楽しみを消さない）。 */}
        {cpuPicker.mode === 'random' && cpuPicker.summary && (
          <p data-testid="cpu-random-summary" style={{ margin: '0 16px', fontSize: 12, color: '#4ade80' }}>
            {cpuPicker.summary}
          </p>
        )}
        <div style={{ padding: '12px 16px', borderTop: '1px solid #222', display: 'flex', gap: 10 }}>
          <button style={{ ...ghostBtn, flex: 1, maxWidth: 'none' }} onClick={() => setStep('SELECT_DECK')} disabled={loading}>戻る</button>
          <button
            style={{ ...primaryBtn, flex: 1.2, maxWidth: 'none', backgroundColor: '#28a745', opacity: cpuPicker.canStart ? 1 : 0.4 }}
            disabled={loading || !cpuPicker.canStart}
            onClick={handleCpuBattle}
          >
            {loading ? '準備中...' : '対戦開始'}
          </button>
        </div>
      </div>
    );
  }

  const handleCancelRoom = async () => {
    if (!room) { setStep('SELECT_MODE'); return; }
    setLoading(true);
    await supabase.from('rooms').delete().eq('id', room.id);
    setLoading(false);
    setRoom(null);
    setStep('SELECT_MODE');
  };

  if (step === 'HOST_WAITING') return (
    <div style={wrap}>
      <h2 style={{ color: '#fff', margin: 0 }}>対戦相手を待っています</h2>
      {room?.is_open ? (
        <p style={{ color: '#888', margin: 0, textAlign: 'center', lineHeight: 1.7 }}>
          オープンマッチの一覧に表示しています<br />
          自分の使用デッキ：{hostDeckLabel(room)}<br />相手が使えるデッキ：{guestDeckLabel(room)}
        </p>
      ) : (
        <>
          <p style={{ color: '#888', margin: 0 }}>このパスコードを相手に教えてください</p>
          <div style={{
            padding: '16px 40px', borderRadius: 8, backgroundColor: '#001a3a',
            border: '2px solid #007bff', fontSize: 36, fontWeight: 'bold',
            color: '#007bff', letterSpacing: 12,
          }}>
            {room?.passcode}
          </div>
          <p style={{ color: '#888', margin: 0, textAlign: 'center', lineHeight: 1.7 }}>
            自分の使用デッキ：{room && hostDeckLabel(room)}<br />相手が使えるデッキ：{room && guestDeckLabel(room)}
          </p>
        </>
      )}
      {room?.guest_id ? (
        <>
          <p style={{ color: '#4caf50', margin: 0 }}>対戦相手が参加しました！</p>
          <button style={primaryBtn} onClick={handleStartGame} disabled={loading}>
            {loading ? '準備中...' : 'ゲーム開始'}
          </button>
        </>
      ) : (
        <p style={{ color: '#555', margin: 0 }}>相手の参加を待っています...</p>
      )}
      {error && <p style={{ color: '#ff4444', margin: 0 }}>{error}</p>}
      <button style={ghostBtn} onClick={handleCancelRoom} disabled={loading}>
        {loading ? 'キャンセル中...' : 'キャンセルしてルームを削除'}
      </button>
    </div>
  );

  const handleLeaveRoom = async () => {
    if (!room) { setStep('SELECT_MODE'); return; }
    setLoading(true);
    // 始まった対戦を待機中に戻さない（ホストの開始と入れ違いになったら、部屋の確認が対戦画面へ進める）。
    const { data: left } = await supabase.from('rooms')
      .update({ guest_id: null, guest_deck_id: null })
      .eq('id', room.id).eq('status', 'WAITING').select('id').maybeSingle();
    setLoading(false);
    if (!left) return;
    setRoom(null);
    setStep('SELECT_MODE');
  };

  if (step === 'GUEST_WAITING') return (
    <div style={wrap}>
      <h2 style={{ color: '#fff', margin: 0 }}>ゲーム開始を待っています</h2>
      <p style={{ color: '#555', margin: 0 }}>{room?.is_open ? `${room.host_name ?? 'プレイヤー'} との対戦を準備しています...` : 'ホストがゲームを開始するまでお待ちください...'}</p>
      {error && <p style={{ color: '#ff4444', margin: 0 }}>{error}</p>}
      <button style={ghostBtn} onClick={handleLeaveRoom} disabled={loading}>
        {loading ? 'キャンセル中...' : 'キャンセルしてルームを抜ける'}
      </button>
    </div>
  );

  return null;
}

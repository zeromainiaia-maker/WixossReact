import { useState, useEffect, useMemo } from 'react';
import Papa from 'papaparse';
import { supabase } from './supabaseClient';
import type { User } from '@supabase/supabase-js';
import type { ViewMode, CardData, Deck } from './types';
import type { CardEffect } from './types/effects';
import LoginScreen from './screens/LoginScreen';
import StartScreen from './screens/StartScreen';
import DeckListScreen from './screens/DeckListScreen';
import DeckEditorScreen from './screens/DeckEditorScreen';
import MatchmakingScreen from './screens/MatchmakingScreen';
import BattleScreen from './screens/BattleScreen';
import SpectateScreen from './screens/SpectateScreen';
import SharedCpuDeckScreen from './screens/SharedCpuDeckScreen';
import CardListScreen from './screens/CardListScreen';
import { useCardFavorites } from './hooks/useCardFavorites';
import { SPECTATE_ACTIVE_KEY } from './utils/spectateStore';
import { copyDeckName, uniqueDeckName, deckNamesOfKind, deckFolderOf, deckKindOf, DECK_KIND_JA, folderThumbKey, type DeckKind } from './utils/deckFolders';
import { deckFromRow } from './utils/deckRow';
import { createLatestSaver } from './utils/latestSaver';
import { dropAssistRolesByFormat } from './utils/deckAssistFormat';
import { buildVariantNumIndex } from './utils/cardSearch';
import type { DeckFormat } from './utils/deckFormat';
import { fetchCardCsvTexts } from './data/cardDataFetch';
import { shouldGoToStartOnSignIn } from './utils/authNav';
import { cardImageUrl } from './utils/cardImageUrl';
import { defaultArtNum, withArt } from './utils/cardArtVariants';
import { setTokenCatalog } from './utils/cardTokens';
import { setCardTexts } from './utils/cardTexts';
import DebugBattleScreen, { type DebugRoom } from './screens/DebugBattleScreen';
import { DEBUG_GUEST_ID, DEBUG_FRAME_EXIT_MESSAGE, parseDebugFrameParams } from './utils/debugBattle';

/** 🆕2026-12-15＝デバッグ対戦のフレーム（iframe）の中で開かれたか（`utils/debugBattle.ts`）。 */
const debugFrame = parseDebugFrameParams(window.location.search);

/** デッキの保存（同じデッキの保存は1件ずつ・最後の内容が必ず残る＝`utils/latestSaver.ts`）。 */
const saveDeck = createLatestSaver<Deck>(async updated => {
  const { error } = await supabase.from('decks').update({
    name: updated.name,
    main_deck: updated.mainDeck,
    lrig_deck: updated.lrigDeck,
    thumbnail_card_num: updated.thumbnailCardNum,
    // 🆕サムネイルの左下・右下（`docs/sql/2026-11-29_deck_thumbnail_sub.sql` の列）。
    thumbnail_sub_l: updated.thumbnailSubL ?? null,
    thumbnail_sub_r: updated.thumbnailSubR ?? null,
    art_overrides: updated.artOverrides ?? {},
    center_lrig: updated.centerLrig ?? null,
    assist_lrig_l: updated.assistLrigL ?? null,
    assist_lrig_r: updated.assistLrigR ?? null,
    // 🆕デッキフォーマット。⚠**null は「自動（中身から推定）」**＝読み側が毎回判定する（`utils/deckFormat.ts`）。
    deck_format: updated.format ?? null,
    // §5.7 `S-2`＝CPU デッキの作戦データ（自分のデッキでは持たない）。
    cpu_plan: updated.kind === 'cpu' ? (updated.cpuPlan ?? null) : null,
  }).eq('id', updated.id);
  if (error) alert('デッキの保存に失敗しました: ' + error.message);
});

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('LOGIN');
  const [loading, setLoading] = useState(true);
  const [cards, setCards] = useState<CardData[]>([]);          // デッキ編集用（トークン除外）
  const [allCards, setAllCards] = useState<CardData[]>([]);   // バトル用（トークン含む）
  const [variantCards, setVariantCards] = useState<CardData[]>([]); // 絵柄違いカード
  const [tkCards, setTkCards] = useState<CardData[]>([]);     // トークンカード（デッキ設定用）
  const [savedDecks, setDecks] = useState<Deck[]>([]);
  // 🆕2026-12-20（ユーザー報告 `a3c15151`）＝キー／キー＋レガシー／レガシーのデッキはアシスト左右の指定を無いものとして扱う
  //   （古いデッキに残っていても、一覧・編成・対戦のどこでも使わない＝`utils/deckAssistFormat.ts`）。
  const decks = useMemo(() => {
    if (cards.length === 0) return savedDecks;
    const cardMap = new Map(cards.map(c => [c.CardNum, c] as const));
    const idx = buildVariantNumIndex(variantCards);
    return savedDecks.map(d => dropAssistRolesByFormat(d, cardMap, idx));
  }, [savedDecks, cards, variantCards]);
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  // 🆕2026-09-17＝デッキ一覧のタブ（自分のデッキ／CPUデッキ）と開いているフォルダ。編集画面から戻っても保つ。
  const [deckListView, setDeckListView] = useState<{ kind: DeckKind; openFolder: string | null }>({ kind: 'player', openFolder: null });
  const [folderThumbnails, setFolderThumbnails] = useState<Record<string, string>>({});
  const [battleRoomId, setBattleRoomId] = useState<string | null>(null);
  const [battleDeckId, setBattleDeckId] = useState<string | null>(null);
  const [battleOppArtOverrides, setBattleOppArtOverrides] = useState<Record<string, string>>({});
  /** 🆕2026-12-22＝相手がルームを終了してスタート画面へ戻されたときの知らせ。 */
  const [roomClosedNotice, setRoomClosedNotice] = useState(false);
  const [debugRoom, setDebugRoom] = useState<DebugRoom | null>(null);
  // 🆕2026-11-30＝カードのお気に入り（★／♡）＝「カード一覧」とデッキ編成で共有（`card_favorites`）。
  const { favorites, toggleFavorite } = useCardFavorites(user);


  // 認証状態の監視 + 対戦ルームへの再入場
  useEffect(() => {
    // 🆕2026-10-01＝前面に戻っただけの `SIGNED_IN`（同じユーザーのセッション確認し直し）で画面を戻さないための記録
    //   （`utils/authNav.ts`）。iPhone の Safari でホーム画面から戻るとタイトルへ飛ばされていた。
    let signedInUserId: string | null = null;
    let initDone = false;
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const u = session?.user ?? null;
      signedInUserId = u?.id ?? null;
      setUser(u);

      // 🆕2026-12-15＝デバッグ対戦のフレームは、URL の部屋・デッキ・席でそのまま対戦画面を開く（復帰・画面遷移はしない）。
      if (u && debugFrame) {
        setBattleRoomId(debugFrame.roomId);
        setBattleDeckId(debugFrame.deckId);
        setViewMode('BATTLE');
        setLoading(false);
        return;
      }
      if (u) {
        // 🆕2026-09-22＝**CPU観戦中のリロードは観戦へ戻す**（記録は IndexedDB＝`utils/spectateStore.ts`）。
        //   🔑**対戦中ルームへの復帰より先に見る**＝この印は観戦画面に入ったときにだけ立つ（＝いちばん最近の行き先）。
        //   後にすると、終わらせずに残った PLAYING ルームがあるだけで観戦から対戦画面へ飛ばされる（実機で踏んだ）。
        if (sessionStorage.getItem(SPECTATE_ACTIVE_KEY)) {
          setViewMode('SPECTATE');
          setLoading(false);
          return;
        }
        // PLAYING 状態のルームが残っていれば対戦画面へ直接復帰
        const { data } = await supabase
          .from('rooms')
          .select('id, host_id, guest_id, host_deck_id, guest_deck_id')
          .eq('status', 'PLAYING')
          .or(`host_id.eq.${u.id},guest_id.eq.${u.id}`)
          .limit(1);

        const room = (data as { id: string; host_id: string; guest_id: string | null; host_deck_id: string | null; guest_deck_id: string | null }[] | null)?.[0];
        // 🆕2026-12-15＝デバッグ対戦の部屋（ゲストが架空の ID）はデバッグ対戦の画面（2つのフレーム）へ戻す。
        if (room && room.guest_id === DEBUG_GUEST_ID && room.host_deck_id && room.guest_deck_id) {
          setDebugRoom({ roomId: room.id, hostDeckId: room.host_deck_id, guestDeckId: room.guest_deck_id });
          setViewMode('DEBUG_BATTLE');
          setLoading(false);
          return;
        }
        if (room) {
          const deckId = (room.host_id === u.id ? room.host_deck_id : room.guest_deck_id) ?? null;
          if (deckId) {
            setBattleRoomId(room.id);
            setBattleDeckId(deckId);
            setViewMode('BATTLE');
            setLoading(false);
            return;
          }
        }
        if (sessionStorage.getItem('gotoMatchmaking')) {
          sessionStorage.removeItem('gotoMatchmaking');
          setViewMode('MATCHMAKING');
        } else {
          setViewMode('START');
        }
      } else {
        setViewMode('LOGIN');
      }
      setLoading(false);
    };

    init().finally(() => { initDone = true; });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const u = session?.user ?? null;
      const goStart = shouldGoToStartOnSignIn({ event, prevUserId: signedInUserId, newUserId: u?.id ?? null, initDone });
      signedInUserId = u?.id ?? null;
      setUser(u);
      if (!u) {
        setViewMode('LOGIN');
      } else if (goStart && !debugFrame) {
        // 新規ログイン時だけスタート画面へ（リロード復元は init() が担当）。
        // ⚠タブが前面に戻ったときの `SIGNED_IN`（同じユーザー）では動かさない＝対戦・デッキ編集を閉じない。
        setViewMode('START');
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // CSV と事前生成 effects.json を並行 fetch してカードデータを構築
  useEffect(() => {
    // 🆕2026-10-01＝カード CSV はパック別（`public/data/CardDatas/`・並びは index.json）。
    const csvFetch = fetchCardCsvTexts();
    const effectFiles = ['effects_WX.json','effects_WXDi.json','effects_WX24_26.json','effects_WXK.json','effects_misc.json'];
    const effectsFetch = Promise.all(
      effectFiles.map(f => fetch(`/data/${f}`).then(r => r.json() as Promise<Record<string, CardEffect[]>>))
    ).then(parts => Object.assign({}, ...parts) as Record<string, CardEffect[]>);
    Promise.all([csvFetch, effectsFetch])
      .then(([{ packs: csvResults, tokens: tkCsv, variants: variantsCsv, texts: textsCsv }, effectsJson]) => {
        const parseRows = (csv: string) =>
          Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true }).data;
        if (textsCsv) setCardTexts(parseRows(textsCsv) as { CardNum: string }[]); // 検索と拡大表示が番号で引く＝カードより先に入れる
        const storageBase = import.meta.env.VITE_CARD_IMAGE_BASE;
        const toCardData = (r: Record<string, string>): CardData => ({
          CardNum:     r.CardNum,
          CardName:    r.CardName,
          ImgURL:      cardImageUrl(storageBase, defaultArtNum(r.CardNum)), // 🆕2026-12-02＝代表絵柄（本体の番号はそのまま）
          Type:        r.Type,
          CardClass:   r.CardClass,
          Color:       r.Color,
          Level:       r.Level,
          GrowCost:    r.GrowCost,
          Cost:        r.Cost,
          Limit:       r.Limit,
          Power:       r.Power,
          Restriction: r.Restriction,
          Team:        r.Team,
          Timing:      r.Timing,
          Guard:       r.Guard,
          Coin:        r.Coin,
          Story:       r.Story,
          LifeBurst:   r.LifeBurst,
          EffectText:  r.EffectText,
          BurstText:   r.BurstText,
          effects:     effectsJson[r.CardNum] ?? [],
        });
        const sheetCards = csvResults
          .filter((t): t is string => t !== null)
          .flatMap(parseRows)
          .map(toCardData);
        const tokenCards = tkCsv ? parseRows(tkCsv).map(toCardData) : [];
        const variants = variantsCsv ? parseRows(variantsCsv).map(toCardData) : [];
        setCards(sheetCards);
        setAllCards([...sheetCards, ...tokenCards]);
        setVariantCards(variants);
        setTkCards(tokenCards);
        setTokenCatalog(sheetCards, tokenCards); // 🆕2026-12-02＝拡大表示の「使うトークン」（対戦の拡大表示からも引く）
      })
      .catch(e => console.error('カードデータ読み込み失敗:', e));
  }, []);

  // デッキ一覧の取得
  useEffect(() => {
    if (!user) return;
    supabase.from('decks').select('*').eq('user_id', user.id).order('sort_order', { ascending: true }).then(({ data }) => {
      if (data) setDecks(data.map(deckFromRow));
    });
    // 🆕フォルダのサムネイル（本人の行だけ＝行ポリシー）。
    supabase.from('deck_folders').select('deck_kind, folder_name, thumbnail_card_num').then(({ data }) => {
      if (data) setFolderThumbnails(Object.fromEntries(data.filter(r => r.thumbnail_card_num)
        .map(r => [folderThumbKey(r.deck_kind === 'cpu' ? 'cpu' : 'player', r.folder_name), r.thumbnail_card_num as string])));
    });
  }, [user]);

  /**
   * 🆕2026-12-27（ユーザー報告）＝同じ種類のデッキが使っている名前。デッキを作る・名前を変える・コピー・DL の全部がここを通る。
   * 🔴旧＝コピーと DL だけが重複を見ていて、新しく作る・名前を変えるでは同じ名前が作れた。
   * 別の端末で作ったデッキとも重ならないように DB の最新の名前も見る（読めなければ手元の一覧だけで決める）。
   */
  const takenDeckNames = async (kind: DeckKind, exceptId?: string): Promise<string[]> => {
    const local = deckNamesOfKind(decks, kind, exceptId);
    if (!user) return local;
    const { data } = await supabase.from('decks').select('id, name, deck_kind').eq('user_id', user.id);
    const saved = (data ?? []).map(r => ({ id: r.id as string, name: r.name as string, kind: r.deck_kind === 'cpu' ? 'cpu' as const : 'player' as const }));
    return [...local, ...deckNamesOfKind(saved, kind, exceptId)];
  };

  // 🆕2026-12-20（ユーザー要望 `d63134b1`）＝作るときに**フォーマットとセンタールリグ**も決める（どちらも最初から設定済みで編成画面へ）。
  //   旧＝フォーマットは「自動」（null）・ルリグデッキは空で作っていた。
  const handleCreateDeck = async (wanted: string, kind: DeckKind, format: DeckFormat, centerLrig: string) => {
    if (!user) return;
    const name = uniqueDeckName(wanted, await takenDeckNames(kind));
    const nextOrder = decks.length;
    const { data, error } = await supabase
      .from('decks')
      .insert([{ user_id: user.id, name, main_deck: [], lrig_deck: [centerLrig], sort_order: nextOrder, deck_kind: kind, deck_format: format, center_lrig: centerLrig }])
      .select().single();
    if (error || !data) { alert('デッキ作成エラー: ' + (error?.message ?? '不明')); return; }
    setDecks(prev => [...prev, deckFromRow(data)]);
    setSelectedDeckId(data.id);
    setViewMode('DECK_EDITOR');
  };

  // 🆕2026-10-02＝デッキを別の種類（自分のデッキ ⇄ CPU デッキ）へコピーする（デッキ設定のボタン）。
  //   名前は `<名前>コピー`、コピー先の種類に同名があれば `(1)`… を付ける（`copyDeckName`）。
  //   🔑元のデッキは変えない・編集画面も元のデッキのまま（コピー先は一覧の該当タブに並ぶ）。
  const handleCopyDeckToKind = async (src: Deck, kind: DeckKind) => {
    if (!user) return;
    const name = copyDeckName(src.name, await takenDeckNames(kind));
    if (await insertDeckCopy(src, kind, name)) alert(`${DECK_KIND_JA[kind]}に「${name}」としてコピーしました`);
  };

  // 🆕2026-12-26（ユーザー要望）＝「CPUデッキDL」＝公開されているデッキを自分の CPU デッキへ追加する（同名があれば「(1)」…）。
  const handleDownloadCpuDeck = async (src: Deck) => {
    const name = uniqueDeckName(src.name, await takenDeckNames('cpu'));
    if (await insertDeckCopy(src, 'cpu', name)) alert(`${DECK_KIND_JA.cpu}に「${name}」を追加しました`);
  };

  /** `src` と同じ中身の新しいデッキを自分のデッキに足す（失敗したら知らせて false）。 */
  const insertDeckCopy = async (src: Deck, kind: DeckKind, name: string): Promise<boolean> => {
    if (!user) return false;
    const nextOrder = decks.length;
    // CPU の作戦は CPU デッキだけが持つ（自分のデッキへは持ち込まない＝`handleUpdateDeck` と同じ規約）。
    const cpuPlan = kind === 'cpu' ? src.cpuPlan : undefined;
    const { data, error } = await supabase
      .from('decks')
      .insert([{
        user_id: user.id, name, main_deck: src.mainDeck, lrig_deck: src.lrigDeck, sort_order: nextOrder, deck_kind: kind,
        thumbnail_card_num: src.thumbnailCardNum ?? null, art_overrides: src.artOverrides ?? {},
        thumbnail_sub_l: src.thumbnailSubL ?? null, thumbnail_sub_r: src.thumbnailSubR ?? null,
        center_lrig: src.centerLrig ?? null, assist_lrig_l: src.assistLrigL ?? null, assist_lrig_r: src.assistLrigR ?? null,
        deck_format: src.format ?? null, cpu_plan: cpuPlan ?? null,
      }])
      .select().single();
    if (error || !data) { alert('デッキの追加に失敗しました: ' + (error?.message ?? '不明')); return false; }
    setDecks(prev => [...prev, deckFromRow(data)]);
    return true;
  };

  const handleSetFolderThumbnail = async (kind: DeckKind, folderName: string, cardNum: string) => {
    if (!user) return;
    const { error } = await supabase.from('deck_folders').upsert(
      { user_id: user.id, deck_kind: kind, folder_name: folderName, thumbnail_card_num: cardNum },
      { onConflict: 'user_id,deck_kind,folder_name' },
    );
    if (error) { alert('フォルダのサムネイル保存に失敗しました: ' + error.message); return; }
    setFolderThumbnails(prev => ({ ...prev, [folderThumbKey(kind, folderName)]: cardNum }));
  };

  const handleReorderDecks = async (reordered: Deck[]) => {
    setDecks(reordered);
    await Promise.all(
      reordered.map((deck, index) =>
        supabase.from('decks').update({ sort_order: index }).eq('id', deck.id)
      )
    );
  };

  // 画面の一覧は先に更新し、保存は `saveDeck` が順番に行う（続けて足し引きしても最後の内容が残る）。
  const handleUpdateDeck = (updated: Deck) => {
    setDecks(prev => prev.map(d => d.id === updated.id ? updated : d));
    void saveDeck(updated);
  };

  const handleDeleteDeck = async (deckId: string) => {
    const { error } = await supabase.from('decks').delete().eq('id', deckId);
    if (error) { alert('削除に失敗しました: ' + error.message); return; }
    setDecks(prev => prev.filter(d => d.id !== deckId));
    setDeckListView(v => ({ ...v, openFolder: null }));
    setViewMode('DECK_LIST');
  };

  const currentDeck = decks.find(d => d.id === selectedDeckId);

  // variantCards を CardNum で引けるマップ
  const variantCardMap = useMemo(() => new Map(variantCards.map(c => [c.CardNum, c])), [variantCards]);

  // artOverrides を allCards の ImgURL に適用するユーティリティ
  const applyArtOverrides = (baseCards: CardData[], merged: Record<string, string>): CardData[] => {
    if (Object.keys(merged).length === 0) return baseCards;
    return baseCards.map(c => {
      const artNum = merged[c.CardNum];
      // 絵柄違い、または本体の元の絵柄（代表絵柄があるカードで本体を選んだとき）
      return artNum && (variantCardMap.has(artNum) || artNum === c.CardNum) ? withArt(c, artNum) : c;
    });
  };

  // バトル用カード配列（自分 + 相手 両デッキの artOverrides を適用）
  const battleCards = useMemo(() => {
    const myDeck = decks.find(d => d.id === battleDeckId);
    const merged = { ...(myDeck?.artOverrides ?? {}), ...battleOppArtOverrides };
    return applyArtOverrides(allCards, merged);
  }, [allCards, battleDeckId, decks, battleOppArtOverrides, variantCardMap]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return null;

  return (
    <>
      {viewMode === 'LOGIN' && <LoginScreen />}
      {viewMode === 'START' && user && <StartScreen user={user} setViewMode={setViewMode} onCpuBattle={() => setViewMode('MATCHMAKING')} onDebugBattle={() => { setDebugRoom(null); setViewMode('DEBUG_BATTLE'); }} cards={cards} variantCards={variantCards}
        roomClosedNotice={roomClosedNotice} onCloseRoomClosedNotice={() => setRoomClosedNotice(false)} />}
      {viewMode === 'DECK_LIST' && user && (
        <DeckListScreen
          decks={decks}
          cards={cards}
          variantCards={variantCards}
          kind={deckListView.kind}
          openFolder={deckListView.openFolder}
          onChangeView={(kind, openFolder) => setDeckListView({ kind, openFolder })}
          onCreateDeck={handleCreateDeck}
          onEditDeck={id => { setSelectedDeckId(id); setViewMode('DECK_EDITOR'); }}
          onReorderDecks={handleReorderDecks}
          folderThumbnails={folderThumbnails}
          onSetFolderThumbnail={handleSetFolderThumbnail}
          onBack={() => setViewMode('START')}
        />
      )}
      {/* ⚠カードデータが揃ってから開く＝絞り込みの初期値（フォーマット・センタールリグ）を開いた時点で決めるため。 */}
      {viewMode === 'DECK_EDITOR' && currentDeck && cards.length > 0 && (
        <DeckEditorScreen
          deck={currentDeck}
          cards={cards}
          variantCards={variantCards}
          tkCards={tkCards}
          onUpdate={handleUpdateDeck}
          resolveName={async name => uniqueDeckName(name, await takenDeckNames(deckKindOf(currentDeck), currentDeck.id))}
          onDelete={handleDeleteDeck}
          onCopyToKind={kind => handleCopyDeckToKind(currentDeck, kind)}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          onBack={() => {
            const cardMap = new Map(cards.map(c => [c.CardNum, c] as const));
            setDeckListView({ kind: deckKindOf(currentDeck), openFolder: deckFolderOf(currentDeck, cardMap) });
            setViewMode('DECK_LIST');
          }}
        />
      )}
      {viewMode === 'MATCHMAKING' && user && (
        <MatchmakingScreen
          user={user}
          decks={decks}
          cards={cards}
          variantCards={variantCards}
          folderThumbnails={folderThumbnails}
          onBattleStart={(roomId, deckId, oppArtOverrides) => { setBattleRoomId(roomId); setBattleDeckId(deckId); setBattleOppArtOverrides(oppArtOverrides ?? {}); setViewMode('BATTLE'); }}
          onBack={() => setViewMode('START')}
        />
      )}
      {viewMode === 'CARD_LIST' && user && (
        <CardListScreen
          cards={cards}
          variantCards={variantCards}
          tkCards={tkCards}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          onBack={() => setViewMode('START')}
        />
      )}
      {viewMode === 'CPU_DECK_DL' && user && (
        <SharedCpuDeckScreen
          myUserId={user.id}
          cards={cards}
          variantCards={variantCards}
          tkCards={tkCards}
          folderThumbnails={folderThumbnails}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
          onDownload={handleDownloadCpuDeck}
          onBack={() => setViewMode('START')}
        />
      )}
      {viewMode === 'SPECTATE' && user && (
        allCards.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#fff' }}>
            カードデータを読み込み中…
          </div>
        ) : (
          <SpectateScreen decks={decks} cards={allCards} variantCards={variantCards} folderThumbnails={folderThumbnails} myUserId={user.id} onBack={() => setViewMode('START')} />
        )
      )}
      {viewMode === 'DEBUG_BATTLE' && user && (
        allCards.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#fff' }}>
            カードデータを読み込み中…
          </div>
        ) : (
          <DebugBattleScreen user={user} decks={decks} cards={cards} variantCards={variantCards} folderThumbnails={folderThumbnails} resumeRoom={debugRoom}
            onBack={() => { setDebugRoom(null); setViewMode('START'); }} />
        )
      )}
      {viewMode === 'BATTLE' && user && battleRoomId && battleDeckId && (
        // カードマスタ（CSV/effects）の非同期fetchが未完了のままBattleScreenをマウントすると、
        // battleCardMap が空→全シグニのパワーが0と誤判定され盤面が誤バニッシュされる。
        // リロード復帰時にこの競合が起きるため、カードデータが揃うまで待つ。
        battleCards.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#fff' }}>
            対戦データを読み込み中…
          </div>
        ) : (
          <BattleScreen
            // 🆕2026-12-15＝デバッグ対戦の 2P のフレームは ID だけ架空のゲストに差し替える（認証は自分のまま＝ホストの権限で書ける）。
            user={debugFrame?.side === 'guest' ? { ...user, id: DEBUG_GUEST_ID } : user}
            roomId={battleRoomId}
            myDeckId={battleDeckId}
            cards={battleCards}
            variantCards={variantCards}
            debugMode={!!debugFrame}
            debugPoolCards={debugFrame ? cards : undefined}
            onBack={closedByOpponent => {
              if (debugFrame) { window.parent.postMessage(DEBUG_FRAME_EXIT_MESSAGE, window.location.origin); return; }
              setBattleRoomId(null); setBattleDeckId(null); setViewMode('START');
              setRoomClosedNotice(closedByOpponent === true);
            }}
          />
        )
      )}
    </>
  );
}

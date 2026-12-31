import { useEffect, useMemo, useState } from 'react';
import type { CardData, Deck } from '../types';
import type { CardFavorites, FavoriteMark } from '../utils/cardFavorites';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { dropAssistRolesByFormat } from '../utils/deckAssistFormat';
import { folderThumbnailOf, groupDecksByFolder } from '../utils/deckFolders';
import { effectiveDeckFormat } from '../utils/deckFormat';
import { screenBottomPad } from '../utils/screenPadding';
import { fetchSharedCpuDecks, withdrawSharedCpuDeck, type SharedCpuDeck } from '../utils/sharedCpuDecks';
import { PackLimitLabel } from './deck/PackLimitLabel';
import { DeckFolderGrid, DeckFolderHeader, DeckFormatGroups, useLastOpenedFolder } from './deck/DeckFolderGrid';
import { DeckThumbnail } from './deck/DeckThumbnail';
import DeckEditorScreen from './DeckEditorScreen';

const ACCENT = '#28a745';

/**
 * 「CPUデッキDL」＝公開されている CPU デッキをルリグごとのフォルダで並べる（見た目はデッキ一覧と同じ部品）。
 * デッキを押すと中身をデッキ編集画面の「見るだけ」で開き、そこから自分の CPU デッキへダウンロードする。
 */
export default function SharedCpuDeckScreen({ cards, variantCards, tkCards, folderThumbnails, myUserId, favorites, onToggleFavorite, onDownload, onBack }: {
  cards: CardData[];
  variantCards: CardData[];
  tkCards: CardData[];
  folderThumbnails: Record<string, string>;
  /** 自分が公開したデッキにだけ「取り下げ」を出す。 */
  myUserId: string;
  favorites: CardFavorites;
  onToggleFavorite: (cardNum: string, mark: FavoriteMark) => void;
  onDownload: (deck: Deck) => Promise<void>;
  onBack: () => void;
}) {
  const [shared, setShared] = useState<SharedCpuDeck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [openDeckId, setOpenDeckId] = useState<string | null>(null);
  const lastOpened = useLastOpenedFolder(openFolder);

  useEffect(() => {
    let alive = true;
    fetchSharedCpuDecks()
      .then(d => { if (alive) setShared(d); })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, []);

  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c] as const)), [cards]);
  const variantMap = useMemo(() => new Map(variantCards.map(c => [c.CardNum, c] as const)), [variantCards]);
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);
  const decks = useMemo(() => (shared ?? []).map(d => dropAssistRolesByFormat(d, cardMap, variantNumIndex)), [shared, cardMap, variantNumIndex]);
  const authorOf = useMemo(() => new Map((shared ?? []).map(d => [d.id, d.authorName] as const)), [shared]);
  const folders = useMemo(() => groupDecksByFolder<Deck>(decks, cardMap), [decks, cardMap]);
  const formatOf = (d: Deck) => effectiveDeckFormat(d, cardMap, variantNumIndex);
  const current = folders.find(f => f.name === openFolder) ?? null;
  const openDeck = decks.find(d => d.id === openDeckId);

  const withdraw = async (deck: Deck) => {
    if (!confirm(`「${deck.name}」の公開を取り下げますか？\n（元のデッキと、ダウンロード済みのデッキは消えません）`)) return;
    try {
      await withdrawSharedCpuDeck(deck.id);
    } catch (e) {
      alert('公開の取り下げに失敗しました: ' + (e instanceof Error ? e.message : String(e)));
      return;
    }
    setShared(prev => (prev ?? []).filter(d => d.id !== deck.id));
    setOpenDeckId(null);
    alert(`「${deck.name}」の公開を取り下げました`);
  };

  if (openDeck) {
    return (
      <DeckEditorScreen
        key={openDeck.id}
        deck={openDeck}
        cards={cards}
        variantCards={variantCards}
        tkCards={tkCards}
        favorites={favorites}
        onToggleFavorite={onToggleFavorite}
        preview={{
          authorName: authorOf.get(openDeck.id) ?? '', onDownload: () => onDownload(openDeck),
          onWithdraw: openDeck.userId === myUserId ? () => withdraw(openDeck) : undefined,
        }}
        onBack={() => setOpenDeckId(null)}
      />
    );
  }

  const loading = !error && (shared === null || cards.length === 0);
  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden', backgroundColor: '#0a0a0f', color: '#fff' }}>
      <div style={{ flexShrink: 0, padding: '24px 24px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
          <button data-testid="shared-back" onClick={onBack} style={{ padding: '8px 14px', borderRadius: 6, border: '1px solid #333', backgroundColor: 'transparent', color: '#888', fontSize: 13, cursor: 'pointer' }}>← 戻る</button>
          <h2 style={{ fontSize: 20, color: ACCENT }}>CPUデッキDL</h2>
        </div>
        {current && <DeckFolderHeader name={current.name} count={current.decks.length} accent={ACCENT} onBack={() => setOpenFolder(null)} />}
      </div>

      {/* 見出しは動かさず、ここだけスクロールする（`DeckListScreen` と同じ） */}
      <div key={current?.name ?? ''} style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable', padding: '4px 24px 0', ...screenBottomPad, paddingBottom: 'calc(48px + env(safe-area-inset-bottom, 0px))' }}>
      {error ? (
        <p style={{ color: '#ff8a8a', textAlign: 'center', marginTop: 80 }}>CPUデッキを読み込めませんでした：{error}</p>
      ) : loading ? (
        <p style={{ color: '#888', textAlign: 'center', marginTop: 80 }}>読み込み中…</p>
      ) : folders.length === 0 ? (
        <p data-testid="shared-empty" style={{ color: '#888', textAlign: 'center', marginTop: 80, fontSize: 13 }}>
          アップロードされたCPUデッキはまだありません。CPUデッキの「⚙ デッキ設定」からアップロードできます。
        </p>
      ) : !current ? (
        <DeckFolderGrid folders={folders} cardMap={cardMap} accent={ACCENT} onOpen={setOpenFolder} formatOf={formatOf}
          variantMap={variantMap} thumbnailOf={name => folderThumbnailOf(folderThumbnails, 'cpu', name)} focusName={lastOpened} />
      ) : (
        <DeckFormatGroups decks={current.decks} formatOf={formatOf} accent={ACCENT} renderGroup={(_, groupDecks) => (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
            {groupDecks.map(deck => (
              <button key={deck.id} data-testid={`shared-deck-${deck.name}`} onClick={() => setOpenDeckId(deck.id)} style={{
                backgroundColor: '#111', borderRadius: 8, padding: 12, border: '1px solid #1a7a3a', color: '#fff', cursor: 'pointer', textAlign: 'left',
                display: 'flex', flexDirection: 'column', minWidth: 0,
              }}>
                <DeckThumbnail deck={deck} cardMap={cardMap} marginBottom={12} />
                <p style={{ fontSize: 14, fontWeight: 'bold', margin: 0, overflowWrap: 'anywhere' }}>{deck.name}</p>
                <PackLimitLabel packLimit={deck.packLimit} />
                <p data-testid="shared-deck-author" style={{ fontSize: 11, color: '#999', margin: '4px 0 0', overflowWrap: 'anywhere' }}>製作者：{authorOf.get(deck.id)}</p>
              </button>
            ))}
          </div>
        )} />
      )}
      </div>
    </div>
  );
}

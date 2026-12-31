import { screenBottomPad } from '../utils/screenPadding';
import { useLayoutEffect, useMemo, useState } from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  arrayMove,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CardData, Deck } from '../types';
import { applyFolderReorder, deckKindOf, folderLrigTypeCards, folderThumbnailOf, groupDecksByFolder, groupDecksByFormat, withEmptyLrigFolders, DECK_KIND_JA, type DeckKind } from '../utils/deckFolders';
import { effectiveDeckFormat, type DeckFormat } from '../utils/deckFormat';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { CardThumbnailPicker } from './deck/CardThumbnailPicker';
import { DeckFolderGrid, DeckFolderHeader, DeckFormatGroups, useLastOpenedFolder } from './deck/DeckFolderGrid';
import { DeckThumbnail } from './deck/DeckThumbnail';
import { PackLimitLabel } from './deck/PackLimitLabel';
import { deckUnusableReasons } from '../utils/deckUsable';
import { NewDeckModal } from './deck/NewDeckModal';

interface Props {
  /** 自分のデッキ全部（`player` と `cpu` の両方）。表示はタブの種類で絞る。 */
  decks: Deck[];
  cards: CardData[];
  /** 🆕2026-10-21＝フォーマットの推定（`format` 未設定の古いデッキ）に再録の索引が要る。 */
  variantCards: CardData[];
  /** 🆕2026-09-17＝いま開いているタブ（自分のデッキ／CPUデッキ）とフォルダ。編集画面から戻っても保つので親が持つ。 */
  kind: DeckKind;
  /** 開いているフォルダ＝フォルダ名（ルリグタイプ）。 */
  openFolder: string | null;
  /** 編集画面から戻ってきたデッキ＝開いたとき、上に固定した見出しのすぐ下へ来るようにスクロールする。 */
  focusDeckId?: string;
  onChangeView: (kind: DeckKind, openFolder: string | null) => void;
  onCreateDeck?: (name: string, kind: DeckKind, format: DeckFormat, centerLrig: string, packLimit?: string) => void;
  onEditDeck?: (id: string) => void;
  onReorderDecks?: (reordered: Deck[]) => void;
  /** 🆕フォルダのサムネイル（キー＝`folderThumbKey(kind, name)` → カード番号）と、その保存。 */
  folderThumbnails: Record<string, string>;
  onSetFolderThumbnail: (kind: DeckKind, folderName: string, cardNum: string) => void;
  onBack: () => void;
}

interface SortableDeckCardProps {
  deck: Deck;
  cardMap: Map<string, CardData>;
  variantNumIndex: Map<string, string[]>;
  isCpuKind: boolean;
  isSortMode: boolean;
  onClick: () => void;
}

function SortableDeckCard({ deck, cardMap, variantNumIndex, isCpuKind, isSortMode, onClick }: SortableDeckCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: deck.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    ...deckCardStyle,
    borderColor: isCpuKind ? '#1a7a3a' : undefined,
    cursor: isSortMode ? 'grab' : 'pointer',
    position: 'relative',
  };

  return (
    <div
      ref={setNodeRef}
      data-testid={`deck-card-${deck.name}`}
      data-deck-id={deck.id}
      style={style}
      onClick={isSortMode ? undefined : onClick}
      {...(isSortMode ? { ...attributes, ...listeners } : {})}
    >
      {isSortMode && (
        <div style={{
          position: 'absolute', top: 6, right: 6, zIndex: 1,
          backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 6,
          padding: '4px 8px', fontSize: 20, color: '#ccc', pointerEvents: 'none',
          lineHeight: 1,
        }}>
          ⠿
        </div>
      )}
      {/* 🆕2026-11-29＝アシスト左右があるデッキは3枚（`DeckThumbnail`）。デッキ枚数の行は消した（ユーザー要望）。 */}
      {/* カードデータを読み込むまでは判定しない（全部が使用不可に見えるため）。 */}
      <DeckThumbnail deck={deck} cardMap={cardMap} marginBottom={12} unusableReasons={cardMap.size > 0 ? deckUnusableReasons(deck, cardMap, variantNumIndex) : []} />
      <p style={{ fontSize: '14px', fontWeight: 'bold', margin: 0, overflowWrap: 'anywhere' }}>{deck.name}</p>
      <PackLimitLabel packLimit={deck.packLimit} />
    </div>
  );
}

export default function DeckListScreen({ decks, cards, variantCards, kind, openFolder, focusDeckId, onChangeView, onCreateDeck, onEditDeck, onReorderDecks, folderThumbnails, onSetFolderThumbnail, onBack }: Props) {
  const [showFolderThumb, setShowFolderThumb] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [isSortMode, setIsSortMode] = useState(false);
  const [localDecks, setLocalDecks] = useState<Deck[]>(decks);

  const isCpuKind = kind === 'cpu';
  const accent = isCpuKind ? '#28a745' : '#007bff';
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c] as const)), [cards]);
  const variantMap = useMemo(() => new Map(variantCards.map(c => [c.CardNum, c] as const)), [variantCards]);
  // 🆕2026-09-17＝タブの種類で絞り、センタールリグのルリグタイプ別フォルダにまとめる（`utils/deckFolders.ts`）。
  //   🆕2026-11-29＝フォーマット（ディーバ／レガシー／オールスター）はフォルダの**中**で分ける（旧＝フォルダの外の枠）。
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);
  const formatOf = (d: Deck) => effectiveDeckFormat(d, cardMap, variantNumIndex);
  const folders = useMemo(() => {
    const grouped = groupDecksByFolder(localDecks.filter(d => deckKindOf(d) === kind), cardMap);
    // 🆕2026-11-29＝CPU デッキはまだデッキの無いルリグのフォルダも空で並べる（ユーザー要望）。
    return kind === 'cpu' ? withEmptyLrigFolders(grouped) : grouped;
  }, [localDecks, kind, cardMap]);
  const current = folders.find(f => f.name === openFolder) ?? null;
  const lastOpened = useLastOpenedFolder(openFolder);

  useLayoutEffect(() => {
    if (!focusDeckId) return;
    const el = [...document.querySelectorAll<HTMLElement>('[data-deck-id]')].find(e => e.dataset.deckId === focusDeckId);
    if (!el) return;
    el.style.scrollMarginTop = '8px';
    el.scrollIntoView({ block: 'start' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // フォルダ内の並べ替え＝他のフォルダ・他の種類の相対順は動かさずに全体の並びへ書き戻す。
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!current || !over || active.id === over.id) return;
    // 🆕並べ替えは**同じフォーマットの見出しの中だけ**（見出しを跨いでもフォーマットは変わらない）。
    const group = groupDecksByFormat(current.decks, formatOf).find(g => g.decks.some(d => d.id === active.id));
    if (!group) return;
    const oldIndex = group.decks.findIndex(d => d.id === active.id);
    const newIndex = group.decks.findIndex(d => d.id === over.id);
    if (newIndex < 0) return;
    const reordered = applyFolderReorder(localDecks, arrayMove(group.decks, oldIndex, newIndex));
    setLocalDecks(reordered);
    onReorderDecks?.(reordered);
  };

  // 親からdecksが更新されたら同期（新規作成・削除後）
  // ⚠**レンダー中に調整する形**にしてある（`useEffect` + `setLocalDecks` は
  //   eslint `react-hooks/set-state-in-effect` の error＝カスケードレンダーになる）。
  //   同期するのは**集合が変わったときだけ**＝並べ替えだけの親更新でローカル順序を潰さない、という
  //   元の意図はそのまま（`added || removed` の判定は元の実装と同一）。
  const [syncedDecks, setSyncedDecks] = useState<Deck[]>(decks);
  if (syncedDecks !== decks) {
    setSyncedDecks(decks);
    const localIds = new Set(localDecks.map(d => d.id));
    const parentIds = new Set(decks.map(d => d.id));
    const added = decks.some(d => !localIds.has(d.id));
    const removed = localDecks.some(d => !parentIds.has(d.id));
    if (added || removed) setLocalDecks(decks);
  }

  const tabStyle = (active: boolean, color: string): React.CSSProperties => ({
    flex: 1, padding: '10px', border: 'none', borderBottom: `3px solid ${active ? color : 'transparent'}`,
    backgroundColor: 'transparent', color: active ? color : '#666', fontSize: 14, fontWeight: active ? 'bold' : 'normal', cursor: 'pointer',
  });

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden', backgroundColor: '#0a0a0f', color: '#fff' }}>
      {/* 🆕2026-12-06（ユーザー要望＝バグ報告 `a1fbb59e`「デッキ一覧の時、ヘッダーは動かないように」）＝
          見出し・種類のタブ・フォルダの見出しは動かさない。スクロールするのは下の枠だけ（2026-12-31＝ページ全体のスクロール＋sticky では iPhone で見出しごと動いた）。 */}
      <div data-testid="deck-list-header" style={{ flexShrink: 0, padding: '24px 24px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
        <button onClick={onBack} style={backButtonStyle}>← 戻る</button>
        <h2 style={{ fontSize: '20px', color: accent }}>デッキ一覧</h2>
        <button onClick={() => { setShowModal(true); }} style={{ ...createButtonStyle, backgroundColor: accent }} disabled={isSortMode}>
          ＋ {isCpuKind ? 'CPUデッキを作成' : '新規作成'}
        </button>
        {current && current.decks.length > 1 && (
          <button
            onClick={() => setIsSortMode(prev => !prev)}
            style={{ ...createButtonStyle, backgroundColor: isSortMode ? '#28a745' : '#555', marginLeft: 0 }}
          >
            {isSortMode ? '完了' : '並び替え'}
          </button>
        )}
      </div>

      <div style={{ display: 'flex', borderBottom: '1px solid #222', marginBottom: folders.length > 0 && current ? 12 : 0 }}>
        {(['player', 'cpu'] as const).map(k => (
          <button key={k} data-testid={`deck-kind-${k}`} disabled={isSortMode}
            onClick={() => onChangeView(k, null)}
            style={tabStyle(kind === k, k === 'cpu' ? '#28a745' : '#007bff')}>
            {DECK_KIND_JA[k]}（{localDecks.filter(d => deckKindOf(d) === k).length}）
          </button>
        ))}
      </div>
      {folders.length > 0 && current && (
        <DeckFolderHeader name={current.name} count={current.decks.length} accent={accent}
          onBack={() => { setIsSortMode(false); onChangeView(kind, null); }}
          onEditThumbnail={() => setShowFolderThumb(true)} />
      )}
      </div>

      {/* key＝フォルダを開く・戻るたびに先頭から見せる */}
      <div key={`${kind}/${openFolder ?? ''}`} data-testid="deck-list-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable', padding: '4px 24px 0', ...screenBottomPad, paddingBottom: 'calc(48px + env(safe-area-inset-bottom, 0px))' }}>
      {folders.length === 0 ? (
        <p style={{ color: '#555', textAlign: 'center', marginTop: '80px' }}>
          {isCpuKind ? 'CPUデッキがありません。「＋ CPUデッキを作成」から作ってください。' : 'デッキがありません。新規作成してください。'}
        </p>
      ) : !current ? (
        <DeckFolderGrid folders={folders} cardMap={cardMap} accent={accent} onOpen={name => onChangeView(kind, name)} formatOf={formatOf}
          variantMap={variantMap} thumbnailOf={name => folderThumbnailOf(folderThumbnails, kind, name)} focusName={lastOpened} />
      ) : (
        <>
          {showFolderThumb && (
            <CardThumbnailPicker
              title={`フォルダ「${current.name}」のサムネイルを選択`}
              cards={folderLrigTypeCards(current, cards, variantCards, cardMap)}
              selectedCardNum={folderThumbnailOf(folderThumbnails, kind, current.name)}
              testIdPrefix="folder-thumb-"
              onSelect={cardNum => { onSetFolderThumbnail(kind, current.name, cardNum); setShowFolderThumb(false); }}
              onClose={() => setShowFolderThumb(false)}
            />
          )}
          {current.decks.length === 0 && (
            <p data-testid="folder-empty" style={{ color: '#666', textAlign: 'center', marginTop: 40, fontSize: 13 }}>
              このルリグのデッキはまだありません。「＋ {isCpuKind ? 'CPUデッキを作成' : '新規作成'}」で、センタールリグにこのルリグを選んで作ると、ここに入ります。
            </p>
          )}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <DeckFormatGroups decks={current.decks} formatOf={formatOf} accent={accent} renderGroup={(_, groupDecks) => (
            <SortableContext items={groupDecks.map(d => d.id)} strategy={rectSortingStrategy}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '16px' }}>
                {groupDecks.map(deck => (
                  <SortableDeckCard
                    key={deck.id}
                    deck={deck}
                    cardMap={cardMap}
                    variantNumIndex={variantNumIndex}
                    isCpuKind={isCpuKind}
                    isSortMode={isSortMode}
                    onClick={() => onEditDeck?.(deck.id)}
                  />
                ))}
              </div>
            </SortableContext>
            )} />
          </DndContext>
        </>
      )}
      </div>

      {showModal && (
        <NewDeckModal isCpuKind={isCpuKind} accent={accent} cards={cards} variantNumIndex={variantNumIndex} initialLrigType={openFolder}
          onCreate={(name, format, centerLrig, packLimit) => { onCreateDeck?.(name, kind, format, centerLrig, packLimit); setShowModal(false); }}
          onClose={() => setShowModal(false)} />
      )}
    </div>
  );
}

const backButtonStyle: React.CSSProperties = {
  padding: '8px 14px', borderRadius: '6px', border: '1px solid #333',
  backgroundColor: 'transparent', color: '#888', fontSize: '13px', cursor: 'pointer',
};

const createButtonStyle: React.CSSProperties = {
  marginLeft: 'auto', padding: '8px 20px', borderRadius: '6px',
  border: 'none', backgroundColor: '#007bff', color: '#fff', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer',
};

const deckCardStyle: React.CSSProperties = {
  backgroundColor: '#111', borderRadius: '8px', padding: '12px',
  border: '1px solid #222',
};

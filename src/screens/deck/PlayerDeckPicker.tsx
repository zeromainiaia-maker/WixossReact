// 自分のデッキの選択（ルリグタイプ別フォルダ → フォーマット別のデッキ一覧）＝オンライン対戦とデバッグ対戦で共有（2026-12-15 に切り出し）。
import { useMemo, useState } from 'react';
import type { CardData, Deck } from '../../types';
import { folderThumbnailOf, groupDecksByFolder, type DeckKind } from '../../utils/deckFolders';
import { effectiveDeckFormat } from '../../utils/deckFormat';
import { DeckFolderGrid, DeckFolderHeader, DeckFormatGroups, useLastOpenedFolder } from './DeckFolderGrid';
import { DeckTile } from './CpuDeckPicker';

export function PlayerDeckPicker({ decks, cardMap, variantMap, variantNumIndex, folderThumbnails, selectedId, onSelect, myUserId, accent = '#007bff', kind = 'player', emptyNote, recentDecks = [] }: {
  /** 並べるデッキ（呼び手が絞る）。対戦に使用できないものは `DeckTile` が暗く出して選べなくする。 */
  decks: Deck[];
  cardMap: Map<string, CardData>;
  variantMap: Map<string, CardData>;
  variantNumIndex: Parameters<typeof effectiveDeckFormat>[2];
  folderThumbnails: Record<string, string>;
  selectedId: string;
  onSelect: (deckId: string) => void;
  myUserId: string;
  accent?: string;
  /** 🆕2026-12-16＝どちらのデッキか（フォルダのサムネイルの引き先）。デバッグ対戦は CPU デッキもこの部品で並べる。 */
  kind?: DeckKind;
  /** デッキが無いときの説明（省略時は自分のデッキ向け）。 */
  emptyNote?: string;
  /** 🆕2026-12-27（ユーザー要望）＝フォルダの上に並べる「最近使用したデッキ」（新しい順・`decks` の中のもの。無ければ欄ごと出さない）。 */
  recentDecks?: Deck[];
}) {
  // 🆕2026-11-29＝ルリグタイプ別フォルダ1段（フォーマットはフォルダの中で分ける＝`DeckFormatGroups`）。
  const folders = useMemo(() => groupDecksByFolder(decks, cardMap), [decks, cardMap]);
  const formatOf = (d: Deck) => effectiveDeckFormat(d, cardMap, variantNumIndex);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const lastOpened = useLastOpenedFolder(openFolder);

  if (decks.length === 0) return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <p style={{ color: '#888', textAlign: 'center', maxWidth: 280, lineHeight: 1.6 }}>
        {emptyNote ?? <>使用可能なデッキがありません。<br />
        メインデッキ40枚で、デッキ編成の「ルリグ」タブでセンタールリグを指定したデッキを作成してください。</>}
      </p>
    </div>
  );
  const open = folders.find(f => f.name === openFolder);
  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
      {!open ? (<>
        {recentDecks.length > 0 && (
          <section data-testid="recent-decks" style={{ marginBottom: 16, paddingBottom: 16, borderBottom: '1px solid #222' }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 14, color: '#aaa' }}>最近使用したデッキ</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
              {recentDecks.map(deck => <DeckTile key={deck.id} deck={deck} testId={`recent-deck-${deck.name}`} isSelected={selectedId === deck.id} color={accent} onClick={() => onSelect(deck.id)} cardMap={cardMap} variantNumIndex={variantNumIndex} myUserId={myUserId} />)}
            </div>
          </section>
        )}
        <DeckFolderGrid folders={folders} cardMap={cardMap} accent={accent} onOpen={setOpenFolder} formatOf={formatOf}
          variantMap={variantMap} thumbnailOf={name => folderThumbnailOf(folderThumbnails, kind, name)}
          selectedName={folders.find(f => f.decks.some(d => d.id === selectedId))?.name ?? null} focusName={lastOpened} />
      </>) : (
        <>
          <DeckFolderHeader name={open.name} count={open.decks.length} accent={accent} onBack={() => setOpenFolder(null)} />
          <DeckFormatGroups decks={open.decks} formatOf={formatOf} accent={accent} renderGroup={(_, groupDecks) => (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
              {groupDecks.map(deck => <DeckTile key={deck.id} deck={deck} isSelected={selectedId === deck.id} color={accent} onClick={() => onSelect(deck.id)} cardMap={cardMap} variantNumIndex={variantNumIndex} myUserId={myUserId} />)}
            </div>
          )} />
        </>
      )}
    </div>
  );
}

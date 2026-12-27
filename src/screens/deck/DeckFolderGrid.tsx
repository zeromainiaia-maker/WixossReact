import { useEffect, useRef, useState } from 'react';
import type { CardData, Deck } from '../../types';
import { ALL_LRIG_FOLDER, ALL_LRIG_FOLDER_JA, folderFaceCard, groupDecksByFormat, type DeckFolder } from '../../utils/deckFolders';
import { DECK_FORMAT_JA, type DeckFormat } from '../../utils/deckFormat';
import { getGridImgUrl } from './cardListStyles';
import { readBattleSettings } from '../../utils/battleSettings';

/**
 * センタールリグのルリグタイプ別フォルダの一覧（デッキ一覧・マッチングで共用）。
 * 🆕2026-12-27（ユーザー要望）＝形はカード一覧のリスト表示（`CardSearchPanel`）と同じ横長の行＝左に小さいカード画像・右に名前と件数。
 * フォルダの中身の描画（並べ替え・選択）は呼び出し側が持つ＝ここはフォルダを並べて開くだけ。
 */
export function DeckFolderGrid({ folders, cardMap, accent, onOpen, extra, selectedName, selectedNames, thumbnailOf, formatOf, variantMap, focusName }: {
  folders: DeckFolder<Deck>[];
  /** 🆕直前に開いていたフォルダ＝一覧へ戻ったとき、このフォルダを画面の中央へスクロールする（`useLastOpenedFolder`）。 */
  focusName?: string | null;
  /** 🆕サムネイルに別絵柄を選んだとき用の引き先（`_Variants.csv`）。 */
  variantMap?: Map<string, CardData>;
  /** 🆕指定するとフォルダの表紙にフォーマット別の件数（例「ディーバ 2・レガシー 1」）を出す。 */
  formatOf?: (deck: Deck) => DeckFormat;
  cardMap: Map<string, CardData>;
  accent: string;
  /** フォルダに設定したサムネイルのカード番号（無ければ先頭デッキのセンタールリグ）。 */
  thumbnailOf?: (folderName: string) => string | null | undefined;
  onOpen: (name: string) => void;
  /** 選択中として枠を強調するフォルダ（CPU のランダムモード）。 */
  selectedName?: string | null;
  /** 複数選べる一覧（CPU のランダム）で選択中のフォルダ＝枠を強調し、✓ を付ける。 */
  selectedNames?: string[];
  /** フォルダごとの追加ボタン（例：CPU のランダム選択）。 */
  extra?: (folder: DeckFolder<Deck>) => React.ReactNode;
}) {
  // 🆕2026-11-29（ユーザー要望「フォルダから一覧へ戻ると一番上に戻される」）＝一覧が出た時点で1回だけ、
  //   直前に開いていたフォルダを中央へ。window のスクロール（デッキ一覧）にも枠の中のスクロール（対戦のデッキ選択）にも効く。
  const [formatOrder] = useState(() => readBattleSettings().formatOrder);
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusName) return;
    const el = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-folder-name]') ?? [])].find(e => e.dataset.folderName === focusName);
    el?.scrollIntoView({ block: 'center' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={gridRef} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {folders.map(folder => {
        // 🆕「全員のルリグ」は擬似フォルダ＝特定のルリグの絵を出すと誤解を招くのでサイコロのままにする。
        const picked = !!selectedNames?.includes(folder.name);
        const isAll = folder.name === ALL_LRIG_FOLDER;
        const face = isAll ? undefined : folderFaceCard(folder, cardMap, thumbnailOf?.(folder.name), variantMap);
        return (
          <div key={folder.name} data-folder-name={folder.name} style={{ backgroundColor: '#b4b4b8', borderRadius: 6, border: picked || selectedName === folder.name ? `3px solid ${accent}` : '1px solid #888', minWidth: 0, display: 'flex', alignItems: 'center' }}>
            <button
              data-testid={`deck-folder-${folder.name}`}
              aria-pressed={selectedNames ? picked : undefined}
              onClick={() => onOpen(folder.name)}
              style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', background: 'none', border: 'none', cursor: 'pointer', color: '#ccc', textAlign: 'left' }}
            >
              <div style={{ width: 44, height: 62, flexShrink: 0, backgroundColor: '#1a1a2e', borderRadius: 4, overflow: 'hidden' }}>
                {face ? (
                  <img src={getGridImgUrl(face.ImgURL)} alt={face.CardName} style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.85, display: 'block' }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                ) : (
                  <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: isAll ? accent : '#444', fontSize: 26 }}>{isAll ? '🎲' : '📁'}</div>
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 'bold', color: '#111', overflowWrap: 'anywhere' }}>{picked ? '✓ ' : ''}{isAll ? `🎲 ${ALL_LRIG_FOLDER_JA}` : `📁 ${folder.name}`}</p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: '#333' }}>{folder.decks.length} デッキ</p>
                {formatOf && !isAll && (
                  <p data-testid={`deck-folder-formats-${folder.name}`} style={{ margin: '2px 0 0', fontSize: 10, color: '#000' }}>
                    {groupDecksByFormat(folder.decks, formatOf, formatOrder).map(g => `${DECK_FORMAT_JA[g.format]} ${g.decks.length}`).join('・')}
                  </p>
                )}
              </div>
            </button>
            {extra?.(folder)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 🆕**直前に開いていたフォルダ**（一覧へ戻ったときのスクロール先＝`DeckFolderGrid` の `focusName`）。
 * 開いているフォルダが変わるたびに覚え、閉じても（`null` になっても）残す。
 */
export function useLastOpenedFolder(openFolder: string | null): string | null {
  const [last, setLast] = useState<string | null>(openFolder);
  if (openFolder && openFolder !== last) setLast(openFolder);
  return last;
}

/** フォルダを開いているときの見出し（フォルダ一覧へ戻る）。 */
export function DeckFolderHeader({ name, count, accent, onBack, onEditThumbnail }: {
  name: string; count: number; accent: string; onBack: () => void;
  /** 指定するとフォルダのサムネイル設定ボタンを出す（自分のフォルダだけ＝デッキ一覧）。 */
  onEditThumbnail?: () => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
      <button data-testid="folder-back" onClick={onBack} style={{
        padding: '6px 12px', borderRadius: 6, border: '1px solid #333', backgroundColor: 'transparent', color: '#888', fontSize: 12, cursor: 'pointer',
      }}>← フォルダ一覧</button>
      <span style={{ color: accent, fontWeight: 'bold', fontSize: 15 }}>📁 {name}</span>
      <span style={{ color: '#666', fontSize: 12 }}>{count} デッキ</span>
      {onEditThumbnail && (
        <button data-testid="folder-thumbnail-edit" onClick={onEditThumbnail} style={{
          marginLeft: 'auto', padding: '6px 12px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: '#ccc', fontSize: 12, cursor: 'pointer',
        }}>🖼 サムネイル設定</button>
      )}
    </div>
  );
}

/**
 * 🆕**フォルダの中のフォーマット別の見出し**（2026-11-29 ユーザー要望＝ルリグフォルダの中でディーバなどの分類が分かるように）。
 * 見出し（ディーバ／レガシー／オールスター＋件数）を並べ、各見出しの下の中身（デッキの並び）は `renderGroup` が描く
 * （デッキ一覧は並べ替えの枠、マッチングは選択タイルと、呼び出し側で中身が違うため）。
 */
export function DeckFormatGroups({ decks, formatOf, accent, renderGroup }: {
  decks: Deck[];
  formatOf: (deck: Deck) => DeckFormat;
  accent: string;
  renderGroup: (format: DeckFormat, decks: Deck[]) => React.ReactNode;
}) {
  const [formatOrder] = useState(() => readBattleSettings().formatOrder);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {groupDecksByFormat(decks, formatOf, formatOrder).map(g => (
        <section key={g.format} data-testid={`deck-format-group-${g.format}`}>
          <h3 style={{ margin: '0 0 8px', fontSize: 13, color: accent, borderBottom: '1px solid #222', paddingBottom: 4 }}>
            {DECK_FORMAT_JA[g.format]}<span style={{ marginLeft: 8, fontSize: 11, color: '#666', fontWeight: 'normal' }}>{g.decks.length} デッキ</span>
          </h3>
          {renderGroup(g.format, g.decks)}
        </section>
      ))}
    </div>
  );
}

import { useMemo, useState } from 'react';
import type { CardData, Deck } from '../../types';
import { ALL_LRIG_FOLDER, ALL_LRIG_FOLDER_JA, decksInFolders, folderThumbnailOf, groupDecksByFolder, pickRandomDeck, toggleRandomFolder, withAllLrigFolder } from '../../utils/deckFolders';
import { DECK_FORMATS, DECK_FORMAT_JA, effectiveDeckFormat, type DeckFormat } from '../../utils/deckFormat';
import { DeckFolderGrid, DeckFolderHeader, DeckFormatGroups, useLastOpenedFolder } from './DeckFolderGrid';
import { DeckThumbnail } from './DeckThumbnail';
import { PackLimitLabel } from './PackLimitLabel';
import { deckUnusableReasons, isDeckUsable } from '../../utils/deckUsable';

/**
 * 🆕**CPU デッキの選択パネル**（2026-09-22・`MatchmakingScreen` の CPU デッキ選択から切り出し）。
 *
 * ■ なぜ共有部品か＝**CPU対戦と CPU観戦で同じ選び方**にする（ユーザー要望「普通の対戦と同じデッキ選択画面にしたい」）。
 *   2つ目の選択画面を書くと、片方にだけフォーマット絞り込みやランダムが入ってズレる。
 * ■ 形＝状態は `useCpuDeckPicker`（親が持つ＝「開始」ボタンや要約を親が描ける）、描画は `CpuDeckPickerBody`。
 * ⚠data-testid（`cpu-pick-mode-*` / `cpu-random-format-*` / `match-deck-*`）は実機ドライバが使う＝名前を変えない。
 *   1画面に2つ並べるときは `testIdPrefix` で区別する（既定は空＝CPU対戦と同じ名前）。
 */

export type CpuPickMode = 'pick' | 'random';

/** `cpuDecks`＝並べるデッキ。対戦に使用できないものは「デッキを選ぶ」に暗く出すだけで、選べず、ランダムの候補にも入らない。 */
export function useCpuDeckPicker(cpuDecks: Deck[], cardMap: Map<string, CardData>, variantNumIndex: Parameters<typeof effectiveDeckFormat>[2]) {
  // 🆕2026-11-29＝「デッキを選ぶ」はルリグタイプ別フォルダ1段（フォーマットはフォルダの中で分ける＝`DeckFormatGroups`）。
  const cpuFolders = useMemo(() => groupDecksByFolder(cpuDecks, cardMap), [cpuDecks, cardMap]);
  const validCpuDecks = useMemo(() => cpuDecks.filter(d => isDeckUsable(d, cardMap, variantNumIndex)), [cpuDecks, cardMap, variantNumIndex]);
  const formatOf = (d: Deck) => effectiveDeckFormat(d, cardMap, variantNumIndex);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const lastOpened = useLastOpenedFolder(openFolder);
  /** 決め方＝`pick`（デッキを選ぶ）／`random`（ルリグタイプを選んでその中からランダム）。 */
  const [mode, setMode] = useState<CpuPickMode>('pick');
  /** ランダム選出のルリグタイプ（複数可）。 */
  const [randomFolderNames, setRandomFolderNames] = useState<string[]>([]);
  const toggleFolder = (name: string) => setRandomFolderNames(prev => toggleRandomFolder(prev, name));
  /** ランダム選出のフォーマット絞り込み（複数可・空＝絞らない）。フォルダの選択とは**直交**する。 */
  const [randomFormats, setRandomFormats] = useState<DeckFormat[]>([]);
  const toggleFormat = (f: DeckFormat | 'all') => setRandomFormats(prev =>
    (f === 'all' ? [] : prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f]));
  /** 自分の使用デッキのフォーマットを最初の選択にする（同じフォーマットのまま戻って来たときは、選び直した内容を残す）。 */
  const [ownFormat, setOwnFormat] = useState<DeckFormat | null>(null);
  const startWithFormat = (f: DeckFormat) => { if (f !== ownFormat) { setOwnFormat(f); setRandomFormats([f]); } };
  const [deckId, setDeckId] = useState('');

  // フォーマットで絞った CPU デッキ → その中でルリグタイプ別フォルダ＋先頭に「全員のルリグ」。
  //   🔑**絞り込みが先**＝フォルダの件数がそのまま「この条件で引ける数」になる（0 なら開始させない）。
  const randomDecks = useMemo(
    () => (randomFormats.length === 0
      ? validCpuDecks
      : validCpuDecks.filter(d => randomFormats.includes(effectiveDeckFormat(d, cardMap, variantNumIndex)))),
    [validCpuDecks, randomFormats, cardMap, variantNumIndex],
  );
  const randomFolders = useMemo(
    () => withAllLrigFolder(groupDecksByFolder(randomDecks, cardMap), randomDecks),
    [randomDecks, cardMap],
  );
  const randomCandidates = decksInFolders(randomFolders, randomFolderNames);
  const pickedFolders = randomFolders.filter(f => randomFolderNames.includes(f.name)).map(f => (f.name === ALL_LRIG_FOLDER ? ALL_LRIG_FOLDER_JA : f.name));

  // 🔴**候補0のフォルダでは開始させない**＝引けずに空 id で走ると止まる。
  const canStart = mode === 'random' ? randomCandidates.length > 0 : !!deckId;
  /** 「開始」を押した時点で1つに決める（ランダムはここで引く＝デッキ名は見せない）。 */
  const resolve = (): Deck | undefined => (mode === 'random'
    ? pickRandomDeck(randomCandidates) ?? undefined
    : validCpuDecks.find(d => d.id === deckId));
  /** 選択の要約（ランダムは条件だけ・デッキ名は出さない）。 */
  const summary = mode === 'random'
    ? (pickedFolders.length > 0
      ? `🎲 ${randomFormats.length === 0 ? 'すべてのフォーマット' : DECK_FORMATS.filter(f => randomFormats.includes(f)).map(f => DECK_FORMAT_JA[f]).join('・')}／${pickedFolders.join('・')}／候補 ${randomCandidates.length} デッキ`
      : null)
    : (validCpuDecks.find(d => d.id === deckId)?.name ?? null);

  return {
    variantNumIndex, cpuFolders, formatOf, openFolder, setOpenFolder, lastOpened, mode, setMode,
    randomFolderNames, toggleFolder, randomFormats, toggleFormat, startWithFormat, randomDecks, randomFolders,
    deckId, setDeckId, canStart, resolve, summary,
  };
}

export type CpuDeckPickerState = ReturnType<typeof useCpuDeckPicker>;

/** デッキ1つのタイル（サムネイル＋名前）。対戦に使用できないデッキは暗く出し、押しても選べない。 */
export function DeckTile({ deck, isSelected, color, onClick, cardMap, variantNumIndex, myUserId, testId }: {
  deck: Deck; isSelected: boolean; color: string; onClick: () => void;
  cardMap: Map<string, CardData>; variantNumIndex: Map<string, string[]>; myUserId: string; testId?: string;
}) {
  const shared = !!deck.userId && deck.userId !== myUserId;
  const unusableReasons = deckUnusableReasons(deck, cardMap, variantNumIndex);
  const usable = unusableReasons.length === 0;
  return (
    <div
      data-testid={testId ?? `match-deck-${deck.name}`}
      aria-disabled={!usable}
      onClick={usable ? onClick : undefined}
      style={{
        cursor: usable ? 'pointer' : 'not-allowed', backgroundColor: '#111', borderRadius: 8, padding: 8,
        border: `2px solid ${isSelected ? color : '#222'}`,
      }}
    >
      {/* 🆕2026-11-29＝アシスト左右があるデッキは3枚（`DeckThumbnail`）。デッキ枚数の行は消した（ユーザー要望・「公開」の印だけ残す）。 */}
      <DeckThumbnail deck={deck} cardMap={cardMap} marginBottom={8} unusableReasons={unusableReasons} />
      <p style={{ fontSize: 12, fontWeight: 'bold', margin: 0, color: !usable ? '#777' : isSelected ? color : '#ccc', overflowWrap: 'anywhere' }}>{deck.name}</p>
      <PackLimitLabel packLimit={deck.packLimit} size={10} />
      {shared && <p style={{ fontSize: 10, color: '#555', margin: '2px 0 0' }}>公開</p>}
    </div>
  );
}

/** 「デッキを選ぶ／ルリグタイプからランダム」のタブ（見出しの下に置く）。 */
export function CpuDeckPickerTabs({ picker, accent = '#28a745' }: { picker: CpuDeckPickerState; accent?: string }) {
  const modeBtn = (mode: CpuPickMode, label: string) => (
    <button data-testid={`cpu-pick-mode-${mode}`} onClick={() => picker.setMode(mode)} style={{
      flex: 1, padding: '10px', border: 'none', borderBottom: `3px solid ${picker.mode === mode ? accent : 'transparent'}`,
      backgroundColor: 'transparent', color: picker.mode === mode ? accent : '#666', fontSize: 14, fontWeight: picker.mode === mode ? 'bold' : 'normal', cursor: 'pointer',
    }}>{label}</button>
  );
  return (
    <div style={{ display: 'flex' }}>
      {modeBtn('pick', 'デッキを選ぶ')}
      {modeBtn('random', 'ルリグタイプからランダム')}
    </div>
  );
}

/** 本体（スクロール領域の中身）。 */
export function CpuDeckPickerBody({ picker, cardMap, variantMap, folderThumbnails, myUserId, accent = '#28a745' }: {
  /** 🆕サムネイルに別絵柄を選んだとき用の引き先。 */
  variantMap?: Map<string, CardData>;
  picker: CpuDeckPickerState;
  cardMap: Map<string, CardData>;
  folderThumbnails: Record<string, string>;
  myUserId: string;
  accent?: string;
}) {
  const p = picker;
  if (p.cpuFolders.length === 0) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <p style={{ color: '#888', textAlign: 'center', maxWidth: 300, lineHeight: 1.6 }}>
          使用可能なCPUデッキがありません。<br />
          デッキ編成の「CPUデッキ」タブで、メインデッキ40枚・センタールリグを指定したデッキを作成してください。
        </p>
      </div>
    );
  }
  const cpuOpen = p.cpuFolders.find(f => f.name === p.openFolder);
  const selectedName = p.cpuFolders.find(f => f.decks.some(d => d.id === p.deckId))?.name ?? null;
  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
      {p.mode === 'random' ? (
        <>
          <p style={{ margin: '0 0 8px', fontSize: 12, color: '#888' }}>フォーマットとルリグタイプはどちらも複数選べます。対戦開始時にその条件のデッキからランダムで1つ使います（デッキ名は表示しません）。</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            {(['all', ...DECK_FORMATS] as const).map(f => {
              const on = f === 'all' ? p.randomFormats.length === 0 : p.randomFormats.includes(f);
              const label = f === 'all' ? 'すべて' : DECK_FORMAT_JA[f];
              return (
                <button key={f} data-testid={`cpu-random-format-${f}`} aria-pressed={on} onClick={() => p.toggleFormat(f)} style={{
                  padding: '6px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 12,
                  border: `1px solid ${on ? accent : '#333'}`,
                  backgroundColor: on ? '#123d20' : 'transparent', color: on ? '#4ade80' : '#888',
                  fontWeight: on ? 'bold' : 'normal',
                }}>{on ? '✓ ' : ''}{label}</button>
              );
            })}
          </div>
          {p.randomDecks.length === 0 ? (
            <p style={{ color: '#888', fontSize: 13 }}>このフォーマットの CPU デッキがありません。</p>
          ) : (
            <DeckFolderGrid folders={p.randomFolders} cardMap={cardMap} accent={accent} onOpen={p.toggleFolder} formatOf={p.formatOf} selectedNames={p.randomFolderNames}
              variantMap={variantMap} thumbnailOf={name => folderThumbnailOf(folderThumbnails, 'cpu', name)} />
          )}
        </>
      ) : !cpuOpen ? (
        <DeckFolderGrid folders={p.cpuFolders} cardMap={cardMap} accent={accent} onOpen={p.setOpenFolder} formatOf={p.formatOf}
          variantMap={variantMap} thumbnailOf={name => folderThumbnailOf(folderThumbnails, 'cpu', name)} selectedName={selectedName} focusName={p.lastOpened} />
      ) : (
        <>
          <DeckFolderHeader name={cpuOpen.name} count={cpuOpen.decks.length} accent={accent} onBack={() => p.setOpenFolder(null)} />
          <DeckFormatGroups decks={cpuOpen.decks} formatOf={p.formatOf} accent={accent} renderGroup={(_, groupDecks) => (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
              {groupDecks.map(deck => (
                <DeckTile key={deck.id} deck={deck} isSelected={p.deckId === deck.id} color={accent}
                  onClick={() => p.setDeckId(deck.id)} cardMap={cardMap} variantNumIndex={p.variantNumIndex} myUserId={myUserId} />
              ))}
            </div>
          )} />
        </>
      )}
    </div>
  );
}

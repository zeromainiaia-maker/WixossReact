import type { CardData, Deck } from '../types';
import { randomInt } from '../engine/rng';
import { DECK_FORMATS, type DeckFormat } from './deckFormat';
import { DECK_FOLDER_ORDER } from './deckFolderOrder';
import { DEFAULT_FOLDER_THUMBNAILS } from './deckFolderThumbnails';
import notImplementedCards from '../data/notImplementedCards.json';
import deferredLowResCards from '../data/deferredLowResCards.json';
import erratumArtCards from '../data/erratumArtCards.json';

// カードデータに無い番号（実装しないカード・画像の大きさで見送ったカード・エラッタカード）＝表紙に選ばれていても使わない
const UNAVAILABLE_NUMS = new Set([...notImplementedCards, ...deferredLowResCards, ...erratumArtCards].map(c => c.num));

/**
 * 🆕**デッキのフォルダ分け（センタールリグのルリグタイプ別）とデッキの種類**（2026-09-17 ユーザー決定）。
 *
 * - **フォルダはセンタールリグのルリグタイプで自動に決まる**（手で作る・名前を付けるフォルダではない）。
 *   🔑センターは「デッキ編成で指定した Lv0」（`utils/deckLrigSetup.ts`）＝指定が無いデッキは「未設定」。
 * - **複合タイプ（`花代/ユヅキ`）は複合名のフォルダ1つ**（両方のフォルダに出さない＝ユーザー決定）。
 * - **デッキの種類**＝`player`（自分が対戦で使う）／`cpu`（CPU が使う）。**混ぜない**。
 *   CPU デッキも全プレイヤーが自分用に作れる。リリース時は管理者の CPU デッキを全員に公開する
 *   （DB の行ポリシーで足す＝クライアントは `deck_kind=cpu` を引くだけで、見える行が増える）。
 */
export type DeckKind = 'player' | 'cpu';

export const DECK_KIND_JA: Record<DeckKind, string> = { player: '自分のデッキ', cpu: 'CPUデッキ' };

/** センター未指定（またはカードが見つからない）デッキのフォルダ名。 */
export const UNSET_FOLDER = '未設定';

/**
 * 🆕**「全員のルリグからランダム」を表す擬似フォルダ**（2026-09-20 ユーザー要望）。
 * 🔑**実在のルリグタイプと衝突しない名前にする**＝`CardClass` に `__` は出ない。
 * ⚠**中身は「絞り込み後の全デッキ」**＝フォルダ分けの結果ではないので `groupDecksByFolder` には入れない
 *   （入れると同じデッキが2つのフォルダに出て件数が二重になる）。
 */
export const ALL_LRIG_FOLDER = '__all__';
export const ALL_LRIG_FOLDER_JA = '全員のルリグ';

/** ランダム選出用＝先頭に「全員のルリグ」を足したフォルダ一覧。 */
export function withAllLrigFolder<T>(folders: DeckFolder<T>[], allDecks: T[]): DeckFolder<T>[] {
  return [{ name: ALL_LRIG_FOLDER, decks: allDecks }, ...folders];
}

export const deckKindOf = (deck: Pick<Deck, 'kind'>): DeckKind => (deck.kind === 'cpu' ? 'cpu' : 'player');

/** デッキのフォルダ名＝センタールリグのルリグタイプ（`CardClass`）。複合タイプは `/` で正規化した複合名のまま。 */
export function deckFolderOf(deck: Pick<Deck, 'centerLrig'>, cardMap: Map<string, CardData>): string {
  const center = deck.centerLrig ? cardMap.get(deck.centerLrig) : undefined;
  const types = (center?.CardClass ?? '').split(/[/／]/).map(s => s.trim()).filter(Boolean);
  return types.length > 0 ? types.join('/') : UNSET_FOLDER;
}

export interface DeckFolder<T> {
  name: string;
  decks: T[];
}

/**
 * フォルダごとにまとめる。フォルダは `compareDeckFolders` の順（指定の並び → 五十音順 → 「未設定」）、フォルダ内は元の並び（`sort_order`）を保つ。
 */
export function groupDecksByFolder<T extends Pick<Deck, 'centerLrig'>>(
  decks: T[],
  cardMap: Map<string, CardData>,
): DeckFolder<T>[] {
  const byName = new Map<string, T[]>();
  for (const d of decks) {
    const name = deckFolderOf(d, cardMap);
    const list = byName.get(name) ?? [];
    list.push(d);
    byName.set(name, list);
  }
  return [...byName.entries()]
    .sort(([a], [b]) => compareDeckFolders(a, b))
    .map(([name, list]) => ({ name, decks: list }));
}

/**
 * 🆕**まだデッキの無いルリグのフォルダも空で足す**（2026-11-29 ユーザー要望＝「CPUデッキでまだ作ってないルリグのフォルダも作っておいて」）。
 * 足すのは `DECK_FOLDER_ORDER` に載っているルリグタイプ（「未設定」は除く）。並びは `compareDeckFolders`。
 * ⚠デッキ一覧の CPU デッキだけで使う＝対戦のデッキ選択に空のフォルダは出さない。
 */
export function withEmptyLrigFolders<T>(folders: DeckFolder<T>[]): DeckFolder<T>[] {
  const have = new Set(folders.map(f => f.name));
  const empty = DECK_FOLDER_ORDER.filter(n => n !== UNSET_FOLDER && !have.has(n)).map(name => ({ name, decks: [] as T[] }));
  return [...folders, ...empty].sort((a, b) => compareDeckFolders(a.name, b.name));
}

/**
 * 🆕**フォルダの並び**（2026-11-29 ユーザー指定）＝`DECK_FOLDER_ORDER` の順 → 載っていないフォルダは五十音順 → 「未設定」は最後。
 */
export function compareDeckFolders(a: string, b: string): number {
  const rank = (name: string) => {
    if (name === UNSET_FOLDER) return Number.POSITIVE_INFINITY;
    const i = DECK_FOLDER_ORDER.indexOf(name);
    return i >= 0 ? i : DECK_FOLDER_ORDER.length;
  };
  return rank(a) - rank(b) || a.localeCompare(b, 'ja');
}

/**
 * 🆕**フォルダの中をフォーマット（ディーバ／レガシー／オールスター）で分ける**（2026-11-29 ユーザー要望
 * ＝「フォーマットで同じルリグが別の枠に分かれてデッキ選択画面が長い。分類をやめ、ルリグフォルダの中で分かるように」）。
 * 🔑旧（2026-10-21）はフォーマットの枠 → ルリグフォルダの2段だった＝同じルリグのフォルダが枠の数だけ並んでいた。
 *   いまはルリグフォルダ1段（`groupDecksByFolder`）→ 開いた中でこの関数が分ける。
 * 並びは `order`（ゲーム設定の並び順・省略時は `DECK_FORMATS`）の順・デッキが無いフォーマットは出さない・中は元の並び（`sort_order`）を保つ。
 * フォーマットは呼び出し側が渡す（`effectiveDeckFormat` は再録の索引が要るため）。
 */
export interface DeckFormatGroup<T> {
  format: DeckFormat;
  decks: T[];
}

export function groupDecksByFormat<T>(decks: T[], formatOf: (deck: T) => DeckFormat, order: readonly DeckFormat[] = DECK_FORMATS): DeckFormatGroup<T>[] {
  return order
    .map(format => ({ format, decks: decks.filter(d => formatOf(d) === format) }))
    .filter(g => g.decks.length > 0);
}

/**
 * フォルダ内の並べ替えを、全体の並び（`sort_order` の連番）へ書き戻す。
 * 🔑**他のフォルダ・他の種類のデッキの相対順は動かさない**＝このフォルダが占めていた位置に、新しい順で詰め直す。
 */
export function applyFolderReorder<T extends { id: string }>(all: T[], reorderedInFolder: T[]): T[] {
  const ids = new Set(reorderedInFolder.map(d => d.id));
  const queue = [...reorderedInFolder];
  return all.map(d => (ids.has(d.id) ? queue.shift()! : d));
}

/** ランダム選出のルリグタイプの選択を切り替える（複数可）。「全員のルリグ」と個別のタイプは同時に選べない。 */
export function toggleRandomFolder(selected: string[], name: string): string[] {
  if (selected.includes(name)) return selected.filter(n => n !== name);
  return name === ALL_LRIG_FOLDER ? [name] : [...selected.filter(n => n !== ALL_LRIG_FOLDER), name];
}

/** 選んだフォルダ（複数可）に入っているデッキ全部。 */
export const decksInFolders = <T,>(folders: DeckFolder<T>[], names: string[]): T[] =>
  folders.filter(f => names.includes(f.name)).flatMap(f => f.decks);

/** ランダムモード＝候補から1つ選ぶ（乱数は `engine/rng` の seam を通す）。候補が空なら null。 */
export function pickRandomDeck<T>(candidates: T[]): T | null {
  return candidates.length > 0 ? candidates[randomInt(candidates.length)] : null;
}

/**
 * 🆕フォルダのサムネイル設定のキー（`deck_folders` テーブルの `(deck_kind, folder_name)`＝持ち主は行ポリシーで本人に絞る）。
 */
export const folderThumbKey = (kind: DeckKind, folderName: string): string => `${kind}|${folderName}`;

/**
 * フォルダの表紙にするカード＝**設定したサムネイル**（カードが見つかるとき）→ 無ければ先頭デッキのセンタールリグ → デッキのサムネイル。
 */
export function folderFaceCard(
  folder: DeckFolder<Pick<Deck, 'centerLrig' | 'thumbnailCardNum'>>,
  cardMap: Map<string, CardData>,
  thumbnailCardNum?: string | null,
  /** 🆕サムネイルに別絵柄（`_Variants.csv`）を選んだとき用の引き先。 */
  variantMap?: Map<string, CardData>,
): CardData | undefined {
  const chosen = thumbnailCardNum ? cardMap.get(thumbnailCardNum) ?? variantMap?.get(thumbnailCardNum) : undefined;
  if (chosen) return chosen;
  return folder.decks.map(d => cardMap.get(d.centerLrig ?? '') ?? cardMap.get(d.thumbnailCardNum ?? '')).find(Boolean);
}

/**
 * フォルダの色＝表紙のカードの色 → デッキのセンタールリグの色 → 表紙と同じ名前の本体カードの色。
 * 別絵柄・再録（`_Variants.csv`）は色を持たないので、それが表紙でデッキが1つも無いフォルダは最後の1つで決まる。
 */
export function folderColorOf(
  face: CardData | undefined, folder: DeckFolder<Pick<Deck, 'centerLrig'>>, cardMap: Map<string, CardData>,
): string | undefined {
  const color = face?.Color || folder.decks.map(d => cardMap.get(d.centerLrig ?? '')?.Color).find(Boolean);
  if (color || !face) return color;
  for (const c of cardMap.values()) if (c.CardName === face.CardName && c.Color) return c.Color;
  return undefined;
}

/**
 * 🆕**フォルダの表紙に使うカード番号**（2026-11-29）＝各自の設定 → 全員共通の初期値（`DEFAULT_FOLDER_THUMBNAILS`）。
 * どちらも無ければ undefined（`folderFaceCard` が先頭デッキのセンタールリグにする）。
 */
export function folderThumbnailOf(thumbnails: Record<string, string>, kind: DeckKind, folderName: string): string | undefined {
  // 🆕2026-12-02＝各自の設定がカードデータから外したカード（例 WDK16-07《美兎＆楓＆凛　レベル０》）なら初期値へ戻す
  const own = thumbnails[folderThumbKey(kind, folderName)];
  return (own && !UNAVAILABLE_NUMS.has(own) ? own : undefined) ?? DEFAULT_FOLDER_THUMBNAILS[folderName];
}

/**
 * 🆕**フォルダのサムネイル候補＝そのルリグタイプのルリグ・アシストルリグ全部**（2026-11-29 ユーザー要望）。
 * 同じカード名の別絵柄（`_Variants.csv`）も本体の直後に並べる。複合タイプのフォルダ（`A/B`）はどちらかのタイプを持つカード。
 * ルリグタイプで引けないフォルダ（「未設定」など）は、従来どおりフォルダのデッキに入っているカード。
 */
export function folderLrigTypeCards(
  folder: DeckFolder<Pick<Deck, 'mainDeck' | 'lrigDeck'>>,
  cards: CardData[],
  variantCards: CardData[],
  cardMap: Map<string, CardData>,
): CardData[] {
  const want = new Set(folder.name.split('/'));
  const byName = new Map<string, CardData[]>();
  for (const v of variantCards) byName.set(v.CardName, [...(byName.get(v.CardName) ?? []), v]);
  const out: CardData[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    if (c.Type !== 'ルリグ' && c.Type !== 'アシストルリグ') continue;
    if (!(c.CardClass ?? '').split(/[/／]/).some(t => want.has(t.trim()))) continue;
    for (const x of [c, ...(byName.get(c.CardName) ?? [])]) {
      if (seen.has(x.CardNum)) continue;
      seen.add(x.CardNum);
      out.push(x);
    }
  }
  return out.length > 0 ? out : folderThumbnailCandidates(folder, cardMap);
}

/** フォルダのサムネイル候補＝そのフォルダのデッキに入っているカード（重複なし・デッキ順）。 */
export function folderThumbnailCandidates(
  folder: DeckFolder<Pick<Deck, 'mainDeck' | 'lrigDeck'>>,
  cardMap: Map<string, CardData>,
): CardData[] {
  const nums = [...new Set(folder.decks.flatMap(d => [...d.lrigDeck, ...d.mainDeck]))];
  return nums.map(n => cardMap.get(n)).filter((c): c is CardData => !!c);
}

/**
 * デッキを別の種類（自分のデッキ ⇄ CPU デッキ）へコピーするときの名前（2026-10-02 ユーザー要望）＝`<名前>コピー`。
 * 🔑デッキの名前は重なってよい＝番号は付けない（2026-12-27 ユーザー決定。作る・名前を変える・コピー・DL の全部）。
 */
export const copyDeckName = (baseName: string): string => `${baseName}コピー`;

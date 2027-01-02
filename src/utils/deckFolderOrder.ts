import data from '../data/deckFolderOrder.json';

/**
 * 🆕**デッキフォルダの並び順**（2026-11-29 ユーザー指定＝全員に同じ順）。
 * デッキ一覧・対戦のデッキ選択・CPU デッキ選択のフォルダ（センタールリグのルリグタイプ）を**この配列の順**に並べる
 * （並べるのは `deckFolders.ts` の `compareDeckFolders`）。
 * 🔑正本は `docs/lists/deck_folder_order.txt`（2027-01-02・ユーザーが手で並べ替える）→ `node scripts/cards/genDeckFolderOrder.mjs` で JSON を作る。
 * - ここに無いフォルダは、書いた分の後ろ・「未設定」の前に五十音順で並ぶ。「未設定」は常に最後。
 * 🔴新しいパックでセンターに置けるルリグのタイプが増えたら golden が落ちる＝上のスクリプトが末尾へ足す（位置はユーザーに確認）。
 */
export const DECK_FOLDER_ORDER: readonly string[] = [...data.order, '未設定'];

/**
 * 🆕**フォルダを作らないルリグタイプ**（2026-11-29 ユーザー指定）＝レベル0の「ルリグ」はあるが、
 * それはアシストルリグの系統（チーム名）でセンタールリグが存在しない。正本は JSON の `nonCenter`。
 * golden の「センターに置けるタイプが全部 `DECK_FOLDER_ORDER` に載っている」検査からも外す。
 */
export const NON_CENTER_LRIG_TYPES: readonly string[] = data.nonCenter;

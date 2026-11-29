/**
 * 🆕**デッキフォルダのサムネイルの初期値（全員共通）**（2026-11-29 ユーザー要望
 * ＝「すべての人に初期値として設定したい。設定し終わったら連絡する」）。
 *
 * キー＝フォルダ名（センタールリグのルリグタイプ・`DECK_FOLDER_ORDER` と同じ表記）→ 値＝表紙にするカード番号
 * （別絵柄 `_Variants.csv` の番号も可）。
 * 表紙の決まり方＝**各自の設定（`deck_folders`）→ この初期値 → 先頭デッキのセンタールリグ**（`folderThumbnailOf`）。
 * 🔑ユーザーが自分のアカウントの「🖼 サムネイル設定」で選び終えたら、その `deck_folders` の行をここへ写す。
 */
export const DEFAULT_FOLDER_THUMBNAILS: Readonly<Record<string, string>> = {
};

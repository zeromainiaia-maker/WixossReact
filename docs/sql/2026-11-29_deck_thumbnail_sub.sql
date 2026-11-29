-- デッキのサムネイルの左下・右下のカードの列を足す（2026-11-29 ユーザー要望
-- 「全部のデッキで3枚（中央＋左下＋右下）のサムネイルを設定できるように・アシストがあっても変えられるように・1枚や2枚も」）。
-- 🔴**この列が無いと `handleUpdateDeck` の UPDATE が丸ごと失敗し、デッキの保存が静かに効かなくなる**
--    ⇒ **デプロイより先に流す。**
-- 値の意味（`src/screens/deck/DeckThumbnail.tsx` の `deckThumbnailCards`）：
--   NULL＝自動（アシスト左右があればその最上位・無ければ出さない）／'-'＝出さない／カード番号＝そのカード。
-- ⚠既存行は NULL のまま＝自動＝今の表示と同じ。**バックフィルは不要。**
alter table public.decks
  add column if not exists thumbnail_sub_l text,
  add column if not exists thumbnail_sub_r text;

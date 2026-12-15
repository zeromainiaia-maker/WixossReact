-- 2026-12-15 デッキフォーマットに「キー＋レガシー」（'keylegacy'）と「ディーバ＋キー」（'divakey'）を足す（ユーザー決定）。
-- 判定の正本は src/utils/deckFormat.ts（FORMAT_POOLS＝2つのプールの和）。
-- 制約が 'diva' / 'legacy' / 'key' / 'allstar' だけを許していたので、新しいフォーマットを選んで保存すると弾かれる。
alter table public.decks drop constraint if exists decks_deck_format_check;
alter table public.decks add constraint decks_deck_format_check
  check (deck_format is null or deck_format = any (array['diva'::text, 'legacy'::text, 'key'::text, 'keylegacy'::text, 'divakey'::text, 'allstar'::text]));

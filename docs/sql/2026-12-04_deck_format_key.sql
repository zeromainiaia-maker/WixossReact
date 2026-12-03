-- 2026-12-04 デッキフォーマットに「キー」（'key'）を足す（ユーザー決定）。
-- 判定の正本は src/utils/deckFormat.ts（キー＝WXK / WDK / PR-K / SPK と WX22-006）。
-- 制約が 'diva' / 'legacy' / 'allstar' だけを許していたので、キーを選んで保存すると弾かれる。
alter table public.decks drop constraint if exists decks_deck_format_check;
alter table public.decks add constraint decks_deck_format_check
  check (deck_format is null or deck_format = any (array['diva'::text, 'legacy'::text, 'key'::text, 'allstar'::text]));

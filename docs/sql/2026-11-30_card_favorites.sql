-- カードのお気に入り（★／♡）（2026-11-30・ユーザー依頼）
-- 🔑1行＝「誰が・どのカードに・どのマークを付けたか」。マークは2種類で別々に付け外しする（star＝★／heart＝♡）。
-- 🔑本人の行だけ読める・足せる・消せる（更新は無い＝付け外しは insert / delete）。
-- ⚠card_num は本体のカード番号（デッキに入る番号）。別絵柄（_Variants.csv）の番号は入れない。
-- 読み書きは src/utils/cardFavorites.ts と App.tsx（useCardFavorites）だけ。

create table if not exists public.card_favorites (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  card_num   text        not null,
  mark       text        not null check (mark in ('star', 'heart')),
  created_at timestamptz not null default now(),
  primary key (user_id, card_num, mark)
);

alter table public.card_favorites enable row level security;

drop policy if exists "card_favorites select own" on public.card_favorites;
drop policy if exists "card_favorites insert own" on public.card_favorites;
drop policy if exists "card_favorites delete own" on public.card_favorites;
create policy "card_favorites select own" on public.card_favorites
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "card_favorites insert own" on public.card_favorites
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "card_favorites delete own" on public.card_favorites
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.card_favorites from anon;
grant select, insert, delete on public.card_favorites to authenticated;

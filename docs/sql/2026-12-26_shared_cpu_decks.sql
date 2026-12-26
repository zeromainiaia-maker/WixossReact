-- CPUデッキのアップロード／「CPUデッキDL」（2026-12-26・ユーザー依頼）
-- 🔑公開したデッキは `decks` とは別の写し＝元のデッキを直しても消しても、公開した中身は変わらない。
-- 🔑同じデッキをもう一度アップロードすると、その1行を置き換える（user_id, source_deck_id が一意）。
-- 🔑ログインした全員が読める。足す・置き換える・消すのは本人の行だけ。製作者の名前と時刻はトリガーが入れる（クライアントの値は使わない）。
-- ⚠強さのテスト（「テスト用タマ」に3戦2勝）はブラウザの中で計算する＝データベースは勝敗を確かめていない。
-- 読み書きは src/utils/sharedCpuDecks.ts だけ。

create table if not exists public.shared_cpu_decks (
  id                 uuid        primary key default gen_random_uuid(),
  user_id            uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  source_deck_id     text        not null,
  author_name        text        not null default '',
  name               text        not null check (char_length(name) between 1 and 200),
  main_deck          jsonb       not null check (jsonb_typeof(main_deck) = 'array' and jsonb_array_length(main_deck) = 40),
  lrig_deck          jsonb       not null check (jsonb_typeof(lrig_deck) = 'array' and jsonb_array_length(lrig_deck) between 1 and 40),
  center_lrig        text        not null,
  assist_lrig_l      text,
  assist_lrig_r      text,
  thumbnail_card_num text,
  thumbnail_sub_l    text,
  thumbnail_sub_r    text,
  art_overrides      jsonb       not null default '{}'::jsonb,
  deck_format        text,
  cpu_plan           jsonb,
  updated_at         timestamptz not null default now(),
  unique (user_id, source_deck_id),
  check (pg_column_size(art_overrides) < 20000 and coalesce(pg_column_size(cpu_plan), 0) < 100000)
);

create or replace function public.shared_cpu_decks_fill()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  new.author_name := left(coalesce(nullif(trim(auth.jwt() -> 'user_metadata' ->> 'username'), ''), 'プレイヤー'), 40);
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists shared_cpu_decks_fill on public.shared_cpu_decks;
create trigger shared_cpu_decks_fill before insert or update on public.shared_cpu_decks
  for each row execute function public.shared_cpu_decks_fill();

alter table public.shared_cpu_decks enable row level security;
drop policy if exists "shared_cpu_decks select all" on public.shared_cpu_decks;
drop policy if exists "shared_cpu_decks insert own" on public.shared_cpu_decks;
drop policy if exists "shared_cpu_decks update own" on public.shared_cpu_decks;
drop policy if exists "shared_cpu_decks delete own" on public.shared_cpu_decks;
create policy "shared_cpu_decks select all" on public.shared_cpu_decks
  for select to authenticated using (true);
create policy "shared_cpu_decks insert own" on public.shared_cpu_decks
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "shared_cpu_decks update own" on public.shared_cpu_decks
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "shared_cpu_decks delete own" on public.shared_cpu_decks
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.shared_cpu_decks from anon, authenticated;
grant select, insert, update, delete on public.shared_cpu_decks to authenticated;

-- テストの相手＝カルカドールの CPU デッキ「テスト用タマ」の今の中身。
-- `decks` は本人の行しか読めないので、この1つだけを関数で返す（デッキ一覧や CPU 対戦の一覧には出ない）。
create or replace function public.cpu_upload_opponent()
returns setof public.decks language sql stable security definer set search_path to 'public' as $$
  select * from decks
  where user_id = '98803b55-5f99-4282-a160-7ba2e24edae6' and deck_kind = 'cpu' and name = 'テスト用タマ'
  order by created_at
  limit 1;
$$;
revoke all on function public.cpu_upload_opponent() from public, anon;
grant execute on function public.cpu_upload_opponent() to authenticated;

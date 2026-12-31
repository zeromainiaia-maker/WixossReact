-- 2026-12-31 デッキ制限（パック制限）＝「WX05まで」のように使えるカードを登場順で区切る（ユーザー要望）。
-- null＝制限なし。選べる値の正本は docs/pack_limit_order.txt（区切りを足すたびに DB を直さなくてよいよう、値は列挙しない）。
-- 列を足すだけ＝既存のデッキは全部「制限なし」のまま。読み書きは src/utils/deckRow.ts・src/App.tsx・src/utils/sharedCpuDecks.ts。
alter table public.decks add column if not exists pack_limit text check (pack_limit is null or char_length(pack_limit) between 1 and 40);
alter table public.shared_cpu_decks add column if not exists pack_limit text check (pack_limit is null or char_length(pack_limit) between 1 and 40);
-- オンライン対戦の部屋＝作った人の使用デッキの制限と、相手が使えるデッキの制限（どちらも null＝制限なし）。
alter table public.rooms
  add column if not exists host_pack_limit text check (host_pack_limit is null or char_length(host_pack_limit) between 1 and 40),
  add column if not exists guest_pack_limit text check (guest_pack_limit is null or char_length(guest_pack_limit) between 1 and 40);

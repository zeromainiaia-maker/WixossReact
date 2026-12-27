-- カルカドールの CPU デッキを、ほかの全アカウントの CPU デッキと「CPUデッキDL」（shared_cpu_decks）へ追加する（2026-12-27・ユーザー依頼・本番へ適用済み）。
-- 🔑足すだけ＝既存のデッキは変えない。もう一度流しても、名前と中身が同じ CPU デッキがあるアカウントには足さない／公開済みのデッキは置き換え。
-- 🔑公開分の製作者名はトリガーが JWT から入れるので、カルカドールの名前をこのトランザクションの間だけ設定する。
-- 🔑公開分の id は sort_order の順（画面の並びは updated_at → id）。
do $$
declare
  src_id constant uuid := '98803b55-5f99-4282-a160-7ba2e24edae6';
  n_src int; n_users int; n_missing int; n_shared int;
begin
  select count(*) into n_src from public.decks where user_id = src_id and deck_kind = 'cpu';

  insert into public.decks (user_id, name, main_deck, lrig_deck, sort_order, deck_kind, thumbnail_card_num, thumbnail_sub_l, thumbnail_sub_r,
                            art_overrides, center_lrig, assist_lrig_l, assist_lrig_r, deck_format, cpu_plan)
  select u.id, s.name, s.main_deck, s.lrig_deck,
         coalesce((select max(d.sort_order) from public.decks d where d.user_id = u.id), -1)
           + row_number() over (partition by u.id order by s.sort_order, s.created_at, s.id),
         'cpu', s.thumbnail_card_num, s.thumbnail_sub_l, s.thumbnail_sub_r,
         s.art_overrides, s.center_lrig, s.assist_lrig_l, s.assist_lrig_r, s.deck_format, s.cpu_plan
  from auth.users u cross join public.decks s
  where u.id <> src_id and s.user_id = src_id and s.deck_kind = 'cpu'
    and not exists (select 1 from public.decks d where d.user_id = u.id and d.deck_kind = 'cpu'
                    and d.name = s.name and d.main_deck = s.main_deck and d.lrig_deck = s.lrig_deck);

  perform set_config('request.jwt.claims', json_build_object('sub', src_id, 'user_metadata', json_build_object('username',
    (select raw_user_meta_data ->> 'username' from auth.users where id = src_id)))::text, true);
  insert into public.shared_cpu_decks (id, user_id, source_deck_id, name, main_deck, lrig_deck, center_lrig, assist_lrig_l, assist_lrig_r,
                                       thumbnail_card_num, thumbnail_sub_l, thumbnail_sub_r, art_overrides, deck_format, cpu_plan)
  select (lpad(to_hex(row_number() over (order by s.sort_order, s.created_at, s.id)), 8, '0') || substr(gen_random_uuid()::text, 9))::uuid,
         src_id, s.id, s.name, s.main_deck, s.lrig_deck, s.center_lrig, s.assist_lrig_l, s.assist_lrig_r,
         s.thumbnail_card_num, s.thumbnail_sub_l, s.thumbnail_sub_r, s.art_overrides, s.deck_format, s.cpu_plan
  from public.decks s where s.user_id = src_id and s.deck_kind = 'cpu'
  on conflict (user_id, source_deck_id) do update set
    name = excluded.name, main_deck = excluded.main_deck, lrig_deck = excluded.lrig_deck, center_lrig = excluded.center_lrig,
    assist_lrig_l = excluded.assist_lrig_l, assist_lrig_r = excluded.assist_lrig_r, thumbnail_card_num = excluded.thumbnail_card_num,
    thumbnail_sub_l = excluded.thumbnail_sub_l, thumbnail_sub_r = excluded.thumbnail_sub_r, art_overrides = excluded.art_overrides,
    deck_format = excluded.deck_format, cpu_plan = excluded.cpu_plan;

  -- 1件でも足りなければ全部取り消す。
  select count(*) into n_users from auth.users where id <> src_id;
  select count(*) into n_missing from auth.users u cross join public.decks s
  where u.id <> src_id and s.user_id = src_id and s.deck_kind = 'cpu'
    and not exists (select 1 from public.decks d where d.user_id = u.id and d.deck_kind = 'cpu'
                    and d.name = s.name and d.main_deck = s.main_deck and d.lrig_deck = s.lrig_deck);
  select count(*) into n_shared from public.shared_cpu_decks x join public.decks s on s.id = x.source_deck_id
  where x.user_id = src_id and s.user_id = src_id and s.deck_kind = 'cpu';
  if n_src = 0 or n_missing <> 0 or n_shared <> n_src then
    raise exception 'src=% users=% missing=% shared=%', n_src, n_users, n_missing, n_shared;
  end if;
end $$;

-- フォルダの表紙（CPU デッキのフォルダだけ）も全アカウントへ写す（2026-12-27・ユーザー依頼・本番へ適用済み）。自分で設定した表紙がある人のものは変えない。
insert into public.deck_folders (user_id, deck_kind, folder_name, thumbnail_card_num)
select u.id, f.deck_kind, f.folder_name, f.thumbnail_card_num
from auth.users u cross join public.deck_folders f
where f.user_id = '98803b55-5f99-4282-a160-7ba2e24edae6' and f.deck_kind = 'cpu' and u.id <> f.user_id
on conflict (user_id, deck_kind, folder_name) do nothing;

-- カルカドールの CPU デッキのうち構築済みデッキ（名前が「構築済」で始まる71個）を、ほかの全アカウントの CPU デッキへ追加する（2026-12-30・ユーザー依頼）。
-- 🔑足すだけ＝既存のデッキは変えない。名前と中身が同じ CPU デッキがあるアカウントには足さない（もう一度流しても増えない）。
-- 「CPUデッキDL」（shared_cpu_decks）には足していない。
do $$
declare
  src_id constant uuid := '98803b55-5f99-4282-a160-7ba2e24edae6';
  n_src int; n_users int; n_added int; n_missing int;
begin
  select count(*) into n_src from public.decks where user_id = src_id and deck_kind = 'cpu' and name like '構築済%';

  insert into public.decks (user_id, name, main_deck, lrig_deck, sort_order, deck_kind, thumbnail_card_num, thumbnail_sub_l, thumbnail_sub_r,
                            art_overrides, center_lrig, assist_lrig_l, assist_lrig_r, deck_format, cpu_plan)
  select u.id, s.name, s.main_deck, s.lrig_deck,
         coalesce((select max(d.sort_order) from public.decks d where d.user_id = u.id), -1)
           + row_number() over (partition by u.id order by s.sort_order, s.created_at, s.id),
         'cpu', s.thumbnail_card_num, s.thumbnail_sub_l, s.thumbnail_sub_r,
         s.art_overrides, s.center_lrig, s.assist_lrig_l, s.assist_lrig_r, s.deck_format, s.cpu_plan
  from auth.users u cross join public.decks s
  where u.id <> src_id and s.user_id = src_id and s.deck_kind = 'cpu' and s.name like '構築済%'
    and not exists (select 1 from public.decks d where d.user_id = u.id and d.deck_kind = 'cpu'
                    and d.name = s.name and d.main_deck = s.main_deck and d.lrig_deck = s.lrig_deck);
  get diagnostics n_added = row_count;

  -- 下見（71個・9アカウント・477行）と違えば全部取り消す。
  select count(*) into n_users from auth.users where id <> src_id;
  select count(*) into n_missing from auth.users u cross join public.decks s
  where u.id <> src_id and s.user_id = src_id and s.deck_kind = 'cpu' and s.name like '構築済%'
    and not exists (select 1 from public.decks d where d.user_id = u.id and d.deck_kind = 'cpu'
                    and d.name = s.name and d.main_deck = s.main_deck and d.lrig_deck = s.lrig_deck);
  if n_src <> 71 or n_users <> 9 or n_added <> 477 or n_missing <> 0 then
    raise exception 'src=% users=% added=% missing=%', n_src, n_users, n_added, n_missing;
  end if;
end $$;

-- オープンマッチ（2026-12-22 ユーザー要望）＝対戦待ちの部屋を対戦モード選択に並べ、タッチで対戦する。
-- 既存の部屋（プライベートマッチ・CPU対戦・デバッグ対戦）は is_open=false のまま＝何も変わらない。列の追加だけで既存データは書き換えない。
-- 🔑作った人がアプリを閉じても部屋の行は残る ⇒ 待っている間は画面が touch_open_room を呼び続け、
--   止まって 150 秒たった部屋は一覧に出さない（裏のタブはタイマーが1分に1回まで落ちる＝それより長くする）。

alter table public.rooms
  add column if not exists is_open boolean not null default false,
  add column if not exists host_name text,                 -- 一覧に出すプレイヤー名（下のトリガーが入れる）
  add column if not exists host_deck_format text,          -- 作った人の使用デッキのフォーマット
  add column if not exists guest_format text,              -- 相手が使えるデッキフォーマット
  add column if not exists open_seen_at timestamptz;       -- 最後に「待っている」と知らせた時刻

create index if not exists rooms_open_waiting on public.rooms (open_seen_at) where is_open and status = 'WAITING';

-- 名前と時刻はサーバー側で入れる（クライアントの申告・端末の時計を使わない）
create or replace function public.rooms_fill_open()
 returns trigger
 language plpgsql
 set search_path = public
as $function$
begin
  if new.is_open then
    new.host_name := coalesce(nullif(trim(auth.jwt() -> 'user_metadata' ->> 'username'), ''), 'プレイヤー');
    new.open_seen_at := now();
  end if;
  return new;
end;
$function$;
revoke execute on function public.rooms_fill_open() from anon, authenticated, public;
drop trigger if exists rooms_fill_open on public.rooms;
create trigger rooms_fill_open before insert on public.rooms
  for each row execute function public.rooms_fill_open();

create or replace function public.touch_open_room(p_room_id uuid)
 returns void
 language sql
 set search_path = public
as $function$
  update rooms set open_seen_at = now() where id = p_room_id and host_id = auth.uid() and is_open;
$function$;
revoke execute on function public.touch_open_room(uuid) from anon, public;
grant execute on function public.touch_open_room(uuid) to authenticated;

create or replace function public.list_open_rooms()
 returns setof public.rooms
 language sql
 stable
 set search_path = public
as $function$
  select * from rooms
  where is_open and status = 'WAITING' and guest_id is null
    and host_id <> auth.uid() and open_seen_at > now() - interval '150 seconds'
  order by created_at desc
  limit 50;
$function$;
revoke execute on function public.list_open_rooms() from anon, public;
grant execute on function public.list_open_rooms() to authenticated;

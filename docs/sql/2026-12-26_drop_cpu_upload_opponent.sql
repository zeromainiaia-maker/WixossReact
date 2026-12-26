-- アップロードのテスト相手をアプリの中の専用デッキ（src/data/uploadTestDeck.json）に変えた（2026-12-26・ユーザー指示）ので、
-- カルカドールの「テスト用タマ」を全員に渡していた関数を消す。
-- 本番へ適用済み（2026-12-26・v1.026 の公開後。v1.025 を開いたままの画面は、再読み込みするまでこの関数を呼ぶ）。
drop function if exists public.cpu_upload_opponent();

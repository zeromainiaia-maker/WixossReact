import { supabase } from '../supabaseClient';
import type { Deck } from '../types';
import { deckFromRow, type DeckRow } from './deckRow';

// 公開した CPU デッキ（`shared_cpu_decks`＝`docs/sql/2026-12-26_shared_cpu_decks.sql`）の読み書き。

/** 公開されている CPU デッキ＝デッキ＋製作者の名前（アップロードした時点のプレイヤー名）。 */
export type SharedCpuDeck = Deck & { authorName: string };

type SharedRow = DeckRow & { author_name: string };

/** 一度に読む件数（サーバー側の上限が1000行）。 */
const PAGE = 500;

export async function fetchSharedCpuDecks(): Promise<SharedCpuDeck[]> {
  const out: SharedCpuDeck[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('shared_cpu_decks').select('*')
      .order('updated_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = data as SharedRow[];
    out.push(...rows.map(r => ({ ...deckFromRow({ ...r, deck_kind: 'cpu' }), authorName: r.author_name })));
    if (rows.length < PAGE) return out;
  }
}

/** アップロード（同じデッキの2回目からは置き換え）。 */
export async function uploadSharedCpuDeck(deck: Deck): Promise<void> {
  const { error } = await supabase.from('shared_cpu_decks').upsert({
    source_deck_id: deck.id,
    name: deck.name.trim() === '' ? '未設定' : deck.name,
    main_deck: deck.mainDeck,
    lrig_deck: deck.lrigDeck,
    center_lrig: deck.centerLrig,
    assist_lrig_l: deck.assistLrigL ?? null,
    assist_lrig_r: deck.assistLrigR ?? null,
    thumbnail_card_num: deck.thumbnailCardNum ?? null,
    thumbnail_sub_l: deck.thumbnailSubL ?? null,
    thumbnail_sub_r: deck.thumbnailSubR ?? null,
    art_overrides: deck.artOverrides ?? {},
    deck_format: deck.format ?? null,
    cpu_plan: deck.cpuPlan ?? null,
  }, { onConflict: 'user_id,source_deck_id' });
  if (error) throw new Error(error.message);
}

/** テストの相手（「テスト用タマ」）。 */
export async function fetchUploadOpponent(): Promise<Deck> {
  const { data, error } = await supabase.rpc('cpu_upload_opponent');
  if (error) throw new Error(error.message);
  const row = (data as DeckRow[] | null)?.[0];
  if (!row) throw new Error('「テスト用タマ」が見つかりません');
  return deckFromRow(row);
}

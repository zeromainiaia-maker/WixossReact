import type { BanishDestination } from '../../../types';

/**
 * 🆕2026-12-22（§5.3 `O-607`・公式FAQ `WX25-CP1-003`）＝**バトルでバニッシュされるシグニの行き先の置換が2つ以上重なったら、
 *   バニッシュされる側（そのシグニの持ち主）がどれを適用するか選ぶ**。
 *   例＝【シュート】（エナゾーンの代わりにトラッシュ）×「エナゾーンに置かれる場合、代わりにデッキの一番下に置かれる」。
 *   🔴旧＝固定の優先順（トラッシュが常に勝つ）で、選ばせていなかった。手札とトラッシュが同時に立つと両方へ置いていた。
 * ⚠レゾナ・クラフトの行き先（ルール処理）は置換より強い＝ここへは来ない（呼び出し側が先に外す）。
 */
export const BANISH_DESTINATION_LABEL: Record<BanishDestination, string> = {
  trash: 'トラッシュに置く',
  deck_bottom: 'デッキの一番下に置く',
  hand: '手札に加える',
  exile: 'ゲームから除外する',
};

/** ログ用の短い表記。 */
export const BANISH_DESTINATION_SHORT: Record<BanishDestination, string> = {
  trash: 'トラッシュへ', deck_bottom: 'デッキの一番下へ', hand: '手札へ', exile: 'ゲームから除外',
};

/** 成立している置換の行き先（重複なし・表示順は固定）。2つ以上なら持ち主が選ぶ。 */
export function battleBanishDestinationOptions(c: Record<BanishDestination, boolean>): BanishDestination[] {
  return (['trash', 'deck_bottom', 'hand', 'exile'] as const).filter(d => c[d]);
}

/** CPU（バニッシュされる側）が選ぶ行き先＝自分に得なほう（手札 → デッキの一番下（デッキが減らない） → トラッシュ → 除外）。 */
export function cpuPickBanishDestination(options: readonly BanishDestination[]): BanishDestination {
  return (['hand', 'deck_bottom', 'trash', 'exile'] as const).find(d => options.includes(d)) ?? options[0];
}

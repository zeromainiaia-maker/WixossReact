// 🆕2026-12-15（ユーザー要望）＝デバッグ対戦（1人で 1P・2P の両方を操作する対戦）。
//   🔑仕組み＝部屋は「ホスト＝自分／ゲスト＝架空の ID（`DEBUG_GUEST_ID`）」で作り（CPU 戦と同じ形＝行ポリシーは
//   ホストの権限で読み書きが通る）、**通常のオンライン対戦の画面をページ内のフレーム（iframe）に2つ**読み込む。
//   フレームに分けるのは、対戦画面のモーダル・固定配置（`createPortal(document.body)`／`position: fixed`／`100vh`）を
//   それぞれの画面の中に閉じ込めるため（同じ文書に2つ置くと、2P の選択画面が 1P の上に重なる）。
//   2P 側のフレームは `user.id` を `DEBUG_GUEST_ID` に差し替えて対戦画面を開く＝画面のコードは対人戦のまま。

/** デバッグ対戦の 2P（ゲスト）の ID。⚠`CPU_PLAYER_ID`（…0001）と分ける＝同じだと CPU が動き出す。 */
export const DEBUG_GUEST_ID = '00000000-0000-0000-0000-00000000d2b9';

export type DebugSide = 'host' | 'guest';

export interface DebugFrameParams { roomId: string; deckId: string; side: DebugSide }

/** フレームの URL（`?debugFrame=1&room=…&deck=…&side=…`）から開く対戦を読む。フレームでなければ null。 */
export function parseDebugFrameParams(search: string): DebugFrameParams | null {
  const q = new URLSearchParams(search);
  if (q.get('debugFrame') !== '1') return null;
  const roomId = q.get('room'), deckId = q.get('deck'), side = q.get('side');
  if (!roomId || !deckId || (side !== 'host' && side !== 'guest')) return null;
  return { roomId, deckId, side };
}

export function debugFrameUrl(base: string, p: DebugFrameParams): string {
  const q = new URLSearchParams({ debugFrame: '1', room: p.roomId, deck: p.deckId, side: p.side });
  return `${base}?${q.toString()}`;
}

/** フレームから親へ「対戦を抜けた」を知らせる合図。 */
export const DEBUG_FRAME_EXIT_MESSAGE = 'wixoss-debug-battle-exit';

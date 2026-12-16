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

// ── 🆕2026-12-16（ユーザー要望）＝1P・2P の並べ方（縦／横）と、手札まで画面に収める縮小 ──

/** 並べ方＝`stack`（縦に2画面・ページをスクロール）／`side`（左右に並べる＝スマホの横向き向け）。 */
export type DebugLayout = 'stack' | 'side';

/** フレームから親へ「並べ方を切り替える」の合図（対戦中の「終了」のダイアログから送る）。 */
export const DEBUG_FRAME_LAYOUT_MESSAGE = 'wixoss-debug-battle-layout';

export const DEBUG_LAYOUT_STORAGE_KEY = 'debugBattleLayout';

/** 保存した並べ方（無ければ画面の向きで決める＝横長なら左右）。 */
export function initialDebugLayout(stored: string | null, width: number, height: number): DebugLayout {
  if (stored === 'stack' || stored === 'side') return stored;
  return width > height ? 'side' : 'stack';
}

/**
 * 🆕2026-12-16（ユーザー要望）＝左右に並べたときの上の余白。スマホの横向きは画面の上端のタッチが効かない
 *   （端末側がつかむ）ので、盤面の上端のボタン（フェイズを進める・終了）を少し下げる。⚠枠の高さから引く＝全体は見切れない。
 */
export const DEBUG_SIDE_TOP_PAD = 14;

/** 1画面の枠（並べ方と画面の大きさから）。⚠区切り線のぶん（`gap`）と左右のときの上の余白を引く。 */
export function debugFrameSlot(layout: DebugLayout, width: number, height: number, gap = 3): { w: number; h: number } {
  return layout === 'side'
    ? { w: Math.max(1, Math.floor((width - gap) / 2)), h: Math.max(1, height - DEBUG_SIDE_TOP_PAD) }
    : { w: Math.max(1, width), h: Math.max(1, height - gap) };
}

/** 縮小しても崩さない最小の横幅（スマホ縦の幅）。 */
export const DEBUG_FRAME_MIN_WIDTH = 360;

/**
 * 対戦画面を枠に収める縮小率と、フレームの中の画面の大きさ。
 * 🔑対戦画面は高さ `100vh`・はみ出しは切り捨て（手札が下で切れる）＝**中の画面を縦に十分な大きさで描いて縮小する**。
 * - `contentHeight`＝盤面を手札まで描くのに要る高さ（中の画面で測る）。
 * - 横幅は枠いっぱい（縮小したぶん中の画面は横に広い）。ただし `DEBUG_FRAME_MIN_WIDTH` を割らない。
 * - 拡大はしない（縮小率は最大 1）。
 */
export function debugFrameFit(slotW: number, slotH: number, contentHeight: number): { scale: number; width: number; height: number } {
  const scale = Math.min(1, slotH / Math.max(1, contentHeight), slotW / DEBUG_FRAME_MIN_WIDTH);
  return { scale, width: Math.round(slotW / scale), height: Math.round(slotH / scale) };
}

/** 盤面エリアの印（`BattleScreen` の盤面の `div` に付ける）。 */
export const BATTLE_BOARD_AREA_ATTR = 'data-battle-board-area';

/**
 * 中の画面で、手札まで描くのに要る高さを測る（盤面がまだ無い＝セットアップ中なら `null`）。
 * 🔑盤面エリアは `flex: 1`・はみ出しは切り捨て＝エリアの高さではなく**中身の下端**で測る（切れていても位置は出る）。
 */
export function measureBattleContentHeight(doc: Document): number | null {
  const area = doc.querySelector(`[${BATTLE_BOARD_AREA_ATTR}]`) as HTMLElement | null;
  if (!area) return null;
  const viewH = doc.documentElement.clientHeight;
  const areaRect = area.getBoundingClientRect();
  let bottom = areaRect.top;
  for (const child of Array.from(area.children)) bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
  const outside = viewH - areaRect.height;
  return Math.ceil(outside + (bottom - areaRect.top) + 8);
}

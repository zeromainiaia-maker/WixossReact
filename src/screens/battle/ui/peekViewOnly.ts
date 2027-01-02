import { useSyncExternalStore } from 'react';

/**
 * 🆕2026-12-02（ユーザー要望）＝「盤面を見る」（`ChoicePeek`）で選択画面を閉じている間の**見るだけモード**。
 *
 * ■ 決まり＝閉じている間も**カードの拡大表示とゾーン（ルリグデッキ・トラッシュ・エナ等）の一覧は開ける**。
 *   ただし**操作ボタン（召喚・起動など）は出さない**＝選択の途中に別の操作が始まらないように。
 * ■ 書き手は `ChoicePeek` だけ。読み手＝`CardModal`／`CardStackModal`（操作ボタンを消す）。
 * ■ 押してよい場所には {@link PEEK_VIEW_ATTR} を付ける（`ChoicePeek` の capture ブロックが通す）。
 */
export const PEEK_VIEW_ATTR = 'data-choice-peek-view';
/** JSX で `{...peekViewProps}` と書くための形。 */
export const peekViewProps = { [PEEK_VIEW_ATTR]: '' } as Record<string, string>;

let viewOnly = false;
const listeners = new Set<() => void>();

export function setPeekViewOnly(v: boolean): void {
  if (viewOnly === v) return;
  viewOnly = v;
  listeners.forEach(l => l());
}

export function isPeekViewOnly(): boolean { return viewOnly; }

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** 見るだけモードか（再描画つき）。 */
export function usePeekViewOnly(): boolean {
  return useSyncExternalStore(subscribe, isPeekViewOnly, isPeekViewOnly);
}

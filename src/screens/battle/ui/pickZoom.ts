import { useSyncExternalStore } from 'react';
import type { CardData } from '../../../types';

/**
 * 🆕2026-12-22（ユーザー要望）＝**選択画面・支払い画面のカードを拡大表示する**ための置き場。
 * 開く側＝`modals/CardThumb.tsx`（右上の拡大ボタン／見出しのカード）。描く側＝`PickZoomHost`（`BattleScreen` に1つ）。
 * ⚠選択肢の中で直接 `CardModal` を描かない＝React のイベントは portal を越えて親へ届くので、閉じた操作が「選択」になる。
 */
let zoomed: CardData | null = null;
const listeners = new Set<() => void>();

export function setPickZoom(card: CardData | null): void {
  if (zoomed === card) return;
  zoomed = card;
  listeners.forEach(l => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

const current = () => zoomed;
export function usePickZoom(): CardData | null {
  return useSyncExternalStore(subscribe, current, current);
}

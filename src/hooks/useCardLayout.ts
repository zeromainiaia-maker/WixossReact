import { useState } from 'react';

/**
 * 🆕2026-11-30＝カードの並べ方（リスト／画像だけ）と、画像表示の大きさ（＋／－）。次に開いたときも同じ（この端末の localStorage）。
 * - 並べ方は画面ごとに別のキーで覚える（カード一覧＝`cardListLayout`／カード追加＝`deckAddLayout`）。
 * - 画像の大きさは全画面で共通（`cardGridSize`）。
 * 操作の部品は `screens/deck/CardLayoutControls.tsx`（各画面のヘッダーに置く）、表示は `CardSearchPanel` に `layout` / `gridSize` で渡す。
 */
export type CardLayout = 'list' | 'grid';

/** 画像表示の1枚の幅（px）の段階。＋／－で1段ずつ動く。 */
export const GRID_SIZES = [64, 80, 96, 112, 136, 168, 208] as const;
const GRID_SIZE_KEY = 'cardGridSize';
const DEFAULT_GRID_SIZE_IDX = 2;

const readStored = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const writeStored = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* 保存できなくても表示は変わる */ } };

const readGridSizeIdx = () => {
  // ⚠保存値が無いとき `Number(null)` は 0＝一番小さい段になる（初版で踏んだ）＝空なら既定へ。
  const raw = readStored(GRID_SIZE_KEY);
  const n = raw === null || raw === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n < GRID_SIZES.length ? n : DEFAULT_GRID_SIZE_IDX;
};

export interface CardLayoutState {
  layout: CardLayout;
  setLayout: (next: CardLayout) => void;
  gridSizeIdx: number;
  setGridSizeIdx: (next: number) => void;
  /** 画像表示の1枚の幅（px）。 */
  gridSize: number;
}

export function useCardLayout(layoutStorageKey: string): CardLayoutState {
  const [layout, setLayoutState] = useState<CardLayout>(() => (readStored(layoutStorageKey) === 'grid' ? 'grid' : 'list'));
  const setLayout = (next: CardLayout) => { setLayoutState(next); writeStored(layoutStorageKey, next); };
  const [gridSizeIdx, setGridSizeIdxState] = useState(readGridSizeIdx);
  const setGridSizeIdx = (next: number) => {
    const v = Math.max(0, Math.min(GRID_SIZES.length - 1, next));
    setGridSizeIdxState(v); writeStored(GRID_SIZE_KEY, String(v));
  };
  return { layout, setLayout, gridSizeIdx, setGridSizeIdx, gridSize: GRID_SIZES[gridSizeIdx] };
}

/**
 * 🆕2026-12-05（ユーザー要望「画面の下にパディングが欲しい」＝対戦以外の画面すべて）＝画面の一番下の余白。
 * 🔑スマホの下端（ホームバー）の分も足す（`env(safe-area-inset-bottom)`＝対応していない環境では 0）。
 * ⚠画面の外枠（`height: 100vh` の縦並び）に `paddingBottom` で入れ、`boxSizing: 'border-box'` を必ず添える
 *   （添えないと外枠が 100vh＋余白に伸びて、画面全体がスクロールする）。
 */
export const SCREEN_BOTTOM_PAD = 'calc(24px + env(safe-area-inset-bottom, 0px))';

/** 画面の外枠に足すスタイル（`{ ...screenBottomPad }`）。 */
export const screenBottomPad = { paddingBottom: SCREEN_BOTTOM_PAD, boxSizing: 'border-box' as const };

/** 画面の下端に絶対配置した要素の位置（`bottom: N` の代わりに `bottom: bottomOffset(N)`）。 */
export const bottomOffset = (px: number) => `calc(${px}px + env(safe-area-inset-bottom, 0px))`;

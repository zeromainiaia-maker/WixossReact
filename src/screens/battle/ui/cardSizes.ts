/**
 * 🆕2026-12-23（ユーザー要望）＝対戦中に開く窓のカード画像の大きさは**この5種類だけ**（どれも 5:7）。
 * 🔑窓に `width: 60, height: 84` のように直接書かない（golden が見張る）。盤面のカードの大きさは `BoardComponents.tsx`。
 */
export const CARD_SIZE = {
  /** 行の中の小さい画像（効果の見出し・並べ替えの一覧）。 */
  row: { width: 36, height: 50 },
  /** 縦に並ぶ候補の一覧（グロウ先・カットイン・ガード）。 */
  list: { width: 44, height: 62 },
  /** 選ぶカード・払うカード・使うカードの見出し。 */
  pick: { width: 56, height: 78 },
  /** ライフクロスの確認。 */
  life: { width: 80, height: 112 },
  /** 最初の手札の引き直し。 */
  mulligan: { width: 90, height: 126 },
} as const;

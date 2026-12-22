/**
 * 🆕2026-12-22（ユーザー要望）＝対戦画面の窓を閉じる動きの決まり。
 *   - **キャンセル**＝操作をやめて盤面へ戻る／**戻る**＝1つ前の画面へ戻る／**スキップ**＝誘発した効果を使わない。
 *   - 窓の外（背景）を押したら、**キャンセル・戻るのボタンと同じ**。どちらも無い窓（必ず選ぶ・スキップの窓）では何もしない。
 * 🔑窓の中身やその上に開いた窓（カードの拡大表示など）から届いた押下は数えない＝`target === currentTarget` のときだけ。
 */
interface PressEvent { target: unknown; currentTarget: unknown }

export function backdropCancel(cancel: (() => void) | undefined, loading = false): { onClick: (e: PressEvent) => void } {
  return { onClick: e => { if (cancel && !loading && e.target === e.currentTarget) cancel(); } };
}

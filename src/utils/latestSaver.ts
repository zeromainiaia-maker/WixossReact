/**
 * 同じものを続けて保存するとき、**最後の内容が必ず残る**ようにする（デッキ編成＝カードを足すたびに保存）。
 * 🔴2026-12-24＝旧は変更のたびに保存の要求を並行して送っており、届く順が入れ替わると**古い内容で上書き**されていた
 *   （実機で確認＝画面では外したカードが、保存されたデッキには残っていた）。
 * ⇒ `id` ごとに同時に送るのは1件だけ。送信中に来た変更は最新の1件だけを覚えておき、終わってから送る。
 */
export function createLatestSaver<T extends { id: string }>(save: (item: T) => Promise<void>): (item: T) => Promise<void> {
  const waiting = new Map<string, T>();
  const running = new Map<string, Promise<void>>();
  const drain = async (id: string) => {
    try {
      for (let next = waiting.get(id); next; next = waiting.get(id)) {
        waiting.delete(id);
        try { await save(next); } catch (e) { console.error('保存に失敗しました', e); }
      }
    } finally {
      running.delete(id);
    }
  };
  return item => {
    waiting.set(item.id, item);
    let p = running.get(item.id);
    if (!p) { p = Promise.resolve().then(() => drain(item.id)); running.set(item.id, p); }
    return p;
  };
}

import { useEffect, useRef, useState } from 'react';
import type { PlayerState } from '../types';

/** 使ったカードを、チェックゾーンに最低でもこれだけ見せる（ミリ秒・使った時点から）。 */
const LINGER_MS = 1500;

/**
 * 使ったスペル・アーツ・ピースのうち、まだ見せておくカード。**表示だけ**＝処理は待たせない・盤面のデータは変えない。
 * 印（`last_used_in_check`）が進んだときだけ見せる＝画面を開いた直後や、手を戻したときは出さない。
 */
export function useLingeringCheck(state: PlayerState): string[] {
  const used = state.last_used_in_check;
  const n = used?.n ?? 0, id = used?.id;
  const seen = useRef(n);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [shown, setShown] = useState<{ n: number; id: string }[]>([]);
  useEffect(() => {
    const advanced = n > seen.current;
    seen.current = n;
    if (!advanced || !id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShown(xs => [...xs, { n, id }]);
    const t = setTimeout(() => { timers.current.delete(t); setShown(xs => xs.filter(x => x.n !== n)); }, LINGER_MS);
    timers.current.add(t);
  }, [n, id]);
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach(clearTimeout); all.clear(); };
  }, []);
  return [...new Set(shown.map(x => x.id))];
}

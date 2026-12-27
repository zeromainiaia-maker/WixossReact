import { useEffect, useState } from 'react';
import type { BattleStateRow } from '../../../types';
import { activationGlowSide, latestActivation } from '../activationGlow';

/** 一瞬で終わる効果でも、最低これだけ光らせる（ミリ秒）。 */
export const GLOW_MS = 1500;

/**
 * いま光らせるカード（`glow`）と、次の効果へ進むのを待つか（`waiting`＝最低時間がまだ経っていない）。
 * 選択・応答待ちの間は光り続け、処理が終わったら（最低時間のあと）消える。
 * 画面を開いた直後・手を戻したときは、終わった効果を光らせない。
 */
export function useActivationGlow(bs: BattleStateRow | null | undefined): { glow: { id: string; onHost: boolean } | null; waiting: boolean } {
  const now = latestActivation(bs);
  const n = bs ? now?.n ?? 0 : null;
  /** ここまでの発動は最低時間を過ぎた（null＝まだ盤面を読んでいない）。 */
  const [settled, setSettled] = useState<number | null>(null);
  const waiting = n !== null && settled !== null && n > settled;
  useEffect(() => {
    if (n === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!waiting) { setSettled(n); return; }
    const t = setTimeout(() => setSettled(n), GLOW_MS);
    return () => clearTimeout(t);
  }, [n, waiting]);
  return { glow: bs && now && (waiting || now.held) ? activationGlowSide(bs, now) : null, waiting };
}

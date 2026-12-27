import { useEffect, useState } from 'react';
import type { BattleStateRow } from '../../../types';
import { activationGlowSide, latestActivation } from '../activationGlow';

/** 一瞬で終わる効果でも、最低これだけ光らせる（ミリ秒）。 */
export const GLOW_MS = 1500;
/** 選択のある効果は、先にこれだけカードを光らせてから選択画面を開く（選択画面が盤面を覆って光が見えないため）。 */
const INTRO_MS = 800;

/**
 * いま光らせるカード（`glow`）と、次の効果へ進むのを待つか（`waiting`＝最低時間がまだ経っていない）。
 * `intro`＝光り始めたばかり（選択画面はまだ開かない）。
 * 選択・応答待ちの間は光り続け、処理が終わったら（最低時間のあと）消える。
 * 画面を開いた直後・手を戻したときは、終わった効果を光らせない。
 */
export function useActivationGlow(bs: BattleStateRow | null | undefined): { glow: { id: string; onHost: boolean } | null; waiting: boolean; intro: boolean } {
  const now = latestActivation(bs);
  const n = bs ? now?.n ?? 0 : null;
  /** ここまでの発動は最低時間を過ぎた（null＝まだ盤面を読んでいない）。 */
  const [settled, setSettled] = useState<number | null>(null);
  const [introduced, setIntroduced] = useState(0);
  const waiting = n !== null && settled !== null && n > settled;
  useEffect(() => {
    if (n === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!waiting) { setSettled(n); return; }
    const i = setTimeout(() => setIntroduced(n), INTRO_MS);
    const t = setTimeout(() => setSettled(n), GLOW_MS);
    return () => { clearTimeout(i); clearTimeout(t); };
  }, [n, waiting]);
  return { glow: bs && now && (waiting || now.held) ? activationGlowSide(bs, now) : null, waiting, intro: waiting && introduced !== n };
}

import type { PlayerState, StackEntry } from '../../../types';
import { collectRefreshTriggers, type TrigCtx } from '../../../engine/triggerCollect';
import { consumeOnceDelayedTriggers } from '../effects/delayedTrigger';

/**
 * 🆕2026-12-08（リフレッシュの確認）＝**ドローフェイズのリフレッシュでも「リフレッシュしたとき」（`ON_REFRESH`）を集める**。
 * 🔴旧＝ドローフェイズは `drawCards` がその場でリフレッシュするだけで、人間・CPU とも `ON_REFRESH` を1件も集めなかった
 *   （効果の解決後とルール処理のリフレッシュだけが集めていた＝`types/effects.ts` の「未検出の近似」）。
 * 人間（`phaseAdvance`）と CPU（`cpuTurn`）の両方がここを通る。ドローするのはターンプレイヤーだけ。
 */
export function collectDrawPhaseRefreshTriggers(
  ctx: TrigCtx, turnPlayerId: string, oppId: string,
  turnState: PlayerState, oppState: PlayerState, refreshed: boolean,
): { entries: StackEntry[]; turnState: PlayerState; oppState: PlayerState } {
  if (!refreshed) return { entries: [], turnState, oppState };
  const mine = collectRefreshTriggers(ctx, turnPlayerId, turnState, oppState, 1, 0);
  const theirs = collectRefreshTriggers(ctx, oppId, oppState, turnState, 0, 1);
  const apply = (st: PlayerState, r: typeof mine): PlayerState => {
    let s = st;
    if (r.usedOncePerTurnIds.length > 0) s = { ...s, actions_done: [...(s.actions_done ?? []), ...r.usedOncePerTurnIds] };
    if (r.firedOnceDelayed) s = consumeOnceDelayedTriggers(s, 'ON_REFRESH');
    return s;
  };
  return { entries: [...mine.entries, ...theirs.entries], turnState: apply(turnState, mine), oppState: apply(oppState, theirs) };
}

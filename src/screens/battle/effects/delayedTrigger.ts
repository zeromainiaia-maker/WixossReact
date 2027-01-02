import type { PlayerState } from '../../../types';
import type { InstallDelayedTriggerAction } from '../../../types/effects';
import { BANISH_OPP_TIMINGS_BATTLE, delayedOnceKeyOf } from '../../../engine/triggerCollect';

/**
 * バトルバニッシュ時の遅延 watcher（「バトルによって」＝BATTLE／書いていない＝OPPONENT・2026-12-05 `O-587`）を収集し、「次に」(once) だけを消費する。
 * once 省略の watcher は THIS_TURN の間残り、同じ timing で繰り返し発火する。
 */
export function consumeBattleBanishDelayedTriggers(
  state: PlayerState,
): { fired: InstallDelayedTriggerAction[]; state: PlayerState } {
  const delayed = state.delayed_triggers ?? [];
  const fired = delayed.filter(dt => BANISH_OPP_TIMINGS_BATTLE.includes(dt.trigger?.timing ?? ''));
  if (!fired.some(dt => dt.once)) return { fired, state };

  const remaining = delayed.filter(
    dt => !BANISH_OPP_TIMINGS_BATTLE.includes(dt.trigger?.timing ?? '') || !dt.once,
  );
  return {
    fired,
    state: { ...state, delayed_triggers: remaining.length ? remaining : undefined },
  };
}

/**
 * 指定 timing の `once` 遅延 watcher を消費する（発火済みの「最初の1回だけ」設置を取り除く）。
 * §5.3 2026-08-27 Sheet1 B11＝`WX09-Re06`「このターン、あなたがリフレッシュをしたとき、それが
 * このターンであなたの最初のリフレッシュである場合、…」。`once` を消費しないと同ターン中の
 * 2回目以降のリフレッシュでも発火する（＝原文にない過剰実行）。
 * ⚠**発火した回だけ呼ぶ**（collector の `firedOnceDelayed`）。呼ばない条件で消すと過小実行になる。
 */
/**
 * 🆕§5.3 `O-555`(b)＝積んだときの鍵（`StackEntry.delayedOnceKey`）と同じ `once` 遅延トリガーを**1つだけ**外す。
 * 呼ぶのは解決の入口（`resolveStackStep`）＝人間/CPU・全 timing が通る1点。
 */
export function consumeDelayedOnceByKey(state: PlayerState, key: string | undefined): PlayerState {
  if (!key) return state;
  const delayed = state.delayed_triggers ?? [];
  const idx = delayed.findIndex(dt => dt.once && delayedOnceKeyOf(dt) === key);
  if (idx < 0) return state;
  const remaining = [...delayed.slice(0, idx), ...delayed.slice(idx + 1)];
  return { ...state, delayed_triggers: remaining.length ? remaining : undefined };
}

export function consumeOnceDelayedTriggers(state: PlayerState, timing: string): PlayerState {
  const delayed = state.delayed_triggers ?? [];
  if (!delayed.some(dt => dt.trigger?.timing === timing && dt.once)) return state;
  const remaining = delayed.filter(dt => !(dt.trigger?.timing === timing && dt.once));
  return { ...state, delayed_triggers: remaining.length ? remaining : undefined };
}

/**
 * ターン終了時に、設置者を問わずそのターン限りの遅延 watcher を破棄する。
 *
 * 🆕**`duration:'NEXT_TURN'` だけは1回だけ持ち越す**（2026-08-31 続き749・`WX14-018-E4`
 * 「**次のターンの間**、対戦相手のシグニ1体がアタックしたとき…」）＝ここで `'THIS_TURN'` へ**降格**する。
 * ⚠降格させることで**次のターン終了時には確実に消える**（2ターン残さない）。
 */
export function clearEndOfTurnDelayedTriggers(state: PlayerState): PlayerState {
  if (state.delayed_triggers === undefined) return state;
  const carried = state.delayed_triggers
    .filter(dt => dt.duration === 'NEXT_TURN')
    .map(dt => ({ ...dt, duration: 'THIS_TURN' as const }));
  return { ...state, delayed_triggers: carried.length ? carried : undefined };
}

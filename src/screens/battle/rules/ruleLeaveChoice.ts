import type { PlayerState, RuleLeaveOption } from '../../../types';

/**
 * パワー0以下のルール処理で、CPU が任意の離場置換を使うか（§5.3 `O-617`）。
 * 場に残る置換は使わない（パワーは0以下のまま＝対価を払ってもまたバニッシュされる）。別の場所へ移る置換だけ使う。
 */
export function cpuPickRuleLeave(options: readonly RuleLeaveOption[]): string {
  return (options.find(o => !o.stays) ?? options.find(o => o.mandatory))?.key ?? 'none';
}

/** 持ち主の決定を書く（待ちを消し、ルール処理が読む `leave_substitute_choices` へ入れる）。待ちが無い・選択肢に無い決定は無視する。 */
export function decideRuleLeave(st: PlayerState, key: string): PlayerState {
  const pend = st.pending_rule_leave_choice;
  if (!pend || (key === 'none' ? pend.options.every(o => o.mandatory) : !pend.options.some(o => o.key === key))) return st;
  return { ...st, pending_rule_leave_choice: undefined, leave_substitute_choices: { ...(st.leave_substitute_choices ?? {}), [pend.victimNum]: key } };
}

import { detectEnergyAdded } from '../../../engine/boardDiff';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { collectOppEnergyAddedTriggers, type TrigCtx } from '../../../engine/triggerCollect';
import type { BattleStateRow } from '../../../types';
import type { BattleIo } from './battleIo';

/**
 * 🆕2026-12-23＝**「対戦相手のエナゾーンにカード１枚が置かれたとき」を、効果の解決以外の書き込みからも集める**
 * （バトル・ルール処理のバニッシュ／クラッシュされたカード／エナチャージ／グロウ・【出】のコスト）。
 * 公式FAQ `WDA-F03-13`＝「バトルによるものも含みます」「（クラッシュされたカードを）エナゾーンに置く → 自動能力が発動」。
 * 🔴旧＝集めていたのは効果の解決（`boardDiffTriggers.ts`）だけ＝これらでは一度も誘発しなかった。
 *
 * 書き込みの前後（`bs` と `patch`）でエナを比べ、誘発した【自】を同じ書き込みのスタックへ足す。
 * ⚠効果の解決の書き込みには使わない（あちらは解決の最初から最後までを1回で比べる）。
 */
export function withEnergyAddedTriggers(
  bs: BattleStateRow, patch: Partial<BattleStateRow>, trigCtx: () => TrigCtx, afterBurst = false,
): Partial<BattleStateRow> {
  const host = patch.host_state ?? bs.host_state;
  const guest = patch.guest_state ?? bs.guest_state;
  if (!host || !guest || patch.global_phase === 'FINISHED') return patch;
  const added = [
    { ownerId: bs.host_id, nums: patch.host_state ? detectEnergyAdded(bs.host_state, host) : [] },
    { ownerId: bs.guest_id, nums: patch.guest_state ? detectEnergyAdded(bs.guest_state, guest) : [] },
  ];
  if (added.every(a => a.nums.length === 0)) return patch;
  const got = collectOppEnergyAddedTriggers(trigCtx(), added, host, guest, bs.host_state, bs.guest_state);
  if (got.entries.length === 0) return patch;
  const entries = afterBurst ? got.entries.map(e => ({ ...e, resolveLast: true })) : got.entries;
  const stack = 'effect_stack' in patch ? patch.effect_stack : bs.effect_stack;
  const used = (st: typeof host, ids: string[]) => ids.length ? { ...st, actions_done: [...(st.actions_done ?? []), ...ids] } : st;
  return {
    ...patch,
    ...(got.usedHostIds.length ? { host_state: used(host, got.usedHostIds) } : {}),
    ...(got.usedGuestIds.length ? { guest_state: used(guest, got.usedGuestIds) } : {}),
    effect_stack: stack ? pushToStack(stack, entries) : initStack(patch.active_user_id ?? bs.active_user_id ?? bs.host_id, entries),
  };
}

/** 上の1本を通す `io`（`afterBurst`＝同じ書き込みのライフバーストを先に解決する）。 */
export function energyAddedIo(io: BattleIo, bs: BattleStateRow, trigCtx: () => TrigCtx, afterBurst = false): BattleIo {
  return { ...io, commit: patch => io.commit(withEnergyAddedTriggers(bs, patch, trigCtx, afterBurst)) };
}

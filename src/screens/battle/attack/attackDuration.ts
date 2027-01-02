import type { PlayerState } from '../../../types';
import { consumeAttackPhaseEnded } from '../phase/turnScopedState';

/**
 * Clear only effects whose lifetime is the just-resolved attack.
 *
 * 🔑**「1回のアタックが終わった」地点はここ1本**＝`performGuardResponse`（ガード／ダメージ・クラッシュの
 * 解決が**全部終わった後**）と、4本の「ガード代替コスト」ハンドラから呼ばれる。
 * ⚠**ダブルクラッシュ枚数の判定より後**に呼ばれることが効いている（先に呼ぶと、そのアタック自身から
 *   キーワードが消える）。順序を動かすときはここのコメントごと見直すこと。
 */
export function clearEndOfAttackEffects(
  state: PlayerState,
  opts: {
    /**
     * 🔴**このアタックで割れたライフがまだ未処理か**（チェックゾーンか `pending_crashed_cards` に残っている）。
     * 🆕§5.3 `O-367`（2026-09-14）＝**クラッシュ先の置換だけは、ここで落としてはいけない**。
     * `crash_to_trash_instead` を読むのは `performLifeBurstResponse`＝**この関数より後**に走るので、
     * ここで消すと `WX19-034-E1` が**丸ごと no-op になる**（＝過剰実行を直すつもりで無実行にする）。
     * ⇒ **クラッシュが残っている回はここでは触らず**、最後の1枚を処理した
     *    `performLifeBurstResponse` 側が落とす。⚠**ガードされた／ダメージが出なかった回**は
     *    あちらが走らないので、**ここで落とすのが唯一の機会**になる。
     */
    crashPending?: boolean;
  } = {},
): PlayerState {
  const windows = state.prevent_damage_windows?.filter(w => w.expires !== 'END_OF_ATTACK');
  const unchangedWindows = windows?.length === state.prevent_damage_windows?.length;
  const hasAttackKeywords = !!state.keyword_grants_this_attack
    && Object.keys(state.keyword_grants_this_attack).length > 0;
  const hasAttackCrashFlag = state.crash_to_trash_ends_this_attack === true && !opts.crashPending;
  if (!state.prevent_opp_guard && unchangedWindows && !hasAttackKeywords && !hasAttackCrashFlag) return state;
  return {
    ...state,
    prevent_opp_guard: undefined,
    prevent_damage_windows: windows?.length ? windows : undefined,
    // 🆕**「そのアタックの間」だけのキーワード付与を剥がす**（§5.3 `O-367`・2026-09-14）。
    //   ⚠**台帳に控えた分だけ引く**＝同じキーワードを別の効果が**ターン継続**で付けていたら、そちらは残す
    //     （`['ダブルクラッシュ','ダブルクラッシュ']` から1つだけ抜く＝重複を保つ配列演算にしてある）。
    ...(hasAttackKeywords
      ? {
          keyword_grants: stripGrants(state.keyword_grants, state.keyword_grants_this_attack!),
          keyword_grants_this_attack: undefined,
        }
      : {}),
    // 🆕**クラッシュ先の置換も「そのアタックの間」なら落とす**（同・`WX19-034-E1`）。
    ...(hasAttackCrashFlag
      ? { crash_to_trash_instead: undefined, crash_to_trash_ends_this_attack: undefined }
      : {}),
  };
}

/**
 * `keyword_grants` から「このアタックで足した分」だけを引く。
 * ⚠**`filter` で一括除去しない**＝同じキーワードがターン継続の別効果からも付いている場合、
 *   それまで消える（過少）。**1件につき1つだけ**取り除く。
 */
function stripGrants(
  grants: Record<string, string[]> | undefined,
  ledger: Record<string, string[]>,
): Record<string, string[]> | undefined {
  if (!grants) return grants;
  const next: Record<string, string[]> = {};
  for (const [num, kws] of Object.entries(grants)) {
    const remove = [...(ledger[num] ?? [])];
    const kept = kws.filter(kw => {
      const i = remove.indexOf(kw);
      if (i < 0) return true;
      remove.splice(i, 1);
      return false;
    });
    if (kept.length > 0) next[num] = kept;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** 🆕2026-12-24＝「**メインフェイズと**アタックフェイズの間」の付与（`fromMainPhase`）を、メインフェイズ以降に入った時点で起こす。 */
export function wakeMainPhaseGrants(state: PlayerState): PlayerState {
  if (!state.field_grants_active?.some(g => g.fromMainPhase)) return state;
  return { ...state, field_grants_active: state.field_grants_active.map(g => {
    if (!g.fromMainPhase) return g;
    const { fromMainPhase: _f, ...rest } = g;
    return rest as typeof g;
  }) };
}

/** Clear delayed watchers whose lifetime is the attack phase that just ended. */
export function clearEndOfAttackPhaseDelayedTriggers(stateIn: PlayerState): PlayerState {
  // 🆕2026-12-24＝「アタックフェイズの間」だけの場レベル付与・行動封じもここで外す（`WX26-P1-034`・`WX26-P1-030`・`WXDi-P04-007`）。
  let state = stateIn;
  if (state.field_grants_active?.some(g => g.untilAttackPhaseEnd)) {
    const kept = state.field_grants_active.filter(g => !g.untilAttackPhaseEnd);
    state = { ...state, field_grants_active: kept.length ? kept : undefined };
  }
  if (state.signi_zone_blocks?.some(b => b.untilAttackPhaseEnd)) {
    const kept = state.signi_zone_blocks.filter(b => !b.untilAttackPhaseEnd);
    state = { ...state, signi_zone_blocks: kept.length ? kept : undefined };
  }
  if (state.blocked_actions_this_attack_phase?.length) {
    const blocked = [...(state.blocked_actions ?? [])];
    for (const id of state.blocked_actions_this_attack_phase) { const i = blocked.indexOf(id); if (i >= 0) blocked.splice(i, 1); }
    const { blocked_actions_this_attack_phase: _ledger, ...rest } = state;
    state = { ...rest, blocked_actions: blocked };
  }
  if (state.attack_phase_ended_this_turn) state = consumeAttackPhaseEnded(state);
  const delayed = state.delayed_triggers?.filter(dt => dt.duration !== 'THIS_ATTACK_PHASE');
  if (delayed?.length === state.delayed_triggers?.length) return state;
  return { ...state, delayed_triggers: delayed?.length ? delayed : undefined };
}

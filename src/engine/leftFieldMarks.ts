import type { PlayerState } from '../types';
import { fieldSigniStacks } from './cheerZoneView';

/**
 * **場を離れたシグニから、個体番号で覚えている状態を落とす**（2026-12-30・RULES `R-482`）。
 *
 * 公式FAQ `WXDi-D09-P18`・`WXDi-P05-041`＝一度場を離れたシグニ（裏向きになったシグニも）は覚醒状態ではない＝戻ってきても新しいシグニ。
 * 🔴旧＝個体番号は置き場を移っても変わらないのに、覚醒・「場にあるかぎり＋5000」・得た能力・アタック無効・ターン終了時にトラッシュ などを
 *   落としておらず、トラッシュやエナから戻ったシグニに全部復活していた（パワーの修正とキーワードだけは `clearOnFieldAcquiredState` が落としていた）。
 *
 * 落とす時点は2つ：
 * - `clearLeftFieldMarks`＝場を離れた瞬間（`removeFromField`）。同じ効果の中で場へ戻る形にも効く。
 * - `settleLeftFieldMarks`＝盤面を書き込むとき（`reduceBattle`）。離れた瞬間に消すと「得た『バニッシュされたとき』」や
 *   バニッシュの行き先の変更が読めなくなるものを、誘発を集め終えたここで落とす。バトルのバニッシュ（`removeFromField` を通らない）もここ。
 */
const NOW_LISTS = ['awakened_signi', 'awakened_until_turn_end', 'negated_attacks', 'negated_attacks_every', 'must_attack_signi_ids', 'turn_end_field_trash_targets',
  // 🆕§5.3 `O-630`＝「このシグニとのバトルによって」の置換元（読むのは場で戦っている本人だけ）・コインを払わなければトラッシュ（`WXDi-P16-083`）。
  'banish_redirect_by_source_nums', 'banish_to_trash_by_self', 'coin_condition_signi_instances'] as const;
const NOW_MODS = ['field_power_mods', 'temp_level_mods'] as const;
const NOW_MAPS = ['negated_attacks_escape', 'multi_acce_unlimited_while_on_field'] as const;
const LATE_LISTS = ['banish_redirect_target_nums', 'banish_redirect_battle_target_nums', 'banish_redirect_power0_target_nums'] as const;
const LATE_MAPS = ['granted_effects', 'granted_effects_until_opp_turn', 'card_class_overrides', 'story_overrides'] as const;
/** 「次にこのシグニの**効果**によって」の置換元（`WX24-P4-050`）＝離れたあとに解決する効果が読むので、新しいシグニとして場に出たときに落とす。 */
const ARRIVE_LISTS = ['banish_redirect_by_source_effect_nums', 'banish_redirect_once_source_nums'] as const;

function drop(state: PlayerState, gone: ReadonlySet<string>, lists: readonly string[], mods: readonly string[], maps: readonly string[]): PlayerState {
  const src = state as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const k of lists) {
    const a = src[k] as string[] | undefined;
    if (a?.some(n => gone.has(n))) patch[k] = a.filter(n => !gone.has(n));
  }
  for (const k of mods) {
    const a = src[k] as { cardNum: string }[] | undefined;
    if (a?.some(m => gone.has(m.cardNum))) patch[k] = a.filter(m => !gone.has(m.cardNum));
  }
  for (const k of maps) {
    const r = src[k] as Record<string, unknown> | undefined;
    if (r && Object.keys(r).some(n => gone.has(n))) patch[k] = Object.fromEntries(Object.entries(r).filter(([n]) => !gone.has(n)));
  }
  return Object.keys(patch).length > 0 ? { ...state, ...patch } as PlayerState : state;
}

/** 場を離れた瞬間に落とすもの。`all`＝書き込みを待たずに全部（1つの処理の中で離れて戻る形）。 */
export function clearLeftFieldMarks(state: PlayerState, cardNum: string, all = false): PlayerState {
  const gone = new Set([cardNum]);
  return drop(state, gone, all ? [...NOW_LISTS, ...LATE_LISTS, ...ARRIVE_LISTS] : NOW_LISTS, NOW_MODS, all ? [...NOW_MAPS, ...LATE_MAPS] : NOW_MAPS);
}

/** 書き込みの前後を比べ、場のシグニ（一番上）でなくなった個体の状態と、新しく場に出た個体の `ARRIVE_LISTS` を落とす。 */
export function settleLeftFieldMarks(before: PlayerState | undefined | null, after: PlayerState): PlayerState {
  if (!before?.field?.signi || !after?.field?.signi) return after;
  const topsOf = (s: PlayerState) => fieldSigniStacks(s).flatMap(z => z?.at(-1) ?? []);
  const was = new Set(topsOf(before)), now = new Set(topsOf(after));
  const gone = new Set([...was].filter(n => !now.has(n))), arrived = new Set([...now].filter(n => !was.has(n)));
  const st = gone.size === 0 ? after : drop(after, gone, [...NOW_LISTS, ...LATE_LISTS], NOW_MODS, [...NOW_MAPS, ...LATE_MAPS]);
  return arrived.size === 0 ? st : drop(st, arrived, ARRIVE_LISTS, [], []);
}

import type { PlayerState } from '../../../types';
import { clearAllZoneBurstGrantUntilOppTurn } from '../attack/allZoneBurst';
import { clearTurnGrantedLrigAbilities } from '../effects/grantedAuto';
import { clearUntilOppTurnEffects } from './untilOppTurn';

/**
 * 🆕2026-12-22（報告 0a08d5f5「ターン終了時までの効果が残っている」）＝**このターン限りの項目**（ターンを終えない側のぶん）。
 * 🔴旧＝ターンを終える側（`clearEndingPlayerTurnState`）だけが消していた＝**相手のターンに使ったアーツ・ガードステップの効果・
 *   ライフバースト**が残し、相手の state に立てる「このターン、対戦相手は…」も、もう1ターン効き続けた。
 * ⚠**次の自分のターンのために相手が積むもの**（`draw_limit`・`signi_attack_cost`・`lrig_limit_mod` など）は入れない
 *   ＝入れると効くべきターンの前に消える。
 */
export const THIS_TURN_ONLY_FIELDS = [
  'prevent_next_damage',
  'prevent_next_damage_reservations',
  'damage_replace_mill',
  'life_crash_replacements',
  'banish_redirect',
  'banish_redirect_target_nums',
  'banish_redirect_by_source_nums',
  'banish_redirect_by_source_effect_nums',
  'banish_redirect_once_source_nums',
  'banish_redirect_to_hand',
  'banish_redirect_to_exile',
  'power0_banish_to_trash',
  'power0_banish_to_trash_opp_only',
  'double_power_minus_sources',
  'suppress_life_burst',
  'suppress_life_burst_once_source',
  'prevent_lrig_damage',
  'prevent_defeat',
  'prevent_defeat_signi_level_lte',
  'hand_signi_guard_enabled',
  'prevent_opp_guard',
  'card_class_overrides',
  'signi_color_overrides',
  'signi_attack_once_limit',
  'signi_attack_each_once_limit',
  'suppress_center_on_play',
  'crash_to_trash_instead',
  'crash_to_trash_next_crash_only',
  'negate_opp_attacks',
  'all_cont_effects_negated',
  'turn_hand_discarded_count',
  'turn_signi_returned_to_hand',
  'banish_to_trash_by_self',
  'deck_signi_level_override',
  'reduce_next_on_play_cost',
  'next_grow_cost_reduction',
  'optional_discard_guard_enabled',
  'next_spell_uncounterable',
  'next_spell_cost_reduction',
  'next_spell_wild_cost_slot',
  'next_arts_cost_reduction',
  'next_lrig_act_cost_reduction',
  'turn_specific_cost_reductions',
  'turn_trigger_3rd_plant_down',
  'turn_plant_down_count',
] as const satisfies readonly (keyof PlayerState)[];

/**
 * 🆕2026-10-21＝**ターンを終えた相手側（＝次にターンを迎える側）の後始末**（3つのターン終了経路の共通部分）。
 * 🔴旧＝経路ごとの手書き＝通常の終了（`phaseAdvance`）だけが `life_crash_counters`（防御側が立てるカウンタークラッシュ）を消し、
 *   手札を捨てる終了（`endDiscard`）と **CPU のターン終了（`cpuTurn`）は消さず**、出自の印（トラッシュ／デッキから出た等）も
 *   CPU のターン終了では消していなかった。
 * ⚠アップ（`field`）と次ターンの予約の昇格は呼び出し側（交代するかで変わる）。
 */
export function clearNextTurnPlayerState(state: PlayerState): PlayerState {
  const thisTurnOnly = Object.fromEntries(THIS_TURN_ONLY_FIELDS.map(k => [k, undefined])) as Partial<PlayerState>;
  return {
    ...clearTurnGrantedLrigAbilities(clearUntilOppTurnEffects(clearAllZoneBurstGrantUntilOppTurn(state))),
    ...thisTurnOnly,
    signi_played_from_trash: undefined, signi_played_from_deck: undefined, signi_placed_by_source: undefined, // 出自マーカー本体はUP開始時の funnel でクリア
    life_crash_counters: undefined, // カウンタークラッシュ（防御側がセット）をターン終了時にクリア
    turn_arts_used: undefined, turn_arts_used_names: undefined, turn_arts_used_colors: undefined, turn_pieces_used_names: undefined, // アーツ使用履歴をリセット
    signi_deploy_count_limit: undefined, // 配置数制限（このターン・相手にかけられた分）を自分のターン開始時にリセット
    banish_redirect_power0_target_nums: undefined, // 非ターンプレイヤーがこのターン中に設定した単体power0置換もクリア
    banish_redirect_battle_target_nums: undefined,
  };
}

import { idleCheckRest, markUsedInCheck } from '../../../engine/usingCards';
import { keepSourceTurnBlocks, keepSourceTurnFieldGrants } from '../../../engine/sourceTurnSpan';
import { pruneAbilityStamps } from '../../../engine/abilityStamps';
import type { PlayerState } from '../../../types';
import { restoreInnocence } from '../../../engine/innocence';
import { advancePreventDamageWindows } from '../battleUtils';
import { normalizeFieldGrants, optionalFieldGrants } from '../../../utils/fieldGrants';
import { activateNextTurnDeployCountLimit } from '../gate/deployCountLimit';
import { activateNextTurnSigniZoneBlocks } from '../gate/signiZoneBlock';
import { upPhasePatch } from './upPhase';
import { collectInfectedNoUpZones } from '../../../engine/effectEngine';
import { resolveTurnHandover } from './turnHandover';
import { resolvePendingExiles } from '../../../engine/execUtils';

// 'turn-end' ＝いま終わるグローバルターンの終了時に、**両プレイヤー**の値を失効させる。
type TurnScopedBoundary = 'turn-end' | 'turn-start' | 'attack-phase-start' | 'energy-phase-end' | 'main-phase-start' | 'consume';
type TurnScopedResetValue = undefined | 0 | readonly [];
type TurnScopedSpec = {
  readonly boundaries: readonly TurnScopedBoundary[];
  readonly reset: TurnScopedResetValue;
  readonly reason: string;
};

/**
 * 命名規約で型から機械抽出できるターン限定フィールド。
 * 新しい `*_this_turn` / `*_this_attack_phase` を PlayerState に足すと、ここへ登録するまで typecheck が落ちる。
 */
type ConventionTurnScopedField = Extract<
  keyof PlayerState,
  `${string}_this_turn` | `${string}_this_attack_phase`
>;

const CONVENTION_TURN_SCOPED_STATE = {
  // 起動能力による全領域LB付与のうち「このターン」だけのもの。
  allzone_burst_grant_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'all-zone life-burst grant lasting only for the current turn' },
  // 🆕2026-11-27（`O-548`）＝「ターン終了時まで、このシグニは宣言した色を得る」。
  signi_extra_colors_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'declared extra signi colors lasting only for the current turn' },
  // 効果によるドロー累計は、そのターンが終われば条件判定に使わない。
  cards_drawn_by_effect_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'effect draw total for the current turn' },
  // アタックフェイズごとのドロー累計。追加アタックフェイズでも新しいフェイズ開始時に数え直す。
  cards_drawn_this_attack_phase: { boundaries: ['attack-phase-start'], reset: 0, reason: 'draw total starts fresh at each attack phase' },
  // ディソナ以外のスペル禁止は、付与されたターンだけ有効。
  dissona_only_spells_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'spell restriction granted for the current turn' },
  // 相手効果によるエナ廃棄累計は、ターン単位の条件カウンタ。
  energy_trashed_by_opp_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'opponent-effect energy trash total for the current turn' },
  // グリッドの公開枚数加算は、付与されたターンだけ有効。
  // 🏁§5.3 `O-246`（2026-09-04）＝`grid_reveal_plus_one_this_turn` はキーごと撤去した
  //   （読み手が1人もいない真 no-op だった）。リセット先も一緒に消す。
  // 相手効果による手札廃棄累計は、ターン単位の条件カウンタ。
  hand_trashed_by_opp_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'opponent-effect hand trash total for the current turn' },
  // 🆕§5.3 `O-241`＝アタック無効化のカード単位免疫も、そのターンだけ。
  attack_not_negated_by_self_effect_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'per-signi immunity to self-inflicted attack negation lasts for the current turn' },
  // 🆕§5.3 `O-233`＝相手効果でシグニが場を離れた累計も、ターン単位の条件カウンタ。
  signi_left_by_opp_effect_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'signi that left the field by opponent effects during the current turn' },
  // 🆕§5.3 `O-330`＝チェックゾーン往復で出し直したシグニの追記ログ（`detectPlacedSigni` が差分で読む）。
  //   ⚠**ターンを跨がせない**＝跨ぐと次ターンの最初の効果解決で before/after の長さ差が出ず無害だが、
  //     ログが際限なく伸びるだけなので毎ターン捨てる。
  signi_banished_log_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'signi banished by effects during the current turn (read as a before/after diff)' },
  signi_placed_without_abilities_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'signi placed as a signi without abilities this turn' },
  signi_replayed_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'signi replayed through the check zone during the current turn (read as a diff by detectPlacedSigni)' },
  // 🆕§5.3 `O-185`＝「このターン、あなたはそれらを使用してもよい」の許可は、そのターンだけ。
  trash_spells_usable_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'permission to use the named trash spells lasts for the current turn' },
  opp_lrig_arts_usable_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: "permission to use the opponent's lrig-trash arts as if in your lrig deck lasts for the current turn (O-586)" },
  // 🆕§5.3 `O-246`＝「1枚多く公開してもよい」の権利も、そのターンだけ。
  reveal_plus_pair_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'cards of the last +1 reveal' },
  reveal_count_plus_one_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'optional +1 reveal replacement lasts for the current turn' },
  // 🆕§5.3 `O-236`＝ルリグのアタック上限・回数・ダウン中アタックは、そのターンだけ。
  lrig_attack_limit_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'granted lrig attack limit lasts for the current turn' },
  lrig_attack_count_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'lrig attack count for the current turn' },
  lrig_attack_while_down_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'lrig may attack while down for the current turn' },
  // 非ディソナスペル使用履歴は、現在ターンの使用条件だけが参照する。
  non_dissona_spell_played_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'non-Dissona spell history for the current turn' },
  // 相手カードをデッキへ移した累計は、ターン単位の条件カウンタ。
  opp_cards_moved_to_deck_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'opponent cards moved to deck during the current turn' },
  // 効果でダウンからアップした履歴は、現在ターンの条件だけが参照する。
  upped_from_down_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'signi upped by effects during the current turn' },
  // パワーマイナス倍化は、付与されたターンだけ有効。
  double_power_minus_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'power-minus multiplier granted for the current turn' },
  double_power_minus_any_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'power-minus multiplier (any of your effects) granted for the current turn' },
  // 対象単位のパワーマイナス2倍化も、付与されたターンだけ有効。
  // 感染状態のシグニだけのパワーマイナス2倍化（§5.3 `O-543`）も、付与されたターンだけ有効。
  // ルリグのアタックが対戦相手の効果で無効にならない（§5.3 `O-543`）も、付与されたターンだけ有効。
  lrig_attack_negate_immune_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'lrig attack negation immunity granted for the current turn' },
  // 「ターン終了時まで、このルリグはこの能力を失う」（§5.3 `O-543`）も、そのターンだけ。
  effects_lost_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'single abilities lost until end of turn' },
  // 「ターン終了時まで、【ガード】する際…代わりにこの能力を失ってもよい」（§5.3 `O-543`・`WX26-P1-002`）。
  guard_alt_lose_ability_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'one-shot free guard ability gained until end of turn' },
  double_power_minus_infected_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'infected-only power-minus multiplier granted for the current turn' },
  double_power_minus_targets_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'target-scoped power-minus multiplier granted for the current turn' },
  // ホログラフ公開置換は、付与されたターンだけ有効。
  holograph_reveal_replace_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'holograph reveal replacement for the current turn' },
  // 🆕2026-12-14（`WDK04-001-E1`）＝「このターン、対戦相手は…追加で１枚捨てないかぎり【ガード】ができない」。
  opp_extra_guard_from_hand_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'extra guard-card discard imposed on the opponent for the current turn' },
  // 「代わりに〜、ターン終了時まで、この能力を失う」で自壊した効果（§6.4 O-10）は当該ターンだけ無効。
  lost_ability_effect_ids_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'self-disabled replacement abilities, restored at the turn boundary' },
  // 🆕§5.3 `O-306`＝「このターン、宣言されたカード名のカードは《サーバント　ＺＥＲＯ》になる」の規則（変身する側に載る）。
  name_identity_rules_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'declared-name identity rule lasting for the current turn' },
  // 🆕§5.3 `O-372`＝「ターン終了時まで、そのシグニを《サーバント　ＺＥＲＯ》にする」（instance 単位・自分側）。
  card_identity_overrides_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'instance identity override lasting until the end of the current turn' },
  // 「あなたの効果によってシグニのアタックは無効にならない」（§6.4 O-10 続き510）も当該ターンだけ。
  own_effects_cannot_negate_signi_attack_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'self-negation immunity granted for the current turn' },
  // パワー－の倍率（「代わりに３倍－される」§6.4 O-10）も、付与されたターンだけ有効。
  power_minus_multipliers_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'power-minus multiplier granted for the current turn' },
  // 「次に」を持たない LIFE_BURST_DOUBLE は、そのターン中の全ライフバーストへ適用する。
  life_burst_double_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'all life bursts are doubled for the current turn' },
  // トラッシュ移動ロックの active 値は現在ターンだけで、次ターン予約は別フィールドに置く。
  lock_trash_move_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'active trash-move lock; next-turn reservation is stored separately' },
  // ガード追加無色コストは、付与されたターンだけ有効。
  opp_guard_extra_colorless_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'extra guard cost granted for the current turn' },
  // 手札以外から場に出た出自は、次の自ターン開始時に新しいターンの母集団へ切り替える。
  signi_played_from_non_hand_this_turn: { boundaries: ['turn-start'], reset: undefined, reason: 'non-hand play provenance starts fresh at the owner turn start' },
  // 場に出した瞬間の移動元（`"<instanceId>:<zone>"`）＝ON_PLAY の由来ゾーン限定の解決に使う（2026-08-27 B8）。
  // 上と同じ寿命でよい＝同一インスタンスを出し直したときは配置時に同じキーを上書きする。
  signi_placed_origin_this_turn: { boundaries: ['turn-start'], reset: undefined, reason: 'placement origin zone for ON_PLAY fromZones, refreshed per placement' },
  // スペル打ち消し予約は次の対象スペルで消費し、未消費でも付与ターン終了で失効する。
  spell_negated_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'next eligible spell negation, expiring at turn end' },
  counterable_spell_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'the pending spell a cut-in mode may counter; consumed when the spell resolves' },
  // 自シグニの【出】抑止は、付与されたターンだけ有効。
  suppress_signi_on_play_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'own signi on-play suppression for the current turn' },
  signi_trigger_abilities_suppressed_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'all-zone signi trigger suppression except life burst for the current turn' },
  // エナの無色・能力喪失は、付与された現在ターンだけ有効。
  energy_colorless_ability_loss_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'energy color/ability override for the current turn' },
  // シグニ別ライフクラッシュ累計は、ターン終了時トリガーまで読んだ後に破棄する。
  life_crashed_by_signi_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'per-signi life crash total for the current turn' },
  // ライフクラッシュ累計は終了時に last_turn へ写し、現在ターン分を破棄する。
  life_crashed_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'life crash total copied to life_crashed_last_turn at the boundary' },
  // 🆕§5.3 `O-317`/`O-333`＝コイン技の発動台帳も終了時に last_turn へ写して現在ターン分を破棄する（2スロット式）。
  coin_abilities_used_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'coin-ability activation ledger copied to coin_abilities_used_last_turn at the boundary' },
  // 🆕§5.3 `O-275`（2026-09-08）＝原因を「対戦相手の効果」に限定した累計。last_turn 版は要らない（原文が無い）。
  life_crashed_by_opp_effect_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'life crashes caused by opponent effects during the current turn' },
  life_moved_by_opp_effect_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'life cloth moved to another zone by opponent effects during the current turn (O-555 n)' },
  // 🆕**§5.3 `O-239`（2026-09-04）**＝チェックゾーンへ置かれたライフクロスの**順序**と、
  //   「N枚目までに置かれたライフは【ライフバースト】…を得る」の宣言。どちらも「このターン」限定。
  checked_life_order_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'order of life cloths put into the check zone during the current turn' },
  nth_checked_burst_grant_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'burst granted to the first N life cloths checked during the current turn' },
  // 「このターン、あなたのライフクロスはクラッシュされない」＝アーツ由来のクラッシュ防止宣言（§5.3 O-66）。
  // ⚠**【常】の宣言はここに載らない**（盤面から毎回読む）＝失効させるのはアーツ由来だけでよい。
  life_crash_preventions_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'arts-declared life crash prevention lasting for the current turn' },
  // コイン支払い累計は、ターン単位の条件カウンタ。
  coins_paid_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'coin payments made during the current turn' },
  // 「それがこのターンでN回目である場合」（`WX05-042`・§6.4 O-11）の台帳。**両プレイヤーぶん**を
  // グローバルターン境界で空にする（自分のターンにダウンした数を次のターンへ持ち越さない）。
  signi_downed_this_turn: { boundaries: ['turn-end'], reset: [], reason: 'signi that became down during the current turn (nth-time conditions)' },
  // 「このアタックフェイズの間、無色のカードでエナコストを支払えない」（§6.4 O-10 続き512）。
  // ⚠**境界は `attack-phase-start` ではなく `turn-end`**＝この制限は**相手側の state** に載るのに、
  //   `clearAttackPhaseScopedState` はターンプレイヤー自身にしか適用されない（相手側に残り続ける）。
  //   `turn-end` は両プレイヤーを落とすので安全側。差分は「そのターンのアタックフェイズ後〜ターン終了」だけで、
  //   その間にエナ支払いが起きる経路は無い（アーツは main/attack、【ガード】はアタックフェイズ内）。
  cannot_pay_colorless_this_attack_phase: { boundaries: ['turn-end'], reset: undefined, reason: 'colorless payment ban; cleared for both players at the turn boundary' },
  // アタックフェイズ離場履歴は終了時トリガーまで保持し、次のアタックフェイズ開始時に切り替える。
  signi_left_field_this_attack_phase: { boundaries: ['attack-phase-start'], reset: [], reason: 'signi leave history starts fresh at attack-phase start' },
  signi_left_field_to_trash_this_attack_phase: { boundaries: ['attack-phase-start'], reset: [], reason: 'signi leave-to-trash history starts fresh at attack-phase start' },
  // 無料グロウは次のグロウで消費し、使わなくても付与ターン終了で失効する。
  free_grow_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'free-grow entitlement is consumed by grow or expires at turn end' },
  // 🆕§5.3 `O-549`＝「レベルを無視してグロウできる」権利。グロウするとセンターのレベルが変わるので消費は要らない。
  grow_ignore_level_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'ignore-level grow entitlement for the current turn' },
  // 🆕§5.3 `O-568`＝「このターンのアタックフェイズの間、【英知】能力は有効になる」。
  eichi_enabled_attack_phase_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'eichi abilities enabled during this turn attack phase' },
  // 🆕§5.3 `O-572`＝イノセンス「ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない」の【常】側。
  innocence_facedown_negated_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'innocence: face-down attached cards are trashed instead of revealed and returned this turn' },
  innocence_cont_negated_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'innocence: continuous abilities of cards public at use time do nothing this turn' },
  // このターンにグロウしたか（§6.4 O-10 続き515）＝「このターンにグロウしていない場合」の判定材料。
  lrig_grew_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'grow history for the current turn' },
  // 🆕**§5.3 `O-242`（2026-09-04）**＝「そのターンで最初のグロウか」の判定材料。
  lrig_grow_count_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'number of grows (center and assist) during the current turn' },
  // CPU が能動使用した【起】の履歴は、そのターンの重複起動を止めるためだけのもの。
  cpu_activated_effect_ids_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'CPU activated-ability history that prevents re-firing within the turn' },
  // CPU が使用したアーツ／スペルの履歴も、そのターンの選び直し（＝窓で止まる）を防ぐためだけのもの。
  cpu_used_card_nums_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'CPU arts/spell use history that prevents re-selecting the same card within the turn' },
  // リフレッシュ回数は新しいターンの開始時から数え直す。
  refresh_count_this_turn: { boundaries: ['turn-start'], reset: 0, reason: 'refresh count starts fresh at turn start' },
  // バニッシュされた枚数は、ターン単位のコスト軽減条件。
  signi_banished_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'banished signi total for the current turn' },
  // §5.3 O-121: 「このターンに（あなたの＜X＞のシグニ／あなたの効果）が相手シグニをN体バニッシュしていた場合」の台帳。
  //   ⚠**バニッシュした側**に積む（`signi_banished_this_turn` は被バニッシュ側の件数＝別軸）。
  opp_signi_banished_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'opponent signi banished by this player during the current turn (banisher + cause)' },
  // シグニが場から手札に戻った体数は、ターン単位の条件カウンタ（WXK02-040/065）。
  signi_returned_to_hand_count_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'signi returned to hand total for the current turn' },
  // 自デッキ→トラッシュの累計枚数は、ターン単位の条件カウンタ（WXDi-P03-065）。
  deck_to_trash_count_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'own deck-to-trash total for the current turn' },
  // 🆕同じ地点で積む「実体」側（絞り込み付きの履歴参照用）。枚数と寿命を必ず揃える。
  deck_to_trash_cards_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'own deck-to-trash card list for the current turn' },
  // 自分のデッキからエナへ置いた累計は、ターン単位の条件カウンタ。
  self_deck_to_energy_this_turn: { boundaries: ['turn-end'], reset: 0, reason: 'own deck-to-energy total for the current turn' },
  // 🆕§5.3 `O-321`/`O-315`/`O-308`③（2026-09-11 第275）＝「このターンにエナゾーンへ置かれた札」の台帳。
  //   ⚠**`self_deck_to_energy_this_turn` と二重に持つ**のは意図的＝あちらは枚数だけの既存契約で、
  //     読み手（`SELF_DECK_TO_ENERGY_THIS_TURN`）が別に居る。統合はしない（意味が違う）。
  energy_placed_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'cards placed into this player energy zone during the current turn' },
  // 「このターン、対戦相手は〈条件〉のシグニでアタックできない」は、課されたターンだけ有効。
  signi_attack_bans_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'attack bans imposed on the attacker for the current turn' },
  // 追加アタックフェイズのキューは、加えたターンの中で消化する（未消化でもターンを跨がせない）。
  extra_attack_phases_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'extra attack phases queued for the current turn' },
  // 「宣言したカード名以外のアーツを使用できない」の whitelist は、課されたターンだけ有効（§6.4 O-3）。
  arts_name_whitelist_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'declared-arts-name whitelist imposed for the current turn' },
  // 「公開したカードと名前の異なるアーツとピースを使用できない」（§5.3 `O-543`）も、課されたターンだけ（次のターン分は予約から昇格）。
  arts_piece_name_whitelist_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'revealed arts/piece name whitelist imposed for the current turn' },
  // 🆕「このターン、あなたのシグニは新たに能力を得られない」（§5.3 `O-159`・2026-08-30）。
  // ⚠`*_this_turn` 命名なので**規約テーブル側**に置く（IRREGULAR 側に書くと `satisfies` が落ちる）。
  ability_gain_blocked_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'one-shot ability-gain lockout for the current turn (O-159)' },
  signi_bounce_blocked_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'WX13-029 ②: your signi do not return from field to hand this turn' },
  signi_down_by_opp_blocked_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: "WX13-029 ④: your signi are not downed by the opponent's effects this turn" },
  lrig_signi_up_blocked_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'WXK10-012 ①: center lrig and signi do not up this turn' },
  blocked_actions_this_attack_phase: { boundaries: ['turn-end'], reset: undefined, reason: 'attack-phase-only blocked_actions ledger; normally drained by clearEndOfAttackPhaseDelayedTriggers' },
  in_extra_turn_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'the current turn was added by an effect; set by resolveTurnHandover after the turn-end cleanup' },
  attack_phase_ended_this_turn: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'this attack phase is over (WX10-026 ③); normally cleared by clearEndOfAttackPhaseDelayedTriggers' },
  keyword_grants_suspended_this_turn: { boundaries: ['turn-end'], reset: undefined, reason: 'long keyword grants lost for this turn only; clearTurnEndScopedStateRaw merges them back' },
} as const satisfies Record<ConventionTurnScopedField, TurnScopedSpec>;

/** 命名規約外だがターン限定であることを型コメント・setter・readerから確認したフィールド。 */
const IRREGULAR_TURN_SCOPED_STATE = {
  // 🔴2026-12-22＝「このターン、対戦相手のシグニのパワーが＋される場合、代わりに－される」（`WXK10-005-E1`）。旧＝消す地点が1つも無くゲーム中ずっと効いた。
  replace_opp_power_plus: { boundaries: ['turn-end'], reset: undefined, reason: 'opponent power-plus reversal granted for the current turn' },
  // 🆕🔴「ターン終了時まで」のパワー／レベル修正と、ターン内のキーワード・能力付与（2026-09-18 バグ報告）。
  //   **書き込み先は修正を受けたシグニの持ち主の state**（`setOwnerState(tgtOwner, …)`）なのに、旧実装は
  //   ターン終了プレイヤー側だけを手書きで空にしていた＝**相手のシグニへの「ターン終了時まで －5000」が
  //   相手のターン中もまるごと残っていた**（`WX02-072`《コードアンチ マチュピ》で実機報告）。
  //   ⚠期間の長い分は別ストア（`power_mods_until_opp_turn`／`keyword_grants_until_opp_turn` 等）なので、ここは「このターン」だけ。
  // 🆕🔴2026-10-21＝**ルリグがシグニに乗っている状態（ドライブ状態）**。乗る効果は原文すべて「ターン終了時まで」
  //   （【ライド】の注釈・《強奪の箱舟》・《コードライド　シマカゼ》）。旧＝どこでも消えず、**一度乗るとそのシグニが場を離れるまで
  //   ずっとドライブ状態**だった＝次のターンの【ライド】（「ドライブ状態でない場合に使用できる」）がコストを払って空振りした（自己対戦のログで発見）。
  lrig_riding_signi: { boundaries: ['turn-end'], reset: undefined, reason: 'lrig rides last until end of turn (every ride text says so)' },
  temp_power_mods: { boundaries: ['turn-end'], reset: [], reason: 'until-end-of-turn power modifiers; stored on the modified signi owner, so both players must expire' },
  left_field_attrs: { boundaries: ['turn-end'], reset: undefined, reason: 'level/power just before leaving the field; only the same turn reads it (a card picked from trash on a later turn uses its printed level)' },
  temp_level_mods: { boundaries: ['turn-end'], reset: [], reason: 'until-end-of-turn level modifiers; same owner-side storage as temp_power_mods' },
  turn_energy_all_multi_ena: { boundaries: ['turn-end'], reset: undefined, reason: 'all energy cards gain multi-ena for the current turn' },
  keyword_grants: { boundaries: ['turn-end'], reset: undefined, reason: 'this-turn keyword grants; longer grants live in keyword_grants_until_opp_turn' },
  granted_effects: { boundaries: ['turn-end'], reset: undefined, reason: 'this-turn granted abilities; longer grants live in granted_effects_until_opp_turn' },
  // 「このターン、次に」の一発権。通常はライフバースト発動時に消費し、未消費でも全turn-end funnelで失効する。
  life_burst_double_next: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'next life-burst doubling is consumed once or expires at turn end' },
  // 🆕§5.6 `C-0`（2026-09-20・バグ報告 `c32a37ce` の追跡）＝`ACTIVATE_COST_ZERO_BLACK`（`WD08-001-E1`）の
  //   「**ターン終了時まで**、次にそれの【起】能力を使用する場合、その能力の使用コストは《黒×0》になる」。
  //   🔴**旧は未登録**＝使わなければ次のターン以降もずっと残り、**後のターンの【起】が無料**になる過剰実行だった。
  //   消費は `performSigniActivated` / `offFieldActivateExec`（`consumeActivateCostZero`）。
  activate_cost_zero_signi: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'next activated-ability cost becomes energy-free; consumed by the first such activation or expires at turn end' },
  // 🆕`turn_hand_discarded_count` の「実体」側（2026-08-31 続き748）。⚠`turn_*` 始まりで `*_this_turn` 命名では
  //   ないのでこちら。**枚数カウンタと同じ地点・同じ寿命**（片方だけ残ると絞り込み条件が食い違う）。
  turn_hand_discarded_cards: { boundaries: ['turn-end'], reset: undefined, reason: 'cards this player discarded from hand during the current turn (entity side of turn_hand_discarded_count)' },
  // §5.3 O-122: 直近のレゾナ出現条件の支払い内容（`*_this_turn` 命名ではないのでこちらへ登録）。
  //   ⚠ターンをまたいで残ると「前のターンの支払い」で条件が誤成立するので turn-end で捨てる。
  last_appearance_cost_cards: { boundaries: ['turn-end'], reset: undefined, reason: 'cards paid for the most recent resona appearance condition' },
  // §5.3 O-117: 直近の「カードの使用」で支払ったエナの色（`*_this_turn` 命名ではないのでこちら）。
  //   ⚠ターンをまたいで残ると「前のターンの支払い」で条件が誤成立する（`last_appearance_cost_cards` と同型）。
  last_paid_energy_colors: { boundaries: ['turn-end'], reset: undefined, reason: 'energy colors paid for the most recent card use' },
  // ピース応答窓のフラグ（§6.4 O-10 続き518）＝窓を閉じる側で落とすのが正だが、
  // **万一の閉じ忘れでターンを跨いで「常時カットイン可」にならない**よう保険で登録する。
  team_piece_cutin_window: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'piece cut-in response window; consumed when the window closes, expired here as a safety net' },
  // 解決待ちスペルのチェックゾーン在席（§5.3 O-138）＝閉じる側（FINISH_SPELL / FINISH_CUTIN）で落とすのが正。
  //   残るとチェックゾーンに幽霊のスペルが居続ける＝「相手のチェックゾーンにスペルがある場合」が常時成立に化ける。
  spell_in_check_zone: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'spell sitting in the check zone while it resolves; consumed when the spell finishes, expired here as a safety net' },
  // ダメージ（アタックによるライフクラッシュ）の発生印（§5.3 O-160）＝クラッシュ解決 funnel が読んで消す。
  //   残すと以後のクラッシュのたびに「対戦相手がダメージを受けたとき」が誤発火する。
  damaged_just: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'attack damage marker read by the crash-resolution funnel; expired here as a safety net' },
  life_before_battle_crash: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'life count before a battle/cost crash; read by the crash-resolution funnel to collect life-moved triggers' },
  damaged_no_crash: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'effect damage whose crash was prevented; read by the central board diff, expired here as a safety net' },
  // 強制アタック active は現在ターンだけ。次ターン分は must_attack_signi_next_turn に予約する。
  must_attack_signi: { boundaries: ['turn-end'], reset: undefined, reason: 'active forced-signi-attack flag; next-turn value is reserved separately' },
  // 🆕§5.3 `O-545`＝効果で選んだ個体だけの強制（「このターン」）。
  must_attack_signi_ids: { boundaries: ['turn-end'], reset: undefined, reason: 'forced-attack signi instances chosen by an effect this turn' },
  // 「このターン使用禁止のカード名」は課されたグローバルターンだけ有効（§6.4 O-3 続き498 で登録）。
  // ⚠登録前は BattleScreen の turn-end で**ターンプレイヤー側だけ**手書きクリアしており、相手に課した分は
  //   「相手の次のターンが終わるまで」＝1ターン長く残っていた。次ターン予約は別フィールド。
  blocked_card_names: { boundaries: ['turn-end'], reset: [], reason: 'card-name use ban for the current turn; next-turn reservation is stored separately' },
  // 感染限定は must_attack_signi の修飾子なので同じ期限で失効する。
  must_attack_infected_only: { boundaries: ['turn-end'], reset: undefined, reason: 'modifier of the active forced-attack flag; same lifetime' },
  // 場全体キーワード active は現在のグローバルターンだけ。自/相手ターン予約は別フィールド。
  field_keyword_grants_active: { boundaries: ['turn-end'], reset: undefined, reason: 'active global-turn field keyword grants; reservations are stored separately' },
  // 統一場レベル grant active は現在のグローバルターンだけ。予約は別フィールド。
  field_grants_active: { boundaries: ['turn-end'], reset: undefined, reason: 'active global-turn field grants; reservations are stored separately' },
  // アシストルリグの攻撃許可は、付与されたターンだけ通常ルールを上書きする。
  assist_lrig_attack_min_level: { boundaries: ['turn-end'], reset: undefined, reason: 'assist-lrig attack permission for the current turn' },
  // エナゾーン外支払い数は「1ターンに3つまで」の当該ターン累計。
  turn_off_zone_energy_paid_count: { boundaries: ['turn-end'], reset: undefined, reason: 'off-zone energy payments counted per turn' },
  // 空ゾーン側面アタックの正面扱いは、付与されたターンだけ有効。
  side_attack_empty_zone_damage_class: { boundaries: ['turn-end'], reset: undefined, reason: 'side-attack empty-zone override for the current turn' },
  // 「ターン終了時、それを場から手札に戻す」の対象（§6.4 O-10 続き509）＝当該ターンで消費し切る。
  //   ⚠解決は `turnEndHandReturn.ts` が行い、**未消費の残骸**をここで落とす（両プレイヤー・全 turn-end 経路）。
  turn_end_return_to_hand: { boundaries: ['turn-end'], reset: undefined, reason: 'end-of-turn hand returns are consumed in the end phase; no carry-over' },
  // 🔴基本レベルの一時上書き（`SET_BASE_LEVEL{until:END_OF_TURN}`／`CHANGE_BASE_LEVEL` 系）も
  //   型コメントは「一時変更」なのに**失効地点が1つも無く永続していた**（§6.4 O-10 続き509 で発見。
  //   `signi_deploy_power_limit`／`negated_attacks` と同じクラス）。
  //   🏁**§5.3 `O-331`（2026-09-12）＝「次の自ターン終了まで」の1件はここから外した**＝
  //     `SET_BASE_LEVEL{until:'UNTIL_NEXT_OWN_TURN_END'}` → `base_level_overrides_until_next_own_turn`
  //     （`turnEnds` カウントダウン）へ移した。この store はもう「このターン」の軸だけを持つ。
  attack_phase_level_overrides: { boundaries: ['turn-end'], reset: undefined, reason: 'temporary base-level overrides last until the end of the turn' },
  // 🔴宣言数字によるガード制限（`DECLARE_NUMBER`）も手書きクリアが turn-end の一部経路にしか無かった
  //   （§6.4 O-10 続き512 で登録）。⚠宣言するのはターンプレイヤー・読むのは防御側なので、
  //   経路によっては相手側に残り続ける。
  declared_guard_restrict_level: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'declared guard-restriction level; consumed by deck-top comparisons or expires at turn end' },
  declared_guard_restrict_levels: { boundaries: ['turn-end'], reset: undefined, reason: 'same as declared_guard_restrict_level (multi-value form)' },
  // 離場置換の選択は解決中に消費し、未消費の残骸もターンを跨がせない。
  leave_substitute_choices: { boundaries: ['turn-end'], reset: undefined, reason: 'unconsumed leave-replacement decisions must not cross turns' },
  // 🆕§5.3 `O-414`＝ダメージ置換の問いと回答も**そのクラッシュ1回ぶん**。
  //   本命の消費は `consumeLifeCrashReplaceDecision`（クラッシュ funnel の2地点）だが、
  //   ⚠**中断中に相手がターンを終えた**等でクラッシュ地点に到達しなかった場合の残骸をここで落とす。
  pending_life_crash_replace: { boundaries: ['turn-end'], reset: undefined, reason: 'an unanswered damage-replacement prompt must not survive the turn (O-414)' },
  life_crash_replace_choice: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'damage-replacement decision is consumed by the crash funnel; expires here if the crash never happened (O-414)' },
  // 能力喪失 active は現在のグローバルターンだけ。次ターン分は abilities_removed_next_turn に予約する（§6.4 O-3）。
  // ⚠登録前は turn-end 4経路のうち2経路でしか手書きクリアされておらず、普通にターンを終えると次ターン以降も残っていた。
  abilities_removed: { boundaries: ['turn-end'], reset: [], reason: 'active ability loss for the current turn; next-turn value is reserved separately' },
  // 🆕§5.3 `O-510`（2026-09-16）＝「メインフェイズの間だけ」の印。
  //   本命の失効は `clearAttackPhaseScopedState`（ATTACK_ARTS へ入る1点）だが、
  //   **MAIN を踏んだのに ATTACK へ入らずに終わるターン**への保険として turn-end でも落とす。
  abilities_removed_until_attack_phase: { boundaries: ['attack-phase-start', 'turn-end'], reset: undefined, reason: 'marks the subset of abilities_removed that expires when the attack phase begins (O-510)' },
  // 指定キーワードの喪失／再取得禁止も abilities_removed と同じ期限。
  keyword_abilities_removed: { boundaries: ['turn-end'], reset: undefined, reason: 'keyword-scoped ability loss; same lifetime as abilities_removed' },
  // 「効果によって得ている能力」だけの喪失（§5.3 `O-130`）も同じ期限。
  granted_abilities_removed: { boundaries: ['turn-end'], reset: undefined, reason: 'loss of effect-granted abilities only; same lifetime as abilities_removed' },
  refresh_swept_just: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'one-shot snapshot read by the trigger collection right after a refresh' },
  abilities_gain_blocked: { boundaries: ['turn-end'], reset: undefined, reason: 'cannot newly gain abilities (WX18-042 on effect-immune signi); same lifetime as abilities_removed' },
  // 直前に手札へ戻した【トラップ】が居たゾーン（§5.3 `O-59`）。同じ解決内でしか使わないが、残骸をターンへ跨がせない。
  trap_removed_zones: { boundaries: ['turn-end'], reset: undefined, reason: 'zone memory for re-setting a trap where it was; must not cross turns' },
  // 🔴「このターン次にアタックしたとき無効にされる」＝型コメントに期間が書いてあるのに**失効地点が1つも
  //   無く永続していた**（§6.4 O-3 続き489 で発見。`signi_deploy_power_limit` と同じクラス）。
  //   消費は「そのカードがアタックしたとき」だけなので、**アタックしなければゲーム終了まで残る**＝
  //   `SPDi43-24-E2` のような防御札（相手は狙われたユニットでアタックしなければよい）で必ず踏む。
  negated_attacks: { boundaries: ['turn-end'], reset: undefined, reason: 'attack negations registered for the current turn; consumed on attack or expired here' },
  negated_attacks_every: { boundaries: ['turn-end'], reset: undefined, reason: 'this-turn attack negation that applies to every attack of the target' },
  // 上の回避コスト（手札N枚捨て）は同じ寿命。
  negated_attacks_escape: { boundaries: ['turn-end'], reset: undefined, reason: 'escape cost of negated_attacks; same lifetime' },
  // 追加アタックフェイズ開始時の本文は、そのフェイズで消化する。未消化の残骸をターンを跨がせない。
  pending_extra_attack_phase_start_effects: { boundaries: ['turn-end'], reset: undefined, reason: 'extra attack phase start effects are consumed in that phase; no carry-over' },
  // 🔴ルリグの能力喪失（`OPP_LRIG_LOSE_ABILITY`／`SELF_LRIG_LOSE_ABILITY`）も型コメントは「このターン」なのに
  //   **失効地点が手書き2箇所しか無かった**（§6.4 O-10 続き509 で発見。`negated_attacks` と同じクラス）。
  //   しかも手書きは**自分側の turn-end 経路だけ**で、`OPP_LRIG_LOSE_ABILITY` が書き込むのは**相手側**＝
  //   相手ターンを跨いだ経路では**ゲーム終了までルリグが能力を失ったまま**になりうる。
  lrig_abilities_disabled: { boundaries: ['turn-end'], reset: undefined, reason: 'lrig ability loss for the current turn; both players expire at the boundary' },
  lrig_attack_negate_immune_attack: { boundaries: ['turn-end', 'consume'], reset: undefined, reason: 'O-555(l): negate immunity for the current lrig attack only; next declaration overwrites it' },
  lrig_abilities_lost_cont: { boundaries: ['turn-end'], reset: undefined, reason: 'O-606: copy of a continuous lrig ability loss; re-settled by rule checks, and the granting continuous ends with the turn' },
  lrig_abilities_disabled_except: { boundaries: ['turn-end'], reset: undefined, reason: 'O-555(h): the ability kept by "lose abilities other than this one"; expires with lrig_abilities_disabled' },
  // キーの能力喪失（§6.4 O-16(b)）も「このターン」限定。⚠登録前は BattleScreen の turn-end 4経路のうち
  //   2経路でしか手書きクリアされておらず、普通にターンを終えるとキー能力が**永久に**戻らなかった。
  keys_abilities_disabled: { boundaries: ['turn-end'], reset: undefined, reason: 'all-keys ability loss for the current turn' },
  // 「次のあなたのメインフェイズまで」の基本リミット上書き（§6.4 O-3 続き492・`WXK01-002-E2`）。
  // ⚠**ターン終了では消えない**＝相手のターンを丸ごと跨ぐのが原文どおり。失効は main-phase-start の1点。
  lrig_base_limit_override: { boundaries: ['main-phase-start'], reset: undefined, reason: 'base lrig limit override lasting until the owner next enters MAIN' },
  // 同じ期間のドローフェイズ置換（次のドローフェイズは次のメインフェイズより前なので必ず1回使える）。
  draw_phase_replacement: { boundaries: ['main-phase-start'], reset: undefined, reason: 'draw-phase replacement lasting until the owner next enters MAIN' },
  // 🔴2026-12-21＝失効は**エナフェイズ終了時**（グロウフェイズに入る前）。旧＝メインフェイズ開始で、超過のルール処理をグロウで避けられた。
  lrig_limit_mod_until_own_energy_phase_end: { boundaries: ['energy-phase-end'], reset: undefined, reason: 'lrig limit modifier lasting until the owner next leaves ENERGY' },
  lrig_limit_mod_until_own_energy_phase_end_by_source: { boundaries: ['energy-phase-end'], reset: undefined, reason: 'source-bound lrig limit modifiers expire at the same energy-phase boundary' },
  // 🆕2026-12-05「次の〈持ち主の〉メインフェイズ終了時まで」（`WXDi-P16-047-E2`）＝持ち主のアタックフェイズ開始で失効。
  //   ⚠`attack-phase-start` は**ターンプレイヤーの state だけ**に掛かる＝相手のターン中に積んだ分は持ち主のターンまで残る。
  //   ⚠持ち主のアタックフェイズが飛ばされた形は `clearEndingPlayerTurnState`（ターンを終える側だけ）が拾う。
  lrig_limit_mod_main_phase: { boundaries: ['attack-phase-start', 'turn-end'], reset: undefined, reason: 'lrig limit modifier that lasts only during the owner main phase (O-588)' },
  lrig_limit_mod_until_own_main_phase_end: { boundaries: ['attack-phase-start'], reset: undefined, reason: 'lrig limit modifier bound to the center lrig, lasting until the owner leaves their next MAIN phase' },
} as const satisfies Partial<Record<keyof PlayerState, TurnScopedSpec>>;

/** ターン限定フィールドの唯一の実行時レジストリ。各フィールドは上のどちらかに1回だけ現れる。 */
export const TURN_SCOPED_STATE_FIELDS = {
  ...CONVENTION_TURN_SCOPED_STATE,
  ...IRREGULAR_TURN_SCOPED_STATE,
} as const;

export type TurnScopedPlayerStateField = keyof typeof TURN_SCOPED_STATE_FIELDS;

function freshResetValue(value: TurnScopedResetValue): TurnScopedResetValue {
  return Array.isArray(value) ? [] : value;
}

function resetBoundary(state: PlayerState, boundary: Exclude<TurnScopedBoundary, 'consume'>): PlayerState {
  const next: PlayerState = { ...state };
  const writable = next as unknown as Record<string, unknown>;
  for (const [field, spec] of Object.entries(TURN_SCOPED_STATE_FIELDS)) {
    if (spec.boundaries.includes(boundary as never)) writable[field] = freshResetValue(spec.reset);
  }
  return next;
}

function consumeField(state: PlayerState, field: TurnScopedPlayerStateField): PlayerState {
  const spec = TURN_SCOPED_STATE_FIELDS[field];
  if (!(spec.boundaries as readonly TurnScopedBoundary[]).includes('consume')) {
    throw new Error(`${field} is not consumption-scoped`);
  }
  return { ...state, [field]: freshResetValue(spec.reset) };
}

/**
 * 「このターンと次のターンの間」の配置禁止をグローバルターン終了ごとに1つ減らす（§6.4 O-3）。
 * ⚠固定リセット値のレジストリ（`resetBoundary`）では表せない**カウントダウン**なので個別に扱う。
 */
function advanceSigniDeployBans(bans: PlayerState['signi_deploy_bans']): PlayerState['signi_deploy_bans'] {
  // 🆕§5.3 `O-314`（2026-09-12）＝`fromNextTurn`（「次のターンから効く」予約）は**ここで解除する**＝
  //   `{turnsRemaining:2, fromNextTurn:true}` は「このターンは無効／次のターンだけ有効」になる（`WXK05-001-E2`）。
  const next = (bans ?? [])
    .map(ban => ({ ...ban, turnsRemaining: ban.turnsRemaining - 1, fromNextTurn: undefined }))
    .filter(ban => ban.turnsRemaining > 0);
  return next.length > 0 ? next : undefined;
}

/**
 * 「このターンと次のターンの間、対戦相手の効果によって〈ゾーン〉のカードは移動しない」を
 * グローバルターン終了ごとに1つ減らす（§6.4 O-3 続き493・`signi_deploy_bans` と同じ形）。
 * ⚠🔴旧 `prevent_opp_trash_from` は**失効地点が1つも無く永続していた**（`WXK10-083-E1`）。
 */
function advanceOppMoveImmunity(entries: PlayerState['opp_move_immunity']): PlayerState['opp_move_immunity'] {
  const next = (entries ?? [])
    .map(entry => ({ ...entry, turnsRemaining: entry.turnsRemaining - 1 }))
    .filter(entry => entry.turnsRemaining > 0);
  return next.length > 0 ? next : undefined;
}

/**
 * 「〈期間〉、あなたのセンタールリグは〈タイプ〉を追加で得る」をグローバルターン終了ごとに1つ減らす
 * （§6.4 O-3 続き498・上2つと同じ形）。⚠恒久版 `lrig_gained_types` はここでは触らない。
 */
function advanceGainedLrigTypes(
  entries: PlayerState['lrig_gained_types_timed'],
): PlayerState['lrig_gained_types_timed'] {
  const next = (entries ?? [])
    .map(entry => ({ ...entry, turnsRemaining: entry.turnsRemaining - 1 }))
    .filter(entry => entry.turnsRemaining > 0);
  return next.length > 0 ? next : undefined;
}

/**
 * 「次の対戦相手のターン（終了時まで）、〜シグニでアタックできない」を1つ減らす（§6.4 O-4 続き499）。
 * ⚠`turnsRemaining` を持たない ban は**そのターンだけ**＝ここで消える（従来どおり）。
 */
function advanceSigniAttackBans(
  bans: PlayerState['signi_attack_bans_this_turn'],
): PlayerState['signi_attack_bans_this_turn'] {
  // ⚠T3 トリップワイヤは全 turn-end フィールドへ**番兵値**（`true` 等）を入れて一括クリアを検査するので、
  //   配列以外が来る前提で守る（守らないと計器のほうが落ちる）。
  if (!Array.isArray(bans)) return undefined;
  const next = bans
    .filter(ban => (ban.turnsRemaining ?? 1) > 1)
    .map(ban => ({ ...ban, turnsRemaining: (ban.turnsRemaining ?? 1) - 1 }));
  return next.length > 0 ? next : undefined;
}

/**
 * `cost_modifiers`（`execCostIncrease` が積む使用コスト修正）をグローバルターン終了で失効させる（§5.3 `O-126`）。
 * ⚠固定リセット値のレジストリでは表せない（エントリごとに `until` が違う）ので `advanceSigniDeployBans` と
 *   同じ個別扱いにする。
 * 🔴**登録前は BattleScreen の turn-end 4経路が「ターンプレイヤー側だけ」手書きで落としていた**＝
 *   「対戦相手のコストを増やす」を**自分のターン**に使うと修正は相手（＝非ターンプレイヤー）の state に載るので、
 *   相手のターンを**丸ごと1ターン余分に**生き延びた（`lrig_abilities_disabled` と同じクラスの穴）。
 * ⚠`NEXT_TURN` は「次のターンいっぱい」＝ここで `END_OF_TURN` へ**昇格**させ、次の境界で落とす
 *   （`abilities_removed_next_turn` の2スロット式を `until` タグ1本で表した形）。
 */
function advanceCostModifiers(mods: PlayerState['cost_modifiers']): PlayerState['cost_modifiers'] {
  // ⚠T3 トリップワイヤは全 turn-end フィールドへ番兵値を入れるので、配列以外が来る前提で守る。
  if (!Array.isArray(mods)) return undefined;
  const next = mods
    .filter(m => m.until !== 'END_OF_TURN')
    .map(m => (m.until === 'NEXT_TURN' ? { ...m, until: 'END_OF_TURN' as const } : m));
  return next.length > 0 ? next : undefined;
}

/**
 * 🆕**`UNTIL_NEXT_OWN_TURN_END` の寿命を1つ進める**（2026-09-02・§5.3 `O-186`）。
 * ⚠**グローバルターン終了の回数**で数える（誰のターンかは見ない）＝`clearTurnEndScopedState` は
 *   毎ターン終了時に**両プレイヤーの state**へ適用されるので、置いた側／置かれた側のどちらに
 *   載っていても同じ回数だけ減る。
 * @returns 生き残ったエントリ（`turnEnds` を1減らしたもの）と、その cardNum 一覧
 */
function advanceUntilNextOwnTurn(
  map: PlayerState['abilities_removed_until_next_own_turn'],
): { next: PlayerState['abilities_removed_until_next_own_turn']; survivors: string[] } {
  // ⚠T3 トリップワイヤは全 turn-end フィールドへ番兵値を入れるので、object 以外が来る前提で守る。
  if (!map || typeof map !== 'object' || Array.isArray(map)) return { next: undefined, survivors: [] };
  const next: Record<string, number> = {};
  const survivors: string[] = [];
  for (const [cardNum, n] of Object.entries(map)) {
    if (typeof n !== 'number') continue;
    const left = n - 1;
    if (left <= 0) continue;          // このターン終了で失効
    next[cardNum] = left;
    survivors.push(cardNum);
  }
  return { next: Object.keys(next).length > 0 ? next : undefined, survivors };
}

/**
 * 🆕**`UNTIL_NEXT_OWN_TURN_END` の基本レベル上書きを1ターン進める**（2026-09-12・§5.3 `O-331`）。
 * ⚠`advanceUntilNextOwnTurn`（`Record<string, number>`）とは値の形が違う（`{level, turnEnds}`）ので別関数。
 * ⚠T3 トリップワイヤは全 turn-end フィールドへ番兵値を入れるので、object 以外が来る前提で守る。
 */
function advanceBaseLevelUntilNextOwnTurn(
  map: PlayerState['base_level_overrides_until_next_own_turn'],
): PlayerState['base_level_overrides_until_next_own_turn'] {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return undefined;
  const next: Record<string, { level: number; turnEnds: number }> = {};
  for (const [cardNum, entry] of Object.entries(map)) {
    if (!entry || typeof entry.level !== 'number' || typeof entry.turnEnds !== 'number') continue;
    const left = entry.turnEnds - 1;
    if (left <= 0) continue;          // このターン終了で失効
    next[cardNum] = { level: entry.level, turnEnds: left };
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** 🆕`UNTIL_NEXT_OWN_TURN_END` のパワー修整を1ターン進める（§5.3 `O-186`）。 */
function advancePowerModsUntilNextOwnTurn(
  mods: PlayerState['power_mods_until_next_own_turn'],
): PlayerState['power_mods_until_next_own_turn'] {
  if (!Array.isArray(mods)) return undefined;
  const next = mods
    .map(m => ({ ...m, turnEnds: (m.turnEnds ?? 0) - 1 }))
    .filter(m => m.turnEnds > 0);
  return next.length > 0 ? next : undefined;
}

/**
 * 🆕**「〈期間〉、〈フィルタ〉対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」の期間**
 * （§5.3 `O-299` 第262バッチ・2026-09-11・`WX24-P4-002-E1`③「このターンと次のターンの間」）。
 * 🔴**旧実装は `banish_redirect`（boolean）で、turn-end で消える＝1ターンしか効かなかった**（過小）。
 * ⚠グローバルターン終了ごとに1減らし、0 になったものを落とす（`advancePreventDamageWindows` と同じ作法）。
 */
function advanceLeaveToTrashWindows(
  windows: PlayerState['leave_to_trash_windows'],
): PlayerState['leave_to_trash_windows'] {
  if (!Array.isArray(windows)) return undefined;
  const next = windows
    .map(w => ({ ...w, turnsRemaining: (w.turnsRemaining ?? 0) - 1 }))
    .filter(w => w.turnsRemaining > 0);
  return next.length > 0 ? next : undefined;
}

/**
 * 🆕2026-10-21＝**ターンを終えるプレイヤーだけ**の「このターン」の状態を消す（3つのターン終了経路の共通部分）。
 * 🔴旧＝この一覧は**経路ごとの手書き**だった＝通常の終了（`phaseAdvance.ts`）89個／手札を捨てる終了（`endDiscard.ts`）70個／
 *   **CPU のターン終了（`cpuTurn.ts`）は34個**＝CPU のターンでは「グロウ禁止」「ルリグへのダメージ無効」「ライフバースト抑制」
 *   「次のスペルのコスト軽減」などが**ターンを越えて残り**、人間も**手札を捨てたかどうかで**残る状態が変わった（自己対戦の golden 較正で発見）。
 * ⚠**両者を一律に消す登録表（`TURN_SCOPED_STATE_FIELDS`）とは別物**＝ここのキーは「相手の次のターンまで」相手の state に積まれる形
 *   （`draw_limit`＝対戦相手の次のドロー上限）を含むので、**ターンを終える側にだけ**掛ける。
 * ⚠**予約の処理（ターン終了時の除外 `pending_exile_nums` 等）を終えた後の state に掛ける**。
 * ⚠一覧の正はここ＝新しい「このターン」のキーはここ（両者なら登録表）へ足す。
 */
export function clearEndingPlayerTurnState(state: PlayerState): PlayerState {
  return {
    ...state,
    turn_end_energy_trash_targets: undefined,
    pending_exile_nums: undefined,
    turn_end_draw_count: undefined,
    end_turn_effects_resolved: undefined,
    signi_deploy_count_limit: undefined,
    actions_done: [],
    last_effect_draw_source: undefined,
    pending_crashed_cards: [],
    pending_crash_source_card_nums: [],
    crash_source_card_num: undefined,
    pending_crash_causes: [],
    crash_cause: undefined,
    attack_crashed_cards: undefined,
    prevent_next_damage: undefined,
    prevent_next_damage_reservations: undefined,
    damage_replace_mill: undefined,
    life_crash_replacements: undefined,
    turn_end_return_to_lrig_deck: undefined,
    last_summoned_resonas: undefined,
    banish_redirect: undefined,
    banish_redirect_target_nums: undefined,
    banish_redirect_battle_target_nums: undefined,
    banish_redirect_power0_target_nums: undefined,
    banish_redirect_by_source_nums: undefined,
    next_assist_grow_mods: undefined,
    next_grow_cost_reduction: undefined,
    banish_redirect_by_source_effect_nums: undefined,
    banish_redirect_once_source_nums: undefined,
    banish_redirect_to_hand: undefined,
    banish_redirect_to_exile: undefined,
    power0_banish_to_trash: undefined,
    power0_banish_to_trash_opp_only: undefined,
    double_power_minus_sources: undefined,
    suppress_life_burst: undefined,
    suppress_life_burst_once_source: undefined,
    prevent_lrig_damage: undefined,
    prevent_defeat: undefined,
    prevent_defeat_signi_level_lte: undefined,
    declared_number: undefined,
    declared_class: undefined,
    hand_signi_guard_enabled: undefined,
    lrig_limit_mod: undefined,
    lrig_limit_mod_until_own_main_phase_end: undefined,
    prevent_opp_guard: undefined,
    draw_limit: undefined,
    card_class_overrides: undefined,
    signi_color_overrides: undefined,
    signi_zone_blocks: undefined,
    attacked_signi_ids: undefined,
    signi_attack_once_limit: undefined,
    // 「次のあなたのターンまで」（掛けた側から見て）は追加ターンでも続く＝掛けた側のターンが始まるときに消す（`settleSourceTurnStart`）。
    signi_attack_once_per_attack_step: state.signi_attack_once_per_attack_step === 'until_source_turn' ? 'until_source_turn' : undefined,
    attacked_signi_count_at_attack_phase_start: undefined,
    signi_attack_each_once_limit: undefined,
    signi_attack_cost: undefined,
    lrig_attack_remaining: undefined,
    lrig_has_attacked: undefined,
    pending_signi_battle: undefined,
    pending_lrig_attack: undefined,
    pending_banish_substitute: undefined,
    banish_substitute_choice: undefined,
    pending_banish_destination: undefined,
    pending_rule_leave_choice: undefined,
    banish_destination_choice: undefined,
    banish_destination_choices: undefined,
    suppress_center_on_play: undefined,
    crash_to_trash_instead: undefined,
    crash_to_trash_next_crash_only: undefined,
    life_crash_counters: undefined,
    negate_opp_attacks: undefined,
    all_cont_effects_negated: undefined,
    turn_hand_discarded_count: undefined,
    turn_signi_returned_to_hand: undefined,
    turn_arts_used: undefined,
    turn_arts_used_names: undefined,
    turn_arts_used_colors: undefined,
    turn_pieces_used_names: undefined,
    banish_to_trash_by_self: undefined,
    coin_condition_signi_instances: undefined,
    deck_signi_level_override: undefined,
    reduce_next_on_play_cost: undefined,
    optional_discard_guard_enabled: undefined,
    turn_end_field_trash_targets: undefined,
    next_spell_uncounterable: undefined,
    next_spell_cost_reduction: undefined,
    next_spell_wild_cost_slot: undefined,
    next_arts_cost_reduction: undefined,
    next_lrig_act_cost_reduction: undefined,
    turn_specific_cost_reductions: undefined,
    turn_trigger_3rd_plant_down: undefined,
    turn_plant_down_count: undefined,
    is_betting_this_effect: undefined,
    is_boosting_this_effect: undefined,
    last_discarded_signi_power: undefined,
    last_discarded_signi_level: undefined,
    last_discarded_signi_class: undefined,
    cancel_current_signi_attack: undefined,
    signi_attack_cancelled_by_own: undefined,
    cancel_current_lrig_attack: undefined,
    no_damage_current_signi_attack: undefined,
  };
}

/** 現在のグローバルターン終了時に、どちらの PlayerState に載った値でも同じ規約で失効させる。 */
function clearTurnEndScopedStateRaw(state: PlayerState): PlayerState {
  const lifeCrashedLastTurn = state.life_crashed_this_turn ?? 0;
  // 🆕§5.3 `O-317`/`O-333`（2026-09-12）＝コイン技の発動台帳を「前のターン」スロットへ写す。
  //   ⚠**`effectId` まで写す**＝無効化する側が `effectsMap` から宣言を読み直して引き算するため。
  const coinAbilityLastTurn = state.coin_abilities_used_this_turn?.length
    ? [...state.coin_abilities_used_this_turn] : undefined;
  const reset = resetBoundary(state, 'turn-end');
  const nextOpponentTurnGrants = normalizeFieldGrants(
    state.field_grants_next_opp_turn,
    state.field_keyword_grants_next_opp_turn,
  );
  // 🆕**チェックゾーンに留まっているカードはターン終了時にトラッシュへ**（§5.3 `O-143`＝
  //   `WXDi-P11-006` の括弧書き「チェックゾーンにあるカードはターン終了時にトラッシュに置かれる」）。
  //   ⚠**リセットではなく移動**なので登録表（`resetBoundary`）ではここで書く。
  //   ⚠`field.check`（バースト確認中の1枚）は触らない＝あちらはバースト解決の経路が自分で片付ける。
  //   ⚠使用中のアーツ・ピース（`using_cards`）は動かさない＝行き先へは `settleUsingCards` が置く。
  const checkRest = idleCheckRest(reset);
  // safety は戻り値の最終段に置く。呼び出し側の古い値を spread し直して復活させない。
  return {
    ...reset,
    ...(checkRest.length > 0
      ? { trash: [...reset.trash, ...checkRest], field: { ...reset.field, check_rest: (reset.field.check_rest ?? []).filter(n => !checkRest.includes(n)) } }
      : {}),
    life_crashed_last_turn: lifeCrashedLastTurn,
    coin_abilities_used_last_turn: coinAbilityLastTurn,
    // 🆕2026-12-04＝「ターン終了時まで、それを覚醒状態にする」（`WX25-P2-018`・`WX25-P2-079`）の覚醒を外す。
    //   旧はどこでも外しておらず、次のターン以降も覚醒が残っていた（ふつうの覚醒は場を離れるまで＝こちらは触らない）。
    ...(state.awakened_until_turn_end?.length ? {
      awakened_signi: (reset.awakened_signi ?? []).filter(n => !state.awakened_until_turn_end!.includes(n)),
      awakened_until_turn_end: undefined,
    } : {}),
    // §6.4 O-3: `abilities_removed`／`keyword_abilities_removed` の失効は上の登録（resetBoundary）が行う。
    // ⚠**旧実装は turn-end 4経路のうち2本（手札上限の捨て札を挟む confirmEndDiscard 側）でしか
    //   手書きクリアしておらず**、最も普通の経路（捨て札なしでターンが終わる）では「ターン終了時まで
    //   能力を失う」が**次のターン以降も残り続けていた**（`temp_power_mods` / `keyword_grants` は同じ
    //   literal で消していたのにこの2つだけ抜けていた）。登録したので T2 トリップワイヤが再発を止める。
    // ⚠`abilities_removed_next_turn`（「次のターンの間」の予約）はここで **`abilities_removed` へ昇格**する。
    //   予約は次のターン中だけ生き、そのターンの終了時に上の登録が空へ戻す＝2スロット式の寿命になる。
    // 🆕**`UNTIL_NEXT_OWN_TURN_END` は「まだ寿命が残っている分」を書き戻す**（§5.3 `O-186`）＝
    //   `abilities_removed` は毎ターン終了時に予約から作り直されるので、ここへ合流しないと1ターンで消える。
    abilities_removed: [...new Set([
      ...(state.abilities_removed_next_turn ?? []),
      ...advanceUntilNextOwnTurn(state.abilities_removed_until_next_own_turn).survivors,
    ])],
    abilities_removed_until_next_own_turn: advanceUntilNextOwnTurn(state.abilities_removed_until_next_own_turn).next,
    // 🆕2026-12-22＝「効果によって得ている能力を失う」で止めていた長い付与を戻す。
    ...(state.keyword_grants_suspended_this_turn ? {
      keyword_grants_until_opp_turn: Object.entries(state.keyword_grants_suspended_this_turn).reduce(
        (m, [n, kws]) => ({ ...m, [n]: [...new Set([...(m[n] ?? []), ...kws])] }), state.keyword_grants_until_opp_turn ?? {}),
      keyword_grants_suspended_this_turn: undefined,
    } : {}),
    power_mods_until_next_own_turn: advancePowerModsUntilNextOwnTurn(state.power_mods_until_next_own_turn),
    // 🆕§5.3 `O-331`＝「次のあなたのターンのターン終了時まで」の基本レベル上書き。
    base_level_overrides_until_next_own_turn: advanceBaseLevelUntilNextOwnTurn(state.base_level_overrides_until_next_own_turn),
    abilities_removed_next_turn: undefined,
    // ⚠ルリグ側の能力喪失も同じ2スロット式（段2 第45バッチ・`RemoveAbilitiesAction.alsoCenterLrig`）。
    //   `lrig_abilities_disabled` 自身の失効は上の turn-end 登録が行う＝ここは予約の昇格だけ。
    lrig_abilities_disabled: state.lrig_abilities_disabled_next_turn ?? undefined,
    lrig_abilities_disabled_next_turn: undefined,
    // unsuffixed entries were active for the turn that just ended. Only explicit
    // NEXT_TURN reservations cross the boundary; turn start removes the suffix.
    // 🆕2026-12-05 `:FOLLOWING_TURN`（「次のターンの間」）＝この境界で有効にする＝**直後のターンだけ**効く（両プレイヤーとも境界ごとにここを1回通る）。
    blocked_actions: (state.blocked_actions ?? []).flatMap(actionId =>
      actionId.endsWith(':NEXT_TURN') ? [actionId]
        : actionId.endsWith(':FOLLOWING_TURN') ? [actionId.slice(0, -':FOLLOWING_TURN'.length)] : []).concat(keepSourceTurnBlocks(state)),
    field_grants_active: optionalFieldGrants([...keepSourceTurnFieldGrants(state), ...nextOpponentTurnGrants]),
    // 🆕2026-12-06＝2つ先のターンの予約を1段進める（次の境界で active）。
    field_grants_next_opp_turn: state.field_grants_after_next_turn?.length ? state.field_grants_after_next_turn : undefined,
    field_grants_after_next_turn: undefined,
    field_keyword_grants_active: undefined,
    field_keyword_grants_next_opp_turn: undefined,
    prevent_damage_windows: advancePreventDamageWindows(state.prevent_damage_windows),
    leave_to_trash_windows: advanceLeaveToTrashWindows(state.leave_to_trash_windows),
    cost_modifiers: advanceCostModifiers(state.cost_modifiers),
    // ⚠パワー配置制限（旧 `signi_deploy_power_limit`）もここへ統合した＝原文は「このターンと次のターン」なのに
    //   **どこでもクリアされておらず永続していた**（§6.4 O-3 続き487 で発見）。
    signi_deploy_bans: advanceSigniDeployBans(state.signi_deploy_bans),
    // ⚠**移動不可の期間つき予約もここでしか減らない**（旧 `prevent_opp_trash_from` は永続していた）。
    // 🆕§5.3 `O-555`(m)＝「次の対戦相手のターンの間」の予約をここで有効へ移す（減算の後に足す＝次のターンいっぱい効く）。
    opp_move_immunity: (() => {
      const kept = advanceOppMoveImmunity(state.opp_move_immunity) ?? [];
      const merged = [...kept, ...(state.opp_move_immunity_next_turn ?? [])];
      return merged.length ? merged : undefined;
    })(),
    opp_move_immunity_next_turn: undefined,
    // ⚠**期間つきで得たルリグタイプもここでしか減らない**（§6.4 O-3 続き498＝上2つと同じ規約）。
    lrig_gained_types_timed: advanceGainedLrigTypes(state.lrig_gained_types_timed),
    // ⚠アタック禁止も**期間つきの分だけ**持ち越す（§6.4 O-4 続き499）。
    //   レジストリの一括リセットは「そのターンだけ」の分を消す役割なので、ここで復元する。
    signi_attack_bans_this_turn: advanceSigniAttackBans(state.signi_attack_bans_this_turn),
    // 🆕2026-12-22（§5.3 `O-605`）＝得た能力も期間つきの分（`grantedTurns`）だけ持ち越す。
    granted_effects: advanceGrantedEffects(state.granted_effects),
  };
}

/** 「次の対戦相手のターン終了時まで」得た能力（`CardEffect.grantedTurns`）を1ターン減らして残す。ほかは消える。 */
function advanceGrantedEffects(granted: PlayerState['granted_effects']): PlayerState['granted_effects'] {
  if (!granted || typeof granted !== 'object') return undefined;
  const next = Object.entries(granted).flatMap(([num, effs]) => {
    const kept = (Array.isArray(effs) ? effs : []).filter(e => (e.grantedTurns ?? 1) > 1).map(e => ({ ...e, grantedTurns: e.grantedTurns! - 1 }));
    return kept.length > 0 ? [[num, kept] as const] : [];
  });
  return next.length > 0 ? Object.fromEntries(next) : undefined;
}

/**
 * `FORCE_END_TURN`（「このターンを終了する」）の盤面処理を1本にまとめる（§5.3 `O-117`）。
 *
 * 🔴**抽出前はスタック解決経路（`BattleScreen` の `result.forceEndTurn` 分岐）にしか無く、
 *   カットイン窓の解決経路（`handleCutinUse`）は `result.forceEndTurn` を一度も読んでいなかった。**
 *   `WX05-016`（エンドホール）は **Timing がスペルカットインだけ**＝あの経路が唯一の実行路なので、
 *   条件を正しくしても**ターンは一度も終わらなかった**（実機 `b21end5colors` で発見）。
 *
 * @param activeState いまのターンプレイヤーの状態（ターン終了側）
 * @param nextState   次のターンプレイヤーの状態（アップ処理を受ける側）
 */
export function applyForcedTurnEnd(
  activeState: PlayerState, nextState: PlayerState,
  /** 🆕2026-12-05＝カード効果の「アップしない」（`collectInfectedNoUpZones`）を読む材料。省略＝凍結だけで決める（テスト用）。 */
  materials?: { effectsMap: Map<string, import('../../../types/effects').CardEffect[]>; cardMap: Map<string, import('../../../types').CardData> },
): { activeAfter: PlayerState; nextAfter: PlayerState; keepTurn: boolean; log?: string } {
  // 🆕🔴**§5.6 `C-9` `R-27`（2026-09-17 ユーザー裁定）＝強制終了でも予約済みの追加ターンは開始する。**
  //   旧はこの関数が**常に交代する**前提で、`resolveTurnHandover` を見ていなかった＝
  //   「追加ターンを得た状態で『このターンを終了する』を受ける」と**追加ターンが消えて相手のターンになる**。
  //   ⚠交代判定は通常のターン終了3経路と**同じ `resolveTurnHandover` 1本**（軸を足すならあちらへ）。
  const handover = resolveTurnHandover(activeState, nextState);
  const oppBase = handover.consumeOpponent(nextState);
  /** ターンを終える側の一時状態をクリア。 */
  // 🆕2026-10-21＝通常のターン終了と同じく**ターン終了時の除外を処理してから**「このターン」の一覧（`clearEndingPlayerTurnState`）も消す
  //   （旧＝`actions_done` と登録表だけ＝強制終了のターンではグロウ禁止・ダメージ無効などが残った）。
  const endTurnClear = (state: PlayerState): PlayerState => clearTurnEndScopedState(clearEndingPlayerTurnState(resolvePendingExiles({
    ...state,
    actions_done: [],
  }, true)));
  /** これからターンを行う側＝シグニをアップ（凍結中はアップせず凍結解除）＋次ターン予約の昇格。 */
  const startTurn = (state: PlayerState, other: PlayerState): PlayerState =>
    activateNextTurnSigniZoneBlocks(activateNextTurnDeployCountLimit(clearTurnEndScopedState({
      ...state,
      // 出自マーカー本体はUP開始時の funnel でクリア
      signi_played_from_trash: undefined, signi_played_from_deck: undefined, signi_placed_by_source: undefined,
      signi_deploy_count_limit: undefined, // 配置数制限（相手にかけられた分）を自分のターン開始時にリセット
      ...upPhasePatch(state,
        materials ? collectInfectedNoUpZones(state, other, materials.effectsMap, materials.cardMap) : []),
    })).state);
  // 通常＝交代する（アップを受けるのは相手）。
  if (!handover.keepTurn) {
    // ⚠「このターン」を消してから予約を有効にする（逆だと、次の相手ターンのダメージ無効が消える）。
    return { activeAfter: handover.consumeTurnEnder(endTurnClear(activeState)), nextAfter: startTurn(oppBase, activeState), keepTurn: false };
  }
  // 追加ターン／相手のターンスキップ＝**ターンを終えた側がもう一度ターンを行う**＝アップもその側が受ける
  //   （規則は `upPhase.ts` の `upPhaseRecipient` と同じ読み）。
  return {
    // ⚠`startTurn` も「このターン」を消す＝追加ターンの印（`in_extra_turn_this_turn`）はその後に立てる。
    activeAfter: handover.consumeTurnEnder(startTurn(endTurnClear(activeState), nextState)),
    nextAfter: clearTurnEndScopedState(oppBase),
    keepTurn: true,
    ...(handover.log ? { log: handover.log } : {}),
  };
}

/** 次の自分ターン開始時の履歴切替と、各予約→active 昇格を一括する。 */
export function activateTurnStartScopedState(state: PlayerState): PlayerState {
  const reset = resetBoundary(state, 'turn-start');
  const activeFieldGrants = normalizeFieldGrants(state.field_grants_active, state.field_keyword_grants_active);
  const nextTurnFieldGrants = normalizeFieldGrants(state.field_grants_next_turn, state.field_keyword_grants_next_turn);
  const activatedBlockedActions = (state.blocked_actions ?? []).map(actionId =>
    actionId.endsWith(':NEXT_TURN') ? actionId.slice(0, -':NEXT_TURN'.length) : actionId);
  return {
    ...reset,
    blocked_actions: activatedBlockedActions,
    // 「次の対戦相手のターンの間、〜のスペルを使用できない」の予約→active 昇格（§6.4 O-3・`PR-K046-E1`）。
    blocked_card_names: [...(state.blocked_card_names ?? []), ...(state.blocked_card_names_next_turn ?? [])],
    blocked_card_names_next_turn: undefined,
    // 「このターンと次のターンの間、〜と名前の異なるアーツとピースを使用できない」の次ターン分（§5.3 `O-543`）。
    ...(state.arts_piece_name_whitelist_next_turn
      ? { arts_piece_name_whitelist_this_turn: state.arts_piece_name_whitelist_next_turn, arts_piece_name_whitelist_next_turn: undefined }
      : {}),
    // 「次のあなたのターン終了時、〜」の予約→active 昇格（§6.4 O-4）。
    // ⚠ここで昇格させないと `ON_TURN_END` が**予約したそのターン**で拾ってしまう。
    pending_own_turn_end_effects: [
      ...(state.pending_own_turn_end_effects ?? []),
      ...(state.pending_next_own_turn_end_effects ?? []),
    ].length > 0
      ? [...(state.pending_own_turn_end_effects ?? []), ...(state.pending_next_own_turn_end_effects ?? [])]
      : undefined,
    pending_next_own_turn_end_effects: undefined,
    // 🔴§5.3 `O-278`（2026-09-08）＝**値ごと**移す。旧実装は `? true :` で潰しており、
    //   「センタールリグと完全に同一のルリグタイプに限る」という範囲が**移し替えの1行で消えていた**。
    free_grow_this_turn: state.free_grow_next_turn ? state.free_grow_next_turn : undefined,
    free_grow_next_turn: undefined,
    grow_ignore_level_this_turn: state.grow_ignore_level_next_turn ?? undefined,
    grow_ignore_level_next_turn: undefined,
    must_attack_signi: state.must_attack_signi_next_turn ? true : undefined,
    must_attack_signi_next_turn: undefined,
    must_attack_infected_only: state.must_attack_signi_next_turn
      ? (state.must_attack_infected_only_next_turn ?? false)
      : undefined,
    must_attack_infected_only_next_turn: undefined,
    field_grants_active: optionalFieldGrants([...activeFieldGrants, ...nextTurnFieldGrants]),
    field_grants_next_turn: undefined,
    field_keyword_grants_active: undefined,
    field_keyword_grants_next_turn: undefined,
  };
}

/** ON_ATTACK_PHASE_START の収集より前に、当該フェイズの離場履歴を空にする。 */
function clearAttackPhaseScopedStateRaw(state: PlayerState): PlayerState {
  // 🆕2026-12-05＝「各シグニアタックステップに合計一度」の数え始め（ここが唯一の書き手）。
  const reset = { ...resetBoundary(state, 'attack-phase-start'),
    attacked_signi_count_at_attack_phase_start: state.attacked_signi_ids?.length ?? 0 };
  // 🆕§5.3 `O-510`（2026-09-16）＝「次のターンの**メインフェイズの間**」の能力喪失はここで解ける。
  //   ⚠**その分だけ抜く**＝`abilities_removed` には別の効果由来の分も入っているので、丸ごと空にしない。
  // ⚠**`reset` ではなく `state` から読む**＝このキーは上の登録で
  //   `attack-phase-start` 境界に入っているので、`resetBoundary` の後はもう空になっている。
  if (reset.field_grants_active?.some(g => g.untilMainPhaseEnd)) {
    const kept = reset.field_grants_active.filter(g => !g.untilMainPhaseEnd);
    reset.field_grants_active = kept.length ? kept : undefined;
  }
  const untilAttack = state.abilities_removed_until_attack_phase ?? [];
  if (untilAttack.length === 0) return reset;
  const remaining = (reset.abilities_removed ?? []).filter(n => !untilAttack.includes(n));
  return {
    ...reset,
    abilities_removed: remaining,
    abilities_removed_until_attack_phase: undefined,
  };
}

/**
 * 「次のあなたのエナフェイズ終了時まで」を、そのプレイヤーが**エナフェイズを出る1点**（グロウフェイズ、飛ばされたならメインフェイズに入るとき）で失効させる。
 * 呼ぶのは `applyPhaseEntryState`（人間と CPU が同じ1本）。
 */
export function clearEnergyPhaseEndScopedState(state: PlayerState): PlayerState {
  const grants = state.lrig_granted_auto_effects;
  if (!state.lrig_limit_mod_until_own_energy_phase_end && !state.lrig_limit_mod_until_own_energy_phase_end_by_source
    && !grants?.some(e => e.untilOwnEnergyPhaseEndGrant)) return state;
  const kept = grants?.filter(e => !e.untilOwnEnergyPhaseEndGrant);
  return { ...resetBoundary(state, 'energy-phase-end'), lrig_granted_auto_effects: kept?.length ? kept : undefined };
}

/**
 * 「次のあなたのメインフェイズまで」（§6.4 O-3 続き492）の予約を、**そのプレイヤーがメインフェイズへ
 * 入る1点**で失効させる。`ON_MAIN_PHASE_START` の収集と同じ場所（人間 / CPU の2経路）で呼ぶ。
 *
 * 🔑**ターン境界（`clearTurnEndScopedState`）では消さない**＝原文は相手のターンを丸ごと跨ぐ。
 * 「期間つき」と書いたフィールドは失効地点を1つに固定する（続き487/489 で2回、失効地点が
 * 1つも無いフィールドが永続していた）。
 */
function clearMainPhaseScopedStateRaw(state: PlayerState): PlayerState {
  const reset = resetBoundary(state, 'main-phase-start');
  const windows = (state.prevent_damage_windows ?? []).filter(w => w.expires !== 'MY_NEXT_MAIN_PHASE');
  // 🆕§5.3 `O-510`（2026-09-16）＝「次のターンの**メインフェイズの間**」の予約をここで**昇格**させる。
  //   🔑昇格と同時に `abilities_removed_until_attack_phase` へ印を残し、
  //     `clearAttackPhaseScopedState`（ATTACK_ARTS へ入る1点）でその分だけ抜く。
  //   ⚠予約は**ターン境界を跨ぐ**（自ターンに置いて相手ターンの MAIN で使う）ので、消費はこの1点だけ。
  const reservedMain = state.abilities_removed_next_main_phase ?? [];
  const promoted = reservedMain.length > 0
    ? {
        abilities_removed: [...new Set([...(reset.abilities_removed ?? []), ...reservedMain])],
        abilities_removed_until_attack_phase: [
          ...new Set([...(reset.abilities_removed_until_attack_phase ?? []), ...reservedMain]),
        ],
        abilities_removed_next_main_phase: undefined,
      }
    : {};
  return {
    ...reset,
    prevent_damage_windows: windows.length > 0 ? windows : undefined,
    ...promoted,
  };
}

/** 無料グロウを実行した時点で権利を消費する。未消費でも clearTurnEndScopedState が安全に失効させる。 */
export function consumeFreeGrowThisTurn(state: PlayerState): PlayerState {
  return consumeField(state, 'free_grow_this_turn');
}

/** 🆕§5.3 `O-543`＝「代わりにこの能力を失う」で【ガード】した時点で消費する（`WX26-P1-002`）。 */
export function consumeGuardAltLoseAbility(state: PlayerState): PlayerState {
  return consumeField(state, 'guard_alt_lose_ability_this_turn');
}

/** 対象スペルを打ち消した時点で予約を消費する。未消費でも clearTurnEndScopedState が安全に失効させる。 */
/** 🆕2026-12-04＝カットインの「選んだ肢」で打ち消せるスペルの印を、スペルの解決時に消す。 */
export function consumeCounterableSpellThisTurn(state: PlayerState): PlayerState {
  return consumeField(state, 'counterable_spell_this_turn');
}
export function consumeSpellNegationThisTurn(state: PlayerState): PlayerState {
  return consumeField(state, 'spell_negated_this_turn');
}

/**
 * 🆕**《黒×0》（`ACTIVATE_COST_ZERO_BLACK`＝`WD08-001-E1`）を消費する**（§5.6 `C-0`・2026-09-20）。
 * 原文「**次に**それの【起】能力を使用する場合」＝**一発**なので、その【起】を撃った時点で落とす。
 * ⚠**funnel の外で `activate_cost_zero_signi: undefined` を書かないこと**（T2 が検出する）。
 * ⚠**乗っていない札の【起】では落とさない**（別の札に乗った権利を巻き添えで消さない）。
 */
export function consumeActivateCostZero(state: PlayerState, cardNum: string): PlayerState {
  return state.activate_cost_zero_signi === cardNum ? consumeField(state, 'activate_cost_zero_signi') : state;
}

/**
 * 宣言数字を**消費**する（§6.4 O-10・続き512）。
 * 「数字を宣言してデッキトップと比べる」型の効果は、比較し終えた時点で宣言値を捨てる＝
 * `declared_guard_restrict_level`（＝相手のガード制限）に残すと**原文にないガード制限が漏れる**。
 * ⚠**funnel の外で `declared_guard_restrict_level: undefined` を書かないこと**（T2 が検出する）。
 */
export function consumeDeclaredGuardRestrictLevel(state: PlayerState): PlayerState {
  return consumeField(state, 'declared_guard_restrict_level');
}

/**
 * ピース応答窓を**閉じる**（§6.4 O-10・続き518）。
 * ⚠**funnel の外で `team_piece_cutin_window: undefined` を書かないこと**（T2 が検出する）。
 *   窓の開閉は「開く＝フロー」「閉じる＝この1関数」に固定する＝閉じ忘れが1箇所に集まる。
 */
export function closeTeamPieceCutinWindow(state: PlayerState): PlayerState {
  return consumeField(state, 'team_piece_cutin_window');
}

/**
 * 使用したスペルを**チェックゾーンへ置く**（§5.3 `O-138`・解決待ちのあいだだけ）。
 * ⚠`field.check` へは入れない＝あれは【ライフバースト】確認中の1枚のスロットで、
 *   置くと確認モーダルが開いて盤面が固まる（§5.3 `O-143` で踏んだ罠）。
 */
export function openSpellCheckZone(state: PlayerState, instanceId: string): PlayerState {
  return { ...markUsedInCheck(state, instanceId), spell_in_check_zone: instanceId };
}

/**
 * 解決待ちスペルのチェックゾーン在席を**閉じる**（§5.3 `O-138`）。
 * ⚠**funnel の外で `spell_in_check_zone: undefined` を書かないこと**（T2 が検出する）。
 */
export function closeSpellCheckZone(state: PlayerState): PlayerState {
  return consumeField(state, 'spell_in_check_zone');
}

/**
 * 🆕ダメージ置換（「代わりに〜してもよい」）の**被害側の決定を消費する**（§5.3 `O-414`）。
 *
 * 🔴**このクラッシュ1回ぶん**＝置換が成立しなかった経路（防止・バリア・ライフ0）でも呼ぶ。
 *   呼ばないと**次のアタックのダメージまで同じ決定で置換される**。
 * ⚠**funnel の外で `life_crash_replace_choice: undefined` を書かないこと**（T2 が検出する）＝
 *   読み書きは `screens/battle/attack/lifeCrashReplace.ts`（再エクスポート）と clearTurnEndScopedState だけ。
 * ⚠問い合わせ中の印（`pending_life_crash_replace`）も一緒に落とす＝決定が出た時点で問いは終わっている。
 */
/**
 * 🆕§5.3 `O-555`(l)＝「次にこのルリグがアタックしたとき、無効にならず」の予約を、センタールリグのアタック宣言で
 * **このアタックの印**（`lrig_attack_negate_immune_attack`）へ移す。予約が無ければこのアタックの印を外す（前のアタックの分）。
 */
export function moveLrigAttackNegateImmuneToAttack(state: PlayerState): PlayerState {
  if (!state.lrig_attack_negate_immune_this_turn) {
    return state.lrig_attack_negate_immune_attack ? consumeField(state, 'lrig_attack_negate_immune_attack') : state;
  }
  return { ...consumeField(state, 'lrig_attack_negate_immune_this_turn'), lrig_attack_negate_immune_attack: true };
}

export function consumeLifeCrashReplaceDecision(state: PlayerState): PlayerState {
  if (state.life_crash_replace_choice === undefined && state.pending_life_crash_replace === undefined) return state;
  return { ...consumeField(state, 'life_crash_replace_choice'), pending_life_crash_replace: undefined };
}

/**
 * ダメージの発生印を**消す**（§5.3 `O-160`）。クラッシュ解決 funnel が読んだ直後に呼ぶ。
 * ⚠**funnel の外で `damaged_just: undefined` を書かないこと**（T2 が検出する）。
 *   残すと以後のクラッシュのたびに「対戦相手がダメージを受けたとき」が誤発火する。
 */
export function consumeDamagedJust(state: PlayerState): PlayerState {
  return consumeField(state, 'damaged_just');
}

/** アタック・コストのクラッシュ直前の枚数の印を消す（クラッシュ解決 funnel が読んだ直後に呼ぶ）。 */
export function consumeLifeBeforeBattleCrash(state: PlayerState): PlayerState {
  return state.life_before_battle_crash === undefined ? state : consumeField(state, 'life_before_battle_crash');
}

/** 「ダメージは受けたがクラッシュされなかった」印を消す（`O-598`）。効果解決の中央 diff が読んだ直後に呼ぶ。 */
export function consumeDamagedNoCrash(state: PlayerState): PlayerState {
  return consumeField(state, 'damaged_no_crash');
}

/**
 * 【ライフバースト】2回発動の権利を**読んで消費する**（§5.3 `O-362`②）。
 * 原文が2種類ある＝「このターン、**次に**あなたのライフバーストが発動する場合」（`WXDi-P12-035-E1`）は
 * `life_burst_double_next` の**1回きり**、「このターン、あなたのライフバーストが発動する場合」
 * （`WD23-006-E-E1`）は `life_burst_double_this_turn` で**そのターンの全回**に効く。
 * ⚠**funnel の外で `life_burst_double_next: undefined` を書かないこと**（T2 が検出する）。
 *   1回きりの権利だけをここで消費し、全ターン権は `clearTurnEndScopedState` の turn-end に委ねる。
 */
export function consumeLifeBurstDouble(state: PlayerState): { repeatCount: 1 | 2; state: PlayerState } {
  const doubled = state.life_burst_double_next === true || state.life_burst_double_this_turn === true;
  return {
    repeatCount: doubled ? 2 : 1,
    state: state.life_burst_double_next === true ? consumeField(state, 'life_burst_double_next') : state,
  };
}

// 🆕2026-12-06（§5.8 `WX05-019`）＝境界で作り直した能力の喪失に時点を刻み、切れた記録を消す（`engine/abilityStamps.ts`）。
export function clearTurnEndScopedState(state: PlayerState): PlayerState {
  // イノセンスで止めていた長い効果を戻してから失効を掛ける（`engine/innocence.ts`）。
  let resumed = restoreInnocence(state);
  // チェックゾーンに留まっている札はターン終了時にトラッシュへ（ターンを終える側は `clearEndingPlayerTurnState` が済ませている）。
  const rest = idleCheckRest(resumed);
  if (rest.length) resumed = { ...resumed, trash: [...resumed.trash, ...rest], field: { ...resumed.field, check_rest: (resumed.field.check_rest ?? []).filter(n => !rest.includes(n)) } };
  return pruneAbilityStamps(resumed, clearTurnEndScopedStateRaw(resumed));
}

export function clearAttackPhaseScopedState(state: PlayerState): PlayerState {
  return pruneAbilityStamps(state, clearAttackPhaseScopedStateRaw(state));
}

export function clearMainPhaseScopedState(state: PlayerState): PlayerState {
  return pruneAbilityStamps(state, clearMainPhaseScopedStateRaw(state));
}

/** リフレッシュで戻した札の控えを読み終えた（`boardDiffTriggers` の収集だけが呼ぶ）。 */
export function consumeRefreshSwept(state: PlayerState): PlayerState {
  return state.refresh_swept_just === undefined ? state : consumeField(state, 'refresh_swept_just');
}

/** 「このアタックフェイズを終了する」の印を、そのアタックフェイズの終わりで外す（`clearEndOfAttackPhaseDelayedTriggers`）。 */
export function consumeAttackPhaseEnded(state: PlayerState): PlayerState {
  return consumeField(state, 'attack_phase_ended_this_turn');
}

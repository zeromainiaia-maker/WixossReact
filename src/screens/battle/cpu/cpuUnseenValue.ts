// CPU の採点（`evaluateBoard`）が数えていなかった盤面の変化の点（2026-12-29・ユーザー依頼「トラップ以外にも考えていないものがないか調べる」）。
//
// 🔴旧＝全効果を解決して採点の前後を比べると（`npm run census:cpublind`）、盤面は変わるのに点が1点も動かない効果が 1,366 あった
//   ＝CPU には「使っても使わなくても同じ」に見え、コストを払うぶん損と読んで断る・タダなら乱数で選ぶ。
// ■ ここで数えるもの（`policy.unseenValue` 倍・0＝従来）
//   ① 札に付いているもの・場の目印＝【ウィルス】【チャーム】【アクセ】【ソウル】【シード】【マジックボックス】血晶武装・覚醒・下のカード・登録者数。
//      **それを使う札が自分のカードにある割合**を掛ける（使い道が無ければ 0）。
//   ② あとで発動する約束＝遅延トリガー・ルリグに渡した能力・次のターンに得る能力。
//   ③ ダメージを防ぐもの＝「次のダメージを受けない」・【シグニバリア】【ルリグバリア】・アタックの無効。
//   ④ 相手のルリグのアタック（ダウン・凍結・「アタックできない」で止める得）。
//   ⑤ 能力を失ったシグニ・封じられた行動・追加のターン・次に使う札のコスト軽減。
// ⚠相手の手札・デッキの中身は見ない（相手の側は公開されている札だけで使い道を数える）。
import type { AttackNegationWindow, CardData, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect, EffectAction } from '../../../types/effects';
import { countBarrierTokens, LRIG_BARRIER_CARD, SIGNI_BARRIER_CARD } from '../../../engine/execUtils';
import { effectValueOf } from './cpuCardStrength';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { exceedPayableCount } from '../gate/lrigActivateGate';
import { lrigCrashCount, type CrashLane, type CrashLaneCtx } from '../attack/crashLanes';

export interface UnseenCtx {
  cardMap: Map<string, CardData>;
  effectsOf: (id: string) => readonly CardEffect[];
  policy?: CpuPolicy;
  turnPhase?: TurnPhase;
  isCpuTurn: boolean;
  /** このターンにアタックフェイズが無い。 */
  noAttack: boolean;
  crash: CrashLaneCtx;
  cpuLanes: readonly CrashLane[] | null;
  oppLanes: readonly CrashLane[] | null;
  canAttack: (st: PlayerState, zi: number) => boolean;
  /** 手札の【ガード】1枚を使う点（守りのアーツ1枚より安い＝【ガード】で防げるならアーツを使わない）。 */
  guardCost: number;
}

// ─── ① 使い道のある目印 ───────────────────────────────────────────
/** その目印を**使う**札（置くだけの札は含めない）。 */
const USERS = {
  virus: /"infected"|"infectedOnly"|removeOppVirus|"REMOVE_VIRUS|"VIRUS_COUNT"|PER_VIRUS|levelLteFieldVirusCount|INFECTED/,
  charm: /"charmTrash|IS_SELF_CHARMED|THIS_CARD_IS_CHARMED|"CHARM_COUNT"|PER_CHARM|BY_CHARM|CHARM_PROTECTION|"hasCharm"/,
  oppCharm: /"hasCharm"|FRONT_SIGNI_HAS_CHARM|CHARMED_SIGNI|CHARM_POWER_MINUS|IF_NO_OPP_CHARM/,
  acce: /IS_SELF_ACCED|THIS_CARD_IS_ACCED/,
  soul: /IS_SELF_SOUL_ATTACHED|THIS_CARD_HAS_SOUL/,
  armor: /IS_SELF_ARMORED|THIS_CARD_IS_ARMORED|"isArmored"/,
  awakened: /IS_SELF_AWAKENED|THIS_CARD_IS_AWAKENED|"isAwakened"/,
  under: /THIS_CARD_HAS_UNDER|TAKE_FROM_UNDER_SIGNI|[uU]nderAnySigniTrash|underSelfTrash|hasUnderCards|minUnderCards|WITH_TRASH_UNDER|leaveUnderCardsTrash|UNDER_SIGNI_ALL_ABILITIES|underAbilityGrant/,
  subscriber: /"SUBSCRIBER_COUNT"/,
  exceed: /"exceed":/,
} as const;
type Mark = keyof typeof USERS;
const markMemo = new WeakMap<readonly CardEffect[], Map<Mark, boolean>>();
function uses(effs: readonly CardEffect[], mark: Mark): boolean {
  let m = markMemo.get(effs);
  if (!m) { m = new Map(); markMemo.set(effs, m); }
  let v = m.get(mark);
  if (v === undefined) { v = effs.length > 0 && USERS[mark].test(JSON.stringify(effs)); m.set(mark, v); }
  return v;
}
/** その目印を使う札の割合を 0〜1 に（5枚に1枚以上で満額）。`mine`＝自分のデッキ・手札も見てよい側。 */
function share(st: PlayerState, mark: Mark, mine: boolean, effectsOf: UnseenCtx['effectsOf']): number {
  const open = [...st.field.signi.flatMap(z => z ?? []), ...st.field.lrig, ...(st.field.assist_lrig_l ?? []), ...(st.field.assist_lrig_r ?? []),
    ...(st.field.key_piece ? [st.field.key_piece] : []), ...(st.field.key_piece_extra ?? []), ...st.trash, ...st.energy];
  const ids = mine ? [...open, ...st.hand, ...st.deck, ...st.lrig_deck] : open;
  if (ids.length === 0) return 0;
  return Math.min(1, ids.filter(id => uses(effectsOf(id), mark)).length / ids.length * 5);
}

/** 効果に渡す能力（付いている札が持ち主のシグニへ与えるもの）の点。 */
const hostMemo = new WeakMap<CardEffect, { policy: CpuPolicy; v: number }>();
function hostValue(e: CardEffect, policy: CpuPolicy): number {
  const m = hostMemo.get(e);
  if (m?.policy === policy) return m.v;
  let v = 0;
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if ('effectType' in n && n !== e) { v += Math.max(0, effectValueOf([n as CardEffect], 'field', policy)); return; }
    Object.values(n).forEach(walk);
  };
  if (/GRANT_(?:ACCE|SOUL)_HOST_ABILITY/.test(e.action.type)) walk(e.action);
  hostMemo.set(e, { policy, v });
  return v;
}

/** `me` の側の目印の点（`mine`＝CPU 自身の側か）。 */
function marksValue(me: PlayerState, them: PlayerState, mine: boolean, c: UnseenCtx, policy: CpuPolicy): number {
  const shareOf = (m: Mark) => share(me, m, mine, c.effectsOf);
  let v = 0;
  const virus = (them.field.signi_virus ?? []).filter(n => n > 0).length;
  if (virus > 0) v += virus * 1500 * shareOf('virus');
  const count = (a: readonly (string | null)[] | undefined) => (a ?? []).filter(x => !!x).length;
  const ownCharm = count(me.field.signi_charms), oppCharm = count(them.field.signi_charms);
  if (ownCharm > 0) v += ownCharm * 1500 * shareOf('charm');
  if (oppCharm > 0) v += oppCharm * 1500 * shareOf('oppCharm');
  // 裏向きの札＝シグニとして開花する【シード】・表向きにできる【マジックボックス】。
  v += count(me.field.signi_seeds) * 2500 + count(me.field.signi_magic_boxes) * 1800;
  for (const zi of [0, 1, 2]) {
    const stack = me.field.signi[zi];
    const top = stack?.at(-1);
    if (!top || !stack) continue;
    const effs = c.effectsOf(top);
    const acce = me.field.signi_acce?.[zi];
    if (acce?.length) v += acce.reduce((n, a) => n + 500 + c.effectsOf(a).reduce((s, e) => s + hostValue(e, policy), 0) * 0.6, 0) + (uses(effs, 'acce') ? 1500 : 0);
    const soul = me.field.signi_soul?.[zi];
    if (soul) v += 500 + c.effectsOf(soul).reduce((s, e) => s + hostValue(e, policy), 0) * 0.6 + (uses(effs, 'soul') ? 1500 : 0);
    if (me.field.signi_armor?.[zi]) v += uses(effs, 'armor') ? 2000 : 500;
    if (me.awakened_signi?.includes(top)) v += uses(effs, 'awakened') ? 2000 : 500;
    if (stack.length > 1 && uses(effs, 'under')) v += Math.min(stack.length - 1, 4) * 700;
  }
  // エクシードで払えるルリグの下のカード＝払うと減る（タダのコストではない）。使う能力が場かルリグデッキにあるときだけ。
  const under = me.field.lrig.length - 1;
  if (under > 0 && [...me.field.lrig.slice(-1), ...(me.field.key_piece ? [me.field.key_piece] : []), ...(me.field.key_piece_extra ?? []), ...(mine ? me.lrig_deck : [])]
    .some(id => uses(c.effectsOf(id), 'exceed'))) v += Math.min(under, 5) * 800;
  // ルリグデッキのレゾナ・クラフト＝あとで場に出せる札（アーツ・アシストルリグは `artsValue` が数えている。相手のルリグデッキは見ない）。
  if (mine) v += me.lrig_deck.filter(id => /レゾナ|シグニ|スペル|クラフト/.test((c.cardMap.get(id) ?? c.cardMap.get(id.split('#')[0]))?.Type ?? '')).length * 500;
  if ((me.subscriber_count ?? 0) > 0) v += Math.min(me.subscriber_count!, 100) / 10 * 700 * shareOf('subscriber');
  return v;
}

// ─── ② あとで発動する約束 ─────────────────────────────────────────
const actionMemo = new WeakMap<object, { policy: CpuPolicy; v: number }>();
/** 効果の中身の点（いつ発動するかの割引なし・自分に不利なだけの効果は 0）。 */
function actionValue(action: EffectAction | undefined, policy: CpuPolicy): number {
  if (!action) return 0;
  const m = actionMemo.get(action);
  if (m?.policy === policy) return m.v;
  const v = Math.max(0, effectValueOf([{ effectId: 'later', effectType: 'CONTINUOUS', action } as CardEffect], 'field', policy));
  actionMemo.set(action, { policy, v });
  return v;
}

/** 相手から渡された「不利になる能力」（アタックに支払いが要る・自分をバニッシュする・パワーが下がる）か。 */
const burdenMemo = new WeakMap<CardEffect, boolean>();
function isBurden(e: CardEffect): boolean {
  let v = burdenMemo.get(e);
  if (v === undefined) {
    const s = JSON.stringify(e.action);
    v = /"actionId":"ATTACK|UNLESS|"delta":-/.test(s) || (/"type":"(?:BANISH|TRASH|DOWN)"/.test(s) && !/"owner":"opponent"/.test(s));
    burdenMemo.set(e, v);
  }
  return v;
}

/** 渡された【起】のコストを、いま払えるか（エクシード・コイン・エナの枚数）。🔴報告 d9d61380＝エクシード4の能力を、下にカードの無いレベル1のルリグに渡して得と数えた。 */
function grantUsable(e: CardEffect, me: PlayerState): boolean {
  const cost = e.cost;
  if (!cost) return true;
  if (cost.exceed && exceedPayableCount(me, !!cost.exceedThisLrigOnly) < cost.exceed) return false;
  if (typeof cost.coin === 'number' && (me.coins ?? 0) < cost.coin) return false;
  if ((cost.energy ?? []).reduce((n, x) => n + x.count, 0) > me.energy.length) return false;
  return !(cost.down_self && me.field.lrig_down);
}

/**
 * 🆕2027-01-02（CP-26）＝**このゲームの間ずっと続く得**（「このゲームの間、あなたは以下の能力を得る」・【リミットアッパー】）の点。
 * 🔴旧＝能力の形（`game_granted_effects`）で持つものしか数えず、プレイヤーの印（`game_*`）で持つものは0点＝
 *   コスト0の《スター・ダスト》《ブリザード・ウィング》《一体分身》《マルチ・エンハンス》を一度も使わなかった。
 * 毎ターン入るものは、このあと2ターンぶんで数える。⚠印を足したらここにも足す。
 */
const GAME_TURNS = 2;
function gameBoonValue(me: PlayerState, policy: CpuPolicy): number {
  const { hand, energy } = policy.boardWeights;
  let v = 0;
  if (me.game_energy_phase_draw) v += hand * GAME_TURNS;
  if (me.game_main_draw) v += hand * GAME_TURNS;
  if (me.game_grow_draw) v += hand;
  if (me.game_turn_end_trash_to_hand) v += hand * GAME_TURNS * me.game_turn_end_trash_to_hand.count;
  v += (me.game_energy_phase_charge ?? 0) * energy * GAME_TURNS + (me.game_first_grow_energy_charge ?? 0) * energy;
  v += (me.game_hand_size_bonus ?? 0) * 250;
  // 守り＝【ガード】の代わりの払い方・手札の【ガード】をバリアに替える【起】。
  if (me.game_guard_barrier_act) v += 2000;
  if (me.game_guard_alt_energy_and_guard_card) v += 1500;
  if (me.game_guard_alt_hand) v += 1000;
  // 相手の【ガード】に追加の支払いが要る。
  if (me.game_opp_guard_extra_colorless || me.game_opp_extra_guard_hand_or_colorless) v += 1500;
  // リミット・色の自由。
  // 【リミットアッパー】は「ついで」に付く札が多い＝これだけを目当てに1回きりの札を使わない点にする（報告 26dac03b）。
  if (me.limit_upper_token) v += 300;
  v += (me.game_grow_phase_limit_plus ?? 0) * 1000 + Math.max(0, me.game_lrig_limit_bonus ?? 0) * 1000;
  if (me.game_energy_all_multi_ena) v += 1500;
  if (me.game_assist_grow_under_lrig_sub) v += 800;
  return v;
}

function promisesValue(me: PlayerState, c: UnseenCtx, policy: CpuPolicy, active: boolean): number {
  let v = 0;
  for (const d of me.delayed_triggers ?? []) v += actionValue(d.effect, policy) * 0.4;
  const lrig = me.field.lrig.at(-1);
  if (lrig) {
    const lrigSpent = active && !!me.field.lrig_down;
    const known = new Set(c.effectsOf(lrig).map(e => e.effectId));
    for (const e of [...(me.lrig_granted_auto_effects ?? []), ...(me.lrig_granted_auto_effects_until_opp_turn ?? [])]) {
      if (known.has(e.effectId)) continue;
      const onAttack = e.timing?.some(t => t.startsWith('ON_ATTACK')) ?? false;
      if (policy.grantUsable > 0 && ((e.effectType === 'ACTIVATED' && !grantUsable(e, me)) || (onAttack && active && c.noAttack))) continue;
      v += actionValue(e.action, policy) * (onAttack ? (lrigSpent ? 0 : 0.6) : e.effectType === 'ACTIVATED' ? 0.4 : 0.5);
    }
  }
  for (const e of [...(me.game_granted_effects ?? []), ...(me.game_granted_auto_effects ?? [])]) v += 1000 + actionValue(e.action, policy) * 0.8;
  for (const q of [me.pending_next_opp_attack_phase_effects, me.pending_next_opp_turn_end_effects, me.pending_next_own_turn_end_effects, me.pending_own_turn_end_effects])
    for (const p of q ?? []) v += actionValue(p.action, policy) * 0.5;
  for (const store of [me.granted_effects, me.granted_effects_until_opp_turn]) for (const [id, effs] of Object.entries(store ?? {})) {
    const known = new Set(c.effectsOf(id).map(e => e.effectId));
    for (const e of effs) {
      if (known.has(e.effectId)) continue;
      if (isBurden(e)) { v -= 1500; continue; }
      if (e.effectType === 'AUTO' && e.timing?.includes('ON_ATTACK_SIGNI')) continue;   // `grantedAttack` が数えている
      v += Math.min(4000, actionValue(e.action, policy) * 0.4);
    }
  }
  // 守りのキーワード（【シャドウ】・「バニッシュされない」）＝相手のターンまで残るものと、相手のターンに渡したもの。攻めのものは `crashLanesOf` が数える。
  const guards = (ks: readonly string[]) => ks.reduce((n, k) => n + (/シャドウ/.test(k) ? policy.keywordValues['シャドウ'] : k === 'バニッシュされない' ? policy.keywordValues['バニッシュされない'] : 0), 0);
  for (const store of [me.keyword_grants_until_opp_turn, active ? undefined : me.keyword_grants])
    for (const [id, ks] of Object.entries(store ?? {})) if (me.field.signi.some(z => z?.at(-1) === id)) v += guards(ks) * 0.5;
  for (const g of [...(me.field_grants_next_turn ?? []), ...(me.field_grants_next_opp_turn ?? [])])
    v += g.kind === 'power' ? Math.max(-4000, Math.min(4000, g.delta * 0.3)) : 1500;
  v += ((me.field_keyword_grants_next_turn?.length ?? 0) + (me.field_keyword_grants_next_opp_turn?.length ?? 0)) * 1500;
  v += (me.turn_end_draw_count ?? 0) * policy.boardWeights.hand * 0.8;
  if (policy.gameBoonValue > 0) v += gameBoonValue(me, policy) * policy.gameBoonValue;
  return v;
}

// ─── ③④ ダメージを防ぐもの・ルリグのアタック ─────────────────────────
const windowCount = (ws: readonly AttackNegationWindow[] | undefined) => (ws ?? []).reduce((n, w) => n + (w.remaining === 'ALL' ? 3 : w.remaining), 0);

/** `me` が受けるダメージを何回防げるか＝このターンの分と、残り続ける分（バリア）。 */
function shieldsOf(me: PlayerState): { now: number; lasting: number } {
  const reservations = (me.prevent_next_damage_reservations ?? []).reduce((n, r) => n + r.count, 0);
  const lasting = countBarrierTokens(me.field.free_zone, SIGNI_BARRIER_CARD) + countBarrierTokens(me.field.free_zone, LRIG_BARRIER_CARD)
    + (me.prevent_next_damage_next_opp_turn ?? []).reduce((n, r) => n + r.count, 0)
    + (me.prevent_damage_windows ?? []).filter(w => w.expires === 'NEXT_TURN_START' || w.expires === 'NEXT_TURN_END' || w.expires === 'MY_NEXT_MAIN_PHASE')
      .reduce((n, w) => n + (w.scope === 'ALL' ? 3 : w.scope === 'LRIG' ? 1 : 0.3), 0);
  const now = (me.prevent_next_damage ?? 0) + reservations + windowCount(me.negate_opp_attacks)
    + (me.life_crash_replacements ?? []).reduce((n, r) => n + (r.kind === 'mill' ? 0.8 : r.kind === 'crash_opponent' ? 1 : 0.6), 0)
    + (me.prevent_damage_windows ?? []).filter(w => w.expires === 'END_OF_ATTACK' || w.expires === 'MY_TURN_END')
      .reduce((n, w) => n + (w.scope === 'ALL' ? 3 : w.scope === 'LRIG' ? 1 : 0.3), 0);
  return { now, lasting };
}

const skips = (st: PlayerState, what: 'SIGNI' | 'LRIG') => (st.blocked_actions ?? []).some(b => b === 'ATTACK' || b === 'ATTACK_PHASE' || b === `${what}_ATTACK_STEP` || b === `${what}_ATTACK_PHASE`);
/** 「シグニ（ルリグ）アタックステップをとばす」「アタックできない」で、その側がアタックできないか。 */
export const signiAttackSkipped = (st: PlayerState) => skips(st, 'SIGNI');
/** このターン、そのカードのアタックが無効にされる（手札を払って通せる形は、払えないか2枚以上のとき）か。 */
export function attackWillBeNegated(st: PlayerState, id: string): boolean {
  if (st.negated_attacks?.includes(id) || st.negated_attacks_every?.includes(id)) return true;
  const toll = st.negated_attacks_escape?.[id];
  return toll !== undefined && (toll >= 2 || toll > st.hand.length);
}

const BLOCK_COST: Readonly<Record<string, number>> = { MAIN_PHASE: 8000, ENERGY_PHASE: 1500, GROW: 4000, GROW_PHASE: 4000, PAY_ENERGY_COST: 4000, USE_SPELL: 1500, USE_ARTS: 3000, PLAY_SIGNI_POWER_12000_OR_MORE: 3000,
  // 相手の側を縛る印・自分に得な印＝失うものは無い。
  BLOCK_OPP_SIGNI_AUTO: 0, IGNORE_LRIG_TYPE: 0 };

/** 封じられた行動の点（負）。ガードできないのは、相手のルリグがまだアタックできるときだけ。 */
function blockedValue(me: PlayerState, attackerLrigReady: boolean, policy: CpuPolicy): number {
  return [...new Set(me.blocked_actions ?? [])].reduce((v, b) => {
    if (b === 'ATTACK' || b.endsWith('ATTACK_STEP') || b.endsWith('ATTACK_PHASE')) return v - 4000;
    if (b.startsWith('GUARD')) return attackerLrigReady && me.hand.length > 0 ? v - policy.boardWeights.life * 0.3 : v;
    return v - (BLOCK_COST[b] ?? 800);
  }, 0);
}

/** 盤面の採点に足す点（CPU から見た差）。 */
export function unseenValue(cpu: PlayerState, opp: PlayerState, c: UnseenCtx): number {
  const policy = c.policy ?? DEFAULT_CPU_POLICY;
  if (policy.unseenValue <= 0) return 0;
  const W = policy.boardWeights;
  const lifeLoss = W.life - W.energy;
  const inAttack = c.turnPhase === undefined || c.turnPhase === 'MAIN' || c.turnPhase.startsWith('ATTACK');
  const side = (me: PlayerState, them: PlayerState, mine: boolean) => {
    const active = mine === c.isCpuTurn;   // `me` のターンか
    const lrigTop = them.field.lrig.at(-1);
    const themAttacks = !active && inAttack && !c.noAttack;
    const lrigHits = themAttacks && lrigTop && !skips(them, 'LRIG') && !attackWillBeNegated(them, lrigTop) && !(them.lrig_riding_signi?.length) ? lrigCrashCount(them, me, c.crash) : 0;
    const lanes = mine ? c.oppLanes : c.cpuLanes;
    const signiHits = themAttacks && !skips(them, 'SIGNI') && lanes ? lanes.filter((l, zi) => l.count > 0 && c.canAttack(them, zi)).length : 0;
    let v = marksValue(me, them, mine, c, policy) + promisesValue(me, c, policy, active);
    // ③ 防げる回数は、このターンに来るアタックの数まで。残り続ける分は次の相手のターンのために半分で数える。
    const { now, lasting } = shieldsOf(me);
    if (now > 0 || lasting > 0) {
      const hits = signiHits + Math.min(1, lrigHits);
      const used = themAttacks ? Math.min(now + lasting, hits) : 0;
      v += used * lifeLoss * 0.8 + Math.max(0, Math.min(3, lasting - Math.max(0, used - now))) * lifeLoss * 0.5;
    }
    // ④ 相手（CPU から見た）のルリグのアタックがまだ来る。守る側に【ガード】があれば、失うのは手札1枚。
    //   ライフ1枚ぶんを満額では数えない＝負けない場面でルリグ1回を止めるためだけに守りのアーツを使わない（負ける場面は `oppLethal`）。
    //   CPU 自身のルリグのアタックは `lrigReady`（CP-19）が数えている。
    if (mine && lrigHits > 0) {
      const guard = me.hand.some(id => (c.cardMap.get(id) ?? c.cardMap.get(id.split('#')[0]))?.Guard === '1');
      v -= guard ? Math.min(c.guardCost, lifeLoss * 0.4) : lifeLoss * 0.4 * lrigHits;
    }
    // ダウンしたまま凍結したルリグは、次の自分のアップフェイズにアップしない＝アタック1回を失う（アップ状態なら次も殴れる）。
    if (!active && me.field.lrig_frozen && me.field.lrig_down) v -= lifeLoss * 0.4;
    // ⑤
    for (const zi of [0, 1, 2]) {
      const top = me.field.signi[zi]?.at(-1);
      if (top && me.abilities_removed?.includes(top)) v -= Math.max(0, effectValueOf(c.effectsOf(top), 'field', policy)) * 0.35;
    }
    v += blockedValue(me, !!lrigTop && (active || lrigHits > 0), policy);
    if (me.extra_turn) v += W.life * 1.5;
    if (me.skip_next_turn) v -= W.life * 1.5;
    if (active && !c.noAttack && me.extra_attack_phases_this_turn?.length) v += me.extra_attack_phases_this_turn.length * lifeLoss * 0.8;
    if (me.prevent_defeat && me.life_cloth.length <= 2) v += themAttacks ? W.life : W.life * 0.3;
    const cut = (xs: readonly { count: number }[] | undefined) => (xs ?? []).reduce((n, x) => n + x.count, 0) * W.energy * 0.8;
    const has = (ids: readonly string[], type: string) => ids.some(id => (c.cardMap.get(id) ?? c.cardMap.get(id.split('#')[0]))?.Type === type);
    if (me.next_spell_cost_reduction?.length && (!mine || has(me.hand, 'スペル'))) v += cut(me.next_spell_cost_reduction);
    if (me.next_arts_cost_reduction?.length && (!mine || has(me.lrig_deck, 'アーツ'))) v += cut(me.next_arts_cost_reduction);
    return v;
  };
  return (side(cpu, opp, true) - side(opp, cpu, false)) * policy.unseenValue;
}

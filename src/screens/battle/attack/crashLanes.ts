import type { CardData, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { calcContinuousBlockedActions, collectBanishPreventShield, collectContinuousGrantedKeywords, isBattleBanishImmune } from '../../../engine/effectEngine';
import { isZoneFrozen } from '../../../engine/cheerZoneView';
import { aliveGrantedKeywords } from '../../../engine/abilityStamps';
import { getLrigAttackCrashState } from './lrigCrash';
import { getSigniAttackKeywordState } from './signiAttackKeywords';
import { centerLrigAttackBlock } from '../gate/lrigAttackGate';
import { signiAttackBanCost } from '../gate/signiAttackBan';
import { openSideAttackZone } from './nonFrontAttack';

/**
 * 🆕2026-12-14（ユーザー指摘「CPU が【アサシン】や【ダブルクラッシュ】の有用性を理解していない」）＝
 * **シグニ1体のアタックがライフクロスを何枚割るか**を、ゾーンごとに出す純関数。
 *
 * 🔑CPU の3つの判断（盤面の採点 `evaluateBoard`・アタックの順番・相手のアタックの脅威 `hasIncomingThreat`）が同じこの1本を読む。
 *   🔴旧＝採点は「正面が空いているレーン」だけを数えた＝【アサシン】は0点、【ダブルクラッシュ】は1枚ぶん。
 * キーワードの判定は実戦の解決と同じ `getSigniAttackKeywordState`。【常】の付与（味方からの付与・条件つき）は
 *   `collectContinuousGrantedKeywords`（実戦と同じ収集器）で渡す。
 */
export interface CrashLane {
  /** 割る枚数（0＝割らない）。【ダブルクラッシュ】2・【トリプルクラッシュ】3。 */
  count: number;
  /** どう通るか＝正面が空／【アサシン】で正面を無視／バトルに勝って【ランサー】／正面以外の空いたゾーンへアタックしてダメージ（《驚天動地》）。 */
  via: 'open' | 'assassin' | 'lancer' | 'side' | null;
}

export interface CrashLaneCtx {
  cardMap: Map<string, CardData>;
  effectsMap?: Map<string, CardEffect[]>;
  effectsOf?: (id: string) => readonly CardEffect[];
  /** 両者の場の実効パワー。 */
  powerOf: (id: string) => number;
  powers?: Map<string, number>;
  /** 【常】で「アタックできない」シグニを0枚と数えるか（`attackBannedSignis`・省略＝数える／`CpuPolicy.attackLimitAware` が 0 のとき false）。 */
  attackBans?: boolean;
  /** 🆕2027-01-02＝正面以外の空いたゾーンへのアタックで通るダメージ（《驚天動地》）を数えるか（省略＝数える）。 */
  sideAttacks?: boolean;
}

const ATTACK_BAN_RE = /"actionId":"ATTACK(?:_SIGNI_SELF)?"|CANT_ATTACK|BLOCK_FRONT_SIGNI_ATTACK/;
const banEffectMemo = new WeakMap<CardEffect, boolean>();
const mentionsAttackBan = (e: CardEffect): boolean => {
  let v = banEffectMemo.get(e);
  if (v === undefined) { v = e.effectType === 'CONTINUOUS' && ATTACK_BAN_RE.test(JSON.stringify(e.action)); banEffectMemo.set(e, v); }
  return v;
};
const NO_BANS: ReadonlySet<string> = new Set();
/**
 * 🆕2026-12-27（CP-31）＝`me` のシグニのうち、**場の【常】で「アタックできない」**もの（判定は実戦の門と同じ `calcContinuousBlockedActions`）。
 * 🔴旧＝採点が見ておらず、《羅菌姫　ボツリネス》《羅原　Ｕ》（「このシグニはアタックできない」）を空いた正面に置く・その正面を除去で空ける手を「割れる」と数えた。
 * ⚠採点は何百回も呼ばれる＝そういう【常】が場に1つも無ければ収集しない。
 */
export function attackBannedSignis(me: PlayerState, them: PlayerState, ctx: CrashLaneCtx): ReadonlySet<string> {
  if (!ctx.effectsMap || ctx.attackBans === false) return NO_BANS;
  const effectsOf = ctx.effectsOf ?? ((id: string) => ctx.effectsMap?.get(id) ?? []);
  if (![me, them].some(s => s.field.signi.some(z => { const t = z?.at(-1); return !!t && effectsOf(t).some(mentionsAttackBan); }))) return NO_BANS;
  return calcContinuousBlockedActions(me, them, true, ctx.effectsMap, ctx.cardMap, ctx.powers).cannotAttackSigni;
}

/** 🆕2026-12-27（CP-31）＝このターン、シグニであと何回アタックできるか（「シグニで合計一度しかアタックできない」・制限なしは Infinity）。判定は `signiAttackGate` と同じ。 */
export function signiAttacksLeft(st: PlayerState): number {
  const n = st.attacked_signi_ids?.length ?? 0;
  if (st.signi_attack_once_limit && n > 0) return 0;
  if (st.signi_attack_once_per_attack_step && n > (st.attacked_signi_count_at_attack_phase_start ?? 0)) return 0;
  return st.signi_attack_once_limit || st.signi_attack_once_per_attack_step ? 1 : Infinity;
}

const ATTACK_KW_RE = /アサシン|クラッシュ|ランサー|CRASH|LANCER|ASSASSIN/;
const kwEffectMemo = new WeakMap<CardEffect, boolean>();
const mentionsAttackKeyword = (e: CardEffect): boolean => {
  let v = kwEffectMemo.get(e);
  if (v === undefined) { v = ATTACK_KW_RE.test(JSON.stringify(e)); kwEffectMemo.set(e, v); }
  return v;
};

/** その側に攻撃のキーワードがありうるか（採点は1ターンに何百回も呼ばれる＝無い盤面では収集しない）。 */
function mayHaveAttackKeyword(st: PlayerState, ctx: CrashLaneCtx): boolean {
  if ([st.keyword_grants, st.keyword_grants_until_opp_turn].some(g => Object.values(g ?? {}).some(ks => ks.some(k => ATTACK_KW_RE.test(k))))) return true;
  if (ATTACK_KW_RE.test(JSON.stringify([st.granted_effects ?? null, st.field_grants_active ?? null, st.field_keyword_grants_active ?? null]))) return true;
  const ids = [...st.field.signi.map(z => z?.at(-1)), st.field.cheer, st.field.lrig.at(-1), st.field.assist_lrig_l?.at(-1), st.field.assist_lrig_r?.at(-1)];
  const effectsOf = ctx.effectsOf ?? ((id: string) => ctx.effectsMap?.get(id) ?? []);
  return ids.some(id => !!id && effectsOf(id).some(mentionsAttackKeyword));
}

/**
 * 3ゾーンぶんの「割る枚数」。ダウン・凍結は見ない（いつのアタックを見積もるかは呼び出し側＝`canAttack` で絞る）。
 * ⚠アタックは必ず自分のターン＝相手の次のターンを見積もるときも「あなたのターンの間」の付与を有効として読む。
 * ⚠パワー0以下のシグニはルール処理で居なくなる＝自分なら割らない・正面なら空きとして数える（`evaluateBoard` の `topOf` と同じ）。
 */
export function crashLanesOf(me: PlayerState, them: PlayerState, ctx: CrashLaneCtx): CrashLane[] {
  const topOf = (st: PlayerState, zi: number) => {
    const top = st.field.signi[zi]?.at(-1);
    return top && ctx.powerOf(top) > 0 ? top : undefined;
  };
  const may = mayHaveAttackKeyword(me, ctx);
  const banned = attackBannedSignis(me, them, ctx);
  const powers = ctx.powers ?? new Map<string, number>();
  // 【側面アタック】は場の【常】で渡ることが多い（《パスカル》＝＜英知＞3体）＝《驚天動地》のターンは収集する。
  const cont = (may || (ctx.sideAttacks !== false && me.side_attack_empty_zone_damage_class !== undefined)) && ctx.effectsMap
    ? collectContinuousGrantedKeywords(me, them, true, ctx.effectsMap, ctx.cardMap, ctx.powers) : {};
  return [0, 1, 2].map((zi): CrashLane => {
    const mine = topOf(me, zi);
    if (!mine || banned.has(mine)) return { count: 0, via: null };
    const front = topOf(them, 2 - zi);
    const sideOpen = !!front && ctx.sideAttacks !== false && me.side_attack_empty_zone_damage_class !== undefined && !!ctx.effectsMap
      && openSideAttackZone(zi, mine, { my: me, op: them, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, grantedKeywords: cont[mine] }) !== undefined;
    if (!may) return !front ? { count: 1, via: 'open' } : sideOpen ? { count: 1, via: 'side' } : { count: 0, via: null };
    const kw = getSigniAttackKeywordState(mine, me, them, ctx.cardMap, powers, cont[mine] ?? [], front ?? null,
      ctx.effectsMap ? { effectsMap: ctx.effectsMap, isAttackerTurn: true } : undefined);
    const n = kw.isTripleCrush ? 3 : kw.isDoubleCrush ? 2 : 1;
    if (!front) return { count: n, via: 'open' };
    if (kw.isAssassin) return { count: n, via: 'assassin' };
    if ((kw.isLancer || kw.isSLancer) && ctx.powerOf(mine) >= ctx.powerOf(front)) return { count: n, via: 'lancer' };
    return sideOpen ? { count: n, via: 'side' } : { count: 0, via: null };
  });
}

/** センタールリグのアタックが割る枚数（【ダブルクラッシュ】2・【トリプルクラッシュ】3・ダウン／凍結なら0）。 */
export function lrigCrashCount(me: PlayerState, them: PlayerState, ctx: CrashLaneCtx, ignoreDown = false): number {
  const top = me.field.lrig.at(-1);
  // 🆕2026-12-24（CP-02）＝「アタックできない」・回数の上限も実戦と同じ門（`centerLrigAttackBlock`）で見る。
  if (!top || me.field.lrig_frozen || (!ignoreDown && (me.field.lrig_down || centerLrigAttackBlock(me) !== null))) return 0;
  return ctx.effectsMap && mayHaveAttackKeyword(me, ctx) ? getLrigAttackCrashState(top, me, them, ctx.cardMap, ctx.effectsMap).crashCount : 1;
}

/**
 * そのゾーンのシグニがこのターンにまだアタックできるか（ダウン・凍結・付与された「アタックできない」）。
 * 🔴2026-12-24（`docs/cpu/CPU_PLAN.md` CP-02）＝旧は「アタックできない」を見ず、それを与えるアーツが何も起きない札に見えていた。
 * ⚠場にあるカードの【常】によるアタック禁止は見ない（採点のたびに収集すると重い）。
 *
 * 🆕2026-12-25（CP-08）＝`env`（相手の盤面と効果表）を渡すと、**「〜を支払わないかぎりアタックできない」とこのターンのアタック禁止**も
 *   実戦と同じ `signiAttackBanCost` で見る。払えなければアタックできない。2枚以上払うアタックは割に合わないので、しないと数える。
 *   🔴旧＝見ておらず、《ビザント・ディフェンス》（《無》×3〜4）《ロック・テンカウント》（手札3枚）が何も起きない札に見えていた。
 */
export const ATTACK_TOLL_GIVE_UP = 2;
export const zoneCanStillAttack = (
  st: PlayerState, zi: number, env?: { defender: PlayerState; cardMap: Map<string, CardData>; effectsMap?: Map<string, CardEffect[]> },
): boolean => {
  if (st.field.signi_down?.[zi] || isZoneFrozen(st, zi)) return false;
  const top = st.field.signi[zi]?.at(-1);
  if (!top) return true;
  if (aliveGrantedKeywords(st, top, undefined).includes('アタックできない')) return false;
  if (!env?.effectsMap) return true;
  // 制限の置き場が全部空なら収集しない（採点は1ターンに何百回も呼ばれる）。
  const hasStore = (s: PlayerState) => hasKeys(s.granted_effects) || hasKeys(s.granted_effects_until_opp_turn);
  if (!st.signi_attack_bans_this_turn?.length && !hasStore(st) && !hasStore(env.defender)) return true;
  const cost = signiAttackBanCost(st, top, env.cardMap, undefined, { defender: env.defender, effectsMap: env.effectsMap });
  if (!cost) return false;
  if (cost.colorless > st.energy.length || cost.handDiscard > st.hand.length) return false;
  return cost.colorless + cost.handDiscard + cost.fieldTrash < ATTACK_TOLL_GIVE_UP;
};
const hasKeys = (o: object | undefined): boolean => !!o && Object.keys(o).length > 0;

/**
 * 🆕2026-12-25（CP-08）＝そのシグニ（`owner` の場）が**バトルに負けてもバニッシュされないか**。実戦の解決（`resolveSigniBattle`）と同じ2つの判定。
 * 🔴旧＝採点が見ておらず、《君熾殉名》《恐悦至極》が何も起きない札に見え、バニッシュされない相手のシグニも「殴れば落ちる」と数えていた。
 */
export function survivesBattle(id: string, owner: PlayerState, attacker: PlayerState, ctx: Pick<CrashLaneCtx, 'cardMap' | 'effectsMap'>, turnPhase?: TurnPhase): boolean {
  if (!ctx.effectsMap) return false;
  return isBattleBanishImmune(id, owner, attacker, false, ctx.effectsMap, ctx.cardMap, turnPhase)
    || collectBanishPreventShield(owner, attacker, false, ctx.cardMap, ctx.effectsMap, id) !== null;
}

/**
 * 割る枚数の並びで相手を倒しきれるか。
 * 🔑**ライフが足りないダメージは「あるだけ割る」だけで勝ちにならない**（RULES `R-06`）＝ライフ0になった**あとに**もう1回アタックが通って初めて勝ち。
 */
export function crashesAreLethal(crashes: readonly number[], life: number): boolean {
  let left = life;
  for (const n of crashes.filter(c => c > 0).sort((a, b) => b - a)) {
    if (left <= 0) return true;
    left -= n;
  }
  return false;
}

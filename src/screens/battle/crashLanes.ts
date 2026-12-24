import type { CardData, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';
import { collectContinuousGrantedKeywords } from '../../engine/effectEngine';
import { isZoneFrozen } from '../../engine/cheerZoneView';
import { aliveGrantedKeywords } from '../../engine/abilityStamps';
import { getLrigAttackCrashState } from './lrigCrash';
import { getSigniAttackKeywordState } from './signiAttackKeywords';
import { centerLrigAttackBlock } from './lrigAttackGate';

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
  /** どう通るか＝正面が空／【アサシン】で正面を無視／バトルに勝って【ランサー】。 */
  via: 'open' | 'assassin' | 'lancer' | null;
}

export interface CrashLaneCtx {
  cardMap: Map<string, CardData>;
  effectsMap?: Map<string, CardEffect[]>;
  effectsOf?: (id: string) => readonly CardEffect[];
  /** 両者の場の実効パワー。 */
  powerOf: (id: string) => number;
  powers?: Map<string, number>;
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
  const powers = ctx.powers ?? new Map<string, number>();
  const cont = may && ctx.effectsMap
    ? collectContinuousGrantedKeywords(me, them, true, ctx.effectsMap, ctx.cardMap, ctx.powers) : {};
  return [0, 1, 2].map((zi): CrashLane => {
    const mine = topOf(me, zi);
    if (!mine) return { count: 0, via: null };
    const front = topOf(them, 2 - zi);
    if (!may) return front ? { count: 0, via: null } : { count: 1, via: 'open' };
    const kw = getSigniAttackKeywordState(mine, me, them, ctx.cardMap, powers, cont[mine] ?? [], front ?? null,
      ctx.effectsMap ? { effectsMap: ctx.effectsMap, isAttackerTurn: true } : undefined);
    const n = kw.isTripleCrush ? 3 : kw.isDoubleCrush ? 2 : 1;
    if (!front) return { count: n, via: 'open' };
    if (kw.isAssassin) return { count: n, via: 'assassin' };
    if ((kw.isLancer || kw.isSLancer) && ctx.powerOf(mine) >= ctx.powerOf(front)) return { count: n, via: 'lancer' };
    return { count: 0, via: null };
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
 * 🔴2026-12-24（`docs/CPU_PLAN.md` CP-02）＝旧は「アタックできない」を見ず、それを与えるアーツが何も起きない札に見えていた。
 * ⚠場にあるカードの【常】によるアタック禁止は見ない（採点のたびに収集すると重い）。
 */
export const zoneCanStillAttack = (st: PlayerState, zi: number): boolean => {
  if (st.field.signi_down?.[zi] || isZoneFrozen(st, zi)) return false;
  const top = st.field.signi[zi]?.at(-1);
  return !top || !aliveGrantedKeywords(st, top, undefined).includes('アタックできない');
};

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

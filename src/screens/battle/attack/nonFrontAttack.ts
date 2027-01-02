import { checkActiveCondition } from '../../../engine/effectEngine';
import { acAll } from '../../../engine/effectConditions';
import { sideAttackEmptyZoneDealsDamage } from './sideAttackDamage';
import { isSigniZoneErased } from '../gate/signiZoneBlock';
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect, StubAction } from '../../../types/effects';

export interface NonFrontAttackCtx {
  my: PlayerState; op: PlayerState; effectsMap: Map<string, CardEffect[]>; cardMap: Map<string, CardData>;
  /** 【常】で渡っているキーワード（`collectContinuousGrantedKeywords`）。採点のように重いところでは省ける（印刷・`keyword_grants` だけ見る）。 */
  grantedKeywords?: readonly string[];
}

/** 正面に**加えて**隣のゾーンにもアタックする形（`forced`＝両隣すべて `WXK04-070`／`optional`＝1つ選んでもよい `WD20-009`）。 */
export type AdditionalAttack = 'forced' | 'optional' | null;

/** 印刷の【常】が立てる形。`MULTI_ZONE_ATTACK` の `value:'forced'`＝「両隣にもアタック**する**」（選ぶのではない）。 */
function printedGeometry(attackerNum: string, c: NonFrontAttackCtx): 'any' | 'forced' | 'adjacent' | null {
  if (c.my.abilities_removed?.includes(attackerNum)) return null;
  for (const e of c.effectsMap.get(attackerNum) ?? []) {
    if (e.effectType !== 'CONTINUOUS' || e.action.type !== 'STUB') continue;
    const { id, value } = e.action as StubAction;
    if (id !== 'MULTI_ZONE_ATTACK' && id !== 'ADJACENT_ZONE_ATTACK') continue;
    if (acAll(e) && !checkActiveCondition(acAll(e)!, c.my, c.op, true, c.cardMap, attackerNum)) continue;
    return id === 'ADJACENT_ZONE_ATTACK' ? 'adjacent' : value === 'forced' ? 'forced' : 'any';
  }
  return null;
}

const neighborsOfFront = (zone: number): number[] => [1 - zone, 3 - zone].filter(z => z >= 0 && z <= 2);

/**
 * 正面の**代わりに**アタック先として選べる相手のシグニゾーン（人間のボタン・CPU の共通の1本）。
 * - 【側面アタック】＝正面の1つ隣。
 * - 「正面以外の対戦相手のシグニゾーンにもアタックできる」＝正面以外のすべて。
 *   公式FAQ `WX15-093`・`WX15-094`＝「そこにシグニがあれば、そのシグニとのバトル。無いのであれば、そのアタックでは何も起こりません」＝**1回のアタックの行き先**。
 *   🔴2026-12-23＝旧は正面へのアタックに加えて、ほかのゾーンの勝てるシグニとも自動でバトルしていた。
 */
export function nonFrontAttackZones(zone: number, attackerNum: string, c: NonFrontAttackCtx): number[] {
  if (zone < 0 || zone > 2) return [];
  const has = (k: string) => !!c.grantedKeywords?.includes(k) || !!c.my.keyword_grants?.[attackerNum]?.includes(k);
  if (has('正面以外追加アタック') || printedGeometry(attackerNum, c) === 'any') {
    return [0, 1, 2].filter(z => z !== 2 - zone);
  }
  return has('側面アタック') ? neighborsOfFront(zone) : [];
}

/** 正面へのアタックに加えてアタックするゾーン。公式FAQ `WXK04-070`＝右のゾーンから見て左は隣ではない。 */
export function additionalAttackZones(zone: number, attackerNum: string, c: NonFrontAttackCtx): { kind: AdditionalAttack; zones: number[] } {
  if (zone < 0 || zone > 2) return { kind: null, zones: [] };
  const g = printedGeometry(attackerNum, c);
  return g === 'forced' ? { kind: 'forced', zones: neighborsOfFront(zone) }
    : g === 'adjacent' ? { kind: 'optional', zones: neighborsOfFront(zone) } : { kind: null, zones: [] };
}

/** ボタンに出すゾーン（シグニがいる／空でもダメージになる `WX16-021`）。空のゾーンへのアタックは何も起こらないので出さない。 */
export const offeredNonFrontZones = (zones: readonly number[], attackerNum: string, c: NonFrontAttackCtx): number[] =>
  zones.filter(z => !!c.op.field.signi[z]?.length || (sideAttackEmptyZoneDealsDamage(c.my, attackerNum, c.cardMap) && !isSigniZoneErased(c.op, z)));

/**
 * 🆕2027-01-02（CP-08）＝《驚天動地》で**ダメージが通る、正面以外の空いたゾーン**（正面の代わり・正面に加えて、のどちらでも）。無ければ `undefined`。
 * ⚠消えているシグニゾーンにはアタックできない（公式FAQ `WX16-021`）。
 */
export function openSideAttackZone(zone: number, attackerNum: string, c: NonFrontAttackCtx): number | undefined {
  if (!sideAttackEmptyZoneDealsDamage(c.my, attackerNum, c.cardMap)) return undefined;
  return [...nonFrontAttackZones(zone, attackerNum, c), ...additionalAttackZones(zone, attackerNum, c).zones]
    .find(z => !c.op.field.signi[z]?.length && !isSigniZoneErased(c.op, z));
}

/**
 * CPU の行き先＝正面で割れるなら正面。割れないなら、空いたゾーンからダメージが通るならそこ（《驚天動地》）。それも無ければ、勝てる相手のうち一番パワーの高いシグニがいるゾーン（同じなら正面）。
 * 追加で1つ選べるなら、勝てる相手のうち一番パワーの高い隣。
 */
export function pickCpuAttackGeometry(zone: number, attackerNum: string, c: NonFrontAttackCtx & {
  crashes: number; attackerPower: number; powerOf: (num: string) => number;
}): { targetOpZone?: number; extraOpZone?: number } {
  const beatable = (z: number): number => {
    const top = c.op.field.signi[z]?.at(-1);
    const p = top ? c.powerOf(top) : -1;
    return top && c.attackerPower >= p ? p : -1;
  };
  const best = (zs: number[]): number | undefined => zs.filter(z => beatable(z) >= 0).sort((a, b) => beatable(b) - beatable(a))[0];
  const add = additionalAttackZones(zone, attackerNum, c);
  const open = c.op.field.signi[2 - zone]?.length && c.crashes <= 0 ? openSideAttackZone(zone, attackerNum, c) : undefined;
  if (open !== undefined && add.kind === 'optional') return { extraOpZone: open };
  if (open !== undefined && add.kind === null) return { targetOpZone: open };
  if (add.kind === 'optional') { const x = best(add.zones); return x === undefined ? {} : { extraOpZone: x }; }
  if (c.crashes > 0) return {};
  const t = best(nonFrontAttackZones(zone, attackerNum, c));
  return t !== undefined && beatable(t) > beatable(2 - zone) ? { targetOpZone: t } : {};
}

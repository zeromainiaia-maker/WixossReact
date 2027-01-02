/**
 * シグニゾーンの**「配置不可」の印**（2026-12-27 ユーザー要望）＝そのゾーンに新しくシグニを置けないことを盤面に出す。
 *
 * 🔑**判定は持たない**＝実際に配置を止めている所と同じ材料を読む（印と挙動が食い違わない）：
 *  - `signi_zone_blocks`（ゾーンを消す・配置禁止）＝`signiZoneBlock.ts`
 *  - 「中央のシグニゾーンにレベルN以上を配置できない」＝`zoneLevelRestrictsBy`（`engine/deployLimit.ts`）
 *  - 「可能ならばこのシグニの正面に配置しなければならない」＝`collectForcePlaceFrontZones`
 * ⚠ゾーンを指さない禁止（「シグニを２体までしか出せない」「同じ名前のシグニを出せない」など）は出さない＝どのゾーンの話でもない。
 */
import type { CardData, PlayerState, SigniZoneBlock } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { zoneLevelRestrictsBy } from '../../../engine/deployLimit';
import { collectForcePlaceFrontZones } from '../../../engine/effectEngine';
import { findSigniZoneBlock } from '../gate/signiZoneBlock';

export interface ZoneBlockMark {
  icon: string;
  /** 印の文字（「配置不可」「配置コスト」「設置不可」）。 */
  text: string;
  /** 空のゾーンで文字の上に出す条件（「Lv3以上」＋「設置不可」）。 */
  lead?: string;
  /** 空のゾーンで文字の下に出す条件（無条件なら無い）。 */
  note?: string;
  /** シグニがいるゾーンの札の上に出す1行。 */
  badge: string;
  title: string;
  /** いまは置ける（次のターンから）＝薄く出す。 */
  later?: boolean;
}

const blockMark = (b: SigniZoneBlock, later: boolean): ZoneBlockMark => {
  const when = later ? '次のターン、' : '';
  const base = { icon: '🚫', text: '配置不可', ...(later ? { later: true, note: '次のターン', badge: '次ターン配置不可' } : { badge: '配置不可' }) };
  if (b.erased) return { ...base, title: `${when}このシグニゾーンは消えている（シグニを配置できない）` };
  if (b.colorless) {
    return { ...base, icon: '⚠️', text: '配置コスト', badge: `${later ? '次ターン' : ''}配置コスト無×${b.colorless}`, note: `${later ? '次ターン ' : ''}無×${b.colorless}`, title: `${when}《無》×${b.colorless}を支払わないかぎり、シグニを新たに配置できない` };
  }
  return { ...base, title: `${when}シグニを新たに配置できない` };
};

/** 左から順に3ゾーンぶん（印が無いゾーンは undefined）。`isOwnTurn`＝`state` の持ち主のターンか。 */
export function collectZoneBlockMarks(
  state: PlayerState, opponent: PlayerState, isOwnTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
): (ZoneBlockMark | undefined)[] {
  const levels = zoneLevelRestrictsBy(opponent, cardMap, effectsMap);
  const forced = collectForcePlaceFrontZones(opponent, state, cardMap, effectsMap, !isOwnTurn);
  return [0, 1, 2].map(zi => {
    const now = findSigniZoneBlock(state, zi);
    if (now && !now.colorless) return blockMark(now, false);
    // 正面が空いている間だけ・空いているゾーンだけ（既にいるシグニは関係ない）。
    if (forced.size > 0 && !forced.has(zi) && !state.field.signi[zi]?.length) {
      return { icon: '🚫', text: '配置不可', note: '正面が先', badge: '配置不可', title: '対戦相手のシグニの正面が空いている間、そこに配置しなければならない' };
    }
    if (now) return blockMark(now, false);
    const min = Math.min(...levels.filter(l => l.zones.includes(zi)).map(l => l.minLevel));
    if (min !== Infinity) return { icon: '🚫', text: '設置不可', lead: `Lv${min}以上`, badge: `Lv${min}以上設置不可`, title: `レベル${min}以上のシグニを新たに配置できない` };
    const next = (state.signi_zone_blocks_next_turn ?? []).find(b => b.zone === zi);
    return next ? blockMark(next, true) : undefined;
  });
}

/**
 * シグニゾーンの**「パワー±N」の印**（2026-12-28 ユーザー要望・報告 `1692ea5f`）＝「指定されたシグニゾーンにあるシグニのパワーを－7000する」
 * （`WX08-021` ほか）は、シグニがいない間もゾーンに残る＝空のゾーンに出す（シグニがいれば実効パワーに出るので出さない）。
 *
 * 🔑実際にパワーを変えている材料（`field_grants_active`＝`activeFieldGrantsForSigni`）と、その予約をそのまま読む。
 * ⚠ゾーンを指さない修正（「対戦相手のすべてのシグニのパワーを－N」）は出さない＝どのゾーンの話でもない。
 */
import type { FieldGrant, PlayerState } from '../../types';

export interface ZonePowerMark {
  icon: string;
  /** 「-7000」「Lv×-2000」。 */
  text: string;
  note?: string;
  title: string;
  up: boolean;
  /** 次のターンから効く＝薄く出す。 */
  later?: boolean;
}

/** 左から順に3ゾーンぶん（印が無いゾーンは undefined）。 */
export function collectZonePowerMarks(state: PlayerState): (ZonePowerMark | undefined)[] {
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const markOf = (grants: readonly FieldGrant[] | undefined, zone: number, later: boolean): ZonePowerMark | undefined => {
    let flat = 0, perLevel = 0;
    for (const g of grants ?? []) {
      if (g.kind !== 'power' || g.zone !== zone) continue;
      if (g.perTargetLevel) perLevel += g.delta; else flat += g.delta;
    }
    if (!flat && !perLevel) return undefined;
    const text = [flat ? signed(flat) : '', perLevel ? `Lv×${signed(perLevel)}` : ''].filter(Boolean).join(' ');
    const up = flat + perLevel > 0;
    return { icon: up ? '📈' : '📉', text, up, ...(later ? { later: true, note: '次のターン' } : {}),
      title: `${later ? '次のターン、' : ''}このシグニゾーンにあるシグニのパワーを${[flat ? signed(flat) : '', perLevel ? `レベル１につき${signed(perLevel)}` : ''].filter(Boolean).join('・')}する` };
  };
  return [0, 1, 2].map(z => markOf(state.field_grants_active, z, false)
    ?? markOf([...(state.field_grants_next_turn ?? []), ...(state.field_grants_next_opp_turn ?? [])], z, true));
}

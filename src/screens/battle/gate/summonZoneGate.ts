import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { deployLimitBlockReason, type DeployBlockReason } from '../../../engine/deployLimit';
import { collectForcePlaceFrontZones } from '../../../engine/effectEngine';
import { findSigniZoneBlock, resolveSigniZonePlacement } from './signiZoneBlock';

export type SummonZoneBlock = DeployBlockReason | 'ZONE_BLOCKED';

/**
 * 🆕2026-12-26＝**手札からの召喚・【ライズ】・レゾナの召喚で、このゾーンに置けない理由**（置けるなら null）。
 * 人間の召喚画面2つ・CPU の候補・実行（`performSummonSigni`）が同じこれを見る。
 * 🔴旧＝実行側だけが見る条件があり（《WX19-030》の出撃条件・レゾナの配置制限ほか）、**ゾーンが押せる見た目のまま押しても無反応**だった。
 * ⚠リミット・レベル・空きゾーンか・支払いは呼び出し側（召喚の種類で数え方が違う）。
 */
export function summonZoneBlock(p: {
  my: PlayerState; op: PlayerState; cardNum: string; zoneIndex: number;
  cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]>; isActorTurn: boolean;
  /** 場の【ライズ】＝上乗せ（正面強制・配置禁止ゾーン・数の制限は掛からない）。 */
  riseOnField?: boolean;
  /** 【ライズ】（空きゾーン型を含む）＝正面強制は掛からない。 */
  isRise?: boolean;
  /** 同時に場から払うシグニの数（レゾナ）。 */
  paidFieldCount?: number;
}): SummonZoneBlock | null {
  const { my, op, cardMap, effectsMap, zoneIndex } = p;
  const deploy = deployLimitBlockReason({
    placingState: my, opponentState: op, cardNum: p.cardNum, cardMap, effectsMap, isPlacingOwnerTurn: p.isActorTurn,
    onExistingStack: p.riseOnField || (my.field.signi[zoneIndex]?.length ?? 0) > 0, fieldCountAdjust: p.paidFieldCount, placementSource: 'normal_summon', zoneIndex,
  });
  if (deploy) return deploy;
  if (!p.isRise) {
    const forced = collectForcePlaceFrontZones(op, my, cardMap, effectsMap, !p.isActorTurn);
    if (forced.size > 0 && !forced.has(zoneIndex)) return 'FORCE_FRONT';
  }
  if (!p.riseOnField && !resolveSigniZonePlacement(my, zoneIndex, cardMap).allowed) return 'ZONE_BLOCKED';
  return null;
}

/** 召喚画面のゾーンに出す短い理由。 */
export function summonZoneBlockLabel(block: SummonZoneBlock, my: PlayerState, zoneIndex: number): string {
  switch (block) {
    case 'ZONE_BLOCKED': { const n = findSigniZoneBlock(my, zoneIndex)?.colorless ?? 0; return n > 0 ? `《無》×${n}不足` : '配置禁止'; }
    case 'NOT_SIGNI': return 'シグニではない';
    case 'FORCE_FRONT': return '正面のみ';
    case 'COUNT_LIMIT': return '配置数制限';
    case 'POWER_LIMIT': return 'パワー制限';
    case 'ZONE_LEVEL_RESTRICT': return 'レベル制限';
    case 'LEVEL_OVER': return 'レベル超過';
    case 'LIMIT_OVER': return 'リミット超過';
    case 'NAME_BAN': return '同名は出せない';
    case 'ALL_BAN': return '新たに出せない';
    case 'COLORLESS_BAN': return '無色は出せない';
    case 'ONLY_BY_NAMED_EFFECT': case 'SELF_RESTRICT': return '出す条件を満たさない';
    case 'ZONE_MOVE_LOCK':
    case 'SOURCE_BAN': case 'NOT_FROM_HAND_BAN': return 'この出し方は禁止';
  }
}

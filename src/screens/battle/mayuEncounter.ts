import type { PlayerState } from '../../types';
import { getCardNum } from '../../engine/effectExecutor';
import { keySlotCardNums } from '../../engine/effectEngine';
import { removeKeyToLrigTrash } from './rules/keyZone';

export const MAYU_ENCOUNTER_A = 'WXDi-P13-003A';
export const MAYU_ENCOUNTER_B = 'WXDi-P13-003B';

export interface MayuEncounterPreparation {
  state: PlayerState;
  instanceId: string;
  movedFromHand: string[];
  movedFromEnergy: string[];
  movedCount: number;
  canGrow: boolean;
}

/** Resolve the non-interactive part of 未知の邂逅 without committing a partial board. */
export function prepareMayuEncounter(state: PlayerState, growAllowed = true): MayuEncounterPreparation | null {
  // 🔴2026-12-12＝増設枠に置いた《未知の邂逅》も（旧＝メイン枠だけ）。
  const instanceId = keySlotCardNums(state).find(k => getCardNum(k) === MAYU_ENCOUNTER_A);
  if (!instanceId) return null;

  const movedFromHand = [...state.hand];
  const movedFromEnergy = [...state.energy];
  const movedCount = movedFromHand.length + movedFromEnergy.length;
  const canGrow = movedCount >= 5 && growAllowed;
  const next: PlayerState = {
    ...state,
    hand: [],
    energy: [],
    trash: [...state.trash, ...movedFromHand, ...movedFromEnergy],
    ...(canGrow
      ? {
          field: removeKeyToLrigTrash(state.field, [], instanceId).field,
          card_identity_overrides: {
            ...(state.card_identity_overrides ?? {}),
            [instanceId]: MAYU_ENCOUNTER_B,
          },
        }
      // 🔴2026-12-26（`census:useplay`）＝5枚に届かず裏返さないとき（グロウの条件を満たさないときも）は、使い終わったピースとして除外（旧＝キーの枠に残り続けた）。
      : (() => { const r = removeKeyToLrigTrash(state.field, [], instanceId); return { field: r.field, excluded: [...(state.excluded ?? []), ...r.lrigTrash] }; })()),
  };
  return { state: next, instanceId, movedFromHand, movedFromEnergy, movedCount, canGrow };
}

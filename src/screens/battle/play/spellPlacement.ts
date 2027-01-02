import type { CardData, PlayerState } from '../../../types';
import { isCraftNum } from '../../../engine/resonaZone';
import { closeSpellCheckZone } from '../phase/turnScopedState';

export type UsedCardPlacement = 'trash' | 'lrig_trash';

/** 解決中は未配置の使用カードを、自己除外の置換が無い場合だけ既定ゾーンへ置く。 */
export function finalizeUsedCardPlacement(
  input: PlayerState,
  sourceCardNum: string,
  placement: UsedCardPlacement | undefined,
  /** 渡したときだけクラフトを見分ける（クラフトはトラッシュ・ルリグトラッシュの代わりに除外＝公式用語集「クラフト」・`R-45b`）。 */
  cardMap?: Map<string, CardData>,
): PlayerState {
  // 🔴2026-12-25＝**解決し終えたスペルはチェックゾーンを離れる**。旧＝普通に解決したスペルだけ `spell_in_check_zone` が
  //   ターン終了まで残り、トラッシュ（や手札）と二重に存在していた（チェックゾーンの枚数・そこから手札に加える効果が誤る）。
  const state = input.spell_in_check_zone === sourceCardNum ? closeSpellCheckZone(input) : input;
  const placedAsCharm = state.field.signi_charms?.includes(sourceCardNum) ?? false;
  // 🆕**解決中に手札へ戻された使用カードは既定ゾーンへ置かない**（2026-09-05・§5.3 `O-258`）＝
  //   `STUB{RETURN_SELF_SPELL_TO_HAND}`（`WXK08-040-E1`③「このスペルを手札に戻す」）が
  //   手札へ入れたあとにここでトラッシュへも置くと、**同じカードが手札とトラッシュに二重で現れる**。
  const returnedToHand = state.hand.includes(sourceCardNum);
  // 🆕2026-10-20＝**解決中にシグニの下などの場へ置かれた使用カードも置かない**（`WXDi-P11-063`
  //   「このスペルを…シグニの下に置いてもよい」）。旧＝シグニの下とトラッシュに二重で現れた（自己対戦で発見）。
  const f = state.field;
  const placedOnField = f.signi.some(st => st?.includes(sourceCardNum))
    || (f.cheer_under ?? []).includes(sourceCardNum)
    || (f.signi_soul ?? []).includes(sourceCardNum)
    || (f.signi_acce ?? []).some(ids => ids?.includes(sourceCardNum));
  if (!placement || state.excluded?.includes(sourceCardNum) || placedAsCharm || returnedToHand || placedOnField
      || state[placement].includes(sourceCardNum)) {
    return state;
  }
  // 🆕2026-12-21＝使ったスペル・アーツのクラフトは除外（旧＝トラッシュ／ルリグトラッシュに残り、スペルは効果の終端の補正より後に置かれるので補正も効かなかった）。
  if (cardMap && isCraftNum(sourceCardNum, cardMap)) return { ...state, excluded: [...(state.excluded ?? []), sourceCardNum] };
  return { ...state, [placement]: [...state[placement], sourceCardNum] };
}

import { CHEER_ZONE, cheerCardOf } from '../../../engine/cheerZone';
import { removeFromField } from '../../../engine/execUtils';
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { collectOppEnergyColorRestrictions, energyColorRestrictionBlocks } from '../../../engine/effectEngine';
import { resonaLeaveDestination, settleSigniZones } from '../../../engine/resonaZone';
import { recordEnergyPlacements } from '../../../engine/energyPlacement';

/**
 * 🆕**エナチャージの実行**（§5.7 `S-28`・2026-09-21）＝**手札からも場のシグニからも、同じ1本の関数で置く**。
 *
 * ■ 🔴**なぜ出したか**＝旧は `BattleScreen.tsx` に**ほぼ同じ手順が2本**（`handleEnergyChargeFromHand` /
 *   `…FromSigni`）あり、**CPU（`controller/cpuTurn.ts`）はそのどちらも通らない第3の写経**だった。
 *   その結果 **CPU だけが相手の「エナチャージの色制限」を無視していた**（人間はトラッシュ送りになるのに CPU はエナに置けていた）。
 *   ⇒ DESIGN §4・§8 `O-1` の「**判定も実行も人間と同じ関数**」へ寄せる。
 *
 * ■ ⚠**ここは純関数**（DB も画面も触らない）＝呼び出し側が `persist.commit` する。
 * ■ 🔴**色制限は「宣言された色を持た*ず無色ではない*カード」**＝無色（データ上は `無`／空）は素通しする（原文どおり）。
 *   当たったカードは**エナではなくトラッシュ**へ置く。
 * ■ 🔴**`actions_done` に `'ENERGY'` を必ず積む**＝1ターン1回の台帳（積み忘れると CPU が何度でもチャージする）。
 */
export type EnergyChargeSource =
  | { from: 'hand'; handIndex: number }
  /** 場のシグニ（そのゾーンの**最上層**）。🔴2026-10-24＝下にあったカードはルールどおりトラッシュへ（`removeFromField`＝旧はゾーンに残していた）。 */
  | { from: 'field'; zone: number };

export interface EnergyChargeResult {
  state: PlayerState;
  /** 置いたカード（instance ID）。置けなかった（空のゾーン等）なら null。 */
  charged: string | null;
  /** 色制限でトラッシュへ行ったか。 */
  toTrash: boolean;
  logs: string[];
}

/**
 * エナチャージを1回ぶん適用する。
 * @param actor 置く側の盤面／@param opponent 相手（色制限の読み取りに要る）
 * @param label ログの接頭辞（人間は空、CPU は `[CPU] `）。
 */
export function performEnergyCharge(
  actor: PlayerState, opponent: PlayerState, source: EnergyChargeSource,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, label = '',
): EnergyChargeResult {
  /** 置くカードと、それを取り除いたあとの盤面。⚠置けない（空のゾーン・添字外）なら null。 */
  const taken: { charged: string; base: PlayerState } | null = (() => {
    if (source.from === 'hand') {
      const id = actor.hand[source.handIndex];
      if (!id) return null;
      return { charged: id, base: { ...actor, hand: actor.hand.filter((_, i) => i !== source.handIndex) } };
    }
    // 🆕§5.3 `O-541`（2026-10-01）＝**チアゾーンのシグニもエナチャージできる**（公式ルール）。取り除くのは `removeFromField`
    //   （付いていた【チャーム】【アクセ】はトラッシュ＝`R-41`）。
    if (source.zone === CHEER_ZONE) {
      const cheer = cheerCardOf(actor);
      if (!cheer) return null;
      return { charged: cheer, base: removeFromField(cheer, actor) };
    }
    const stack = actor.field.signi[source.zone];
    if (!stack || stack.length === 0) return null;
    // 🔴2026-10-24＝**場を離れる共通の1本（removeFromField）で取り除く**（チアゾーンの分岐と同じ）。
    //   旧＝束の一番上を抜くだけ＝下に置いたカード（《世紀末の爆走》のようなスペルを含む）・【チャーム】【アクセ】【ソウル】・
    //   ダウン／凍結の印がゾーンに残っていた（ディーバの CPU デッキ総当たりの所見 SHAPE「シグニゾーンの一番上がスペル」）。
    const top = stack[stack.length - 1];
    return { charged: top, base: removeFromField(top, actor) };
  })();
  if (!taken) return { state: actor, charged: null, toTrash: false, logs: [] };
  const { charged, base } = taken;
  const name = (cardMap.get(charged) ?? cardMap.get(charged.split('#')[0]))?.CardName ?? charged;
  // 🔴2026-12-30（報告 `7d166a5c`・公式FAQ `WX10-024`）＝場のレゾナはエナに置かれる代わりにルリグデッキへ戻る（クラフトは除外）。
  const leave = source.from === 'field' ? resonaLeaveDestination(charged.split('#')[0], cardMap) : null;
  if (leave) {
    return {
      state: settleSigniZones({ ...base, energy: [...base.energy, charged], actions_done: [...(actor.actions_done ?? []), 'ENERGY'] }, cardMap),
      charged, toTrash: false,
      logs: [`${label}エナチャージ→${leave === 'lrig_deck' ? 'ルリグデッキに戻る' : leave === 'lrig_trash' ? 'ルリグトラッシュ' : 'ゲームから除外'}（${name}）`],
    };
  }
  // 🔴2026-12-14＝宣言色はこのシグニごと（2体いれば両方の制限）＝`collectOppEnergyColorRestrictions`。
  const colorRestricts = collectOppEnergyColorRestrictions(opponent, effectsMap);
  const colorRestrict = colorRestricts.join('・');
  const color = (cardMap.get(charged) ?? cardMap.get(charged.split('#')[0]))?.Color ?? '';
  const done = [...(actor.actions_done ?? []), 'ENERGY'];
  if (energyColorRestrictionBlocks(colorRestricts, color)) {
    return {
      state: { ...base, trash: [...base.trash, charged], actions_done: done },
      charged, toTrash: true,
      logs: [`${label}エナチャージ→トラッシュ（${name}、${colorRestrict}色制限）`],
    };
  }
  // 🆕§5.3 `O-321` 第275＝「エナに送る」はルール処理（`cause:'rule'`）。
  const state = recordEnergyPlacements({ ...base, energy: [...base.energy, charged], actions_done: done }, [charged], 'rule');
  // ⚠**「場から置いた」という印はここでは出さない**＝`census:play` の規則は**文言がソースに literal で残っている**ことを
    //   golden `§5.6 C-3` が検査する。`${label}` を合成するこの場所では literal にならないので、**CPU 側で出す**（`cpuTurn.ts`）。
  return { state, charged, toTrash: false, logs: [`${label}エナチャージ（${name}）`] };
}

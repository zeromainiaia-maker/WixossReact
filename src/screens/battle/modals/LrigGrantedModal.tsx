// ルリグ付与能力（GRANT_LRIG_ABILITY）発動モーダル（エナ/エクシード/手札捨て/チャーム等のコスト支払い）。BattleScreen.tsx から Stage 1 で抽出。
import { constraintNote, filterNoun, signiNoun } from '../ui/filterText';
import { lrigActivateCostOf } from '../cost/useCost';
import { restCostLabels } from '../cost/costLabels';
import { payerAffordFields } from '../gate/artsUseGate';
import { createPortal } from 'react-dom';
import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { CardEffect } from '../../../types/effects';
import { canSatisfyDiscardGroups } from '../../../engine/execUtils';
import { matchesFilter } from '../../../engine/effectExecutor';
import { C } from '../../../components/BoardComponents';
import { deckTrashAffordable } from '../cost/deckTrashCost';
import { lrigDiscardGroups, fmtDiscardFilterLabel, fmtHandDiscardSigniLabel, handDiscardSigniCostSatisfied, canAddHandDiscardSigniIndex, isEnergyPaymentSelectionValid, energyTrashCostSatisfied, canAddEnergyTrashIndex, trashExileCostSatisfied, canAddTrashExileIndex, exceedColorsSatisfied, exceedPoolOf, parseGrowCost } from '../cost/costs';
import { lrigDownCandidates, payLrigDownCost, fmtLrigDownCostLabel } from '../cost/lrigDownCost';
import { fieldDownCandidates } from '../cost/fieldDownCost';
import { oppVirusChoiceNeeded, ownCharmCandidates, ownCostChoiceNeeded } from '../cost/costs';
import { CostCardPicker } from './CostCardPicker';
import { analyzeBeatSigniCost, beatSigniCostCount } from '../../../engine/execUtils';
import { OppVirusPicker } from './OppVirusPicker';
import { fieldTrashSelectableZones } from '../gate/fieldLimit';
import { exileLrigFromLrigDeckCandidates, trashArtsFromLrigDeckCandidates } from '../cost/artsTrashCost';
import { isImmovableArtsFromLrigDeck } from '../../../engine/execUtils';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import { energyPayEntryLabel, energyPickOverlaps } from '../cost/energyPaySource';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { confirmColor, pickCardStyle } from '../ui/pickStyle';
import { PickMark } from './PickMark';
import { backdropCancel } from '../ui/modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalCardHead, ModalTitle } from './ModalParts';

interface LrigGrantedModalProps {
  ctx: BattleModalCtx;
  pendingLrigGranted: { sourceCardNum: string; effect: CardEffect } | null;
  setPendingLrigGranted: Dispatch<SetStateAction<{ sourceCardNum: string; effect: CardEffect } | null>>;
  selectedLrigGrantedCost: Set<number>;
  setSelectedLrigGrantedCost: Dispatch<SetStateAction<Set<number>>>;
  selectedLrigGrantedHandDiscard: Set<number>;
  setSelectedLrigGrantedHandDiscard: Dispatch<SetStateAction<Set<number>>>;
  selectedLrigGrantedEnergyTrash: Set<number>;
  setSelectedLrigGrantedEnergyTrash: Dispatch<SetStateAction<Set<number>>>;
  selectedLrigGrantedTrashExile: Set<number>;
  setSelectedLrigGrantedTrashExile: Dispatch<SetStateAction<Set<number>>>;
  /** `fieldBanish`（コストで自分の場のシグニをバニッシュ）で選んだシグニゾーン（§5.3 `O-67`）。 */
  selectedLrigGrantedFieldBanish: Set<number>;
  setSelectedLrigGrantedFieldBanish: Dispatch<SetStateAction<Set<number>>>;
  executeLrigGranted: (effect: CardEffect, costIndices: Set<number>, handDiscardIndices?: Set<number>, energyTrashIndices?: Set<number>, trashExileIndices?: Set<number>, fieldBanishZones?: Set<number>, exceedIndices?: Set<number>, trashArtsNums?: string[], virusZones?: number[], picks?: { charmPicks?: string[]; trapPicks?: string[]; beatZones?: number[]; exileLrigPicks?: string[]; lrigDownPicks?: string[]; fieldDownPicks?: string[] }) => void;
}

export function LrigGrantedModal(p: LrigGrantedModalProps) {
  const { myArtsPayerCtx, my, op, isMyTurn, loading, battleCards, battleCardMap, effectsMap, myEnergyPayPool, } = p.ctx;
  const { pendingLrigGranted, setPendingLrigGranted, selectedLrigGrantedCost, setSelectedLrigGrantedCost, selectedLrigGrantedHandDiscard, setSelectedLrigGrantedHandDiscard, selectedLrigGrantedEnergyTrash, setSelectedLrigGrantedEnergyTrash, selectedLrigGrantedTrashExile, setSelectedLrigGrantedTrashExile, selectedLrigGrantedFieldBanish, setSelectedLrigGrantedFieldBanish, executeLrigGranted } = p;
  // 🆕2026-09-29＝取り除く【ウィルス】のゾーン（効果ごと）
  const [virusPick, setVirusPick] = useState<{ key: string; zones: number[] }>({ key: '', zones: [] });
  // 🆕2026-09-29＝コストで動かす【チャーム】／【トラップ】・【ビート】にするシグニ（効果ごと）
  const [lrigDownPick, setLrigDownPick] = useState<{ key: string; picks: string[] }>({ key: '', picks: [] });
  // 🆕2026-12-25＝コスト（`fieldDown`）でダウンするシグニ（旧＝選べず左から順）。
  const [fieldDownPick, setFieldDownPick] = useState<{ key: string; picks: string[] }>({ key: '', picks: [] });
  const [cardPick, setCardPick] = useState<{ key: string; charm: string[]; trap: string[]; beat: string[] }>({ key: '', charm: [], trap: [], beat: [] });
  // 🆕§5.3 `O-118`（2026-09-02）＝エクシードで「どのカードを置くか」の選択。
  //   🔴旧＝この経路には選択UIが無く**下から機械的に**払っていた（色指定は貪欲に満たすだけ）＝
  //   原文（「エクシード２（白と赤のカード）」）は満たす組が複数あるとき**プレイヤーが選べる**。
  //   ⚠選択 state はここに閉じる（他のコストと違って BattleScreen 側で使わない）。
  //   ⚠閉じる3経路すべてでリセットする（effect 内 setState は使わない）。
  const [selectedExceed, setSelectedExceed] = useState<number[]>([]);
  // 🆕§5.7 `S-31` ② 第4段＝`trashArtsFromLrigDeck`（ルリグデッキからアーツを徴収するコスト）で捨てる札。
  //   🔴旧＝この経路には選択UIも支払いも無く、**アーツを1枚も失わずに撃てた**（キー【起】側には在った）。
  //   ⚠選択 state はここに閉じる（`selectedExceed` と同じ規約＝閉じる3経路すべてでリセットする）。
  const [selectedLrigArts, setSelectedLrigArts] = useState<string[]>([]);
  // 🆕2026-12-24（報告 65928de6）＝ルリグデッキから除外するルリグ（`PR-469-E3`）。
  const [selectedExileLrig, setSelectedExileLrig] = useState<string[]>([]);
  const cancel = () => {
    setPendingLrigGranted(null);
    setSelectedLrigGrantedCost(new Set());
    setSelectedLrigGrantedHandDiscard(new Set());
    setSelectedExceed([]);
    setSelectedLrigArts([]);
    setSelectedExileLrig([]);
    setSelectedLrigGrantedEnergyTrash(new Set());
    setSelectedLrigGrantedTrashExile(new Set());
    setSelectedLrigGrantedFieldBanish(new Set());
  };
  return (
    <>
      {pendingLrigGranted && createPortal(
        <div {...backdropCancel(cancel, loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 4000,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(() => {
              const eff = pendingLrigGranted.effect;
              // 🆕§5.3 `O-573`＝「対戦相手のルリグの【起】能力の使用コストは《無×1》増える」も足す。
              const exceedCost = eff.cost?.exceed ?? 0;
              const hdSigniCost = eff.cost?.handDiscardSigni;
              // 🔴2026-12-26（`census:useplay`）＝素の「手札をN枚捨てる」（`cost.discard`・ルリグの【起】8効果）がこの窓に無く、**1枚も捨てずに撃てた**。1組の組として同じUIへ載せる。
              const lgGroups = lrigDiscardGroups(eff.cost);
              const lgDiscardTotal = lgGroups ? lgGroups.reduce((s, g) => s + g.count, 0) : (hdSigniCost?.count ?? 0);
              const lgGroupsLabel = lgGroups ? lgGroups.map(g => `${fmtDiscardFilterLabel(g.filter) || 'カード'}${g.count}枚`).join('と') : '';
              // 🆕§5.3 `O-259` 第7バッチ＝「次に使用するルリグの【起】能力の使用コストは《無》減る」の消費側。
              //   ⚠**枚数（`energyTotal`）も軽減後の文字列から数え直す**＝文字列だけ直すと
              //     「表示は安いのに選択枚数は元のまま」で永久に払えなくなる。
              const costStr = lrigActivateCostOf(eff, my, op, isMyTurn, effectsMap, p.ctx.activeCostMods.forMy);
              const energyTotal = parseGrowCost(costStr).reduce((s2, c) => s2 + c.count, 0);
              const selectedNums = [...selectedLrigGrantedCost].map(i => myEnergyPayPool[i].cardNum);
              const canAffordEnergy = energyTotal === 0
                ? true
                : isEnergyPaymentSelectionValid({
                  ...payerAffordFields(myArtsPayerCtx, my),
                  selectedEnergyNums: selectedNums, cards: battleCards, baseCost: costStr,
                });
              const totalExceedAvail = exceedPoolOf(my, eff.cost?.exceedThisLrigOnly).length;
              // 🆕§5.3 `O-118`＝エクシードで置くカードを**選べる**ようにする。
              // 🔑**未選択＝従来どおり自動**（`performLrigActivated` が色指定を貪欲に満たしてから下から補う）＝
              //   既存の全フローを1バイトも変えない。選ぶのは「どれを置くか決めたいとき」だけ。
              // ⚠**中途半端な選択（枚数不足・色不成立）は発動を止める**＝
              //   そのまま通すと自動経路へ落ちて「選んだつもりの札と違うカードが置かれる」ことになる。
              const exceedPool = exceedPoolOf(my, eff.cost?.exceedThisLrigOnly);
              const exceedColors = eff.cost?.exceedColors;
              const exceedPicked = selectedExceed.map(i => exceedPool[i]).filter((cn): cn is string => !!cn);
              const exceedSelectionOk = selectedExceed.length === 0
                || (exceedPicked.length === exceedCost && exceedColorsSatisfied(exceedPicked, exceedColors, battleCardMap));
              const canAffordExceed = exceedCost === 0
                || (totalExceedAvail >= exceedCost && exceedSelectionOk);
              const canAffordHandDiscard = eff.cost?.discardAll
                ? true // 手札をすべて捨てる：常に支払い可能
                : lgGroups
                  ? (selectedLrigGrantedHandDiscard.size === lgDiscardTotal &&
                     canSatisfyDiscardGroups([...selectedLrigGrantedHandDiscard].map(i => battleCardMap.get(my.hand[i])), lgGroups))
                  // 🆕§5.3 `O-108`＝**集合制約**（「それぞれ名前の異なる」）まで見る。可否ゲート／シグニ【起】と同じ関数。
                  : (!hdSigniCost || handDiscardSigniCostSatisfied(my.hand, selectedLrigGrantedHandDiscard, hdSigniCost, battleCardMap));
              const charmTrashNLrigM = eff.cost?.charmTrash ?? 0;
              const charmOkLrig = charmTrashNLrigM === 0 || (my.field.signi_charms ?? []).filter(Boolean).length >= charmTrashNLrigM;
              const virusNeededLrig = eff.cost?.removeOppVirus ?? 0;
              const virusOkLrig = virusNeededLrig === 0 || (op.field.signi_virus ?? []).reduce((s, v) => s + v, 0) >= virusNeededLrig;
              const virusKeyLrig = `${pendingLrigGranted.sourceCardNum}:${eff.effectId}`;
              const virusNeedSelectLrig = oppVirusChoiceNeeded(op, virusNeededLrig);
              const virusZonesLrig = virusPick.key === virusKeyLrig ? virusPick.zones : [];
              const virusSelectOkLrig = !virusNeedSelectLrig || virusZonesLrig.length === virusNeededLrig;
              const lgPick = cardPick.key === virusKeyLrig ? cardPick : { key: virusKeyLrig, charm: [], trap: [], beat: [] };
              const lgCharmCands = ownCharmCandidates(my);
              const lgCharmNeedSelect = ownCostChoiceNeeded(lgCharmCands, charmTrashNLrigM);
              const lgTrapNeed = eff.cost?.trapToHand ?? 0;
              const lgTrapCands = (my.field.signi_traps ?? []).filter((t): t is string => !!t);
              const lgTrapNeedSelect = ownCostChoiceNeeded(lgTrapCands, lgTrapNeed);
              const lgBeatCost = beatSigniCostCount(eff.cost?.beat_signi) > 0
                ? analyzeBeatSigniCost(my, pendingLrigGranted.sourceCardNum, battleCardMap, eff.cost!.beat_signi!) : null;
              const lgBeatCands = (lgBeatCost?.eligibleOtherZones ?? []).map(zi => my.field.signi[zi]?.at(-1)).filter((n): n is string => !!n);
              const lgBeatNeedSelect = !!lgBeatCost && ownCostChoiceNeeded(lgBeatCands, lgBeatCost.otherPart);
              const lgBeatZones = lgPick.beat.map(n => my.field.signi.findIndex(st => st?.at(-1) === n)).filter(z => z >= 0);
              const lgPickOk = (!lgCharmNeedSelect || lgPick.charm.length === charmTrashNLrigM)
                && (!lgTrapNeedSelect || lgPick.trap.length === lgTrapNeed)
                && (!lgBeatNeedSelect || lgPick.beat.length === lgBeatCost!.otherPart);
              const lgEnergyTrashCost = eff.cost?.energyTrash;
              // ⚠枚数だけでなく**集合制約**（「それぞれレベルの異なる」等）も見る＝共有判定は `costs.ts` の1本
              const lgEnergyTrashOk = energyTrashCostSatisfied(my.energy, selectedLrigGrantedEnergyTrash, lgEnergyTrashCost, battleCardMap)
                && !energyPickOverlaps(myEnergyPayPool, selectedLrigGrantedCost, selectedLrigGrantedEnergyTrash);
              const lgTrashExileCost = eff.cost?.trashExile;
              // ⚠集合制約まで見る（§5.3 `O-206`）＝共有判定は `costs.ts` の1本（写経しない）。
              const lgTrashExileOk = trashExileCostSatisfied(my.trash, selectedLrigGrantedTrashExile, lgTrashExileCost, battleCardMap);
              // lrigDown: アップ状態のルリグN体をダウンするコスト（自動支払い）。ルリグ本来の【起】も
              // この経路を通る（WXDi-P02-009-E3／WXDi-P03-009-E3）。判定は支払い関数に委ねる。タスク12(cviii)
              const lgLrigDownCost = eff.cost?.lrigDown;
              const lgLrigDownOk = !lgLrigDownCost || payLrigDownCost(my, lgLrigDownCost, battleCardMap) !== null;
              const lgLrigDownCands = lgLrigDownCost ? lrigDownCandidates(my, lgLrigDownCost, battleCardMap) : [];
              const lgLrigDownNeedSelect = !!lgLrigDownCost && ownCostChoiceNeeded(lgLrigDownCands, lgLrigDownCost.count);
              const lgLrigDownPicks = lrigDownPick.key === virusKeyLrig ? lrigDownPick.picks : [];
              const lgFieldDownCost = eff.cost?.fieldDown;
              const lgFieldDownCands = lgFieldDownCost ? fieldDownCandidates(my, lgFieldDownCost, battleCardMap) : [];
              const lgFieldDownNeedSelect = !!lgFieldDownCost && ownCostChoiceNeeded(lgFieldDownCands, lgFieldDownCost.count);
              const lgFieldDownPicks = fieldDownPick.key === virusKeyLrig ? fieldDownPick.picks : [];
              const lgFieldDownPickOk = !lgFieldDownNeedSelect || lgFieldDownPicks.length === lgFieldDownCost!.count;
              const lgLrigDownPickOk = !lgLrigDownNeedSelect || lgLrigDownPicks.length === lgLrigDownCost!.count;
              // fieldBanish: コストで自分の場のシグニをバニッシュ（§5.3 `O-67`・`WX25-P1-022-E1`）。
              // 🔴**行き先はエナゾーン**なので `fieldTrash`（トラッシュ）と混ぜない。⚠**この経路には
              //   場シグニ系コストの支払いが1行も無かった**＝提示だけして踏み倒していた。
              const lgFieldBanishCost = eff.cost?.fieldBanish;
              // 🆕**`fieldTrash` も同じゾーン選択 UI を使う**（§5.3 `O-271`）＝parser は
              //   `fieldBanish` / `fieldTrash` を同時に立てないので state を共用する（シグニ【起】と同じ規約）。
              //   🔴**ルリグ【起】にはこの UI も支払いも1行も無く、コストを踏み倒して撃てた。**
              //   ⚠**行き先だけが違う**（バニッシュ＝エナゾーン／トラッシュ＝トラッシュ）＝ラベルを書き分ける。
              const lgFieldTrashCost = !lgFieldBanishCost ? eff.cost?.fieldTrash : undefined;
              // 🆕§5.7 `S-31` ② 第4段＝**行き先が3つめ**（ルリグトラッシュ＝`WX07-001-E2`「レゾナ1体を場から
              //   ルリグトラッシュに置く」）。⚠**選ぶ軸は同じ**なので state と UI は共用し、ラベルだけ書き分ける。
              const lgFieldToLrigTrashCost = (!lgFieldBanishCost && !lgFieldTrashCost) ? eff.cost?.fieldToLrigTrash : undefined;
              const lgFieldZoneCost = lgFieldBanishCost ?? lgFieldTrashCost ?? lgFieldToLrigTrashCost;
              const lgFieldUpTo = lgFieldTrashCost?.upToCount === true;
              const lgFbSelectableZones = lgFieldZoneCost
                ? fieldTrashSelectableZones(lgFieldZoneCost, my, battleCardMap, undefined, !lgFieldTrashCost)
                : [];
              const lgFieldBanishOk = !lgFieldZoneCost
                || ((lgFieldUpTo
                      ? selectedLrigGrantedFieldBanish.size <= lgFieldZoneCost.count
                      : selectedLrigGrantedFieldBanish.size === lgFieldZoneCost.count)
                    && [...selectedLrigGrantedFieldBanish].every(zi => lgFbSelectableZones.includes(zi)));
              // 🆕§5.3 `O-292`＝ライバートークン（提示ゲート `canActivateLrigEffect` と同じ軸）。
              const lgCollabCost = eff.cost?.collab ?? 0;
              const lgCollabOk = lgCollabCost === 0 || (my.liver_tokens ?? 0) >= lgCollabCost;
              // 🆕§5.7 `S-31` ② 第4段＝ルリグデッキのアーツ徴収（候補は engine・可否ゲート・CPU と同じ funnel）。
              const lgArtsCost = eff.cost?.trashArtsFromLrigDeck;
              const lgArtsCands = trashArtsFromLrigDeckCandidates(my, lgArtsCost, battleCardMap, isImmovableArtsFromLrigDeck);
              const lgArtsOk = !lgArtsCost || selectedLrigArts.length === lgArtsCost.count;
              const lgExileCost = eff.cost?.exileLrigFromLrigDeck;
              const lgExileCands = exileLrigFromLrigDeckCandidates(my, lgExileCost, battleCardMap);
              const lgExileOk = !lgExileCost || selectedExileLrig.length === lgExileCost.count;
              const canAfford = lgExileOk && deckTrashAffordable(my, eff.cost) && canAffordEnergy && canAffordExceed && canAffordHandDiscard && charmOkLrig && virusOkLrig && virusSelectOkLrig && lgPickOk && lgEnergyTrashOk && lgTrashExileOk && lgLrigDownOk && lgLrigDownPickOk && lgFieldDownPickOk && lgFieldBanishOk && lgCollabOk && lgArtsOk;
              const lrigTop = my.field.lrig.at(-1);
              const lrigCard = battleCardMap.get(lrigTop ?? '');

              return (
                <>
                  <ModalTitle>ルリグ付与【起】効果を発動</ModalTitle>
                  {lrigCard && (
                    <ModalCardHead card={lrigCard}>
                      <p style={{ color: C.textDim, fontSize: 11, margin: 0 }}>
                        コスト: {[
                          exceedCost > 0 ? (eff.cost?.exceedThisLrigOnly ? `このルリグの下から${exceedCost}枚` : `エクシード${exceedCost}`) : null,
                          eff.cost?.energyTrashAll ? 'エナをすべてトラッシュ' : (energyTotal > 0 ? costStr : null),
                          eff.cost?.discardAll ? `手札をすべて捨てる（${my.hand.length}枚）` :
                            hdSigniCost ? `手札の${fmtHandDiscardSigniLabel(hdSigniCost)}シグニ×${hdSigniCost.count}${constraintNote(hdSigniCost.selectionConstraint)}` :
                              lgGroups ? `手札${lgGroupsLabel}` : null,
                          charmTrashNLrigM > 0 ? `チャーム${charmTrashNLrigM}枚トラッシュ（現在${(my.field.signi_charms ?? []).filter(Boolean).length}枚）` : null,
                          virusNeededLrig > 0 ? `相手の【ウィルス】${virusNeededLrig}個除去（現在${(op.field.signi_virus ?? []).reduce((s, v) => s + v, 0)}個）` : null,
                          lgEnergyTrashCost ? `エナ${filterNoun(lgEnergyTrashCost.filter)}${lgEnergyTrashCost.count}枚${lgEnergyTrashCost.atLeast ? '以上' : ''}トラッシュ${constraintNote(lgEnergyTrashCost.selectionConstraint)}` : null,
                          lgTrashExileCost?.self ? 'このカードをゲームから除外' : lgTrashExileCost ? `トラッシュから${filterNoun(lgTrashExileCost.filter)}${lgTrashExileCost.count ?? 1}枚をゲームから除外${constraintNote(lgTrashExileCost.selectionConstraint)}` : null,
                          lgLrigDownCost ? fmtLrigDownCostLabel(lgLrigDownCost) : null,
                          lgFieldDownCost ? `アップ状態の${signiNoun({ ...lgFieldDownCost.filter, isUp: undefined })}${lgFieldDownCost.count}体をダウン` : null,
                          lgFieldBanishCost ? `場から${lgFieldBanishCost.excludeSelf ? '他の' : ''}${signiNoun(lgFieldBanishCost.filter)}${lgFieldBanishCost.count}体をバニッシュ` : null,
                          lgFieldTrashCost ? `場から${lgFieldTrashCost.excludeSelf ? '他の' : ''}${signiNoun(lgFieldTrashCost.filter)}${lgFieldTrashCost.count}体${lgFieldUpTo ? 'まで' : ''}をトラッシュ` : null,
                          ...restCostLabels(eff.cost, ['energy', 'exceed', 'energyTrashAll', 'discardAll', 'handDiscardSigni', 'discard', 'discardGroups', 'charmTrash', 'removeOppVirus', 'energyTrash', 'trashExile', 'lrigDown', 'fieldDown', 'fieldBanish', 'fieldTrash', 'collab']),
                          lgCollabCost > 0 ? `コラボライバー${lgCollabCost}人とコラボ（ライバートークン${my.liver_tokens ?? 0}個）` : null,
                        ].filter(Boolean).join('・') || 'なし'}
                      </p>
                      {lgLrigDownCost && !lgLrigDownOk && (
                        <p style={{ color: C.danger, fontSize: 11, margin: '4px 0 0' }}>
                          ダウンできるルリグが不足しています
                        </p>
                      )}
                      {exceedCost > 0 && !canAffordExceed && (
                        <p style={{ color: C.danger, fontSize: 11, margin: '4px 0 0' }}>
                          ルリグスタックが不足しています
                        </p>
                      )}
                    </ModalCardHead>
                  )}

                  {/* discardAll/energyTrashAll: 自動・選択不要の通知 */}
                  {eff.cost?.discardAll && my.hand.length > 0 && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      手札 {my.hand.length} 枚をすべてトラッシュに捨てます
                    </p>
                  )}
                  {eff.cost?.energyTrashAll && my.energy.length > 0 && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      エナゾーン {my.energy.length} 枚をすべてトラッシュに置きます
                    </p>
                  )}

                  {energyTotal > 0 && !eff.cost?.energyTrashAll && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        エナゾーンから選択: {selectedLrigGrantedCost.size} / {energyTotal}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const c = battleCardMap.get(num);
                          const isSel = selectedLrigGrantedCost.has(i);
                          return (
                            <div key={i} title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined}
                              // 🆕実機ドライバ用の掴み手（§5.3 `O-226`・`V-161`・2026-09-06）。
                              //   🔴ここに testid が無かったので、ルリグ【起】は**エナを選べず「発動」が
                              //   永久に disabled**＝実機シナリオが「前提崩れ」でしか終われなかった。
                              //   命名は同モーダルの `lrigact-fieldbanish-${zi}` に揃える。
                              data-testid={`lrigact-energy-${i}`}
                              onClick={() => setSelectedLrigGrantedCost(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (next.size >= energyTotal) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {(hdSigniCost || lgGroups) && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        手札から{lgGroups ? lgGroupsLabel : `${fmtHandDiscardSigniLabel(hdSigniCost!)}シグニ`}を選択: {selectedLrigGrantedHandDiscard.size} / {lgDiscardTotal}枚{lgGroups ? '' : constraintNote(hdSigniCost!.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.hand.map((num, i) => {
                          const c = battleCardMap.get(num);
                          let isValidTarget: boolean;
                          if (lgGroups) {
                            isValidTarget = lgGroups.some(g => matchesFilter(c, g.filter));
                          } else {
                            // ⚠ 判定は costs.ts の共有関数だけを使う（写経すると `level` 指定が片方で落ちる）
                            // 🆕§5.3 `O-108`＝制約を壊す組み合わせは選ばせない。
                            isValidTarget = canAddHandDiscardSigniIndex(
                              my.hand, selectedLrigGrantedHandDiscard, i, hdSigniCost!, battleCardMap);
                          }
                          const isSel = selectedLrigGrantedHandDiscard.has(i);
                          // 🔴2026-12-27（報告 `b281f7dd`）＝旧は「いま追加で選べない札」も消していた＝1枚選ぶと残りの手札が画面から消えた。隠すのは条件に合わない札だけ。
                          if (!isSel && !(lgGroups ? isValidTarget : canAddHandDiscardSigniIndex(my.hand, new Set(), i, hdSigniCost!, battleCardMap))) return null;
                          return (
                            <div key={i}
                              onClick={() => {
                                if (!isValidTarget) return;
                                setSelectedLrigGrantedHandDiscard(prev => {
                                  const next = new Set(prev);
                                  if (next.has(i)) { next.delete(i); return next; }
                                  if (next.size >= lgDiscardTotal) return prev;
                                  next.add(i); return next;
                                });
                              }}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: isValidTarget })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* energyTrash: エナゾーンから指定シグニをトラッシュするコスト選択 */}
                  {lgEnergyTrashCost && (
                    <>
                      <p style={{ color: lgEnergyTrashOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        エナから{filterNoun(lgEnergyTrashCost.filter)}をトラッシュに置く:
                        {' '}{selectedLrigGrantedEnergyTrash.size} / {lgEnergyTrashCost.count}枚{lgEnergyTrashCost.atLeast ? '以上' : ''}{constraintNote(lgEnergyTrashCost.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.energy.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const matches = (!lgEnergyTrashCost.filter || matchesFilter(c, lgEnergyTrashCost.filter))
                            && canAddEnergyTrashIndex(my.energy, selectedLrigGrantedEnergyTrash, i, lgEnergyTrashCost, battleCardMap);
                          const isSel = selectedLrigGrantedEnergyTrash.has(i);
                          return (
                            <div key={i}
                              // 🆕実機ドライバ用の掴み手（`V-214`・2026-09-13）＝シグニ【起】の `signiact-energytrash-${i}` と同じ形。
                              //   無いと「どのカードをコストに払ったか」を実機で指定できない（index はエナの並びに依存する）。
                              data-testid={`lrigact-energytrash-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => matches && setSelectedLrigGrantedEnergyTrash(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matches })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* trashExile: トラッシュからカードをゲーム除外するコスト選択 */}
                  {lgTrashExileCost && !lgTrashExileCost.self && (
                    <>
                      <p style={{ color: lgTrashExileOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        トラッシュから{filterNoun(lgTrashExileCost.filter)}をゲームから除外:
                        {' '}{selectedLrigGrantedTrashExile.size} / {lgTrashExileCost.count ?? 1}枚{constraintNote(lgTrashExileCost.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.trash.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const matches = canAddTrashExileIndex(my.trash, selectedLrigGrantedTrashExile, i, lgTrashExileCost, battleCardMap);   // 組み合わせの条件に合わない札も灰色にする
                          const isSel = selectedLrigGrantedTrashExile.has(i);
                          return (
                            <div key={i}
                              onClick={() => matches && setSelectedLrigGrantedTrashExile(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                // ⚠制約を壊す組み合わせは**選ばせない**（§5.3 `O-206`）。
                                if (!canAddTrashExileIndex(my.trash, prev, i, lgTrashExileCost, battleCardMap)) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matches })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {lgTrashExileCost?.self && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      このカードをゲームから除外します
                    </p>
                  )}

                  {/* fieldBanish（行き先＝エナゾーン。§5.3 `O-67`）／fieldTrash（行き先＝トラッシュ。§5.3 `O-271`）＝同じ選択UI */}
                  {lgFieldZoneCost && (
                    <>
                      <p style={{ color: lgFieldBanishOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        場から{(lgFieldBanishCost ?? lgFieldTrashCost)?.excludeSelf ? '他の' : ''}{signiNoun(lgFieldZoneCost.filter)}を{lgFieldBanishCost ? 'バニッシュ' : lgFieldToLrigTrashCost ? 'ルリグトラッシュへ' : 'トラッシュ'}:
                        {' '}{selectedLrigGrantedFieldBanish.size} / {lgFieldZoneCost.count}体{lgFieldUpTo ? 'まで' : ''}
                      </p>
                      {lgFbSelectableZones.length === 0 ? (
                        <p style={{ color: C.warn, fontSize: 11, margin: 0 }}>対象シグニがいません</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {lgFbSelectableZones.map(zi => {
                            const top = my.field.signi[zi]?.at(-1);
                            const c = top ? cardOf(battleCardMap, top) : undefined;
                            const isSel = selectedLrigGrantedFieldBanish.has(zi);
                            return (
                              <div key={zi}
                                data-testid={`lrigact-fieldbanish-${zi}`}
                                onClick={() => setSelectedLrigGrantedFieldBanish(prev => {
                                  const next = new Set(prev);
                                  if (next.has(zi)) { next.delete(zi); return next; }
                                  if (next.size >= lgFieldZoneCost.count) return prev;
                                  next.add(zi); return next;
                                })}
                                onContextMenu={e => e.preventDefault()}
                                style={pickCardStyle({ selected: isSel })}>
                                {c ? (
                                  <CardThumb card={c} num={top} style={{ width: '100%', height: '100%' }} />
                                ) : (
                                  <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{top}</span>
                                  </div>
                                )}
                                {isSel && <PickMark />}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {/* 🆕§5.7 `S-31` ② 第4段＝ルリグデッキからアーツを徴収するコスト（`WDK14-001-E3` ほか live 5効果） */}
                  {lgArtsCost && (
                    <>
                      <p style={{ color: lgArtsOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        ルリグデッキから{lgArtsCost.color ? `${lgArtsCost.color}の` : ''}アーツをルリグトラッシュへ:
                        {' '}{selectedLrigArts.length} / {lgArtsCost.count}枚
                      </p>
                      {lgArtsCands.length === 0 ? (
                        <p style={{ color: C.warn, fontSize: 11, margin: 0 }}>捨てられるアーツがありません</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                          {lgArtsCands.map(num => {
                            const c = cardOf(battleCardMap, num);
                            const isSel = selectedLrigArts.includes(num);
                            return (
                              <div key={num}
                                data-testid={`lrigact-arts-${getCardNum(num)}`}
                                onClick={() => setSelectedLrigArts(prev => prev.includes(num)
                                  ? prev.filter(x => x !== num)
                                  : (prev.length >= lgArtsCost.count ? prev : [...prev, num]))}
                                onContextMenu={e => e.preventDefault()}
                                style={pickCardStyle({ selected: isSel })}>
                                {c ? <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                                   : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: 7, color: C.textFaint }}>{num}</span></div>}
                                {isSel && <PickMark />}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {lgExileCost && (
                    <CostCardPicker label="ゲームから除外するルリグを選択（ルリグデッキ）" candidates={lgExileCands} count={lgExileCost.count}
                      cardMap={battleCardMap} value={selectedExileLrig} onChange={setSelectedExileLrig} testIdPrefix="lrigact-exile" />
                  )}

                  {exceedCost > 0 && totalExceedAvail >= exceedCost && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        ルリグの下から置くカードを選択: {selectedExceed.length} / {exceedCost}枚
                        {exceedColors?.length ? `（${exceedColors.join('と')}のカードが要る）` : ''}
                        {selectedExceed.length === 0 ? '（選ばなければ自動で下から）' : ''}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {exceedPool.map((num, i) => {
                          const c = cardOf(battleCardMap, num);
                          const isSel = selectedExceed.includes(i);
                          return (
                            <div key={`${num}-${i}`}
                              onClick={() => setSelectedExceed(prev => prev.includes(i)
                                ? prev.filter(x => x !== i)
                                : (prev.length >= exceedCost ? prev : [...prev, i]))}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {c ? <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: 7, color: C.textFaint }}>{num}</span></div>}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {virusNeedSelectLrig && (
                    <OppVirusPicker op={op} count={virusNeededLrig} cardMap={battleCardMap}
                      value={virusZonesLrig} onChange={zones => setVirusPick({ key: virusKeyLrig, zones })} />
                  )}
                  {lgCharmNeedSelect && (
                    <CostCardPicker label="トラッシュに置く【チャーム】を選択" candidates={lgCharmCands} count={charmTrashNLrigM}
                      cardMap={battleCardMap} testIdPrefix="lrigact-charm" value={lgPick.charm} onChange={charm => setCardPick({ ...lgPick, charm })} />
                  )}
                  {lgFieldDownNeedSelect && (
                    <CostCardPicker label="ダウンするシグニを選択" candidates={lgFieldDownCands} count={lgFieldDownCost!.count}
                      cardMap={battleCardMap} testIdPrefix="lrigact-fielddown" value={lgFieldDownPicks} onChange={picks => setFieldDownPick({ key: virusKeyLrig, picks })} />
                  )}
                  {lgLrigDownNeedSelect && (
                    <CostCardPicker label="ダウンするルリグを選択" candidates={lgLrigDownCands} count={lgLrigDownCost!.count}
                      cardMap={battleCardMap} testIdPrefix="lrigact-lrigdown" value={lgLrigDownPicks} onChange={picks => setLrigDownPick({ key: virusKeyLrig, picks })} />
                  )}
                  {lgTrapNeedSelect && (
                    <CostCardPicker label="手札に加える【トラップ】を選択" candidates={lgTrapCands} count={lgTrapNeed}
                      cardMap={battleCardMap} testIdPrefix="lrigact-trap" value={lgPick.trap} onChange={trap => setCardPick({ ...lgPick, trap })} />
                  )}
                  {lgBeatNeedSelect && (
                    <CostCardPicker label="【ビート】にするシグニを選択" candidates={lgBeatCands} count={lgBeatCost!.otherPart}
                      cardMap={battleCardMap} testIdPrefix="lrigact-beat" value={lgPick.beat} onChange={beat => setCardPick({ ...lgPick, beat })} />
                  )}
                  <div style={MODAL_BUTTONS}>
                    <CancelButton onClick={cancel} loading={loading} />
                    <button
                      onClick={() => { executeLrigGranted(eff, selectedLrigGrantedCost, selectedLrigGrantedHandDiscard, selectedLrigGrantedEnergyTrash, selectedLrigGrantedTrashExile, selectedLrigGrantedFieldBanish, new Set(selectedExceed), selectedLrigArts, virusZonesLrig, { charmPicks: lgPick.charm, trapPicks: lgPick.trap, beatZones: lgBeatZones, exileLrigPicks: selectedExileLrig, lrigDownPicks: lgLrigDownPicks, fieldDownPicks: lgFieldDownPicks }); setSelectedExceed([]); setSelectedLrigArts([]); setSelectedExileLrig([]); }}
                      disabled={loading || !canAfford}
                      style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                        backgroundColor: confirmColor(!loading && canAfford),
                        color: C.text, fontWeight: 'bold',
                        cursor: (loading || !canAfford) ? 'default' : 'pointer' }}>
                      発動
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>,
        document.body,
      )}

    </>
  );
}

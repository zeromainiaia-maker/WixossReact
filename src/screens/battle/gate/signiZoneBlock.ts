import { payableEnergy } from '../../../engine/energyPayLimit';
import type { CardData, PlayerState, SigniZoneBlock } from '../../../types';

/**
 * シグニゾーンへの新規配置禁止（タスク12(lxi) 第10波）。
 *
 * 母集団は原文で3系統：
 *  - 「ターン終了時まで、対戦相手のシグニゾーン１つを消す」（REMOVE_SIGNI_ZONE・4枚）
 *  - 「次の対戦相手のターン終了時まで、対戦相手のシグニゾーン１つを消す」（REMOVE_SIGNI_ZONE・1枚）
 *  - 「次のターンの間、対戦相手は指定されたシグニゾーンにシグニを新たに配置することができない」
 *    （WX10-051-E1／WX24-P4-024-E3）
 *  - 「このターンと次のターンの間、対戦相手は《無》×5 を支払わないかぎり指定されたシグニゾーンに
 *    シグニを新たに配置できない」（WXDi-P11-009-E3）
 *
 * ⚠射程は**すべての配置**（手札・ルリグデッキからの召喚／効果で場に出す／他のシグニゾーンへ動かす）＝公式FAQ `WX08-032`。
 *   engine 側は `openSigniZones` で空きゾーンを数える。
 */

/** 指定ゾーンに掛かっているブロックを返す（無ければ undefined）。 */
export function findSigniZoneBlock(state: PlayerState, zoneIndex: number): SigniZoneBlock | undefined {
  const blocks = state.signi_zone_blocks ?? [];
  const fixed = blocks.find(b => b.zone === zoneIndex);
  if (fixed && !fixed.colorless) return fixed;
  // 【ウィルス】があるゾーンの禁止は無条件＝《無》で払える禁止より強い。
  const virus = (state.field.signi_virus?.[zoneIndex] ?? 0) > 0 ? blocks.find(b => b.whileVirus) : undefined;
  return virus ?? fixed;
}

/** ブロックを1件追加する（同じゾーンが既にあるときは支払い回避のないほう＝厳しいほうを残す）。 */
export function addSigniZoneBlock(
  blocks: SigniZoneBlock[] | undefined,
  block: SigniZoneBlock,
): SigniZoneBlock[] {
  const rest = (blocks ?? []).filter(b => b.zone !== block.zone);
  const existing = (blocks ?? []).find(b => b.zone === block.zone);
  // ゾーンが消えている印は、ほかの配置禁止が重なっても残す。
  // 期限（アタックフェイズ終了時まで）は、重なったものが全部その期限のときだけ残す＝ターン終了までのほうを短くしない。
  if (existing?.erased || block.erased) {
    const short = block.untilAttackPhaseEnd && (!existing || existing.untilAttackPhaseEnd);
    return [...rest, { zone: block.zone, erased: true, ...(short ? { untilAttackPhaseEnd: true } : {}) }];
  }
  // 既存が無条件禁止なら、支払い回避つきの新規で緩めない。
  if (existing && existing.colorless === undefined) return [...rest, existing];
  return [...rest, block];
}

export interface SigniZonePlacementResult {
  /** そのゾーンへ新規配置できるか。 */
  allowed: boolean;
  /** 支払い後の state（支払いが無ければ入力そのまま）。allowed=false のときは入力そのまま。 */
  state: PlayerState;
  /** 実際に支払った《無》の枚数（エナ→トラッシュ）。 */
  paidColorless: number;
}

/**
 * 「そのゾーンへ新規配置できるか」を判定し、《無》の回避コストがあれば支払った state を返す。
 * 支払いはエナゾーンの末尾から取ってトラッシュへ置く（ガード追加《無》＝
 * collectOppGuardExtraColorlessCost の既存作法と同型：プロンプトは出さず、
 * 足りなければ配置自体を成立させない）。
 */
export function resolveSigniZonePlacement(
  state: PlayerState,
  zoneIndex: number,
  cardMap: Map<string, CardData>,
): SigniZonePlacementResult {
  const block = findSigniZoneBlock(state, zoneIndex);
  if (!block) return { allowed: true, state, paidColorless: 0 };
  const cost = block.colorless ?? 0;
  // 支払い回避のないブロック＝無条件で配置不可。
  if (cost <= 0) return { allowed: false, state, paidColorless: 0 };
  // 「エナコストを支払えない」「無色のカードで支払えない」も見る（`payableEnergy`）。
  const payable = payableEnergy(state, cardMap);
  if (payable.length < cost) return { allowed: false, state, paidColorless: 0 };
  const paid = payable.slice(-cost);
  return {
    allowed: true,
    state: { ...state, energy: state.energy.filter(n => !paid.includes(n)), trash: [...state.trash, ...paid] },
    paidColorless: cost,
  };
}

/** UI（ゾーン選択モーダル）とCPU用：盤面を変えずに「配置できるか」だけを見る。 */
export function canPlaceInSigniZone(state: PlayerState, zoneIndex: number, cardMap: Map<string, CardData>): boolean {
  return resolveSigniZonePlacement(state, zoneIndex, cardMap).allowed;
}

/**
 * シグニを新しく置けるシグニゾーン（空いていて、消えておらず、配置を禁止されていない）。左から順。
 * 🔴2026-12-26（公式FAQ `WX08-032`「手札を始めとした**あらゆる領域から**出したり、**移動させたり**できない」・`WXK03-005`・`PR-K085`）＝
 *   旧＝手札からの召喚だけが禁止を見ており、**効果で場に出す・他のシグニゾーンへ動かす**ときは消えたゾーンにも置けていた。
 */
export function openSigniZones(state: PlayerState, cardMap: Map<string, CardData>): number[] {
  return [0, 1, 2].filter(zi => !(state.field.signi[zi]?.length) && canPlaceInSigniZone(state, zi, cardMap));
}

/** 効果で消されているシグニゾーンか（そこにはシグニ以外のもの＝【ウィルス】【ゲート】【トラップ】なども置けない）。 */
export function isSigniZoneErased(state: PlayerState, zoneIndex: number): boolean {
  return !!findSigniZoneBlock(state, zoneIndex)?.erased;
}

/** そのシグニゾーンへ置くときの支払い（《無》の回避コスト）を済ませた state。支払いが無ければそのまま。 */
export function payZonePlacement(state: PlayerState, zoneIndex: number, cardMap: Map<string, CardData>): PlayerState {
  return resolveSigniZonePlacement(state, zoneIndex, cardMap).state;
}

/**
 * 次の自分のターン用の予約を、そのターンのブロックへちょうど1回だけ移す。
 * `REMOVE_SIGNI_ZONE` の長期版では、効果使用者の相手側 state に予約するため、この「次の自分ターン」が
 * 効果使用者から見た「次の対戦相手ターン」に一致する。
 * 予約が無い場合は「このターン分」も同時に失効する（原文はいずれも
 * 「ターン終了時まで」か「（このターンと）次のターンの間」で、次の自分ターンをまたぐものは無い）。
 * activateNextTurnDeployCountLimit と同じく turnActuallyStarts=false（追加ターン）では何もしない。
 */
export function activateNextTurnSigniZoneBlocks(
  state: PlayerState,
  turnActuallyStarts = true,
): PlayerState {
  if (!turnActuallyStarts) return state;
  return {
    ...state,
    signi_zone_blocks: state.signi_zone_blocks_next_turn,
    signi_zone_blocks_next_turn: undefined,
    // LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）も「次の自分ターンへの予約→昇格→そのターン終了で失効」で
    // 期間が完全に同型なので同じ関数で運ぶ（呼び出しサイト4箇所を二重に持たない）。
    // 実際に効くフェイズ（メイン／アタック）の絞り込みは engine 側の `isOwnTrashMoveLocked` が見る。
    lock_trash_move_this_turn: state.lock_trash_move_next_turn,
    lock_trash_move_next_turn: undefined,
  };
}

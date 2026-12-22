// 効果インタラクション モーダル（SELECT_TARGET/SEARCH/CHOOSE/LOOK_AND_REORDER/整列/ゾーン選択等の pending_effect 解決UI）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import { costSlotIsAny, formatCostSlot, energyMatchesCostSlot, canAddToSelection, satisfiesSelectionConstraint, maxConstrainedSelectionSize } from '../../../engine/execUtils';
import { C } from '../../../components/BoardComponents';
import { buildOptionalCostPayload, optionalCostOptions } from '../optionalCostUi';
import { energyPayEntryLabel } from '../energyPaySource';
import { fixedSelectionCountCanConfirm, fixedSelectionPickLimit, selectTargetSkipAllowed } from '../effectInteractionSelection';
import { declareNameCards, filterNameOptions, visibleCardNames } from '../declareNameCandidates';
import { DeclareNamePicker } from './DeclareNamePicker';
import { DeclareNumberInput } from './DeclareNumberInput';
import { choiceLabelFromText } from '../choiceLabels';
import { displaySourceOf } from '../abilitySourceOf';
import { ZONE_COLUMN_NAMES, zoneChoiceLabel, zoneChoiceLayout } from '../zoneChoiceLayout';
import type { BattleModalCtx } from './types';
import { EffectSourceHeader } from './EffectSourceHeader';
import { ZoneChoiceRow } from './ZoneChoiceRow';
import type { EffectAction } from '../../../types/effects';

const DEFAULT_SEARCH_THEN_ACTION: EffectAction = { type: 'ADD_TO_HAND', owner: 'self' };

function interactionThenAction(inter: { thenAction?: EffectAction }): EffectAction {
  return inter.thenAction ?? DEFAULT_SEARCH_THEN_ACTION;
}

interface EffectInteractionModalProps {
  ctx: BattleModalCtx;
  effectSelectedNums: string[];
  setEffectSelectedNums: Dispatch<SetStateAction<string[]>>;
  selectedOptCost: Set<number>;
  setSelectedOptCost: Dispatch<SetStateAction<Set<number>>>;
  selectedMultiChoiceIds: Set<string>;
  setSelectedMultiChoiceIds: Dispatch<SetStateAction<Set<string>>>;
  lookReorderOrder: string[];
  setLookReorderOrder: Dispatch<SetStateAction<string[]>>;
  lookReorderTrash: Set<string>;
  setLookReorderTrash: Dispatch<SetStateAction<Set<string>>>;
  lookReorderBottom: Set<string>;
  setLookReorderBottom: Dispatch<SetStateAction<Set<string>>>;
  rearrangeSlots: (string | null)[];
  setRearrangeSlots: Dispatch<SetStateAction<(string | null)[]>>;
  handleEffectInteraction: (selectedOrChoiceId: string[]) => void;
  handleSelectZoneForEffect: (zoneIndex: number) => void;
  handleSelectSigniZoneForEffect: (zoneIndex: number) => void;
  handleSelectVirusZoneForEffect: (zoneIndex: number | null) => void;
  handleRearrangeSigniConfirm: (newArrangement: string[] | null) => void;
  handleAllocatePowerConfirm: (alloc: Record<string, number>) => void;
}

export function EffectInteractionModal(p: EffectInteractionModalProps) {
  const [selectedOptionalCostChoiceId, setSelectedOptionalCostChoiceId] = useState<string | null>(null);
  /**
   * 「同じ選択肢を２回以上選んでもよい」（§6.4 O-29）専用の**回数**マップ。
   * ⚠共有の `selectedMultiChoiceIds` は `Set<string>`＝**同じ選択肢を1回しか持てない**ので、
   *   `inter.allowRepeat` のときだけこちらを使う（既存の複数選択UIの挙動は一切変えない）。
   */
  const [repeatChoiceCounts, setRepeatChoiceCounts] = useState<Record<string, number>>({});
  /** `ALLOCATE_POWER`（§5.3 `O-140`）の下書き配分（cardNum → 絶対値。符号は total 側が持つ）。 */
  const [allocDraft, setAllocDraft] = useState<Record<string, number>>({});
  const { bs, user, my, op, loading, battleCardMap, pickLongPressTimer, setExpandedPickImgUrl , myEnergyPayPool } = p.ctx;
  const { effectSelectedNums, setEffectSelectedNums, selectedOptCost, setSelectedOptCost, selectedMultiChoiceIds, setSelectedMultiChoiceIds, lookReorderOrder, setLookReorderOrder, lookReorderTrash, setLookReorderTrash, lookReorderBottom, setLookReorderBottom, rearrangeSlots, setRearrangeSlots, handleEffectInteraction, handleSelectZoneForEffect, handleSelectSigniZoneForEffect, handleSelectVirusZoneForEffect, handleRearrangeSigniConfirm, handleAllocatePowerConfirm } = p;
  return (
    <>
      {/* ===== 効果インタラクション モーダル ===== */}
      {(bs.pending_effect?.respondPlayerId ?? bs.pending_effect?.sourcePlayerId) === user.id && (() => {
        const pe = bs.pending_effect!;
        const inter = pe.interaction;
        const srcCard = cardOf(battleCardMap, displaySourceOf(pe).cardNum);
        const sourceIsMe = pe.sourcePlayerId === user.id;
        // 🆕2026-10-01＝**見出しは全部これを通す**（どのカードの・どの能力か・誰が選ぶのか）。直書きに戻すと golden が落ちる。
        const sourceHeader = (title?: string) => (
          <EffectSourceHeader pe={pe} viewerId={user.id} cardMap={battleCardMap} onExpand={setExpandedPickImgUrl} title={title} />
        );

        // REVEAL_CARDS：閲覧専用モーダル（「対戦相手の手札を見て」等の情報公開）
        if (inter.type === 'REVEAL_CARDS') {
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '16px', width: 'min(94vw, 460px)', maxHeight: '82vh',
                  display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
                {sourceHeader(inter.title)}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                  {inter.cards.length === 0
                    ? <p style={{ color: C.textFaint, fontSize: 12 }}>カードがありません</p>
                    : inter.cards.map((num, i) => {
                        const card = battleCardMap.get(num);
                        return (
                          <div key={i} style={{ width: 60, borderRadius: 4, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.15)' }}>
                            <img src={card?.ImgURL ?? '/ErrerCard.webp'} alt={card?.CardName ?? num}
                              style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', display: 'block' }}
                              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                            <div style={{ backgroundColor: 'rgba(0,0,0,0.6)', textAlign: 'center', padding: '1px 2px' }}>
                              <span style={{ fontSize: 8, color: '#fff' }}>{card?.CardName ?? num}</span>
                            </div>
                          </div>
                        );
                      })
                  }
                </div>
                <button
                  onClick={() => handleEffectInteraction([])}
                  disabled={loading}
                  style={{ padding: '12px 0', borderRadius: 8, border: 'none',
                    backgroundColor: loading ? C.disabled : C.success,
                    color: C.text, fontSize: 14, fontWeight: 'bold',
                    cursor: loading ? 'default' : 'pointer' }}>
                  確認
                </button>
              </div>
            </div>,
            document.body,
          );
        }

        // SELECT_TARGET / SEARCH 共通：カード選択ピッカー
        if (inter.type === 'SELECT_TARGET' || inter.type === 'SEARCH') {
          const candidates = inter.type === 'SELECT_TARGET' ? inter.candidates : inter.visibleCards;
          // 🆕🔴**§5.3 `O-530`（2026-09-16）＝集合制約のもとで実際に選べる最大枚数**を上限に使う。
          //   🔴これが無いと「それぞれレベルの異なるシグニ４枚」でトラッシュに4種類のレベルが無い盤面で
          //     **決定ボタンが永久に押せない**（`count` 枚ちょうど ∧ 制約成立 が両立しない）。
          const constrainedMax = inter.type === 'SELECT_TARGET' && inter.selectionConstraint && !inter.optional
            ? maxConstrainedSelectionSize(candidates, inter.count, inter.selectionConstraint, battleCardMap)
            : undefined;

          /**
           * 🆕🔴**配置レベル制限**（2026-09-18 バグ報告・`RULES.md` `R-48`①・`engine/placeLevelGate.ts`）＝
           * **「場に出す」効果はセンタールリグのレベルを超えるシグニを出せない**。
           * 🔑**判定は engine が済ませて `unplaceableCards` で渡してくる**（`execUtils.needsInteraction`）＝
           *   **画面は測らない**（出す先の場の持ち主・`handOrField` の除外・fail-open の規約は engine 側の1本）。
           *   🔴初版は画面が自前で測っていたが、それだと**選択が起きない経路と CPU が素通り**したまま（`O-534`）。
           */
          const levelBlockedCards = new Set(inter.unplaceableCards ?? []);
          /**
           * 🔑**上限は「出せる候補の数」で数える**＝候補が全部レベル超過なら `0` 枚で決定できる
           *   （＝`O-530` と同じ「可能な限り実行する」）。これが無いと**決定が永久に押せない**。
           */
          const placeableCount = candidates.length - candidates.filter(n => levelBlockedCards.has(n)).length;
          const maxPick = inter.type === 'SELECT_TARGET'
            ? fixedSelectionPickLimit(inter.count, placeableCount, inter.optional, constrainedMax)
            : Math.min(inter.maxPick, placeableCount);

          // ── opp_hand「見て選び」の**手札の持ち主**（タスク12(cv)）──
          // `targetScope:'opp_hand'` は「効果のコントローラーから見た対戦相手の手札」だが、
          // `opponentResponds:true`（＝**相手自身に選ばせる**型）では**応答者＝この画面の viewer 自身**が
          // 対象の手札の持ち主になる。viewer 相対の `op.hand` を無条件に描くと、
          // **候補（inter.candidates）と一致しない別人の手札**が並んで `candIdx` が全て -1 になり
          // 「決定 (0/N)」から進めない＝**ソフトロック**になる（LB「相手に選ばせる」型と、
          // `OPPONENT_PAY_OPTIONAL` の `opponentHandDiscard` 回避コストの両方で実測）。
          // ⚠**viewer からの相対ではなく候補の実在位置で持ち主を決める**。全体表示（非候補もグレーで見せる）
          //   は原文「手札を見て選ぶ」の情報量として必要なので残す＝持ち主だけを正す。
          const oppHandView = inter.type === 'SELECT_TARGET' && inter.targetScope === 'opp_hand';
          const oppHandOwnerIsViewer = oppHandView && candidates.length > 0
            && candidates.every(n => my.hand.includes(n));

          // 選択UIの説明文を生成（何のためにどこから選ぶか）
          const label = (() => {
            if (inter.type === 'SEARCH') {
              const act = interactionThenAction(inter);
              const actionDesc =
                act.type === 'ADD_TO_HAND'    ? '手札に加えるカードを' :
                act.type === 'ADD_TO_FIELD'   ? '場に出すカードを' :
                act.type === 'ENERGY_CHARGE'  ? 'エナに置くカードを' :
                act.type === 'ADD_TO_LIFE'    ? 'ライフに加えるカードを' :
                act.type === 'TRASH'          ? 'トラッシュに置くカードを' :
                'デッキから';
              return `${actionDesc}${maxPick}枚まで選んでください`;
            }
            // SELECT_TARGET
            const scopeDesc: Record<string, string> = {
              self_hand:   '手札から',
              opp_hand:    '相手の手札から',
              self_field:  '自分のシグニゾーンから',
              opp_field:   '相手のシグニゾーンから',
              opp_life:    '相手のライフクロスから',
              both_field:  '自分または相手のシグニから',
              self_energy: 'エナから',
              opp_energy:  '相手のエナから',
              both_energy: '自分または相手のエナから',             // §5.3 `O-310`
              opp_field_energy: '相手のシグニゾーンかエナゾーンから', // §5.3 `O-310`
              // 手札＋エナを跨いだ単一プール（タスク12(lxi) 第11波・`WXK06-067-E1`）
              self_hand_energy: '手札とエナから合計',
              opp_hand_energy:  '相手の手札とエナから合計',
              self_lrig_deck: 'ルリグデッキから',
              opp_lrig_deck: '相手のルリグデッキから',
              self_lrig_trash: 'ルリグトラッシュから',
              opp_lrig_trash: '相手のルリグトラッシュから',
              self_assist_lrig: '自分のアシストルリグから',
              // 🆕§5.3 `O-349`③（2026-09-13）＝相手のセンタールリグの下。
              opp_lrig_under: '相手のルリグの下から',
              self_trash:  'トラッシュから',
              opp_trash:   '相手のトラッシュから',
              both_trash:  'いずれかのトラッシュから',
              self_trap:   '自分の【トラップ】から',
              // 🆕§5.3 `O-223`（2026-09-04）
              self_seed:   '自分の【シード】から',
              // 場のキー枠（§6.4 O-17・`WXK05-010-E2`「対戦相手のキー１枚を対象とし」）
              self_key:    '自分のキーから',
              opp_key:     '相手のキーから',
            };
            // opp_hand は viewer が持ち主なら「あなたの手札から」（タスク12(cv)）
            // 同型＝`opp_lrig_deck` × `opponentResponds:true`（「対戦相手は自分のルリグデッキから…」WX24-P4-014）は
            // **応答者＝viewer 自身がそのルリグデッキの持ち主**なので「相手の」と出すと嘘になる。
            // ⚠候補は `inter.candidates` から直接描くので opp_hand のようなソフトロックは起きない＝**表示だけの是正**。
            const oppLrigDeckOwnerIsViewer = inter.type === 'SELECT_TARGET'
              && inter.targetScope === 'opp_lrig_deck' && !!inter.opponentResponds;
            const from = oppHandOwnerIsViewer ? 'あなたの手札から'
              : oppLrigDeckOwnerIsViewer ? 'あなたのルリグデッキから'
              : (scopeDesc[inter.targetScope] ?? '');
            const act = interactionThenAction(inter);
            const actionDesc =
              act.type === 'BANISH'         ? 'バニッシュする' :
              act.type === 'BOUNCE'         ? '手札に戻す' :
              act.type === 'TRASH'          ? 'トラッシュに置く' :
              act.type === 'ADD_TO_HAND'    ? '手札に加える' :
              act.type === 'ENERGY_CHARGE'  ? 'エナに置く' :
              act.type === 'ADD_TO_FIELD'   ? '場に出す' :
              act.type === 'POWER_MODIFY'   ? (() => { const d = (act as import('../../../types/effects').PowerModifyAction).delta; const n = typeof d === 'number' ? d : 0; return `パワーを${n > 0 ? '+' : ''}${n}する`; })() :
              act.type === 'DOWN'           ? 'ダウンする' :
              act.type === 'FREEZE'         ? '凍結する' :
              act.type === 'DRAW'           ? '引く' :
              act.type === 'ADD_TO_LIFE'    ? 'ライフに加える' :
              act.type === 'BANISH_SUBSTITUTE' ? 'バニッシュ代わりの' :
              act.type === 'REVEAL'         ? '公開する' :
              act.type === 'TRANSFER_TO_DECK' ? 'デッキに加える' :
              act.type === 'RETURN_ASSIST_LRIG_TO_DECK' ? 'ルリグデッキに戻す' :
              act.type === 'BLOOD_CRYSTAL_ARMOR' ? '血晶武装する' :
              '';
            // パワー合計上限つき選択（「パワーの合計がN以下になるように好きな数」）
            if (inter.type === 'SELECT_TARGET' && inter.totalPowerMax !== undefined) {
              return `${from}パワーの合計が${inter.totalPowerMax}以下になるように${actionDesc}カードを好きな数選んでください`;
            }
            if (inter.selectionConstraint) {
              const c = inter.selectionConstraint;
              const constraintJa = c.groups?.length ? '指定された各条件の枚数に収まるように'
                : c.totalLevelExact !== undefined ? `レベルの合計が${c.totalLevelExact}になるように`
                : c.totalLevelMax !== undefined ? `レベルの合計が${c.totalLevelMax}以下になるように`
                // 🆕§5.3 `O-212`（2026-09-01）＝パワー合計の制約。`canConfirm` は
                //   `satisfiesSelectionConstraint` 経由で既に効いているが、**見出しに出ないと
                //   プレイヤーには「決定が押せない理由」が分からない**ので文言も足す。
                : c.totalPowerExact !== undefined ? `パワーの合計が${c.totalPowerExact}になるように`
                : c.totalPowerMax !== undefined ? `パワーの合計が${c.totalPowerMax}以下になるように`
                : c.distinct === 'level' ? 'それぞれレベルの異なる'
                : c.distinct === 'name' ? 'それぞれ名前の異なる'
                : c.distinct === 'class' ? 'それぞれ共通するクラスを持たない'
                : c.distinct === 'classDiffers' ? 'それぞれ異なるクラスを持つ'
                : c.sharedColor === 'all' ? '全てに共通する色を持つ'
                : 'それぞれ共通する色を持たない';
              return `${from}${constraintJa}${actionDesc}カードを選んでください`;
            }
            const countStr = maxPick === 1 ? '' : `${maxPick}枚`;
            return `${from}${actionDesc}カードを${countStr}選んでください`;
          })();

          // 相手シグニ選択時はゾーン3→2→1の順（画面上の配置に合わせる）で表示
          const sortedCandidates = (inter.type === 'SELECT_TARGET' && inter.targetScope === 'opp_field')
            ? [...candidates].reverse()
            : candidates;

          // 表示する手札一覧（持ち主は上で確定済み）。どちらの手札とも一致しない想定外ケースは候補だけを描く。
          /**
           * 🆕🔴**公開した札は全部見せる**（2026-09-18 バグ報告「アンナミラージュのライフバースト効果で1枚しか見えなかった」）。
           * 原文は「デッキの上から5枚を**公開する**。その中から＜悪魔＞のシグニ1枚を手札に加え、残りをトラッシュ」＝
           * **5枚は公開情報**なのに、engine が渡す `visibleCards` は**選べる札だけ**（フィルタ通過分）だった＝
           * プレイヤーには1枚しか見えず、何がトラッシュへ行ったかも分からない。
           * ⚠engine は公開した全札を `revealRemainder.cards` に持っている（残りの行き先の指定に使う）ので、**描画だけ**それを使う。
           * ⚠選べるのは従来どおり `visibleCards` だけ（`candIdx < 0` はグレー＝`opp_hand` の「見て選び」と同じ器）。
           */
          const revealedAll = inter.type === 'SEARCH' ? (inter.revealRemainder?.cards ?? inter.lookedCards ?? []) : [];
          const searchRevealView = inter.type === 'SEARCH' && revealedAll.length > candidates.length;
          const oppHandCards = !oppHandView ? []
            : oppHandOwnerIsViewer ? my.hand
            : candidates.every(n => op.hand.includes(n)) ? op.hand
            : sortedCandidates; // どちらの手札とも一致しない（想定外）＝候補だけを描いてロックを避ける

          // パワー合計上限つき選択時：現在の選択合計パワー
          const selectedPowerSum = (inter.type === 'SELECT_TARGET' && inter.totalPowerMax !== undefined)
            ? effectSelectedNums.reduce((s, i) => {
                const rawId = sortedCandidates[parseInt(i, 10)];
                return s + (rawId !== undefined ? (inter.candidatePowers?.[rawId] ?? 0) : 0);
              }, 0)
            : 0;
          /** 選択中に**レベル超過で場に出せない**カードが混じっている＝決定させない（上の 🔴 を参照）。 */
          const selectedLevelBlocked = levelBlockedCards.size > 0
            && effectSelectedNums.some(i => {
              const rawId = sortedCandidates[parseInt(i, 10)];
              return rawId !== undefined && levelBlockedCards.has(rawId);
            });
          const canConfirm = selectedLevelBlocked ? false : inter.type === 'SELECT_TARGET'
            ? (inter.totalPowerMax !== undefined
                ? selectedPowerSum <= inter.totalPowerMax  // 好きな数（0体含む）。合計上限内なら確定可
                // 🆕2026-09-18 バグ報告（テキサハンマが出せない）＝任意の対象選択で**何も選ばずに「決定 (0/1)」を押すと
                //   黙って「使わない」になっていた**（実機ハーネスも同じ罠を踏んだ）。断るのは隣の「スキップ」だけにする。
                : (!(inter.optional && inter.selectionConstraint?.totalLevelExact === undefined && effectSelectedNums.length === 0)
                  // 🔴**枚数条件も「出せる候補の数」で数える**（`O-534`・2026-09-18 実機で発覚）＝
                  //   `candidates.length` のままだと**候補が全部レベル超過の非 optional な選択で決定が永久に押せない**
                  //   （上限＝`maxPick` は 0 に下がるのに、確定条件だけが「1枚選べ」と言い続ける）＝実機 `V-281` が捕まえた。
                  && fixedSelectionCountCanConfirm(effectSelectedNums.length, inter.count, placeableCount, inter.optional, constrainedMax)
                  && satisfiesSelectionConstraint(
                    effectSelectedNums.map(i => sortedCandidates[parseInt(i, 10)]).filter((n): n is string => n !== undefined),
                    inter.selectionConstraint,
                    battleCardMap)))
            : (inter.optional || effectSelectedNums.length >= maxPick)
              && effectSelectedNums.length <= maxPick
              && satisfiesSelectionConstraint(
                effectSelectedNums.map(i => sortedCandidates[parseInt(i, 10)]).filter((n): n is string => n !== undefined),
                inter.selectionConstraint,
                battleCardMap);

          // フィールド対象の場合: 各候補がどのゾーンに属するかをマッピング
          const fieldZoneInfo: number[] = (() => {
            if (inter.type !== 'SELECT_TARGET') return [];
            const scope = inter.targetScope;
            if (scope !== 'opp_field' && scope !== 'self_field' && scope !== 'both_field') return [];
            const states = scope === 'opp_field' ? [op] : scope === 'self_field' ? [my] : [my, op];
            return sortedCandidates.map(rawId => {
              for (const fs of states) for (let zi = 0; zi < 3; zi++) {
                const top = fs.field.signi[zi]?.at(-1);
                if (top === rawId || top === getCardNum(rawId)) return zi;
              }
              return -1;
            });
          })();
          // both_field: 各候補が自分/相手どちらのシグニかを示す（ゾーン番号と併記）
          const fieldSideInfo: string[] = (() => {
            if (inter.type !== 'SELECT_TARGET' || inter.targetScope !== 'both_field') return [];
            return sortedCandidates.map(rawId => {
              if (my.field.signi.some(s => s?.at(-1) === rawId || s?.at(-1) === getCardNum(rawId))) return '自分の';
              if (op.field.signi.some(s => s?.at(-1) === rawId || s?.at(-1) === getCardNum(rawId))) return '相手の';
              return '';
            });
          })();

          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
                  display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sourceHeader()}
                <p style={{ color: C.text, fontSize: 15, fontWeight: 'bold', margin: 0, textAlign: 'center',
                  padding: '6px 8px', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 6 }}>
                  {label}
                </p>
                {searchRevealView && (
                  <p style={{ color: C.textDim, fontSize: 10, margin: 0, textAlign: 'center' }}>
                    {inter.type === 'SEARCH' && (inter.revealLookOnly || inter.lookedCards) ? '見た' : '公開した'}{revealedAll.length}枚（選べるカードのみ枠が明るい・残りは効果の指定先へ）
                  </p>
                )}
                {inter.type === 'SEARCH' && candidates.length === 0 && (
                  <p data-testid="search-no-candidates" style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>
                    該当するカードがありません（このことは相手には表示されません）
                  </p>
                )}
                {oppHandView && (
                  <p style={{ color: C.textDim, fontSize: 10, margin: 0, textAlign: 'center' }}>
                    {oppHandOwnerIsViewer ? 'あなたの手札' : '対戦相手の手札'}（全{oppHandCards.length}枚を確認・選べるカードのみ枠が明るい）
                  </p>
                )}
                <div style={{ overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                  {/* opp_hand「見て選び」では相手の手札全体を表示（候補のみ選択可・非候補はグレー） */}
                  {(oppHandView ? oppHandCards : searchRevealView ? revealedAll : sortedCandidates).map((rawId, dispIdx) => {
                    const candIdx = (oppHandView || searchRevealView) ? sortedCandidates.indexOf(rawId) : dispIdx;
                    const selectable = candIdx >= 0;
                    // インスタンスID（CardNum#N）からCardNumを取り出して表示用データを取得
                    const cardNum = getCardNum(rawId);
                    const c = battleCardMap.get(cardNum);
                    // インデックス文字列で管理 → 同名カードでも個別に選択できる
                    const idxStr = String(candIdx);
                    const isSel = selectable && effectSelectedNums.includes(idxStr);
                    // フィールド対象の場合のゾーン番号（candidates[idx] = zone idx が対応）
                    const zoneIdx = selectable ? fieldZoneInfo[candIdx] : undefined;
                    // 🆕**レベル超過で場に出せない候補**（2026-09-18・`placeLevelGate.ts`）＝
                    //   見せるが**選ぶと決定が押せない**（何が出せないのかを枠と札で示す）。
                    const levelOver = levelBlockedCards.has(rawId);
                    return (
                      <div key={dispIdx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <div
                          data-testid={selectable ? `pick-${candIdx}` : undefined}
                          data-card-num={selectable ? cardNum : undefined}
                          onPointerDown={() => {
                            pickLongPressTimer.current = setTimeout(() => {
                              setExpandedPickImgUrl(c?.ImgURL ?? null);
                            }, 500);
                          }}
                          onPointerUp={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                          onPointerLeave={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                          onContextMenu={e => e.preventDefault()}
                          onClick={() => {
                            if (!selectable) return;
                            setEffectSelectedNums(prev => {
                              if (prev.includes(idxStr)) {
                                return prev.filter(x => x !== idxStr);
                              }
                              // パワー合計上限つき：加えると上限を超える候補は選択不可
                              if (inter.type === 'SELECT_TARGET' && inter.totalPowerMax !== undefined) {
                                const curSum = prev.reduce((s, i) => {
                                  const rid = sortedCandidates[parseInt(i, 10)];
                                  return s + (rid !== undefined ? (inter.candidatePowers?.[rid] ?? 0) : 0);
                                }, 0);
                                const addP = inter.candidatePowers?.[rawId] ?? 0;
                                if (curSum + addP > inter.totalPowerMax) return prev;
                                return [...prev, idxStr];
                              }
                              if (inter.selectionConstraint) {
                                const selected = prev.map(i => sortedCandidates[parseInt(i, 10)]).filter((n): n is string => n !== undefined);
                                if (!canAddToSelection(selected, rawId, inter.selectionConstraint, battleCardMap)) return prev;
                              }
                              if (prev.length >= maxPick) return prev;
                              return [...prev, idxStr];
                            });
                          }}
                          style={{ position: 'relative', width: 60, height: 84, borderRadius: 4,
                            border: isSel ? '2px solid #f44336' : levelOver ? `2px dashed ${C.danger}` : C.borderCard,
                            cursor: selectable ? 'pointer' : 'default',
                            opacity: selectable ? (levelOver ? 0.55 : 1) : 0.4, overflow: 'hidden', flexShrink: 0 }}>
                          {c ? (
                            <img src={c.ImgURL} alt={c.CardName} draggable={false}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ fontSize: 8, color: C.textFaint }}>{cardNum}</span>
                            </div>
                          )}
                          {isSel && (
                            <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.4)',
                              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>✓</span>
                            </div>
                          )}
                        </div>
                        {zoneIdx !== undefined && zoneIdx >= 0 && (
                          <span style={{ fontSize: 9, color: '#9abcbc', lineHeight: 1 }}>
                            {(fieldSideInfo[candIdx] ?? '')}ゾーン{zoneIdx + 1}
                          </span>
                        )}
                        {levelOver && (
                          <span style={{ fontSize: 9, color: C.danger, lineHeight: 1 }}>出せない</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {/* 🆕`O-560`＝下限（`minCount`）つきの「まで」は断れない。 */}
                  {inter.type === 'SELECT_TARGET' && selectTargetSkipAllowed(inter) && (
                    <button onClick={() => handleEffectInteraction([])}
                      disabled={loading}
                      style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
                      スキップ
                    </button>
                  )}
                  {/* 🆕`O-555`(w)＝公開した札から強制で選ぶときは断れない（`revealedMustPick`）。 */}
                  {inter.type === 'SEARCH' && inter.selectionConstraint?.totalLevelExact === undefined && !inter.revealedMustPick && (
                    <button onClick={() => handleEffectInteraction([])}
                      disabled={loading}
                      style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
                      該当なし
                    </button>
                  )}
                  <button data-testid="effect-pick-confirm" onClick={() => {
                    // インデックス文字列 → CardNum に変換してから渡す
                    const selectedNums = effectSelectedNums.map(i => sortedCandidates[parseInt(i, 10)] ?? i);
                    handleEffectInteraction(selectedNums);
                  }}
                    disabled={loading || !canConfirm}
                    style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none',
                      backgroundColor: canConfirm ? C.success : C.disabled,
                      color: C.text, fontSize: 14, fontWeight: 'bold',
                      cursor: (loading || !canConfirm) ? 'default' : 'pointer' }}>
                    {selectedLevelBlocked
                      ? 'ルリグのレベルかリミットを超えています'   // 🆕2026-10-01 報告 131184e7＝リミット超過も「出せない」
                      : inter.type === 'SELECT_TARGET' && inter.totalPowerMax !== undefined
                        ? `決定 (合計${selectedPowerSum}/${inter.totalPowerMax})`
                        : `決定 (${effectSelectedNums.length}/${maxPick})`}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          );
        }

        // 🆕2026-12-16＝数字の入力（`numberInput`）＝レベル以外の数（パワー・枚数・回数）は入力欄で宣言する。
        if (inter.type === 'CHOOSE' && inter.numberInput) {
          return (
            <DeclareNumberInput
              key={pe.sourceCardNum + ':' + (pe.effectId ?? '')}
              header={sourceHeader()}
              min={inter.numberInput.min}
              max={inter.numberInput.max}
              loading={loading}
              onConfirm={id => handleEffectInteraction([id])}
            />
          );
        }

        // カード名の宣言（2026-12-15）＝検索欄つきのカード画像の一覧（`DeclareNamePicker`）。
        //   全カードから（`namePool`＝候補は表示時に純関数で組む）と、engine が候補を作った宣言（`nameDeclare`）の両方。
        //   見えているカード（自分の手札・場・トラッシュ、相手の場・トラッシュなど）の名前を先に並べる。
        if (inter.type === 'CHOOSE' && (inter.namePool || inter.nameDeclare)) {
          const visibleNames = visibleCardNames(battleCardMap, my, op);
          const namePool = inter.namePool;
          const search = namePool
            ? (q: string) => {
                const r = declareNameCards(battleCardMap, namePool, q, 120, visibleNames);
                return { total: r.total, items: r.cards.map(c => ({ submitId: c.name, name: c.name, cardNum: c.cardNum, visible: visibleNames.has(c.name) })) };
              }
            : (q: string) => {
                const opts = filterNameOptions(inter.options.filter(o => o.available), q, visibleNames);
                return { total: opts.length, items: opts.map(o => ({ submitId: o.id, name: o.label, cardNum: o.cardNum, visible: visibleNames.has(o.label) })) };
              };
          const title = inter.options.some(o => o.id.startsWith('bond_')) ? '絆を獲得する生徒を選んでください' : 'カード名１つを宣言してください';
          return (
            <DeclareNamePicker
              key={pe.sourceCardNum + ':' + (pe.effectId ?? '')}
              header={sourceHeader()}
              title={title}
              search={search}
              cardMap={battleCardMap}
              loading={loading}
              onConfirm={id => handleEffectInteraction([id])}
              pickLongPressTimer={pickLongPressTimer}
              setExpandedPickImgUrl={setExpandedPickImgUrl}
            />
          );
        }

        // CHOOSE：選択肢ボタン（任意コスト付きの場合はエナ選択UIを統合）
        if (inter.type === 'CHOOSE') {
          const costOptions = optionalCostOptions(inter.options);
          const legacyPayOpt = costOptions.find(o => o.id === 'pay');
          const isTieredOptionalCost = costOptions.length > 1 || (costOptions.length === 1 && !legacyPayOpt);
          const payOpt = legacyPayOpt
            ?? costOptions.find(o => o.id === selectedOptionalCostChoiceId);
          const skipOpt = inter.options.find(o => o.id === 'skip');
          const isOptionalCost = costOptions.length > 0;

          if (isOptionalCost) {
            if (isTieredOptionalCost && !payOpt) {
              return createPortal(
                <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
                  backgroundColor: 'rgba(0,0,0,0.92)',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                  <div onClick={e => e.stopPropagation()}
                    style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                      padding: '20px 16px', width: 'min(92vw, 380px)',
                      display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {sourceHeader()}
                    <p style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>追加コストを選択してください</p>
                    {costOptions.map(opt => (
                      <button key={opt.id}
                        data-testid={`optcost-choice-${opt.id}`}
                        disabled={loading || !opt.available}
                        onClick={() => {
                          setSelectedOptionalCostChoiceId(opt.id);
                          setSelectedOptCost(new Set());
                        }}
                        style={{ padding: '12px 8px', borderRadius: 8, border: 'none',
                          backgroundColor: opt.available ? C.success : C.disabled,
                          color: C.text, fontSize: 13, fontWeight: 'bold',
                          cursor: (!opt.available || loading) ? 'default' : 'pointer' }}>
                        {opt.label}
                      </button>
                    ))}
                    <button
                      data-testid="optcost-skip"
                      disabled={loading}
                      onClick={() => {
                        handleEffectInteraction([skipOpt?.id ?? 'skip']);
                        setSelectedOptCost(new Set());
                        setSelectedOptionalCostChoiceId(null);
                      }}
                      style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textDim, fontSize: 13,
                        cursor: loading ? 'default' : 'pointer' }}>
                      {skipOpt?.label ?? 'スキップ'}
                    </button>
                  </div>
                </div>,
                document.body,
              );
            }

            // 任意コスト: エナ選択 + 発動/スキップボタン
            const selectedPayOpt = payOpt!;
            const costColors = selectedPayOpt.costColors!;
            const totalReq = costColors.length;
            const selectedNums = [...selectedOptCost].map(i => myEnergyPayPool[i].cardNum);
            const colorValid = (() => {
              const needed = [...costColors];
              for (const n of selectedNums) {
                const color = battleCardMap.get(n)?.Color ?? '無';
                // 色一致コストを優先して消費し、なければ無色枠に充てる（多色カード対応・エンジン側resumeOptionalCostと同一ロジック。「青|黒」選択肢スロットも考慮）
                let idx = needed.findIndex(c => !costSlotIsAny(c) && energyMatchesCostSlot(color, c));
                if (idx === -1) idx = needed.findIndex(c => costSlotIsAny(c));
                if (idx === -1) return false;
                needed.splice(idx, 1);
              }
              return needed.length === 0;
            })();
            const canConfirm = selectedOptCost.size === totalReq && colorValid;

            return createPortal(
              <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
                backgroundColor: 'rgba(0,0,0,0.92)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                <div onClick={e => e.stopPropagation()}
                  style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                    padding: '16px', width: 'min(94vw, 380px)', maxHeight: '80vh',
                    display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
                  {sourceHeader()}
                  <p style={{ color: C.text, fontSize: 12, margin: 0, textAlign: 'center' }}>
                    コスト: {costColors.map(formatCostSlot).join('')} を支払いますか？
                  </p>
                  <p style={{ color: canConfirm ? C.success : C.textMuted, fontSize: 11, margin: 0, textAlign: 'center' }}>
                    エナから選択: {selectedOptCost.size} / {totalReq}枚
                    {costColors.map((c, i) => <span key={i} style={{ marginLeft: 4, color: C.textDim }}>({c.split('|').join('か')})</span>)}
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                    {myEnergyPayPool.length === 0
                      ? <p style={{ color: C.textFaint, fontSize: 12 }}>エナがありません</p>
                      : myEnergyPayPool.map((payEntry, i) => {
                        const num = payEntry.cardNum;
                          const card = battleCardMap.get(num);
                          const isSel = selectedOptCost.has(i);
                          return (
                            <div key={i} title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined}
                              data-testid={`optcost-energy-${i}`}
                              onClick={() => setSelectedOptCost(prev => {
                                const next = new Set(prev);
                                isSel ? next.delete(i) : next.add(i);
                                return next;
                              })}
                              style={{ width: 52, cursor: 'pointer', borderRadius: 4, overflow: 'hidden',
                                border: isSel ? `2px solid ${C.success}` : '2px solid transparent',
                                opacity: isSel ? 1 : 0.75 }}>
                              <img src={card?.ImgURL ?? '/ErrerCard.webp'} alt={card?.CardName ?? num}
                                style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', display: 'block' }}
                                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                              <div style={{ backgroundColor: 'rgba(0,0,0,0.6)', textAlign: 'center', padding: '1px 2px' }}>
                                <span style={{ fontSize: 9, color: '#fff' }}>{card?.Color ?? '?'}</span>
                              </div>
                            </div>
                          );
                        })
                    }
                  </div>
                  <button
                    data-testid="optcost-pay"
                    disabled={loading || !canConfirm || !selectedPayOpt.available}
                    onClick={() => {
                      handleEffectInteraction(buildOptionalCostPayload(selectedPayOpt.id, selectedNums));
                      setSelectedOptCost(new Set());
                      setSelectedOptionalCostChoiceId(null);
                    }}
                    style={{ padding: '12px 0', borderRadius: 8, border: 'none',
                      backgroundColor: (canConfirm && selectedPayOpt.available) ? C.success : C.disabled,
                      color: C.text, fontSize: 13, fontWeight: 'bold',
                      cursor: (canConfirm && selectedPayOpt.available && !loading) ? 'pointer' : 'default' }}>
                    {selectedPayOpt.label}
                  </button>
                  <button
                    data-testid="optcost-skip"
                    disabled={loading}
                    onClick={() => {
                      handleEffectInteraction([skipOpt?.id ?? 'skip']);
                      setSelectedOptCost(new Set());
                      setSelectedOptionalCostChoiceId(null);
                    }}
                    style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI,
                      backgroundColor: 'transparent', color: C.textDim, fontSize: 13,
                      cursor: loading ? 'default' : 'pointer' }}>
                    {skipOpt?.label ?? 'スキップ'}
                  </button>
                </div>
              </div>,
              document.body,
            );
          }

          // allowRepeat: 「同じ選択肢を２回以上選んでもよい」（§6.4 O-29）＝**回数**で選ぶUI。
          // ⚠**`multiSelect` 分岐より前に置く**（`allowRepeat` は `multiSelect` も同時に立つため）。
          // 🔑engine 側（`resumeChoose`）は id 配列を順に実行するので、`['c1','c1']` を渡せば2回走る＝
          //   ここで回数マップを id の並びへ展開するだけでよい（engine の変更は不要だった）。
          if (inter.allowRepeat) {
            const maxRep = inter.count;
            const totalRep = Object.values(repeatChoiceCounts).reduce((s, n) => s + n, 0);
            const canConfirmRep = inter.upTo ? true : totalRep === maxRep;
            const expand = () => inter.options.flatMap(o =>
              Array.from({ length: repeatChoiceCounts[o.id] ?? 0 }, () => o.id));
            return createPortal(
              <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
                backgroundColor: 'rgba(0,0,0,0.92)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div onClick={e => e.stopPropagation()}
                  style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                    padding: '20px 16px', width: 'min(92vw, 380px)',
                    display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {sourceHeader()}
                  <p style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>
                    {inter.upTo ? `${maxRep}個まで選択` : `${maxRep}個選択`}（{totalRep}/{maxRep}）<br />
                    <span style={{ color: C.textDim, fontSize: 11 }}>同じ選択肢を複数回選べます</span>
                  </p>
                  {inter.options.map(opt => {
                    const n = repeatChoiceCounts[opt.id] ?? 0;
                    const canAdd = opt.available && totalRep < maxRep;
                    return (
                      <div key={opt.id} style={{ display: 'flex', alignItems: 'stretch', gap: 6 }}>
                        <button
                          data-testid={`repeat-choice-${opt.id}`}
                          disabled={loading || !canAdd}
                          onClick={() => setRepeatChoiceCounts(prev => ({ ...prev, [opt.id]: (prev[opt.id] ?? 0) + 1 }))}
                          style={{ flex: 1, padding: '12px 8px', borderRadius: 8, border: 'none',
                            backgroundColor: n > 0 ? C.success : (opt.available ? C.bgButton : C.disabled),
                            color: C.text, fontSize: 13, fontWeight: 'bold', textAlign: 'left',
                            cursor: (loading || !canAdd) ? 'default' : 'pointer',
                            outline: n > 0 ? `2px solid ${C.success}` : 'none' }}>
                          {n > 0 ? `×${n} ` : ''}{choiceLabelFromText(opt.label, srcCard?.EffectText, inter.options.length)}
                        </button>
                        <button
                          data-testid={`repeat-choice-minus-${opt.id}`}
                          disabled={loading || n === 0}
                          onClick={() => setRepeatChoiceCounts(prev => {
                            const next = { ...prev };
                            if ((next[opt.id] ?? 0) <= 1) delete next[opt.id]; else next[opt.id] = next[opt.id] - 1;
                            return next;
                          })}
                          style={{ width: 40, borderRadius: 8, border: C.borderUI,
                            backgroundColor: 'transparent', color: n === 0 ? C.disabled : C.textDim,
                            fontSize: 16, fontWeight: 'bold',
                            cursor: (loading || n === 0) ? 'default' : 'pointer' }}>
                          −
                        </button>
                      </div>
                    );
                  })}
                  <button
                    data-testid="repeat-choice-confirm"
                    disabled={loading || !canConfirmRep}
                    onClick={() => { handleEffectInteraction(expand()); setRepeatChoiceCounts({}); }}
                    style={{ padding: '12px 0', borderRadius: 8, border: 'none',
                      backgroundColor: canConfirmRep ? C.success : C.disabled,
                      color: C.text, fontSize: 14, fontWeight: 'bold',
                      cursor: (loading || !canConfirmRep) ? 'default' : 'pointer' }}>
                    決定 ({totalRep}/{maxRep})
                  </button>
                </div>
              </div>,
              document.body,
            );
          }

          // multiSelect: 複数選択UI（チェックボックス＋決定ボタン）
          if (inter.multiSelect) {
            const maxSel = inter.count;
            const canConfirm = inter.upTo
              ? true
              : selectedMultiChoiceIds.size === maxSel;
            return createPortal(
              <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
                backgroundColor: 'rgba(0,0,0,0.92)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div onClick={e => e.stopPropagation()}
                  style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                    padding: '20px 16px', width: 'min(92vw, 380px)',
                    display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {sourceHeader()}
                  <p style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>
                    {inter.upTo ? `${maxSel}個まで選択` : `${maxSel}個選択`}（{selectedMultiChoiceIds.size}/{maxSel}）
                  </p>
                  {/* 🆕2026-10-01 ユーザー指摘「発動する順番を選べない」＝engine は**渡した ID の順**に解決する（`resumeChoose`）。
                      選択は `Set` の挿入順＝押した順なので、順番は前から選べていたが**画面に出ていなかった**。 */}
                  {maxSel > 1 && (
                    <p data-testid="choose-order-hint" style={{ color: C.textSub, fontSize: 11, margin: 0, textAlign: 'center' }}>
                      選んだ順に処理します（押し直すと外れます）
                    </p>
                  )}
                  {(() => {
                  const optionButton = (opt: (typeof inter.options)[number]) => {
                    const isSel = selectedMultiChoiceIds.has(opt.id);
                    const order = isSel ? [...selectedMultiChoiceIds].indexOf(opt.id) + 1 : 0;
                    const canAdd = isSel || (opt.available && selectedMultiChoiceIds.size < maxSel);
                    return (
                      <button key={opt.id} data-testid={`choose-multi-${opt.id}`} data-order={order || undefined}
                        disabled={loading || (!isSel && !canAdd)}
                        onClick={() => setSelectedMultiChoiceIds(prev => {
                          const next = new Set(prev);
                          isSel ? next.delete(opt.id) : next.add(opt.id);
                          return next;
                        })}
                        style={{ padding: '12px 8px', borderRadius: 8, border: 'none',
                          backgroundColor: isSel ? C.success : (opt.available ? C.bgButton : C.disabled),
                          color: C.text, fontSize: 13, fontWeight: 'bold', textAlign: 'left',
                          cursor: (loading || (!isSel && !canAdd)) ? 'default' : 'pointer',
                          outline: isSel ? `2px solid ${C.success}` : 'none' }}>
                        {isSel ? (maxSel > 1 ? `${order}番目 ` : '✓ ') : ''}{choiceLabelFromText(zoneChoiceLabel(opt, sourceIsMe), srcCard?.EffectText, inter.options.length)}
                      </button>
                    );
                  };
                  const layout = zoneChoiceLayout(inter.options, sourceIsMe);
                  return layout ? <ZoneChoiceRow layout={layout} render={optionButton} /> : inter.options.map(optionButton);
                  })()}
                  <button
                    disabled={loading || !canConfirm}
                    onClick={() => {
                      handleEffectInteraction([...selectedMultiChoiceIds]);
                      setSelectedMultiChoiceIds(new Set());
                    }}
                    style={{ padding: '12px 0', borderRadius: 8, border: 'none',
                      backgroundColor: canConfirm ? C.success : C.disabled,
                      color: C.text, fontSize: 14, fontWeight: 'bold',
                      cursor: (loading || !canConfirm) ? 'default' : 'pointer' }}>
                    決定
                  </button>
                </div>
              </div>,
              document.body,
            );
          }

          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(92vw, 360px)',
                  display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sourceHeader(inter.banishDestinationAsk ? 'バニッシュの行き先' : inter.leaveSubstituteAsk ? '場離れの置換' : undefined)}
                {/* §6.4 離場置換の可否は**被害側＝この画面の viewer** に問う。相手のカード名を出して
                    「効果を選択してください」と書くと、誰が何を決めているのか分からない。 */}
                <p style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>
                  {inter.banishDestinationAsk
                    ? `${srcCard?.CardName ?? pe.sourceCardNum}の効果であなたのシグニがバニッシュされます。エナゾーンの代わりにどこへ置くかを選んでください。`
                    : inter.leaveSubstituteAsk
                    ? `${srcCard?.CardName ?? pe.sourceCardNum}の効果であなたのシグニが場を離れます。代わりの処理を選べます。`
                    : '選択してください'}
                </p>
                {(() => {
                const optionButton = (opt: (typeof inter.options)[number]) => (
                  <button key={opt.id}
                    data-testid={opt.id === 'pay' ? 'optcost-pay' : opt.id === 'skip' ? 'optcost-skip' : undefined}
                    disabled={loading || !opt.available}
                    onClick={() => handleEffectInteraction([opt.id])}
                    style={{ padding: '12px 0', borderRadius: 8, border: 'none',
                      backgroundColor: opt.available ? C.success : C.disabled,
                      color: C.text, fontSize: 13, fontWeight: 'bold',
                      cursor: (!opt.available || loading) ? 'default' : 'pointer' }}>
                    {choiceLabelFromText(zoneChoiceLabel(opt, sourceIsMe), srcCard?.EffectText, inter.options.length)}
                  </button>
                );
                const layout = zoneChoiceLayout(inter.options, sourceIsMe);
                return layout ? <ZoneChoiceRow layout={layout} render={optionButton} /> : inter.options.map(optionButton);
                })()}
              </div>
            </div>,
            document.body,
          );
        }

        // LOOK_AND_REORDER：デッキトップのカードを見て並べ替え
        if (inter.type === 'LOOK_AND_REORDER') {
          const moveCard = (idx: number, dir: -1 | 1) => {
            const newOrder = [...lookReorderOrder];
            const swapIdx = idx + dir;
            if (swapIdx < 0 || swapIdx >= newOrder.length) return;
            [newOrder[idx], newOrder[swapIdx]] = [newOrder[swapIdx], newOrder[idx]];
            setLookReorderOrder(newOrder);
          };
          const toggleTrash = (cardNum: string) => {
            setLookReorderTrash(prev => {
              const next = new Set(prev);
              if (next.has(cardNum)) next.delete(cardNum); else next.add(cardNum);
              return next;
            });
          };
          const toggleBottom = (cardNum: string) => {
            setLookReorderBottom(prev => {
              const next = new Set(prev);
              if (next.has(cardNum)) next.delete(cardNum); else next.add(cardNum);
              return next;
            });
          };
          const isSplit = inter.destPosition === 'split_top_bottom';
          // 🆕§5.3 `O-150`＝**並べ替えを許すかは pending の `reorder` で決める**。
          // 🔴旧はこの判定が1つも無く ↑↓ を常時描いていた＝live 105効果（`reorder:false`）が
          //   「見るだけ」なのにデッキトップを自由に組み替えられる過剰実行だった。
          // ⚠`canTrash` / `split_top_bottom` / `first_top_rest_bottom` は**別の選択**なので封じない
          //   （どれも「どれを」を選ぶ話で、「どの順に」ではない）。
          const canReorder = inter.reorder !== false;
          const trashCount = lookReorderOrder.filter(n => lookReorderTrash.has(n)).length;
          // 🆕§5.3 `O-484`（2026-09-16）＝トラッシュ枚数の上限・下限。
          //   🔴旧実装は常に「好きな枚数」だった＝原文が「その中から**１枚**を」と書く札でも
          //     0枚や全枚を捨てられた。上限はボタンを押せなくし、下限は「決定」を押せなくする。
          //   ⚠候補が下限に届かない盤面（見た枚数 < N）では止まらないように実数へ丸める。
          const trashMax = inter.trashCount !== undefined
            ? Math.min(inter.trashCount, lookReorderOrder.length) : undefined;
          const trashMin = inter.trashCount !== undefined && !inter.trashUpTo ? trashMax : 0;
          const trashCountOk = (trashMax === undefined)
            || (trashCount <= trashMax && trashCount >= (trashMin ?? 0));
          const topCount = isSplit ? lookReorderOrder.filter(n => !lookReorderBottom.has(n)).length : 0;
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 400px)',
                  display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sourceHeader()}
                <p style={{ color: C.text, fontSize: 13, margin: 0, textAlign: 'center' }}>
                  {isSplit
                    ? `好きな枚数を「上」（デッキトップ）に、残りを「下」（デッキ下）に置いてください ／ 上:${topCount}枚`
                    // 🆕§5.3 `O-150`＝並べ替えできない効果に「並べ替えてください」と書くのは嘘
                    //   （`canTrash` はまだ選べるので、その場合はトラッシュだけを案内する）。
                    : !canReorder
                    ? (inter.canTrash
                      ? `トラッシュに置くカードを選んでください（残りは元の順番のまま戻ります）${trashCount > 0 ? ` ／ トラッシュ:${trashCount}枚` : ''}`
                      : `カードを確認してください（${inter.destLocation === 'life' ? 'ライフクロスの一番上' : inter.destPosition === 'bottom' ? 'デッキの一番下' : 'デッキトップ'}へ元の順番のまま戻ります）`)
                    : inter.canTrash
                    ? `トラッシュに置くカードを選び、残りを並べ替えてください（上がデッキトップ）${trashCount > 0 ? ` ／ トラッシュ:${trashCount}枚` : ''}`
                    : inter.destPosition === 'first_top_rest_bottom'
                    ? '1枚目をデッキトップへ戻し、残りはデッキ下へ（上が優先）'
                    // §5.3 `O-51`＝行き先が**デッキの一番下**のときに「上がデッキトップ」と書くと嘘になる。
                    //   どちらの位置でも「リストの上ほど先に引く」は共通なので、そちらを案内する。
                    : inter.destPosition === 'bottom'
                    ? 'カードを見て並べ替えてください（すべてデッキの一番下へ。上ほど先に引きます）'
                    : 'カードを見て並べ替えてください（上がデッキトップ）'}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {lookReorderOrder.map((cardNum, i) => {
                    const c = battleCardMap.get(cardNum);
                    const isTrashed = inter.canTrash && lookReorderTrash.has(cardNum);
                    const isBottom = isSplit && lookReorderBottom.has(cardNum);
                    return (
                      <div key={cardNum} style={{ display: 'flex', alignItems: 'center', gap: 8,
                        backgroundColor: C.bgButton, borderRadius: 6, padding: '6px 8px',
                        opacity: isTrashed ? 0.45 : 1 }}>
                        <span style={{ color: isSplit ? (isBottom ? C.textDim : C.success) : C.textDim, fontSize: 11, width: 16 }}>
                          {isTrashed ? '×' : isSplit ? (isBottom ? '下' : '上') : i + 1}</span>
                        <img src={c?.ImgURL} alt={c?.CardName} draggable={false}
                          onClick={() => setExpandedPickImgUrl(c?.ImgURL ?? null)}
                          style={{ width: 36, height: 50, objectFit: 'cover', borderRadius: 3, flexShrink: 0,
                            cursor: 'pointer',
                            filter: isTrashed || isBottom ? 'grayscale(1)' : 'none' }}
                          onError={e2 => { const img = e2.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                        <span style={{ color: C.textSub, fontSize: 12, flex: 1,
                          textDecoration: isTrashed ? 'line-through' : 'none' }}>{c?.CardName ?? cardNum}</span>
                        {isSplit && (
                          <button onClick={() => toggleBottom(cardNum)}
                            style={{ padding: '4px 8px', fontSize: 11, borderRadius: 4,
                              border: C.borderUI, backgroundColor: isBottom ? 'transparent' : C.success,
                              color: C.text, cursor: 'pointer', flexShrink: 0, width: 44 }}>
                            {isBottom ? '下' : '上'}
                          </button>
                        )}
                        {inter.canTrash && (() => {
                          // 🆕§5.3 `O-484`：上限に達している間は**新しく選べない**（「戻す」は常に押せる）。
                          const atCap = trashMax !== undefined && !isTrashed && trashCount >= trashMax;
                          return (
                            <button onClick={() => { if (!atCap) toggleTrash(cardNum); }} disabled={atCap}
                              style={{ padding: '4px 8px', fontSize: 11, borderRadius: 4,
                                border: C.borderUI, backgroundColor: isTrashed ? C.danger : 'transparent',
                                color: atCap ? C.textDim : C.text, cursor: atCap ? 'default' : 'pointer', flexShrink: 0 }}>
                              {isTrashed ? '戻す' : 'トラッシュ'}
                            </button>
                          );
                        })()}
                        {canReorder && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <button onClick={() => moveCard(i, -1)} disabled={i === 0 || isTrashed}
                            style={{ padding: '2px 8px', fontSize: 11, borderRadius: 4,
                              border: C.borderUI, backgroundColor: 'transparent',
                              color: (i === 0 || isTrashed) ? C.textDim : C.text, cursor: (i === 0 || isTrashed) ? 'default' : 'pointer' }}>↑</button>
                          <button onClick={() => moveCard(i, 1)} disabled={i === lookReorderOrder.length - 1 || isTrashed}
                            style={{ padding: '2px 8px', fontSize: 11, borderRadius: 4,
                              border: C.borderUI, backgroundColor: 'transparent',
                              color: (i === lookReorderOrder.length - 1 || isTrashed) ? C.textDim : C.text,
                              cursor: (i === lookReorderOrder.length - 1 || isTrashed) ? 'default' : 'pointer' }}>↓</button>
                        </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button onClick={() => { handleEffectInteraction(lookReorderOrder); setLookReorderOrder([]); setLookReorderTrash(new Set()); setLookReorderBottom(new Set()); }}
                  disabled={loading || !trashCountOk}
                  style={{ padding: '11px 0', borderRadius: 8, border: 'none',
                    backgroundColor: (loading || !trashCountOk) ? C.disabled : C.success,
                    color: C.text, fontSize: 14, fontWeight: 'bold',
                    cursor: (loading || !trashCountOk) ? 'default' : 'pointer' }}>
                  {/* 🆕§5.3 `O-484`：下限に届かない間は何枚足りないかを出す（ボタンが無反応に見えないように）。*/}
                  {trashCountOk ? '決定' : `トラッシュを${trashMin}枚選んでください`}
                </button>
              </div>
            </div>,
            document.body,
          );
        }

        // SELECT_ZONE：効果によるデッキトップのカードのゾーン選択
        if (inter.type === 'SELECT_ZONE') {
          const placeCard = battleCardMap.get(inter.cardNum);
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 380px)',
                  display: 'flex', flexDirection: 'column', gap: 14 }}>
                {sourceHeader()}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <img src={placeCard?.ImgURL} alt={placeCard?.CardName}
                    style={{ width: 60, height: 84, objectFit: 'cover', borderRadius: 6 }}
                    onError={e2 => { const img = e2.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                  <p style={{ color: C.text, fontSize: 13, margin: 0 }}>
                    {placeCard?.CardName ?? inter.cardNum}
                  </p>
                </div>
                <p style={{ color: C.textDim, fontSize: 12, margin: 0, textAlign: 'center' }}>
                  場に出すゾーンを選択してください
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  {([0, 1, 2] as const).map(zi => {
                    const isOccupied = (my.field.signi[zi] ?? []).length > 0 || (!!inter.allowedZones && !inter.allowedZones.includes(zi));   // 🆕2026-12-21＝《ギロッポン》の正面だけ
                    return (
                      <button key={zi}
                        onClick={() => !isOccupied && !loading && handleSelectZoneForEffect(zi)}
                        disabled={isOccupied || loading}
                        style={{ flex: 1, padding: '12px 0', borderRadius: 8,
                          border: isOccupied ? `1px solid ${C.textFaint}` : C.borderUI,
                          backgroundColor: isOccupied ? C.disabled : C.bgButton,
                          color: isOccupied ? C.textFaint : C.text,
                          fontSize: 13, cursor: isOccupied || loading ? 'default' : 'pointer' }}>
                        ゾーン{zi + 1}{isOccupied ? '\n(使用中)' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body,
          );
        }

        // ALLOCATE_POWER：総量を選んだ対象へ unit 単位で割り振る（§5.3 `O-140`）。
        // ⚠**「合計は total ちょうど」**＝余っているうちは確定させない（原文は配り切る）。
        //   検算は `resumeAllocatePower` にも入っているが、UI 側でも出させない（二重の砦）。
        if (inter.type === 'ALLOCATE_POWER') {
          const signAP = inter.total < 0 ? -1 : 1;
          const unitAP = Math.max(1, Math.abs(inter.unit || 1000));
          const budgetAP = Math.abs(inter.total);
          const assignedAP = inter.targets.reduce((acc, n) => acc + (allocDraft[n] ?? 0), 0);
          const restAP = budgetAP - assignedAP;
          const bump = (n: string, d: number) => setAllocDraft(prev => {
            const cur = prev[n] ?? 0;
            const next = Math.max(0, cur + d * unitAP);
            const others = inter.targets.reduce((acc, m) => acc + (m === n ? 0 : (prev[m] ?? 0)), 0);
            if (others + next > budgetAP) return prev;
            return { ...prev, [n]: next };
          });
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: 18, width: 'min(94vw, 460px)', textAlign: 'center' }}>
                <p style={{ color: C.text, fontSize: 14, margin: '0 0 6px', fontWeight: 'bold' }}>
                  パワーを割り振ってください（{unitAP}単位）
                </p>
                <p style={{ color: restAP === 0 ? C.textDim : C.danger, fontSize: 12, margin: '0 0 12px' }}>
                  総量 {signAP < 0 ? '−' : '＋'}{budgetAP} ／ 残り {signAP < 0 ? '−' : '＋'}{restAP}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {inter.targets.map(n => (
                    <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
                      <span style={{ color: C.text, fontSize: 13 }}>{cardOf(battleCardMap, n)?.CardName ?? n}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button data-testid={`alloc-minus-${n}`} onClick={() => bump(n, -1)} disabled={loading || (allocDraft[n] ?? 0) === 0}
                          style={{ padding: '4px 10px', borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButton, color: C.text, cursor: 'pointer' }}>−</button>
                        <span style={{ color: C.text, fontSize: 13, minWidth: 64, textAlign: 'center' }}>
                          {signAP < 0 ? '−' : '＋'}{allocDraft[n] ?? 0}
                        </span>
                        <button data-testid={`alloc-plus-${n}`} onClick={() => bump(n, 1)} disabled={loading || restAP < unitAP}
                          style={{ padding: '4px 10px', borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButton, color: C.text, cursor: 'pointer' }}>＋</button>
                      </span>
                    </div>
                  ))}
                </div>
                <button data-testid="alloc-confirm" disabled={loading || restAP !== 0}
                  onClick={() => {
                    const out: Record<string, number> = {};
                    for (const n of inter.targets) out[n] = signAP * (allocDraft[n] ?? 0);
                    setAllocDraft({});
                    handleAllocatePowerConfirm(out);
                  }}
                  style={{ marginTop: 14, padding: '8px 24px', borderRadius: 8, border: 'none',
                    backgroundColor: restAP === 0 ? C.accent : C.disabled,
                    color: restAP === 0 ? '#fff' : C.textFaint, cursor: restAP === 0 ? 'pointer' : 'default', fontSize: 14 }}>
                  決定（残り {restAP}）
                </button>
              </div>
            </div>,
            document.body,
          );
        }

        // SELECT_SIGNI_ZONE：トラッシュ/エナ/手札などから場に出す際のゾーン選択
        // REARRANGE_SIGNI：シグニを好きなように配置し直す（各シグニにゾーンを割り当て）
        if (inter.type === 'REARRANGE_SIGNI') {
          const ownerLabelRS = inter.owner === 'opponent' ? '相手の' : '自分の';
          if (inter.mode === 'swap_pair') {
            const selectedPair = effectSelectedNums.filter(n => inter.signiNums.includes(n)).slice(0, 2);
            const togglePair = (n: string) => setEffectSelectedNums(prev => {
              const current = prev.filter(x => inter.signiNums.includes(x));
              if (current.includes(n)) return current.filter(x => x !== n);
              return current.length < 2 ? [...current, n] : current;
            });
            return createPortal(
              <div style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: 16,
                  width: 'min(95vw, 440px)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
                    場所を入れ替える{ownerLabelRS}シグニを2体選択
                  </p>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                    {inter.signiNums.map(n => {
                      const c = cardOf(battleCardMap, n);
                      const selected = selectedPair.includes(n);
                      return (
                        <button key={n} onClick={() => togglePair(n)} disabled={loading}
                          style={{ border: selected ? `2px solid ${C.success}` : C.borderCard, borderRadius: 7,
                            background: C.bgButton, padding: 6, color: C.text, cursor: 'pointer' }}>
                          <img src={c?.ImgURL} alt={c?.CardName} style={{ width: 70, height: 98, objectFit: 'cover', borderRadius: 4, display: 'block' }} />
                          <span style={{ display: 'block', width: 70, fontSize: 10, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c?.CardName ?? n}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {inter.optional && (
                      <button onClick={() => { setEffectSelectedNums([]); handleRearrangeSigniConfirm(null); }} disabled={loading}
                        style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent', color: C.textSub }}>
                        入れ替えない
                      </button>
                    )}
                    <button onClick={() => { if (selectedPair.length === 2) { setEffectSelectedNums([]); handleRearrangeSigniConfirm(selectedPair); } }}
                      disabled={selectedPair.length !== 2 || loading}
                      style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none',
                        backgroundColor: selectedPair.length === 2 && !loading ? C.success : C.disabled, color: C.text }}>
                      入れ替えを確定
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            );
          }
          if (inter.mode === 'swap') {
            const sourceCardRS = inter.swapSourceNum ? cardOf(battleCardMap, inter.swapSourceNum) : undefined;
            return createPortal(
              <div style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: 16,
                  width: 'min(95vw, 440px)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {sourceHeader()}
                  <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
                    {sourceCardRS?.CardName ?? inter.swapSourceNum}と入れ替える{ownerLabelRS}シグニを選択
                  </p>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                    {inter.signiNums.map(n => {
                      const c = cardOf(battleCardMap, n);
                      return (
                        <button key={n} onClick={() => handleRearrangeSigniConfirm([n])} disabled={loading}
                          style={{ border: C.borderCard, borderRadius: 7, background: C.bgButton, padding: 6, color: C.text, cursor: 'pointer' }}>
                          <img src={c?.ImgURL} alt={c?.CardName} style={{ width: 70, height: 98, objectFit: 'cover', borderRadius: 4, display: 'block' }} />
                          <span style={{ display: 'block', width: 70, fontSize: 10, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c?.CardName ?? n}</span>
                        </button>
                      );
                    })}
                  </div>
                  {inter.optional && (
                    <button onClick={() => handleRearrangeSigniConfirm(null)} disabled={loading}
                      style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent', color: C.textSub }}>
                      入れ替えない
                    </button>
                  )}
                </div>
              </div>,
              document.body,
            );
          }
          const assignZoneRS = (signi: string, z: number) => {
            setRearrangeSlots(prev => {
              const next = prev.map(x => (x === signi ? null : x));
              next[z] = signi;
              return next;
            });
          };
          // 🆕2026-12-21（PLAN `O-600`）＝相手の《ギロッポン》の正面のどれかに1体は置く。
          const frontReqRS = inter.requireFrontZones ?? [];
          const frontOkRS = frontReqRS.length === 0 || frontReqRS.some(z => !!rearrangeSlots[z]);
          const allAssignedRS = inter.signiNums.every(n => rearrangeSlots.includes(n)) && frontOkRS;
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 420px)', maxHeight: '85vh', overflowY: 'auto',
                  display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sourceHeader()}
                <p style={{ color: C.textDim, fontSize: 12, margin: 0, textAlign: 'center' }}>
                  {/* 🆕§5.3 `O-59`＝`mode:'traps'` は【トラップ】の並べ替え（`WX17-062-E1`）。
                      文言を分けないと「シグニを配置し直す」と嘘の案内になる。 */}
                  {inter.mode === 'traps'
                    ? 'あなたの【トラップ】を好きなように配置し直してください（各【トラップ】のゾーンを選択）'
                    : `${ownerLabelRS}シグニを好きなように配置し直してください（各シグニのゾーンを選択）`}
                </p>
                {frontReqRS.length > 0 && (
                  <p style={{ color: frontOkRS ? C.textDim : C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                    {`《ギロッポン》の正面（ゾーン${frontReqRS.map(z => z + 1).join('・')}）に1体は配置してください`}
                  </p>
                )}
                {/* 新しい配置プレビュー */}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                  {([0, 1, 2] as const).map(zi => {
                    const occ = rearrangeSlots[zi];
                    const c = occ ? cardOf(battleCardMap, occ) : undefined;
                    return (
                      <div key={zi} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <div style={{ width: 52, height: 73, borderRadius: 4, border: C.borderCard,
                          backgroundColor: C.bgButton, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {c ? <img src={c.ImgURL} alt={c.CardName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                             : <span style={{ fontSize: 9, color: C.textFaint }}>空き</span>}
                        </div>
                        <span style={{ fontSize: 10, color: C.textDim }}>ゾーン{zi + 1}</span>
                      </div>
                    );
                  })}
                </div>
                {/* 各シグニのゾーン割り当て */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {inter.signiNums.map(n => {
                    const c = cardOf(battleCardMap, n);
                    const curZone = rearrangeSlots.indexOf(n);
                    return (
                      <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <img src={c?.ImgURL} alt={c?.CardName}
                          style={{ width: 34, height: 48, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }} />
                        <span style={{ flex: 1, fontSize: 11, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c?.CardName ?? n}</span>
                        {([0, 1, 2] as const).map(z => (
                          <button key={z} onClick={() => assignZoneRS(n, z)} disabled={loading}
                            style={{ width: 30, padding: '6px 0', borderRadius: 6,
                              border: curZone === z ? `2px solid ${C.success}` : C.borderUI,
                              backgroundColor: curZone === z ? C.success : C.bgButton,
                              color: C.text, fontSize: 12, cursor: 'pointer' }}>
                            {z + 1}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {inter.optional && (
                    <button onClick={() => handleRearrangeSigniConfirm(null)} disabled={loading}
                      style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
                      配置し直さない
                    </button>
                  )}
                  <button
                    onClick={() => allAssignedRS && handleRearrangeSigniConfirm(rearrangeSlots.map(s => s ?? ''))}
                    disabled={!allAssignedRS || loading}
                    style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none',
                      backgroundColor: allAssignedRS && !loading ? C.success : C.disabled,
                      color: C.text, fontSize: 14, fontWeight: 'bold',
                      cursor: allAssignedRS && !loading ? 'pointer' : 'default' }}>
                    配置を確定
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          );
        }

        if (inter.type === 'SELECT_SIGNI_ZONE') {
          const placeCardSSZ = battleCardMap.get(inter.cardNum);
          const ownerIsHostSSZ = pe.sourcePlayerId === bs.host_id;
          const tgtIsHostSSZ = inter.owner === 'self' ? ownerIsHostSSZ : !ownerIsHostSSZ;
          const tgtStateSSZ = tgtIsHostSSZ ? bs.host_state : bs.guest_state;
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 380px)',
                  display: 'flex', flexDirection: 'column', gap: 14 }}>
                {sourceHeader()}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <img src={placeCardSSZ?.ImgURL} alt={placeCardSSZ?.CardName}
                    style={{ width: 60, height: 84, objectFit: 'cover', borderRadius: 6 }}
                    onError={e2 => { const img = e2.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                  <p style={{ color: C.text, fontSize: 13, margin: 0 }}>
                    {placeCardSSZ?.CardName ?? inter.cardNum}
                  </p>
                </div>
                <p style={{ color: C.textDim, fontSize: 12, margin: 0, textAlign: 'center' }}>
                  {inter.riseOnto ? 'ライズするシグニのゾーンを選択してください' : '場に出すゾーンを選択してください'}
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  {/* 🔴2026-12-22＝相手の場は画面で左右が反転して並ぶ＝ボタンも同じ並びにする */}
                  {(tgtStateSSZ === my ? [0, 1, 2] : [2, 1, 0]).map((zi, col) => {
                    const isOccupied = inter.riseOnto ? !inter.riseOnto.includes(zi) : (tgtStateSSZ.field.signi[zi] ?? []).length > 0
                      || (!!inter.allowedZones && !inter.allowedZones.includes(zi));   // 🆕2026-12-21＝《ギロッポン》の正面だけ   // 🆕2026-12-04＝【ライズ】は `riseOnto` の上だけ
                    return (
                      <button key={zi}
                        onClick={() => !isOccupied && !loading && handleSelectSigniZoneForEffect(zi)}
                        disabled={isOccupied || loading}
                        style={{ flex: 1, padding: '12px 0', borderRadius: 8,
                          border: isOccupied ? `1px solid ${C.textFaint}` : C.borderUI,
                          backgroundColor: isOccupied ? C.disabled : C.bgButton,
                          color: isOccupied ? C.textFaint : C.text,
                          fontSize: 13, cursor: isOccupied || loading ? 'default' : 'pointer' }}>
                        {tgtStateSSZ === my ? `ゾーン${zi + 1}` : `${ZONE_COLUMN_NAMES[col]}のゾーン`}{inter.riseOnto
                          // 🆕§5.3 `O-584`＝空きゾーンに材料を重ねて出すライズ（`WXDi-P06-034`）は空きゾーンが置き先
                          ? (isOccupied ? '' : tgtStateSSZ.field.signi[zi]?.length
                            ? `\n${battleCardMap.get(tgtStateSSZ.field.signi[zi]?.at(-1) ?? '')?.CardName ?? ''}の上` : '\n(空き)')
                          : (isOccupied ? '\n(使用中)' : '')}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body,
          );
        }

        // SELECT_VIRUS_ZONE：【ウィルス】を置くシグニゾーンの選択
        if (inter.type === 'SELECT_VIRUS_ZONE') {
          const ownerIsHost = pe.sourcePlayerId === bs.host_id;
          const tgtIsHost = inter.owner === 'self' ? ownerIsHost : !ownerIsHost;
          const tgtState = tgtIsHost ? bs.host_state : bs.guest_state;
          const tgtVirus = tgtState.field.signi_virus ?? [0, 0, 0];
          const tgtLabel = inter.owner === 'opponent' ? '相手の' : '自分の';
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 4000,
              backgroundColor: 'rgba(0,0,0,0.92)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div onClick={e => e.stopPropagation()}
                style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                  padding: '20px 16px', width: 'min(95vw, 380px)',
                  display: 'flex', flexDirection: 'column', gap: 14 }}>
                {sourceHeader()}
                <p style={{ color: C.textDim, fontSize: 12, margin: 0, textAlign: 'center' }}>
                  {tgtLabel}【ウィルス】を置くシグニゾーンを選択してください
                  {inter.remainingZones > 1 ? `（残り${inter.remainingZones}ゾーン）` : ''}
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(tgtState === my ? [0, 1, 2] : [2, 1, 0]).map((zi, col) => {
                    const hasVirus = (tgtVirus[zi] ?? 0) > 0;
                    // powerDeltaOnZone（WD19-009等）はウィルス済みゾーンも選択可（パワー修正のみ適用）
                    const selectable = !hasVirus || inter.powerDeltaOnZone !== undefined;
                    const signiName = battleCardMap.get(tgtState.field.signi[zi]?.at(-1) ?? '')?.CardName;
                    return (
                      <button key={zi}
                        onClick={() => selectable && !loading && handleSelectVirusZoneForEffect(zi)}
                        disabled={!selectable || loading}
                        style={{ flex: 1, padding: '12px 4px', borderRadius: 8,
                          border: !selectable ? `1px solid ${C.textFaint}` : C.borderUI,
                          backgroundColor: !selectable ? C.disabled : C.bgButton,
                          color: !selectable ? C.textFaint : C.text,
                          fontSize: 12, whiteSpace: 'pre-wrap',
                          cursor: !selectable || loading ? 'default' : 'pointer' }}>
                        {`${tgtState === my ? `ゾーン${zi + 1}` : `${ZONE_COLUMN_NAMES[col]}のゾーン`}\n${hasVirus ? '(ウィルスあり)' : (signiName ?? '(空き)')}${hasVirus && signiName ? `\n${signiName}` : ''}`}
                      </button>
                    );
                  })}
                </div>
                {inter.upTo && (
                  <button onClick={() => !loading && handleSelectVirusZoneForEffect(null)}
                    disabled={loading}
                    style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI,
                      backgroundColor: 'transparent', color: C.textSub, fontSize: 13,
                      cursor: loading ? 'default' : 'pointer' }}>
                    配置を終了する
                  </button>
                )}
              </div>
            </div>,
            document.body,
          );
        }

        return null;
      })()}

    </>
  );
}

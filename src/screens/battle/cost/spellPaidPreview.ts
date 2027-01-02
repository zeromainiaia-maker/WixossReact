// 🆕2026-12-22（バグ報告 cb219a82＝《ＦＩＳＨＩＮＧ》で追加コストを払っても1つしか選べない）＝
// **使用コストを払い終えた盤面**（モードの宣言に使う下見）。
//
// 🔴旧＝モードの宣言（`declareModeChoice`）へ**払う前の盤面**を渡していた＝「追加で払っていた場合、代わりに２つ」「ベットしていた場合」が
//   必ず不成立になり、コストで捨てた札がトラッシュに見えず、使うスペル自身がまだ手札に数えられていた。
// ⚠**実際の支払いは `performSpell` だけ**＝ここは何も保存しない・トリガーも集めない。人間の画面と CPU が同じ関数を通る。
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { additionalUseCostOf, payAdditionalUseCost } from './additionalUseCost';
import { handDiscardHistoryRecord } from './costs';
import { planEnergyPayment, type EnergyPayEntry } from './energyPaySource';
import { payUseTimeCost, resolveUseTimeCost } from './useTimeCost';

export function spellPaidPreview(p: {
  /** 宣言・解決で効果元になる番号（`declareModeChoice` へ渡すものと同じ値）。 */
  cardNum: string;
  my: PlayerState; op: PlayerState;
  handIdx: number; fromLrigDeck?: boolean;
  energyPayPool: readonly EnergyPayEntry[];
  costIndices: ReadonlySet<number>;
  discardIndices?: ReadonlySet<number>;
  useCostPayKeys?: ReadonlySet<string>;
  additionalPicks?: readonly string[];
  virusRemovalByZone?: readonly number[];
  betCoins?: number;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
}): { my: PlayerState; op: PlayerState } {
  const { my, op } = p;
  const handIdx = p.fromLrigDeck ? -1 : p.handIdx;
  const addSpec = p.fromLrigDeck ? null : additionalUseCostOf(p.cardNum, p.effectsMap);
  // 組が揃っていない選択は「払っていない」＝発動ボタンの側と同じ扱い。
  const addPaid = addSpec && addSpec.kind !== 'oppVirusRemove'
    ? payAdditionalUseCost(my, addSpec, p.additionalPicks ?? [], handIdx, p.cardMap) : null;
  const useSpec = resolveUseTimeCost(p.cardNum, p.effectsMap);
  const useKeys = new Set(p.useCostPayKeys ?? []);
  const discards = new Set([
    ...(p.discardIndices ?? []),
    ...(useSpec?.source === 'hand' ? [...useKeys].filter(k => k.startsWith('h:')).map(k => parseInt(k.slice(2))) : []),
    ...(addPaid?.handDiscardPicks ?? []).map(n => my.hand.indexOf(n)),
  ]);
  discards.delete(handIdx);
  const discardNums = [...discards].map(i => my.hand[i]).filter(Boolean);
  const pay = planEnergyPayment(my, p.energyPayPool, p.costIndices);
  const bet = Math.min(Math.max(0, p.betCoins ?? 0), my.coins);
  let paid = pay.applyTo({
    ...my,
    hand: my.hand.filter((_, i) => i !== handIdx && !discards.has(i)),
    trash: [...my.trash, ...pay.paidNums, ...discardNums],
    ...handDiscardHistoryRecord(my, discardNums),
    coins: my.coins - bet,
    coins_paid_this_turn: (my.coins_paid_this_turn ?? 0) + bet,
    is_betting_this_effect: bet > 0 ? true : undefined,
    bet_coins_paid: bet > 0 ? bet : undefined,
  });
  const removed = p.virusRemovalByZone ?? [];
  const removedCount = removed.reduce((a, b) => a + b, 0);
  const nextOp = removedCount > 0
    ? { ...op, field: { ...op.field, signi_virus: (op.field.signi_virus ?? [0, 0, 0]).map((n, i) => n - (removed[i] ?? 0)) } } : op;
  if (addPaid && addSpec?.kind !== 'handDiscard') {
    paid = payAdditionalUseCost(paid, addSpec!, p.additionalPicks ?? [], -1, p.cardMap)?.state ?? paid;
  }
  const count = addSpec?.kind === 'oppVirusRemove' ? removedCount : addPaid ? (p.additionalPicks ?? []).length : 0;
  paid = { ...paid, spell_pre_use_cost: addSpec ? { cardNum: p.cardNum, paid: count > 0, count, cards: [...(p.additionalPicks ?? [])] } : undefined };
  if (useSpec && useSpec.source !== 'hand' && useKeys.size > 0) paid = payUseTimeCost(paid, useSpec, useKeys, p.cardMap).state;
  return { my: paid, op: nextOp };
}

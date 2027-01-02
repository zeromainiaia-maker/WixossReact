import type { BattleStateRow, PlayerState, StackEntry } from '../../../types';
import type { EffectAction } from '../../../types/effects';
import { generateUUID } from '../battleUtils';

/**
 * §5.3 `O-613`＝**ライフバーストを使うと決めた後に、止める側が支払う／支払わせる**形（公式FAQ `WXDi-D09-H11`）。
 *
 * 順番＝①クラッシュされた側が「使う」を選ぶ → ②止める側の処理をスタックで解決 → ③止められていなければ発動する。
 * ②の間、カードはチェックゾーンに残る（`burst_declared` が立つ）。⚠チェックゾーンにカードがあると止まる処理は
 * すべて `burstDeclareWaiting` を見て②を先に進める（見ないと互いに待ち合って止まる）。
 */
export const STOP_BURST_STUB = 'STOP_DECLARED_LIFE_BURST';

/** その能力は「使うと決めたライフバーストを止める」ものか（通常のクラッシュ時の【自】とは解決する時点が違う）。 */
export const stopsDeclaredBurst = (entry: StackEntry): boolean => JSON.stringify(entry.effect.action).includes(`"${STOP_BURST_STUB}"`);

/** 使うと宣言したライフバーストを止める側の処理が残っているか（この間はチェックゾーンのカードを処理しない）。 */
export function burstDeclareWaiting(crashed: PlayerState | null | undefined, bs: Pick<BattleStateRow, 'effect_stack' | 'pending_effect'>): boolean {
  return !!crashed?.burst_declared && (!!bs.effect_stack || !!bs.pending_effect);
}

/** 「使うと選ばれたら払って止める」と言えるカードなら、その支払いの処理（支払うのはクラッシュした側）。 */
export function burstStopOfferEntries(crashed: PlayerState, cardNum: string, crasherId: string, cardName: string): StackEntry[] {
  return (crashed.burst_stop_offers ?? []).filter(o => o.cardNum === cardNum).map(o => ({
    id: generateUUID(), playerId: crasherId, cardNum: o.sourceCardNum ?? cardNum, effectId: 'BURST_STOP_OFFER',
    label: `支払って《${cardName}》のライフバーストを止める`,
    effect: {
      effectId: 'BURST_STOP_OFFER', effectType: 'AUTO', timing: ['ON_OPP_LIFE_CRASHED'],
      action: { type: 'SEQUENCE', steps: [
        { type: 'STUB', id: 'OPTIONAL_COST', costColors: o.costColors },
        { type: 'CONDITIONAL', condition: { type: 'IS_MY_TURN' }, then: { type: 'STUB', id: STOP_BURST_STUB } },
      ] } as EffectAction,
      duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
    },
  }));
}

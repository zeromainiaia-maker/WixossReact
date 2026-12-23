import type { ExecCtx, ExecResult } from './execUtils';
import { addLog, cardOf, needsInteraction } from './execUtils';
import { isSigniCard } from '../utils/cardType';
import type { EffectAction, StubAction } from '../types/effects';

/** 《反復する独自性　グリッド》＝STUB で書いた「デッキの上から公開する」に1枚多く公開するかを問う（答えは `value` に焼き込む）。 */
export function askRevealPlusOneStub(stub: StubAction, ctx: ExecCtx): ExecResult {
  return needsInteraction(addLog(ctx, 'デッキの上から1枚多く公開しますか？'), {
    type: 'CHOOSE', count: 1, options: [
      { id: 'plus', label: '1枚多く公開する', action: { ...stub, value: 'plus' } as EffectAction, available: true },
      { id: 'keep', label: 'そのまま公開する', action: { ...stub, value: 'keep' } as EffectAction, available: true },
    ],
  });
}

/** 上から2枚を公開し、宣言した数字と同じレベルのシグニをすべて手札／エナゾーンへ（公式FAQ `WX06-033`＝両方当てはまれば両方）。 */
export function revealTwoByDeclaredLevel(declared: number | undefined, to: 'hand' | 'energy', ctx: ExecCtx): ExecCtx {
  const seen = ctx.ownerState.deck.slice(0, 2);
  const hits = seen.filter(n => {
    const c = cardOf(ctx.cardMap, n);
    return declared !== undefined && isSigniCard(c) && parseInt(c?.Level ?? '', 10) === declared;
  });
  const name = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;
  return addLog({
    ...ctx, lastProcessedCards: hits,
    ownerState: { ...ctx.ownerState, deck: ctx.ownerState.deck.filter(n => !hits.includes(n)), [to]: [...ctx.ownerState[to], ...hits] },
  }, `デッキの上から2枚を公開：${seen.map(name).join('・')}→${hits.length ? `${hits.map(name).join('・')}を${to === 'hand' ? '手札' : 'エナゾーン'}へ` : '不一致'}`);
}

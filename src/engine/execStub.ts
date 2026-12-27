import type { Owner } from '../types';
import type { EffectAction, EffectTarget, StubAction } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';
import { done, addLog } from './execUtils';
import { releaseUsingCard } from './usingCards';
import { execStubPart1 } from './execStubPart1';
import { execStubPart2 } from './execStubPart2';
import { execStubPart3 } from './execStubPart3';

/** 使ったカード自身を動かす処理。使用中はチェックゾーンに居るので、控えておいた行き先へ置いてから動かす。 */
const SELF_MOVING_STUBS: ReadonlySet<string> = new Set([
  'RETURN_SELF_ARTS_TO_LRIG_DECK', 'INTERNAL_ARTS_RECYCLE_EXECUTE', 'EXILE_SELF_AFTER_USE', 'CHECK_ZONE_FLIP_FREE_GROW',
  'PIECE_FLIP_SELF_TO_FIELD', 'RETURN_SELF_SPELL_TO_HAND', 'EXILE_FROM_CHECK_ZONE',
]);
function releaseSelfMover(stub: StubAction, ctx: ExecCtx): ExecCtx {
  if (!ctx.ownerState.using_cards?.length) return ctx;
  const selfSoul = stub.id === 'SOUL_OP' && (stub.soulOp?.kind === 'self_to_lrig_deck' || stub.soulOp?.kind === 'self_to_under_center');
  if (!selfSoul && !SELF_MOVING_STUBS.has(stub.id)) return ctx;
  const id = stub.id === 'EXILE_FROM_CHECK_ZONE' ? ctx.ownerState.last_effect_used_card : ctx.sourceCardNum;
  const [ownerState, otherState] = releaseUsingCard(ctx.ownerState, ctx.otherState, id);
  return ownerState === ctx.ownerState ? ctx : { ...ctx, ownerState, otherState };
}

export function execStub(
  stub: StubAction,
  ctx: ExecCtx,
  exec: (action: EffectAction, ctx: ExecCtx) => ExecResult,
  transferToHandTrashCandidates: (target: EffectTarget, ctx: ExecCtx) => string[],
  zoneTargetCandidates: (target: EffectTarget, owner: Owner, ctx: ExecCtx) => string[],
): ExecResult {
  ctx = releaseSelfMover(stub, ctx);
  return (
    execStubPart1(stub, ctx, exec, transferToHandTrashCandidates, zoneTargetCandidates) ??
    execStubPart2(stub, ctx, exec) ??
    execStubPart3(stub, ctx, exec) ??
    done(stub.id === 'FLIP_SELF_ON_TARGETED' ? ctx : addLog(ctx, `[STUB: ${stub.id}]`))  // FLIP_SELF_ON_TARGETED＝対象になった時点で `targetDodgeFlip.ts` が処理済み
  );
}

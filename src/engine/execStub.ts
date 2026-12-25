import type { Owner } from '../types';
import type { EffectAction, EffectTarget, StubAction } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';
import { done, addLog } from './execUtils';
import { execStubPart1 } from './execStubPart1';
import { execStubPart2 } from './execStubPart2';
import { execStubPart3 } from './execStubPart3';

export function execStub(
  stub: StubAction,
  ctx: ExecCtx,
  exec: (action: EffectAction, ctx: ExecCtx) => ExecResult,
  transferToHandTrashCandidates: (target: EffectTarget, ctx: ExecCtx) => string[],
  zoneTargetCandidates: (target: EffectTarget, owner: Owner, ctx: ExecCtx) => string[],
): ExecResult {
  return (
    execStubPart1(stub, ctx, exec, transferToHandTrashCandidates, zoneTargetCandidates) ??
    execStubPart2(stub, ctx, exec) ??
    execStubPart3(stub, ctx, exec) ??
    done(stub.id === 'FLIP_SELF_ON_TARGETED' ? ctx : addLog(ctx, `[STUB: ${stub.id}]`))  // FLIP_SELF_ON_TARGETED＝対象になった時点で `targetDodgeFlip.ts` が処理済み
  );
}

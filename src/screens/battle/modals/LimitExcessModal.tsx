// リミット超過のルール処理（§5.3 `O-532`・RULES.md `R-44`/`R-48`）で、持ち主が落とす1体を選ぶモーダル。
// 🔑**選ぶのは1体ずつ**＝落としたら funnel が測り直してもう一度問う（公式ルールの「1体ずつ選んで」）。
// ⚠**キャンセルは無い**＝ルール処理なので選ばない自由が無い（閉じても盤面が超過なら即座に出し直される）。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import type { LimitExcessPlan } from '../limitExcess';
import { ZoneTileRow } from './ZoneTile';

interface LimitExcessModalProps {
  ctx: BattleModalCtx;
  plan: LimitExcessPlan | null;
  onPick: (zoneIndex: number) => void;
}

export function LimitExcessModal(p: LimitExcessModalProps) {
  const { my, loading, battleCardMap } = p.ctx;
  const plan = p.plan;
  if (!plan || (plan.excess <= 0 && plan.countExcess <= 0)) return null;
  // 🆕2026-12-05＝体数の上限（《白羅星　サタン》ほか）を超えているときも同じ窓で1体ずつ選ぶ。
  const byCount = plan.excess <= 0;
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 3600,
      backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(95vw, 380px)', textAlign: 'center',
        display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ color: C.textSub, fontSize: 15, fontWeight: 'bold', margin: 0 }}>{byCount ? '場に出せるシグニの数を超過' : 'リミット超過'}</p>
        <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
          {byCount
            ? <>シグニ {plan.levels.size}体 / 上限 {plan.countCap}体（あと{plan.countExcess}体）。トラッシュに置くシグニを1体選択してください。</>
            : <>レベル合計（リミット消費） {plan.total} / リミット {plan.limit === Infinity ? '∞' : plan.limit}
          （あと{plan.excess}下げる）。トラッシュに置くシグニを1体選択してください。</>}
        </p>
        <ZoneTileRow state={my} mine cardMap={battleCardMap} loading={loading}
          view={zi => {
            const level = plan.levels.get(zi) ?? 0;
            const cost = plan.costs.get(zi);
            const ok = plan.candidateZones.includes(zi);
            return { disabled: !ok, testId: `limit-excess-zone-${zi}`,
              note: ok ? `Lv${level}${cost !== level ? `（消費${cost}）` : ''}` : undefined, onPick: () => p.onPick(zi) };
          }} />
      </div>
    </div>,
    document.body,
  );
}

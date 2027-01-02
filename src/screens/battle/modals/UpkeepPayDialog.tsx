// センタールリグのアップ条件（「〜を支払わないかぎりアップしない」）の支払いダイアログ。
// 🆕2026-12-24＝支払うエナ／捨てる手札をプレイヤーが選ぶ（旧＝エナの後ろ・手札の先頭を自動で払っていた）。
import { useState } from 'react';
import type { CardData, PlayerState } from '../../../types';
import { C } from '../../../components/BoardComponents';
import { confirmColor } from '../ui/pickStyle';
import { upkeepConditions, upkeepEnergyNeed, type UpkeepPay } from '../cost/upkeepCost';
import { CostCardPicker } from './CostCardPicker';
import { ModalTitle } from './ModalParts';

export function UpkeepPayDialog(p: {
  my: PlayerState; cardMap: Map<string, CardData>;
  onPay: (pays: UpkeepPay[]) => void; onDecline: () => void;
}) {
  const { my } = p;
  const [mode, setMode] = useState<UpkeepPay['mode'] | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  // 🆕2026-12-26＝条件を重ねて受けていれば1つずつ順に払う（選んだ分は次の候補から外す）。
  const conds = upkeepConditions(my);
  const [pays, setPays] = useState<UpkeepPay[]>([]);
  const cond = conds[pays.length] ?? conds[0];
  const energyNeed = cond ? upkeepEnergyNeed(cond) : 1;
  const used = new Set(pays.flatMap(x => x.picks));
  const zoneOf = (m: UpkeepPay['mode']) => (m === 'energy' ? my.energy : my.hand).filter(n => !used.has(n));
  const pay = (one: UpkeepPay) => {
    const next = [...pays, one];
    setPicks([]);
    setMode(null);
    if (next.length >= conds.length) p.onPay(next); else setPays(next);
  };
  const needOf = (m: UpkeepPay['mode']) => (m === 'energy' ? energyNeed : 1);
  /** 選ぶ余地が無ければそのまま払う。 */
  const start = (m: UpkeepPay['mode']) => {
    if (zoneOf(m).length <= needOf(m)) { pay({ mode: m, picks: zoneOf(m) }); return; }
    setPicks([]);
    setMode(m);
  };
  const main = (disabled: boolean) => ({
    padding: '10px 0', borderRadius: 8, border: 'none', backgroundColor: confirmColor(true), opacity: disabled ? 0.4 : 1,
    color: C.text, fontSize: 14, fontWeight: 'bold', cursor: 'pointer',
  } as const);
  const sub = { padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent',
    color: C.textDim, fontSize: 14, cursor: 'pointer' } as const;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.85)',
      display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(88vw, 340px)', maxHeight: '85vh', overflowY: 'auto', textAlign: 'center' }}>
        <div style={{ marginBottom: 6 }}><ModalTitle>センタールリグにアップ条件があります</ModalTitle></div>
        {conds.length > 1 && (
          <p style={{ color: C.text, fontSize: 13, margin: '0 0 8px' }}>{`${conds.length}つのうち${pays.length + 1}つ目（すべて支払うとアップします）`}</p>
        )}
        <p style={{ color: C.textDim, fontSize: 12, margin: '0 0 20px' }}>
          {cond === 'pay_colorless3' ? '《無》×3を支払わないかぎりアップしません。'
            : cond === 'discard_or_colorless1' ? '手札を1枚捨てるか《無》×1を支払わないかぎりアップしません。'
            : '《無》×1を支払わないかぎりアップしません。'}
        </p>
        {mode ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <CostCardPicker label={mode === 'energy' ? '支払うエナを選択' : '捨てる手札を選択'} candidates={zoneOf(mode)}
              count={needOf(mode)} cardMap={p.cardMap} testIdPrefix="upkeep-pick" value={picks} onChange={setPicks} />
            <button data-testid="upkeep-submit" disabled={picks.length !== needOf(mode)} onClick={() => pay({ mode, picks })}
              style={main(picks.length !== needOf(mode))}>
              アップする
            </button>
            <button onClick={() => setMode(null)} style={sub}>戻る</button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {cond === 'discard_or_colorless1' && (
              <button data-testid="upkeep-discard" onClick={() => start('discard')} disabled={zoneOf('discard').length < 1} style={main(zoneOf('discard').length < 1)}>
                手札を1枚捨ててアップ
              </button>
            )}
            <button data-testid="upkeep-energy" onClick={() => start('energy')} disabled={zoneOf('energy').length < energyNeed} style={main(zoneOf('energy').length < energyNeed)}>
              《無》×{energyNeed}を支払ってアップ
            </button>
            <button data-testid="upkeep-decline" onClick={p.onDecline} style={sub}>支払わずダウンのままにする</button>
          </div>
        )}
      </div>
    </div>
  );
}

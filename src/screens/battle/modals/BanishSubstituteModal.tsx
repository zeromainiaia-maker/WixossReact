// F-3 身代わりバニッシュ選択（防御側＝自分のシグニがバニッシュされる場合の任意置換）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { sourceCardCaption } from '../ui/effectSourceInfo';

interface BanishSubstituteModalProps {
  ctx: BattleModalCtx;
  handleBanishSubstituteChoice: (optionIndex: number | null) => void;
}

export function BanishSubstituteModal(p: BanishSubstituteModalProps) {
  const { my, loading, battleCardMap } = p.ctx;
  const { handleBanishSubstituteChoice } = p;
  return (
    <>
      {my.pending_banish_substitute && createPortal(
        <div style={{
          position: 'fixed', inset: 0, zIndex: 4600,
          backgroundColor: 'rgba(0,0,0,0.92)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        }}>
          {(() => {
            const pend = my.pending_banish_substitute!;
            const victimName = battleCardMap.get(pend.victimNum)?.CardName ?? pend.victimNum;
            return (
              <div style={{
                backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                padding: '24px 20px', width: 'min(92vw, 360px)',
                display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
              }}>
                <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>身代わりバニッシュ</p>
                <p style={{ color: C.textSub, fontSize: 13, margin: 0 }}>
                  《{victimName}》がバニッシュされます。身代わりの方法を選べます。
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '55vh', overflowY: 'auto' }}>
                  {pend.options.map((opt, i) => {
                    // 🆕§5.3 `O-58` 段2＝victim に付いている札を対価にする2枝を足した。
                    //   ⚠**アクセ除外はダウンが付く**ので、ラベルで必ず明示する（選ぶ判断が変わる）。
                    const nameOf = (n: string) => battleCardMap.get(n)?.CardName ?? n;
                    const label = opt.kind === 'sacrifice'
                      ? `《${nameOf(opt.sacrificeNum)}》を代わりにバニッシュ`
                      : opt.kind === 'trash_charm'
                        ? `付いている【チャーム】をトラッシュして回避`
                        : opt.kind === 'exile_acce'
                          ? `《${nameOf(opt.acceNum)}》をゲームから除外して回避（このシグニはダウンする）`
                          // 🆕§5.3 `O-531`＝下からカードN枚をトラッシュして回避（枚数は原文どおり payload から）。
                          : opt.kind === 'trash_under'
                            ? (opt.underZoneIndex !== undefined
                              ? `《${nameOf(opt.sourceNum)}》の下から${opt.cardNums?.map(n => `《${nameOf(n)}》`).join('と') ?? `カード${opt.count}枚`}をトラッシュして回避`
                              : `このシグニの下から${opt.cardNums?.map(n => `《${nameOf(n)}》`).join('と') ?? `カード${opt.count}枚`}をトラッシュして回避`)
                          : opt.kind === 'leave_move'
                            ? opt.label
                          : opt.kind === 'banish_shield'
                            ? `《${nameOf(opt.sourceNum)}》の能力でバニッシュされない（その能力を失う）`
                          : opt.kind === 'acce_self_trash'
                            ? `付いている【アクセ】《${nameOf(opt.sourceNum)}》をトラッシュに置いて回避`
                          : opt.kind === 'self_down'
                            ? '代わりにこのシグニをダウンする'
                          : opt.kind === 'trash_acce'
                            ? `付いている【アクセ】《${nameOf(opt.acceNum)}》をトラッシュして回避`
                          : opt.kind === 'down_under_energy'
                            ? `このシグニをダウンし、下の《${nameOf(opt.underNum)}》とエナの《${nameOf(opt.energyNum)}》をトラッシュして回避`
                          : opt.costType === 'lifeCrash'
                            ? `ライフクロス${opt.amount}枚をクラッシュして回避`
                          : opt.costType === 'discardSpell'
                            ? `手札から${opt.cardNums?.map(n => `《${nameOf(n)}》`).join('と') ?? `スペル${opt.amount}枚`}を捨てて回避`
                            : `《${nameOf(opt.sourceNum)}》の下から${opt.cardNums?.map(n => `《${nameOf(n)}》`).join('と') ?? `スペル${opt.amount}枚`}をトラッシュして回避`;
                    // 🆕2026-10-01＝どのカードの効果で身代われるのかを添える（効果の選択肢の出所表示）。
                    const caption = sourceCardCaption(opt.sourceNum, battleCardMap);
                    return (
                      <button key={i} onClick={() => handleBanishSubstituteChoice(i)} disabled={loading}
                        style={{ padding: '11px 8px', flexShrink: 0, borderRadius: 8, border: 'none', backgroundColor: '#e53935',
                          color: '#fff', fontSize: 14, fontWeight: 'bold', cursor: loading ? 'default' : 'pointer' }}>
                        {label}
                        {caption && <span data-testid="option-source-caption" style={{ display: 'block', fontSize: 11, fontWeight: 'normal', opacity: 0.85, marginTop: 2 }}>{caption}</span>}
                      </button>
                    );
                  })}
                  {/* 強制の置換（`WX22-034-E2`）は断れない＝置くカードだけを選ぶ。 */}
                  {!pend.options.some(o => 'mandatory' in o && o.mandatory) && <button onClick={() => handleBanishSubstituteChoice(null)} disabled={loading}
                    style={{ padding: '11px 0', borderRadius: 8, border: C.borderUI, backgroundColor: C.bgButton,
                      color: C.textSub, fontSize: 14, cursor: loading ? 'default' : 'pointer' }}>
                    身代わりしない（{victimName}をバニッシュ）
                  </button>}
                </div>
              </div>
            );
          })()}
        </div>,
        document.body,
      )}
    </>
  );
}

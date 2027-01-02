// ライフバースト確認（自分のチェックゾーン）＋相手クラッシュ確認（読み取り専用）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import type { PlayerState } from '../../../types';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { isLifeBurstSuppressed } from '../attack/lifeBurstSuppress';
import { burstDeclareWaiting } from '../attack/burstDeclare';
import { crashedCardThatGoesFirst } from '../attack/crashOrder';
import { confirmColor } from '../ui/pickStyle';
import { CARD_SIZE } from '../ui/cardSizes';
import { btnPx } from '../../../utils/battleSettings';

interface LifeBurstCheckModalProps {
  ctx: BattleModalCtx;
  matchesAllZoneBurstGrant: (cardNum: string, ownerState: PlayerState) => boolean;
  handleLifeBurstResponse: (activate: boolean, targetCardNum?: string) => void;
}

export function LifeBurstCheckModal(p: LifeBurstCheckModalProps) {
  const { my, op, isMyTurn, loading, battleCardMap, effectsMap } = p.ctx;
  const { matchesAllZoneBurstGrant, handleLifeBurstResponse } = p;
  return (
    <>
      {/* ライフバースト確認（自分のチェックゾーンにカードがある場合）
          ⚠**解決中の効果（`pending_effect`）がある間は出さない**＝効果の途中で自分のライフをクラッシュすると
          （「ライフクロス１枚をクラッシュする：…を対象とし」等・live 12効果）、ここで「エナに送る」を押した瞬間に
          `performLifeBurstResponse` の `clearPending` が**進行中の対象選択を捨てて帰結が消えていた**。
          CPU 側のチェックゾーン処理は元から `pending_effect` を待つ（人間側だけ待っていなかった）。 */}
      {my.field.check && !p.ctx.bs.pending_effect && !burstDeclareWaiting(my, p.ctx.bs) && createPortal(
        <div style={{
          position: 'fixed', inset: 0, zIndex: 4500,
          backgroundColor: 'rgba(0,0,0,0.92)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 20,
        }}>
          {(() => {
            // 🆕§5.3 `O-613`＝使うと宣言した1枚があれば、それを先に片付ける（止められたか・発動するか）。
            const declared = my.burst_declared?.cardNum;
            const allCrashCards = declared ? [declared] : [my.field.check!, ...(my.pending_crashed_cards ?? [])];
            const cardCount = allCrashCards.length;
            // WD14-001 / WX17-036: 付与された【ライフバースト】も含めて判定（burstFilter 一致のみ）
            const hasBurstOf = (cardNum: string) => battleCardMap.get(cardNum)?.LifeBurst === '1'
              || (effectsMap.get(cardNum) ?? []).some(e => e.effectType === 'LIFE_BURST')
              || matchesAllZoneBurstGrant(cardNum, my);
            // ライフバーストの発動しないカードがあれば、それを先にエナへ（`crashOrder.ts`）。
            const mustGoFirst = !!crashedCardThatGoesFirst(allCrashCards, n => hasBurstOf(n) && !isLifeBurstSuppressed(n, my, op, !isMyTurn, effectsMap, battleCardMap));
            const modalWidth = cardCount === 1 ? 'min(88vw, 320px)' : `min(96vw, ${160 * cardCount + 40}px)`;
            return (
              <div style={{
                backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                padding: '24px 20px', width: modalWidth,
                display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
              }}>
                <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>
                  {cardCount === 1 ? 'ライフクロスクラッシュ' : 'ダブルクラッシュ（好きな順番でバースト選択）'}
                </p>
                {mustGoFirst && <p style={{ color: C.textSub, fontSize: 12, margin: 0 }}>先に、ライフバーストのないカードをエナに送ってください</p>}
                <div style={{ display: 'flex', gap: 12, justifyContent: 'center', alignItems: 'flex-start' }}>
                  {allCrashCards.map((cardNum, idx) => {
                    const card = battleCardMap.get(cardNum);
                    const hasBurst = hasBurstOf(cardNum);
                    // ⚠**カードごとに判定する**（§5.3 `O-177`）＝`suppress_life_burst` は
                    //   `true`（このターン全部）だけでなく **`TargetFilter`（条件つき）**を取りうる。
                    //   素の truthy 判定に戻すと条件つきが全部止める側へ化ける。
                    const burstSuppressed = isLifeBurstSuppressed(cardNum, my, op, !isMyTurn, effectsMap, battleCardMap);
                    return (
                      <div key={cardNum + idx} style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                        flex: 1,
                        borderRadius: 8,
                        border: `1px solid ${C.borderUI}`,
                        padding: '8px 6px',
                      }}>
                        {card ? (
                          <>
                            <CardThumb card={card} num={cardNum} tapZoom style={{ ...CARD_SIZE.life, borderRadius: 6, boxShadow: hasBurst ? `0 0 12px ${C.accent}` : 'none' }} />
                            <p style={{ color: C.textSub, fontSize: 11, fontWeight: 'bold', margin: 0 }}>
                              {card.CardName}
                            </p>
                          </>
                        ) : (
                          <div style={{ ...CARD_SIZE.life, backgroundColor: C.bgButton, borderRadius: 6 }} />
                        )}
                        {hasBurst && !burstSuppressed ? (
                          <>
                            <p style={{ color: C.accent, fontSize: 11, fontWeight: 'bold', margin: 0 }}>
                              ライフバーストあり
                            </p>
                            <button onClick={() => handleLifeBurstResponse(true, cardNum)}
                              disabled={loading || mustGoFirst}
                              style={{ width: '100%', padding: `${btnPx(8)} 0`, borderRadius: 8, border: 'none',
                                backgroundColor: confirmColor(!loading && !mustGoFirst),
                                color: C.text, fontSize: btnPx(12), fontWeight: 'bold',
                                cursor: loading || mustGoFirst ? 'default' : 'pointer' }}>
                              ライフバースト発動
                            </button>
                            {!declared && <button onClick={() => handleLifeBurstResponse(false, cardNum)}
                              disabled={loading}
                              style={{ width: '100%', padding: `${btnPx(8)} 0`, borderRadius: 8, border: C.borderUI,
                                backgroundColor: 'transparent',
                                color: C.textDim, fontSize: btnPx(12),
                                cursor: loading ? 'default' : 'pointer' }}>
                              エナに送る
                            </button>}
                          </>
                        ) : (
                          <>
                            {hasBurst && burstSuppressed && (
                              <p style={{ color: C.textDim, fontSize: 10, margin: 0 }}>{declared ? 'ライフバーストは止められた' : 'バースト抑制中'}</p>
                            )}
                            {!hasBurst && (
                              <p style={{ color: C.textFaint, fontSize: 10, margin: 0 }}>ライフバーストなし</p>
                            )}
                            <button onClick={() => handleLifeBurstResponse(false, cardNum)}
                              disabled={loading}
                              style={{ width: '100%', padding: `${btnPx(8)} 0`, borderRadius: 8, border: 'none',
                                backgroundColor: loading ? C.disabled : C.bgButton,
                                color: C.text, fontSize: btnPx(12), fontWeight: 'bold',
                                cursor: loading ? 'default' : 'pointer' }}>
                              エナに送る
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>,
        document.body,
      )}

      {/* 相手のライフクロスクラッシュ確認（攻撃側・読み取り専用）。
          🔴2026-12-30 報告 4eb05226＝効果の途中の選択があるうちは出さない（旧＝選択画面を覆って操作できなくなった。バーストは効果を最後まで処理してから）。 */}
      {!my.field.check && op.field.check && !p.ctx.bs.pending_effect && !burstDeclareWaiting(op, p.ctx.bs) && createPortal(
        <div style={{
          position: 'fixed', inset: 0, zIndex: 4400,
          backgroundColor: 'rgba(0,0,0,0.80)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 20,
        }}>
          <div style={{
            backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
            padding: '24px 20px', width: 'min(88vw, 320px)',
            display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
          }}>
            {(() => {
              const checkCard = battleCardMap.get(op.field.check!);
              const hasBurst = checkCard?.LifeBurst === '1';
              return (
                <>
                  <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>
                    相手のライフクロスクラッシュ
                  </p>
                  {checkCard ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                      <CardThumb card={checkCard} num={op.field.check!} tapZoom style={{ ...CARD_SIZE.life, borderRadius: 6, boxShadow: hasBurst ? `0 0 14px ${C.accent}` : 'none' }} />
                      <p style={{ color: C.textSub, fontSize: 13, fontWeight: 'bold', margin: 0 }}>
                        {checkCard.CardName}
                      </p>
                    </div>
                  ) : (
                    <div style={{ ...CARD_SIZE.life, backgroundColor: C.bgButton, borderRadius: 6, margin: '0 auto' }} />
                  )}
                  <p style={{ color: hasBurst ? C.accent : C.textFaint, fontSize: 13, fontWeight: 'bold', margin: 0 }}>
                    {hasBurst ? 'ライフバーストあり' : 'ライフバーストなし'}
                  </p>
                  <p style={{ color: C.textGhost, fontSize: 11, margin: 0 }}>
                    相手の応答を待っています…
                  </p>
                </>
              );
            })()}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

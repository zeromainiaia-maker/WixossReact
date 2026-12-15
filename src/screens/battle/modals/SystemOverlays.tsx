// 相手のLOOK_AND_REORDER 観戦表示＋長押し拡大オーバーレイ＋終了ボタン（常時固定）。BattleScreen.tsx から Stage 1 で抽出。
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { effectWaitingLine } from '../effectSourceInfo';
import { PEEK_UI_ATTR } from '../ChoicePeek';

interface SystemOverlaysProps {
  ctx: BattleModalCtx;
  expandedPickImgUrl: string | null;
  setShowEndConfirm: Dispatch<SetStateAction<boolean>>;
  /** 🆕2026-12-15＝デバッグ対戦だけ＝↺ の左に「デバッグ用」ボタンを出す。 */
  onDebug?: () => void;
}

export function SystemOverlays(p: SystemOverlaysProps) {
  const { bs, user, battleCardMap, setExpandedPickImgUrl } = p.ctx;
  const { expandedPickImgUrl, setShowEndConfirm, onDebug } = p;
  return (
    <>
      {/* 🆕2026-10-01＝**相手が効果の選択肢を選んでいる間の帯**（画面は塞がない）。
          旧＝並べ替え（LOOK_AND_REORDER・下の専用表示）以外は何も出ず、相手が何を処理中か分からなかった。
          🆕2026-12-16（ユーザー要望）＝赤い枠で強調し「操作できない」ことも書く＋画面の縁を赤く光らせる
          （相手の選択が終わるまで盤面の操作は出ない＝`cardActions.ts` の `effectResolving`）。
          ⚠縁の枠は `PEEK_UI_ATTR` を付け z を `OVERLAY_MIN_Z` 未満にする＝「盤面を見る」の選択画面に数えない。 */}
      {bs.pending_effect &&
       (bs.pending_effect.respondPlayerId ?? bs.pending_effect.sourcePlayerId) !== user.id &&
       bs.pending_effect.interaction.type !== 'LOOK_AND_REORDER' &&
       createPortal(
        <OppWaitingBanner testId="effect-waiting" line={effectWaitingLine(bs.pending_effect, user.id, battleCardMap)}
          sub="⛔ 選択が終わるまで操作できません" />,
        document.body,
      )}
      {/* 🆕2026-12-16（ユーザー要望）＝**相手のガード応答待ち**も同じ赤い帯（攻撃側の盤面の操作は `awaitingOppGuard` で止めている）。
          守る側の条件は `GuardResponseDialog` と同じ（ライフバーストのチェック中・クラッシュの置き換え中は出さない）。 */}
      {!bs.pending_effect && (() => {
        const opSt = bs.host_id === user.id ? bs.guest_state : bs.guest_id === user.id ? bs.host_state : null;
        if (!opSt?.field?.lrig_attacked || opSt.field.check || opSt.pending_life_crash_replace) return null;
        return createPortal(
          <OppWaitingBanner testId="guard-waiting" line="相手がガードするかを選択中…" sub="⛔ 応答が終わるまで操作できません" />,
          document.body,
        );
      })()}
      {/* ===== 相手のLOOK_AND_REORDER 観戦表示（公開する=両者表示 / 見る=待機のみ） ===== */}
      {bs.pending_effect &&
       (bs.pending_effect.respondPlayerId ?? bs.pending_effect.sourcePlayerId) !== user.id &&
       bs.pending_effect.interaction.type === 'LOOK_AND_REORDER' && (() => {
        const inter = bs.pending_effect.interaction;
        const pe = bs.pending_effect;
        const srcCard = battleCardMap.get(pe.sourceCardNum);
        if (!inter.private) {
          // 公開する：相手にもカードを表示（非インタラクティブ）
          return createPortal(
            <div style={{ position: 'fixed', inset: 0, zIndex: 3999,
              backgroundColor: 'rgba(0,0,0,0.80)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
              <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
                padding: '20px 16px', width: 'min(95vw, 380px)',
                display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
                  {srcCard?.CardName ?? pe.sourceCardNum}の効果（公開）
                </p>
                <p style={{ color: C.textDim, fontSize: 12, margin: 0, textAlign: 'center' }}>
                  相手がカードを確認・並べ替え中...
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {inter.cards.map((cardNum, i) => {
                    const c = battleCardMap.get(cardNum);
                    return (
                      <div key={cardNum} style={{ display: 'flex', alignItems: 'center', gap: 8,
                        backgroundColor: C.bgButton, borderRadius: 6, padding: '6px 8px' }}>
                        <span style={{ color: C.textDim, fontSize: 11, width: 16 }}>{i + 1}</span>
                        <img src={c?.ImgURL} alt={c?.CardName} draggable={false}
                          onClick={() => setExpandedPickImgUrl(c?.ImgURL ?? null)}
                          style={{ width: 36, height: 50, objectFit: 'cover', borderRadius: 3, flexShrink: 0, cursor: 'pointer' }}
                          onError={e2 => { const img = e2.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                        <span style={{ color: C.textSub, fontSize: 12, flex: 1 }}>{c?.CardName ?? cardNum}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body,
          );
        }
        // 見る：カードは非表示、待機メッセージのみ
        return createPortal(
          <div style={{ position: 'fixed', bottom: 80, left: '50%', transform: 'translateX(-50%)',
            zIndex: 3999, backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 8,
            padding: '8px 20px', pointerEvents: 'none' }}>
            <p style={{ color: C.textDim, fontSize: 13, margin: 0 }}>
              相手がデッキを確認しています...
            </p>
          </div>,
          document.body,
        );
      })()}

      {/* ===== 長押し拡大オーバーレイ（全モーダル共通） ===== */}
      {expandedPickImgUrl && createPortal(
        <div
          onPointerDown={() => setExpandedPickImgUrl(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 9000,
            backgroundColor: 'rgba(0,0,0,0.85)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer' }}>
          <img src={expandedPickImgUrl} alt=""
            draggable={false}
            style={{ maxWidth: '85vw', maxHeight: '80vh', borderRadius: 8, objectFit: 'contain' }} />
        </div>,
        document.body,
      )}

      {/* 終了ボタン（常に最前面に固定 — エラーで画面が固まっても操作できる） */}
      {createPortal(
        <div data-choice-peek-allow="" style={{ position: 'fixed', top: 6, right: 8, zIndex: 9998, display: 'flex', gap: 6 }}>
          {onDebug && (
            <button data-testid="debug-open" onClick={onDebug}
              style={{
                padding: '4px 10px', borderRadius: 4,
                border: '1px solid #7a5a1a', backgroundColor: 'rgba(60,40,0,0.75)',
                color: '#ffcf6b', cursor: 'pointer', fontSize: 11,
              }}
            >
              デバッグ用
            </button>
          )}
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '4px 10px', borderRadius: 4,
              border: '1px solid #444', backgroundColor: 'rgba(0,0,0,0.55)',
              color: '#666', cursor: 'pointer', fontSize: 11,
              backdropFilter: 'blur(4px)',
            }}
          >
            ↺
          </button>
          <button
            onClick={() => setShowEndConfirm(true)}
            style={{
              padding: '4px 10px', borderRadius: 4,
              border: '1px solid #444', backgroundColor: 'rgba(0,0,0,0.55)',
              color: '#666', cursor: 'pointer', fontSize: 11,
              backdropFilter: 'blur(4px)',
            }}
          >
            終了
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * 🆕2026-12-16（ユーザー要望）＝**相手の応答待ちの赤い帯**（効果の選択中・ガード応答待ち）＋画面の縁の赤い点滅。
 * ⚠縁の枠は `PEEK_UI_ATTR` を付け z を `OVERLAY_MIN_Z` 未満にする＝「盤面を見る」の選択画面に数えない。
 */
function OppWaitingBanner({ testId, line, sub }: { testId: string; line: string; sub: string }) {
  return (
    <>
      <style>{`@keyframes oppChoicePulse { 0%,100% { box-shadow: inset 0 0 0 3px rgba(255,60,60,0.9); } 50% { box-shadow: inset 0 0 0 3px rgba(255,60,60,0.35); } }`}</style>
      <div {...{ [PEEK_UI_ATTR]: '' }} data-testid={`${testId}-frame`}
        style={{ position: 'fixed', inset: 0, zIndex: 3100, pointerEvents: 'none', animation: 'oppChoicePulse 1.6s ease-in-out infinite' }} />
      <div data-testid={`${testId}-banner`}
        style={{ position: 'fixed', top: 8, left: '50%', transform: 'translateX(-50%)', zIndex: 4700,
          maxWidth: 'calc(100vw - 32px)', padding: '6px 14px', borderRadius: 8, pointerEvents: 'none',
          backgroundColor: 'rgba(70,0,0,0.92)', border: '2px solid #ff4d4d', color: '#fff', fontSize: 12,
          boxShadow: '0 0 12px rgba(255,60,60,0.6)', textAlign: 'center',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        <div data-testid={`${testId}-line`} style={{ fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis' }}>{line}</div>
        <div style={{ color: '#ffb3b3', fontSize: 11, marginTop: 1 }}>{sub}</div>
      </div>
    </>
  );
}

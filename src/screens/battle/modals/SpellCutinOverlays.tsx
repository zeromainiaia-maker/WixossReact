// スペルカットイン カード拡大＋スペル発動待機中（発動側）オーバーレイ。BattleScreen.tsx から Stage 1 で抽出。
import { isSpellTargetDeclaration } from '../declaredModes';
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';

interface SpellCutinOverlaysProps {
  ctx: BattleModalCtx;
  cutinSpellZoomed: boolean;
  setCutinSpellZoomed: Dispatch<SetStateAction<boolean>>;
}

export function SpellCutinOverlays(p: SpellCutinOverlaysProps) {
  const { bs, user, battleCardMap, setExpandedPickImgUrl } = p.ctx;
  const { cutinSpellZoomed, setCutinSpellZoomed } = p;
  return (
    <>
      {/* スペルカットイン カード拡大 */}
      {cutinSpellZoomed && bs.pending_spell && (() => {
        const zCard = battleCardMap.get(bs.pending_spell.card_num);
        if (!zCard) return null;
        return createPortal(
          <div
            onClick={() => setCutinSpellZoomed(false)}
            onTouchEnd={e => { e.preventDefault(); setCutinSpellZoomed(false); }}
            style={{ position: 'fixed', inset: 0, zIndex: 5000,
              backgroundColor: 'rgba(0,0,0,0.85)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
            <img src={zCard.ImgURL} alt={zCard.CardName} draggable={false}
              style={{ maxWidth: '80vw', maxHeight: '70vh', borderRadius: 10, objectFit: 'contain' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
            <span style={{ color: C.textFaint, fontSize: 12 }}>タップで閉じる</span>
          </div>,
          document.body,
        );
      })()}

      {/* スペル発動待機中（発動側） */}
      {bs.pending_spell && bs.pending_spell.caster_id === user.id && !isSpellTargetDeclaration(bs) && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 3200,
          backgroundColor: 'rgba(0,0,0,0.70)',
          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
            padding: '28px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(() => {
              const spellCard = battleCardMap.get(bs.pending_spell.card_num);
              return (
                <>
                  {spellCard && (
                    <img src={spellCard.ImgURL} alt={spellCard.CardName}
                      style={{ width: 60, height: 84, objectFit: 'cover', borderRadius: 6, margin: '0 auto' }}
                      onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                  )}
                  <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0 }}>
                    {spellCard?.CardName ?? 'スペル'} 発動中
                  </p>
                  {/* 🆕2026-12-08（バグ報告 `8c33e3e3`）＝相手が使ったカットイン（打ち消さずに解決したもの）。
                      旧＝自分のスペルが出続けるだけで、相手が何を使ったか分からなかった。 */}
                  {(bs.pending_spell.cutins_used ?? []).filter(u => u.by !== user.id).map((u, i) => {
                    const c = battleCardMap.get(u.card_num);
                    return (
                      <div key={`${u.card_num}-${i}`} data-testid="spell-cutin-used"
                        style={{ display: 'flex', alignItems: 'center', gap: 8, backgroundColor: C.bgButton,
                          borderRadius: 6, padding: '6px 8px', textAlign: 'left' }}>
                        <img src={c?.ImgURL} alt={c?.CardName} draggable={false}
                          onClick={() => setExpandedPickImgUrl(c?.ImgURL ?? null)}
                          style={{ width: 36, height: 50, objectFit: 'cover', borderRadius: 3, flexShrink: 0, cursor: 'pointer' }}
                          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                        <span style={{ color: C.textSub, fontSize: 12 }}>相手のカットイン：{c?.CardName ?? u.card_num}</span>
                      </div>
                    );
                  })}
                  <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
                    {bs.pending_effect && (bs.pending_effect.respondPlayerId ?? bs.pending_effect.sourcePlayerId) !== user.id
                      ? '相手がカットインの効果を処理しています...'
                      : '相手のカットイン応答を待っています...'}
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

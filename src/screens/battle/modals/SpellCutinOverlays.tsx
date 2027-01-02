// スペル発動待機中（発動側）オーバーレイ。BattleScreen.tsx から Stage 1 で抽出。
import { isSpellTargetDeclaration } from '../ui/declaredModes';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { CARD_SIZE } from '../ui/cardSizes';

interface SpellCutinOverlaysProps {
  ctx: BattleModalCtx;
}

export function SpellCutinOverlays(p: SpellCutinOverlaysProps) {
  const { bs, user, battleCardMap } = p.ctx;
  return (
    <>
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
                    <CardThumb card={spellCard} num={bs.pending_spell.card_num} tapZoom style={{ ...CARD_SIZE.pick, borderRadius: 6, margin: '0 auto' }} />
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
                        <CardThumb card={c} num={u.card_num} tapZoom style={{ ...CARD_SIZE.row, borderRadius: 3, flexShrink: 0 }} />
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

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { CardData } from '../../../types';
import { cardOf } from '../../../engine/effectExecutor';
import type { CheerAttackTarget } from '../cheerAttack';
import { zoneName } from '../zoneChoiceLayout';
import { CardThumb } from './CardThumb';
import { PICK_SIZE, PICK_TINT, confirmColor, pickBorder } from '../pickStyle';

interface CheerAttackTargetModalProps {
  /** アタックするチアゾーンのシグニ。 */
  attacker: string;
  targets: CheerAttackTarget[];
  cardMap: Map<string, CardData>;
  powers: ReadonlyMap<string, number>;
  loading: boolean;
  onAttack: (zone: number) => void;
  onCancel: () => void;
}

/**
 * チアゾーンのシグニのアタック先を、効果の対象選択と同じ「カード画像＋ゾーン番号」で選ぶ（報告 `236446d7`・§5.3 `O-597`）。
 * 並びは盤面の見た目どおり（相手の場は左右が反転する）。空きゾーンも選べる（何も起きない）。
 */
export function CheerAttackTargetModal(p: CheerAttackTargetModalProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const name = cardOf(p.cardMap, p.attacker)?.CardName ?? p.attacker;
  const target = p.targets.find(t => t.zone === picked);
  return createPortal(
    <div data-testid="cheer-attack-modal" style={{ position: 'fixed', inset: 0, zIndex: 3600, backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '20px 16px', width: 'min(95vw, 400px)', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ color: C.text, fontSize: 15, fontWeight: 'bold', margin: 0, textAlign: 'center',
          padding: '6px 8px', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 6 }}>
          《{name}》の攻撃先を、相手のシグニゾーンから選択してください
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          {[...p.targets].sort((a, b) => b.zone - a.zone).map(t => {
            const card = t.signi ? cardOf(p.cardMap, t.signi) : undefined;
            const selected = picked === t.zone;
            return (
              <button key={t.zone} data-testid={`cheer-attack-zone-${t.zone}`} onClick={() => setPicked(t.zone)}
                style={{ padding: 4, borderRadius: 6, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                  border: pickBorder(selected, 'pick'), backgroundColor: selected ? PICK_TINT.pick : C.bgButton }}>
                {card
                  ? <CardThumb card={card} style={{ ...PICK_SIZE, borderRadius: 4 }} />
                  : <span style={{ ...PICK_SIZE, display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: C.textDim, fontSize: 11, lineHeight: 1.5 }}>空き<br />（何も起きない）</span>}
                <span style={{ fontSize: 11, color: '#9abcbc' }}>{zoneName(t.zone, false)}</span>
                {t.signi && <span style={{ fontSize: 11, color: C.text }}>{(p.powers.get(t.signi) ?? 0).toLocaleString()}</span>}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={p.onCancel} disabled={p.loading}
            style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI,
              backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
            キャンセル
          </button>
          <button data-testid="cheer-attack-confirm" disabled={p.loading || !target} onClick={() => { if (target) p.onAttack(target.zone); }}
            style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none', backgroundColor: confirmColor(!!target, true),
              color: C.text, fontSize: 14, fontWeight: 'bold', cursor: target ? 'pointer' : 'default' }}>
            アタックする
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

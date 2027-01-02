import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import type { ResonaPaymentItem, ResonaSummonCandidate } from '../play/resonaSummon';
import { resonaCombinedOptions, resonaFieldCardAt, resonaPaymentOptions, validateResonaSelection } from '../play/resonaSummon';
import { signiLimitCost } from '../../../engine/signiLimitCost';
import { paidFieldLevels } from '../cpu/cpuSummon';
import { summonZoneBlock, summonZoneBlockLabel } from '../gate/summonZoneGate';
import { zoneName } from '../ui/zoneChoiceLayout';
import type { BattleModalCtx } from './types';
import { ZoneTileRow } from './ZoneTile';
import { PICK_TINT, pickBorder } from '../ui/pickStyle';
import { backdropCancel } from '../ui/modalBackdrop';
import { CancelButton, MODAL_BUTTONS, ModalTitle } from './ModalParts';

interface Props {
  ctx: BattleModalCtx;
  pending: ResonaSummonCandidate | null;
  selected: ResonaPaymentItem[];
  setSelected: (next: ResonaPaymentItem[]) => void;
  close: () => void;
  execute: (zoneIndex: number) => void;
  fieldSigniTotal: number;
  lrigLimit: number;
  zIndex?: number;
}

export function ResonaSummonModal({ ctx, pending, selected, setSelected, close, execute, fieldSigniTotal, lrigLimit, zIndex = 3550 }: Props) {
  if (!pending) return null;
  const { my, op, battleCardMap, effectsMap, isMyTurn, loading } = ctx;
  const key = (i: ResonaPaymentItem) => `${i.zone}:${i.index}`;
  const chosen = (i: ResonaPaymentItem) => selected.some(s => key(s) === key(i));
  const cardNum = (i: ResonaPaymentItem) => getCardNum(i.zone === 'field'
    ? resonaFieldCardAt(my, i.index) ?? ''   // 🆕§5.3 `O-542`(a)＝添字3はチアゾーン
    : (i.zone === 'hand' ? my.hand : my.energy)[i.index] ?? '');
  const sourceName = (z: ResonaPaymentItem['zone']) => z === 'hand' ? '手札' : z === 'energy' ? 'エナゾーン' : '場';
  const toggle = (item: ResonaPaymentItem) => {
    if (chosen(item)) return setSelected(selected.filter(s => key(s) !== key(item)));
    if (pending.payment.combined) return setSelected([...selected, item]);
    const group = item.group ?? 0;
    const limit = pending.payment.groups[group].count;
    const inGroup = selected.filter(s => (s.group ?? 0) === group);
    if (inGroup.length < limit) setSelected([...selected, item]);
  };
  const sections = pending.payment.combined
    ? [{ label: '合計', items: resonaCombinedOptions(my, pending.payment, battleCardMap) }]
    : pending.payment.groups.map((g, group) => ({
      label: g.label ?? `${sourceName(g.zone)}から${g.count}枚`,
      items: resonaPaymentOptions(my, g, battleCardMap).map(index => ({ zone: g.zone, index, group })),
    }));
  const selectionValid = validateResonaSelection(my, pending.payment, { items: selected }, battleCardMap);
  const paidLimit = paidFieldLevels(my, { items: selected }, battleCardMap);
  const resonaCard = cardOf(battleCardMap, pending.cardNum);
  const resonaCost = signiLimitCost(resonaCard, parseInt(resonaCard?.Level ?? '0', 10) || 0);

  return createPortal(
    <div {...backdropCancel(close, loading)} style={{ position: 'fixed', inset: 0, zIndex, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '22px 18px', width: 'min(92vw, 680px)', textAlign: 'center' }}>
        <ModalTitle>{cardOf(battleCardMap, pending.cardNum)?.CardName ?? pending.cardNum} の【出現条件】</ModalTitle>
        <p style={{ color: C.textDim, fontSize: 12, margin: '6px 0 14px' }}>{pending.appearance.rawText}</p>
        {sections.map((section, si) => (
          <div key={si} style={{ marginBottom: 12 }}>
            <p style={{ color: C.textSub, fontSize: 13, margin: '6px 0' }}>{section.label}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
              {section.items.map(item => (
                <button key={key(item)} data-testid={`resona-payment-${item.zone}-${item.index}`} onClick={() => toggle(item)}
                  style={{ padding: '9px 10px', borderRadius: 7, border: pickBorder(chosen(item), 'pay', C.borderUI), backgroundColor: chosen(item) ? PICK_TINT.pay : C.bgButton, color: C.text, cursor: 'pointer' }}>
                  {item.zone === 'field' ? zoneName(item.index, true) : sourceName(item.zone)}: 
                  {battleCardMap.get(cardNum(item))?.CardName ?? cardNum(item)}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p style={{ color: selectionValid ? C.textSub : '#ffaaaa', fontSize: 13, margin: '12px 0 8px' }}>
          {selectionValid ? '支払い確定後、召喚先を選択' : '枚数・グループ・合計条件を満たすカードを選択'}
        </p>
        <div style={{ maxWidth: 380, margin: '0 auto' }}>
          <ZoneTileRow state={my} mine cardMap={battleCardMap} loading={loading}
            view={zi => {
              const paid = selected.some(i => i.zone === 'field' && i.index === zi);
              const occupied = (my.field.signi[zi]?.length ?? 0) > 0 && !paid;
              const overLimit = fieldSigniTotal - paidLimit + resonaCost > lrigLimit;
              const block = summonZoneBlock({
                my, op, cardNum: pending.cardNum, zoneIndex: zi, cardMap: battleCardMap, effectsMap, isActorTurn: isMyTurn,
                paidFieldCount: selected.filter(i => i.zone === 'field' && i.index < 3).length,
              });
              return { disabled: !selectionValid || occupied || overLimit || block !== null, testId: `resona-zone-${zi}`,
                note: occupied ? '使用中' : block ? summonZoneBlockLabel(block, my, zi) : overLimit ? 'リミット超過' : paid ? '支払いで空く' : undefined,
                danger: !occupied && (overLimit || block !== null), onPick: () => execute(zi) };
            }} />
        </div>
        <div style={{ ...MODAL_BUTTONS, marginTop: 14 }}><CancelButton onClick={close} loading={loading} /></div>
      </div>
    </div>,
    document.body,
  );
}

// コストと使用条件の検査（`npm run census:usecost -- --play`）の盤面づくり。
// 1つの効果について「ちょうど払える盤面」「1つだけ足りない盤面」「使用条件を満たさない盤面」「回数を使い切った盤面」を作る。
// ⚠どの盤面にも**条件に合わない札（おとり）**を混ぜる＝おとりで払えたら、それだけで不具合だと分かる。
import { pairedFaceOf } from '../utils/deckBuildLimits';
import { appearancePayment } from '../screens/battle/play/resonaSummon';
import type { AppearanceCondition } from '../types/effects';
import type { CardData, PlayerState } from '../types';
import type { CardEffect, Condition, EffectCost, TargetFilter } from '../types/effects';
import { matchesFilter } from '../engine/effectExecutor';
import { usageIdOf } from '../engine/usageKey';

export type Route = 'signi' | 'lrig' | 'assist' | 'key' | 'hand' | 'trash' | 'energy' | 'summon' | 'grow' | 'assistgrow' | 'keyset' | 'arts' | 'piece' | 'spell' | 'craftspell' | 'resona' | 'resonaout';
export interface Job { card: string; effectId: string; route: Route; variant: string; seed: number; /** 相手のスペルに割り込んで使う（スペルカットインの窓） */ cut?: boolean; /** 使う時期＝main 自分のメイン／atk 自分のアタックフェイズ／opp 相手のアタックフェイズ（書かなければ印刷どおりの最初の時期） */ when?: 'main' | 'atk' | 'opp' | 'signi' | 'lrig' | 'oppmain' | 'oppsigni' | 'opplrig'; /** 他のカードから付与された能力（付与のしかた） */ grant?: 'key' | 'lrig' | 'player' | 'signi' }
export interface Built { my: PlayerState; op: PlayerState; phase: string; myTurn: boolean; self: string; spell?: string; cards: CardData[]; notes: string[]; tap: { zone: string; id?: string } }

type C = EffectCost & Record<string, unknown>;
const COLORS = ['白', '赤', '青', '緑', '黒'];
const isSigni = (c: CardData) => c.Type === 'シグニ';
const lvOf = (c: CardData | undefined) => parseInt(c?.Level ?? '', 10) || 0;

export class Maker {
  private n = 0;
  private pool: CardData[];
  readonly byNum: Map<string, CardData>;
  readonly all: CardData[];
  constructor(all: CardData[]) {
    this.all = all;
    this.byNum = new Map(all.map(c => [c.CardNum, c]));
    // 効果の少ない札から使う（盤面に余計な能力を持ち込まない）
    const w = (c: CardData) => ((c as { effects?: unknown[] }).effects?.length ?? 0) * 2 + (/マルチエナ|ガード/.test(`${c.EffectText}`) || c.Guard === '1' ? 9 : 0) + (/[/／]/.test(c.Color ?? '') ? 3 : 0) + (/シグニ|スペル/.test(c.Type) ? 0 : 1) + lvOf(c) * 0.1;
    this.pool = all.filter(c => /^(シグニ|スペル|アーツ|レゾナ)$/.test(c.Type) && !(c.Type === 'シグニ' && pairedFaceOf(c.CardNum))).sort((a, b) => w(a) - w(b));
  }
  id(num: string) { this.n += 1; return `${num}#${this.n}`; }
  card(id: string) { return this.byNum.get(id.split('#')[0]); }
  /** 絞り込みに合う札を n 枚（名前・レベル・クラスの組み合わせの条件つき）。 */
  pick(f: TargetFilter | undefined, n: number, k?: { distinct?: string; same?: string; sharedColor?: string }, extra?: (c: CardData) => boolean): string[] {
    const ok = this.pool.filter(c => (c.Type !== 'レゾナ' || JSON.stringify(f ?? '').includes('レゾナ')) && (!f || matchesFilter(c, f)) && (f?.cardType || !f ? /シグニ|スペル|アーツ|レゾナ/.test(c.Type) : /シグニ|スペル/.test(c.Type)) && (extra?.(c) ?? true) && (f?.cardType || c.Type !== 'アーツ' && c.Type !== 'レゾナ'));
    if (k?.same && ok[0]) return Array.from({ length: n }, () => this.id(ok[0].CardNum));
    const out: string[] = [], seen = new Set<string>();
    const keys = (c: CardData) => k?.distinct === 'level' ? [c.Level] : k?.distinct === 'class' ? (c.CardClass ?? '').split(/[/／：:]/) : k?.distinct === 'classDiffers' ? [c.CardClass] : k?.distinct === 'color' ? [c.Color] : [c.CardName];
    for (const c of ok) {
      if (out.length >= n) break;
      if (k?.sharedColor && c.Color !== '赤') continue;
      if (keys(c).some(x => seen.has(x ?? ''))) continue;
      keys(c).forEach(x => seen.add(x ?? '')); out.push(this.id(c.CardNum));
    }
    while (!k && out.length < n && ok[0]) out.push(this.id(ok[0].CardNum));
    return out;
  }
  /** 絞り込みに合わない札（おとり）。 */
  decoy(f: TargetFilter | undefined, extra?: (c: CardData) => boolean) {
    const c = this.pool.find(x => isSigni(x) && (!f || !matchesFilter(x, f)) && (extra?.(x) ?? true)) ?? this.pool.find(x => x.Type === 'スペル' && (!f || !matchesFilter(x, f)));
    return c ? [this.id(c.CardNum)] : [];
  }
  ena(color: string) {
    const c = this.pool.find(x => isSigni(x) && (color === '無' ? x.Color === '無' || x.Color === '無色' : x.Color === color))!;
    return this.id(c.CardNum);
  }
}

const synth = (num: string, type: string, o: Partial<CardData>): CardData => ({ CardNum: num, CardName: `検査用${num}`, Type: type, Level: '4', Limit: '60', Color: '白', CardClass: '', Power: '', EffectText: '', BurstText: '', Cost: '', GrowCost: '', Restriction: '', Timing: '', Team: '', Guard: '', Coin: '', Story: '', ImgURL: '', effects: [], ...o }) as unknown as CardData;

/** 手札の捨て方の指定をまとめて「組」にする。 */
export function handGroups(c: C): { count: number; filter?: TargetFilter; k?: { distinct?: string } }[] {
  const g: { count: number; filter?: TargetFilter; k?: { distinct?: string } }[] = [];
  if (c.discard) g.push({ count: c.discard, filter: c.discardFilter });
  if (c.discardGroups) g.push(...c.discardGroups);
  if (c.handDiscardSigni) { const h = c.handDiscardSigni; g.push({ count: h.count, k: h.selectionConstraint as never, filter: { cardType: 'シグニ', ...(h.color ? { color: h.color } : {}), ...(h.story ? { story: h.story } : {}), ...(h.level ? { level: h.level } : {}), ...((h as { hasLifeBurst?: boolean }).hasLifeBurst ? { hasLifeBurst: true } : {}), ...((h as { filter?: TargetFilter }).filter ?? {}) } as TargetFilter }); }
  if (c.discardVariable) g.push({ count: c.discardVariable.min, filter: c.discardVariable.filter });
  if (c.handToEnergy) g.push(c.handToEnergy);
  if (c.handToUnderSelf) g.push({ ...c.handToUnderSelf, k: c.handToUnderSelf.selectionConstraint as never });
  if (c.handBottomDeck) g.push({ count: c.handBottomDeck });
  return g;
}

/** 足りなくできるコスト（1つずつ欠けた盤面を作る）。 */
export function shortKeys(eff: CardEffect): string[] {
  const c = (eff.cost ?? {}) as C, out: string[] = [];
  if ((c.energy ?? []).some(e => e.count > 0)) out.push('energy');
  if (handGroups(c).some(g => g.count > 0)) out.push('hand');
  for (const k of ['energyTrash', 'energyTrashGroups', 'coin', 'exceed', 'down_self', 'fieldTrash', 'fieldTrashGroups', 'fieldBanish', 'fieldToDeckTop', 'fieldToLrigTrash', 'fieldDown', 'lrigDown', 'underSelfTrash',
    'underAnySigniTrash', 'attachedOrUnderTrash', 'charmTrash', 'acceTrash', 'chargeCounterRemove', 'removeOppVirus', 'trashExile', 'trashToDeckBottom', 'beat_signi', 'beat_signi_from_trash', 'lifeTrash', 'life_crash', 'lifeToHand',
    'deckTrash', 'trashArtsFromLrigDeck', 'exileLrigFromLrigDeck', 'collab', 'trapToHand', 'multiZoneExile', 'selfPowerDown'] as const) {
    if (!c[k]) continue;
    if (k === 'fieldTrash' && c.fieldTrash!.upToCount) continue;
    if (k === 'trashExile' && c.trashExile!.self) continue;
    out.push(k);
  }
  if ((c.charmTrashVariable?.min ?? 0) > 0) out.push('charmTrashVariable');
  return out;
}

/** 使用条件を満たすように盤面を整える。 */
function satisfy(c: Condition | undefined, m: Maker, b: Built, lrig: CardData, al: CardData, ar: CardData) {
  if (!c) return;
  const x = c as unknown as Record<string, never> & { type: string; owner?: string; value: number; operator?: string; filter?: TargetFilter; minCount?: number; conditions?: Condition[]; story?: string; color?: string; colors?: string[]; team?: string; condText?: string; allFieldLrigs?: boolean; minLrigs?: number; excludeSelf?: boolean; distinctName?: boolean };
  const { my, op } = b, who = x.owner === 'opponent' ? op : my;
  const want = x.operator === 'lte' || x.operator === 'eq' || x.operator === 'gte' ? x.value : x.operator === 'lt' ? x.value - 1 : x.operator === 'gt' ? x.value + 1 : x.value;
  const resize = (l: string[], n: number) => { while (l.length > n) l.pop(); while (l.length < n) l.push(m.ena('白')); };
  switch (x.type) {
    case 'AND': x.conditions!.forEach(y => satisfy(y, m, b, lrig, al, ar)); return;
    case 'OR': satisfy(x.conditions![b.my.hand.length % 1], m, b, lrig, al, ar); return;
    case 'HAS_CARD_IN_FIELD': {
      const f = { ...x.filter } as TargetFilter & Record<string, unknown>, sides = x.owner === 'any' ? [op] : [who];
      const types = [f.cardType].flat().filter(Boolean) as string[];
      if (types.includes('ルリグ')) { const cs = [lrig, al, ar], need = x.minCount ?? 1; let k = 0; for (const q of [al, ar, lrig]) { if (k >= need) break; if (q.Color === '白' && f.color !== '白' && (q as { used?: boolean }).used) continue; if ((q as { used?: boolean }).used) continue; if (f.color) q.Color = String(f.color); (q as { used?: boolean }).used = true; k += 1; } void cs; return; }
      if (f.cardName && !f.cardType) {
        const real = m.all.find(q => (q.CardName ?? '').includes(f.cardName!));
        if (real?.Type === 'キー') { who.field.key_piece = m.id(real.CardNum); return; }
        if (real && /ルリグ/.test(real.Type)) { if (b.tap.zone === 'my-lrig-slot-center') al.CardName = real.CardName; else lrig.CardName = real.CardName; return; }
      }
      const { crossState, hasAcce, hasCharm, ...rest } = f;
      for (const s of sides) {
        const same = (x as unknown as { samePower?: boolean }).samePower, got = m.pick({ ...rest, cardType: rest.cardType ?? 'シグニ' } as TargetFilter, x.minCount ?? 1, same ? { same: '1' } : undefined);
        for (const g of got) { let z = s.field.signi.findIndex((q, i) => !q?.length && !(s === my && b.self && i === 1 && b.tap.zone === 'reserve1')); if (z < 0) z = 2; s.field.signi[z] = [g]; }
        const z = s.field.signi.findIndex(q => q?.length);
        if (crossState) s.field.cross_state = [0, 1, 2].map(i => i === z) as never;
        if (hasAcce) (s.field.signi_acce ??= [null, null, null] as never)[z] = m.pick(undefined, 1) as never;
        if (hasCharm) (s.field.signi_charms ??= [null, null, null] as never)[z] = m.pick(undefined, 1)[0] as never;
      }
      return;
    }
    case 'LRIG_LEVEL': if (who === op) { b.notes.push(`oplv${want}`); return; } if (x.allFieldLrigs) { al.Level = '1'; ar.Level = '1'; } lrig.Level = String(want); return;
    case 'LRIG_COLOR': lrig.Color = x.color!; return;
    case 'LRIG_STORY': lrig.CardClass = x.story!; return;
    case 'LRIG_TEAM_COUNT': for (const q of [lrig, al, ar]) q.Team = x.team!; return;
    case 'LRIG_ANY_TEAM_COUNT': for (const q of [lrig, al, ar]) q.Team = 'NoLimit'; return;
    case 'FIELD_LRIG_COLOR_COUNT': lrig.Color = '白'; al.Color = '赤'; ar.Color = '青'; return;
    case 'FIELD_LRIGS_HAVE_COLORS': [al, ar, lrig].forEach((q, i) => { if (x.colors![i]) q.Color = x.colors![i]; }); return;
    case 'TRASH_COUNT': resize(who.trash, want); return;
    case 'HAND_COUNT': resize(who.hand, want); return;
    case 'ENERGY_COUNT': resize(who.energy, want); return;
    case 'LIFE_COUNT': resize(who.life_cloth, want); return;
    case 'LIFE_COMPARE_OPP': resize(my.life_cloth, 2); resize(op.life_cloth, 5); return;
    case 'CHARM_COUNT': who.field.signi = [0, 1, 2].map(i => who.field.signi[i] ?? m.pick({ cardType: 'シグニ' }, 1)) as never; who.field.signi_charms = [0, 1, 2].map(() => m.pick(undefined, 1)[0]) as never; return;
    case 'IS_OPPONENT_TURN': b.myTurn = false; b.phase = 'ATTACK_ARTS_OP'; return;
    case 'FIELD_COUNT': my.field.signi = [null, null, null]; return;
    case 'TRASH_HAS_CARD': who.trash.push(...m.pick(x.filter, x.minCount ?? 1, x.distinctName ? { distinct: 'name' } : undefined)); return;
    case 'FIELD_ATTACHED_COUNT': my.field.signi[0] = [...m.pick(undefined, want), ...m.pick({ cardType: 'シグニ' }, 1)]; return;
    case 'GAME_PIECE_USED': { const f = x.filter as TargetFilter; const p = m.all.find(q => matchesFilter(q, f)); if (p) { my.game_pieces_used_nums = [p.CardNum] as never; my.lrig_trash.push(m.id(p.CardNum)); } return; }
    case 'THIS_CARD_HAS_UNDER': while (my.field.lrig.length < (x.minCount ?? 1) + 1) my.field.lrig.unshift(m.id('ZZ-U白')); return;
    case 'THIS_CARD_IS_ACCED': (my.field.signi_acce ??= [null, null, null] as never)[1] = m.pick(undefined, 1) as never; return;
    case 'THIS_CARD_IS_ARMORED': my.field.signi_armor = [false, true, false] as never; return;
    case 'SELF_POWER_GTE': my.temp_power_mods = [...(my.temp_power_mods ?? []), { cardNum: b.self, delta: x.value }] as never; return;
    case 'BEAT_CONDITION': {
      const t = x.condText!.normalize('NFKC'), n = Number(/(\d+)枚/.exec(t)?.[1] ?? 1);
      const lv = /レベル(\d)[~～〜](\d)が各/.exec(t), lv2 = /レベル([\d、,]+)が各/.exec(t), hi = /レベル(\d)以上が(\d)枚/.exec(t);
      const one = (l: number) => m.pick({ cardType: 'シグニ', level: l }, 1);
      my.field.beat_zone = lv ? Array.from({ length: +lv[2] - +lv[1] + 1 }, (_, i) => one(+lv[1] + i)).flat() : lv2 ? lv2[1].split(/[、,]/).flatMap(l => one(+l))
        : /以下/.test(t) ? [] : hi ? m.pick({ cardType: 'シグニ', level: { min: +hi[1] } }, +hi[2]) : m.pick({ cardType: 'シグニ', level: 2 }, n);
      return;
    }
    case 'EICHI_LEVEL_SUM': {
      const rest = x.value - (my.field.signi.some(z => z?.at(-1) === b.self) ? lvOf(m.card(b.self)) : 0);   // 場に無い札（トラッシュの【起】）のレベルは合計に入らない
      let left = rest;
      for (const z of [0, 2]) { const l = Math.min(4, left); if (l <= 0) break; const g = m.pick({ cardType: 'シグニ', level: l, story: '英知' } as TargetFilter, 1); my.field.signi[z] = g.length ? g : m.pick({ cardType: 'シグニ', level: l }, 1); left -= l; }
      return;
    }
    default: return;
  }
}
/** 使用条件を崩す（満たさない盤面）。評価器で「満たさない」と確かめるのは呼び出し側。 */
function violate(b: Built, m: Maker, lrig: CardData, al: CardData, ar: CardData) {
  const { my, op } = b;
  for (const q of [lrig, al, ar]) { q.Team = ''; q.Color = '無'; q.Level = '1'; }
  op.field.signi = [null, null, null];
  my.life_cloth = my.life_cloth.slice(0, 5); while (my.life_cloth.length < 5) my.life_cloth.push(m.ena('白'));
  op.life_cloth = op.life_cloth.slice(0, 1); op.hand = [...op.hand, m.ena('白'), m.ena('白')]; op.energy = Array.from({ length: 5 }, () => m.ena('白'));
}

export function build(m: Maker, job: Job, eff: CardEffect): Built {
  const card = m.byNum.get(job.card)!, c = (eff.cost ?? {}) as C, short = job.variant.startsWith('short:') ? job.variant.slice(6) : '';
  const lrig = synth('ZZ-LRIG', 'ルリグ', { Level: '5', CardClass: (card.Restriction ?? '').replace(/限定/g, '').split(/[/／]/)[0] || '検査' });
  const al = synth('ZZ-AL', 'アシストルリグ', { Level: '2' }), ar = synth('ZZ-AR', 'アシストルリグ', { Level: '2' });
  const unders = COLORS.map(k => synth(`ZZ-U${k}`, 'ルリグ', { Level: '1', Color: k }));
  const oplrig = synth('ZZ-OP', 'ルリグ', { Level: '3' });
  const plain = (n: number, id: () => string) => Array.from({ length: n }, id);
  const side = (): PlayerState => ({ deck: plain(20, () => m.ena('白')), lrig_deck: [], hand: [], life_cloth: plain(5, () => m.ena('白')), trash: [], lrig_trash: [], energy: [], coins: 0, bonds: [],
    field: { lrig: [], signi: [null, null, null], signi_down: [false, false, false], signi_frozen: [false, false, false], assist_lrig_l: [], assist_lrig_r: [], check: null, key_piece: null, free_zone: [],
      signi_traps: [null, null, null], signi_charms: [null, null, null], signi_acce: [null, null, null], signi_virus: [0, 0, 0] } }) as unknown as PlayerState;
  const my = side(), op = side(), f = my.field;
  const self = m.id(job.card);
  const b: Built = { my, op, phase: 'MAIN', myTurn: true, self, cards: [lrig, al, ar, ...unders, oplrig], notes: [], tap: { zone: '' } };
  f.lrig = [m.id('ZZ-LRIG')]; f.assist_lrig_l = [m.id('ZZ-AL')]; f.assist_lrig_r = [m.id('ZZ-AR')];
  op.field.lrig = [`ZZ-OP#g1`];
  op.field.signi = [m.pick({ cardType: 'シグニ' }, 1), m.pick({ cardType: 'シグニ' }, 1), null] as never;
  op.hand = plain(2, () => m.ena('赤'));

  // ── 札の置き場所 ──
  const place = { signi: () => { f.signi[1] = [self]; b.tap = { zone: 'my-signi-zone-1' }; },
    lrig: () => { f.lrig = [self]; b.tap = { zone: 'my-lrig-slot-center' }; }, assist: () => { f.assist_lrig_l = [self]; b.tap = { zone: 'my-lrig-slot-assist-l' }; },
    key: () => { f.key_piece = self; b.tap = { zone: 'my-lrig-slot-key' }; }, hand: () => { my.hand.push(self); b.tap = { zone: 'hand', id: self }; },
    trash: () => { my.trash.push(self); b.tap = { zone: 'my-trash', id: self }; }, energy: () => { my.energy.push(self); b.tap = { zone: 'my-energy', id: self }; },
    summon: () => { my.hand.push(self); b.tap = { zone: 'hand', id: self }; }, spell: () => { my.hand.push(self); b.tap = { zone: 'hand', id: self }; },
    resona: () => { f.signi[1] = [self]; b.tap = { zone: 'my-signi-zone-1' }; },
    grow: () => { my.lrig_deck.push(self); b.phase = 'GROW'; b.tap = { zone: 'grow' }; lrig.Level = String(lvOf(card) - 1); lrig.CardClass = card.CardClass; lrig.Color = card.Color; },
    assistgrow: () => { my.lrig_deck.push(self); b.tap = { zone: 'my-lrig-slot-assist-l' }; al.Level = String(lvOf(card) - 1); al.CardClass = card.CardClass; al.Color = card.Color; },
    keyset: () => { my.lrig_deck.push(self); b.tap = { zone: 'my-lrig-dk', id: self }; }, arts: () => { my.lrig_deck.push(self); b.tap = { zone: 'my-lrig-dk', id: self }; },
    resonaout: () => { my.lrig_deck.push(self); const pf = pairedFaceOf(job.card); if (pf) my.lrig_deck.push(m.id(pf)); b.tap = { zone: 'my-lrig-dk', id: self }; },
    piece: () => { my.lrig_deck.push(self); b.tap = { zone: 'my-lrig-dk', id: self }; }, craftspell: () => { my.lrig_deck.push(self); b.tap = { zone: 'my-lrig-dk', id: self }; } } as Record<Route, () => void>;
  if (job.grant && job.grant !== 'signi') {
    b.tap = { zone: 'my-lrig-slot-center' }; b.self = f.lrig[0];
    if (job.grant === 'key') f.key_piece = self; else if (job.grant === 'player') my.game_granted_effects = [eff]; else my.lrig_granted_auto_effects = [eff];
  } else place[job.route]();
  if (job.grant === 'signi') my.granted_effects = { [self]: [eff] };
  const T = (eff.timing ?? []) as string[];
  if (!['summon', 'grow', 'spell', 'craftspell'].includes(job.route) && !T.includes('MAIN') && T.some(t => /ATTACK/.test(t))) b.phase = 'ATTACK_ARTS';
  // ── コスト ──
  const less = (k: string, n: number) => (short === k ? n - 1 : n);
  // グロウ・キー・アシスト・スペルなど、札そのもののコスト（印刷コスト）は常に足りるように持たせる
  if (/^(grow|assistgrow|keyset)$/.test(job.route)) for (const [, col, n] of (card.GrowCost || card.Cost || '').replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).matchAll(/《(.)》×(\d+)/g)) my.energy.push(...plain(+n, () => m.ena(col)));
  const energies = (c.energy ?? []).flatMap(e => plain(e.count, () => (e as { anyOfColors?: string[] }).anyOfColors?.[0] ?? e.color));
  if (short === 'energy') { const i = Math.max(0, energies.findIndex(k => k !== '無')); const lost = energies.splice(i, 1)[0]; if (lost !== '無' && lost) energies.push(COLORS.find(k => k !== lost && !energies.includes(k)) ?? '無'); }
  if (c.colorlessPayableCenterColors) for (let i = 0; i < energies.length; i++) if (energies[i] === '無') energies[i] = lrig.Color;
  if (c.colorlessPayableColors) for (let i = 0; i < energies.length; i++) if (energies[i] === '無') energies[i] = c.colorlessPayableColors[0];
  if (short !== 'energy') for (const t of c.costScaling ?? []) {
    if (t.direction === 'increase') energies.push(...plain(JSON.stringify(t.counts).includes('declaredChoose') ? 4 : 10, () => t.amount[0].color));
    else { const free = energies.filter(k => k === '無').length; if (free > 8) { const keep = energies.filter(k => k !== '無'); energies.length = 0; energies.push(...keep, ...plain(free - 8, () => '無')); } }
  }
  if (job.route === 'assistgrow' && short !== 'energy') for (const e of new Set(energies)) energies.push(e, e);   // グロウの支払いに色の札を使っても足りるように
  my.energy.push(...energies.map(k => (k === '無' ? m.ena('無') : m.ena(k))));
  handGroups(c).forEach((g, i) => { const n = i === 0 ? less('hand', g.count) : g.count; my.hand.push(...m.pick(g.filter, n, g.k)); if (g.filter) my.hand.push(...m.decoy(g.filter)); if (g.k && short === 'hand' && n > 0) my.hand.push(m.id(my.hand.find(q => q !== self)!.split('#')[0])); });
  if (c.discardUpTo) my.hand.push(...m.pick(undefined, c.discardUpTo));
  if (c.energyTrash) { const n = less('energyTrash', c.energyTrash.count); my.energy.push(...m.pick(c.energyTrash.filter, n, c.energyTrash.selectionConstraint as never), ...(c.energyTrash.filter ? m.decoy(c.energyTrash.filter) : [])); }
  c.energyTrashGroups?.forEach((g, i) => my.energy.push(...m.pick(g.filter, i === 0 ? less('energyTrashGroups', g.count) : g.count), ...m.decoy(g.filter)));
  if (c.energyTrashAll) my.energy.push(m.ena('赤'), m.ena('青'));
  if (c.discardAll) my.hand.push(m.ena('赤'), m.ena('青'));
  if (c.energyTrashColorAll) my.energy.push(m.ena(c.energyTrashColorAll), m.ena(c.energyTrashColorAll), m.ena('緑'));
  if (c.coin) my.coins = less('coin', c.coin);
  if (job.card === 'WXDi-P06-059') f.signi[0] = [...m.pick({ cardType: 'シグニ', color: '赤' } as TargetFilter, 1), ...m.pick({ cardType: 'シグニ', hasIcon: 'ライズ' } as TargetFilter, 1)];
  if (job.route === 'keyset') my.coins = (my.coins ?? 0) + Number(/《コイン》×([0-9]+)/.exec((card.Cost ?? '').normalize('NFKC'))?.[1] ?? 0);
  if (job.card === 'WXDi-P13-003A') my.hand.push(...m.pick(undefined, 5));
  if (c.exceed) { const cs = c.exceedColors ?? [], n = less('exceed', c.exceed) - (job.route === 'grow' ? 1 : 0); f.lrig = [...plain(n, () => '').map((_, i) => m.id(`ZZ-U${cs[i] ?? '緑'}`)), ...f.lrig]; if (c.exceedThisLrigOnly || cs.length) f.assist_lrig_l = [m.id('ZZ-U青'), ...(f.assist_lrig_l ?? [])]; }
  // 場（自分は中央のゾーン・ほかは左右に置く）
  const free = () => [0, 2, 1].find(z => !f.signi[z]?.length && !(z === 1 && job.route === 'summon'));
  const onField = (g: { count: number; filter?: TargetFilter; excludeSelf?: boolean }, n: number) => {
    const selfOk = !g.excludeSelf && f.signi[1]?.at(-1) === self && (!g.filter || matchesFilter(card, g.filter)) && !c.down_self || (job.route === 'summon' && !g.excludeSelf && (!g.filter || matchesFilter(card, g.filter)));
    if (selfOk && short && g.count === 1 && c[short as 'fieldTrash'] === (g as unknown)) b.notes.push('作れない');
    for (const x of m.pick({ cardType: 'シグニ', ...g.filter } as TargetFilter, Math.max(0, n - (selfOk ? 1 : 0)))) { const z = free(); if (z === undefined) { b.notes.push('場が足りない'); break; } f.signi[z] = [x]; }
    const z = free(); if (z !== undefined && g.filter) { const d = m.decoy(g.filter); if (d.length) f.signi[z] = d; }
  };
  if (c.costSubstitute?.discardFromHand && job.variant === 'extra') my.hand.push(...m.pick(c.costSubstitute.discardFromHand.filter, 3));
  for (const k of ['fieldTrash', 'fieldBanish', 'fieldToDeckTop', 'fieldToLrigTrash', 'fieldDown'] as const) if (c[k]) onField(c[k]!, less(k, c[k]!.count));
  c.fieldTrashGroups?.forEach((g, i) => { for (const x of m.pick(g.filter, i === 0 ? less('fieldTrashGroups', g.count) : g.count)) f.signi[free() ?? 0] = [x]; });
  if (c.fieldTrashAll) f.signi[0] = m.pick({ cardType: 'シグニ' }, 1);
  if (c.lrigDown || c.lrigDownVariable) { const d = c.lrigDown; if (d?.level !== undefined) { al.Level = ar.Level = String(d.level); if (job.route !== 'lrig') lrig.Level = String(d.level); } if (d?.color) [lrig, al, ar].forEach(q => { q.Color = d.color!; });
    if (short === 'lrigDown') { const tops = [f.lrig, f.assist_lrig_l, f.assist_lrig_r].filter(q => { const x = b.cards.find(y => y.CardNum === q?.at(-1)?.split('#')[0]) ?? m.card(q?.at(-1) ?? ''); return d!.level === undefined || lvOf(x) === d!.level; }).length, down = d!.centerOnly ? 3 : tops - d!.count + 1; f.lrig_down = down >= 1; if (d!.level !== undefined && lvOf(card) !== d!.level && job.route === 'lrig') { f.assist_lrig_l_down = true; if (down > 1) f.assist_lrig_r_down = true; } else { if (down >= 2) f.assist_lrig_l_down = true; if (down >= 3) f.assist_lrig_r_down = true; } } }
  if (c.down_self && short === 'down_self') { if (job.route === 'lrig') f.lrig_down = true; else if (job.route === 'assist') f.assist_lrig_l_down = true; else f.signi_down = [false, true, false]; }
  const host = () => { if (f.signi[1]?.length) return 1; f.signi[0] ??= m.pick({ cardType: 'シグニ' }, 1); return 0; };
  if (c.underSelfTrash) { const z = 1; f.signi[z] = [...m.pick(c.underSelfTrash.filter, less('underSelfTrash', c.underSelfTrash.count), c.underSelfTrash.selectionConstraint as never), ...(c.underSelfTrash.filter ? m.decoy(c.underSelfTrash.filter) : []), ...f.signi[z]!]; f.signi[0] = [...m.pick(c.underSelfTrash.filter, 2), ...m.pick({ cardType: 'シグニ' }, 1)]; }
  if (c.underAnySigniTrash) { f.signi[0] = [...m.pick(undefined, less('underAnySigniTrash', c.underAnySigniTrash.count)), ...m.pick({ cardType: 'シグニ' }, 1)]; }
  if (c.attachedOrUnderTrash && short !== 'attachedOrUnderTrash') f.signi[0] = [...m.pick(undefined, 1), ...m.pick({ cardType: 'シグニ' }, 1)];
  const charms = (n: number) => { host(); f.signi[0] ??= m.pick({ cardType: 'シグニ' }, 1); for (const z of [1, 0, 2]) { if (n <= 0) break; if (!f.signi[z]?.length) f.signi[z] = m.pick({ cardType: 'シグニ' }, 1); f.signi_charms![z] = m.pick(undefined, 1)[0]; n -= 1; } };
  if (c.charmTrash) charms(less('charmTrash', c.charmTrash));
  if (c.charmTrashVariable) charms(short === 'charmTrashVariable' ? 0 : Math.max(1, c.charmTrashVariable.min));
  // 【アクセ】は1体に1枚まで（超えた分はルール処理でトラッシュへ行く）＝別々のシグニに付ける。
  if (c.acceTrash) { host(); let n = less('acceTrash', c.acceTrash); for (const z of [1, 0, 2]) { if (n-- <= 0) break; if (!f.signi[z]?.length) f.signi[z] = m.pick({ cardType: 'シグニ' }, 1); f.signi_acce![z] = m.pick(undefined, 1) as never; } }
  if (c.chargeCounterRemove) f.signi_chokkin = [5, less('chargeCounterRemove', c.chargeCounterRemove), 5] as never;
  if (c.removeOppVirus) { let n = less('removeOppVirus', c.removeOppVirus); op.field.signi_virus = [0, 0, 0].map(() => (n-- > 0 ? 1 : 0)) as never; }
  if (c.trashExile && !c.trashExile.self) my.trash.push(...m.pick(c.trashExile.filter, less('trashExile', c.trashExile.count ?? 1) - (short && job.route === 'trash' && matchesFilter(card, c.trashExile.filter ?? {}) ? 1 : 0), c.trashExile.selectionConstraint as never), ...(c.trashExile.filter ? m.decoy(c.trashExile.filter) : []));
  if (c.trashToDeckBottom) my.trash.push(...m.pick(c.trashToDeckBottom.filter, less('trashToDeckBottom', c.trashToDeckBottom.count)), ...m.decoy(c.trashToDeckBottom.filter));
  if (c.beat_signi) { const s = typeof c.beat_signi === 'object' ? c.beat_signi : { count: c.beat_signi } as { count: number; otherCount?: number }; const n = s.otherCount ?? s.count; for (const x of m.pick({ cardType: 'シグニ' }, less('beat_signi', n))) f.signi[free() ?? 0] = [x]; if (n === 0 && short) b.notes.push('自分だけ＝足りない盤面が作れない'); if ((s as { excludeSelf?: boolean }).excludeSelf && short) f.signi[free() ?? 2] = [m.id(job.card)]; }
  if (c.beat_signi_from_trash) my.trash.push(...m.pick(c.beat_signi_from_trash.filter, less('beat_signi_from_trash', c.beat_signi_from_trash.count)), ...m.decoy(c.beat_signi_from_trash.filter));
  for (const k of ['lifeTrash', 'life_crash', 'lifeToHand'] as const) if (c[k] && short === k) my.life_cloth = my.life_cloth.slice(0, c[k]! - 1);
  if (c.deckTrash && short === 'deckTrash') my.deck = my.deck.slice(0, c.deckTrash - 1);
  if (c.trashArtsFromLrigDeck) { const t = c.trashArtsFromLrigDeck, g = { cardType: 'アーツ', ...(t.color ? { color: t.color } : {}) } as TargetFilter; my.lrig_deck.push(...m.pick(g, less('trashArtsFromLrigDeck', t.count))); if (t.color) my.lrig_deck.push(...m.pick({ cardType: 'アーツ', color: t.color === '白' ? '黒' : '白' } as TargetFilter, 1)); }
  if (c.exileLrigFromLrigDeck) { const s = synth('ZZ-X', 'ルリグ', { CardClass: c.exileLrigFromLrigDeck.story ?? '', Level: '2' }); b.cards.push(s); my.lrig_deck.push(...plain(less('exileLrigFromLrigDeck', c.exileLrigFromLrigDeck.count), () => m.id('ZZ-X')), m.id('ZZ-U白')); }
  if (c.collab) my.liver_tokens = less('collab', c.collab);
  if (c.trapToHand && short !== 'trapToHand') f.signi_traps = [m.pick(undefined, 1)[0], null, null] as never;
  if (c.multiZoneExile) c.multiZoneExile.zones.forEach((z, i) => { if (i || short !== 'multiZoneExile') my[z].push(...m.pick(c.multiZoneExile!.filter, 1)); });
  if (c.selfPowerDown) { const p = parseInt(card.Power, 10) || 0; my.temp_power_mods = [{ cardNum: self, delta: c.selfPowerDown - p - (short === 'selfPowerDown' ? 1000 : 0) }] as never; }
  if (eff.action?.type === 'ATTACH_ACCE') { const g = (eff.action as { targetFilter?: TargetFilter }).targetFilter; f.signi[0] ??= m.pick({ cardType: 'シグニ', ...g } as TargetFilter, 1); }
  // 追加・軽減のコスト（使う／使わないを両方通す盤面）
  if (c.additionalUseCost?.mandatory && job.variant !== 'extra') { const a = c.additionalUseCost; if (a.kind === 'energyTrash') my.energy.push(...plain(a.count, () => m.ena('白'))); if (a.kind === 'handDiscard') my.hand.push(...m.pick((a as { filter?: TargetFilter }).filter, a.count)); if (a.kind === 'exceed') f.lrig = [...plain(a.count, () => m.id('ZZ-U緑')), ...f.lrig]; if (a.kind === 'underSigniTrash') f.signi[0] = [...m.pick(undefined, a.count), ...m.pick({ cardType: 'シグニ' }, 1)]; if (a.kind === 'oppVirusRemove') op.field.signi_virus = [1, 1, 1] as never; }
  my.bonds = [card.CardName] as never;   // 【絆】の能力を使えるようにする
  if (job.variant === 'extra') {
    my.coins = Math.max(my.coins ?? 0, 5);
    if (c.encoreCost?.trashOwnKey) f.key_piece = m.id(m.all.find(q => q.Type === 'キー')!.CardNum);
    if (c.encoreCost?.energy) for (const e of c.encoreCost.energy) my.energy.push(...plain(e.count, () => m.ena(e.color === '無' ? '黒' : e.color)));   // 《無》は色のあるエナで払えることを見る
    if (c.encoreCost?.handDiscardSigni) my.hand.push(...m.pick({ cardType: 'シグニ', ...(c.encoreCost.handDiscardSigni.story ? { story: c.encoreCost.handDiscardSigni.story } : {}) } as TargetFilter, c.encoreCost.handDiscardSigni.count));
    if (c.boostCost) for (const e of c.boostCost) my.energy.push(...plain(e.count, () => m.ena(e.color)));
    f.lrig = [...plain(Math.max(4, c.additionalUseCost?.kind === 'exceed' ? c.additionalUseCost.count : 0), () => m.id('ZZ-U緑')), ...f.lrig];
    if (c.additionalUseCost) { const a = c.additionalUseCost; my.hand.push(...m.pick((a as { filter?: TargetFilter }).filter, a.count)); my.energy.push(...m.pick((a as { filter?: TargetFilter }).filter, a.count + (a.kind === 'energyTrash' ? 2 : 0))); f.signi[0] = [...m.pick(undefined, 2), ...m.pick({ cardType: 'シグニ' }, 1)]; op.field.signi_virus = [1, 1, 1] as never; }
    if (c.optionalDiscardCost) for (const g of c.optionalDiscardCost.groups) my.hand.push(...m.pick({ cardType: 'シグニ', color: g.color, story: g.story } as TargetFilter, g.count));
    if (c.useTimeCost) { const u = c.useTimeCost, uf = { ...(u.filter.color ? { color: u.filter.color } : {}), ...(u.filter.story?.length ? { story: u.filter.story } : {}), cardType: (u.filter.cardType ?? (u.source === 'hand' ? undefined : 'シグニ')) as never, ...(u.filter.minPower ? { powerRange: { min: u.filter.minPower } } : {}), ...(u.filter.maxLevel ? { level: { max: u.filter.maxLevel } } : {}), ...(u.filter.hasGuard ? { hasGuard: true } : {}) } as TargetFilter;
      if (u.source === 'hand') my.hand.push(...m.pick(uf, typeof u.max === 'number' ? Math.max(2, u.max) : 2)); if (u.source === 'signi_down' || u.source === 'signi_trash') m.pick(uf, 2).forEach((x, i) => { f.signi[i ? 2 : 0] = [x]; }); if (u.source === 'lrig_deck_arts') my.lrig_deck.push(...m.pick({ cardType: 'アーツ', ...(u.filter.color ? { color: u.filter.color } : {}) } as TargetFilter, 2)); if (u.source === 'key') { const k = m.all.find(q => q.Type === 'キー')!; f.key_piece = m.id(k.CardNum); } }
  }
  if (job.variant !== 'nocond') { satisfy(eff.condition, m, b, lrig, al, ar); satisfy(eff.resolveCondition as Condition | undefined, m, b, lrig, al, ar); satisfy(eff.activeCondition as unknown as Condition | undefined, m, b, lrig, al, ar); }
  else violate(b, m, lrig, al, ar);
  if (job.route === 'resonaout') {   // 【出現条件】の材料
    const plan = appearancePayment((eff as { appearanceCondition?: AppearanceCondition }).appearanceCondition)!, lack = short === 'appearance' ? 1 : 0, mats: { zone: string; id: string }[] = [];
    if (plan.combined) {
      const k = plan.combined, n = k.count ?? 2, fl = { ...k.filter, ...(k.totalLevelMin ? { level: 3 } : {}), ...(k.totalPowerMin ? { powerRange: { min: k.totalPowerMin / n } } : {}) } as TargetFilter;
      m.pick(fl, n - lack).forEach((id, i) => mats.push({ zone: k.zones[(i + job.seed) % k.zones.length], id }));
      b.notes.push(`need=${k.count ?? '?'}`);
    } else {
      const gs = plan.groups; b.notes.push(`need=${plan.chooseGroups ? '?' : gs.reduce((n, g) => n + g.count, 0)}`);
      gs.forEach((g, gi) => { if (lack && plan.chooseGroups && gi > 0) return; m.pick(g.filter, g.count - (lack && gi === gs.length - 1 ? 1 : 0)).forEach(id => mats.push({ zone: g.zone, id })); if (g.filter?.cardType === 'レゾナ' && !(lack && gi === gs.length - 1)) void 0; });
    }
    f.signi = [null, null, null];
    for (const q of mats) { const z = q.zone === 'field' ? f.signi.findIndex(x => !x?.length) : -1; if (q.zone === 'field' && z >= 0) f.signi[z] = [q.id]; else if (q.zone === 'energy') my.energy.push(q.id); else my.hand.push(q.id); }
  }
  // 【ライズ】＝重ねる先のシグニ（トラッシュから下に重ねるものも）
  const rise = job.route === 'summon' ? /【ライズ】([^（【]*)/.exec(card.EffectText ?? '')?.[1] : undefined;
  if (rise !== undefined) {
    const story = /＜(.+?)＞/.exec(rise)?.[1], color = /(白|赤|青|緑|黒)の/.exec(rise)?.[1], g = { cardType: 'シグニ', ...(story ? { story } : {}), ...(color ? { color } : {}) } as TargetFilter;
    if (/トラッシュ/.test(rise)) my.trash.push(...m.pick(g, 2)); else if (/左|右|と$/.test(rise)) m.pick(g, 3).forEach((x, i) => { f.signi[i] = [x]; }); else f.signi[0] = m.pick(g, 1);
  }
  if (/対戦相手の場に【ウィルス】が３つ以上/.test(card.EffectText ?? '') && !short) op.field.signi_virus = [1, 1, 1] as never;
  for (const k of ['fieldTrash', 'fieldBanish'] as const) if ((c[k]?.filter as { isPuppet?: boolean } | undefined)?.isPuppet && !short) { f.signi[0] = m.pick({ cardType: 'シグニ' }, 1); (f as { puppet_signi?: string[] }).puppet_signi = f.signi.map(q => q?.at(-1)).filter((q): q is string => !!q); }
  if (job.cut) {   // 対戦相手がメインフェイズに使ったスペルに割り込む
    const sp = m.all.find(q => q.Type === 'スペル' && /×[０0]/.test(q.Cost ?? '')) ?? m.all.find(q => q.Type === 'スペル')!;
    b.spell = m.id(sp.CardNum); b.myTurn = false; b.phase = 'MAIN'; b.tap = { zone: 'cutin' };
  }
  for (const nt of b.notes) if (nt.startsWith('oplv')) oplrig.Level = nt.slice(4);
  if (job.variant === 'used') { const u = usageIdOf(eff); if (eff.usageLimit === 'once_per_game') my.game_actions_done = [u] as never; else my.actions_done = Array.from({ length: eff.usageLimit === 'twice_per_turn' ? 2 : 1 }, () => u) as never; }
  if (['spell', 'craftspell', 'arts', 'piece', 'keyset'].includes(job.route) && card.Timing && !/メイン/.test(card.Timing) && b.myTurn && b.phase === 'MAIN' && /アタック/.test(card.Timing)) b.phase = 'ATTACK_ARTS';
  if (job.when) { b.myTurn = !job.when.startsWith('opp'); b.phase = { main: 'MAIN', atk: 'ATTACK_ARTS', opp: 'ATTACK_ARTS_OP', signi: 'ATTACK_SIGNI', lrig: 'ATTACK_LRIG', oppmain: 'MAIN', oppsigni: 'ATTACK_SIGNI', opplrig: 'ATTACK_LRIG' }[job.when]; }
  void isSigni;
  return b;
}

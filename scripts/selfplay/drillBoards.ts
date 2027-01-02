/**
 * drillBoards.ts — 自動の盤面づくり（`selfPlayDrill.dress`）では条件が揃わない効果の、**1件ずつの盤面**（2026-12-26）。
 * `selfplay:inv -- --drill <effectId> --push` が使う。⚠条件の値だけを置く＝結果は書かない（結果は実行記録を原文と読み比べる）。
 */
import type { BattleStateRow, PlayerState } from '../../src/types';
import type { CardData } from '../../src/types';

type Pred = (c: CardData) => boolean;
export interface Board {
  me: PlayerState; op: PlayerState; src: string; row: BattleStateRow;
  /** 条件に合うカードの新しい個体（全カードから・決定論）。 */
  c: (p: Pred, nth?: number) => string;
  n: (num: string) => string;
  /** 自分／相手の場のゾーン z を、その重なりに置き換える。 */
  mine: (z: number, ...stack: string[]) => void;
  opp: (z: number, ...stack: string[]) => void;
  /** 効果元を場から外してトラッシュ・エナへ移す（トラッシュから使う能力）。 */
  srcTo: (zone: 'trash' | 'energy') => void;
  trigger: (id: string) => void;
  entry: (x: object) => void;
}
const num = (s?: string) => parseInt((s ?? '').normalize('NFKC'), 10) || 0;
const S: Pred = c => c.Type === 'シグニ';
const pw = (lo: number, hi = Infinity): Pred => c => S(c) && num(c.Power) >= lo && num(c.Power) <= hi;
const lv = (l: number): Pred => c => S(c) && num(c.Level) === l;
const cls = (k: string): Pred => c => S(c) && (c.CardClass ?? '').includes(k);
const and = (...p: Pred[]): Pred => c => p.every(f => f(c));
const name = (k: string): Pred => c => S(c) && c.CardName.includes(k);
const plain: Pred = c => S(c) && (!c.EffectText || c.EffectText === '-');
const rise: Pred = c => S(c) && /【ライズ】/.test(c.EffectText ?? '');
const color = (k: string): Pred => c => c.Color === k;
const arts: Pred = c => c.Type === 'アーツ';
const reso: Pred = c => c.Type === 'レゾナ';
const song: Pred = c => /【歌のカケラ】：/.test(c.EffectText ?? '');

const noCoins = (b: Board) => { b.me.coins = 0; };
const oppPower = (lo: number, hi = Infinity) => (b: Board) => { b.opp(0, b.c(and(plain, pw(lo, hi)))); };
const myArts = (n = 5, p: Pred = arts) => (b: Board) => { for (let i = 0; i < n; i++) b.me.lrig_trash.push(b.c(p, i)); };
const songPaid = (b: Board) => { b.me.trash.push(b.c(song, 1)); };
const oppSpell = (b: Board) => {
  const s = b.c(c => c.Type === 'スペル');
  (b.op as unknown as Record<string, unknown>).counterable_spell_this_turn = { cardNum: s, costTotal: 0, place: 'trash' };
};
const crossPair = (st: 'mine' | 'opp') => (b: Board) => { b[st](0, b.n('WX07-027')); b[st](1, b.n('WX07-040')); b[st](2); };
const emptyHand = (b: Board) => { b.me.trash.push(...b.me.hand); b.me.hand = []; };

export const DRILL_BOARDS: Record<string, (b: Board) => void> = {
  ...Object.fromEntries(['WDA-F04-10-E2', 'WDK05-R02-E1', 'WDK14-002-E1', 'WDK17-002-E1', 'WX17-008-E1', 'WX19-016-E1', 'WX19-018-E1', 'WX19-020-E1', 'WXEX1-08-E1',
    'WXK03-013-E2', 'WXK07-021-E2', 'WXK08-012-E2', 'WXK09-025-E2'].map(k => [k, noCoins])),
  ...Object.fromEntries(['WX04-003-E3', 'WX07-014-E1', 'WX11-029-E3', 'WX17-019-E1', 'WX17-031-E3', 'WXEX1-12-E3'].map(k => [k, oppSpell])),
  ...Object.fromEntries(['SPDi47-01-E1', 'SPDi47-03-E1', 'WX26-CP1-028-E1', 'WX26-CP1-040-E1'].map(k => [k, songPaid])),
  ...Object.fromEntries(['WX26-P2-001-E1', 'WX26-P2-003-E1', 'WX26-P2-005-E1', 'WX26-P2-007-E1', 'WX26-P2-009-E1', 'WXK11-075-E1'].map(k => [k, myArts()])),
  'PR-384-E2': oppPower(12000), 'WX16-041-TRAP': oppPower(15000), 'WXDi-P01-077-E1': oppPower(15000), 'WXK05-042-E3': oppPower(15000),
  'WXK07-019-E2': oppPower(10000), 'WXK09-048-E3': oppPower(13000), 'WDK08-L15-E2': oppPower(1, 1000), 'WX16-064-TRAP': oppPower(1, 2000),
  'WXK06-088-E1': oppPower(1, 1000), 'WXK08-077-E1': oppPower(1, 1000), 'WXK11-056-E1': oppPower(1, 1000), 'WXK04-029-E1': oppPower(15000),
  'WX16-062-TRAP': b => b.opp(0, b.c(and(plain, lv(3)))),
  'PR-K043-E1': b => { b.opp(0, b.c(and(plain, lv(3)))); b.me.hand = [b.c(lv(4)), b.c(lv(3)), b.c(lv(3), 1)]; },
  'PR-K070-E2': b => { b.me.lrig_deck.push(b.c(arts)); },
  'PR-K065A-E2': b => { b.me.lrig_trash.push(b.c(c => c.CardName === 'レゾネーター')); b.me.trash.push(b.c(and(plain, lv(1))), b.c(and(plain, lv(1)))); b.me.field.signi = [null, null, null]; },
  'WDK05-T11-E2': b => { b.me.signi_played_from_deck = [b.src]; },
  'WDK08-L02-E2': b => { b.mine(0, b.c(and(cls('紅蓮'), lv(2)))); b.me.hand.push(b.c(and(cls('紅蓮'), lv(2)))); },
  'WDK15-001-E1': b => { const r = b.c(rise); b.mine(1, b.c(lv(2)), r); b.me.trash.push(b.c(plain)); b.trigger(r); },
  'SPK01-15-E1': b => { emptyHand(b); b.me.trash.push(b.c(and(plain, color('白')))); },
  'SPDi43-19-E1': b => { b.me.temp_power_mods = [{ cardNum: b.src, delta: 30000 }] as PlayerState['temp_power_mods']; },
  'WX05-016-E1': b => { (b.me as unknown as Record<string, unknown>).last_paid_energy_colors = [['白'], ['赤'], ['青'], ['緑'], ['黒']]; },
  'WX07-018-E1': b => { crossPair('mine')(b); b.opp(0, b.c(and(plain, pw(10000)))); },
  'WX08-011-E1': b => { for (const s of [b.me, b.op]) s.field.lrig.push(b.c(c => c.Type === 'ルリグ' && num(c.Level) === 4)); crossPair('mine')(b); crossPair('opp')(b); },
  'WX08-053-E1': b => b.mine(0, b.c(reso)), 'WX10-066-E1': b => b.opp(0, b.c(reso)),
  'WX10-028-E2': b => { b.mine(0, b.c(reso)); b.me.field.signi_down = [true, true, true]; },
  'WX10-040-E1': b => { b.me.lrig_deck.push(b.c(and(reso, c => num(c.Level) <= 2))); b.mine(0); },
  'WX08-073-E1': b => { const x = b.c(plain); b.mine(0, x); b.me.keyword_grants = { [x]: ['ランサー'] }; },
  'WX11-037-E2': myArts(2, and(arts, color('白'))),
  'WX11-049-E2': b => { b.srcTo('trash'); for (const z of [0, 1, 2]) b.opp(z, b.c(plain, z)); b.op.field.signi_charms = [b.c(plain, 5), b.c(plain, 6), b.c(plain, 7)]; },
  'WX13-028-E2': b => { b.me.trash.push(b.c(name('サーバント'))); },
  'WX13-047-E1': b => { b.mine(0, b.n('WX07-041')); b.me.deck.push(b.n('WX07-027')); },
  'WX14-003-E3': b => { const a = b.c(and(plain, color('赤'))); b.opp(0, a); b.op.pending_signi_battle = { zoneIndex: 0 }; b.me.hand.push(b.c(and(plain, color('赤')), 1)); b.trigger(a); },
  'WX14-009-E2': b => { const a = b.c(and(name('フレイスロ'), lv(4))); b.me.trash.push(a); b.me.hand = [b.c(and(name('フレイスロ'), c => num(c.Level) <= 2))]; b.trigger(a); b.mine(0); },
  'WX16-002-E4b': b => { b.op.coin_abilities_used_last_turn = [{ effectId: 'WXEX2-09-E3', removals: [] }]; },
  'WX16-003-E1b': b => { b.op.turn_arts_used_names = ['チャージング']; b.me.energy.push(b.c(cls('英知'))); },
  'WX16-026-E2': b => { b.me.hand = [b.c(and(rise, c => num(c.Level) <= 3 && (c.CardClass ?? '').includes('武勇'))), b.c(and(rise, lv(2)))]; b.mine(0, b.c(and(cls('武勇'), lv(2)))); b.mine(2, b.c(and(cls('武勇'), lv(1)))); },
  'WX16-038-E2': b => { b.me.deck.unshift(b.c(and(cls('武勇'), lv(1), c => !rise(c)))); b.mine(0); },
  'WX17-032-E1': b => { const a = b.c(plain); b.mine(0, a); b.me.field.signi_down = [true, false, false]; b.entry({ battleAttackerCardNum: a, triggeringCardNum: a }); },
  'WX17-044-TRAP': b => { b.opp(0, b.c(plain)); b.op.pending_signi_battle = { zoneIndex: 0 }; b.me.life_cloth = b.me.life_cloth.slice(0, 2); },
  'WX19-044-E1': b => { b.mine(0, b.c(and(cls('遊具'), lv(3)))); b.me.field.signi_down = [true, false, false]; },
  'WX20-053-E2': b => { b.srcTo('trash'); b.me.field.signi = [null, null, null]; b.me.hand.push(b.c(name('クイン'))); b.me.deck.push(b.c(name('クイン'), 1)); },
  'WX20-062-TRAP': b => b.mine(0, b.c(name('ハニトラ'))),
  'WX20-079-E1': b => { for (const l of [1, 2, 3, 4]) b.me.trash.push(b.c(and(plain, color('黒'), lv(l)))); b.me.trash.push(b.c(name('ヨグソトス'))); },
  'WX20-079-E2': b => { b.me.field.lrig.push(b.c(c => c.Type === 'ルリグ' && num(c.Level) === 4)); b.srcTo('trash'); b.mine(0, b.c(name('ヨグソトス'))); b.mine(2); },
  'WX21-036-TRAP': b => { b.me.signi_banished_this_turn = 1; },
  'WX21-064-E1': b => { b.me.energy = b.me.energy.slice(0, 3); },
  'WXEX1-46-E3': b => { b.op.lrig_trash.push(b.c(arts)); }, 'WXK11-016-E3': b => { b.op.lrig_trash.push(b.n('PR-242')); },
  'WXEX1-67-E2': b => { b.srcTo('trash'); b.me.trash = b.me.trash.filter(x => x !== b.src); b.me.field.signi_traps = [null, b.src, null]; },
  'WXEX2-09-E3': b => { b.op.lrig_deck.push(b.c(arts)); }, 'WXEX2-12-E4': b => { b.op.lrig_deck.push(b.c(arts), b.c(arts, 1), b.c(arts, 2)); },
  'WXDi-P09-039-E3': b => { b.op.lrig_deck.push(b.c(arts)); },
  'WXEX2-16-E3': myArts(2, and(arts, color('緑'))), 'WXK08-004-E4': myArts(2), 'WXK03-003B-E2': myArts(3),
  'WXEX2-39-E3': b => b.srcTo('trash'), 'WX25-P1-104-E1': b => b.srcTo('trash'), 'WXK09-031-E2': b => b.srcTo('energy'),
  'WXEX2-48-E1': b => { b.me.life_cloth = []; b.me.trash.push(b.c(cls('悪魔'))); },
  'WXEX2-51-E1': b => { const a = b.c(and(name('ユラギ'), c => num(c.Level) >= 3)); b.me.trash.push(a, b.c(and(name('ユラギ'), c => num(c.Level) <= 2))); b.trigger(a); b.mine(0); },
  'WX24-P1-045-E2': b => { b.me.hand = []; },
  'WX24-P4-073-E1': b => { b.me.signi_placed_by_source = { [b.src]: b.c(c => c.Type === 'スペル') }; },
  'WX25-P3-015-E1': b => { b.me.lrig_trash.push(b.c(c => c.Type === 'ルリグ' && c.CardClass === 'タマ'), b.c(c => c.Type === 'ルリグ' && c.CardClass === 'イオナ')); myArts(3, and(arts, color('白')))(b); },
  'WX25-CP1-060-E2': b => b.mine(0, b.c(cls('ブルアカ'))),
  'WXDi-D07-017-E1': b => { b.me.turn_hand_discarded_count = 1; },
  'WXDi-P00-044-E2': b => { b.mine(0, b.n('WXDi-P00-046')); b.mine(2, b.n('WXDi-P00-079')); },
  'WXDi-P04-069-E2': b => { b.op.hand = []; },
  'WXDi-P11-063-E2': b => { const u = b.src; b.srcTo('trash'); b.me.trash = b.me.trash.filter(x => x !== u); b.mine(1, u, b.c(plain)); },
  'WXDi-P13-068-E1': b => { for (const z of [0, 1, 2]) b.mine(z, b.c(and(S, c => /dissona/i.test(c.Story ?? '')), z)); },
  'WXDi-P13-082-E1': b => b.mine(0, b.c(and(S, c => /dissona/i.test(c.Story ?? '')))),
  'WXDi-P14-040-E1': b => { b.op.field.signi_frozen = [true, true, true]; for (const z of [0, 1, 2]) b.opp(z, b.c(plain, z)); },
  'WXDi-P15-049-E1': b => { const u = b.c(plain); b.me.trash.push(u); b.mine(0); b.entry({ leftFieldUnderCards: [u] }); },
  'WXDi-P15-063-E1': b => b.mine(0, b.c(plain), b.c(cls('解放派'))),
  ...Object.fromEntries(['WXK01-046-E1', 'WXK01-058-E1', 'WXK05-042-E2'].map(k => [k, (b: Board) => {
    b.me.temp_power_mods = [{ cardNum: b.src, delta: 10000 }] as PlayerState['temp_power_mods']; if (k === 'WXK01-046-E1') b.opp(0, b.c(and(plain, pw(1, 7000))));
  }])),
  'WXK01-092-E1': b => { b.me.turn_arts_used = true; b.me.turn_arts_used_names = ['チャージング']; },
  'WXK02-002-E2': b => b.mine(0, b.c(lv(1)), b.c(rise)), 'WXK10-038-E2': b => b.mine(0, b.c(lv(1)), b.c(rise)),
  'WXK02-036-E1': b => { b.me.cards_drawn_by_effect_this_turn = 3; },
  'WXK03-014-E3': b => { b.me.lrig_deck.push(b.c(c => c.Type === 'キー')); },
  'WXK03-029-E1': b => { b.me.field.lrig.push(b.c(c => c.Type === 'ルリグ' && (c.CardClass ?? '').includes('夢限'))); b.me.hand.push(b.c(cls('精元')), b.c(cls('精元'), 1)); },
  'WXK03-071-E2': b => { b.mine(0, b.src); b.mine(1); },
  'WXK04-025-CB-E2': b => { b.me.last_cost_trashed_cards = b.me.energy.splice(0, 9); while (b.me.last_cost_trashed_cards!.length < 9) b.me.last_cost_trashed_cards!.push(b.me.deck.pop()!); b.me.trash.push(...b.me.last_cost_trashed_cards!); },
  'WXK04-029-E2': b => { b.op.signi_banished_this_turn = 1; },
  'WXK04-060-E2': b => { b.srcTo('trash'); b.me.trash = b.me.trash.filter(x => x !== b.src); b.me.field.signi_seeds = [null, b.src, null]; },
  'WXK05-050-E2': b => { b.me.field.signi_seeds = [b.n('WXK04-060'), null, null]; b.mine(0); },
  'WXK05-010-E2': b => { b.op.field.key_piece = b.c(c => c.Type === 'キー'); },
  'WXK05-016-E2': b => { const u = b.c(plain); b.me.trash.push(u); b.me.turn_hand_discarded_cards = [u]; b.mine(0); },
  'WXK05-024-E3': b => { b.srcTo('trash'); emptyHand(b); b.mine(1); },
  'WXK05-028-E2': b => { b.me.trash = []; b.me.energy = []; b.mine(0); b.mine(2); },
  'WXK06-024-E2': b => { b.me.field.lrig.push(b.c(c => c.Type === 'ルリグ' && (c.CardClass ?? '').includes('エマ'))); b.me.attacked_signi_ids = ['a', 'b', 'c', b.src]; },
  'WXK07-029-E1': b => { b.mine(0, b.c(cls('微菌'))); b.me.temp_power_mods = [{ cardNum: b.me.field.signi[0]!.at(-1)!, delta: 1000 }] as PlayerState['temp_power_mods']; },
  'WXK07-044-E1': b => b.opp(0, b.c(and(plain, pw(7000, 7000)))),
  'WXK07-055-CB-E1': b => b.mine(0, b.n('WXK07-054-CB')),
  'WXK08-032-E1': b => { b.mine(0, ...[0, 1, 2, 3, 4, 5].map(i => b.c(plain, i))); },
  'WXK08-070-E1': b => { b.me.field.beat_zone = [b.src, ...[1, 2, 3, 4].map(i => b.c(plain, i))]; b.mine(1); },
  'WXK10-069-E1': b => { b.me.field.beat_zone = [b.src, b.c(plain)]; b.mine(1); b.opp(0, b.c(and(plain, pw(1, 2000)))); },
  'WXK09-028-E2': b => { for (let i = 0; i < 15; i++) b.me.trash.push(b.c(cls('天使'), i)); },
  'WXK09-047-E1': b => { for (const l of [1, 2, 3, 4]) b.me.energy.push(b.c(and(cls('電機'), lv(l))), b.c(and(cls('電機'), lv(l)), 1)); },
  'WXK09-065-E2': emptyHand,
  'WXK10-082-E1': b => { b.me.last_charm_trash_count = 2; b.opp(0, b.c(and(plain, lv(2)))); },
  'WXK11-077-E1': b => { b.me.field.lrig.push(b.c(c => c.Type === 'ルリグ' && c.Color === '黒' && num(c.Level) === 4)); },
};

/** `pushRow` で積んだあとの行へ、その効果用の盤面を重ねる。 */
export function applyDrillBoard(row: BattleStateRow, effectId: string, all: readonly CardData[], dry = false): BattleStateRow {
  const f = DRILL_BOARDS[effectId];
  if (!f) return row;
  const me = dry ? row.host_state : structuredClone(row.host_state), op = dry ? row.guest_state : structuredClone(row.guest_state), entry = { ...row.effect_stack!.queue[0] };
  let k = 0;
  const id = (c: CardData | undefined, why: string) => { if (!c) throw new Error(`drillBoards ${effectId}: 該当するカードが無い ${why}`); return `${c.CardNum}#d${k++}`; };
  const put = (st: PlayerState, z: number, stack: string[]) => { st.field.signi = st.field.signi.map((x, i) => (i === z ? (stack.length ? stack : null) : x)) as PlayerState['field']['signi']; };
  const b: Board = {
    me, op, src: entry.cardNum, row,
    c: (p, nth = 0) => id(all.filter(p)[nth], String(p)), n: x => id(all.find(c => c.CardNum === x), x),
    mine: (z, ...s) => put(me, z, s), opp: (z, ...s) => put(op, z, s),
    srcTo: zone => { me.field.signi = me.field.signi.map(z => (z?.includes(entry.cardNum) ? null : z)) as PlayerState['field']['signi']; for (const x of ['hand', 'deck', 'trash', 'energy'] as const) me[x] = me[x].filter(y => y !== entry.cardNum); me[zone].push(entry.cardNum); },
    trigger: t => { entry.triggeringCardNum = t; }, entry: x => { Object.assign(entry, x); },
  };
  f(b);
  return { ...row, host_state: me, guest_state: op, effect_stack: { ...row.effect_stack!, queue: [entry] } };
}

/** その盤面が使うカード番号（対戦に渡すカードの一覧へ足す）。空の盤面で一度走らせて集める。 */
export function drillBoardNums(effectId: string, src: string, all: readonly CardData[]): string[] {
  const st = () => ({ hand: [], deck: [], trash: [], energy: [], lrig_deck: [], lrig_trash: [], life_cloth: [], field: { signi: [null, null, null], lrig: [], signi_down: [], signi_charms: [] } }) as unknown as PlayerState;
  const got: string[] = [];
  const seen = { find: (p: Pred) => { const c = all.find(p); if (c) got.push(c.CardNum); return c; }, filter: (p: Pred) => { const r = all.filter(p); return new Proxy(r, { get: (t, k) => { const v = Reflect.get(t, k); if (v && typeof k === 'string' && /^\d+$/.test(k)) got.push((v as CardData).CardNum); return v; } }); } };
  applyDrillBoard({ host_state: st(), guest_state: st(), effect_stack: { queue: [{ cardNum: src }] } } as unknown as BattleStateRow, effectId, seen as unknown as CardData[], true);
  return got;
}

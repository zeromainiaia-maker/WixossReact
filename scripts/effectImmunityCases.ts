/**
 * effectImmunityCases.ts — 「〜の効果を受けない」を持つ全カードを、実際の進行で動かして確かめる表（2026-12-28 新設）。
 *
 * 防ぐもの＝カードを移動させる・状態を変える・数値やテキストを変える効果（公式FAQ `WX14-060`・`WD18-008`）。
 * バトルとパワー0以下のルール処理は効果ではないので防がない。何の効果を防ぐか（`blocks`）は原文から書き起こす。
 * 盤面＝守る側は A。`on` は守られるはずの盤面、`off` は条件を外した盤面（どの効果も受ける）。
 */
import type { CardData } from '../src/types';
import type { CardEffect } from '../src/types/effects';
import { createBoardScene, type SideSetup, type SceneAct } from './boardScene';

/** 効果の発生源。 */
export interface Source {
  label: string; num: string; kind: 'シグニ' | 'ルリグ' | 'スペル' | 'アーツ' | 'ピース' | 'キー';
  own?: boolean; burst?: boolean; level: number; power: number; cost: number; color: string; rise: boolean;
}
interface Board { a: SideSetup; b?: SideSetup; active: 'A' | 'B'; acts?: SceneAct[]; opt?: string }
interface Case { card: string; note?: string; lrig?: boolean; /** 「バニッシュされない」も同時に得る＝バトルとパワー0以下でも残る */ stays?: boolean; blocks: (s: Source) => boolean; on: Board; off: Board[] }

/** 原文に「効果を受けない」を持つのに表に無い札。注釈にだけ出る札（`SP27-013`）と、場以外が対象の2枚は golden が別に見る。 */
export const IMMUNITY_ELSEWHERE = ['WX12-023', 'WXK11-020', 'SP27-013'];
export function immunityMissing(cards: CardData[], cases: { card: string }[]): string[] {
  const known = new Set([...cases.map(c => c.card), ...IMMUNITY_ELSEWHERE]);
  return [...new Set(cards.filter(c => /効果を受け(?:ない|ず|なく)/.test(`${c.EffectText ?? ''}${c.BurstText ?? ''}`)).map(c => c.CardNum.split('#')[0]))].filter(n => !known.has(n));
}

/* eslint-disable @typescript-eslint/no-explicit-any -- 盤面の行は素のまま触る */
export function effectImmunityCases(cards: CardData[], effectsOf: (n: string) => CardEffect[] | undefined) {
  const base = [...new Map(cards.filter(c => !c.CardNum.includes('#')).map(c => [c.CardNum, c])).values()];
  const of = new Map(base.map(c => [c.CardNum, c]));
  const plainText = (c: CardData) => !c.EffectText || c.EffectText === '-';
  const risky = /バニッシュされ|受けない|パワー|アタック|【常】|【レイヤー】/;
  const all = (type: string, f: (c: CardData) => boolean): string[] => {
    const hit = base.filter(c => c.Type === type && f(c));
    return [...hit.filter(plainText), ...hit.filter(c => !plainText(c) && !risky.test(c.EffectText!)), ...hit.filter(c => !plainText(c) && risky.test(c.EffectText!))].map(c => c.CardNum);
  };
  const find = (type: string, f: (c: CardData) => boolean, i = 0): string => {
    const r = all(type, f)[i]; if (!r) throw new Error(`該当なし: ${type}`); return r;
  };
  const costOf = (c?: CardData) => [...(c?.Cost ?? '').matchAll(/[×x]([０-９\d]+)/g)].reduce((s, m) => s + Number(m[1].normalize('NFKC')), 0);
  const isRise = (c?: CardData) => (c?.EffectText ?? '').startsWith('【ライズ】');
  const has = (c: CardData, k: string) => (c.CardClass ?? '').includes(k);
  const cls = (k: string, lv?: number, i = 0) => find('シグニ', c => has(c, k) && !isRise(c) && (lv === undefined || Number(c.Level) === lv), i);
  const neutral = (c: CardData) => !/天使|美巧|怪異|原子|アーム|ウェポン|電機|調理/.test(c.CardClass ?? '');
  const P = find('シグニ', c => Number(c.Level) === 1 && Number(c.Power) >= 1000 && neutral(c)), P3 = find('シグニ', c => Number(c.Level) === 3);
  const color = (col: string, lv = 1) => find('シグニ', c => c.Color === col && Number(c.Level) === lv);
  const L2 = find('ルリグ', c => c.Level === '2'), L4 = find('ルリグ', c => c.Level === '4' && plainText(c));
  const RES = find('レゾナ', c => !/受けない|バニッシュされ/.test(c.EffectText ?? '') && Number(c.Level) <= 3);
  const T = (n: number, x: string) => Array<string>(n).fill(x);
  const riseSigni = (lv: number, i = 0) => find('シグニ', c => isRise(c) && Number(c.Level) === lv, i);

  // ── 発生源
  const src = (label: string, num: string, kind: Source['kind'], o: Partial<Source> = {}): Source => {
    const c = of.get(num)!;
    return { label, num, kind, level: Number(c.Level) || 0, power: Number(c.Power) || 0, cost: costOf(c), color: c.Color ?? '', rise: isRise(c), ...o };
  };
  const byCost = (type: string, n: number, col?: string) => find(type, c => (n === 5 ? costOf(c) >= 5 : costOf(c) === n) && (!col || c.Color === col));
  const noLb = (c: CardData) => !c.EffectText?.includes('場を離れ');
  const sources: Source[] = [
    src('シグニLv1白', color('白', 1), 'シグニ'), src('シグニLv2赤', color('赤', 2), 'シグニ'), src('シグニLv3緑', color('緑', 3), 'シグニ'),
    src('シグニ15000以上', find('シグニ', c => Number(c.Power) >= 15000 && !isRise(c) && noLb(c)), 'シグニ'), src('ライズのシグニ', riseSigni(3), 'シグニ'), src('レゾナ', RES, 'シグニ'),
    src('シグニのライフバースト', color('青', 1), 'シグニ', { burst: true }),
    src('ルリグ', L4, 'ルリグ'), src('アシストルリグ', find('アシストルリグ', () => true), 'ルリグ'),
    src('スペル1', byCost('スペル', 1), 'スペル'), src('スペル5', byCost('スペル', 5), 'スペル'), src('スペルのライフバースト', byCost('スペル', 3), 'スペル', { burst: true }),
    src('アーツ1', byCost('アーツ', 1, '白'), 'アーツ'), src('アーツ3', byCost('アーツ', 3), 'アーツ'), src('アーツ5', byCost('アーツ', 5), 'アーツ'),
    src('ピース', byCost('ピース', 1), 'ピース'), src('キー', byCost('キー', 1), 'キー'),
    src('自分のシグニ', color('黒', 1), 'シグニ', { own: true }), src('自分のアーツ', byCost('アーツ', 1, '赤'), 'アーツ', { own: true }), src('自分のルリグ', find('ルリグ', c => c.Level === '3'), 'ルリグ', { own: true }),
  ];
  const opp = (kinds: Source['kind'][] | 'all', f: (s: Source) => boolean = () => true) => (s: Source) => !s.own && (kinds === 'all' || kinds.includes(s.kind)) && f(s);
  const ALL = opp('all'), SIGNI = opp(['シグニ']), LRIG = opp(['ルリグ']), SPELL = opp(['スペル']), ARTS = opp(['アーツ']);

  const C: Case[] = [];
  /** 中央（または `S` を付けた場所）のシグニを見る。`signi` を省くとその札だけを中央に置く。 */
  type B = Partial<Omit<Board, 'a'>> & { a?: SideSetup; signi?: SideSetup['signi'] };
  const make = (card: string, o: B): Board => {
    const { signi, a, ...rest } = o;
    return { active: 'B', ...rest, a: { ...a, signi: signi ?? a?.signi ?? [null, `${card}#S`, null] } };
  };
  const cont = (card: string, blocks: Case['blocks'], on: B = {}, off: B[] = [], note?: string): void => { C.push({ card, note, blocks, on: make(card, on), off: off.map(b => make(card, b)) }); };
  const S = (n: string) => `${n}#S`;
  /** 効果で得る。`off` は効果を使わない盤面。 */
  const grant = (card: string, eff: string, subject: string, blocks: Case['blocks'], o: B & { trig?: boolean; lrig?: boolean; note?: string } = {}): void => {
    const { trig, lrig, note, ...b } = o;
    const bd = make(subject, lrig ? { signi: [null, null, null], ...b } : b);
    C.push({ card, note, lrig, blocks, on: { ...bd, acts: [{ push: `${card}-${eff}`, ...(trig ? { trig: S(subject) } : {}) }] }, off: [bd] });
  };

  // ── 印刷の【常】：自分自身
  cont('WX08-005', ALL);   // 自身の【常】でエナゾーン以外のカードがすべて白になる
  cont('WX12-018', opp('all', s => s.kind !== 'アーツ'));
  cont('WX11-032', opp(['シグニ'], s => [...(of.get('WX11-032')!.Color ?? '')].some(c => s.color.includes(c))));
  cont('WX09-017', opp('all', s => s.kind !== 'アーツ'), { a: { trash: T(5, cls('宝石')) } }, [{ a: { trash: T(4, cls('宝石')) } }]);
  cont('WX09-018', SIGNI, { a: { trash: T(5, byCost('スペル', 1)) } }, [{ a: { trash: T(4, byCost('スペル', 1)) } }]);
  cont('WX09-019', ARTS, { a: { energy: T(7, P) } }, [{ a: { energy: T(6, P) } }]);
  cont('WX11-036', ALL, {}, [{ a: { down: [1] } }, { active: 'A' }]);
  cont('WX12-Re09', ALL, { signi: [color('赤'), S('WX12-Re09'), color('緑')] }, [{ signi: [color('白'), S('WX12-Re09'), color('緑')] }, { signi: [color('赤'), S('WX12-Re09'), null] }]);
  cont('WX13-034', ARTS, {}, [{ a: { lrigDeck: [byCost('アーツ', 1)] } }]);
  cont('WX13-053', ARTS, { a: { trash: T(7, cls('空獣')) } }, [{ a: { trash: T(6, cls('空獣')) } }]);
  cont('WX18-035', SIGNI, { a: { trash: T(7, cls('空獣')) } }, [{ a: { trash: T(6, cls('空獣')) } }]);
  for (const c of ['WX14-060', 'WX14-061']) cont(c, ALL, { a: { hand: T(6, P) } }, [{ a: { hand: T(5, P) } }, { active: 'A', a: { hand: T(6, P) } }]);
  const byName = (n: string) => base.find(c => c.CardName.normalize('NFKC').replace(/\s/g, '') === n.normalize('NFKC').replace(/\s/g, ''))!.CardNum;
  const acce = (n: string) => ({ field: { signi_acce: [null, [n], null] } });
  cont('WX15-038', SIGNI, { a: acce(byName('コードイート　テキソス')) }, [{ a: acce('WX15-102') }, {}].slice(1));
  cont('WX18-034', LRIG, { a: acce(byName('コードイート　テキソス')) }, [{}]);
  const COOK = cls('調理', 1);
  cont('WX15-102', SIGNI, { signi: [null, S(COOK), null], a: acce('WX15-102') }, [{ signi: [null, S(P), null], a: acce('WX15-102') }, { signi: [null, S(COOK), null] }]);
  cont('WX15-105', SPELL, { signi: [null, S(COOK), null], a: acce('WX15-105') }, [{ signi: [null, S(P), null], a: acce('WX15-105') }]);
  cont('WXK04-050', LRIG, { signi: [null, S(P), null], a: acce('WXK04-050') }, [{}]);
  cont('WX19-046', opp(['ルリグ', 'シグニ']), {}, [{ active: 'A' }]);
  cont('WX20-024', opp(['ルリグ', 'シグニ']), { signi: [riseSigni(3), S('WX20-024'), null] }, [{ signi: [P3, S('WX20-024'), null] }]);
  if (isRise(of.get('WX20-024'))) C.at(-1)!.off = [];
  cont('WX20-052', SIGNI, { signi: [cls('宇宙', 1), S('WX20-052'), null] }, [{}, { active: 'A', signi: [cls('宇宙', 1), S('WX20-052'), null] }]);
  { const lrig = [find('ルリグ', c => c.Level === '5')]; cont('WX20-Re18', ALL, { a: { lrig, energy: T(15, P) } }, [{ a: { lrig, energy: T(14, P) } }]); }
  cont('WXEX1-35', ARTS, { signi: [riseSigni(3), S('WXEX1-35'), riseSigni(3, 1)] }, [{ signi: [riseSigni(3), S('WXEX1-35'), P3] }]);
  cont('WXK03-032-CB', SIGNI, { signi: ['WXK03-041-CB', S('WXK03-032-CB'), null] }, [{}]);
  cont('WXK03-041-CB', ARTS, { signi: ['WXK03-032-CB', S('WXK03-041-CB'), null] }, [{}]);
  cont('WXK03-062', SIGNI, { b: { hand: T(2, P) } }, [{ b: { hand: T(1, P) } }]);
  const u4 = cls('武勇', 4);
  cont('WXK05-035', LRIG, { signi: [null, [u4, u4, u4, S('WXK05-035')], null] }, [{ signi: [null, [u4, u4, S('WXK05-035')], null] }]);
  cont('WXK08-038', LRIG, { a: { state: { subscriber_count: 100 } } }, [{ a: { state: { subscriber_count: 99 } } }]);
  cont('SP27-002', SIGNI, { signi: [cls('空獣', 1), S('SP27-002'), null] }, [{}], '空獣');
  cont('SP27-002', SPELL, { signi: [cls('地獣', 1), S('SP27-002'), null] }, [{}], '地獣');

  // ── 印刷の【常】：味方のシグニ
  const team = (card: string, subject: string, blocks: Case['blocks'], outsider: string | null, on: B = {}, off: B[] = [], note?: string): void => {
    const w = (n: string, o: B): B => ({ ...o, signi: [card, S(n), (o.signi ?? [])[2] ?? null] });
    cont(card, blocks, w(subject, on), [...off.map(o => w(subject, o)), ...(outsider ? [w(outsider, on)] : [])], note);
  };
  team('WX02-021', cls('天使', 1), opp('all', s => s.kind !== 'ルリグ'), P);
  team('WX04-035', cls('美巧', 1), opp(['ルリグ', 'シグニ']), P);
  team('WX05-024', P3, opp(['スペル', 'シグニ']), null, { a: { state: { __power: 15000 } } }, [{ a: { state: { __power: 14000 } } }]);
  team('WX09-016', P, SIGNI, null, { a: { down: [1] } }, [{}]);
  team('WX11-027', P, opp(['シグニ', 'スペル'], s => !!s.burst), null);
  team('WX12-Re14', cls('原子', 1), SPELL, P);
  team('WX13-005A', RES, SIGNI, P); cont('WX13-005A', () => false, {}, [], '自分自身は守られない');
  team('WX14-034', cls('美巧', 1), ALL, P, { a: { lrig: [L2] } }, [{ a: { lrig: [L4] } }]);
  team('WX14-CB01', cls('ウェポン', 1), SIGNI, P);
  team('WX15-031', cls('怪異', 1), opp(['アーツ', 'スペル'], s => s.cost >= 5), P);
  team('WX16-024', cls('怪異', 1), opp(['シグニ'], s => s.power >= 15000), P);
  team('WX16-034', cls('怪異', 1), opp(['アーツ'], s => s.cost <= 1), P);
  team('WX16-053', cls('怪異', 1), opp(['シグニ'], s => s.level <= 2), P);
  team('WX19-021', cls('アーム', 1), LRIG, P, { signi: [null, null, cls('ウェポン', 1)] }, [{}]);
  team('WX19-023', cls('ウェポン', 1), SIGNI, P, { signi: [null, null, cls('アーム', 1)] }, [{}]);
  team('WX19-048', 'WX19-048', SIGNI, P, {}, [{ active: 'A' }]);
  { const w = (n: string, z: number): B => ({ signi: [0, 1, 2].map(i => i === z ? 'WX20-036-CB' : i === (z + 1) % 3 ? S(n) : null) });
    cont('WX20-036-CB', opp(['シグニ'], s => !s.burst), w(P, 1), [w(P, 0)]); cont('WX20-036-CB', () => false, {}, [], '自分自身は守られない'); }
  for (const [card, b] of [['WX21-040', opp(['アーツ'], s => s.cost <= 1)], ['WXEX1-45', LRIG]] as [string, Case['blocks']][]) {
    const lv = Number(of.get(card)!.Level), rest = 11 - lv, x = Math.min(4, rest - 1), y = rest - x;
    cont(card, b, { signi: [card, S(cls('英知', y)), cls('英知', x)] }, [{ signi: [card, S(cls('英知', y)), null] }]);
    // アタックフェイズの間のレベルの読み替え（`WX21-029`＝１〜９）も数える
    if (lv <= 5) cont(card, b, { signi: [card, S('WX21-029'), null] }, [], '読み替え');
  }
  team('WXEX1-31', cls('天使', 1), LRIG, P, {}, [{ a: { energy: [color('緑')] } }, { a: { trash: [color('青')] } }]);
  cont('WXEX1-37', opp(['アーツ', 'キー']), { signi: ['WXEX1-37', S(P), null], a: { state: { lrig_riding_signi: [S(P)] } } }, [{ signi: ['WXEX1-37', S(P), null] }]);
  { const atoms = [...new Map(all('シグニ', c => has(c, '原子')).map(n => [of.get(n)!.CardName, n])).values()];
    team('WXEX1-40', cls('原子', 1), SIGNI, P, { a: { trash: atoms.slice(0, 10) } }, [{ a: { trash: atoms.slice(0, 9) } }], '10種類');
    team('WXEX1-40', cls('原子', 1), opp(['シグニ', 'ルリグ']), P, { a: { trash: atoms.slice(0, 15) } }, [], '15種類'); }
  team('WXEX2-36', riseSigni(3), opp(['シグニ'], s => !s.rise), P, {}, [{ active: 'A' }]);
  cont('WXK04-002', LRIG, { signi: [null, S(P), null], a: { lrig: ['WXK04-002'], field: { signi_armor: [false, true, false] } } }, [{ signi: [null, S(P), null], a: { lrig: ['WXK04-002'] } }]);
  team('WXK09-028', cls('天使', 1), SIGNI, P, { b: { hand: [P] } }, [{ b: { hand: [P, P] } }]);
  team('WXK10-035', cls('電機', 1), opp(['シグニ'], s => s.level <= 1), P, {}, [], '50万人未満');
  team('WXK10-035', cls('電機', 1), opp(['シグニ'], s => s.level <= 2), P, { a: { state: { subscriber_count: 50 } } }, [], '50万人');
  team('WXK11-021', P, opp(['シグニ'], s => !s.burst), null, { active: 'A' }, [{ active: 'B' }]);

  // ── 効果で得る
  grant('WX04-064', 'E1', P, s => s.kind === 'アーツ', { note: 'シグニ' }); grant('WX04-064', 'E1', P, s => s.kind === 'アーツ', { lrig: true, note: 'ルリグ' });
  grant('WX05-014', 'E1', cls('美巧', 1), opp(['スペル', 'シグニ']));
  grant('WX07-023', 'E2', RES, ARTS);
  grant('WX08-017', 'E1', P, ARTS, { a: { state: { __power: 25000 } } });
  grant('WX14-049', 'E1', RES, SIGNI, { trig: true }); grant('WXEX1-58', 'E1', RES, LRIG, { trig: true });
  grant('WX16-Re09', 'E1', P, ALL); C.at(-1)!.off.push({ ...C.at(-1)!.on, active: 'A' });
  grant('WX17-025', 'E3', 'WX17-025', SIGNI, { a: { trash: [1, 2, 3, 4].map(l => cls('怪異', l)) } });
  grant('WXEX1-27', 'E2', cls('遊具', 1), ALL);
  grant('WXK03-042', 'E2', 'WXK03-042', SIGNI);
  grant('WXK09-047', 'E1', 'WXK09-047', opp(['アーツ'], s => s.cost <= 1), { a: { energy: [1, 2, 3, 4].flatMap(l => T(2, cls('電機', l))) } }); C.at(-1)!.stays = true;
  grant('WXK10-080', 'E2', cls('水獣', 1), SIGNI, { a: { hand: ['WXK10-080'] } });
  grant('WD18-008', 'E1', P, ALL, { a: { state: { is_betting_this_effect: true } } }); C.at(-1)!.off.push({ ...C.at(-1)!.on, active: 'A' });
  grant('WXK01-001', 'E2', P, ALL, { lrig: true, a: { lrig: ['WXK01-001'], hand: [P, P] } });
  grant('WXK10-104', 'E1', P, ALL, { lrig: true, opt: '対戦相手の効果を受けない' });
  C.push({ card: 'WX17-001', lrig: true, blocks: () => true, on: { active: 'B', a: { lrig: ['WX17-001'] } }, off: [{ active: 'B', a: { lrig: [L4] } }] });

  // ── 実行
  const effOf = (s: Source, lrig: boolean): CardEffect => ({ effectId: `${s.num}-E9${lrig ? 8 : 9}`, effectType: s.burst ? 'LIFE_BURST' : 'ACTIVATED', timing: ['MAIN'], duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
    action: lrig ? { type: 'DOWN', target: { type: 'LRIG', owner: s.own ? 'self' : 'opponent', count: 1 } }
      : { type: 'BOUNCE', target: { type: 'SIGNI', owner: s.own ? 'self' : 'opponent', count: 'ALL', filter: { cardType: 'シグニ' } } } } as unknown as CardEffect);
  const extra = new Map<string, CardEffect[]>();
  for (const s of sources) extra.set(s.num, [...(extra.get(s.num) ?? []), effOf(s, false), effOf(s, true)]);
  const sc = createBoardScene(cards, n => extra.has(n) ? [...(effectsOf(n) ?? []), ...extra.get(n)!] : effectsOf(n));
  const subjectIn = (bd: Board) => (bd.a.signi ?? []).flatMap(z => Array.isArray(z) ? z : [z]).find((x): x is string => !!x?.endsWith('#S'));
  /** 期待と違う発生源（無ければ空文字）。 */
  async function diffOf(c: Case, on: boolean, bd: Board, only?: string): Promise<{ diff: string; logs: string[] }> {
    const bad: string[] = [], logs: string[] = [], subject = subjectIn(bd);
    for (const s of [...sources, ...(c.lrig ? [] : ['バトル', 'パワー0'] as const)]) {
      const label = typeof s === 'string' ? s : s.label;
      if (only && label !== only) continue;
      if (s === 'バトル' && bd.active === 'A') continue;
      const { __power, ...state } = (bd.a.state ?? {}) as Record<string, any>;
      const zone = (bd.a.signi ?? []).findIndex(z => (Array.isArray(z) ? z.at(-1) : z) === subject);
      const mods = __power !== undefined ? [{ cardNum: subject, delta: __power - (Number(of.get(subject!.split('#')[0])?.Power) || 0) }] : [];
      const bs: SideSetup['signi'] = [null, null, null]; if (s === 'バトル') bs[2 - zone] = `${P3}#F`;
      const acts: SceneAct[] = [...(bd.acts ?? [])];
      if (s === 'バトル') acts.push({ edit: r => { r.guest_state.temp_power_mods = [{ cardNum: `${P3}#F`, delta: 900000 }]; } }, { phase: 'ATTACK_SIGNI' }, { atk: 2 - zone, by: 'B' });
      else if (s === 'パワー0') acts.push({ edit: r => { r.host_state.temp_power_mods = [...(r.host_state.temp_power_mods ?? []), { cardNum: subject, delta: -900000 }]; } });
      else acts.push({ push: effOf(s, !!c.lrig).effectId, by: s.own ? 'A' : 'B' });
      const prefer = sc.prefer(subject ? [sc.name(subject)] : [], bd.opt ?? '');
      const r = await sc.scene({ ...bd.a, state: { ...state, temp_power_mods: mods } }, { lrig: [L4], ...bd.b, signi: bs }, acts, { active: bd.active, phase: 'ATTACK_ARTS',
        answer: (pe, res, row) => { const it = pe.interaction ?? pe; return subject && (it.candidates ?? []).includes(subject) && it.type !== 'CHOOSE' ? { ...res, selected: [subject] } : prefer(pe, res, row); } });
      const hit = c.lrig ? !!(r.A.field as any).lrig_down : !r.A.field.signi.some(z => z?.at(-1) === subject);
      const want = on && (typeof s === 'string' ? !!c.stays : c.blocks(s));
      if (hit === want) bad.push(`${label}:${hit ? '受けた' : '受けなかった'}`);
      logs.push(`【${label}】${hit ? '受けた' : '受けなかった'}`, ...r.logs);
    }
    return { diff: bad.join('・'), logs };
  }
  return { cases: C, sources, diffOf };
}

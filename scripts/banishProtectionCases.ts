/**
 * banishProtectionCases.ts — 「バニッシュされない」を持つ全カードを、実際の進行で動かして確かめる表（2026-12-28 新設）。
 *
 * 防ぐ対象は5種類：
 *  - `any`      ＝「バニッシュされない」＝バトル・効果（自分のものも）・パワー0以下のルール処理の全部（公式FAQ `WXK08-023`・`WDK12-007`・`WX05-017`）
 *  - `opp`      ＝「対戦相手の効果によって」＝バトル・自分の効果・ルール処理は防がない（公式FAQ `WX20-081`・`WXK07-038`）
 *  - `oppSigni` ＝「対戦相手のシグニの効果によって」／`oppSigni1`＝「レベル１のシグニの」／`oppLv2`＝「レベル２以下の、ルリグとシグニの」
 *  - `once`     ＝「次に／代わりにバニッシュされ」ない＝1回だけ（ルール処理は残ったあと次のルール処理でバニッシュされる＝公式FAQ `WX15-010`）
 * 盤面＝守る側は A。`on` は守られるはずの盤面、`off` は条件を外した盤面（守られないはず）。
 */
import type { CardData } from '../src/types';
import type { CardEffect } from '../src/types/effects';
import { createBoardScene, type SideSetup, type SceneAct } from './boardScene';

export type BanishClass = 'any' | 'opp' | 'oppSigni' | 'oppSigni1' | 'oppLv2' | 'once';
export const CAUSES = ['バトル', 'シグニLv1', 'シグニLv3', 'ルリグLv4', 'ルリグLv2', 'アーツ', '自分の効果', 'パワー0'] as const;
const BLOCKS: Record<BanishClass, string> = {
  any: '11111111', opp: '01111100', oppSigni: '01100000', oppSigni1: '01000000', oppLv2: '01001000', once: '11111110',
};
interface Board { a: SideSetup; b?: SideSetup; active: 'A' | 'B'; phase?: string; acts?: SceneAct[]; opt?: string; pick?: string; /** 期待が種類の既定と違うとき */ expect?: string }
interface Case { card: string; note?: string; kind: BanishClass; zone: number; on: Board; off?: Board[] }

/** 原文に「バニッシュされない」等を持つのに表に無い札（新しいカードを足したらここに出る）。 */
export function missingFromTable(cards: CardData[], cases: { card: string }[]): string[] {
  const known = new Set(cases.map(c => c.card));
  return [...new Set(cards.filter(c => /バニッシュされ(?:ない|ず|なく)/.test(`${c.EffectText ?? ''}${c.BurstText ?? ''}`)).map(c => c.CardNum.split('#')[0]))].filter(n => !known.has(n));
}

/* eslint-disable @typescript-eslint/no-explicit-any -- 盤面の行は素のまま触る */
export function banishProtectionCases(cards: CardData[], effectsOf: (n: string) => CardEffect[] | undefined) {
  const base = [...new Map(cards.filter(c => !c.CardNum.includes('#')).map(c => [c.CardNum, c])).values()];
  const plainText = (c: CardData) => !c.EffectText || c.EffectText === '-';
  const find = (type: string, f: (c: CardData) => boolean, i = 0): string => {
    const all = base.filter(c => c.Type === type && f(c)), hit = [...all.filter(plainText), ...all.filter(c => !plainText(c) && !/バニッシュされ|受けない|パワー|アタック/.test(c.EffectText!)), ...all][i];
    if (!hit) throw new Error(`該当なし: ${type}`);
    return hit.CardNum;
  };
  const cls = (k: string, lv?: number, i = 0) => find('シグニ', c => (c.CardClass ?? '').includes(k) && (lv === undefined || Number(c.Level) === lv), i);
  const P = find('シグニ', c => plainText(c) && Number(c.Level) === 1 && Number(c.Power) >= 1000), P3 = find('シグニ', c => plainText(c) && Number(c.Level) === 3);
  const lrig = (lv: number) => find('ルリグ', c => Number(c.Level) === lv && plainText(c));
  const L4 = lrig(4), L2 = lrig(2), ARTS = find('アーツ', c => (c.EffectText ?? '').startsWith('カードを'));
  const resona = find('レゾナ', c => !/バニッシュされ|受けない/.test(c.EffectText ?? '')), redLrig = find('ルリグ', c => c.Color === '赤' && c.Level === '4'), whiteLrig = find('ルリグ', c => c.Color === '白' && c.Level === '4' && !/バニッシュ|パワー/.test(c.EffectText ?? ''));
  const T = (n: number, x = P) => Array<string>(n).fill(x);
  const spell = find('スペル', () => true);

  const C: Case[] = [];
  /** 印刷の【常】：`self` のシグニを中央（既定）に置く。 */
  const cont = (card: string, kind: BanishClass, on: Partial<Board> = {}, off: Partial<Board>[] = [], zone = 1, subject = card): void => {
    const board = (o: Partial<Board>): Board => ({ active: 'B', ...o, a: { ...o.a, signi: o.a?.signi ?? [0, 1, 2].map(z => z === zone ? `${subject}#S` : null) } });
    C.push({ card, kind, zone, on: board(on), off: off.map(board) });
  };
  /** 効果で得る：`subject` を中央に置き、`push` を積んでから確かめる。`off` は積まない盤面。 */
  const grant = (card: string, eff: string, subject: string, o: Partial<Board> & { trig?: boolean } = {}, kind: BanishClass = 'any', note?: string): void => {
    const b: Board = { active: 'B', ...o, a: { ...o.a, signi: o.a?.signi ?? [null, `${subject}#S`, null] } };
    C.push({ card, note, kind, zone: 1, on: { ...b, acts: [{ push: `${card}-${eff}`, ...(o.trig ? { trig: `${subject}#S` } : {}) }] }, off: [b] });
  };
  const inZone = (card: string, z: number, more: Record<number, string> = {}) => [0, 1, 2].map(i => i === z ? `${card}#S` : more[i] ?? null);

  // ── 「バニッシュされない」（印刷の【常】）
  cont('WX25-P2-055', 'any');
  cont('WD16-012', 'any', { b: { hand: [] } }, [{ b: { hand: [P] } }]);
  cont('WD20-011', 'any', { a: { signi: inZone('WD20-011', 1, { 0: cls('英知', 4) }) } }, [{ a: { signi: inZone('WD20-011', 1, { 0: cls('英知', 2) }) } }]);
  cont('WD23-022-E', 'any', { a: { life: [] } }, [{ a: { life: [P] } }]);
  cont('WDK08-Y11', 'any', { a: { state: { __power: 20000 } }, expect: '11111110' }, [{}]);   // パワー0以下なら条件を満たさない
  cont('WX09-013', 'any', { phase: 'ATTACK_SIGNI' }, [{ phase: 'MAIN' }]);
  cont('WX11-034', 'any', { b: { signi: [P, P3, null], field: { signi_charms: [P, null, null] } } }, [{}]);
  cont('WX12-037', 'any', { a: { trash: T(25) } }, [{ a: { trash: T(24) } }]);
  cont('WX14-CB02', 'any', { a: { signi: ['WX14-CB02', 'WX14-CB01#S', null] } }, [{ a: { signi: [null, 'WX14-CB01#S', null] } }, { a: { signi: [null, 'WX14-CB02#S', null] } }], 1, 'WX14-CB01');
  cont('WX16-044', 'any', { a: { field: { signi_acce: [null, ['WXDi-P09-TK03A'], null] } } }, [{}]);
  cont('WX21-015', 'any', { a: { signi: inZone('WX21-015', 1, { 0: cls('空獣', 1) }) } }, [{ a: { signi: inZone('WX21-015', 1, { 0: P3 }) } }]);
  cont('WXEX1-76', 'any', { active: 'A', a: { trash: T(30) } }, [{ active: 'B', a: { trash: T(30) } }, { active: 'A', a: { trash: T(29) } }]);
  cont('WXEX2-07', 'any', { active: 'A', a: { lrig: ['WXEX2-07'] } }, [{ active: 'B', a: { lrig: ['WXEX2-07'] } }], 1, cls('宝石', 1));
  cont('WXEX2-38', 'any', { a: { state: { lrig_riding_signi: ['WXEX2-38#S'] } } }, [{}]);
  cont('WXEX2-44', 'any', { active: 'B', phase: 'MAIN' }, [{ active: 'B', phase: 'ATTACK_SIGNI' }, { active: 'A', phase: 'MAIN' }]);
  cont('WXEX2-44', 'any', { active: 'B', phase: 'MAIN', a: { signi: ['WXEX2-44', `${P3}#S`, null] } }, [{}], 1, P3);
  const lv5 = 'WX21-029';   // 読み替え＝1〜9（自身は0〜4）＝表記の合計は11でも15にできる
  cont('WXEX2-47', 'any', { a: { signi: inZone('WXEX2-47', 1, { 0: lv5, 2: cls('英知', 2) }) } }, [{ a: { signi: inZone('WXEX2-47', 1, { 0: cls('英知', 3), 2: cls('英知', 3) }) } }]);
  cont('WXK03-026', 'any', { a: { state: { turn_arts_used_names: ['a', 'b', 'c'] } } }, [{ a: { state: { turn_arts_used_names: ['a', 'b'] } } }]);
  cont('WXK08-023', 'any', { active: 'A', a: { state: { subscriber_count: 100 } } }, [{ active: 'B', a: { state: { subscriber_count: 100 } } }, { active: 'A' }]);
  // ── 「バニッシュされない」を得る（期間つき）
  grant('WD21-001', 'E1', P, { active: 'A', a: { lrig: ['WD21-001'], state: { deck: T(10, find('シグニ', c => c.Level === '4')).map((n, i) => `${n}#d${i}`) } } });
  grant('WD21-007', 'E1', P, { opt: 'バニッシュされない', pick: P });
  grant('WDK08-L06', 'E1', P); grant('WX05-017', 'E1', P); grant('WXK01-007', 'E4', P); grant('WXDi-P03-010', 'E2', P); grant('WXDi-P09-071', 'E1', P);
  grant('WX08-018', 'E1', cls('美巧', 1)); grant('WX08-029', 'E2', 'WX08-029');
  grant('WX13-029', 'E1', P, { opt: 'バニッシュされない' });
  grant('WX16-006', 'E1', P, { opt: 'バニッシュされない' });
  grant('WX16-026', 'E1', 'WX16-026', { opt: '選択肢1' }); grant('WX16-037', 'E1', cls('武勇', 1), { trig: true });
  grant('WX17-072', 'E1', 'WX17-072', { a: { signi: inZone('WX17-072', 1, { 0: cls('英知', 4) }) } });
  grant('WX21-015', 'E3', cls('空獣', 1), {}, 'any', '【出】'); grant('WX21-Re05', 'E1', find('シグニ', c => c.Color === '赤' && c.Level === '1'), { a: { lrig: [redLrig] } });
  grant('WX21-Re07', 'E1', cls('天使', 1), { opt: '選択肢2' });
  grant('WXEX1-04', 'E1', resona, { active: 'A', opt: '選択肢3', trig: true }); grant('WXEX1-16', 'E2', resona); grant('WXEX1-72', 'E1', resona, { trig: true });
  grant('WXK04-002', 'E3', P, { opt: 'バニッシュ' }); grant('WXK07-028', 'E1', P, { opt: '選択肢2', pick: P, a: { field: { signi_charms: [null, P, null] } } });
  grant('WXK07-043', 'E1', 'WXK07-043', { a: { field: { signi_charms: [null, P, null] } } });
  grant('WXK09-047', 'E1', 'WXK09-047', { a: { energy: [1, 2, 3, 4].flatMap(l => T(2, cls('電機', l))) } });
  // 対戦相手のターンの間だけ
  for (const [card, a] of [['WDK12-007', { field: { signi_charms: [null, P, null] } }], ['WXDi-P03-018', {}]] as [string, SideSetup][]) {
    grant(card, 'E1', P, { a }); C.at(-1)!.off!.push({ ...C.at(-1)!.on, active: 'A' });
  }
  // パワー1000以下であるかぎり
  { const a: SideSetup = { energy: T(3, find('シグニ', c => c.Color === '緑')), signi: inZone('WX25-CP1-079', 1, { 0: cls('ブルアカ', 1) }) };
    grant('WX25-CP1-079', 'E1', 'WX25-CP1-079', { active: 'A', a: { ...a, state: { __power: 1000 } } }); C.at(-1)!.off = [{ a: { ...a, state: { __power: 1000 } }, active: 'A' }, { ...C.at(-1)!.on, a, expect: '00000001' }]; }
  // ── 1回だけ
  cont('WX13-031', 'once'); cont('WXK04-068', 'once', {}, [{ active: 'A' }]);
  cont('WX16-001', 'once', { a: { lrig: ['WX16-001'] } }, [{ active: 'A', a: { lrig: ['WX16-001'] } }], 1, cls('怪異', 1));
  grant('WX15-010', 'E1', cls('武勇', 1), {}, 'once');
  // ── 「対戦相手の効果によって」
  cont('WX06-022', 'opp', { a: { lrig: [whiteLrig] } }, [{ a: { lrig: [redLrig] } }]);
  cont('WX09-CB02', 'opp', { a: { signi: ['WX09-CB02', `${find('シグニ', c => (c.CardClass ?? '').includes('美巧') && /クロスアイコン/.test(c.EffectText ?? '') && c.CardNum !== 'WX09-CB02')}#S`, null] } }, [{ a: { signi: ['WX09-CB02', `${cls('美巧', 1)}#S`, null] } }]);
  cont('WX13-049', 'opp', { a: { trash: T(3, spell) } }, [{ a: { trash: T(2, spell) } }]);
  cont('WX20-038', 'opp');
  cont('WX20-081', 'opp', { a: { signi: ['WX20-081', `${resona}#S`, null] } }, [{ a: { signi: ['WX20-081', `${P}#S`, null] } }, {}]);
  cont('WXDi-D05-015', 'opp', { a: { trash: T(20) } }, [{ a: { trash: T(19) } }]);
  cont('WXDi-P01-039', 'opp', { active: 'A', a: { signi: ['WXDi-P01-039', `${P}#S`, null] } }, [{ active: 'B', a: { signi: ['WXDi-P01-039', `${P}#S`, null] } }, { active: 'A', a: { signi: ['WXDi-P01-039', `${P3}#S`, null] } }]);
  cont('WXDi-P06-046', 'opp', { a: { life: [] } }, [{ a: { life: [P] } }, { active: 'A', a: { life: [] } }]);
  cont('WXDi-P16-054', 'opp', { a: { state: { own_gate_zones: [1] } } }, [{ a: { state: { own_gate_zones: [0] } } }, { active: 'A', a: { state: { own_gate_zones: [1] } } }]);
  cont('WXEX1-01', 'opp', { a: { lrig: ['WXEX1-01'] } }, [{ active: 'A', a: { lrig: ['WXEX1-01'] } }], 1, cls('アーム', 1));
  cont('WXK01-039', 'opp', { a: { hand: [] } }, [{ a: { hand: [P] } }]);
  cont('WXK07-038', 'opp', { active: 'A', a: { life: T(3) }, b: { life: T(2) } }, [{ active: 'A', a: { life: T(2) }, b: { life: T(2) } }, { active: 'B', a: { life: T(3) }, b: { life: T(2) } }]);
  cont('WXK07-084', 'opp', { b: { signi: [P3, P3, P3] } }, [{ b: { signi: [null, P, null] }, a: { signi: inZone('WXK07-084', 1, { 0: P3, 2: P3 }) } }]);
  grant('WX22-Re04', 'E2', cls('英知', 1), { opt: '選択肢3', a: { signi: ['WX22-Re04', `${cls('英知', 1)}#S`, null] } }, 'opp');
  { const m = find('シグニ', c => (c.CardClass ?? '').includes('微菌') && c.Level === '1');
    grant('WXK07-029', 'E1', m, { a: { signi: [null, `${m}#S`, null], state: { __power: 5000 } } }, 'opp'); }
  grant('WXK11-033', 'E1', 'WXK11-033', {}, 'opp');
  // ── 「対戦相手の（レベルNの）シグニ／ルリグの効果によって」
  cont('WDK07-Y17', 'oppSigni'); cont('WXK04-064', 'oppSigni');
  cont('WXK01-094', 'oppSigni', {}, [{ a: { signi: inZone('WXK01-094', 1) } }], 2); C.at(-1)!.off![0].a.signi = inZone('WXK01-094', 0);
  cont('WXK01-096', 'oppSigni', {}, [{ a: { signi: inZone('WXK01-096', 2) } }], 0);
  cont('WXK01-099', 'oppSigni', {}, [{ a: { signi: inZone('WXK01-099', 0) } }]);
  cont('WXK08-036', 'oppSigni', { a: { signi: inZone('WXK08-036', 1, { 0: cls('電機', 1) }) } }, [{}]);
  cont('WDK17-015', 'oppSigni', { a: { field: { signi_acce: [null, ['WDK17-015'], null] } } }, [{}], 1, P);
  cont('WXDi-P03-074', 'oppSigni1');
  cont('WXDi-P10-046', 'oppLv2', {}, [{ active: 'A' }]);
  grant('WXDi-CP01-038', 'E1', cls('バーチャル', 1), { a: { signi: ['WXDi-CP01-038', `${cls('バーチャル', 1)}#S`, null] } }, 'oppLv2'); C.at(-1)!.off!.push({ ...C.at(-1)!.on, active: 'A' });

  // 能力を失っていれば、印刷の守りは無い
  for (const c of C) {
    if (!['WX25-P2-055', 'WX21-015', 'WXEX2-38', 'WX20-038', 'WXK04-064', 'WX13-031'].includes(c.card) || c.on.acts) continue;
    (c.off ??= []).push({ ...c.on, a: { ...c.on.a, state: { ...c.on.a.state, abilities_removed: [`${c.card}#S`] } } });
  }

  // ── 実行
  const ban = (n: string, owner: 'self' | 'opponent'): CardEffect => ({ effectId: `${n}-${owner === 'self' ? 'E98' : 'E99'}`, effectType: 'ACTIVATED', timing: ['MAIN'], duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
    action: { type: 'BANISH', target: { type: 'SIGNI', owner, count: 'ALL', filter: { cardType: 'シグニ' } } } } as unknown as CardEffect);
  const srcs = [P, P3, L4, L2, ARTS];
  const sc = createBoardScene(cards, n => srcs.includes(n) ? [...(effectsOf(n) ?? []), ban(n, 'opponent'), ban(n, 'self')] : effectsOf(n));
  const subjectOf = (s: any): string | undefined => s.field.signi.map((z: string[] | null) => z?.at(-1)).find((x?: string) => x?.endsWith('#S'));

  /** 1つの盤面で8通りの原因を試し、残ったら1・バニッシュされたら0（試せない原因は `-`）。 */
  async function probe(bd: Board, only?: number): Promise<{ bits: string; logs: string[] }> {
    let bits = ''; const logs: string[] = [];
    for (let i = 0; i < CAUSES.length; i++) {
      if (only !== undefined && i !== only) continue;
      const { __power, ...state } = (bd.a.state ?? {}) as Record<string, any>;
      const zone = bd.a.signi!.findIndex(z => typeof z === 'string' && z.endsWith('#S')), subject = bd.a.signi![zone] as string;
      const printed = Number(cards.find(c => c.CardNum === subject.split('#')[0])?.Power) || 0;
      const mods = __power !== undefined ? [{ cardNum: subject, delta: __power - printed }] : [];
      const front = 2 - zone, bs = [...(bd.b?.signi ?? [null, null, null])]; bs[front] = `${bs[front] ?? P3}#F`;
      const a: SideSetup = { ...bd.a, state: { ...state, temp_power_mods: mods } }, b: SideSetup = { ...bd.b, signi: bs, lrig: [L4] };
      const acts: SceneAct[] = [...(bd.acts ?? [])];
      if (i === 0) {
        // 自分のターンはアタックする側＝バトルではバニッシュされない（パワーが足りなければ両方残る）
        if (bd.phase === 'MAIN' || bd.active === 'A') { bits += '-'; continue; }
        // バトルの間だけ正面のパワーを上げる（条件に相手のパワーは出てこない）
        acts.push({ edit: r => { r.guest_state.temp_power_mods = [{ cardNum: `${String(bs[front]).split('#')[0]}#F`, delta: 90000 }]; } }, { phase: 'ATTACK_SIGNI' },
          { atk: front, by: 'B' });
      } else if (i <= 5) acts.push({ push: `${srcs[i - 1]}-E99`, by: 'B' });
      else if (i === 6) acts.push({ push: `${ARTS}-E98`, by: 'A' });
      else acts.push({ edit: r => { r.host_state.temp_power_mods = [...(r.host_state.temp_power_mods ?? []), { cardNum: subject, delta: -200000 }]; } });
      const pickName = sc.name(subject);
      const prefer = sc.prefer([pickName], bd.opt ?? '');
      const r = await sc.scene(a, b, acts, { active: bd.active, phase: bd.phase ?? (bd.acts ? 'ATTACK_ARTS' : 'ATTACK_SIGNI'), answer: (pe, res, row) => {
        const it = pe.interaction ?? pe;
        // 同じ名前の札が両方の場にいるときも、必ず確かめるシグニを選ぶ
        if ((it.candidates ?? []).includes(subject)) return { ...res, selected: [subject] };
        return prefer(pe, res, row);
      } });
      bits += subjectOf(r.A) ? '1' : '0'; logs.push(`【${CAUSES[i]}】`, ...r.logs);
    }
    return { bits, logs };
  }
  const expectOf = (c: Case, on: boolean, bd: Board) => bd.expect ? bd.expect : on ? BLOCKS[c.kind] : '00000000';
  /** 期待と違う原因（無ければ空文字）。 */
  const diffOf = (c: Case, on: boolean, bd: Board, bits: string): string => {
    const want = expectOf(c, on, bd);
    return [...bits].map((x, i) => x === '-' || x === want[i] ? '' : `${CAUSES[i]}:${x === '1' ? '残った' : '倒れた'}`).filter(Boolean).join('・');
  };
  return { cases: C, probe, diffOf };
}

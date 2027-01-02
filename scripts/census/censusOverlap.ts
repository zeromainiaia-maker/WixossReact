/**
 * censusOverlap.ts — 「代わりに〜」が2つ重なる場面の検査（2026-12-26 新設・`npm run census:overlap`）。
 *
 * 置き換えの能力を持つ札を2枚（守る側どうし／守る側と相手側／相手側どうし）並べ、シグニ1体をバトル・効果・パワー0で動かす。
 * 比べる先は**同じ盤面のまま片方の能力だけを外した結果**＝札の強化や条件は変わらないので、違いは置き換えだけになる。
 *
 *   O1 二重適用 … 両方あるときの結果が、どちらか片方だけのときの結果のどれとも一致しない（1つの出来事に2つ払った・両方失った 等）
 *   O2 選べない … 片方ずつなら結果が違うのに、両方あるとき持ち主がどう答えても片方の結果にしかならない（R-108＝持ち主が選ぶ）
 *      （バトルとパワー0は CPU の席が自分で決めるので出さない）
 *   O3 例外・落ち着かない・カードの重複／消滅
 *
 * ⚠候補出し＝置き換えた先の出来事が、もう片方で更に置き換わる連鎖（正しい）は O1 に出る。原文と公式FAQで1件ずつ判定する。
 * 使い方: npx tsx scripts/census/censusOverlap.ts [--jobs 6] [--only <番号>] [--v]（明細 docs/generated/_census_overlap.txt）
 */
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import type { CardData, PlayerState } from '../../src/types';
import type { CardEffect } from '../../src/types/effects';
import { MANUAL_EFFECTS } from '../../src/data/manualEffects';
import { loadBattleCards } from '../selfplay/battleCards';
import { createBoardScene, type SceneAct, type SceneResult, type SideSetup } from '../test/boardScene';

/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string) => { const i = process.argv.indexOf(k); return i < 0 ? undefined : process.argv[i + 1]; };
const verbose = process.argv.includes('--v');
const cards = loadBattleCards();
const byNum = new Map<string, CardData>(); for (const c of cards) if (!byNum.has(c.CardNum)) byNum.set(c.CardNum, c);
const srcText: Record<string, string> = JSON.parse(fs.readFileSync('docs/generated/_effect_srctext.json', 'utf-8'));
const numOf = (id: string) => id.replace(/-(E\d+\w*|BURST|TRAP).*$/, '');
const REPLACE = /(バニッシュされる|場を離れる|エナゾーンに置かれる|(?:手札|デッキ|トラッシュ)に(?:戻|移動|置か)[^。]{0,8})場合、[^。]*(?:。そうした場合、)?[^。]*代わりに/;

/** 置き換えの【常】を持つ、シグニゾーンに置ける札（効果単位）。 */
const sources = Object.keys(srcText).filter(id => {
  const c = byNum.get(numOf(id)), e = c?.effects?.find(x => x.effectId === id);
  return !!e && e.effectType === 'CONTINUOUS' && /シグニ|レゾナ/.test(c!.Type ?? '') && REPLACE.test(String(srcText[id]));
}).sort();
/** 相手のシグニの行き先を変える側か（守る側ではない）。 */
const hostile = (id: string) => /(?:対戦相手の(?!効果|ターン)[^。、]{0,20}|正面の[^。、]{0,8})シグニ[^。、]{0,25}(?:バニッシュされる|場を離れる)/.test(String(srcText[id]));

const removed = new Set<string>();
// ⚠効果が空の札は、対戦側（`buildEffectsMap`）が原文から作り直す＝外したことにならない。何もしない【常】を1つ残す。
const INERT = { effectId: 'INERT', effectType: 'CONTINUOUS', action: { type: 'STUB', id: 'RULE_REMINDER_TEXT' }, duration: 'PERMANENT', mandatory: true } as unknown as CardEffect;
// ⚠手書き定義（`manualEffects.ts`）は対戦側が番号で足し直す＝外す能力はそちらからも抜く（このプロセスの中だけ）。
const manualAll = new Map(Object.entries(MANUAL_EFFECTS));
const applyRemoved = () => { for (const [n, es] of manualAll) if (es.some(e => sourceNums.has(n) || removed.has(e.effectId))) MANUAL_EFFECTS[n] = es.filter(e => !removed.has(e.effectId)); };
const sourceNums = new Set(sources.map(numOf));
const effectsOf = (n: string): CardEffect[] | undefined => {
  const all = byNum.get(n)?.effects ?? [], left = all.filter(e => !removed.has(e.effectId));
  return all.length > 0 && left.length === 0 ? [INERT] : left;
};
const { scene, plain } = createBoardScene(cards, effectsOf);

const CLASS = (id: string) => [...String(srcText[id]).matchAll(/＜([^＞]+)＞/g)].map(m => m[1]);
/** 能力の条件に合う、効果の無いシグニ（合うクラスのもの → 無ければレベル1）。 */
function allyFor(ids: string[]): string[] {
  const out = new Set<string>([plain(1)]);
  if (ids.some(id => /ライズアイコン/.test(String(srcText[id])))) out.add([...byNum.values()].find(x => x.Type === 'シグニ' && /【ライズ】/.test(x.EffectText ?? '') && !x.effects?.some(e => e.effectType === 'CONTINUOUS'))!.CardNum);
  for (const id of ids) for (const cls of CLASS(id)) {
    const type = /レゾナ/.test(String(srcText[id])) ? 'レゾナ' : 'シグニ';
    const c = [...byNum.values()].find(x => x.Type === type && (x.CardClass ?? '').includes(cls) && !x.effects?.some(e => e.effectType === 'CONTINUOUS'));
    if (c) out.add(c.CardNum);
  }
  return [...out];
}
type Ev = { active?: 'B'; key: string; acts: (z: number) => SceneAct[]; phase: string };
const EVENTS: Ev[] = [
  { key: 'バトル', phase: 'ATTACK_SIGNI', acts: z => [{ atk: z }] },
  { key: '効果バニッシュ', phase: 'ATTACK_ARTS', acts: () => [{ push: 'WD07-008-E1' }] },
  { key: '効果で手札', phase: 'ATTACK_ARTS', acts: () => [{ push: 'WXDi-P08-007-E2' }] },
  // 守る側のターン（「対戦相手のターンの間」を持つのが相手側のとき・「あなたのターンの間」を持つのが守る側のとき）
  { key: '守る側のターンに手札', active: 'B', phase: 'ATTACK_ARTS', acts: () => [{ push: 'WXDi-P08-007-E2' }] },
  { key: 'パワー0', phase: 'ATTACK_ARTS', acts: () => [{ push: 'WX11-023-E1' }] },
];
/** 並べるシグニのレベル合計がリミットを超えないルリグ（常時能力なし）。 */
const LRIG = [...byNum.values()].filter(c => c.Type === 'ルリグ' && Number(c.Limit) >= 12 && !c.effects?.some(e => e.effectType !== 'ACTIVATED')).sort((x, y) => Number(y.Limit) - Number(x.Limit))[0].CardNum;
const ENERGE = [...byNum.values()].find(c => c.CardName.includes('エナジェ') && c.Type === 'シグニ')!.CardNum;
const spells = [...byNum.values()].filter(c => c.Type === 'スペル' && c.Color === '黒').slice(0, 3).map(c => c.CardNum);
const digest = (r: SceneResult, victim: string) => {
  const s = (x: PlayerState) => {
    const b = (l?: (string | null)[]) => (l ?? []).filter((n): n is string => !!n).map(n => n.split('#')[0]).sort().join(',');
    const f = x.field as any;
    return [f.signi.map((z: string[] | null) => z ? z.map(n => n.split('#')[0]).join('+') : '-').join('/'), f.signi_down.map((d: boolean) => d ? 1 : 0).join(''),
      `手${b(x.hand)}`, `エ${b(x.energy)}`, `ト${b(x.trash)}`, `山${x.deck.length}`, `ラ${x.life_cloth.length}`, `ル${b(x.lrig_trash)}|${b(x.lrig_deck)}`,
      `チ${b(f.signi_charms)}`, `ア${b((f.signi_acce ?? []).flat())}`, `外${b((x as any).exiled ?? (x as any).excluded)}`].join(' ');
  };
  void victim;
  return `${s(r.B)} ‖ ${s(r.A)}`;
};
const allIds = (r: SceneResult) => [r.A, r.B].flatMap(x => [...JSON.stringify([x.deck, x.hand, x.energy, x.trash, x.life_cloth, x.lrig_trash, x.lrig_deck, x.field.signi, (x as any).excluded, (x as any).exiled]).matchAll(/"([^"]+#\d+)"/g)].map(m => m[1]));

/** 答え方＝k 番目の「する」を選ぶ（-1＝全部断る・-2＝最初だけ断って次は受ける）。 */
const policy = (k0: number, victim: string, seen: { n: number }) => { let asked = 0; return (pe: any, res: any, row: any): any => {
  const i = pe.interaction ?? pe;
  if (i.type === 'CHOOSE') {
    const k = k0 === -2 ? (asked++ ? 0 : -1) : k0;
    const opts = (i.options ?? []).filter((q: any) => q.available !== false);
    const yes = opts.filter((q: any) => !/skip|^no|decline|none/.test(q.id));
    seen.n = Math.max(seen.n, yes.length);
    const x = k < 0 ? opts.find((q: any) => !yes.includes(q)) ?? opts[0] : yes[Math.min(k, yes.length - 1)] ?? opts[0];
    const energy: string[] = row.guest_state.energy;
    return { ...res, selected: [x.id, ...(x.costColors ?? []).map((_: unknown, j: number) => energy.at(-1 - j)).filter(Boolean)] };
  }
  const c: string[] = i.candidates ?? [];
  const hit = c.filter(n => n.split('#')[0] === victim);
  return hit.length && (i.maxCount ?? i.count ?? 1) === 1 ? { ...res, selected: [hit[0]] } : res;
}; };

interface Case { mine: string[]; foe: string[]; victim: string; ev: Ev }
async function runCase(c: Case, drop: string[], picks = [...Array(14).keys(), -1, -2]): Promise<{ outs: string[]; errs: string[] }> {
  removed.clear(); for (const d of drop) removed.add(d);
  // 調べる能力だけを残す（同じ札の別の【自】が2つ目の出来事を起こすと、置き換えの重なりと区別できない）
  const keep = new Set([...c.mine, ...c.foe]);
  for (const n of [...keep].map(numOf).concat(c.victim)) for (const e of byNum.get(n)?.effects ?? []) if (!keep.has(e.effectId)) removed.add(e.effectId);
  applyRemoved();
  const outs = new Set<string>(), errs: string[] = [];
  const [m1, m2] = [...new Set(c.mine.map(numOf))];
  const field = [m1 ?? null, c.victim, m2 ?? null];
  // 空いたゾーンには、能力が名指しするクラスのシグニを置く（「代わりに他の＜X＞をバニッシュ」の相手）
  const mate = allyFor([...c.mine, ...c.foe]).at(-1)!;
  if (c.victim === m1) field[0] = mate; else if (c.victim === m2) field[2] = mate;
  const acce = c.mine.filter(id => /アクセされているシグニ/.test(String(srcText[id]))).map(numOf);
  for (let i = 0; i < 3; i++) if (field[i] && acce.includes(field[i]!)) field[i] = null;
  const under = (n: string | null) => n ? [spells[0], spells[1], plain(2), plain(1), n] : null;
  const b: SideSetup = {
    signi: [under(field[0]), c.victim === m1 || c.victim === m2 ? under(c.victim) : [c.victim], under(field[2])],
    hand: [...spells, plain(1), plain(2)], energy: ['WD01-010', 'WD02-010', 'WD03-010', 'WD04-010', 'WD05-010', 'WD01-013'],
    trash: [plain(3)], field: { signi_charms: [null, 'WD05-013#801', null], signi_frozen: [false, true, false], signi_virus: [1, 1, 1], signi_acce: [null, [`${acce[0] ?? 'WX15-044'}#810`], null] },
  };
  const [f1, f2] = [...new Set(c.foe.map(numOf))];
  const a: SideSetup = { lrig: [LRIG], signi: [f2 ?? allyFor(c.foe).at(-1)!, f1 ?? plain(4), c.foe.some(id => /エナジェ/.test(String(srcText[id]))) ? ENERGE : null], state: { lrig_limit_mod: 5, bonds: c.foe.map(id => byNum.get(numOf(id))!.CardName) }, trash: [plain(4), ENERGE], energy: ['WD01-010'] };
  const seen = { n: 0 };
  for (const k of picks) {
    // 一度も選択が出なければ、答え方を変えても結果は同じ
    if (k !== 0 && (seen.n === 0 || seen.n <= k)) continue;
    try {
      const r = await scene(a, b, [...(c.ev.key === 'バトル' ? [{ edit: (row: any) => { row.host_state.temp_power_mods = [{ cardNum: row.host_state.field.signi[1].at(-1), delta: 30000 }]; } }] : []), ...c.ev.acts(1)], { phase: c.ev.phase, active: c.ev.active, answer: policy(k, c.victim, seen) });
      outs.add(digest(r, c.victim)); if (process.env.TRACE) console.error(`[外した ${drop}] 答え${k}: ${r.logs.join('/')}`);
      const ids = allIds(r); const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
      if (dup.length) errs.push(`重複 ${dup.slice(0, 3)}`);
    } catch (e) { errs.push(`例外 ${(e as Error).message.slice(0, 120)}`); }
  }
  return { outs: [...outs], errs };
}

/** 守る側のターンにだけ働く能力のときだけ、守る側のターンの出来事を試す。 */
const eventsFor = (ids: string[]) => EVENTS.filter(ev => ev.active !== 'B' || ids.some(id => (hostile(id) ? /対戦相手のターンの間/ : /あなたのターンの間/).test(String(srcText[id]))));

/** 段1＝1枚だけで置き換えが働く (札|動くシグニ|出来事) を洗う（答えは「する」だけ・置き換えを外した盤面と比べる）。 */
async function phase1(w: number, n: number) {
  const hits: string[] = [], onlyIds = arg('--only')?.split(',');
  const common = allyFor(sources);
  const jobs = sources.filter(id => !onlyIds || onlyIds.some(o => id.includes(o))).flatMap(id => [...new Set([...(hostile(id) ? [] : [numOf(id)]), ...allyFor([id]), ...common])].map(v => [id, v] as const));
  for (let k = w; k < jobs.length; k += n) {
    const [id, victim] = jobs[k];
    for (const ev of eventsFor([id])) {
      const c: Case = { mine: hostile(id) ? [] : [id], foe: hostile(id) ? [id] : [], victim, ev };
      if ((await runCase(c, [], [0])).outs[0] !== (await runCase(c, [id], [0])).outs[0]) hits.push(`${id}|${victim}|${ev.key}`);
    }
  }
  return { hits };
}
/** 段2＝同じシグニ・同じ出来事で両方とも働く組を、両方／片方ずつ／無しで比べる。 */
async function phase2(w: number, n: number, found: string[]) {
  const hits = new Set<string>(found);
  const only = arg('--only');
  const todo: { x: string; y: string; victim: string; ev: Ev }[] = [];
  const pool = [...new Set([...hits].map(h => h.split('|')[1]))];
  for (let i = 0; i < sources.length; i++) for (let j = i + 1; j < sources.length; j++) {
    const [x, y] = [sources[i], sources[j]];
    if (numOf(x) === numOf(y) || (only && !x.includes(only) && !y.includes(only))) continue;
    for (const ev of eventsFor([x, y])) {
      // 一方の能力は「自分自身」だけを守ることがあるので、動くシグニは両方の候補から取る（1つの出来事につき1体）
      const victim = pool.find(v => hits.has(`${x}|${v}|${ev.key}`) && hits.has(`${y}|${v}|${ev.key}`));
      if (victim) todo.push({ x, y, victim, ev });
    }
  }
  const out: string[] = []; let cases = 0;
  for (let k = w; k < todo.length; k += n) {
    const { x, y, victim, ev } = todo[k];
    cases++;
    const c: Case = { mine: [x, y].filter(id => !hostile(id)), foe: [x, y].filter(hostile), victim, ev };
    const both = await runCase(c, []), ax = await runCase(c, [y]), ay = await runCase(c, [x]), none = await runCase(c, [x, y], [0]);
    const single = new Set([...ax.outs, ...ay.outs, ...none.outs]);
    // 「場を離れる場合、代わりに〜へ」は、バニッシュの行き先の置き換えをどちらから適用しても最後に効く＝選べないのが正しい（O-607）
    const leaves = (id: string) => /場を離れる場合、代わりに/.test(String(srcText[id])), dest = (id: string) => hostile(id) || /代わりにトラッシュに置かれる/.test(String(srcText[id]));
    if (dest(x) && dest(y) && leaves(x) !== leaves(y)) continue;
    // 「バニッシュされる場合、代わりに（場に残る）」が強制なら、行き先の置き換えは適用する機会が無い＝選べないのが正しい
    const forcedStay = (id: string) => /バニッシュされる場合、代わりに/.test(String(srcText[id])) && !/もよい/.test(String(srcText[id])) && !dest(id);
    if ((dest(x) && forcedStay(y)) || (dest(y) && forcedStay(x))) continue;
    // 「代わりに他のシグニをバニッシュ」は、身代わりのバニッシュにも行き先の置き換えが続けて効く＝二重適用ではない
    const sacrifice = (id: string) => /代わりに.{0,20}をバニッシュしてもよい/.test(String(srcText[id]));
    if ((dest(x) && sacrifice(y)) || (dest(y) && sacrifice(x))) continue;
    const head = `${x} × ${y} ｜ ${victim} ｜ ${ev.key}`;
    for (const e of new Set(both.errs)) out.push(`O3 ${head} ｜ ${e}`);
    const odd = both.outs.filter(o => !single.has(o));
    if (odd.length) out.push(`O1 ${head}${verbose ? `\n   両方: ${odd.join('\n         ')}\n   片方: ${[...single].join('\n         ')}` : ''}`);
    const onlyX = ax.outs.filter(o => !none.outs.includes(o)), onlyY = ay.outs.filter(o => !none.outs.includes(o));
    const missX = onlyX.length > 0 && !onlyX.some(o => both.outs.includes(o)), missY = onlyY.length > 0 && !onlyY.some(o => both.outs.includes(o));
    if (ev.key !== 'バトル' && ev.key !== 'パワー0' && (missX || missY)) out.push(`O2 ${head} ｜ 選べない=${missX ? x : ''}${missY ? ` ${y}` : ''}${verbose ? `\n   両方: ${both.outs.join('\n         ')}\n   無い: ${(missX ? onlyX : onlyY).join('\n         ')}` : ''}`);
  }
  return { cases, out };
}

const HITS = 'node_modules/.tmp/overlap_hits.json';
const jobs = Number(arg('--jobs') ?? 8);
// 分担したプロセスは段1→段2を続けて行う（カードの読み込みを2度しない）。
type Part = { hits?: string[]; cases: number; out: string[] };
async function fanOut(reuse: string[] | null): Promise<{ hits: string[]; parts: Part[] }> {
  const kids = Array.from({ length: jobs }, (_, i) => spawn(process.execPath, [...process.execArgv, process.argv[1], '--part', `${i}/${jobs}`,
    ...(reuse ? ['--reuse'] : []), ...(verbose ? ['--v'] : []), ...(arg('--only') ? ['--only', arg('--only')!] : [])], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
  const next = <T,>() => Promise.all(kids.map(ch => new Promise<T>((res, rej) => { ch.once('message', m => res(m as T)); ch.once('exit', code => { if (code) rej(new Error(`分担したプロセスが止まった（${code}）`)); }); })));
  const hits = reuse ?? (await next<string[]>()).flat();
  const done = next<Part>();
  for (const ch of kids) ch.send(hits);
  return { hits, parts: await done };
}
if (arg('--part')) {
  const [w, n] = arg('--part')!.split('/').map(Number);
  const all = new Promise<string[]>(res => process.once('message', m => res(m as string[])));
  if (!process.argv.includes('--reuse')) process.send!((await phase1(w, n)).hits);
  process.send!(await phase2(w, n, await all), () => process.exit(0));
} else {
  const { hits, parts } = await fanOut(process.argv.includes('--reuse') ? JSON.parse(fs.readFileSync(HITS, 'utf-8')) : null);
  if (!arg('--only')) fs.writeFileSync(HITS, JSON.stringify(hits));
  const acted = new Set(hits.map(h => h.split('|')[0]));
  const out = parts.flatMap(p => p.out).sort();
  const lines = [`置き換えの重なり: 能力 ${sources.length}（1枚で働いたもの ${acted.size}）／ 重なった場面 ${parts.reduce((s, p) => s + p.cases, 0)} ／ 候補 ${out.length}`,
    `1枚でも働かなかった（盤面が条件を満たしていない）: ${sources.filter(s => !acted.has(s)).join(' ')}`, ...out];
  if (!arg('--only')) fs.writeFileSync('docs/generated/_census_overlap.txt', lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

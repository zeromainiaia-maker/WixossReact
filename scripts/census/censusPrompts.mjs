// 選択の台本センサス（2026-12-25新設）＝**誰に・何を・何枚・断れる形で・どの順番で選ばせたか**を原文と比べる。
//   実行: npm run census:prompts                                  （8並列でトレース → 集計。約1分。明細 docs/generated/_census_prompts.txt）
//         node scripts/census/censusPrompts.mjs --reuse --show P1 20 [--offset N]   （生成済みの台本から標本を原文つきで出す）
//         node scripts/census/censusPrompts.mjs --reuse --id <effectId,…>            （1効果の台本を全部出す）
//
// 🔑**なぜ要るか**＝ログと盤面差分は結果しか映さない。CPU 対戦では画面が出ないので、「結果は正しいが選ばせ方が違う」
//   （選ぶ人が逆・断れるはずが断れない・順番が違う・選ばせずに自動で決まる）はどの計器にも映らなかった。
// ⚠**候補出しであって判定ではない**＝1件ずつ原文と engine を読む。
// ⚠**コストの支払い画面（エナ・アーツ・グロウ・ガード）はここを通らない**＝映らない。盤面は汎用の2種（base／full）だけ。
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = argOf('--dir') ?? join('node_modules', '.tmp', 'prompts');
const JOBS = 8;

if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  const ids = new Set();
  for (const f of ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json']) {
    for (const k of Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')))) ids.add(k);
  }
  const all = [...ids];
  await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, all.filter((_, j) => j % JOBS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--prompts',
      '--variants', 'base,full,assist', '--ids-file', idsFile, '--json-out', join(DIR, `t${i}.json`)], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`トレース ${i} が失敗（exit ${c}）`)));
  })));
}

const live = new Map();
for (const f of fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f))) for (const es of Object.values(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')))) for (const e of es) live.set(e.effectId, JSON.stringify(e));
const effects = [];
for (let i = 0; i < JOBS; i++) for (const c of JSON.parse(fs.readFileSync(join(DIR, `t${i}.json`), 'utf8'))) for (const t of c.traces) {
  const runs = [];
  for (const [v, rs] of [['base', t.runs], ...Object.entries(t.variants ?? {}).map(([k, x]) => [k, x.runs])]) for (const [k, r] of Object.entries(rs)) runs.push({ where: `${v}/${k}`, ...r });
  effects.push({ id: t.effectId, type: t.effectType, raw: t.abilityText ?? '', runs });
}

const half = (s) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
/** 比べる本文＝注釈の（）と、付与する能力の「」の中と、【】の見出しのコスト部分を外す */
function bodyOf(raw) {
  let s = half(raw).replace(/（[^（）]*）|\([^()]*\)/g, '');
  s = s.replace(/「[^「」]*」/g, '「」');
  const m = /^(?:【[^】]*】|《[^》]*》|[^：。]){0,80}?：/.exec(s);
  if (/^【起】|^【出】/.test(s) && m) s = s.slice(m[0].length);
  return s;
}
/** 原文に出てくる「選ぶ対象」を順番に並べる（種類は台本の領域と同じ粒度） */
function phrasesOf(s) {
  const out = [];
  const add = (re, kind) => { for (const m of s.matchAll(re)) out.push({ at: m.index, kind, text: m[0] }); };
  add(/対戦相手の[^。、]{0,40}?シグニ\d体(?:まで)?を対象/g, '相シグニ');
  add(/あなたの(?!トラッシュ|エナゾーン|手札|デッキ|ルリグ)[^。、]{0,40}?シグニ\d体(?:まで)?を対象/g, '自シグニ');
  add(/あなたのトラッシュから[^。]{0,60}?\d枚(?:まで)?を対象/g, '自トラッシュ');
  add(/あなたのエナゾーンから[^。]{0,60}?\d枚(?:まで)?(?:を対象|をトラッシュ|を手札)/g, '自エナ');
  add(/対戦相手のエナゾーンから[^。]{0,60}?\d枚(?:まで)?を対象/g, '相エナ');
  add(/(?<!対戦相手は)(?<!対戦相手は自分の)手札(?:から[^。、]{0,30}?)?を\d枚(?:まで)?捨て/g, '自手札');
  add(/デッキから[^。]{0,60}?探して/g, '自デッキ');
  return out.sort((a, b) => a.at - b.at);
}

const RULES = {
  P1: '選ぶ人：原文は「対戦相手は〜（捨てる・置く・選ぶ）」なのに、相手に選ばせる場面が一度も無い',
  P2: '選ぶ人：原文に「対戦相手は／対戦相手が」が無いのに、相手に選ばせている',
  P3: '断れない：原文は「まで／てもよい」なのに、断れない形で選ばせている',
  P4: '断れる：原文に「まで／てもよい／好きな」が無いのに、対象を選ばないで済む',
  P5: '選択なし：原文は「を対象とし」なのに、選ばせずに盤面が動いた',
  P6: '順番：原文に出てくる順と、選ばせる順が逆',
  P7: '側：原文の対象が片側だけなのに、もう片側のシグニが候補に入っている',
  P8: '枚数：選ばせる枚数が、原文のどこにも出てこない',
  P10: 'ルリグ：アシストがいる盤面で「ルリグ１体を対象とし」なのに選ばせていない',
  P11: '順番：原文は対象を先に選ぶのに、支払い・選択を先に聞いている',
  P12: '選ぶ人：相手に「払うか」を聞いたのに、払うカードを（相手の領域から）自分が選んでいる',
  P9: '選択肢：「以下の〜から」のモード選択で、選ばせる数が原文と違う',
};
const hits = Object.fromEntries(Object.keys(RULES).map(k => [k, []]));

for (const e of effects) {
  const s = bodyOf(e.raw);
  const seen = new Set();
  const add = (k, r, ev) => { if (seen.has(k)) return; seen.add(k); hits[k].push({ id: e.id, where: r.where, ev, raw: e.raw }); };
  const picks = (r) => (r.prompts ?? []).filter(p => p.t === 'SELECT_TARGET');
  const fmt = (p) => `${p.who}が${p.t === 'SELECT_TARGET' ? '' : p.t + ' '}${(p.zones ?? p.opts ?? []).join('・')}から${p.n ?? '?'}${p.opt || p.upTo ? '（断れる）' : ''}→${p.then ?? ''}`;
  const seq = (r) => (r.prompts ?? []).map(fmt).join(' ⇒ ');
  const isMode = /以下の\d+つから/.test(s);
  const oppActs = /対戦相手は(?!.{0,6}(?:できない|得ない))[^。]{0,40}?(?:\d枚(?:まで)?(?:捨て|を?(?:トラッシュ|デッキ|選))|\d体(?:まで)?(?:を?(?:トラッシュ|手札|エナ|バニッシュ|対象|選))|てもよい|支払って)/.test(s);

  // P1（どの run でも相手が選んでいない ∧ 自分が相手の領域から選んだ）
  if (oppActs && !isMode && !e.runs.some(r => (r.prompts ?? []).some(p => p.who === '相'))) {
    const r = e.runs.find(x => (x.prompts ?? []).length || x.diff.length);
    if (r) add('P1', r, seq(r) || `選択なし・差分: ${r.diff.slice(0, 2).join(' ; ')}`);
  }
  for (const r of e.runs) {
    const ps = r.prompts ?? [];
    if (!/対戦相手[はが]|各プレイヤー|すべてのプレイヤー|両方のプレイヤー|お互い/.test(half(e.raw))) for (const p of ps) if (p.who === '相') add('P2', r, seq(r));
    const maySkip = /まで|てもよい|好きな|でもよい|かぎり|につき/.test(half(e.raw).replace(/ターン終了時まで|フェイズ終了時まで/g, ''));
    for (const p of picks(r)) {
      // 手札から場に出すのは断ってよい（R-145・公式FAQ）。束分けは0枚の束を作れる。
      const handToField = p.then === 'ADD_TO_FIELD' && (p.zones ?? []).every(z => z.endsWith('手札'));
      if (p.opt && !maySkip && !handToField && !/束に分ける/.test(s)) add('P4', r, seq(r));
      if (p.n > 1 && !p.opt && new RegExp(`${p.n}[枚体]まで`).test(s) && !new RegExp(`${p.n}[枚体](?!まで)`).test(s)) add('P3', r, seq(r));
      // P8
      if (p.n > 1 && !new RegExp(`${p.n}(?:[枚体つ]|回)`).test(s) && !/につき|好きな|すべて|同じ(?:数|枚数)|枚数|なるように|合計|になるまで/.test(s)) add('P8', r, seq(r));
      // P7
      const z = p.zones ?? [];
      if (z.includes('相シグニ') && z.includes('自シグニ') && !/(?<!対戦相手の|あなたの)(?:すべての)?[^。、「」のに]*シグニ\d体(?:まで)?を対象/.test(s) && !/あなた(?:か|または|と)対戦相手|いずれか/.test(s)) add('P7', r, seq(r));
      if (z.length === 1 && p.who === '自' && z[0] === '相シグニ' && !/対戦相手|シグニ\d体(?:まで)?を対象/.test(s)) add('P7', r, seq(r));
    }
    // P5
    if (!isMode && /\d[体枚](?:まで)?を対象と/.test(s) && !ps.length && r.diff.length && r.status === 'OK') add('P5', r, `差分: ${r.diff.slice(0, 3).join(' ; ')}`);
    // P6
    if (!isMode && !/代わりに/.test(s)) {
      const want = phrasesOf(s).map(x => x.kind);
      const got = ps.filter(p => p.who === '自' && p.zones?.length === 1 && ['SELECT_TARGET', 'SEARCH'].includes(p.t)).map(p => p.zones[0]).filter(z => want.includes(z));
      const uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);
      const w = uniq(want).filter(x => got.includes(x)), g = uniq(got);
      if (w.join() !== g.join() && want.length === uniq(want).length) add('P6', r, `原文: ${w.join(' → ')}／実際: ${g.join(' → ')}｜${seq(r)}`);
    }
    // P5b＝ルリグが3体いる盤面で「ルリグ1体を対象」なのに選ばせていない
    if (r.where.startsWith('assist') && !isMode && /(?<!センター)ルリグ1体(?:まで)?を対象と/.test(s) && !/レベル3のルリグ1体|自身/.test(s) && r.diff.length && !ps.some(p => p.zones?.some(z => /ルリグ|アシスト/.test(z)))) add('P10', r, `差分: ${r.diff.slice(0, 2).join(' ; ')}`);
    // P12（報告 c3a6a1da《ゼウス》の形。修正前の版で拾えることを確認済み）
    ps.forEach((p, i) => { if (i && ps[i - 1].who === '相' && ps[i - 1].t === 'CHOOSE' && p.who === '自' && p.t === 'SELECT_TARGET' && /手札|エナ|シグニ/.test(p.zones?.join() ?? '') && p.zones.every(z => z.startsWith('相')) && /TRASH|SEND|TRANSFER/.test(p.then ?? '')) add('P12', r, seq(r)); });
    // P11＝原文は「対象とし → 支払う／捨ててもよい／選ぶ」なのに、先に支払い・選択を聞いている
    const fst = ps.findIndex(p => p.t !== 'LOOK_AND_REORDER');
    if (fst >= 0 && ps[fst].t === 'CHOOSE' && !isMode && !/以下から|どちらか/.test(s)) {
      const tgt = s.search(/を対象とし/), ask = s.search(/てもよい|支払わないかぎり|一番上か一番下|を宣言/);
      // 先に対象を宣言する段があるのに選択が出ていない＝候補が1体で自動で決まっただけ
      if (tgt >= 0 && ask > tgt && !/SELECT_TARGET_ONLY|thisCardOnly.{0,80}BANISH|frontOfSelf/.test(live.get(e.id) ?? '')) add('P11', r, seq(r));
    }
    // P9
    const m = /以下の(\d+)つから(\d+)つ(まで)?/.exec(s) ;
    const c = ps.find(p => p.t === 'CHOOSE');
    if (m && c && c === ps[0] && c.opts?.length === +m[1] && (c.n ?? 1) !== +m[2] && !/代わりに|追加で|につき/.test(s)) add('P9', r, `${seq(r)}`);
  }
}

const lines = ['# 選択の台本センサス（候補出し・効果単位）', `# 効果 ${effects.length}件`, ''];
console.log(`選択の台本センサス（効果 ${effects.length}件）`);
for (const [k, d] of Object.entries(RULES)) {
  console.log(`  ${k}: ${String(hits[k].length).padStart(4)}  ${d}`);
  lines.push(`## ${k} ${d}（${hits[k].length}）`, ...hits[k].map(h => `${h.id}\t${h.where}\t${h.ev}`), '');
}
if (DIR.endsWith('prompts')) fs.writeFileSync('docs/generated/_census_prompts.txt', lines.join('\n'));
const show = argOf('--show');
if (show) {
  const n = Number(args[args.indexOf('--show') + 2]) || 20, off = Number(argOf('--offset') ?? 0);
  for (const h of hits[show].slice(off, off + n)) console.log(`\n── ${h.id} [${h.where}]\n${h.raw}\n  台本: ${h.ev}`);
}
const want = argOf('--id')?.split(',');
if (want) for (const e of effects.filter(x => want.includes(x.id))) {
  console.log(`\n── ${e.id}\n${e.raw}`);
  for (const r of e.runs) console.log(`  [${r.where}] ${r.status}\n${(r.prompts ?? []).map((p, i) => `    ${i + 1}. ${JSON.stringify(p)}`).join('\n')}\n    差分: ${r.diff.join(' ; ')}\n    ログ: ${r.logs.join(' / ')}`);
}

// 分かれ道の全通しセンサス（2026-12-25新設）＝条件の成否・選択肢・「してもよい」の する／しない を1つずつ切り替え、
//   効果の**すべての道**を engine で実行して、道ごとの結果を原文と比べる。
//   実行: npm run census:routes                                        （並列。約1分。明細 docs/generated/_census_routes.txt）
//         node scripts/census/censusRoutes.mjs --reuse --show R1 20 [--offset N]  （標本を原文つきで出す）
//         node scripts/census/censusRoutes.mjs --reuse --id <effectId,…>          （1効果の道を全部出す）
//
// 🔑**なぜ要るか**＝ほかの検査は「断る」「受ける」の2通りしか答えず、盤面が条件を満たさなければ本体は一度も実行されない。
// ⚠**候補出しであって判定ではない**＝1件ずつ原文と engine を読む。条件の成否は検査が切り替えているので、
//   「条件そのものが原文どおりか」は R10（どの盤面でも片側にしかならない条件）だけが見る。
// ⚠発動の条件（「〜したとき」の誘発）はここを通らない＝発動したものとして本体を実行する。
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import os from 'os';

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'routes');
const JOBS = Math.max(4, Math.min(14, os.cpus().length - 2));
if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  const all = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).flatMap(f => Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8'))));
  await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, all.filter((_, j) => j % JOBS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--ids-file', idsFile,
      '--variants', argOf('--variants') ?? 'base,full,nofield,rich,open', '--routes', join(DIR, `r${i}.jsonl`)], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`実行 ${i} が失敗（exit ${c}）`)));
  })));
}
const effects = [];
for (let i = 0; i < JOBS; i++) for (const l of fs.readFileSync(join(DIR, `r${i}.jsonl`), 'utf8').split('\n')) if (l) effects.push(JSON.parse(l));

const half = (s) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const bodyOf = (raw) => half(raw).replace(/（[^（）]*）|\([^()]*\)/g, '').replace(/「[^「」]*」/g, '「」');
const RULES = {
  R1: '通れない道：条件の成否・選択をどう切り替えても、一度も実行されない部分がある',
  R2: '止まる：途中で例外・無限ループ・答えられない選択になる',
  R3: 'カードが消える／2か所に現れる',
  R4: '何も起きない選択肢：どの盤面で選んでも盤面が変わらない',
  R5: '条件に意味がない：成立でも不成立でも結果が同じ',
  R6: '断れない：原文は「してもよい」なのに、しない道が無い',
  R7: '条件が無い：原文に「〜場合」があるのに、条件の分かれ道が無い',
  R8: '選択肢の数が原文と違う',
  R9: 'しないを選んだのに盤面が動く',
  R10: 'どの盤面でも成立しない（または必ず成立する）条件',
  R11: 'どの盤面でも何も起きない＝検査が本体を見ていない（golden にも番号が無い）',
};
const hits = Object.fromEntries(Object.keys(RULES).map(k => [k, []]));
const NO = /1つも選ばない|動かさない|そのまま戻す|出さない|選ばない|しない$|しない（|スキップ|支払わない|払わない|捨てない|置かない|使わない|skip/i;
// 包みの中が「払いますか」だけの道は、engine が包みを解いて処理する（部品としては実行されない）＝数えない
const ASK = /^\{"type":"STUB","id":"(OPTIONAL_COST|TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST|OPTIONAL_TRASH_ENERGY_CLASS|DECLARE_COLOR_COND_ENERGY_TRASH)"|^\{"type":"SEQUENCE","steps":\[\]\}/;
let routes = 0, capped = 0;
const goldenSrc = fs.readFileSync('scripts/test/goldenTest.ts', 'utf8');
const condSeen = new Map();
for (const e of effects) {
  routes += e.runs.length; if (e.capped) capped++;
  const nested = /\+\d+$/.test(e.id);   // 付与能力＝原文は親の効果全体なので、文と比べる規則には掛けない
  const s = nested ? '' : bodyOf(e.raw);
  const add = (k, ev) => hits[k].push({ id: e.id, ev, raw: e.raw });
  for (const d of e.dead) if (!ASK.test(d.brief)) add('R1', `${d.label} ＝ ${d.brief}`);
  const bad = e.runs.find(r => r.status !== 'OK');
  if (bad) add('R2', `${bad.v} ${bad.status} ${bad.detail ?? bad.logs.join('/')}｜${bad.path.join(' → ')}`);
  const lost = e.runs.find(r => r.diff.some(l => /\(消滅\)|⚠二重存在/.test(l)));
  if (lost) add('R3', `${lost.v} ${lost.diff.find(l => /\(消滅\)|⚠二重存在/.test(l))}｜${lost.path.join(' → ')}`);
  // R4＝選択肢ごとに、それを最後の分かれ道として選んだ道の結果を見る
  const byOpt = new Map();
  for (const r of e.runs) for (const p of r.path) if (p.startsWith('選択') && !NO.test(p) && !/つ選ぶ$|支払|0枚|0を宣言|\(0\)/.test(p)) {
    const o = byOpt.get(p) ?? byOpt.set(p, { n: 0, moved: 0, log: '' }).get(p); o.n++; if (r.diff.length) o.moved++; else o.log = r.logs.at(-1) ?? '（ログなし）';
  }
  for (const [p, o] of byOpt) if (o.moved === 0) add('R4', `「${p}」 ${o.n}通り ログ: ${o.log}`);
  // R5＝同じ前提で条件の答えだけ違う組
  const condKeys = new Set(e.runs.flatMap(r => r.path.filter(p => p.startsWith('条件')).map(p => p.split('=')[0])));
  for (const k of condKeys) {
    const g = new Map();
    for (const r of e.runs) {
      const i = r.path.findIndex(p => p.startsWith(`${k}=`)); if (i < 0) continue;
      const key = `${r.v}|${r.path.slice(0, i).join('>')}`; const yes = /=成立/.test(r.path[i]);
      const x = g.get(key) ?? g.set(key, { y: new Set(), n: new Set() }).get(key);
      (yes ? x.y : x.n).add(JSON.stringify([r.diff, r.logs]));
    }
    const pairs = [...g.values()].filter(x => x.y.size && x.n.size);
    if (pairs.length && pairs.every(x => JSON.stringify([...x.y].sort()) === JSON.stringify([...x.n].sort()))) add('R5', `${k} ${e.runs.find(r => r.path.some(p => p.startsWith(k + '=')))?.logs.join('/').slice(0, 200)}`);
  }
  const declines = e.runs.filter(r => r.path.some(p => NO.test(p)));
  if (/てもよい/.test(s) && !declines.length) add('R6', e.runs[0]?.choices.join('｜').slice(0, 300) || '選択なし');
  const ba = (s.replace(/そう(?:した|しなかった)場合|この方法で[^。]*?場合/g, '').match(/場合/g) ?? []).length;
  if (ba > 0 && e.conds.length === 0 && !e.runs.some(r => r.path.length > 0)) add('R7', `「場合」${ba}か所`);
  const m = /以下の(\d+)つ(?!を行う)/.exec(s);   // 「以下のNつを行う」は選択ではない
  if (m) {
    const shown = Math.max(0, ...e.runs.flatMap(r => r.choices.map(c => /^選択肢\[(.*)\] →/.exec(c)?.[1].split(' / ').filter(o => !NO.test(o)).length ?? 0)));
    if (shown !== +m[1]) add('R8', `原文 ${m[1]}つ・画面 ${shown}つ`);
  }
  if (/^[^。]*てもよい。そうした場合[^。]*。$/.test(s)) {
    const d = e.runs.find(r => r.path.length && NO.test(r.path.at(-1)) && r.path.filter(p => /^(対象|選択|探す)/.test(p)).length === 1 && r.diff.length);
    if (d) add('R9', `${d.path.join(' → ')} ⇒ ${d.diff.join(' / ').slice(0, 300)}`);
  }
  // R11＝材料がそろわず何も起きないまま通った効果（`--drill` か golden で本体を動かす）
  if (e.type !== 'CONTINUOUS' && e.runs.length && !e.runs.some(r => r.diff.length) && !goldenSrc.includes(e.id.replace(/\+\d+$/, ''))) add('R11', e.runs[0].logs.join(' / ').slice(0, 200) || '（ログなし）');
  for (const c of e.conds) if (c.real.length) {
    const key = c.c; const x = condSeen.get(key) ?? condSeen.set(key, { real: new Set(), ids: [] }).get(key);
    c.real.forEach(v => x.real.add(v)); x.ids.push(e);
  }
}
for (const [c, x] of condSeen) if (x.real.size === 1) hits.R10.push({ id: x.ids[0].id, ev: `${[...x.real][0] ? '必ず成立' : '成立しない'} ${c} （${x.ids.length}効果）`, raw: x.ids[0].raw });

const out = [`効果 ${effects.length}・実行した道 ${routes}（上限で打ち切った効果 ${capped}）`];
for (const k of Object.keys(RULES)) out.push(`${k.padEnd(3)} ${String(new Set(hits[k].map(h => h.id)).size).padStart(5)}効果  ${RULES[k]}`);
console.log(out.join('\n'));
if (args.includes('--id')) {
  const ids = new Set(argOf('--id').split(','));
  for (const e of effects) if (ids.has(e.id)) {
    console.log(`\n■ ${e.id}\n  原文: ${e.raw}\n  ${e.dead.map(d => `通れない: ${d.label} ${d.brief}`).join('\n  ')}`);
    for (const r of e.runs) console.log(`  [${r.v}] ${r.path.join(' → ') || '（一本道）'}\n      差分: ${r.diff.join(' / ').slice(0, 400) || 'なし'}\n      ログ: ${r.logs.join(' / ').slice(0, 300)}`);
  }
} else if (args.includes('--show')) {
  const k = argOf('--show'), n = +(args[args.indexOf('--show') + 2] ?? 20) || 20, off = +(argOf('--offset') ?? 0);
  for (const h of hits[k].slice(off, off + n)) console.log(`\n■ ${h.id}\n  原文: ${h.raw}\n  ${h.ev.slice(0, 420)}`);
} else {
  fs.writeFileSync('docs/generated/_census_routes.txt', [...out, '', ...Object.keys(RULES).flatMap(k => [`== ${k} ${RULES[k]}`, ...hits[k].map(h => `${h.id}\t${h.ev.slice(0, 260)}`), ''])].join('\n'), 'utf8');
}

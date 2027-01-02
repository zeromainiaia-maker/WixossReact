// 公開ログ・センサス（2026-12-28新設・`npm run census:reveallog`・明細 docs/generated/_census_reveal_log.txt・約2分）
//   全効果を、条件・選択の分かれ道ごとに実行し（`behaviorAudit.ts --routes`）、**非公開の領域（手札・デッキ・ライフクロスなど）の札の名前が
//   ログに出たか**を、原文の「公開する」「見る」と突き合わせる。
//   決まり＝「公開する」札は両者が見る＝共有ログに名前を出す／「見る」札は見た本人だけ＝共有ログに名前を出さず、自分だけに見える行か選択画面で見せる。
//   実行: node scripts/census/censusRevealLog.mjs [--reuse] [--show L1 20 [--offset N]] [--id <effectId,…>]
//
// 規則（候補出し＝原文を読んで判定する）
//   L1 漏れ      ：原文に「公開」が無いのに、非公開のままの札の名前が共有ログに出る
//   L2 漏れの疑い：原文に「公開」があるが、名前が出た行が「公開」の行ではない（見ただけの札・加えただけの札を書いている）
//   M1 出ない    ：原文に「公開」があるのに、どの道でも非公開の札の名前が共有ログに一度も出ない
//   M2 一部出ない：「公開し手札に加え」などで、デッキから非公開の領域へ動いた札の名前が出ない道がある
//   V1 見えない  ：原文に「見る」があるのに、見た本人にも札の名前が出ない（自分だけに見える行・選択画面のどちらも無い）
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import os from 'os';

const args = process.argv.slice(2);
const argOf = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'reveallog');
const JOBS = Math.max(4, Math.min(14, os.cpus().length - 2));
if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  const src = JSON.parse(fs.readFileSync('docs/generated/_effect_srctext.json', 'utf8'));
  const want = new Set(Object.entries(src).filter(([, t]) => /公開|見る|見て|見た|探して/.test(typeof t === 'string' ? t : JSON.stringify(t))).map(([id]) => id));
  const cards = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).flatMap(f => Object.entries(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8'))))
    .filter(([, es]) => es.some(e => want.has(e.effectId))).map(([n]) => n);
  await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, cards.filter((_, j) => j % JOBS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--ids-file', idsFile,
      '--variants', argOf('--variants') ?? 'base,rich,open', '--routes', join(DIR, `r${i}.jsonl`)], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`実行 ${i} が失敗（exit ${c}）`)));
  })));
}
const effects = fs.readdirSync(DIR).filter(f => f.endsWith('.jsonl')).flatMap(f => fs.readFileSync(join(DIR, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));

const PRIV = '\u{1F512}';
const HIDDEN = /手札|デッキ|ライフ(?!バースト)|裏|トラップ|シード|ボックス/;
const RULES = {
  L1: '漏れ：原文に「公開」が無いのに、非公開のままの札の名前が共有ログに出る',
  L2: '漏れの疑い：名前が出た行が「公開」の行ではない',
  M1: '出ない：原文に「公開」があるのに、どの道でも名前が共有ログに出ない',
  M2: '一部出ない：デッキから非公開の領域へ動いた札の名前が出ない道がある',
  V1: '見えない：原文に「見る」があるのに、見た本人にも出ない',
};
const hits = Object.fromEntries(Object.keys(RULES).map(k => [k, []]));
for (const e of effects) {
  const raw = e.raw.replace(/（[^（）]*）/g, '');
  const reveal = /公開/.test(raw.replace(/公開(され|した|領域)/g, '')) || /公開した/.test(raw), look = /見る|見て|見、/.test(raw);
  const runs = e.runs.filter(r => r.status === 'OK' && r.seen);
  const add = (k, r, why) => { if (!hits[k].some(h => h.id === e.id)) hits[k].push({ id: e.id, raw: e.raw, why, path: r?.path, logs: r?.logs, diff: r?.diff, choices: r?.choices, v: r?.v }); };
  let anyPub = false, anyOwn = false;
  for (const r of runs) {
    for (const s of r.seen) {
      if (s.pub) anyPub = true;
      if (s.own) anyOwn = true;
      const stays = HIDDEN.test(s.to);
      if (s.pub && stays && !s.twin) {
        const lines = r.logs.filter(l => !l.startsWith(PRIV) && l.includes(s.n));
        if (!reveal) add('L1', r, `${s.l}《${s.n}》 ${s.from}→${s.to}｜${lines[0]}`);
        else if (!lines.some(l => /公開/.test(l))) add('L2', r, `${s.l}《${s.n}》 ${s.from}→${s.to}｜${lines[0]}`);
      }
      if (reveal && !s.pub && stays && !r.logs.some(l => /枚ドロー/.test(l)) && /デッキ/.test(s.from) && !/デッキ/.test(s.to)) add('M2', r, `${s.l}《${s.n}》 ${s.from}→${s.to}`);
    }
    if (r.choices.some(c => /候補\d+件\[[^\]]*(デッキ|手札|相札|ライフ)/.test(c))) anyOwn = true;
  }
  if (reveal && runs.length && !anyPub) add('M1', runs.find(r => r.diff.length) ?? runs[0], '');
  if (look && !reveal && runs.length && !anyOwn && !anyPub) add('V1', runs.find(r => r.diff.length) ?? runs[0], '');
}
const print = h => `■ ${h.id}（${h.v}） ${h.why}\n  原文: ${h.raw.slice(0, 420)}\n  道: ${(h.path ?? []).join(' / ').slice(0, 200)}\n  ログ: ${(h.logs ?? []).join(' ⏎ ').slice(0, 500)}\n  差分: ${(h.diff ?? []).filter(d => !/状態/.test(d)).join(' ⏎ ').slice(0, 260)}\n`;
if (args.includes('--id')) {
  const ids = new Set(argOf('--id').split(','));
  for (const e of effects.filter(x => ids.has(x.id))) { console.log(`■ ${e.id}\n  ${e.raw}`); for (const r of e.runs) console.log(`  [${r.v}] ${r.path.join(' / ')}\n     ログ: ${r.logs.join(' ⏎ ')}\n     選択: ${r.choices.join(' ⏎ ')}\n     差分: ${r.diff.filter(d => !/状態/.test(d)).join(' ⏎ ')}`); }
} else if (args.includes('--show')) {
  const k = argOf('--show'), n = +(args[args.indexOf('--show') + 2] ?? 20) || 20, off = +(argOf('--offset') ?? 0);
  for (const h of hits[k].slice(off, off + n)) console.log(print(h));
}
const sum = Object.entries(RULES).map(([k, t]) => `${k} ${String(hits[k].length).padStart(4)}  ${t}`).join('\n');
console.log(`公開・見る・探すを含むカードの効果 ${effects.length}\n${sum}`);
fs.writeFileSync('docs/generated/_census_reveal_log.txt', `# 公開ログ・センサス（npm run census:reveallog で再生成）\n効果 ${effects.length}\n${sum}\n\n${Object.keys(RULES).map(k => `## ${k} ${RULES[k]}\n${hits[k].map(print).join('')}`).join('\n')}`);

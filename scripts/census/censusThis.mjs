// 「この〜」センサス（2026-12-27新設）＝原文が「このシグニ／ルリグ／カード／キー…」なのに、別の札に効いていないかを全数で調べる。
//   実行: npm run census:this                                    （約2分。明細 docs/generated/_census_this.txt）
//         node scripts/census/censusThis.mjs --reuse --show T3 20 [--offset N]   （標本を原文つきで出す）
//         node scripts/census/censusThis.mjs --reuse --id <effectId,…>
//
// やり方＝効果元より前（左のゾーン・置き場の先頭）に同じカードの「身代わり」を置いて実行する（`behaviorAudit.ts --this-out`）。
//   T1＝身代わりを「中身が同じで番号だけ違うカード」に変えると結果が変わる＝同名のどちらかを取り違えている。**0 が正**。
//   T2＝【常】の効果で、効果元以外の札の値も変わる（「他の」「すべての」なら正しい＝原文を読む）。
//   T3＝発動した効果で、身代わりが動いた・変わった（「あなたのシグニ1体を対象とし」なら正しい＝原文を読む）。
// ⚠T2・T3 は候補出し。⚠コストの支払いと、置き換えの【常】（「場を離れる場合、代わりに」）は通らない。
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'census_this');
const JOBS = 14;
const files = [];
for (const mode of ['force', 'no']) for (let i = 0; i < JOBS; i++) files.push({ mode, i, out: join(DIR, `${mode}${i}.jsonl`) });

if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  const src = JSON.parse(fs.readFileSync('docs/generated/_effect_srctext.json', 'utf8'));
  const has = new Set(Object.entries(src).filter(([, t]) => /この(シグニ|カード|ルリグ|キー|アーツ|スペル|レゾナ|ピース)/.test(JSON.stringify(t))).map(([k]) => k.replace(/-[^-]+$/, '')));
  const only = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f))
    .flatMap(f => Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')))).filter(n => has.has(n));
  const queue = [...files];
  const run = ({ mode, i, out }) => new Promise((ok, ng) => {
    const ids = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(ids, only.filter((_, j) => j % JOBS === i).join('\n'));
    fs.rmSync(out, { force: true });
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--ids-file', ids,
      '--variants', 'rich,open', ...(mode === 'force' ? ['--force-cond'] : []), '--this-out', out], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`${mode} ${i} が失敗（exit ${c}）`)));
  });
  await Promise.all(Array.from({ length: JOBS }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await run(j); }));
}

const hits = { T1: new Map(), T2: new Map(), T3: new Map() };
const seen = new Set();
const put = (t, r, text) => { if (!hits[t].has(r.id)) hits[t].set(r.id, { raw: r.raw, text }); };
for (const { out } of files) for (const line of fs.readFileSync(out, 'utf8').split('\n')) {
  if (!line) continue;
  const r = JSON.parse(line);
  seen.add(r.id);
  if (r.type === 'CONT') {
    const mix = r.hits.filter(h => h.startsWith('取り違え'));
    if (mix.length) put('T1', r, mix.slice(0, 3).join('\n'));
    const others = r.hits.filter(h => !h.startsWith('取り違え') && !h.includes('自S源'));
    if (others.length) put('T2', r, others.slice(0, 4).join('\n'));
    continue;
  }
  // 「この効果を繰り返す」は条件を強制すると終わらない（実戦では起きない）＝比べない。
  const mix = (r.mixed ?? []).filter(m => !m.includes('Maximum call stack'));
  if (mix.length) put('T1', r, mix[0]);
  const moved = (r.runs ?? []).flatMap(x => x.diff.map(d => d.trim()).filter(d => /^身代わり/.test(d)));
  if (moved.length) put('T3', r, [...new Set(moved)].slice(0, 4).join('\n'));
}
const block = (id, h) => `■ ${id}\n   ${h.raw}\n${h.text.split('\n').map(l => `   → ${l}`).join('\n')}`;
const head = `調べた効果 ${seen.size} 件 ／ T1 同名の取り違え ${hits.T1.size}（0 が正）／ T2 効果元以外も変わる【常】 ${hits.T2.size} ／ T3 身代わりが動いた ${hits.T3.size}`;
fs.writeFileSync('docs/generated/_census_this.txt', [head, ...Object.entries(hits).flatMap(([t, m]) => [`\n===== ${t} =====`, ...[...m].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([id, h]) => block(id, h))])].join('\n') + '\n');
console.log(head);
const show = argOf('--show'), id = argOf('--id');
if (show) [...hits[show]].slice(Number(argOf('--offset') ?? 0)).slice(0, Number(args[args.indexOf('--show') + 2]) || 20).forEach(([k, h]) => console.log(block(k, h)));
if (id) for (const k of id.split(',')) for (const [t, m] of Object.entries(hits)) if (m.has(k)) console.log(t, block(k, m.get(k)));
for (const [k, h] of show ? [] : hits.T1) console.log(block(k, h));

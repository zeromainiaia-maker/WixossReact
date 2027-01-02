// golden の入口（`npm run golden`）。
//   引数なし＝全件を複数のプロセスで分担する／`--only`・`--list` などの引数つき＝`goldenTest.ts` をそのまま動かす。
// 1本ごとに札の引き位置と乱数の種を決めてある（`goldenTest.ts` の `isolate`）＝どう分担しても結果は同じ。
// 🔑全部のテストがちょうど1回ずつ動いたことを、登録順の番号で確かめる（漏れ・二重・途中で落ちた分担は exit 1）。
// 1プロセスで全件を動かすとき＝`GOLDEN_JOBS=1 npm run golden`。
import fs from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const args = process.argv.slice(2);
const running = new Set();
const node = (env, stdio) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/test/goldenTest.ts', ...args], { stdio, env: { ...process.env, ...env } });
  running.add(p);
  p.on('error', reject).on('close', code => {
    running.delete(p);
    if (code !== 0) for (const q of running) q.kill();   // 1つ落ちたら、結果を待っているほかの分担も止める
    resolve(code ?? 1);
  });
});
if (args.length) process.exit(await node({}, 'inherit'));

const n = Math.max(1, Number(process.env.GOLDEN_JOBS) || Math.min(6, Math.floor(availableParallelism() / 2)));
const dir = join('node_modules', '.tmp'), timesFile = join(dir, 'golden_times.json');
fs.mkdirSync(dir, { recursive: true });
// 前回の所要時間で重いものから割り振る（知らないテストは登録順の番号で割り振られる）。割り振りは結果に影響しない。
let times = [];
try { times = JSON.parse(fs.readFileSync(timesFile, 'utf8')); } catch { /* 初回 */ }
const load = Array(n).fill(0), assign = {};
for (const [name, ms] of [...times].sort((a, b) => b[1] - a[1])) {
  if (name in assign) { load[assign[name]] += ms; continue; }
  const k = load.indexOf(Math.min(...load));
  assign[name] = k; load[k] += ms + 1;
}
const tag = `golden_${process.pid}`, assignFile = join(dir, `${tag}_assign.json`);
fs.writeFileSync(assignFile, JSON.stringify(assign));
const outs = Array.from({ length: n }, (_, k) => join(dir, `${tag}_${k}.json`));
const codes = await Promise.all(outs.map((out, k) => node({ GOLDEN_SHARD: JSON.stringify({ k, n, assign: assignFile, out }) }, 'inherit')));
const parts = outs.map(f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null));
for (const f of [assignFile, ...outs, ...outs.flatMap((_, k) => [`${assignFile}.blocks${k}`, `${assignFile}.blocks${k}.tmp`])]) fs.rmSync(f, { force: true });

const broken = codes.flatMap((c, k) => (c !== 0 || !parts[k] ? [k] : []));
if (broken.length) { console.log(`✗ 分担 ${broken.join(',')} が途中で落ちた（上のエラーを見る）`); process.exit(1); }
const total = parts[0].registered, seen = Array(total).fill(0);
for (const p of parts) for (const i of p.ran) seen[i]++;
const wrong = seen.flatMap((c, i) => (c === 1 ? [] : [i]));
if (wrong.length || parts.some(p => p.registered !== total)) { console.log(`✗ 動いた回数が1回でないテストがある（番号 ${wrong.slice(0, 10).join(',')}）`); process.exit(1); }
fs.writeFileSync(timesFile, JSON.stringify(parts.flatMap(p => p.times)));
const fails = parts.flatMap(p => p.fails).sort((a, b) => a.index - b.index);
console.log(`PASS ${total - fails.length} / FAIL ${fails.length}  (計 ${total})`);
if (fails.length) { console.log('\n--- FAIL ---'); for (const f of fails) console.log('  ✗ ' + f.message); process.exit(1); }
console.log('✓ 全構文ゴールデン通過');

// CPU の採点の盲点センサス（2026-12-29 新設・ユーザー依頼「トラップ以外にも CPU が考えていないものがないか調べる」）
//   実行: npm run census:cpublind                     （全効果を解決 → 集計。明細 docs/generated/_census_cpu_blind.txt・約1分）
//         npm run census:cpublind -- --reuse --show 自.field.signi_charms 20
// ■ 何を測るか＝全効果を「CPU が持ち主」で解決し、前後の盤面を CPU の採点（`evaluateBoard`）で比べる。
//   盤面は変わったのに点が1点も動かない効果＝CPU にとって「使っても使わなくても同じ」＝その効果の中では乱数・先頭固定で決まる。
//   項目（state のキー）ごとに、その項目だけを変えて点が動くかも数える（B2）。
// ⚠候補出し＝記録だけのキー（回数・直前の札）は点が動かなくて正しい。後から効く予約（次のターンに〜）は点が無いと読み漏れ。
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { join } from 'path';
const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'cpublind');
const JOBS = Number(argOf('--jobs') ?? Math.max(4, Math.min(20, os.cpus().length - 2)));
if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  for (const f of fs.readdirSync(DIR)) fs.unlinkSync(join(DIR, f));
  const all = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).flatMap(f => Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8'))));
  await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, all.filter((_, j) => j % JOBS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts', '--ids-file', idsFile,
      '--variants', argOf('--variants') ?? 'base,rich', '--cpu-blind', join(DIR, `r${i}.jsonl`)], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`実行 ${i} が失敗（exit ${c}）`)));
  })));
}
const effects = fs.readdirSync(DIR).filter(f => /^r\d+\.jsonl$/.test(f)).flatMap(f => fs.readFileSync(join(DIR, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
// デッキ採用数（作戦の優先度）＝ローカルに書き出したデッキ。無ければ 0。
const used = new Map();
for (const d of ['scratch/decks', 'scratch/decks-claude1']) if (fs.existsSync(d)) for (const f of fs.readdirSync(d).filter(f => f.endsWith('.json'))) {
  const j = JSON.parse(fs.readFileSync(join(d, f), 'utf8'));
  for (const deck of Array.isArray(j) ? j : j.decks ?? []) for (const n of new Set(JSON.stringify(deck).match(/"[A-Z][A-Za-z0-9]*-[A-Za-z0-9-]+"/g) ?? [])) used.set(n.slice(1, -1), (used.get(n.slice(1, -1)) ?? 0) + 1);
}
const show = argOf('--show');
const rows = effects.map(e => {
  const runs = e.runs.filter(r => r.keys.length > 0);
  return { ...e, changed: runs.length > 0, moved: runs.some(r => r.d > 0), keys: runs.flatMap(r => r.keys) };
});
const blind = rows.filter(r => r.changed && !r.moved);
const nosim = rows.filter(r => r.changed && r.runs.every(x => !x.sim));
const byKey = new Map();
for (const r of rows) for (const k of new Set(r.keys.map(x => x.k))) {
  const o = byKey.get(k) ?? { all: 0, zero: [], blind: [] };
  o.all++; if (r.keys.filter(x => x.k === k).every(x => x.d === 0)) o.zero.push(r); if (blind.includes(r)) o.blind.push(r);
  byKey.set(k, o);
}
const u = (rs) => new Set(rs.filter(r => used.has(r.card)).map(r => r.card)).size;
if (show) {
  const [key, n] = [show, Number(args[args.indexOf('--show') + 2]) || 20];
  const list = (key === 'nosim' ? nosim : (byKey.get(key)?.[args.includes('--zero') ? 'zero' : 'blind'] ?? [])).sort((a, b) => (used.get(b.card) ?? 0) - (used.get(a.card) ?? 0));
  for (const r of list.slice(0, n)) console.log(`${r.id} [${used.get(r.card) ?? 0}山] ${r.type}\n   ${r.raw.slice(0, 260)}\n   ${[...new Set(r.keys.map(k => `${k.k}:${k.d}`))].join(' ')} ${r.runs.map(x => x.status + (x.detail ? `(${x.detail})` : '')).join('/')}`);
  process.exit(0);
}
const out = [`全効果（【常】以外） ${rows.length} ／ 盤面が変わった ${rows.filter(r => r.changed).length} ／ B1 点が1点も動かない ${blind.length}（デッキ採用 ${u(blind)}枚） ／ B3 先読みで解けない ${nosim.length}`, '',
  'B2 項目ごと： 変えた効果数 ／ その項目だけでは点が動かない効果 ／ B1 に入る効果（うちデッキ採用カード）',
  ...[...byKey].filter(([, o]) => o.zero.length).sort((a, b) => b[1].blind.length - a[1].blind.length || b[1].zero.length - a[1].zero.length)
    .map(([k, o]) => `  ${k.padEnd(48)} ${String(o.all).padStart(5)} ${String(o.zero.length).padStart(5)} ${String(o.blind.length).padStart(5)} (${u(o.blind)})  例 ${o.blind.concat(o.zero).slice(0, 4).map(r => r.id).join(' ')}`)];
console.log(out.join('\n'));
fs.writeFileSync('docs/generated/_census_cpu_blind.txt', out.join('\n') + '\n\nB1 の一覧\n' + blind.map(r => `${r.id}\t${[...new Set(r.keys.map(k => k.k))].join(' ')}`).join('\n') + '\n', 'utf8');

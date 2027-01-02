// カード番号ごとに CSV の主な列と live の効果 JSON を並べる（カードの原文確認＝PLAN §5.8）: node scripts/effects/showCard.mjs <カード番号…>
import fs from 'fs';
import { cardCsvPaths } from '../cards/cardDataFiles.mjs';
const parse = (t) => { const rows = []; let row = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; } else f += c; } if (f || row.length) { row.push(f); rows.push(row); } return rows; };
const want = new Set(process.argv.slice(2));
const cards = new Map();
for (const p of cardCsvPaths({ tokens: true })) {
  const rows = parse(fs.readFileSync(p, 'utf8')); const h = rows[0];
  for (const r of rows.slice(1)) { const o = Object.fromEntries(h.map((k, i) => [k, r[i]])); if (want.has(o.CardNum) && !cards.has(o.CardNum)) cards.set(o.CardNum, o); }
}
const live = {};
for (const f of fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f))) Object.assign(live, JSON.parse(fs.readFileSync('public/data/' + f, 'utf8')));
for (const n of want) {
  const c = cards.get(n) ?? {};
  console.log(`\n===== ${n} ${c.CardName} [${c.Type}] 色=${c.Color} Lv=${c.Level} グロウ=${c.GrowCost} コスト=${c.Cost} リミット=${c.Limit} 限定=${c.Restriction} チーム=${c.Team} タイミング=${c.Timing} コイン=${c.Coin} クラス=${c.CardClass}`);
  console.log('原文:', c.EffectText);
  if (c.BurstText) console.log('LB:', c.BurstText);
  for (const e of live[n] ?? []) console.log(JSON.stringify(e));
}

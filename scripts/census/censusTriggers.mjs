/**
 * censusTriggers.mjs — 「〜のとき」が本当に発動しているかを、通し対戦のログで調べる。
 *
 * `selfplay:inv --logs-out <dir>` のログを読み、出来事（アタックした・バニッシュされた・ライフをクラッシュした・場に出た）が
 * 起きた札について、その出来事で発動するはずの**条件の無い**効果が、次の区切りまでに「◯◯ の【自】効果」として出ているかを見る。
 *
 * 使い方: node scripts/census/censusTriggers.mjs <ログのフォルダー> [--show <出来事>] [--all]
 *   ⚠候補出し＝能力を失っている・打ち消された・同名の別の札だった、でも出る。ログの前後を読んで判定する。
 */
import fs from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { cardCsvRelPaths } from '../cards/cardDataFiles.mjs';

const dir = process.argv[2];
const show = process.argv.includes('--show') ? process.argv[process.argv.indexOf('--show') + 1] : '';
const eff = {}, byName = new Map(), text = {};
for (const f of fs.readdirSync('public/data').filter(x => /^effects_.*\.json$/.test(x))) Object.assign(eff, JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')));
for (const f of cardCsvRelPaths()) for (const r of Papa.parse(fs.readFileSync(join('public/data', f), 'utf8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data)
  if (r.CardNum?.trim()) { byName.set(r.CardName, [...(byName.get(r.CardName) ?? []), r.CardNum]); text[r.CardNum] = `${r.EffectText}`; }

/** その出来事で必ず発動するはずの効果（条件・回数制限・コストが無いもの）。 */
const CONDS = ['condition', 'resolveCondition', 'resolveActiveCondition', 'activeCondition', 'triggerCondition', 'triggerFilter', 'usageLimit', 'cost', 'kizunaIcon', 'crossOnly', 'gainedByOwnContinuous', 'eichi', 'layerIcon'];
const plain = (e, timings) => e.effectType === 'AUTO' && (e.timing ?? []).some(t => timings.includes(t)) && (e.triggerScope ?? 'self') === 'self'
  && !CONDS.some(k => e[k] !== undefined && !(k === 'triggerFilter' && Object.keys(e[k]).join() === 'thisCardOnly'));
const N = '(.+?)';
const EVENTS = {
  アタックした: { re: new RegExp(`^(?:\\[CPU\\] )?${N}\\s*がアタック$`), timings: ['ON_ATTACK_SIGNI'] },
  バニッシュされた: { re: new RegExp(`^(?:.+?が)?${N}をバニッシュ$`), timings: ['ON_BANISH'] },
  クラッシュした: { re: new RegExp(`^${N}がライフをクラッシュ$`), timings: ['ON_OPP_LIFE_CRASHED'] },
  場に出た: { re: new RegExp(`^\\[CPU\\] シグニ配置: ${N}（ゾーン\\d）$`), timings: ['ON_PLAY'] },
};
const stat = {};
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.txt'))) {
  const lines = fs.readFileSync(join(dir, f), 'utf8').split('\n');
  lines.forEach((l, i) => {
    for (const [ev, d] of Object.entries(EVENTS)) {
      const name = d.re.exec(l)?.[1]?.trim(); if (!name) continue;
      const nums = byName.get(name) ?? []; if (!nums.length) continue;
      const effs = nums.map(n => (eff[n] ?? []).filter(e => plain(e, d.timings))); if (!effs.every(x => x.length)) continue;
      const s = stat[ev] ??= { n: 0, ok: 0, miss: new Map() }; s.n++;
      // 次の区切り（ターン・メイン終了・次の配置やアタック）を越えて少し先まで見る
      if (lines.slice(i + 1, i + 26).some(x => (x.includes(`${name} の`) && /効果/.test(x)) || x.includes(`${name}【自】`))) { s.ok++; continue; }
      const id = effs[0][0].effectId; (s.miss.get(id) ?? s.miss.set(id, []).get(id)).push([f, i]);
    }
  });
}
for (const [ev, s] of Object.entries(stat)) {
  console.log(`${ev}: 発動 ${s.ok} / ${s.n}（出なかった効果 ${s.miss.size}）`);
  if (show !== ev && !process.argv.includes('--all')) continue;
  for (const [id, at] of [...s.miss].sort((a, b) => b[1].length - a[1].length)) {
    const [f, i] = at[0]; const lines = fs.readFileSync(join(dir, f), 'utf8').split('\n');
    console.log(`  ${at.length}回 ${id}｜${(text[id.split('-E')[0]] ?? '').slice(0, 90)}\n      ${f.slice(0, 60)}:${i + 1}\n${lines.slice(i, i + 6).map(x => '        ' + x.slice(0, 110)).join('\n')}`);
  }
}

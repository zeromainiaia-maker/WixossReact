// 2026-12-04 公式のカード詳細ページのフォーマット欄（キー／ディーヴァのアイコン）を読み、
// src/data/officialFormatIcons.json の表を作り直す（パック番号では決まらない家族＝WDA・SP など）。
//
//   node scripts/archive/fetchOfficialFormats.mjs <家族名> <番号の正規表現>   例: SP '^SP\d'   WDA '^WDA-'
//
// その家族の本体（パックの CSV）と絵柄違い（_Variants.csv）を全部読み、アイコンを表へ書き戻す
// （その家族の行だけ入れ替える・families に家族を足す）。公開ページへの GET のみ・1枚 0.3秒間隔。
import fs from 'fs';
import Papa from 'papaparse';
import { cardCsvPaths, variantsCsvPath } from '../cards/cardDataFiles.mjs';

const [family, src] = process.argv.slice(2);
if (!family || !src) { console.error('使い方: node scripts/archive/fetchOfficialFormats.mjs <家族名> <番号の正規表現>'); process.exit(1); }
const re = new RegExp(src, 'i');
const rd = p => Papa.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true }).data;
const nums = [...new Set([...cardCsvPaths({ tokens: false }), variantsCsvPath()].flatMap(rd).map(r => (r.CardNum ?? '').trim()).filter(n => re.test(n)))];
console.log(`${family}: ${nums.length}枚`);
const icons = {}; const failed = [];
for (const n of nums) {
  const html = await (await fetch(`https://www.takaratomy.co.jp/products/wixoss/card_list.php?card=card_detail&card_no=${encodeURIComponent(n)}`)).text();
  if (!html.includes(n)) failed.push(n);
  const f = [...new Set([...html.matchAll(/icon_txt_format_([a-z]+)\.png/g)].map(x => x[1]))].join('+');
  if (f) icons[n] = f;
  await new Promise(r => setTimeout(r, 300));
}
if (failed.length) { console.error('ページが見つからない番号（表は書き換えない）:', failed.join(' ')); process.exit(1); }
const path = 'src/data/officialFormatIcons.json';
const table = JSON.parse(fs.readFileSync(path, 'utf8'));
table.families[family] = src;
for (const n of Object.keys(table.icons)) if (re.test(n)) delete table.icons[n];
Object.assign(table.icons, icons);
table.icons = Object.fromEntries(Object.entries(table.icons).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
fs.writeFileSync(path, JSON.stringify(table, null, 1) + '\n');
const cnt = {}; for (const n of nums) { const f = icons[n] ?? 'none'; cnt[f] = (cnt[f] ?? 0) + 1; }
console.log(cnt);

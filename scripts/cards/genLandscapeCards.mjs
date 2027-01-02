// 画像が横長のカードの一覧（src/data/landscapeCards.json）を作る（2026-12-19 ユーザー要望）。
//
//   node scripts/cards/genLandscapeCards.mjs
//
// カード本体・トークン・絵柄違いの全画像を ImageKit から小さく（高さ20px の PNG）取り、横 > 縦 の画像の
// **画像ファイル名（拡張子なし＝`cardImageFileName` と同じ表記）**を書く。読み手は `src/screens/deck/cardListStyles.ts` の
// `isLandscapeCard`＝画像の並びで2枠分の幅にする。
// 🔑Type では決められない＝キー・ピースのほか、Type が「トークン」の札にも横長が143枚ある（実測）。
// ⚠読むだけ（画像は変えない）。新しいカードを取り込んだら回し直す（`importNewCards.mjs --apply` が自動で呼ぶ）。
// ⚠取れなかった画像は書かない（縦長として扱われる）＝件数を出力に出す。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import { cardCsvPaths, variantsCsvPath } from './cardDataFiles.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(root, 'src', 'data', 'landscapeCards.json');

function imageBase() {
  if (process.env.VITE_CARD_IMAGE_BASE) return process.env.VITE_CARD_IMAGE_BASE;
  for (const f of ['.env.local', '.env']) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    const m = readFileSync(p, 'utf-8').match(/^\s*VITE_CARD_IMAGE_BASE\s*=\s*(.*)$/m);
    if (m && !m[1].includes('your-imagekit-id')) return m[1].trim();
  }
  throw new Error('VITE_CARD_IMAGE_BASE が無い（.env.local）');
}
const BASE = imageBase();
const fileStem = num => num.replace(/[^A-Za-z0-9._-]/g, '_'); // src/utils/cardImageUrl.ts の cardImageFileName と同じ

const nums = new Set();
for (const p of [...cardCsvPaths(), variantsCsvPath()]) {
  for (const row of Papa.parse(readFileSync(p, 'utf-8'), { header: true, skipEmptyLines: true }).data) {
    if (row.CardNum) nums.add(fileStem(row.CardNum.trim()));
  }
}

const landscape = [];
let failed = 0;
const queue = [...nums];
async function worker() {
  while (queue.length) {
    const stem = queue.shift();
    try {
      const res = await fetch(`${BASE}/tr:h-20,f-png/${stem}.webp`, { signal: AbortSignal.timeout(20000) });
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) { failed++; continue; }
      if (buf.readUInt32BE(16) > buf.readUInt32BE(20)) landscape.push(stem);
    } catch { failed++; }
  }
}
await Promise.all(Array.from({ length: 24 }, worker));
landscape.sort();
writeFileSync(OUT, JSON.stringify(landscape, null, 0).replace(/","/g, '",\n"').replace(/^\[/, '[\n').replace(/\]$/, '\n]') + '\n');
console.log(`画像 ${nums.size} 枚 / 横長 ${landscape.length} 枚 / 取れなかった ${failed} 枚 → ${OUT}`);

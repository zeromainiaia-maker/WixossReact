// カード一覧の並び順ファイル（public/data/CardDatas/listOrder.txt）を作る／新しいカードを足す（2026-12-03 ユーザー要望）。
//
//   node scripts/genListOrder.mjs          … 無ければ今の並び（index.json → CSV の順）で作る。
//                                            あれば手で並べた順を保ったまま、載っていないカードだけそのパックの見出しの末尾へ足す
//                                            （パックごと無ければファイルの末尾に新しい見出しを作る）
//   node scripts/genListOrder.mjs --check  … 書き換えずに検査だけ（存在しない番号・重複・載っていないカード）
//
// 🔑ファイルの読み方（アプリ `src/data/listOrder.ts` と同じ）＝**行頭の番号を上から順に読むだけ**。
//   見出し（`== パック ==`）と `#` の行は読み飛ばす＝見出しごと（パックごと）行を動かしても、カードの行を動かしてもよい。
//   ファイルに無いカードは一覧の最後に元の順で出る（消えない）。
// ⚠カード一覧の表示順だけ＝CSV・index.json（データの並びの正本）は変えない。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { CARD_DATA_DIR, cardDataIndex } from './cardDataFiles.mjs';

const OUT = join(CARD_DATA_DIR, 'listOrder.txt');
// 代表絵柄のあるカードは**代表の番号**で書く（画面で本体として出す番号＝`shownCardNum`）。読むときは本体へ戻す。
const REPS = JSON.parse(readFileSync(join(CARD_DATA_DIR, '..', '..', '..', 'src', 'data', 'artRepresentatives.json'), 'utf-8'));
const BODY_OF = new Map(Object.entries(REPS).map(([b, r]) => [r, b]));
const check = process.argv.includes('--check');

const cards = [];
for (const p of cardDataIndex().packs) {
  const rows = Papa.parse(readFileSync(join(CARD_DATA_DIR, p.file), 'utf-8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true }).data;
  for (const r of rows) if (r.CardNum) cards.push({ num: r.CardNum.trim(), name: (r.CardName ?? '').trim(), pack: p.pack });
}
const known = new Map(cards.map(c => [c.num, c]));
const line = c => `${REPS[c.num] ?? c.num}  ${c.name}`;
const HEAD = [
  '# カード一覧の並び順（上から順に表示する）',
  '# ・行の先頭のカード番号だけを読む（番号の後ろのカード名は見やすくするためのもの）',
  '# ・「== パック ==」と「#」で始まる行は読み飛ばす＝パックの塊ごと動かしても、パックの中で行を入れ替えてもよい',
  '# ・ここに無いカードは一覧の最後に元の順で出る。新しいカードを足したら node scripts/genListOrder.mjs で追記できる',
  '',
];

if (!existsSync(OUT)) {
  if (check) { console.log('listOrder.txt がまだ無い'); process.exit(1); }
  const out = [...HEAD]; let cur = null;
  for (const c of cards) { if (c.pack !== cur) { if (cur) out.push(''); out.push(`== ${c.pack} ==`); cur = c.pack; } out.push(line(c)); }
  writeFileSync(OUT, out.join('\n') + '\n', 'utf-8');
  console.log(`作った: ${OUT}（${cards.length}枚・${new Set(cards.map(c => c.pack)).size}パック）`);
  process.exit(0);
}

const text = readFileSync(OUT, 'utf-8').replace(/\r\n/g, '\n');
const lines = text.split('\n');
const seen = new Set(), unknown = [], dup = [];
for (const [i, l] of lines.entries()) {
  const t = l.trim(); if (!t || t.startsWith('#') || t.startsWith('==')) continue;
  const n = BODY_OF.get(t.split(/\s+/)[0]) ?? t.split(/\s+/)[0];
  if (!known.has(n)) unknown.push(`${i + 1}行目: ${n}`); else if (seen.has(n)) dup.push(`${i + 1}行目: ${n}`); else seen.add(n);
}
const missing = cards.filter(c => !seen.has(c.num));
console.log(`載っている ${seen.size} / ${cards.length}枚・載っていない ${missing.length}・存在しない番号 ${unknown.length}・重複 ${dup.length}`);
for (const u of unknown.slice(0, 20)) console.log('  ⚠存在しない番号 ' + u);
for (const d of dup.slice(0, 20)) console.log('  ⚠重複（2回目以降は無視される） ' + d);
if (check) process.exit(unknown.length || dup.length || missing.length ? 1 : 0);
if (!missing.length) process.exit(0);

// 載っていないカードを、そのパックの見出しの塊の末尾へ（無ければファイル末尾に見出しを作る）
const out = [...lines]; while (out.length && out[out.length - 1] === '') out.pop();
const byPack = new Map();
for (const c of missing) { if (!byPack.has(c.pack)) byPack.set(c.pack, []); byPack.get(c.pack).push(c); }
for (const [pack, list] of byPack) {
  const h = out.findIndex(l => l.trim() === `== ${pack} ==`);
  if (h < 0) { out.push('', `== ${pack} ==`, ...list.map(line)); continue; }
  let end = h + 1; while (end < out.length && !out[end].trim().startsWith('==')) end++;
  while (end > h + 1 && out[end - 1].trim() === '') end--;
  out.splice(end, 0, ...list.map(line));
}
const eol = text === readFileSync(OUT, 'utf-8') ? '\n' : '\r\n';
writeFileSync(OUT, out.join(eol) + eol, 'utf-8');
console.log(`追記した: ${missing.length}枚（${[...byPack.keys()].join(', ')}）`);

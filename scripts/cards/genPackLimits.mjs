// パック上限の区切りファイル `docs/lists/pack_limit_order.txt` → 画面が読む `src/data/packLimits.json`（2026-12-31 ユーザー要望）。
//
//   node scripts/cards/genPackLimits.mjs          … 読み取って書き出す。ファイルに無い新しいカードは末尾へ足す
//   node scripts/cards/genPackLimits.mjs --check  … 書かずに検査だけ（食い違いがあれば exit 1）
//
// 🔑読み方＝行頭のカード番号を上から読む。`@WX05まで` の行より上にあるカードが「WX05まで」で使える。
//   `#` と `== 見出し ==` の行は読み飛ばす。区切り・カードの行はユーザーが手で動かす。
// ⚠最後の区切りより下のカードは、どの制限でも使えない（制限なしのデッキだけ）＝新しいパックを足したら区切りも足す。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CARD_DATA_DIR, packCsvPaths, packOf, readCsvText } from './cardDataFiles.mjs';

const root = join(CARD_DATA_DIR, '..', '..', '..');
const SRC = join(root, 'docs', 'lists', 'pack_limit_order.txt');
const OUT = join(root, 'src', 'data', 'packLimits.json');
const check = process.argv.includes('--check');

// ファイルには画面で本体として出す番号（代表絵柄）で書いてある＝データの本体の番号へ戻す
const REPS = JSON.parse(readFileSync(join(root, 'src', 'data', 'artRepresentatives.json'), 'utf-8'));
const BODY_OF = new Map(Object.entries(REPS).map(([b, r]) => [r, b]));
const cards = new Map();
for (const p of packCsvPaths()) for (const l of readCsvText(p).split(/\r?\n/).filter(x => x.trim()).slice(1)) { const c = l.split(','); cards.set(c[0], c[1]); }

let text = readFileSync(SRC, 'utf-8');
const errors = [];
const limits = [];
const seen = new Set();
let cur = [];
text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
  const t = raw.trim();
  if (!t || t.startsWith('#') || t.startsWith('==')) return;
  if (/^[@＠]/.test(t)) {
    const label = t.slice(1).trim();
    if (!label) errors.push(`${i + 1}行目: @ の後ろが空`);
    if (limits.some(l => l.label === label)) errors.push(`${i + 1}行目: 「${label}」が2回ある`);
    limits.push({ label, cards: cur });
    cur = [];
    return;
  }
  const n = t.split(/\s+/)[0];
  const body = BODY_OF.get(n) ?? n;
  if (!cards.has(body)) errors.push(`${i + 1}行目: 存在しない番号 ${n}`);
  if (seen.has(body)) errors.push(`${i + 1}行目: ${n} が2回ある`);
  seen.add(body);
  cur.push(body);
});
if (errors.length) { console.error('❌ ' + errors.join('\n❌ ')); process.exit(1); }

const missing = [...cards.keys()].filter(n => !seen.has(n));
const json = `{\n "limits": [\n${limits.map(l => '  ' + JSON.stringify(l)).join(',\n')}\n ]\n}\n`;
if (check) {
  const same = readFileSync(OUT, 'utf-8').replace(/\r\n/g, '\n') === json;
  if (missing.length) console.error(`❌ ファイルに無いカード ${missing.length}枚: ${missing.slice(0, 10).join(' ')}`);
  if (!same) console.error('❌ packLimits.json が古い＝node scripts/cards/genPackLimits.mjs を実行');
  process.exit(missing.length || !same ? 1 : 0);
}
if (missing.length) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const add = [];
  let head = '';
  for (const n of missing) {
    const shown = REPS[n] ?? n;
    if (packOf(shown) !== head) { head = packOf(shown); add.push('', `== ${head} ==`); }
    add.push(`${shown}  ${cards.get(n)}`);
  }
  text = text.trimEnd() + eol + add.join(eol) + eol;
  writeFileSync(SRC, text);
  console.log(`末尾に ${missing.length}枚を足した。⚠docs/lists/pack_limit_order.txt の正しい位置へ動かし、必要なら区切り（@…まで）を足してからもう一度実行する`);
}
writeFileSync(OUT, json);
console.log(`区切り ${limits.length}・カード ${seen.size}枚・最後の区切りより後ろ ${cur.length + missing.length}枚 → src/data/packLimits.json`);

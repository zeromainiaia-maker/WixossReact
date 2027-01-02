// デッキフォルダの並び順 `docs/lists/deck_folder_order.txt`（ユーザーが手で並べ替える）→ 画面が読む `src/data/deckFolderOrder.json`（2027-01-02 ユーザー要望）。
//
//   node scripts/cards/genDeckFolderOrder.mjs          … 読み取って書き出す。ファイルに無い新しいルリグタイプは末尾へ足す
//   node scripts/cards/genDeckFolderOrder.mjs --check  … 書かずに検査だけ（食い違いがあれば exit 1）
//
// 🔑読み方＝1行に1つのルリグタイプを上から読む。空の行と `#` の行は読み飛ばす。「未設定」は書かない（常に最後）。
// ⚠`deckFolderOrder.json` の `order` は直に編集しない。`nonCenter`（フォルダを作らないタイプ）だけは JSON が正本＝そのまま残す。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { CARD_DATA_DIR, packCsvPaths, readCsvText } from './cardDataFiles.mjs';

const root = join(CARD_DATA_DIR, '..', '..', '..');
const SRC = join(root, 'docs', 'lists', 'deck_folder_order.txt');
const OUT = join(root, 'src', 'data', 'deckFolderOrder.json');
const check = process.argv.includes('--check');
const { nonCenter } = JSON.parse(readFileSync(OUT, 'utf-8'));

// センターに置けるルリグ（レベル0の「ルリグ」）のタイプ＝フォルダになる名前（`deckFolders.ts` の `deckFolderOf` と同じ作り方）
const types = new Set();
for (const p of packCsvPaths()) {
  for (const c of Papa.parse(readCsvText(p).replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data) {
    if (c.Type !== 'ルリグ' || c.Level !== '0') continue;
    const name = (c.CardClass ?? '').split(/[/／]/).map(s => s.trim()).filter(Boolean).join('/');
    if (name && name !== '-' && !nonCenter.includes(name)) types.add(name);
  }
}

let text = readFileSync(SRC, 'utf-8');
const errors = [];
const order = [];
text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
  const t = raw.trim();
  if (!t || t.startsWith('#')) return;
  if (!types.has(t)) errors.push(`${i + 1}行目: 「${t}」というルリグタイプは無い`);
  else if (order.includes(t)) errors.push(`${i + 1}行目: 「${t}」が2回ある`);
  order.push(t);
});
if (errors.length) { console.error('❌ ' + errors.join('\n❌ ')); process.exit(1); }

const missing = [...types].filter(t => !order.includes(t));
const jsonOf = list => JSON.stringify({ order: list, nonCenter }, null, 1) + '\n';
if (check) {
  const same = readFileSync(OUT, 'utf-8').replace(/\r\n/g, '\n') === jsonOf(order);
  if (missing.length) console.error(`❌ ファイルに無いルリグタイプ: ${missing.join(' ')}`);
  if (!same) console.error('❌ deckFolderOrder.json が古い＝node scripts/cards/genDeckFolderOrder.mjs を実行');
  process.exit(missing.length || !same ? 1 : 0);
}
if (missing.length) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  text = text.trimEnd() + eol + missing.join(eol) + eol;
  writeFileSync(SRC, text);
  console.log(`⚠末尾に足した（消した行も戻る）: ${missing.join(' ')}＝位置を直したらもう一度実行する`);
}
writeFileSync(OUT, jsonOf([...order, ...missing]));
console.log(`フォルダ ${order.length + missing.length}個 → src/data/deckFolderOrder.json`);

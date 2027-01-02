// 公式のカード詳細ページから FAQ と本文を集める（FAQ 照合＝docs/PLAN.md §5.8 の入力）。
//   node scripts/cards/fetchCardFaq.mjs            まだ取っていない番号だけ取る（途中で止めても続きから）
//   node scripts/cards/fetchCardFaq.mjs --refresh  全部取り直す
//   node scripts/cards/fetchCardFaq.mjs --stats    件数だけ出す
//   --out <ファイル>＝別のファイルへ取る（いまの控えを残したまま取り直し、差を見る）
// 出力＝scratch/faq/faq.jsonl（1行1番号・git 管理外）。公開ページへの GET のみ・3本並行・1本あたり 0.3秒間隔。
import fs from 'fs';
import Papa from 'papaparse';
import { cardCsvPaths, variantsCsvPath, readCsvText } from './cardDataFiles.mjs';

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const OUT = outAt < 0 ? 'scratch/faq/faq.jsonl' : args[outAt + 1];
fs.mkdirSync('scratch/faq', { recursive: true });
if (args.includes('--refresh')) fs.rmSync(OUT, { force: true });
const have = new Map();
if (fs.existsSync(OUT)) for (const l of fs.readFileSync(OUT, 'utf8').split('\n')) if (l) { const r = JSON.parse(l); have.set(r.num, r); }

const nums = [...new Set([...cardCsvPaths({ tokens: true }), variantsCsvPath()]
  .flatMap(p => Papa.parse(readCsvText(p), { header: true, skipEmptyLines: true }).data)
  .map(r => (r.CardNum ?? '').trim()).filter(Boolean))];

const decode = s => s
  .replace(/<br\s*\/?>\s*/gi, '\n').replace(/<img[^>]*\balt="([^"]*)"[^>]*>/gi, '$1').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t\r]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();

function parsePage(num, html) {
  const got = decode(/<p class="cardNum">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '');
  const faqBlock = /<div class="cardFaq">([\s\S]*?)<\/dl>/.exec(html)?.[1] ?? '';
  const faq = [...faqBlock.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map(m => ({ q: decode(m[1]), a: decode(m[2]) }));
  const skill = [...html.matchAll(/<div class="cardSkill">([\s\S]*?)<\/div>/g)].map(m => decode(m[1]));
  return { num, ok: got === num, got, skill, faq };
}

if (!args.includes('--stats')) {
  const todo = nums.filter(n => !have.has(n));
  console.log(`全 ${nums.length} 番号・残り ${todo.length}`);
  let done = 0, next = 0;
  const worker = async () => { while (next < todo.length) {
    const n = todo[next++];
    let html = null;
    for (let t = 0; t < 4 && html === null; t++) {
      try {
        const res = await fetch(`https://www.takaratomy.co.jp/products/wixoss/card_list.php?card=card_detail&card_no=${encodeURIComponent(n)}`, { signal: AbortSignal.timeout(30000) });
        if (res.ok) html = await res.text(); else throw new Error(`HTTP ${res.status}`);
      } catch (e) { console.error(n, String(e)); await new Promise(r => setTimeout(r, 5000 * (t + 1))); }
    }
    if (html === null) continue; // 次に回したとき取り直す
    const r = parsePage(n, html);
    have.set(n, r);
    fs.appendFileSync(OUT, JSON.stringify(r) + '\n');
    if (++done % 500 === 0) console.log(`${done} / ${todo.length}`);
    await new Promise(r => setTimeout(r, 300));
  } };
  await Promise.all([worker(), worker(), worker()]);
}
const rows = [...have.values()];
const uniq = new Set(rows.flatMap(r => r.faq.map(f => f.q + '\n' + f.a)));
console.log(`取得 ${rows.length}／番号が一致しないページ ${rows.filter(r => !r.ok).length}／FAQ のある番号 ${rows.filter(r => r.faq.length).length}／FAQ 延べ ${rows.reduce((s, r) => s + r.faq.length, 0)}・重複を除くと ${uniq.size}`);

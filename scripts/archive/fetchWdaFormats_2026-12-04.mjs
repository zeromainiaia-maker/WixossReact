// 2026-12-04 WDA の全カード（本体＋絵柄違い）について、公式のカード詳細ページのフォーマット欄（キー／ディーヴァのアイコン）を読む。
// 結果は src/utils/deckFormat.ts の WDA_KEY_NUMS / WDA_DIVA_NUMS。WDA のカードを足したらこれで測り直す（約1分・公開ページへの GET のみ）。
import fs from 'fs'; import Papa from 'papaparse';
const rd = p => Papa.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data;
const rows = [...rd('public/data/CardDatas/WDA.csv').map(r => ({ ...r, src: 'main' })), ...rd('public/data/CardDatas/_Variants.csv').filter(r => /^WDA/i.test(r.CardNum)).map(r => ({ ...r, src: 'variant' }))];
const out = [];
for (const r of rows) {
  const url = `https://www.takaratomy.co.jp/products/wixoss/card_list.php?card=card_detail&card_no=${encodeURIComponent(r.CardNum)}`;
  let fmts = 'ERR';
  try {
    const html = await (await fetch(url)).text();
    const m = [...html.matchAll(/icon_txt_format_([a-z]+)\.png/g)].map(x => x[1]);
    fmts = html.includes(r.CardNum) || html.includes(r.CardName) ? ([...new Set(m)].join('+') || 'none') : 'NOPAGE';
  } catch (e) { fmts = 'ERR ' + e.message; }
  out.push({ num: r.CardNum, name: r.CardName, type: r.Type, src: r.src, fmts });
  await new Promise(res => setTimeout(res, 300));
}
fs.writeFileSync(process.argv[2] ?? 'wda_formats.json', JSON.stringify(out, null, 1));
const cnt = {}; for (const o of out) cnt[o.fmts] = (cnt[o.fmts] ?? 0) + 1; console.log(cnt);

// 選択画面センサス（2026-12-25新設）＝全効果の選択データを**本物の選択画面**に表示し、実際に押して調べる。
//   実行: npm run census:promptui                                   （台本づくり＋表示。明細 docs/generated/_census_prompt_ui.txt）
//         node scripts/census/censusPromptUi.mjs --reuse --show U7 20       （生成済みの台本を使い、標本を見えている文つきで出す）
//         node scripts/census/censusPromptUi.mjs --reuse --shot <effectId>  （その効果の画面をスクリーンショット＝scratch/verify/）
//
// 🔑`census:prompts` は選択データが原文と合うかを見る。こちらは**その先**＝データは正しいのに
//   「押せない・見えない・書いてある場所が違う・何を選んでいるか分からない」を見る。
// ⚠候補出しであって判定ではない。⚠エナ・アーツ・グロウ・ガードの支払い画面と盤面側の表示は通らない。
// 画面はスマホの小さめ（375×667）で開く。カード画像は読み込まない（大きさは固定なので配置は変わらない）。
import fs from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const DIR = join('node_modules', '.tmp', 'promptui');
const SHARDS = 12, PAGES = 12;   // 1ページが1束を受け持つ

export const RULES = {
  U1: '画面：何も出ない・表示中に例外',
  U12: '進めない：決定・選択肢を押しても答えが返らない／押せるものが1つもない',
  U13: '進めない：候補があるのに、選んで決定できない（断ることはできる）',
  U16: '支払い：払えると出しているのに、エナでは払えない',
  U11: '候補：データにある候補の一部が選べない',
  U4: '配置：ボタンや候補が画面の外にあって届かない',
  U17: '配置：文字が背景の色に溶けて読めない',
  U10: '断る：断れる選択なのに断るボタンがない（またはその逆）',
  U2: '文言：「自分の／相手の」が実際と逆',
  U2b: '文言：書いてある置き場と、候補の置き場が違う',
  U2c: '文言：どこから選ぶか書いていない',
  U7: '文言：選んだカードをどうするか書いていない',
  U8: '文言：パワーの増減が0と出る',
  U9: '文言：場のシグニなのに、どのゾーンか出ていない',
  U14: '文言：同じ文のボタンが並んで区別できない',
  U15: '文言：選択肢の中身が書いていない（「選択肢1」のまま）',
  U3: '文言：内部の文字（カード番号・英語の識別子）が見えている',
  U5: '見出し：どのカードの効果か出ていない',
  U5b: '見出し：能力の文が出ていない',
  U6: 'ボタン：文字がない',
};

const shards = [];
if (!args.includes('--reuse')) {
  fs.mkdirSync(DIR, { recursive: true });
  const all = [];
  for (const f of ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json']) {
    for (const k of Object.keys(JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')))) if (!all.includes(k)) all.push(k);
  }
  shards.push(...Array.from({ length: SHARDS }, (_, i) => new Promise((ok, ng) => {
    const idsFile = join(DIR, `ids${i}.txt`);
    fs.writeFileSync(idsFile, all.filter((_, j) => j % SHARDS === i).join('\n'));
    spawn(process.execPath, ['--max-old-space-size=3000', 'node_modules/tsx/dist/cli.mjs', 'scripts/audit/behaviorAudit.ts',
      '--variants', 'base,full,assist', '--ids-file', idsFile, '--json-out', join(DIR, `t${i}.json`), '--ui-json', join(DIR, `u${i}.jsonl`)], { stdio: ['ignore', 'ignore', 'inherit'] })
      .on('exit', c => c === 0 ? ok() : ng(new Error(`トレース ${i} が失敗（exit ${c}）`)));
  })));
}
const readShard = (i) => fs.readFileSync(join(DIR, `u${i}.jsonl`), 'utf8').split('\n').filter(Boolean);
// 画面側は台本づくりと並行して起動しておく（できた分から表示する）。
const shardLines = Array.from({ length: SHARDS }, async (_, i) => { await shards[i]; return readShard(i); });

const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false, watch: null } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
let results = [];
try {
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
    if (!args.includes('--shot')) await page.route(/\.(png|jpe?g|webp|svg)|imagekit/i, r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
    page.on('pageerror', e => console.error('ページの例外:', e.message));
    await page.goto(`${url}verify.html?prompts`);
    await page.waitForFunction(() => !!window.__promptUi, undefined, { timeout: 60000 });
    return page;
  };
  if (args.includes('--shot')) {
    const page = await open();
    const lines = (await Promise.all(shardLines)).flat();
    fs.mkdirSync('scratch/verify', { recursive: true });
    for (const id of argOf('--shot').split(',')) {
      const hit = lines.filter(l => JSON.parse(l).effectId === id).slice(0, 4);
      for (const [n, l] of hit.entries()) {
        await page.evaluate(x => window.__promptShow(x), l);
        await page.waitForLoadState('networkidle').catch(() => {});
        const f = `scratch/verify/prompt-${id}-${n}.png`;
        await page.screenshot({ path: f });
        console.log(f);
        await page.reload(); await page.waitForFunction(() => !!window.__promptUi);
      }
    }
  } else {
    const pages = [await open()];
    pages.push(...await Promise.all(Array.from({ length: PAGES - 1 }, open)));
    results = (await Promise.all(pages.map(async (page, p) => {
      const out = [];
      for (let i = p; i < SHARDS; i += PAGES) {
        const lines = await shardLines[i];
        for (let at = 0; at < lines.length; at += 100) out.push(...await page.evaluate(x => window.__promptUi(x), lines.slice(at, at + 100)));
      }
      return out;
    }))).flat();
  }
} finally { await browser.close(); await server.close(); }

if (argOf('--dump')) fs.writeFileSync(argOf('--dump'), results.map(r => JSON.stringify(r)).join('\n'), 'utf8');   // 見えている文を全部書き出す（原文と読み比べる用）
if (results.length) {
  const by = Object.fromEntries(Object.keys(RULES).map(k => [k, []]));
  for (const r of results) for (const f of r.findings) by[f.rule].push({ ...r, note: f.note });
  const head = [`選択画面センサス（表示した選択 ${results.length}件・効果 ${new Set(results.map(r => r.effectId)).size}件）`,
    ...Object.entries(RULES).map(([k, v]) => `  ${k.padEnd(4)}: ${String(new Set(by[k].map(x => x.effectId)).size).padStart(4)}効果  ${v}`)];
  console.log(head.join('\n'));
  const show = argOf('--show');
  if (show) {
    const n = Number(args[args.indexOf('--show') + 2]) || 20, off = Number(argOf('--offset') ?? 0);
    for (const x of by[show].slice(off, off + n)) console.log(`\n${x.effectId} [${x.type}・答える人=${x.viewer}] ${x.note}\n   画面: ${x.text}`);
  } else {
    fs.writeFileSync('docs/generated/_census_prompt_ui.txt', [...head, ...Object.entries(by).filter(([, l]) => l.length).map(([k, l]) =>
      `\n■ ${k} ${RULES[k]}\n${[...new Set(l.map(x => `  ${x.effectId} [${x.type}・${x.viewer}] ${x.note}`))].join('\n')}`)].join('\n') + '\n', 'utf8');
  }
}
process.exit(0);

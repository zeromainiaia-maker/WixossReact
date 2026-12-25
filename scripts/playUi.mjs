// 画面の通し対戦（2026-12-25新設）＝本物の対戦画面を自動で押して最後まで通し、止まる所・押せない所・壊れた盤面を拾う。
//   実行: npm run play:ui                            （対人戦の両席・10戦・じゃんけんから決着まで）
//         npm run play:ui -- --cpu                   （人間1席 対 CPU）
//         npm run play:ui -- --seed 100 --games 20 --pages 8 --deck-dir scratchpad-synth
//         npm run play:ui -- --start mid|fresh        （既定は fresh＝最初から。mid はルリグとエナが育った中盤から＝大型カードを集中的に試す）
//         npm run play:ui -- --one <seed>            （その組だけを回す。止まったときの画面は scratchpad-verify/play-<seed>.png）
// 🔑データベースはメモリ上の代用品＝本番には触れない（`src/verify/fakeSupabase.ts`）。
// ⚠押し方は乱数＝強い弱いは関係ない。候補出しであって判定ではない。
import fs from 'fs';
import { join, resolve } from 'path';
import { build, preview } from 'vite';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const ONE = args.includes('--one');
const PAGES = ONE ? 1 : Number(argOf('--pages', '10')), GAMES = ONE ? 1 : Number(argOf('--games', '10')), SECS = Number(argOf('--secs', '240')),   // SECS＝1戦の上限
   SEED = Number(argOf('--one', argOf('--seed', '1')));
const DIRS = argOf('--deck-dir', 'scratchpad-decks,scratchpad-synth').split(',').filter(d => fs.existsSync(d)), START = argOf('--start', 'fresh'), CPU = args.includes('--cpu');
const decks = DIRS.flatMap(d => fs.readdirSync(d).filter(f => /^decks_.*\.json$/.test(f)).flatMap(f => JSON.parse(fs.readFileSync(join(d, f), 'utf8'))))
  .filter(d => (d.main_deck ?? []).length === 40 && (d.lrig_deck ?? []).length >= 5 && d.center_lrig);
if (decks.length < 2) { console.error(`${DIRS} に遊べるデッキがない（node scripts/listDecks.mjs --export scratchpad-decks）`); process.exit(1); }

// 検査用にまとめてビルドする（ソースが新しいときだけ・データベースの部品だけ差し替え）。本番の dist は触らない。
const OUT = resolve('node_modules/.tmp/playui-dist');
const newest = (dir) => Math.max(...fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => fs.statSync(join(f.parentPath, f.name)).mtimeMs));
const builtAt = fs.existsSync(join(OUT, 'verify.html')) ? fs.statSync(join(OUT, 'verify.html')).mtimeMs : 0;
process.env.VITE_CARD_IMAGE_BASE = '/no-image';
if (newest('src') > builtAt) await build({ logLevel: 'error', build: { outDir: OUT, emptyOutDir: true, copyPublicDir: false, minify: false, rollupOptions: { input: 'verify.html' } },
  plugins: [{ name: 'fake-supabase', enforce: 'pre', resolveId: id => (/supabaseClient$/.test(id) ? resolve('src/verify/fakeSupabase.ts').replace(/\\/g, '/') : null) }] });
// カードのデータは public から、画像は空の絵を返す
const TYPES = { '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const files = (req, res, next) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (/no-image|\.(png|jpe?g|webp|svg)$/.test(path)) { res.setHeader('Content-Type', 'image/svg+xml'); res.setHeader('Cache-Control', 'max-age=3600'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'); }
  const f = join('public', path), type = TYPES[path.slice(path.lastIndexOf('.'))];
  if (path.startsWith('/data/') && !path.includes('..') && type && fs.existsSync(f)) { res.setHeader('Content-Type', type); return fs.createReadStream(f).pipe(res); }
  next();
};
const server = await preview({ logLevel: 'error', build: { outDir: OUT }, preview: { port: 0, open: false }, plugins: [{ name: 'play-files', configurePreviewServer: s => { s.middlewares.use(files); } }] });
const url = server.resolvedUrls.local[0], results = [];
// 外へは出さない＝自分のサーバー以外の名前は引けなくする
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
const context = await browser.newContext({ viewport: { width: 760, height: 667 } });
fs.mkdirSync('scratchpad-verify', { recursive: true });
try {
  let next = SEED;
  await Promise.all(Array.from({ length: Math.min(PAGES, GAMES) }, async (_, i) => {
    await new Promise(r => setTimeout(r, i * 150));
    const page = await context.newPage();
    if (ONE) { page.on('framenavigated', f => console.error('移動:', f.url())); page.on('console', m => m.type() === 'error' && console.error('console:', m.text().slice(0, 300))); }
    page.on('pageerror', e => { if (ONE) console.error('例外:', e.message); });
    await page.goto(`${url}verify.html?match`);
    await page.waitForFunction(() => !!window.__playMatch, undefined, { timeout: 60000 });
    while (next < SEED + GAMES) {
      const seed = next++, a = decks[(seed * 7) % decks.length], b = decks[(seed * 13 + 5) % decks.length];
      const r = await page.evaluate(x => window.__playMatch(x), { decks: [a, b], cpu: CPU, seed, mid: START === 'mid', secs: SECS });
      if (r.end === 'STUCK' || ONE) await page.screenshot({ path: `scratchpad-verify/play-${seed}.png` });
      results.push({ seed, names: [a.name, b.name], ...r });
    }
    await page.close();
  }));
} finally { await browser.close(); server.httpServer.close(); }

fs.writeFileSync(join('node_modules', '.tmp', `playui-${CPU ? 'cpu' : 'pvp'}-${SEED}.json`), JSON.stringify(results, null, 1));
const ends = {}, by = {}, used = {};
for (const r of results) {
  ends[r.end] = (ends[r.end] ?? 0) + 1;
  for (const [k, v] of Object.entries(r.used)) used[k] = (used[k] ?? 0) + v;
  for (const f of r.findings) (by[`${f.kind} ${f.key}`] ??= []).push({ seed: r.seed, names: r.names, ...f });
}
const sum = (k) => results.reduce((n, r) => n + r[k], 0);
console.log(`画面の通し対戦（${CPU ? 'CPU 戦' : '対人戦'}） ${results.length}戦・${sum('clicks')}回押した・延べ${sum('turns')}ターン・終わり方 ${JSON.stringify(ends)}（WIN=決着 TIME=時間切れ STUCK=止まった）`);
console.log('押したボタン: ' + Object.entries(used).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k}×${v}`).join(' ｜ '));
for (const [k, l] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) {
  const f = l[0];
  console.log(`\n🔴 ${k}（${l.length}戦・seed ${l.map(x => x.seed).slice(0, 6)}） T${f.turn} ${f.phase} ${f.names.join(' 対 ')}\n   ${f.detail}\n   押した順: ${f.trail.join(' → ')}\n   ログ: ${f.logs.slice(-4).join(' ／ ')}`);
}
process.exit(0);

// 画面の検査（`playUi.mjs`・`censusUsePlay.mjs`）の土台＝検査用のビルドと、外へ出ないブラウザ。
import fs from 'fs';
import { join, resolve } from 'path';
import { build, preview } from 'vite';
import { chromium } from '@playwright/test';

export async function openUiHarness() {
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
  // 外へは出さない＝自分のサーバー以外の名前は引けなくする
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
  return { url: server.resolvedUrls.local[0], browser, close: async () => { await browser.close(); server.httpServer.close(); } };
}

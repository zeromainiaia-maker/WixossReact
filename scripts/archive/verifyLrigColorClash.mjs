// 実機検証：ディーバの「色の異なるルリグの同時使用制限」（デッキ編成の＋ボタンと警告）。
// 使い方: node scripts/archive/verifyLrigColorClash.mjs   （exit 0=PASS / 1=FAIL）
// ⚠事前に `decks.deck_format` 列が要る（SQL は docs/BUGFIXES.md の該当バッチ）。
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { harnessAccounts } from '../browser/verifyAccounts.mjs';
const acc = harnessAccounts()[0];
const SHOT = 'scratch/verify';
mkdirSync(SHOT, { recursive: true });

let killed = false;
const killTree = (p) => {
  if (!p || killed) return;
  killed = true;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { p.kill(); } catch { /* noop */ }
};

// 🔴**dev ではなく `vite preview`**（`verifyFullMatch.mjs` と同じ方式）。
//   dev は React の StrictMode で `useEffect` が2回走り、**`init()` が決めた画面を
//   `onAuthStateChange('SIGNED_IN')` が START へ上書きする**＝「オンライン対戦」を押しても
//   START に戻る（実測＝このスクリプトが3回連続でマッチング画面へ入れなかった）。
const distIsFresh = () => {
  try {
    const distTime = statSync('dist/index.html').mtimeMs;
    let newest = null;
    const scan = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const q = join(dir, e.name);
        if (e.isDirectory()) scan(q);
        else { const t = statSync(q).mtimeMs; if (!newest || t > newest) newest = t; }
      }
    };
    for (const d of ['src', 'public']) scan(d);
    return !!newest && distTime > newest;
  } catch { return false; }
};
const buildFirst = () => new Promise((resolve, reject) => {
  if (distIsFresh()) { console.log('build スキップ（dist が新しい）'); return resolve(); }
  console.log('dist を build 中…');
  const b = spawn('npm', ['run', 'build'], { shell: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  b.stderr.on('data', (d) => { err += d.toString(); });
  b.on('error', reject);
  b.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('build 失敗: ' + err.slice(-1500)))));
});
const startDev = () => new Promise((resolve, reject) => {
  const proc = spawn('npm', ['run', 'preview'], { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let url = null;
  const onData = (b) => {
    const m = b.toString().replace(/\[[0-9;]*m/g, '').match(/(http:\/\/localhost:\d+)/);
    if (m && !url) { url = m[1]; resolve({ proc, url }); }
  };
  proc.stdout.on('data', onData); proc.stderr.on('data', onData);
  proc.on('error', reject);
  setTimeout(() => { if (!url) { killTree(proc); reject(new Error('preview 起動タイムアウト')); } }, 30000);
});

const results = [];
const check = (ok, msg) => { results.push({ ok, msg }); console.log(`  ${ok ? '✓' : '✗'} ${msg}`); };

await buildFirst();
const { proc, url } = await startDev();
process.on('exit', () => killTree(proc));
console.log('preview:', url);
let code = 0;
try {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByPlaceholder('ユーザーネーム').fill(acc.username);
  await page.getByPlaceholder('パスワード').fill(acc.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('input')].some((i) => i.placeholder === 'ユーザーネーム'), { timeout: 15000 });

  const openFormatModal = async () => {
    await page.getByRole('button', { name: '⚙ デッキ設定' }).click();
    await page.locator('[data-testid="deck-format-open"]').click();
    await page.waitForTimeout(400);
  };
  const setFormat = async (id) => {
    await page.locator(`[data-testid="deck-format-${id}"]`).click();
    await page.waitForTimeout(700);
  };
  const closeModal = async () => {
    await page.getByRole('button', { name: '閉じる' }).click();
    await page.waitForTimeout(400);
  };

  // ───── デッキを開く（ハーネス用アカウントの先頭のデッキ）─────
  await page.getByRole('button', { name: 'デッキ編成' }).click();
  await page.waitForTimeout(800);
  let deck = page.locator('[data-testid^="deck-card-"]').first();
  if (await deck.count() === 0) {
    const folder = page.locator('[data-testid^="deck-folder-"]').first();
    if (await folder.count() > 0) { await folder.click(); await page.waitForTimeout(600); }
    deck = page.locator('[data-testid^="deck-card-"]').first();
  }
  await deck.waitFor({ timeout: 10000 });
  await deck.click();
  await page.waitForTimeout(600);

  const RIWATO0 = 'SP35-028';      // 無色 Lv0（タウィル）
  const TAWIL_W = 'WXDi-P16-008';  // 白タウィル Lv3（ディーバ）
  const box = () => page.getByPlaceholder('カード名・番号で検索');
  const openAdd = async () => { await page.getByRole('button', { name: 'カード追加' }).click(); await box().waitFor({ timeout: 10000 }); };
  const search = async (q) => { await box().fill(q); await page.waitForTimeout(600); };

  // ① ディーバ：無色 Lv0 を入れる → 白タウィルの＋が押せず、理由が出る
  await openFormatModal(); await setFormat('diva'); await closeModal();
  await openAdd();
  await search(RIWATO0);
  check(await page.locator(`[data-testid="search-add-${RIWATO0}"]`).isEnabled(), 'ディーバで無色 Lv0（リワト＝ノル）は入れられる');
  await page.locator(`[data-testid="search-add-${RIWATO0}"]`).click();
  await page.waitForTimeout(700);
  await search(TAWIL_W);
  check(await page.locator(`[data-testid="search-add-${TAWIL_W}"]`).isDisabled(), '🔴ディーバで無色 Lv0 と白タウィルを同時に入れられる');
  check(await page.locator(`[data-testid="search-color-clash-${TAWIL_W}"]`).count() === 1, '「共通する色が無い」の理由が行に出ている');
  await page.screenshot({ path: `${SHOT}/lrigcolor-blocked.png`, fullPage: false });

  // ② オールスター：入れられる → ディーバへ戻すと警告が出る
  await openFormatModal(); await setFormat('allstar'); await closeModal();
  await openAdd();
  await search(TAWIL_W);
  check(await page.locator(`[data-testid="search-add-${TAWIL_W}"]`).isEnabled(), 'オールスターでは白タウィルを入れられる');
  await page.locator(`[data-testid="search-add-${TAWIL_W}"]`).click();
  await page.waitForTimeout(700);
  check(await page.locator('[data-testid="deck-lrig-color-warning"]').count() === 0, 'オールスターで色の警告が出ている');
  await openFormatModal(); await setFormat('diva'); await closeModal();
  await page.waitForTimeout(500);
  const warn = page.locator('[data-testid="deck-lrig-color-warning"]');
  check(await warn.count() === 1, `🔴ディーバで食い違うデッキに警告が出ない`);
  console.log('    [警告]', ((await warn.textContent().catch(() => '')) ?? '').trim());
  await page.screenshot({ path: `${SHOT}/lrigcolor-warning.png`, fullPage: false });

  // 後始末＝入れた2枚を抜き、フォーマットを「自動」へ
  await openAdd();
  for (const n of [TAWIL_W, RIWATO0]) {
    await search(n);
    const rm = page.locator(`[data-testid="search-remove-${n}"]`);
    if (await rm.count() > 0 && await rm.isEnabled()) { await rm.click(); await page.waitForTimeout(600); }
  }
  check(await page.locator('[data-testid="deck-lrig-color-warning"]').count() === 0, '抜いたら警告が消える');
  await openFormatModal(); await setFormat('auto'); await closeModal();

  check(errors.length === 0, `コンソールエラー 0（実測 ${errors.length}）`);
  errors.forEach((e) => console.log('   ', e));
  await browser.close();
} catch (e) {
  console.log('✗ 実行時エラー:', e.message);
  code = 1;
} finally { killTree(proc); }

const fail = results.filter((r) => !r.ok).length;
console.log(`\n===== 実機: PASS ${results.length - fail} / FAIL ${fail} =====`);
process.exit(code || (fail ? 1 : 0));

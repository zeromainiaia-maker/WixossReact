// 実機検証：タッチ端末で入力枠の文字が16px以上（iPhone の Safari は16px未満の枠に触れると自動で拡大する）。
// 使い方: npm run build → node scripts/archive/verifyTouchInputs.mjs   （exit 0=PASS / 1=FAIL・データは書き換えない）
import { spawn, spawnSync } from 'node:child_process';
import { chromium, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { harnessAccounts } from '../verifyAccounts.mjs';
const acc = harnessAccounts()[0], PORT = 4199, url = `http://localhost:${PORT}`;
mkdirSync('scratchpad-verify', { recursive: true });
const proc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'ignore' });
const stop = () => { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else proc.kill(); };
let ng = 0;
const check = (ok, msg) => { if (!ok) ng++; console.log(`  ${ok ? '✓' : '✗'} ${msg}`); };
try {
  for (let i = 0; i < 60; i++) { if (await fetch(url).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 500)); }
  const browser = await chromium.launch();
  const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13'];
  const page = await (await browser.newContext(iphone)).newPage();
  const fields = async (label) => {
    const r = await page.evaluate(() => [...document.querySelectorAll('input,textarea,select')]
      .filter(e => !['checkbox', 'radio', 'range'].includes(e.type) && e.getClientRects().length)
      .map(e => ({ id: e.dataset.testid || e.placeholder || e.tagName, px: parseFloat(getComputedStyle(e).fontSize) })));
    const small = r.filter(x => x.px < 16);
    check(r.length > 0 && small.length === 0, `${label}：入力枠${r.length}個が全部16px以上${small.length ? '＝小さい ' + JSON.stringify(small) : ''}`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(over <= 0, `${label}：横にはみ出さない（${over}px）`);
    await page.screenshot({ path: `scratchpad-verify/touch-${label}.png` });
  };
  await page.goto(url, { waitUntil: 'networkidle' });
  check(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'タッチ端末として動いている');
  await fields('ログイン');
  await page.getByPlaceholder('ユーザーネーム').fill(acc.username);
  await page.getByPlaceholder('パスワード').fill(acc.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.locator('button:has-text("デッキ編成")').first().waitFor({ timeout: 20000 });
  await page.locator('[data-testid="start-card-list"]').click();
  await page.locator('[data-testid="search-name"]').waitFor({ timeout: 20000 });
  await fields('カード一覧');
  await page.getByRole('button', { name: /戻る/ }).first().click();
  await page.locator('button:has-text("デッキ編成")').first().click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'scratchpad-verify/touch-デッキ一覧.png' });
  console.log((await page.locator('button').allTextContents()).slice(0, 30).join(' | '));
  const cpuTab = page.locator('[data-testid="deck-kind-cpu"]');
  if (await cpuTab.count()) { await cpuTab.click(); await page.waitForTimeout(800); }
  const add = page.getByRole('button', { name: /新規|新しいデッキ|作成/ }).first();
  if (await add.count()) {
    await add.click(); await page.waitForTimeout(500);
    if (await page.locator('[data-testid="new-deck-modal"]').count()) { await fields('新規デッキ'); await page.getByRole('button', { name: /キャンセル|閉じる/ }).first().click(); await page.waitForTimeout(300); }
  }
  await page.locator('button,[data-testid^="deck-folder-"]').filter({ hasText: /📁.*[1-9]\d* デッキ/s }).first().click(); await page.waitForTimeout(1000);
  await page.screenshot({ path: 'scratchpad-verify/touch-フォルダ.png' });
  console.log(await page.evaluate(() => [...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid).slice(0, 40).join(' ')));
  const deck = page.locator('[data-testid^="deck-card-"]').first();
  if (await deck.count()) {
    await deck.click(); await page.waitForTimeout(1500);
    await page.locator('h2').first().click(); await page.locator('[data-testid="deck-name-input"]').waitFor({ timeout: 5000 });
    await fields('デッキ名と検索');
    await page.keyboard.press('Escape'); await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.waitForTimeout(500);
    await page.getByRole('button', { name: '⚙ デッキ設定' }).click(); await page.waitForTimeout(300);
    if (await page.locator('[data-testid="cpu-plan-open"]').count()) { await page.locator('[data-testid="cpu-plan-open"]').click(); await page.waitForTimeout(600); await fields('CPUの作戦'); }
  } else check(false, 'デッキを開けなかった');
  // 反対の確認＝マウスの端末は従来の大きさのまま。
  const pc = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await pc.goto(url, { waitUntil: 'networkidle' });
  check(!(await pc.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'PC は対象外（従来の大きさ）');
  await browser.close();
} catch (e) { ng++; console.log('✗ 例外', String(e).slice(0, 400)); } finally { stop(); }
console.log(ng ? `FAIL ${ng}` : 'PASS'); process.exit(ng ? 1 : 0);

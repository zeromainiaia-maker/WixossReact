// 実機検証：繭の部屋（メインページ右下の一覧＋デッキ編成の禁止・制限・同時使用不可）。
// 使い方: node scripts/archive/verifyMayuRoom.mjs   （exit 0=PASS / 1=FAIL）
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
  // ───── A. メインページ右下 → 一覧 ─────
  const btn = page.locator('[data-testid="start-mayu-room"]');
  await btn.waitFor({ timeout: 10000 });
  const bb = await btn.boundingBox();
  const vp = page.viewportSize();
  check(!!bb && bb.x > vp.width / 2 && bb.y > vp.height / 2, `ボタンが右下にある（x=${bb?.x} y=${bb?.y}）`);
  await btn.click();
  await page.locator('[data-testid="mayu-room-modal"]').waitFor({ timeout: 5000 });
  await page.waitForTimeout(2500);
  check(await page.locator('[data-testid^="mayu-room-card-"]').count() === 41 + 20, `カードが並ぶ（実測 ${await page.locator('[data-testid^="mayu-room-card-"]').count()}）`);
  check(await page.locator('[data-testid^="mayu-room-exclusive-"]').count() === 10, '同時使用不可の枠が10');
  // 🆕実装しないカード＝一番下の枠に20枚（カードデータに無いので画像の場所は番号から組み立てる）
  const ni = page.locator('[data-testid="mayu-room-not-implemented"] [data-testid^="mayu-room-card-"]');
  check(await ni.count() === 20, `「実装しないカード」が20枚（実測 ${await ni.count()}）`);
  const lastBox = await page.locator('[data-testid="mayu-room-not-implemented"]').boundingBox();
  const exBox = await page.locator('[data-testid="mayu-room-exclusive-9"]').boundingBox();
  check(!!lastBox && !!exBox && lastBox.y > exBox.y, '「実装しないカード」が一番下にある');
  await page.locator('[data-testid="mayu-room-not-implemented"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const niImgs = await page.locator('[data-testid="mayu-room-not-implemented"] img').evaluateAll(els => els.map(e => ({ ok: e.complete && e.naturalWidth > 0 && !e.src.endsWith('ErrerCard.webp'), src: e.src })));
  check(niImgs.length === 20 && niImgs.every(i => i.ok), `実装しないカードの画像が読めている（失敗 ${niImgs.filter(i => !i.ok).length}/${niImgs.length}）`);
  niImgs.filter(i => !i.ok).slice(0, 3).forEach(b => console.log('    ', b.src));
  await page.screenshot({ path: `${SHOT}/mayuroom-not-implemented.png`, fullPage: false });
  await page.locator('[data-testid="mayu-room-card-PR-389"]').click();
  check(await page.locator('[data-testid="mayu-room-zoom"]').count() === 1, '実装しないカードも押すと拡大する');
  await page.locator('[data-testid="mayu-room-zoom"]').click();
  const imgs = await page.locator('[data-testid="mayu-room-modal"] img').evaluateAll(els => els.map(e => ({ ok: e.complete && e.naturalWidth > 0 && !e.src.endsWith('ErrerCard.webp'), src: e.src })));
  const bad = imgs.filter(i => !i.ok);
  check(bad.length === 0, `画像が読めている（失敗 ${bad.length}/${imgs.length}）`);
  bad.slice(0, 3).forEach(b => console.log('    ', b.src));
  await page.screenshot({ path: `${SHOT}/mayuroom-list.png`, fullPage: false });
  await page.locator('[data-testid="mayu-room-card-WX01-034"]').click();
  check(await page.locator('[data-testid="mayu-room-zoom"]').count() === 1, '押すと拡大が出る');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOT}/mayuroom-zoom.png`, fullPage: false });
  await page.locator('[data-testid="mayu-room-zoom"]').click();
  await page.getByRole('button', { name: '閉じる' }).click();
  check(await page.locator('[data-testid="mayu-room-modal"]').count() === 0, '閉じられる');

  // ───── B. デッキ編成：検証用の新しいデッキで禁止札・同時使用不可（最後に削除）─────
  await page.getByRole('button', { name: 'デッキ編成' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: /新規作成/ }).click();
  await page.getByPlaceholder('デッキ名').fill('MAYU_ROOM_VERIFY');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await page.getByRole('button', { name: 'カード追加' }).waitFor({ timeout: 10000 });
  // 🆕2026-11-30＝新しいデッキのフォーマットは「自動」（手動で変えない限り）
  await page.getByRole('button', { name: '⚙ デッキ設定' }).click();
  await page.locator('[data-testid="deck-format-open"]').waitFor({ timeout: 5000 });
  const fmtLabel = ((await page.locator('[data-testid="deck-format-open"]').textContent()) ?? '').trim();
  check(/自動/.test(fmtLabel), `新しいデッキのフォーマットは「自動」（表示＝${fmtLabel}）`);
  // 自動のままだとディーバのカードを入れた時点でディーバと推定され、後のレガシーのカードが入らない＝ここは手動でオールスターにする
  await page.locator('[data-testid="deck-format-open"]').click();
  await page.locator('[data-testid="deck-format-allstar"]').click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.waitForTimeout(400);
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'カード追加' }).click();
  const box = page.getByPlaceholder('カード名・番号で検索');
  await box.waitFor({ timeout: 10000 });
  const search = async (q) => { await box.fill(q); await page.waitForTimeout(600); };
  const reason = async (n) => ((await page.locator(`[data-testid="search-mayu-room-${n}"]`).textContent().catch(() => '')) ?? '').trim();
  await search('WX01-034');
  check(await page.locator('[data-testid="search-add-WX01-034"]').isDisabled(), '🔴禁止カード《修復》の＋が押せる');
  check(/禁止カード/.test(await reason('WX01-034')), `禁止の理由が出る（${await reason('WX01-034')}）`);
  // 制限＝3枚目で止まる
  await search('WX24-P2-052');
  for (let i = 0; i < 2; i++) { await page.locator('[data-testid="search-add-WX24-P2-052"]').click(); await page.waitForTimeout(500); }
  check(await page.locator('[data-testid="search-add-WX24-P2-052"]').isDisabled(), '🔴制限カードの3枚目が入る');
  check(/2枚まで/.test(await reason('WX24-P2-052')), `制限の理由が出る（${await reason('WX24-P2-052')}）`);
  // 同時使用不可（メイン×メイン／ルリグ×メイン）
  await search('WX06-030');
  await page.locator('[data-testid="search-add-WX06-030"]').click(); await page.waitForTimeout(500);
  await search('WX16-Re03');
  check(await page.locator('[data-testid="search-add-WX16-Re03"]').isDisabled(), '🔴羅原 Ar と MAGIC HAND を同時に入れられる');
  check(/羅原/.test(await reason('WX16-Re03')), `同時使用不可の理由に相手の名前が出る（${await reason('WX16-Re03')}）`);
  await search('WXK09-001');
  await page.locator('[data-testid="search-add-WXK09-001"]').click(); await page.waitForTimeout(500);
  await search('WXK06-053');
  check(await page.locator('[data-testid="search-add-WXK06-053"]').isDisabled(), '🔴糾う者（ルリグ）と 幻竜 エキドーナ を同時に入れられる');
  await page.screenshot({ path: `${SHOT}/mayuroom-deck.png`, fullPage: false });
  // 後始末＝検証用デッキを削除
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await page.waitForTimeout(1500);
  check(await page.getByText('MAYU_ROOM_VERIFY').count() === 0, '検証用デッキを削除できた');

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

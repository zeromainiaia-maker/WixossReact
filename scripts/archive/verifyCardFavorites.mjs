// 実機検証：カード一覧（メインページ）と ★／♡（お気に入り）＋デッキ編成の★♡絞り込み。
// 使い方: node scripts/archive/verifyCardFavorites.mjs   （exit 0=PASS / 1=FAIL）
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
  let page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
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
  const A = 'WX01-001', B = 'WX01-002';
  const rangeText = async () => ((await page.locator('[data-testid="search-page-range"]').textContent().catch(() => '')) ?? '').trim();
  const isOn = async (m, n) => (await page.locator(`[data-testid="fav-${m}-${n}"]`).first().getAttribute('aria-pressed')) === 'true';

  // ───── A. メインページの並び（デッキ編成 → カード一覧 → CPU観戦）─────
  const yOf = async (sel) => (await page.locator(sel).first().boundingBox())?.y ?? -1;
  const yDeck = await yOf('button:has-text("デッキ編成")'), yList = await yOf('[data-testid="start-card-list"]'), ySpec = await yOf('[data-testid="start-spectate"]');
  check(yDeck < yList && yList < ySpec, `「カード一覧」がデッキ編成と CPU観戦の間にある（y=${yDeck}/${yList}/${ySpec}）`);
  await page.locator('[data-testid="start-card-list"]').click();
  await page.locator('[data-testid="card-list-screen"]').waitFor({ timeout: 10000 });
  const boxOf = () => page.getByPlaceholder('カード名・番号で検索');
  const box = { fill: (v) => boxOf().fill(v), waitFor: (o) => boxOf().waitFor(o) };
  await box.waitFor({ timeout: 20000 });
  check(/全\d{4,}件/.test(await rangeText()), `カードが並ぶ（${await rangeText()}）`);

  // 後始末を先に（前回の失敗で残っていても始められるように）
  for (const n of [A, B]) {
    await box.fill(n); await page.waitForTimeout(500);
    for (const m of ['star', 'heart']) if (await isOn(m, n)) { await page.locator(`[data-testid="fav-${m}-${n}"]`).first().click(); await page.waitForTimeout(500); }
  }

  // ───── B. ★／♡を付ける（2種類は別々）─────
  await box.fill(A); await page.waitForTimeout(500);
  await page.locator(`[data-testid="fav-star-${A}"]`).first().click(); await page.waitForTimeout(800);
  check(await isOn('star', A) && !(await isOn('heart', A)), '★を押すと★だけ付く');
  check(((await page.locator(`[data-testid="fav-star-${A}"]`).first().textContent()) ?? '') === '★', '記号が ☆ → ★ に変わる');
  await box.fill(B); await page.waitForTimeout(500);
  await page.locator(`[data-testid="fav-heart-${B}"]`).first().click(); await page.waitForTimeout(800);
  check(await isOn('heart', B) && !(await isOn('star', B)), '♡を押すと♡だけ付く');
  check(((await page.locator(`[data-testid="fav-heart-${B}"]`).first().textContent()) ?? '') === '♥', '記号が ♡ → ♥ に変わる');
  await page.screenshot({ path: `${SHOT}/cardfav-list.png`, fullPage: false });

  // ───── C. 再読み込みしても残る（DB に保存されている）─────
  // ⚠再読み込みはしない＝ハーネス用アカウントに参加中の対戦があると、再読み込みで対戦画面へ戻る。
  //   ⇒ 新しいブラウザ（sessionStorage も空）でログインし直して、DB から読み直されることを見る。
  const page0 = page;
  page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByPlaceholder('ユーザーネーム').fill(acc.username);
  await page.getByPlaceholder('パスワード').fill(acc.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('input')].some((i) => i.placeholder === 'ユーザーネーム'), { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page0.close();
  await page.locator('[data-testid="start-card-list"]').click();
  await box.waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await box.fill(A); await page.waitForTimeout(500);
  check(await isOn('star', A), '🔴再読み込みで★が消えた（保存されていない）');
  await box.fill(''); await page.waitForTimeout(400);
  await page.locator('[data-testid="search-fav-star"]').click(); await page.waitForTimeout(500);
  check(await page.locator(`[data-testid="search-row-${A}"]`).count() === 1 && await page.locator(`[data-testid="search-row-${B}"]`).count() === 0, `★で絞ると★のカードだけ（${await rangeText()}）`);
  // 詳細表示でも付け外しできる
  await page.locator(`[data-testid="search-row-${A}"]`).click();
  await page.locator('[data-testid="card-list-expanded"]').waitFor({ timeout: 5000 });
  check(await page.locator(`[data-testid="card-list-expanded"] [data-testid="fav-star-${A}"]`).count() === 1, '拡大表示にも★♡がある');
  await page.screenshot({ path: `${SHOT}/cardfav-expanded.png`, fullPage: false });
  await page.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: '← 戻る' }).click();
  await page.waitForTimeout(600);

  // ───── D. デッキ編成の絞り込み ─────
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
  await page.getByRole('button', { name: 'カード追加' }).click();
  await box.waitFor({ timeout: 10000 });
  await page.locator('[data-testid="search-fav-heart"]').click(); await page.waitForTimeout(500);
  check(await page.locator(`[data-testid="search-row-${B}"]`).count() === 1 && await page.locator(`[data-testid="search-row-${A}"]`).count() === 0, `デッキ編成で♡で絞ると♡のカードだけ（${await rangeText()}）`);
  await page.locator('[data-testid="search-fav-star"]').click(); await page.waitForTimeout(500);
  check(await page.locator(`[data-testid="search-row-${A}"]`).count() === 1 && await page.locator(`[data-testid="search-row-${B}"]`).count() === 1, `★と♡の両方でどちらかが付いたカード（${await rangeText()}）`);
  check(await page.locator(`[data-testid="search-add-${A}"]`).count() === 1, 'デッキ編成の行には＋／−が残っている');
  await page.screenshot({ path: `${SHOT}/cardfav-deck.png`, fullPage: false });
  await page.locator('[data-testid="search-reset"]').click(); await page.waitForTimeout(400);
  check(/全\d{4,}件/.test(await rangeText()), `絞込リセットで★♡も外れる（${await rangeText()}）`);

  // ───── 後始末＝付けた★♡を外す ─────
  for (const [m, n] of [['star', A], ['heart', B]]) {
    await box.fill(n); await page.waitForTimeout(500);
    if (await isOn(m, n)) { await page.locator(`[data-testid="fav-${m}-${n}"]`).first().click(); await page.waitForTimeout(800); }
    check(!(await isOn(m, n)), `後始末：${n} の ${m} を外せた`);
  }

  // ───── E. カード一覧＝画像だけ並べる表示（2026-11-30）─────
  await page.getByRole('button', { name: '← 戻る' }).first().click();
  await page.waitForTimeout(600);
  if (await page.locator('[data-testid="start-card-list"]').count() === 0) { await page.getByRole('button', { name: '← 戻る' }).first().click(); await page.waitForTimeout(600); }
  await page.locator('[data-testid="start-card-list"]').click();
  await box.waitFor({ timeout: 20000 });
  check(await page.locator('[data-testid="search-layout-list"]').getAttribute('aria-pressed') === 'true', '最初はリスト表示');
  await page.locator('[data-testid="search-layout-grid"]').click();
  await page.waitForTimeout(2500);
  const tiles = page.locator('[data-testid^="search-tile-"]');
  check(await tiles.count() === 200 && await page.locator('[data-testid^="search-row-"]').count() === 0, `画像だけの表示に切り替わる（タイル ${await tiles.count()}・行 ${await page.locator('[data-testid^="search-row-"]').count()}）`);
  const gImgs = await page.locator('[data-testid="search-grid"] img').evaluateAll(els => els.slice(0, 24).map(e => e.complete && e.naturalWidth > 0 && !e.src.endsWith('ErrerCard.webp')));
  check(gImgs.length > 0 && gImgs.every(Boolean), `先頭の画像が読めている（${gImgs.filter(Boolean).length}/${gImgs.length}）`);
  await page.screenshot({ path: `${SHOT}/cardlist-grid.png`, fullPage: false });
  await box.fill(A); await page.waitForTimeout(500);
  check(await tiles.count() === 1, '画像表示でも検索・絞り込みが効く');
  await page.locator(`[data-testid="search-tile-${A}"] [data-testid="fav-star-${A}"]`).click(); await page.waitForTimeout(800);
  check(await isOn('star', A), '画像表示でも★を付けられる');
  await page.locator(`[data-testid="search-tile-${A}"] [data-testid="fav-star-${A}"]`).click(); await page.waitForTimeout(800);
  check(!(await isOn('star', A)), '画像表示で★を外せる（後始末）');
  await page.locator(`[data-testid="search-tile-${A}"] img`).click();
  check(await page.locator('[data-testid="card-list-expanded"]').count() === 1, '画像を押すと拡大表示');
  await page.getByRole('button', { name: '閉じる' }).click();
  // 次に開いたときも画像表示のまま
  await page.getByRole('button', { name: '← 戻る' }).click(); await page.waitForTimeout(500);
  await page.locator('[data-testid="start-card-list"]').click();
  await box.waitFor({ timeout: 20000 });
  check(await page.locator('[data-testid="search-layout-grid"]').getAttribute('aria-pressed') === 'true' && await page.locator('[data-testid="search-grid"]').count() === 1, '開き直しても画像表示のまま');
  await page.locator('[data-testid="search-layout-list"]').click(); await page.waitForTimeout(500);
  check(await page.locator('[data-testid^="search-row-"]').count() > 0, 'リスト表示に戻せる');

  // ───── F. 見出しの説明文は無い／画像の大きさ（＋／－）／カード追加の画像表示（2026-11-30）─────
  check(!(await page.locator('[data-testid="card-list-screen"]').innerText()).includes('を押すと付け外し'), '見出しの「★／♡ を押すと…」の説明が消えている');
  // 🆕置き場所＝カード一覧も絞り込み欄の中（絞込リセットと同じ高さ・カード追加と同じ）
  {
    const ctl = await page.locator('[data-testid="search-layout-grid"]').boundingBox();
    const reset = await page.locator('[data-testid="search-reset"]').boundingBox();
    const name = await page.locator('[data-testid="search-name"]').boundingBox();
    check(!!ctl && !!reset && !!name && ctl.y >= name.y - 2 && Math.abs(ctl.y - reset.y) < 20, `カード一覧の切り替えは絞り込み欄の中（y=${Math.round(ctl?.y ?? -1)}／絞込リセット=${Math.round(reset?.y ?? -1)}）`);
  }
  await page.locator('[data-testid="search-layout-grid"]').click(); await page.waitForTimeout(800);
  await box.fill(''); await page.waitForTimeout(600);
  const tileW = async () => (await page.locator('[data-testid^="search-tile-"]').first().boundingBox())?.width ?? 0;
  const w0 = await tileW();
  check(/^\d\/\d$/.test(((await page.locator('[data-testid="search-grid-size"]').textContent()) ?? '').trim()), `大きさの表示は「n/7」だけ（${await page.locator('[data-testid="search-grid-size"]').textContent()}）`);
  check(((await page.locator('[data-testid="search-grid-size"]').textContent()) ?? '').includes('3/'), `最初の大きさは既定（3段目）（${await page.locator('[data-testid="search-grid-size"]').textContent()}）`);
  await page.locator('[data-testid="search-grid-larger"]').click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="search-grid-larger"]').click(); await page.waitForTimeout(400);
  const w1 = await tileW();
  check(w1 > w0 + 20, `＋で画像が大きくなる（${Math.round(w0)} → ${Math.round(w1)}px）`);
  await page.screenshot({ path: `${SHOT}/cardlist-grid-large.png`, fullPage: false });
  for (let i = 0; i < 8; i++) { const b = page.locator('[data-testid="search-grid-smaller"]'); if (await b.isDisabled()) break; await b.click(); await page.waitForTimeout(150); }
  const w2 = await tileW();
  check(w2 < w0, `－で画像が小さくなる（${Math.round(w2)}px）`);
  check(await page.locator('[data-testid="search-grid-smaller"]').isDisabled(), '一番小さいと－が押せない');
  await page.screenshot({ path: `${SHOT}/cardlist-grid-small.png`, fullPage: false });
  for (let i = 0; i < 2; i++) { await page.locator('[data-testid="search-grid-larger"]').click(); await page.waitForTimeout(150); }   // 既定（3段目）へ戻す
  check(((await page.locator('[data-testid="search-grid-size"]').textContent()) ?? '').includes('3/'), '大きさを既定へ戻した');
  await page.locator('[data-testid="search-layout-list"]').click(); await page.waitForTimeout(400);
  await page.getByRole('button', { name: '← 戻る' }).click(); await page.waitForTimeout(500);

  // カード追加（デッキ編成）でも画像表示
  await page.getByRole('button', { name: 'デッキ編成' }).click();
  await page.waitForTimeout(800);
  let deck2 = page.locator('[data-testid^="deck-card-"]').first();
  if (await deck2.count() === 0) {
    const folder = page.locator('[data-testid^="deck-folder-"]').first();
    if (await folder.count() > 0) { await folder.click(); await page.waitForTimeout(600); }
    deck2 = page.locator('[data-testid^="deck-card-"]').first();
  }
  await deck2.waitFor({ timeout: 10000 });
  await deck2.click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'カード追加' }).click();
  await box.waitFor({ timeout: 10000 });
  check(await page.locator('[data-testid="search-layout-list"]').getAttribute('aria-pressed') === 'true', 'カード追加は（カード一覧とは別に）リスト表示のまま');
  // 🆕置き場所＝カード追加は絞り込み欄の中（検索欄と絞込リセットの近く）
  {
    const ctl = await page.locator('[data-testid="search-layout-grid"]').boundingBox();
    const reset = await page.locator('[data-testid="search-reset"]').boundingBox();
    const name = await page.locator('[data-testid="search-name"]').boundingBox();
    check(!!ctl && !!reset && !!name && ctl.y >= name.y - 2 && Math.abs(ctl.y - reset.y) < 20, `カード追加の切り替えは絞り込み欄の中（y=${Math.round(ctl?.y ?? -1)}／絞込リセット=${Math.round(reset?.y ?? -1)}）`);
  }
  await page.locator('[data-testid="search-layout-grid"]').click(); await page.waitForTimeout(800);
  check(await page.locator('[data-testid="search-grid"]').count() === 1, 'カード追加でも画像表示に切り替わる');
  await box.fill('WX01-034'); await page.waitForTimeout(600);
  check(await page.locator('[data-testid="search-tile-WX01-034"] [data-testid="search-add-WX01-034"]').isDisabled(), '画像表示でも禁止カードの＋は押せない');
  check(/繭の部屋/.test((await page.locator('[data-testid="search-tile-block-WX01-034"]').textContent().catch(() => '')) ?? ''), '画像表示でも入れられない理由が出る');
  await box.fill(''); await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOT}/deckadd-grid.png`, fullPage: false });
  // 🆕ボタンの段が揃っている（同じ行の画像どうしで「−」の高さが同じ）
  const misalign = async (sel) => page.locator(sel).evaluate(grid => {
    const rows = new Map();
    for (const tile of grid.children) {
      const img = tile.querySelector('img'); const minus = [...tile.querySelectorAll('button')].find(b => b.textContent === '−');
      if (!img || !minus) continue;
      const key = Math.round(img.getBoundingClientRect().top);
      const ys = rows.get(key) ?? []; ys.push(minus.getBoundingClientRect().top); rows.set(key, ys);
    }
    return Math.max(0, ...[...rows.values()].map(ys => Math.max(...ys) - Math.min(...ys)));
  });
  // 🆕デッキ内容も画像で並ぶ（切り替えはカード追加と共用）
  await page.getByRole('button', { name: /デッキ内容/ }).click(); await page.waitForTimeout(800);
  check(await page.locator('[data-testid="deck-grid-main"]').count() >= 1 && await page.locator('[data-testid^="deck-tile-"]').count() > 0, `デッキ内容（メイン）も画像で並ぶ（${await page.locator('[data-testid^="deck-tile-"]').count()}種）`);
  const dImgs = await page.locator('[data-testid="deck-grid-main"] img').evaluateAll(els => els.slice(0, 12).map(e => e.complete && e.naturalWidth > 0 && !e.src.endsWith('ErrerCard.webp')));
  check(dImgs.length > 0 && dImgs.every(Boolean), `デッキ内容の画像が読めている（${dImgs.filter(Boolean).length}/${dImgs.length}）`);
  { const d = await misalign('[data-testid="deck-grid-main"] >> nth=0'); check(d < 1.5, `メインの画像の下のボタンの段が揃っている（ずれ ${d.toFixed(1)}px）`); }
  await page.screenshot({ path: `${SHOT}/deckcontent-grid.png`, fullPage: false });
  await page.locator('[data-testid="deck-subtab-lrig"]').click(); await page.waitForTimeout(600);
  check(await page.locator('[data-testid="deck-grid-lrig"]').count() === 1, 'ルリグデッキも画像で並ぶ');
  check(await page.locator('[data-testid="deck-grid-lrig"] [data-testid^="lrig-role-center-"]').count() > 0, '画像表示でもセンター／左／右を指定できる');
  { const d = await misalign('[data-testid="deck-grid-lrig"]'); check(d < 1.5, `ルリグの画像の下のボタンの段が揃っている（ずれ ${d.toFixed(1)}px）`); }
  await page.screenshot({ path: `${SHOT}/deckcontent-grid-lrig.png`, fullPage: false });
  await page.locator('[data-testid="deck-subtab-main"]').click();
  await page.getByRole('button', { name: 'カード追加' }).click(); await page.waitForTimeout(400);
  await page.locator('[data-testid="search-layout-list"]').click(); await page.waitForTimeout(400);
  check(await page.locator('[data-testid^="search-row-"]').count() > 0, 'カード追加もリスト表示に戻せる');
  await page.getByRole('button', { name: /デッキ内容/ }).click(); await page.waitForTimeout(600);
  check(await page.locator('[data-testid="deck-grid-main"]').count() === 0 && await page.locator('[data-testid^="deck-tile-"]').count() === 0, 'カード追加でリストに戻すとデッキ内容もリストに戻る（共用）');
  await page.getByRole('button', { name: 'カード追加' }).click(); await page.waitForTimeout(400);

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

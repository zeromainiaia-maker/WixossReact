// 実機確認（2026-12-02・適用済み）：「盤面を見る」の間もカードの拡大・ゾーンの一覧（ルリグデッキ・トラッシュ・エナ）が開ける（第3版）。
// 第1・2版＝scripts/archive/verifyChoicePeek.mjs
import { chromium } from 'playwright';
import { buildFirst, startPreview, killTree, login, cleanupRooms, makeSeat, makeQuery, driveSetup, playOneStep, clickDeckInFolders, sleep, SHOT, accounts, DECK_NAME } from '../browser/verifyFullMatch.mjs';

const fails = [];
const check = (cond, msg) => { console.log(`   ${cond ? '✓' : '✗'} ${msg}`); if (!cond) fails.push(msg); };
let proc = null;
try {
  await buildFirst();
  const started = await startPreview(); proc = started.proc;
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
  await login(page, started.url, accounts[0]);
  await cleanupRooms(page);
  const S = makeSeat(page, 'claude1');
  await page.evaluate(() => sessionStorage.setItem('gotoMatchmaking', '1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.getByText('使用デッキを選択', { exact: false }).waitFor({ state: 'visible', timeout: 20000 });
  await clickDeckInFolders(page, DECK_NAME, 'match-deck-');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '次へ' }).click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'CPU対戦' }).click();
  await page.waitForTimeout(800);
  await clickDeckInFolders(page, DECK_NAME, 'match-deck-');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '対戦開始' }).click();
  await page.waitForTimeout(3500);
  if (!(await driveSetup([S], 'cpu'))) throw new Error('セットアップ失敗');
  const query = makeQuery(page);
  let checks = 0;
  for (let step = 0; step < 400 && checks < 3; step++) {
    const open = page.getByTestId('choice-peek-open');
    let stable = await open.isVisible().catch(() => false);
    if (stable) { await page.waitForTimeout(800); stable = await open.isVisible().catch(() => false); }
    if (stable) {
      checks++;
      console.log(`\n── 確認 ${checks}（手 ${step}）──`);
      await page.screenshot({ path: `${SHOT}/peek-${checks}-a-open.png` });
      const ob = await open.boundingBox(), eb = await page.getByRole('button', { name: '終了', exact: true }).boundingBox().catch(() => null);
      check(!!ob && !!eb && (ob.x + ob.width <= eb.x - 30), '「盤面を見る」が終了・↺と重ならない');
      const before = JSON.stringify(await query());
      try { await open.click({ timeout: 2000 }); } catch { checks--; continue; }
      await page.waitForTimeout(500);
      const hiddenCount = await page.locator('[data-choice-peek-hidden]').count();
      check(hiddenCount > 0, `選択画面が隠れた（${hiddenCount}要素）`);
      check(await page.getByTestId('choice-peek-banner').isVisible(), '「選択の途中です」の帯が出ている');
      await page.screenshot({ path: `${SHOT}/peek-${checks}-b-peek.png` });
      // 🆕2026-12-02 第3版＝盤面のカードは拡大できる（操作ボタンなし）・ゾーンの一覧は開ける・対戦の状態は変わらない。
      let zoomed = false;
      for (const id of ['my-signi-zone-0', 'my-signi-zone-1', 'my-signi-zone-2', 'op-signi-zone-0', 'op-signi-zone-1', 'op-signi-zone-2', 'my-lrig-slot-center', 'op-lrig-slot-center']) {
        const el = page.getByTestId(id).first();
        const box = await el.boundingBox().catch(() => null);
        if (!box) continue;
        await page.mouse.click(box.x + box.width / 2, box.y + Math.min(box.height / 2, 30));
        await page.waitForTimeout(400);
        const m = page.locator('[data-testid="card-detail-modal"], [data-testid="stack-detail-modal"]').first();
        if (await m.isVisible().catch(() => false)) {
          zoomed = true;
          check(await page.locator('[data-testid^="card-action-"]').count() === 0, `${id}: 拡大表示に操作ボタンが出ない`);
          await page.screenshot({ path: `${SHOT}/peek-${checks}-v-zoom.png` });
          await m.click({ position: { x: 5, y: 5 } });
          await page.waitForTimeout(300);
          check(!(await m.isVisible().catch(() => false)), `${id}: 拡大表示を閉じられる`);
          break;
        }
      }
      check(zoomed, '盤面のカードを押すと拡大表示が開く');
      for (const id of ['my-trash', 'my-energy', 'my-lrig-dk', 'op-trash']) {
        const el = page.getByTestId(id).first();
        if (!(await el.isVisible().catch(() => false))) { check(false, `${id} が見えない`); continue; }
        await el.click();
        await page.waitForTimeout(400);
        const close = page.getByRole('button', { name: '閉じる', exact: true });
        const opened = await close.isVisible().catch(() => false);
        check(opened, `${id}: ゾーンの一覧が開く`);
        if (opened) {
          if (id === 'my-lrig-dk') {
            await page.screenshot({ path: `${SHOT}/peek-${checks}-v-zone.png` });
            const c0 = page.locator('[data-testid^="zone-card-"]').first();
            if (await c0.isVisible().catch(() => false)) {
              await c0.click();
              await page.waitForTimeout(400);
              check(await page.getByTestId('card-detail-modal').isVisible().catch(() => false), 'ルリグデッキのカードを拡大できる');
              check(await page.locator('[data-testid^="card-action-"]').count() === 0, 'ルリグデッキのカードに操作ボタンが出ない');
              await page.getByTestId('card-detail-modal').click({ position: { x: 5, y: 5 } });
              await page.waitForTimeout(300);
            }
          }
          await close.click();
          await page.waitForTimeout(300);
        }
      }
      // 画面の中央を押す（操作は始まってはいけない）。
      await page.mouse.click(640, 450);
      await page.waitForTimeout(500);
      // 盤面のカードに当たれば拡大表示が開く（正しい）＝閉じてから続ける。
      for (const tid of ['card-detail-modal', 'stack-detail-modal']) {
        const m = page.getByTestId(tid);
        if (await m.isVisible().catch(() => false)) { await m.click({ position: { x: 5, y: 5 } }); await page.waitForTimeout(300); }
      }
      check(await page.getByTestId('choice-peek-banner').isVisible(), '盤面を押しても帯は残る');
      const after = JSON.stringify(await query());
      check(before === after, '盤面を押しても対戦の状態が変わらない');
      // 2026-12-01 第2版＝ログは押せる（開閉）・終了は押せる（確認画面が出る＝選択画面へ自動で戻る）。
      const log = page.getByTestId('battle-log').first();
      const h0 = (await log.boundingBox())?.height ?? 0;
      await log.click({ position: { x: 20, y: 10 } });
      await page.waitForTimeout(500);
      const h1 = (await log.boundingBox())?.height ?? 0;
      check(h1 !== h0, `盤面を見ている間もログを開閉できる（高さ ${h0}→${h1}）`);
      await page.screenshot({ path: `${SHOT}/peek-${checks}-b2-log.png` });
      await log.click({ position: { x: 20, y: 10 } });
      await page.waitForTimeout(400);
      check(await page.getByTestId('choice-peek-banner').isVisible(), 'ログを押しても帯は残る');
      if (checks === 1) {
        await page.getByRole('button', { name: '終了', exact: true }).click();
        await page.waitForTimeout(600);
        check(await page.getByRole('button', { name: 'キャンセル' }).isVisible().catch(() => false), '盤面を見ている間も終了ボタンが押せる（確認画面が出る）');
        check(!(await page.getByTestId('choice-peek-banner').isVisible().catch(() => false)), '終了の確認画面が出たら選択画面へ戻る');
        await page.screenshot({ path: `${SHOT}/peek-${checks}-b3-end.png` });
        await page.getByRole('button', { name: 'キャンセル' }).click();
        await page.waitForTimeout(400);
        continue;
      }
      await page.getByTestId('choice-peek-close').click();
      await page.waitForTimeout(400);
      check(await page.locator('[data-choice-peek-hidden]').count() === 0, '「選択に戻る」で選択画面が戻る');
      check(!(await page.getByTestId('choice-peek-banner').isVisible().catch(() => false)), '戻ったら帯は消える');
      await page.screenshot({ path: `${SHOT}/peek-${checks}-c-back.png` });
    }
    const st = await query().catch(() => null);
    if (st?.globalPhase === 'FINISHED') break;
    const r = await playOneStep(S, st);
    if (!r) await sleep(700);
  }
  check(checks > 0, `選択画面で確認できた回数 ${checks}`);
  check(errs.length === 0, `ページの例外 0（${errs.join(' | ')}）`);
  await ctx.close(); await browser.close();
} catch (e) { console.error(e); fails.push(String(e)); }
finally { if (proc) killTree(proc); }
console.log(fails.length ? `\nFAIL ${fails.length}` : '\nPASS');
process.exit(fails.length ? 1 : 0);

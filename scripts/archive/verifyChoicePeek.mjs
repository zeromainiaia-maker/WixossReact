// 実機確認（2026-12-01・適用済み）：選択画面を閉じて盤面を見る（ChoicePeek）の実機確認。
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
      // 盤面のあちこちを押す（効いてはいけない）。
      for (const id of ['my-signi-zone-0', 'my-signi-zone-1', 'opp-signi-zone-1']) {
        const el = page.getByTestId(id).first();
        const box = await el.boundingBox().catch(() => null);
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
      await page.mouse.click(200, 850); await page.mouse.click(640, 450);
      await page.waitForTimeout(800);
      check(!(await page.getByTestId('card-detail-modal').isVisible().catch(() => false)), '盤面を押してもカード詳細が開かない');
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

// オープンマッチの実機確認（2026-12-22 ユーザー要望）。
//
// 使い方: node scripts/browser/verifyOpenMatch.mjs   （claude1 が部屋を作る / claude2 が一覧から入る・約1分）
//
// 観測点:
//   ① 相手が使えるフォーマットの初期値が自分の使用デッキと同じ
//   ② 作った部屋が相手の一覧に、プレイヤー名とフォーマットつきで出る（自分の一覧には出ない）
//   ③ 部屋に入るときの使用デッキは、部屋が許すフォーマットだけ
//   ④ 相手が入ると、作った側が何も押さなくても両者が対戦画面へ進む
//   ⑤ 部屋を消すと一覧から消える／待機の合図が 150 秒止まった部屋も一覧に出ない
//   ⑦ プライベートマッチも同じ＝初期値・入室時のデッキの絞り込み
//   ⑧ 対戦を終了すると、終了していない側だけに「ルームが終了されました」が出る（通知を取りこぼしても出る・決着後の「対戦終了」では出ない）
//   ⑨ ゲーム設定でプレイヤー名を変えると一覧の名前も変わり、ログインは元のユーザーネームのまま
//   ⑥ 名前はサーバー側で入る・ほかの人は部屋の時刻を書けない
import { chromium } from '@playwright/test';
import {
  buildFirst, startPreview, killTree, login, cleanupRooms, clickDeckInFolders, SHOT, accounts, SUPA_URL, ANON, DECK_NAME,
} from './verifyFullMatch.mjs';

/** ログイン中の本人の権限で REST を呼ぶ。 */
const rest = (page, method, path, body) => page.evaluate(async (a) => {
  const key = Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k));
  const sess = JSON.parse(localStorage.getItem(key));
  const r = await fetch(`${a.SUPA_URL}/rest/v1/${a.path}`, {
    method: a.method, body: a.body ? JSON.stringify(a.body) : undefined,
    headers: { apikey: a.ANON, Authorization: `Bearer ${sess.access_token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { SUPA_URL, ANON, method, path, body });

const fails = [];
const check = (cond, label) => { console.log(`   ${cond ? 'OK ' : 'NG '} ${label}`); if (!cond) fails.push(label); };

let proc = null;
let browser = null;
try {
  await buildFirst();
  const started = await startPreview();
  proc = started.proc;
  browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  const open = async () => (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const [H, G] = await Promise.all([open(), open()]);
  for (const [p, who] of [[H, 'host'], [G, 'guest']]) p.on('pageerror', e => fails.push(`${who} pageerror: ${e.message.slice(0, 200)}`));
  await Promise.all([login(H, started.url, accounts[0]), login(G, started.url, accounts[1])]);
  await cleanupRooms(H); await cleanupRooms(G);
  const toMode = async (p) => {
    await p.evaluate(() => sessionStorage.setItem('gotoMatchmaking', '1'));
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('mode-open-create').waitFor({ timeout: 20000 });
  };
  await Promise.all([toMode(H), toMode(G)]);
  const me = await H.evaluate(() => {
    const u = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k)))).user;
    return { id: u.id, name: u.user_metadata.username };
  });
  const mine = G.getByTestId('open-room').filter({ hasText: me.name });
  const cancel = async () => {
    await H.getByRole('button', { name: 'キャンセルしてルームを削除' }).click();
    await H.getByTestId('mode-open-create').waitFor({ timeout: 15000 });
  };

  /** 部屋を作る（`format`＝相手のフォーマットを変えるとき）。 */
  const create = async (format, kind = 'open') => {
    await H.getByTestId(`mode-${kind}-create`).click();
    if (!(await clickDeckInFolders(H, DECK_NAME, 'match-deck-'))) throw new Error(`デッキ ${DECK_NAME} が無い`);
    await H.getByRole('button', { name: '次へ' }).click();
    const own = (await H.getByText('自分の使用デッキ：').innerText()).match(/（([^（）]+)）$/)?.[1];
    const pressed = H.locator('[data-testid^="open-format-"][aria-pressed="true"]');
    const initial = (await pressed.allInnerTexts()).join('・').replace(/✓ /g, '');
    if (format) {
      await pressed.click(); // 初期値を外す＝0個では作れない
      if (!(await H.getByTestId('open-create-go').isDisabled())) fails.push('フォーマット0個でも部屋を作れてしまう');
      for (const f of format) await H.getByTestId(f === 'all' ? 'open-format-all' : `open-format-${f}`).click();
    }
    await H.screenshot({ path: `${SHOT}/open-format.png` });
    await H.getByTestId('open-create-go').click();
    await H.getByText(kind === 'open' ? 'オープンマッチの一覧に表示しています' : 'このパスコードを相手に教えてください').waitFor({ timeout: 15000 });
    return { own, initial };
  };

  const { own, initial } = await create(null);
  check(!!own && own === initial, `① 相手のフォーマットの初期値＝自分のデッキと同じ（${own} / ${initial}）`);
  await mine.waitFor({ timeout: 15000 });
  const text = await mine.innerText();
  await G.screenshot({ path: `${SHOT}/open-list.png`, fullPage: true });
  check(text.includes(`使用デッキ：${own}`) && text.includes(`あなたが使えるデッキ：${own}`), `② 一覧に名前とフォーマット（${text.replace(/\n/g, ' | ')}）`);
  const listed = async (p, id) => (await rest(p, 'POST', 'rpc/list_open_rooms', {})).body.some(r => r.id === id);
  const roomRow = async () => (await rest(H, 'GET', `rooms?host_id=eq.${me.id}&is_open=eq.true&status=eq.WAITING&select=*`)).body[0];
  const row = await roomRow();
  check(await listed(G, row.id) && !(await listed(H, row.id)), '② 作った本人の一覧には出ない');
  await H.waitForTimeout(6000);
  check(Date.parse((await roomRow()).open_seen_at) > Date.parse(row.open_seen_at), '⑤ 待っている間は合図が進む');
  const deny = await rest(G, 'PATCH', `rooms?id=eq.${row.id}`, { open_seen_at: new Date().toISOString() });
  check(deny.status >= 400, `⑥ ほかの人は部屋の時刻を書けない（${deny.status}）`);
  await cancel();
  await mine.waitFor({ state: 'detached', timeout: 15000 });
  check(true, '⑤ 部屋を消すと相手の一覧から消える');

  // 画面を持たない部屋（作った人がアプリを閉じた形）＝合図が来ない。時刻だけ古くして待たずに確かめる。
  const ghost = (await rest(H, 'POST', 'rooms', { host_id: me.id, is_open: true, host_name: 'なりすまし', guest_format: 'allstar' })).body[0];
  check(ghost.host_name === me.name, '⑥ 名前はサーバー側で入る（申告は使わない）');
  const before = await listed(G, ghost.id);
  await rest(H, 'PATCH', `rooms?id=eq.${ghost.id}`, { open_seen_at: new Date(Date.now() - 155_000).toISOString() });
  check(before && !(await listed(G, ghost.id)), '⑤ 合図が 150 秒止まった部屋は一覧に出ない');

  // 自分のデッキを使えない指定（VERIFY_DECK はキー＋レガシー）。
  // オールスターを含めても、選んでいないフォーマットは入れない。
  await create(['diva', 'key', 'legacy', 'allstar']);
  check((await rest(H, 'GET', `rooms?id=eq.${ghost.id}&select=id`)).body.length === 0, '⑤ 新しく作ると前に残った自分の部屋を片付ける');
  await mine.waitFor({ timeout: 15000 });
  check((await mine.innerText()).includes('あなたが使えるデッキ：ディーバ・キー・レガシー・オールスター'), '② 一覧に複数のフォーマットが並ぶ');
  await mine.click();
  await G.getByText('使用デッキを選択').waitFor();
  await G.waitForTimeout(500);
  check(!(await clickDeckInFolders(G, DECK_NAME, 'match-deck-')), '③ 使えないフォーマットのデッキは選択に出ない');
  await G.screenshot({ path: `${SHOT}/open-join-limited.png` });
  await cancel();

  await toMode(G);
  const priv = await create(['diva', 'key'], 'private');
  check(priv.own === priv.initial, `⑦ プライベート：初期値＝自分のデッキと同じ（${priv.initial}）`);
  const { passcode, is_open } = (await rest(H, 'GET', `rooms?host_id=eq.${me.id}&status=eq.WAITING&select=passcode,is_open`)).body[0];
  check(!is_open && !(await mine.count()), '⑦ プライベートの部屋はオープンマッチの一覧に出ない');
  await H.screenshot({ path: `${SHOT}/private-host.png` });
  await G.getByPlaceholder('パスコード（4桁）').fill(passcode);
  await G.getByRole('button', { name: 'ルームに参加' }).click();
  await G.getByText('使用デッキを選択').waitFor();
  await G.waitForTimeout(500);
  check(!(await clickDeckInFolders(G, DECK_NAME, 'match-deck-')), '⑦ プライベート：使えないフォーマットのデッキは選択に出ない');
  await cancel();

  // ── 参加 → 対戦開始 → 終了 ──
  const startMatch = async () => {
  await create(['all']);
  await toMode(G);
  await mine.click({ timeout: 15000 });
  if (!(await clickDeckInFolders(G, DECK_NAME, 'match-deck-'))) throw new Error('全部選んだ部屋でデッキが選べない');
  await G.getByRole('button', { name: 'このデッキで参加' }).click();
  await Promise.all([H, G].map(p => p.getByText(/グー/).first().waitFor({ timeout: 30000 })));
  };
  const notice = p => p.getByTestId('room-closed-notice');
  const leave = async (p) => { await p.getByRole('button', { name: '終了', exact: true }).click(); await p.getByRole('button', { name: '終了する' }).click(); };
  const backToStart = p => p.getByTestId('start-menu').waitFor({ timeout: 20000 });

  await startMatch();
  check(true, '④ 作った側が何も押さずに両者が対戦画面（じゃんけん）へ進む');
  await leave(H);
  await Promise.all([backToStart(H), notice(G).waitFor({ timeout: 20000 })]);
  await G.screenshot({ path: `${SHOT}/room-closed.png` });
  check((await notice(G).innerText()).includes('ルームが終了されました') && !(await notice(H).count()), '⑧ 終了していない側だけに出る');
  await G.getByTestId('room-closed-ok').click();
  check(!(await notice(G).count()), '⑧ OK で閉じる');

  await toMode(H); await startMatch();
  await H.context().setOffline(true);
  await leave(G);
  await backToStart(G);
  await H.waitForTimeout(1500);
  await H.context().setOffline(false);
  await notice(H).waitFor({ timeout: 30000 });
  check(!(await notice(G).count()), '⑧ 通信が切れている間に終了されても、戻ったときに出る');

  await toMode(H); await startMatch();
  const battle = (await rest(H, 'GET', `rooms?host_id=eq.${me.id}&status=eq.PLAYING&select=id`)).body[0];
  await rest(H, 'PATCH', `battle_states?room_id=eq.${battle.id}`, { global_phase: 'FINISHED', winner_id: me.id });
  for (const p of [H, G]) await p.getByRole('button', { name: '対戦終了' }).click({ timeout: 20000 });
  await Promise.all([backToStart(H), backToStart(G)]);
  await G.waitForTimeout(500);
  check(!(await notice(H).count()) && !(await notice(G).count()), '⑧ 決着後に両者が「対戦終了」を押したときは出ない');

  // ── プレイヤー名の変更 ──
  const rename = async (p, name) => {
    await p.getByTestId('start-menu').click();
    await p.getByTestId('start-battle-settings').click();
    await p.getByTestId('setting-player-name').fill(name);
    await p.getByTestId('setting-player-name-save').click();
    await p.getByTestId('setting-player-name-message').getByText('変更しました。', { exact: true }).waitFor({ timeout: 15000 });
    await p.screenshot({ path: `${SHOT}/player-name.png` });
    const loginName = await p.getByTestId('setting-login-name').innerText();
    await p.getByTestId('battle-settings-close').click();
    await p.getByText(`「${name}」でログイン中`).waitFor();
    return loginName;
  };
  const renamed = '改名テスト★';
  try {
    check(await rename(H, renamed) === accounts[0].username, '⑨ 設定にログイン用のユーザーネームが出る');
    await Promise.all([toMode(H), toMode(G)]);
    await create(['all']);
    await G.getByTestId('open-room').filter({ hasText: renamed }).waitFor({ timeout: 15000 });
    check(!(await mine.count()), '⑨ 一覧に新しい名前で出る');
    await cancel();
    const again = await open();
    await login(again, started.url, accounts[0]);
    await again.getByText(`「${renamed}」でログイン中`).waitFor({ timeout: 15000 });
    check(true, '⑨ 元のユーザーネームでログインできる');
    await again.context().close();
  } finally {
    const back = await open();
    await login(back, started.url, accounts[0]);
    await rename(back, me.name);
    await back.context().close();
  }
  await cleanupRooms(H); await cleanupRooms(G);
} catch (e) {
  console.error('失敗:', e.message);
  fails.push('例外: ' + e.message);
} finally {
  await browser?.close().catch(() => {});
  if (proc) killTree(proc);
}
console.log(fails.length ? `FAIL（${fails.length}件）\n  ${fails.join('\n  ')}` : 'PASS');
process.exit(fails.length ? 1 : 0);

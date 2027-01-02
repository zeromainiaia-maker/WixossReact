// バグ報告の取り込み（§5.6 `C-0`・2026-09-16）＝アプリの「バグを報告」で溜まった
// `bug_reports` を読み、**リポジトリ側のファイルに落として `OPEN → TRIAGED` を書き戻す**。
//
// 使い方:
//   npm run reports                 # OPEN を全部取り込む（既定）
//   npm run reports -- --list       # 取り込まず一覧だけ（消化印も書かない）
//   npm run reports -- --all        # TRIAGED も含めて取り込む
//   npm run reports -- --done 694b6164,fe6499fc   # 直した報告だけに消化印
//   npm run reports -- --reopen 694b6164,fe6499fc # 消化印を取り消して OPEN へ戻す（まだ直していない報告）
//   npm run reports -- --keep-open  # 取り込むが消化印を書かない（下見）
//   npm run reports -- --user claude1   # 別アカウントの報告を見る（既定は verify-accounts.json の先頭）
//
// 🔴**supabase MCP は未認証なので REST で読む**（`verifyBattleDrive.mjs` と同じ方式）。
//   ログインは**アプリと同じ `toFakeEmail`**（ユーザー名を base64url 化して `@wixoss.game`）。
//   ⚠アプリ側の `LoginScreen.tsx` の実装が変わったらここも変わる（同じ規則を2箇所に持っている）。
//
// 🔴🔑**RLS は既定が「本人の行だけ」**＝ログインしたアカウントの報告しか返らない。
//   **遊ぶ人と取り込む人が別アカウント**なら、DB に届いていても**ここには1件も出ない**
//   （2026-09-16 に実際に踏んだ＝ユーザーが自分のアカウントで報告したが claude1 では 0件だった）。
//   ⇒ 取り込み用アカウントに「全件読める」ポリシーを足すこと（PLAN §5.6.4b）。
//   ⚠**0件だったら「報告が無い」と即断しない**＝下の警告文がその切り分けを促す。
//
// 出力＝`scratch/reports/<created_at>_<tag>_<id8>.json`（gitignore 圏内）。
//   🔑**`snapshot.row` は `battle_states` の行そのもの**なので、`scripts/reports/replayReport.mjs` が
//     `verifyBattleDrive.mjs` の注入仕様へそのまま変換できる。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { allAccounts, findAccount, harnessAccounts } from '../browser/verifyAccounts.mjs';

const OUT_DIR = 'scratch/reports';
const args = process.argv.slice(2);
// 🔴知らない引数では何もしない（2026-12-20＝`--help` を付けたら既定の取り込みが走り、29件に消化印が付いた）。
const KNOWN = ['--list', '--all', '--keep-open', '--done', '--reopen', '--user'];
const unknown = args.filter(a => a.startsWith('--') && !KNOWN.includes(a));
if (unknown.length) { console.error(`知らない引数: ${unknown.join(' ')}（使えるのは ${KNOWN.join(' ')}）＝何もせず終了`); process.exit(1); }
const argVal = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const LIST_ONLY = args.includes('--list');
const INCLUDE_ALL = args.includes('--all');
const KEEP_OPEN = args.includes('--keep-open');
/** 直した報告だけに消化印を書く（id の先頭8文字・カンマ区切り）。 */
const DONE = argVal('--done')?.split(',').filter(Boolean);

const env = readFileSync('.env.local', 'utf-8');
const BASE = env.match(/VITE_SUPABASE_URL=(.+)/)?.[1]?.trim();
const ANON = env.match(/VITE_SUPABASE_ANON_KEY=(.+)/)?.[1]?.trim();
if (!BASE || !ANON) { console.error('.env.local に VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY がありません'); process.exit(1); }

// ⚠**既定はハーネス用の先頭**（取り込み用アカウント＝`claude1`）＝ユーザー本人のアカウントを
//   足しても既定が変わらないようにする（`verifyAccounts.mjs` 冒頭の事故）。`--user` は全件から探す。
const accounts = allAccounts();
const wanted = argVal('--user');
const acc = wanted ? findAccount(wanted) : harnessAccounts()[0];
if (!acc) { console.error(`アカウント ${wanted} が verify-accounts.json にありません`); process.exit(1); }

/** アプリ（`LoginScreen.tsx`）と同じユーザー名→メール変換。 */
const toFakeEmail = (username) =>
  Buffer.from(username.trim(), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '') + '@wixoss.game';

let myUid = null;
const login = async () => {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: toFakeEmail(acc.username), password: acc.password }),
  });
  const j = await r.json();
  if (!j.access_token) { console.error(`ログイン失敗 (${acc.username}):`, r.status, JSON.stringify(j).slice(0, 200)); process.exit(1); }
  myUid = j.user?.id ?? null;
  return { apikey: ANON, Authorization: `Bearer ${j.access_token}`, 'Content-Type': 'application/json' };
};

const short = (s, n) => (s ?? '').length > n ? (s.slice(0, n) + '…') : (s ?? '');

(async () => {
  const h = await login();
  const REOPEN = argVal('--reopen')?.split(',').filter(Boolean);
  if (args.includes('--reopen')) {
    if (!REOPEN?.length) { console.error('--reopen に id がありません'); process.exit(1); }
    const q = await fetch(`${BASE}/rest/v1/bug_reports?select=id&status=eq.TRIAGED`, { headers: h });
    const hit = (await q.json()).map(x => String(x.id)).filter(id => REOPEN.some(d => id.startsWith(d)));
    if (hit.length !== REOPEN.length) { console.error(`--reopen の ${REOPEN.length}件のうち ${hit.length}件しか見つかりません`); process.exit(1); }
    const up = await fetch(`${BASE}/rest/v1/bug_reports?id=in.${encodeURIComponent(`(${hit.map(id => `"${id}"`).join(',')})`)}`, {
      method: 'PATCH', headers: { ...h, Prefer: 'return=representation' }, body: JSON.stringify({ status: 'OPEN' }),
    });
    if (!up.ok) { console.error('戻せませんでした:', up.status, (await up.text()).slice(0, 300)); process.exit(1); }
    console.log(`${(await up.json()).length}件を TRIAGED → OPEN に戻しました。`);
    return;
  }
  const filter = INCLUDE_ALL ? '' : '&status=eq.OPEN';
  const r = await fetch(`${BASE}/rest/v1/bug_reports?select=*${filter}&order=created_at.asc`, { headers: h });
  if (!r.ok) { console.error('取得失敗:', r.status, (await r.text()).slice(0, 300)); process.exit(1); }
  const all = await r.json();
  const rows = DONE ? all.filter(x => DONE.some(d => String(x.id).startsWith(d))) : all;
  if (DONE && rows.length !== DONE.length) { console.error(`--done の ${DONE.length}件のうち ${rows.length}件しか見つかりません`); process.exit(1); }

  if (rows.length === 0) {
    console.log(`報告なし（${acc.username} / ${INCLUDE_ALL ? '全件' : 'OPEN のみ'}）`);
    // 🔴**「無い」と「見えない」を混ぜない**＝RLS は既定で本人の行しか返さない。
    console.log('  ⚠0件は「報告が無い」とは限りません（RLS は既定で本人の行しか返しません）。');
    console.log(`  遊んだアカウントが ${acc.username} でないなら、取り込み用アカウントに`);
    console.log('  「全件読める」ポリシーが要ります（PLAN §5.6.4b）。--user で別アカウントも試せます。');
    return;
  }

  console.log(`\n=== バグ報告 ${rows.length}件（${acc.username}）===\n`);
  for (const row of rows) {
    const at = row.snapshot?.at ?? {};
    console.log(`● ${row.created_at}  [${row.tag}]  ${row.status}`);
    console.log(`   ${row.comment ? `「${short(row.comment, 60)}」` : '（コメントなし）'}`);
    // 🆕2026-12-05＝盤面の無い画面（スタート画面）からの報告は `snapshot.screen` だけ（`buildScreenBugReport`）。
    if (row.snapshot?.screen) console.log(`   画面=${row.snapshot.screen}（盤面なし）`);
    else console.log(`   T${at.turn_count ?? '?'} ${at.global_phase ?? '?'}/${at.turn_phase ?? '?'}`
      + ` / 手番=${at.isMyTurn === undefined ? '?' : (at.isMyTurn ? '自分' : '相手')}`
      + ` / 対話=${at.pendingInteraction ?? 'なし'}${at.pendingIsMine === true ? '(自分が応答)' : at.pendingIsMine === false ? '(相手が応答)' : ''}`
      + ` / stack=${at.stackLen ?? '?'} / life=${at.life?.me ?? '?'}-${at.life?.opp ?? '?'}`);
    // 🔑**誰の報告か**を出す（取り込み用アカウントは複数ユーザーの報告を見るため）。
    const mine = row.user_id === myUid;
    console.log(`   報告者=${mine ? acc.username : `他ユーザー(${String(row.user_id).slice(0, 8)})`}`
      + ` build=${row.app_version} room=${row.room_id ?? '-'} id=${row.id}`);
    console.log('');
  }

  if (LIST_ONLY) { console.log('（--list＝取り込みも消化印も書いていません）'); return; }

  mkdirSync(OUT_DIR, { recursive: true });
  const written = [];
  for (const row of rows) {
    const stamp = (row.created_at ?? '').replace(/[:.]/g, '-').slice(0, 19);
    const file = join(OUT_DIR, `${stamp}_${row.tag}_${String(row.id).slice(0, 8)}.json`);
    writeFileSync(file, JSON.stringify(row, null, 2), 'utf-8');
    written.push(file);
  }
  console.log(`${written.length}件を ${OUT_DIR}/ に保存:`);
  written.forEach(f => console.log('  ' + f));

  if (KEEP_OPEN) { console.log('\n（--keep-open＝消化印は書いていません。もう一度取り込めます）'); return; }

  // 🔴**消化印を書く**＝書かないと次回も同じ報告を取り込み続け、「新しい報告が来たか」が分からなくなる
  //   （`semanticAuditBugList.mjs` の「消化側を引き算しないと在庫が永久に減らない」と同じ罠）。
  // ⚠消化印は**取り込めた行だけ**に書く（他ユーザー分も含む＝取り込み用アカウントの役目）。
  const ids = rows.filter(x => x.status === 'OPEN').map(x => x.id);
  if (ids.length === 0) { console.log('\nOPEN は無かったので消化印は書きません。'); return; }
  // ⚠**id を一度に並べすぎない**＝`id=in.(...)` は URL に載るので、件数が増えると URL 長の上限に当たる
  //   （uuid 1つ ≒ 39文字）。**50件ずつに割る**＝報告が溜まった日でも消化印が書けなくならない。
  let updated = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const inList = `(${chunk.map(id => `"${id}"`).join(',')})`;
    const up = await fetch(`${BASE}/rest/v1/bug_reports?id=in.${encodeURIComponent(inList)}`, {
      method: 'PATCH', headers: { ...h, Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'TRIAGED' }),
    });
    if (!up.ok) { console.error('\n⚠消化印の書き込みに失敗（次回も同じ報告が出ます）:', up.status, (await up.text()).slice(0, 300)); process.exit(1); }
    updated += (await up.json()).length;
  }
  console.log(`\n${updated}件を OPEN → TRIAGED にしました。`);
  // 🔑**複数件なら先に一覧**＝1件ずつ開くと出力が件数倍になる（1件 ≒ 20KB）。
  console.log(written.length > 1
    ? `次の一手＝ node scripts/reports/replayReport.mjs   （${written.length}件を1画面で一覧＋同症状を束ねる）`
    : `次の一手＝ node scripts/reports/replayReport.mjs ${written[0]}`);
})();

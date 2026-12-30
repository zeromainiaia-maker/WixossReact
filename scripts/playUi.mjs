// 画面の通し対戦（2026-12-25新設）＝本物の対戦画面を自動で押して最後まで通し、止まる所・押せない所・壊れた盤面を拾う。
//   実行: npm run play:ui                            （対人戦の両席・10戦・じゃんけんから決着まで）
//         npm run play:ui -- --cpu                   （人間1席 対 CPU）
//         npm run play:ui -- --seed 100 --games 20 --pages 8 --deck-dir scratchpad-synth
//         npm run play:ui -- --start mid|fresh        （既定は fresh＝最初から。mid はルリグとエナが育った中盤から＝大型カードを集中的に試す）
//         npm run play:ui -- --one <seed>            （その組だけを回す。止まったときの画面は scratchpad-verify/play-<seed>.png）
//         npm run play:ui -- --scenes [名前の一部]    （めったに出ない窓を専用の盤面で開く＝`src/verify/scenes.ts`。窓が閉じるまでの動きとログを出す）
//         npm run play:ui -- --button-size 28         （ゲーム設定の「対戦の操作ボタンの大きさ」を変えて回す）
// 🔑データベースはメモリ上の代用品＝本番には触れない（`src/verify/fakeSupabase.ts`）。
// ⚠押し方は乱数＝強い弱いは関係ない。候補出しであって判定ではない。
import fs from 'fs';
import { join } from 'path';
import { openUiHarness } from './uiHarness.mjs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const ONE = args.includes('--one');
const SCENE = args.includes('--scenes') ? argOf('--scenes', '') ?? '' : null;
const scenes = SCENE === null ? null : [...fs.readFileSync('src/verify/scenes.ts', 'utf8').matchAll(/^  '([^']+)': \{ window/gm)].map(m => m[1]).filter(n => n.includes(SCENE.startsWith('--') ? '' : SCENE)).flatMap(n => Array(Number(argOf('--repeat', '4'))).fill(n));
const PAGES = ONE ? 1 : Number(argOf('--pages', '10')), GAMES = ONE ? 1 : scenes ? scenes.length : Number(argOf('--games', '10')), SECS = Number(argOf('--secs', '240')),   // SECS＝1戦の上限
   SEED = Number(argOf('--one', argOf('--seed', '1')));
const DIRS = argOf('--deck-dir', 'scratchpad-decks,scratchpad-synth').split(',').filter(d => fs.existsSync(d)), START = argOf('--start', 'fresh'), CPU = args.includes('--cpu');
const decks = DIRS.flatMap(d => fs.readdirSync(d).filter(f => /^decks_.*\.json$/.test(f)).flatMap(f => JSON.parse(fs.readFileSync(join(d, f), 'utf8'))))
  .filter(d => (d.main_deck ?? []).length === 40 && (d.lrig_deck ?? []).length >= 5 && d.center_lrig);
if (decks.length < 2) { console.error(`${DIRS} に遊べるデッキがない（node scripts/listDecks.mjs --export scratchpad-decks）`); process.exit(1); }

const { url, browser, close } = await openUiHarness(), results = [];
const context = await browser.newContext({ viewport: { width: 760, height: 667 } });
if (args.includes('--button-size')) await context.addInitScript(n => localStorage.setItem('battleSettings', JSON.stringify({ actionButtonSize: n })), Number(argOf('--button-size')));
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
      const r = await page.evaluate(x => window.__playMatch(x), { decks: [a, b], cpu: CPU, seed, mid: START === 'mid' || !!scenes, scene: scenes?.[seed - SEED], secs: SECS });
      if (r.end === 'STUCK' || r.end === 'UNSEEN' || ONE) await page.screenshot({ path: `scratchpad-verify/play-${seed}.png` });
      results.push({ seed, sceneName: scenes?.[seed - SEED], names: [a.name, b.name], ...r });
    }
    await page.close();
  }));
} finally { await close(); }

fs.writeFileSync(join('node_modules', '.tmp', `playui-${CPU ? 'cpu' : 'pvp'}-${SEED}.json`), JSON.stringify(results, null, 1));
const ends = {}, by = {}, used = {};
for (const r of results) {
  ends[r.end] = (ends[r.end] ?? 0) + 1;
  for (const [k, v] of Object.entries(r.used)) used[k] = (used[k] ?? 0) + v;
  for (const f of r.findings) (by[`${f.kind} ${f.key}`] ??= []).push({ seed: r.seed, names: r.names, ...f });
}
// 出た窓と、まだ一度も出ていない窓（出ない窓は `play:ui` では調べられていない＝専用の盤面で開く）
const seenScreens = {};
for (const r of results) for (const [k, v] of Object.entries(r.screens ?? {})) seenScreens[k] = (seenScreens[k] ?? 0) + v;
const MODALS = 'src/screens/battle/modals', allScreens = fs.readdirSync(MODALS).flatMap(f => [...fs.readFileSync(join(MODALS, f), 'utf8').matchAll(/export (?:default )?function (\w+(?:Modal|Dialogs?|Popup|Overlays?|Picker|Panel))\b/g)].map(m => m[1]));
const sum = (k) => results.reduce((n, r) => n + r[k], 0);
console.log(`画面の通し対戦（${CPU ? 'CPU 戦' : '対人戦'}） ${results.length}戦・${sum('clicks')}回押した・延べ${sum('turns')}ターン・終わり方 ${JSON.stringify(ends)}（WIN=決着 TIME=時間切れ STUCK=止まった）`);
console.log('押したボタン: ' + Object.entries(used).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k}×${v}`).join(' ｜ '));
for (const r of results.filter(x => x.scene).sort((a, b) => a.seed - b.seed)) console.log(`\n■ ${r.sceneName}（seed ${r.seed}）${r.end}\n   押した: ${r.trail.slice(-12).join(' → ')}\n   動き: ${r.scene.moves.join(' ｜ ') || 'なし'}\n   ログ: ${r.scene.logs.join(' ／ ')}`);
console.log('出た窓: ' + Object.entries(seenScreens).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(' ｜ '));
console.log('出ていない窓: ' + allScreens.filter(n => !Object.keys(seenScreens).some(k => k.split(':')[0] === n)).join(' ｜ '));
for (const [k, l] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) {
  const f = l[0];
  console.log(`\n🔴 ${k}（${l.length}戦・seed ${l.map(x => x.seed).slice(0, 6)}） T${f.turn} ${f.phase} ${f.names.join(' 対 ')}\n   ${f.detail}\n   押した順: ${f.trail.join(' → ')}\n   ログ: ${f.logs.slice(-4).join(' ／ ')}`);
}
process.exit(0);

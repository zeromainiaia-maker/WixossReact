/**
 * 🆕2026-12-07（ユーザー要望）＝**バグ報告の盤面で CPU にもう一度考えさせ、何を選んだか・なぜかを出す**。
 *
 * 使い方：`npm run replay:cpu -- <report.json> [--steps N] [--top K] [--no-plan]`
 *   - 報告は `npm run reports` が `scratch/reports/` に書き出した JSON。
 *   - `--steps N`＝報告の盤面から進める手数の上限（既定 40＝たいてい CPU のターンが終わるまで）。
 *   - `--top K`＝探索の候補を点数の高い順に何件出すか（既定 12）。
 *   - `--no-plan`＝作戦データなしで考えさせる（作戦が判断を変えたかを比べる）。
 *
 * 🔑**何が分かるか**＝CPU がメインフェイズ（とアタックの探索）で比べた**候補の手ごとの点数**と、
 *   **何もしない場合の点数（baseline）**。「スペルを使わなかった」は、そのスペルの行の点数が
 *   **選ばれた手より低い**か、**baseline を下回った**（＝打たないほうが良いと見た）か、**候補に出ていない**
 *   （＝使える条件を満たしていない・探索の外）かのどれかで読める。
 *
 * ⚠**CPU の山と作戦データは報告に載ったものを使う**（2026-12-07 以降の CPU 対戦の報告・2026-12-06 以降の CPU観戦の報告）。
 *   それより古い報告は作戦なしで考える＝**報告したときの判断とは違いうる**（出力の先頭に出る）。
 * ⚠**乱数は固定の種で回す**＝報告のあとのドロー・シャッフルは実機と違う。**最初の判断（報告の盤面そのもの）だけが確実**。
 * ⚠**人間の席（host）の手番になったら止める**（CPU どうしの観戦の報告は両席とも CPU）。
 * ⚠**報告の版と HEAD が違うと判断が変わりうる**＝警告が出たら `git worktree add <dir> <報告のコミット>` で回す。
 */
import fs from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';
import Papa from 'papaparse';
import type { BattleStateRow, CardData } from '../../src/types';
import { mulberry32, setRng } from '../../src/engine/rng';
import { CPU_PLAYER_ID } from '../../src/screens/battle/battleUtils';
import { createHeadlessMatch } from '../../src/screens/battle/controller/headlessMatch';
import { EMPTY_CPU_DECK_PLAN, type CpuDeckPlan } from '../../src/screens/battle/cpu/cpuDeckPlan';
import type { CpuMove } from '../../src/screens/battle/cpu/cpuMoves';
import { CPU_SIM_APPLICABLE_KINDS } from '../../src/screens/battle/cpu/cpuMoves';
import type { CpuSearchResult } from '../../src/screens/battle/cpu/cpuSearch';
import type { TurnPhase } from '../../src/types';
import { cardCsvRelPaths } from '../cards/cardDataFiles.mjs';

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--') && a.endsWith('.json'));
const argOf = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
if (!file) { console.error('使い方: npm run replay:cpu -- <report.json> [--steps N] [--top K] [--no-plan]'); process.exit(1); }
const STEPS = Number(argOf('--steps') ?? 40);
const TOP = Number(argOf('--top') ?? 12);
const NO_PLAN = argv.includes('--no-plan');

const report = JSON.parse(fs.readFileSync(file, 'utf8'));
const row = report.snapshot?.row as BattleStateRow | undefined;
if (!row) { console.error('この報告には盤面（snapshot.row）がありません（スタート画面からの報告など）。'); process.exit(1); }
if (row.guest_id !== CPU_PLAYER_ID) { console.error('この報告は CPU 対戦のものではありません（guest が CPU ではない）。'); process.exit(1); }

const reportCommit = String(report.app_version ?? '').split('+')[1];
let head = '';
try { head = execSync('git rev-parse --short=7 HEAD', { encoding: 'utf8' }).trim(); } catch { /* git が無ければ比べない */ }
if (reportCommit && head && !head.startsWith(reportCommit.slice(0, 7))) {
  console.log(`⚠報告の版（${report.app_version}）と今の HEAD（${head}）が違う＝CPU の判断が変わっていれば報告したときと別の判断になる。`);
  console.log(`  報告の版で見るなら: git worktree add <dir> ${reportCommit} → <dir> でこのスクリプトを回す\n`);
}

// ── カード（ブラウザと同じく effects_*.json を持たせる）──
const effects: Record<string, unknown[]> = {};
for (const f of ['effects_WX.json', 'effects_WXDi.json', 'effects_WX24_26.json', 'effects_WXK.json', 'effects_misc.json']) {
  Object.assign(effects, JSON.parse(fs.readFileSync(join('public/data', f), 'utf8')));
}
const all: CardData[] = [];
for (const f of cardCsvRelPaths()) {
  const p = join('public/data', f);
  if (!fs.existsSync(p)) continue;
  const { data } = Papa.parse<Record<string, string>>(fs.readFileSync(p, 'utf-8').replace(/^﻿/, ''), { header: true, skipEmptyLines: true });
  for (const r of data) if (r.CardNum?.trim()) all.push({ ...(r as unknown as CardData), effects: (effects[r.CardNum] ?? []) as CardData['effects'] });
}
const allMap = new Map(all.map(c => [c.CardNum, c]));
const nameOf = (id: string) => allMap.get(id.split('#')[0])?.CardName ?? id;

// ── 作戦データ（報告に載ったもの）──
const sp = report.snapshot?.spectate as { decks?: { A: { plan: CpuDeckPlan; name?: string }; B: { plan: CpuDeckPlan; name?: string } }; deckA?: string; deckB?: string } | undefined;
const cpuDeck = report.snapshot?.cpu?.deck as { plan: CpuDeckPlan; name?: string; mainDeck: string[] } | undefined;
let plans: { host: CpuDeckPlan; guest: CpuDeckPlan };
let planNote: string;
if (sp) {
  plans = { host: sp.decks?.A.plan ?? EMPTY_CPU_DECK_PLAN, guest: sp.decks?.B.plan ?? EMPTY_CPU_DECK_PLAN };
  planNote = sp.decks ? `CPU観戦の報告＝A「${sp.deckA}」（下・host）／B「${sp.deckB}」（上・guest）の作戦は報告に保存されたもの`
    : `⚠CPU観戦の古い報告＝山も作戦も載っていない＝作戦なしで考える`;
} else {
  plans = { host: EMPTY_CPU_DECK_PLAN, guest: cpuDeck?.plan ?? EMPTY_CPU_DECK_PLAN };
  planNote = cpuDeck ? `CPU 対戦の報告＝CPU の山「${cpuDeck.name ?? '(名前なし)'}」の作戦は報告に保存されたもの`
    : '⚠古い報告＝CPU の作戦が載っていない＝作戦なしで考える（報告したときの判断とは違いうる）';
}
if (NO_PLAN) { plans = { host: EMPTY_CPU_DECK_PLAN, guest: EMPTY_CPU_DECK_PLAN }; planNote += '（--no-plan＝作戦なしで考える）'; }
const planSize = (p: CpuDeckPlan) => (p.combos?.length ?? 0);
console.log(planNote);
console.log(`作戦データ＝コンボ ${planSize(plans.guest)} 件（guest）${sp ? `／${planSize(plans.host)} 件（host）` : ''}`);
console.log(`報告: ${report.tag ?? ''} 「${report.comment ?? ''}」`);
console.log(`盤面: ターン${row.turn_count} ${row.turn_phase}／手番 ${row.active_user_id === CPU_PLAYER_ID ? 'CPU（guest）' : 'host'}`
  + `${row.pending_effect ? `／対話待ち ${row.pending_effect.interaction?.type ?? ''}` : ''}${row.pending_spell ? '／スペル解決待ち' : ''}\n`);

// ── 盤面の要約（CPU 側）──
// 🆕2026-12-14＝観戦の報告は両席とも CPU＝**手番の側**を出す（旧＝常に guest（B）を出していた）。
//   ⚠エナのキーは `energy`（旧＝`energy_zone` を読んで常に 0枚と出ていた）。
const hostActs = !!sp && row.active_user_id !== CPU_PLAYER_ID;
const cpuSt = hostActs ? row.host_state : row.guest_state;
const side = sp ? (hostActs ? '［A（下）］' : '［B（上）］') : '';
const list = (ids: readonly string[] | undefined) => (ids ?? []).map(nameOf).join('、') || '（なし）';
console.log(`CPU${side} の手札 ${cpuSt.hand.length}枚: ${list(cpuSt.hand)}`);
console.log(`CPU${side} のエナ ${cpuSt.energy?.length ?? 0}枚／ライフ ${cpuSt.life_cloth?.length ?? 0}／センター ${nameOf(cpuSt.field.lrig.at(-1) ?? '')}`);
console.log(`CPU${side} の場: ${cpuSt.field.signi.map(s => (s && s.length ? nameOf(s.at(-1)!) : '－')).join(' | ')}\n`);

// ── 手の表示（カード名つき）──
function moveJa(m: CpuMove): string {
  switch (m.kind) {
    case 'energy': return `エナチャージ ${nameOf(m.id)}`;
    case 'grow': return `グロウ ${m.card.CardName}`;
    case 'deploy': return `出す ${nameOf(m.id)}（ゾーン${m.zone + 1}）`;
    case 'remove': return `リムーブ ${nameOf(m.id)}（ゾーン${m.zone + 1}）`;
    case 'assistGrow': return `アシストグロウ ${m.card.CardName}`;
    case 'resona': return `レゾナ ${m.card.CardName}`;
    case 'rise': return `ライズ ${m.card.CardName}`;
    case 'piece': return `ピース ${m.choice.card.CardName}`;
    case 'activate': return `【起】 ${nameOf(m.choice.cardNum)}（${m.choice.effect.effectId}）`;
    case 'lrigActivate': return `ルリグの【起】（${m.choice.effect.effectId}）`;
    case 'keyActivate': return `キーの【起】（${m.choice.effect.effectId}）`;
    case 'offFieldActivate': return `場以外の【起】（${m.choice.effect.effectId}）`;
    case 'arts': return `アーツ ${m.choice.card.CardName}`;
    case 'spell': return `スペル ${m.choice.card.CardName}`;
    case 'signiAttack': return `アタック ${nameOf(m.id)}（ゾーン${m.zone + 1}）`;
    case 'lrigAttack': return 'ルリグアタック';
  }
}
const fmt = (n: number) => (n >= 0 ? '+' : '') + Math.round(n);

// ── 観測を貯めて、その手が「どの席の判断だったか」が決まってから出す ──
type Ev = { kind: 'moves'; phase: TurnPhase; moves: CpuMove[] } | { kind: 'search'; phase: TurnPhase; result: CpuSearchResult } | { kind: 'choice'; move: CpuMove };
let buf: Ev[] = [];
setRng(mulberry32(1));
// 🆕2026-12-19＝**この盤面に出てくる番号＋トークンだけ**を渡す（観戦の再計算 `replaySpectateReport.ts` と同じ）。
//   🔴旧＝全カードを渡していたので、盤面が動くたびに全カードの材料を組み直し、1手に1分以上かかっていた。
const usedNums = new Set<string>();
const collectNums = (v: unknown): void => {
  if (typeof v === 'string') { const n = v.split('#')[0]; if (allMap.has(n)) usedNums.add(n); } else if (Array.isArray(v)) v.forEach(collectNums);
  else if (v && typeof v === 'object') Object.values(v).forEach(collectNums);
};
collectNums(row); collectNums(sp?.decks); collectNums(cpuDeck);
const m = createHeadlessMatch(row, {
  cards: all.filter(c => usedNums.has(c.CardNum) || /-TK/.test(c.CardNum)), cpuPlans: plans,
  observeMoves: e => { buf.push({ kind: 'moves', phase: e.phase, moves: e.moves }); },
  observeSearchResult: e => { buf.push({ kind: 'search', phase: e.phase, result: e.result }); },
  observeChoice: mv => { buf.push({ kind: 'choice', move: mv }); },
});

function printSearch(phase: TurnPhase, r: CpuSearchResult) {
  const chosen = r.move ? moveJa(r.move) : '（何もしない）';
  console.log(`  ◆探索（${phase}）＝選んだ手: ${chosen}`);
  console.log(`    何もしない場合 ${Math.round(r.baseline)}／最善の手順 ${Math.round(r.actionScore)}（候補 ${r.candidates}・盤面の写しで解けた ${r.applied}）`);
  if (r.line.length > 1) console.log(`    最善の手順: ${r.line.map(moveJa).join(' → ')}`);
  const roots = [...r.roots].sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
  for (const x of roots.slice(0, TOP)) {
    const s = x.score === null ? '解けない' : `${Math.round(x.score)}（何もしない比 ${fmt(x.score - r.baseline)}）`;
    console.log(`    ・${moveJa(x.move)}: ${s}${x.line.length > 1 ? `  …${x.line.slice(1).map(moveJa).join(' → ')}` : ''}`);
  }
  if (roots.length > TOP) console.log(`    ・ほか ${roots.length - TOP} 件`);
}
function flush(actor: 'host' | 'guest' | null) {
  const evs = buf; buf = [];
  if (!actor) return;
  const who = actor === 'guest' ? (sp ? 'B（上）' : 'CPU') : (sp ? 'A（下）' : 'host');
  for (const e of evs) {
    if (e.kind === 'moves') {
      const outside = e.moves.filter(x => !CPU_SIM_APPLICABLE_KINDS.has(x.kind));
      const spells = e.moves.filter(x => x.kind === 'spell');
      console.log(`  ◇[${who}] ${e.phase} の候補 ${e.moves.length}件（うちスペル ${spells.length}${outside.length ? `・探索の外 ${outside.length}: ${outside.map(moveJa).join('、')}` : ''}）`);
    } else if (e.kind === 'search') printSearch(e.phase, e.result);
  }
}

let lastLog = m.logs.length;
for (let i = 0; i < STEPS; i++) {
  const before = m.row();
  if (!sp && before.active_user_id !== CPU_PLAYER_ID && !(before.pending_effect && (before.pending_effect.respondPlayerId ?? before.pending_effect.sourcePlayerId) === CPU_PLAYER_ID)) {
    console.log(`\n■ 人間（host）の番になったので止める（${i}手目・ターン${before.turn_count} ${before.turn_phase}）`);
    break;
  }
  const kind = await m.step();
  flush(m.lastActor());
  for (const l of m.logs.slice(lastLog)) console.log(`  ${l}`);
  lastLog = m.logs.length;
  if (kind === 'finished' || kind === 'idle') { console.log(`\n■ ${kind === 'finished' ? '決着' : '進める手が無い'}（${i + 1}手目）`); break; }
}

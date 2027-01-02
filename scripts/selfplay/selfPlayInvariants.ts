/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 🆕**自己対戦の不変条件走査**（2026-10-20新設・`npm run selfplay:inv`）＝**人の手でプレイする代わりに、
 * CPU 同士の通し対戦（実オーケストレーション＝`createHeadlessMatch`）をユーザー作の全デッキで回し、
 * 1手（`step()`）ごとに盤面の不変条件を検査する**。
 *
 * 使い方＝`npm run selfplay:inv -- [--seeds 1,2,3] [--jobs 8] [--pairs 0-9] [--out f.jsonl]`
 *   ／1試合だけ＝`--a <山> --b <山> --seeds N [--trace]`（`--trace` は末尾の手の差分とログを `node_modules/.tmp/inv_trace_logs.txt` へ）
 *   入力＝`node scripts/decks/listDecks.mjs --export scratch/decks`（`headlessSelfPlay.ts` と同じ）。対の組み方＝山 i 対 山 (7i+3) mod N。
 *
 * 🔑**なぜ要るか（初回実測＝120戦・約6分）**＝golden・smoke・fuzz・traceinv が全部緑のまま、**3系統**を拾った：
 *   ①`fieldTrashCost.ts` が場→トラッシュでインスタンス ID を剥がしていた（同名2枚が同じ文字列＝リフレッシュ後に二重存在）
 *   ②`SOUL_OP{self_to_under_center}` がアーツをルリグトラッシュに残したままルリグデッキへ足していた（二重存在）
 *   ③CPU の1手が「バニッシュされない」パワー0以下シグニを候補に数えて**毎回 return＝CPU のターンが永久に止まった**
 *   ＝**単体の効果ではなく「試合の流れ」の中でしか起きない**形（効果単位の計器は盤面を1枚しか見ない）。
 *
 * ■ 検出の種類
 *   - `DUP`＝同じ ID が2つの置き場に居る ／ `NEW`＝開始時に無い ID が現れた（トークン以外＝複製か ID の書き換え）
 *   - `VANISH`＝開始時の ID がどの置き場にも40手以上居ない（`paths=` に state のどこに名前が残っているか）
 *   - `SHAPE`＝置き場とカード種別の食い違い（手札にアーツ・シグニゾーンの上がスペル 等）／NaN／未知のカード
 *   - 🆕`TURNLEAK`＝ターン限定の値がターンを越えて残る／`LIMIT`＝リミット超過が残る／`RESUME`（`--resume-every`）＝盤面データから作り直した試合と食い違う／`MIRROR`（`--mirror`）＝席を入れ替えた試合と食い違う
 *   - 🆕`DUPTRIG`＝同じ手で同じ札の同じ効果が同じきっかけで2つ積まれた（2経路の二重収集・2026-12-30）
 *   - `STALL`＝**盤面もログも変わらない手が続く**（空回り＝実機なら CPU が止まる）／`IDLE`＝誰も動けない／`CAP`＝手数の上限／`CRASH`＝例外
 * ⚠**候補出し**＝`VANISH`/`NEW` は置き場の追跡漏れでも出る（`behaviorAudit.ts` の `snapshot` と同じ置き場を見ている）。
 * ⚠**0件は「壊れていない」ではない**＝CPU が踏む手と、その山が持つカードしか見ていない。シードを変えて回す。
 * ゲートではない（exit 0）。
 */
import { loadBattleCards } from './battleCards';
import { spawn } from 'child_process';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { join } from 'path';
import type { BattleStateRow, CardData, PlayerState } from '../../src/types';
import { setConditionWatch } from '../../src/engine/routeProbe';
import { setRng } from '../../src/engine/rng';
import { cloneRuleCheckMemo, createRuleCheckMemo } from '../../src/screens/battle/controller/ruleChecks';
import { CPU_PLAYER_ID } from '../../src/screens/battle/battleUtils';
import { resolveCpuPolicy, patchCpuPolicy } from '../../src/screens/battle/cpu/cpuPolicy';
import { calcFieldPowers, collectHandLimits, collectOppExtraGuardFromHand, isBattleBanishImmune } from '../../src/engine/effectEngine';
import { zoneCanStillAttack } from '../../src/screens/battle/attack/crashLanes';
import { describeCpuMove } from '../../src/screens/battle/cpu/cpuMoves';
import type { CpuTurnDeps } from '../../src/screens/battle/controller/cpuTurn';
import { TURN_SCOPED_STATE_FIELDS, clearEndingPlayerTurnState } from '../../src/screens/battle/phase/turnScopedState';
/** ターンを終える側だけが消す「このターン」のキー（共有関数から取り出す）。 */
const ENDING_KEYS = Object.keys(clearEndingPlayerTurnState({} as PlayerState));
import { planLimitExcess } from '../../src/screens/battle/rules/limitExcess';
import { powerZeroBanishCandidates } from '../../src/screens/battle/controller/resolveSigniBattle';
import { buildBaseEffectsMap, buildBattleMaterials } from '../../src/screens/battle/controller/battleMaterials';
import { createHeadlessMatch, mirrorSeats } from '../../src/screens/battle/controller/headlessMatch';
import { lingeringEffectRows } from '../../src/screens/battle/ui/lingeringEffectRows';
import { buildHeadlessRow } from '../../src/screens/battle/controller/headlessSetup';
import { computeEffectiveLrigLimit } from '../../src/screens/battle/rules/lrigLimit';
import { centerLrigAttackBlock } from '../../src/screens/battle/gate/lrigAttackGate';
import { resolveSelfPlayDeck, listPlayableDeckNames, type SelfPlayDeck } from './selfPlayDecks';
import { createUseProbe } from './cpuUseProbe';
import { DRILL_BOARDS, applyDrillBoard, drillBoardNums } from './drillBoards';
import { drillRow, makeDrillBuilder, pushRow, type Drill } from './selfPlayDrill';
import { createFireRecorder, makePicker, rigSide, targetAnswer, type TargetSet } from './selfPlayTarget';
import { hasIgnoreLrigRestriction } from '../../src/screens/battle/gate/artsUseGate';
import { effectiveLrigClass, meetsRestriction } from '../../src/screens/battle/play/growLogic';
import { findPaths, findStrings, locate, numOf, shapeIssues } from '../../src/verify/rowInvariants';
import { cardsForMatch } from '../../src/screens/battle/matchCards';

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const SEEDS = arg('--seeds', '1').split(',').map(Number);
/**
 * 🆕CPU のポリシー（両席・既定＝`default`）。🔑**検査の幅を広げる口**＝`legacy-greedy`（先読みなし・使えるものは使う）は
 *   既定の CPU が「得にならない」と判断して撃たない【起】・アーツも踏む＝**強さを変えずに被覆だけ広げる**。
 */
const POLICY = arg('--policy', 'default');
/** 🆕`--policy-set "key=値,…"`＝ポリシーの値を差し替える（`patchCpuPolicy`＝`selfplay:scan` と同じ書式）。例＝`spellGainMin=-1000000`（解決できるスペルをほぼ全部使う）。 */
const POLICY_SET = arg('--policy-set', '');
const policyOf = () => POLICY_SET ? patchCpuPolicy(resolveCpuPolicy(POLICY), POLICY_SET) : resolveCpuPolicy(POLICY);
const OUT = arg('--out', '');
/** 🆕生成デッキ（`scripts/decks/synthDecks.ts`）を読むとき＝既定はユーザーのデッキ。 */
const DECK_DIR = arg('--deck-dir', 'scratch/decks');
/** 🆕発動した効果・場に出たカードの記録（1戦1行の JSON）＝`scripts/decks/synthDecks.ts --covered` の入力。 */
const COV_OUT = arg('--cov-out', '');
/** 🆕2026-12-26＝**狙い撃ち**＝この効果（1行1つの effectId）を、育った盤面から優先して使わせる（`scripts/selfplay/selfPlayTarget.ts`）。 */
const TARGET = arg('--target', '');
/** 🆕2026-12-26＝本当に実行された効果の記録（1行1効果・直後のログと盤面の変化つき）。`--target` があればその効果だけ。 */
const FIRED_OUT = arg('--fired-out', '');
const drillTarget = (d: Drill, helpers: string[] = []): TargetSet => ({ effects: new Set([d.effect.effectId]), cards: new Set([d.card.CardNum]), bursts: new Set(), helpers: new Set(helpers) });
const targetSetArg: TargetSet | null = TARGET ? (() => {
  const effects = new Set(fs.readFileSync(TARGET, 'utf-8').split(/\s+/).filter(Boolean));
  const cardOfEff = (e: string) => e.replace(/-(?:BURST|E\d+|[A-Z]+\d*)(?:[-_].*)?$/, '');
  return { effects, cards: new Set([...effects].map(cardOfEff)), bursts: new Set([...effects].filter(e => /BURST/.test(e)).map(cardOfEff)) };
})() : null;
/**
 * 🆕2026-10-23＝**`--weak-out <f.jsonl>`＝弱い手の候補**（バグではないがおかしい手。ユーザー要望「CPU が何で負けたのか・明らかに弱い行動」）。
 *   `GUARD_LETHAL`＝【ガード】を手札に持ったまま、とどめのルリグアタックをガードしない／
 *   `MAIN_LEFT`＝空いたシグニゾーンがあり、出せる（レベル・リミットが合う・【ガード】でない）シグニが手札にあるのにメインフェイズを終える／
 *   `IDLE_ATTACKER`＝アップ状態のシグニ・ルリグを残してターンを終える（2ターン目以降）／
 *   `LOSS_LEFTOVER`＝負けた側が使わずに残したエナ・アーツ・手札。
 * ⚠**候補出し**＝「アタックできない」効果・限定条件・色・CPU が意図して温存した札を見ていない。所見（🔴）には数えない。
 */
const WEAK_OUT = arg('--weak-out', '');
/** 🆕2026-12-25＝`--show-search <ターン>`＝そのターンのメインフェイズの探索の候補と点数を出す（1試合の指定と組で使う）。 */
const SHOW_SEARCH = parseInt(arg('--show-search', '0'), 10) || 0;
/** 🆕2026-12-25＝**`--use-out <f.jsonl>`＝CPU がスペル・アーツをなぜ使わなかったか**（札ごと・`scripts/selfplay/cpuUseProbe.ts`・集計は `cpuGauntlet.ts --unused`）。 */
const USE_OUT = arg('--use-out', '');
const MAX_STEPS = Number(arg('--steps', '4000'));
const JOBS = Number(arg('--jobs', '1'));
/** 盤面もログも変わらない手がこれだけ続いたら空回り（STALL）。 */
const STALL_STEPS = 30;

const allCards: CardData[] = loadBattleCards();
const allCardMap = new Map(allCards.map(c => [c.CardNum, c]));
const names = listPlayableDeckNames(allCardMap, false, DECK_DIR);
// 対の並び：i 番目の山 vs (i+k) 番目
const pairs: [string, string][] = [];
for (let k = 0; k < names.length; k++) pairs.push([names[k], names[(k * 7 + 3) % names.length]]);
if (argv.includes('--a')) { pairs.length = 0; pairs.push([arg('--a',''), arg('--b','')]); }
// 🆕2026-10-21＝`--pairs-file <f.json>`（`[[山A, 山B], …]`）＝対戦表をファイルで渡す（CPU デッキの候補を戦わせる＝`scripts/decks/pickCpuDecks.ts`）。
if (argv.includes('--pairs-file')) { pairs.length = 0; pairs.push(...(JSON.parse(fs.readFileSync(arg('--pairs-file', ''), 'utf-8')) as [string, string][])); }
const [p0, p1] = arg('--pairs', `0-${pairs.length - 1}`).split('-').map(Number);
const TRACE = argv.includes('--trace');
/**
 * 🆕`--resume-every N`＝**N 手ごとに「その時点の盤面データだけから作り直した試合」を1手進め、元の試合の1手と突き合わせる**（`RESUME`）。
 * 🔑**拾う形**＝盤面データ（DB の行）の外に置いた状態に頼る処理＝実機では**再読み込み・対人戦の相手側で結果が割れる**。
 *   乱数の位置と二重処理防止の指紋（`RuleCheckMemo`）は複製して渡す＝それ以外の隠れた状態（モジュール変数・クロージャ）だけが差になる。
 *   `--resume-fresh-memo` で指紋も空にする（＝再読み込みそのもの。⚠指紋は設計上 DB に無いので、差は候補として読む）。
 */
const RESUME_EVERY = Number(arg('--resume-every', '0'));
const RESUME_FRESH_MEMO = argv.includes('--resume-fresh-memo');
/**
 * 🆕`--mirror`＝**同じ開始盤面を席だけ入れ替えて（`mirrorSeats`）もう1戦回し、ターンが変わるたびの盤面を突き合わせる**（`MIRROR`）。
 * 🔑**拾う形**＝ホスト席とゲスト席で処理が割れる（`isHost`・`host_state` 決め打ち・`userId` の取り違え）。
 *   エンジンの効果処理は「自分／相手」の相対なので、席の差が出るのは進行役（controller）の層だけ。
 * ⚠**ヘッドレスの進行役そのものが非対称**（ルール処理は host 席＝実機の人間のクライアント視点）＝差は候補として読む。
 */
const MIRROR = argv.includes('--mirror');
/** `MIRROR_DEBUG=1` のときは食い違ったターンのログを長めに残す（食い違いの起点を読む）。 */
const MIRROR_LOGS = process.env.MIRROR_DEBUG ? -150 : -8;
/**
 * 🆕`--answer-fuzz P`＝**CPU の対話の答えを確率 P で乱数の（合法な）答えに差し替える**（`HeadlessMatchDeps.reviseAnswer`）。
 * 🔑CPU はいつも「得な答え」を選ぶ＝断る・変わった対象・少なく選ぶ分岐を踏まない。差し替えるのは3形だけ＝
 *   `CHOOSE`（単一選択・宣言なし）＝押せる肢のうち支払いの無い肢から／`SELECT_TARGET`＝候補から（任意なら0〜count体）／
 *   `SEARCH`（制約なし）＝見えている札から（任意なら0〜maxPick枚）。⚠支払いのある肢・合計制約つきは CPU の答えのまま。
 * ⚠乱数は試合の乱数とは別の列（seed 由来）＝試合の乱数位置は変えるが再現はできる。
 */
const ANSWER_FUZZ = Number(arg('--answer-fuzz', '0'));
// 🔴2026-10-21＝**比べる検査（`--mirror`／`--resume-every`）と同時に使えない**＝差し替えの乱数は盤面データの外にあるので、
//   作り直した試合・席を入れ替えた試合と答えが揃わず、**食い違いが全部誤報になる**（実測＝60戦で所見62件・外すと0件）。
if (ANSWER_FUZZ > 0 && (MIRROR || RESUME_EVERY > 0)) {
  console.error('--answer-fuzz は --mirror／--resume-every と同時に使えない（乱数の答えが揃わず食い違いが全部誤報になる）');
  process.exit(2);
}
/**
 * 🆕`--start <変種,…>`＝**開始盤面を極端にする**（カードは置き場を移すだけ＝保存則の検査はそのまま効く）。
 *   `lowdeck`＝両者のデッキを8枚まで減らしてトラッシュへ（リフレッシュ・デッキ切れを早く踏む）／
 *   `bigena`＝デッキの上から8枚ずつエナへ（重いアーツ・【起】を最初から撃てる）／`lowlife`＝ライフを2枚まで減らしてトラッシュへ（終盤の処理）。
 */
const START = arg('--start', '').split(',').filter(Boolean);
/** 🆕`--logs-out <dir>`＝1戦ごとの対戦ログ（テキスト）を書く（ログの文言を実測する用）。 */
const LOGS_OUT = arg('--logs-out', '');
/** 🆕2026-10-23 `--lingering-out <file>`＝**発動中の効果欄**（host 視点）の中身が変わるたびに1行書く（表示の実測用）。 */
const LINGERING_OUT = arg('--lingering-out', '');
/**
 * 🆕`--use-all-arts`＝両席の作戦データで**ルリグデッキのアーツを全部「攻めと守り」に指名する**（検査専用）。
 * 🔑CPU が自分のターンに使うアーツは「除去（正面が塞がれているとき）」と作戦データの指名だけ＝ドロー・手札破壊・強化などの
 *   アーツは**どの検査でも一度も実行されていなかった**（被覆のアーツ 484 / 706）。強さは変えずに被覆だけ広げる口。
 */
const USE_ALL_ARTS = argv.includes('--use-all-arts');
function withAllArts(d: SelfPlayDeck, cardMap: Map<string, CardData>): SelfPlayDeck {
  if (!USE_ALL_ARTS) return d;
  // 🔴2026-10-21＝**センターに立つルリグ（Type 'ルリグ'）は指名しない**＝指名（'both'）は「メインフェイズでは使わない」なので、
  //   旧はこれを付けた走査で**センタールリグのメインフェイズの【起】が1つも撃たれなかった**（被覆の「ゲーム1回【起】の温存」の正体）。
  //   ⚠アシストルリグはアシストグロウ先の指名に要るので残す（そのアシストのメインフェイズの【起】は撃たれない＝既知の死角）。
  const arts = [...new Set(d.lrigDeck.map(n => String(n).split('#')[0]))].filter(n => ['アーツ', 'アシストルリグ'].includes(cardMap.get(n)?.Type ?? ''));
  return { ...d, plan: { ...d.plan, cardUse: { ...(d.plan?.cardUse ?? {}), ...Object.fromEntries(arts.map(n => [n, 'both' as const])) } } };
}
function applyStart(row: BattleStateRow): BattleStateRow {
  if (START.length === 0) return row;
  const tweak = (st: PlayerState): PlayerState => {
    let s = { ...st };
    if (START.includes('bigena')) s = { ...s, energy: [...s.energy, ...s.deck.slice(0, 8)], deck: s.deck.slice(8) };
    if (START.includes('lowdeck')) s = { ...s, trash: [...s.trash, ...s.deck.slice(8)], deck: s.deck.slice(0, 8) };
    if (START.includes('lowlife')) s = { ...s, trash: [...s.trash, ...s.life_cloth.slice(2)], life_cloth: s.life_cloth.slice(0, 2) };
    return s;
  };
  return { ...row, host_state: tweak(row.host_state), guest_state: tweak(row.guest_state) };
}
function makeAnswerFuzz(seed: number) {
  let a = (seed * 7919 + 17) | 0;
  const r = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const shuffle = <T,>(xs: T[]) => { const o = [...xs]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
  const counts: Record<string, number> = {};
  const revise = (pe: any, res: any) => {
    if (ANSWER_FUZZ <= 0 || res.kind !== 'effect' || r() >= ANSWER_FUZZ) return res;
    const it = pe.interaction;
    let sel: string[] | null = null;
    if (it.type === 'CHOOSE' && !it.multiSelect && !it.namePool) {
      const opts = it.options.filter((o: any) => o.available && !(o.costColors?.length));
      if (opts.length > 1) sel = [opts[Math.floor(r() * opts.length)].id];
    } else if (it.type === 'CHOOSE' && it.multiSelect && !it.namePool) {
      // 複数選択＝支払いの無い押せる肢から（「まで」なら0〜count 個・重複可なら重複も）
      const opts = it.options.filter((o: any) => o.available && !(o.costColors?.length));
      if (opts.length > 0) {
        const n = it.upTo ? Math.floor(r() * (it.count + 1)) : it.count;
        sel = it.allowRepeat ? Array.from({ length: n }, () => opts[Math.floor(r() * opts.length)].id) : shuffle(opts).slice(0, Math.min(n, opts.length)).map((o: any) => o.id);
      }
    } else if (it.type === 'LOOK_AND_REORDER') {
      sel = shuffle(it.cards);
    } else if (it.type === 'SELECT_TARGET' && it.totalPowerMax === undefined && it.totalLevelMax === undefined && !it.selectionConstraint) {
      const cand = it.candidates.filter((n: string) => !(it.unplaceableCards ?? []).includes(n));
      const cnt = typeof it.count === 'number' ? it.count : 1;
      const n = it.optional ? Math.floor(r() * (Math.min(cnt, cand.length) + 1)) : Math.min(cnt, cand.length);
      if (cand.length > 0) sel = shuffle(cand).slice(0, n);
    } else if (it.type === 'SEARCH' && !it.selectionConstraint) {
      const vis = it.visibleCards.filter((n: string) => !(it.unplaceableCards ?? []).includes(n));
      const max = Math.min(it.maxPick ?? 0, vis.length);
      const n = it.optional ? Math.floor(r() * (max + 1)) : max;
      sel = shuffle(vis).slice(0, n);
    }
    if (!sel) return res;
    counts[it.type] = (counts[it.type] ?? 0) + 1;
    return { ...res, selected: sel };
  };
  return { revise, counts };
}
/** 乱数（mulberry32）の状態を外から読み書きできる形＝分岐させた試合に同じ乱数位置を渡すため。 */
const rngState = { a: 0 };
const rngNext = () => {
  rngState.a = (rngState.a + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState.a ^ (rngState.a >>> 15), 1 | rngState.a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** 項目の並び順によらない文字列（2026-12-25＝`field` の項目の並びだけが違う盤面を `RESUME` が食い違いと数えていた誤報を除く）。 */
const stableJson = (v: unknown): string | undefined => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) : x);
/** 識別子の揺れ（`crypto.randomUUID`・`Date.now()` を埋めた effectId）を潰して比べる。 */
const normIds = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>').replace(/\d{13}/g, '<now>');
/** 2つの行の差のあるキーを列挙（`host_state.x` 粒度）。 */
function rowDiffKeys(a: any, b: any): string[] {
  const out: string[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (/_state$/.test(k) && a[k] && b[k]) {
      for (const k2 of new Set([...Object.keys(a[k]), ...Object.keys(b[k])]))
        if (normIds(stableJson(a[k][k2]) ?? '') !== normIds(stableJson(b[k][k2]) ?? '')) out.push(`${k}.${k2}`);
    } else if (normIds(stableJson(a[k]) ?? '') !== normIds(stableJson(b[k]) ?? '')) out.push(k);
  }
  return out;
}

const HOST_ID = 'headless-host';
const findings: any[] = [];
const emit = (f: any) => { findings.push(f); if (OUT) fs.appendFileSync(OUT, JSON.stringify(f) + '\n'); console.log(`  🔴 ${f.kind} ${f.detail}`); };

async function play(a0: SelfPlayDeck, b0: SelfPlayDeck, seed: number, drill?: { d: Drill; place: ((s: PlayerState, m: Map<string, CardData>) => PlayerState)[]; helpers: string[]; dress: ReturnType<typeof makeDrillBuilder>['dress'] }) {
  let firedTurn = 0;
  const targetSet = drill ? drillTarget(drill.d, drill.helpers) : targetSetArg;
  const a = withAllArts(a0, allCardMap), b = withAllArts(b0, allCardMap);
  const used = new Set([...a.mainDeck, ...a.lrigDeck, ...b.mainDeck, ...b.lrigDeck].map(n => String(n).split('#')[0]));
  if (PUSH && drill && DRILL_BOARDS[drill.d.effect.effectId]) for (const n of drillBoardNums(drill.d.effect.effectId, drill.d.card.CardNum, allCards)) used.add(n);
  const cards = cardsForMatch(allCards, used);
  const cardMap = new Map(cards.map(c => [c.CardNum, c]));
  rngState.a = seed | 0; setRng(rngNext);
  const setup = buildHeadlessRow({ seats: { host: a, guest: b }, hostId: HOST_ID, firstPlayerId: seed % 2 ? HOST_ID : CPU_PLAYER_ID, cardMap, policy: { host: policyOf(), guest: policyOf() } });
  const pol = policyOf();
  const rngAfterSetup = rngState.a;
  /** ターンが変わった時点の盤面（席の鏡を比べる用）。 */
  const turnSnaps: { turn: number; row: BattleStateRow; logs: string[] }[] = [];
  const memo = createRuleCheckMemo();
  const deps = { cards, cpuPlans: { host: a.plan, guest: b.plan }, policy: { host: pol, guest: pol } };
  const fuzz = makeAnswerFuzz(seed);
  setup.row = applyStart(setup.row);
  const tRand = (() => { let x = (seed * 104729 + 11) | 0; return () => { x = (x + 0x6D2B79F5) | 0; let q = Math.imul(x ^ (x >>> 15), 1 | x); q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q; return ((q ^ (q >>> 14)) >>> 0) / 4294967296; }; })();
  if (drill) {
    const [h, g] = drill.dress(drill.d, drill.place[0](setup.row.host_state, cardMap), drill.place[1](setup.row.guest_state, cardMap), cardMap);
    setup.row = drillRow(setup.row, h, g, drill.d.variant);
    if (PUSH) setup.row = applyDrillBoard(pushRow(setup.row, drill.d), drill.d.effect.effectId, allCards);
  }
  else if (targetSet) setup.row = { ...setup.row, turn_count: 2, host_state: rigSide(setup.row.host_state, targetSet, cardMap, tRand), guest_state: rigSide(setup.row.guest_state, targetSet, cardMap, tRand) };
  const probe = USE_OUT ? createUseProbe(cardMap, ctx => (ctx.actor.lrig_deck.concat(ctx.actor.lrig_trash, ctx.actor.field.lrig).some(id => hostLrigs.has(id)) ? a.name : b.name), () => m.row().turn_count) : null;
  const hostLrigs = new Set([...setup.row.host_state.lrig_deck, ...setup.row.host_state.field.lrig]);
  const showSearch: NonNullable<CpuTurnDeps['observeSearchResult']> = ({ phase, result, ctx }) => {
    if (phase !== 'MAIN' || m.row().turn_count !== SHOW_SEARCH) return;
    const nm = (x: string) => x.replace(/[A-Z][A-Za-z0-9-]*-[A-Z]*\d+[A-Za-z0-9-]*(#\w+)?/g, y => cardMap.get(y.split('#')[0])?.CardName ?? y);
    console.log(`探索 T${SHOW_SEARCH} 手札[${ctx.actor.hand.map(nm).join('・')}] 何もしない=${Math.round(result.baseline)} 選択=${result.move ? nm(result.line.map(describeCpuMove).join(' → ')) : '(なし)'} ${Math.round(result.score)}`);
    for (const r of result.roots ?? []) console.log(`    ${nm(describeCpuMove(r.move))} ${r.score === null || r.score === undefined ? '解けない' : Math.round(r.score)}${r.line?.length ? '  ' + nm(r.line.map(describeCpuMove).join(' → ')) : ''}`);
  };
  const m = createHeadlessMatch(setup.row, { ...deps, ...(probe ? { observeSearchResult: probe.onSearch, observeDefense: probe.onDefense } : {}),
    ...(SHOW_SEARCH ? { observeSearchResult: showSearch } : {}), initialLogs: setup.logs, memo, ...(targetSet ? { pickMove: makePicker(targetSet, tRand) } : {}), ...(targetSet || ANSWER_FUZZ > 0 ? { reviseAnswer: (pe: any, res: any) => { const r = fuzz.revise(pe, res); return targetSet && r === res ? targetAnswer(targetSet, tRand, pe, r, (pe.respondPlayerId ?? pe.sourcePlayerId) === HOST_ID ? m.row().host_state : m.row().guest_state, cardMap) as any : r; } } : {}) });
  const tag = `${PUSH ? '[直接] ' : ''}${a.name} vs ${b.name} s${seed}`;
  const initial = new Set(locate(m.row()).loc.keys());
  const fired = FIRED_OUT ? createFireRecorder(targetSet, tag, () => m) : null;
  const missingSince = new Map<string, number>();
  const reported = new Set<string>();
  const once = (key: string, f: any) => { if (reported.has(key)) return; reported.add(key); emit({ game: tag, ...f }); };
  let step = 0; let reason = 'cap';
  let lastLog = 0;
  // 🆕ルール処理の取りこぼし（HANDLIMIT／POWERZERO）を見るための静的な効果表（`createHeadlessMatch` と同じ組み方）。
  const uniqCards = [...new Map(cards.map(c => [c.CardNum, c] as const)).values()];
  const effectsMap = buildBaseEffectsMap(uniqCards);
  let pzSince = -1;
  let limSince = -1;
  /** REPEAT＝このターンにスタックへ載った効果（スタック項目の id で数える）。 */
  let repTurn = -1; const repSeen = new Set<string>(); const repCount = new Map<string, number>();
  // ⚠個体 ID（`WX01-001#3`）でも引けるカード表（実機の `InstanceMap` と同じ扱い）＝素の表だとパワーが読めず 0 と誤判定する
  class InstMap extends Map<string, CardData> { get(k: string) { return super.get(k) ?? super.get(numOf(k)); } has(k: string) { return super.has(k) || super.has(numOf(k)); } }
  const instMap = new InstMap(cardMap);
  const covEffects = new Set<string>(), covField = new Set<string>();
  // 条件ごとに「成立した／しなかった」（1＝成立・2＝不成立・3＝両方）。CPU の先読みの判定も混ざる＝「判定が両側を出せるか」だけを見る。
  const covConds = new Map<string, number>(), condKey = new WeakMap<object, string>();
  setConditionWatch(COV_OUT ? (c, real) => {
    let k = condKey.get(c); if (k === undefined) { k = JSON.stringify(c); condKey.set(c, k); }
    covConds.set(k, (covConds.get(k) ?? 0) | (real ? 1 : 2));
  } : null);
  let lingeringSig = '';
  let sameN = 0;
  /** 2手前の盤面（ログ行の遅れを吸収する）。 */
  let prev2Row: BattleStateRow | null = null;
  // 🆕2026-12-24＝`--logs-out` のログに「ターンの頭」「メインフェイズの終わり」の盤面を挟む（誰の何ターン目か・手札とエナが読めないと打ち方の良し悪しが分からない）
  const logMarks: { at: number; text: string }[] = [];
  const markBoard = (row: BattleStateRow, title: string) => {
    const nm = (id: string) => (instMap.get(id)?.CardName ?? numOf(id)).replace(/[\s　]/g, '');
    const tally = (ids: string[]) => { const t = new Map<string, number>(); for (const id of ids) t.set(nm(id), (t.get(nm(id)) ?? 0) + 1); return [...t].map(([n, c]) => c > 1 ? `${n}×${c}` : n).join('・') || 'なし'; };
    const side = (name: string, s: PlayerState) => {
      const zones = s.field.signi.map((z, i) => z?.length ? `${nm(z.at(-1)!)}${s.field.signi_down?.[i] ? '↓' : ''}${z.length > 1 ? `(下${z.length - 1})` : ''}` : '―').join('｜');
      return `   ${name}: ライフ${s.life_cloth.length} エナ${s.energy.length}[${tally(s.energy)}] コイン${s.coins ?? 0} デッキ${s.deck.length} トラッシュ${s.trash.length} ルリグ《${nm(s.field.lrig.at(-1) ?? '')}》\n      場 ${zones}\n      手札${s.hand.length}[${tally(s.hand)}] アーツ[${tally(s.lrig_deck.filter(id => !['ルリグ', 'アシストルリグ'].includes(instMap.get(id)?.Type ?? '')))}]`;
    };
    logMarks.push({ at: m.logs.length, text: `\n━━ T${row.turn_count} ${title}（手番＝${row.active_user_id === HOST_ID ? a.name : b.name}）\n${side(a.name, row.host_state)}\n${side(b.name, row.guest_state)}` });
  };
  const ctxLogs = () => m.logs.slice(Math.max(0, m.logs.length - 6));
  // ── 弱い手の候補（`--weak-out`）──
  const weak = (kind: string, side: 'H' | 'G', turn: number, detail: string) => {
    const f = { game: tag, kind, side, turn, detail, logs: m.logs.slice(-8) };
    fs.appendFileSync(WEAK_OUT, JSON.stringify(f) + String.fromCharCode(10));
    console.log(`  🟡 ${kind} ${side} T${turn} ${detail}`);
  };
  const keyOf = (row: BattleStateRow, id: string | null | undefined) => (id === row.host_id ? 'host_state' : 'guest_state') as 'host_state' | 'guest_state';
  const otherKey = (k: 'host_state' | 'guest_state') => (k === 'host_state' ? 'guest_state' : 'host_state') as 'host_state' | 'guest_state';
  const sideTag = (k: string) => (k === 'host_state' ? 'H' : 'G') as 'H' | 'G';
  const lvOf = (id: string) => parseInt(instMap.get(id)?.Level ?? '', 10) || 0;
  const nameOf = (id: string) => instMap.get(id)?.CardName ?? numOf(id);
  /** このターンにルリグがアタックしたか・アタックを止める効果が出たか（ターン終了の後始末で盤面から消えるのでログで数える）。 */
  let wTurn = -1, wLrigAttacked = false, wSkipped = false, wLrigPhase = false;
  /** 2026-12-25＝このターンの頭に場にいたシグニ（「このターンに出した札」＝置き場所を選べた札を見分ける）。 */
  let wFieldAtStart = new Set<string>();
  /** ゾーン zi のシグニが正面に勝てるか・正面が空か（実効パワー）。 */
  const laneOf = (id: string, zi: number, me: BattleStateRow['host_state'], them: BattleStateRow['host_state'], myP: Map<string, number>, opP: Map<string, number>): 'life' | 'win' | null => {
    const front = them.field.signi[2 - zi]?.at(-1);
    if (!front) return 'life';
    return (myP.get(id) ?? 0) >= (opP.get(front) ?? 0) && !isBattleBanishImmune(front, them, me, false, effectsMap, instMap, 'ATTACK_SIGNI') ? 'win' : null;
  };
  const weakChecks = (prev: BattleStateRow, cur: BattleStateRow, newLogs: string[]) => {
    const ak = keyOf(prev, prev.active_user_id), dk = otherKey(ak);
    if (prev.turn_count !== wTurn) { wFieldAtStart = new Set(prev[ak].field.signi.flatMap(z => z?.at(-1) ?? [])); wTurn = prev.turn_count; wLrigAttacked = false; wSkipped = false; wLrigPhase = false; }
    if (prev.turn_phase === 'ATTACK_LRIG') wLrigPhase = true;
    if (newLogs.some(l => l === '[CPU] ルリグアタック')) wLrigAttacked = true;
    if (newLogs.some(l => /アタックステップ封じ|アタックフェイズをスキップ|アタックできない/.test(l))) wSkipped = true;
    if (newLogs.includes('[CPU] ガードしない')) {
      const ds = prev[dk];
      const guards = ds.hand.filter(h => instMap.get(h)?.Guard === '1');
      // 相手が「追加で１枚捨てないかぎり【ガード】ができない」を持つなら1枚では守れない（2026-12-24・炎・タマヨリヒメ・伍改）
      const needGuards = collectOppExtraGuardFromHand(prev[ak], instMap, effectsMap) ? 2 : 1;
      if (ds.life_cloth.length === 0 && guards.length >= needGuards) weak('GUARD_LETHAL', sideTag(dk), prev.turn_count, `ライフ0でガードせず負け（手札の【ガード】: ${guards.map(nameOf).join('・')}）`);
    }
    if (prev.turn_phase === 'MAIN' && cur.turn_phase !== 'MAIN' && cur.active_user_id === prev.active_user_id && !cur.winner_id) {
      const as = cur[ak], os = cur[otherKey(ak)];
      // 2026-12-25＝MISPLACED＝このターンに出したシグニの並べ替えだけで、割れるライフ・勝てるバトルが増えた。
      //   ⚠候補＝隣接・中央などゾーンで変わる能力と、クロス・ライズは見ない（該当する札があれば数えない）。
      if (cur.turn_count > 1 && !wSkipped) {
        const myP = calcFieldPowers(as, os, true, effectsMap, instMap, 'ATTACK_SIGNI'), opP = calcFieldPowers(os, as, false, effectsMap, instMap, 'ATTACK_SIGNI');
        const tops = as.field.signi.map(z => z?.at(-1));
        const can = tops.map((id, zi) => !!id && zoneCanStillAttack(as, zi, { defender: os, cardMap: instMap, effectsMap }));
        const movable = [0, 1, 2].filter(zi => !tops[zi] || (!wFieldAtStart.has(tops[zi]!) && can[zi]));
        const positional = tops.some(id => id && /左|右|中央|隣|正面|【クロス】|【ライズ】/.test(instMap.get(id)?.EffectText ?? ''));
        const score = (arr: (string | undefined)[], ok: boolean[]) => arr.reduce((n, id, zi) => {
          const l = id && ok[zi] ? laneOf(id, zi, as, os, myP, opP) : null; return n + (l === 'life' ? 10 : l === 'win' ? 9 : 0); }, 0);
        if (!positional && movable.length >= 2) {
          const now = score(tops, can);
          let best = now, bestArr = tops;
          const perm = (rest: number[], arr: (string | undefined)[], ok: boolean[], k: number) => {
            if (k === movable.length) { const v = score(arr, ok); if (v > best) { best = v; bestArr = arr.slice(); } return; }
            for (const src of rest) { const a = arr.slice(), o = ok.slice(); a[movable[k]] = tops[src]; o[movable[k]] = can[src]; perm(rest.filter(x => x !== src), a, o, k + 1); }
          };
          perm(movable, tops.slice(), can.slice(), 0);
          if (best >= now + 9) weak('MISPLACED', sideTag(ak), cur.turn_count, `いま[${tops.map(id => id ? nameOf(id) + (myP.get(id) ?? '') : '―').join('｜')}] 相手の正面[${[2, 1, 0].map(z => { const id = os.field.signi[z]?.at(-1); return id ? nameOf(id) + (opP.get(id) ?? '') : '―'; }).join('｜')}] → [${bestArr.map(id => id ? nameOf(id) : '―').join('｜')}]`);
        }
      }
      const empty = as.field.signi.filter(z => !z || z.length === 0).length;
      if (empty > 0) {
        const center = as.field.lrig.at(-1);
        const lrigLv = center ? lvOf(center) : 0;
        // ⚠リミットは**メインフェイズのうちの盤面**で数える（「メインフェイズの間、リミットは1減る」＝《白羅星　ネプチューン》が、終えた後の盤面では消えている）
        const limit = Math.min(computeEffectiveLrigLimit(as, os, instMap, effectsMap, true), computeEffectiveLrigLimit(prev[ak], prev[otherKey(ak)], instMap, effectsMap, true));
        const used = as.field.signi.reduce((t, z) => t + (z?.length ? lvOf(z.at(-1)!) : 0), 0);
        // ⚠【ライズ】はシグニの上にしか置けない＝空きゾーンへは出せない
        const ok = as.hand.filter(h => { const c = instMap.get(h); const lv = lvOf(h); return c?.Type === 'シグニ' && c.Guard !== '1' && !/【ライズ】/.test(c.EffectText ?? '') && lv <= lrigLv && used + lv <= limit
          // ⚠限定条件（《ピルルク限定》ほか）を満たさない札は出せない＝人間の「召喚」ボタンと同じ式
          && meetsRestriction(c.Restriction, effectiveLrigClass(as, center ? instMap.get(center)?.CardClass : undefined), hasIgnoreLrigRestriction(as, effectsMap, 'signi', c)); });
        // 空きゾーンの正面（相手のゾーン 2-zi）に相手のシグニがいるか＝「いま殴られる穴」か「相手が次に出せば殴られる穴」か
        const facing = as.field.signi.flatMap((z, zi) => (!z || z.length === 0) ? [os.field.signi[2 - zi]?.length ? '正面あり' : '正面なし'] : []);
        if (ok.length > 0) weak('MAIN_LEFT', sideTag(ak), cur.turn_count, `空きゾーン${empty}（${facing.join('・')}）・リミット${used}/${limit}・出せた札: ${[...new Set(ok.map(nameOf))].join('・')}`);
      }
    }
    if (prev.active_user_id && cur.active_user_id !== prev.active_user_id && cur.turn_count !== prev.turn_count && prev.turn_count > 1 && !cur.winner_id) {
      const ps = prev[ak];
      const up = ps.field.signi.flatMap((z, i) => (z?.length && !ps.field.signi_down?.[i] ? [nameOf(z.at(-1)!)] : []));
      const lrigUp = !wLrigAttacked;
      // 2026-12-25＝IDLE_WINNABLE＝正面が空・実効パワーで勝てる・アタックの制限も無いのに殴らなかった。
      if (!wSkipped) {
        const ds = prev[dk];
        const myP = calcFieldPowers(ps, ds, true, effectsMap, instMap, 'ATTACK_SIGNI'), opP = calcFieldPowers(ds, ps, false, effectsMap, instMap, 'ATTACK_SIGNI');
        ps.field.signi.forEach((z, zi) => {
          const id = z?.at(-1);
          if (!id || !zoneCanStillAttack(ps, zi, { defender: ds, cardMap: instMap, effectsMap })) return;
          const l = laneOf(id, zi, ps, ds, myP, opP);
          if (l) weak('IDLE_WINNABLE', sideTag(ak), prev.turn_count, `${nameOf(id)}（${myP.get(id)}）${l === 'life' ? '正面が空' : `正面 ${nameOf(ds.field.signi[2 - zi]!.at(-1)!)}（${opP.get(ds.field.signi[2 - zi]!.at(-1)!)}）に勝てる`}（相手ライフ${ds.life_cloth.length}）`);
        });
      }
      if (!wSkipped && (up.length > 0 || lrigUp)) weak('IDLE_ATTACKER', sideTag(ak), prev.turn_count, `アタックせずにターン終了: ${[...up, ...(lrigUp ? [`ルリグ[${wLrigPhase ? `ルリグアタックステップあり・${centerLrigAttackBlock(ps) ?? '可'}` : 'ルリグアタックステップに入らず'}]`] : [])].join('・')}（相手ライフ${prev[dk].life_cloth.length}）`);
    }
  };
  const weakOnFinish = (row: BattleStateRow) => {
    if (!row.winner_id) return;
    const lk = row.winner_id === row.host_id ? 'guest_state' : 'host_state';
    const ls = row[lk];
    const arts = ls.lrig_deck.filter(id => instMap.get(id)?.Type === 'アーツ');
    weak('LOSS_LEFTOVER', sideTag(lk), row.turn_count, `エナ${ls.energy.length}・手札${ls.hand.length}・未使用アーツ${arts.length}${arts.length ? `（${arts.map(nameOf).join('・')}）` : ''}`);
  };
  for (; step < MAX_STEPS; step++) {
    let k;
    const prevRow = m.row();
    const prevJson = JSON.stringify(prevRow);
    const logLenBefore = m.logs.length;
    fired?.before();
    // 🆕RESUME＝同じ盤面データ・同じ乱数位置から作り直した試合を先に1手進めておく（元の試合の1手と比べる）
    let fork: { row: BattleStateRow; logs: string[]; kind: string } | null = null;
    if (RESUME_EVERY > 0 && step % RESUME_EVERY === 0 && !prevRow.winner_id) {
      const rng0 = rngState.a;
      try {
        const f = createHeadlessMatch(JSON.parse(prevJson), { ...deps, memo: RESUME_FRESH_MEMO ? createRuleCheckMemo() : cloneRuleCheckMemo(memo) });
        const fk = await f.step();
        fork = { row: f.row(), logs: f.logs.slice(), kind: fk };
      } catch (e: any) { fork = { row: prevRow, logs: [`CRASH ${String(e?.message ?? e)}`], kind: 'crash' }; }
      rngState.a = rng0;
    }
    try { k = await m.step(); } catch (e: any) {
      once('CRASH', { kind: 'CRASH', step, turn: m.row().turn_count, detail: String(e?.stack ?? e).split('\n').slice(0, 6).join(' | '), logs: ctxLogs() });
      reason = 'crash'; break;
    }
    if (fork) {
      const keys = rowDiffKeys(m.row(), fork.row);
      const newLogs = m.logs.slice(logLenBefore);
      const logDiff = normIds(newLogs.join(String.fromCharCode(10))) !== normIds(fork.logs.join(String.fromCharCode(10)));
      if (keys.length > 0 || logDiff || fork.kind !== k) once(`RESUME:${keys.join(',')}:${k}`, { kind: 'RESUME', step, turn: prevRow.turn_count, detail: `作り直した試合と食い違い（元=${k}／作り直し=${fork.kind}）差=${keys.join(',') || '(盤面同じ)'}${logDiff ? ` ログ差 元[${newLogs.slice(-2).join(' / ')}] 作り直し[${fork.logs.slice(-2).join(' / ')}]` : ''}`, logs: m.logs.slice(-8) });
    }
    if (TRACE && step > MAX_STEPS - 6) { const r0 = m.row(); for (const side of ['host_state','guest_state'] as const) for (const k of new Set([...Object.keys((prevRow as any)[side]), ...Object.keys((r0 as any)[side])])) { const a = JSON.stringify((prevRow as any)[side][k]), b = JSON.stringify((r0 as any)[side][k]); if (a !== b) console.log(`   Δ ${side}.${k}: ${a?.slice(0,200)} -> ${b?.slice(0,200)}`); } for (const k of Object.keys(r0)) if (!/_state$/.test(k) && JSON.stringify((prevRow as any)[k]) !== JSON.stringify((r0 as any)[k])) console.log(`   Δ row.${k}`); }
    if (TRACE && step > MAX_STEPS - 40) { const r0 = m.row(); console.log(`step${step} ${k} actor=${m.lastActor()} phase=${r0.turn_phase} active=${r0.active_user_id===HOST_ID?'H':'G'} pend=${JSON.stringify(r0.pending_effect)?.slice(0,300)} stack=${JSON.stringify(r0.effect_stack)?.slice(0,300)} | ${m.logs.slice(-2).join(' / ')}`); }
    if (LOGS_OUT) {
      const c = m.row();
      if (c.turn_count !== prevRow.turn_count || c.active_user_id !== prevRow.active_user_id) markBoard(c, 'ターン開始');
      else if (prevRow.turn_phase === 'MAIN' && c.turn_phase !== 'MAIN') markBoard(c, 'メイン終了');
    }
    if (WEAK_OUT) weakChecks(prevRow, m.row(), m.logs.slice(logLenBefore));
    if (LINGERING_OUT) {
      const r1 = m.row();
      const rows = lingeringEffectRows(r1.host_state, r1.guest_state, instMap, effectsMap);
      const sig = rows.map(x => `[${x.owner}]《${x.sourceName}》→${x.targets.map(t => t.name).join("・")}${x.details.length ? `「${x.details.join("・")}」` : ""}（${x.expiry ?? '-'}）`).join(' ／ ');
      if (sig !== lingeringSig) {
        lingeringSig = sig;
        fs.appendFileSync(LINGERING_OUT, `${tag} T${r1.turn_count} ${r1.turn_phase} 手番=${r1.active_user_id === HOST_ID ? 'H' : 'G'} | ${sig || '（なし）'} | ${m.logs.slice(-1)[0] ?? ''}
`);
      }
    }
    fired?.after();
    if (drill && firedTurn === 0 && fired?.done(drill.d.effect.effectId)) firedTurn = m.row().turn_count;
    if (drill && (firedTurn > 0 && m.row().turn_count >= firedTurn + DRILL_TAIL && !m.row().pending_effect && !m.row().effect_stack || m.row().turn_count >= 7 || (PUSH && !m.row().pending_effect && !m.row().effect_stack))) { reason = 'finished'; break; }
    if (k === 'finished') { reason = 'finished'; if (WEAK_OUT) weakOnFinish(m.row()); break; }
    if (k === 'idle') { reason = 'idle'; once('IDLE', { kind: 'IDLE', step, turn: m.row().turn_count, detail: `phase=${m.row().turn_phase} pend=${!!m.row().pending_effect} stack=${!!m.row().effect_stack}`, logs: ctxLogs() }); break; }
    const r = m.row();
    // 空回り＝盤面（行オブジェクト）もログも動かない手
    if (m.logs.length === logLenBefore && JSON.stringify(r) === prevJson) {
      if (++sameN >= STALL_STEPS) { once('STALL', { kind: 'STALL', step, turn: r.turn_count, detail: `${STALL_STEPS}手 盤面もログも不変（${k}・phase=${r.turn_phase}・手番=${r.active_user_id === HOST_ID ? 'host' : 'guest'}・actor=${m.lastActor()}）`, logs: ctxLogs() }); reason = 'stall'; break; }
    } else sameN = 0;
    const { loc, dup } = locate(r);
    // 🆕2026-12-25＝解決が終わったのにスペルがチェックゾーンに残っている（置き場と二重に存在する）。
    if (!r.pending_spell && !r.pending_effect) for (const s of [r.host_state, r.guest_state]) if (s.spell_in_check_zone) once(`SPELLZONE:${s.spell_in_check_zone}`, { kind: 'SPELLZONE', step, turn: r.turn_count, detail: s.spell_in_check_zone, logs: m.logs.slice(lastLog).slice(-8) });
    // 🆕2026-12-25＝支払いを選んだあとの支払いが失敗している（払えることは選ぶ前に確かめてある＝同じ支払いを2回積んでいる等）。
    for (const l of m.logs.slice(logLenBefore)) if (/^エクシード\d+を支払えない$/.test(l)) once(`PAYFAIL:${step}`, { kind: 'PAYFAIL', step, turn: r.turn_count, detail: l, logs: m.logs.slice(-10) });
    for (const [id, w] of dup) once(`DUP:${id}:${w}`, { kind: 'DUP', step, turn: r.turn_count, detail: `${id} @ ${w}`, logs: m.logs.slice(lastLog).slice(-8) });
    for (const id of loc.keys()) if (!initial.has(id) && !/-TK/.test(numOf(id))) {
      // 新しい instance（複製の疑い）。トークン以外
      once(`NEW:${id}`, { kind: 'NEW', step, turn: r.turn_count, detail: `${id} @ ${loc.get(id)}`, logs: m.logs.slice(lastLog).slice(-8) });
      initial.add(id);
    }
    for (const id of initial) {
      if (loc.has(id)) { missingSince.delete(id); continue; }
      if (/-TK/.test(numOf(id))) continue;
      if (!missingSince.has(id)) missingSince.set(id, step);
      else if (step - missingSince.get(id)! >= 40) once(`VANISH:${id}`, { kind: 'VANISH', step, turn: r.turn_count, detail: `${id} 不明 since step ${missingSince.get(id)} paths=${findPaths(r, id).join(',') || 'なし'}`, logs: m.logs.slice(-10) });
    }
    // 被覆＝スタックに載った効果（アーツ・スペル・【起】・【自】・【出】・バーストはここを通る）／対話中の効果／場に出たカード
    if (COV_OUT) {
      const st = r.effect_stack;
      for (const e of [...(st?.pendingTurn ?? []), ...(st?.pendingOpp ?? []), ...(st?.queue ?? [])]) if (e.effectId) covEffects.add(e.effectId);
      if (r.pending_effect?.effectId) covEffects.add(r.pending_effect.effectId);
      if (r.pending_spell?.card_num) covField.add(numOf(r.pending_spell.card_num));
      for (const side of [r.host_state, r.guest_state]) {
        for (const stk of side.field.signi) { const top = stk?.at(-1); if (top) covField.add(numOf(top)); }
        for (const z of [side.field.lrig, side.field.assist_lrig_l ?? [], side.field.assist_lrig_r ?? []]) { const top = z.at(-1); if (top) covField.add(numOf(top)); }
        if (side.field.key_piece) covField.add(numOf(side.field.key_piece));
      }
    }
    // HANDLIMIT＝ターンが移った直後、直前のターンプレイヤーの手札が上限を超えている（ターン終了時の手札調整の取りこぼし）
    if (prevRow.active_user_id && r.active_user_id !== prevRow.active_user_id && r.turn_count !== prevRow.turn_count) {
      const prevIsHost = prevRow.active_user_id === r.host_id;
      const ps = prevIsHost ? r.host_state : r.guest_state, os = prevIsHost ? r.guest_state : r.host_state;
      const lim = collectHandLimits(ps, os, instMap, effectsMap);
      if (ps.hand.length > lim) once(`HANDLIMIT:${r.turn_count}`, { kind: 'HANDLIMIT', step, turn: r.turn_count, detail: `${prevIsHost ? 'H' : 'G'} 手札${ps.hand.length} > 上限${lim}`, logs: m.logs.slice(-10) });
    }
    if (MIRROR && r.turn_count !== prevRow.turn_count) turnSnaps.push({ turn: r.turn_count, row: r, logs: m.logs.slice(MIRROR_LOGS) });
    // 🆕LRIGJUMP＝センタールリグが重なった（枚数が増えた）のに、レベルが2以上跳ねた（グロウはレベル+1まで）
    //   ⚠候補出し＝「【グロウ】を無視して上に置く」効果は跳ねうる（ログで判定する）。「レベル０のルリグからこのルリグにグロウできる」（PR-469）は正しい
    for (const [side, a0, a1] of [['H', prevRow.host_state, r.host_state], ['G', prevRow.guest_state, r.guest_state]] as [string, PlayerState, PlayerState][]) {
      if (a1.field.lrig.length <= a0.field.lrig.length) continue;
      const lv = (id?: string) => parseInt(cardMap.get(numOf(id ?? ''))?.Level ?? '', 10);
      const before = lv(a0.field.lrig.at(-1)), after = lv(a1.field.lrig.at(-1));
      if (/レベル[0０]のルリグからこのルリグにグロウできる/.test(cardMap.get(numOf(a1.field.lrig.at(-1)!))?.EffectText ?? '')) continue;
      if (Number.isFinite(before) && Number.isFinite(after) && after > before + 1) once(`LRIGJUMP:${numOf(a1.field.lrig.at(-1)!)}`, { kind: 'LRIGJUMP', step, turn: r.turn_count, detail: `${side} センタールリグ Lv${before}→Lv${after}（${a1.field.lrig.at(-1)}）`, logs: m.logs.slice(-8) });
    }
    // 🆕REPEAT＝同じ効果（effectId）が1ターンに12回以上スタックに載る（自分自身を使い続ける等の暴走）
    if (r.turn_count !== repTurn) { repTurn = r.turn_count; repSeen.clear(); repCount.clear(); }
    // 🆕DUPTRIG＝同じ手で、同じ札の同じ効果が、同じ札をきっかけに2つ積まれた（2つの経路が同じ出来事を拾った＝報告 `e8c45942` の形）。
    //   ⚠候補出し＝1手で2回起きた出来事（2枚引いた・2体離れた 等）は正しい。
    {
      const fresh = new Map<string, number>(), ids = new Set<string>();
      for (const e of [...(r.effect_stack?.pendingTurn ?? []), ...(r.effect_stack?.pendingOpp ?? []), ...(r.effect_stack?.queue ?? [])]) {
        if (repSeen.has(e.id) || ids.has(e.id)) continue;
        ids.add(e.id);
        const k = `${e.playerId === r.host_id ? 'H' : 'G'} ${e.cardNum} ${e.effectId} ← ${e.triggeringCardNum ?? '-'}`;
        fresh.set(k, (fresh.get(k) ?? 0) + 1);
      }
      for (const [k, n] of fresh) if (n >= 2) once(`DUPTRIG:${k.replace(/#\d+/g, '')}`, { kind: 'DUPTRIG', step, turn: r.turn_count, detail: `${k} が同じ手で${n}つ積まれた`, logs: m.logs.slice(-8) });
    }
    for (const e of [...(r.effect_stack?.pendingTurn ?? []), ...(r.effect_stack?.pendingOpp ?? []), ...(r.effect_stack?.queue ?? [])]) {
      if (!e.effectId || repSeen.has(e.id)) continue;
      repSeen.add(e.id);
      const n = (repCount.get(e.effectId) ?? 0) + 1; repCount.set(e.effectId, n);
      if (n >= 12) once(`REPEAT:${e.effectId}`, { kind: 'REPEAT', step, turn: r.turn_count, detail: `${e.effectId} が1ターンに${n}回スタックに載った`, logs: m.logs.slice(-8) });
    }
    // 🆕DRAWLOG／CHARGELOG／BANISHLOG＝**ログに書いたことが盤面で起きたか**（同じ手のログに置換「代わりに」があれば数えない）
    {
      const stepLogs = m.logs.slice(logLenBefore);
      const toAscii = (x: string) => x.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
      if (!stepLogs.some(l => /代わりに|置換/.test(l))) {
        const sides = [[prevRow.host_state, r.host_state], [prevRow.guest_state, r.guest_state]] as [PlayerState, PlayerState][];
        // ⚠「デッキの上を公開／見る」（`LOOK_AND_REORDER`）は対話のあいだカードをデッキから抜いて `pending_effect` に持つ
        //   ＝前の盤面のデッキに居ない札が、その対話の解決と同じ手でエナ・手札へ入る（実測＝《羅原　Ｄｙ》《幻獣　ぷにとー》）＝出所に含める。
        const pendingIds = new Set(findStrings(prevRow.pending_effect));
        const moved = (from: (s: PlayerState) => string[], to: (s: PlayerState) => string[]) =>
          sides.reduce((n, [a0, a1]) => { const f = new Set([...from(a0), ...pendingIds]); return n + to(a1).filter(id => f.has(id) && !to(a0).includes(id)).length; }, 0);
        const deckMin = Math.min(prevRow.host_state.deck.length, prevRow.guest_state.deck.length);
        const drawN = stepLogs.reduce((n, l) => n + Number(toAscii(l).match(/^(?:\[CPU\] )?(\d+)枚ドロー$/)?.[1] ?? 0), 0);
        // ⚠同じ手で手札からデッキへ戻したカードを引く形（「デッキの一番上へ」→「1枚ドロー」）は前の盤面のデッキに無い＝数えない
        //   🆕2026-10-24＝「手札N枚をデッキ上に置く」→「N枚ドロー」（《コードラビリンス　アトラン》＝戻した札を引き直す）も同じ＝誤報だった
        if (drawN > 0 && drawN <= deckMin && !stepLogs.some(l => /デッキの一番上へ|デッキに戻|デッキ上に置/.test(l))) {
          // ⚠「引いて、手札を見ないで1枚捨てる」（《羅原　ＣＺ》ほか）は引いた札そのものが捨てられうる＝同じ手に手札を捨てるログがあればトラッシュ行きも数える。
          const got = moved(st => st.deck, st => st.hand) + (stepLogs.some(l => /^手札から.*トラッシュへ(?:：.*)?$/.test(l)) ? moved(st => st.deck, st => st.trash) : 0)
            // ⚠引いた札を同じ手で手札からゲームから除外する形（《炎得火失》）も同じ＝誤報だった（2026-12-23）
            + (stepLogs.some(l => /を手札からゲームから除外$/.test(l)) ? moved(st => st.deck, st => st.excluded ?? []) : 0);
          if (got < drawN) once(`DRAWLOG:${stepLogs.find(l => /ドロー$/.test(l))}`, { kind: 'DRAWLOG', step, turn: r.turn_count, detail: `ログはドロー${drawN}枚・デッキ→手札は${got}枚`, logs: m.logs.slice(-8) });
        }
        const chargeN = stepLogs.reduce((n, l) => n + Number(toAscii(l).match(/^エナチャージ(\d+)(?:：.*)?$/)?.[1] ?? 0), 0);
        // ⚠同じ手でカードをデッキへ戻してからエナチャージする形（《獣群邁進》＝全部デッキに加えてシャッフル→【エナチャージ４】）は前の盤面のデッキに無い＝数えない（ドローと同じ）
        if (chargeN > 0 && chargeN <= deckMin && !stepLogs.some(l => /デッキの一番上へ|デッキに戻|デッキ上に置く|デッキ上へ|デッキに加え/.test(l))) {
          const got = moved(st => st.deck, st => st.energy);
          if (got < chargeN) once(`CHARGELOG:${stepLogs.find(l => /^エナチャージ/.test(l))}`, { kind: 'CHARGELOG', step, turn: r.turn_count, detail: `ログはエナチャージ${chargeN}・デッキ→エナは${got}枚`, logs: m.logs.slice(-8) });
        }
        for (const l of stepLogs) {
          const nm = l.match(/^(?:.+?が)?(.+)をバニッシュ$/)?.[1];
          if (!nm) continue;
          // ⚠チアゾーン（`field.cheer`）のシグニも場＝同名の札がシグニゾーンとチアゾーンに居ると、チアゾーンの側がバニッシュされても数が変わらない（実測＝《コードライド　アンビュランス》＝自分をチアガールにする）
          const onField = (st: PlayerState) => [...st.field.signi.map(z => z?.at(-1)), st.field.cheer].filter(n => n && cardMap.get(numOf(n))?.CardName === nm).length;
          // ⚠ログ行は盤面の変化より1手遅れて届くことがある（実測＝バトルのバニッシュ）＝2手前の盤面と比べる
          const before = Math.max(onField(prevRow.host_state) + onField(prevRow.guest_state), prev2Row ? onField(prev2Row.host_state) + onField(prev2Row.guest_state) : 0), after = onField(r.host_state) + onField(r.guest_state);
          // ⚠「同じカードになる」等でカード名が上書きされた札は、印刷名では数えられない＝実機と同じ材料（上書きを当てた表）で数え直す
          const recount = () => {
            const cnt = (row: BattleStateRow) => { const mt = buildBattleMaterials({ bs: row, cards: uniqCards, userId: row.host_id, baseEffectsMap: effectsMap });
              return [row.host_state, row.guest_state].reduce((n, st) => n + [...st.field.signi.map(z => z?.at(-1)), st.field.cheer].filter(x => x && mt.cardMap.get(x)?.CardName === nm).length, 0); };
            return { b: Math.max(cnt(prevRow), prev2Row ? cnt(prev2Row) : 0), a: cnt(r) };
          };
          if (before > 0 && after >= before && (() => { const x = recount(); return x.b > 0 && x.a >= x.b; })()) once(`BANISHLOG:${nm}`, { kind: 'BANISHLOG', step, turn: r.turn_count, detail: `ログは《${nm}》をバニッシュ・場の《${nm}》は ${before}→${after}`, logs: m.logs.slice(-8) });
        }
      }
    }
    // 🆕TURNLEAK＝ターンが移ったのに「ターン終了時に失効する」値（`TURN_SCOPED_STATE_FIELDS` の turn-end）が**前の手と同じ中身のまま**残っている
    //   ⚠中身が変わっていれば数えない（ターン開始時の予約の昇格で同じキーに新しい値が入るため）
    if (r.turn_count !== prevRow.turn_count) {
      const empty = (v: unknown) => v === undefined || v === null || v === 0 || v === false || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && Object.keys(v).length === 0);
      for (const [side, before, after] of [['H', prevRow.host_state, r.host_state], ['G', prevRow.guest_state, r.guest_state]] as [string, any, any][])
        for (const [f, spec] of [
          ...Object.entries(TURN_SCOPED_STATE_FIELDS) as [string, { boundaries: readonly string[] }][],
          // 🆕ターンを終えた側だけ＝`clearEndingPlayerTurnState` の一覧（相手の state の同じキーは「相手の次のターンまで」でありうる）
          ...(((side === 'H') === (prevRow.active_user_id === r.host_id)) ? ENDING_KEYS.filter(k => !['actions_done', 'pending_crashed_cards', 'pending_crash_source_card_nums', 'pending_crash_causes'].includes(k)).map(k => [k, { boundaries: ['turn-end'] }] as [string, { boundaries: readonly string[] }]) : []),
        ]) {
          if (!spec.boundaries.includes('turn-end')) continue;
          // 🆕2026-12-27＝「次のあなたのターンまで」の印（`sourceTurnSpan.ts`）が付いた記録は、そのターンが始まるまでは正しい持ち越し
          const sideActive = (side === 'H') === (r.active_user_id === r.host_id);
          const carried = (v: unknown) => Array.isArray(v) ? v.filter(x => !x?.untilTurnOf || (x.untilTurnOf === 'holder') === sideActive) : v;
          const b = carried(before[f]), a = carried(after[f]);
          // ⚠「次のターン」の予約（`<キー>_next_turn`／`<キー>_until_next_own_turn`）から昇格した分は正しい持ち越し（「次の対戦相手のターン終了時まで」＝2ターン）
          // 🆕2026-10-24＝「次の対戦相手のターン終了時まで」の場レベル付与は `field_grants_next_opp_turn` に予約される（`_active` を外した名前）＝誤報だった
          const baseF = f.replace(/_active$/, '');
          const reserved = [`${f}_next_turn`, `${f}_until_next_own_turn`, `${baseF}_next_opp_turn`].some(k => !empty(before[k]));
          if (!reserved && !empty(b) && JSON.stringify(b) === JSON.stringify(a)) once(`TURNLEAK:${f}`, { kind: 'TURNLEAK', step, turn: r.turn_count, detail: `${side}.${f} がターンを越えて残った ${JSON.stringify(a).slice(0, 160)}`, logs: m.logs.slice(-10) });
        }
    }
    // POWERZERO＝落ち着いた盤面（スタック・対話・スペル待ちなし）でバニッシュされるはずのシグニが残り続ける
    if (!r.effect_stack && !r.pending_effect && !r.pending_spell) {
      // ⚠実機と同じ材料（付与・【レイヤー】で配られた能力を足した効果表）で判定する＝静的な効果表だと
      //   「相手の効果によってパワーは増減しない」を配られたシグニを0以下と誤認する（実測＝《幻怪　フゥライ》のレイヤー）。
      const pz0 = powerZeroBanishCandidates(r, r.host_state, r.guest_state, effectsMap, instMap);
      const pz = pz0.length === 0 ? pz0 : (() => { const mt = buildBattleMaterials({ bs: r, cards: uniqCards, userId: r.host_id, baseEffectsMap: effectsMap });
        return powerZeroBanishCandidates(r, r.host_state, r.guest_state, mt.effectsMap, mt.cardMap); })();
      if (pz.length > 0) { if (pzSince < 0) pzSince = step; else if (step - pzSince >= 15) once(`POWERZERO:${pz.join(',')}`, { kind: 'POWERZERO', step, turn: r.turn_count, detail: `${pz.join(',')} が${step - pzSince}手 残っている`, logs: m.logs.slice(-10) }); }
      else pzSince = -1;
    }
    // 🆕LIMIT＝落ち着いた盤面でリミット超過（レベル合計がリミットを超える）が3手以上続く（ルール処理の取りこぼし・ルール処理は毎手回るので3手で十分）
    if (!r.effect_stack && !r.pending_effect && !r.pending_spell && !r.host_state.field.check && !r.guest_state.field.check) {
      // ⚠素の表で超過したときだけ、実機と同じ材料（期間つきのレベル修正・付与された効果を当てた表）で測り直す＝素の表だけだと「相手ターン中だけレベル－」を見落として誤検出する
      const sides = [['H', r.host_state, r.guest_state], ['G', r.guest_state, r.host_state]] as [string, PlayerState, PlayerState][];
      const ownTurn = (side: string) => r.active_user_id === (side === 'H' ? r.host_id : r.guest_id);
      let over = sides.filter(([side, o, op]) => planLimitExcess({ owner: o, opponent: op, cardMap: instMap, effectsMap, isOwnerTurn: ownTurn(side) }).excess > 0);
      if (over.length > 0) {
        const mat = buildBattleMaterials({ bs: r, cards: uniqCards, userId: r.host_id, baseEffectsMap: effectsMap });
        over = over.filter(([side, o, op]) => planLimitExcess({ owner: o, opponent: op, cardMap: mat.cardMap, effectsMap: mat.effectsMap, isOwnerTurn: ownTurn(side) }).excess > 0);
      }
      const overSides = over.map(([side]) => side);
      if (overSides.length > 0) { if (limSince < 0) limSince = step; else if (step - limSince >= 3) once(`LIMIT:${overSides.join('')}`, { kind: 'LIMIT', step, turn: r.turn_count, detail: `${overSides.join(',')} がリミット超過のまま${step - limSince}手`, logs: m.logs.slice(-10) }); }
      else limSince = -1;
    }
    for (const s of shapeIssues(r, cardMap)) once(`SHAPE:${s.replace(/#\d+/g, '')}`, { kind: 'SHAPE', step, turn: r.turn_count, detail: s, logs: m.logs.slice(-8) });
    lastLog = Math.max(0, m.logs.length - 8);
    prev2Row = prevRow;
  }
  if (TRACE) { const r9 = m.row(); for (const [k, st] of [['HOST', r9.host_state], ['GUEST', r9.guest_state]] as const) console.log(k, JSON.stringify(st.field).slice(0, 300), 'crashed=', JSON.stringify(st.pending_crashed_cards), 'check=', st.field.check, 'burst=', JSON.stringify((st as any).pending_life_burst ?? null), 'psb=', JSON.stringify(st.pending_signi_battle ?? null), 'mods=', JSON.stringify(st.temp_power_mods ?? []).slice(0, 400)); const es = r9.effect_stack; if (es) console.log('STACK', JSON.stringify({ turn: es.turnPlayerId, pT: es.pendingTurn.map(e => e.effectId), pO: es.pendingOpp.map(e => e.effectId), q: es.queue.map(e => e.effectId), oT: es.orderTurnDone, oO: es.orderOppDone })); }
  if (TRACE) fs.writeFileSync('node_modules/.tmp/inv_trace_pending.json', JSON.stringify(m.row().pending_effect, null, 1), 'utf-8');
  if (TRACE) fs.writeFileSync('node_modules/.tmp/inv_trace_logs.txt', m.logs.join('\n'), 'utf-8');
  if (MIRROR && reason === 'finished') await mirrorCompare(setup.row, setup.logs, deps, rngAfterSetup, turnSnaps, m.row(), (key, f) => once(key, { game: tag, ...f }));
  if (LOGS_OUT) { fs.mkdirSync(LOGS_OUT, { recursive: true }); fs.writeFileSync(join(LOGS_OUT, `${tag.replace(/[\\/:*?"<>|\s]+/g, '_')}.txt`), m.logs.flatMap((l, i) => [...logMarks.filter(x => x.at === i).map(x => x.text), l]).join(String.fromCharCode(10)), 'utf-8'); }
  if (reason === 'cap') once('CAP', { kind: 'CAP', step, turn: m.row().turn_count, detail: 'step 上限', logs: ctxLogs() });
  const r = m.row();
  const drillDone = !!drill && !!fired?.done(drill.d.effect.effectId);
  if (fired) fs.appendFileSync(FIRED_OUT, fired.finish().map(r => JSON.stringify(r) + '\n').join(''));
  if (COV_OUT) fs.appendFileSync(COV_OUT, JSON.stringify({ game: tag, reason, effects: [...covEffects], field: [...covField], conds: [...covConds] }) + String.fromCharCode(10));
  if (probe) fs.appendFileSync(USE_OUT.replace(/\.jsonl$/, '') + '.surplus.jsonl', probe.surplus().map(x => JSON.stringify({ game: tag, ...x }) + '\n').join(''));
  if (probe) fs.appendFileSync(USE_OUT.replace(/\.jsonl$/, '') + '.defense.jsonl', probe.lastDefense().map(x => JSON.stringify({ game: tag, ...x }) + '\n').join(''));
  if (probe) fs.appendFileSync(USE_OUT, probe.rows().map(x => JSON.stringify({ game: tag, ...x }) + '\n').join(''));
  console.log(`${tag}: ${reason}${ANSWER_FUZZ > 0 ? ` fuzz=${JSON.stringify(fuzz.counts)}` : ''} steps=${step} turns=${r.turn_count} life H${r.host_state.life_cloth.length}/G${r.guest_state.life_cloth.length} winner=${r.winner_id ?? '-'}`);
  return drillDone;
}

/** 席を入れ替えた試合を回し、ターンが変わるたびに元の試合（の鏡）と突き合わせる。最初の食い違いだけ報告する。 */
async function mirrorCompare(row0: BattleStateRow, logs0: string[], deps: any, rng0: number, snaps: { turn: number; row: BattleStateRow; logs: string[] }[], finalRow: BattleStateRow, report: (key: string, f: any) => void) {
  const mir = (r: BattleStateRow) => mirrorSeats(r, HOST_ID, CPU_PLAYER_ID);
  rngState.a = rng0;
  const y = createHeadlessMatch(mir(row0), { ...deps, cpuPlans: { host: deps.cpuPlans.guest, guest: deps.cpuPlans.host }, policy: { host: deps.policy.guest, guest: deps.policy.host }, initialLogs: logs0, memo: createRuleCheckMemo() });
  const ySnaps: { turn: number; row: BattleStateRow; logs: string[] }[] = [];
  let k = '';
  for (let i = 0; i < MAX_STEPS; i++) {
    const prev = y.row();
    try { k = await y.step(); } catch (e: any) { k = 'crash'; ySnaps.push({ turn: -1, row: prev, logs: [String(e?.message ?? e)] }); break; }
    if (k === 'finished' || k === 'idle') break;
    if (y.row().turn_count !== prev.turn_count) ySnaps.push({ turn: y.row().turn_count, row: y.row(), logs: y.logs.slice(MIRROR_LOGS) });
  }
  const pick = (r: BattleStateRow) => ({ active: r.active_user_id, phase: r.turn_phase, winner: r.winner_id ?? null, host_state: r.host_state, guest_state: r.guest_state });
  for (let i = 0; i < Math.max(snaps.length, ySnaps.length); i++) {
    const a = snaps[i], b = ySnaps[i];
    if (!a || !b) { report('MIRROR:len', { kind: 'MIRROR', step: i, turn: (a ?? b)?.turn, detail: `ターン数が違う（元 ${snaps.length}／入れ替え ${ySnaps.length}・入れ替え側の終わり=${k}）`, logs: (a ?? b)!.logs }); return; }
    const keys = rowDiffKeys(pick(b.row), pick(mir(a.row)));
    // 🆕`MIRROR_DEBUG=1`＝食い違った値を両方出す（どちらの席の処理が割れたかを読む）
    if (keys.length > 0 && process.env.MIRROR_DEBUG) { const pa: any = pick(b.row), pb: any = pick(mir(a.row)); for (const kk of keys) { const [s1, f1] = kk.split('.'); console.log('DBG', kk, ' KAE', JSON.stringify(pa[s1]?.[f1]), ' MOTO', JSON.stringify(pb[s1]?.[f1])); } }
    if (keys.length > 0) { report(`MIRROR:${keys.join(',')}`, { kind: 'MIRROR', step: i, turn: a.turn, detail: `T${a.turn} で席を入れ替えた試合と食い違い 差=${keys.join(',')}（入れ替え側は host/guest が逆）`, logs: [...a.logs.map(l => `元| ${l}`), ...b.logs.map(l => `替| ${l}`)] }); return; }
  }
  const yw = y.row().winner_id, xw = finalRow.winner_id;
  if ((xw === HOST_ID ? CPU_PLAYER_ID : xw === CPU_PLAYER_ID ? HOST_ID : xw) !== yw) report('MIRROR:winner', { kind: 'MIRROR', step: 0, turn: y.row().turn_count, detail: `勝者が鏡にならない（元=${xw}／入れ替え=${yw}）`, logs: y.logs.slice(-8) });
}

async function runPairs(from: number, to: number) {
  for (let i = from; i <= to && i < pairs.length; i++) {
    const [an, bn] = pairs[i];
    let a: SelfPlayDeck, b: SelfPlayDeck;
    try { a = resolveSelfPlayDeck(an, allCardMap, DECK_DIR); b = resolveSelfPlayDeck(bn, allCardMap, DECK_DIR); } catch (e) { console.log(`skip ${an}/${bn}: ${e}`); continue; }
    for (const s of SEEDS) await play(a, b, s);
  }
}

/** 🆕2026-12-26＝`--drill <効果IDのファイル>`＝効果1つにつき短い対戦を `--seeds` の数だけ（発動したら次の効果へ）。 */
const DRILL = arg('--drill', '');
/** 🆕`--drill-tail N`＝発動したあとも N ターン先まで続ける（与えた能力・遅れて起きる効果が本当に起きるかを見る）。 */
const DRILL_TAIL = Number(arg('--drill-tail', '0'));
/** 🆕`--drill` と一緒に付けると、きっかけを待たず効果をスタックへ直接積む（`selfPlayDrill.pushRow`）。 */
const PUSH = argv.includes('--push');
const drillIds = DRILL ? fs.readFileSync(DRILL, 'utf-8').split(/\s+/).filter(Boolean) : [];
async function runDrills(from: number, to: number) {
  const builder = makeDrillBuilder(allCards);
  // 札の効果の種類を見るだけ＝配布データをそのまま読む（効果表を全カードぶん組むと約1分かかる）
  const base = fs.readdirSync('public/data').filter(f => /^effects_.*\.json$/.test(f)).flatMap(f => Object.entries(JSON.parse(fs.readFileSync(join('public/data', f), 'utf-8')) as Record<string, any[]>));
  const byEff = new Map<string, { effect: any; card: CardData }>();
  for (const [num, effs] of base) for (const e of effs) byEff.set(e.effectId, { effect: e, card: allCardMap.get(num)! });
  for (const id of drillIds.slice(from, to + 1)) {
    const x = byEff.get(id);
    if (!x?.card) { console.log(`skip ${id}`); continue; }
    for (const s of SEEDS) {
      let q = (s * 7919 + id.length * 31 + [...id].reduce((n, c) => n * 33 + c.charCodeAt(0) | 0, 7)) | 0;
      const rand = () => { q = (q + 0x6D2B79F5) | 0; let z = Math.imul(q ^ (q >>> 15), 1 | q); z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z; return ((z ^ (z >>> 14)) >>> 0) / 4294967296; };
      const d: Drill = { effect: x.effect, card: x.card, variant: s };
      const me = builder.side(d, rand), op = builder.side(null, rand);
      try { if (await play(me.deck, op.deck, s, { d, place: [me.place, op.place], helpers: me.helpers, dress: builder.dress })) break; } catch (e) { console.log(`  🔴 CRASH ${id} s${s} ${String((e as Error).stack).split('\n').slice(0, 3).join(' ')}`); }
    }
  }
}

(async () => {
  if (JOBS <= 1 || argv.includes('--worker')) {
    if (DRILL) await runDrills(p0, p1); else await runPairs(p0, p1);
    console.log(`findings=${findings.length}`);
    return;
  }
  // 子プロセス並列（1戦 ≒ 10〜40秒）。⚠日本語の山名はコマンドラインに載せない＝対の番号だけ渡す。
  const n = DRILL ? drillIds.length : Math.min(p1, pairs.length - 1) - p0 + 1;
  const per = Math.ceil(n / JOBS);
  const self = fileURLToPath(import.meta.url);
  const t0 = Date.now();
  const outs = await Promise.all(Array.from({ length: JOBS }, (_, j) => {
    const a = p0 + j * per, b = Math.min(p0 + (j + 1) * per - 1, DRILL ? n - 1 : p1);
    if (a > b) return Promise.resolve('');
    return new Promise<string>(res => {
      const ch = spawn(process.execPath, ['--import', 'tsx', self, '--worker', '--pairs', `${a}-${b}`, '--seeds', SEEDS.join(','), '--steps', String(MAX_STEPS), '--deck-dir', DECK_DIR, ...(TARGET ? ['--target', TARGET] : []), ...(DRILL ? ['--drill', DRILL, '--drill-tail', String(DRILL_TAIL)] : []), ...(PUSH ? ['--push'] : []), ...(FIRED_OUT ? ['--fired-out', FIRED_OUT] : []), ...(argv.includes('--pairs-file') ? ['--pairs-file', arg('--pairs-file', '')] : []), '--policy', POLICY, ...(POLICY_SET ? ['--policy-set', POLICY_SET] : []), '--resume-every', String(RESUME_EVERY), ...(RESUME_FRESH_MEMO ? ['--resume-fresh-memo'] : []), ...(MIRROR ? ['--mirror'] : []), '--answer-fuzz', String(ANSWER_FUZZ), ...(START.length ? ['--start', START.join(',')] : []), ...(LOGS_OUT ? ['--logs-out', LOGS_OUT] : []), ...(USE_ALL_ARTS ? ['--use-all-arts'] : []), ...(OUT ? ['--out', OUT] : []), ...(COV_OUT ? ['--cov-out', COV_OUT] : []), ...(WEAK_OUT ? ['--weak-out', WEAK_OUT] : []), ...(USE_OUT ? ['--use-out', USE_OUT] : []), ...(LINGERING_OUT ? ['--lingering-out', LINGERING_OUT] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
      let buf = '';
      ch.stdout.on('data', d => { buf += d; });
      ch.on('close', () => res(buf));
    });
  }));
  const all = outs.join('').split(/\r?\n/).filter(Boolean);
  const games = all.filter(l => / steps=/.test(l));
  const bad = all.filter(l => l.startsWith('  🔴'));
  for (const l of games.filter(l => !/: finished /.test(l))) console.log(l);
  // 🆕2026-10-21＝`--games-out <f>`＝全試合の結果行（勝者つき）を書く（CPU デッキの候補の勝率＝`scripts/decks/pickCpuDecks.ts`）。
  if (argv.includes('--games-out')) fs.writeFileSync(arg('--games-out', ''), games.join('\n') + '\n', 'utf-8');
  if (ANSWER_FUZZ > 0) {
    const tot: Record<string, number> = {};
    for (const l of games) { const mm = l.match(/ fuzz=(\{[^}]*\})/); if (mm) for (const [k, v] of Object.entries(JSON.parse(mm[1]) as Record<string, number>)) tot[k] = (tot[k] ?? 0) + v; }
    console.log(`差し替えた答え ${JSON.stringify(tot)}`);
  }
  for (const l of bad) console.log(l);
  if (WEAK_OUT) {
    const tally = new Map<string, number>();
    for (const l of all.filter(l => l.startsWith('  🟡'))) { const kk = l.split(' ').slice(3, 5).join(' '); tally.set(kk, (tally.get(kk) ?? 0) + 1); }
    console.log(`弱い手の候補（明細 → ${WEAK_OUT}）: ${[...tally].map(([kk, n]) => `${kk} ${n}`).join('／') || 'なし'}`);
  }
  console.log(`${games.length}戦（決着 ${games.filter(l => /: finished /.test(l)).length}）｜所見 ${bad.length}｜${((Date.now() - t0) / 1000).toFixed(0)}秒${OUT ? `｜明細 → ${OUT}` : ''}`);
})();

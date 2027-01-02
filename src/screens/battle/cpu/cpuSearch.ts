import type { PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { artsHandLossPenalty, attackTriggerGap, evaluateBoard, exceedWhiffPenalty, pinchWaitPenalty, oneShotWhiffPenalty, surplusHandGain, surplusHandPenalty, weakTargetArtsPenalty } from './cpuLookahead';
import { cardUseEffects } from '../play/cardUseEffects';
import { getCardNum } from '../../../engine/execUtils';
import { lookaheadView } from './cpuBoardView';
import { isGuardDeployHeldBack } from './cpuBoardEval';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { costWaitGap } from './cpuUseTimeCost';
import { isDrawThenDiscard } from './cpuPendingLoss';
import {
  applyCpuMoveSim, listCpuGrows, listCpuMoves, CPU_SIM_APPLICABLE_KINDS, describeCpuMove,
  type CpuMove, type CpuMoveCtx, type CpuSimBoard,
} from './cpuMoves';

/**
 * 🆕§5.7 `S-16`＝**前半ブロックの探索**（`ENERGY`〜`ATTACK_ARTS`）。
 *
 * ■ なぜ要るか＝いまの CPU は**種類ごとに別の通貨で貪欲に選ぶ**（召喚＝`value` 最大／スペル＝利得 `SPELL_GAIN_MIN` 以上／
 *   アーツ＝除去分類だけ／【起】＝ゾーン順）。**エナ・リミット・《ターン1回》は共有資源**なので、
 *   先に来た決定が後の決定の選択肢を潰す＝**貪欲の総和はターンの最善にならない**。
 *   ⇒ **1手適用するたびに候補を出し直すビーム探索**にして、**手順そのもの**を比べる。
 *
 * ■ 形＝`listCpuMoves`（`S-15`・列挙は本番と同じ1本）→ `applyCpuMoveSim`（`S-16` 第2段・engine だけの近似）→
 *   `evaluateBoard`（`S-4`／`S-10` の盤面の採点）。**目的関数は「この先の盤面の点数」**で、
 *   深さは「打つ手が無くなるまで」ではなく `depth` で頭打ちにする（1ターンの手数は実測で中央2・最大18＝`--census-moves`）。
 *
 * ■ 🔴**限界（正直に）**
 *   - **適用できない種類は探索に入らない**（`assistGrow` / `resona` / `rise` / `piece`）＝従来の優先順が扱う。
 *   - **誘発の連鎖・相手の応答は解かない**（`S-4` から引き継ぐ近似）。**相手の返しを見るのは `S-17`**。
 *   - **山の順序は見ない**（`hideDeckOrder`＝ドローの結果は伏せた山から）。
 *
 * ■ ⚠**既定では動かない**＝`CpuPolicy.searchWidth` が 0 なら探索そのものを呼ばない（`cpuTurnAction` 側）。
 *   幅・深さは**数値のポリシー**で、A/B（`S-9`）で決める（手で決めない）。
 */

const revealOrTrashMemo = new WeakMap<CardEffect, boolean>();
/** 「手札から〜を公開するか、このシグニを場からトラッシュに置く」の【出】か（公開する札が手札にあるうちに出す札）。 */
function isRevealOrTrashOnPlay(e: CardEffect): boolean {
  let v = revealOrTrashMemo.get(e);
  if (v === undefined) {
    const a = e.action as { type?: string; choices?: { condition?: unknown; action?: { type?: string; target?: { filter?: { thisCardOnly?: boolean } } } }[] };
    v = e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY') && a.type === 'CHOOSE'
      && !!a.choices?.some(c => /"HAND_COUNT_FILTER","owner":"self"/.test(JSON.stringify(c.condition ?? null)))
      && !!a.choices.some(c => c.action?.type === 'TRASH' && c.action.target?.filter?.thisCardOnly === true);
    revealOrTrashMemo.set(e, v);
  }
  return v;
}

/** 「先に状態を付ける効果」と「その状態のシグニを選ぶ効果」の組（凍結してから、凍結状態のシグニをバニッシュする 等）。 */
const SETUP_PAIRS: readonly (readonly [RegExp, RegExp])[] = [
  [/"type":"FREEZE"/, /"isFrozen":true/], [/"type":"DOWN"|"down":true/, /"isDown":true/], [/VIRUS/, /"infected":true/], [/CHARM/, /"hasCharm":true/],
];
/**
 * 手順の中で「使う側」が「付ける側」より先に来ている組の数（少ないほど良い並び）。
 * 🔑点が同じときだけ使う（報告 03df3b49＝《Ｉ・Ｚ・Ｒ・Ｈ》を出してから《Ｓ・Ｐ・Ｋ》で凍結した）。
 */
function setupInversions(line: readonly CpuMove[], ctx: CpuMoveCtx): number {
  const text = line.map(m => {
    const id = m.kind === 'deploy' ? m.id : m.kind === 'arts' || m.kind === 'spell' ? m.choice.card.CardNum : null;
    return !id ? '' : JSON.stringify(ctx.lookahead.effectsOf(id)
      .filter(e => (m.kind === 'deploy' ? e.timing?.includes('ON_PLAY') : e.effectType === 'ACTIVATED')).map(e => e.action));
  });
  let n = 0;
  for (let i = 0; i < text.length; i++) for (let j = i + 1; j < text.length; j++)
    if (SETUP_PAIRS.some(([give, use]) => use.test(text[i]) && give.test(text[j]))) n++;
  return n;
}

/**
 * 🆕2026-12-29（報告 4d9b7ecf）＝次の深さへ残す局面を選ぶ（`sorted`＝点の高い順）。
 * 🔴旧＝点の順に `width` 本＝「いま出した札をリムーブする」手と、同じ札の2枚目を出す手で枠が埋まり、
 *   「場の弱いシグニをリムーブ → 手札の札を出す」が途中で落ちた（エナフェイズでリムーブの予定を読めず、トラッシュへ送った）。
 * 後回しにするだけ＝枠が余れば残す。
 */
function pickBeam(sorted: Node[], width: number): Node[] {
  const seen = new Set<string>();
  const first: Node[] = [], later: Node[] = [];
  for (const n of sorted) {
    const last = n.line.at(-1)!;
    const undo = last.kind === 'remove' && n.line.some(m => m.kind === 'deploy' && m.id === last.id);
    // 出した札の番号・ゾーンが同じ手順は結果も同じ（手札の何枚目かだけが違う）。
    const key = n.line.every(m => m.kind === 'deploy' || m.kind === 'remove')
      ? n.line.map(m => (m.kind === 'deploy' || m.kind === 'remove' ? `${m.kind}:${getCardNum(m.id)}@${m.zone}` : '')).join('>') : null;
    const dup = key !== null && seen.has(key);
    if (key !== null) seen.add(key);
    (undo || dup ? later : first).push(n);
    if (first.length >= width) break;
  }
  return [...first, ...later].slice(0, width);
}

/** `attackTriggerSim` で数え直す手順の本数。 */
const ATTACK_TRIGGER_SIM_TOP = 8;

/** 探索の結果＝**最初の1手**（その手を打ったら盤面が動くので、次はまた探索し直す）。 */
export interface CpuSearchResult {
  /** 打つべき手（`null`＝何もしないほうが良い／候補が無い）。 */
  move: CpuMove | null;
  /** その手から始まる最善の手順（表示・golden 用）。 */
  line: CpuMove[];
  /** 最善手順の終端の点数。 */
  score: number;
  /** 何もしない場合の点数（＝いまの盤面）。 */
  baseline: number;
  /** 展開した局面の数（コストの計器）。 */
  nodes: number;
  /**
   * 🆕§5.7 `S-21`＝**根の盤面で探索が扱える候補の数**（`CPU_SIM_APPLICABLE_KINDS` で絞った後）。
   * 🔑**`move === null` の意味を2つに割るための計器**＝
   *   `candidates === 0`＝**探索の外の手しか無かった**（アシストグロウ・レゾナ・ライズ・ピース）＝**判断ではない**／
   *   `candidates > 0`＝**候補はあったが baseline を超えなかった**＝**目的関数の問題**（これが `S-21` の本体）。
   * ⚠**この2つを混ぜて「探索は打たないを選ぶ」と読まない**（2026-09-20 実測＝58 のうち 12 が前者、残り 46 のうち 34 は本番で探索を呼ばない ENERGY フェイズだった）。
   */
  candidates: number;
  /**
   * 🆕§5.7 `S-21`＝**根の候補のうち `applyCpuMoveSim` が実際に盤面を返した数**。
   * 🔑**`candidates > 0` なのに `applied === 0`** は**目的関数の問題ではない**＝
   *   `simulateEffect` が解けなかった（未対応の対話・例外・手数超過）＝**先読みの穴**。
   *   ⚠これを「探索が打たないを選んだ」と読むと、重みをいじっても永久に直らない。
   */
  applied: number;
  /**
   * 🆕§5.7 `S-21`＝**「何もしない」を除いた最善**（1手以上打つ手順の終端の点数）。
   * 候補が1つも適用できなかったときは `baseline` と同じ値（＝比べるものが無い）。
   */
  actionScore: number;
  /**
   * 🆕§5.7 `S-17` 第3段＝**その最善手順が背負った期待損の累計**（パワー換算・既定 0）。
   * 🔴🔑**「撃たない」の誤帰属を防ぐための計器**（2026-09-21 実測）＝
   *   `actionScore < baseline` だけを条件にすると、**期待損とは無関係に点数が下がる手**
   *   （バトルで相手をバニッシュしてエナを与える等）まで「損だから撃たない」と読んでしまう。
   *   実測＝96戦で出た「撃たない」**3件は全部 `risk === 0`**＝**第3段は1件も関与していなかった。**
   *   ⇒ **判断を第3段のせいにしてよいのは `actionRisk > 0` のときだけ。**
   */
  actionRisk: number;
  /**
   * 🆕2026-12-07（ユーザー要望＝バグ報告の盤面で CPU の判断を考え直す `scripts/reports/replayCpuReport.ts`）＝
   * **根の候補ごとの最善**（その手から始まる手順のうち一番良い終端の点数）。`score: null`＝盤面の写しの上で解けなかった。
   * 🔑「なぜそのスペルを撃たなかったか」は**選ばれた手との点差**で読む（`baseline` を下回れば「打たないほうが良い」と見た）。
   * ⚠ビームで落ちた枝は伸ばさない＝**深い手順は上位 `width` 本に残った枝の分だけ**（途中で落ちた候補は浅い点数のまま）。
   */
  roots: { move: CpuMove; score: number | null; line: CpuMove[] }[];
}

export interface CpuSearchOpts {
  /** ビーム幅（各深さで残す局面の数）。0 なら探索しない。 */
  width: number;
  /** 最大の深さ（1ターンに続けて打つ手の数の上限）。 */
  depth: number;
  /** スペル解決待ちか（`listCpuMoves` へ渡す）。 */
  pendingSpell: boolean;
  /** 展開の上限（安全弁＝盤面あたり）。省略時 400。 */
  nodeCap?: number;
  /**
   * 🆕§5.7 `S-21`＝**「行動する」側への下駄**（パワー換算・既定 0＝従来どおり）。
   * 🔑**なぜ要るか**＝`evaluateBoard` は**盤面のスナップショットの差**でしかなく、
   *   手札・エナは枚数で満額数えるのに、**それを使って盤面へ変えた価値は割いて数える**
   *   （生パワー×`fieldPowerScale`）＝**何もしないという選択が構造的に有利**になっている。
   *   実測（2026-09-20）＝探索は 111手中 58手で「打たない」を選んだ。
   * 🔑**値は A/B で決める**（`CPU_POLICIES` の `search-act` / `search-act-mild` ほか）。`Infinity` なら
   *   **「何もしない」を選ばせない**（登録票の案③）。
   */
  actionBias?: number;
  /**
   * 🆕🔴§5.7 `S-14`（2026-09-21）＝**1手ごとの加点**（`S-2` の作戦データ）。
   * 🔴**なぜ要るか（実測）**＝`S-25` で既定を「探索あり」へ上げた瞬間、**召喚を決めるのが
   *   `pickCpuDeployCard`（`planDeployBonus` を足す）から探索（`evaluateBoard` だけ）へ移った**＝
   *   **作戦データの `priorityCards` と `combos` が黙って効かなくなっていた**（6デッキの A/B で
   *   3デッキが**完全に同じ試合**＝加点が1度も判断を変えていない）。
   * 🔑**手を打つ前の盤面で測り、手順に沿って累積する**（`risk` と同じ扱い）＝
   *   「A を出してから B を出す」という**順序**に点が付く（`comboThenReady`）。
   * ⚠**盤面の採点（`evaluateBoard`）には足さない**＝あれは左右対称の「有利さ」で、
   *   作戦データは**自分の手の選び方**の話（相手側に同じ点を与えると意味が壊れる）。
   */
  moveBonus?: (move: CpuMove, board: CpuSimBoard) => number;
  /** 🆕2026-12-14＝探索に入れる手の種類を絞る（アーツステップの【起】だけを比べる＝`attackArtsSearch`）。省略＝全部。 */
  only?: (move: CpuMove) => boolean;
  /** 🆕2026-12-25（CP-14）＝`CpuPolicy.attackTriggerSim`。省略＝0。 */
  attackTriggerSim?: number;
  /** 🆕2026-12-28＝最初の1手をこれだけに絞る（`searchCpuMove` が自分を呼び直すときだけ使う）。 */
  rootOnly?: (move: CpuMove) => boolean;
}

/**
 * 🆕§5.7 `S-17` 第3段＝`risk`＝**この手順で背負った期待損の累積**（パワー換算）。
 * 🔑**点数（`score`）はすでに `risk` を引いた後の値**＝ビームの並べ替えも「何もしない」との比較も
 *   全部この1つの数で行う（引く場所を2か所に書かない）。
 * 🆕`surplus`＝1回きりの札で余らせた手札の枚数の累積（`surplusHandGain`）＝あとで場に出せば減点は消える。
 */
interface Node { board: CpuSimBoard; line: CpuMove[]; score: number; risk: number; bonus: number; surplus: number; root: number }

/**
 * この盤面で**いま打つ1手**を探索で決める。
 * ⚠**本番の盤面は触らない**（`applyCpuMoveSim` はコピーの上で進める）。
 * ⚠**決定論**＝`listCpuMoves` の順・`applyCpuMoveSim`（固定 seed）・同点は**先に出た手**を採る。
 */
export function searchCpuMove(ctx: CpuMoveCtx, phase: TurnPhase, opts: CpuSearchOpts): CpuSearchResult {
  const baseline = evaluateBoard(ctx.actor, ctx.opponent, ctx.lookahead);
  const empty: CpuSearchResult = { move: null, line: [], score: baseline, baseline, nodes: 0, candidates: 0, applied: 0, actionScore: baseline, actionRisk: 0, roots: [] };
  if (opts.width <= 0 || opts.depth <= 0) return empty;
  const nodeCap = opts.nodeCap ?? 400;
  let nodes = 0;
  let beam: Node[] = [{ board: { cpu: ctx.actor, opp: ctx.opponent }, line: [], score: baseline, risk: 0, bonus: 0, surplus: 0, root: -1 }];
  // 🆕2026-12-07＝根の候補ごとの最善（`CpuSearchResult.roots`）。
  const roots: { move: CpuMove; score: number | null; line: CpuMove[] }[] = [];
  // 🆕§5.7 `S-21`＝**「何もしない」を除いた最善**を別に持つ（`best` は baseline と競合したあとの最善）。
  let bestAction: Node | null = null;
  const seen: Node[] = [];
  // 🆕§5.7 `S-21`＝**根の盤面で探索が扱える候補の数**（`move === null` の意味を割る計器）。
  let rootCandidates = 0;
  let rootApplied = 0;
  // 🆕2026-09-25＝**手札の【ガード】を温存する**（`CpuPolicy.searchKeepGuards`）。
  //   🔴旧は探索が `pickCpuDeployCard` の温存規則を通らず、採点の `guardKept`（800×1枚）が場のシグニの価値に
  //     負けて【ガード】持ちを場に出していた（実測＝4デッキ12戦でガード札の配置28回／ガードできなかったルリグアタック58回）。
  const keepGuards = ctx.lookahead?.policy?.searchKeepGuards ?? DEFAULT_CPU_POLICY.searchKeepGuards;
  const pinchWaitOf = (move: Extract<CpuMove, { kind: 'arts' | 'spell' }>, b: CpuSimBoard): number => {
    const id = move.choice.card.CardNum;
    const inst = (move.kind === 'spell' ? b.cpu.hand : b.cpu.lrig_deck).find(x => x === id || x.startsWith(`${id}#`)) ?? id;
    const paid = { ...b.cpu, hand: b.cpu.hand.filter(x => x !== inst), lrig_deck: b.cpu.lrig_deck.filter(x => x !== inst), energy: b.cpu.energy.filter((_, i) => !move.choice.costIndices.has(i)) };
    return pinchWaitPenalty(cardUseEffects(ctx.lookahead.effectsOf(id)), inst, paid, b.opp, ctx.lookahead);
  };
  /** 1手を適用した後の節（点数・期待損・加点）。並べ替えの比較（`reorderLine`）でも同じものを使う。 */
  const scoreStep = (node: Node, move: CpuMove, after: CpuSimBoard): Node => {
    // 🆕§5.7 `S-17` 第3段＝**期待損は手順に沿って累積する**（2回ライフを割れば2回ぶん背負う）。
    const risk = node.risk + (after.risk ?? 0);
    // 🆕§5.7 `S-14`＝作戦データの加点は**打つ前の盤面**（`node.board`）で測る（手札・場の条件を見るため）。
    // 🆕2026-12-14（バグ報告 a24fa2ba）＝**使っても手札が減らないスペル**（使った札の代わりに引いた）に `spellCycleBonus`。
    //   🔴旧＝「1枚使って1枚引く」が差0＝同点で何もしないを選び、《噴流する知識》を最後まで使わなかった。
    const cycle = move.kind === 'spell' && !move.choice.fromLrigDeck && !move.choice.granted && after.cpu.hand.length >= node.board.cpu.hand.length
      ? (ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).spellCycleBonus
        // 🆕2026-12-24（CP-01）＝引くのではなく選んで取る（サーチ・回収）なら、替えた札は使った札より良い。
        + (ctx.lookahead.effectsOf(move.choice.card.CardNum).some(picksCardToHand) ? (ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).searchSpellBonus : 0)
      : 0;
    //   ⚠ルリグデッキのスペル（`O-615`）は手札を使わない＝加点すると得が無くても使い捨てる。
    // 🆕2026-12-14（ユーザー指摘）＝盤面が育てば安くなる札を高いうちに使う減点（`costWaitValue`）。決着（`lethalValue`）には負ける程度。
    const waitPol = ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY;
    const wait = waitPol.costWaitValue > 0 && (move.kind === 'arts' || move.kind === 'spell')
      ? costWaitGap(move.choice.card, node.board.cpu, ctx.cardMap, ctx.effectsMap, move.choice.check.effectiveCost) * waitPol.costWaitValue : 0;
    // 🆕2026-12-19（報告 1fd650bb）＝リムーブは札を1枚失う＝わずかな点差の置き換えでは打たない（`removeCost`）。
    const removed = move.kind === 'remove' ? waitPol.removeCost : 0;
    // 🆕2026-12-20（報告 4a9e71fa）＝「2枚まで場に出す」を、場を埋めてから撃って1枚しか出せない使い方の減点（`reviveShortCost`）。
    const short = waitPol.reviveShortCost > 0 && (move.kind === 'arts' || move.kind === 'spell')
      ? reviveShortfall(ctx.lookahead.effectsOf(move.choice.card.CardNum), node.board.cpu, after.cpu) * waitPol.reviveShortCost : 0;
    const weak = move.kind === 'arts' || (move.kind === 'spell' && move.choice.fromLrigDeck) ? weakTargetArtsPenalty(node.board.cpu, node.board.opp, after.cpu, after.opp, ctx.lookahead) : 0;
    // 🆕2026-12-29（報告 661f7af1）＝手札・場・エナ・ライフが少ないときに使うほうが得な札は、その差のぶん待つ。
    const pinch = move.kind === 'arts' || move.kind === 'spell' ? pinchWaitOf(move, node.board) : 0;
    const handLoss = Math.max(move.kind === 'arts' ? artsHandLossPenalty(node.board.cpu, after.cpu, ctx.lookahead) : 0, pinch);
    const emptyShot = move.kind === 'lrigActivate' || move.kind === 'keyActivate' ? exceedWhiffPenalty(move.choice.effect, node.board.opp, ctx.lookahead) : 0;
    // 🆕2026-12-27（報告 26dac03b・c9c91231）＝1回きりの札で手札を余らせる・除く相手がいないのに使う、の減点。
    const oneShot = move.kind === 'arts' || move.kind === 'assistGrow' || (move.kind === 'spell' && !!move.choice.fromLrigDeck);
    const surplus = node.surplus + (oneShot ? surplusHandGain(node.board.cpu, after.cpu, ctx.lookahead) : 0);
    const whiff = !oneShot ? 0 : oneShotWhiffPenalty(
      move.kind === 'assistGrow'
        ? ctx.lookahead.effectsOf(move.card.CardNum).filter(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY'))
        : cardUseEffects(ctx.lookahead.effectsOf(move.choice.card.CardNum)),
      node.board.cpu, node.board.opp, ctx.lookahead);
    // 🆕2026-12-29（報告 3c15a7c1）＝相手のライフを割ると、ライフバーストで場のシグニを失うことがある＝割った時に場にいる数だけ引く。
    const exposed = move.kind === 'signiAttack' || move.kind === 'lrigAttack' ? 0
      : Math.max(0, node.board.opp.life_cloth.length - after.opp.life_cloth.length) * waitPol.crashExposure
        * node.board.cpu.field.signi.filter(z => z?.length).length;
    const bonus = node.bonus + (opts.moveBonus?.(move, node.board) ?? 0) + cycle - wait - removed - short - weak - whiff - exposed - handLoss - emptyShot
      // 能力を渡したシグニの上には付けない（次のターンに重ねればよい）。
      + (move.kind === 'rise' && !node.board.cpu.keyword_grants?.[node.board.cpu.field.signi[move.zone]?.at(-1) ?? '']?.length ? waitPol.riseSearch : 0);   // 🆕2026-12-21＝重ねて出す以外に使い道が無い札（報告 949ce279）
    const score = evaluateBoard(after.cpu, after.opp, ctx.lookahead) - risk + bonus - surplusHandPenalty(surplus, after.cpu, ctx.lookahead);
    return { board: after, line: [...node.line, move], score, risk, bonus, surplus, root: node.root };
  };
  for (let d = 0; d < opts.depth; d++) {
    const next: Node[] = [];
    for (const node of beam) {
      const nodeCtx: CpuMoveCtx = viewedMoveCtx({ ...ctx, actor: node.board.cpu, opponent: node.board.opp });
      const nodeMoves = listCpuMoves(nodeCtx, phase, { pendingSpell: opts.pendingSpell });
      // 🔑**ほかに出せるシグニがあるときだけ**温存する＝出せるのが【ガード】だけなら場を空けない
      //   （硬い禁止は自己対戦で弱くなった＝場が空いてシグニのアタックで削られる分が上回る）。
      const heldBack = (m: CpuMove) => m.kind === 'deploy'
        && isGuardDeployHeldBack(m.id, node.board.cpu.hand, ctx.cardMap, keepGuards);
      const hasOtherDeploy = keepGuards > 0 && nodeMoves.some(m => m.kind === 'deploy' && !heldBack(m));
      for (const move of nodeMoves) {
        if (!CPU_SIM_APPLICABLE_KINDS.has(move.kind)) continue;
        if (opts.only && !opts.only(move)) continue;
        if (d === 0 && opts.rootOnly && !opts.rootOnly(move)) continue;
        if (hasOtherDeploy && heldBack(move)) continue;
        if (d === 0) rootCandidates++;
        if (nodes >= nodeCap) break;
        const after = applyCpuMoveSim(nodeCtx, move);
        nodes++;
        if (d === 0) roots.push({ move, score: null, line: [move] });
        if (!after) continue;
        if (d === 0) rootApplied++;
        // 🆕2026-12-28（報告 c72bd49a）＝何を引くかで決まる手は、最初の1手としてだけ・引きを何通りか試して比べる。
        if ((ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).pendingSelfLoss > 0 && isDrawThenDiscard(node.board.cpu, after.cpu)) {
          if (d > 0) continue;
          const sampled = drawThenDiscardScore(ctx, phase, opts, move);
          if (sampled === null) continue;
          const score = sampled + (opts.moveBonus?.(move, node.board) ?? 0);
          roots[roots.length - 1].score = score;
          if (!bestAction || score > bestAction.score) {
            bestAction = { board: after, line: [move], score, risk: after.risk ?? 0, bonus: 0, surplus: 0, root: roots.length - 1 };
            if (opts.attackTriggerSim) seen.push(bestAction);
          }
          continue;
        }
        const scored = scoreStep(node, move, after);
        const root = d === 0 ? roots.length - 1 : node.root;
        const child: Node = { ...scored, root };
        const score = child.score;
        next.push(child);
        if (opts.attackTriggerSim) seen.push(child);
        const r = roots[root];
        if (r.score === null || score > r.score) { r.score = score; r.line = child.line; }
        // ⚠**深いほうが良いとは限らない**＝途中の盤面も含めて最善を採る。
        if (!bestAction || score > bestAction.score) bestAction = child;
      }
      if (nodes >= nodeCap) break;
    }
    if (next.length === 0) break;
    // 同点は**先に出た手**（`listCpuMoves` の順＝いまの優先順）＝決定論。
    next.sort((a, b) => b.score - a.score);
    beam = (ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).beamSkipUndo > 0 ? pickBeam(next, opts.width) : next.slice(0, opts.width);
  }
  // 🆕2026-12-29（報告 3c15a7c1・03df3b49）＝選んだ手順の中の手を先頭へ回した並びも比べる。
  //   🔴旧＝ビームは途中の点が高い順に残す＝「先に割ってから出す」のような並びが途中で落ちた。
  if (bestAction && bestAction.line.length > 1 && !opts.rootOnly && (ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).crashExposure > 0) {
    const start: Node = { board: { cpu: ctx.actor, opp: ctx.opponent }, line: [], score: baseline, risk: 0, bonus: 0, surplus: 0, root: -1 };
    const base: Node = bestAction;
    for (let i = 1; i < base.line.length; i++) {
      let node: Node | null = start;
      for (const want of [base.line[i], ...base.line.filter((_, j) => j !== i)]) {
        const c: CpuMoveCtx = viewedMoveCtx({ ...ctx, actor: node!.board.cpu, opponent: node!.board.opp });
        const key = describeCpuMove(want);
        const move: CpuMove | undefined = listCpuMoves(c, phase, { pendingSpell: opts.pendingSpell }).find(m => describeCpuMove(m) === key);
        const after: CpuSimBoard | null = move ? applyCpuMoveSim(c, move) : null;
        nodes++;
        if (!move || !after || isDrawThenDiscard(node!.board.cpu, after.cpu)) { node = null; break; }
        node = scoreStep(node!, move, after);
      }
      if (!node || node.score < bestAction.score) continue;
      if (node.score === bestAction.score && setupInversions(node.line, ctx) >= setupInversions(bestAction.line, ctx)) continue;
      const root = roots.findIndex(r => describeCpuMove(r.move) === describeCpuMove(node!.line[0]));
      if (root < 0) continue;
      bestAction = { ...node, root };
      if (opts.attackTriggerSim) seen.unshift(bestAction);
      roots[root].score = node.score; roots[root].line = node.line;
    }
  }
  // 🆕2026-12-28（報告 a1442961「先にハニエルを出さないといけない」）＝手札の札を公開しないと場に残らないシグニは、点が同じなら先に出す
  //   （後に回すと、公開する札をアーツなどで取り直す手順になる）。🔴旧＝置くゾーンが違うだけの手順が途中で落ち、後に出す手順を選んだ。
  const holds = (m: CpuMove) => m.kind === 'deploy' && ctx.lookahead.effectsOf(m.id).some(isRevealOrTrashOnPlay);
  if (bestAction && !opts.rootOnly && (ctx.lookahead?.policy ?? DEFAULT_CPU_POLICY).placedTriggers > 0 && !holds(bestAction.line[0])) {
    let found: CpuSearchResult | null = null;
    for (const r of roots.filter(x => x.score !== null && holds(x.move))) {
      const key = describeCpuMove(r.move);
      const alt = searchCpuMove(ctx, phase, { ...opts, rootOnly: m => describeCpuMove(m) === key });
      nodes += alt.nodes;
      if (!alt.move) continue;
      r.score = alt.score; r.line = alt.line;
      if (alt.score >= (found?.score ?? bestAction.score)) found = alt;
    }
    if (found) return { ...found, nodes, candidates: rootCandidates, applied: rootApplied, roots };
  }
  // 🆕2026-12-25（CP-14）＝上位の手順だけ、アタック時の【自】を実際に解いた差を足して選び直す（「何もしない」にも同じ差を足す）。
  if (opts.attackTriggerSim && seen.length > 0) {
    const w = opts.attackTriggerSim;
    const sorted = [...seen].sort((x, y) => y.score - x.score).slice(0, ATTACK_TRIGGER_SIM_TOP);
    const base = baseline + w * attackTriggerGap(ctx.actor, ctx.opponent, ctx.lookahead);
    const adj = sorted.map(n => ({ ...n, score: n.score + w * attackTriggerGap(n.board.cpu, n.board.opp, ctx.lookahead) }));
    const best = adj.reduce((x, y) => (y.score > x.score ? y : x));
    for (const n of adj) if (n.score > (roots[n.root].score ?? -Infinity)) { roots[n.root].score = n.score; roots[n.root].line = n.line; }
    const st = { baseline: base, nodes, candidates: rootCandidates, applied: rootApplied, actionScore: best.score, actionRisk: best.risk, roots };
    return best.score + (opts.actionBias ?? 0) <= base ? { ...empty, ...st } : { move: best.line[0], line: best.line, score: best.score, ...st };
  }
  const actionScore = bestAction ? bestAction.score : baseline;
  const stats = { baseline, nodes, candidates: rootCandidates, applied: rootApplied, actionScore, actionRisk: bestAction?.risk ?? 0, roots };
  // 🆕§5.7 `S-21`＝**行動する側に下駄を足してから**「何もしない」と比べる（既定 0＝従来どおり）。
  if (!bestAction || bestAction.score + (opts.actionBias ?? 0) <= baseline) return { ...empty, ...stats };
  return { move: bestAction.line[0], line: bestAction.line, score: bestAction.score, ...stats };
}

/**
 * 🆕2026-12-20（報告 4a9e71fa）＝「N枚まで場に出す」効果で**場に空きが無くて出せなかった枚数**。
 * 1枚も出していない（別の選択肢を選んだ・外れた）なら 0。解決のあとも場に空きがあるなら、対象が足りないだけ＝0。
 */
export function reviveShortfall(effects: readonly CardEffect[], before: PlayerState, after: PlayerState): number {
  let max = 0;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as { type?: string; owner?: string; source?: { count?: unknown } };
    if (o.type === 'ADD_TO_FIELD' && o.owner === 'self' && typeof o.source?.count === 'number') max = Math.max(max, o.source.count);
    Object.values(v).forEach(walk);
  };
  effects.filter(e => e.effectType === 'ACTIVATED').forEach(e => walk(e.action));
  if (max < 2) return 0;
  const tops = (s: PlayerState) => s.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x);
  const had = new Set(tops(before));
  const placed = tops(after).filter(id => !had.has(id)).length;
  return placed > 0 && tops(after).length >= 3 ? Math.max(0, max - placed) : 0;
}

/**
 * 🆕2026-12-20（報告 2acf608c「リムーブするくらいならエナチャージに使用する」）＝**このターンのメインでリムーブするつもりの場のシグニ**。
 * エナフェイズで、グロウした後のメインフェイズを先に読み、読み筋がリムーブして手札の札を出し直すならそのゾーンを返す
 * （＝トラッシュへ送る代わりにエナへ置ける）。🔑判断の規則は本番のメインと同じ `searchCpuMove`＝写経しない。
 * ⚠そのシグニを先に使う（【起】）読み筋・出す札がまだ手札に無い読み筋（`deferSpeculativeRemove` と同じ理由）は `null`。
 */
export function plannedRemoveZone(ctx: CpuMoveCtx, opts: CpuSearchOpts): number | null {
  if ((ctx.lookahead.policy ?? DEFAULT_CPU_POLICY).chargePlannedRemove <= 0) return null;
  if (!ctx.actor.field.signi.some(z => z?.length) || ctx.actor.hand.length === 0) return null;
  const grow = listCpuGrows(ctx)[0];
  const actor = (grow && applyCpuMoveSim(ctx, grow)?.cpu) ?? ctx.actor;
  const { line } = searchCpuMove({ ...ctx, actor }, 'MAIN', opts);
  const at = line.findIndex(m => m.kind === 'remove');
  const rm = line[at];
  if (rm?.kind !== 'remove') return null;
  if (line.slice(0, at).some(m => m.kind === 'activate' && m.choice.zoneIndex === rm.zone)) return null;
  const next = line.slice(at + 1).find(m => m.kind === 'deploy');
  if (next?.kind !== 'deploy' || !ctx.actor.hand.includes(next.id)) return null;
  return ctx.actor.field.signi[rm.zone]?.at(-1) === rm.id ? rm.zone : null;
}

/** 使ったときに札を選んで手札に加える効果か（サーチ・公開して選ぶ・トラッシュなどからの回収。ドローは含まない）。 */
export function picksCardToHand(e: CardEffect): boolean {
  return e.effectType === 'ACTIVATED' && /"type":"(?:ADD_TO_HAND|TRANSFER_TO_HAND|REVEAL_AND_PICK|LOOK_PICK_CHAIN)"/.test(JSON.stringify(e.action));
}

/** 「引いて、残った手札はこのターン中に捨てる」手で試す引きの数。 */
const DRAW_SAMPLES = 5;

/**
 * 🆕2026-12-28（報告 c72bd49a）＝「引いて、残った手札はこのターン中に捨てる」手の点数＝**引きを `DRAW_SAMPLES` 通り試し、それぞれ続きを探索した点の真ん中**。
 * 🔴旧＝伏せた山の1通りだけを読み、たまたま引いた札を出す手順で「得」と判断していた。
 */
function drawThenDiscardScore(ctx: CpuMoveCtx, phase: TurnPhase, opts: CpuSearchOpts, move: CpuMove): number | null {
  const scores: number[] = [];
  for (let i = 0; i < DRAW_SAMPLES; i++) {
    const after = applyCpuMoveSim({ ...ctx, lookahead: { ...ctx.lookahead, drawSample: i } }, move);
    if (!after) continue;
    const rest = searchCpuMove(withBoard(ctx, after.cpu, after.opp), phase, { ...opts, depth: opts.depth - 1, nodeCap: 100, rootOnly: undefined });
    scores.push(rest.score - (after.risk ?? 0));
  }
  return scores.length > 0 ? scores.sort((a, b) => a - b)[Math.floor((scores.length - 1) / 2)] : null;
}

/** 探索が選んだ手順の表示（ログ・golden 用）。 */
export function describeCpuLine(line: readonly CpuMove[]): string {
  return line.map(describeCpuMove).join(' → ');
}

/** 探索が扱える手だけに絞った候補（`listCpuMoves` のうち `applyCpuMoveSim` が適用できるもの）。 */
export function listSearchableCpuMoves(ctx: CpuMoveCtx, phase: TurnPhase, pendingSpell: boolean): CpuMove[] {
  return listCpuMoves(ctx, phase, { pendingSpell }).filter(m => CPU_SIM_APPLICABLE_KINDS.has(m.kind));
}

/** 探索の文脈を、ある盤面へ差し替える（`cpuTurnAction` から使う小道具）。 */
export function withBoard(ctx: CpuMoveCtx, cpu: PlayerState, opp: PlayerState): CpuMoveCtx {
  return { ...ctx, actor: cpu, opponent: opp };
}

/** 🆕2026-12-29＝手順の途中で変わったレベル・カードを、次の手の列挙にも当てる（`cpuBoardView.ts`）。 */
function viewedMoveCtx(ctx: CpuMoveCtx): CpuMoveCtx {
  const lookahead = lookaheadView(ctx.lookahead, ctx.actor, ctx.opponent);
  return lookahead === ctx.lookahead ? ctx
    : { ...ctx, lookahead, cardMap: lookahead.cardMap, effectsMap: lookahead.effectsMap ?? ctx.effectsMap };
}

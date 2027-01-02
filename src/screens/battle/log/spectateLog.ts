import type { BattleStateRow } from '../../../types';
import type { HeadlessMatch } from '../controller/headlessMatch';
import { PHASE_LABEL } from '../ui/uiConstants';
import { displayLogLines } from './logText';
import { handCountLogLines, lifeCountLogLines, coinCountLogLines } from './handCountLog';
/**
 * 🆕**CPU観戦のログ表記**（2026-09-22・バグ報告 `c8b44086`）＝ログの行頭を **`[A]`／`[B]`**（観戦画面の下／上）へ書き換える。
 *
 * ■ なぜ要るか＝ヘッドレス対戦のログは
 *   ① CPU の行動が**両席とも `[CPU]`**（どちらの CPU か書いていない）
 *   ② 効果の行が **host 席（＝A）から見た `[自分]`／`[相手]`**
 *   で出るので、観戦している人には**誰の行動か読めない**。実際に「A が B のビグタットをバニッシュした」手が
 *   「B が自分のシグニをバニッシュした」と読まれた（B の手番中に `[CPU] アーツを使用` と出たため）。
 * ⚠`[CPU]` の席は**呼び出し側が知っている**（`HeadlessMatch.lastActor()`）＝ここでは推測しない（`null` ならそのまま残す）。
 * ⚠**行頭だけ**書き換える（本文中のカード名などに触れない）。
 */
export function spectateLogLabel(line: string, cpuSeat: 'host' | 'guest' | null): string {
  if (line.startsWith('[自分]')) return `[A]${line.slice('[自分]'.length)}`;
  if (line.startsWith('[相手]')) return `[B]${line.slice('[相手]'.length)}`;
  if (line.startsWith('[CPU]') && cpuSeat) return `${cpuSeat === 'host' ? '[A]' : '[B]'}${line.slice('[CPU]'.length)}`;
  return line;
}

/**
 * 🆕2026-12-14（§5.7 `S-38`・報告 `7ee7f04d`）＝**CPU観戦の最初の2手**＝①最初に配られた手札 ②マリガン（引き直し）。
 *   🔑観戦画面と観戦の報告の再現（`scripts/reports/replaySpectateReport.ts`）が**同じこの1本**で作る＝手数がずれない。
 *   ⚠旧（〜v0.856）は①が無く、1手目から引き直した後の手札だった＝それより前の版の報告とは手数が1つずれる。
 */
export function spectateOpeningFrames(
  setup: { dealtRow: BattleStateRow; seatLogs: { host: string[]; guest: string[] } }, afterMulliganRow: BattleStateRow,
): { row: BattleStateRow; newLogs: string[] }[] {
  const dealtLogs = ['[A] 最初の手札（5枚）', '[B] 最初の手札（5枚）'];
  const mulliganLogs = [
    ...setup.seatLogs.host.map(l => spectateLogLabel(l, 'host')),
    ...setup.seatLogs.guest.map(l => spectateLogLabel(l, 'guest')),
  ];
  return [{ row: setup.dealtRow, newLogs: dealtLogs }, { row: afterMulliganRow, newLogs: mulliganLogs }];
}

/**
 * 🆕**フェイズ移行の行**（2026-12-06 ユーザー要望＝「CPU観戦にもフェイズ移行などのログを出す・オンライン戦と同じログに」）。
 * 🔑**対戦画面（`BattleScreen` のフェイズ監視）と観戦の両方がこの1本で書く**＝文言が割れない。
 * `who` は行頭の名乗り（対戦＝`あなた`／`CPU`・観戦＝`A`／`B`）。
 */
export function phaseChangeLogLine(phase: string, turn: number, who: string): string {
  return phase === 'UP'
    ? `── T${turn} ${who}のターン開始 ──`
    : `[${who}] ${PHASE_LABEL[phase] ?? phase}フェイズ`;
}

/**
 * 🆕**盤面の変化から出る行**（2026-12-06）＝対戦画面では `useEffect` の監視が書く2種類
 * （①フェイズ移行 ②手札・ライフクロス・コインの増減）。ヘッドレスの対戦（`HeadlessMatch`）には画面が無いので
 * 観戦はこれまでこの2種類が1行も出ていなかった。
 * 🔑**判定と文言は対戦画面と同じ**＝フェイズは手番の席で名乗り（A＝host／B＝guest）、増減は host（＝A）の一人称
 *   （`handCountLog.ts`＝対戦でも host 側が書く）。増減はプレイ中だけ（セットアップのマリガンは数えない）。
 * ⚠**順も対戦画面と同じ**＝フェイズの行 → 増減の行（`BattleScreen` の `useEffect` の並び）。
 */
export function spectateDerivedLogs(prev: BattleStateRow, cur: BattleStateRow): string[] {
  const out: string[] = [];
  if (prev.turn_phase !== cur.turn_phase || prev.turn_count !== cur.turn_count) {
    const who = cur.active_user_id === cur.host_id ? 'A' : cur.active_user_id === cur.guest_id ? 'B' : null;
    if (who) out.push(phaseChangeLogLine(cur.turn_phase, cur.turn_count, who));
  }
  if (cur.global_phase === 'PLAYING') {
    const n = (r: BattleStateRow, f: (s: BattleStateRow['host_state']) => number) => ({ self: f(r.host_state), opp: f(r.guest_state) });
    const hand = (s: BattleStateRow['host_state']) => s?.hand?.length ?? 0;
    const life = (s: BattleStateRow['host_state']) => s?.life_cloth?.length ?? 0;
    const coin = (s: BattleStateRow['host_state']) => s?.coins ?? 0;
    out.push(
      ...handCountLogLines(n(prev, hand), n(cur, hand)),
      ...lifeCountLogLines(n(prev, life), n(cur, life)),
      ...coinCountLogLines(n(prev, coin), n(cur, coin)),
    );
  }
  return out;
}

/**
 * 🆕**観戦の表示用ログの流れ**（2026-12-06）＝1手ごとに「その手で増えた行」を返す。観戦画面と
 * `scripts/reports/replaySpectateReport.ts`（報告の撃ち直し）が**同じ関数で手を区切る**＝手数（`totalFrames`）が割れない。
 * 中身＝ヘッドレスの対戦ログ（`[A]`/`[B]` 付き）＋盤面の変化から出る行（`spectateDerivedLogs`）。
 */
export function createSpectateLogStream(m: Pick<HeadlessMatch, 'logs' | 'row' | 'lastActor'>) {
  let cursor = m.logs.length;
  let prevRow = m.row();
  return {
    /** 直前の `step()` で増えた行。 */
    next(): string[] {
      const added = m.logs.slice(cursor).map(l => spectateLogLabel(l, m.lastActor()));
      cursor = m.logs.length;
      const r = m.row();
      added.push(...spectateDerivedLogs(prevRow, r));
      prevRow = r;
      return displayLogLines(added);
    },
  };
}

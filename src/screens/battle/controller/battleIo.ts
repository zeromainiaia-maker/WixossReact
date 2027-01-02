import type { BattleStateRow } from '../../../types';
import type { BattlePersist } from './persist';
import { splitLogActor, toWriterPerspective } from '../log/logPerspective';

/**
 * 🆕**実行関数の I/O 口**（§5.7 `S-5c` 第2段・2026-09-18）。
 *
 * ■ なぜ要るか＝`perform*`（12本・計3,315行）と `cpuTurnAction`（1,362行）は
 *   **`persist.commit`／`appendBattleLogs`／`setLoading` を直に呼ぶ**ので、画面の外から回せない。
 *   ⇒ **この3つだけを注入**にすれば、実行関数そのものは人間の対戦と共有したまま、
 *   ヘッドレス（`S-5`）はメモリ上の盤面と配列ロガーを渡して同じ関数を回せる。
 *
 * ⚠**口は3つに保つ**（増やすほど画面から出せなくなる）。React の state を触りたくなったら、
 *   それは「実行関数の仕事ではない」という合図。
 * ⚠`appendLogs` の `defer`＝画面は「commit が確定してから flush」する（先に RPC が届いて
 *   stale な `effect_stack` で再実行されるのを防ぐ）。ヘッドレスでは単に配列へ積むだけでよい。
 */
export interface BattleIo {
  /** 盤面のパッチを書く（`reduceBattle` の出力をそのまま渡す）。 */
  commit: BattlePersist['commit'];
  /** 対戦ログを積む。 */
  /** `opts.actor`＝行の行為者（既定は画面側が決める＝`BattleScreen` の `appendBattleLogs`）。 */
  /** 🆕`opts.perspective`＝この行の本文は**行為者の視点**で書かれている（engine の解決結果）＝書き手と違えば保存前に入れ替える（`toWriterPerspective`）。 */
  appendLogs: (lines: string[], opts?: { defer?: boolean; actor?: string; perspective?: boolean }) => void;
  /**
   * `appendLogs({defer:true})` で溜めた分を書き出す。
   * 🔑**`appendLogs` の `defer` と対の口**なので別々に数えない（口は「ログ」で1つ）。
   * ⚠ヘッドレスは `defer` でも即座に配列へ積むので **no-op**。
   */
  flushLogs: () => Promise<void>;
  /** 画面の操作ロック（ヘッドレスでは no-op）。 */
  setLoading: (v: boolean) => void;
}

/** ヘッドレス用の I/O（メモリ上の `BattlePersist` ＋ 配列ロガー ＋ no-op ロック）。 */
export function createHeadlessIo(persist: BattlePersist, initialLogs: readonly string[] = [], hostId?: string): { io: BattleIo; logs: string[] } {
  // 🆕§5.7 `S-24`＝**対戦開始前に積まれたログ（マリガン）を引き継ぐ**＝
  //   ハーネスは対戦開始の段を `createHeadlessMatch` の外で組むので、その行の `game_logs` が続きの起点になる。
  const logs: string[] = [...initialLogs];
  return {
    logs,
    io: {
      commit: (patch: Partial<BattleStateRow>) => persist.commit(patch),
      // 🆕2026-12-16＝行の持ち主の印（`withLogActor`）は外して積む（ヘッドレスのログは本文だけ）。
      // 🆕2026-12-16（CPU観戦の報告 `d89c5d5b`＝B のスペルが「[A] 噴流する知識を使用」と出た）＝行頭の [自分]／[相手] は
      //   **書いた席から見た表記**（ヘッドレスでは CPU の相手の席＝席ごとに変わる）。観戦は [自分]＝A（host）と読むので、
      //   行為者（`opts.actor`）が分かる行は host から見た表記に揃える。⚠本文は触らない（不変条件の検査が読む）。
      appendLogs: (lines, opts) => { logs.push(...lines.map(l => {
        const { side, text: raw } = splitLogActor(l);
        // 🆕2026-12-21（CPU観戦の報告 `68779c9b`＝B の《バニシング》で A のトラッシュへ行った札が「相手のトラッシュへ」と出た）＝
        //   engine の本文は**効果の持ち主の視点**＝観戦は host（A）の視点で読むので、持ち主が host でなければ入れ替える
        //   （対戦画面の `appendBattleLogs` が書き手の視点へ揃えるのと同じ `toWriterPerspective`。`[` で始まる行は触らない）。
        const text = hostId && opts?.perspective && opts.actor && side === null ? toWriterPerspective(raw, opts.actor, hostId) : raw;
        if (!hostId || !opts?.actor || !/^\[(自分|相手)\]/.test(text)) return text;
        return `${opts.actor === hostId ? '[自分]' : '[相手]'}${text.slice('[自分]'.length)}`;
      })); },
      flushLogs: async () => {},
      setLoading: () => {},
    },
  };
}

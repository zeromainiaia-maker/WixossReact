/**
 * 対戦ログの**視点の入れ替え**（バグ報告 `1f6f080a`＝「アーツ使用時のログが相手も『自分』表記になっている」）。
 *
 * 🔴**なぜ要るか**＝`game_logs` は部屋で1本＝**書いた人の視点の文字列がそのまま相手の画面にも出る**。
 *   画面はこれまで **「あなた」↔「相手」だけ**を入れ替えていたが、ログの語彙は**2系統**ある：
 *     ① `[あなた] メインフェイズ`（`BattleScreen` のフェイズ行）
 *     ② `[自分] 〇〇 の【起】効果`（`stackResolve.ts` / `cutinPass.ts` / `performCutinUse.ts`）
 *        ＋ engine 本文の `自分のエナを3枚に調整` 等（`effectExecutor.ts` に4箇所）
 *   ②の「自分」は**入れ替え表に載っていなかった**ので、相手が撃ったアーツが相手の画面で「自分」のまま出ていた。
 *
 * 🔑**1回の走査で置換する**＝`replace` を3回重ねると入れ替えたものをもう一度入れ替えてしまう
 *   （旧実装が `\x00` の番兵を挟んでいたのはそのため）。**交替の正規表現1本**なら番兵が要らない。
 * ⚠**長い語から並べる**＝`対戦相手` を `相手` より先に置かないと「対戦あなた」になる。
 */
const FLIP: Record<string, string> = {
  対戦相手: 'あなた',
  あなた: '相手',
  自分: '相手',
  相手: 'あなた',
};

/** 書き手以外が読むときのログ本文（一人称と二人称を入れ替える）。 */
export function flipLogPerspective(text: string): string {
  return text.replace(/対戦相手|あなた|自分|相手/g, (m) => FLIP[m] ?? m);
}

/** そのログ行を `viewerId` の視点で読むときの本文（書き手本人ならそのまま）。 */
export function logTextFor(log: { user_id: string; action: string }, viewerId: string): string {
  return log.user_id === viewerId ? log.action : flipLogPerspective(log.action);
}

// ──────────────────────────────────────────────────────────────────────────────
// 🆕2026-12-16（ユーザー要望）＝**ログの全行に [自分]／[相手] を付ける**（表示だけ）。
//   🔑**本文は書き換えない**＝`game_logs` の文言はバグ報告の撃ち直し・観戦・`playCensus`（`[CPU] …` の anchor）・
//     実機シナリオが読む。誰の行かは**行の `actor`（その行の行為者の ID）**に持たせ、表示のときに印を付ける。
//   🔴**書いた人＝行為者ではない**＝CPU 戦では CPU の行も人間のブラウザが書く／ルール処理（パワー0のバニッシュ等）は
//     両者の盤面を片方が処理する／相手の効果の対象を自分が選ぶこともある。⇒ 行為者は書く側で決める
//     （`BattleScreen` の `appendBattleLogs`＝印 > 明示の actor > 対話の効果の持ち主 > CPU の処理中 > 書いた本人）。
// ──────────────────────────────────────────────────────────────────────────────

/** ログ行の先頭に付ける「持ち主の印」（ルール処理のように、書く側とは別の人の行を書くとき）。書き込む前に外す。 */
const ACTOR_MARK = { host: '\u0001H', guest: '\u0001G' } as const;

/** 行の行為者の席（host/guest）を印で添える。`appendBattleLogs` とヘッドレスのロガーが外す。 */
export function withLogActor(line: string, side: 'host' | 'guest'): string {
  return ACTOR_MARK[side] + line;
}

/** 印を外す（印が無ければ `side: null`）。 */
export function splitLogActor(line: string): { side: 'host' | 'guest' | null; text: string } {
  if (line.startsWith(ACTOR_MARK.host)) return { side: 'host', text: line.slice(ACTOR_MARK.host.length) };
  if (line.startsWith(ACTOR_MARK.guest)) return { side: 'guest', text: line.slice(ACTOR_MARK.guest.length) };
  return { side: null, text: line };
}

const SELF_TAG = '[自分]';
const OPP_TAG = '[相手]';

/**
 * 表示する行の先頭に [自分]／[相手] を付ける（`text` は視点を入れ替え済み＝`logTextFor` の出力）。
 * - 先頭が `[あなた]` は `[自分]`、`[CPU]` は `[相手]` に揃える（`[自分]`／`[相手]` はそのまま）。
 * - 印の無い行は `actor`（無ければ書いた人）が `viewerId` なら `[自分]`、違えば `[相手]`。
 * - 付けない行＝ターンの区切り（`── … ──`）・盤面を戻した行（`━━ … ━━`）・空行。
 */
export function tagLogText(text: string, log: { user_id: string; actor?: string }, viewerId: string): string {
  if (text.startsWith('[あなた]')) return SELF_TAG + text.slice('[あなた]'.length);
  if (text.startsWith('[CPU]')) return OPP_TAG + text.slice('[CPU]'.length);
  if (text.startsWith(SELF_TAG) || text.startsWith(OPP_TAG)) return text;
  if (!text.trim() || /^(──|━━)/.test(text)) return text;
  return `${(log.actor ?? log.user_id) === viewerId ? SELF_TAG : OPP_TAG} ${text}`;
}

/** 行頭の印（[自分]／[相手]）を分ける＝ログ枠が印だけ色を変える。 */
export function splitLogTag(text: string): { tag: '[自分]' | '[相手]' | null; rest: string } {
  if (text.startsWith(SELF_TAG)) return { tag: SELF_TAG, rest: text.slice(SELF_TAG.length) };
  if (text.startsWith(OPP_TAG)) return { tag: OPP_TAG, rest: text.slice(OPP_TAG.length) };
  return { tag: null, rest: text };
}

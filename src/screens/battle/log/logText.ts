/**
 * 🆕2026-12-14（CPU観戦の報告 `12756459`「ログにコードが混ざっている」）＝**ログの行から実装の内部 ID を落とす**。
 *
 * engine は「対象なし（TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST）」のように、どの処理が書いた行かを括弧で添える（約90か所）。
 * 開発の道具（`replayReport`・`behaviorAudit`・golden）には要るので engine の側は変えず、
 * **遊ぶ人の画面に出る直前の1本**（対戦＝`appendBattleLogs`／観戦＝`createSpectateLogStream`）で落とす。
 * ⚠落とすのは **`_` でつないだ半角の大文字**（`REVEAL_PICK`）だけ＝カード番号（`WX01-001`）・キーワード（`LB`）には触れない。
 */
const ID = '[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+';
const WHOLE_PAREN = new RegExp(`[（(][^（）()]*${ID}[^（）()]*[）)]`, 'g');
const BRACKET = new RegExp(`\\[([^\\[\\]]*?)[:：]?\\s*${ID}[^\\[\\]]*\\]`, 'g');
const BARE = new RegExp(`(^|[^A-Za-z0-9_])${ID}(?![A-Za-z0-9_])`, 'g');

export function stripInternalIds(line: string): string {
  if (!new RegExp(ID).test(line)) return line;
  return line
    .replace(WHOLE_PAREN, '')
    .replace(BRACKET, (_, label: string) => (label.trim() && label.trim() !== 'STUB' ? `[${label.trim()}]` : ''))
    .replace(BARE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** 行の列から内部 ID を落とす。ID だけで中身が無くなった行は出さない。 */
export function displayLogLines(lines: readonly string[]): string[] {
  return lines.map(l => ({ l, out: stripInternalIds(l) }))
    .filter(({ l, out }) => out === l || out.replace(/^\[(自分|相手|CPU|A|B)\]\s*/, '') !== '')
    .map(({ out }) => out);
}

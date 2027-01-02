/**
 * **手札・ライフクロスの増減ログを直前の行へ畳む**（2026-11-29 ユーザー要望
 * ＝「手札やライフの増減でログの1行を使うとログが長くなる。1枚ドローの後などに薄い文字で入れて行を減らせないか」）。
 *
 * 🔑**畳むのは表示だけ**＝`game_logs` には従来どおり1行ずつ書く（`handCountLog.ts`）。
 *   バグ報告の撃ち直し・観戦の再計算・`playCensus` は DB の行をそのまま読むので、書き方を変えると全部ずれる。
 * ⚠**視点の入れ替え（`logTextFor`）を済ませた文字列**を渡す＝「あなた」↔「相手」はここでは触らない。
 * 純関数＝golden から直接呼べる。
 */

// 🆕2026-12-16＝表示は「あなた」を「自分」に揃える（`logPerspective.ts`）＝どちらも増減ログ。
const COUNT_LINE = /^(あなた|自分|相手)の(手札|ライフクロス|コイン) ([+-])(\d+)枚（(\d+)枚→(\d+)枚）$/;

/** 増減ログなら短い注記（例「相手の手札+1（3→4）」）、そうでなければ null。 */
export function countLogNote(text: string): string | null {
  const m = COUNT_LINE.exec(text);
  if (!m) return null;
  const zone = m[2] === 'ライフクロス' ? 'ライフ' : m[2];
  return `${m[1]}の${zone}${m[3]}${m[4]}（${m[5]}→${m[6]}）`;
}

export interface FoldedLog<T> {
  item: T;
  text: string;
  /** 直後に続いた増減ログの注記（薄い文字で行末に出す）。 */
  notes: string[];
}

/**
 * 🆕**表示の行番号**（2026-11-29 ユーザー要望＝「畳んだ行のぶん番号が飛ばないように」）。
 * 古い順のログ本文を受け取り、表示の1行＝`{ start, end }`（元の添字の範囲・両端含む）の配列を返す。
 * 増減ログは直前の行に入る。先頭が増減ログならそれだけで1行。
 * 🔑**「何手目に戻る」（`rewind.ts`）も同じ番号を使う**＝画面で読んだ番号をそのまま入れられる。
 */
export function logDisplayGroups(actions: readonly string[]): { start: number; end: number }[] {
  const groups: { start: number; end: number }[] = [];
  actions.forEach((a, i) => {
    const last = groups.at(-1);
    if (last && countLogNote(a) !== null) last.end = i;
    else groups.push({ start: i, end: i });
  });
  return groups;
}

/**
 * **古い順**に並んだログを受け取り、増減ログを直前の行の `notes` へ移す。
 * 先頭が増減ログ（直前の行が無い）ならその行は残す。
 * `canHost(item)` が false の行（例＝自分だけに見える行）には畳まず、その前の畳める行へ畳む
 * （＝番号の付け方 `logDisplayGroups` が DB の行だけで決まるのと一致させる）。
 */
export function foldCountLogs<T>(
  entries: { item: T; text: string }[],
  canHost: (item: T) => boolean = () => true,
): FoldedLog<T>[] {
  const out: FoldedLog<T>[] = [];
  for (const e of entries) {
    const note = countLogNote(e.text);
    const host = note ? out.findLast(x => canHost(x.item)) : undefined;
    if (note && host) { host.notes.push(note); continue; }
    out.push({ item: e.item, text: e.text, notes: [] });
  }
  return out;
}
